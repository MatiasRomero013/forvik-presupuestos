-- Varios trabajos para un mismo cliente: cada trabajo extra es una tarjeta propia en el embudo,
-- vinculada al cliente principal (que tiene el chat de WhatsApp). Se puede correr más de una vez.
alter table clientes add column if not exists padre_id bigint references clientes(id) on delete cascade;
create index if not exists clientes_padre_idx on clientes(padre_id);
