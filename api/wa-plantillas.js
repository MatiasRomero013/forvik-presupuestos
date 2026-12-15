// Manda las plantillas a Meta para aprobación (vía YCloud) y actualiza su estado
const L = require('./_lib');
const MAPA = { APPROVED: 'aprobada', REJECTED: 'rechazada', PENDING: 'en revisión', PAUSED: 'pausada', DISABLED: 'deshabilitada' };

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!process.env.YCLOUD_API_KEY) return res.status(500).json({ error: 'Falta YCLOUD_API_KEY en Vercel' });
  const u = await L.usuario(req); if (!u) return res.status(401).json({ error: 'Sesión vencida' });
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const canal = await L.dbOne('canales?waba_id=not.is.null&order=id.asc');
  if (!canal) return res.status(400).json({ error: 'Todavía no entró ningún mensaje por WhatsApp (de ahí sale el ID de tu cuenta). Mandate un mensaje de prueba primero.' });

  if (body.accion === 'enviar') {
    const tpl = await L.dbOne(`plantillas?id=eq.${Number(body.id)}`);
    if (!tpl) return res.status(404).json({ error: 'No existe' });
    const nombre = String(tpl.nombre).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_]/g, '_').slice(0, 60);
    const n = (tpl.texto.match(/\{\{\d+\}\}/g) || []).length;
    const r = await L.ycloud('/whatsapp/templates', {
      wabaId: canal.waba_id, name: nombre, language: tpl.idioma || 'es_AR', category: tpl.categoria || 'UTILITY',
      components: [{ type: 'BODY', text: tpl.texto, ...(n ? { example: { body_text: [Array.from({ length: n }, (_, i) => i === 0 ? 'Juan' : 'ejemplo')] } } : {}) }]
    });
    if (!r.ok) {
      const err = r.data?.error?.message || r.data?.message || 'Meta/YCloud rechazó la plantilla';
      // Si ya existe en Meta (doble toque o se mandó antes), no es un error: traemos su estado real
      if (/already exists|ya existe/i.test(err)) {
        const l = await L.ycloud(`/whatsapp/templates?filter.wabaId=${encodeURIComponent(canal.waba_id)}&limit=100`, null, 'GET');
        const t = (l.data?.items || []).find(x => x.name === nombre && (x.language || '') === (tpl.idioma || 'es_AR')) || (l.data?.items || []).find(x => x.name === nombre);
        const estado = t ? (MAPA[String(t.status).toUpperCase()] || String(t.status).toLowerCase()) : 'en revisión';
        await L.dbUpdate('plantillas', `id=eq.${tpl.id}`, { nombre, estado_meta: estado });
        return res.status(200).json({ ok: true, yaExistia: true, estado });
      }
      return res.status(400).json({ error: err });
    }
    await L.dbUpdate('plantillas', `id=eq.${tpl.id}`, { nombre, estado_meta: 'en revisión' });
    return res.status(200).json({ ok: true, estado: 'en revisión' });
  }

  // accion "sync": traer el estado de todas las plantillas
  const r = await L.ycloud(`/whatsapp/templates?filter.wabaId=${encodeURIComponent(canal.waba_id)}&limit=100`, null, 'GET');
  if (!r.ok) return res.status(400).json({ error: r.data?.error?.message || 'No pude leer las plantillas' });
  let n = 0;
  for (const t of (r.data?.items || [])) {
    const up = await L.dbUpdate('plantillas', `nombre=eq.${encodeURIComponent(t.name)}`, { estado_meta: MAPA[String(t.status).toUpperCase()] || String(t.status).toLowerCase() });
    if (up.ok && up.data?.length) n++;
  }
  return res.status(200).json({ ok: true, actualizadas: n });
};
