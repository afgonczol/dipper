import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const PAGE = new URL('../../dist/index.html', import.meta.url).href;
if (!existsSync(fileURLToPath(PAGE))) {
  console.error('Run `npm run build` first: these tests open dist/index.html the way a person would.');
  process.exit(1);
}

let playwright;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  console.error('These tests need Playwright: npm install --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

/** Opens the built app from file://, in the full browser (the headless shell has no Bluetooth). */
export async function open(options = {}) {
  const browser = await playwright.chromium.launch({
    channel: 'chromium',
    args: ['--enable-features=WebBluetooth', '--enable-blink-features=WebBluetooth', '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { browser, context, page, errors };
}

/** Serves dist/ the way the website does. */
export async function serve() {
  const types = { html: 'text/html', js: 'text/javascript', mp3: 'audio/mpeg', png: 'image/png', webmanifest: 'application/manifest+json' };
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname.replace(/\/$/, '/index.html');
    try {
      const body = await readFile(new URL(`../../dist${path}`, import.meta.url));
      response.writeHead(200, { 'content-type': types[path.split('.').pop()] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ready) => server.listen(0, 'localhost', ready));
  const stop = () => new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  });
  return { url: `http://localhost:${server.address().port}/`, stop };
}

export function check(condition, what, detail = '') {
  console.log(`${condition ? '  ok  ' : ' FAIL '} ${what}${condition || detail === '' ? '' : `: ${detail}`}`);
  if (!condition) process.exitCode = 1;
}

export async function until(read, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function saveAs(page, click) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return { name: download.suggestedFilename(), text: Buffer.concat(chunks).toString() };
}
