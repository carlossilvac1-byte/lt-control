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
