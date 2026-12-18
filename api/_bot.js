// Cerebro del bot secretario de WhatsApp — Forvik
const L = require('./_lib');

const TOOLS = [
  {
    name: 'guardar_datos',
    description: 'Guarda en la ficha del cliente lo que se averiguó. Llamala cada vez que el cliente da un dato nuevo.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        tipo_trabajo: { type: 'string', enum: ['Techo', 'Portón', 'Reja', 'Frente de reja', 'Puerta', 'Otro'] },
        medidas: { type: 'string', description: 'Medidas aproximadas tal como las dio, ej "6 x 4 m" o "3,50 ancho x 2 alto"' },
        diseno: { type: 'string', description: 'Diseño pedido: descripción, o "como la foto de referencia"' },
        direccion: { type: 'string', description: 'Dirección escrita (calle, número, departamento)' },
        descripcion: { type: 'string', description: 'Resumen corto de lo que pide' },
        disponibilidad: { type: 'string', description: 'Días y horarios que el cliente puede para la visita' },
        ultima_foto_es: { type: 'string', enum: ['lugar', 'diseno', 'otro'], description: 'Qué muestra la última foto que mandó' }
      }
    }
  },
  {
    name: 'marcar_completo',
    description: 'Usar SOLO cuando ya están todos los datos mínimos. Pausa el bot para este cliente y avisa al equipo.',
    input_schema: { type: 'object', properties: { resumen: { type: 'string', description: 'Resumen del pedido para el equipo' } }, required: ['resumen'] }
  },
  {
    name: 'pedir_visita',
    description: 'Usar cuando el cliente quiere que vayamos a ver/medir antes de presupuestar, y ya tenés su dirección o ubicación (y si la dio, su preferencia de días/horarios). Pausa el bot y avisa al equipo para que confirme día y horario.',
    input_schema: { type: 'object', properties: { resumen: { type: 'string', description: 'Qué necesita y por qué pide la visita' }, disponibilidad: { type: 'string', description: 'Días/horarios que prefiere, si los dijo' } }, required: ['resumen'] }
  },
  {
    name: 'derivar_humano',
    description: 'Usar si el cliente pide hablar con una persona, está molesto, pregunta algo que el bot no puede resolver (precios, plazos) o es un tema que no es un presupuesto nuevo.',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] }
  }
];

function faltantes(cli, fotos) {
  const f = [];
  if (!cli.tipo_trabajo && !cli.descripcion) f.push('qué trabajo necesita');
  if (!cli.medidas) f.push('medidas aproximadas');
  if (!fotos.lugar && !fotos.otro && !(fotos.diseno > 1)) f.push('foto del lugar');
  if (!cli.diseno && !fotos.diseno) f.push('diseño (foto de referencia o descripción)');
  if (!cli.direccion && cli.lat == null) f.push('dirección o ubicación aproximada');
  if (!cli.nombre) f.push('nombre');
  return f;
}

