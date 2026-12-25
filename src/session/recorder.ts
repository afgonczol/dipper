import { EEG_RATE, IMU_RATE, PPG_RATE, type Reading } from '../device/protocol';

export const STREAMS = {
  eeg: { rate: EEG_RATE, columns: ['TP9', 'AF7', 'AF8', 'TP10'], perPacket: 12 },
  ppg: { rate: PPG_RATE, columns: ['ambient', 'infrared', 'red'], perPacket: 6 },
  accel: { rate: IMU_RATE, columns: ['x', 'y', 'z'], perPacket: 3 },
  gyro: { rate: IMU_RATE, columns: ['x', 'y', 'z'], perPacket: 3 },
} as const;
export type StreamName = keyof typeof STREAMS;
export const STREAM_NAMES = Object.keys(STREAMS) as StreamName[];

/** A stretch of raw samples, one array per column. NaN marks lost samples. */
export type RawChunk = Record<StreamName, Float32Array[]>;

interface Column {
  values: number[];
  /** Samples written since the session began, including flushed ones. */
  written: number;
  next: number | null;
}

/**
 * Lines the raw streams up on the session clock. Packet counters place each
 * sample exactly, so gaps stay gaps and columns stay in step.
 */
export class RawRecorder {
  private columns = {} as Record<StreamName, Column[]>;
  private starts: Partial<Record<StreamName, number>> = {};

  constructor() {
    for (const name of STREAM_NAMES) {
      this.columns[name] = STREAMS[name].columns.map(() => ({ values: [], written: 0, next: null }));
    }
  }

  /** Call when the stream starts, resumes or reconnects, with the session time. */
  sync(elapsedSeconds: number): void {
    this.starts = {};
    for (const name of STREAM_NAMES) {
      const target = Math.round(elapsedSeconds * STREAMS[name].rate);
      for (const column of this.columns[name]) {
        while (column.written < target) this.write(column, NaN);
        column.next = null;
      }
    }
  }

  add(reading: Reading): void {
    if (reading.type === 'battery') return;
    const name: StreamName = reading.type;
    const { perPacket } = STREAMS[name];
    // Begin every column on the same packet number, whichever arrives first.
    const start = (this.starts[name] ??= (reading.index + 1) & 0xffff);
    if (reading.type === 'eeg' || reading.type === 'ppg') {
      const column = this.columns[name][reading.channel];
      this.place(column, reading.index, start, perPacket, reading.samples);
    } else {
      this.columns[name].forEach((column, axis) =>
        this.place(column, reading.index, start, perPacket, reading.samples.map((s) => s[axis])),
      );
    }
  }

  private place(column: Column, index: number, start: number, perPacket: number, samples: number[]): void {
    const expected = column.next ?? start;
    const ahead = (index - expected) & 0xffff;
    if (ahead >= 0x8000) return;
    if (ahead < 2048) for (let i = 0; i < ahead * perPacket; i++) this.write(column, NaN);
    for (const v of samples) this.write(column, v);
    column.next = (index + 1) & 0xffff;
  }

  private write(column: Column, value: number): void {
    column.values.push(value);
    column.written++;
  }

  /** Hands over what has accumulated and starts a new chunk. */
  take(): RawChunk | null {
    let any = false;
    const chunk = {} as RawChunk;
    for (const name of STREAM_NAMES) {
      // Only take rows every column has, so chunks stay rectangular.
      const rows = Math.min(...this.columns[name].map((c) => c.values.length));
      any ||= rows > 0;
      chunk[name] = this.columns[name].map((c) => Float32Array.from(c.values.splice(0, rows)));
    }
    return any ? chunk : null;
  }
}
