-- LT Control · Operação simplificada: saída em um passo, material excedente aceito com confirmação, cadastro de materiais, estoque filtrado,
-- histórico real para o 4D, cancelamento rastreável e registro de cópias de segurança. Nada é apagado.

-- Troca um trecho de uma função já existente e recusa a migration se o trecho não estiver lá.
create function private.patch(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql set search_path = '' as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if position(p_from in d) = 0 then raise exception 'Trecho não encontrado em %: %', p_fn, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $$;

-- ================================================================ recebimento: excedente e não previsto entram, com confirmação de quem digita
-- Sem a confirmação (allow_extra) as mensagens continuam. Com ela, o que passa da necessidade da torre fica livre no estoque geral.
select private.patch('public.register_entries(jsonb)', '(''steel'',''cable'',''insulator'',''fastener'',''stub'')', '(''steel'',''cable'',''insulator'',''fastener'',''stub'',''other'')');
select private.patch('public.register_entries(jsonb)', 'v_inv text :=', 'v_ok boolean := coalesce((p->>''allow_extra'')::boolean, false); v_inv text :=');
select private.patch('public.register_entries(jsonb)', 'perform private.check_fit(v_vol.id, v_tower, true); v_miss := private.tower_miss(v_tower, v_vol.id);', 'perform private.check_fit(v_vol.id, v_tower, false); v_miss := private.tower_miss(v_tower, v_vol.id);
        if v_miss is null and not v_ok and exists (select 1 from public.tower_compositions c join public.tower_revisions r on r.id = c.tower_revision_id where r.tower_id = v_tower and c.status = ''calculated'') then
          raise exception ''A composição da torre % não tem %.'', (select number from public.towers where id = v_tower), v_name using errcode = ''P0001'', hint = ''extra''; end if;');
select private.patch('public.register_entries(jsonb)', 'if v_miss is null then raise exception', 'if v_ok then v_info := v_info || jsonb_build_object(''extra'', greatest(0, v_qty - greatest(0, coalesce(v_miss, 0)))); v_miss := least(v_qty, greatest(0, coalesce(v_miss, 0))); end if;
        if v_miss is null then raise exception');
select private.patch('public.register_entries(jsonb)', 'if v_qty > v_miss then raise exception ''A torre % só precisa receber mais % de %.'', (select number from public.towers where id = v_tower), greatest(0, v_miss), v_name using errcode = ''P0001''; end if;', 'if v_qty > v_miss and not v_ok then raise exception ''A torre % só precisa receber mais % de %.'', (select number from public.towers where id = v_tower), greatest(0, v_miss), v_name using errcode = ''P0001'', hint = ''extra''; end if;');
select private.patch('public.register_entries(jsonb)', 'where line_id = v_line order by label_code loop perform private.reserve', 'where line_id = v_line order by label_code limit v_miss loop perform private.reserve');
select private.patch('public.register_entries(jsonb)', 'elsif v_kind = ''steel'' and x->>''description'' ~*', 'elsif v_kind = ''steel'' and not v_ok and x->>''description'' ~*');
select private.patch('public.register_entries(jsonb)', '(v_type,''''), ''informado'') using errcode = ''P0001'';', '(v_type,''''), ''informado'') using errcode = ''P0001'', hint = ''extra'';');
select private.patch('public.register_entries(jsonb)', 'when ''steel'' then ''other'' else ''hardware'' end', 'when ''steel'' then ''other'' when ''other'' then ''other'' else ''hardware'' end');

-- ================================================================ cadastro de materiais que não vêm da matriz de embalagem
create table public.item_catalog (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id), kind text not null check (kind in ('steel','cable','insulator','fastener','stub','other')),
  code text not null default '', description text not null check (btrim(description) <> ''), type text not null default '', category text not null default '', unit text not null default 'UN', unit_weight_kg numeric check (unit_weight_kg > 0),
  is_active boolean not null default true, updated_by uuid references public.users_profiles(id), updated_at timestamptz not null default now());
create unique index item_catalog_uq on public.item_catalog (project_id, kind, upper(btrim(description)), upper(btrim(type)));
alter table public.item_catalog enable row level security;
revoke all on public.item_catalog from public, anon, authenticated; grant select on public.item_catalog to authenticated;
create policy project_read on public.item_catalog for select to authenticated using (private.can_view(project_id));
create trigger audit after insert or update or delete on public.item_catalog for each row execute function private.audit();
create function public.save_catalog(p_project uuid, p_items jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'material.manage');
  if exists (select 1 from jsonb_array_elements(p_items) x where coalesce(btrim(x->>'description'),'') = '') then raise exception 'Informe a descrição de cada material.' using errcode = 'P0001'; end if;
  insert into public.item_catalog (project_id, kind, code, description, type, category, unit, unit_weight_kg, is_active, updated_by)
  select distinct on (x->>'kind', upper(btrim(x->>'description')), upper(btrim(coalesce(x->>'type','')))) p_project, x->>'kind', btrim(coalesce(x->>'code','')), btrim(x->>'description'), btrim(coalesce(x->>'type','')), btrim(coalesce(x->>'category','')), upper(coalesce(nullif(btrim(x->>'unit'),''),'UN')), nullif(x->>'unit_weight','')::numeric, coalesce((x->>'is_active')::boolean, true), auth.uid()
    from jsonb_array_elements(p_items) with ordinality o(x, i) order by x->>'kind', upper(btrim(x->>'description')), upper(btrim(coalesce(x->>'type',''))), i desc
  on conflict (project_id, kind, upper(btrim(description)), upper(btrim(type))) do update set code = case when excluded.code = '' then item_catalog.code else excluded.code end, category = case when excluded.category = '' then item_catalog.category else excluded.category end,
     unit = excluded.unit, unit_weight_kg = coalesce(excluded.unit_weight_kg, item_catalog.unit_weight_kg), is_active = excluded.is_active, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count; return n;
end $$;
-- Cadastrados mais os que já foram recebidos: quem lança escolhe da lista, sem digitar de novo.
create function public.catalog(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (select l.kind, upper(btrim(l.description)) d, upper(btrim(coalesce(l.info->>'type',''))) t, max(btrim(l.description)) description, max(btrim(coalesce(l.info->>'type',''))) type, max(coalesce(l.info->>'code','')) code, max(coalesce(l.info->>'category','')) category, max(l.unit) unit, max(l.unit_weight_kg) w
         from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is null and l.kind is not null and l.state <> 'written_off' and btrim(l.description) <> '' group by 1, 2, 3),
  c as (select * from public.item_catalog where project_id = p_project)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', coalesce(c.kind, r.kind), 'code', coalesce(nullif(c.code,''), r.code, ''), 'description', coalesce(c.description, r.description), 'type', coalesce(c.type, r.type), 'category', coalesce(nullif(c.category,''), r.category, ''), 'unit', coalesce(c.unit, r.unit), 'unit_weight', coalesce(c.unit_weight_kg, r.w), 'active', coalesce(c.is_active, true), 'received', r.d is not null)
      order by coalesce(c.kind, r.kind), coalesce(c.description, r.description)), '[]') end
    from c full join r on r.kind = c.kind and r.d = upper(btrim(c.description)) and r.t = upper(btrim(c.type)) $$;

-- ================================================================ saída em um passo
alter table public.config_options drop constraint config_options_stage_valid, add constraint config_options_stage_valid check (case domain
    when 'project_status'    then stage in ('planned','active','suspended','closed')
    when 'shipment_status'   then stage in ('preparing','picking','waiting_load','loaded','in_transit','delivered','divergent','cancelled')
    when 'assembly_status'   then stage in ('not_started','waiting_material','material_available','released','in_progress','done','pending_issue')
    when 'material_category' then stage in ('base','extension','leg','mast','stub','pin','hardware','other')
    when 'location_kind'     then stage in ('street','block','position','open_area','special_area')
  end);
insert into public.config_options (domain, code, label, stage, color, sort_order, is_system) values ('shipment_status','cancelled','Cancelada','cancelled','slate',8,true);

-- Data informada pelo usuário para a operação em curso. Sem ela, vale o momento da gravação.
create or replace function private.log_move(l public.volume_labels, p_kind text, p_to uuid default null, p_tower uuid default null, p_shipment uuid default null, p_reason text default '', p_at timestamptz default now()) returns void
language sql security definer set search_path = '' as $$
  insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, from_location_id, to_location_id, tower_id, receipt_id, shipment_id, reason, request_id, occurred_at, created_by)
  values (l.project_id, l.id, p_kind, l.quantity, l.location_id, p_to, p_tower, case when p_kind = 'receipt' then l.receipt_id end, p_shipment, coalesce(p_reason,''), gen_random_uuid(), case when p_at = now() then coalesce(nullif(current_setting('lt.moved_at', true), '')::timestamptz, p_at) else p_at end, auth.uid()) $$;
