// Trae los precios de los proveedores que carga cada taller y los guarda en la tabla "precios".
// Cada proveedor (Bot y ajustes → Precios → Proveedores) tiene un nombre, un link y un tipo:
//   auto        → prueba solo: tienda WooCommerce, tienda Shopify, Google Sheet/CSV y, si nada funciona, lee la página con IA
//   woocommerce → tiendas hechas con WordPress/WooCommerce (como Alumetal)
//   shopify     → tiendas Shopify
//   sheet       → Google Sheet compartido o archivo CSV (columnas: material, precio y opcional código)
//   ia          → cualquier otra página con precios: la IA lee la página y saca material + precio
// El nombre que el taller le pone a un material en la app NO se pisa: solo se actualiza el precio.
// Se ejecuta solo todos los días (cron) y con el botón "Actualizar" de cada proveedor.
const L = require('./_lib');

const UA = { 'User-Agent': 'Mozilla/5.0 (precios de proveedores)', Accept: 'application/json,text/html,text/csv,*/*' };
const PROVEEDORES_INICIALES = [{ id: 'alumetal', nombre: 'Alumetal', url: 'https://alumetalsa.com.ar/presupuestador/', tipo: 'woocommerce', activo: true }];

const decode = s => String(s || '')
  .replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&([aeiouAEIOU])acute;/g, (_, v) => ({ a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' })[v])
  .replace(/&Ntilde;/g, 'Ñ').replace(/&ntilde;/g, 'ñ').replace(/&uuml;/g, 'ü').replace(/&deg;/g, '°').replace(/&ndash;/g, '–')
  .replace(/\s+/g, ' ').trim();
// "$ 11.765,50" → 11765.5 · "11,765.50" → 11765.5 · "11765" → 11765
function numero(s) {
  let t = decode(s).replace(/[^\d.,-]/g, ''); if (!t) return 0;
  const c = t.lastIndexOf(','), p = t.lastIndexOf('.');
  if (c > p && p < 0 && /^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');   // 12,000 = doce mil
  else if (c > p) t = t.replace(/\./g, '').replace(',', '.');
  else if (p > c && c >= 0) t = t.replace(/,/g, '');
  else if (p >= 0 && t.length - p - 1 === 3 && (t.match(/\./g) || []).length >= 1) t = t.replace(/\./g, '');   // 11.765 = once mil
  return parseFloat(t) || 0;
}
const slug = s => decode(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const origen = u => { try { return new URL(u).origin; } catch { return null; } };
const conTiempo = (url, ms = 15000) => fetch(url, { headers: UA, signal: AbortSignal.timeout(ms), redirect: 'follow' });

// ── WooCommerce: API pública de la tienda + páginas del catálogo si hace falta ──
async function wooApi(base, extra) {
  const out = [];
  for (let page = 1; page <= 60; page++) {
    const r = await conTiempo(`${base}/wp-json/wc/store/v1/products?per_page=100&page=${page}${extra}`);
    if (!r.ok) { if (page === 1) throw new Error('sin api'); break; }
    const list = await r.json();
    if (!Array.isArray(list) || !list.length) break;
    for (const p of list) {
      const minor = p.prices?.currency_minor_unit ?? 2;
      let nombre = decode(p.name); if (p.variation) nombre += ' ' + decode(p.variation);
      out.push({ codigo: String(p.id), nombre, precio: Number(p.prices?.price || 0) / Math.pow(10, minor), categoria: decode(p.categories?.[0]?.name || '') });
    }
    if (list.length < 100) break;
  }
  return out;
}
async function wooHtml(url) {
  const out = [], base = url.replace(/\/page\/\d+\/?$/, '').replace(/\/?$/, '/');
  const leer = async page => {
    const r = await conTiempo(page === 1 ? base : `${base}page/${page}/`).catch(() => null);
    if (!r || !r.ok) return null;
    const items = (await r.text()).split(/<li[^>]+class="[^"]*\bproduct\b/).slice(1);
    return items.map(it => {
      const nombre = decode((it.match(/<h2[^>]*woocommerce-loop-product__title[^>]*>([\s\S]*?)<\/h2>/) || it.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/) || [])[1]);
      const id = (it.match(/data-product_id="(\d+)"/) || it.match(/post-(\d+)/) || [])[1];
      const montos = [...it.matchAll(/woocommerce-Price-amount[^>]*>([\s\S]*?)<\/span>\s*<\/(?:bdi|span)>/g)].map(m => numero(m[1]));
      return nombre && id ? { codigo: id, nombre, precio: montos.length ? montos.at(-1) : 0, categoria: '' } : null;
    }).filter(Boolean);
  };
  for (let page = 1, fin = false; page <= 120 && !fin; page += 6) {
    const lotes = await Promise.all([0, 1, 2, 3, 4, 5].map(k => leer(page + k)));
    for (const l of lotes) { if (!l || !l.length) { fin = true; break; } out.push(...l); }
  }
  return out;
}
async function woocommerce(url) {
  const base = origen(url); let prods = [];
  try { prods = await wooApi(base, '&catalog_visibility=any'); try { prods.push(...await wooApi(base, '&type=variation&catalog_visibility=any')); } catch {} } catch {}
  if (prods.length < 1500) {
    const ya = new Set(prods.map(p => p.codigo));
    const extra = (await wooHtml(url)).filter(p => !ya.has(p.codigo));
    prods.push(...extra);
  }
  return prods;
}

// ── Shopify: /products.json ──
async function shopify(url) {
  const base = origen(url), out = [];
  for (let page = 1; page <= 40; page++) {
    const r = await conTiempo(`${base}/products.json?limit=250&page=${page}`);
    if (!r.ok) { if (page === 1) throw new Error('sin shopify'); break; }
    const j = await r.json(); const list = j.products || [];
    if (!list.length) break;
    for (const p of list) for (const v of p.variants || []) {
      out.push({ codigo: String(v.id), nombre: decode(p.title) + (v.title && v.title !== 'Default Title' ? ' ' + decode(v.title) : ''), precio: Number(v.price) || 0, categoria: decode(p.product_type || '') });
    }
    if (list.length < 250) break;
  }
  return out;
}

// ── Google Sheet o CSV ──
function csvFilas(txt) {
  const primera = txt.split(/\r?\n/)[0] || '';
  const sep = ['\t', ';', ','].map(x => [x, primera.split(x).length]).sort((a, b) => b[1] - a[1])[0][0];   // el separador más usado en la primera fila
  const filas = []; let f = [], c = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"' && txt[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; }
    else if (ch === '"' && c === '') q = true;
    else if (ch === sep) { f.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; f.push(c); filas.push(f); f = []; c = ''; }
    else c += ch;
  }
  if (c || f.length) { f.push(c); filas.push(f); }
  return filas.filter(r => r.some(x => x.trim()));
}
async function sheet(url) {
  let u = url; const m = url.match(/docs\.google\.com\/spreadsheets\/d\/([^/]+)/);
  if (m) { const gid = (url.match(/[#&?]gid=(\d+)/) || [])[1]; u = `https://docs.google.com/spreadsheets/d/${m[1]}/gviz/tq?tqx=out:csv${gid ? '&gid=' + gid : ''}`; }
  const r = await conTiempo(u); if (!r.ok) throw new Error('No se pudo abrir la planilla. ¿Está compartida como "Cualquier persona con el enlace"?');
  const filas = csvFilas(await r.text()); if (!filas.length) return [];
  const cab = filas[0].map(x => x.toLowerCase().trim());
  const col = (...ks) => cab.findIndex(h => ks.some(k => h.includes(k)));
  let iN = col('material', 'producto', 'descrip', 'nombre', 'detalle', 'articulo', 'artículo'), iP = col('precio', 'valor', 'importe', 'costo', 'price'), iC = col('codigo', 'código', 'cod', 'sku');
  const conCab = iN >= 0 && iP >= 0;
  if (!conCab) { iN = 0; iP = filas[0].findIndex((x, i) => i > 0 && numero(x) > 0); if (iP < 0) iP = 1; iC = -1; }
  return filas.slice(conCab ? 1 : 0).map(f => ({ nombre: decode(f[iN]), precio: numero(f[iP]), codigo: iC >= 0 ? decode(f[iC]) : '', categoria: '' })).filter(p => p.nombre && p.precio > 0);
}

// ── Cualquier página: la IA lee el texto y saca material + precio ──
async function conIA(url) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Falta ANTHROPIC_API_KEY');
  const paginas = [url];
  const out = [];
  for (let n = 0; n < paginas.length && n < 6; n++) {
    const r = await conTiempo(paginas.at(n)).catch(() => null); if (!r || !r.ok) break;
    const html = await r.text();
    if (n === 0) {   // seguir la paginación del catálogo si la hay (hasta 6 páginas)
      const sig = [...html.matchAll(/href="([^"]+(?:[?&]page=\d+|\/page\/\d+\/?))"/g)].map(m => { try { return new URL(decode(m[1]), url).href; } catch { return null; } }).filter(Boolean);
      for (const s of sig) if (!paginas.includes(s) && paginas.length < 6) paginas.push(s);
    }
    const texto = decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<\/(tr|li|p|div|h\d)>/gi, '\n')).slice(0, 60000);
    const ai = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 8000,
        messages: [{ role: 'user', content: `Este es el texto de la página de precios de un proveedor de materiales. Sacá TODOS los productos con su precio. Respondé SOLO un JSON: [{"nombre":"...","precio":12345.5,"codigo":"opcional"}]. El precio como número, sin símbolos; si hay precio con y sin IVA, usá el precio final. Si no hay productos con precio, respondé [].\n\n${texto}` }] }) });
    const j = await ai.json().catch(() => ({}));
    const t = (j.content || []).map(c => c.text || '').join('');
    try { const arr = JSON.parse((t.match(/\[[\s\S]*\]/) || ['[]'])[0]); arr.forEach(p => out.push({ nombre: decode(p.nombre), precio: Number(p.precio) || 0, codigo: p.codigo ? String(p.codigo) : '', categoria: '' })); } catch {}
  }
  return out;
}

