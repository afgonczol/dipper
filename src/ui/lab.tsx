import { useEffect, useRef } from 'preact/hooks';
import { EEG_NAMES, EEG_PLACES, EEG_RATE } from '../device/protocol';
import { BAND_NAMES, BANDS } from '../dsp/eeg';
import { ConnectPanel, HeadMap } from './headband';
import { BAND_COLORS } from './report';
import { connected, monitor, vitals } from './state';

/** A canvas redrawn about 30 times a second. */
function Live({ draw, label, height }: { draw: (c: CanvasRenderingContext2D, w: number, h: number, ink: (name: string) => string) => void; label: string; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const c = canvas.getContext('2d')!;
    const style = getComputedStyle(canvas);
    const ink = (name: string) => style.getPropertyValue(name).trim();
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (now - last < 31) return;
      last = now;
      const ratio = Math.min(2, devicePixelRatio || 1);
      const [w, h] = [canvas.clientWidth, canvas.clientHeight];
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.setTransform(ratio, 0, 0, ratio, 14 * ratio, 10 * ratio);
      c.font = `13px ${style.fontFamily}`;
      draw(c, w - 28, h - 20, ink);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={ref} style={{ height: `${height}px` }} role="img" aria-label={label} />;
}

const SECONDS = 5;
const SPAN_UV = 120;

function traces(c: CanvasRenderingContext2D, w: number, h: number, ink: (name: string) => string): void {
  const row = h / 4;
  const left = 46;
  monitor.eeg.channels.forEach((channel, i) => {
    const middle = row * (i + 0.5);
    c.strokeStyle = ink('--line');
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(left, middle);
    c.lineTo(w, middle);
    c.stroke();
    c.fillStyle = ink('--mist');
    c.fillText(EEG_NAMES[i], 0, middle + 4);
    const data = channel.display.last(SECONDS * EEG_RATE);
    c.strokeStyle = ink('--foam');
    c.lineWidth = 1.3;
    c.beginPath();
    const missing = SECONDS * EEG_RATE - data.length;
    for (let k = 0; k < data.length; k++) {
      const y = middle - Math.max(-0.5, Math.min(0.5, data[k] / SPAN_UV)) * row * 0.96;
      c.lineTo(left + ((k + missing) / (SECONDS * EEG_RATE)) * (w - left), y);
    }
    c.stroke();
  });
}

const held = new Float64Array(EEG_RATE + 1);

function spectrum(c: CanvasRenderingContext2D, w: number, h: number, ink: (name: string) => string): void {
  const densities = monitor.eeg.density.filter((d, i) => d && vitals.value.frame?.channels[i].bands);
  const x = (hz: number) => 34 + ((hz - 1) / 43) * (w - 34);
  const y = (power: number) => {
    const db = Math.log10(Math.max(power, 1e-4));
    return h - 22 - ((db + 2) / 4) * (h - 40);
  };
  c.lineWidth = 1;
  c.fillStyle = ink('--mist');
  for (const [db, text] of [[2, '100'], [0, '1'], [-2, '0.01']] as const) {
    c.strokeStyle = ink('--line');
    c.beginPath();
    c.moveTo(34, y(10 ** db));
    c.lineTo(w, y(10 ** db));
    c.stroke();
    c.fillText(text, 0, y(10 ** db) + 4);
  }
  for (const b of BAND_NAMES) {
    const [lo, hi] = BANDS[b];
    c.fillStyle = ink(`--c${BAND_NAMES.indexOf(b) + 1}`);
    c.fillRect(x(lo) + 1, h - 18, x(hi) - x(lo) - 2, 3);
    c.fillStyle = ink('--mist');
    if (x(hi) - x(lo) > 34) c.fillText(b, x(lo) + 3, h - 3);
  }
  if (!densities.length) return;
  c.strokeStyle = ink('--foam');
  c.lineWidth = 2;
  c.lineJoin = 'round';
  c.beginPath();
  for (let k = 2; k <= 88; k++) {
    const now = densities.reduce((s, d) => s + d![k], 0) / densities.length;
    held[k] += (now - held[k]) * 0.06;
    c.lineTo(x(k / 2), y(held[k]));
  }
  c.stroke();
}

function pulse(c: CanvasRenderingContext2D, w: number, h: number, ink: (name: string) => string): void {
  const data = monitor.heart.active.recentWave(6);
  if (data.length < 20) return;
  let top = 1;
  for (const v of data) top = Math.max(top, Math.abs(v));
  c.strokeStyle = ink('--c2');
  c.lineWidth = 2;
  c.lineJoin = 'round';
  c.beginPath();
  data.forEach((v, i) => c.lineTo((i / (data.length - 1)) * w, h / 2 - (v / top) * h * 0.44));
  c.stroke();
}

export function Lab() {
  if (!connected.value) {
    return (
      <main class="lab">
        <h1>Lab</h1>
        <p class="lede">Watch the raw signals live: each electrode, the spectrum, your pulse and your posture.</p>
        <ConnectPanel />
      </main>
    );
  }
  const v = vitals.value;
  const relative = v.frame?.relative;
  const loss = monitor.eeg.loss;
  return (
    <main class="lab">
      <h1>Lab</h1>
      <div class="bench">
        <section class="wide">
          <h2>EEG</h2>
          <Live draw={traces} height={300} label={`Live EEG from ${EEG_PLACES.join(', ')}`} />
          <p class="hint">Last {SECONDS} seconds, {SPAN_UV} µV per row, filtered 1 to 45 Hz. Blink and clench your jaw to see what those look like.</p>
        </section>
        <section>
          <h2>Contact</h2>
          <HeadMap />
        </section>
        <section class="wide">
          <h2>Spectrum</h2>
          <Live draw={spectrum} height={210} label="Live power spectrum from 1 to 44 Hz" />
          <p class="hint">µV² per Hz. Close your eyes for ten seconds and look for a bump near 10 Hz: that's alpha.</p>
        </section>
        <section>
          <h2>Bands</h2>
          <ul class="bars">
            {BAND_NAMES.map((b) => (
              <li key={b}>
                <span>{b[0].toUpperCase() + b.slice(1)}</span>
                <span class="track"><i style={{ width: `${(relative?.[b] ?? 0) * 100}%`, background: BAND_COLORS[b] }} /></span>
                <b>{relative ? `${Math.round(relative[b] * 100)}%` : '–'}</b>
              </li>
            ))}
          </ul>
        </section>
        <section class="wide">
          <h2>Pulse</h2>
          <Live draw={pulse} height={110} label="Live pulse wave" />
        </section>
        <section>
          <h2>Body</h2>
          <dl class="figures small">
            <div class="figure"><dt>Heart rate</dt><dd>{v.heart ? Math.round(v.heart) : '–'}<small> bpm</small></dd></div>
            <div class="figure"><dt>Breathing</dt><dd>{v.breath ? v.breath.toFixed(1) : '–'}<small> a minute</small></dd></div>
            <div class="figure"><dt>Stillness</dt><dd>{v.stillness !== null ? Math.round(v.stillness) : '–'}<small> / 100</small></dd></div>
            <div class="figure"><dt>Lost packets</dt><dd>{(loss * 100).toFixed(loss && loss < 0.1 ? 1 : 0)}<small> %</small></dd></div>
          </dl>
        </section>
      </div>
      <p class="hint">To record what you see here, run a Timer session. It saves every raw sample.</p>
    </main>
  );
}
