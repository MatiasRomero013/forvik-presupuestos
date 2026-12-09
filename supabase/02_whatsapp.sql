-- ════════════════════════════════════════════════════════════════
-- FORVIK · WhatsApp (pegar en Supabase → SQL Editor → Run)
-- Se puede correr más de una vez sin romper nada.
-- ════════════════════════════════════════════════════════════════
alter table canales    add column if not exists waba_id text;
alter table plantillas add column if not exists idioma  text default 'es_AR';
create index if not exists clientes_tel_idx on clientes(telefono);

-- Estados de los mensajes en vivo (tildes de enviado / leído)
alter table mensajes replica identity full;
