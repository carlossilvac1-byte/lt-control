-- LT Control · Motor de aptidão no banco, consumo separado de expedição e estoque consolidado sobre a mesma base de volumes.
-- Nada é apagado: só entram tabelas, colunas e situações novas.

-- ================================================================ consumo: material aplicado na torre
alter table public.volume_labels drop constraint volume_labels_state_check, add constraint volume_labels_state_check check (state in ('received','stored','picked','shipped','delivered','consumed','returned','written_off'));
alter table public.inventory_movements drop constraint inventory_movements_kind_check, add constraint inventory_movements_kind_check check (kind in ('receipt','storage','transfer','picking','reservation','reservation_release','shipment','delivery','consumption','return','adjustment'));

-- Consumido continua sendo material que saiu do pátio: toda consulta que somava expedido e entregue passa a somar também o consumido.
do $$ declare f record; d text; begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') and p.prokind = 'f' and p.proname not in ('adjust_volume') and p.prosrc like '%(''shipped'',''delivered''%' loop
    d := replace(replace(pg_get_functiondef(f.oid), '(''shipped'',''delivered'')', '(''shipped'',''delivered'',''consumed'')'), '(''shipped'',''delivered'',''written_off'')', '(''shipped'',''delivered'',''consumed'',''written_off'')');
    if f.proname = 'tower_needs' then d := replace(d, 'l.state = ''delivered''', 'l.state in (''delivered'',''consumed'')'); end if;
    execute d;
  end loop;
end $$;

-- ================================================================ motor de aptidão
-- Uma linha por torre, sempre refeita pelo banco. A tela só lê.
create table public.tower_aptitude (
  tower_id   uuid primary key,
  project_id uuid not null,
  seq        integer not null,             -- ordem em que a torre recebeu material no cálculo
  apt        boolean not null,
  needed     integer not null, allocated integer not null,
  kits       jsonb not null,               -- necessário por medida: [etapa, medida, quantidade]
  lack       jsonb not null,               -- o que falta por medida: [etapa, medida, quantidade, impede]
  alloc      jsonb not null,               -- por volume: [volume, necessário, já destinado, alocado agora, impede]
  first_on   date, ready_on date,          -- datas de recebimento do primeiro e do último volume que atendem a torre
  updated_at timestamptz not null default now(),
  foreign key (project_id, tower_id) references public.towers(project_id, id)
);
create index on public.tower_aptitude (project_id);
alter table public.tower_aptitude enable row level security;
revoke all on public.tower_aptitude from anon, authenticated;
grant select on public.tower_aptitude to authenticated;
create policy project_read on public.tower_aptitude for select to authenticated using (private.can_view(project_id));

/*
  Regra: as torres são percorridas na ordem da linha. Vêm antes as que já estão montadas ou em montagem e as que já têm todo o material destinado.
  1ª volta: a torre que fecha com o saldo leva os volumes dela. A que não fecha não leva nada.
  2ª volta: o que sobrou é dividido entre as pendentes, na mesma ordem. Assim cada volume conta para uma torre só.
  Só entra volume no pátio, sem divergência e sem reserva para outra torre. O pino limita as estaiadas quando a posição está cadastrada.
*/
create function private.refresh_aptitude(p_project uuid) returns void language plpgsql security definer set search_path = '' as $$
declare free integer[]; r record; v_alloc integer[]; v_block boolean[]; ok boolean; k integer; n integer := 0; q integer; nv integer;
begin
  perform pg_advisory_xact_lock(hashtext('aptitude' || p_project::text));
  create temp table _n on commit drop as select * from private.tower_needs(p_project);
  create temp table _v on commit drop as select z.volume_id, null::text pin, row_number() over (order by z.volume_id)::integer i, o.stage, pv.measure_m, 0 free, 0 per
    from (select distinct volume_id from pg_temp._n) z join public.packaging_volumes pv on pv.id = z.volume_id join public.config_options o on o.id = pv.category_id;
  select count(*) into nv from pg_temp._v;
  update pg_temp._v v set free = f.n from (select l.packaging_volume_id id, count(*) n from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
       and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1) f where f.id = v.volume_id;
  insert into pg_temp._v select null, s.tower_type, nv + row_number() over (order by s.tower_type)::integer, 'pin', null, min(floor(coalesce(l.got,0) / s.per_stub))::integer, max(s.stubs_per_tower)
    from public.stub_items s join public.tower_types tt on tt.project_id = s.project_id and tt.code = s.tower_type and tt.family = 'guyed'
    left join (select upper(info->>'type') code, upper(info->>'position') position, sum(quantity) got from public.volume_labels where project_id = p_project and kind = 'stub' and state <> 'written_off' and divergence is null group by 1, 2) l on l.code = s.tower_type and l.position = s.position
   where s.project_id = p_project group by s.tower_type;
  select coalesce(array_agg(v.free order by v.i), '{}') into free from pg_temp._v v;
  analyze pg_temp._n; analyze pg_temp._v;

  create temp table _o (seq integer, tower_id uuid, apt boolean, idx integer[], miss integer[], alloc integer[], block boolean[]) on commit drop;
  for r in
    with x as (select n.tower_id, n.ord, v.i, (n.needed - n.received)::integer m from pg_temp._n n join pg_temp._v v using (volume_id)),
    t as (select x.tower_id, min(x.ord) ord, sum(x.m) m, coalesce(array_agg(x.i order by x.i) filter (where x.m > 0), '{}') idx, coalesce(array_agg(x.m order by x.i) filter (where x.m > 0), '{}') miss from x group by 1)
    select t.tower_id, case when p.i is null then t.idx else t.idx || p.i end idx, case when p.i is null then t.miss else t.miss || p.per end miss
      from t join public.towers w on w.id = t.tower_id join public.lots lo on lo.id = w.lot_id
      join public.tower_revisions tr on tr.tower_id = t.tower_id join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.tower_types tt on tt.id = tr.tower_type_id
      left join pg_temp._v p on p.pin = tt.code left join public.assembly_records a on a.tower_id = t.tower_id left join public.config_options s on s.id = a.status_id
     order by coalesce(s.stage in ('in_progress','done'), false) desc, (t.m = 0) desc, lo.code, t.ord
  loop
    ok := true; v_block := '{}'; v_alloc := '{}'; n := n + 1;
    for k in 1 .. cardinality(r.idx) loop v_block[k] := free[r.idx[k]] < r.miss[k]; ok := ok and not v_block[k]; v_alloc[k] := 0; end loop;
    if ok then for k in 1 .. cardinality(r.idx) loop free[r.idx[k]] := free[r.idx[k]] - r.miss[k]; end loop; v_alloc := r.miss; end if;
    insert into pg_temp._o values (n, r.tower_id, ok, r.idx, r.miss, v_alloc, v_block);
  end loop;
  for r in select * from pg_temp._o where not apt order by seq loop
    v_alloc := r.alloc; n := n + 1;
    for k in 1 .. cardinality(r.idx) loop q := least(greatest(free[r.idx[k]], 0), r.miss[k]); v_alloc[k] := q; free[r.idx[k]] := free[r.idx[k]] - q; end loop;
    update pg_temp._o set alloc = v_alloc, seq = n where tower_id = r.tower_id;
  end loop;

  analyze pg_temp._o;
  insert into public.tower_aptitude as z (tower_id, project_id, seq, apt, needed, allocated, kits, lack, alloc, first_on, ready_on)
  with a as (select o.tower_id, o.seq, u.i, u.miss, u.alloc, u.block from pg_temp._o o cross join lateral unnest(o.idx, o.miss, o.alloc, o.block) u(i, miss, alloc, block)),
  -- Data de cada volume alocado: o saldo é consumido do recebimento mais antigo para o mais novo, na ordem do cálculo.
  c as (select a.tower_id, a.i, sum(a.alloc) over (partition by a.i order by a.seq) hi, a.alloc from a where a.alloc > 0),
  u as (select v.i, rc.received_on, row_number() over (partition by v.i order by rc.received_on, l.label_code) rn from public.volume_labels l join pg_temp._v v on v.volume_id = l.packaging_volume_id join public.inventory_receipts rc on rc.id = l.receipt_id
         where l.project_id = p_project and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null)),
  d as (select c.tower_id, min(f.received_on) first_on, max(g.received_on) last_on from c join u f on f.i = c.i and f.rn = c.hi - c.alloc + 1 join u g on g.i = c.i and g.rn = c.hi group by 1
        union all select s.tower_id, min(rc.received_on), max(rc.received_on) from public.inventory_reservations s join public.volume_labels l on l.id = s.volume_label_id and l.packaging_volume_id is not null and l.divergence is null join public.inventory_receipts rc on rc.id = l.receipt_id where s.project_id = p_project and s.released_at is null group by 1),
  dd as (select tower_id, min(first_on) first_on, max(last_on) last_on from d group by 1),
  -- Todos os volumes da torre, com o que já estava destinado e o que o cálculo alocou.
  f as (select n.tower_id, n.volume_id, v.i, v.stage, v.measure_m, n.needed::integer need, n.received::integer got, coalesce(a.alloc,0) alloc, coalesce(a.block,false) block from pg_temp._n n join pg_temp._v v using (volume_id) left join a on a.tower_id = n.tower_id and a.i = v.i
        union all select a.tower_id, null, v.i, v.stage, null, a.miss, 0, a.alloc, a.block from a join pg_temp._v v on v.i = a.i and v.pin is not null),
  g as (select tower_id, stage, measure_m, max(need) need, sum(need - got - alloc) miss, bool_or(block) block from f group by 1, 2, 3)
  select o.tower_id, p_project, o.seq, o.apt, h.need, h.have, k.kits, k.lack, h.alloc, dd.first_on, case when o.apt then dd.last_on end
    from pg_temp._o o join (select tower_id, jsonb_agg(jsonb_build_array(stage, measure_m, need) order by stage, measure_m) kits, coalesce(jsonb_agg(jsonb_build_array(stage, measure_m, miss, block) order by array_position(array['base','pin','extension','mast','leg'], stage), measure_m) filter (where miss > 0), '[]') lack from g group by 1) k using (tower_id)
    join (select tower_id, sum(need) need, sum(got + alloc) have, jsonb_agg(jsonb_build_array(volume_id, need, got, alloc, block) order by i) filter (where volume_id is not null) alloc from f group by 1) h using (tower_id)
    left join dd using (tower_id)
  on conflict (tower_id) do update set seq = excluded.seq, apt = excluded.apt, needed = excluded.needed, allocated = excluded.allocated, kits = excluded.kits, lack = excluded.lack, alloc = excluded.alloc, first_on = excluded.first_on, ready_on = excluded.ready_on, updated_at = now()
   where (z.seq, z.apt, z.needed, z.allocated, z.kits, z.lack, z.alloc, z.first_on, z.ready_on) is distinct from (excluded.seq, excluded.apt, excluded.needed, excluded.allocated, excluded.kits, excluded.lack, excluded.alloc, excluded.first_on, excluded.ready_on);
  delete from public.tower_aptitude where project_id = p_project and tower_id not in (select tower_id from pg_temp._o);
  drop table pg_temp._n; drop table pg_temp._v; drop table pg_temp._o;
