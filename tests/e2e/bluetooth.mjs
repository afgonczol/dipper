/**
 * Connects the built app to an emulated Muse 2 through Chrome's own Web
 * Bluetooth code: choosing the device, GATT discovery, subscriptions, command
 * writes, a dropped link and the reconnect are all real. DevTools can't emulate
 * notifications, so the sensor packets are handed to the characteristics in
 * the page, packed by an encoder written separately from the app's.
 */
import { check, open, PAGE, saveAs, until } from './harness.mjs';

const ADDRESS = '09:09:09:09:09:09';
const SERVICE = '0000fe8d-0000-1000-8000-00805f9b34fb';
const uuid = (short) => `273e${short}-4c4d-454d-96be-f03bac821358`;
const SENSORS = ['0001', '0003', '0004', '0005', '0006', '0007', '0009', '000a', '000b', '000f', '0010', '0011'];

async function emulate({ browser, context, page }) {
  const tab = await context.newCDPSession(page);
  const radio = await browser.newBrowserCDPSession();
  const commands = [];
  const ids = new Map();
  let chosen = false;

  await tab.send('DeviceAccess.enable');
  await radio.send('BluetoothEmulation.enable', { state: 'powered-on', leSupported: true });
  await radio.send('BluetoothEmulation.simulatePreconnectedPeripheral', {
    address: ADDRESS, name: 'Muse-2B7F', manufacturerData: [], knownServiceUuids: [SERVICE],
  });
  tab.on('DeviceAccess.deviceRequestPrompted', async ({ id, devices }) => {
    if (chosen || !devices.length) return;
    chosen = true;
    await tab.send('DeviceAccess.selectPrompt', { id, deviceId: devices[0].id });
  });
  // The emulator forgets the services when the link drops; a headband offers them every time.
  let built = false;
  radio.on('BluetoothEmulation.gattOperationReceived', async ({ type }) => {
    if (type === 'discovery' && !built) {
      built = true;
      const { serviceId } = await radio.send('BluetoothEmulation.addService', { address: ADDRESS, serviceUuid: SERVICE });
      for (const short of SENSORS) {
        const { characteristicId } = await radio.send('BluetoothEmulation.addCharacteristic', {
          serviceId, characteristicUuid: uuid(short), properties: { notify: true, writeWithoutResponse: short === '0001' },
        });
        ids.set(characteristicId, short);
        await radio.send('BluetoothEmulation.addDescriptor', {
          characteristicId, descriptorUuid: '00002902-0000-1000-8000-00805f9b34fb',
        });
      }
    }
    await radio.send('BluetoothEmulation.simulateGATTOperationResponse', { address: ADDRESS, type, code: 0 });
  });
  const subscribed = new Set();
  radio.on('BluetoothEmulation.characteristicOperationReceived', async ({ characteristicId, type, data }) => {
    if (type === 'subscribe-to-notifications') subscribed.add(ids.get(characteristicId));
    if (type === 'write') {
      const bytes = Buffer.from(data, 'base64');
      const text = bytes.subarray(1).toString();
      commands.push(bytes[0] === bytes.length - 1 && text.endsWith('\n') ? text.trim() : `malformed ${bytes.toString('hex')}`);
    }
    await radio.send('BluetoothEmulation.simulateCharacteristicOperationResponse', { characteristicId, type, code: 0 }).catch(() => {});
  });
  const drop = () => {
    built = false;
    return radio.send('BluetoothEmulation.simulateGATTDisconnection', { address: ADDRESS });
  };
  return { commands, subscribed, drop };
}

