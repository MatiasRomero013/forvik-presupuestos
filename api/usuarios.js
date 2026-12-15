// Alta, baja y permisos de usuarios del equipo — Forvik
// Necesita en Vercel la variable SUPABASE_SECRET_KEY (Supabase → Project Settings → API Keys → Secret key).
// La clave secreta va solo en el header "apikey" y nunca sale del servidor.

const SB_URL = 'https://jgnuriuppcejiwpgdpib.supabase.co';
const SB_PUB = 'sb_publishable_VCYV5tMANEI7JUm-grFRzA_Qnd12EH_';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const SECRET = process.env.SUPABASE_SECRET_KEY;
  if (!SECRET) return res.status(500).json({ error: 'Falta configurar SUPABASE_SECRET_KEY en Vercel', falta_clave: true });

  // 1) ¿Quién llama? (token de sesión del usuario logueado)
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Sin sesión' });
  const meR = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_PUB, Authorization: `Bearer ${token}` } });
  if (!meR.ok) return res.status(401).json({ error: 'Sesión vencida, volvé a entrar' });
  const me = await meR.json();

  const H = { apikey: SECRET, 'Content-Type': 'application/json' };
  const rest = async (path, opt = {}) => {
    const r = await fetch(`${SB_URL}/rest/v1/${path}`, { ...opt, headers: { ...H, Prefer: 'return=representation', ...(opt.headers || {}) } });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
  };
  const authAdmin = async (path, method, body) => {
    const r = await fetch(`${SB_URL}/auth/v1/admin/${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
  };

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { accion = 'yo' } = body || {};

  // 2) Equipo actual (el primero en entrar queda como administrador)
  const eqR = await rest('equipo?select=*&order=id');
  if (!eqR.ok || !Array.isArray(eqR.data)) return res.status(500).json({ error: 'Falta correr el SQL del CRM en Supabase' });
  let equipo = eqR.data;
  let yo = equipo.find(e => e.email.toLowerCase() === String(me.email).toLowerCase());
  if (!yo && equipo.length) return res.status(403).json({ error: 'Tu usuario no es parte de este equipo. Pedile acceso al administrador.' });
  if (!yo) {
    const ins = await rest('equipo', { method: 'POST', body: JSON.stringify({ email: me.email, user_id: me.id, nombre: me.user_metadata?.nombre || me.email.split('@')[0], rol: equipo.length ? 'empleado' : 'admin' }) });
    yo = ins.data?.[0]; equipo.push(yo);
  }
  if (!yo?.activo) return res.status(403).json({ error: 'Tu usuario está desactivado' });
  if (accion === 'yo') return res.status(200).json({ rol: yo.rol, nombre: yo.nombre, email: yo.email });

  if (yo.rol !== 'admin') return res.status(403).json({ error: 'Solo un administrador puede hacer esto' });

  if (accion === 'listar') return res.status(200).json({ equipo });

  if (accion === 'crear') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const nombre = String(body.nombre || '').trim() || email.split('@')[0];
    const rol = body.rol === 'admin' ? 'admin' : 'empleado';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Email inválido' });
    if (password.length < 6) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 6 caracteres' });
    if (equipo.find(e => e.email.toLowerCase() === email)) return res.status(400).json({ error: 'Ese email ya está en el equipo' });
    const u = await authAdmin('users', 'POST', { email, password, email_confirm: true, user_metadata: { nombre } });
    if (!u.ok) return res.status(400).json({ error: u.data?.msg || u.data?.message || 'No se pudo crear el usuario' });
    const ins = await rest('equipo', { method: 'POST', body: JSON.stringify({ email, nombre, rol, user_id: u.data.id }) });
    return res.status(200).json({ ok: true, miembro: ins.data?.[0] });
  }

  const m = equipo.find(e => e.id === Number(body.id));
  if (!m) return res.status(404).json({ error: 'Usuario no encontrado' });
  const esYo = m.id === yo.id;

  // id del usuario en Auth (si no lo tenemos guardado, lo buscamos por email)
  const authId = async () => {
    if (m.user_id) return m.user_id;
    const l = await authAdmin('users?per_page=1000', 'GET');
    const f = (l.data?.users || []).find(x => String(x.email).toLowerCase() === m.email.toLowerCase());
    return f?.id;
  };

  if (accion === 'clave') {
    const password = String(body.password || '');
    if (password.length < 6) return res.status(400).json({ error: 'Mínimo 6 caracteres' });
    const id = await authId(); if (!id) return res.status(404).json({ error: 'No encontré el usuario en Auth' });
    const r = await authAdmin(`users/${id}`, 'PUT', { password });
    return r.ok ? res.status(200).json({ ok: true }) : res.status(400).json({ error: r.data?.msg || 'No se pudo cambiar' });
  }

  if (accion === 'rol') {
    if (esYo) return res.status(400).json({ error: 'No podés cambiar tu propio rol' });
    const rol = body.rol === 'admin' ? 'admin' : 'empleado';
    await rest(`equipo?id=eq.${m.id}`, { method: 'PATCH', body: JSON.stringify({ rol }) });
    return res.status(200).json({ ok: true });
  }

  if (accion === 'recibe') {
    await rest(`equipo?id=eq.${m.id}`, { method: 'PATCH', body: JSON.stringify({ recibe: !!body.recibe }) });
    return res.status(200).json({ ok: true });
  }
  if (accion === 'borrar') {
    if (esYo) return res.status(400).json({ error: 'No podés borrarte a vos mismo' });
    const id = await authId();
    if (id) await authAdmin(`users/${id}`, 'DELETE');
    await rest(`equipo?id=eq.${m.id}`, { method: 'DELETE' });
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: 'Acción desconocida' });
};
