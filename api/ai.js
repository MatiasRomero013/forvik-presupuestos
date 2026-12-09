// Asistente de carga de materiales — Forvik
// Recibe texto dictado/escrito y/o una foto de la lista, devuelve materiales ordenados.
// Variables de entorno en Vercel:
//   ANTHROPIC_API_KEY  (obligatoria)  → clave de https://console.anthropic.com
//   APP_PIN            (recomendada)  → PIN para que nadie más use tu clave
//   ANTHROPIC_MODEL    (opcional)     → por defecto claude-sonnet-5-5

const SYSTEM = `Sos el asistente de presupuestos de Forvik Metalúrgica (San Juan, Argentina). Hacen portones, rejas, frentes, puertas y techos metálicos.
Tu tarea: convertir una lista de materiales dictada, escrita o fotografiada (cuaderno, captura de Google Sheet) en una lista ordenada.

Reglas:
- Un ítem por material. Cantidad numérica (usá decimales: "medio" = 0.5, "una y media" = 1.5).
- Nombres cortos y técnicos al estilo de un corralón de hierros: "Caño 60x40x1.2", "Caño 80x40x1.6", "Planchuela 1\\" x 1/8", "Angulo 1 x 1/8", "Chapa T-101 C25", "Perfil C 100x50x15x2", "Ruedas de 100", "Pintura x L triple acción", "Electrodos 2.5 x kg", "Discos de corte".
- Si el nombre coincide con uno del CATÁLOGO del usuario (aunque esté escrito distinto), usá EXACTAMENTE el nombre del catálogo.
- precioUnit: solo si el usuario dijo o escribió el precio. Si no, dejalo en 0. Nunca inventes precios.
- "Mano de obra" no es un material: si aparece, ponela en manoObra.
- Si algo es ambiguo (ej. espesor que no se entiende), incluilo igual con tu mejor interpretación y explicalo en observaciones.
- caracteristicas: 4 a 9 frases cortas para el cliente que describan el trabajo: tipo, medidas, diseño, estructura (qué caños/perfiles), herrajes, terminación y color. Usá TODO lo que el usuario cuente (ej. "pintado negro mate", "con puerta de escape") y completá con lo que se deduce de los materiales. Sin precios. Estilo: "Bastidor caño estructural 80x40 mm", "Pintura negra triple acción".
- nombreTrabajo: título corto del trabajo si se puede deducir (ej. "Portón corredizo 3,50 x 2,00 m").

Respondé SIEMPRE llamando a la herramienta cargar_materiales, sin texto adicional.`;

const TOOL = {
  name: 'cargar_materiales',
  description: 'Devuelve la lista de materiales interpretada.',
  input_schema: {
    type: 'object',
    properties: {
      nombreTrabajo: { type: 'string' },
      materiales: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            nombre: { type: 'string' },
            cantidad: { type: 'number' },
            precioUnit: { type: 'number', description: '0 si el usuario no dio precio' }
          },
          required: ['nombre', 'cantidad', 'precioUnit']
        }
      },
      manoObra: { type: 'number', description: '0 si no se mencionó' },
      caracteristicas: { type: 'array', items: { type: 'string' } },
      observaciones: { type: 'string', description: 'Dudas o cosas a revisar. Vacío si no hay.' }
    },
    required: ['materiales', 'caracteristicas']
  }
};

