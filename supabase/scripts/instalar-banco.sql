-- LT Control · instalação completa em banco NOVO. Arquivo gerado: não edite. Roda inteiro ou não altera nada.
begin;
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
-- LT Control · Estrutura de dados da Fase 2: documentos, engenharia, matrizes de embalagem e composição.
-- As tabelas nascem com RLS e somente leitura. A gravação é aberta na fase correspondente, por funções transacionais.
-- Chaves compostas (project_id, id) impedem que um registro aponte para dados de outro projeto.

create table public.documents (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects(id),
  kind         text not null check (kind in ('construction_list','packaging_matrix','receipt_evidence','shipment_evidence','assembly_evidence','other')),
  file_name    text not null,
  storage_path text not null unique,
  mime_type    text not null default '',
  size_bytes   bigint not null check (size_bytes > 0),
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by  uuid references public.users_profiles(id),
  uploaded_at  timestamptz not null default now(),
  unique (project_id, id)
);

-- Importação em duas etapas: nada chega às tabelas oficiais antes da confirmação.
create table public.import_batches (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects(id),
  document_id  uuid not null,
  target       text not null check (target in ('construction_list','packaging_matrix')),
  status       text not null default 'reading' check (status in ('reading','review','confirmed','cancelled','failed')),
  column_map   jsonb not null default '{}',
  summary      jsonb not null default '{}',
  created_by   uuid references public.users_profiles(id),
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (project_id, id),
  foreign key (project_id, document_id) references public.documents(project_id, id)
);
create table public.import_rows (
  id         bigint generated always as identity primary key,
  batch_id   uuid not null references public.import_batches(id) on delete cascade,
  sheet      text not null default '',
  row_number integer not null,
  raw        jsonb not null,
  parsed     jsonb,
  issues     jsonb not null default '[]',
  severity   text not null default 'ok' check (severity in ('ok','warning','error')),
  unique (batch_id, sheet, row_number)
);

-- ---------------------------------------------------------------- engenharia
create table public.engineering_revisions (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  lot_id        uuid not null,
  document_code text not null,
  revision_code text not null,
  sequence      integer not null check (sequence > 0),
  status        text not null default 'review' check (status in ('review','effective','superseded','cancelled')),
  document_id   uuid not null,
  import_batch_id uuid,
  confirmed_by  uuid references public.users_profiles(id),
  confirmed_at  timestamptz,
  created_at    timestamptz not null default now(),
  unique (project_id, id),
  unique (lot_id, document_code, revision_code),
  unique (lot_id, sequence),
  foreign key (project_id, lot_id) references public.lots(project_id, id),
  foreign key (project_id, document_id) references public.documents(project_id, id),
  foreign key (project_id, import_batch_id) references public.import_batches(project_id, id)
);
create unique index engineering_one_effective on public.engineering_revisions (lot_id) where status = 'effective';

create table public.tower_types (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references public.projects(id),
  code                text not null check (btrim(code) <> ''),
  name                text not null default '',
  family              text not null check (family in ('self_supporting','guyed','other')),
  -- Parâmetros de composição do tipo (ex.: altura do mastro sem extensão). Informados pela engenharia, nunca deduzidos.
  composition_params  jsonb not null default '{}',
  model_3d_document_id uuid,
  unique (project_id, id),
  foreign key (project_id, model_3d_document_id) references public.documents(project_id, id)
);
create unique index tower_types_code_uq on public.tower_types (project_id, upper(btrim(code)));

create table public.towers (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  lot_id     uuid not null,
  number     text not null check (btrim(number) <> ''),
  created_at timestamptz not null default now(),
  unique (project_id, id),
  unique (lot_id, number),
  foreign key (project_id, lot_id) references public.lots(project_id, id)
);

-- Dados técnicos vivem na revisão, nunca na torre: a revisão anterior permanece intacta.
create table public.tower_revisions (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null,
  tower_id        uuid not null,
  revision_id     uuid not null,
  tower_type_id   uuid,
  line_order      integer not null,
  height_m        numeric(7,2),
  useful_height_m numeric(7,2),
  extension_m     numeric(6,2),
  leg_a_m numeric(5,2), leg_b_m numeric(5,2), leg_c_m numeric(5,2), leg_d_m numeric(5,2),
  mast_e_m numeric(6,2), mast_f_m numeric(6,2),
  ground_elevation_m numeric(8,3),
  utm_x           numeric(12,3),
  utm_y           numeric(12,3),
  foundation      jsonb not null default '{}',
  technical       jsonb not null default '{}',
  change_kind     text not null check (change_kind in ('added','changed','unchanged','removed')),
  changed_fields  text[] not null default '{}',
  issues          jsonb not null default '[]',
  unique (project_id, id),
  unique (revision_id, tower_id),
  foreign key (project_id, tower_id) references public.towers(project_id, id),
  foreign key (project_id, revision_id) references public.engineering_revisions(project_id, id),
  foreign key (project_id, tower_type_id) references public.tower_types(project_id, id)
);
create index on public.tower_revisions (tower_id);

-- ---------------------------------------------------------------- materiais e matrizes
create table public.materials (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id),
  code          text not null check (btrim(code) <> ''),
  description   text not null default '',
  category_domain text not null generated always as ('material_category') stored,
  category_id   uuid,
  unit          text not null default 'PC',
  unit_weight_kg numeric(14,4) check (unit_weight_kg >= 0),
  is_active     boolean not null default true,
  unique (project_id, id),
  foreign key (category_domain, category_id) references public.config_options(domain, id)
);
create unique index materials_code_uq on public.materials (project_id, upper(btrim(code)));

create table public.packaging_matrices (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.projects(id),
  tower_type_id   uuid not null,
  manufacturer_id uuid references public.companies(id),
  title           text not null,
  unique (project_id, id),
  -- Carrega o tipo: SL5 e SPE5 são matrizes distintas e uma nunca substitui a outra.
  unique (id, tower_type_id),
  unique nulls not distinct (project_id, tower_type_id, manufacturer_id, title),
  foreign key (project_id, tower_type_id) references public.tower_types(project_id, id)
);
create table public.packaging_matrix_revisions (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  matrix_id     uuid not null,
  revision_code text not null,
  sequence      integer not null check (sequence > 0),
  status        text not null default 'review' check (status in ('review','effective','superseded','cancelled')),
  document_id   uuid not null,
  import_batch_id uuid,
  declared_weight_kg numeric(14,3),
  confirmed_by  uuid references public.users_profiles(id),
  confirmed_at  timestamptz,
  unique (project_id, id),
  unique (matrix_id, sequence),
  foreign key (project_id, matrix_id) references public.packaging_matrices(project_id, id),
  foreign key (project_id, document_id) references public.documents(project_id, id),
  foreign key (project_id, import_batch_id) references public.import_batches(project_id, id)
);
create unique index matrix_one_effective on public.packaging_matrix_revisions (matrix_id) where status = 'effective';

-- Nível 1: volume previsto pela fábrica.
create table public.packaging_volumes (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null,
  matrix_revision_id uuid not null,
  category_domain text not null generated always as ('material_category') stored,
  category_id     uuid not null,
  configuration   text not null,
  measure_m       numeric(6,2),
  volume_index    integer not null check (volume_index > 0),
  volume_total    integer not null check (volume_total > 0),
  label           text not null,
  weight_kg       numeric(14,3),
  unique (project_id, id),
  unique (matrix_revision_id, configuration, volume_index),
  check (volume_index <= volume_total),
  foreign key (project_id, matrix_revision_id) references public.packaging_matrix_revisions(project_id, id),
  foreign key (category_domain, category_id) references public.config_options(domain, id)
);
-- Nível 2: composição interna.
create table public.packaging_volume_items (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  packaging_volume_id uuid not null,
  material_id uuid not null,
  quantity    numeric(14,3) not null check (quantity > 0),
  unit_weight_kg  numeric(14,4),
  total_weight_kg numeric(14,3),
  source_line integer,
  foreign key (project_id, packaging_volume_id) references public.packaging_volumes(project_id, id),
  foreign key (project_id, material_id) references public.materials(project_id, id)
);
create index on public.packaging_volume_items (packaging_volume_id);

-- ---------------------------------------------------------------- composição
-- Regra explícita de associação entre a lista de construção e a matriz. Sem regra aprovada, não há cálculo.
create table public.composition_rules (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  tower_type_id uuid not null,
  source_field  text not null check (source_field in ('always','extension_m','leg_a_m','leg_b_m','leg_c_m','leg_d_m','mast_e_m','mast_f_m')),
  source_value  numeric(6,2),
  configuration text not null,
  multiplier    integer not null default 1 check (multiplier > 0),
  origin        text not null check (origin in ('suggested','manual')),
  approved_by   uuid references public.users_profiles(id),
  approved_at   timestamptz,
  unique nulls not distinct (tower_type_id, source_field, source_value, configuration),
  check ((source_field = 'always') = (source_value is null)),
  foreign key (project_id, tower_type_id) references public.tower_types(project_id, id)
);
create table public.tower_compositions (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  tower_revision_id  uuid not null,
  matrix_revision_id uuid,
  status             text not null check (status in ('calculated','blocked','superseded')),
  blocked_reasons    jsonb not null default '[]',
  expected_weight_kg numeric(14,3),
  calculated_at      timestamptz not null default now(),
  unique (project_id, id),
  foreign key (project_id, tower_revision_id) references public.tower_revisions(project_id, id),
  foreign key (project_id, matrix_revision_id) references public.packaging_matrix_revisions(project_id, id),
  check (status = 'blocked' or matrix_revision_id is not null)
);
create unique index composition_one_current on public.tower_compositions (tower_revision_id) where status <> 'superseded';
create table public.tower_composition_volumes (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null,
  composition_id uuid not null,
  packaging_volume_id uuid not null,
  placement      text not null default 'body' check (placement in ('body','leg_a','leg_b','leg_c','leg_d','mast_e','mast_f')),
  quantity       integer not null default 1 check (quantity > 0),
  unique (composition_id, packaging_volume_id, placement),
  unique (project_id, id),
  foreign key (project_id, composition_id) references public.tower_compositions(project_id, id),
  foreign key (project_id, packaging_volume_id) references public.packaging_volumes(project_id, id)
);
-- LT Control · Estrutura de dados das Fases 3 e 4: pátio, recebimento, estoque, expedição e montagem.

create table public.inventory_locations (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  parent_id  uuid,
  kind_domain text not null generated always as ('location_kind') stored,
  kind_id    uuid not null,
  code       text not null check (btrim(code) <> ''),
  name       text not null default '',
  -- Geometria em metros no plano do pátio: é a mesma usada pelo Pátio 3D.
  pos_x_m numeric(9,2), pos_y_m numeric(9,2), length_m numeric(9,2), width_m numeric(9,2), rotation_deg numeric(5,1),
  max_weight_kg numeric(14,2),
  is_active  boolean not null default true,
  unique (project_id, id),
  foreign key (project_id, parent_id) references public.inventory_locations(project_id, id),
  foreign key (kind_domain, kind_id) references public.config_options(domain, id)
);
create unique index locations_code_uq on public.inventory_locations (project_id, parent_id, upper(btrim(code))) nulls not distinct;

create table public.inventory_receipts (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id),
  received_on   date not null,
  supplier_id     uuid references public.companies(id),
  manufacturer_id uuid references public.companies(id),
  carrier_id      uuid references public.companies(id),
  vehicle_plate text not null default '',
  invoice_number text not null default '',
  purchase_order text not null default '',
  status        text not null default 'draft' check (status in ('draft','confirmed','divergent')),
  notes         text not null default '',
  received_by   uuid references public.users_profiles(id),
  confirmed_at  timestamptz,
  unique (project_id, id)
);

-- Volume físico. A etiqueta da fábrica é a identidade do volume dentro do projeto.
create table public.volume_labels (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id),
  label_code    text not null check (btrim(label_code) <> ''),
  receipt_id    uuid not null,
  packaging_volume_id uuid,            -- nulo = "volume não identificado" (gera alerta)
  category_domain text not null generated always as ('material_category') stored,
  category_id   uuid,
  tower_id      uuid,                  -- destino impresso na etiqueta, quando houver
  quantity      numeric(14,3) not null default 1 check (quantity > 0),
  unit          text not null default 'VOL',
  weight_kg     numeric(14,3) check (weight_kg >= 0),
  state         text not null default 'received' check (state in ('received','stored','picked','shipped','delivered','returned','written_off')),
  location_id   uuid,                  -- nulo com volume em estoque = "estoque sem localização" (gera alerta)
  inner_check   text not null default 'not_checked' check (inner_check in ('not_checked','matched','divergent','not_applicable')),
  created_at    timestamptz not null default now(),
  version       integer not null default 1,
  unique (project_id, id),
  foreign key (project_id, receipt_id) references public.inventory_receipts(project_id, id),
  foreign key (project_id, packaging_volume_id) references public.packaging_volumes(project_id, id),
  foreign key (project_id, tower_id) references public.towers(project_id, id),
  foreign key (project_id, location_id) references public.inventory_locations(project_id, id),
  foreign key (category_domain, category_id) references public.config_options(domain, id)
);
create unique index volume_labels_code_uq on public.volume_labels (project_id, upper(btrim(label_code)));
create index on public.volume_labels (tower_id);
create index on public.volume_labels (location_id);

-- Conferência da composição interna, quando realizada.
create table public.volume_label_items (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  volume_label_id uuid not null,
  material_id uuid not null,
  quantity    numeric(14,3) not null check (quantity >= 0),
  checked_by  uuid references public.users_profiles(id),
  checked_at  timestamptz not null default now(),
  unique (volume_label_id, material_id),
  foreign key (project_id, volume_label_id) references public.volume_labels(project_id, id),
  foreign key (project_id, material_id) references public.materials(project_id, id)
);

-- Um volume pode ter no máximo uma reserva ativa: é o que impede contá-lo em duas torres.
create table public.inventory_reservations (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  volume_label_id uuid not null,
  tower_id    uuid not null,
  composition_volume_id uuid,
  reserved_by uuid references public.users_profiles(id),
  reserved_at timestamptz not null default now(),
  released_at timestamptz,
  release_reason text,
  unique (project_id, id),
  foreign key (project_id, volume_label_id) references public.volume_labels(project_id, id),
  foreign key (project_id, tower_id) references public.towers(project_id, id),
  foreign key (project_id, composition_volume_id) references public.tower_composition_volumes(project_id, id)
);
create unique index reservation_one_active on public.inventory_reservations (volume_label_id) where released_at is null;

create function private.check_reservation_tower() returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select tower_id into v from public.volume_labels where id = new.volume_label_id;
  if new.released_at is null and v is not null and v <> new.tower_id then
    raise exception 'A etiqueta deste volume indica outra torre de destino. Altere o destino com justificativa antes de reservar.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger check_tower before insert or update on public.inventory_reservations
  for each row execute function private.check_reservation_tower();

create table public.shipments (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id),
  number      text not null,
  status_domain text not null generated always as ('shipment_status') stored,
  status_id   uuid not null,
  destination text not null default '',
  scheduled_on date,
  shipped_at  timestamptz,
  delivered_at timestamptz,
  carrier_id  uuid references public.companies(id),
  vehicle_plate text not null default '',
  driver_name text not null default '',
  responsible_id uuid references public.users_profiles(id),
  notes       text not null default '',
  version     integer not null default 1,
  unique (project_id, id),
  unique (project_id, number),
  foreign key (status_domain, status_id) references public.config_options(domain, id)
);
create table public.shipment_items (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  shipment_id uuid not null,
  volume_label_id uuid not null,
  tower_id    uuid not null,
  state       text not null default 'active' check (state in ('active','returned','removed')),
  delivery_check text check (delivery_check in ('ok','divergent')),
  foreign key (project_id, shipment_id) references public.shipments(project_id, id),
  foreign key (project_id, volume_label_id) references public.volume_labels(project_id, id),
  foreign key (project_id, tower_id) references public.towers(project_id, id)
);
create unique index shipment_item_one_active on public.shipment_items (volume_label_id) where state = 'active';
create index on public.shipment_items (shipment_id);

-- Livro de movimentações: só inclusão. Correção é um novo lançamento que aponta para o original.
create table public.inventory_movements (
  id          uuid primary key default gen_random_uuid(),
  sequence    bigint generated always as identity,
  project_id  uuid not null,
  volume_label_id uuid not null,
  kind        text not null check (kind in ('receipt','storage','transfer','picking','reservation','reservation_release','shipment','return','adjustment')),
  quantity    numeric(14,3) not null,
  from_location_id uuid,
  to_location_id   uuid,
  tower_id    uuid,
  receipt_id  uuid,
  shipment_id uuid,
  corrects_id uuid,
  reason      text not null default '',
  request_id  uuid not null unique,   -- gerado na tela: reenvio do mesmo comando não duplica o lançamento
  occurred_at timestamptz not null,
  created_by  uuid not null references public.users_profiles(id),
  created_at  timestamptz not null default now(),
  unique (project_id, id),
  check (kind <> 'adjustment' or btrim(reason) <> ''),
  foreign key (project_id, volume_label_id) references public.volume_labels(project_id, id),
  foreign key (project_id, from_location_id) references public.inventory_locations(project_id, id),
  foreign key (project_id, to_location_id) references public.inventory_locations(project_id, id),
  foreign key (project_id, tower_id) references public.towers(project_id, id),
  foreign key (project_id, receipt_id) references public.inventory_receipts(project_id, id),
  foreign key (project_id, shipment_id) references public.shipments(project_id, id),
  foreign key (project_id, corrects_id) references public.inventory_movements(project_id, id)
);
create index on public.inventory_movements (volume_label_id, sequence);
create index on public.inventory_movements (project_id, occurred_at);

-- ---------------------------------------------------------------- montagem
create table public.assembly_records (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  tower_id    uuid not null unique,
  status_domain text not null generated always as ('assembly_status') stored,
  status_id   uuid not null,
  released_at timestamptz,
  released_by uuid references public.users_profiles(id),
  started_on  date,
  finished_on date,
  progress_pct numeric(5,2) not null default 0 check (progress_pct between 0 and 100),
  team        text not null default '',
  notes       text not null default '',
  version     integer not null default 1,
  unique (project_id, id),
  check (finished_on is null or (started_on is not null and finished_on >= started_on)),
  foreign key (project_id, tower_id) references public.towers(project_id, id),
  foreign key (status_domain, status_id) references public.config_options(domain, id)
);
create table public.assembly_history (
  id          bigint generated always as identity primary key,
  project_id  uuid not null,
  assembly_record_id uuid not null,
  status_id   uuid not null references public.config_options(id),
  progress_pct numeric(5,2) not null,
  reference_date date not null,
  team        text not null default '',
  notes       text not null default '',
  recorded_by uuid not null references public.users_profiles(id),
  recorded_at timestamptz not null default now(),
  foreign key (project_id, assembly_record_id) references public.assembly_records(project_id, id)
);
create index on public.assembly_history (assembly_record_id, reference_date);

-- Evidências (fotos e comprovantes) ligadas a exatamente um registro.
create table public.document_links (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  document_id uuid not null,
  receipt_id  uuid, shipment_id uuid, volume_label_id uuid, assembly_record_id uuid,
  check (num_nonnulls(receipt_id, shipment_id, volume_label_id, assembly_record_id) = 1),
  foreign key (project_id, document_id) references public.documents(project_id, id),
  foreign key (project_id, receipt_id) references public.inventory_receipts(project_id, id),
  foreign key (project_id, shipment_id) references public.shipments(project_id, id),
  foreign key (project_id, volume_label_id) references public.volume_labels(project_id, id),
  foreign key (project_id, assembly_record_id) references public.assembly_records(project_id, id)
);

