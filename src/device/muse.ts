import { log, type Headband, type LinkState } from './headband';
import {
  ACCEL, ATHENA_DATA, CONTROL, ControlParser, EEG, GYRO, MUSE_SERVICE, PPG, TELEMETRY,
  decode, encodeCommand, type Reading,
} from './protocol';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Errors whose message is written for the person holding the headband. */
export class HeadbandError extends Error {}

/**
 * Presets that turn on the optical (PPG) sensor. p50 is what muse-js and
 * BrainFlow use for the Muse 2. The others are fallbacks for firmware that
 * ignores it, ending with p21, which is EEG and motion without heart rate.
 */
const PRESETS = ['p50', 'p51', 'p21'];

const SILENCE_MS = 5000;
const MAX_RECONNECTS = 12;

export class MuseHeadband implements Headband {
  readonly simulated = false;
  name = 'Muse';
  onReading: (reading: Reading) => void = () => {};
  onState: (state: LinkState) => void = () => {};

  private device: BluetoothDevice | null = null;
  private control: BluetoothRemoteGATTCharacteristic | null = null;
  private wanted = false;
  /** True once the first connection has worked; only then is a drop worth recovering. */
  private live = false;
  private preset = 0;
  private lastEeg = 0;
  private lastPpg = 0;
  private streamStarted = 0;
  private restarts = 0;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  private listeners: [BluetoothRemoteGATTCharacteristic, (event: Event) => void][] = [];
  private counts = new Map<string, number>();

  static get supported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect(): Promise<void> {
    if (!MuseHeadband.supported) throw new HeadbandError("This browser can't use Bluetooth.");
    this.onState('connecting');
    try {
      if (!this.device) {
        this.device = await navigator.bluetooth.requestDevice({
          filters: [{ services: [MUSE_SERVICE] }, { namePrefix: 'Muse' }],
          optionalServices: [MUSE_SERVICE],
        });
        this.device.addEventListener('gattserverdisconnected', this.handleDrop);
        this.name = this.device.name || 'Muse';
        log(`Chose ${this.name}`);
      }
      this.wanted = true;
      await this.openWithRetries(3);
      this.live = true;
      this.onState('streaming');
    } catch (error) {
      this.wanted = false;
      this.teardown();
      this.onState('idle');
      throw explain(error);
    }
  }

  async disconnect(): Promise<void> {
    this.wanted = this.live = false;
    clearInterval(this.watchdog);
    try {
      if (this.device?.gatt?.connected) await this.send('h');
    } catch {
      // Already gone, which is what we wanted.
    }
    this.teardown();
    this.device?.removeEventListener('gattserverdisconnected', this.handleDrop);
    this.device?.gatt?.disconnect();
    this.device = null;
    this.onState('idle');
    log('Disconnected');
  }