end $$;

-- Qualquer gravação que mexa em volumes, reservas, composição, montagem ou pinos marca o projeto. O cálculo roda uma vez, no fim da mesma transação.
create table private.aptitude_queue (project_id uuid not null, xid xid8 not null default pg_current_xact_id(), primary key (project_id, xid));
alter table private.aptitude_queue enable row level security;
create function private.run_aptitude() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from private.aptitude_queue where project_id = new.project_id and xid = new.xid;
  perform private.refresh_aptitude(new.project_id); return null;
end $$;
create constraint trigger run_aptitude after insert on private.aptitude_queue deferrable initially deferred for each row execute function private.run_aptitude();
create function private.mark_aptitude() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.aptitude_queue (project_id) select distinct project_id from changed on conflict do nothing; return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['volume_labels','inventory_reservations','tower_compositions','assembly_records','stub_items'] loop
    execute format('create trigger aptitude_insert after insert on public.%I referencing new table as changed for each statement execute function private.mark_aptitude()', t);
    execute format('create trigger aptitude_update after update on public.%I referencing new table as changed for each statement execute function private.mark_aptitude()', t);
    execute format('create trigger aptitude_delete after delete on public.%I referencing old table as changed for each statement execute function private.mark_aptitude()', t);
  end loop;
end $$;

