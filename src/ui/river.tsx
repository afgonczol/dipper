import { useEffect, useRef } from 'preact/hooks';

/** What the scene needs to know on each frame. */
export interface Weather {
  /** 0 glassy to 1 rapids. */
  level: number;
  /** Whether the dipper is on its stone. */
  bird: boolean;
  /** 0 to 1 lungs, or null when there's no pacer. */
  breath: number | null;
  /** Counts up on each heartbeat; every change sends out a ripple. */
  beat: number;
  dusk: boolean;
}

interface Palette {
  sky: [string, string];
  sun: string;
  hills: string[];
  water: [number[], number[]];
  glint: string;
  stone: [string, string, string];
}

// The last water colour is the page's own background, so the river runs into the app.
const DAY: Palette = {
  sky: ['#c3d6c8', '#ecefdc'],
  sun: '#fbf8e6',
  hills: ['#a9c6b8', '#7aa598', '#4a7f76', '#2b5f59'],
  water: [[124, 168, 158], [15, 42, 42]],
  glint: '#eef3ea',
  stone: ['#7d857b', '#565f59', '#a7ada0'],
};
const DUSK: Palette = {
  sky: ['#10292c', '#3c625c'],
  sun: '#dbe3cb',
  hills: ['#33574f', '#264842', '#1b3935', '#142d2b'],
  water: [[52, 92, 86], [9, 27, 28]],
  glint: '#cfdfd2',
  stone: ['#4c5650', '#333c38', '#6d776c'],
};

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

function drawBird(c: CanvasRenderingContext2D, x: number, y: number, size: number, bob: number, dusk: boolean): void {
  c.save();
  c.translate(x, y);
  c.scale(size / 100, size / 100);
  // Origin at the feet.
  c.translate(-54, -97 + bob * 5);
  const coat = dusk ? '#2c2521' : '#463a33';
  c.strokeStyle = dusk ? '#5e5349' : '#8a7a69';
  c.lineWidth = 3;
  c.lineCap = 'round';
  c.beginPath();
  for (const leg of [47, 60]) {
    c.moveTo(leg, 80 - bob * 2);
    c.lineTo(leg - 1, 96 - bob * 5);
    c.moveTo(leg - 7, 97 - bob * 5);
    c.lineTo(leg + 5, 97 - bob * 5);
  }
  c.stroke();
  // Body, round as a teapot, with the short tail cocked up behind.
  c.fillStyle = coat;
  c.fill(new Path2D('M23 30C22 18 33 10 45 12C57 14 62 23 66 31C74 35 84 36 93 31L107 21L112 27C106 38 101 46 97 54C92 74 73 86 52 85C33 84 22 70 23 52C23 44 23 37 23 30Z'));
  c.fillStyle = dusk ? '#5a3527' : '#8c4f35';
  c.fill(new Path2D('M26 62C33 68 47 69 60 66C62 74 58 82 50 85C36 83 28 74 26 62Z'));
  c.fillStyle = dusk ? '#d3dccb' : '#fbfaf0';
  c.fill(new Path2D('M23 35C30 33 41 35 47 41C54 48 58 58 58 66C46 70 33 68 26 62C22 54 22 44 23 35Z'));
  c.fillStyle = dusk ? '#211b18' : '#34291f';
  c.fill(new Path2D('M62 42C75 38 90 42 98 50C90 64 76 70 66 63C59 58 57 47 62 42Z'));
  c.fill(new Path2D('M25 24L7 28L24 32Z'));
  c.fillStyle = dusk ? '#d3dccb' : '#fbfaf0';
  c.beginPath();
  c.arc(37, 23, 3.1, 0, 7);
  c.fill();
  c.fillStyle = '#15110e';
  c.beginPath();
  c.arc(36.6, 23, 2, 0, 7);
  c.fill();
  c.restore();
}

