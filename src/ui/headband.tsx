import { EEG_PLACES } from '../device/protocol';
import { MuseHeadband } from '../device/muse';
import type { Contact } from '../dsp/eeg';
import { battery, connectError, connectMuse, connectSimulated, connected, headband, link, release, vitals } from './state';

const WORDS: Record<Contact, string> = { good: 'good', poor: 'weak', none: 'no contact' };

/** A head seen from above, with the four electrodes where they sit. */
export function HeadMap() {
  const channels = vitals.value.frame?.channels;
  const spots: [number, number, number, number, 'start' | 'end'][] = [
    [34, 104, 22, 128, 'end'], [72, 38, 56, 22, 'end'], [128, 38, 144, 22, 'start'], [166, 104, 178, 128, 'start'],
  ];
  const summary = channels
    ? channels.map((c, i) => `${EEG_PLACES[i]}: ${WORDS[c.contact]}`).join(', ')
    : 'Waiting for the headband';
  return (
    <svg class="headmap" viewBox="-70 0 340 190" role="img" aria-label={summary}>
      <path class="ear" d="M30 90C16 84 14 118 30 114M170 90C184 84 186 118 170 114" />
      <path class="nose" d="M88 24C92 8 108 8 112 24" />
      <ellipse class="skull" cx="100" cy="100" rx="70" ry="80" />
      <path class="band" d="M34 104C34 52 62 30 100 30C138 30 166 52 166 104" />
      {spots.map(([x, y, lx, ly, anchor], i) => {
        const contact = channels?.[i].contact ?? 'none';
        return (
          <g key={i} class={`spot ${channels ? contact : 'waiting'}`}>
            <circle cx={x} cy={y} r="11" />
            {contact === 'good' && <path class="tick-mark" d={`M${x - 4.5} ${y}l3.2 3.6l6-7`} />}
            {contact === 'none' && channels && <path class="tick-mark" d={`M${x - 3.6} ${y - 3.6}l7.2 7.2m0 -7.2l-7.2 7.2`} />}
            <text x={lx} y={ly} text-anchor={anchor}>{EEG_PLACES[i]}</text>
            <text class="state" x={lx} y={ly + 15} text-anchor={anchor}>{channels ? WORDS[contact] : ''}</text>
          </g>
        );
      })}
    </svg>
  );
}

const advice = (): preact.ComponentChildren => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    return <>Safari and Chrome on iPhone and iPad can't use Bluetooth from a web page. The free <b>Bluefy</b> browser can: open Dipper in it. Or use Chrome on a computer.</>;
  }
  if (/Firefox|Safari/.test(ua) && !/Chrom/.test(ua)) {
    return <>This browser can't use Bluetooth. Open Dipper in <b>Chrome</b> or <b>Edge</b> instead.</>;
  }
  if (/Linux/.test(ua) && !/Android/.test(ua)) {
    return <>On Linux, Bluetooth in the browser is off by default. Open <code>chrome://flags/#enable-experimental-web-platform-features</code>, turn it on, and restart the browser.</>;
  }
  return <>This browser has Bluetooth turned off for web pages. Dipper works in current versions of <b>Chrome</b> and <b>Edge</b>. In Brave, turn on <code>brave://flags/#brave-web-bluetooth-api</code>.</>;
};

/** The connect buttons, plus whatever went wrong last time. */
export function ConnectPanel() {
  const busy = link.value === 'connecting';
  return (
    <div class="connect">
      {MuseHeadband.supported ? (
        <button class="primary" disabled={busy} onClick={() => void connectMuse()}>
          {busy ? 'Connecting…' : 'Connect headband'}
        </button>
      ) : (
        <p class="notice">{advice()}</p>
      )}
      <button class="quiet" disabled={busy} onClick={() => void connectSimulated()}>Use a simulated one</button>
      {connectError.value && <p class="notice" role="alert">{connectError.value}</p>}
    </div>
  );
}

/** Small status in the corner of every page. */
export function BandStatus() {
  if (!connected.value || !headband.value) {
    return <span class="band-status off">{link.value === 'connecting' ? 'Connecting…' : 'No headband'}</span>;
  }
  const charge = battery.value;
  return (
    <span class="band-status">
      <span>{link.value === 'reconnecting' ? 'Reconnecting…' : headband.value.name}</span>
      {charge !== null && <span class={charge < 15 ? 'low' : ''}>{Math.round(charge)}%</span>}
      <button class="link" onClick={() => void release()}>Disconnect</button>
    </span>
  );
}
