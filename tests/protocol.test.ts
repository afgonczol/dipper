import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  ACCEL, CONTROL, ControlParser, EEG, GYRO, PPG, TELEMETRY, decode, encodeBattery, encodeCommand,
  encodeEeg, encodeImu, encodePpg, type Vec3,
} from '../src/device/protocol';

// muse-js has been run against real headbands for years, so it is the referee.
const require = createRequire(import.meta.url);
const museParse = require('muse-js/dist/lib/muse-parse.js');
const museUtils = require('muse-js/dist/lib/muse-utils.js');

const randomPacket = (length: number) =>
  new DataView(Uint8Array.from({ length }, () => Math.floor(Math.random() * 256)).buffer);
const body = (view: DataView) => new Uint8Array(view.buffer).subarray(2);

describe('decoding agrees with muse-js', () => {
  it('EEG', () => {
    for (let i = 0; i < 200; i++) {
      const packet = randomPacket(20);
      const channel = i % 4;
      const got = decode(EEG[channel], packet);
      expect(got).toMatchObject({ type: 'eeg', channel, index: packet.getUint16(0) });
      const want: number[] = museParse.decodeEEGSamples(body(packet));
      expect(want).toHaveLength(12);
      (got as { samples: number[] }).samples.forEach((v, k) => expect(v).toBeCloseTo(want[k], 9));
    }
  });

  it('PPG', () => {
    for (let i = 0; i < 100; i++) {
      const packet = randomPacket(20);
      const got = decode(PPG[i % 3], packet) as { samples: number[] };
      expect(got.samples).toEqual(museParse.decodePPGSamples(body(packet)));
      expect(got.samples).toHaveLength(6);
    }
  });

  it('motion', () => {
    const pairs = [[ACCEL, museParse.parseAccelerometer], [GYRO, museParse.parseGyroscope]] as const;
    for (const [id, parse] of pairs) {
      const packet = randomPacket(20);
      const got = decode(id, packet) as { samples: Vec3[] };
      const want = parse(packet).samples.map((s: { x: number; y: number; z: number }) => [s.x, s.y, s.z]);
      expect(got.samples).toEqual(want);
    }
  });

  it('battery', () => {
    const packet = encodeBattery(3, 71.5);
    expect(decode(TELEMETRY, packet)).toEqual({ type: 'battery', percent: museParse.parseTelemetry(packet).batteryLevel });
  });

  it('commands', () => {
    for (const command of ['h', 's', 'd', 'v1', 'p21', 'p50']) {
      expect([...encodeCommand(command)]).toEqual([...museUtils.encodeCommand(command)]);
    }
  });
});

describe('encoding for the simulator', () => {
  it('survives a round trip', () => {
    const eeg = Array.from({ length: 12 }, (_, i) => i * 13.7 - 80);
    (decode(EEG[2], encodeEeg(7, eeg)) as { samples: number[] }).samples.forEach((v, i) =>
      expect(Math.abs(v - eeg[i])).toBeLessThan(0.25),
    );
    const ppg = [0, 1, 70000, 210123, 0xffffff, 5];
    expect((decode(PPG[1], encodePpg(1, ppg)) as { samples: number[] }).samples).toEqual(ppg);
    const accel: Vec3[] = [[0.1, -0.2, 0.98], [0, 0, 1], [-1, 0.5, 0.25]];
    (decode(ACCEL, encodeImu('accel', 1, accel)) as { samples: Vec3[] }).samples.forEach((s, i) =>
      s.forEach((v, axis) => expect(v).toBeCloseTo(accel[i][axis], 3)),
    );
  });
});

describe('control replies', () => {
  const pieces = (text: string) => {
    const out: DataView[] = [];
    for (let i = 0; i < text.length; i += 19) {
      const part = text.slice(i, i + 19);
      const bytes = new Uint8Array(20).fill(0x41);
      bytes[0] = part.length;
      bytes.set(new TextEncoder().encode(part), 1);
      out.push(new DataView(bytes.buffer));
    }
    return out;
  };

  it('joins 20-byte pieces into JSON', () => {
    const parser = new ControlParser();
    const text = '{"rc":0,"fw":"1.2.13","hw":"00.6","bp":87.5,"tp":"consumer"}{"rc":0}';
    expect(pieces(text).flatMap((p) => parser.push(p))).toEqual([
      { rc: 0, fw: '1.2.13', hw: '00.6', bp: 87.5, tp: 'consumer' }, { rc: 0 },
    ]);
  });

  it('recovers after a lost piece', () => {
    const parser = new ControlParser();
    const broken = pieces('{"rc":0,"fw":"1.2.13","hw":"00.6","bp":87.5}');
    broken.splice(1, 1);
    broken.forEach((p) => parser.push(p));
    expect(pieces('{"rc":0}').flatMap((p) => parser.push(p))).toEqual([{ rc: 0 }]);
  });
});

it('ignores characteristics and packets it does not understand', () => {
  expect(decode(CONTROL, randomPacket(20))).toBeNull();
  expect(decode(EEG[0], randomPacket(2))).toBeNull();
});
