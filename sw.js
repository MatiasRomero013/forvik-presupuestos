// Service worker de Forvik: recibe los avisos push aunque la app esté cerrada
// Guarda la app en el celular para que abra al instante:
// - /assets (estilos, íconos, librerías, fuentes): se usan de la copia guardada (tienen versión en el nombre)
// - las páginas: se piden a internet y, si tarda más de 3 s o no hay señal, se muestra la última copia guardada
// - los datos (Supabase) y /api nunca se guardan acá
const CACHE = 'forvik-v10';
const PRECARGA = ['/crm', '/', '/assets/vendor/supabase-2.120.1.js', '/assets/logo.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECARGA)).catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (u.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(CACHE).then(async c => (await c.match(r)) || fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; })));
    return;
  }
  if (r.mode === 'navigate' || r.destination === 'document') {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const red = fetch(r).then(res => { if (res.ok) c.put(u.pathname, res.clone()); return res; });
      const guardada = await c.match(u.pathname);
      if (!guardada) return red;
      return Promise.race([red, new Promise(ok => setTimeout(() => ok(guardada), 3000))]).catch(() => guardada);
    })());
  }
});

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