create trigger immutable before update or delete on public.inventory_movements for each row execute function private.block_change();
create trigger immutable before update or delete on public.assembly_history    for each row execute function private.block_change();

do $$ declare t text; begin
  foreach t in array array['documents','import_batches','engineering_revisions','tower_types','towers','materials',
    'packaging_matrices','packaging_matrix_revisions','composition_rules','inventory_locations','inventory_receipts',
    'volume_labels','volume_label_items','inventory_reservations','shipments','shipment_items','assembly_records'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;
-- LT Control · Segurança: privilégios mínimos + Row Level Security em todas as tabelas.

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

grant execute on function private.is_active(), private.is_admin(), private.can_view(uuid), private.can(uuid, text) to authenticated;
grant execute on function public.my_context(), public.admin_set_user(uuid, text, boolean, jsonb), public.reorder_options(uuid[]), public.save_project(jsonb, integer) to authenticated;

do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('grant select on public.%I to authenticated', t.tablename);
  end loop;
  -- Tabelas com project_id: só quem participa do projeto lê.
  for t in select c.table_name from information_schema.columns c
           where c.table_schema = 'public' and c.column_name = 'project_id'
             and c.table_name not in ('audit_logs','app_settings','project_members') loop
    execute format('create policy project_read on public.%I for select to authenticated using (private.can_view(project_id))', t.table_name);
  end loop;
end $$;

create policy project_read on public.projects for select to authenticated using (private.can_view(id));
create policy batch_read on public.import_rows for select to authenticated using (
  exists (select 1 from public.import_batches b where b.id = batch_id and private.can_view(b.project_id)));

-- Usuário lê o próprio perfil; administrador lê todos. Alteração somente por função.
create policy own_or_admin on public.users_profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

-- Vínculo usuário × projeto × perfil: gravação somente por admin_set_user.
create policy member_read on public.project_members for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- Cadastros gerais: leitura para usuário ativo, gravação para administrador.
do $$ declare t text; begin
  foreach t in array array['roles','permissions','role_permissions','config_options','companies'] loop
    execute format('create policy active_read on public.%I for select to authenticated using ((select private.is_active()))', t);
  end loop;
  foreach t in array array['role_permissions','config_options','companies'] loop
    execute format('create policy admin_write on public.%I for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
  end loop;
end $$;
grant insert, delete on public.role_permissions to authenticated;
grant insert (domain, code, label, stage, color, sort_order, is_active), update (label, color, is_active), delete on public.config_options to authenticated;
grant insert (name, tax_id, kinds, is_active), update (name, tax_id, kinds, is_active) on public.companies to authenticated;

create policy settings_read on public.app_settings for select to authenticated
  using (case when project_id is null then (select private.is_active()) else private.can_view(project_id) end);
create policy audit_read on public.audit_logs for select to authenticated using ((select private.is_admin()));

-- Situações de sistema podem ser renomeadas, reordenadas ou desativadas, mas não excluídas.
create function private.protect_system_option() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_system then raise exception 'Item padrão do sistema: desative em vez de excluir.' using errcode = 'P0001'; end if;
  return old;
end $$;
create trigger protect_system before delete on public.config_options for each row execute function private.protect_system_option();

-- ---------------------------------------------------------------- arquivos (bucket privado)
-- Caminho: <project_id>/<tipo>/<arquivo>. O id é comparado como texto: nunca converter o nome para uuid na política.
insert into storage.buckets (id, name, public) values ('project-files', 'project-files', false) on conflict (id) do nothing;
create policy lt_files_read on storage.objects for select to authenticated using (
  bucket_id = 'project-files' and exists (
    select 1 from public.projects p where p.id::text = split_part(storage.objects.name, '/', 1) and private.can_view(p.id)));
-- O envio de arquivos é liberado na Fase 2, junto com a importação.
-- LT Control · Configuração inicial. Nenhum dado de obra: apenas perfis, permissões e listas da especificação.

insert into public.roles (code, name, description, sort_order, is_system) values
 ('engineering','Engenharia','Listas de construção, revisões e dados técnicos',1,true),
 ('logistics','Logística','Recebimento, estoque, movimentação e expedição',2,true),
 ('warehouse','Almoxarifado','Conferência, localização e movimentações autorizadas',3,true),
 ('assembly','Montagem','Apontamento e acompanhamento físico',4,true),
 ('management','Gestão','Painel, indicadores e relatórios',5,true);

insert into public.permissions (code, module, description, sort_order) values
 ('project.manage','Projetos','Alterar o cadastro do projeto, lotes e responsáveis',10),
 ('engineering.import','Engenharia','Importar listas de construção e matrizes',20),
 ('engineering.approve','Engenharia','Confirmar revisões e regras de composição',21),
 ('material.manage','Engenharia','Cadastrar e editar materiais e tipos de torre',22),
 ('receipt.create','Recebimento','Registrar e confirmar recebimentos',30),
 ('volume.check','Recebimento','Conferir a composição interna dos volumes',31),
 ('yard.manage','Estoque e pátio','Cadastrar ruas, quadras, posições e áreas',40),
 ('stock.move','Estoque e pátio','Armazenar, transferir e separar volumes',41),
 ('stock.reserve','Estoque e pátio','Reservar volumes para torres',42),
 ('stock.adjust','Estoque e pátio','Lançar ajustes de inventário',43),
 ('shipment.manage','Expedição','Criar ordens de expedição e registrar entregas',50),
 ('shipment.confirm','Expedição','Confirmar a saída do pátio',51),
 ('assembly.release','Montagem','Liberar torre para montagem',60),
 ('assembly.record','Montagem','Apontar avanço, início e conclusão',61),
 ('report.export','Relatórios','Exportar relatórios em Excel e PDF',70);

-- Distribuição inicial, editável em Administração > Perfis e permissões.
insert into public.role_permissions (role_id, permission_code)
select r.id, x.p from public.roles r join (values
 ('engineering','engineering.import'),('engineering','engineering.approve'),('engineering','material.manage'),('engineering','report.export'),
 ('logistics','receipt.create'),('logistics','volume.check'),('logistics','yard.manage'),('logistics','stock.move'),('logistics','stock.reserve'),
 ('logistics','stock.adjust'),('logistics','shipment.manage'),('logistics','shipment.confirm'),('logistics','report.export'),
 ('warehouse','receipt.create'),('warehouse','volume.check'),('warehouse','stock.move'),
 ('assembly','assembly.record'),('assembly','report.export'),
 ('management','report.export')) x(r,p) on x.r = r.code;

insert into public.config_options (domain, code, label, stage, color, sort_order, is_system) values
 ('project_status','planned','Planejado','planned','slate',1,true),
 ('project_status','active','Em andamento','active','teal',2,true),
 ('project_status','suspended','Suspenso','suspended','amber',3,true),
 ('project_status','closed','Concluído','closed','green',4,true),
 ('shipment_status','preparing','Em preparação','preparing','slate',1,true),
 ('shipment_status','picking','Em separação','picking','blue',2,true),
 ('shipment_status','waiting_load','Aguardando carregamento','waiting_load','amber',3,true),
 ('shipment_status','loaded','Carregado','loaded','violet',4,true),
 ('shipment_status','in_transit','Em trânsito','in_transit','teal',5,true),
 ('shipment_status','delivered','Entregue','delivered','green',6,true),
 ('shipment_status','divergent','Com divergência','divergent','red',7,true),
 ('assembly_status','not_started','Não iniciada','not_started','slate',1,true),
 ('assembly_status','waiting_material','Aguardando materiais','waiting_material','amber',2,true),
 ('assembly_status','material_available','Materiais disponíveis','material_available','blue',3,true),
 ('assembly_status','released','Liberada para montagem','released','violet',4,true),
 ('assembly_status','in_progress','Em montagem','in_progress','teal',5,true),
 ('assembly_status','done','Montagem concluída','done','green',6,true),
 ('assembly_status','pending_issue','Com pendência','pending_issue','red',7,true),
 ('material_category','base','Torre básica','base','slate',1,true),
 ('material_category','extension','Extensão','extension','blue',2,true),
 ('material_category','leg','Perna','leg','teal',3,true),
 ('material_category','mast','Mastro','mast','violet',4,true),
 ('material_category','stub','Stub','stub','amber',5,true),
 ('material_category','pin','Pinos','pin','slate',6,true),
 ('material_category','hardware','Ferragens','hardware','green',7,true),
 ('material_category','other','Outros componentes','other','slate',8,true),
 ('location_kind','street','Rua','street','slate',1,true),
 ('location_kind','block','Quadra','block','blue',2,true),
 ('location_kind','position','Posição','position','teal',3,true),
 ('location_kind','open_area','Área aberta','open_area','green',4,true),
 ('location_kind','special_area','Área de materiais especiais','special_area','amber',5,true);
-- LT Control · Fase 2: importação confirmada, revisões, matrizes, regras e motor de composição.

alter table public.packaging_matrix_revisions
  add column issues jsonb not null default '[]', add column summary jsonb not null default '{}', add column issued_at text not null default '';
alter table public.engineering_revisions add column summary jsonb not null default '{}';
alter table public.tower_compositions add column signature text not null default '';
alter table public.tower_compositions drop constraint tower_compositions_check, add constraint tower_compositions_matrix check (status <> 'calculated' or matrix_revision_id is not null);
alter table public.packaging_volumes add column black_weight_kg numeric(14,3), add column pieces integer;
alter table public.materials add column length_mm integer;
create index on public.tower_composition_volumes (composition_id);
create index on public.packaging_volumes (matrix_revision_id, configuration);
create index on public.tower_compositions (project_id) where status <> 'superseded';

create function private.require(p_project uuid, p_permission text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can(p_project, p_permission) then raise exception 'Seu perfil não permite esta operação neste projeto.' using errcode = '42501'; end if;
end $$;

-- Arquivo já enviado ao Storage pelo navegador: aqui só entra o registro, conferindo o caminho do projeto.
create function private.add_document(p_project uuid, p_kind text, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if split_part(d->>'path','/',1) <> p_project::text or not exists (select 1 from storage.objects o where o.bucket_id = 'project-files' and o.name = d->>'path') then
    raise exception 'O arquivo não chegou ao servidor. Envie de novo.' using errcode = 'P0001';
  end if;
  insert into public.documents (project_id, kind, file_name, storage_path, mime_type, size_bytes, sha256, uploaded_by)
  values (p_project, p_kind, left(d->>'name',200), d->>'path', coalesce(d->>'type',''), (d->>'size')::bigint, d->>'sha256', auth.uid()) returning id into v;
  return v;
end $$;

-- ================================================================ lista de construção
create function public.confirm_construction_list(p_project uuid, p_lot uuid, p_file jsonb, p_meta jsonb, p_rows jsonb, p_expected uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_prev uuid; v_seq integer; v_rev uuid; v_doc uuid; v_batch uuid; r jsonb;
begin
  perform private.require(p_project, 'engineering.import');
  perform private.require(p_project, 'engineering.approve');
  perform 1 from public.lots where id = p_lot and project_id = p_project for update;
  if not found then raise exception 'Lote não encontrado neste projeto.' using errcode = 'P0001'; end if;
  select id into v_prev from public.engineering_revisions where lot_id = p_lot and status = 'effective';
  if v_prev is distinct from p_expected then raise exception 'Outra revisão foi confirmada enquanto você conferia. Refaça a leitura.' using errcode = 'P0001'; end if;
  if coalesce(btrim(p_meta->>'revision'),'') = '' then raise exception 'Informe a revisão do documento.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.engineering_revisions where lot_id = p_lot and document_code = btrim(coalesce(p_meta->>'document','')) and revision_code = btrim(p_meta->>'revision')) then
    raise exception 'A revisão % deste documento já foi importada neste lote.', p_meta->>'revision' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_rows) = 0 or exists (select 1 from jsonb_array_elements(p_rows) x where coalesce(x->>'number','') = '' or coalesce(x->>'type','') = '')
     or exists (select 1 from jsonb_array_elements(p_rows) x group by x->>'number' having count(*) > 1) then
    raise exception 'A lista tem torre sem número, sem tipo ou repetida.' using errcode = 'P0001'; end if;

  v_doc := private.add_document(p_project, 'construction_list', p_file);
  insert into public.import_batches (project_id, document_id, target, status, column_map, created_by, finished_at)
  values (p_project, v_doc, 'construction_list', 'confirmed', coalesce(p_meta->'columns','{}'), auth.uid(), now()) returning id into v_batch;
  insert into public.import_rows (batch_id, sheet, row_number, raw, issues, severity)
  select v_batch, coalesce(p_meta->>'sheet',''), (x->>'row')::int, x - 'issues', coalesce(x->'issues','[]'), case when jsonb_array_length(coalesce(x->'issues','[]')) > 0 then 'warning' else 'ok' end
    from jsonb_array_elements(p_rows) x;

  insert into public.tower_types (project_id, code, family)
  select p_project, t.code, case when t.guyed then 'guyed' else 'self_supporting' end
    from (select x->>'type' code, bool_or((x->>'mastE') is not null and (x->>'legA') is null) guyed from jsonb_array_elements(p_rows) x group by 1) t
   where not exists (select 1 from public.tower_types tt where tt.project_id = p_project and upper(tt.code) = upper(t.code));
  insert into public.towers (project_id, lot_id, number) select p_project, p_lot, x->>'number' from jsonb_array_elements(p_rows) x on conflict (lot_id, number) do nothing;

  select coalesce(max(sequence),0) + 1 into v_seq from public.engineering_revisions where lot_id = p_lot;
  update public.engineering_revisions set status = 'superseded' where id = v_prev;
  insert into public.engineering_revisions (project_id, lot_id, document_code, revision_code, sequence, status, document_id, import_batch_id, confirmed_by, confirmed_at)
  values (p_project, p_lot, btrim(coalesce(p_meta->>'document','')), btrim(p_meta->>'revision'), v_seq, 'effective', v_doc, v_batch, auth.uid(), now()) returning id into v_rev;

  insert into public.tower_revisions (project_id, tower_id, revision_id, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m,
      ground_elevation_m, utm_x, utm_y, foundation, technical, issues, change_kind)
  select p_project, t.id, v_rev, tt.id, (x->>'order')::int, (x->>'height')::numeric, (x->>'usefulHeight')::numeric, (x->>'extension')::numeric, (x->>'legA')::numeric, (x->>'legB')::numeric,
      (x->>'legC')::numeric, (x->>'legD')::numeric, (x->>'mastE')::numeric, (x->>'mastF')::numeric, (x->>'elevation')::numeric, (x->>'utmX')::numeric, (x->>'utmY')::numeric,
      coalesce(x->'foundation','{}'), coalesce(x->'technical','{}'), coalesce(x->'issues','[]'), 'added'
    from jsonb_array_elements(p_rows) x join public.towers t on t.lot_id = p_lot and t.number = x->>'number'
    join public.tower_types tt on tt.project_id = p_project and upper(tt.code) = upper(x->>'type');

  if v_prev is not null then
    update public.tower_revisions t set change_kind = case when d.f is null then 'unchanged' else 'changed' end, changed_fields = coalesce(d.f, '{}')
      from (select n.id, (select array_agg(k.key order by k.key) from jsonb_each(to_jsonb(n)) k
              where k.key not in ('id','revision_id','line_order','issues','change_kind','changed_fields') and k.value is distinct from to_jsonb(o)->k.key) f
              from public.tower_revisions n join public.tower_revisions o on o.tower_id = n.tower_id and o.revision_id = v_prev and o.change_kind <> 'removed' where n.revision_id = v_rev) d
     where t.id = d.id;
    insert into public.tower_revisions (project_id, tower_id, revision_id, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m,
        ground_elevation_m, utm_x, utm_y, foundation, technical, change_kind)
    select project_id, tower_id, v_rev, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m, ground_elevation_m, utm_x, utm_y, foundation, technical, 'removed'
      from public.tower_revisions o where o.revision_id = v_prev and o.change_kind <> 'removed' and not exists (select 1 from public.tower_revisions n where n.revision_id = v_rev and n.tower_id = o.tower_id);
  end if;
  select jsonb_object_agg(change_kind, n) into r from (select change_kind, count(*) n from public.tower_revisions where revision_id = v_rev group by 1) z;
  update public.engineering_revisions set summary = r where id = v_rev;
  update public.import_batches set summary = r where id = v_batch;
  perform private.suggest_rules(p_project);
  return r || private.recalc(p_project);
end $$;

-- ================================================================ matriz de embalagem
create function public.import_matrix(p_project uuid, p_file jsonb, p_meta jsonb, p_volumes jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_type uuid; v_matrix uuid; v_rev uuid; v_doc uuid; v_batch uuid; v_seq integer; v_code text := upper(btrim(coalesce(p_meta->>'type','')));
begin
  perform private.require(p_project, 'engineering.import');
  if v_code = '' or jsonb_array_length(p_volumes) = 0 then raise exception 'A matriz não tem tipo de torre ou volumes.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.documents d join public.packaging_matrix_revisions m on m.document_id = d.id where d.project_id = p_project and d.sha256 = p_file->>'sha256' and m.status <> 'cancelled') then
    raise exception 'Este mesmo arquivo já foi importado neste projeto.' using errcode = 'P0001'; end if;
  insert into public.tower_types (project_id, code, family) values (p_project, v_code, coalesce(nullif(p_meta->>'family',''),'other')) on conflict (project_id, upper(btrim(code))) do nothing;
  select id into v_type from public.tower_types where project_id = p_project and upper(code) = v_code;
  select id into v_matrix from public.packaging_matrices where project_id = p_project and tower_type_id = v_type for update;
  if v_matrix is null then
    insert into public.packaging_matrices (project_id, tower_type_id, manufacturer_id, title) values (p_project, v_type, nullif(p_meta->>'manufacturer','')::uuid, 'Matriz ' || v_code) returning id into v_matrix;
  end if;
  v_doc := private.add_document(p_project, 'packaging_matrix', p_file);
  insert into public.import_batches (project_id, document_id, target, status, created_by) values (p_project, v_doc, 'packaging_matrix', 'review', auth.uid()) returning id into v_batch;
  update public.packaging_matrix_revisions set status = 'cancelled' where matrix_id = v_matrix and status = 'review';
  select coalesce(max(sequence),0) + 1 into v_seq from public.packaging_matrix_revisions where matrix_id = v_matrix;
  insert into public.packaging_matrix_revisions (project_id, matrix_id, revision_code, sequence, document_id, import_batch_id, declared_weight_kg, issues, issued_at)
  values (p_project, v_matrix, coalesce(nullif(btrim(p_meta->>'revision'),''), 'v' || v_seq), v_seq, v_doc, v_batch, (p_meta->>'totalWeight')::numeric, coalesce(p_meta->'issues','[]'), coalesce(p_meta->>'issuedAt','')) returning id into v_rev;

  create temp table _v on commit drop as select gen_random_uuid() id, x from jsonb_array_elements(p_volumes) x;
  insert into public.packaging_volumes (id, project_id, matrix_revision_id, category_id, configuration, measure_m, volume_index, volume_total, label, weight_kg, black_weight_kg, pieces)
  select v.id, p_project, v_rev, o.id, v.x->>'configuration', (v.x->>'measure')::numeric, (v.x->>'index')::int, (v.x->>'total')::int, v.x->>'label', (v.x->>'weight')::numeric, (v.x->>'blackWeight')::numeric, (v.x->>'pieces')::numeric::int
    from pg_temp._v v join public.config_options o on o.domain = 'material_category' and o.code = v.x->>'category';
  create temp table _i on commit drop as select v.id volume_id, v_code || '-' || (i->>'code') code, i from pg_temp._v v, jsonb_array_elements(v.x->'items') i;
  -- A posição só é única dentro do tipo de torre: por isso o código do material leva o tipo na frente.
  insert into public.materials (project_id, code, description, unit_weight_kg, length_mm)
  select distinct on (upper(code)) p_project, code, coalesce(i->>'description',''), (i->>'unitWeight')::numeric, (i->>'lengthMm')::numeric::int from pg_temp._i order by upper(code)
  on conflict (project_id, upper(btrim(code))) do update set description = excluded.description, unit_weight_kg = excluded.unit_weight_kg, length_mm = excluded.length_mm;
  insert into public.packaging_volume_items (project_id, packaging_volume_id, material_id, quantity, unit_weight_kg, total_weight_kg, source_line)
  select p_project, x.volume_id, m.id, (i->>'quantity')::numeric, (i->>'unitWeight')::numeric, (i->>'totalWeight')::numeric, (i->>'page')::int
    from pg_temp._i x join public.materials m on m.project_id = p_project and upper(btrim(m.code)) = upper(btrim(x.code));
  update public.packaging_matrix_revisions set summary = (select jsonb_build_object('volumes', count(*), 'pieces', sum(pieces), 'weight', sum(weight_kg)) from public.packaging_volumes where matrix_revision_id = v_rev) where id = v_rev;
  drop table pg_temp._v; drop table pg_temp._i;
  return v_rev;
end $$;

create function public.decide_matrix(p_revision uuid, p_approve boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.packaging_matrix_revisions where id = p_revision for update;
  if m.id is null then raise exception 'Matriz não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(m.project_id, 'engineering.approve');
  if m.status <> 'review' then raise exception 'Esta matriz não está mais em conferência.' using errcode = 'P0001'; end if;
  update public.import_batches set status = case when p_approve then 'confirmed' else 'cancelled' end, finished_at = now() where id = m.import_batch_id;
  if not p_approve then update public.packaging_matrix_revisions set status = 'cancelled' where id = p_revision; return '{}'; end if;
  if m.issues @> '[{"level":"error"}]' then raise exception 'A matriz tem erros de conferência e não pode ser aprovada. Corrija o arquivo e importe de novo.' using errcode = 'P0001'; end if;
  update public.packaging_matrix_revisions set status = 'superseded' where matrix_id = m.matrix_id and status = 'effective';
  update public.packaging_matrix_revisions set status = 'effective', confirmed_by = auth.uid(), confirmed_at = now() where id = p_revision;
  -- Volumes físicos já recebidos passam a apontar para o mesmo volume da nova revisão, quando ele continua existindo.
  update public.volume_labels l set packaging_volume_id = n.id from public.packaging_volumes o
    join public.packaging_matrix_revisions om on om.id = o.matrix_revision_id and om.matrix_id = m.matrix_id
    join public.packaging_volumes n on n.matrix_revision_id = p_revision and n.configuration = o.configuration and n.volume_index = o.volume_index
   where l.packaging_volume_id = o.id and o.id <> n.id;
  perform private.suggest_rules(m.project_id);
  return private.recalc(m.project_id);
end $$;

-- ================================================================ regras de composição
-- Sugere vínculos somente quando tipo, grupo e medida coincidem. Toda sugestão espera aprovação da engenharia.
create function private.suggest_rules(p_project uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.composition_rules where project_id = p_project and origin = 'suggested' and approved_at is null;
  with tt as (
    select t.id, t.family, (t.composition_params->>'mast_base_m')::numeric base_m, r.id rev from public.tower_types t
      join public.packaging_matrices m on m.tower_type_id = t.id join public.packaging_matrix_revisions r on r.matrix_id = m.id and r.status = 'effective' where t.project_id = p_project),
  cfg as (select distinct tt.id type_id, tt.family, tt.base_m, v.configuration, v.measure_m, o.stage from tt join public.packaging_volumes v on v.matrix_revision_id = tt.rev join public.config_options o on o.id = v.category_id),
  masts as (
    select distinct tt.id type_id, f.field, f.val, f.val - tt.base_m len from tt join public.tower_revisions tr on tr.tower_type_id = tt.id
      join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' cross join lateral (values ('mast_e_m', tr.mast_e_m), ('mast_f_m', tr.mast_f_m)) f(field, val)
     where tt.family = 'guyed' and f.val > tt.base_m),
  big as (select type_id, max(measure_m) m from cfg where stage = 'extension' group by 1),
  s as (
    -- "P/ MASTRO" no nome da fábrica indica um conjunto por mastro: duas unidades por torre estaiada.
    select type_id, 'always' field, null::numeric val, configuration, case when family = 'guyed' and upper(configuration) ~ 'P/ ?MASTRO' then 2 else 1 end mult from cfg where stage = 'base'
    union all select type_id, 'extension_m', measure_m, configuration, 1 from cfg where stage = 'extension' and family <> 'guyed' and measure_m is not null
    union all select type_id, l.f, measure_m, configuration, 1 from cfg cross join (values ('leg_a_m'),('leg_b_m'),('leg_c_m'),('leg_d_m')) l(f) where stage = 'leg' and measure_m is not null
    -- Mastro: o maior módulo repetido e um módulo com a medida exata da sobra. Se não fechar, nada é sugerido.
    union all select m.type_id, m.field, m.val, c.configuration, case when c.measure_m = b.m then floor(m.len / b.m)::int else 1 end
      from masts m join big b using (type_id) join cfg c on c.type_id = m.type_id and c.stage = 'extension'
     where (c.measure_m = b.m and m.len >= b.m or c.measure_m = m.len % b.m)
       and (m.len % b.m = 0 or exists (select 1 from cfg z where z.type_id = m.type_id and z.stage = 'extension' and z.measure_m = m.len % b.m)))
  insert into public.composition_rules (project_id, tower_type_id, source_field, source_value, configuration, multiplier, origin)
  select p_project, type_id, field, val, configuration, mult, 'suggested' from s
   where not exists (select 1 from public.composition_rules r join cfg c on c.type_id = r.tower_type_id and c.configuration = r.configuration
                      where r.tower_type_id = s.type_id and r.source_field = s.field and r.source_value is not distinct from s.val and (s.field <> 'always' or r.configuration = s.configuration))
  on conflict do nothing;
end $$;

create function public.set_tower_type(p_type uuid, p_family text, p_mast_base numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type for update;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  update public.tower_types set family = p_family, composition_params = case when p_mast_base is null then composition_params - 'mast_base_m' else composition_params || jsonb_build_object('mast_base_m', p_mast_base) end where id = p_type;
  delete from public.composition_rules where tower_type_id = p_type and origin = 'suggested' and source_field like 'mast%';
  perform private.suggest_rules(v_project);
  return private.recalc(v_project);
end $$;

create function public.approve_rules(p_type uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  update public.composition_rules set approved_by = auth.uid(), approved_at = now() where tower_type_id = p_type and approved_at is null;
  return private.recalc(v_project);
end $$;

create function public.save_rule(p_type uuid, p_field text, p_value numeric, p_configuration text, p_multiplier integer) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  if not exists (select 1 from public.packaging_volumes v join public.packaging_matrix_revisions r on r.id = v.matrix_revision_id and r.status = 'effective'
                 join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = p_type and v.configuration = p_configuration) then
    raise exception 'Esta configuração não existe na matriz vigente do tipo.' using errcode = 'P0001'; end if;
  insert into public.composition_rules (project_id, tower_type_id, source_field, source_value, configuration, multiplier, origin, approved_by, approved_at)
  values (v_project, p_type, p_field, case when p_field = 'always' then null else p_value end, p_configuration, p_multiplier, 'manual', auth.uid(), now())
  on conflict (tower_type_id, source_field, source_value, configuration) do update set multiplier = excluded.multiplier, origin = 'manual', approved_by = auth.uid(), approved_at = now();
  return private.recalc(v_project);
end $$;

create function public.delete_rule(p_rule uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.composition_rules where id = p_rule;
  if v_project is null then raise exception 'Regra não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  delete from public.composition_rules where id = p_rule;
  return private.recalc(v_project);
end $$;

-- ================================================================ motor
-- Recalcula o projeto inteiro, mas só substitui a composição das torres cujo resultado mudou.
create function private.recalc(p_project uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_changed integer; v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('recalc' || p_project::text));
  drop table if exists pg_temp._need; drop table if exists pg_temp._line; drop table if exists pg_temp._res;
  create temp table _need on commit drop as
  select tr.id trid, tt.id type_id, tt.code, tt.family, (tt.composition_params->>'mast_base_m')::numeric base_m, mr.id rev, f.field, f.val, f.place, f.name
    from public.tower_revisions tr join public.engineering_revisions er on er.id = tr.revision_id and er.status = 'effective' and er.project_id = p_project
    left join public.tower_types tt on tt.id = tr.tower_type_id
    left join public.packaging_matrices pm on pm.tower_type_id = tt.id
    left join public.packaging_matrix_revisions mr on mr.matrix_id = pm.id and mr.status = 'effective'
    cross join lateral (values ('always', null::numeric, 'body', 'Conjunto básico'), ('extension_m', tr.extension_m, 'body', 'Extensão'),
      ('leg_a_m', tr.leg_a_m, 'leg_a', 'Perna A'), ('leg_b_m', tr.leg_b_m, 'leg_b', 'Perna B'), ('leg_c_m', tr.leg_c_m, 'leg_c', 'Perna C'), ('leg_d_m', tr.leg_d_m, 'leg_d', 'Perna D'),
      ('mast_e_m', tr.mast_e_m, 'mast_e', 'Mastro E'), ('mast_f_m', tr.mast_f_m, 'mast_f', 'Mastro F')) f(field, val, place, name)
   where tr.change_kind <> 'removed' and (f.field = 'always' or (tt.family = 'guyed') = (f.field like 'mast%'));
  create temp table _line on commit drop as
  select n.trid, n.field, n.place, v.id volume_id, r.multiplier q, v.weight_kg w, r.approved_at is not null ok
    from pg_temp._need n join public.composition_rules r on r.tower_type_id = n.type_id and r.source_field = n.field and r.source_value is not distinct from n.val
    join public.packaging_volumes v on v.matrix_revision_id = n.rev and v.configuration = r.configuration
   where n.field = 'always' or n.val is not null;
  create index on pg_temp._line (trid, field);
  analyze pg_temp._need; analyze pg_temp._line;
  create temp table _res on commit drop as
  select n.trid, (array_agg(n.rev))[1] rev, coalesce(jsonb_agg(distinct x.reason) filter (where x.reason is not null), '[]') reasons
    from pg_temp._need n left join lateral (select bool_and(l.ok) ok from pg_temp._line l where l.trid = n.trid and l.field = n.field) l on true
    cross join lateral (select case
      when n.type_id is null then 'Tipo de torre não informado na lista de construção.'
      when n.rev is null then 'Falta a matriz de embalagem do tipo ' || n.code || '.'
      when n.field <> 'always' and n.val is null then n.name || ' não informada na lista de construção.'
      when n.field = 'extension_m' and n.val = 0 then null
      when n.field like 'mast%' and n.base_m is null then 'Informe a altura do mastro sem extensão do tipo ' || n.code || '.'
      when n.field like 'mast%' and n.val = n.base_m then null
      when l.ok is null then case when n.field = 'always' then 'A matriz ' || n.code || ' não tem conjunto básico associado.'
        else n.name || ' de ' || replace(trim_scale(n.val)::text, '.', ',') || ' m sem volume correspondente na matriz ' || n.code || '.' end
      when not l.ok then 'As regras de composição do tipo ' || n.code || ' aguardam aprovação.' end reason) x
   group by n.trid;
  alter table pg_temp._res add sig text;
  update pg_temp._res r set sig = md5(coalesce(r.rev::text,'') || r.reasons::text || coalesce((select string_agg(l.volume_id::text || l.place || l.q, ',' order by l.volume_id, l.place) from pg_temp._line l where l.trid = r.trid),''));

  create index on pg_temp._res (trid); analyze pg_temp._res;
  update public.tower_compositions c set status = 'superseded' where c.project_id = p_project and c.status <> 'superseded'
     and not exists (select 1 from pg_temp._res r where r.trid = c.tower_revision_id and r.sig = c.signature);
  with ins as (
    insert into public.tower_compositions (project_id, tower_revision_id, matrix_revision_id, status, blocked_reasons, expected_weight_kg, signature)
    select p_project, r.trid, r.rev, case when r.reasons = '[]' then 'calculated' else 'blocked' end, r.reasons,
           case when r.reasons = '[]' then (select sum(l.q * l.w) from pg_temp._line l where l.trid = r.trid) end, r.sig
      from pg_temp._res r where not exists (select 1 from public.tower_compositions c where c.tower_revision_id = r.trid and c.status <> 'superseded')
    returning id, tower_revision_id, status),
  vol as (
    insert into public.tower_composition_volumes (project_id, composition_id, packaging_volume_id, placement, quantity)
    select p_project, i.id, l.volume_id, l.place, sum(l.q) from ins i join pg_temp._line l on l.trid = i.tower_revision_id where i.status = 'calculated' group by 2, 3, 4 returning 1)
  select count(*) into v_changed from ins;
  select jsonb_build_object('recalculated', v_changed, 'calculated', count(*) filter (where status = 'calculated'), 'blocked', count(*) filter (where status = 'blocked')) into v
    from public.tower_compositions where project_id = p_project and status <> 'superseded';
  drop table pg_temp._need; drop table pg_temp._line; drop table pg_temp._res;
  return v;
end $$;

-- ================================================================ consultas (um único JSON: sem limite de linhas da API)
create function public.engineering_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then jsonb_build_object(
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'lot_id', e.lot_id, 'document', e.document_code, 'revision', e.revision_code, 'sequence', e.sequence, 'status', e.status, 'summary', e.summary,
        'at', e.confirmed_at, 'by', u.full_name, 'file', d.file_name, 'path', d.storage_path) order by e.lot_id, e.sequence desc)
      from public.engineering_revisions e join public.documents d on d.id = e.document_id left join public.users_profiles u on u.id = e.confirmed_by where e.project_id = p_project), '[]'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'family', t.family, 'mast_base', t.composition_params->'mast_base_m', 'towers', coalesce(c.n,0), 'calculated', coalesce(c.ok,0), 'weight', c.w,
        'configurations', (select jsonb_agg(z) from (select v.configuration, o.label "group", o.stage, count(*) volumes, sum(v.weight_kg) weight from public.packaging_volumes v join public.config_options o on o.id = v.category_id
            where v.matrix_revision_id = (select r.id from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = t.id and r.status = 'effective') group by 1,2,3,o.sort_order,v.measure_m order by o.sort_order, v.measure_m) z),
        'matrices', (select jsonb_agg(jsonb_build_object('id', r.id, 'revision', r.revision_code, 'status', r.status, 'summary', r.summary, 'issues', r.issues, 'issued_at', r.issued_at, 'at', r.confirmed_at, 'file', d.file_name, 'path', d.storage_path) order by r.sequence desc)
            from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id join public.documents d on d.id = r.document_id where m.tower_type_id = t.id),
        'rules', (select jsonb_agg(jsonb_build_object('id', r.id, 'field', r.source_field, 'value', r.source_value, 'configuration', r.configuration, 'multiplier', r.multiplier, 'origin', r.origin, 'approved', r.approved_at is not null) order by r.source_field, r.source_value, r.configuration)
            from public.composition_rules r where r.tower_type_id = t.id)) order by t.code)
      from public.tower_types t left join (select tr.tower_type_id, count(*) n, count(*) filter (where c.status = 'calculated') ok, sum(c.expected_weight_kg) w from public.tower_revisions tr
          join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' left join public.tower_compositions c on c.tower_revision_id = tr.id and c.status <> 'superseded'
          where tr.project_id = p_project and tr.change_kind <> 'removed' group by 1) c on c.tower_type_id = t.id where t.project_id = p_project), '[]')) end $$;

create function public.revision_changes(p_revision uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tower', t.number, 'kind', n.change_kind, 'fields', (select jsonb_agg(jsonb_build_object('field', f, 'from', case when f = 'tower_type_id' then to_jsonb(ot.code) else to_jsonb(o)->f end, 'to', case when f = 'tower_type_id' then to_jsonb(nt.code) else to_jsonb(n)->f end)) from unnest(n.changed_fields) f)) order by n.line_order), '[]')
    from public.tower_revisions n join public.towers t on t.id = n.tower_id join public.engineering_revisions e on e.id = n.revision_id
    left join public.engineering_revisions pe on pe.lot_id = e.lot_id and pe.sequence = (select max(sequence) from public.engineering_revisions z where z.lot_id = e.lot_id and z.sequence < e.sequence and z.status <> 'cancelled')
    left join public.tower_revisions o on o.revision_id = pe.id and o.tower_id = n.tower_id left join public.tower_types nt on nt.id = n.tower_type_id left join public.tower_types ot on ot.id = o.tower_type_id
   where n.revision_id = p_revision and n.change_kind <> 'unchanged' and private.can_view(e.project_id) and e.sequence > 1 $$;

create policy lt_files_engineering on storage.objects for insert to authenticated with check (
  bucket_id = 'project-files' and split_part(storage.objects.name, '/', 2) in ('listas','matrizes') and exists (
    select 1 from public.projects p where p.id::text = split_part(storage.objects.name, '/', 1) and private.can(p.id, 'engineering.import')));
-- LT Control · Fase 3: recebimento, pátio, estoque, reservas e expedição. Toda gravação é uma função transacional.

alter table public.volume_labels add column description text not null default '', add column divergence text, add column generated boolean not null default false;
create sequence private.label_seq;
create index on public.volume_labels (project_id, packaging_volume_id);
create index on public.inventory_reservations (tower_id) where released_at is null;

create function private.log_move(l public.volume_labels, p_kind text, p_to uuid default null, p_tower uuid default null, p_shipment uuid default null, p_reason text default '', p_at timestamptz default now()) returns void
language sql security definer set search_path = '' as $$
  insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, from_location_id, to_location_id, tower_id, receipt_id, shipment_id, reason, request_id, occurred_at, created_by)
  values (l.project_id, l.id, p_kind, l.quantity, l.location_id, p_to, p_tower, case when p_kind = 'receipt' then l.receipt_id end, p_shipment, coalesce(p_reason,''), gen_random_uuid(), p_at, auth.uid()) $$;

-- Necessidade vigente por torre e volume, com o que já está reservado para ela.
create function private.tower_needs(p_project uuid) returns table (tower_id uuid, ord integer, volume_id uuid, needed bigint, received bigint, shipped bigint, delivered bigint, weight numeric)
language sql stable security definer set search_path = '' as $$
  with n as (
    select tr.tower_id, min(tr.line_order) ord, cv.packaging_volume_id volume_id, sum(cv.quantity) needed
      from public.tower_compositions c join public.tower_revisions tr on tr.id = c.tower_revision_id join public.tower_composition_volumes cv on cv.composition_id = c.id
     where c.project_id = p_project and c.status = 'calculated' group by 1, 3),
  r as (
    select s.tower_id, l.packaging_volume_id volume_id, count(*) n, count(*) filter (where l.state in ('shipped','delivered')) s, count(*) filter (where l.state = 'delivered') d
      from public.inventory_reservations s join public.volume_labels l on l.id = s.volume_label_id
     where s.project_id = p_project and s.released_at is null and l.divergence is null and l.inner_check <> 'divergent' group by 1, 2)
  select n.tower_id, n.ord, n.volume_id, n.needed, least(n.needed, coalesce(r.n,0)), least(n.needed, coalesce(r.s,0)), least(n.needed, coalesce(r.d,0)), v.weight_kg
    from n join public.packaging_volumes v on v.id = n.volume_id left join r on r.tower_id = n.tower_id and r.volume_id = n.volume_id $$;

create function private.reserve(l public.volume_labels, p_tower uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.inventory_reservations (project_id, volume_label_id, tower_id, reserved_by) values (l.project_id, l.id, p_tower, auth.uid());
  perform private.log_move(l, 'reservation', l.location_id, p_tower);
end $$;

-- ================================================================ recebimento
create function public.register_receipt(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; x jsonb; l public.volume_labels; v_n integer; v_miss bigint; i integer; v_total integer := 0; v_div integer := 0; v_codes text[] := '{}';
  v_vol uuid; v_cat uuid; v_tower uuid; v_loc uuid; v_code text; v_weight numeric;
begin
  perform private.require(v_project, 'receipt.create');
  -- O id nasce na tela: reenviar o mesmo formulário devolve o recebimento já gravado, sem duplicar.
  if exists (select 1 from public.inventory_receipts where id = v_id) then return jsonb_build_object('id', v_id, 'repeated', true); end if;
  if nullif(p->>'received_on','') is null or (p->>'received_on')::date > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Informe a data do recebimento, sem data futura.' using errcode = 'P0001'; end if;
  if jsonb_array_length(coalesce(p->'lines','[]')) = 0 then raise exception 'Inclua pelo menos um volume.' using errcode = 'P0001'; end if;
  insert into public.inventory_receipts (id, project_id, received_on, supplier_id, manufacturer_id, carrier_id, vehicle_plate, invoice_number, purchase_order, status, notes, received_by, confirmed_at)
  values (v_id, v_project, (p->>'received_on')::date, nullif(p->>'supplier_id','')::uuid, nullif(p->>'manufacturer_id','')::uuid, nullif(p->>'carrier_id','')::uuid, upper(coalesce(p->>'plate','')), coalesce(btrim(p->>'invoice'),''),
    coalesce(btrim(p->>'order'),''), 'confirmed', coalesce(p->>'notes',''), auth.uid(), now());
  for x in select * from jsonb_array_elements(p->'lines') loop
    v_vol := nullif(x->>'volume_id','')::uuid; v_cat := nullif(x->>'category_id','')::uuid; v_tower := nullif(x->>'tower_id','')::uuid; v_loc := nullif(x->>'location_id','')::uuid;
    v_code := upper(btrim(coalesce(x->>'label',''))); v_n := coalesce(nullif(x->>'copies','')::integer, 1); v_weight := nullif(x->>'weight','')::numeric;
    if v_n < 1 or v_n > 500 then raise exception 'Quantidade de volumes inválida. Use de 1 a 500 por linha.' using errcode = 'P0001'; end if;
    if v_code <> '' and v_n > 1 then raise exception 'Uma etiqueta identifica um único volume. Para volumes iguais, deixe a etiqueta em branco.' using errcode = 'P0001'; end if;
    if v_code <> '' and exists (select 1 from public.volume_labels where project_id = v_project and upper(btrim(label_code)) = v_code) then raise exception 'A etiqueta % já foi recebida neste projeto.', v_code using errcode = 'P0001'; end if;
    if v_vol is null and v_cat is null and v_code = '' and coalesce(btrim(x->>'description'),'') = '' then raise exception 'Identifique cada linha por etiqueta, volume da matriz ou descrição.' using errcode = 'P0001'; end if;
    if v_vol is not null then select category_id, coalesce(v_weight, weight_kg) into v_cat, v_weight from public.packaging_volumes where id = v_vol and project_id = v_project; if not found then raise exception 'Volume da matriz não encontrado neste projeto.' using errcode = 'P0001'; end if; end if;
    for i in 1..v_n loop
      insert into public.volume_labels (project_id, label_code, generated, receipt_id, packaging_volume_id, category_id, tower_id, quantity, unit, weight_kg, state, location_id, description, divergence)
      values (v_project, case when v_code = '' then 'HUB-' || lpad(nextval('private.label_seq')::text, 6, '0') else v_code end, v_code = '', v_id, v_vol, v_cat, v_tower, coalesce(nullif(x->>'quantity','')::numeric, 1), coalesce(nullif(x->>'unit',''),'VOL'),
        v_weight, case when v_loc is null then 'received' else 'stored' end, v_loc, coalesce(btrim(x->>'description'),''), nullif(btrim(coalesce(x->>'divergence','')),'')) returning * into l;
      insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, to_location_id, receipt_id, request_id, occurred_at, created_by)
      values (v_project, l.id, 'receipt', l.quantity, v_loc, v_id, gen_random_uuid(), now(), auth.uid());
      v_total := v_total + 1; if l.generated then v_codes := v_codes || l.label_code; end if;
      if v_tower is not null and l.divergence is null then
        select needed - received into v_miss from private.tower_needs(v_project) where tower_id = v_tower and volume_id = v_vol;
        if coalesce(v_miss,0) > 0 then perform private.reserve(l, v_tower);
        else update public.volume_labels set divergence = 'A torre de destino não prevê este volume ou já o recebeu.' where id = l.id; l.divergence := 'x'; end if;
      end if;
      if l.divergence is not null then v_div := v_div + 1; end if;
    end loop;
  end loop;
  if v_div > 0 then update public.inventory_receipts set status = 'divergent' where id = v_id; end if;
  return jsonb_build_object('id', v_id, 'volumes', v_total, 'divergent', v_div, 'codes', to_jsonb(v_codes));
end $$;

create function private.lock_label(p_label uuid, p_permission text) returns public.volume_labels language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels;
begin
  select * into l from public.volume_labels where id = p_label for update;
  if l.id is null then raise exception 'Volume não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(l.project_id, p_permission);
  return l;
end $$;

-- Conferência interna: compara o contado com a composição prevista na matriz.
create function public.check_volume(p_label uuid, p_items jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels; v text;
begin
  l := private.lock_label(p_label, 'volume.check');
  if l.packaging_volume_id is null then raise exception 'Associe o volume à matriz antes de conferir as peças.' using errcode = 'P0001'; end if;
  if l.state in ('shipped','delivered','written_off') then raise exception 'Este volume já saiu do pátio.' using errcode = 'P0001'; end if;
  delete from public.volume_label_items where volume_label_id = l.id;
  insert into public.volume_label_items (project_id, volume_label_id, material_id, quantity, checked_by)
  select l.project_id, l.id, (i->>'material_id')::uuid, (i->>'quantity')::numeric, auth.uid() from jsonb_array_elements(p_items) i;
  select case when exists (
    select 1 from (select material_id, sum(quantity) q from public.packaging_volume_items where packaging_volume_id = l.packaging_volume_id group by 1) e
      full join public.volume_label_items c on c.volume_label_id = l.id and c.material_id = e.material_id
     where (c.id is null or c.volume_label_id = l.id) and coalesce(e.q,0) <> coalesce(c.quantity,0)) then 'divergent' else 'matched' end into v;
  update public.volume_labels set inner_check = v, version = version + 1 where id = l.id;
  return v;
end $$;

-- Identifica um volume recebido sem associação ou encerra uma divergência, com justificativa.
create function public.identify_volume(p_label uuid, p_volume uuid, p_category uuid, p_tower uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels;
begin
  l := private.lock_label(p_label, 'receipt.create');
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe a justificativa.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.inventory_reservations where volume_label_id = l.id and released_at is null) then raise exception 'Libere a reserva antes de alterar a identificação.' using errcode = 'P0001'; end if;
  update public.volume_labels set packaging_volume_id = p_volume, category_id = coalesce((select category_id from public.packaging_volumes where id = p_volume), p_category), tower_id = p_tower, divergence = null,
         weight_kg = coalesce(weight_kg, (select weight_kg from public.packaging_volumes where id = p_volume)), inner_check = 'not_checked', version = version + 1 where id = l.id;
  perform private.log_move(l, 'adjustment', l.location_id, p_tower, null, 'Identificação: ' || btrim(p_reason));
end $$;

-- ================================================================ pátio e estoque
create function public.save_locations(p_project uuid, p_items jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare x jsonb; n integer := 0;
begin
  perform private.require(p_project, 'yard.manage');
  for x in select * from jsonb_array_elements(p_items) loop
    if coalesce(btrim(x->>'code'),'') = '' then raise exception 'Informe o código do local.' using errcode = 'P0001'; end if;
    if nullif(x->>'id','') is null then
      insert into public.inventory_locations (project_id, parent_id, kind_id, code, name, pos_x_m, pos_y_m, length_m, width_m)
      values (p_project, nullif(x->>'parent_id','')::uuid, (x->>'kind_id')::uuid, upper(btrim(x->>'code')), coalesce(btrim(x->>'name'),''), nullif(x->>'x','')::numeric, nullif(x->>'y','')::numeric, nullif(x->>'length','')::numeric, nullif(x->>'width','')::numeric);
    else
      if (x->>'is_active') = 'false' and exists (select 1 from public.volume_labels where location_id = (x->>'id')::uuid and state in ('received','stored','picked')) then raise exception 'Há volumes neste local. Transfira antes de desativar.' using errcode = 'P0001'; end if;
      update public.inventory_locations set parent_id = nullif(x->>'parent_id','')::uuid, kind_id = (x->>'kind_id')::uuid, code = upper(btrim(x->>'code')), name = coalesce(btrim(x->>'name'),''), pos_x_m = nullif(x->>'x','')::numeric,
        pos_y_m = nullif(x->>'y','')::numeric, length_m = nullif(x->>'length','')::numeric, width_m = nullif(x->>'width','')::numeric, is_active = coalesce((x->>'is_active')::boolean, true) where id = (x->>'id')::uuid and project_id = p_project and id is distinct from nullif(x->>'parent_id','')::uuid;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.move_volumes(p_labels uuid[], p_to uuid, p_reason text) returns integer language plpgsql security definer set search_path = '' as $$
declare i uuid; l public.volume_labels; n integer := 0;
begin
  foreach i in array (select array_agg(u order by u) from unnest(p_labels) u) loop
    l := private.lock_label(i, 'stock.move');
    if l.state not in ('received','stored','picked') then raise exception 'O volume % não está no pátio.', l.label_code using errcode = 'P0001'; end if;
    if not exists (select 1 from public.inventory_locations where id = p_to and project_id = l.project_id and is_active) then raise exception 'Escolha um local ativo deste projeto.' using errcode = 'P0001'; end if;
    if l.location_id is distinct from p_to then
      perform private.log_move(l, case when l.location_id is null then 'storage' else 'transfer' end, p_to, null, null, p_reason);
      update public.volume_labels set location_id = p_to, state = case when state = 'received' then 'stored' else state end, version = version + 1 where id = i;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create function public.reserve_volumes(p_tower uuid, p_labels uuid[]) returns integer language plpgsql security definer set search_path = '' as $$
declare i uuid; l public.volume_labels; v bigint;
begin
  foreach i in array (select array_agg(u order by u) from unnest(p_labels) u) loop
    l := private.lock_label(i, 'stock.reserve');
    if l.state not in ('received','stored') or l.divergence is not null then raise exception 'O volume % não está disponível.', l.label_code using errcode = 'P0001'; end if;
    if exists (select 1 from public.inventory_reservations where volume_label_id = i and released_at is null) then raise exception 'O volume % já está reservado para uma torre.', l.label_code using errcode = 'P0001'; end if;
    select needed - received into v from private.tower_needs(l.project_id) where tower_id = p_tower and volume_id = l.packaging_volume_id;
    if coalesce(v,0) <= 0 then raise exception 'A torre não precisa do volume %.', l.label_code using errcode = 'P0001'; end if;
    perform private.reserve(l, p_tower);
  end loop;
  return cardinality(p_labels);
end $$;

create function public.release_volumes(p_labels uuid[], p_reason text) returns integer language plpgsql security definer set search_path = '' as $$
declare i uuid; l public.volume_labels; r public.inventory_reservations; n integer := 0;
begin
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe o motivo da liberação.' using errcode = 'P0001'; end if;
  foreach i in array (select array_agg(u order by u) from unnest(p_labels) u) loop
    l := private.lock_label(i, 'stock.reserve');
    select * into r from public.inventory_reservations where volume_label_id = i and released_at is null;
    if r.id is null then continue; end if;
    if l.state in ('shipped','delivered') or exists (select 1 from public.shipment_items where volume_label_id = i and state = 'active') then raise exception 'O volume % está em uma ordem de expedição.', l.label_code using errcode = 'P0001'; end if;
    update public.inventory_reservations set released_at = now(), release_reason = btrim(p_reason) where id = r.id;
    perform private.log_move(l, 'reservation_release', l.location_id, r.tower_id, null, p_reason);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Distribui o estoque livre na ordem informada. Com p_full, só reserva torres que ficam completas.
create function public.allocate_towers(p_project uuid, p_towers uuid[], p_full boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t uuid; r record; lb public.volume_labels; n integer := 0; v_done integer := 0;
begin
  perform private.require(p_project, 'stock.reserve');
  perform pg_advisory_xact_lock(hashtext('allocate' || p_project::text));
  create temp table _miss on commit drop as select tower_id, volume_id, needed - received miss from private.tower_needs(p_project) where tower_id = any (p_towers) and needed > received;
  create temp table _free on commit drop as
    select l.packaging_volume_id volume_id, count(*) free from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
       and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1;
  create index on pg_temp._miss (tower_id);
  create temp table _pick (tower_id uuid, ord integer) on commit drop;
  foreach t in array p_towers loop
    if not exists (select 1 from pg_temp._miss where tower_id = t) then continue; end if;
    if p_full and exists (select 1 from pg_temp._miss m left join pg_temp._free f using (volume_id) where m.tower_id = t and m.miss > coalesce(f.free,0)) then continue; end if;
    n := n + 1; insert into pg_temp._pick values (t, n);
    update pg_temp._free f set free = greatest(0, f.free - m.miss) from pg_temp._miss m where m.tower_id = t and m.volume_id = f.volume_id;
  end loop;
  n := 0;
  for r in
    with d as (select m.tower_id, m.volume_id, row_number() over (partition by m.volume_id order by p.ord, g) rn from pg_temp._miss m join pg_temp._pick p using (tower_id) cross join lateral generate_series(1, m.miss) g),
    s as (select l.id, l.packaging_volume_id volume_id, row_number() over (partition by l.packaging_volume_id order by l.created_at, l.label_code) rn from public.volume_labels l
           where l.project_id = p_project and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null and l.packaging_volume_id is not null
             and not exists (select 1 from public.inventory_reservations z where z.volume_label_id = l.id and z.released_at is null))
    select s.id, d.tower_id from d join s using (volume_id, rn)
  loop
    select * into lb from public.volume_labels where id = r.id for update;
    perform private.reserve(lb, r.tower_id); n := n + 1;
  end loop;
  select count(*) into v_done from pg_temp._pick;
  drop table pg_temp._miss; drop table pg_temp._free; drop table pg_temp._pick;
  return jsonb_build_object('volumes', n, 'towers', v_done);
end $$;

create function public.adjust_volume(p_label uuid, p_action text, p_quantity numeric, p_to uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels; q numeric;
begin
  l := private.lock_label(p_label, 'stock.adjust');
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe a justificativa do ajuste.' using errcode = 'P0001'; end if;
  if p_action = 'write_off' then
    if l.state not in ('received','stored','picked') then raise exception 'Só é possível baixar volume que está no pátio.' using errcode = 'P0001'; end if;
    if exists (select 1 from public.shipment_items where volume_label_id = l.id and state = 'active') then raise exception 'Retire o volume da ordem de expedição antes de baixar.' using errcode = 'P0001'; end if;
    update public.inventory_reservations set released_at = now(), release_reason = 'Baixa: ' || p_reason where volume_label_id = l.id and released_at is null;
    perform private.log_move(l, 'adjustment', null, null, null, 'Baixa: ' || p_reason);
    update public.volume_labels set state = 'written_off', location_id = null, version = version + 1 where id = l.id;
  elsif p_action = 'restore' then
    if l.state <> 'written_off' then raise exception 'Este volume não está baixado.' using errcode = 'P0001'; end if;
    perform private.log_move(l, 'adjustment', p_to, null, null, 'Estorno de baixa: ' || p_reason);
    update public.volume_labels set state = case when p_to is null then 'received' else 'stored' end, location_id = p_to, version = version + 1 where id = l.id;
  elsif p_action = 'quantity' then
    if coalesce(p_quantity,0) <= 0 then raise exception 'Informe a quantidade contada.' using errcode = 'P0001'; end if;
    q := l.quantity; l.quantity := p_quantity;
    perform private.log_move(l, 'adjustment', l.location_id, null, null, 'Quantidade de ' || trim_scale(q) || ' para ' || trim_scale(p_quantity) || ': ' || p_reason);
    update public.volume_labels set quantity = p_quantity, version = version + 1 where id = l.id;
  elsif p_action = 'return' then
    if l.state not in ('shipped','delivered') then raise exception 'Este volume não saiu do pátio.' using errcode = 'P0001'; end if;
    update public.shipment_items set state = 'returned' where volume_label_id = l.id and state = 'active';
    perform private.log_move(l, 'return', p_to, null, null, p_reason);
    update public.volume_labels set state = case when p_to is null then 'received' else 'stored' end, location_id = p_to, version = version + 1 where id = l.id;
  else raise exception 'Ajuste desconhecido.' using errcode = 'P0001'; end if;
end $$;

-- ================================================================ expedição
create function private.stage_id(p_domain text, p_stage text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.config_options where domain = p_domain and stage = p_stage order by is_system desc, is_active desc, sort_order limit 1 $$;

create function public.save_shipment(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; s record; r record; v_add integer := 0;
begin
  perform private.require(v_project, 'shipment.manage');
  perform pg_advisory_xact_lock(hashtext('shipment' || v_project::text));
  select x.*, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = v_id;
  if s.id is null then
    insert into public.shipments (id, project_id, number, status_id, responsible_id)
    values (v_id, v_project, 'OE-' || lpad(((select count(*) from public.shipments where project_id = v_project) + 1)::text, 4, '0'), private.stage_id('shipment_status','preparing'), auth.uid());
  elsif s.stage not in ('preparing','picking','waiting_load','loaded') then raise exception 'A ordem já saiu e não pode ser alterada.' using errcode = 'P0001'; end if;
  update public.shipments set destination = coalesce(btrim(p->>'destination'),''), scheduled_on = nullif(p->>'scheduled_on','')::date, carrier_id = nullif(p->>'carrier_id','')::uuid, vehicle_plate = upper(coalesce(btrim(p->>'plate'),'')),
         driver_name = coalesce(btrim(p->>'driver'),''), notes = coalesce(p->>'notes',''), version = version + 1 where id = v_id and project_id = v_project;
  -- Só entram volumes reservados: é a reserva que define a torre de cada volume.
  for r in select l.id, z.tower_id from public.inventory_reservations z join public.volume_labels l on l.id = z.volume_label_id
            where z.project_id = v_project and z.released_at is null and l.state in ('received','stored','picked') and z.tower_id in (select t::uuid from jsonb_array_elements_text(coalesce(p->'towers','[]')) t)
              and not exists (select 1 from public.shipment_items i where i.volume_label_id = l.id and i.state = 'active') order by l.id for update of l loop
    insert into public.shipment_items (project_id, shipment_id, volume_label_id, tower_id) values (v_project, v_id, r.id, r.tower_id); v_add := v_add + 1;
  end loop;
  if v_add = 0 and not exists (select 1 from public.shipment_items where shipment_id = v_id and state = 'active') then raise exception 'As torres escolhidas não têm volumes reservados no pátio.' using errcode = 'P0001'; end if;
  return v_id;
end $$;

create function public.remove_shipment_items(p_shipment uuid, p_items uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  select x.project_id, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = p_shipment for update of x;
  perform private.require(s.project_id, 'shipment.manage');
  if s.stage not in ('preparing','picking','waiting_load','loaded') then raise exception 'A ordem já saiu e não pode ser alterada.' using errcode = 'P0001'; end if;
  update public.volume_labels set state = case when location_id is null then 'received' else 'stored' end where state = 'picked' and id in (select volume_label_id from public.shipment_items where shipment_id = p_shipment and id = any (p_items) and state = 'active');
  update public.shipment_items set state = 'removed' where shipment_id = p_shipment and id = any (p_items) and state = 'active';
end $$;

create function public.advance_shipment(p_shipment uuid, p_status uuid, p_divergent uuid[], p_notes text) returns void language plpgsql security definer set search_path = '' as $$
declare s record; v_to text; r record; l public.volume_labels; steps text[] := array['preparing','picking','waiting_load','loaded','in_transit','delivered'];
begin
  select x.*, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = p_shipment for update of x;
  if s.id is null then raise exception 'Ordem não encontrada.' using errcode = 'P0001'; end if;
  select stage into v_to from public.config_options where id = p_status and domain = 'shipment_status';
  perform private.require(s.project_id, case when v_to = 'in_transit' then 'shipment.confirm' else 'shipment.manage' end);
  if v_to is null or s.stage in ('delivered','divergent') then raise exception 'Esta ordem já foi encerrada.' using errcode = 'P0001'; end if;
  if v_to in ('delivered','divergent') and s.stage <> 'in_transit' then raise exception 'Confirme a saída antes de registrar a entrega.' using errcode = 'P0001'; end if;
  if s.stage = 'in_transit' and v_to not in ('in_transit','delivered','divergent') then raise exception 'A ordem já saiu do pátio.' using errcode = 'P0001'; end if;
  if v_to = 'in_transit' and s.stage <> 'in_transit' then
    if s.vehicle_plate = '' or s.destination = '' then raise exception 'Informe destino e placa do veículo antes de confirmar a saída.' using errcode = 'P0001'; end if;
    for r in select i.* from public.shipment_items i where i.shipment_id = p_shipment and i.state = 'active' order by i.volume_label_id loop
      select * into l from public.volume_labels where id = r.volume_label_id for update;
      if l.state not in ('received','stored','picked') then raise exception 'O volume % não está mais no pátio.', l.label_code using errcode = 'P0001'; end if;
      perform private.log_move(l, 'shipment', null, r.tower_id, p_shipment);
      update public.volume_labels set state = 'shipped', location_id = null, version = version + 1 where id = l.id;
    end loop;
    if not found then raise exception 'A ordem não tem volumes.' using errcode = 'P0001'; end if;
  elsif v_to = 'picking' and s.stage = 'preparing' then
    for r in select i.* from public.shipment_items i where i.shipment_id = p_shipment and i.state = 'active' order by i.volume_label_id loop
      select * into l from public.volume_labels where id = r.volume_label_id for update;
      if l.state in ('received','stored') then perform private.log_move(l, 'picking', l.location_id, r.tower_id, p_shipment); update public.volume_labels set state = 'picked' where id = l.id; end if;
    end loop;
  elsif v_to in ('delivered','divergent') then
    if v_to = 'divergent' and (cardinality(coalesce(p_divergent,'{}')) = 0 or coalesce(btrim(p_notes),'') = '') then raise exception 'Marque os volumes com divergência e descreva o ocorrido.' using errcode = 'P0001'; end if;
    update public.shipment_items set delivery_check = case when id = any (coalesce(p_divergent,'{}')) then 'divergent' else 'ok' end where shipment_id = p_shipment and state = 'active';
    update public.volume_labels set state = 'delivered', version = version + 1 where id in (select volume_label_id from public.shipment_items where shipment_id = p_shipment and state = 'active' and delivery_check = 'ok');
    update public.volume_labels set divergence = 'Entrega: ' || btrim(p_notes) where id in (select volume_label_id from public.shipment_items where shipment_id = p_shipment and state = 'active' and delivery_check = 'divergent');
  end if;
  update public.shipments set status_id = p_status, shipped_at = case when v_to = 'in_transit' then coalesce(shipped_at, now()) else shipped_at end, delivered_at = case when v_to in ('delivered','divergent') then now() end,
         notes = case when coalesce(btrim(p_notes),'') = '' then notes else concat_ws(E'\n', nullif(notes,''), btrim(p_notes)) end, version = version + 1 where id = p_shipment;
end $$;

-- ================================================================ evidências
create function public.attach_evidence(p_project uuid, p_target text, p_id uuid, p_file jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare d uuid;
begin
  perform private.require(p_project, case p_target when 'receipt' then 'receipt.create' when 'shipment' then 'shipment.manage' when 'assembly' then 'assembly.record' end);
  d := private.add_document(p_project, p_target || '_evidence', p_file);
  insert into public.document_links (project_id, document_id, receipt_id, shipment_id, assembly_record_id)
  values (p_project, d, case when p_target = 'receipt' then p_id end, case when p_target = 'shipment' then p_id end, case when p_target = 'assembly' then p_id end);
end $$;
create policy lt_files_evidence on storage.objects for insert to authenticated with check (
  bucket_id = 'project-files' and split_part(storage.objects.name, '/', 2) = 'evidencias' and exists (select 1 from public.projects p where p.id::text = split_part(storage.objects.name, '/', 1)
    and (private.can(p.id, 'receipt.create') or private.can(p.id, 'shipment.manage') or private.can(p.id, 'assembly.record'))));

-- ================================================================ consultas
create function public.towers_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select tower_id, sum(needed) needed, sum(received) received, sum(shipped) shipped, sum(delivered) delivered, sum(received * weight) wr, sum(shipped * weight) ws from private.tower_needs(p_project) group by 1)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'lot', lo.code, 'type', tt.code, 'family', tt.family, 'height', tr.useful_height_m, 'ext', tr.extension_m,
      'legs', case when tt.family = 'guyed' then null else jsonb_build_array(tr.leg_a_m, tr.leg_b_m, tr.leg_c_m, tr.leg_d_m) end, 'masts', case when tt.family = 'guyed' then jsonb_build_array(tr.mast_e_m, tr.mast_f_m) end,
      'status', c.status, 'reasons', c.blocked_reasons, 'weight', c.expected_weight_kg, 'needed', coalesce(n.needed,0), 'received', coalesce(n.received,0), 'shipped', coalesce(n.shipped,0), 'delivered', coalesce(n.delivered,0),
      'wr', coalesce(n.wr,0), 'ws', coalesce(n.ws,0), 'issues', jsonb_array_length(tr.issues), 'assembly', a.status_id, 'progress', coalesce(a.progress_pct,0), 'released', a.released_at is not null) order by lo.code, tr.line_order), '[]') end
    from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.towers t on t.id = tr.tower_id join public.lots lo on lo.id = t.lot_id
    left join public.tower_types tt on tt.id = tr.tower_type_id left join public.tower_compositions c on c.tower_revision_id = tr.id and c.status <> 'superseded' left join n on n.tower_id = t.id left join public.assembly_records a on a.tower_id = t.id
   where tr.project_id = p_project and tr.change_kind <> 'removed' $$;

create function public.volumes_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select volume_id, sum(needed) needed, count(*) towers from private.tower_needs(p_project) group by 1),
  l as (select l.packaging_volume_id volume_id, count(*) received, count(*) filter (where l.state in ('shipped','delivered')) shipped, count(*) filter (where l.state in ('received','stored','picked')) yard,
      count(*) filter (where l.state in ('received','stored') and r.id is null and l.divergence is null and l.inner_check <> 'divergent') free, count(*) filter (where r.id is not null and l.state in ('received','stored','picked')) reserved
     from public.volume_labels l left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null where l.project_id = p_project and l.packaging_volume_id is not null and l.state <> 'written_off' group by 1)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'type', tt.code, 'group', o.label, 'configuration', v.configuration, 'index', v.volume_index, 'total', v.volume_total, 'label', v.label, 'weight', v.weight_kg, 'pieces', v.pieces,
      'needed', coalesce(n.needed,0), 'towers', coalesce(n.towers,0), 'received', coalesce(l.received,0), 'free', coalesce(l.free,0), 'reserved', coalesce(l.reserved,0), 'shipped', coalesce(l.shipped,0), 'yard', coalesce(l.yard,0))
      order by tt.code, o.sort_order, v.measure_m, v.configuration, v.volume_index), '[]') end
    from public.packaging_volumes v join public.packaging_matrix_revisions r on r.id = v.matrix_revision_id and r.status = 'effective' join public.packaging_matrices m on m.id = r.matrix_id join public.tower_types tt on tt.id = m.tower_type_id
    join public.config_options o on o.id = v.category_id left join n on n.volume_id = v.id left join l on l.volume_id = v.id where v.project_id = p_project $$;

create function public.search_labels(p_project uuid, f jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; q text := '%' || replace(replace(btrim(coalesce(f->>'q','')), '%', ''), '_', '\_') || '%';
begin
  if not private.can_view(p_project) then return null; end if;
  with x as (
    select l.id, l.label_code code, l.generated, l.state, l.inner_check, l.divergence, l.description, l.quantity, l.unit, l.weight_kg weight, l.created_at, pv.id volume_id, pv.label volume, tt.code "type", o.label "group", o.id group_id,
           lc.id location_id, lc.path "location", t.id tower_id, t.number tower, d.number destination, rc.invoice_number invoice, rc.received_on, rc.id receipt_id, si.number shipment
      from public.volume_labels l join public.inventory_receipts rc on rc.id = l.receipt_id left join public.packaging_volumes pv on pv.id = l.packaging_volume_id
      left join public.packaging_matrix_revisions mr on mr.id = pv.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
      left join public.config_options o on o.id = l.category_id left join lateral (select a.id, concat_ws(' / ', b.code, a.code) path from public.inventory_locations a left join public.inventory_locations b on b.id = a.parent_id where a.id = l.location_id) lc on true
      left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null left join public.towers t on t.id = r.tower_id left join public.towers d on d.id = l.tower_id
      left join lateral (select s.number from public.shipment_items i join public.shipments s on s.id = i.shipment_id where i.volume_label_id = l.id and i.state = 'active') si on true
     where l.project_id = p_project
       and (q = '%%' or l.label_code ilike q or pv.label ilike q or l.description ilike q or rc.invoice_number ilike q or t.number ilike replace(q,'%','') or d.number ilike replace(q,'%','')
            or (length(q) > 5 and exists (select 1 from public.packaging_volume_items pi join public.materials mt on mt.id = pi.material_id where pi.packaging_volume_id = pv.id and mt.code ilike q)))
       and (coalesce(f->>'group','') = '' or l.category_id = (f->>'group')::uuid) and (coalesce(f->>'location','') = '' or l.location_id = (f->>'location')::uuid or exists (select 1 from public.inventory_locations a where a.id = l.location_id and a.parent_id = (f->>'location')::uuid))
       and (coalesce(f->>'volume','') = '' or l.packaging_volume_id = (f->>'volume')::uuid) and (coalesce(f->>'receipt','') = '' or l.receipt_id = (f->>'receipt')::uuid) and (coalesce(f->>'tower','') = '' or r.tower_id = (f->>'tower')::uuid)
       and case coalesce(f->>'view','') when 'yard' then l.state in ('received','stored','picked') when 'free' then l.state in ('received','stored') and r.id is null and l.divergence is null when 'reserved' then r.id is not null and l.state in ('received','stored','picked')
             when 'out' then l.state in ('shipped','delivered') when 'no_location' then l.state in ('received','picked') and l.location_id is null when 'unidentified' then l.packaging_volume_id is null and l.category_id is null and l.state <> 'written_off'
             when 'divergent' then (l.divergence is not null or l.inner_check = 'divergent') and l.state <> 'written_off' else true end)
  select jsonb_build_object('total', (select count(*) from x), 'rows', coalesce((select jsonb_agg(to_jsonb(z)) from (select * from x order by created_at desc, code limit 300) z), '[]')) into v;
  return v;
end $$;

create function public.label_sheet(p_label uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('movements', coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'at', m.occurred_at, 'by', u.full_name, 'from', a.code, 'to', b.code, 'tower', t.number, 'shipment', s.number, 'reason', m.reason) order by m.sequence desc)
      from public.inventory_movements m left join public.users_profiles u on u.id = m.created_by left join public.inventory_locations a on a.id = m.from_location_id left join public.inventory_locations b on b.id = m.to_location_id
      left join public.towers t on t.id = m.tower_id left join public.shipments s on s.id = m.shipment_id where m.volume_label_id = l.id), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('material_id', mt.id, 'code', mt.code, 'description', mt.description, 'length', mt.length_mm, 'expected', e.q, 'counted', c.quantity) order by mt.code)
      from (select material_id, sum(quantity) q from public.packaging_volume_items where packaging_volume_id = l.packaging_volume_id group by 1) e join public.materials mt on mt.id = e.material_id
      left join public.volume_label_items c on c.volume_label_id = l.id and c.material_id = e.material_id), '[]'))
    from public.volume_labels l where l.id = p_label and private.can_view(l.project_id) $$;