select private.patch('public.advance_shipment(uuid,uuid,uuid[],text)', 'coalesce(shipped_at, now())', 'coalesce(shipped_at, nullif(current_setting(''lt.moved_at'', true), '''')::timestamptz, now())');
select private.patch('public.advance_shipment(uuid,uuid,uuid[],text)', 's.stage in (''delivered'',''divergent'')', 's.stage in (''delivered'',''divergent'',''cancelled'')');
select private.patch('public.advance_shipment(uuid,uuid,uuid[],text)', 'if v_to is null or', 'if v_to = ''cancelled'' then raise exception ''Use o cancelamento da saída, com justificativa.'' using errcode = ''P0001''; end if;
  if v_to is null or');

-- Volume de torre pode sair para outra finalidade, sem torre, desde que o motivo seja informado. A aptidão das torres é refeita com o que sobrou.
select private.patch('private.guard_shipment_item()', 'if new.tower_id is null then', 'if new.tower_id is null and coalesce(btrim(new.info->>''other''),'''') <> '''' then return new; end if;
  if new.tower_id is null then');
select private.patch('public.save_shipment(jsonb)', 'v_tower := coalesce(v_tower, v_main);', 'if coalesce(btrim(x->>''other''),'''') <> '''' then v_tower := null; v_info := v_info || jsonb_build_object(''other'', btrim(x->>''other'')); else v_tower := coalesce(v_tower, v_main); end if;');
select private.patch('public.save_shipment(jsonb)', 'if v_tower is null then raise exception ''Informe a torre de %.''', 'if v_tower is null and not v_info ? ''other'' then raise exception ''Informe a torre de %.''');

