-- Avisos push en el celular (llegan aunque la app esté cerrada). Se puede correr más de una vez.
create table if not exists push_config (id int primary key, publica text not null, privada text not null);
create table if not exists push_subs (
  id bigserial primary key,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  user_id uuid,
  dispositivo text,
  created_at timestamptz default now()
);
-- Solo el servidor (clave secreta) puede leer estas tablas: RLS activado y sin políticas
alter table push_config enable row level security;
alter table push_subs enable row level security;