create function public.receipts_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce((select jsonb_agg(to_jsonb(z)) from (
    select r.id, r.received_on, r.invoice_number invoice, r.purchase_order "order", r.vehicle_plate plate, r.status, r.notes, s.name supplier, c.name carrier, u.full_name "by", r.confirmed_at,
      (select count(*) from public.volume_labels l where l.receipt_id = r.id) volumes, (select sum(l.weight_kg) from public.volume_labels l where l.receipt_id = r.id) weight,
      (select count(*) from public.volume_labels l where l.receipt_id = r.id and l.divergence is not null) divergent,
      (select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id where k.receipt_id = r.id) files
    from public.inventory_receipts r left join public.companies s on s.id = r.supplier_id left join public.companies c on c.id = r.carrier_id left join public.users_profiles u on u.id = r.received_by
    where r.project_id = p_project order by r.received_on desc, r.confirmed_at desc limit 500) z), '[]') end $$;

create function public.shipments_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce((select jsonb_agg(to_jsonb(z)) from (
    select s.id, s.number, s.status_id, s.destination, s.scheduled_on, s.shipped_at, s.delivered_at, s.carrier_id, c.name carrier, s.vehicle_plate plate, s.driver_name driver, s.notes, u.full_name "by",
      coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', l.label_code, 'volume', coalesce(v.label, l.description), 'tower', t.number, 'tower_id', t.id, 'weight', l.weight_kg, 'state', i.state, 'check', i.delivery_check, 'location', lo.code) order by t.number, v.label)
        from public.shipment_items i join public.volume_labels l on l.id = i.volume_label_id join public.towers t on t.id = i.tower_id left join public.packaging_volumes v on v.id = l.packaging_volume_id left join public.inventory_locations lo on lo.id = l.location_id where i.shipment_id = s.id and i.state <> 'removed'), '[]') items,
      (select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id where k.shipment_id = s.id) files
    from public.shipments s left join public.companies c on c.id = s.carrier_id left join public.users_profiles u on u.id = s.responsible_id where s.project_id = p_project order by s.number desc limit 300) z), '[]') end $$;
