import type { Headband, LinkState } from './headband';
import {
  ACCEL, EEG, EEG_PER_PACKET, EEG_RATE, GYRO, IMU_PER_PACKET, IMU_RATE, PPG, PPG_PER_PACKET, PPG_RATE,
  TELEMETRY, decode, encodeBattery, encodeEeg, encodeImu, encodePpg, type Reading, type Vec3,
} from './protocol';

/** Small seeded generator so tests get the same "brain" every time. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimulatorOptions {
  seed?: number;
  heartRate?: number;
  breathsPerMinute?: number;
  alphaHz?: number;
  /** 0 busy to 1 calm. Left out, the simulated wearer drifts between the two. */
  calm?: number;
}

/**
 * A pretend headband for trying the app without hardware. It synthesises
 * plausible signals, packs them into real Muse packets, and decodes them again.
 */
export class SimulatedHeadband implements Headband {
  readonly simulated = true;
  readonly name = 'Simulated';
  onReading: (reading: Reading) => void = () => {};
  onState: (state: LinkState) => void = () => {};

  calm: number | undefined;
  /** Channels listed here behave like an electrode that isn't touching skin. */
  loose = new Set<number>();
  /** Set above zero to shake the head. */
  shaking = 0;

  private rand: () => number;
  private heartRate: number;
  private breathHz: number;
  private alphaHz: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private clock = 0;
  private sent = { eeg: 0, ppg: 0, imu: 0, battery: 0 };
  private eegCount = 0;
  private ppgCount = 0;
  private imuCount = 0;
  private slow = [0, 0, 0, 0];
  private slower = [0, 0, 0, 0];
  private alphaGain = 1;
  private drift = 0.5;
  private beatPhase = 0;
  private nextBlink = 6;
  private blinkAt = -9;

  constructor(options: SimulatorOptions = {}) {
    this.rand = random(options.seed ?? Math.floor(Math.random() * 1e9));
    this.heartRate = options.heartRate ?? 63;
    this.breathHz = (options.breathsPerMinute ?? 9) / 60;
    this.alphaHz = options.alphaHz ?? 10.2;
    this.calm = options.calm;
  }