-- Grava, baixa o estoque e registra a saída na mesma transação: ou acontece tudo, ou nada.
create function public.register_exit(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := (p->>'id')::uuid; v_project uuid := (p->>'project_id')::uuid; v_on date := nullif(p->>'shipped_on','')::date; v_today date := (now() at time zone 'America/Sao_Paulo')::date; v_bad text; s record;
begin
  perform private.require(v_project, 'shipment.confirm');
  select x.id, x.number, x.project_id, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = v_id;
  if s.id is not null and s.project_id = v_project and s.stage in ('in_transit','delivered','divergent') then return jsonb_build_object('id', s.id, 'number', s.number, 'repeated', true); end if;
  if v_on is null or v_on > v_today then raise exception 'Informe a data da saída, sem data futura.' using errcode = 'P0001'; end if;
  if v_on < v_today then perform set_config('lt.moved_at', ((v_on + time '12:00') at time zone 'America/Sao_Paulo')::text, true); end if;
  perform public.save_shipment(p || jsonb_build_object('scheduled_on', v_on));
  select coalesce(private.volume_name(l.packaging_volume_id), l.description) into v_bad from public.shipment_items i join public.volume_labels l on l.id = i.volume_label_id join public.inventory_receipts r on r.id = l.receipt_id where i.shipment_id = v_id and i.state = 'active' and r.received_on > v_on limit 1;
  if v_bad is not null then raise exception 'A data da saída é anterior ao recebimento de %.', v_bad using errcode = 'P0001'; end if;
  perform public.advance_shipment(v_id, private.stage_id('shipment_status','in_transit'), null, null);
  perform set_config('lt.moved_at', '', true);
  return jsonb_build_object('id', v_id, 'number', (select number from public.shipments where id = v_id));
end $$;

-- Cancelar não apaga: o material volta ao pátio com registro, e a ordem fica como cancelada, com motivo e autor.
create function public.cancel_shipment(p_shipment uuid, p_reason text) returns integer language plpgsql security definer set search_path = '' as $$
declare s record; i record; l public.volume_labels; n integer := 0;
begin
  select x.*, o.stage into s from public.shipments x join public.config_options o on o.id = x.status_id where x.id = p_shipment for update of x;
  if s.id is null then raise exception 'Ordem não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(s.project_id, 'shipment.confirm'); perform private.require(s.project_id, 'stock.adjust');
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe a justificativa do cancelamento.' using errcode = 'P0001'; end if;
  if s.stage in ('delivered','divergent','cancelled') then raise exception 'Esta ordem já foi encerrada. Corrija por devolução de cada material.' using errcode = 'P0001'; end if;
  for i in select * from public.shipment_items where shipment_id = p_shipment and state = 'active' order by volume_label_id loop
    select * into l from public.volume_labels where id = i.volume_label_id for update;
    if s.stage = 'in_transit' and l.state <> 'shipped' then raise exception 'O material % já mudou de situação. Corrija por devolução.', l.label_code using errcode = 'P0001'; end if;
    update public.shipment_items set state = 'returned' where id = i.id;
    perform private.log_move(l, 'return', l.location_id, i.tower_id, p_shipment, 'Saída cancelada: ' || btrim(p_reason));
    update public.volume_labels set state = case when location_id is null then 'received' else 'stored' end, version = version + 1 where id = l.id; n := n + 1;
  end loop;
  update public.shipments set status_id = private.stage_id('shipment_status','cancelled'), notes = concat_ws(E'\n', nullif(notes,''), 'Cancelada: ' || btrim(p_reason)), version = version + 1 where id = p_shipment;
  return n;
end $$;

-- ================================================================ estoque físico com filtro por fornecedor, localização e torre
drop function public.stock_summary(uuid);
create function public.stock_summary(p_project uuid, f jsonb default '{}') returns jsonb language sql stable security definer set search_path = '' as $$
  with lo as (select a.id, concat_ws(' / ', b.code, a.code) spot from public.inventory_locations a left join public.inventory_locations b on b.id = a.parent_id where a.project_id = p_project),
  l as (
    select case when l.packaging_volume_id is not null then 'V:' || l.packaging_volume_id else coalesce(private.item_key(l), 'E:' || coalesce(l.description,'')) end key, l.*, (l.divergence is not null or l.inner_check = 'divergent') bad, r.id is not null held, c.name supplier, lo.spot
      from public.volume_labels l join public.inventory_receipts rc on rc.id = l.receipt_id left join public.companies c on c.id = rc.supplier_id left join lo on lo.id = l.location_id left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null
     where l.project_id = p_project and l.state <> 'written_off' and (coalesce(f->>'supplier','') = '' or c.name = f->>'supplier') and (coalesce(f->>'location','') = '' or (f->>'location' = 'none' and l.location_id is null and l.state in ('received','stored','picked')) or lo.spot = f->>'location')
       and (coalesce(f->>'tower','') = '' or r.tower_id = (f->>'tower')::uuid or exists (select 1 from public.shipment_items i where i.volume_label_id = l.id and i.state = 'active' and i.tower_id = (f->>'tower')::uuid))),
  g as (select key, (array_agg(packaging_volume_id))[1] volume_id, coalesce((array_agg(kind))[1], 'steel') kind, max(description) description, max(info->>'type') t, max(info->>'code') code, (array_agg(category_id))[1] category_id, max(unit) unit, count(*) labels,
      sum(quantity) received, coalesce(sum(quantity) filter (where state in ('received','stored') and not held and not bad),0) free, coalesce(sum(quantity) filter (where state in ('received','stored','picked') and (held or state = 'picked') and not bad),0) reserved,
      coalesce(sum(quantity) filter (where state in ('received','stored','picked') and bad),0) divergent, coalesce(sum(quantity) filter (where state = 'shipped'),0) transit, coalesce(sum(quantity) filter (where state = 'delivered'),0) site, coalesce(sum(quantity) filter (where state = 'consumed'),0) consumed,
      coalesce(sum(quantity) filter (where state in ('received','stored','picked')),0) balance, coalesce(sum(weight_kg) filter (where state in ('received','stored','picked')),0) weight, count(distinct location_id) filter (where state in ('received','stored','picked')) places,
      count(*) filter (where location_id is null and state in ('received','picked')) loose, coalesce(jsonb_agg(distinct supplier) filter (where supplier is not null), '[]') suppliers, coalesce(jsonb_agg(distinct spot) filter (where spot is not null and state in ('received','stored','picked')), '[]') spots from l group by key)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'volume_id', g.volume_id, 'kind', g.kind, 'label', coalesce(v.label, nullif(g.description,''), o.label, 'Não identificado'), 'type', coalesce(tt.code, g.t), 'group', o.label, 'code', g.code, 'sap', c.sap, 'unit', g.unit, 'labels', g.labels,
      'received', g.received, 'free', g.free, 'reserved', g.reserved, 'divergent', g.divergent, 'transit', g.transit, 'site', g.site, 'consumed', g.consumed, 'shipped', g.transit + g.site + g.consumed, 'balance', g.balance, 'weight', g.weight, 'places', g.places, 'loose', g.loose, 'suppliers', g.suppliers, 'spots', g.spots) order by g.kind, tt.code, o.sort_order, v.measure_m, v.volume_index, g.description), '[]') end
    from g left join public.packaging_volumes v on v.id = g.volume_id left join public.packaging_matrix_revisions mr on mr.id = v.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
    left join public.config_options o on o.id = g.category_id left join public.item_codes c on c.project_id = p_project and c.item = case when v.id is null then g.key else 'V:' || v.configuration end $$;

