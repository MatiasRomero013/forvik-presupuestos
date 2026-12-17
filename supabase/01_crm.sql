-- ════════════════════════════════════════════════════════════════
-- FORVIK · CRM  (pegar entero en Supabase → SQL Editor → Run)
-- Se puede correr más de una vez sin romper nada.
-- ════════════════════════════════════════════════════════════════

-- Canales = números de WhatsApp (ej. "Presupuestos", "Instalaciones")
create table if not exists canales (
  id          bigint generated always as identity primary key,
  nombre      text not null,
  telefono    text,
  proveedor   text default 'ycloud',
  activo      boolean default true,
  created_at  timestamptz default now()
);

-- Clientes / oportunidades del embudo
create table if not exists clientes (
  id               bigint generated always as identity primary key,
  canal_id         bigint references canales(id),
  nombre           text,
  telefono         text,
  estado           text not null default 'nuevo',
      -- nuevo · datos · listo · enviado · cerrado · perdido
  tipo_trabajo     text,          -- techo, portón, reja, frente, puerta, otro
  descripcion      text,          -- lo que pidió, en palabras
  medidas          text,
  diseno           text,          -- descripción del diseño ("como la foto 2", etc.)
  direccion        text,
  lat              double precision,
  lng              double precision,
  km               numeric,
  fotos            jsonb not null default '[]',   -- [{path, tipo:'lugar'|'diseno'|'otro', fecha}]
  notas            text,
  origen           text,          -- anuncio / campaña / recomendación
  bot_activo       boolean not null default true,
  datos_completos  boolean not null default false,
  presupuesto_id   bigint,
  monto_presupuesto numeric,      -- precio final enviado
  costo_materiales  numeric,      -- costo real de materiales
  monto_cerrado     numeric,      -- lo que se cobró al cerrar
  motivo_perdido    text,
  asignado_a       text,
  ultimo_msg_cliente timestamptz, -- para la ventana de 24 h
  ultimo_msg       timestamptz,
  no_leidos        int not null default 0,
  cerrado_at       timestamptz,
  created_at       timestamptz default now(),
  updated_at       timestamptz default now()
);
create index if not exists clientes_estado_idx on clientes(estado);
create unique index if not exists clientes_tel_canal_idx on clientes(telefono, canal_id) where telefono is not null;

-- Mensajes de WhatsApp
create table if not exists mensajes (
  id          bigint generated always as identity primary key,
  cliente_id  bigint references clientes(id) on delete cascade,
  canal_id    bigint references canales(id),
  sentido     text not null,            -- 'in' (cliente) | 'out' (nosotros)
  autor       text,                     -- 'cliente' | 'bot' | nombre del empleado
  tipo        text default 'text',      -- text · image · audio · location · document · template
  texto       text,
  media_path  text,
  lat         double precision,
  lng         double precision,
  wa_id       text unique,
  estado      text,                     -- pendiente · enviado · entregado · leído · error
  created_at  timestamptz default now()
);
create index if not exists mensajes_cliente_idx on mensajes(cliente_id, created_at);

-- Plantillas para escribir fuera de las 24 h (Meta las tiene que aprobar)
create table if not exists plantillas (
  id          bigint generated always as identity primary key,
  nombre      text not null,       -- nombre interno en Meta (minúsculas_y_guiones)
  titulo      text,
  texto       text not null,       -- con {{1}} = nombre del cliente, etc.
  categoria   text default 'UTILITY',
  estado_meta text default 'borrador',
  created_at  timestamptz default now()
);

-- Inversión en publicidad (carga manual hasta conectar Meta Ads)
create table if not exists gastos_publicidad (
  id          bigint generated always as identity primary key,
  fecha       date not null,
  monto       numeric not null,
  campana     text,
  plataforma  text default 'meta',
  created_at  timestamptz default now()
);

-- Configuración general (cerebro del bot, datos del taller)
create table if not exists ajustes (
  clave  text primary key,
  valor  jsonb not null
);

-- ── Seguridad: solo usuarios con login ──────────────────────────
alter table canales           enable row level security;
alter table clientes          enable row level security;
alter table mensajes          enable row level security;
alter table plantillas        enable row level security;
alter table gastos_publicidad enable row level security;
alter table ajustes           enable row level security;