async function leerProveedor(p) {
  const url = String(p.url || '').trim(); if (!url) throw new Error('Falta el link');
  const tipos = p.tipo && p.tipo !== 'auto' ? [p.tipo] : (/docs\.google\.com\/spreadsheets|\.csv(\?|$)/i.test(url) ? ['sheet'] : ['woocommerce', 'shopify', 'ia']);
  let ultimoError = null;
  for (const t of tipos) {
    try {
      const prods = t === 'woocommerce' ? await woocommerce(url) : t === 'shopify' ? await shopify(url) : t === 'sheet' ? await sheet(url) : await conIA(url);
      const buenos = prods.filter(x => x.nombre && x.precio > 0);
      if (buenos.length) return { tipo: t, productos: buenos };
    } catch (e) { ultimoError = e; }
  }
  throw ultimoError || new Error('No encontré productos con precio en ese link');
}

async function guardar(prov, productos) {
  const existentes = await L.dbGet(`precios?select=id,codigo,nombre,precio_base&proveedor=eq.${encodeURIComponent(prov)}&limit=20000`);
  const porCodigo = new Map(existentes.filter(p => p.codigo).map(p => [p.codigo, p]));
  const ahora = new Date().toISOString(), vistos = new Set(), filas = [];
  let nuevos = 0, cambiaron = 0;
  for (const p of productos) {
    const codigo = (p.codigo || slug(p.nombre)).slice(0, 120);
    if (!codigo || vistos.has(codigo)) continue; vistos.add(codigo);
    const ex = porCodigo.get(codigo);
    if (!ex) nuevos++; else if (Math.abs(Number(ex.precio_base) - p.precio) > 0.009) cambiaron++;
    filas.push({ proveedor: prov, codigo, nombre: ex ? ex.nombre : p.nombre, nombre_proveedor: p.nombre, categoria: p.categoria || null,
      precio_base: Math.round(p.precio * 100) / 100, actualizado_at: ahora, activo: true });
  }
  for (let i = 0; i < filas.length; i += 500) {
    const r = await L.db('precios?on_conflict=proveedor,codigo', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(filas.slice(i, i + 500)) });
    if (!r.ok) throw new Error('Error guardando precios: ' + JSON.stringify(r.data).slice(0, 160));
  }
  return { total: filas.length, nuevos, cambiaron };
}

