const OFFLINE = '/partner/assets/offline.html',
  UNAVAILABLE = '/partner/assets/unavailable.html',
  STYLE = '/partner/assets/offline.css';
const CACHE = 'kebpro-partner-shell-v3';
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([OFFLINE, UNAVAILABLE, STYLE]))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('kebpro-partner-shell-') && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener('fetch', (event) => {
  if (new URL(event.request.url).pathname === STYLE) {
    event.respondWith(fetch(event.request).catch(() => caches.match(STYLE)));
    return;
  }
  if (
    event.request.mode === 'navigate' &&
    new URL(event.request.url).pathname.startsWith('/partner/')
  )
    event.respondWith(
      fetch(event.request)
        .then((r) => (r.status >= 500 ? caches.match(UNAVAILABLE).then((f) => f || r) : r))
        .catch(() => caches.match(OFFLINE)),
    );
});
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data.json();
  } catch {}
  const url =
    typeof data.url === 'string' && data.url.startsWith('/partner/') ? data.url : '/partner/';
  event.waitUntil(
    self.registration.showNotification(data.title || 'Halasi Kebpro', {
      body: data.body || 'Új értesítés érkezett.',
      icon: '/partner/assets/partner-v2-192.png',
      tag: data.id || 'kebpro',
      data: { url },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.url || '/partner/'));
});
