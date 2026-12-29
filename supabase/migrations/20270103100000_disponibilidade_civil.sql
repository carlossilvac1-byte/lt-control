-- LT Control · Disponibilidade de fundação separada da montagem. O pino passa a ser calculado pelos mastros da engenharia e controlado em saldo próprio.
-- Nada é apagado: recebimentos, saídas, posições de stub e apontamentos anteriores continuam gravados.

create function private.patch(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql set search_path = '' as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if position(p_from in d) = 0 then raise exception 'Trecho não encontrado em %: %', p_fn, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $$;

-- ================================================================ engenharia: mastros e pinos por torre
-- O modelo do pino passa a ser um dado do tipo de torre. As quantidades digitadas no cadastro antigo não são aproveitadas: quem define é o número de mastros.
update public.tower_types t set composition_params = t.composition_params || jsonb_build_object('pin', s.pin)
  from (select project_id, tower_type, min(position) pin from public.stub_items where position ~ '^PINO' group by 1, 2 having count(*) = 1) s where s.project_id = t.project_id and s.tower_type = upper(t.code) and t.family = 'guyed';

/*
  O que cada torre da lista vigente precisa para a fundação, só com o que está cadastrado:
  mastros: colunas de mastro da lista; sem elas, a quantidade informada no tipo. Pinos: mastros x pinos por mastro (1, salvo cadastro diferente).
  Faltando um dado, a torre não é calculada e "issue" diz o que cadastrar.
*/
create function private.civil_base(p_project uuid) returns table (tower_id uuid, ord integer, type_id uuid, code text, guyed boolean, masts integer, per_mast integer, pin text, pins integer, issue text) language sql stable security definer set search_path = '' as $$
  with t as (
    select tr.tower_id, row_number() over (order by lo.code, tr.line_order)::integer ord, tt.id type_id, upper(tt.code) code, coalesce(tt.family = 'guyed', false) guyed, tt.composition_params cp, (coalesce(tr.mast_e_m,0) > 0)::integer + (coalesce(tr.mast_f_m,0) > 0)::integer filled
      from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.towers w on w.id = tr.tower_id join public.lots lo on lo.id = w.lot_id left join public.tower_types tt on tt.id = tr.tower_type_id
     where tr.project_id = p_project and tr.change_kind <> 'removed'),
  m as (select t.*, greatest(max(filled) over (partition by type_id), coalesce((cp->>'masts')::integer, 0)) want from t),
  k as (select distinct upper(btrim(cp->>'pin')) pin from t where coalesce(cp->>'pin','') <> '' union select distinct upper(btrim(info->>'position')) from public.volume_labels where project_id = p_project and kind = 'stub' and state <> 'written_off' and upper(info->>'position') ~ '^PINO'),
  n as (select m.*, case when filled = want or (filled = 0 and cp ? 'masts') then nullif(want, 0) end masts, coalesce((cp->>'pins_per_mast')::integer, 1) per,
          coalesce(nullif(upper(btrim(cp->>'pin')),''), case (select count(*) from k) when 0 then 'PINO' when 1 then (select min(k.pin) from k) end) model from m)
  select tower_id, ord, type_id, code, guyed, case when guyed then masts end, case when guyed then per end, case when guyed then model end, case when guyed then masts * per end,
         case when type_id is null then 'Tipo de torre não informado na lista de construção.'
              when guyed and want = 0 then 'Informe quantos mastros tem o tipo ' || code || '.'
              when guyed and masts is null then 'Mastro sem altura na lista de construção.'
              when guyed and model is null then 'Informe o modelo do pino do tipo ' || code || '.'
              when not guyed and not exists (select 1 from public.stub_items s where s.project_id = p_project and s.tower_type = n.code and s.position !~ '^PINO') then 'Cadastre as posições de stub do tipo ' || code || '.' end from n $$;

create table public.tower_civil (
  tower_id   uuid primary key,
  project_id uuid not null,
  apt        boolean not null,
  needed     integer not null, allocated integer not null, shipped integer not null,
  masts      integer, pins integer,
  items      jsonb not null,               -- por item: [nome, 'pin' ou 'stub', necessário, disponível, expedido, impede]
  issue      text,                         -- pendência cadastral que impede o cálculo
  updated_at timestamptz not null default now(),
  foreign key (project_id, tower_id) references public.towers(project_id, id)
);
create index on public.tower_civil (project_id);
alter table public.tower_civil enable row level security;
revoke all on public.tower_civil from anon, authenticated;
grant select on public.tower_civil to authenticated;
create policy project_read on public.tower_civil for select to authenticated using (private.can_view(project_id));

-- ================================================================ motor: montagem e fundação na mesma passada, com um único saldo de pinos
/*
  Montagem: torres na ordem da linha, primeiro as que já têm todo o material destinado. A que fecha leva os volumes e os pinos dela.
  Fundação: os pinos restantes e os stubs vão para as demais, na mesma ordem. Torre apta para montagem já tem os pinos, então nunca aparece sem eles na fundação.
  Pino é saldo do projeto, por modelo: não precisa ter sido recebido para um tipo de torre. Pino e stub que saíram do Hub continuam atendendo torres, como expedidos.
  O apontamento de execução da obra não interfere em nada aqui.
*/
create or replace function private.refresh_aptitude(p_project uuid) returns void language plpgsql security definer set search_path = '' as $$
declare free integer[]; cfree integer[]; r record; v_alloc integer[]; v_block boolean[]; ok boolean; k integer; n integer := 0; q integer; pb boolean;
begin
  perform pg_advisory_xact_lock(hashtext('aptitude' || p_project::text));
  create temp table _b on commit drop as select * from private.civil_base(p_project);
  create temp table _n on commit drop as select * from private.tower_needs(p_project);
  create temp table _v on commit drop as select z.volume_id, row_number() over (order by z.volume_id)::integer i, o.stage, pv.measure_m, 0 free
    from (select distinct volume_id from pg_temp._n) z join public.packaging_volumes pv on pv.id = z.volume_id join public.config_options o on o.id = pv.category_id;
  update pg_temp._v v set free = f.n from (select l.packaging_volume_id id, count(*) n from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
       and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1) f where f.id = v.volume_id;
  select coalesce(array_agg(v.free order by v.i), '{}') into free from pg_temp._v v;

  -- Itens de fundação e saldo: "got" é o recebido sem torre definida; "gone", a parte dele que já saiu do Hub.
  create temp table _c on commit drop as select c.*, row_number() over (order by c.kind, c.type, c.sort, c.label)::integer i, 0 got, 0 gone from (
    select distinct 'pin' kind, '' type, b.pin label, 0 sort, 0 per from pg_temp._b b where b.pins > 0 and b.pin is not null
    union all select 'stub', s.tower_type, s.position, s.sort_order, s.per_stub * s.stubs_per_tower from public.stub_items s where s.project_id = p_project and s.position !~ '^PINO') c;
  create temp table _l on commit drop as
  select c.i, x.tower_id, sum(l.quantity)::integer q, coalesce(sum(l.quantity) filter (where l.state in ('shipped','delivered','consumed')), 0)::integer out
    from public.volume_labels l join pg_temp._c c on c.label = upper(btrim(l.info->>'position')) and (c.kind = 'pin' or c.type = upper(btrim(l.info->>'type')))
    left join public.shipment_items x on x.volume_label_id = l.id and x.state = 'active'
   where l.project_id = p_project and l.kind = 'stub' and l.state <> 'written_off' and l.divergence is null group by 1, 2;
  update pg_temp._c c set got = l.q, gone = l.out from pg_temp._l l where l.i = c.i and l.tower_id is null;
  select coalesce(array_agg(c.got order by c.i), '{}') into cfree from pg_temp._c c;
  create temp table _x on commit drop as
  select b.tower_id, c.i, z.need, least(z.need, coalesce(l.q, 0)) held, least(z.need, coalesce(l.out, 0)) out, 0 give, 0 seq
    from pg_temp._b b join pg_temp._c c on (c.kind = 'pin' and b.guyed and c.label = b.pin) or (c.kind = 'stub' and c.type = b.code) cross join lateral (select case when c.kind = 'pin' then b.pins else c.per end need) z
    left join pg_temp._l l on l.i = c.i and l.tower_id = b.tower_id where z.need > 0;
  create index on pg_temp._x (tower_id); analyze pg_temp._b; analyze pg_temp._n; analyze pg_temp._v; analyze pg_temp._x;

  create temp table _o (seq integer, tower_id uuid, apt boolean, idx integer[], miss integer[], alloc integer[], block boolean[]) on commit drop;
  for r in
    with x as (select n.tower_id, v.i, (n.needed - n.received)::integer m from pg_temp._n n join pg_temp._v v using (volume_id)),
    t as (select x.tower_id, sum(x.m) m, coalesce(array_agg(x.i order by x.i) filter (where x.m > 0), '{}') idx, coalesce(array_agg(x.m order by x.i) filter (where x.m > 0), '{}') miss from x group by 1)
    select t.*, b.guyed and (b.issue is not null) unknown, p.i pin, coalesce(p.need - p.held, 0) pm from t join pg_temp._b b using (tower_id)
      left join lateral (select x.* from pg_temp._x x join pg_temp._c c on c.i = x.i and c.kind = 'pin' where x.tower_id = t.tower_id) p on true order by (t.m = 0) desc, b.ord
  loop
    ok := not r.unknown; v_block := '{}'; v_alloc := '{}'; n := n + 1; pb := r.pin is not null and cfree[r.pin] < r.pm; ok := ok and not pb;
    for k in 1 .. cardinality(r.idx) loop v_block[k] := free[r.idx[k]] < r.miss[k]; ok := ok and not v_block[k]; v_alloc[k] := 0; end loop;
    if ok then
      for k in 1 .. cardinality(r.idx) loop free[r.idx[k]] := free[r.idx[k]] - r.miss[k]; end loop; v_alloc := r.miss;
      if r.pm > 0 then cfree[r.pin] := cfree[r.pin] - r.pm; update pg_temp._x set give = r.pm, seq = n where tower_id = r.tower_id and i = r.pin; end if;
    end if;
    insert into pg_temp._o values (n, r.tower_id, ok, r.idx, r.miss, v_alloc, v_block);
  end loop;
  -- Fundação: a torre que fecha leva tudo; o que sobra é dividido entre as pendentes, na ordem da linha.
  for r in select 1 pass, x.tower_id, array_agg(x.i order by x.i) idx, array_agg(x.need - x.held - x.give order by x.i) miss from pg_temp._x x join pg_temp._b b using (tower_id) left join pg_temp._o o using (tower_id)
            group by x.tower_id, b.ord, o.apt order by coalesce(o.apt, false) desc, sum(x.need - x.held - x.give) = 0 desc, b.ord loop
    ok := true; for k in 1 .. cardinality(r.idx) loop ok := ok and cfree[r.idx[k]] >= r.miss[k]; end loop; continue when not ok;
    for k in 1 .. cardinality(r.idx) loop if r.miss[k] > 0 then n := n + 1; cfree[r.idx[k]] := cfree[r.idx[k]] - r.miss[k]; update pg_temp._x set give = give + r.miss[k], seq = n where tower_id = r.tower_id and i = r.idx[k]; end if; end loop;
  end loop;
  for r in select x.tower_id, x.i, x.need - x.held - x.give miss from pg_temp._x x join pg_temp._b b using (tower_id) where x.need > x.held + x.give order by b.ord, x.i loop
    q := least(greatest(cfree[r.i], 0), r.miss); if q > 0 then n := n + 1; cfree[r.i] := cfree[r.i] - q; update pg_temp._x set give = give + q, seq = n where tower_id = r.tower_id and i = r.i; end if;
  end loop;
  -- Montagem, segunda volta: o saldo de volumes que sobrou vai para as pendentes.
  for r in select * from pg_temp._o where not apt order by seq loop
    v_alloc := r.alloc; n := n + 1;
    for k in 1 .. cardinality(r.idx) loop q := least(greatest(free[r.idx[k]], 0), r.miss[k]); v_alloc[k] := q; free[r.idx[k]] := free[r.idx[k]] - q; end loop;
    update pg_temp._o set alloc = v_alloc, seq = n where tower_id = r.tower_id;
  end loop;

  insert into public.tower_civil as z (tower_id, project_id, apt, needed, allocated, shipped, masts, pins, items, issue)
  with s as (select x.*, c.label, c.kind, c.gone, coalesce(sum(x.give) over (partition by x.i order by x.seq, x.tower_id rows between unbounded preceding and 1 preceding), 0) prior from pg_temp._x x join pg_temp._c c using (i)),
  u as (select s.*, s.held + s.give have, s.out + greatest(0, least(s.give, s.gone - s.prior)) sent from s),
  g as (select tower_id, sum(need)::integer need, sum(have)::integer have, sum(sent)::integer sent, jsonb_agg(jsonb_build_array(label, kind, need, have, sent, have < need) order by i) items from u group by 1)
  select b.tower_id, p_project, b.issue is null and coalesce(g.need > 0 and g.have = g.need, false), coalesce(g.need, 0), coalesce(g.have, 0), coalesce(g.sent, 0), b.masts, b.pins, coalesce(g.items, '[]'), b.issue from pg_temp._b b left join g using (tower_id)
  on conflict (tower_id) do update set apt = excluded.apt, needed = excluded.needed, allocated = excluded.allocated, shipped = excluded.shipped, masts = excluded.masts, pins = excluded.pins, items = excluded.items, issue = excluded.issue, updated_at = now()
   where (z.apt, z.needed, z.allocated, z.shipped, z.masts, z.pins, z.items, z.issue) is distinct from (excluded.apt, excluded.needed, excluded.allocated, excluded.shipped, excluded.masts, excluded.pins, excluded.items, excluded.issue);
  delete from public.tower_civil where project_id = p_project and tower_id not in (select b.tower_id from pg_temp._b b);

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
  -- Todos os volumes da torre, com o que já estava destinado e o que o cálculo alocou. O pino entra como item próprio.
  f as (select n.tower_id, n.volume_id, v.i, v.stage, v.measure_m, n.needed::integer need, n.received::integer got, coalesce(a.alloc,0) alloc, coalesce(a.block,false) block from pg_temp._n n join pg_temp._v v using (volume_id) left join a on a.tower_id = n.tower_id and a.i = v.i
        union all select x.tower_id, null, 0, 'pin', null, x.need, x.held, x.give, x.need > x.held + x.give from pg_temp._x x join pg_temp._c p on p.i = x.i and p.kind = 'pin' join pg_temp._o o on o.tower_id = x.tower_id),
  g as (select tower_id, stage, measure_m, max(need) need, sum(need - got - alloc) miss, bool_or(block) block from f group by 1, 2, 3)
  select o.tower_id, p_project, o.seq, o.apt, h.need, h.have, k.kits, k.lack, h.alloc, dd.first_on, case when o.apt then dd.last_on end
    from pg_temp._o o join (select tower_id, jsonb_agg(jsonb_build_array(stage, measure_m, need) order by stage, measure_m) kits, coalesce(jsonb_agg(jsonb_build_array(stage, measure_m, miss, block) order by array_position(array['base','pin','extension','mast','leg'], stage), measure_m) filter (where miss > 0), '[]') lack from g group by 1) k using (tower_id)
    join (select tower_id, sum(need) need, sum(got + alloc) have, jsonb_agg(jsonb_build_array(volume_id, need, got, alloc, block) order by i) filter (where volume_id is not null) alloc from f group by 1) h using (tower_id)
    left join dd using (tower_id)
  on conflict (tower_id) do update set seq = excluded.seq, apt = excluded.apt, needed = excluded.needed, allocated = excluded.allocated, kits = excluded.kits, lack = excluded.lack, alloc = excluded.alloc, first_on = excluded.first_on, ready_on = excluded.ready_on, updated_at = now()
   where (z.seq, z.apt, z.needed, z.allocated, z.kits, z.lack, z.alloc, z.first_on, z.ready_on) is distinct from (excluded.seq, excluded.apt, excluded.needed, excluded.allocated, excluded.kits, excluded.lack, excluded.alloc, excluded.first_on, excluded.ready_on);
  delete from public.tower_aptitude where project_id = p_project and tower_id not in (select o.tower_id from pg_temp._o o);
  drop table pg_temp._b; drop table pg_temp._n; drop table pg_temp._v; drop table pg_temp._c; drop table pg_temp._l; drop table pg_temp._x; drop table pg_temp._o;
end $$;

-- Execução da obra não entra mais na conta: o apontamento deixa de disparar o cálculo.
drop trigger aptitude_insert on public.assembly_records; drop trigger aptitude_update on public.assembly_records; drop trigger aptitude_delete on public.assembly_records;
create trigger aptitude_insert after insert on public.tower_types referencing new table as changed for each statement execute function private.mark_aptitude();
create trigger aptitude_update after update on public.tower_types referencing new table as changed for each statement execute function private.mark_aptitude();
create trigger aptitude_insert after insert on public.tower_revisions referencing new table as changed for each statement execute function private.mark_aptitude();
create trigger aptitude_insert after insert on public.shipment_items referencing new table as changed for each statement execute function private.mark_aptitude();
create trigger aptitude_update after update on public.shipment_items referencing new table as changed for each statement execute function private.mark_aptitude();

-- Estrutura de um mastro: a coluna do segundo mastro vazia não é pendência.
do $x$ begin perform private.patch('private.recalc(uuid)', '(tt.family = ''guyed'') = (f.field like ''mast%''))', '(tt.family = ''guyed'') = (f.field like ''mast%''))
     and not (f.field = ''mast_f_m'' and tr.mast_f_m is null and not exists (select 1 from public.tower_revisions z where z.revision_id = tr.revision_id and z.tower_type_id = tr.tower_type_id and z.mast_f_m > 0) and (tr.mast_e_m > 0 or tt.composition_params->>''masts'' = ''1''))'); end $x$;

-- "P/ MASTRO" é um conjunto por mastro. Só vale 1 quando a engenharia diz que o tipo tem um mastro; regra já aprovada não muda sozinha.
do $x$ begin perform private.patch('private.suggest_rules(uuid)', '~ ''P/ ?MASTRO'' then 2 else 1 end', '~ ''P/ ?MASTRO'' then coalesce((select max(b.masts) from private.civil_base(p_project) b where b.type_id = cfg.type_id), 2) else 1 end'); end $x$;

create function public.set_tower_foundation(p_project uuid, p_type text, p_guyed boolean, p_masts integer, p_per_mast integer, p_pin text) returns void language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  perform private.require(p_project, 'material.manage');
  select id, family into t from public.tower_types where project_id = p_project and upper(code) = upper(btrim(p_type)) for update;
  if t.id is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  if p_guyed and (coalesce(p_masts,0) not between 1 and 2 or coalesce(p_per_mast,0) not between 1 and 20) then raise exception 'Informe 1 ou 2 mastros e a quantidade de pinos de cada mastro.' using errcode = 'P0001'; end if;
  if p_guyed <> (t.family = 'guyed') then perform private.require(p_project, 'engineering.approve'); end if;
  update public.tower_types set family = case when p_guyed then 'guyed' when family = 'guyed' then 'self_supporting' else family end,
         composition_params = case when p_guyed then composition_params - 'pin' || jsonb_build_object('masts', p_masts, 'pins_per_mast', p_per_mast) || case when coalesce(btrim(p_pin),'') = '' then '{}'::jsonb else jsonb_build_object('pin', upper(btrim(p_pin))) end else composition_params - 'masts' - 'pins_per_mast' - 'pin' end where id = t.id;
  perform private.suggest_rules(p_project); perform private.recalc(p_project);
end $$;

-- Posições de stub. Linha de pino (planilha de detalhamento) vira modelo e quantidade por mastro do tipo, e só se fechar com os mastros da lista.
create or replace function public.save_stub_items(p_project uuid, p_items jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer; w record; v_masts integer; q integer;
begin
  perform private.require(p_project, 'material.manage');
  if exists (select 1 from jsonb_array_elements(p_items) x where coalesce((x->>'per_stub')::integer,0) < 1 or coalesce((x->>'stubs_per_tower')::integer,0) < 1) then raise exception 'Informe a quantidade por stub e por torre em cada posição.' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) x where (x->>'per_stub')::integer > 60 or (x->>'stubs_per_tower')::integer > 20) then raise exception 'Informe quantas peças vão em um stub, e não o total do projeto.' using errcode = 'P0001'; end if;
  for w in select upper(btrim(z->>'type')) type, upper(btrim(z->>'position')) pin, (z->>'per_stub')::integer * (z->>'stubs_per_tower')::integer per from jsonb_array_elements(p_items) z where upper(btrim(z->>'position')) ~ '^PINO' loop
    select max(b.masts) into v_masts from private.civil_base(p_project) b where b.code = w.type;
    q := case when v_masts > 0 and w.per % v_masts = 0 then w.per / v_masts end;
    if v_masts > 0 and q is null then raise exception 'O tipo % tem % mastros na lista, e % pinos por torre não fecham com isso.', w.type, v_masts, w.per using errcode = 'P0001'; end if;
    update public.tower_types set composition_params = composition_params || jsonb_build_object('pin', w.pin) || case when q is null then '{}'::jsonb else jsonb_build_object('pins_per_mast', q) end where project_id = p_project and upper(code) = w.type;
  end loop;
  delete from public.stub_items where project_id = p_project and tower_type in (select distinct upper(btrim(x->>'type')) from jsonb_array_elements(p_items) x);
  insert into public.stub_items (project_id, tower_type, position, main, per_stub, stubs_per_tower, site, sort_order)
  select p_project, upper(btrim(x->>'type')), upper(btrim(x->>'position')), coalesce((x->>'main')::boolean, false), (x->>'per_stub')::integer, (x->>'stubs_per_tower')::integer, coalesce(btrim(x->>'site'),''), i::integer from jsonb_array_elements(p_items) with ordinality z(x, i) where upper(btrim(x->>'position')) !~ '^PINO';
  get diagnostics n = row_count; insert into private.aptitude_queue (project_id) values (p_project) on conflict do nothing; return n;
end $$;

-- ================================================================ consultas
-- Situação da linha: disponibilidade para montagem e para fundação, lado a lado e independentes.
create or replace function public.line_status(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (
    select t.id, coalesce(a.apt, false) apt, a.needed, a.allocated, a.kits, a.lack, a.first_on, a.ready_on, greatest(a.updated_at, c.updated_at) updated_at, upper(tt.code) type, (select planned_on from public.tower_plans q where q.tower_id = t.id) plan, coalesce(ou.n, 0) gone, tt.family = 'guyed' and c.issue is not null blind,
           case when c.tower_id is not null then jsonb_build_object('apt', c.apt, 'need', c.needed, 'have', c.allocated, 'out', c.shipped, 'masts', c.masts, 'pins', c.pins, 'items', c.items, 'issue', c.issue) end civil
      from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.towers t on t.id = tr.tower_id join public.tower_types tt on tt.id = tr.tower_type_id
      left join (select z.tower_id, count(*) n from public.inventory_reservations z join public.volume_labels l on l.id = z.volume_label_id where z.project_id = p_project and z.released_at is null and l.packaging_volume_id is not null and l.state in ('shipped','delivered','consumed') group by 1) ou on ou.tower_id = t.id
      left join public.tower_aptitude a on a.tower_id = t.id left join public.tower_civil c on c.tower_id = t.id
     where tr.project_id = p_project and tr.change_kind <> 'removed'),
  g as (select t.type, x->>0 volume_id, sum((x->>1)::integer - (x->>2)::integer - (x->>3)::integer) missing, count(*) filter (where (x->>1)::integer > (x->>2)::integer + (x->>3)::integer) towers, count(*) filter (where (x->>4)::boolean) blocks
          from t join public.tower_aptitude a on a.tower_id = t.id cross join lateral jsonb_array_elements(a.alloc) x where not t.apt group by 1, 2
        union all select t.type, null, sum((x->>2)::integer), count(*), count(*) filter (where (x->>3)::boolean) from t cross join lateral jsonb_array_elements(t.lack) x where x->>0 = 'pin' and not t.apt group by 1)
  select case when private.can_view(p_project) then jsonb_build_object(
    'towers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'apt', apt, 'need', case when blind then 0 else coalesce(needed,0) end, 'have', case when blind then 0 else coalesce(allocated,0) end, 'kits', coalesce(kits,'[]'), 'lack', coalesce(lack,'[]'), 'first_on', first_on, 'ready_on', ready_on, 'plan', plan, 'out', gone, 'civil', civil)) from t), '[]'),
    'gaps', coalesce((select jsonb_agg(jsonb_build_object('type', g.type, 'volume_id', g.volume_id, 'label', coalesce(v.label, 'Pino'), 'missing', g.missing, 'towers', g.towers, 'blocks', g.blocks, 'weight', v.weight_kg) order by g.blocks desc, g.missing desc) from g left join public.packaging_volumes v on v.id = g.volume_id::uuid where g.missing > 0), '[]'),
    'updated_at', (select max(updated_at) from t),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'guyed', tt.family = 'guyed', 'mast', tt.composition_params ? 'mast_base_m', 'shape', tt.composition_params->'shape',
        'matrix', (select case when bool_or(r.status = 'effective') then 'effective' when bool_or(r.status = 'review') then 'review' end from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id),
        'rules', (select count(*) from public.composition_rules where tower_type_id = tt.id), 'waiting', (select count(*) from public.composition_rules where tower_type_id = tt.id and approved_at is null),
        'pending', (select count(*) from public.pending_entries p where p.project_id = p_project and p.type = tt.code),
        'received', (select count(*) from public.volume_labels l join public.packaging_volumes pv on pv.id = l.packaging_volume_id join public.packaging_matrix_revisions r on r.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id and l.state <> 'written_off'))) from public.tower_types tt where tt.project_id = p_project and upper(tt.code) in (select t.type from t)), '[]')) end $$;

