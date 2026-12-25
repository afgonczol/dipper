import { IMU_PER_PACKET, IMU_RATE, type Vec3 } from '../device/protocol';
import { PacketClock, Ring, clamp } from './basics';

const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/** Maps a value to 100 at or below `quiet` and 0 at or above `busy`, on a log scale. */
const settle = (value: number, quiet: number, busy: number) =>
  100 * clamp(1 - Math.log(Math.max(value, 1e-6) / quiet) / Math.log(busy / quiet), 0, 1);

export class MotionAnalyzer {
  /** Where "down" is, once hand-shake speeds are averaged out. */
  gravity: Vec3 | null = null;
  private reference: Vec3 | null = null;
  private jolt = 0;
  private spin = 0;
  private clocks = { accel: new PacketClock(), gyro: new PacketClock() };
  /** Forward tilt over the last minute, which carries the breath. */
  tilt = new Ring(60 * IMU_RATE);
  side = new Ring(60 * IMU_RATE);

  push(kind: 'accel' | 'gyro', index: number, samples: Vec3[]): number {
    const gap = this.clocks[kind].gapBefore(index);
    if (gap < 0) return 0;
    const missing = Math.min(gap * IMU_PER_PACKET, 10 * IMU_RATE);
    if (kind === 'accel') {
      for (let i = 0; i < missing; i++) this.accel(samples[0]);
      for (const s of samples) this.accel(s);
    } else {
      for (const s of samples) this.spin += (Math.min(200, length(s)) - this.spin) * 0.04;
    }
    return missing;
  }

  private accel(s: Vec3): void {
    this.gravity ??= [...s];
    const g = this.gravity;
    const jolt = Math.hypot(s[0] - g[0], s[1] - g[1], s[2] - g[2]);
    for (let i = 0; i < 3; i++) g[i] += (s[i] - g[i]) * 0.02;
    this.jolt += (jolt - this.jolt) * 0.04;
    this.tilt.push(s[0]);
    this.side.push(s[1]);
  }

  /** 100 is as still as a seated person gets, 0 is clearly moving. */
  stillness(): number | null {
    if (!this.gravity) return null;
    return Math.min(settle(this.jolt, 0.012, 0.12), settle(this.spin, 1.5, 25));
  }

  /** Remember the current posture as the one to hold. */
  setReference(): void {
    this.reference = this.gravity && [...this.gravity];
  }

  /** Degrees the head has tilted away from the reference posture. */
  lean(): number | null {
    const [a, b] = [this.gravity, this.reference];
    if (!a || !b) return null;
    const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (length(a) * length(b) || 1);
    return (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI;
  }
}