module.exports = async (req, res) => {
  const auth = String(req.headers.authorization || '');
  const esCron = (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) || (!process.env.CRON_SECRET && /vercel-cron/i.test(req.headers['user-agent'] || ''));
  if (!esCron && !(await L.usuario(req))) return res.status(401).json({ error: 'Iniciá sesión en la app' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } } b = b || {};

  const guardados = (await L.ajuste('proveedores')).lista;
  const lista = Array.isArray(guardados) ? guardados : PROVEEDORES_INICIALES;
  // Probar un link antes de guardarlo como proveedor
  if (b.probar) {
    try { const r = await leerProveedor(b.probar); return res.status(200).json({ ok: true, tipo: r.tipo, cantidad: r.productos.length, ejemplo: r.productos.slice(0, 5) }); }
    catch (e) { return res.status(200).json({ error: e.message }); }
  }
  const aLeer = lista.filter(p => p.activo !== false && (!b.id || p.id === b.id));
  const resultados = {};
  for (const p of aLeer) {
    try { const r = await leerProveedor(p); const g = await guardar(p.nombre, r.productos); resultados[p.id] = { ok: true, tipo: r.tipo, ...g, fecha: new Date().toISOString() }; }
    catch (e) { resultados[p.id] = { ok: false, error: e.message, fecha: new Date().toISOString() }; }
  }
  const log = { ...((await L.ajuste('proveedores_log')) || {}), ...resultados };
  await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave: 'proveedores_log', valor: log }) });
  res.status(200).json({ ok: true, resultados });
};
module.exports.PROVEEDORES_INICIALES = PROVEEDORES_INICIALES;
