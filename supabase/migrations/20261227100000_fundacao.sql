-- LT Control · Fase 1 · Fundação: usuários, perfis, permissões, empresas, projetos, lotes e auditoria.
-- Regra do repositório: migration aplicada não se edita. Toda mudança é uma migration nova.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- usuários
create table public.users_profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  phone       text,
  status      text not null default 'pending' check (status in ('pending','active','blocked')),
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  version     integer not null default 1
);

-- ---------------------------------------------------------------- perfis e permissões (configuráveis)
create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  description text not null default '',
  sort_order  integer not null default 0,
  is_system   boolean not null default false
);
create table public.permissions (
  code        text primary key,
  module      text not null,
  description text not null,
  sort_order  integer not null default 0
);
create table public.role_permissions (
  role_id         uuid not null references public.roles(id) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  primary key (role_id, permission_code)
);

-- ---------------------------------------------------------------- listas configuráveis
-- "label", cor e ordem são do usuário. "stage" é o significado fixo que o sistema usa nas regras,
-- para que renomear uma situação nunca quebre um cálculo.
create table public.config_options (
  id         uuid primary key default gen_random_uuid(),
  domain     text not null check (domain in
             ('project_status','shipment_status','assembly_status','material_category','location_kind')),
  code       text not null check (code ~ '^[a-z0-9_]+$'),
  label      text not null check (btrim(label) <> ''),
  stage      text not null,
  color      text not null default 'slate' check (color in ('slate','teal','blue','amber','red','green','violet')),
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  is_system  boolean not null default false,
  unique (domain, code),
  unique (domain, id),
  constraint config_options_stage_valid check (case domain
    when 'project_status'    then stage in ('planned','active','suspended','closed')
    when 'shipment_status'   then stage in ('preparing','picking','waiting_load','loaded','in_transit','delivered','divergent')
    when 'assembly_status'   then stage in ('not_started','waiting_material','material_available','released','in_progress','done','pending_issue')
    when 'material_category' then stage in ('base','extension','leg','mast','stub','pin','hardware','other')
    when 'location_kind'     then stage in ('street','block','position','open_area','special_area')
  end)
);

create table public.app_settings (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid,
  key         text not null,
  value       jsonb not null,
  description text not null default '',
  unique nulls not distinct (project_id, key)
);

-- ---------------------------------------------------------------- empresas, projetos, lotes
create table public.companies (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  tax_id     text check (tax_id is null or tax_id ~ '^[0-9]{14}$'),
  kinds      text[] not null default '{}' check (kinds <@ array['concessionaire','contractor','manufacturer','supplier','carrier']),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version    integer not null default 1
);
create unique index companies_name_uq on public.companies (lower(btrim(name)));
create unique index companies_tax_uq  on public.companies (tax_id) where tax_id is not null;

create table public.projects (
  id                uuid primary key default gen_random_uuid(),
  code              text not null check (btrim(code) <> ''),
  name              text not null check (btrim(name) <> ''),
  line_name         text not null default '',
  concessionaire_id uuid references public.companies(id),
  contractor_id     uuid references public.companies(id),
  voltage_kv        numeric(7,2) check (voltage_kv > 0),
  origin            text not null default '',
  destination       text not null default '',
  length_km         numeric(9,3) check (length_km > 0),
  planned_start     date,
  planned_end       date,
  status_domain     text not null generated always as ('project_status') stored,
  status_id         uuid not null,
  -- Sistema de referência: nulo até confirmação formal. Sem ele, nenhuma coordenada UTM é convertida.
  crs_epsg          integer,
  crs_confirmed_by  uuid references public.users_profiles(id),
  crs_confirmed_at  timestamptz,
  notes             text not null default '',
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  version           integer not null default 1,
  constraint projects_dates check (planned_end is null or planned_start is null or planned_end >= planned_start),
  constraint projects_crs check ((crs_epsg is null) = (crs_confirmed_at is null)),
  foreign key (status_domain, status_id) references public.config_options(domain, id)
);
create unique index projects_code_uq on public.projects (lower(btrim(code)));
alter table public.app_settings add foreign key (project_id) references public.projects(id) on delete cascade;

create table public.lots (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  code          text not null check (btrim(code) <> ''),
  name          text not null default '',
  contractor_id uuid references public.companies(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  version       integer not null default 1,
  unique (project_id, id)
);
create unique index lots_code_uq on public.lots (project_id, lower(btrim(code)));

create table public.project_contacts (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name       text not null check (btrim(name) <> ''),
  job_title  text not null default '',
  email      text not null default '',
  phone      text not null default '',
  sort_order integer not null default 0
);
create index on public.project_contacts (project_id);

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id    uuid not null references public.users_profiles(id) on delete cascade,
  role_id    uuid not null references public.roles(id),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index on public.project_members (user_id);

-- ---------------------------------------------------------------- auditoria (somente inclusão)
create table public.audit_logs (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  user_id        uuid,
  user_email     text,
  project_id     uuid,
  table_name     text not null,
  record_id      text,
  action         text not null check (action in ('INSERT','UPDATE','DELETE')),
  changed_fields text[],
  old_data       jsonb,
  new_data       jsonb
);
create index on public.audit_logs (occurred_at desc);
create index on public.audit_logs (project_id, occurred_at desc);
create index on public.audit_logs (table_name, record_id);

-- ================================================================ funções de acesso
create function private.is_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users_profiles where id = (select auth.uid()) and status = 'active') $$;

