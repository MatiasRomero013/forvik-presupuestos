-- ════════════════════════════════════════════════════════════════
-- 08 · Seguridad + panel de plataforma
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- ════════════════════════════════════════════════════════════════

-- 1) Que siempre haya un dueño en el equipo: si está vacío, entra el primer usuario creado como admin
insert into equipo (user_id, email, nombre, rol)
select id, email, split_part(email, '@', 1), 'admin'
from auth.users
where not exists (select 1 from equipo)
order by created_at
limit 1;

-- 2) ¿El usuario logueado es del equipo? (solo los del equipo ven y tocan datos)
create or replace function es_miembro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from equipo
                 where lower(email) = lower(auth.jwt() ->> 'email') and activo);
$$;

-- 3) Dueño de la plataforma (vos): el único que sube clases, novedades y datos de soporte
create table if not exists plataforma_admins (user_id uuid primary key, created_at timestamptz default now());
alter table plataforma_admins enable row level security;
insert into plataforma_admins (user_id)
select id from auth.users where not exists (select 1 from plataforma_admins) order by created_at limit 1;

create or replace function es_superadmin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from plataforma_admins where user_id = auth.uid());
$$;

drop policy if exists "me veo" on plataforma_admins;
create policy "me veo" on plataforma_admins for select to authenticated using (user_id = auth.uid());

-- Datos de la plataforma (soporte, etc.): los ve todo el equipo, los cambia solo el dueño
create table if not exists plataforma (clave text primary key, valor jsonb not null default '{}', updated_at timestamptz default now());
alter table plataforma enable row level security;
drop policy if exists "leen" on plataforma;
drop policy if exists "dueño" on plataforma;
create policy "leen"  on plataforma for select to authenticated using (es_miembro());
create policy "dueño" on plataforma for all    to authenticated using (es_superadmin()) with check (es_superadmin());
insert into plataforma (clave, valor)
select 'soporte', valor from ajustes where clave = 'soporte'
on conflict (clave) do nothing;

-- 4) Datos del taller: solo los miembros del equipo (antes: cualquier usuario logueado)
do $$
declare t text; p record;
begin
  foreach t in array array['canales','clientes','mensajes','plantillas','gastos_publicidad','ajustes',
                           'agenda','ordenes','precios','presupuestos','config'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on %I', p.policyname, t);
    end loop;
    execute format('create policy "miembros" on %I for all to authenticated using (es_miembro()) with check (es_miembro())', t);
  end loop;
end $$;

-- Equipo: lo ven los miembros; altas y cambios solo desde el servidor
do $$ declare p record; begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'equipo' loop
    execute format('drop policy %I on equipo', p.policyname);
  end loop;
end $$;
create policy "miembros ven" on equipo for select to authenticated using (es_miembro());

-- Finanzas: solo administradores del taller
do $$ declare t text; p record; begin
  foreach t in array array['cuentas','movimientos'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table %I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on %I', p.policyname, t);
    end loop;
    execute format('create policy "admin" on %I for all to authenticated using (es_miembro() and es_admin()) with check (es_miembro() and es_admin())', t);
  end loop;
end $$;

-- Academia: la leen los miembros, la escribe solo el dueño de la plataforma
do $$ declare p record; begin
  if to_regclass('public.academia') is null then return; end if;
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'academia' loop
    execute format('drop policy %I on academia', p.policyname);
  end loop;
  execute 'create policy "leen" on academia for select to authenticated using (es_miembro())';
  execute 'create policy "dueño" on academia for all to authenticated using (es_superadmin()) with check (es_superadmin())';
end $$;

-- Tablas que solo usa el servidor: RLS activado y sin políticas
do $$ declare t text; begin
  foreach t in array array['secretos','push_config','push_subs'] loop
    if to_regclass('public.' || t) is not null then execute format('alter table %I enable row level security', t); end if;
  end loop;
end $$;

-- 5) Fotos: bucket privado, solo miembros
drop policy if exists "equipo fotos" on storage.objects;
drop policy if exists "miembros fotos" on storage.objects;
create policy "miembros fotos" on storage.objects for all to authenticated
  using (bucket_id = 'fotos' and es_miembro()) with check (bucket_id = 'fotos' and es_miembro());

-- 6) Sin sesión no se ve nada (la clave pública del navegador no abre ninguna tabla)
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
