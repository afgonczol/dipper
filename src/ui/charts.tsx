import { useEffect, useRef, useState } from 'preact/hooks';

/** Width of an element, kept up to date, so charts draw at their real size. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface Line {
  name: string;
  /** A CSS colour. */
  color: string;
  values: (number | null)[];
}

interface Props {
  title: string;
  lines: Line[];
  /** Fixed range, or left out to fit the data. */
  range?: [number, number];
  ticks?: number[];
  /** `digits` is how many decimals it takes to tell the ticks apart. */
  format?: (value: number, digits: number) => string;
  /** Text for a position along the bottom. */
  label: (index: number) => string;
  /** Positions to label along the bottom. */
  marks: number[];
  /** Named stretches of the vertical axis. */
  zones?: { from: number; to: number; name: string }[];
  events?: { at: number; name: string; kind: string }[];
  height?: number;
  /** Show each point, for charts with few of them. */
  dots?: boolean;
}

/** Round numbers between lo and hi: as few as possible, but at least three. */
export function niceTicks(lo: number, hi: number): number[] {
  const power = 10 ** Math.floor(Math.log10(hi - lo || 1));
  let ticks: number[] = [];
  for (const m of [5, 2, 1, 0.5, 0.2, 0.1]) {
    const step = m * power;
    ticks = [];
    for (let n = Math.ceil(lo / step - 1e-6); n * step <= hi + step * 1e-6; n++) ticks.push(Number((n * step).toPrecision(6)));
    if (ticks.length >= 3) break;
  }
  return ticks;
}

/** Decimals needed to write every tick exactly, so no two labels look the same. */
export const digitsFor = (ticks: number[]): number => Math.max(0, ...ticks.map((t) => String(t).split('.')[1]?.length ?? 0));

