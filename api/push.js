// GET  /api/push            → clave pública para suscribirse
// POST /api/push {accion}   → suscribir | desuscribir | probar
const L = require('./_lib');
const P = require('./_push');

module.exports = async (req, res) => {
  const u = await L.miembro(req); if (!u) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' });
  const c = await P.vapid();
  if (!c) return res.status(500).json({ error: 'Falta correr supabase/04_avisos.sql en Supabase' });
  if (req.method === 'GET') return res.status(200).json({ publica: c.publica });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (b.accion === 'suscribir') {
    const s = b.sub || {};
    if (!s.endpoint || !s.keys?.p256dh) return res.status(400).json({ error: 'Suscripción inválida' });
    const r = await L.db('push_subs?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, user_id: u.id || null, dispositivo: String(b.dispositivo || '').slice(0, 120) }) });
    if (!r.ok) return res.status(500).json({ error: 'No se pudo guardar. ¿Corriste supabase/04_avisos.sql?' });
    await P.avisar('🔔 Avisos activados', 'Te vamos a avisar cuando escriba un cliente o haya novedades.', '/crm');
    return res.status(200).json({ ok: true });
  }
  if (b.accion === 'desuscribir') {
    if (b.endpoint) await L.db(`push_subs?endpoint=eq.${encodeURIComponent(b.endpoint)}`, { method: 'DELETE' });
    return res.status(200).json({ ok: true });
  }
  if (b.accion === 'probar') { await P.avisar('🔔 Prueba de Forvik', 'Si ves esto, los avisos funcionan ✔', '/crm'); return res.status(200).json({ ok: true }); }
  res.status(400).json({ error: 'Acción desconocida' });
};