do $$
declare t text;
begin
  foreach t in array array['canales','clientes','mensajes','plantillas','gastos_publicidad','ajustes'] loop
    execute format('drop policy if exists "equipo" on %I', t);
    execute format('create policy "equipo" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Mensajes nuevos en vivo en la app
do $$ begin
  alter publication supabase_realtime add table mensajes;
exception when others then null; end $$;
do $$ begin
  alter publication supabase_realtime add table clientes;
exception when others then null; end $$;

-- ── Fotos (bucket privado) ──────────────────────────────────────
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false)
on conflict (id) do nothing;
drop policy if exists "equipo fotos" on storage.objects;
create policy "equipo fotos" on storage.objects for all to authenticated
  using (bucket_id = 'fotos') with check (bucket_id = 'fotos');

-- ── Datos iniciales ─────────────────────────────────────────────
insert into canales (nombre)
select 'Presupuestos' where not exists (select 1 from canales);

insert into plantillas (nombre, titulo, texto)
select * from (values
  ('presupuesto_listo', 'Presupuesto listo',
   'Hola {{1}}, ¿cómo estás? Te escribimos de Forvik Metalúrgica: ya tenemos listo tu presupuesto. Te lo enviamos a continuación. Cualquier duda, respondé este mensaje.'),
  ('consulta_cliente', 'Tenemos una consulta',
   'Hola {{1}}, te escribimos de Forvik Metalúrgica porque tenemos una consulta sobre tu trabajo para poder avanzar con el presupuesto. ¿Podés responder este mensaje cuando tengas un momento?'),
  ('seguimiento', 'Seguimiento',
   'Hola {{1}}, ¿cómo estás? Te escribimos de Forvik Metalúrgica para saber si pudiste ver el presupuesto que te enviamos. Si querés, coordinamos la visita técnica para tomar las medidas exactas.')
) v(nombre, titulo, texto)
where not exists (select 1 from plantillas);

insert into ajustes (clave, valor) values
  ('taller', '{"nombre":"Forvik Metalúrgica","direccion":"Pasaje Patria 153, Villa Krause, Rawson, San Juan","lat":null,"lng":null}'),
  ('bot', '{
    "activo": false,
    "nombre_asistente": "asistente de Forvik",
    "saludo": "¡Hola! 👋 Gracias por escribir a Forvik Metalúrgica. Soy el asistente virtual y te voy a pedir unos datos para que podamos armarte un presupuesto estimativo.",
    "trabajos": "Techos metálicos, portones (hasta 2,20 m de alto), rejas, frentes de rejas y puertas.",
    "pedir": [
      "Nombre",
      "Qué trabajo necesita (techo, portón, reja, frente, puerta)",
      "Medidas aproximadas (ancho x alto o ancho x largo)",
      "Foto del lugar donde va el trabajo",
      "Diseño: una foto de referencia o una descripción (si dice que quiere algo como una foto que mandó, alcanza)",
      "Dirección escrita o ubicación de WhatsApp"
    ],
    "completo_cuando": "Tenemos foto del lugar, dirección o ubicación, medidas aproximadas y alguna idea del diseño (imagen, descripción o referencia a una foto). El nombre es deseable pero no obligatorio.",
    "explicar": "El presupuesto es estimativo. Si lo acepta, hacemos una visita técnica para tomar las medidas exactas y ver si falta algo; el precio final puede variar un poco para arriba o para abajo.",
    "mensaje_final": "¡Perfecto, ya tenemos toda la información! 🙌 En cuanto podamos te enviamos el presupuesto estimativo. Quedamos a disposición por cualquier consulta.",
    "reglas": [
      "Hablar en español rioplatense, cordial y breve (mensajes cortos, como una persona por WhatsApp).",
      "Pedir de a uno o dos datos por mensaje, nunca una lista larga.",
      "No dar precios ni plazos: decir que el presupuesto lo arma el equipo.",
      "Si piden un portón de más de 2,20 m de alto, aclarar que eso hay que consultarlo con el equipo.",
      "Si el cliente pide hablar con una persona o está molesto, avisar que lo contacta alguien del equipo y pausarse.",
      "Cuando estén todos los datos, enviar el mensaje final y pausarse para ese cliente."
    ]
  }')
on conflict (clave) do nothing;