function sistema(cfg, cli, fotos, primera) {
  const hoy = new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/San_Juan', weekday: 'long', day: 'numeric', month: 'long' });
  const neg = cfg._negocio || {}, nombreNeg = neg.nombre || 'Forvik Metalúrgica', lugar = neg.ciudad || (neg.nombre ? '' : 'San Juan, Argentina');
  return `Sos el ${cfg.nombre_asistente || 'asistente de ' + nombreNeg}, por WhatsApp, de ${nombreNeg}${lugar ? ` (${lugar})` : ''}. Hoy es ${hoy}.
Trabajos que hacemos: ${cfg.trabajos || 'techos, portones, rejas, frentes y puertas'}.
${(() => { const r = [['Instagram', neg.instagram], ['Página web', neg.pagina], ['Tienda', neg.tienda], ['Facebook', neg.facebook], ['TikTok', neg.tiktok], ['YouTube', neg.youtube]].filter(x => x[1]); return r.length ? `Si el cliente quiere ver trabajos hechos, podés pasarle: ${r.map(x => x[0] + ' ' + x[1]).join(' · ')}.\n` : ''; })()}Tu objetivo: juntar la información para que el equipo arme un PRESUPUESTO ESTIMATIVO. No das precios ni plazos.

Datos a pedir (de a uno o dos por mensaje, en orden natural según la charla):
${(cfg.pedir || []).map(p => '- ' + p).join('\n')}

La información está completa cuando: ${cfg.completo_cuando || 'hay foto del lugar, dirección, medidas y diseño.'}
Qué explicar sobre el presupuesto (una vez, cuando venga al caso): ${cfg.explicar || ''}

Reglas:
${(cfg.reglas || []).map(r => '- ' + r).join('\n')}
- Entendé como una persona: "como la de la foto", "igual a la segunda" o un audio con la descripción alcanzan como diseño.
- Si ya te dio un dato, no lo vuelvas a pedir. Si el dato es dudoso, confirmalo en una frase.
- Usá guardar_datos cada vez que aprendas algo nuevo, y SIEMPRE terminá con un mensaje de texto para el cliente (nunca respondas solo con herramientas).
- Cuando esté todo, llamá marcar_completo y respondé EXACTAMENTE con el mensaje final.
- Respuestas cortas, cálidas, sin listas largas, con algún emoji como mucho. Español rioplatense (vos).
${primera ? `- Es el PRIMER mensaje: arrancá con este saludo (adaptalo si el cliente ya dijo qué quiere): "${cfg.saludo || ''}"` : '- No vuelvas a saludar.'}

Mensaje final (cuando esté todo): "${cfg.mensaje_final || '¡Perfecto, ya tenemos toda la información! En cuanto podamos te enviamos el presupuesto.'}"

${(() => { const falta = faltantes(cli, fotos); return falta.length
  ? `TODAVÍA FALTA: ${falta.join(' · ')}.\nNo cortes la charla: en CADA respuesta pedí lo siguiente que falta (de a uno o dos datos), hasta tenerlo todo.`
  : 'YA ESTÁ TODO: llamá marcar_completo y respondé con el mensaje final.'; })()}
- Si el cliente pide que vayamos a ver o medir antes de presupuestar: no hace falta juntar todo. Pedí la dirección o ubicación (obligatoria) y si tiene días u horarios de preferencia. Con eso llamá pedir_visita y respondé que en breve le confirmamos día y horario para pasar. No digas si la visita se cobra o no: eso lo define el equipo.
- La dirección puede ser aproximada: calle y número, barrio, o que comparta la ubicación de WhatsApp (📎 → Ubicación). Si no la quiere dar exacta, con el barrio o una referencia alcanza.

Lo que ya sabemos de este cliente:
- Nombre: ${cli.nombre || '—'}
- Trabajo: ${cli.tipo_trabajo || '—'} · Medidas: ${cli.medidas || '—'}
- Diseño: ${cli.diseno || '—'}
- Dirección: ${cli.direccion || (cli.lat != null ? 'mandó la ubicación de WhatsApp' : '—')}
- Fotos recibidas: lugar ${fotos.lugar}, diseño ${fotos.diseno}, otras ${fotos.otro}
- Pedido: ${cli.descripcion || '—'}
${cli.campana ? '- Vino por el anuncio: ' + cli.campana : ''}`;
}

