// Conexión directa con ARCA (ex AFIP): WSAA (autenticación) + WSFEv1 (factura electrónica A, B y C).
// El taller usa su propio certificado digital (la clave privada se genera acá y nunca sale del servidor).
const forge = require('node-forge');
const L = require('./_lib');

const URLS = {
  homologacion: { wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms', wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx' },
  produccion:   { wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',     wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx' },
};
const CBTE = { A: 1, B: 6, C: 11 };                // tipos de comprobante (factura)
const NC = { A: 3, B: 8, C: 13 };                  // notas de crédito
const IVA_ID = { 0: 3, 10.5: 4, 21: 5, 27: 6, 5: 8, 2.5: 9 };
const COND_RECEPTOR = { ri: 1, exento: 4, cf: 5, monotributo: 6, no_categorizado: 7, exterior: 9, no_alcanzado: 15 };
const DOC = { cuit: 80, cuil: 86, dni: 96, cf: 99 };

// ── Secretos (solo servidor) ──
async function secreto(clave) { return (await L.dbOne(`secretos?clave=eq.${encodeURIComponent(clave)}&select=valor`).catch(() => null))?.valor || null; }
async function guardarSecreto(clave, valor) {
  await L.db('secretos?on_conflict=clave', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ clave, valor, updated_at: new Date().toISOString() }) });
}
async function borrarSecreto(clave) { await L.db(`secretos?clave=eq.${encodeURIComponent(clave)}`, { method: 'DELETE' }); }

const cuitLimpio = c => String(c || '').replace(/\D/g, '');
function cuitValido(c) {
  c = cuitLimpio(c); if (c.length !== 11) return false;
  const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]; let s = 0;
  for (let i = 0; i < 10; i++) s += +c[i] * m[i];
  let v = 11 - (s % 11); if (v === 11) v = 0; if (v === 10) v = 9;
  return v === +c[10];
}

// ── Clave privada + pedido de certificado (CSR) ──
function generarCSR({ cuit, razon, alias }) {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject([
    { shortName: 'C', value: 'AR' },
    { shortName: 'O', value: String(razon || 'Taller').slice(0, 60) },
    { shortName: 'CN', value: String(alias || 'sistema').replace(/[^\w-]/g, '').slice(0, 40) || 'sistema' },
    { name: 'serialNumber', value: 'CUIT ' + cuitLimpio(cuit) },
  ]);
  csr.sign(keys.privateKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(keys.privateKey), csr: forge.pki.certificationRequestToPem(csr) };
}
function leerCert(pem) {
  const cert = forge.pki.certificateFromPem(pem);
  return { cert, vence: cert.validity.notAfter.toISOString(), emisor: cert.issuer.getField('CN')?.value || '', sujeto: cert.subject.getField('CN')?.value || '' };
}
function certCoincideConClave(certPem, keyPem) {
  const c = forge.pki.certificateFromPem(certPem), k = forge.pki.privateKeyFromPem(keyPem);
  return c.publicKey.n.equals(k.n) && c.publicKey.e.equals(k.e);
}

