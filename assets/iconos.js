// Íconos de Forvik: trazo fino, mismo grosor en todos. Uso: ic('chat') → <svg class="ic">…</svg>
(function () {
  const P = {
    presup: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    embudo: '<rect x="3.5" y="4" width="4.5" height="16" rx="1.2"/><rect x="9.75" y="4" width="4.5" height="11" rx="1.2"/><rect x="16" y="4" width="4.5" height="7" rx="1.2"/>',
    clientes: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.2c1.8.8 3 2.9 3 5.8"/>',
    chat: '<path d="M20.5 12a8.5 8.5 0 0 1-12.4 7.5L3.5 20.5l1.1-4.4A8.5 8.5 0 1 1 20.5 12z"/>',
    agenda: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    precios: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3-8.7 8.7z"/><circle cx="8" cy="8" r="1.4"/>',
    stats: '<path d="M3.5 20.5h17M7 16.5v-5M12 16.5V6.5M17 16.5v-8"/>',
    finanzas: '<rect x="3" y="6.5" width="18" height="13.5" rx="2"/><path d="M3 10.5h18M15.5 15.5h2.5M6.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h9"/>',
    ajustes: '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17.5" r="2"/>',
    mas: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    salir: '<path d="M14.5 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h9.5"/>',
    bot: '<rect x="4.5" y="8" width="15" height="11.5" rx="3.2"/><path d="M12 4.5V8M9.5 16h5"/><circle cx="12" cy="3.6" r="1"/><circle cx="9.3" cy="12.6" r=".9" fill="currentColor"/><circle cx="14.7" cy="12.6" r=".9" fill="currentColor"/>',
    editar: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    atras: '<path d="M15 5l-7 7 7 7"/>',
    mas1: '<path d="M12 5v14M5 12h14"/>',
    buscar: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    enviar: '<path d="M4.5 12L20 4.5 15.5 20l-3-6.5z"/><path d="M12.5 13.5L20 4.5"/>',
    emoji: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2a4.5 4.5 0 0 0 7 0"/><circle cx="9.2" cy="9.8" r=".9" fill="currentColor"/><circle cx="14.8" cy="9.8" r=".9" fill="currentColor"/>',
    pago: '<rect x="3" y="5.5" width="18" height="13.5" rx="2"/><path d="M3 9.5h18M7 15h4"/>',
    plantilla: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
    pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.4"/>',
    foto: '<path d="M4 8h3l1.8-2.5h6.4L17 8h3v11.5H4z"/><circle cx="12" cy="13.5" r="3.3"/>',
    ficha: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 10h6M9 14h6M9 18h3"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    borrar: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
    guardar: '<path d="M5 4h11l3 3v13H5z"/><path d="M8.5 4v4.5h6V4M8.5 20v-6h7v6"/>',
    llave: '<circle cx="8" cy="15" r="3.8"/><path d="M10.8 12.3L20 3M16.5 6.5l2.5 2.5"/>',
    trabajos: '<rect x="3" y="7.5" width="18" height="12.5" rx="2"/><path d="M9 7.5V5.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12.5h18"/>',
    audio: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    ia: '<path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    probar: '<path d="M9 3h6M10 3v6L5 19.2a1.2 1.2 0 0 0 1 1.8h12a1.2 1.2 0 0 0 1-1.8L14 9V3"/><path d="M7.5 15h9"/>',
    telefono: '<path d="M5 4h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 6.1 6.1l1.4-2.3L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z"/>',
    refrescar: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
    usuario: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
    flecha: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    orden: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3.5 17.3a1.8 1.8 0 0 0 2.5 2.5l5.8-5.8a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.3-.4-.4-2.3z"/>',
    panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
    luna: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>',
    inicio: '<path d="M4 10.5L12 4l8 6.5V20H14.5v-5.5h-5V20H4z"/>',
  };
  window.ic = (n, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.mas1}</svg>`;
  // <i data-ic="chat"></i> en el HTML fijo se reemplaza por el ícono
  const pintar = root => (root || document).querySelectorAll('i[data-ic]').forEach(el => { el.outerHTML = window.ic(el.dataset.ic, el.className); });
  window.pintarIconos = pintar;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => pintar()); else pintar();
})();