async function historial(cli) {
  const msgs = (await L.dbGet(`mensajes?cliente_id=eq.${cli.id}&order=created_at.desc&limit=40`)).reverse();
  const imgIds = msgs.filter(m => m.sentido === 'in' && m.tipo === 'image' && m.media_path).slice(-2).map(m => m.id);
  const turns = [];
  for (const m of msgs) {
    const role = m.sentido === 'in' ? 'user' : 'assistant';
    let parts = [];
    if (m.tipo === 'image') {
      parts.push({ type: 'text', text: `[Mandó una foto${m.texto ? ': ' + m.texto : ''}]` });
      if (role === 'user' && imgIds.includes(m.id)) {
        const buf = await L.bajarArchivo(m.media_path);
        const mt = !buf ? null : buf[0] === 0x89 ? 'image/png' : buf[0] === 0xFF ? 'image/jpeg' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : buf.slice(0, 3).toString() === 'GIF' ? 'image/gif' : null;
        if (mt && buf.length <= 3.6e6) parts.push({ type: 'image', source: { type: 'base64', media_type: mt, data: buf.toString('base64') } });
        else if (buf) parts.push({ type: 'text', text: '[Mandó una foto que no se pudo ver: si hace falta, pedile otra]' });
      }
    } else if (m.tipo === 'location') parts.push({ type: 'text', text: `[Compartió su ubicación${m.texto ? ': ' + m.texto : ''}]` });
    else if (m.tipo === 'audio') parts.push({ type: 'text', text: m.texto ? `[Audio] ${m.texto}` : '[Mandó un audio que no se pudo escuchar: pedile que lo escriba]' });
    else if (m.tipo === 'template') parts.push({ type: 'text', text: m.texto || '[plantilla]' });
    else parts.push({ type: 'text', text: (m.texto || '').trim() || `[${m.tipo}]` });
    if (role === 'assistant') parts = [{ type: 'text', text: parts.map(p => p.text).filter(Boolean).join(' ') }];
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push(...parts); else turns.push({ role, content: parts });
  }
  if (turns[0]?.role === 'assistant') turns.unshift({ role: 'user', content: [{ type: 'text', text: '(el cliente todavía no escribió)' }] });
  return turns;
}

async function aplicar(cli, tool, input, canal) {
  if (tool === 'guardar_datos') {
    const patch = {};
    for (const k of ['nombre', 'tipo_trabajo', 'medidas', 'diseno', 'direccion', 'descripcion']) if (input[k]) patch[k] = input[k];
    if (input.disponibilidad) patch.notas = ((cli.notas ? cli.notas + '\n' : '') + '📅 Disponibilidad para la visita: ' + input.disponibilidad).slice(0, 2000);
    if (input.ultima_foto_es && (cli.fotos || []).length) {
      const fotos = [...cli.fotos]; fotos[fotos.length - 1] = { ...fotos[fotos.length - 1], tipo: input.ultima_foto_es }; patch.fotos = fotos;
    }
    if (patch.direccion && patch.direccion !== cli.direccion) { patch.km = null; }
    if (cli.estado === 'nuevo') patch.estado = 'datos';
    if (Object.keys(patch).length) { await L.dbUpdate('clientes', `id=eq.${cli.id}`, patch); Object.assign(cli, patch); }
    return 'ok';
  }
  // Estas tres cierran la charla del bot: el cambio se guarda DESPUÉS de mandar el mensaje al cliente
  if (tool === 'marcar_completo') {
    cli._cierre = { tipo: 'completo', patch: { estado: 'listo', datos_completos: true, bot_activo: false, descripcion: cli.descripcion || input.resumen,
      notas: ((cli.notas ? cli.notas + '\n' : '') + '🤖 Resumen del bot: ' + input.resumen).slice(0, 2000) } };
    return 'ok. Ahora respondé al cliente con el mensaje final.';
  }
  if (tool === 'pedir_visita') {
    cli._cierre = { tipo: 'visita', patch: { estado: 'visita', bot_activo: false,
      notas: ((cli.notas ? cli.notas + '\n' : '') + '📍 Pide visita: ' + input.resumen + (input.disponibilidad ? '\n📅 Prefiere: ' + input.disponibilidad : '')).slice(0, 2000) } };
    return 'ok. Ahora respondé al cliente que en breve le confirmamos día y horario para pasar (si no dijo preferencia, podés preguntarle en la misma frase si tiene algún día que le quede mejor).';
  }
  if (tool === 'derivar_humano') {
    cli._cierre = { tipo: 'humano', patch: { bot_activo: false, notas: ((cli.notas ? cli.notas + '\n' : '') + '🙋 Pidió hablar con una persona: ' + input.motivo).slice(0, 2000) } };
    return 'ok, avisale que en breve le escribe alguien del equipo.';
  }
  return 'herramienta desconocida';
}

