/* Henry VIP Space · service worker (push + cache PWA)
   A versão é injetada pelo servidor (hash dos assets) a cada request. */
const VERSION = 'hv-dev';
const CORE = [
  '/',
  '/assets/app.css',
  '/assets/common.js',
  '/vendor/gsap/gsap.min.js',
  '/vendor/fontawesome/css/all.min.css',
  '/vendor/fontawesome/webfonts/fa-solid-900.woff2',
  '/vendor/fontawesome/webfonts/fa-regular-400.woff2',
  '/vendor/fontawesome/webfonts/fa-brands-400.woff2',
  '/vendor/fonts/playfair-500.woff2',
  '/vendor/fonts/playfair-600.woff2',
  '/vendor/fonts/playfair-500i.woff2',
  '/vendor/fonts/poppins-600.woff2',
  '/vendor/fonts/spline-500.woff2',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-180.png',
  '/icons/favicon-32.png',
  '/manifest.webmanifest',
  '/favicon.svg',
];

self.addEventListener('install', (event) => {
  // Nunca pula a espera aqui: quem decide é a página (SKIP_WAITING).
  // Primeira instalação: a página ativa na hora (sem controller).
  // Atualização: a página mostra o banner discreto e ativa após o clique.
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(CORE).catch(() => {})));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/* ------------------------------------------------------------------ fetch
   - /api/ e mídia protegida: nunca cacheia (sempre rede).
   - Navegações: rede primeiro, casa '/' se offline.
   - Assets/fontes/ícones: cache primeiro com revalidação em segundo plano. */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(VERSION);
        return (await cache.match('/')) || Response.error();
      }),
    );
    return;
  }

  const isStatic =
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/vendor/') ||
    url.pathname.startsWith('/icons/');
  if (!isStatic) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })(),
  );
});

/* ------------------------------------------------------------------- push */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Henry VIP Space';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-badge-96.png',
    tag: data.tag || 'henry-vip',
    renotify: true,
    vibrate: [18, 40, 18],
    data: { url: data.url || '/vip' },
  };
  const badgePromise =
    typeof navigator !== 'undefined' &&
    typeof navigator.setAppBadge === 'function' &&
    typeof data.badgeCount === 'number'
      ? navigator.setAppBadge(data.badgeCount).catch(() => {})
      : Promise.resolve();
  event.waitUntil(Promise.all([self.registration.showNotification(title, options), badgePromise]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/vip';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    }),
  );
});
