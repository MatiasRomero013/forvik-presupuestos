// Trae todos los precios del cotizador de Alumetal y los guarda en la tabla "precios".
// - Se ejecuta solo todos los días (cron de Vercel) y también con el botón "Traer de Alumetal".
// - Primero prueba la API pública de la tienda (WooCommerce); si no responde, lee las páginas del catálogo.
// - El nombre que vos le pongas a un material en la app NO se pisa: solo se actualiza el precio.
// Variables en Vercel: SUPABASE_SECRET_KEY (obligatoria), CRON_SECRET (opcional).

const SB_URL = 'https://jgnuriuppcejiwpgdpib.supabase.co';
const SB_PUB = 'sb_publishable_VCYV5tMANEI7JUm-grFRzA_Qnd12EH_';
const BASE = 'https://alumetalsa.com.ar';
const PROV = 'Alumetal';
const UA = { 'User-Agent': 'Mozilla/5.0 (Forvik precios)', Accept: 'application/json,text/html' };

const decode = s => String(s || '')
  .replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&([aeiouAEIOU])acute;/g, (_, v) => ({a:'á',e:'é',i:'í',o:'ó',u:'ú',A:'Á',E:'É',I:'Í',O:'Ó',U:'Ú'})[v])
  .replace(/&Ntilde;/g, 'Ñ').replace(/&ntilde;/g, 'ñ').replace(/&uuml;/g, 'ü').replace(/&deg;/g, '°').replace(/&ndash;/g, '–').replace(/&quot;|&#8221;|&#8243;/g, '"')
  .replace(/\s+/g, ' ').trim();
const precioAr = s => { const t = decode(s).replace(/[^\d.,]/g, ''); if (!t) return 0; return parseFloat(t.replace(/\./g, '').replace(',', '.')) || 0; };

async function storePages(extra) {
  const out = [];
  for (let page = 1; page <= 60; page++) {
    const r = await fetch(`${BASE}/wp-json/wc/store/v1/products?per_page=100&page=${page}${extra}`, { headers: UA });
    if (!r.ok) { if (page === 1) throw new Error('store api ' + r.status); break; }
    const list = await r.json();
    if (!Array.isArray(list) || !list.length) break;
    for (const p of list) {
      const minor = p.prices?.currency_minor_unit ?? 2;
      const precio = Number(p.prices?.price || 0) / Math.pow(10, minor);
      let nombre = decode(p.name);
      if (p.variation) nombre += ' ' + decode(p.variation);   // variantes: "Panel EPS 8cm" + "(1,20 x 5,50)"
      out.push({ codigo: String(p.id), nombre, precio, categoria: decode(p.categories?.[0]?.name || '') });
    }
    if (list.length < 100) break;
  }
  return out;
}
async function viaStoreApi() {
  // todos los productos, también los que no se muestran en el catálogo, y las variantes de cada uno
  const base = await storePages('&catalog_visibility=any');
  let vars = [];
  try { vars = await storePages('&type=variation&catalog_visibility=any'); } catch (e) {}
  return [...base, ...vars];
}

async function viaHtml() {
  const out = [];
  const leer = async page => {
    const url = page === 1 ? `${BASE}/presupuestador/` : `${BASE}/presupuestador/page/${page}/`;
    const r = await fetch(url, { headers: UA });
    if (!r.ok) return null;
    const html = await r.text();
    const items = html.split(/<li[^>]+class="[^"]*\bproduct\b/).slice(1);
    return items.map(it => {
      const nombre = decode((it.match(/<h2[^>]*woocommerce-loop-product__title[^>]*>([\s\S]*?)<\/h2>/) || it.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/) || [])[1]);
      const id = (it.match(/data-product_id="(\d+)"/) || it.match(/post-(\d+)/) || [])[1];
      const amounts = [...it.matchAll(/woocommerce-Price-amount[^>]*>([\s\S]*?)<\/span>\s*<\/(?:bdi|span)>/g)].map(m => precioAr(m[1]));
      const precio = amounts.length ? amounts[amounts.length - 1] : 0;
      return nombre && id ? { codigo: id, nombre, precio, categoria: '' } : null;
    }).filter(Boolean);
  };
  // recorre todas las páginas (de a 6 en paralelo) hasta que una venga vacía
  for (let page = 1, fin = false; page <= 120 && !fin; page += 6) {
    const lotes = await Promise.all([0, 1, 2, 3, 4, 5].map(k => leer(page + k)));
    for (const l of lotes) { if (!l || !l.length) { fin = true; break; } out.push(...l); }
  }
  return out;
}

