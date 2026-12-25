/**
 * Listens to the whole audio chain, volume slider and limiter included, and
 * checks that a change in the score is big and quick enough to hear. Renders
 * offline, so it takes seconds rather than minutes.
 */
import { createServer } from 'vite';
import { check, open } from './harness.mjs';

const server = await createServer({ root: new URL('../..', import.meta.url).pathname, server: { port: 0 }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];
const { browser, page } = await open();
await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto(`${base}blank`);

const { steady, delay } = await page.evaluate(async () => {
  const RATE = 44100;
  const { Sound } = await import('/src/audio/sound.ts');
  const { SCAPES } = await import('/src/audio/scapes.ts');
  /** Plays a soundscape with the busy-ness given by `level(time)` and returns the samples. */
  const render = async (id, seconds, level) => {
    const ctx = new OfflineAudioContext(2, RATE * seconds, RATE);
    const rendering = ctx.startRendering.bind(ctx);
    Object.defineProperty(ctx, 'resume', { configurable: true, value: async () => {} });
    const real = { AudioContext: window.AudioContext, setInterval: window.setInterval };
    let step;
    window.AudioContext = function () { return ctx; };
    window.setInterval = (run) => { step = run; return 0; };
    const sound = new Sound();
    sound.setIntensity(level(0));
    sound.play(id, undefined, true);
    Object.assign(window, real);
    delete ctx.resume;
    for (let t = 0.2; t < seconds; t += 0.2) {
      void ctx.suspend(t).then(() => {
        sound.setIntensity(level(t));
        step();
        void ctx.resume();
      });
    }
    return rendering();
  };
  const loudness = (buffer, from, to) => {
    let sum = 0;
    for (let c = 0; c < 2; c++) for (const v of buffer.getChannelData(c).subarray(from * RATE, to * RATE)) sum += v * v;
    return 10 * Math.log10(sum / (2 * (to - from) * RATE));
  };
  const steady = {};
  for (const { id } of SCAPES.filter((s) => s.id !== 'none')) {
    steady[id] = await Promise.all([0, 0.25, 0.5, 0.75, 1].map(async (k) => loudness(await render(id, 40, () => k), 6, 40)));
  }
  // From busy to calm at 10 seconds: how long until most of the drop has happened?
  const turn = await render('river', 20, (t) => (t < 10 ? 0.8 : 0.2));
  const [before, after] = [loudness(turn, 6, 10), loudness(turn, 16, 20)];
  let delay = 0;
  while (loudness(turn, 10 + delay, 10.25 + delay) > before + (after - before) * 0.63) delay += 0.05;
  return { steady, delay };
});

console.log('Loudness in dB at busy-ness 0, 0.25, 0.5, 0.75 and 1');
for (const [id, db] of Object.entries(steady)) {
  const steps = db.slice(1).map((v, i) => v - db[i]);
  console.log(`       ${id.padEnd(6)} ${db.map((v) => v.toFixed(1)).join('  ')}`);
  check(Math.min(...steps) >= 4, `${id}: each quarter of the range is clearly louder than the last`, steps.map((s) => s.toFixed(1)).join(' '));
  check(db[4] - db[0] >= 22, `${id}: calm is far quieter than busy`, `${(db[4] - db[0]).toFixed(1)} dB`);
}
check(delay < 2, 'the sound follows a change within two seconds', `${delay.toFixed(2)} s`);
console.log(`       it takes ${delay.toFixed(2)} s`);
await browser.close();
await server.close();
