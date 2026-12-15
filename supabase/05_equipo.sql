-- Reparto de clientes entre el equipo. Se puede correr más de una vez.
alter table clientes add column if not exists responsable uuid;           -- usuario que atiende al cliente
create index if not exists clientes_resp_idx on clientes(responsable);
alter table equipo add column if not exists recibe boolean not null default true;   -- entra en el reparto de clientes nuevos
