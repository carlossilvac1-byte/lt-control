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