-- Controle de stubs e pinos: previsto, necessário, recebido, expedido, saldo e falta. As torres vêm de line_status, uma a uma.
create or replace function public.stubs_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with b as (select * from private.civil_base(p_project)),
  l as (select upper(btrim(info->>'type')) code, upper(btrim(info->>'position')) pos, sum(quantity) got, coalesce(sum(quantity) filter (where state in ('shipped','delivered','consumed')),0) sent, coalesce(sum(quantity) filter (where divergence is not null),0) bad from public.volume_labels where project_id = p_project and kind = 'stub' and state <> 'written_off' group by 1, 2),
  t as (select code, count(*) towers, bool_or(guyed) guyed, max(masts) masts, max(per_mast) per_mast, max(pin) pin, coalesce(sum(pins),0) pins, max(issue) issue from b group by 1),
  s as (select x.*, coalesce(t.towers,0) towers, coalesce(l.got,0) got, coalesce(l.sent,0) sent from public.stub_items x left join t on t.code = x.tower_type left join l on l.code = x.tower_type and l.pos = x.position where x.project_id = p_project and x.position !~ '^PINO'),
  k as (select tower_type, max(towers * stubs_per_tower) needed, min(floor(got / per_stub)) stubs from s group by 1),
  p as (select pin, sum(pins) needed from b where guyed and pin is not null group by 1)
  select case when private.can_view(p_project) then jsonb_build_object(
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', t.code, 'towers', t.towers, 'guyed', t.guyed, 'masts', t.masts, 'per_mast', t.per_mast, 'pin', t.pin, 'listed', exists (select 1 from public.tower_revisions z join public.engineering_revisions e on e.id = z.revision_id and e.status = 'effective' join public.tower_types y on y.id = z.tower_type_id where z.project_id = p_project and upper(y.code) = t.code and z.mast_e_m > 0),
        'pins_needed', t.pins, 'pins_received', coalesce((select sum(l.got) from l where l.code = t.code and l.pos = t.pin),0), 'stubs_needed', k.needed, 'stubs_received', k.stubs, 'issue', t.issue) order by t.towers desc, t.code) from t left join k on k.tower_type = t.code), '[]'),
    'positions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', tower_type, 'position', position, 'main', main, 'per_stub', per_stub, 'stubs_per_tower', stubs_per_tower, 'site', site, 'towers', towers, 'needed', towers * stubs_per_tower * per_stub, 'received', got, 'shipped', sent, 'mountable', floor(got / per_stub)) order by tower_type, sort_order) from s), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_object('pin', p.pin, 'needed', p.needed, 'received', coalesce(r.got,0), 'shipped', coalesce(r.sent,0)) order by p.pin) from p left join (select pos, sum(got) got, sum(sent) sent from l group by 1) r on r.pos = p.pin), '[]'),
    'loose', coalesce((select jsonb_agg(jsonb_build_object('type', l.code, 'position', l.pos, 'received', l.got) order by l.code, l.pos) from l where not exists (select 1 from s where s.tower_type = l.code and s.position = l.pos) and not exists (select 1 from p where p.pin = l.pos)), '[]')) end $$;

