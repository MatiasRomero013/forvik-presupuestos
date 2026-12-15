-- Píxel de Meta: avisarle a Meta cuando un cliente compra (y cuánto), para ver el ROAS de los anuncios.
-- Se puede correr más de una vez.
alter table clientes add column if not exists ctwa_clid text;            -- identificador del clic en el anuncio de WhatsApp
alter table clientes add column if not exists meta_compra_at timestamptz; -- cuándo se le avisó la compra a Meta
alter table clientes add column if not exists meta_compra_valor numeric;
-- Claves que solo usa el servidor (el token del píxel): RLS activado y sin políticas = nadie las lee desde la app
create table if not exists secretos (clave text primary key, valor text not null, updated_at timestamptz default now());
alter table secretos enable row level security;