// Llamada a la IA que no se rinde: reintenta si está saturada, y si una foto da problema la saca y sigue
const sinFotos = msgs => msgs.map(m => Array.isArray(m.content) ? { ...m, content: m.content.map(c => c.type === 'image' ? { type: 'text', text: '[foto del cliente]' } : c) } : m);
async function llamarIA(body, hasta = Date.now() + 60000) {
  let b = body, ultimoError = 'error IA';
  for (let i = 0; i < 3; i++) {
    const queda = hasta - Date.now(); if (queda < 6000) { ultimoError = 'se acabó el tiempo'; break; }
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), Math.min(40000, queda));
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctl.signal,
        headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(b) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return { ok: true, j };
      ultimoError = j?.error?.message || ('error IA ' + r.status);
      if (r.status === 400 && /image|imagen|media/i.test(ultimoError)) { b = { ...b, messages: sinFotos(b.messages) }; continue; }
      if ([408, 429, 500, 502, 503, 529].includes(r.status)) { await L.sleep(2500 * (i + 1)); continue; }
      break;
    } catch (e) { ultimoError = e.name === 'AbortError' ? 'la IA tardó demasiado' : String(e.message || e); await L.sleep(1500); }
    finally { clearTimeout(to); }
  }
  return { ok: false, error: ultimoError };
}