-- Situação operacional única, usada no mapa, no 3D, no painel e nos relatórios.
create function public.line_status(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (
    select t.id, coalesce(a.apt, false) apt, a.needed, a.allocated, a.kits, a.lack, a.first_on, a.ready_on, a.updated_at, tt.code type,
           case when s.stage = 'done' then 'done' when s.stage = 'in_progress' then 'assembly' when s.stage = 'pending_issue' then 'pending' when a.apt then 'apt' when coalesce(a.allocated,0) > 0 then 'pending' else 'none' end situation
      from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.towers t on t.id = tr.tower_id join public.tower_types tt on tt.id = tr.tower_type_id
      left join public.tower_aptitude a on a.tower_id = t.id left join public.assembly_records r on r.tower_id = t.id left join public.config_options s on s.id = r.status_id
     where tr.project_id = p_project and tr.change_kind <> 'removed'),
  g as (select t.type, x->>0 volume_id, sum((x->>1)::integer - (x->>2)::integer - (x->>3)::integer) missing, count(*) filter (where (x->>1)::integer > (x->>2)::integer + (x->>3)::integer) towers, count(*) filter (where (x->>4)::boolean) blocks
          from t join public.tower_aptitude a on a.tower_id = t.id cross join lateral jsonb_array_elements(a.alloc) x where not t.apt and t.situation <> 'done' group by 1, 2
        union all select t.type, null, sum((x->>2)::integer), count(*), count(*) filter (where (x->>3)::boolean) from t cross join lateral jsonb_array_elements(t.lack) x where x->>0 = 'pin' and not t.apt and t.situation <> 'done' group by 1)
  select case when private.can_view(p_project) then jsonb_build_object(
    'towers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 's', situation, 'apt', apt, 'need', coalesce(needed,0), 'have', coalesce(allocated,0), 'kits', coalesce(kits,'[]'), 'lack', coalesce(lack,'[]'), 'first_on', first_on, 'ready_on', ready_on)) from t), '[]'),
    'gaps', coalesce((select jsonb_agg(jsonb_build_object('type', g.type, 'volume_id', g.volume_id, 'label', coalesce(v.label, 'Pino'), 'missing', g.missing, 'towers', g.towers, 'blocks', g.blocks, 'weight', v.weight_kg) order by g.blocks desc, g.missing desc) from g left join public.packaging_volumes v on v.id = g.volume_id::uuid where g.missing > 0), '[]'),
    'updated_at', (select max(updated_at) from t),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'guyed', tt.family = 'guyed', 'mast', tt.composition_params ? 'mast_base_m', 'shape', tt.composition_params->'shape',
        'matrix', (select case when bool_or(r.status = 'effective') then 'effective' when bool_or(r.status = 'review') then 'review' end from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id),
        'rules', (select count(*) from public.composition_rules where tower_type_id = tt.id), 'waiting', (select count(*) from public.composition_rules where tower_type_id = tt.id and approved_at is null),
        'pending', (select count(*) from public.pending_entries p where p.project_id = p_project and p.type = tt.code),
        'received', (select count(*) from public.volume_labels l join public.packaging_volumes pv on pv.id = l.packaging_volume_id join public.packaging_matrix_revisions r on r.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id and l.state <> 'written_off'))) from public.tower_types tt where tt.project_id = p_project), '[]')) end $$;

