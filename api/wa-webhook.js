// Recibe los eventos de WhatsApp desde YCloud
// URL a cargar en YCloud → Developers → Webhooks:  https://forvik-presupuestos.vercel.app/api/wa-webhook?k=TU_TOKEN
// Eventos: whatsapp.inbound_message.received · whatsapp.message.updated · whatsapp.smb.message.echoes · whatsapp.template.reviewed
const L = require('./_lib');
const P = require('./_push');
const { correrBot, logBot } = require('./_bot');
let waitUntil = null; try { ({ waitUntil } = require('@vercel/functions')); } catch {}

const ESPERA_DEF = 25;    // segundos que espera el bot para juntar varios mensajes seguidos del cliente (se cambia en Bot y ajustes)

async function canalPara(telNegocio, wabaId) {
  const tel = L.telNorm(telNegocio);
  let canal = tel ? await L.dbOne(`canales?telefono=eq.${encodeURIComponent(tel)}`) : null;
  if (!canal) {
    // primer mensaje: el primer número sin teléfono queda asignado a este
    canal = await L.dbOne('canales?telefono=is.null&order=id.asc');
    if (canal) { await L.dbUpdate('canales', `id=eq.${canal.id}`, { telefono: tel, waba_id: wabaId || null }); canal.telefono = tel; }
    else canal = await L.dbInsert('canales', { nombre: 'WhatsApp ' + (tel || ''), telefono: tel, waba_id: wabaId || null });
  } else if (wabaId && !canal.waba_id) await L.dbUpdate('canales', `id=eq.${canal.id}`, { waba_id: wabaId });
  return canal;
}

// Si llegan 2 mensajes juntos de un número nuevo (ej. foto + texto), los dos procesos podrían crear el cliente.
// Nos quedamos siempre con el más viejo y pasamos ahí los mensajes de los duplicados.
async function unificar(tel) {
  const todos = (await L.dbGet(`clientes?telefono=eq.${encodeURIComponent(tel)}&order=created_at.asc,id.asc&select=*`)).filter(c => !c.padre_id);  // los trabajos extra no cuentan
  if (todos.length <= 1) return todos[0] || null;
  const [prin, ...dup] = todos;
  for (const d of dup) {
    await L.dbUpdate('mensajes', `cliente_id=eq.${d.id}`, { cliente_id: prin.id });
    if (d.fotos?.length) prin.fotos = [...(prin.fotos || []), ...d.fotos];
    await L.db(`clientes?id=eq.${d.id}`, { method: 'DELETE' });
  }
  if (dup.some(d => d.fotos?.length)) await L.dbUpdate('clientes', `id=eq.${prin.id}`, { fotos: prin.fotos });
  return prin;
}