export function Chart(props: Props) {
  const { title, lines, label, marks, zones = [], events = [], height = 170, dots } = props;
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);

  const count = Math.max(...lines.map((l) => l.values.length), 1);
  const all = lines.flatMap((l) => l.values).filter((v): v is number => v !== null);
  let [lo, hi] = props.range ?? [Math.min(...all), Math.max(...all)];
  if (!props.range) {
    const room = Math.max((hi - lo) * 0.15, Math.abs(hi) * 0.02, 1e-6);
    [lo, hi] = [lo - room, hi + room];
  }
  const ticks = props.ticks ?? niceTicks(lo, hi);
  const digits = digitsFor(ticks);
  const format = (v: number) => (props.format ? props.format(v, digits) : v.toFixed(digits));
  const left = 40;
  const right = width - (zones.length ? 58 : dots ? 12 : 6);
  const top = events.length ? 24 : 8;
  const bottom = height - 24;
  const x = (i: number) => (count < 2 ? (left + right) / 2 : left + ((right - left) * i) / (count - 1));
  const y = (v: number) => bottom - ((bottom - top) * (v - lo)) / (hi - lo || 1);

  const path = (values: (number | null)[]) => {
    // Average down to about one point per two pixels, breaking at gaps.
    const per = Math.max(1, Math.floor(count / Math.max(1, (right - left) / 2)));
    let d = '';
    let pen = false;
    for (let i = 0; i < values.length; i += per) {
      const group = values.slice(i, i + per).filter((v): v is number => v !== null);
      // Few-point charts join across missing days; second-by-second ones don't.
      if (!group.length) pen &&= !!dots;
      else {
        const value = group.reduce((a, b) => a + b, 0) / group.length;
        d += `${pen ? 'L' : 'M'}${x(i + Math.min(per - 1, values.length - 1 - i) / 2).toFixed(1)} ${y(value).toFixed(1)}`;
        pen = true;
      }
    }
    return d;
  };

  const find = (event: PointerEvent) => {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const k = (event.clientX - box.left - left) / (right - left);
    setAt(Math.max(0, Math.min(count - 1, Math.round(k * (count - 1)))));
  };
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const jump = Math.max(1, Math.round(count / 60));
    setAt((now) => Math.max(0, Math.min(count - 1, (now ?? 0) + step * jump)));
  };
  const near = at === null ? undefined : events.find((e) => Math.abs(x(e.at) - x(at)) < 7);

  return (
    <figure class="chart">
      <figcaption>
        <h3>{title}</h3>
        {lines.length > 1 && (
          <ul class="legend">
            {lines.map((l) => (
              <li key={l.name}><i style={{ background: l.color }} />{l.name}</li>
            ))}
          </ul>
        )}
      </figcaption>
      <div class="plot" ref={ref} style={{ height: `${height}px` }}>
        {width > 0 && !all.length && <p class="empty">No data for this one.</p>}
        {width > 0 && all.length > 0 && (
          <svg
            width={width} height={height} tabIndex={0} role="img"
            aria-label={`${title}. ${lines.map((l) => l.name).join(', ')}. Use the arrow keys to read values.`}
            onPointerMove={find} onPointerDown={find} onPointerLeave={() => setAt(null)} onKeyDown={keys} onBlur={() => setAt(null)}
          >
            {zones.map((z, i) => (
              i % 2 === 0 && <rect key={z.name} class="zone" x={left} width={right - left} y={y(z.to)} height={y(z.from) - y(z.to)} />
            ))}
            {ticks.map((t) => (
              <g key={t}>
                <line class="grid" x1={left} x2={right} y1={y(t)} y2={y(t)} />
                <text class="tick" x={left - 7} y={y(t) + 4} text-anchor="end">{format(t)}</text>
              </g>
            ))}
            {marks.map((m, i) => (
              <text key={m} class="tick" x={x(m)} y={height - 5} text-anchor={count < 2 ? 'middle' : i === 0 ? 'start' : i === marks.length - 1 ? 'end' : 'middle'}>
                {label(m)}
              </text>
            ))}
            {lines.map((l) => (
              <path key={l.name} class="line" d={path(l.values)} style={{ stroke: l.color }} />
            ))}
            {dots && lines.map((l) => l.values.map((v, i) => v !== null && (
              <circle key={i} class="dot" cx={x(i)} cy={y(v)} r={count > 40 ? 2.5 : 4} style={{ fill: l.color }} />
            )))}
            {zones.map((z) => <text key={z.name} class="zone-name" x={right + 9} y={y((z.from + z.to) / 2) + 5}>{z.name}</text>)}
            {events.map((e, i) => (
              <path
                key={i} class={`event ${e.kind}`}
                d={e.kind === 'bird' ? 'M-5 1C-2 -4 0 -3 0 0C0 -3 2 -4 5 1' : 'M0 -4L4 3L-4 3Z'}
                transform={`translate(${x(e.at)} 11)`}
              />
            ))}
            {at !== null && (
              <g>
                <line class="cross" x1={x(at)} x2={x(at)} y1={top} y2={bottom} />
                {lines.map((l) => l.values[at] != null && (
                  <circle key={l.name} class="dot" cx={x(at)} cy={y(l.values[at]!)} r={4.5} style={{ fill: l.color }} />
                ))}
              </g>
            )}
          </svg>
        )}
        {at !== null && all.length > 0 && (
          <div class="tip" role="status" style={{ left: `${Math.max(left, Math.min(width - 150, x(at) + 12))}px` }}>
            <span>{label(at)}{near && `, ${near.name}`}</span>
            {lines.map((l) => (
              <div key={l.name}>
                <i style={{ background: l.color }} />
                <b>{l.values[at] == null ? 'no signal' : format(l.values[at]!)}</b> {lines.length > 1 && l.name}
              </div>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

/** Calm, neutral and active as parts of one bar. */
export function ZoneBar({ calm, neutral, active }: { calm: number; neutral: number; active: number }) {
  const parts = [
    { name: 'Calm', value: calm, kind: 'calm' },
    { name: 'Neutral', value: neutral, kind: 'neutral' },
    { name: 'Active', value: active, kind: 'active' },
  ];
  return (
    <div class="zonebar">
      <div class="track" role="img" aria-label={parts.map((p) => `${p.name} ${Math.round(p.value)}%`).join(', ')}>
        {parts.map((p) => p.value > 0 && <span key={p.kind} class={p.kind} style={{ flexGrow: p.value }} />)}
      </div>
      <ul class="legend">
        {parts.map((p) => <li key={p.kind}><i class={p.kind} />{p.name} <b>{Math.round(p.value)}%</b></li>)}
      </ul>
    </div>
  );
}
