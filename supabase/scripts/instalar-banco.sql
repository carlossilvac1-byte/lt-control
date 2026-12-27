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
commit;
