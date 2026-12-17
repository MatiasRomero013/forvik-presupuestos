// Facturación electrónica con ARCA: configuración, certificado, prueba y emisión.
const L = require('./_lib');
const A = require('./_arca');

const COND_EMISOR = ['monotributo', 'ri', 'exento'];
const amb = cfg => cfg.ambiente === 'produccion' ? 'produccion' : 'homologacion';

module.exports = async (req, res) => {
  const u = await L.miembro(req); if (!u) return res.status(401).json({ error: 'Sesión vencida o sin acceso' });
  const esAdmin = u.rol === 'admin' || u.rol === undefined;
  const cfg = (await L.ajuste('facturacion')) || {};
  const cuit = A.cuitLimpio(cfg.cuit);

  if (req.method === 'GET') {
    const [crt, keyNueva] = cuit ? await Promise.all([A.secreto(`arca_crt_${amb(cfg)}_${cuit}`), A.secreto(`arca_keynew_${amb(cfg)}_${cuit}`)]) : [null, null];
    let cert = null; try { if (crt) { const c = A.leerCert(crt); cert = { vence: c.vence, nombre: c.sujeto }; } } catch {}
    return res.status(200).json({ config: cfg, cert, csrPendiente: !!keyNueva });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const soloAdmin = () => { if (!esAdmin) { res.status(403).json({ error: 'Solo un administrador puede cambiar la facturación' }); return true; } };

  try {
    if (b.accion === 'config') {
      if (soloAdmin()) return;
      const c = b.config || {};
      const nuevo = {
        cuit: A.cuitLimpio(c.cuit), razon: String(c.razon || '').trim().slice(0, 120), condicion: COND_EMISOR.includes(c.condicion) ? c.condicion : 'monotributo',
        pto_vta: Math.max(0, parseInt(c.pto_vta, 10) || 0), ambiente: c.ambiente === 'produccion' ? 'produccion' : 'homologacion',
        domicilio: String(c.domicilio || '').slice(0, 160), inicio: String(c.inicio || '').slice(0, 10), iibb: String(c.iibb || '').slice(0, 40),
        concepto: [1, 2, 3].includes(+c.concepto) ? +c.concepto : 3, alicuota: [21, 10.5].includes(+c.alicuota) ? +c.alicuota : 21,
      };
      if (nuevo.cuit && !A.cuitValido(nuevo.cuit)) return res.status(400).json({ error: 'El CUIT no es válido. Revisá los 11 números.' });
      await L.db('ajustes?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave: 'facturacion', valor: nuevo }) });
      return res.status(200).json({ ok: true, config: nuevo });
    }

    if (b.accion === 'csr') {
      if (soloAdmin()) return;
      if (!A.cuitValido(cuit)) return res.status(400).json({ error: 'Primero guardá tu CUIT' });
      const alias = String(b.alias || 'sistema').replace(/[^\w-]/g, '').slice(0, 30) || 'sistema';
      const { key, csr } = A.generarCSR({ cuit, razon: cfg.razon, alias });
      await A.guardarSecreto(`arca_keynew_${amb(cfg)}_${cuit}`, key);
      return res.status(200).json({ ok: true, csr, alias });
    }

    if (b.accion === 'certificado') {
      if (soloAdmin()) return;
      const pem = String(b.pem || '').trim();
      if (!/-----BEGIN CERTIFICATE-----/.test(pem)) return res.status(400).json({ error: 'Ese archivo no es un certificado (.crt de ARCA)' });
      let info; try { info = A.leerCert(pem); } catch { return res.status(400).json({ error: 'No se pudo leer el certificado' }); }
      const a = amb(cfg);
      const [kNueva, kVieja] = await Promise.all([A.secreto(`arca_keynew_${a}_${cuit}`), A.secreto(`arca_key_${a}_${cuit}`)]);
      const key = [kNueva, kVieja].find(k => k && A.certCoincideConClave(pem, k));
      if (!key) return res.status(400).json({ error: 'Este certificado no corresponde al pedido que generaste acá. Generá el pedido de nuevo y subí el certificado que te dé ARCA para ese pedido.' });
      await A.guardarSecreto(`arca_key_${a}_${cuit}`, key);
      await A.guardarSecreto(`arca_crt_${a}_${cuit}`, pem);
      if (kNueva) await A.borrarSecreto(`arca_keynew_${a}_${cuit}`);
      await A.borrarSecreto(`arca_ta_wsfe_${a}_${cuit}`);
      return res.status(200).json({ ok: true, cert: { vence: info.vence, nombre: info.sujeto } });
    }

    if (b.accion === 'quitar_certificado') {
      if (soloAdmin()) return;
      const a = amb(cfg);
      await Promise.all(['crt', 'key', 'keynew', 'ta_wsfe'].map(k => A.borrarSecreto(`arca_${k}_${a}_${cuit}`)));
      return res.status(200).json({ ok: true });
    }

    if (b.accion === 'probar') {
      const salida = { ambiente: amb(cfg) };
      try { salida.servidores = await A.dummy(cfg.ambiente); } catch (e) { salida.servidores = { error: e.message }; }
      const { pv, errs } = await A.puntosDeVenta(cfg);
      salida.puntos = pv.filter(p => !p.baja && !p.bloqueado).map(p => p.nro);
      if (errs.length) salida.avisos = errs;
      if (cfg.pto_vta) {
        const L_ = A.letra(cfg.condicion, 'cf');
        salida.ultimo = { letra: L_, numero: await A.ultimoNumero(cfg, cfg.pto_vta, A.CBTE[L_]) };
      }
      return res.status(200).json({ ok: true, ...salida });
    }

    if (b.accion === 'emitir') {
      if (!A.cuitValido(cuit)) return res.status(400).json({ error: 'Falta configurar la facturación (CUIT)' });
      const cli = b.cliente_id ? await L.dbOne(`clientes?id=eq.${+b.cliente_id}&select=id,nombre,telefono,direccion`) : null;
      const r = b.receptor || {};
      const receptor = { cond: A.COND_RECEPTOR[r.cond] ? r.cond : 'cf', docTipo: A.DOC[r.docTipo] ? r.docTipo : 'cf', docNro: r.docNro || '', nombre: String(r.nombre || cli?.nombre || 'Consumidor final').slice(0, 120), domicilio: String(r.domicilio || cli?.direccion || '').slice(0, 160) };
      // Evitar doble factura por doble toque
      if (!b.forzar && cli) {
        const hace2 = new Date(Date.now() - 120e3).toISOString();
        const rep = await L.dbGet(`facturas?cliente_id=eq.${cli.id}&total=eq.${(+b.total).toFixed(2)}&created_at=gt.${hace2}&select=id`).catch(() => []);
        if (rep.length) return res.status(409).json({ error: 'Ya se emitió una factura igual para este cliente hace un momento', duplicada: true });
      }
      const f = await A.emitir(cfg, { concepto: b.concepto ?? cfg.concepto, receptor, total: b.total, alicuota: b.alicuota ?? cfg.alicuota, fechaServ: b.fechaServ });
      const fila = {
        cliente_id: cli?.id || null, letra: f.letra, tipo: f.tipo, pto_vta: f.pto_vta, numero: f.numero, fecha: f.fecha, concepto: f.concepto,
        doc_tipo: f.doc_tipo, doc_nro: f.doc_nro, receptor_nombre: receptor.nombre, receptor_cond: receptor.cond, receptor_domicilio: receptor.domicilio,
        descripcion: String(b.descripcion || '').slice(0, 500), neto: f.neto, iva: f.iva, alicuota: f.alicuota, total: f.total,
        cae: f.cae, cae_vto: f.cae_vto, qr: f.qr, ambiente: amb(cfg),
        emisor: { cuit, razon: cfg.razon, condicion: cfg.condicion, domicilio: cfg.domicilio, inicio: cfg.inicio, iibb: cfg.iibb },
        creado_por: u.email || null,
      };
      const guardada = await L.dbInsert('facturas', fila).catch(() => null);
      return res.status(200).json({ ok: true, factura: guardada || fila, aviso: guardada ? null : 'La factura se emitió en ARCA pero no se pudo guardar en el sistema. Anotá el CAE: ' + f.cae, observaciones: f.observaciones });
    }

    return res.status(400).json({ error: 'Acción desconocida' });
  } catch (e) {
    return res.status(400).json({ error: e.message || String(e) });
  }
};
