/** Uses the built app the way a person would, with the simulated headband. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { check, open, PAGE, saveAs, until } from './harness.mjs';

const SHOTS = process.env.SHOTS; // Set to a folder to keep screenshots.
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

async function run(name, options, story) {
  const app = await open(options);
  const { page, errors } = app;
  const shot = (step, full = false) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}-${step}.png`, fullPage: full });
  const fits = async (screen) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(over <= 0, `${name}: ${screen} fits the width`, `${over}px over`);
  };
  try {
    await page.goto(PAGE);
    await story(page, { shot, fits });
  } catch (error) {
    check(false, `${name}: finishes`, error.message.split('\n')[0]);
    await shot('failed');
  }
  const real = errors.filter((e) => name !== 'offline' || !/ERR_FAILED/.test(e));
  check(real.length === 0, `${name}: no page errors`, real.join(' | '));
  await app.browser.close();
}

const startMinute = async (page) => {
  await page.locator('#minutes').fill('1');
  await page.locator('#minutes').blur();
  await page.locator('.start').click();
};

/** Calibrate, practise, finish, read the report, export, back up, delete, restore. */
const mind = async (page, { shot, fits }) => {
  await page.getByRole('button', { name: 'Hear it busy, then calm' }).click();
  check(await until(async () => (await page.getByText('This is a busy mind').count()) === 1), 'mind: previews the sound');
  check(await until(async () => (await page.getByText('this is a calm one').count()) === 1, 9000), 'mind: goes on to the calm end');
  await shot('preview');
  await page.getByRole('button', { name: 'Stop' }).click();
  check((await page.getByRole('button', { name: 'Hear it busy, then calm' }).count()) === 1, 'mind: stops the preview');
  await page.getByRole('button', { name: 'Use a simulated one' }).click();
  await startMinute(page);
  await shot('fit');
  await page.waitForSelector('.session', { timeout: 15000 });
  await page.waitForTimeout(3000);
  await shot('calibrating');
  const word = page.locator('.now h1');
  check(await until(async () => /Calm|Neutral|Busy/.test((await word.textContent()) ?? ''), 60000), 'mind: calibrates, then follows the EEG');
  await page.waitForTimeout(18000);
  await shot('running');
  await page.waitForSelector('.report', { timeout: 60000 });
  await page.waitForTimeout(800);
  await fits('report');
  await shot('report', true);
  check(/^\d+% calm$/.test(await page.getByRole('heading', { level: 1 }).textContent()), 'mind: opens the report when the time is up');
  await page.getByLabel('Notes').fill('Kept thinking about lunch.');
  await page.getByLabel('Notes').blur();

  const csv = await saveAs(page, () => page.getByRole('button', { name: /one row per second/ }).click());
  check(Math.abs(csv.text.trim().split('\n').length - 61) <= 1, 'mind: exports a row for each second', csv.text.split('\n').length);
  check((await page.getByRole('button', { name: /^Raw/ }).count()) === 0, "mind: doesn't keep raw signals that were made up");

  const address = page.url();
  await page.goto(`${PAGE}#settings`);
  const backup = await saveAs(page, () => page.getByRole('button', { name: /Back up/ }).click());
  await page.goto(address);
  await page.getByRole('button', { name: 'Delete session' }).click();
  await page.locator('.danger').click();
  await page.waitForSelector('.journal');
  check(/Every session you finish is kept here/.test(await page.locator('.journal').textContent()), 'mind: deletes a session');
  await page.goto(`${PAGE}#settings`);
  await page.locator('input[type=file][accept*=json]').setInputFiles({ name: backup.name, mimeType: 'application/json', buffer: Buffer.from(backup.text) });
  await page.waitForTimeout(500);
  await page.reload();
  await page.goto(address);
  check(await until(async () => (await page.getByLabel('Notes').inputValue()) === 'Kept thinking about lunch.'), 'mind: restores it from the backup, notes and all');
};