-- LT Control · Fase 4: liberação e apontamento de montagem, ficha da torre e painel.

alter table public.assembly_records add column release_note text not null default '';

create function private.assembly_row(p_tower uuid) returns public.assembly_records language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; t public.towers;
begin
  select * into t from public.towers where id = p_tower for update;
  if t.id is null then raise exception 'Torre não encontrada.' using errcode = 'P0001'; end if;
  select * into a from public.assembly_records where tower_id = p_tower;
  if a.id is null then insert into public.assembly_records (project_id, tower_id, status_id) values (t.project_id, p_tower, private.stage_id('assembly_status','not_started')) returning * into a; end if;
  return a;
end $$;

create function public.release_tower(p_tower uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; v_need bigint; v_rec bigint;
begin
  a := private.assembly_row(p_tower);
  perform private.require(a.project_id, 'assembly.release');
  if a.released_at is not null then raise exception 'Esta torre já está liberada.' using errcode = 'P0001'; end if;
  select sum(needed), sum(received) into v_need, v_rec from private.tower_needs(a.project_id) where tower_id = p_tower;
  if (v_need is null or v_rec < v_need) and coalesce(btrim(p_note),'') = '' then
    raise exception 'A torre não está com a composição completa. Para liberar assim mesmo, registre a justificativa.' using errcode = 'P0001'; end if;
  update public.assembly_records set released_at = now(), released_by = auth.uid(), release_note = coalesce(btrim(p_note),''), status_id = private.stage_id('assembly_status','released'), version = version + 1 where id = a.id;
  insert into public.assembly_history (project_id, assembly_record_id, status_id, progress_pct, reference_date, notes, recorded_by)
  values (a.project_id, a.id, private.stage_id('assembly_status','released'), a.progress_pct, (now() at time zone 'America/Sao_Paulo')::date, coalesce(nullif(btrim(p_note),''),'Liberada para montagem'), auth.uid());
end $$;

create function public.record_assembly(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; v_stage text; v_status uuid := (p->>'status_id')::uuid; v_pct numeric := coalesce(nullif(p->>'progress','')::numeric, 0); v_start date := nullif(p->>'started_on','')::date; v_end date := nullif(p->>'finished_on','')::date;
  v_ref date := nullif(p->>'reference_date','')::date; v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  a := private.assembly_row((p->>'tower_id')::uuid);
  perform private.require(a.project_id, 'assembly.record');
  if a.version <> coalesce((p->>'version')::integer, 1) then raise exception 'Outra pessoa apontou esta torre enquanto você preenchia. Reabra a ficha.' using errcode = 'P0001'; end if;
  select stage into v_stage from public.config_options where id = v_status and domain = 'assembly_status';
  if v_stage is null then raise exception 'Escolha a situação da montagem.' using errcode = 'P0001'; end if;
  if v_stage = 'released' and a.released_at is null then raise exception 'Use a liberação para montagem para esta situação.' using errcode = 'P0001'; end if;
  if v_stage in ('in_progress','done') and a.released_at is null then raise exception 'Libere a torre para montagem antes de apontar o início.' using errcode = 'P0001'; end if;
  if v_ref is null or greatest(v_ref, v_start, v_end) > v_today then raise exception 'Informe a data do apontamento. Datas futuras não são aceitas.' using errcode = 'P0001'; end if;
  if v_stage in ('in_progress','done') and v_start is null then raise exception 'Informe a data de início da montagem.' using errcode = 'P0001'; end if;
  if v_stage = 'done' and (v_end is null or v_pct <> 100) then raise exception 'Para concluir, informe a data de conclusão e avanço de 100%%.' using errcode = 'P0001'; end if;
  if v_stage <> 'done' and (v_end is not null or v_pct = 100) then raise exception 'Avanço de 100%% e data de conclusão valem apenas para montagem concluída.' using errcode = 'P0001'; end if;
  if v_end < v_start then raise exception 'A conclusão não pode ser anterior ao início.' using errcode = 'P0001'; end if;
  update public.assembly_records set status_id = v_status, progress_pct = v_pct, started_on = v_start, finished_on = v_end, team = coalesce(btrim(p->>'team'),''), notes = coalesce(p->>'notes',''), version = version + 1 where id = a.id;
  insert into public.assembly_history (project_id, assembly_record_id, status_id, progress_pct, reference_date, team, notes, recorded_by)
  values (a.project_id, a.id, v_status, v_pct, v_ref, coalesce(btrim(p->>'team'),''), coalesce(p->>'notes',''), auth.uid());
  return a.id;
end $$;

create function public.tower_sheet(p_tower uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'revision', (select to_jsonb(tr) || jsonb_build_object('revision', e.revision_code) from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' where tr.tower_id = t.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('revision', e.revision_code, 'kind', tr.change_kind, 'fields', tr.changed_fields, 'at', e.confirmed_at) order by e.sequence desc) from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id where tr.tower_id = t.id), '[]'),
    'volumes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'configuration', v.configuration, 'index', v.volume_index, 'total', v.volume_total, 'group', o.label, 'pieces', v.pieces, 'weight', n.weight, 'needed', n.needed, 'received', n.received, 'shipped', n.shipped,
        'free', (select count(*) from public.volume_labels l where l.packaging_volume_id = v.id and l.state in ('received','stored') and l.divergence is null and l.tower_id is null and not exists (select 1 from public.inventory_reservations r where r.volume_label_id = l.id and r.released_at is null)))
        order by o.sort_order, v.measure_m, v.configuration, v.volume_index) from private.tower_needs(t.project_id) n join public.packaging_volumes v on v.id = n.volume_id join public.config_options o on o.id = v.category_id where n.tower_id = t.id), '[]'),
    'assembly', (select to_jsonb(a) || jsonb_build_object('released_by_name', u.full_name) from public.assembly_records a left join public.users_profiles u on u.id = a.released_by where a.tower_id = t.id),
    'records', coalesce((select jsonb_agg(jsonb_build_object('status_id', h.status_id, 'progress', h.progress_pct, 'date', h.reference_date, 'team', h.team, 'notes', h.notes, 'by', u.full_name, 'at', h.recorded_at) order by h.id desc)
        from public.assembly_history h join public.assembly_records a on a.id = h.assembly_record_id left join public.users_profiles u on u.id = h.recorded_by where a.tower_id = t.id), '[]'),
    'files', coalesce((select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id join public.assembly_records a on a.id = k.assembly_record_id where a.tower_id = t.id), '[]'))
    from public.towers t where t.id = p_tower and private.can_view(t.project_id) $$;