/** Runs in the page: keeps hold of subscribed characteristics and feeds them packets. */
const feeder = () => {
  const held = {};
  const start = BluetoothRemoteGATTCharacteristic.prototype.startNotifications;
  BluetoothRemoteGATTCharacteristic.prototype.startNotifications = function () {
    held[this.uuid.slice(4, 8)] = this;
    return start.call(this);
  };
  const send = (short, bytes) => {
    const target = held[short];
    if (!target) return;
    const value = new DataView(Uint8Array.from(bytes).buffer);
    Object.defineProperty(target, 'value', { configurable: true, get: () => value });
    target.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const head = (n) => [(n >> 8) & 255, n & 255];
  // As a string of bits: slow, but nothing like the way the app does it.
  const pack = (values, width) => values.map((v) => v.toString(2).padStart(width, '0')).join('').match(/.{8}/g).map((b) => parseInt(b, 2));
  const int16 = (v) => [(v >> 8) & 255, v & 255];
  const n = { eeg: 65500, ppg: 12, imu: 400 };
  window.muse = { ppg: true, on: false };
  window.say = (text) => {
    for (let i = 0; i < text.length; i += 19) {
      const part = [...text.slice(i, i + 19)].map((c) => c.charCodeAt(0));
      send('0001', [part.length, ...part, ...new Array(19 - part.length).fill(0)]);
    }
  };
  const began = performance.now();
  const sent = { eeg: 0, ppg: 0, imu: 0 };
  setInterval(() => {
    const t = (performance.now() - began) / 1000;
    for (; sent.eeg * 12 < t * 256; sent.eeg++, n.eeg++) {
      if (!window.muse.on) continue;
      ['0003', '0004', '0005', '0006'].forEach((short) => {
        const samples = Array.from({ length: 12 }, (_, i) => {
          const s = (sent.eeg * 12 + i) / 256;
          return Math.round(2048 + 26 * Math.sin(2 * Math.PI * 10 * s) + 14 * Math.sin(2 * Math.PI * 3 * s) + 10 * (Math.random() - 0.5));
        });
        send(short, [...head(n.eeg), ...pack(samples, 12)]);
      });
    }
    for (; sent.ppg * 6 < t * 64; sent.ppg++, n.ppg++) {
      if (!window.muse.on || !window.muse.ppg) continue;
      ['000f', '0010', '0011'].forEach((short, ch) => {
        const samples = Array.from({ length: 6 }, (_, i) => {
          const phase = (((sent.ppg * 6 + i) / 64) * (66 / 60)) % 1;
          return Math.round([3000, 210000, 95000][ch] - [0, 1500, 400][ch] * Math.exp(-(((phase - 0.3) / 0.09) ** 2)) + 40 * Math.random());
        });
        send(short, [...head(n.ppg), ...pack(samples, 24)]);
      });
    }
    for (; sent.imu * 3 < t * 52; sent.imu++, n.imu++) {
      if (!window.muse.on) continue;
      send('000a', [...head(n.imu), ...[0, 1, 2].flatMap(() => [1400, 300, 16200].flatMap(int16))]);
      send('0009', [...head(n.imu), ...[0, 1, 2].flatMap(() => [20, -15, 9].flatMap(int16))]);
    }
  }, 30);
  setInterval(() => window.muse.on && send('000b', [0, 1, ...int16(77 * 512), 0, 0, 0, 0, 0, 30]), 1000);
};

async function healthy() {
  const app = await open();
  const { page, errors } = app;
  await page.addInitScript(feeder);
  await page.goto(PAGE);
  const muse = await emulate(app);
  await page.evaluate(() => (window.muse.on = true));
  await page.getByRole('button', { name: 'Connect headband' }).click();

  const status = page.locator('.band-status');
  check(await until(async () => (await status.textContent()).includes('77%')), 'connects and shows the battery', await status.textContent());
  check((await status.textContent()).includes('Muse-2B7F'), 'shows the headband name');
  check(muse.commands.join() === 'v1,h,p50,s,d', 'sends the start-up commands in order', muse.commands.join());
  const wanted = SENSORS.filter((s) => s !== '0007');
  check(wanted.every((s) => muse.subscribed.has(s)), 'subscribes to every sensor it uses', [...muse.subscribed].join());

  await page.goto(`${PAGE}#lab`);
  check(await until(async () => (await page.locator('.spot.good').count()) === 4), 'judges contact good on all four electrodes');
  const lab = page.locator('.bench');
  check(await until(async () => /Heart rate6[4-8] bpm/.test(await lab.textContent()), 15000), 'reads 66 beats a minute', (await lab.textContent()).match(/Heart rate.{0,8}/)?.[0]);
  check(/Lost packets0 %/.test(await lab.textContent()), 'loses no packets, counter wrap included');

  await page.evaluate(() => window.say('{"rc":0,"fw":"1.2.13","sn":"SECRET-1","ma":"00-55-da"}'));
  await page.goto(`${PAGE}#settings`);
  await page.getByRole('button', { name: /connection log/i }).click();
  const log = await page.locator('pre').textContent();
  check(log.includes('1.2.13') && !log.includes('SECRET-1') && !log.includes('00-55-da'), 'logs firmware but not the serial number or address');

  // A real recording, with the link lost in the middle.
  await page.goto(`${PAGE}#practice`);
  await page.getByRole('button', { name: /^Timer/ }).click();
  await page.locator('.start').click();
  await page.waitForSelector('.session', { timeout: 12000 });
  await page.waitForTimeout(4000);
  const before = muse.commands.length;
  await muse.drop();
  check(await until(async () => /Reconnecting/.test(await page.locator('.session').textContent())), 'notices a dropped link');
  check(await until(() => muse.commands.length >= before + 5, 12000), 'reconnects by itself and restarts the stream', muse.commands.slice(before).join());
  check(await until(async () => !/Reconnecting/.test(await page.locator('.session').textContent())), 'clears the warning');
  await page.waitForTimeout(4000);
  await page.mouse.move(200, 200);
  await page.waitForTimeout(400); // The controls fade in before they can be pressed.
  await page.getByRole('button', { name: 'End' }).click();
  await page.waitForSelector('.report');

  const { name, text } = await saveAs(page, () => page.getByRole('button', { name: 'Raw EEG' }).click());
  const rows = text.trim().split('\n').slice(1).map((r) => r.split(','));
  const seconds = Number(rows.at(-1)[0]) - Number(rows[0][0]);
  const gaps = rows.filter((r) => r[1] === '').length;
  check(name.endsWith('-timer-eeg.csv') && rows.every((r) => r.length === 5), 'exports raw EEG as CSV', name);
  check(seconds > 7 && seconds < 40 && Math.abs(rows.length / 256 - seconds) < 0.05, 'covers the whole session on one clock', `${rows.length} rows over ${seconds} s`);
  check(gaps > 100 && gaps < rows.length - 1500, 'leaves the dropout blank instead of inventing data', `${gaps} of ${rows.length}`);
  check(errors.length === 0, 'no page errors', errors.join(' | '));
  await app.browser.close();
}

async function withoutPulse() {
  const app = await open();
  const { page } = app;
  await page.addInitScript(feeder);
  await page.goto(PAGE);
  const muse = await emulate(app);
  await page.evaluate(() => Object.assign(window.muse, { on: true, ppg: false }));
  await page.getByRole('button', { name: 'Connect headband' }).click();
  check(await until(() => muse.commands.includes('p21'), 22000), 'tries other presets when the optical sensor stays silent', muse.commands.join());
  const presets = muse.commands.filter((c) => c[0] === 'p').join();
  check(presets === 'p50,p51,p21', 'in the right order, ending on EEG only', presets);
  await app.browser.close();
}

async function refused() {
  const app = await open();
  const { page } = app;
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Connect headband' }).click();
  const alert = page.getByRole('alert');
  check(await until(async () => (await alert.count()) && /Bluetooth is off/.test(await alert.textContent())), 'explains when Bluetooth is off');
  await app.browser.close();
}

console.log('Bluetooth');
await Promise.all([healthy(), withoutPulse(), refused()]);