-- ================================================================ situação da linha: volumes da torre que já saíram do pátio
select private.patch('public.line_status(uuid)', 'left join public.tower_aptitude a on a.tower_id = t.id left join public.assembly_records r', 'left join (select z.tower_id, count(*) n from public.inventory_reservations z join public.volume_labels l on l.id = z.volume_label_id where z.project_id = p_project and z.released_at is null and l.packaging_volume_id is not null and l.state in (''shipped'',''delivered'',''consumed'') group by 1) ou on ou.tower_id = t.id left join public.tower_aptitude a on a.tower_id = t.id left join public.assembly_records r');
select private.patch('public.line_status(uuid)', '(select planned_on from public.tower_plans q where q.tower_id = t.id) plan,', '(select planned_on from public.tower_plans q where q.tower_id = t.id) plan, coalesce(ou.n, 0) gone,');
select private.patch('public.line_status(uuid)', '''plan'', plan)', '''plan'', plan, ''out'', gone)');

-- ================================================================ histórico para o 4D: entradas, destinações e saídas por dia, para refazer a conta em qualquer data
create function public.aptitude_history(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select z.*, tt.code type, lo.code lot from private.tower_needs(p_project) z join public.tower_revisions tr on tr.tower_id = z.tower_id join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.tower_types tt on tt.id = tr.tower_type_id join public.towers t on t.id = z.tower_id join public.lots lo on lo.id = t.lot_id),
  v as (select z.volume_id, row_number() over (order by z.volume_id)::integer - 1 i, o.stage, pv.measure_m from (select distinct volume_id from n) z join public.packaging_volumes pv on pv.id = z.volume_id join public.config_options o on o.id = pv.category_id),
  w as (select tower_id, type, row_number() over (order by lot, min(ord))::integer - 1 i, jsonb_agg(jsonb_build_array(v.i, needed) order by v.i) needs from n join v using (volume_id) group by tower_id, type, lot),
  l as (select l.id, v.i vol, rc.received_on d, l.state from public.volume_labels l join v on v.volume_id = l.packaging_volume_id join public.inventory_receipts rc on rc.id = l.receipt_id
         where l.project_id = p_project and l.divergence is null and l.inner_check <> 'divergent' and (l.tower_id is null or exists (select 1 from public.inventory_reservations z where z.volume_label_id = l.id and z.released_at is null))
           and not (l.state = 'written_off' and exists (select 1 from public.inventory_movements m where m.volume_label_id = l.id and m.reason like 'Lançamento cancelado:%'))),
  s as (select i.volume_label_id, i.tower_id, i.state, (h.shipped_at at time zone 'America/Sao_Paulo')::date d, h.id from public.shipment_items i join public.shipments h on h.id = i.shipment_id where i.project_id = p_project and h.shipped_at is not null and i.state in ('active','returned')),
  r as (select l.vol, w.i tower, greatest(l.d, least((z.reserved_at at time zone 'America/Sao_Paulo')::date, (select min(s.d) from s where s.volume_label_id = l.id and s.tower_id = z.tower_id))) a, (z.released_at at time zone 'America/Sao_Paulo')::date b from public.inventory_reservations z join l on l.id = z.volume_label_id join w on w.tower_id = z.tower_id where z.project_id = p_project),
  e as (select d, vol, null::integer tower, 1 q from l
        union all select a, vol, null, -1 from r union all select a, vol, tower, 1 from r union all select greatest(a, b), vol, null, 1 from r where b is not null union all select greatest(a, b), vol, tower, -1 from r where b is not null
        union all select s.d, l.vol, null, -1 from s join l on l.id = s.volume_label_id where s.tower_id is null
        union all select (min(m.occurred_at) at time zone 'America/Sao_Paulo')::date, l.vol, null, 1 from s join l on l.id = s.volume_label_id join public.inventory_movements m on m.volume_label_id = l.id and m.kind = 'return' where s.tower_id is null and s.state = 'returned' group by s.id, l.id, l.vol
        union all select (max(m.occurred_at) at time zone 'America/Sao_Paulo')::date, l.vol, null, -1 from l join public.inventory_movements m on m.volume_label_id = l.id and m.kind = 'adjustment' and m.reason like 'Baixa:%' where l.state = 'written_off' group by l.id, l.vol),
  g as (select d, vol, tower, sum(q) q from e group by 1, 2, 3 having sum(q) <> 0),
  b as (select upper(q.info->>'type') t, upper(q.info->>'position') p, rc.received_on d, sum(q.quantity) q from public.volume_labels q join public.inventory_receipts rc on rc.id = q.receipt_id where q.project_id = p_project and q.kind = 'stub' and q.state <> 'written_off' and q.divergence is null group by 1, 2, 3)
  select case when private.can_view(p_project) then jsonb_build_object(
    'volumes', coalesce((select jsonb_agg(jsonb_build_array(stage, measure_m) order by i) from v), '[]'), 'towers', coalesce((select jsonb_agg(jsonb_build_array(tower_id, type, needs) order by i) from w), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_array(d, vol, tower, q) order by d) from g), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_array(x.tower_type, x.stubs_per_tower, x.per_stub, coalesce((select jsonb_agg(jsonb_build_array(b.d, b.q) order by b.d) from b where b.t = x.tower_type and b.p = x.position), '[]'))) from public.stub_items x join public.tower_types tt on tt.project_id = x.project_id and tt.code = x.tower_type and tt.family = 'guyed' where x.project_id = p_project), '[]')) end $$;