-- ================================================================ consumo
create function private.consume(l public.volume_labels, p_tower uuid, p_reason text, p_at timestamptz) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.log_move(l, 'consumption', null, p_tower, null, p_reason, p_at);
  update public.volume_labels set state = 'consumed', version = version + 1 where id = l.id;
end $$;
-- Registro avulso, para cabos, isoladores e outros materiais que não são volume de torre. O estorno volta para "no canteiro".
create function public.consume_volume(p_label uuid, p_undo boolean, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare l public.volume_labels; v_tower uuid;
begin
  l := private.lock_label(p_label, 'assembly.record');
  select tower_id into v_tower from public.shipment_items where volume_label_id = l.id and state = 'active';
  if p_undo then
    if l.state <> 'consumed' then raise exception 'Este volume não está consumido.' using errcode = 'P0001'; end if;
    if coalesce(btrim(p_reason),'') = '' then raise exception 'Informe a justificativa do ajuste.' using errcode = 'P0001'; end if;
    perform private.log_move(l, 'adjustment', null, v_tower, null, 'Estorno de consumo: ' || p_reason); update public.volume_labels set state = 'delivered', version = version + 1 where id = l.id;
  else
    if l.state <> 'delivered' then raise exception 'Só é possível consumir material recebido no canteiro.' using errcode = 'P0001'; end if;
    perform private.consume(l, v_tower, coalesce(p_reason,''), now());
  end if;
end $$;
-- Torre concluída consome os volumes dela que chegaram ao canteiro. Reabrir a montagem devolve à situação anterior, com registro.
create function private.consume_tower() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_new text; v_old text; l public.volume_labels;
begin
  select stage into v_new from public.config_options where id = new.status_id; select stage into v_old from public.config_options where id = old.status_id;
  if v_new = 'done' and v_old is distinct from 'done' then
    for l in select q.* from public.volume_labels q join public.shipment_items i on i.volume_label_id = q.id and i.state = 'active' where i.tower_id = new.tower_id and q.state = 'delivered' and q.packaging_volume_id is not null order by q.id for update of q loop
      perform private.consume(l, new.tower_id, 'Montagem concluída', (new.finished_on + time '12:00') at time zone 'America/Sao_Paulo'); end loop;
  elsif v_old = 'done' and v_new <> 'done' then
    for l in select q.* from public.volume_labels q join public.shipment_items i on i.volume_label_id = q.id and i.state = 'active' where i.tower_id = new.tower_id and q.state = 'consumed' and q.packaging_volume_id is not null order by q.id for update of q loop
      perform private.log_move(l, 'adjustment', null, new.tower_id, null, 'Montagem reaberta'); update public.volume_labels set state = 'delivered', version = version + 1 where id = l.id; end loop;
  end if;
  return null;
end $$;
create trigger consume_tower after update of status_id on public.assembly_records for each row when (old.status_id is distinct from new.status_id) execute function private.consume_tower();

-- A chegada ao canteiro passa a constar no livro de movimentações, como as demais etapas.
create function private.log_delivery() returns trigger language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  select tower_id, shipment_id into i from public.shipment_items where volume_label_id = new.id and state = 'active';
  if i.shipment_id is not null then perform private.log_move(new, 'delivery', null, i.tower_id, i.shipment_id); end if; return null;
end $$;
create trigger log_delivery after update of state on public.volume_labels for each row when (old.state = 'shipped' and new.state = 'delivered') execute function private.log_delivery();

-- ================================================================ estoque consolidado: uma linha por material, somada dos mesmos volumes da consulta individual
create function public.stock_summary(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with l as (
    select case when l.packaging_volume_id is not null then 'V:' || l.packaging_volume_id else coalesce(private.item_key(l), 'E:' || coalesce(l.description,'')) end key, l.*, (l.divergence is not null or l.inner_check = 'divergent') bad, r.id is not null held
      from public.volume_labels l left join public.inventory_reservations r on r.volume_label_id = l.id and r.released_at is null where l.project_id = p_project and l.state <> 'written_off'),
  g as (select key, (array_agg(packaging_volume_id))[1] volume_id, coalesce((array_agg(kind))[1], 'steel') kind, max(description) description, max(info->>'type') t, max(info->>'code') code, (array_agg(category_id))[1] category_id, max(unit) unit, count(*) labels,
      sum(quantity) received, coalesce(sum(quantity) filter (where state in ('received','stored') and not held and not bad),0) free, coalesce(sum(quantity) filter (where state in ('received','stored','picked') and (held or state = 'picked') and not bad),0) reserved,
      coalesce(sum(quantity) filter (where state in ('received','stored','picked') and bad),0) divergent, coalesce(sum(quantity) filter (where state = 'shipped'),0) transit, coalesce(sum(quantity) filter (where state = 'delivered'),0) site, coalesce(sum(quantity) filter (where state = 'consumed'),0) consumed,
      coalesce(sum(quantity) filter (where state in ('received','stored','picked')),0) balance, coalesce(sum(weight_kg) filter (where state in ('received','stored','picked')),0) weight, count(distinct location_id) filter (where state in ('received','stored','picked')) places,
      count(*) filter (where location_id is null and state in ('received','picked')) loose from l group by key)
  select case when private.can_view(p_project) then coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'volume_id', g.volume_id, 'kind', g.kind, 'label', coalesce(v.label, nullif(g.description,''), o.label, 'Não identificado'), 'type', coalesce(tt.code, g.t), 'group', o.label, 'code', g.code, 'sap', c.sap, 'unit', g.unit, 'labels', g.labels,
      'received', g.received, 'free', g.free, 'reserved', g.reserved, 'divergent', g.divergent, 'transit', g.transit, 'site', g.site, 'consumed', g.consumed, 'balance', g.balance, 'weight', g.weight, 'places', g.places, 'loose', g.loose) order by g.kind, tt.code, o.sort_order, v.measure_m, v.volume_index, g.description), '[]') end
    from g left join public.packaging_volumes v on v.id = g.volume_id left join public.packaging_matrix_revisions mr on mr.id = v.matrix_revision_id left join public.packaging_matrices m on m.id = mr.matrix_id left join public.tower_types tt on tt.id = m.tower_type_id
    left join public.config_options o on o.id = g.category_id left join public.item_codes c on c.project_id = p_project and c.item = case when v.id is null then g.key else 'V:' || v.configuration end $$;

