/*
 * CARNIX installability and Web Push service worker.
 * Authenticated application data remains network-only; notifications contain no case details.
 */
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { payload = { body: event.data?.text() || '' }; }
  const title = payload.title || 'CARNIX update';
  const options = {
    body: payload.body || 'Open CARNIX to view your assigned work.',
    icon: '/assets/icons/carnix-mark-192.png',
    badge: '/assets/icons/carnix-mark-192.png',
    tag: payload.tag || 'carnix-delivery-route',
    renotify: true,
    data: { url: payload.url || '/app.html#/delivery' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/app.html#/delivery', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      if ('focus' in client) {
        await client.focus();
        client.navigate?.(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