module.exports = async (req, res) => {
  const SECRET = process.env.SUPABASE_SECRET_KEY;
  if (!SECRET) return res.status(500).json({ error: 'Falta SUPABASE_SECRET_KEY en Vercel' });

  // ¿Quién llama? El cron de Vercel o un usuario logueado de la app
  const auth = String(req.headers.authorization || '');
  const esCron = (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) || (!process.env.CRON_SECRET && /vercel-cron/i.test(req.headers['user-agent'] || ''));
  if (!esCron) {
    const token = auth.replace(/^Bearer\s+/i, '');
    const me = token ? await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_PUB, Authorization: `Bearer ${token}` } }) : null;
    if (!me || !me.ok) return res.status(401).json({ error: 'Iniciá sesión en la app' });
  }

  let productos = [], fuente = 'api';
  try { productos = await viaStoreApi(); } catch (e) { productos = []; }
  if (productos.length < 1500) {           // la API no respondió o trajo pocos: leer también las páginas y quedarse con todo
    const html = await viaHtml();
    const ya = new Set(productos.map(p => p.codigo));
    const extra = html.filter(p => !ya.has(p.codigo));
    fuente = productos.length ? 'api+páginas' : 'páginas';
    productos = [...productos, ...extra];
  }
  productos = productos.filter(p => p.nombre && p.precio > 100);
  if (!productos.length) return res.status(502).json({ error: 'No pude leer los precios de Alumetal (¿cambiaron la página?)' });

  // Precios que ya tenemos de Alumetal (para no pisar los nombres que pusiste vos)
  const H = { apikey: SECRET, 'Content-Type': 'application/json' };
  const exR = await fetch(`${SB_URL}/rest/v1/precios?select=id,codigo,nombre,precio_base&proveedor=eq.${PROV}&limit=10000`, { headers: H });
  if (!exR.ok) return res.status(500).json({ error: 'Falta correr el SQL del CRM en Supabase' });
  const existentes = new Map((await exR.json()).filter(p => p.codigo).map(p => [p.codigo, p]));

  const ahora = new Date().toISOString();
  const vistos = new Set(); let nuevos = 0, cambiaron = 0;
  const filas = [];
  for (const p of productos) {
    if (vistos.has(p.codigo)) continue; vistos.add(p.codigo);
    const ex = existentes.get(p.codigo);
    if (!ex) nuevos++; else if (Math.abs(Number(ex.precio_base) - p.precio) > 0.009) cambiaron++;
    filas.push({ proveedor: PROV, codigo: p.codigo, nombre: ex ? ex.nombre : p.nombre, nombre_proveedor: p.nombre,
                 categoria: p.categoria || null, precio_base: Math.round(p.precio * 100) / 100, actualizado_at: ahora, activo: true });
  }
  for (let i = 0; i < filas.length; i += 500) {
    const r = await fetch(`${SB_URL}/rest/v1/precios?on_conflict=proveedor,codigo`, {
      method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(filas.slice(i, i + 500))
    });
    if (!r.ok) return res.status(500).json({ error: 'Error guardando precios: ' + (await r.text()).slice(0, 200) });
  }
  return res.status(200).json({ ok: true, fuente, total: filas.length, nuevos, cambiaron });
};