-- Consulta individual: ganha fornecedor, romaneio, código, busca por eles e o filtro pelo material da consulta consolidada.
do $$ declare d text; begin
  select pg_get_functiondef('public.search_labels(uuid, jsonb)'::regprocedure) into d;
  d := replace(d, 'rc.invoice_number invoice,', 'rc.invoice_number invoice, l.romaneio, sp.name supplier, coalesce(ic.sap, l.info->>''code'') item_code, l.kind,');
  d := replace(d, 'left join public.packaging_volumes pv on pv.id = l.packaging_volume_id', 'left join public.companies sp on sp.id = rc.supplier_id left join public.packaging_volumes pv on pv.id = l.packaging_volume_id left join public.item_codes ic on ic.project_id = l.project_id and ic.item = case when pv.id is null then private.item_key(l) else ''V:'' || pv.configuration end');
  d := replace(d, 'or rc.invoice_number ilike q', 'or rc.invoice_number ilike q or l.romaneio ilike q or sp.name ilike q or lc.path ilike q or l.info->>''code'' ilike q or ic.sap ilike q');
  d := replace(d, 'and case coalesce(f->>''view'','''')', 'and (coalesce(f->>''item'','''') = '''' or (l.packaging_volume_id is null and coalesce(private.item_key(l), ''E:'' || coalesce(l.description,'''')) = f->>''item'')) and case coalesce(f->>''view'','''') when ''transit'' then l.state = ''shipped'' when ''site'' then l.state = ''delivered'' when ''consumed'' then l.state = ''consumed''');
  if d not like '%item_code%' or d not like '%companies sp%' or d not like '%or sp.name ilike q%' or d not like '%f->>''item''%' then raise exception 'A consulta de volumes não foi atualizada.'; end if;
  execute d;
  select pg_get_functiondef('public.volumes_overview(uuid)'::regprocedure) into d;
  d := replace(d, 'count(*) filter (where l.state in (''shipped'',''delivered'',''consumed'')) shipped', 'count(*) filter (where l.state in (''shipped'',''delivered'',''consumed'')) shipped, count(*) filter (where l.state in (''delivered'',''consumed'')) delivered, count(*) filter (where l.state = ''consumed'') consumed');
  d := replace(d, '''shipped'', coalesce(l.shipped,0)', '''shipped'', coalesce(l.shipped,0), ''delivered'', coalesce(l.delivered,0), ''consumed'', coalesce(l.consumed,0)');
  if d not like '%) consumed%' or d not like '%l.consumed%' then raise exception 'A consulta de saldo não foi atualizada.'; end if;
  execute d;
end $$;

-- ================================================================ ficha da torre: alocação, localização e histórico de movimentações
create function public.tower_materials(p_tower uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (select t.id, t.project_id from public.towers t where t.id = p_tower and private.can_view(t.project_id)),
  a as (select (x->>0)::uuid volume_id, (x->>1)::integer needed, (x->>2)::integer held, (x->>3)::integer alloc, (x->>4)::boolean block from t join public.tower_aptitude z on z.tower_id = t.id cross join lateral jsonb_array_elements(z.alloc) x),
  -- Volumes já destinados à torre e, para o que o cálculo alocou, os livres mais antigos do mesmo tipo.
  l as (
    select l.packaging_volume_id volume_id, l.id, l.state, l.location_id, true held, 0::bigint rn from t join public.inventory_reservations r on r.tower_id = t.id and r.released_at is null join public.volume_labels l on l.id = r.volume_label_id
    union all select * from (select l.packaging_volume_id, l.id, l.state, l.location_id, false, row_number() over (partition by l.packaging_volume_id order by l.location_id is null, rc.received_on, l.label_code) from t join public.volume_labels l on l.project_id = t.project_id join a on a.volume_id = l.packaging_volume_id and a.alloc > 0 join public.inventory_receipts rc on rc.id = l.receipt_id
       where l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null and not exists (select 1 from public.inventory_reservations r where r.volume_label_id = l.id and r.released_at is null)) q where q.row_number <= (select alloc from a where a.volume_id = q.packaging_volume_id)),
  w as (select l.volume_id, case when l.state = 'shipped' then 'Em trânsito' when l.state = 'delivered' then 'No canteiro' when l.state = 'consumed' then 'Consumido na torre' else coalesce((select concat_ws(' / ', b.code, c.code) from public.inventory_locations c left join public.inventory_locations b on b.id = c.parent_id where c.id = l.location_id), 'Pátio, sem local') end place, count(*) n from l group by 1, 2)
  select jsonb_build_object(
    'volumes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'group', o.label, 'pieces', v.pieces, 'weight', v.weight_kg, 'needed', a.needed, 'held', a.held, 'alloc', a.alloc, 'missing', a.needed - a.held - a.alloc, 'block', a.block,
        'places', coalesce((select jsonb_agg(jsonb_build_array(w.place, w.n) order by w.n desc, w.place) from w where w.volume_id = v.id), '[]')) order by (a.needed = a.held + a.alloc), o.sort_order, v.measure_m, v.configuration, v.volume_index) from a join public.packaging_volumes v on v.id = a.volume_id join public.config_options o on o.id = v.category_id), '[]'),
    'moves', coalesce((select jsonb_agg(to_jsonb(z)) from (select (m.occurred_at at time zone 'America/Sao_Paulo')::date "on", m.kind, count(*) n, s.number shipment, s.destination, max(u.full_name) "by", max(m.occurred_at) at, min(m.reason) reason
        from t join public.inventory_movements m on m.tower_id = t.id left join public.shipments s on s.id = m.shipment_id left join public.users_profiles u on u.id = m.created_by group by 1, 2, 4, 5 order by 7 desc limit 200) z), '[]')) from t $$;

