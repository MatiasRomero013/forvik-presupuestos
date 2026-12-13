// Service worker de Forvik: recibe los avisos push aunque la app esté cerrada
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { titulo: 'Forvik', cuerpo: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Forvik', {
    body: d.cuerpo || '', icon: '/assets/icon-192.png', badge: '/assets/icon-192.png',
    tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/crm' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/crm';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (w.url.includes('/crm')) { await w.focus(); w.navigate ? w.navigate(url) : w.postMessage({ ir: url }); return; } }
    await self.clients.openWindow(url);
  })());
});
