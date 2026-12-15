// Píxel de Meta (API de conversiones): cuando un cliente pasa a Aceptado / En producción / Terminado,
// se le avisa a Meta "Purchase" con el monto. Si el cliente vino de un anuncio de WhatsApp, va con el
// identificador del clic (ctwa_clid) y Meta lo atribuye al anuncio exacto: así se ve el ROAS en el Administrador de anuncios.
// Se configura en Bot y ajustes con el ID del píxel y el token del Administrador de eventos (nada más).
//   GET                         → estado de la conexión
//   POST {accion:'config', pixel_id, token, test_code}   (solo administradores)
//   POST {accion:'sincronizar'} → manda las compras que falten (también lo corre el cron)
const crypto = require('crypto');
const L = require('./_lib');
const V = 'v21.0';
const VENDIDO = ['aceptado', 'produccion', 'terminado'];
const sha = s => crypto.createHash('sha256').update(String(s).trim().toLowerCase()).digest('hex');

async function secreto(clave) { return (await L.dbOne(`secretos?clave=eq.${clave}&select=valor`))?.valor || null; }
async function esAdmin(u) {
  const eq = await L.dbGet('equipo?select=user_id,rol');
  return !eq.length || eq.some(m => m.user_id === u.id && m.rol === 'admin');
}

async function enviar(pixel, token, eventos, testCode) {
  const r = await fetch(`https://graph.facebook.com/${V}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: eventos, ...(testCode ? { test_event_code: testCode } : {}) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.error_user_msg || j.error?.message || 'Meta respondió ' + r.status);
  return j;
}

function evento(c, waba) {
  const valor = Number(c.monto_cerrado || c.monto_presupuesto) || 0;
  const t = Math.floor(new Date(c.aceptado_at || c.cerrado_at || Date.now()).getTime() / 1000);
  const base = { event_name: 'Purchase', event_time: Math.min(t, Math.floor(Date.now() / 1000)), event_id: 'compra-' + c.id,
    custom_data: { currency: 'ARS', value: valor, content_name: c.tipo_trabajo || c.descripcion || 'Trabajo' } };
  if (c.ctwa_clid) return { ...base, action_source: 'business_messaging', messaging_channel: 'whatsapp',
    user_data: { ctwa_clid: c.ctwa_clid, ...(waba ? { whatsapp_business_account_id: waba } : {}) } };
  const tel = String(c.telefono || '').replace(/\D/g, '');
  return { ...base, action_source: 'chat', user_data: { ...(tel ? { ph: [sha(tel)] } : {}), ...(c.nombre ? { fn: [sha(c.nombre.split(' ')[0])] } : {}) } };
}

async function sincronizar() {
  const cfg = await L.ajuste('meta_capi'), token = await secreto('meta_capi_token');
  if (!cfg.pixel_id || !token) return { skip: 'sin configurar' };
  const pend = (await L.dbGet(`clientes?estado=in.(${VENDIDO.join(',')})&meta_compra_at=is.null&select=*&limit=200`))
    .filter(c => Number(c.monto_cerrado || c.monto_presupuesto) > 0);
  if (!pend.length) return { ok: true, enviados: 0 };
  const canales = await L.dbGet('canales?select=id,waba_id');
  const wabaDe = c => (canales.find(x => x.id === c.canal_id) || canales[0] || {}).waba_id || null;
  await enviar(cfg.pixel_id, token, pend.map(c => evento(c, wabaDe(c))), cfg.test_code);
  const ahora = new Date().toISOString();
  for (const c of pend) await L.dbUpdate('clientes', `id=eq.${c.id}`, { meta_compra_at: ahora, meta_compra_valor: Number(c.monto_cerrado || c.monto_presupuesto) });
  const total = pend.reduce((s, c) => s + Number(c.monto_cerrado || c.monto_presupuesto), 0);
  await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ clave: 'meta_capi_log', valor: { fecha: ahora, enviados: pend.length, total, deAnuncio: pend.filter(c => c.ctwa_clid).length } }) });
  return { ok: true, enviados: pend.length, total };
}

module.exports = async (req, res) => {
  const auth = String(req.headers.authorization || '');
  const esCron = (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) || (!process.env.CRON_SECRET && /vercel-cron/i.test(req.headers['user-agent'] || ''));
  const u = esCron ? null : await L.usuario(req);
  if (!esCron && !u) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } } b = b || {};
  try {
    if (req.method === 'GET' && !esCron) {
      const cfg = await L.ajuste('meta_capi');
      return res.status(200).json({ pixel_id: cfg.pixel_id || '', tieneToken: !!(await secreto('meta_capi_token')), test_code: cfg.test_code || '' });
    }
    if (b.accion === 'config') {
      if (!(await esAdmin(u))) return res.status(403).json({ error: 'Solo un administrador puede conectar el píxel' });
      const pixel = String(b.pixel_id || '').replace(/\D/g, '');
      if (!pixel) return res.status(400).json({ error: 'Falta el ID del píxel' });
      if (b.token) {
        // probar el token antes de guardarlo
        // El token del Administrador de eventos solo sirve para MANDAR eventos (no para leer el píxel),
        // así que se prueba mandando un evento de prueba, que Meta muestra solo en "Probar eventos" y no cuenta en los anuncios.
        try {
          await enviar(pixel, String(b.token).trim(), [{ event_name: 'PageView', event_time: Math.floor(Date.now() / 1000), action_source: 'system_generated',
            event_id: 'prueba-conexion-' + Date.now(), user_data: { external_id: [sha('prueba-forvik')] } }], 'TEST' + String(Date.now()).slice(-5));
        } catch (e) { return res.status(200).json({ error: 'Meta no aceptó el ID o el token: ' + e.message }); }
        const s = await L.db('secretos?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave: 'meta_capi_token', valor: String(b.token).trim(), updated_at: new Date().toISOString() }) });
        if (!s.ok) return res.status(200).json({ error: 'Falta correr supabase/06_pixel.sql en Supabase' });
      } else if (!(await secreto('meta_capi_token'))) return res.status(400).json({ error: 'Falta el token' });
      await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ clave: 'meta_capi', valor: { pixel_id: pixel, test_code: String(b.test_code || '').trim() || null } }) });
      return res.status(200).json({ ok: true, ...(await sincronizar()) });
    }
    if (b.accion === 'desconectar') {
      if (!(await esAdmin(u))) return res.status(403).json({ error: 'Solo un administrador' });
      await L.db('secretos?clave=eq.meta_capi_token', { method: 'DELETE' });
      await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave: 'meta_capi', valor: {} }) });
      return res.status(200).json({ ok: true });
    }
    return res.status(200).json(await sincronizar());
  } catch (e) { return res.status(200).json({ error: e.message }); }
};
