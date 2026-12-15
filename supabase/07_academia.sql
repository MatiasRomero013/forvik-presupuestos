-- ════════════════════════════════════════════════════════════════
-- 07 · Academia (clases y novedades) + conexión de WhatsApp desde la app
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- ════════════════════════════════════════════════════════════════
create table if not exists academia (
  id          bigint generated always as identity primary key,
  tipo        text not null default 'clase' check (tipo in ('clase','novedad')),
  titulo      text not null,
  texto       text,
  video_url   text,
  orden       int default 0,
  created_at  timestamptz default now()
);
alter table academia enable row level security;
drop policy if exists "todos leen" on academia;
drop policy if exists "admin edita" on academia;
create policy "todos leen" on academia for select to authenticated using (true);
create policy "admin edita" on academia for all to authenticated using (es_admin()) with check (es_admin());

-- Conexión de WhatsApp con QR (Embedded Signup)
alter table canales add column if not exists phone_number_id text;
alter table canales add column if not exists conectado_at timestamptz;

-- Clases de arranque (escritas; después se les suma el video)
insert into academia (tipo, titulo, orden, texto)
select * from (values
 ('clase','1 · Cargá tu negocio', 1, 'Andá a Bot y ajustes → Mi negocio. Subí tu logo y completá nombre, teléfono, dirección y redes. Eso sale en cada presupuesto en PDF, en el menú de la app y el bot se presenta con ese nombre.'),
 ('clase','2 · Tu primer presupuesto', 2, 'Tocá Presupuestos. En "Cliente" escribí el nombre: si ya existe lo elegís de la lista, si no se crea solo en el CRM. Cargá materiales y mano de obra, guardá y descargá el PDF para mandarlo por WhatsApp.'),
 ('clase','3 · El embudo de clientes', 3, 'Cada consulta es una tarjeta. Arrastrala de etapa en etapa: nuevo → juntando datos → listo para presupuestar → enviado → aceptado. Si un cliente pide dos trabajos, abrí su ficha y tocá "Nuevo trabajo": cada uno avanza por separado.'),
 ('clase','4 · El bot de WhatsApp', 4, 'En Bot y ajustes → Bot escribís cómo se presenta, qué trabajos hacen y qué datos tiene que pedir. El bot junta medidas, fotos y dirección, y cuando tiene todo avisa y se pausa. Si escribís vos en un chat, el bot se calla en ese chat.'),
 ('clase','5 · Plantillas y seguimientos', 5, 'Pasadas 24 h del último mensaje del cliente, WhatsApp solo deja escribir con plantillas aprobadas por Meta. Crealas en Mensajes y seguimiento → Enviar a Meta (una sola vez). Cuando estén aprobadas, el sistema hace los seguimientos solo.'),
 ('clase','6 · Repartir clientes en el equipo', 6, 'En Equipo agregás usuarios. Los clientes nuevos se reparten solos entre los que tienen "Recibe clientes" activado. Cada uno puede filtrar "Míos" para ver solo los suyos.'),
 ('clase','7 · Píxel de Meta y ROAS', 7, 'En Conexiones pegás el ID del píxel y el token del Administrador de eventos. Cada venta aceptada se le avisa a Meta con el monto, y en el Administrador de anuncios ves cuánto vendió cada anuncio.')
) v(tipo, titulo, orden, texto)
where not exists (select 1 from academia where tipo = 'clase');

insert into academia (tipo, titulo, texto)
select 'novedad', 'Nuevo: Academia, presupuestos guardados e identidad del negocio',
 'Ahora tenés esta sección con clases y novedades, una lista con todos los presupuestos guardados (menú → Guardados) y tu logo y datos en los PDF (Bot y ajustes → Mi negocio).'
where not exists (select 1 from academia where tipo = 'novedad');
