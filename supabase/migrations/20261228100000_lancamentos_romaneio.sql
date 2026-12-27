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
