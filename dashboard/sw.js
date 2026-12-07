const CACHE = 'multi-shell-v2';
const SHELL = [
  '/group-chat.html',
  '/group-chat.js',
  '/agents.html',
  '/memory.html',
  '/liveware.html',
  '/help.html',
  '/manifest.webmanifest',
  '/assets/icon.png',
  '/push-client.js',
  '/assets/pwa-192.png',
  '/assets/pwa-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'Multi', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'Multi', {
    body: data.body || '',
    icon: '/assets/pwa-192.png',
    badge: '/assets/pwa-192.png',
    data: { url: data.url || '/group-chat.html' },
    tag: 'multi-task',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/group-chat.html';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const found = list.find((client) => client.url.includes(url));
    if (found) return found.focus();
    return clients.openWindow(url);
  }));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/group-chat.html')));
    return;
  }
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok && url.origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  })));
});
