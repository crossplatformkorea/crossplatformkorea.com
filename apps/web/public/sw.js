// Bump when the caching rules below change; activation drops every other cache.
const CACHE_NAME = 'cpk-v3';
const OFFLINE_URL = '/offline.html';
// The web font ships as ~90 small subsets, so leave room for them and one deploy.
const MAX_ASSETS = 200;

// Vite puts a content hash in these names, so a cached copy can never be stale.
const HASHED_ASSET = /^\/assets\/.+-[\w-]{8}\.(?:js|css|woff2?|png|jpe?g|svg|webp)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.add(OFFLINE_URL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});

async function storeAsset(request, response) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response);
  const assets = (await cache.keys()).filter((key) => !key.url.endsWith(OFFLINE_URL));
  await Promise.all(
    assets.slice(0, Math.max(0, assets.length - MAX_ASSETS)).map((key) => cache.delete(key)),
  );
}

// The cache only saves a download. When it fails, for example because the disk
// is full, the page must still get what the network returned.
async function cachedAsset(event) {
  const { request } = event;
  const cached = await caches
    .open(CACHE_NAME)
    .then((cache) => cache.match(request))
    .catch(() => undefined);
  if (cached) return cached;

  const response = await fetch(request);
  // Hosting can answer a missing file with index.html; never keep that as an asset.
  const isHtml = (response.headers.get('content-type') || '').includes('text/html');
  if (response.ok && !isHtml) {
    event.waitUntil(storeAsset(request, response.clone()).catch(() => undefined));
  }
  return response;
}

// Pages always come from the network, so a deploy is visible on the next load.
// Everything that is neither a page nor a hashed asset is left to the browser.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
  } else if (HASHED_ASSET.test(url.pathname)) {
    event.respondWith(cachedAsset(event));
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Cross-Platform Korea', {
      body: payload.body,
      icon: payload.icon || '/icons/icon-192x192.png',
      badge: payload.badge || '/icons/icon-192x192.png',
      tag: payload.tag || 'default',
      requireInteraction: Boolean(payload.requireInteraction),
      data: payload.data || { url: '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  // Resolve against this site and refuse anything that would leave it.
  let target = new URL('/', self.location.origin);
  try {
    const requested = new URL(event.notification.data?.url || '/', self.location.origin);
    if (requested.origin === self.location.origin) target = requested;
  } catch {
    // Keep the home page.
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url === target.href);
      return open ? open.focus() : self.clients.openWindow(target.href);
    }),
  );
});