// ── Modo "movimiento": dictar un ingreso/gasto ──
const TOOL_MOV = {
  name: 'cargar_movimiento',
  description: 'Devuelve el movimiento de plata interpretado.',
  input_schema: {
    type: 'object',
    properties: {
      tipo: { type: 'string', enum: ['ingreso', 'egreso', 'transferencia'] },
      monto: { type: 'number' },
      cuenta: { type: 'string', description: 'Nombre exacto de una de las cuentas dadas (desde dónde sale o adónde entra)' },
      cuenta_destino: { type: 'string', description: 'Solo transferencias: nombre exacto de la cuenta destino' },
      categoria: { type: 'string', description: 'Una de las categorías dadas, exacta' },
      descripcion: { type: 'string' },
      cliente: { type: 'string', description: 'Nombre exacto de un cliente de la lista si se menciona, o vacío' },
      fecha: { type: 'string', description: 'YYYY-MM-DD si dijo una fecha (ayer, el lunes...), si no vacío' }
    },
    required: ['tipo', 'monto']
  }
};
// ── Modo "cortes": lista de cortes y compras para la orden de trabajo ──
const TOOL_CORTES = {
  name: 'orden_de_trabajo',
  description: 'Devuelve la lista de cortes y de compras.',
  input_schema: {
    type: 'object',
    properties: {
      cortes: { type: 'array', items: { type: 'object', properties: {
        perfil: { type: 'string', description: 'Perfil/caño exactamente como figura en materiales (ej. Caño 60x40x1.6)' },
        largo_mm: { type: 'number' }, cantidad: { type: 'number' }, nota: { type: 'string', description: 'Para qué es la pieza (ej. parante, travesaño, barrote)' } },
        required: ['perfil', 'largo_mm', 'cantidad'] } },
      compras_extra: { type: 'array', items: { type: 'object', properties: { material: { type: 'string' }, cantidad: { type: 'number' }, unidad: { type: 'string' } }, required: ['material', 'cantidad'] } },
      observaciones: { type: 'string' }
    },
    required: ['cortes']
  }
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  const pin = process.env.APP_PIN;
  if (pin && String(req.headers['x-app-pin'] || '').trim() !== String(pin).trim()) return res.status(401).json({ error: 'PIN incorrecto' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Falta configurar ANTHROPIC_API_KEY en Vercel' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { texto = '', imagen = null, catalogo = [], trabajo = '', modo = '', materialesActuales = [] } = body || {};
  if (modo === 'movimiento' || modo === 'cortes') return especial(body, key, res);
  if (!texto && !imagen && !(materialesActuales || []).length) return res.status(400).json({ error: 'Mandá texto o una foto' });

  const content = [];
  if (imagen && /^data:image\/(jpeg|png|webp);base64,/.test(imagen)) {
    const [, media, data] = imagen.match(/^data:(image\/[a-z]+);base64,(.*)$/);
    content.push({ type: 'image', source: { type: 'base64', media_type: media, data } });
  }
  content.push({
    type: 'text',
    text:
      (trabajo ? `Trabajo: ${trabajo}\n\n` : '') +
      `CATÁLOGO del usuario (nombres que ya usa):\n${(catalogo || []).slice(0, 400).join('\n') || '(vacío)'}\n\n` +
      ((materialesActuales || []).length ? `Materiales ya cargados en el presupuesto:\n${materialesActuales.slice(0, 200).join('\n')}\n\n` : '') +
      (modo === 'caracteristicas'
        ? `TAREA: armá SOLO las características del trabajo (devolvé materiales como lista vacía). Descripción del usuario:\n${texto || '(sin descripción, deducilo de los materiales)'}`
        : (texto ? `Lista dictada/escrita (puede incluir una descripción del trabajo, colores, diseño):\n${texto}` : 'La lista está en la foto adjunta.'))
  });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: 4000,
        system: SYSTEM,
        tools: [TOOL],
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content }]
      })
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j?.error?.message || 'Error de la IA' });
    const out = (j.content || []).find(c => c.type === 'tool_use');
    if (out) return res.status(200).json(out.input);
    // Si respondió en texto, buscar el JSON adentro
    const txt = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    const m = txt.match(/\{[\s\S]*\}/);
    if (m) { try { const o = JSON.parse(m[0]); if (Array.isArray(o.materiales)) return res.status(200).json(o); } catch {} }
    return res.status(502).json({ error: 'La IA no devolvió materiales. Probá de nuevo.' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};

async function especial(body, key, res) {
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/San_Juan' });
  let system, tool, user;
  if (body.modo === 'movimiento') {
    system = `Sos el asistente contable de Forvik Metalúrgica (Argentina). Convertí lo que dicta el dueño en UN movimiento de plata. Hoy es ${hoy}.
- "gasté", "pagué", "compré" = egreso. "cobré", "me pagaron", "entró" = ingreso. "pasé", "transferí de X a Y", "pagué la tarjeta" = transferencia.
- Montos: "45 lucas" o "45 mil" = 45000; "1 palo" o "un millón" = 1000000.
- Elegí cuenta y categoría SOLO de las listas dadas, con el texto exacto. Si no dice la cuenta, dejala vacía.
- Comprar con tarjeta = egreso desde la cuenta de tipo tarjeta. Pagar el resumen de la tarjeta = transferencia hacia la tarjeta.
- Plata para uso personal = categoría de retiro/gasto personal.`;
    tool = TOOL_MOV;
    user = `Cuentas: ${(body.cuentas || []).join(' | ')}\nCategorías: ${(body.categorias || []).join(' | ')}\nClientes: ${(body.clientes || []).slice(0, 300).join(' | ')}\n\nDictado: ${body.texto}`;
  } else {
    system = `Sos el jefe de taller de Forvik Metalúrgica (herrería: portones hasta 2,20 m de alto, rejas, frentes, puertas y techos metálicos).
Con las medidas relevadas, la descripción del trabajo y la lista de materiales del presupuesto, armá la LISTA DE CORTES para fabricarlo.
- Medidas en milímetros. Descontá lo que corresponda por encuentros/soldaduras cuando sea obvio (ej. bastidor: 2 largueros a medida completa y 2 travesaños descontando el ancho de los largueros).
- Usá como "perfil" exactamente el nombre del material del presupuesto que corresponda.
- Agrupá piezas iguales (cantidad).
- Si falta una medida clave, hacé tu mejor estimación y explicalo en observaciones.
- compras_extra: solo lo que falte y no esté en los materiales (ej. tornillos, discos, electrodos), si corresponde.`;
    tool = TOOL_CORTES;
    user = `Trabajo: ${body.trabajo || '-'}\nCaracterísticas: ${(body.caracteristicas || []).join('; ') || '-'}\nMedidas relevadas: ${body.medidas || '-'}\nNotas: ${body.notas || '-'}\nMateriales del presupuesto:\n${(body.materialesActuales || []).join('\n') || '-'}`;
  }
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 4000,
        system: system + `\n\nRespondé SIEMPRE llamando a la herramienta ${tool.name}, sin texto adicional.`,
        tools: [tool], tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: user }]
      })
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j?.error?.message || 'Error de la IA' });
    const out = (j.content || []).find(c => c.type === 'tool_use');
    if (out) return res.status(200).json(out.input);
    const m = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').match(/\{[\s\S]*\}/);
    if (m) { try { return res.status(200).json(JSON.parse(m[0])); } catch {} }
    return res.status(502).json({ error: 'La IA no devolvió datos. Probá de nuevo.' });
  } catch (e) { return res.status(500).json({ error: e.message }); }
}
