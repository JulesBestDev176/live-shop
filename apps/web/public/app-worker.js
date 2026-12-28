// Lets the seller's space open on a bad network. It only keeps the application files:
// stock, orders and payments (/api) always come from the server.
const CACHE = 'app-1';
const SHELL = '/index.html';
/** Their name changes with their content, so a kept copy is always right. */
const APP_FILE = /^\/(media\/)?[\w.-]+-[\w-]{8}\.(js|css|woff2)$/;
const PATIENCE_MS = 4000;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  const clean = async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  };
  event.waitUntil(clean());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') event.respondWith(openPage(event));
  else if (APP_FILE.test(url.pathname)) event.respondWith(appFile(request));
});

/** The page sends the files it loaded before this worker was there. */
self.addEventListener('message', (event) => {
  const keep = async () => {
    const cache = await caches.open(CACHE);
    const files = event.data.files.filter((path) => APP_FILE.test(path));
    await Promise.all(files.map((path) => appFile(new Request(path))));
    if (!(await cache.match(SHELL))) await cache.add(SHELL);
  };
  event.waitUntil(keep());
});

/** The latest page, or the kept one when the network is down or too slow. */
async function openPage(event) {
  const fresh = fetch(event.request).then(async (response) => {
    if (response.status >= 500) throw new Error('Server down');
    if (response.ok) await keepShell(response.clone());
    return response;
  });
  const kept = await caches.match(SHELL);
  if (!kept) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  const tooSlow = new Promise((_, reject) => setTimeout(reject, PATIENCE_MS));
  return Promise.race([fresh, tooSlow]).catch(() => kept);
}

/** A new version of the application: the files of the old one are dropped. */
async function keepShell(response) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(SHELL);
  const [before, after] = await Promise.all([kept?.text(), response.clone().text()]);
  if (before === after) return;
  await Promise.all((await cache.keys()).map((request) => cache.delete(request)));
  await cache.put(SHELL, response);
}

async function appFile(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  // Servers often answer the home page in place of a file that no longer exists.
  const isPage = response.headers.get('Content-Type')?.includes('text/html');
  if (response.ok && !isPage) await cache.put(request, response.clone());
  return response;
}
