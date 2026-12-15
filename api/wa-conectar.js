// Conectar WhatsApp desde la app con el QR oficial de Meta (Embedded Signup, coexistencia).
// Se activa cuando están en Vercel: META_APP_ID, META_APP_SECRET y META_ES_CONFIG_ID
// (los da Meta al aprobarte como Tech Provider / YCloud al darte de alta como socio).
const L = require('./_lib');
const G = 'https://graph.facebook.com/v21.0';

async function esAdmin(u) {
  const eq = await L.dbGet('equipo?select=user_id,rol');
  return !eq.length || eq.some(m => m.user_id === u.id && m.rol === 'admin');
}
async function graph(path, opts = {}) {
  const r = await fetch(G + path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Meta respondió ' + r.status);
  return j;
}

module.exports = async (req, res) => {
  const u = await L.miembro(req); if (!u) return res.status(401).json({ error: 'Sesión vencida' });
  const listo = !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_ES_CONFIG_ID);

  if (req.method === 'GET') {
    const canales = await L.dbGet('canales?select=id,nombre,telefono,waba_id,conectado_at&order=id').catch(() => []);
    return res.status(200).json({ listo, appId: listo ? process.env.META_APP_ID : null, configId: listo ? process.env.META_ES_CONFIG_ID : null, conectados: canales.filter(c => c.telefono) });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!listo) return res.status(400).json({ error: 'La conexión con QR todavía no está habilitada (falta la aprobación de Meta).' });
  if (!(await esAdmin(u))) return res.status(403).json({ error: 'Solo un administrador puede conectar WhatsApp' });

  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (!b.code || !b.waba_id) return res.status(400).json({ error: 'Faltan datos de Meta. Probá de nuevo y terminá todos los pasos de la ventana.' });
  try {
    // 1) cambiar el código por la clave del negocio
    const tok = await graph(`/oauth/access_token?client_id=${process.env.META_APP_ID}&client_secret=${process.env.META_APP_SECRET}&code=${encodeURIComponent(b.code)}`);
    const token = tok.access_token;
    // 2) que los mensajes de ese número lleguen a nuestro sistema
    await graph(`/${b.waba_id}/subscribed_apps`, { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    // 3) datos del número
    let tel = null, nombre = null;
    if (b.phone_number_id) {
      const p = await graph(`/${b.phone_number_id}?fields=display_phone_number,verified_name`, { headers: { Authorization: 'Bearer ' + token } }).catch(() => ({}));
      tel = L.telNorm(p.display_phone_number); nombre = p.verified_name || null;
    }
    // 4) guardar (la clave queda solo del lado del servidor)
    await L.db('secretos?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave: 'wa_token_' + b.waba_id, valor: token, updated_at: new Date().toISOString() }) });
    const datos = { waba_id: b.waba_id, phone_number_id: b.phone_number_id || null, conectado_at: new Date().toISOString(), ...(tel ? { telefono: tel } : {}) };
    const ya = (tel && await L.dbOne(`canales?telefono=eq.${encodeURIComponent(tel)}`)) || await L.dbOne(`canales?waba_id=eq.${encodeURIComponent(b.waba_id)}`);
    if (ya) await L.dbUpdate('canales', `id=eq.${ya.id}`, datos);
    else await L.dbInsert('canales', { nombre: nombre || 'WhatsApp ' + (tel || ''), ...datos });
    return res.status(200).json({ ok: true, telefono: tel, nombre });
  } catch (e) {
    return res.status(400).json({ error: 'No se pudo terminar la conexión: ' + e.message });
  }
};
