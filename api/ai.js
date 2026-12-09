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

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

  const pin = process.env.APP_PIN;
  if (pin && String(req.headers['x-app-pin'] || '').trim() !== String(pin).trim()) return res.status(401).json({ error: 'PIN incorrecto' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Falta configurar ANTHROPIC_API_KEY en Vercel' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { texto = '', imagen = null, catalogo = [], trabajo = '', modo = '', materialesActuales = [] } = body || {};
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