// ── WSAA: ticket de acceso (dura 12 h, se guarda para no pedirlo de nuevo) ──
const fechaAR = d => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 19) + '-03:00';
function firmarTRA(servicio, certPem, keyPem) {
  const ahora = new Date();
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId><generationTime>${fechaAR(new Date(ahora - 600e3))}</generationTime><expirationTime>${fechaAR(new Date(+ahora + 600e3))}</expirationTime></header><service>${servicio}</service></loginTicketRequest>`;
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, 'utf8');
  const cert = forge.pki.certificateFromPem(certPem);
  p7.addCertificate(cert);
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(keyPem), certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [{ type: forge.pki.oids.contentType, value: forge.pki.oids.data }, { type: forge.pki.oids.messageDigest }, { type: forge.pki.oids.signingTime, value: ahora }],
  });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}
const tag = (xml, t) => { const m = String(xml).match(new RegExp(`<(?:\\w+:)?${t}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`)); return m ? m[1] : null; };
const tags = (xml, t) => [...String(xml).matchAll(new RegExp(`<(?:\\w+:)?${t}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`, 'g'))].map(m => m[1]);
const desescapar = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const esc = s => String(s ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

async function soap(url, accion, cuerpo, timeout = 25000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: accion }, body: cuerpo });
    const txt = await r.text();
    const falla = tag(txt, 'faultstring');
    if (falla) throw new Error(desescapar(falla));
    if (!r.ok) throw new Error('ARCA respondió ' + r.status);
    return txt;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('ARCA no respondió a tiempo. Probá de nuevo en un rato.');
    throw e;
  } finally { clearTimeout(t); }
}

async function ticket(cfg, servicio = 'wsfe') {
  const amb = cfg.ambiente === 'produccion' ? 'produccion' : 'homologacion', cuit = cuitLimpio(cfg.cuit);
  const clave = `arca_ta_${servicio}_${amb}_${cuit}`;
  const guardado = await secreto(clave);
  if (guardado) { try { const t = JSON.parse(guardado); if (new Date(t.vence) - Date.now() > 10 * 60e3) return t; } catch {} }
  const [certPem, keyPem] = await Promise.all([secreto(`arca_crt_${amb}_${cuit}`), secreto(`arca_key_${amb}_${cuit}`)]);
  if (!certPem || !keyPem) throw new Error('Falta el certificado de ARCA. Cargalo en Bot y ajustes → Facturación.');
  const cms = firmarTRA(servicio, certPem, keyPem);
  const resp = await soap(URLS[amb].wsaa, '', `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`);
  const xml = desescapar(tag(resp, 'loginCmsReturn') || '');
  const t = { token: tag(xml, 'token'), sign: tag(xml, 'sign'), vence: tag(xml, 'expirationTime') };
  if (!t.token || !t.sign) throw new Error('ARCA no devolvió el permiso de acceso');
  await guardarSecreto(clave, JSON.stringify(t));
  return t;
}

// ── WSFEv1 ──
async function wsfe(cfg, metodo, interior = '') {
  const t = await ticket(cfg), amb = cfg.ambiente === 'produccion' ? 'produccion' : 'homologacion';
  const cuerpo = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/"><soapenv:Header/><soapenv:Body><ar:${metodo}><ar:Auth><ar:Token>${t.token}</ar:Token><ar:Sign>${t.sign}</ar:Sign><ar:Cuit>${cuitLimpio(cfg.cuit)}</ar:Cuit></ar:Auth>${interior}</ar:${metodo}></soapenv:Body></soapenv:Envelope>`;
  const xml = await soap(URLS[amb].wsfe, `http://ar.gov.afip.dif.FEV1/${metodo}`, cuerpo);
  const errs = tags(tag(xml, 'Errors') || '', 'Err').map(e => `${tag(e, 'Code')}: ${desescapar(tag(e, 'Msg') || '')}`);
  return { xml, errs };
}
async function dummy(ambiente) {
  const amb = ambiente === 'produccion' ? 'produccion' : 'homologacion';
  const xml = await soap(URLS[amb].wsfe, 'http://ar.gov.afip.dif.FEV1/FEDummy', `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/"><soapenv:Body><ar:FEDummy/></soapenv:Body></soapenv:Envelope>`, 12000);
  return { app: tag(xml, 'AppServer'), db: tag(xml, 'DbServer'), auth: tag(xml, 'AuthServer') };
}
async function puntosDeVenta(cfg) {
  const { xml, errs } = await wsfe(cfg, 'FEParamGetPtosVenta');
  const pv = tags(xml, 'PtoVenta').map(p => ({ nro: +tag(p, 'Nro'), tipo: tag(p, 'EmisionTipo'), bloqueado: tag(p, 'Bloqueado') === 'S', baja: tag(p, 'FchBaja') }));
  // "602: Sin resultados" = no hay puntos de venta Web Services todavía
  return { pv, errs: errs.filter(e => !/^602/.test(e)) };
}
async function ultimoNumero(cfg, ptoVta, cbteTipo) {
  const { xml, errs } = await wsfe(cfg, 'FECompUltimoAutorizado', `<ar:PtoVta>${ptoVta}</ar:PtoVta><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`);
  if (errs.length) throw new Error(errs.join(' · '));
  return +(tag(xml, 'CbteNro') || 0);
}

// Qué letra corresponde según quién emite y quién recibe
function letra(condEmisor, condReceptor) {
  if (condEmisor !== 'ri') return 'C';
  return ['ri', 'monotributo'].includes(condReceptor) ? 'A' : 'B';
}
const r2 = n => Math.round(n * 100) / 100;
const yyyymmdd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const hoyAR = () => new Date(Date.now() - 3 * 3600e3);