create function public.volume_items(p_volume uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'description', m.description, 'length', m.length_mm, 'quantity', i.quantity, 'weight', i.total_weight_kg) order by i.source_line, m.code), '[]')
    from public.packaging_volume_items i join public.materials m on m.id = i.material_id where i.packaging_volume_id = p_volume and private.can_view(i.project_id) $$;

create function public.project_alerts(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then jsonb_build_object(
    'unidentified', (select count(*) from public.volume_labels where project_id = p_project and packaging_volume_id is null and category_id is null and state <> 'written_off'),
    'divergent', (select count(*) from public.volume_labels where project_id = p_project and (divergence is not null or inner_check = 'divergent') and state <> 'written_off'),
    'no_location', (select count(*) from public.volume_labels where project_id = p_project and location_id is null and state in ('received','picked')),
    'pending_matrices', (select count(*) from public.packaging_matrix_revisions where project_id = p_project and status = 'review'),
    'pending_rules', (select count(distinct tower_type_id) from public.composition_rules where project_id = p_project and approved_at is null),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'volumes', n, 'weight', w) order by m) from (select to_char(r.received_on,'YYYY-MM') m, count(*) n, sum(l.weight_kg) w from public.inventory_receipts r join public.volume_labels l on l.receipt_id = r.id where r.project_id = p_project and l.state <> 'written_off' group by 1) z), '[]'),
    'assembly', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'towers', n) order by m) from (select to_char(finished_on,'YYYY-MM') m, count(*) n from public.assembly_records where project_id = p_project and finished_on is not null group by 1) z), '[]')) end $$;