export function River({ weather, class: className }: { weather: () => Weather; class?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const read = useRef(weather);
  read.current = weather;

  useEffect(() => {
    const canvas = ref.current!;
    const c = canvas.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let frame = 0;
    let last = 0;
    let level = read.current().level;
    let arrival = read.current().bird ? 1 : 0;
    let flow = 0;
    let beats = read.current().beat;
    const ripples: number[] = [];

    const resize = () => {
      const ratio = Math.min(2, devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint(performance.now(), 0);
    };

    const ridge = (base: number, tall: number, seed: number, colour: string) => {
      c.fillStyle = colour;
      c.beginPath();
      c.moveTo(0, height);
      for (let x = 0; x <= width + 16; x += 16) {
        const u = (x / Math.max(width, 700)) * 6;
        c.lineTo(x, base - tall * (0.5 + 0.32 * Math.sin(u * 0.9 + seed) + 0.2 * Math.sin(u * 2.1 + seed * 2.3) + 0.05 * Math.sin(u * 5.3 + seed)));
      }
      c.lineTo(width, height);
      c.fill();
    };

    const paint = (now: number, dt: number) => {
      const w = read.current();
      const p = w.dusk ? DUSK : DAY;
      level += (w.level - level) * Math.min(1, dt * 1.1);
      arrival += ((w.bird ? 1 : 0) - arrival) * Math.min(1, dt * 1.6);
      flow += dt * mix(0.35, 2.6, level);
      if (w.beat !== beats) {
        beats = w.beat;
        ripples.push(now);
      }

      const horizon = height * 0.5;
      const sky = c.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, p.sky[0]);
      sky.addColorStop(1, p.sky[1]);
      c.fillStyle = sky;
      c.fillRect(0, 0, width, height);

      // The sun breathes with the pacer.
      const unit = Math.min(width, height * 1.4);
      const size = w.breath === null ? Math.min(unit * 0.065, 58) : Math.min(unit, horizon * 2.6) * mix(0.05, 0.17, w.breath);
      c.fillStyle = p.sun;
      c.beginPath();
      c.arc(width * (w.breath === null ? 0.85 : 0.5), horizon * (w.breath === null ? 0.58 : 0.5), size, 0, 7);
      c.fill();

      ridge(horizon * 0.96, horizon * 0.42, 1.2, p.hills[0]);
      ridge(horizon * 0.99, horizon * 0.3, 3.9, p.hills[1]);
      ridge(horizon * 1.0, horizon * 0.19, 0.4, p.hills[2]);
      ridge(horizon * 1.02, horizon * 0.07, 5.2, p.hills[3]);

      const ribbons = 11;
      const deep = (k: number) => {
        const [a, b] = p.water;
        return `rgb(${a.map((v, i) => Math.round(mix(v, b[i], Math.min(1, k * 1.12)))).join(' ')})`;
      };
      const stoneX = width * (width < 620 ? 0.7 : 0.68);
      const stoneY = horizon + (height - horizon) * (width < 620 ? 0.3 : 0.46);
      const stoneSize = Math.min(width * 0.3, height * 0.36, 230);

      const crest = (i: number, x: number) => {
        const k = i / ribbons;
        const near = 0.35 + k * 1.4;
        const u = x / (90 * near + 40);
        const swell = Math.sin(u + flow * 1.3 + i * 1.7) * 0.6 + Math.sin(u * 2.3 - flow * 1.9 + i * 2.9) * 0.3;
        return (swell * mix(1.1, 10, level) - chop(i, x) * 21 * level ** 1.5) * near;
      };
      // Short peaked waves, 0 to 1, which gather in patches the way rough water does.
      const chop = (i: number, x: number) => {
        const u = x / (17 + (12 * i) / ribbons);
        const peak = 1 - Math.abs(Math.sin(u * 0.5 + flow * 0.9 + i * 2.1 + 0.5 * Math.sin(u * 0.23 + i)));
        return peak ** 1.6 * (0.55 + 0.45 * Math.sin(u * 0.13 - flow * 0.5 + i * 1.3));
      };
      for (let i = 0; i < ribbons; i++) {
        const k = i / ribbons;
        const y = horizon + (height - horizon) * (0.02 + 0.98 * k ** 1.35);
        c.fillStyle = deep(k);
        c.beginPath();
        c.moveTo(0, height);
        for (let x = 0; x <= width + 6; x += 6) c.lineTo(x, y + crest(i, x));
        c.lineTo(width, height);
        c.fill();

        // Broken light along each crest; more of it, and whiter, as the water wakes up.
        c.strokeStyle = p.glint;
        c.lineCap = 'round';
        const dashes = Math.ceil(width / 170);
        for (let d = 0; d < dashes; d++) {
          const seed = Math.sin(i * 91.7 + d * 47.3) * 0.5 + 0.5;
          const drift = (seed * width * 1.3 + d * 170 + flow * (10 + 34 * k)) % (width + 200) - 100;
          const long = (14 + 46 * seed) * (0.5 + k) * mix(1, 1.5, level);
          c.globalAlpha = mix(0.12, 0.6, level) * (0.35 + 0.65 * Math.sin(flow * 0.8 + seed * 20) ** 2) * (1 - k * 0.45);
          c.lineWidth = mix(1, 2.6, level) * (0.6 + k);
          c.beginPath();
          for (let s = 0; s <= 4; s++) c.lineTo(drift + (long * s) / 4, y + crest(i, drift + (long * s) / 4) + 1);
          c.stroke();
        }
        c.globalAlpha = 1;

        // Foam on the tallest peaks, once it's properly rough.
        const rough = Math.max(0, level - 0.45) / 0.55;
        if (rough > 0) {
          c.strokeStyle = p.glint;
          c.lineWidth = (1.2 + 2.6 * k) * (0.5 + 0.5 * rough);
          c.globalAlpha = rough * (0.75 - k * 0.35);
          c.beginPath();
          let drawing = false;
          for (let x = 0; x <= width + 6; x += 3) {
            const white = chop(i, x) > mix(0.95, 0.6, rough);
            if (white) c[drawing ? 'lineTo' : 'moveTo'](x, y + crest(i, x) + 1);
            drawing = white;
          }
          c.stroke();
          c.globalAlpha = 1;
        }

        // The stone stands among the ribbons, so nearer water laps over its foot.
        if (y <= stoneY && horizon + (height - horizon) * (0.02 + 0.98 * ((i + 1) / ribbons) ** 1.35) > stoneY) {
          for (const start of ripples) {
            const age = (now - start) / 1000;
            if (age > 2.6) continue;
            c.strokeStyle = p.glint;
            c.globalAlpha = 0.55 * (1 - age / 2.6);
            c.lineWidth = 1.6;
            c.beginPath();
            c.ellipse(stoneX, stoneY + stoneSize * 0.1, stoneSize * (0.55 + age * 0.62), stoneSize * (0.13 + age * 0.17), 0, 0, 7);
            c.stroke();
          }
          c.globalAlpha = 1;
          while (ripples.length && now - ripples[0] > 2600) ripples.shift();

          const s = stoneSize / 200;
          c.save();
          c.translate(stoneX, stoneY);
          c.scale(s, s);
          c.fillStyle = p.stone[0];
          c.fill(new Path2D('M-104 40C-112 8 -86 -22 -40 -32C4 -42 66 -36 92 -8C108 10 108 30 104 44Z'));
          c.fillStyle = p.stone[1];
          c.fill(new Path2D('M-20 40C-4 22 30 14 62 4C78 -2 90 -8 92 -8C108 10 108 30 104 44Z'));
          c.fillStyle = p.stone[2];
          c.fill(new Path2D('M-82 -4C-66 -20 -30 -30 4 -31C-22 -24 -50 -14 -66 2C-74 8 -84 4 -82 -4Z'));
          c.restore();

          if (arrival > 0.02) {
            const away = 1 - arrival;
            const x = stoneX - stoneSize * 0.06 + away * width * 0.55;
            const lift = Math.sin(arrival * Math.PI) * height * 0.1 + away * height * 0.16;
            // Dippers bob. It's how they got the name.
            const bob = arrival > 0.95 && !still.matches ? Math.max(0, Math.sin(now / 260)) * Math.max(0, Math.sin(now / 1900)) : 0;
            drawBird(c, x, stoneY - stoneSize * 0.155 - lift, stoneSize * 0.5, bob, w.dusk);
          }
        }
      }
    };

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      // Thirty frames a second looks the same here and saves the battery.
      if (now - last < (still.matches ? 1000 : 31)) return;
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      paint(now, dt);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return <canvas ref={ref} class={className} aria-hidden="true" />;
}