-- Linha do tempo 4D: a fundação e os pinos seguem os mesmos registros datados.
do $$ declare d text := pg_get_functiondef('public.aptitude_history(uuid)'::regprocedure); a integer := position(E'  b as (select upper(q.info' in d); z integer := position(E'  select case when private.can_view' in d); y integer := position(E'    ''pins''' in d);
begin
  if a = 0 or z = 0 or y = 0 then raise exception 'O histórico não foi atualizado.'; end if;
  d := left(d, a - 1) || $q$  cb as (select * from private.civil_base(p_project)),
  c as (select x.*, row_number() over (order by x.kind, x.type, x.sort, x.label)::integer - 1 i from (select distinct 'pin' kind, '' type, pin label, 0 sort, 0 per from cb where pins > 0 and pin is not null
        union all select 'stub', tower_type, position, sort_order, per_stub * stubs_per_tower from public.stub_items where project_id = p_project and position !~ '^PINO') x),
  cl as (select q.id, c.i, q.quantity q, rc.received_on d, q.state from public.volume_labels q join c on c.label = upper(btrim(q.info->>'position')) and (c.kind = 'pin' or c.type = upper(btrim(q.info->>'type'))) join public.inventory_receipts rc on rc.id = q.receipt_id where q.project_id = p_project and q.kind = 'stub' and q.state <> 'written_off' and q.divergence is null),
  ce as (select d, i, null::uuid tower_id, q, 0::numeric out from cl union all select s.d, cl.i, null, case when s.tower_id is null then 0 else -cl.q end, case when s.tower_id is null then cl.q else 0 end from s join cl on cl.id = s.volume_label_id where s.state = 'active'
         union all select s.d, cl.i, s.tower_id, cl.q, cl.q from s join cl on cl.id = s.volume_label_id where s.state = 'active' and s.tower_id is not null)