-- ================================================================ privilégios: nada fica aberto por padrão
revoke all on all functions in schema public from public, anon;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active(), private.is_admin(), private.can_view(uuid), private.can(uuid, text) to authenticated;
grant execute on all functions in schema public to authenticated;
-- O Supabase recusa UPDATE sem WHERE nas chamadas da API (extensão safeupdate). Só o filtro do UPDATE em _res mudou.
create or replace function private.recalc(p_project uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_changed integer; v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('recalc' || p_project::text));
  drop table if exists pg_temp._need; drop table if exists pg_temp._line; drop table if exists pg_temp._res;
  create temp table _need on commit drop as
  select tr.id trid, tt.id type_id, tt.code, tt.family, (tt.composition_params->>'mast_base_m')::numeric base_m, mr.id rev, f.field, f.val, f.place, f.name
    from public.tower_revisions tr join public.engineering_revisions er on er.id = tr.revision_id and er.status = 'effective' and er.project_id = p_project
    left join public.tower_types tt on tt.id = tr.tower_type_id
    left join public.packaging_matrices pm on pm.tower_type_id = tt.id
    left join public.packaging_matrix_revisions mr on mr.matrix_id = pm.id and mr.status = 'effective'
    cross join lateral (values ('always', null::numeric, 'body', 'Conjunto básico'), ('extension_m', tr.extension_m, 'body', 'Extensão'),
      ('leg_a_m', tr.leg_a_m, 'leg_a', 'Perna A'), ('leg_b_m', tr.leg_b_m, 'leg_b', 'Perna B'), ('leg_c_m', tr.leg_c_m, 'leg_c', 'Perna C'), ('leg_d_m', tr.leg_d_m, 'leg_d', 'Perna D'),
      ('mast_e_m', tr.mast_e_m, 'mast_e', 'Mastro E'), ('mast_f_m', tr.mast_f_m, 'mast_f', 'Mastro F')) f(field, val, place, name)
   where tr.change_kind <> 'removed' and (f.field = 'always' or (tt.family = 'guyed') = (f.field like 'mast%'));
  create temp table _line on commit drop as
  select n.trid, n.field, n.place, v.id volume_id, r.multiplier q, v.weight_kg w, r.approved_at is not null ok
    from pg_temp._need n join public.composition_rules r on r.tower_type_id = n.type_id and r.source_field = n.field and r.source_value is not distinct from n.val
    join public.packaging_volumes v on v.matrix_revision_id = n.rev and v.configuration = r.configuration
   where n.field = 'always' or n.val is not null;
  create index on pg_temp._line (trid, field);
  analyze pg_temp._need; analyze pg_temp._line;
  create temp table _res on commit drop as
  select n.trid, (array_agg(n.rev))[1] rev, coalesce(jsonb_agg(distinct x.reason) filter (where x.reason is not null), '[]') reasons
    from pg_temp._need n left join lateral (select bool_and(l.ok) ok from pg_temp._line l where l.trid = n.trid and l.field = n.field) l on true
    cross join lateral (select case
      when n.type_id is null then 'Tipo de torre não informado na lista de construção.'
      when n.rev is null then 'Falta a matriz de embalagem do tipo ' || n.code || '.'
      when n.field <> 'always' and n.val is null then n.name || ' não informada na lista de construção.'
      when n.field = 'extension_m' and n.val = 0 then null
      when n.field like 'mast%' and n.base_m is null then 'Informe a altura do mastro sem extensão do tipo ' || n.code || '.'
      when n.field like 'mast%' and n.val = n.base_m then null
      when l.ok is null then case when n.field = 'always' then 'A matriz ' || n.code || ' não tem conjunto básico associado.'
        else n.name || ' de ' || replace(trim_scale(n.val)::text, '.', ',') || ' m sem volume correspondente na matriz ' || n.code || '.' end
      when not l.ok then 'As regras de composição do tipo ' || n.code || ' aguardam aprovação.' end reason) x
   group by n.trid;
  alter table pg_temp._res add sig text;
  update pg_temp._res r set sig = md5(coalesce(r.rev::text,'') || r.reasons::text || coalesce((select string_agg(l.volume_id::text || l.place || l.q, ',' order by l.volume_id, l.place) from pg_temp._line l where l.trid = r.trid),'')) where r.trid is not null;

  create index on pg_temp._res (trid); analyze pg_temp._res;
  update public.tower_compositions c set status = 'superseded' where c.project_id = p_project and c.status <> 'superseded'
     and not exists (select 1 from pg_temp._res r where r.trid = c.tower_revision_id and r.sig = c.signature);
  with ins as (
    insert into public.tower_compositions (project_id, tower_revision_id, matrix_revision_id, status, blocked_reasons, expected_weight_kg, signature)
    select p_project, r.trid, r.rev, case when r.reasons = '[]' then 'calculated' else 'blocked' end, r.reasons,
           case when r.reasons = '[]' then (select sum(l.q * l.w) from pg_temp._line l where l.trid = r.trid) end, r.sig
      from pg_temp._res r where not exists (select 1 from public.tower_compositions c where c.tower_revision_id = r.trid and c.status <> 'superseded')
    returning id, tower_revision_id, status),
  vol as (
    insert into public.tower_composition_volumes (project_id, composition_id, packaging_volume_id, placement, quantity)
    select p_project, i.id, l.volume_id, l.place, sum(l.q) from ins i join pg_temp._line l on l.trid = i.tower_revision_id where i.status = 'calculated' group by 2, 3, 4 returning 1)
  select count(*) into v_changed from ins;
  select jsonb_build_object('recalculated', v_changed, 'calculated', count(*) filter (where status = 'calculated'), 'blocked', count(*) filter (where status = 'blocked')) into v
    from public.tower_compositions where project_id = p_project and status <> 'superseded';
  drop table pg_temp._need; drop table pg_temp._line; drop table pg_temp._res;
  return v;
end $$;
-- LT Control · Fases 5 e 6: consultas do ambiente 3D/4D e dos relatórios. Só leitura: nenhuma tabela muda.

-- Coordenadas exatamente como estão na lista vigente. A conversão é feita na tela e só com o datum confirmado.
create function public.line_geometry(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', tr.tower_id, 'x', tr.utm_x, 'y', tr.utm_y, 'z', tr.ground_elevation_m, 'total', tr.height_m) order by lo.code, tr.line_order), '[]') end
    from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.towers t on t.id = tr.tower_id join public.lots lo on lo.id = t.lot_id
   where tr.project_id = p_project and tr.change_kind <> 'removed' $$;

-- Linha do tempo 4D: cada passo vem de um registro real (reserva, saída, entrega, devolução, apontamento). Nada é estimado.
create function public.timeline(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select s.tower_id, s.reserved_at, s.released_at from public.inventory_reservations s join public.volume_labels l on l.id = s.volume_label_id
     where s.project_id = p_project and l.divergence is null and l.inner_check <> 'divergent' and l.packaging_volume_id is not null),
  i as (
    select i.tower_id, s.shipped_at, case when i.delivery_check = 'ok' then s.delivered_at end delivered_at,
           case when i.state = 'returned' then (select min(m.occurred_at) from public.inventory_movements m where m.volume_label_id = i.volume_label_id and m.kind = 'return' and m.occurred_at >= s.shipped_at) end returned_at
      from public.shipment_items i join public.shipments s on s.id = i.shipment_id join public.volume_labels l on l.id = i.volume_label_id
     where i.project_id = p_project and i.state <> 'removed' and s.shipped_at is not null and l.divergence is null and l.inner_check <> 'divergent'),
  e as (
    select tower_id, reserved_at at, 1 h, 0 s, 0 d from r union all select tower_id, released_at, -1, 0, 0 from r where released_at is not null
    union all select tower_id, shipped_at, 0, 1, 0 from i union all select tower_id, delivered_at, 0, 0, 1 from i where delivered_at is not null
    union all select tower_id, returned_at, 0, -1, case when delivered_at is null then 0 else -1 end from i where returned_at is not null),
  g as (select (at at time zone 'America/Sao_Paulo')::date dia, tower_id, sum(h) h, sum(s) s, sum(d) d from e group by 1, 2 having sum(h) <> 0 or sum(s) <> 0 or sum(d) <> 0)
  select case when private.can_view(p_project) then jsonb_build_object(
    'material', coalesce((select jsonb_agg(jsonb_build_array(dia, tower_id, h, s, d) order by dia) from g), '[]'),
    'assembly', coalesce((select jsonb_agg(jsonb_build_array(h.reference_date, a.tower_id, h.status_id, h.progress_pct) order by h.reference_date, h.id) from public.assembly_history h join public.assembly_records a on a.id = h.assembly_record_id where h.project_id = p_project), '[]'),
    'receipts', coalesce((select jsonb_agg(jsonb_build_array(dia, n, w) order by dia) from (select rc.received_on dia, count(*) n, coalesce(sum(l.weight_kg),0) w from public.inventory_receipts rc join public.volume_labels l on l.receipt_id = rc.id where rc.project_id = p_project and l.state <> 'written_off' group by 1) z), '[]')) end $$;

-- Todos os volumes físicos, com o comprimento da maior peça. A matriz não informa as dimensões da embalagem.
create function public.labels_report(p_project uuid, p_yard boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'code', l.label_code, 'state', l.state, 'volume', pv.label, 'description', l.description, 'type', tt.code, 'group', o.label, 'quantity', l.quantity, 'unit', l.unit, 'weight', l.weight_kg,
      'divergence', l.divergence, 'inner_check', l.inner_check, 'location_id', l.location_id, 'location', (select concat_ws(' / ', b.code, a.code) from public.inventory_locations a left join public.inventory_locations b on b.id = a.parent_id where a.id = l.location_id),
      'tower', t.number, 'received_on', rc.received_on, 'invoice', rc.invoice_number, 'order', rc.purchase_order, 'supplier', c.name, 'length', mx.len) order by rc.received_on, l.label_code), '[]') end
    from public.volume_labels l join public.inventory_receipts rc on rc.id = l.receipt_id left join public.companies c on c.id = rc.supplier_id
    left join public.packaging_volumes pv on pv.id = l.packaging_volume_id left join public.packaging_matrix_revisions mr on mr.id = pv.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
    left join public.config_options o on o.id = l.category_id left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null left join public.towers t on t.id = r.tower_id
    left join (select pi.packaging_volume_id, max(mt.length_mm) len from public.packaging_volume_items pi join public.materials mt on mt.id = pi.material_id where pi.project_id = p_project group by 1) mx on mx.packaging_volume_id = pv.id
   where l.project_id = p_project and (not p_yard or l.state in ('received','stored','picked')) $$;

create function public.movements_report(p_project uuid, p_from date, p_to date) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.occurred_at, 'kind', m.kind, 'code', l.label_code, 'volume', coalesce(pv.label, l.description), 'quantity', m.quantity, 'unit', l.unit,
      'from', a.code, 'to', b.code, 'tower', t.number, 'shipment', s.number, 'reason', m.reason, 'by', u.full_name) order by m.sequence), '[]') end
    from public.inventory_movements m join public.volume_labels l on l.id = m.volume_label_id left join public.packaging_volumes pv on pv.id = l.packaging_volume_id left join public.inventory_locations a on a.id = m.from_location_id
    left join public.inventory_locations b on b.id = m.to_location_id left join public.towers t on t.id = m.tower_id left join public.shipments s on s.id = m.shipment_id left join public.users_profiles u on u.id = m.created_by
   where m.project_id = p_project and (m.occurred_at at time zone 'America/Sao_Paulo')::date between coalesce(p_from, '-infinity') and coalesce(p_to, 'infinity') $$;

-- Peças que faltam: volumes ainda não recebidos no projeto e diferenças apuradas nas conferências internas.
create function public.missing_items(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select volume_id, sum(needed) needed from private.tower_needs(p_project) group by 1),
  l as (select packaging_volume_id volume_id, count(*) got from public.volume_labels where project_id = p_project and packaging_volume_id is not null and state <> 'written_off' group by 1),
  x as (
    select pi.material_id, pi.quantity * (n.needed - coalesce(l.got,0)) pending, 0::numeric short, pi.packaging_volume_id volume_id from n left join l using (volume_id) join public.packaging_volume_items pi on pi.packaging_volume_id = n.volume_id where n.needed > coalesce(l.got,0)
    union all
    select li.material_id, 0, pi.quantity - li.quantity, vl.packaging_volume_id from public.volume_labels vl join public.volume_label_items li on li.volume_label_id = vl.id join public.packaging_volume_items pi on pi.packaging_volume_id = vl.packaging_volume_id and pi.material_id = li.material_id
     where vl.project_id = p_project and vl.state <> 'written_off' and li.quantity < pi.quantity)
  select case when private.can_view(p_project) then coalesce((select jsonb_agg(to_jsonb(z) order by z."type", z.code) from (
    select mt.id::text || coalesce(tt.id::text,'') id, tt.code "type", mt.code, mt.description, mt.length_mm length, sum(x.pending) pending, sum(x.short) short, sum(x.pending + x.short) * mt.unit_weight_kg weight
      from x join public.materials mt on mt.id = x.material_id join public.packaging_volumes pv on pv.id = x.volume_id join public.packaging_matrix_revisions mr on mr.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = mr.matrix_id join public.tower_types tt on tt.id = m.tower_type_id
     group by mt.id, tt.id) z), '[]') end $$;

create function public.assembly_report(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', h.id::text, 'tower', t.number, 'date', h.reference_date, 'status_id', h.status_id, 'progress', h.progress_pct, 'team', h.team, 'notes', h.notes, 'by', u.full_name, 'at', h.recorded_at) order by h.reference_date, h.id), '[]') end
    from public.assembly_history h join public.assembly_records a on a.id = h.assembly_record_id join public.towers t on t.id = a.tower_id left join public.users_profiles u on u.id = h.recorded_by where h.project_id = p_project $$;

revoke all on function public.line_geometry(uuid), public.timeline(uuid), public.labels_report(uuid, boolean), public.movements_report(uuid, date, date), public.missing_items(uuid), public.assembly_report(uuid) from public, anon;
grant execute on function public.line_geometry(uuid), public.timeline(uuid), public.labels_report(uuid, boolean), public.movements_report(uuid, date, date), public.missing_items(uuid), public.assembly_report(uuid) to authenticated;
-- LT Control · Lançamentos por categoria (cabos, isoladores, fixadores, ferragem e stubs), saída com quantidade parcial e modelo do romaneio.

alter table public.volume_labels
  add column kind text check (kind in ('steel','cable','insulator','fastener','stub','other')),
  add column line_id uuid,                 -- linha do lançamento que deu origem ao volume
  add column line_key text,                -- identifica a linha da planilha importada: reimportar não duplica
  add column split_from uuid references public.volume_labels(id),  -- parte retirada de um lote para uma saída
  add column romaneio text not null default '',
  add column unit_weight_kg numeric(16,6) check (unit_weight_kg >= 0),
  add column info jsonb not null default '{}';
create index on public.volume_labels (project_id, kind);
create index on public.volume_labels (line_id);
create index on public.volume_labels (project_id, line_key) where line_key is not null;
alter table public.shipment_items alter column tower_id drop not null, add column info jsonb not null default '{}', add column created_at timestamptz not null default clock_timestamp();
alter table public.shipments add column request jsonb not null default '{}';

-- Item de estoque sem matriz: mesmo material, tipo e unidade somam o saldo. Cada bobina de cabo é um item.
create function private.item_key(l public.volume_labels) returns text language sql immutable set search_path = '' as $$
  select md5(concat_ws('|', l.kind, upper(l.description), upper(coalesce(l.info->>'code','')), upper(coalesce(l.info->>'type','')), upper(l.unit), case when l.kind = 'cable' then coalesce(l.split_from, l.id)::text end)) $$;

-- Volumes recebidos por etiqueta não têm linha própria: os iguais da mesma nota formam um lançamento.
create function private.entry_id(l public.volume_labels) returns uuid language sql immutable set search_path = '' as $$
  select coalesce(l.line_id, case when l.packaging_volume_id is not null then md5(l.receipt_id::text || l.packaging_volume_id::text)::uuid else l.id end) $$;

create table public.item_codes (
  project_id uuid not null references public.projects(id), item text not null, sap text not null check (btrim(sap) <> ''), primary key (project_id, item));
create table public.stub_items (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id), tower_type text not null check (btrim(tower_type) <> ''), position text not null check (btrim(position) <> ''),
  main boolean not null default false, per_stub integer not null check (per_stub > 0), stubs_per_tower integer not null check (stubs_per_tower > 0), site text not null default '', sort_order integer not null default 0, unique (project_id, tower_type, position));
