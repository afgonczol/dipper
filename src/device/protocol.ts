/**
 * The Muse 2 Bluetooth LE wire format.
 *
 * Interaxon doesn't publish this; it was worked out by the community. The
 * constants here match muse-js (Uri Shaked, MIT) and muselsl (Alexandre
 * Barachant, BSD-3), and tests/protocol.test.ts checks our decoding against
 * muse-js itself.
 */

export const MUSE_SERVICE = 0xfe8d;

const uuid = (short: string) => `273e${short}-4c4d-454d-96be-f03bac821358`;

export const CONTROL = uuid('0001');
export const TELEMETRY = uuid('000b');
export const GYRO = uuid('0009');
export const ACCEL = uuid('000a');
/** TP9 (left ear), AF7 (left forehead), AF8 (right forehead), TP10 (right ear). */
export const EEG = [uuid('0003'), uuid('0004'), uuid('0005'), uuid('0006')];
/** Ambient, infrared, red on the Muse 2. */
export const PPG = [uuid('000f'), uuid('0010'), uuid('0011')];
/** Only the Muse S Athena has this one; it speaks a different, multiplexed format. */
export const ATHENA_DATA = uuid('0013');

export const EEG_NAMES = ['TP9', 'AF7', 'AF8', 'TP10'] as const;
export const EEG_PLACES = ['Left ear', 'Left forehead', 'Right forehead', 'Right ear'] as const;
export const PPG_NAMES = ['ambient', 'infrared', 'red'] as const;

export const EEG_RATE = 256;
export const EEG_PER_PACKET = 12;
export const PPG_RATE = 64;
export const PPG_PER_PACKET = 6;
export const IMU_RATE = 52;
export const IMU_PER_PACKET = 3;

const EEG_UV_PER_COUNT = 0.48828125;
const EEG_MIDPOINT = 0x800;
const ACCEL_G_PER_COUNT = 0.0000610352;
const GYRO_DPS_PER_COUNT = 0.0074768;

export type Vec3 = [number, number, number];

export type Reading =
  | { type: 'eeg'; channel: number; index: number; samples: number[] }
  | { type: 'ppg'; channel: number; index: number; samples: number[] }
  | { type: 'accel' | 'gyro'; index: number; samples: Vec3[] }
  | { type: 'battery'; percent: number };

/** `[length][ascii command]\n`, where length counts everything after itself. */
export function encodeCommand(command: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(command.length + 2);
  out[0] = command.length + 1;
  for (let i = 0; i < command.length; i++) out[i + 1] = command.charCodeAt(i);
  out[out.length - 1] = 0x0a;
  return out;
}

/** Reassembles the JSON objects the headband sends back in 20-byte pieces. */
export class ControlParser {
  private buffer = '';

  push(data: DataView): Record<string, unknown>[] {
    const length = Math.min(data.getUint8(0), data.byteLength - 1);
    for (let i = 1; i <= length; i++) this.buffer += String.fromCharCode(data.getUint8(i));
    const messages: Record<string, unknown>[] = [];
    for (let end = this.buffer.indexOf('}'); end >= 0; end = this.buffer.indexOf('}')) {
      const start = this.buffer.indexOf('{');
      const text = this.buffer.slice(Math.max(0, start), end + 1);
      this.buffer = this.buffer.slice(end + 1);
      try {
        messages.push(JSON.parse(text));
      } catch {
        // A lost fragment garbles one reply; the next one starts clean.
      }
    }
    return messages;
  }
}

function readImu(data: DataView, scale: number): Vec3[] {
  const samples: Vec3[] = [];
  for (let at = 2; at + 6 <= data.byteLength; at += 6) {
    samples.push([
      data.getInt16(at) * scale,
      data.getInt16(at + 2) * scale,
      data.getInt16(at + 4) * scale,
    ]);
  }
  return samples;
}