-- ================================================================ posição da linha no mapa e forma do tipo no 3D
create function public.set_project_crs(p_project uuid, p_epsg integer) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(p_project, 'project.manage');
  update public.projects set crs_epsg = p_epsg, crs_confirmed_by = case when p_epsg is not null then auth.uid() end, crs_confirmed_at = case when p_epsg is not null then now() end where id = p_project;
end $$;
-- Medidas do desenho da fábrica, informadas pela engenharia. Sem elas, o 3D usa proporções ilustrativas e avisa.
create function public.set_tower_shape(p_type uuid, p_shape jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type;
  perform private.require(v_project, 'engineering.approve');
  if exists (select 1 from jsonb_each_text(p_shape) x where x.key not in ('base_m','arm_m','waist_m','guy_m') or x.value !~ '^[0-9]+(\.[0-9]+)?$' or x.value::numeric not between 0.3 and 120) then raise exception 'Informe medidas em metros, entre 0,3 e 120.' using errcode = 'P0001'; end if;
  update public.tower_types set composition_params = case when p_shape = '{}' then composition_params - 'shape' else composition_params || jsonb_build_object('shape', p_shape) end where id = p_type;
end $$;

-- ================================================================ privilégios e primeiro cálculo
revoke all on function private.refresh_aptitude(uuid), private.run_aptitude(), private.mark_aptitude(), private.consume(public.volume_labels, uuid, text, timestamptz), private.consume_tower(), private.log_delivery() from public, anon, authenticated;
revoke all on function public.line_status(uuid), public.consume_volume(uuid, boolean, text), public.stock_summary(uuid), public.tower_materials(uuid), public.set_project_crs(uuid, integer), public.set_tower_shape(uuid, jsonb) from public, anon;
grant execute on function public.line_status(uuid), public.consume_volume(uuid, boolean, text), public.stock_summary(uuid), public.tower_materials(uuid), public.set_project_crs(uuid, integer), public.set_tower_shape(uuid, jsonb) to authenticated;
do $$ declare p uuid; begin for p in select id from public.projects loop perform private.refresh_aptitude(p); end loop; end $$;
