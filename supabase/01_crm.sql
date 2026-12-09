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
