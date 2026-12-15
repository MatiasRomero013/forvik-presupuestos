// Avisos push al celular (web push con claves VAPID guardadas en la base, solo accesibles con la clave secreta)
const webpush = require('web-push');
const L = require('./_lib');

let claves = null;
async function vapid() {
  if (claves) return claves;
  let c = await L.dbOne('push_config?id=eq.1');
  if (!c) {
    const k = webpush.generateVAPIDKeys();
    await L.db('push_config?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ id: 1, publica: k.publicKey, privada: k.privateKey }) });
    c = await L.dbOne('push_config?id=eq.1');      // si otro proceso la creó primero, usamos esa
  }
  if (!c) return null;
  webpush.setVapidDetails('mailto:avisos@forvik.app', c.publica, c.privada);
  return (claves = c);
}

// Manda un aviso a todos los celulares suscriptos. Nunca tira error (los avisos no deben frenar nada).
// para: usuario responsable (le llega a él y a los administradores). Sin responsable, le llega a todos.
async function avisar(titulo, cuerpo, url, tag, para) {
  try {
    if (!(await vapid())) return;
    let subs = await L.dbGet('push_subs?select=*');
    if (para) {
      const admins = new Set((await L.dbGet('equipo?rol=eq.admin&select=user_id')).map(m => m.user_id));
      const dirigidas = subs.filter(x => x.user_id === para || admins.has(x.user_id) || !x.user_id);
      if (dirigidas.length) subs = dirigidas;
    }
    const datos = JSON.stringify({ titulo, cuerpo: String(cuerpo || '').slice(0, 180), url: url || '/crm', tag });
    await Promise.all(subs.map(async s => {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, datos, { TTL: 3600 }); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await L.db(`push_subs?id=eq.${s.id}`, { method: 'DELETE' }); }
    }));
  } catch (e) { console.warn('push', e.message); }
}

module.exports = { vapid, avisar };
