-- ════════════════════════════════════════════════════════════════
-- 09 · Facturación electrónica (ARCA)
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- ════════════════════════════════════════════════════════════════
create table if not exists facturas (
  id                  bigint generated always as identity primary key,
  cliente_id          bigint references clientes(id) on delete set null,
  letra               text not null,
  tipo                int not null,
  pto_vta             int not null,
  numero              bigint not null,
  fecha               date not null,
  concepto            int,
  doc_tipo            int,
  doc_nro             text,
  receptor_nombre     text,
  receptor_cond       text,
  receptor_domicilio  text,
  descripcion         text,
  neto                numeric(14,2),
  iva                 numeric(14,2),
  alicuota            numeric(5,2),
  total               numeric(14,2) not null,
  cae                 text not null,
  cae_vto             date,
  qr                  text,
  ambiente            text default 'homologacion',
  emisor              jsonb,
  pdf_path            text,
  creado_por          text,
  created_at          timestamptz default now()
);
create unique index if not exists facturas_numero on facturas ((emisor->>'cuit'), tipo, pto_vta, numero, ambiente);
create index if not exists facturas_cliente on facturas (cliente_id);
alter table facturas enable row level security;
drop policy if exists "miembros" on facturas;
drop policy if exists "miembros leen" on facturas;
drop policy if exists "miembros pdf" on facturas;
-- Las facturas las crea solo el servidor (después de que ARCA da el CAE); el equipo las ve y solo puede guardar el PDF
create policy "miembros leen" on facturas for select to authenticated using (es_miembro());
create policy "miembros pdf" on facturas for update to authenticated using (es_miembro()) with check (es_miembro());
revoke update on facturas from authenticated;
grant update (pdf_path) on facturas to authenticated;
