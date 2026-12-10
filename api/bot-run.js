// "Responder ahora": hace que el bot conteste el último mensaje de un cliente y devuelve qué pasó
const L = require('./_lib');
const { correrBot, logBot } = require('./_bot');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const u = await L.usuario(req); if (!u) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' });
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const cli = await L.dbOne(`clientes?id=eq.${Number(body.cliente_id)}`);
  if (!cli) return res.status(404).json({ error: 'Cliente no encontrado' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'Falta ANTHROPIC_API_KEY en Vercel' });
  if (!process.env.YCLOUD_API_KEY) return res.status(500).json({ error: 'Falta YCLOUD_API_KEY en Vercel' });
  const canal = (cli.canal_id && await L.dbOne(`canales?id=eq.${cli.canal_id}`)) || await L.dbOne('canales?telefono=not.is.null&order=id.asc');
  let r;
  try { r = await correrBot(cli.id, canal); } catch (e) { r = { error: String(e?.message || e) }; }
  await logBot(cli.nombre || cli.telefono, r || {});
  res.status(200).json(r || {});
};