// Emite la factura. f = { concepto, receptor: { cond, docTipo, docNro, nombre }, total, alicuota, fechaServ: {desde, hasta} }
async function emitir(cfg, f) {
  const L_ = letra(cfg.condicion, f.receptor.cond);
  const tipo = CBTE[L_];
  const pto = +cfg.pto_vta;
  if (!pto) throw new Error('Falta el punto de venta en la configuración de facturación');
  const total = r2(+f.total);
  if (!(total > 0)) throw new Error('El importe tiene que ser mayor a cero');
  let neto = total, iva = 0, alic = null;
  if (L_ !== 'C') {
    alic = IVA_ID[+f.alicuota] ? +f.alicuota : 21;
    neto = r2(total / (1 + alic / 100)); iva = r2(total - neto);
  }
  const docTipo = DOC[f.receptor.docTipo] || 99, docNro = docTipo === 99 ? 0 : +cuitLimpio(f.receptor.docNro);
  if (docTipo === 80 && !cuitValido(docNro)) throw new Error('El CUIT del cliente no es válido');
  if (L_ === 'A' && docTipo !== 80) throw new Error('Para Factura A el cliente tiene que tener CUIT');
  const concepto = [1, 2, 3].includes(+f.concepto) ? +f.concepto : 1;
  const hoy = hoyAR(), fch = yyyymmdd(hoy);
  const serv = concepto === 1 ? '' : `<ar:FchServDesde>${(f.fechaServ?.desde || '').replace(/-/g, '') || fch}</ar:FchServDesde><ar:FchServHasta>${(f.fechaServ?.hasta || '').replace(/-/g, '') || fch}</ar:FchServHasta><ar:FchVtoPago>${fch}</ar:FchVtoPago>`;
  const ivaXml = L_ === 'C' ? '' : `<ar:Iva><ar:AlicIva><ar:Id>${IVA_ID[alic]}</ar:Id><ar:BaseImp>${neto.toFixed(2)}</ar:BaseImp><ar:Importe>${iva.toFixed(2)}</ar:Importe></ar:AlicIva></ar:Iva>`;
  const numero = (await ultimoNumero(cfg, pto, tipo)) + 1;
  const det = `<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${pto}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest>`
    + `<ar:Concepto>${concepto}</ar:Concepto><ar:DocTipo>${docTipo}</ar:DocTipo><ar:DocNro>${docNro}</ar:DocNro><ar:CbteDesde>${numero}</ar:CbteDesde><ar:CbteHasta>${numero}</ar:CbteHasta><ar:CbteFch>${fch}</ar:CbteFch>`
    + `<ar:ImpTotal>${total.toFixed(2)}</ar:ImpTotal><ar:ImpTotConc>0</ar:ImpTotConc><ar:ImpNeto>${neto.toFixed(2)}</ar:ImpNeto><ar:ImpOpEx>0</ar:ImpOpEx><ar:ImpTrib>0</ar:ImpTrib><ar:ImpIVA>${iva.toFixed(2)}</ar:ImpIVA>`
    + `${serv}<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>${COND_RECEPTOR[f.receptor.cond] || 5}</ar:CondicionIVAReceptorId>${ivaXml}`
    + `</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>`;
  const { xml, errs } = await wsfe(cfg, 'FECAESolicitar', det);
  const d = tag(xml, 'FECAEDetResponse') || '';
  const obs = tags(tag(d, 'Observaciones') || '', 'Obs').map(o => `${tag(o, 'Code')}: ${desescapar(tag(o, 'Msg') || '')}`);
  const resultado = tag(d, 'Resultado') || tag(xml, 'Resultado');
  if (resultado !== 'A') throw new Error('ARCA rechazó la factura. ' + ([...errs, ...obs].join(' · ') || 'Sin detalle'));
  const cae = tag(d, 'CAE'), caeVto = tag(d, 'CAEFchVto');
  const fecha = hoy.toISOString().slice(0, 10);
  const qr = 'https://www.afip.gob.ar/fe/qr/?p=' + Buffer.from(JSON.stringify({
    ver: 1, fecha, cuit: +cuitLimpio(cfg.cuit), ptoVta: pto, tipoCmp: tipo, nroCmp: numero, importe: total, moneda: 'PES', ctz: 1,
    tipoDocRec: docTipo, nroDocRec: docNro, tipoCodAut: 'E', codAut: +cae,
  })).toString('base64');
  return { letra: L_, tipo, pto_vta: pto, numero, fecha, neto, iva, alicuota: alic, total, cae, cae_vto: caeVto ? `${caeVto.slice(0, 4)}-${caeVto.slice(4, 6)}-${caeVto.slice(6, 8)}` : null, doc_tipo: docTipo, doc_nro: String(docNro), concepto, qr, observaciones: obs };
}

module.exports = { URLS, CBTE, NC, DOC, COND_RECEPTOR, cuitLimpio, cuitValido, generarCSR, leerCert, certCoincideConClave, firmarTRA, ticket, dummy, puntosDeVenta, ultimoNumero, emitir, letra, secreto, guardarSecreto, borrarSecreto, tag, tags };