create table public.project_templates (project_id uuid primary key references public.projects(id), data jsonb not null default '{}');
alter table public.item_codes enable row level security; alter table public.stub_items enable row level security; alter table public.project_templates enable row level security;
create policy item_codes_read on public.item_codes for select to authenticated using (private.can_view(project_id));
create policy stub_items_read on public.stub_items for select to authenticated using (private.can_view(project_id));
create policy templates_read on public.project_templates for select to authenticated using (private.can_view(project_id));
revoke all on public.item_codes, public.stub_items, public.project_templates from public, anon, authenticated;
grant select on public.item_codes, public.stub_items, public.project_templates to authenticated;

-- ================================================================ lançamento
create function private.supplier(p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if coalesce(btrim(p_name),'') = '' then return null; end if;
  select id into v from public.companies where upper(btrim(name)) = upper(btrim(p_name)) order by is_active desc limit 1;
  if v is null then insert into public.companies (name, kinds) values (btrim(p_name), '{supplier}') returning id into v; end if;
  return v;
end $$;

-- Grava uma NF com linhas de uma categoria. Ferragem com volume da matriz vira um volume físico por unidade; o restante entra como lote com quantidade.
create function public.register_entries(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; v_kind text := p->>'kind'; v_on date := nullif(p->>'received_on','')::date; v_sup uuid; v_rec uuid; x jsonb; v_line uuid; v_vol public.packaging_volumes; v_cat uuid; v_qty numeric; v_unit numeric; v_total numeric;
  v_code text; v_n integer; v_lines integer := 0; v_labels integer := 0; v_skip integer := 0; v_at timestamptz; v_info jsonb; v_loc uuid;
begin
  perform private.require(v_project, 'receipt.create');
  if v_kind is null or v_kind not in ('steel','cable','insulator','fastener','stub') then raise exception 'Escolha a categoria do lançamento.' using errcode = 'P0001'; end if;
  if v_on is null or v_on > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Informe a data do recebimento, sem data futura.' using errcode = 'P0001'; end if;
  if jsonb_array_length(coalesce(p->'lines','[]')) = 0 then raise exception 'Inclua pelo menos uma linha.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('entries' || v_project::text));
  if exists (select 1 from public.volume_labels where line_id = v_id or receipt_id = v_id) then return jsonb_build_object('id', v_id, 'repeated', true, 'lines', 0, 'labels', 0, 'skipped', 0); end if;
  v_sup := private.supplier(p->>'supplier'); v_at := (v_on + time '12:00') at time zone 'America/Sao_Paulo';
  -- A mesma NF pode chegar em várias linhas, categorias ou importações: continua sendo um recebimento só.
  select id into v_rec from public.inventory_receipts where project_id = v_project and received_on = v_on and invoice_number = coalesce(btrim(p->>'invoice'),'') and btrim(invoice_number) <> '' and supplier_id is not distinct from v_sup and status <> 'draft' order by confirmed_at limit 1;
  if v_rec is null then
    v_rec := v_id; insert into public.inventory_receipts (id, project_id, received_on, supplier_id, invoice_number, status, notes, received_by, confirmed_at) values (v_rec, v_project, v_on, v_sup, coalesce(btrim(p->>'invoice'),''), 'confirmed', coalesce(p->>'notes',''), auth.uid(), now());
  end if;
  for x in select * from jsonb_array_elements(p->'lines') loop
    if nullif(x->>'line_key','') is not null and exists (select 1 from public.volume_labels where project_id = v_project and line_key = x->>'line_key') then v_skip := v_skip + 1; continue; end if;
    v_line := gen_random_uuid(); v_vol := null; v_qty := nullif(x->>'quantity','')::numeric; v_unit := nullif(x->>'unit_weight','')::numeric; v_total := nullif(x->>'weight','')::numeric; v_loc := nullif(x->>'location_id','')::uuid;
    if coalesce(v_qty,0) <= 0 then raise exception 'Informe a quantidade de cada linha.' using errcode = 'P0001'; end if;
    if v_loc is not null and not exists (select 1 from public.inventory_locations where id = v_loc and project_id = v_project) then raise exception 'Local não encontrado neste projeto.' using errcode = 'P0001'; end if;
    v_info := jsonb_strip_nulls(jsonb_build_object('code', nullif(btrim(x->>'code'),''), 'type', nullif(btrim(x->>'type'),''), 'category', nullif(btrim(x->>'category'),''), 'reel', nullif(btrim(x->>'reel'),''), 'reel_type', nullif(btrim(x->>'reel_type'),''), 'position', nullif(btrim(x->>'position'),''), 'site', nullif(btrim(x->>'site'),'')));
    if v_kind = 'steel' and nullif(x->>'volume_id','') is not null then
      select * into v_vol from public.packaging_volumes where id = (x->>'volume_id')::uuid and project_id = v_project;
      if v_vol.id is null then raise exception 'Volume da matriz não encontrado neste projeto.' using errcode = 'P0001'; end if;
      if v_qty <> trunc(v_qty) or v_qty > 2000 then raise exception 'A quantidade de volumes deve ser um número inteiro, até 2.000 por linha.' using errcode = 'P0001'; end if;
      v_unit := coalesce(v_unit, v_total / v_qty, v_vol.weight_kg);
      with n as (
        insert into public.volume_labels (project_id, label_code, generated, receipt_id, packaging_volume_id, category_id, quantity, unit, weight_kg, unit_weight_kg, state, location_id, kind, line_id, line_key, romaneio, info)
        select v_project, 'HUB-' || lpad(nextval('private.label_seq')::text, 6, '0'), true, v_rec, v_vol.id, v_vol.category_id, 1, 'VOL', v_unit, v_unit, case when v_loc is null then 'received' else 'stored' end, v_loc, 'steel', v_line, nullif(x->>'line_key',''), coalesce(btrim(x->>'romaneio'),''), v_info
          from generate_series(1, v_qty::integer) returning id)
      insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, to_location_id, receipt_id, request_id, occurred_at, created_by) select v_project, n.id, 'receipt', 1, v_loc, v_rec, gen_random_uuid(), v_at, auth.uid() from n;
      v_labels := v_labels + v_qty::integer;
    else
      if coalesce(btrim(x->>'description'),'') = '' then raise exception 'Informe a descrição de cada linha.' using errcode = 'P0001'; end if;
      if v_kind = 'stub' and (v_info->>'type' is null or v_info->>'position' is null) then raise exception 'Informe o tipo de torre e a posição do stub.' using errcode = 'P0001'; end if;
      v_total := coalesce(v_total, v_qty * v_unit); v_unit := coalesce(v_unit, case when v_kind <> 'cable' then v_total / v_qty end);
      select id into v_cat from public.config_options where domain = 'material_category' and stage = case v_kind when 'stub' then case when x->>'description' ilike 'PINO%' then 'pin' else 'stub' end when 'steel' then 'other' else 'hardware' end order by is_system desc limit 1;
      v_code := case when v_kind = 'cable' then upper(btrim(coalesce(x->>'reel',''))) else '' end;
      if v_code <> '' and exists (select 1 from public.volume_labels where project_id = v_project and upper(btrim(label_code)) = v_code) then raise exception 'O carretel % já foi lançado neste projeto.', v_code using errcode = 'P0001'; end if;
      with n as (
        insert into public.volume_labels (project_id, label_code, generated, receipt_id, category_id, quantity, unit, weight_kg, unit_weight_kg, state, location_id, kind, line_id, line_key, romaneio, description, info)
        values (v_project, case when v_code = '' then 'HUB-' || lpad(nextval('private.label_seq')::text, 6, '0') else v_code end, v_code = '', v_rec, v_cat, v_qty, upper(coalesce(nullif(btrim(x->>'unit'),''), case v_kind when 'cable' then 'M' when 'steel' then 'PC' else 'UN' end)), v_total, v_unit,
          case when v_loc is null then 'received' else 'stored' end, v_loc, v_kind, v_line, nullif(x->>'line_key',''), coalesce(btrim(x->>'romaneio'),''), btrim(x->>'description'), v_info) returning id)
      insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, to_location_id, receipt_id, request_id, occurred_at, created_by) select v_project, n.id, 'receipt', v_qty, v_loc, v_rec, gen_random_uuid(), v_at, auth.uid() from n;
      v_labels := v_labels + 1;
    end if;
    v_lines := v_lines + 1;
  end loop;
  if v_lines = 0 and v_rec = v_id then delete from public.inventory_receipts where id = v_rec; end if;
  return jsonb_build_object('id', v_rec, 'lines', v_lines, 'labels', v_labels, 'skipped', v_skip);
end $$;

-- Linha lançada errada: baixa tudo o que entrou por ela, desde que nada tenha saído nem esteja reservado. O histórico fica.
create function public.cancel_entry(p_line uuid, p_reason text) returns integer language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels; n integer := 0; v_project uuid;
begin
  select project_id into v_project from public.volume_labels q where private.entry_id(q) = p_line limit 1;
  perform private.require(v_project, 'stock.adjust');
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe a justificativa do ajuste.' using errcode = 'P0001'; end if;
  for l in select q.* from public.volume_labels q where q.project_id = v_project and private.entry_id(q) = p_line and q.state <> 'written_off' order by q.id for update loop
    if l.state not in ('received','stored') or exists (select 1 from public.inventory_reservations where volume_label_id = l.id and released_at is null) then raise exception 'Este lançamento já tem material reservado ou expedido e não pode ser cancelado.' using errcode = 'P0001'; end if;
    perform private.log_move(l, 'adjustment', null, null, null, 'Lançamento cancelado: ' || p_reason);
    update public.volume_labels set state = 'written_off', location_id = null, line_key = null, label_code = label_code || '-C' || left(id::text, 8), version = version + 1 where id = l.id; n := n + 1;
  end loop;
  return n;
end $$;

create function public.entry_keys(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(distinct line_key), '[]') end from public.volume_labels where project_id = p_project and line_key is not null $$;

-- Uma linha por lançamento, com o que entrou, o que saiu e o saldo.
create function public.entries_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with g as (
    select private.entry_id(l) id, (array_agg(l.receipt_id))[1] receipt_id, coalesce((array_agg(l.kind))[1], case when (array_agg(l.packaging_volume_id))[1] is null then 'other' else 'steel' end) kind, (array_agg(l.packaging_volume_id))[1] volume_id, (array_agg(l.category_id))[1] category_id, max(l.description) description, max(l.romaneio) romaneio, max(l.unit) unit, max(l.unit_weight_kg) unit_weight,
           (array_agg(l.info))[1] info, (array_agg(l.label_code order by l.split_from nulls first, l.label_code))[1] code, sum(l.quantity) quantity, sum(l.weight_kg) weight, sum(l.quantity) filter (where l.state in ('shipped','delivered')) shipped, sum(l.quantity) filter (where l.state in ('received','stored','picked')) balance, bool_or(l.divergence is not null) divergent
      from public.volume_labels l where l.project_id = p_project and l.state <> 'written_off' group by 1)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'received_on', r.received_on, 'invoice', r.invoice_number, 'romaneio', g.romaneio, 'supplier', s.name, 'volume', v.label, 'description', g.description, 'type', coalesce(t.code, g.info->>'type'), 'group', o.label, 'info', g.info, 'code', g.code, 'quantity', g.quantity, 'unit', g.unit,
      'unit_weight', coalesce(g.unit_weight, case when g.quantity > 0 then g.weight / g.quantity end), 'weight', g.weight, 'shipped', coalesce(g.shipped,0), 'balance', coalesce(g.balance,0), 'divergent', g.divergent) order by r.received_on desc, r.invoice_number, g.description, v.label), '[]') end
    from g join public.inventory_receipts r on r.id = g.receipt_id left join public.companies s on s.id = r.supplier_id left join public.config_options o on o.id = g.category_id left join public.packaging_volumes v on v.id = g.volume_id left join public.packaging_matrix_revisions mr on mr.id = v.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types t on t.id = m.tower_type_id $$;

-- ================================================================ saldo para solicitação de material
create function public.stock_items(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with g as (
    select private.item_key(l) key, l.kind, max(l.description) description, max(l.info->>'type') "type", max(l.info->>'category') category, max(l.info->>'code') code, max(l.unit) unit, max(l.label_code) filter (where l.kind = 'cable') reel, sum(l.quantity) free, sum(l.weight_kg) / nullif(sum(l.quantity) filter (where l.weight_kg is not null),0) unit_weight, min(r.received_on) since
      from public.volume_labels l join public.inventory_receipts r on r.id = l.receipt_id where l.project_id = p_project and l.packaging_volume_id is null and l.kind is not null and l.state in ('received','stored') and l.divergence is null group by 1, 2)
  select case when private.can_view(p_project) then jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(g) || jsonb_build_object('sap', c.sap) order by g.kind, g.description) from g left join public.item_codes c on c.project_id = p_project and c.item = g.key), '[]'),
    'codes', coalesce((select jsonb_object_agg(item, sap) from public.item_codes where project_id = p_project), '{}')) end $$;

-- ================================================================ solicitação e romaneio de saída
create or replace function public.save_shipment(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; s record; r record; v_add integer := 0; x jsonb; v_need numeric; v_take numeric; v_tower uuid; v_vol public.packaging_volumes; lb public.volume_labels; n public.volume_labels; v_info jsonb; v_key text; v_name text;
begin
  perform private.require(v_project, 'shipment.manage');
  perform pg_advisory_xact_lock(hashtext('shipment' || v_project::text));
  select x.*, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = v_id;
  if s.id is null then
    insert into public.shipments (id, project_id, number, status_id, responsible_id)
    values (v_id, v_project, 'OE-' || lpad((coalesce((select max(substring(number from '^OE-([0-9]+)$')::integer) from public.shipments where project_id = v_project), 0) + 1)::text, 4, '0'), private.stage_id('shipment_status','preparing'), auth.uid());
  elsif s.stage not in ('preparing','picking','waiting_load','loaded') then raise exception 'A ordem já saiu e não pode ser alterada.' using errcode = 'P0001'; end if;
  update public.shipments set destination = coalesce(btrim(p->>'destination'),''), scheduled_on = nullif(p->>'scheduled_on','')::date, carrier_id = nullif(p->>'carrier_id','')::uuid, vehicle_plate = upper(coalesce(btrim(p->>'plate'),'')),
         driver_name = coalesce(btrim(p->>'driver'),''), notes = coalesce(p->>'notes',''), version = version + 1, request = coalesce(p->'request', request) where id = v_id and project_id = v_project;
  if not found then raise exception 'Ordem não encontrada neste projeto.' using errcode = 'P0001'; end if;
  -- Só entram volumes reservados: é a reserva que define a torre de cada volume.
  for r in select l.id, z.tower_id from public.inventory_reservations z join public.volume_labels l on l.id = z.volume_label_id
            where z.project_id = v_project and z.released_at is null and l.state in ('received','stored','picked') and z.tower_id in (select t::uuid from jsonb_array_elements_text(coalesce(p->'towers','[]')) t)
              and not exists (select 1 from public.shipment_items i where i.volume_label_id = l.id and i.state = 'active') order by l.id for update of l loop
    insert into public.shipment_items (project_id, shipment_id, volume_label_id, tower_id) values (v_project, v_id, r.id, r.tower_id); v_add := v_add + 1;
  end loop;
  -- Linhas da solicitação: material pedido por quantidade. O sistema escolhe os lotes mais antigos e divide o último, se preciso.
  for x in select * from jsonb_array_elements(coalesce(p->'lines','[]')) loop
    v_need := nullif(x->>'quantity','')::numeric; v_tower := nullif(x->>'tower_id','')::uuid; v_info := jsonb_strip_nulls(jsonb_build_object('sap', nullif(btrim(x->>'sap'),''), 'notes', nullif(btrim(x->>'notes'),'')));
    if coalesce(v_need,0) <= 0 then raise exception 'Informe a quantidade de cada item da solicitação.' using errcode = 'P0001'; end if;
    if v_tower is not null and not exists (select 1 from public.towers where id = v_tower and project_id = v_project) then raise exception 'Torre não encontrada neste projeto.' using errcode = 'P0001'; end if;
    if nullif(x->>'volume_id','') is not null then
      select * into v_vol from public.packaging_volumes where id = (x->>'volume_id')::uuid and project_id = v_project;
      if v_vol.id is null or v_need <> trunc(v_need) then raise exception 'Volume ou quantidade inválida na solicitação.' using errcode = 'P0001'; end if;
      v_key := 'V:' || v_vol.configuration; v_name := v_vol.label;
      if v_tower is not null then
        select needed - shipped - (select count(*) from public.shipment_items i join public.volume_labels q on q.id = i.volume_label_id where i.tower_id = v_tower and i.state = 'active' and q.packaging_volume_id = v_vol.id and q.state in ('received','stored','picked')) into v_take from private.tower_needs(v_project) where tower_id = v_tower and volume_id = v_vol.id;
        if coalesce(v_take,0) < v_need then raise exception 'A torre não precisa de % un. de %. Falta expedir: %.', trim_scale(v_need), v_name, greatest(0, coalesce(v_take,0)) using errcode = 'P0001'; end if;
      end if;
      for lb in select q.* from public.volume_labels q left join public.inventory_reservations z on z.volume_label_id = q.id and z.released_at is null left join public.inventory_receipts rc on rc.id = q.receipt_id
                where q.project_id = v_project and q.packaging_volume_id = v_vol.id and q.state in ('received','stored') and q.divergence is null and q.inner_check <> 'divergent' and (z.id is null or z.tower_id = v_tower) and (q.tower_id is null or q.tower_id = v_tower)
                  and not exists (select 1 from public.shipment_items i where i.volume_label_id = q.id and i.state = 'active') order by (z.id is null), rc.received_on, q.label_code limit v_need::integer for update of q loop
        if v_tower is not null and not exists (select 1 from public.inventory_reservations where volume_label_id = lb.id and released_at is null) then perform private.reserve(lb, v_tower); end if;
        perform private.log_move(lb, 'picking', lb.location_id, v_tower, v_id); update public.volume_labels set state = 'picked', version = version + 1 where id = lb.id;
        insert into public.shipment_items (project_id, shipment_id, volume_label_id, tower_id, info) values (v_project, v_id, lb.id, v_tower, v_info); v_need := v_need - 1; v_add := v_add + 1;
      end loop;
    else
      v_key := x->>'item_key'; v_name := null;
      for lb in select q.* from public.volume_labels q join public.inventory_receipts rc on rc.id = q.receipt_id where q.project_id = v_project and q.packaging_volume_id is null and q.kind is not null and q.state in ('received','stored') and q.divergence is null and private.item_key(q) = v_key order by rc.received_on, q.label_code for update of q loop
        exit when v_need <= 0; v_name := lb.description; v_take := least(v_need, lb.quantity);
        if v_take < lb.quantity then
          n := lb; n.id := gen_random_uuid(); n.split_from := coalesce(lb.split_from, lb.id); n.generated := true; n.quantity := v_take; n.weight_kg := round(lb.weight_kg * v_take / lb.quantity, 3); n.created_at := now();
          n.label_code := (select label_code from public.volume_labels where id = n.split_from) || '/' || ((select count(*) from public.volume_labels where split_from = n.split_from) + 1);
          update public.volume_labels set quantity = quantity - v_take, weight_kg = weight_kg - n.weight_kg, version = version + 1 where id = lb.id;
          insert into public.volume_labels (id, project_id, label_code, receipt_id, category_id, quantity, unit, weight_kg, state, location_id, inner_check, description, generated, kind, line_id, line_key, split_from, romaneio, unit_weight_kg, info)
          values (n.id, n.project_id, n.label_code, n.receipt_id, n.category_id, n.quantity, n.unit, n.weight_kg, n.state, n.location_id, n.inner_check, n.description, true, n.kind, n.line_id, n.line_key, n.split_from, n.romaneio, n.unit_weight_kg, n.info) returning * into lb;
        end if;
        perform private.log_move(lb, 'picking', lb.location_id, v_tower, v_id); update public.volume_labels set state = 'picked', version = version + 1 where id = lb.id;
        insert into public.shipment_items (project_id, shipment_id, volume_label_id, tower_id, info) values (v_project, v_id, lb.id, v_tower, v_info); v_need := v_need - v_take; v_add := v_add + 1;
      end loop;
    end if;
    if v_need > 0 then raise exception 'Saldo insuficiente de %. Faltam %.', coalesce(v_name, x->>'description', 'um item'), trim_scale(v_need) using errcode = 'P0001'; end if;
    if v_info ? 'sap' then insert into public.item_codes (project_id, item, sap) values (v_project, v_key, v_info->>'sap') on conflict (project_id, item) do update set sap = excluded.sap; end if;
  end loop;
  if v_add = 0 and not exists (select 1 from public.shipment_items where shipment_id = v_id and state = 'active') then raise exception 'Inclua pelo menos um material na solicitação.' using errcode = 'P0001'; end if;
  return v_id;
end $$;

create or replace function public.shipments_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce((select jsonb_agg(to_jsonb(z)) from (
    select s.id, s.number, s.status_id, s.destination, s.scheduled_on, s.shipped_at, s.delivered_at, s.carrier_id, c.name carrier, s.vehicle_plate plate, s.driver_name driver, s.notes, s.request, u.full_name "by",
      coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', l.label_code, 'volume', coalesce(v.label, l.description), 'volume_id', v.id, 'kind', coalesce(l.kind, case when v.id is null then 'other' else 'steel' end), 'group', o.label, 'configuration', v.configuration, 'type', coalesce(tt.code, l.info->>'type'), 'category', l.info->>'category', 'quantity', l.quantity, 'unit', l.unit, 'unit_weight', coalesce(l.unit_weight_kg, l.weight_kg / l.quantity), 'romaneio', l.romaneio, 'invoice', rc.invoice_number, 'sap', i.info->>'sap', 'notes', i.info->>'notes', 'tower', t.number, 'tower_id', t.id, 'weight', l.weight_kg, 'state', i.state, 'check', i.delivery_check, 'location', lo.code) order by i.created_at, v.label, l.label_code)
        from public.shipment_items i join public.volume_labels l on l.id = i.volume_label_id join public.inventory_receipts rc on rc.id = l.receipt_id left join public.towers t on t.id = i.tower_id left join public.config_options o on o.id = l.category_id left join public.packaging_volumes v on v.id = l.packaging_volume_id left join public.packaging_matrix_revisions mr on mr.id = v.matrix_revision_id left join public.packaging_matrices mx on mx.id = mr.matrix_id left join public.tower_types tt on tt.id = mx.tower_type_id left join public.inventory_locations lo on lo.id = l.location_id where i.shipment_id = s.id and i.state <> 'removed'), '[]') items,
      (select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id where k.shipment_id = s.id) files
    from public.shipments s left join public.companies c on c.id = s.carrier_id left join public.users_profiles u on u.id = s.responsible_id where s.project_id = p_project order by s.number desc limit 300) z), '[]') end $$;

