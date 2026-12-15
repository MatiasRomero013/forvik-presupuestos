// Trae el gasto diario por campaña desde Meta Ads y lo guarda en gastos_publicidad (plataforma 'meta-auto').
// Cron diario y botón "Traer gasto de Meta" en Estadísticas.
// Variables en Vercel: META_ADS_TOKEN (token de usuario del sistema con permiso ads_read) y META_AD_ACCOUNT (act_123… o 123…)
const L = require('./_lib');
const V = 'v21.0';

module.exports = async (req, res) => {
  const cron = /vercel-cron/i.test(req.headers['user-agent'] || '') || (process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`);
  if (!cron) { const u = await L.usuario(req); if (!u) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' }); }
  const token = process.env.META_ADS_TOKEN, cuenta = String(process.env.META_AD_ACCOUNT || '').trim();
  if (!token || !cuenta) return res.status(200).json({ error: 'Falta configurar META_ADS_TOKEN y META_AD_ACCOUNT en Vercel', falta: true });
  const act = cuenta.startsWith('act_') ? cuenta : 'act_' + cuenta.replace(/\D/g, '');

  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const dias = Math.min(365, Math.max(1, Number(b?.dias || req.query?.dias) || 35));
  const hasta = new Date(Date.now() - 3 * 3600e3);                   // hora de Argentina
  const desde = new Date(hasta.getTime() - (dias - 1) * 864e5);
  const ymd = d => d.toISOString().slice(0, 10);

  const filas = [];
  let url = `https://graph.facebook.com/${V}/${act}/insights?` + new URLSearchParams({
    level: 'campaign', time_increment: '1', fields: 'campaign_name,spend,date_start',
    time_range: JSON.stringify({ since: ymd(desde), until: ymd(hasta) }), limit: '500', access_token: token });
  for (let pag = 0; url && pag < 20; pag++) {
    const r = await fetch(url); const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) return res.status(200).json({ error: 'Meta respondió: ' + (j.error?.message || r.status) });
    for (const x of j.data || []) if (Number(x.spend) > 0) filas.push({ fecha: x.date_start, monto: Math.round(Number(x.spend) * 100) / 100, campana: x.campaign_name || 'Sin nombre', plataforma: 'meta-auto' });
    url = j.paging?.next || null;
  }
  // La moneda de la cuenta: si está en USD, se convierte a pesos con el valor cargado en ajustes (publicidad.cotizacion)
  const cfg = await L.ajuste('publicidad');
  if (cfg.moneda === 'USD' && Number(cfg.cotizacion) > 0) filas.forEach(f => { f.monto = Math.round(f.monto * Number(cfg.cotizacion)); });

  // Reemplaza lo traído antes en ese rango (los gastos cargados a mano no se tocan)
  await L.db(`gastos_publicidad?plataforma=eq.meta-auto&fecha=gte.${ymd(desde)}&fecha=lte.${ymd(hasta)}`, { method: 'DELETE' });
  if (filas.length) await L.db('gastos_publicidad', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(filas) });
  await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ clave: 'meta_ads_sync', valor: { fecha: new Date().toISOString(), filas: filas.length, total: filas.reduce((s, f) => s + f.monto, 0), desde: ymd(desde), hasta: ymd(hasta) } }) });
  res.status(200).json({ ok: true, filas: filas.length, total: filas.reduce((s, f) => s + f.monto, 0) });
};