-- ================================================================ cópias de segurança baixadas pelo sistema
create table public.backup_logs (id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id), rows integer not null, created_by uuid references public.users_profiles(id), created_at timestamptz not null default now());
alter table public.backup_logs enable row level security;
revoke all on public.backup_logs from public, anon, authenticated; grant select on public.backup_logs to authenticated;
create policy project_read on public.backup_logs for select to authenticated using (private.can_view(project_id));
create function public.log_backup(p_project uuid, p_rows integer) returns void language plpgsql security definer set search_path = '' as $$
begin perform private.require(p_project, 'project.manage'); insert into public.backup_logs (project_id, rows, created_by) values (p_project, greatest(0, p_rows), auth.uid()); end $$;

-- ================================================================ privilégios
revoke all on function private.patch(regprocedure, text, text) from public, anon, authenticated;
drop function private.patch(regprocedure, text, text);
revoke all on function public.save_catalog(uuid, jsonb), public.catalog(uuid), public.register_exit(jsonb), public.cancel_shipment(uuid, text), public.stock_summary(uuid, jsonb), public.aptitude_history(uuid), public.log_backup(uuid, integer) from public, anon;
grant execute on function public.save_catalog(uuid, jsonb), public.catalog(uuid), public.register_exit(jsonb), public.cancel_shipment(uuid, text), public.stock_summary(uuid, jsonb), public.aptitude_history(uuid), public.log_backup(uuid, integer) to authenticated;