-- ════════════════════════════════════════════════════════════════
-- EQUIPO (usuarios de la app y sus permisos)
-- ════════════════════════════════════════════════════════════════
create table if not exists equipo (
  id          bigint generated always as identity primary key,
  user_id     uuid,
  email       text not null unique,
  nombre      text,
  rol         text not null default 'empleado',   -- admin · empleado
  activo      boolean not null default true,
  created_at  timestamptz default now()
);
alter table equipo enable row level security;
drop policy if exists "equipo ve equipo" on equipo;
create policy "equipo ve equipo" on equipo for select to authenticated using (true);
-- (altas, bajas y cambios de rol se hacen desde la app por el servidor)

-- ¿El usuario logueado es administrador? (si todavía no hay equipo cargado, todos lo son)
create or replace function es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from equipo)
      or exists (select 1 from equipo
                 where lower(email) = lower(auth.jwt() ->> 'email') and rol = 'admin' and activo);
$$;

-- ════════════════════════════════════════════════════════════════
-- FINANZAS (solo administradores)
-- ════════════════════════════════════════════════════════════════
create table if not exists cuentas (
  id            bigint generated always as identity primary key,
  nombre        text not null,
  tipo          text not null default 'banco',   -- banco · billetera · efectivo · tarjeta
  saldo_inicial numeric not null default 0,
  fecha_inicial date default current_date,
  activa        boolean not null default true,
  orden         int default 0,
  created_at    timestamptz default now()
);

create table if not exists movimientos (
  id                bigint generated always as identity primary key,
  fecha             date not null default current_date,
  tipo              text not null,               -- ingreso · egreso · transferencia
  monto             numeric not null check (monto > 0),
  cuenta_id         bigint references cuentas(id),
  cuenta_destino_id bigint references cuentas(id),   -- solo transferencias
  categoria         text,
  descripcion       text,
  cliente_id        bigint references clientes(id) on delete set null,
  comprobante_path  text,
  creado_por        text,
  created_at        timestamptz default now()
);
create index if not exists movimientos_fecha_idx on movimientos(fecha);
create index if not exists movimientos_cliente_idx on movimientos(cliente_id);

alter table cuentas     enable row level security;
alter table movimientos enable row level security;
drop policy if exists "admin" on cuentas;
drop policy if exists "admin" on movimientos;
create policy "admin" on cuentas     for all to authenticated using (es_admin()) with check (es_admin());
create policy "admin" on movimientos for all to authenticated using (es_admin()) with check (es_admin());

insert into cuentas (nombre, tipo, orden)
select * from (values ('Santander','banco',1), ('Mercado Pago','billetera',2), ('Efectivo','efectivo',3), ('Tarjeta de crédito','tarjeta',4)) v(nombre, tipo, orden)
where not exists (select 1 from cuentas);

-- ════════════════════════════════════════════════════════════════
-- ETAPA 2: campañas, seguimiento, agenda, órdenes de trabajo, precios
-- ════════════════════════════════════════════════════════════════
alter table clientes add column if not exists campana        text;   -- campaña / anuncio que lo trajo
alter table clientes add column if not exists anuncio_id     text;
alter table clientes add column if not exists anuncio_titulo text;
alter table clientes add column if not exists enviado_at     timestamptz;
alter table clientes add column if not exists seguimiento_at timestamptz;  -- cuándo toca el próximo seguimiento
alter table clientes add column if not exists seguimientos   int not null default 0;
alter table clientes add column if not exists aceptado_at    timestamptz;
-- estados: nuevo · datos · listo · enviado · aceptado · produccion · terminado · perdido
update clientes set estado = 'terminado' where estado = 'cerrado';

-- Agenda (visitas, relevamientos, instalaciones)
create table if not exists agenda (
  id          bigint generated always as identity primary key,
  cliente_id  bigint references clientes(id) on delete cascade,
  tipo        text not null default 'relevamiento',   -- relevamiento · visita · instalacion · otro
  inicio      timestamptz not null,
  duracion_min int default 60,
  direccion   text,
  notas       text,
  hecho       boolean not null default false,
  asignado_a  text,
  created_at  timestamptz default now()
);
create index if not exists agenda_inicio_idx on agenda(inicio);