/** Turns one notification into a reading, or null if it isn't one we know. */
export function decode(characteristic: string, data: DataView): Reading | null {
  if (data.byteLength < 4) return null;
  const index = data.getUint16(0);

  const eeg = EEG.indexOf(characteristic);
  if (eeg >= 0) {
    const samples: number[] = [];
    // Pairs of 12-bit samples packed into three bytes.
    for (let at = 2; at + 3 <= data.byteLength; at += 3) {
      const a = data.getUint8(at);
      const b = data.getUint8(at + 1);
      const c = data.getUint8(at + 2);
      samples.push(
        ((a << 4) | (b >> 4)) * EEG_UV_PER_COUNT - EEG_MIDPOINT * EEG_UV_PER_COUNT,
        (((b & 0xf) << 8) | c) * EEG_UV_PER_COUNT - EEG_MIDPOINT * EEG_UV_PER_COUNT,
      );
    }
    return { type: 'eeg', channel: eeg, index, samples };
  }

  const ppg = PPG.indexOf(characteristic);
  if (ppg >= 0) {
    const samples: number[] = [];
    for (let at = 2; at + 3 <= data.byteLength; at += 3) {
      samples.push((data.getUint8(at) << 16) | (data.getUint8(at + 1) << 8) | data.getUint8(at + 2));
    }
    return { type: 'ppg', channel: ppg, index, samples };
  }

  if (characteristic === ACCEL) return { type: 'accel', index, samples: readImu(data, ACCEL_G_PER_COUNT) };
  if (characteristic === GYRO) return { type: 'gyro', index, samples: readImu(data, GYRO_DPS_PER_COUNT) };
  if (characteristic === TELEMETRY) {
    return { type: 'battery', percent: Math.min(100, data.getUint16(2) / 512) };
  }
  return null;
}

// Encoders, used by the simulated headband so that practice data travels
// through exactly the same decoding as the real thing.

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function encodeEeg(index: number, microvolts: ArrayLike<number>): DataView {
  const view = new DataView(new ArrayBuffer(2 + (EEG_PER_PACKET * 3) / 2));
  view.setUint16(0, index & 0xffff);
  const count = (v: number) => clamp(Math.round(v / EEG_UV_PER_COUNT) + EEG_MIDPOINT, 0, 0xfff);
  for (let i = 0; i < EEG_PER_PACKET; i += 2) {
    const a = count(microvolts[i]);
    const b = count(microvolts[i + 1]);
    const at = 2 + (i * 3) / 2;
    view.setUint8(at, a >> 4);
    view.setUint8(at + 1, ((a & 0xf) << 4) | (b >> 8));
    view.setUint8(at + 2, b & 0xff);
  }
  return view;
}

export function encodePpg(index: number, counts: ArrayLike<number>): DataView {
  const view = new DataView(new ArrayBuffer(2 + PPG_PER_PACKET * 3));
  view.setUint16(0, index & 0xffff);
  for (let i = 0; i < PPG_PER_PACKET; i++) {
    const v = clamp(Math.round(counts[i]), 0, 0xffffff);
    view.setUint8(2 + i * 3, v >> 16);
    view.setUint8(3 + i * 3, (v >> 8) & 0xff);
    view.setUint8(4 + i * 3, v & 0xff);
  }
  return view;
}

export function encodeImu(kind: 'accel' | 'gyro', index: number, samples: Vec3[]): DataView {
  const scale = kind === 'accel' ? ACCEL_G_PER_COUNT : GYRO_DPS_PER_COUNT;
  const view = new DataView(new ArrayBuffer(2 + IMU_PER_PACKET * 6));
  view.setUint16(0, index & 0xffff);
  samples.forEach((sample, i) =>
    sample.forEach((v, axis) =>
      view.setInt16(2 + i * 6 + axis * 2, clamp(Math.round(v / scale), -0x8000, 0x7fff)),
    ),
  );
  return view;
}

export function encodeBattery(index: number, percent: number): DataView {
  const view = new DataView(new ArrayBuffer(10));
  view.setUint16(0, index & 0xffff);
  view.setUint16(2, Math.round(percent * 512));
  return view;
}