create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users_profiles where id = (select auth.uid()) and status = 'active' and is_admin) $$;

create function private.can_view(p_project uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or (private.is_active() and exists (
    select 1 from public.project_members m where m.project_id = p_project and m.user_id = (select auth.uid()))) $$;

create function private.can(p_project uuid, p_permission text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or (private.is_active() and exists (
    select 1 from public.project_members m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.project_id = p_project and m.user_id = (select auth.uid()) and rp.permission_code = p_permission)) $$;

-- ================================================================ gatilhos genéricos
create function private.touch() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now(); new.updated_by := auth.uid(); new.version := old.version + 1;
  return new;
end $$;

create function private.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  campos text[];
  ignorar text[] := array['updated_at','updated_by','version'];
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into campos from jsonb_object_keys(n) k
     where n->k is distinct from o->k and k <> all (ignorar);
    if campos is null then return null; end if;
  end if;
  insert into public.audit_logs (user_id, user_email, project_id, table_name, record_id, action, changed_fields, old_data, new_data)
  values (auth.uid(), (select email from public.users_profiles where id = auth.uid()),
          case when tg_table_name = 'projects' then (r->>'id')::uuid else (r->>'project_id')::uuid end,
          tg_table_name, coalesce(r->>'id', concat_ws('/', r->>'project_id', r->>'user_id', r->>'role_id', r->>'permission_code')),
          tg_op, campos, o, n);
  return null;
end $$;

create function private.block_change() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Registro histórico: % não permite alteração nem exclusão.', tg_table_name using errcode = 'P0001';
end $$;

do $$ declare t text; begin
  foreach t in array array['users_profiles','companies','projects','lots'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
  foreach t in array array['users_profiles','roles','role_permissions','config_options','app_settings','companies',
                           'projects','lots','project_contacts','project_members'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;
create trigger immutable before update or delete on public.audit_logs for each row execute function private.block_change();

-- Cadastro novo entra sempre como pendente e sem privilégio, não importa o que o navegador envie.
create function private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users_profiles (id, email, full_name)
  values (new.id, coalesce(new.email,''), left(coalesce(new.raw_user_meta_data->>'full_name',''), 120));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

-- ================================================================ operações
-- Contexto do usuário: perfil, projetos visíveis e permissões por projeto.
create function public.my_context() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', u.id, 'email', u.email, 'full_name', u.full_name, 'status', u.status, 'is_admin', u.is_admin,
    'permissions', case when u.status <> 'active' then '{}'::jsonb else coalesce((
      select jsonb_object_agg(m.project_id, jsonb_build_object('role', r.name, 'codes',
        coalesce((select jsonb_agg(rp.permission_code) from public.role_permissions rp where rp.role_id = r.id), '[]'::jsonb)))
      from public.project_members m join public.roles r on r.id = m.role_id where m.user_id = u.id), '{}'::jsonb) end)
  from public.users_profiles u where u.id = auth.uid() $$;

-- Situação, administração e perfil por projeto gravados juntos: ou tudo, ou nada.
-- p_access = {"<projeto>": "<perfil>"}; projeto ausente perde o acesso.
create function public.admin_set_user(p_user uuid, p_status text, p_is_admin boolean, p_access jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Somente o administrador altera acessos.' using errcode = '42501'; end if;
  -- Trava para que duas alterações simultâneas não deixem o sistema sem administrador.
  perform pg_advisory_xact_lock(hashtext('lt_control_admins'));
  update public.users_profiles set status = p_status, is_admin = p_is_admin where id = p_user;
  if not found then raise exception 'Usuário não encontrado.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.users_profiles where is_admin and status = 'active') then
    raise exception 'O sistema precisa de pelo menos um administrador ativo.' using errcode = 'P0001';
  end if;
  delete from public.project_members where user_id = p_user and not coalesce(p_access, '{}') ? project_id::text;
  insert into public.project_members (project_id, user_id, role_id)
  select key::uuid, p_user, value::uuid from jsonb_each_text(coalesce(p_access, '{}'))
  on conflict (project_id, user_id) do update set role_id = excluded.role_id
    where project_members.role_id <> excluded.role_id;
end $$;

create function public.reorder_options(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Somente o administrador altera as listas.' using errcode = '42501'; end if;
  update public.config_options o set sort_order = x.n
    from unnest(p_ids) with ordinality x(id, n) where o.id = x.id and o.sort_order <> x.n;
end $$;

-- Grava projeto, lotes e responsáveis em uma única transação, com controle de concorrência por versão.
create function public.save_project(p jsonb, p_expected_version integer default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p->>'id','')::uuid;
  v_version integer;
  v_epsg integer := nullif(p->>'crs_epsg','')::integer;
  v_old_epsg integer;
  l jsonb; c jsonb; keep uuid[] := '{}'; v_lot uuid; i integer := 0;
begin
  if v_id is null then
    if not private.is_admin() then raise exception 'Somente o administrador cadastra projetos.' using errcode = '42501'; end if;
  elsif not private.can(v_id, 'project.manage') then
    raise exception 'Seu perfil não permite alterar este projeto.' using errcode = '42501';
  end if;
  if coalesce(btrim(p->>'name'),'') = '' or coalesce(btrim(p->>'code'),'') = '' then
    raise exception 'Informe o código e o nome do projeto.' using errcode = 'P0001';
  end if;
  if nullif(p->>'planned_end','')::date < nullif(p->>'planned_start','')::date then
    raise exception 'O término previsto não pode ser anterior ao início previsto.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p->'lots','[]')) = 0 then
    raise exception 'Informe pelo menos um lote.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p->'lots') x group by lower(btrim(x->>'code')) having count(*) > 1) then
    raise exception 'Há lotes com o mesmo código.' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.projects (code, name, status_id, created_by)
    values (btrim(p->>'code'), btrim(p->>'name'), (p->>'status_id')::uuid, auth.uid()) returning id into v_id;
  else
    select version, crs_epsg into v_version, v_old_epsg from public.projects where id = v_id for update;
    if v_version is distinct from p_expected_version then
      raise exception 'Este projeto foi alterado por outra pessoa enquanto você editava. Reabra o cadastro para ver a versão atual.' using errcode = 'P0001';
    end if;
  end if;

  update public.projects set
    code = btrim(p->>'code'), name = btrim(p->>'name'), line_name = coalesce(btrim(p->>'line_name'),''),
    concessionaire_id = nullif(p->>'concessionaire_id','')::uuid, contractor_id = nullif(p->>'contractor_id','')::uuid,
    voltage_kv = nullif(p->>'voltage_kv','')::numeric, length_km = nullif(p->>'length_km','')::numeric,
    origin = coalesce(btrim(p->>'origin'),''), destination = coalesce(btrim(p->>'destination'),''),
    planned_start = nullif(p->>'planned_start','')::date, planned_end = nullif(p->>'planned_end','')::date,
    status_id = (p->>'status_id')::uuid, notes = coalesce(p->>'notes',''),
    crs_epsg = v_epsg,
    crs_confirmed_by = case when v_epsg is null then null when v_epsg is distinct from v_old_epsg then auth.uid() else crs_confirmed_by end,
    crs_confirmed_at = case when v_epsg is null then null when v_epsg is distinct from v_old_epsg then now() else crs_confirmed_at end
  where id = v_id;

  -- Lotes removidos saem antes, para liberar o código. Se já houver torres, a chave estrangeira impede.
  select coalesce(array_agg((x->>'id')::uuid), '{}') into keep
    from jsonb_array_elements(p->'lots') x where nullif(x->>'id','') is not null;
  begin
    delete from public.lots where project_id = v_id and id <> all (keep);
  exception when foreign_key_violation then
    raise exception 'O lote removido já possui dados vinculados e não pode ser excluído.' using errcode = 'P0001';
  end;
  for l in select * from jsonb_array_elements(p->'lots') loop
    if coalesce(btrim(l->>'code'),'') = '' then raise exception 'Informe o código de todos os lotes.' using errcode = 'P0001'; end if;
    v_lot := nullif(l->>'id','')::uuid;
    if v_lot is null then
      insert into public.lots (project_id, code, name, contractor_id)
      values (v_id, btrim(l->>'code'), coalesce(btrim(l->>'name'),''), nullif(l->>'contractor_id','')::uuid);
    else
      update public.lots set code = btrim(l->>'code'), name = coalesce(btrim(l->>'name'),''),
             contractor_id = nullif(l->>'contractor_id','')::uuid
       where id = v_lot and project_id = v_id
         and (code, name, contractor_id) is distinct from
             (btrim(l->>'code'), coalesce(btrim(l->>'name'),''), nullif(l->>'contractor_id','')::uuid);
    end if;
  end loop;

  if (select coalesce(jsonb_agg(jsonb_build_array(name, job_title, email, phone) order by sort_order), '[]') from public.project_contacts where project_id = v_id)
     is distinct from
     (select coalesce(jsonb_agg(jsonb_build_array(btrim(x->>'name'), coalesce(x->>'job_title',''), coalesce(x->>'email',''), coalesce(x->>'phone','')) order by o), '[]')
        from jsonb_array_elements(coalesce(p->'contacts','[]')) with ordinality t(x,o)) then
    delete from public.project_contacts where project_id = v_id;
    for c in select * from jsonb_array_elements(coalesce(p->'contacts','[]')) loop
      i := i + 1;
      insert into public.project_contacts (project_id, name, job_title, email, phone, sort_order)
      values (v_id, btrim(c->>'name'), coalesce(c->>'job_title',''), coalesce(c->>'email',''), coalesce(c->>'phone',''), i);
    end loop;
  end if;
  return v_id;
end $$;