create function public.save_template(p_project uuid, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_project, 'shipment.manage');
  if length(p_data::text) > 400000 then raise exception 'O logotipo é muito grande. Use uma imagem de até 200 KB.' using errcode = 'P0001'; end if;
  if coalesce(p_data->>'logo','') !~ '^(data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+)?$' then raise exception 'Use um logotipo em PNG ou JPG.' using errcode = 'P0001'; end if;
  insert into public.project_templates (project_id, data) values (p_project, p_data) on conflict (project_id) do update set data = excluded.data;
end $$;

-- ================================================================ stubs e pinos
create function public.save_stub_items(p_project uuid, p_items jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'material.manage');
  if exists (select 1 from jsonb_array_elements(p_items) x where coalesce((x->>'per_stub')::integer,0) < 1 or coalesce((x->>'stubs_per_tower')::integer,0) < 1) then raise exception 'Informe a quantidade por stub e por torre em cada posição.' using errcode = 'P0001'; end if;
  delete from public.stub_items where project_id = p_project and tower_type in (select distinct upper(btrim(x->>'type')) from jsonb_array_elements(p_items) x);
  insert into public.stub_items (project_id, tower_type, position, main, per_stub, stubs_per_tower, site, sort_order)
  select p_project, upper(btrim(x->>'type')), upper(btrim(x->>'position')), coalesce((x->>'main')::boolean, false), (x->>'per_stub')::integer, (x->>'stubs_per_tower')::integer, coalesce(btrim(x->>'site'),''), i::integer from jsonb_array_elements(p_items) with ordinality z(x, i);
  get diagnostics n = row_count; return n;
end $$;

create function public.stubs_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (select tt.code, count(*) towers from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.tower_types tt on tt.id = tr.tower_type_id where tr.project_id = p_project and tr.change_kind <> 'removed' group by 1),
  l as (select upper(info->>'type') code, upper(info->>'position') position, sum(quantity) got, sum(quantity) filter (where state in ('shipped','delivered')) shipped from public.volume_labels where project_id = p_project and kind = 'stub' and state <> 'written_off' group by 1, 2),
  s as (select s.*, coalesce(t.towers,0) towers, coalesce(l.got,0) got, coalesce(l.shipped,0) shipped from public.stub_items s left join t on t.code = s.tower_type left join l on l.code = s.tower_type and l.position = s.position where s.project_id = p_project)
  select case when private.can_view(p_project) then jsonb_build_object(
    'positions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', tower_type, 'position', position, 'main', main, 'per_stub', per_stub, 'stubs_per_tower', stubs_per_tower, 'site', site, 'towers', towers, 'needed', towers * stubs_per_tower * per_stub, 'received', got, 'shipped', shipped, 'mountable', floor(got / per_stub)) order by tower_type, sort_order) from s), '[]'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', t.code, 'towers', t.towers, 'needed', z.needed, 'stubs', z.stubs, 'ready', z.ready) order by t.towers desc) from t left join (select tower_type, max(towers * stubs_per_tower) needed, min(floor(got / per_stub)) stubs, floor(min(floor(got / per_stub) / stubs_per_tower)) ready from s group by 1) z on z.tower_type = t.code), '[]'),
    'loose', coalesce((select jsonb_agg(jsonb_build_object('type', l.code, 'position', l.position, 'received', l.got)) from l where not exists (select 1 from s where s.tower_type = l.code and s.position = l.position)), '[]')) end $$;

-- ================================================================ consultas existentes: parte retirada de um lote não conta como volume novo; material sem torre não entra na linha do tempo da torre
create or replace function public.receipts_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce((select jsonb_agg(to_jsonb(z)) from (
    select r.id, r.received_on, r.invoice_number invoice, r.purchase_order "order", r.vehicle_plate plate, r.status, r.notes, s.name supplier, c.name carrier, u.full_name "by", r.confirmed_at,
      (select count(*) from public.volume_labels l where l.receipt_id = r.id and l.split_from is null) volumes, (select sum(l.weight_kg) from public.volume_labels l where l.receipt_id = r.id) weight,
      (select count(*) from public.volume_labels l where l.receipt_id = r.id and l.divergence is not null) divergent,
      (select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id where k.receipt_id = r.id) files
    from public.inventory_receipts r left join public.companies s on s.id = r.supplier_id left join public.companies c on c.id = r.carrier_id left join public.users_profiles u on u.id = r.received_by
    where r.project_id = p_project order by r.received_on desc, r.confirmed_at desc limit 500) z), '[]') end $$;

create or replace function public.project_alerts(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then jsonb_build_object(
    'unidentified', (select count(*) from public.volume_labels where project_id = p_project and packaging_volume_id is null and category_id is null and state <> 'written_off'),
    'divergent', (select count(*) from public.volume_labels where project_id = p_project and (divergence is not null or inner_check = 'divergent') and state <> 'written_off'),
    'no_location', (select count(*) from public.volume_labels where project_id = p_project and location_id is null and state in ('received','picked')),
    'pending_matrices', (select count(*) from public.packaging_matrix_revisions where project_id = p_project and status = 'review'),
    'pending_rules', (select count(distinct tower_type_id) from public.composition_rules where project_id = p_project and approved_at is null),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'volumes', n, 'weight', w) order by m) from (select to_char(r.received_on,'YYYY-MM') m, count(*) filter (where l.split_from is null) n, sum(l.weight_kg) w from public.inventory_receipts r join public.volume_labels l on l.receipt_id = r.id where r.project_id = p_project and l.state <> 'written_off' group by 1) z), '[]'),
    'assembly', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'towers', n) order by m) from (select to_char(finished_on,'YYYY-MM') m, count(*) n from public.assembly_records where project_id = p_project and finished_on is not null group by 1) z), '[]')) end $$;

create or replace function public.timeline(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (
    select s.tower_id, s.reserved_at, s.released_at from public.inventory_reservations s join public.volume_labels l on l.id = s.volume_label_id
     where s.project_id = p_project and l.divergence is null and l.inner_check <> 'divergent' and l.packaging_volume_id is not null),
  i as (
    select i.tower_id, s.shipped_at, case when i.delivery_check = 'ok' then s.delivered_at end delivered_at,
           case when i.state = 'returned' then (select min(m.occurred_at) from public.inventory_movements m where m.volume_label_id = i.volume_label_id and m.kind = 'return' and m.occurred_at >= s.shipped_at) end returned_at
      from public.shipment_items i join public.shipments s on s.id = i.shipment_id join public.volume_labels l on l.id = i.volume_label_id
     where i.project_id = p_project and i.tower_id is not null and l.packaging_volume_id is not null and i.state <> 'removed' and s.shipped_at is not null and l.divergence is null and l.inner_check <> 'divergent'),
  e as (
    select tower_id, reserved_at at, 1 h, 0 s, 0 d from r union all select tower_id, released_at, -1, 0, 0 from r where released_at is not null
    union all select tower_id, shipped_at, 0, 1, 0 from i union all select tower_id, delivered_at, 0, 0, 1 from i where delivered_at is not null
    union all select tower_id, returned_at, 0, -1, case when delivered_at is null then 0 else -1 end from i where returned_at is not null),
  g as (select (at at time zone 'America/Sao_Paulo')::date dia, tower_id, sum(h) h, sum(s) s, sum(d) d from e group by 1, 2 having sum(h) <> 0 or sum(s) <> 0 or sum(d) <> 0)
  select case when private.can_view(p_project) then jsonb_build_object(
    'material', coalesce((select jsonb_agg(jsonb_build_array(dia, tower_id, h, s, d) order by dia) from g), '[]'),
    'assembly', coalesce((select jsonb_agg(jsonb_build_array(h.reference_date, a.tower_id, h.status_id, h.progress_pct) order by h.reference_date, h.id) from public.assembly_history h join public.assembly_records a on a.id = h.assembly_record_id where h.project_id = p_project), '[]'),
    'receipts', coalesce((select jsonb_agg(jsonb_build_array(dia, n, w) order by dia) from (select rc.received_on dia, count(*) filter (where l.split_from is null) n, coalesce(sum(l.weight_kg),0) w from public.inventory_receipts rc join public.volume_labels l on l.receipt_id = rc.id where rc.project_id = p_project and l.state <> 'written_off' group by 1) z), '[]')) end $$;

create or replace function public.labels_report(p_project uuid, p_yard boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'code', l.label_code, 'state', l.state, 'volume', pv.label, 'description', l.description, 'type', coalesce(tt.code, l.info->>'type'), 'group', o.label, 'quantity', l.quantity, 'unit', l.unit, 'weight', l.weight_kg,
      'divergence', l.divergence, 'inner_check', l.inner_check, 'location_id', l.location_id, 'location', (select concat_ws(' / ', b.code, a.code) from public.inventory_locations a left join public.inventory_locations b on b.id = a.parent_id where a.id = l.location_id),
      'tower', t.number, 'received_on', rc.received_on, 'invoice', rc.invoice_number, 'romaneio', l.romaneio, 'order', rc.purchase_order, 'supplier', c.name, 'length', mx.len) order by rc.received_on, l.label_code), '[]') end
    from public.volume_labels l join public.inventory_receipts rc on rc.id = l.receipt_id left join public.companies c on c.id = rc.supplier_id
    left join public.packaging_volumes pv on pv.id = l.packaging_volume_id left join public.packaging_matrix_revisions mr on mr.id = pv.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
    left join public.config_options o on o.id = l.category_id left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null left join public.towers t on t.id = r.tower_id
    left join (select pi.packaging_volume_id, max(mt.length_mm) len from public.packaging_volume_items pi join public.materials mt on mt.id = pi.material_id where pi.project_id = p_project group by 1) mx on mx.packaging_volume_id = pv.id
   where l.project_id = p_project and (not p_yard or l.state in ('received','stored','picked')) $$;

create or replace function public.search_labels(p_project uuid, f jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; q text := '%' || replace(replace(btrim(coalesce(f->>'q','')), '%', ''), '_', '\_') || '%';
begin
  if not private.can_view(p_project) then return null; end if;
  with x as (
    select l.id, l.label_code code, l.generated, l.state, l.inner_check, l.divergence, l.description, l.quantity, l.unit, l.weight_kg weight, l.created_at, pv.id volume_id, pv.label volume, coalesce(tt.code, l.info->>'type') "type", o.label "group", o.id group_id,
           lc.id location_id, lc.path "location", t.id tower_id, t.number tower, d.number destination, rc.invoice_number invoice, rc.received_on, rc.id receipt_id, si.number shipment
      from public.volume_labels l join public.inventory_receipts rc on rc.id = l.receipt_id left join public.packaging_volumes pv on pv.id = l.packaging_volume_id
      left join public.packaging_matrix_revisions mr on mr.id = pv.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
      left join public.config_options o on o.id = l.category_id left join lateral (select a.id, concat_ws(' / ', b.code, a.code) path from public.inventory_locations a left join public.inventory_locations b on b.id = a.parent_id where a.id = l.location_id) lc on true
      left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null left join public.towers t on t.id = r.tower_id left join public.towers d on d.id = l.tower_id
      left join lateral (select s.number from public.shipment_items i join public.shipments s on s.id = i.shipment_id where i.volume_label_id = l.id and i.state = 'active') si on true
     where l.project_id = p_project
       and (q = '%%' or l.label_code ilike q or pv.label ilike q or l.description ilike q or rc.invoice_number ilike q or t.number ilike replace(q,'%','') or d.number ilike replace(q,'%','')
            or (length(q) > 5 and exists (select 1 from public.packaging_volume_items pi join public.materials mt on mt.id = pi.material_id where pi.packaging_volume_id = pv.id and mt.code ilike q)))
       and (coalesce(f->>'group','') = '' or l.category_id = (f->>'group')::uuid) and (coalesce(f->>'location','') = '' or l.location_id = (f->>'location')::uuid or exists (select 1 from public.inventory_locations a where a.id = l.location_id and a.parent_id = (f->>'location')::uuid))
       and (coalesce(f->>'volume','') = '' or l.packaging_volume_id = (f->>'volume')::uuid) and (coalesce(f->>'receipt','') = '' or l.receipt_id = (f->>'receipt')::uuid) and (coalesce(f->>'tower','') = '' or r.tower_id = (f->>'tower')::uuid)
       and case coalesce(f->>'view','') when 'yard' then l.state in ('received','stored','picked') when 'free' then l.state in ('received','stored') and r.id is null and l.divergence is null when 'reserved' then r.id is not null and l.state in ('received','stored','picked')
             when 'out' then l.state in ('shipped','delivered') when 'no_location' then l.state in ('received','picked') and l.location_id is null when 'unidentified' then l.packaging_volume_id is null and l.category_id is null and l.state <> 'written_off'
             when 'divergent' then (l.divergence is not null or l.inner_check = 'divergent') and l.state <> 'written_off' else true end)
  select jsonb_build_object('total', (select count(*) from x), 'rows', coalesce((select jsonb_agg(to_jsonb(z)) from (select * from x order by created_at desc, code limit 300) z), '[]')) into v;
  return v;
end $$;

revoke all on all functions in schema public from public, anon;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active(), private.is_admin(), private.can_view(uuid), private.can(uuid, text) to authenticated;
grant execute on all functions in schema public to authenticated;
-- LT Control · Torres montáveis com o saldo livre e linhas da planilha que aguardam matriz.

create table public.pending_entries (project_id uuid not null references public.projects(id), line_key text not null, type text not null, data jsonb not null, created_at timestamptz not null default now(), primary key (project_id, line_key));
alter table public.pending_entries enable row level security;
create policy pending_read on public.pending_entries for select to authenticated using (private.can_view(project_id));
revoke all on public.pending_entries from public, anon, authenticated; grant select on public.pending_entries to authenticated;

-- Falta de cada torre e saldo livre por volume. A tela distribui o saldo sem usar o mesmo volume em duas torres.
create function public.assembly_potential(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select * from private.tower_needs(p_project)),
  f as (select l.packaging_volume_id volume_id, count(*) free from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
         and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1),
  v as (select volume_id, row_number() over (order by volume_id) - 1 i from (select distinct volume_id from n) z)
  select case when private.can_view(p_project) then jsonb_build_object(
    'volumes', coalesce((select jsonb_agg(jsonb_build_array(v.volume_id, coalesce(f.free,0)) order by v.i) from v left join f using (volume_id)), '[]'),
    'towers', coalesce((select jsonb_agg(jsonb_build_array(tower_id, miss) order by ord) from (select n.tower_id, min(n.ord) ord, coalesce(jsonb_agg(jsonb_build_array(v.i, n.needed - n.received)) filter (where n.needed > n.received), '[]') miss from n join v using (volume_id) group by 1) t), '[]'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'guyed', tt.family = 'guyed', 'mast', tt.composition_params ? 'mast_base_m',
        'matrix', (select case when bool_or(r.status = 'effective') then 'effective' when bool_or(r.status = 'review') then 'review' end from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id),
        'rules', (select count(*) from public.composition_rules where tower_type_id = tt.id), 'waiting', (select count(*) from public.composition_rules where tower_type_id = tt.id and approved_at is null),
        'pending', (select count(*) from public.pending_entries p where p.project_id = p_project and p.type = tt.code),
        'received', (select count(*) from public.volume_labels l join public.packaging_volumes pv on pv.id = l.packaging_volume_id join public.packaging_matrix_revisions r on r.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id and l.state <> 'written_off'))) from public.tower_types tt where tt.project_id = p_project), '[]')) end $$;

create function public.save_pending_entries(p_project uuid, p_rows jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'receipt.create');
  insert into public.pending_entries (project_id, line_key, type, data) select p_project, x->>'line_key', x->>'type', x from jsonb_array_elements(p_rows) x
   where not exists (select 1 from public.volume_labels l where l.project_id = p_project and l.line_key = x->>'line_key') on conflict (project_id, line_key) do update set data = excluded.data, type = excluded.type;
  get diagnostics n = row_count; return n;
end $$;
-- Sai da espera o que já virou lançamento; com p_keys, também o que a pessoa descartar.
create function public.clear_pending_entries(p_project uuid, p_keys jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'receipt.create');
  delete from public.pending_entries p where p.project_id = p_project and (p.line_key in (select jsonb_array_elements_text(coalesce(p_keys,'[]'))) or exists (select 1 from public.volume_labels l where l.project_id = p_project and l.line_key = p.line_key));
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.assembly_potential(uuid), public.save_pending_entries(uuid, jsonb), public.clear_pending_entries(uuid, jsonb) from public, anon;
grant execute on function public.assembly_potential(uuid), public.save_pending_entries(uuid, jsonb), public.clear_pending_entries(uuid, jsonb) to authenticated;
commit;
