// Funciones compartidas por las funciones de WhatsApp (los archivos que empiezan con _ no son endpoints)
const SB_URL = 'https://jgnuriuppcejiwpgdpib.supabase.co';
const SB_PUB = 'sb_publishable_VCYV5tMANEI7JUm-grFRzA_Qnd12EH_';
const YC = 'https://api.ycloud.com/v2';

const H = () => ({ apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' });

// ── Supabase (con la clave secreta, solo en el servidor) ──
async function db(path, opt = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { ...opt, headers: { ...H(), Prefer: 'return=representation', ...(opt.headers || {}) } });
  const txt = await r.text();
  let data = null; try { data = txt ? JSON.parse(txt) : null; } catch { data = txt; }
  return { ok: r.ok, status: r.status, data };
}
const dbGet = async path => { const r = await db(path); return r.ok ? r.data : []; };
const dbOne = async path => (await dbGet(path + (path.includes('?') ? '&' : '?') + 'limit=1'))[0] || null;
const dbInsert = async (table, row) => { const r = await db(table, { method: 'POST', body: JSON.stringify(row) }); return r.ok ? (Array.isArray(r.data) ? r.data[0] : r.data) : null; };
const dbUpdate = (table, filter, patch) => db(`${table}?${filter}`, { method: 'PATCH', body: JSON.stringify(patch) });
const ajuste = async clave => (await dbOne(`ajustes?clave=eq.${clave}&select=valor`))?.valor || {};

async function subirArchivo(path, buffer, contentType) {
  const r = await fetch(`${SB_URL}/storage/v1/object/fotos/${path}`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': contentType, 'x-upsert': 'true' }, body: buffer });
  return r.ok;
}
async function bajarArchivo(path) {
  const r = await fetch(`${SB_URL}/storage/v1/object/fotos/${path}`, { headers: { apikey: process.env.SUPABASE_SECRET_KEY } });
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
}

// ── Usuario logueado de la app ──
async function usuario(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_PUB, Authorization: `Bearer ${token}` } });
  return r.ok ? r.json() : null;
}

// Usuario logueado que además es del equipo (y está activo). Si no, null.
async function miembro(req) {
  const u = await usuario(req); if (!u?.email) return null;
  const eq = await dbGet(`equipo?select=email,activo,rol,user_id`).catch(() => null);
  if (!Array.isArray(eq)) return null;
  const m = eq.find(e => String(e.email).toLowerCase() === String(u.email).toLowerCase());
  if (!eq.length) return u;                 // instalación nueva: el primero entra
  return m && m.activo !== false ? { ...u, rol: m.rol } : null;
}
// Compara textos sin filtrar por tiempo cuánto coinciden (tokens)
function igualSeguro(a, b) {
  const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || ''));
  return A.length === B.length && require('crypto').timingSafeEqual(A, B);
}
function esCron(req) { const s = process.env.CRON_SECRET; return !!s && igualSeguro(req.headers.authorization, 'Bearer ' + s); }

// ── YCloud ──
const telNorm = t => { const d = String(t || '').replace(/\D/g, ''); return d ? '+' + d : null; };
async function ycloud(path, body, method = 'POST') {
  const r = await fetch(`${YC}${path}`, { method, headers: { 'X-API-Key': process.env.YCLOUD_API_KEY, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: j };
}
async function bajarMedia(link) {
  const r = await fetch(link, { headers: { 'X-API-Key': process.env.YCLOUD_API_KEY } });
  if (!r.ok) return null;
  return { buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/octet-stream' };
}
// Envía texto o plantilla. Devuelve { ok, wamid, error }
// Link temporal (1 h) para que WhatsApp baje un archivo del bucket
async function linkTemporal(path, segundos = 3600) {
  const r = await fetch(`${SB_URL}/storage/v1/object/sign/fotos/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: segundos }) });
  const j = await r.json().catch(() => ({}));
  return r.ok && (j.signedURL || j.signedUrl) ? `${SB_URL}/storage/v1${j.signedURL || j.signedUrl}` : null;
}
async function enviarWA({ from, to, texto, plantilla, idioma = 'es_AR', params = [], externalId, media }) {
  const base = { from: telNorm(from), to: telNorm(to), externalId: externalId ? String(externalId) : undefined };
  const body = plantilla
    ? { ...base, type: 'template', template: { name: plantilla, language: { code: idioma }, components: params.length ? [{ type: 'body', parameters: params.map(t => ({ type: 'text', text: String(t || '-') })) }] : undefined } }
    : media
      ? { ...base, type: media.tipo, [media.tipo]: { link: media.link,
          ...(media.tipo === 'document' ? { filename: media.nombre || 'archivo' } : {}),
          ...(media.caption && media.tipo !== 'audio' ? { caption: media.caption } : {}) } }
      : { ...base, type: 'text', text: { body: texto, preview_url: false } };
  const r = await ycloud('/whatsapp/messages/sendDirectly', body);
  if (!r.ok || r.data?.status === 'failed') return { ok: false, error: r.data?.whatsappApiError?.message || r.data?.errorMessage || r.data?.error?.message || `Error ${r.status}` };
  return { ok: true, wamid: r.data?.wamid || r.data?.id };
}

// ── Transcribir audios (opcional: OPENAI_API_KEY) ──
async function transcribir(buffer, type) {
  if (!process.env.OPENAI_API_KEY || !buffer) return null;
  try {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type }), 'audio.' + (/ogg/.test(type) ? 'ogg' : /mpeg|mp3/.test(type) ? 'mp3' : /mp4|m4a/.test(type) ? 'm4a' : 'ogg'));
    fd.append('model', process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe');
    fd.append('language', 'es');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: fd });
    const j = await r.json(); return j.text || null;
  } catch { return null; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Reparto: el cliente nuevo va al integrante del equipo que recibe clientes y tiene menos clientes abiertos
async function elegirResponsable() {
  try {
    const eq = (await dbGet('equipo?activo=eq.true&select=*')).filter(m => m.user_id && m.recibe !== false);
    if (!eq.length) return null;
    const abiertos = await dbGet('clientes?estado=in.(nuevo,datos,visita,listo,enviado)&responsable=not.is.null&select=responsable,created_at');
    const carga = id => abiertos.filter(c => c.responsable === id).length;
    const ultimo = id => Math.max(0, ...abiertos.filter(c => c.responsable === id).map(c => new Date(c.created_at).getTime()));
    eq.sort((a, b) => carga(a.user_id) - carga(b.user_id) || ultimo(a.user_id) - ultimo(b.user_id));
    return eq[0].user_id;
  } catch { return null; }
}

module.exports = { linkTemporal, miembro, igualSeguro, esCron, elegirResponsable, SB_URL, db, dbGet, dbOne, dbInsert, dbUpdate, ajuste, subirArchivo, bajarArchivo, usuario, ycloud, bajarMedia, enviarWA, transcribir, telNorm, sleep };
