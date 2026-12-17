// Envía por WhatsApp un mensaje que la app ya guardó en "mensajes" (texto o plantilla)
const L = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!process.env.YCLOUD_API_KEY) return res.status(500).json({ error: 'WhatsApp todavía no está conectado (falta YCLOUD_API_KEY en Vercel)' });
  const u = await L.miembro(req); if (!u) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' });
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const msg = await L.dbOne(`mensajes?id=eq.${Number(body.mensaje_id)}`);
  if (!msg) return res.status(404).json({ error: 'Mensaje no encontrado' });
  const cli = await L.dbOne(`clientes?id=eq.${msg.cliente_id}`);
  if (!cli?.telefono) return res.status(400).json({ error: 'El cliente no tiene teléfono' });
  const canal = (cli.canal_id && await L.dbOne(`canales?id=eq.${cli.canal_id}`)) || await L.dbOne('canales?telefono=not.is.null&order=id.asc');
  if (!canal?.telefono) return res.status(400).json({ error: 'Todavía no hay un número de WhatsApp conectado (llega solo con el primer mensaje que entre)' });

  let env;
  const abierta = cli.ultimo_msg_cliente && (Date.now() - new Date(cli.ultimo_msg_cliente)) < 24 * 3600e3;
  const solo24 = (await L.ajuste('seguimiento')).solo24 === true;   // protección de la cuenta (Bot y ajustes → Seguimiento)
  if (body.plantilla && abierta) body.plantilla = null;              // con la ventana abierta va como texto normal (gratis)
  if (body.plantilla && solo24) return fail(res, msg, 'No se envió: está activado "Solo escribir dentro de las 24 h" para cuidar la cuenta. Esperá a que el cliente escriba, o desactivalo en Bot y ajustes → Seguimiento.');
  if (body.plantilla) {
    const tpl = await L.dbOne(`plantillas?nombre=eq.${encodeURIComponent(body.plantilla)}`);
    if (tpl && tpl.estado_meta !== 'aprobada') {
      return fail(res, msg, `La plantilla "${tpl.titulo || tpl.nombre}" todavía no está aprobada por Meta`);
    } else {
      const n = (String(tpl?.texto || '').match(/\{\{\d+\}\}/g) || []).length;
      const params = n ? [String(cli.nombre || '').split(' ')[0] || 'cliente'] : [];
      env = await L.enviarWA({ from: canal.telefono, to: cli.telefono, plantilla: body.plantilla, idioma: tpl?.idioma || 'es_AR', params, externalId: msg.id });
    }
  } else {
    // Si nunca vimos un mensaje del cliente (charla que venía del celular), lo intentamos: WhatsApp lo rechaza si la ventana está cerrada
    if (cli.ultimo_msg_cliente && !abierta) return fail(res, msg, solo24 ? 'No se envió: pasaron más de 24 h desde el último mensaje del cliente. Esperá a que vuelva a escribir.' : 'Pasaron más de 24 h desde el último mensaje del cliente: hay que usar una plantilla aprobada');
    if (['image', 'video', 'audio', 'document'].includes(msg.tipo) && msg.media_path) {
      const mp = String(msg.media_path), hijos = (await L.dbGet(`clientes?select=id&padre_id=eq.${cli.id}`).catch(() => [])).map(h => h.id);
      const permitidos = [cli.id, ...hijos].flatMap(i => [`chat/${i}/`, `clientes/${i}/docs/`]);
      if (mp.includes('..') || !permitidos.some(p => mp.startsWith(p))) return fail(res, msg, 'Archivo no válido');
      const link = await L.linkTemporal(msg.media_path);
      if (!link) return fail(res, msg, 'No se pudo preparar el archivo para WhatsApp');
      env = await L.enviarWA({ from: canal.telefono, to: cli.telefono, externalId: msg.id, media: { tipo: msg.tipo, link, nombre: msg.tipo === 'document' ? msg.texto : null, caption: msg.tipo !== 'document' ? msg.texto : null } });
    } else {
      env = await L.enviarWA({ from: canal.telefono, to: cli.telefono, texto: msg.texto, externalId: msg.id });
    }
  }
  if (!env.ok) return fail(res, msg, env.error);
  await L.dbUpdate('mensajes', `id=eq.${msg.id}`, { estado: 'enviado', wa_id: env.wamid || null });
  return res.status(200).json({ ok: true });
};

async function fail(res, msg, error) {
  await L.dbUpdate('mensajes', `id=eq.${msg.id}`, { estado: 'error' });
  return res.status(400).json({ error });
}