async function clientePara(telCliente, canal, perfil, referral) {
  const tel = L.telNorm(telCliente);
  let cli = await unificar(tel);
  if (!cli) {
    const bot = await L.ajuste('bot');
    const responsable = await L.elegirResponsable();
    // Si vino de un anuncio y Meta Ads está conectado: guardar el nombre real de la campaña (así se cruza con el gasto)
    let campReal = null;
    if (referral?.source_id && process.env.META_ADS_TOKEN) {
      try {
        const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(referral.source_id)}?fields=campaign{name}&access_token=${process.env.META_ADS_TOKEN}`, { signal: AbortSignal.timeout(4000) });
        const j = await r.json(); campReal = j?.campaign?.name || null;
      } catch {}
    }
    const fila = {
      telefono: tel, canal_id: canal.id, nombre: perfil?.name || null, estado: 'nuevo', bot_activo: bot.activo !== false,
      origen: referral ? 'Anuncio de WhatsApp' : 'WhatsApp',
      campana: campReal || referral?.headline || null, anuncio_id: referral?.source_id || null, anuncio_titulo: referral?.headline || referral?.body || null,
    };
    let nuevo = await L.dbInsert('clientes', responsable ? { ...fila, responsable } : fila);
    if (!nuevo && responsable) nuevo = await L.dbInsert('clientes', fila);   // por si todavía no se corrió el SQL del reparto
    if (!nuevo) { await L.sleep(300); cli = await unificar(tel); }   // otro proceso lo creó en el mismo instante
    else { await L.sleep(400); cli = await unificar(tel) || nuevo; } // si otro proceso lo creó antes, usamos ese
    if (cli && nuevo && cli.id === nuevo.id) cli._nuevo = true;
  } else if (referral && !cli.campana) {
    await L.dbUpdate('clientes', `id=eq.${cli.id}`, { campana: referral.headline || null, anuncio_id: referral.source_id || null, anuncio_titulo: referral.headline || null });
  }
  return cli;
}

const EXT = t => (/jpeg|jpg/.test(t) ? 'jpg' : /png/.test(t) ? 'png' : /webp/.test(t) ? 'webp' : /ogg/.test(t) ? 'ogg' : /mpeg|mp3/.test(t) ? 'mp3' : /mp4/.test(t) ? 'mp4' : /pdf/.test(t) ? 'pdf' : 'bin');

// Convierte un mensaje de WhatsApp (entrante o eco) a una fila de "mensajes"
async function aFila(m, cli, sentido, autor) {
  const fila = { cliente_id: cli.id, canal_id: cli.canal_id, sentido, autor, tipo: m.type || 'text', wa_id: m.wamid || m.id || null, estado: sentido === 'out' ? 'enviado' : null };
  const media = m.image || m.audio || m.voice || m.video || m.document || m.sticker;
  if (m.type === 'text') fila.texto = m.text?.body || '';
  else if (m.type === 'location') { fila.lat = m.location?.latitude; fila.lng = m.location?.longitude; fila.texto = [m.location?.name, m.location?.address].filter(Boolean).join(' – ') || null; }
  else if (m.type === 'button') fila.texto = m.button?.text || '';
  else if (m.type === 'interactive') fila.texto = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
  else if (m.type === 'reaction') fila.texto = m.reaction?.emoji || '';
  else if (media) {
    fila.texto = media.caption || (m.type === 'document' ? media.filename || null : null);
    if (m.type === 'voice') fila.tipo = 'audio';
    if (m.type === 'sticker') fila.tipo = 'image';
    if (media.link) {
      const bin = await L.bajarMedia(media.link);
      if (bin) {
        const path = `clientes/${cli.id}/wa-${Date.now()}-${(m.id || '').slice(-6)}.${EXT(bin.type)}`;
        if (await L.subirArchivo(path, bin.buffer, bin.type)) fila.media_path = path;
        if (fila.tipo === 'audio' && sentido === 'in') { const t = await L.transcribir(bin.buffer, bin.type); if (t) fila.texto = t; }
      }
    }
  } else fila.texto = `[${m.type}]`;
  return fila;
}

async function entrante(ev) {
  const m = ev.whatsappInboundMessage; if (!m) return;
  const canal = await canalPara(m.to, m.wabaId);
  const cli = await clientePara(m.from, canal, m.customerProfile, m.referral);
  if (!cli) return;
  const fila = await aFila(m, cli, 'in', 'cliente');
  const ins = await L.db('mensajes', { method: 'POST', body: JSON.stringify(fila) });
  if (!ins.ok) return;                                    // ya lo teníamos (YCloud reintentó)
  const msgId = ins.data?.[0]?.id;
  const ahora = new Date().toISOString();
  const patch = { ultimo_msg: ahora, ultimo_msg_cliente: ahora, no_leidos: (cli.no_leidos || 0) + 1 };
  if (!cli.nombre && m.customerProfile?.name) patch.nombre = m.customerProfile.name;
  if (fila.tipo === 'location' && fila.lat != null){ patch.lat = fila.lat; patch.lng = fila.lng; patch.km = null; if (!cli.direccion && fila.texto) patch.direccion = fila.texto; }
  if (fila.tipo === 'image' && fila.media_path) patch.fotos = [...(cli.fotos || []), { path: fila.media_path, tipo: 'lugar', fecha: ahora }];
  if (cli.estado === 'perdido') patch.estado = 'datos';   // volvió a escribir
  await L.dbUpdate('clientes', `id=eq.${cli.id}`, patch);

  // Aviso al celular: consulta nueva, o mensaje de un cliente que el bot no atiende (lo tenés que responder vos)
  const nom = patch.nombre || cli.nombre || cli.telefono || 'Cliente';
  const que = fila.texto || { image: '📷 Foto', audio: '🎤 Audio', video: '🎬 Video', document: '📄 Documento', location: '📍 Ubicación' }[fila.tipo] || 'Mensaje nuevo';
  const botCfg = await L.ajuste('bot');
  const atiendeBot = botCfg.activo !== false && cli.bot_activo && ['nuevo', 'datos'].includes(patch.estado || cli.estado);
  if (cli._nuevo) await P.avisar('🆕 Nueva consulta: ' + nom, que + (atiendeBot ? ' · el bot ya la está atendiendo' : ''), `/crm#chats/${cli.id}`, 'chat-' + cli.id, cli.responsable);
  else if (!atiendeBot) await P.avisar('💬 ' + nom, que, `/crm#chats/${cli.id}`, 'chat-' + cli.id, cli.responsable);

  // Bot: esperar unos segundos por si manda varios mensajes seguidos; responde solo la última ejecución
  const seg = Math.min(50, Math.max(3, Number((await L.ajuste('bot')).espera) || ESPERA_DEF));
  await L.sleep(seg * 1000);
  const ultimo = await L.dbOne(`mensajes?cliente_id=eq.${cli.id}&sentido=eq.in&order=created_at.desc&select=id`);
  if (ultimo && ultimo.id !== msgId) return;
  let r;
  try { r = await correrBot(cli.id, canal); } catch (e) { r = { error: String(e?.message || e) }; }
  await logBot(cli.nombre || cli.telefono, r || {});
}

async function eco(ev) {
  const m = ev.whatsappMessage; if (!m) return;
  const canal = await canalPara(m.from, m.wabaId);
  const cli = await clientePara(m.to, canal, m.customerProfile, null);
  if (!cli) return;
  const fila = await aFila(m, cli, 'out', 'celular');
  const ins = await L.db('mensajes', { method: 'POST', body: JSON.stringify(fila) });
  if (!ins.ok) return;
  // Una persona respondió desde el celular: el bot se calla con este cliente
  await L.dbUpdate('clientes', `id=eq.${cli.id}`, { ultimo_msg: new Date().toISOString(), bot_activo: false, no_leidos: 0 });
}

const ESTADOS = { accepted: 'enviado', sent: 'enviado', delivered: 'entregado', read: 'leído', failed: 'error' };
async function estado(ev) {
  const m = ev.whatsappMessage; if (!m) return;
  const est = ESTADOS[m.status]; if (!est) return;
  const patch = { estado: est }; if (m.wamid) patch.wa_id = m.wamid;
  if (m.externalId && /^\d+$/.test(m.externalId)) await L.dbUpdate('mensajes', `id=eq.${m.externalId}`, patch);
  else if (m.wamid) await L.dbUpdate('mensajes', `wa_id=eq.${encodeURIComponent(m.wamid)}`, { estado: est });
}

async function plantilla(ev) {
  const t = ev.whatsappTemplate; if (!t?.name) return;
  const st = String(t.status || '').toUpperCase();
  const map = { APPROVED: 'aprobada', REJECTED: 'rechazada', PENDING: 'en revisión', PAUSED: 'pausada', DISABLED: 'deshabilitada' };
  await L.dbUpdate('plantillas', `nombre=eq.${encodeURIComponent(t.name)}`, { estado_meta: map[st] || st.toLowerCase() });
}

module.exports = async (req, res) => {
  if (req.method === 'GET') return res.status(200).send('ok');
  const tok = process.env.WA_WEBHOOK_TOKEN;
  if (tok && req.query?.k !== tok) return res.status(401).json({ error: 'token' });
  let ev = req.body; if (typeof ev === 'string') { try { ev = JSON.parse(ev); } catch { ev = {}; } }
  const tipo = ev?.type || '';
  const trabajo = (async () => {
    try {
      if (tipo === 'whatsapp.inbound_message.received') await entrante(ev);
      else if (tipo === 'whatsapp.smb.message.echoes') await eco(ev);
      else if (tipo === 'whatsapp.message.updated') await estado(ev);
      else if (tipo === 'whatsapp.template.reviewed') await plantilla(ev);
    } catch (e) { console.error('wa-webhook', tipo, e); }
  })();
  if (waitUntil) { waitUntil(trabajo); return res.status(200).json({ ok: true }); }
  await trabajo; return res.status(200).json({ ok: true });
};
