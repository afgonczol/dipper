/**
 * Lets the website open without a connection, once it has been visited with one.
 *
 * The page comes from the network whenever there is one, so nobody is left on an
 * old version. Recorded voices never change under the same name, so each is
 * downloaded once, the first time it's played.
 */
const CACHE = 'dipper';
const HOME = new URL('./', location.href).href;
const EXTRAS = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
/** How long to wait on a poor connection before opening the copy we have. */
const PATIENCE_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([HOME, ...EXTRAS])).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(HOME)) return;
  const path = url.pathname.slice(new URL(HOME).pathname.length);
  if (path === '' || path === 'index.html') event.respondWith(page(event));
  else if (/^voice\/[\w-]+\.mp3$/.test(path)) event.respondWith(voice(event, path));
  else if (EXTRAS.includes(path)) event.respondWith(fetch(request).catch(() => caches.match(HOME + path)));
});

async function page(event) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(event.request).then(async (response) => {
    if (!response.ok) throw new Error(`${response.status}`);
    await cache.put(HOME, response.clone());
    return response;
  });
  // Finish saving a slow answer for next time, even after showing the copy.
  event.waitUntil(fresh.catch(() => {}));
  const kept = await cache.match(HOME);
  if (!kept) return fresh;
  const patience = new Promise((done) => setTimeout(done, PATIENCE_MS, kept));
  return Promise.race([fresh.catch(() => kept), patience]);
}

async function voice(event, path) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(HOME + path);
  if (kept) return kept;
  // By address, not by request: the page gives up after a while, but this can carry on for next time.
  const fresh = fetch(HOME + path);
  event.waitUntil(fresh.then((response) => response.ok && keep(cache, path, response.clone())).catch(() => {}));
  return fresh;
}

/** File names are guide-voice-fingerprint.mp3. A new recording of the same thing replaces the old one. */
async function keep(cache, path, response) {
  await cache.put(HOME + path, response);
  const same = HOME + path.slice(0, path.lastIndexOf('-') + 1);
  for (const { url } of await cache.keys()) {
    if (url.startsWith(same) && url !== HOME + path) await cache.delete(url);
  }
}
