/** Visits the app as a website, then takes the website away. */
import { check, open, serve, until } from './harness.mjs';

console.log('Offline');
const site = await serve();
const { browser, context, page, errors } = await open();
try {
  await page.goto(site.url);
  const devtools = await context.newCDPSession(page);
  const { errors: complaints, url } = await devtools.send('Page.getAppManifest');
  check(url === `${site.url}manifest.webmanifest` && !complaints.length, 'has a manifest the browser accepts', JSON.stringify(complaints));
  const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
  // Playwright's windows count as incognito, which is the one complaint to expect.
  const blockers = installabilityErrors.filter((e) => e.errorId !== 'in-incognito');
  check(!blockers.length, 'can be installed', JSON.stringify(blockers));
  await page.evaluate(() => navigator.serviceWorker.ready);
  check(await until(() => page.evaluate(() => !!navigator.serviceWorker.controller)), 'looks after the page from the first visit');

  const listen = async () => {
    await page.getByRole('button', { name: /^Guided/ }).click();
    await page.locator('.start').click();
    await until(async () => ((await page.locator('.spoken').textContent({ timeout: 10000 })) ?? '').length > 10);
  };
  const voices = () => page.evaluate(async () => (await (await caches.open('dipper')).keys()).map((r) => r.url).filter((u) => u.endsWith('.mp3')));
  // Left over from a time when this session was recorded differently.
  await page.evaluate(() => caches.open('dipper').then((c) => c.put('voice/arrive-heart-00000000.mp3', new Response('old'))));
  await listen();
  check(await until(async () => (await voices()).length === 1), 'keeps the voice it played, and drops the recording it replaced', (await voices()).join());

  await site.stop();
  errors.length = 0;
  page.on('dialog', (dialog) => dialog.accept());
  await page.reload();
  check((await page.locator('.start').count()) === 1, 'opens with the website gone');
  await page.evaluate(() => {
    window.played = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset, length) {
      if (length) window.played++;
      return start.call(this, when, offset, length);
    };
  });
  await listen();
  check(await until(() => page.evaluate(() => window.played > 0)), 'still reads a session it has read before in the recorded voice');
} catch (error) {
  check(false, 'finishes', error.message.split('\n')[0]);
}
check(!errors.length, 'no page errors', errors.join(' | '));
await browser.close();
await site.stop();