  async connect(): Promise<void> {
    this.onState('connecting');
    await new Promise((done) => setTimeout(done, 400));
    this.onState('streaming');
    let last = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      this.advance(Math.min(2, (now - last) / 1000));
      last = now;
    }, 40);
  }

  async disconnect(): Promise<void> {
    clearInterval(this.timer);
    this.onState('idle');
  }

  /** Emits every packet due in the next `seconds`. Tests call this directly. */
  advance(seconds: number): void {
    this.clock += seconds;
    while ((this.sent.eeg + 1) * EEG_PER_PACKET <= this.clock * EEG_RATE) this.emitEeg();
    while ((this.sent.ppg + 1) * PPG_PER_PACKET <= this.clock * PPG_RATE) this.emitPpg();
    while ((this.sent.imu + 1) * IMU_PER_PACKET <= this.clock * IMU_RATE) this.emitImu();
    while (this.sent.battery * 10 <= this.clock) {
      this.emit(TELEMETRY, encodeBattery(this.sent.battery, 82 - this.clock / 400));
      this.sent.battery++;
    }
  }

  private emit(id: string, view: DataView): void {
    const reading = decode(id, view);
    if (reading) this.onReading(reading);
  }

  private gauss(): number {
    return Math.sqrt(-2 * Math.log(1 - this.rand())) * Math.cos(2 * Math.PI * this.rand());
  }

  private emitEeg(): void {
    const channels = EEG.map(() => new Float64Array(EEG_PER_PACKET));
    for (let i = 0; i < EEG_PER_PACKET; i++) {
      const t = this.eegCount++ / EEG_RATE;
      const calm = this.calm ?? this.drifting(t);
      // Alpha waxes and wanes in spindles rather than humming steadily.
      this.alphaGain += (1 + 0.5 * this.gauss() - this.alphaGain) * 0.01;
      const alpha =
        (3 + 11 * calm) * Math.max(0.2, this.alphaGain) * Math.sin(2 * Math.PI * this.alphaHz * t);
      if (t > this.nextBlink) {
        this.blinkAt = t;
        this.nextBlink = t + 5 + this.rand() * (4 + 14 * calm);
      }
      const blink = 130 * Math.exp(-(((t - this.blinkAt - 0.12) / 0.06) ** 2));
      for (let ch = 0; ch < 4; ch++) {
        const frontal = ch === 1 || ch === 2;
        this.slow[ch] = 0.97 * this.slow[ch] + this.gauss() * 1.7;
        this.slower[ch] = 0.8 * this.slower[ch] + this.gauss() * (2.6 - 1.3 * calm);
        let v =
          this.slow[ch] + this.slower[ch] + alpha * (frontal ? 0.55 : 1) +
          this.gauss() * (2.2 - calm) + 1.2 * Math.sin(2 * Math.PI * 60 * t + ch);
        if (frontal) v += blink;
        if (this.loose.has(ch)) v = 420 * Math.sin(2 * Math.PI * 60 * t) + 160 * this.gauss();
        channels[ch][i] = v;
      }
    }
    channels.forEach((samples, ch) => this.emit(EEG[ch], encodeEeg(this.sent.eeg, samples)));
    this.sent.eeg++;
  }

  private drifting(t: number): number {
    const target = 0.5 + 0.32 * Math.sin(t / 17) + 0.26 * Math.sin(t / 7.3 + 1) + 0.16 * Math.min(1, t / 240);
    this.drift += (Math.max(0, Math.min(1, target)) - this.drift) * 0.002;
    return this.drift;
  }

  private emitPpg(): void {
    const infrared = new Float64Array(PPG_PER_PACKET);
    const red = new Float64Array(PPG_PER_PACKET);
    const ambient = new Float64Array(PPG_PER_PACKET);
    for (let i = 0; i < PPG_PER_PACKET; i++) {
      const t = this.ppgCount++ / PPG_RATE;
      const breath = Math.sin(2 * Math.PI * this.breathHz * t);
      // Heart rate rises a little on the in-breath (sinus arrhythmia).
      this.beatPhase += (this.heartRate + 3.5 * breath) / 60 / PPG_RATE;
      const phase = this.beatPhase % 1;
      const pulse =
        Math.exp(-(((phase - 0.18) / 0.075) ** 2)) + 0.35 * Math.exp(-(((phase - 0.45) / 0.09) ** 2));
      // More blood absorbs more light, so each beat is a dip.
      infrared[i] = 210000 - 1500 * pulse + 900 * breath + 60 * this.gauss();
      red[i] = 95000 - 420 * pulse + 300 * breath + 60 * this.gauss();
      ambient[i] = 3000 + 40 * this.gauss();
    }
    [ambient, infrared, red].forEach((s, ch) => this.emit(PPG[ch], encodePpg(this.sent.ppg, s)));
    this.sent.ppg++;
  }

  private emitImu(): void {
    const accel: Vec3[] = [];
    const gyro: Vec3[] = [];
    for (let i = 0; i < IMU_PER_PACKET; i++) {
      const t = this.imuCount++ / IMU_RATE;
      const breath = Math.sin(2 * Math.PI * this.breathHz * t);
      const shake = this.shaking * Math.sin(2 * Math.PI * 2.3 * t);
      accel.push([
        0.09 + 0.006 * breath + 0.0015 * this.gauss() + 0.12 * shake,
        0.02 + 0.0015 * this.gauss(),
        0.99 + 0.0015 * this.gauss(),
      ]);
      gyro.push([0.15 * this.gauss() + 40 * shake, 0.15 * this.gauss(), 0.15 * this.gauss()]);
    }
    this.emit(ACCEL, encodeImu('accel', this.sent.imu, accel));
    this.emit(GYRO, encodeImu('gyro', this.sent.imu, gyro));
    this.sent.imu++;
  }
}
