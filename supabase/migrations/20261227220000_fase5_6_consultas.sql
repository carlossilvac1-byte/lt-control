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