-- Órdenes de trabajo
create table if not exists ordenes (
  id             bigint generated always as identity primary key,
  cliente_id     bigint references clientes(id) on delete cascade,
  presupuesto_id bigint,
  estado         text not null default 'pendiente',    -- pendiente · en_proceso · terminada
  medidas        text,          -- lo que se midió en el relevamiento
  notas          text,
  compras        jsonb not null default '[]',   -- [{material, cantidad, unidad, proveedor, comprado}]
  cortes         jsonb not null default '[]',   -- [{perfil, largo_mm, cantidad, nota}]
  largo_barra_mm int not null default 6000,
  created_at     timestamptz default now(),
  updated_at     timestamptz default now()
);
create unique index if not exists ordenes_cliente_idx on ordenes(cliente_id);

-- Lista de precios de materiales
create table if not exists precios (
  id            bigint generated always as identity primary key,
  nombre        text not null,
  proveedor     text default 'Alumetal',
  codigo        text,
  unidad        text default 'u',
  precio_base   numeric not null default 0,   -- lo que cobra el proveedor
  actualizado_at timestamptz default now(),
  activo        boolean not null default true,
  created_at    timestamptz default now()
);
alter table precios add column if not exists nombre_proveedor text;   -- cómo lo llama el proveedor
alter table precios add column if not exists categoria text;
drop index if exists precios_nombre_prov_idx;
create unique index if not exists precios_prov_codigo_idx on precios(proveedor, codigo);

alter table agenda  enable row level security;
alter table ordenes enable row level security;
alter table precios enable row level security;
do $$
declare t text;
begin
  foreach t in array array['agenda','ordenes','precios'] loop
    execute format('drop policy if exists "equipo" on %I', t);
    execute format('create policy "equipo" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

insert into ajustes (clave, valor) values
  ('precios',     '{"margen": 1500, "redondeo": 500, "dias_aviso": 15}'),
  ('pagos',       '{"alias_mp": "", "titular": "", "cbu": "", "banco": "", "modo": "materiales", "sena_pct": 50, "texto": "Para confirmar el trabajo se abona el valor de los materiales ({{sena}}), así los compramos y arrancamos.\n\nDatos para transferir:\nTitular: {{titular}}\nBanco/cuenta: {{banco}}\nCBU/CVU: {{cbu}}\nAlias: {{alias}}\n\nCuando transfieras, mandanos el comprobante por acá 🙌"}'),
  ('seguimiento', '{"dias": 3, "max": 2, "automatico": false}')
on conflict (clave) do nothing;

-- El bot también pide días y horarios para la visita cuando el cliente acepta
update ajustes set valor = jsonb_set(valor, '{reglas}', (valor->'reglas') || '["Si el cliente acepta el presupuesto, pedirle qué días y en qué horario podemos pasar a hacer el relevamiento (medición) y avisar que lo confirmamos.", "Si pide cómo pagar, pasarle los datos de pago configurados."]'::jsonb)
where clave = 'bot' and not (valor->'reglas')::text like '%relevamiento (medición)%';
-- ════════════════════════════════════════════════════════════════
-- FORVIK · WhatsApp (pegar en Supabase → SQL Editor → Run)
-- Se puede correr más de una vez sin romper nada.
-- ════════════════════════════════════════════════════════════════
alter table canales    add column if not exists waba_id text;
alter table plantillas add column if not exists idioma  text default 'es_AR';
create index if not exists clientes_tel_idx on clientes(telefono);

-- Estados de los mensajes en vivo (tildes de enviado / leído)
alter table mensajes replica identity full;
alter table clientes add column if not exists padre_id bigint references clientes(id) on delete cascade;
create index if not exists clientes_padre_idx on clientes(padre_id);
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
alter table clientes add column if not exists responsable uuid;           -- usuario que atiende al cliente
create index if not exists clientes_resp_idx on clientes(responsable);
alter table equipo add column if not exists recibe boolean not null default true;   -- entra en el reparto de clientes nuevos
alter table clientes add column if not exists ctwa_clid text;            -- identificador del clic en el anuncio de WhatsApp
alter table clientes add column if not exists meta_compra_at timestamptz; -- cuándo se le avisó la compra a Meta
alter table clientes add column if not exists meta_compra_valor numeric;
-- Claves que solo usa el servidor (el token del píxel): RLS activado y sin políticas = nadie las lee desde la app
create table if not exists secretos (clave text primary key, valor text not null, updated_at timestamptz default now());
alter table secretos enable row level security;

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