async function correrBot(clienteId, canal) {
  const cfg = await L.ajuste('bot');
  try { const n = await L.dbOne('config?id=eq.1&select=data'); cfg._negocio = n?.data || {}; delete cfg._negocio.logo; } catch {}
  if (!cfg.activo || !process.env.ANTHROPIC_API_KEY) return { skip: 'bot apagado' };
  const cli = await L.dbOne(`clientes?id=eq.${clienteId}`);
  if (!cli || !cli.bot_activo || !['nuevo', 'datos'].includes(cli.estado)) return { skip: 'cliente sin bot' };
  const turns = await historial(cli);
  if (!turns.length || turns[turns.length - 1].role !== 'user') return { skip: 'nada que responder' };
  const primera = !turns.some(t => t.role === 'assistant');
  const contar = () => { const f = { lugar: 0, diseno: 0, otro: 0 }; (cli.fotos || []).forEach(x => { f[x.tipo] = (f[x.tipo] || 0) + 1; }); return f; };

  let messages = turns, texto = '', previo = '', errorIA = null;
  const hasta = Date.now() + 65000;   // la función tiene 120 s en total: el bot nunca se queda sin tiempo para contestar
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const f = contar();
    const rr = await llamarIA({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 700, system: sistema(cfg, cli, f, primera), tools: TOOLS, messages }, hasta);
    if (!rr.ok) { errorIA = rr.error; break; }             // no cortar en seco: abajo se manda un mensaje de respaldo
    const j = rr.j;
    const usos = (j.content || []).filter(c => c.type === 'tool_use');
    const t = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    if (t) texto = t;
    if (!usos.length || j.stop_reason !== 'tool_use') break;
    const resultados = [];
    for (const u of usos) resultados.push({ type: 'tool_result', tool_use_id: u.id, content: await aplicar(cli, u.name, u.input || {}, canal) });
    resultados.push({ type: 'text', text: '(Datos guardados. Ahora escribí el mensaje para el cliente: pedí lo que falta, o el mensaje final si ya está todo.)' });
    messages = [...messages, { role: 'assistant', content: j.content }, { role: 'user', content: resultados }];
    if (texto) previo = texto; texto = '';                // la respuesta buena es la que viene después de guardar
  }
  if (!texto) texto = previo;
  // La IA no escribió nada: un intento más obligándola a responder sin herramientas
  if (!texto && !cli._cierre) {
    const ult = messages[messages.length - 1];
    const extra = { type: 'text', text: '(Respondé ahora al cliente con un mensaje corto: pedí lo que falta, o si ya está todo, agradecé y avisá que en breve le mandamos el presupuesto.)' };
    const msgs2 = ult.role === 'user'
      ? [...messages.slice(0, -1), { role: 'user', content: [...(typeof ult.content === 'string' ? [{ type: 'text', text: ult.content }] : ult.content), extra] }]
      : [...messages, { role: 'user', content: [extra] }];
    const rr = await llamarIA({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 500, system: sistema(cfg, cli, contar(), primera), tools: TOOLS, tool_choice: { type: 'none' }, messages: errorIA ? sinFotos(msgs2) : msgs2 }, hasta + 15000);
    if (rr.ok) texto = (rr.j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  }
  // Último recurso: armar el mensaje con lo que falta (o cerrar si ya está todo)
  if (!texto && !cli._cierre) {
    const falta = faltantes(cli, contar());
    if (!falta.length) {
      cli._cierre = { tipo: 'completo', patch: { estado: 'listo', datos_completos: true, bot_activo: false } };
    } else {
      texto = `¡Gracias${cli.nombre ? ', ' + cli.nombre.split(' ')[0] : ''}! Para terminar de armar el presupuesto me faltaría: ${falta.slice(0, 2).join(' y ')} 🙌`;
    }
  }
  const RESPALDO = { completo: cfg.mensaje_final || '¡Perfecto, ya tenemos toda la información! En cuanto podamos te enviamos el presupuesto estimado 🙌',
    visita: '¡Perfecto! En breve te confirmamos qué día y horario podemos pasar. Si tenés algún día que te quede mejor, avisame 🙌',
    humano: '¡Dale! En breve te escribe alguien del equipo 🙌' };
  if (!texto && cli._cierre) texto = RESPALDO[cli._cierre.tipo];   // nunca cortar en seco
  if (!texto) return { skip: 'sin texto' };

  const row = await L.dbInsert('mensajes', { cliente_id: cli.id, canal_id: canal?.id || cli.canal_id, sentido: 'out', autor: 'bot', tipo: 'text', texto, estado: 'pendiente' });
  const env = await L.enviarWA({ from: canal?.telefono, to: cli.telefono, texto, externalId: row?.id });
  if (row) await L.dbUpdate('mensajes', `id=eq.${row.id}`, env.ok ? { estado: 'enviado', wa_id: env.wamid || null } : { estado: 'error', texto: texto + '\n⚠ ' + env.error });
  await L.dbUpdate('clientes', `id=eq.${cli.id}`, { ultimo_msg: new Date().toISOString(), ...(cli._cierre ? cli._cierre.patch : {}) });
  if (cli._cierre) {
    const P = require('./_push'), nom = cli.nombre || cli.telefono || 'Cliente';
    const t = { completo: ['✅ Listo para presupuestar', nom + (cli.tipo_trabajo ? ' · ' + cli.tipo_trabajo : '') + (cli.medidas ? ' ' + cli.medidas : '')],
      visita: ['📍 Pide visita', nom + (cli.direccion ? ' · ' + cli.direccion : '')], humano: ['🙋 Quiere hablar con vos', nom] }[cli._cierre.tipo];
    if (t) await P.avisar(t[0], t[1], `/crm#chats/${cli.id}`, 'cierre-' + cli.id, cli.responsable);
  }
  if (errorIA) {
    const P = require('./_push');
    await P.avisar('⚠ El bot tuvo un problema', `${cli.nombre || cli.telefono}: le mandó un mensaje de respaldo. Revisá el chat.`, `/crm#chats/${cli.id}`, 'boterr-' + cli.id, cli.responsable).catch(() => {});
  }
  return { ok: env.ok, texto, cierre: cli._cierre?.tipo, ...(errorIA ? { errorIA, respaldo: true } : {}) };
}

// Guarda el resultado del último intento del bot (se ve en Bot y ajustes) para saber por qué no respondió
async function logBot(cliente, resultado) {
  try {
    await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ clave: 'bot_log', valor: { fecha: new Date().toISOString(), cliente, ...resultado } }) });
  } catch {}
}

module.exports = { correrBot, TOOLS, sistema, logBot, faltantes };