  /** The first GATT connection after a headband wakes often fails, so try again. */
  private async openWithRetries(attempts: number): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.open();
        return;
      } catch (error) {
        log(`Attempt ${attempt} failed: ${describe(error)}`);
        this.teardown();
        this.device?.gatt?.disconnect();
        if (error instanceof HeadbandError || attempt >= attempts) throw error;
        await wait(700 * attempt);
      }
    }
  }

  private async open(): Promise<void> {
    const gatt = this.device?.gatt;
    if (!gatt) throw new HeadbandError("That device doesn't accept connections.");
    const server = await gatt.connect();
    const service = await server.getPrimaryService(MUSE_SERVICE);
    const found = new Map((await service.getCharacteristics()).map((c) => [c.uuid, c]));
    log(`Connected, characteristics: ${[...found.keys()].map((u) => u.slice(4, 8)).join(' ')}`);

    if (!found.has(EEG[0]) && found.has(ATHENA_DATA)) {
      throw new HeadbandError(
        'This looks like a Muse S Athena, which uses a different data format. Dipper supports the Muse 2.',
      );
    }
    const control = found.get(CONTROL);
    if (!control || !EEG.every((u) => found.has(u))) {
      throw new HeadbandError("This device doesn't offer the sensors a Muse 2 has.");
    }
    this.control = control;

    const parser = new ControlParser();
    await this.subscribe(control, (data) => {
      for (const message of parser.push(data)) this.handleReply(message);
    });
    // One at a time: several platforms reject overlapping GATT operations.
    for (const id of [TELEMETRY, ACCEL, GYRO, ...PPG, ...EEG]) {
      const characteristic = found.get(id);
      if (!characteristic) {
        log(`No ${id.slice(4, 8)} characteristic`);
        continue;
      }
      await this.subscribe(characteristic, (data) => this.handleData(id, data));
    }

    this.restarts = 0;
    await this.send('v1');
    await this.startStream();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => void this.supervise(), 1000);
  }

  private async subscribe(
    characteristic: BluetoothRemoteGATTCharacteristic,
    handler: (data: DataView) => void,
  ): Promise<void> {
    const listener = (event: Event) => {
      const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
      if (value) handler(value);
    };
    characteristic.addEventListener('characteristicvaluechanged', listener);
    this.listeners.push([characteristic, listener]);
    await characteristic.startNotifications();
  }

  private async startStream(): Promise<void> {
    const preset = PRESETS[this.preset];
    log(`Starting stream with preset ${preset}`);
    await this.send('h');
    await this.send(preset);
    await this.send('s');
    await this.send('d');
    this.streamStarted = this.lastEeg = this.lastPpg = Date.now();
    this.counts.clear();
  }

  private async send(command: string): Promise<void> {
    const control = this.control;
    if (!control) return;
    const bytes = encodeCommand(command);
    if (control.properties.writeWithoutResponse) await control.writeValueWithoutResponse(bytes);
    else await control.writeValueWithResponse(bytes);
  }

  private handleReply(message: Record<string, unknown>): void {
    // Leave out the serial number and MAC address: people paste this log in public.
    const { sn: _sn, ma: _ma, hn: _hn, id: _id, ...safe } = message;
    log(`Headband says ${JSON.stringify(safe)}`);
    if (typeof message.bp === 'number') this.onReading({ type: 'battery', percent: message.bp });
  }

  private handleData(id: string, data: DataView): void {
    const reading = decode(id, data);
    if (!reading) return;
    if (reading.type === 'eeg') this.lastEeg = Date.now();
    if (reading.type === 'ppg') this.lastPpg = Date.now();
    this.counts.set(reading.type, (this.counts.get(reading.type) ?? 0) + 1);
    this.onReading(reading);
  }

  /** Notices when a connected headband has gone quiet and nudges it. */
  private async supervise(): Promise<void> {
    if (!this.wanted || !this.device?.gatt?.connected) return;
    const now = Date.now();
    try {
      if (now - this.lastEeg > SILENCE_MS) {
        log(`No EEG for ${Math.round((now - this.lastEeg) / 1000)} s, packets so far: ${this.tally()}`);
        this.lastEeg = this.lastPpg = now;
        if (++this.restarts > 3) {
          log('Restarting did not help, reconnecting');
          this.device.gatt.disconnect();
          return;
        }
        // The first restart repeats the same preset; after that, suspect it.
        if (this.restarts > 1) this.preset = Math.min(this.preset + 1, PRESETS.length - 1);
        await this.startStream();
      } else if (
        this.lastPpg === this.streamStarted &&
        now - this.streamStarted > SILENCE_MS &&
        this.preset < PRESETS.length - 1
      ) {
        log(`EEG but no optical data with ${PRESETS[this.preset]}`);
        this.preset++;
        await this.startStream();
      }
    } catch (error) {
      log(`Restart failed: ${describe(error)}`);
    }
  }

  private tally(): string {
    return [...this.counts].map(([type, n]) => `${type} ${n}`).join(', ') || 'none';
  }

  private handleDrop = (): void => {
    log(`Connection dropped, packets: ${this.tally()}`);
    this.teardown();
    if (this.wanted && this.live) void this.reconnect();
  };

  private reconnecting = false;

  private async reconnect(): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.onState('reconnecting');
    try {
      for (let attempt = 1; attempt <= MAX_RECONNECTS && this.wanted; attempt++) {
        await wait(Math.min(8000, 800 * attempt));
        if (!this.wanted) return;
        try {
          await this.open();
          log('Reconnected');
          this.onState('streaming');
          return;
        } catch (error) {
          log(`Reconnect ${attempt} failed: ${describe(error)}`);
          this.teardown();
        }
      }
      if (this.wanted) {
        this.wanted = this.live = false;
        this.onState('idle');
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private teardown(): void {
    clearInterval(this.watchdog);
    for (const [characteristic, listener] of this.listeners) {
      characteristic.removeEventListener('characteristicvaluechanged', listener);
    }
    this.listeners = [];
    this.control = null;
  }
}

const describe = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

function explain(error: unknown): Error {
  log(`Connect failed: ${describe(error)}`);
  if (error instanceof HeadbandError) return error;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'NotFoundError' && /adapter/i.test(message)) {
    return new HeadbandError('Bluetooth is off, or this computer has none. Turn it on and try again.');
  }
  if (name === 'NotFoundError' || name === 'AbortError') {
    return new HeadbandError('No headband was chosen.');
  }
  if (name === 'SecurityError') {
    return new HeadbandError(
      'The browser blocked Bluetooth on this page. Open Dipper from a file, localhost or an https address.',
    );
  }
  return new HeadbandError(
    "Couldn't connect to the headband. Close the official Muse app if it's running, since the headband talks to one app at a time. Then turn the headband off and on, and try again.",
  );
}
