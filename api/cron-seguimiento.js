// Todos los días: si el seguimiento automático está activado, escribe a los presupuestos enviados sin respuesta
const L = require('./_lib');

module.exports = async (req, res) => {
  const auth = String(req.headers.authorization || '');
  const ok = (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) || (!process.env.CRON_SECRET && /vercel-cron/i.test(req.headers['user-agent'] || ''));
  if (!ok) return res.status(401).json({ error: 'solo cron' });
  const cfg = await L.ajuste('seguimiento');
  if (!cfg.automatico || !process.env.YCLOUD_API_KEY) return res.status(200).json({ skip: 'apagado' });
  if (cfg.solo24 !== false) return res.status(200).json({ skip: 'solo dentro de 24 h' });   // protección de la cuenta activada
  const dias = Number(cfg.dias) || 3, max = Number(cfg.max) || 3;
  const tpls = await L.dbGet('plantillas?nombre=like.seguimiento*&select=*');
  const tplPara = c => { const n = (c.seguimientos || 0) + 1; return tpls.find(t => t.nombre === (n > 1 ? 'seguimiento_' + n : 'seguimiento')) || tpls.find(t => t.nombre === 'seguimiento'); };
  const ahora = Date.now(); let enviados = 0;
  const lista = await L.dbGet('clientes?estado=eq.enviado&select=*');
  for (const c of lista) {
    if ((c.seguimientos || 0) >= max || !c.telefono) continue;
    const toca = c.seguimiento_at ? new Date(c.seguimiento_at) <= ahora : new Date(c.enviado_at || c.updated_at).getTime() + dias * 864e5 <= ahora;
    if (!toca) continue;
    const canal = (c.canal_id && await L.dbOne(`canales?id=eq.${c.canal_id}`)) || await L.dbOne('canales?telefono=not.is.null');
    if (!canal?.telefono) continue;
    const tpl = tplPara(c);
    const texto = (tpl?.texto || 'Hola {{1}}, ¿pudiste ver el presupuesto?').replace(/\{\{1\}\}/g, String(c.nombre || '').split(' ')[0] || '');
    const abierta = c.ultimo_msg_cliente && (ahora - new Date(c.ultimo_msg_cliente)) < 24 * 3600e3;
    if (!abierta && tpl?.estado_meta !== 'aprobada') continue;   // sin plantilla aprobada no se puede escribir
    const row = await L.dbInsert('mensajes', { cliente_id: c.padre_id || c.id, canal_id: canal.id, sentido: 'out', autor: 'seguimiento automático', tipo: abierta ? 'text' : 'template', texto, estado: 'pendiente' });
    const env = abierta ? await L.enviarWA({ from: canal.telefono, to: c.telefono, texto, externalId: row?.id })
                        : await L.enviarWA({ from: canal.telefono, to: c.telefono, plantilla: tpl.nombre, idioma: tpl.idioma || 'es_AR', params: [String(c.nombre || '').split(' ')[0] || 'cliente'], externalId: row?.id });
    if (row) await L.dbUpdate('mensajes', `id=eq.${row.id}`, env.ok ? { estado: 'enviado', wa_id: env.wamid || null } : { estado: 'error' });
    if (env.ok) { enviados++; await L.dbUpdate('clientes', `id=eq.${c.id}`, { seguimientos: (c.seguimientos || 0) + 1, seguimiento_at: new Date(ahora + dias * 864e5).toISOString(), ultimo_msg: new Date().toISOString() }); }
  }
  return res.status(200).json({ ok: true, enviados });
};
