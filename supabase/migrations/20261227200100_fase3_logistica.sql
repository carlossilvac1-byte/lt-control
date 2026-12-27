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