const breath = async (page, { shot, fits }) => {
  await fits('practice');
  await page.getByRole('button', { name: /^Breath/ }).click();
  const start = await page.locator('.start').boundingBox();
  check(start.y + start.height <= 844, 'breath: Start is on the first screen of a phone', JSON.stringify(start));
  await shot('practice');
  await startMinute(page);
  const word = page.locator('.now h1');
  check(await until(async () => (await word.textContent()) === 'Breathe in'), 'breath: starts without a headband');
  await page.waitForTimeout(3000);
  await shot('running');
  check(await until(async () => /Breathe out/.test(await word.textContent())), 'breath: moves on to the out-breath');
  await page.getByRole('button', { name: 'Pause' }).click();
  const left = page.getByRole('timer');
  const before = await left.textContent();
  await page.waitForTimeout(1500);
  check((await left.textContent()) === before, 'breath: pausing stops the clock');
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.waitForTimeout(6000);
  const end = await page.getByRole('button', { name: 'End' }).boundingBox();
  const tapEnd = () => page.touchscreen.tap(end.x + end.width / 2, end.y + end.height / 2);
  await page.waitForSelector('.session.resting');
  await tapEnd();
  check(await until(async () => (await page.locator('.session.resting').count()) === 0), 'breath: a tap brings back the faded controls');
  check((await page.locator('.session').count()) === 1, "breath: that tap doesn't press the button under it");
  await page.waitForTimeout(700);
  await tapEnd();
  await page.waitForSelector('.report');
  await fits('report');
  await shot('report', true);
};

/** Opened from disk, the page borrows recordings from the website. Serve this build's own instead. */
const recordings = (page, answer) => page.route('https://*.github.io/dipper/voice/*', answer);

const guided = async (page, { shot, fits }) => {
  const asked = [];
  await recordings(page, (route) => {
    asked.push(route.request().url());
    const file = new URL(`../../dist/voice/${route.request().url().split('/').pop()}`, import.meta.url);
    return route.fulfill({ body: readFileSync(file), contentType: 'audio/mpeg', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.addInitScript(() => {
    window.played = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset, length) {
      if (length) window.played.push([offset, length]);
      return start.call(this, when, offset, length);
    };
  });
  await page.reload();
  await page.getByRole('button', { name: /^Guided/ }).click();
  await fits('guided');
  await shot('choose', true);
  await page.locator('.start').click();
  const line = page.locator('.spoken');
  check(await until(async () => ((await line.textContent()) ?? '').length > 10, 10000), 'guided: shows the spoken line');
  await shot('line');
  check(asked.length === 1 && /arrive-heart-\w+\.mp3$/.test(asked[0]), 'guided: loads the recorded voice', asked.join());
  const played = await page.evaluate(() => window.played);
  check(played.length === 1 && played[0][1] > 2, 'guided: plays the first line of it', JSON.stringify(played));
  check(await until(async () => (await page.evaluate(() => window.played.length)) >= 2, 40000), 'guided: goes on to the next line');
};

const offline = async (page) => {
  await recordings(page, (route) => route.abort());
  await page.getByRole('button', { name: /^Guided/ }).click();
  await page.locator('.start').click();
  const line = page.locator('.spoken');
  check(await until(async () => ((await line.textContent()) ?? '').length > 10, 10000), 'offline: guided sessions still run without the recordings');
};

const heartAndLab = async (page, { shot, fits }) => {
  await page.getByRole('button', { name: 'Use a simulated one' }).click();
  await page.goto(`${PAGE}#lab`);
  await page.waitForTimeout(9000);
  await fits('lab');
  await shot('lab', true);
  await page.goto(`${PAGE}#settings`);
  await fits('settings');
  await shot('settings', true);
  await page.goto(`${PAGE}#practice`);
  await page.getByRole('button', { name: /^Heart/ }).click();
  await startMinute(page);
  await page.waitForSelector('.session', { timeout: 20000 });
  check(await until(async () => /beats a minute/.test(await page.locator('.now h1').textContent()), 10000), 'heart: finds the pulse');
  await shot('running');
};

console.log(`Walkthrough of ${fileURLToPath(PAGE)}`);
await Promise.all([
  run('mind', {}, mind),
  run('mind-phone', phone, async (page, tools) => {
    await page.getByRole('button', { name: 'Use a simulated one' }).click();
    await startMinute(page);
    await tools.shot('fit');
    await page.waitForSelector('.session', { timeout: 15000 });
    await page.waitForTimeout(2500);
    await tools.shot('calibrating');
    await page.waitForTimeout(56000);
    await tools.shot('running');
  }),
  run('breath', phone, breath),
  run('guided', phone, guided),
  run('offline', {}, offline),
  run('heart', {}, heartAndLab),
  run('heart-phone', phone, heartAndLab),
]);