$q$ || substr(d, z, y - z) || $q$    'civil', jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_array(label, kind) order by i) from c), '[]'),
      'towers', coalesce((select jsonb_agg(jsonb_build_array(cb.tower_id, cb.issue is not null, coalesce((select jsonb_agg(jsonb_build_array(c.i, case when c.kind = 'pin' then cb.pins else c.per end) order by c.i) from c where (c.kind = 'pin' and cb.guyed and c.label = cb.pin and cb.pins > 0) or (c.kind = 'stub' and c.type = cb.code)), '[]')) order by cb.ord) from cb), '[]'),
      'events', coalesce((select jsonb_agg(jsonb_build_array(d, i, tower_id, q, out) order by d) from (select d, i, tower_id, sum(q) q, sum(out) out from ce group by 1, 2, 3) z), '[]'))) end $function$;$q$;
  execute d;
end $$;

-- ================================================================ lista de construção: leitura errada não vira engenharia, e pode ser refeita
-- Tipo igual ao número da torre é coluna trocada. Refazer a mesma revisão guarda a leitura anterior como substituída.
do $x$ begin perform private.patch('public.confirm_construction_list(uuid,uuid,jsonb,jsonb,jsonb,uuid)', '  if exists (select 1 from public.engineering_revisions where lot_id', '  if (select count(*) filter (where upper(x->>''type'') = upper(x->>''number'')) * 2 > count(*) from jsonb_array_elements(p_rows) x) then raise exception ''A coluna do tipo está igual à do número da torre. Confira as colunas.'' using errcode = ''P0001''; end if;
  if coalesce((p_meta->>''again'')::boolean, false) then
    update public.engineering_revisions set revision_code = revision_code || '' (leitura '' || sequence || '')'' where id = v_prev and document_code = btrim(coalesce(p_meta->>''document'','''')) and revision_code = btrim(p_meta->>''revision''); end if;
  if exists (select 1 from public.engineering_revisions where lot_id'); end $x$;
-- Lista com colunas de perna em que o tipo não tem perna nem extensão: é estaiada.
do $x$ begin perform private.patch('public.confirm_construction_list(uuid,uuid,jsonb,jsonb,jsonb,uuid)', 'bool_or((x->>''mastE'') is not null and (x->>''legA'') is null) guyed', 'bool_or((x->>''mastE'') is not null and (x->>''legA'') is null) or (coalesce(p_meta->''columns'',''{}'') ? ''legA'' and bool_and((x->>''legA'') is null and (x->>''legB'') is null and (x->>''extension'') is null and (x->>''usefulHeight'') is not null)) guyed'); end $x$;

-- ================================================================ lote com mais de um trecho
-- Cada trecho é uma linha de "lots", com a própria lista de construção; estoque e saldo são do projeto. A numeração recomeça em cada trecho,
-- então torre de mesmo número em trechos diferentes leva o código do trecho no nome.
create index on public.towers (project_id, upper(number));
create function private.tower_name(p_tower uuid) returns text language sql stable security definer set search_path = '' as $$
  select t.number || case when exists (select 1 from public.towers o where o.project_id = t.project_id and upper(o.number) = upper(t.number) and o.lot_id <> t.lot_id) then ' (' || l.code || ')' else '' end
    from public.towers t join public.lots l on l.id = t.lot_id where t.id = p_tower $$;
revoke all on function private.tower_name(uuid) from public, anon, authenticated;
do $$ declare f record; d text; begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('assembly_report','label_sheet','movements_report','revision_changes','search_labels','set_tower_plans','shipments_overview','towers_overview') loop
    d := pg_get_functiondef(f.oid); if d !~ '\mt\.number' then raise exception 'Número da torre não encontrado em %.', f.proname; end if;
    d := regexp_replace(d, '\mt\.number', 'private.tower_name(t.id)', 'g');
    if f.proname = 'towers_overview' then d := replace(d, '''lot'', lo.code', '''short'', t.number, ''lot'', lo.code'); end if;
    execute d;
  end loop;
end $$;
-- Pino pode entrar sem tipo de torre: o saldo é do projeto.
do $x$ begin perform private.patch('public.register_entries(jsonb)', 'v_info->>''type'' is null or v_info->>''position'' is null', '(v_info->>''type'' is null and v_info->>''position'' !~* ''^ *PINO'') or v_info->>''position'' is null'); end $x$;

drop function public.assembly_potential(uuid); -- cálculo antigo, sem uso desde o motor de aptidão
drop function private.patch(regprocedure, text, text);
revoke all on function private.civil_base(uuid) from public, anon, authenticated;
revoke all on function public.set_tower_foundation(uuid, text, boolean, integer, integer, text), public.line_status(uuid), public.stubs_overview(uuid), public.aptitude_history(uuid), public.save_stub_items(uuid, jsonb) from public, anon;
grant execute on function public.set_tower_foundation(uuid, text, boolean, integer, integer, text), public.line_status(uuid), public.stubs_overview(uuid), public.aptitude_history(uuid), public.save_stub_items(uuid, jsonb) to authenticated;
do $$ declare p uuid; begin for p in select id from public.projects loop perform private.recalc(p); perform private.refresh_aptitude(p); end loop; end $$;
