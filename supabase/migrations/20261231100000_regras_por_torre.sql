-- LT Control · Material só para a torre certa, duplicidades, romaneio numerado, liberação automática e data prevista de montagem.
-- Nada é apagado: só entram tabelas, gatilhos e novas versões de funções.

-- ================================================================ compatibilidade entre volume e torre
create function private.tower_type_of(p_tower uuid) returns text language sql stable security definer set search_path = '' as $$
  select tt.code from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' join public.tower_types tt on tt.id = tr.tower_type_id where tr.tower_id = p_tower limit 1 $$;
create function private.volume_type_of(p_volume uuid) returns text language sql stable security definer set search_path = '' as $$
  select tt.code from public.packaging_volumes v join public.packaging_matrix_revisions mr on mr.id = v.matrix_revision_id join public.packaging_matrices m on m.id = mr.matrix_id join public.tower_types tt on tt.id = m.tower_type_id where v.id = p_volume $$;
-- "EMB X (TORRE BASICA - AA5) (VOL.2/19)" vira "TORRE BASICA - AA5 (VOL.2/19)" nas mensagens.
create function private.volume_name(p_volume uuid) returns text language sql stable security definer set search_path = '' as $$
  select regexp_replace(label, '^EMB \S+ \((.*)\) (\(VOL\.\d+/\d+\))$', '\1 \2') from public.packaging_volumes where id = p_volume $$;

-- Recusa volume de outro tipo e, quando p_composition, volume do mesmo tipo que a torre não prevê (extensão ou perna de outra medida).
create function private.check_fit(p_volume uuid, p_tower uuid, p_composition boolean) returns void language plpgsql stable security definer set search_path = '' as $$
declare v_t text := private.tower_type_of(p_tower); v_v text := private.volume_type_of(p_volume); v_n text;
begin
  if v_t is null or v_v is null then return; end if;
  select number into v_n from public.towers where id = p_tower;
  if v_t <> v_v then raise exception 'Material incompatível: % é do tipo %, e a torre % é %.', private.volume_name(p_volume), v_v, v_n, v_t using errcode = 'P0001'; end if;
  if p_composition and exists (select 1 from public.tower_compositions c join public.tower_revisions r on r.id = c.tower_revision_id where r.tower_id = p_tower and c.status = 'calculated')
     and not exists (select 1 from public.tower_compositions c join public.tower_revisions r on r.id = c.tower_revision_id join public.tower_composition_volumes cv on cv.composition_id = c.id where r.tower_id = p_tower and c.status = 'calculated' and cv.packaging_volume_id = p_volume) then
    raise exception 'A composição da torre % não tem %.', v_n, private.volume_name(p_volume) using errcode = 'P0001'; end if;
end $$;

-- A trava fica nas tabelas: vale para qualquer tela, importação ou função que grave destino de material.
create function private.guard_label() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.check_fit(new.packaging_volume_id, new.tower_id, true); return new; end $$;
create trigger guard_fit_insert before insert on public.volume_labels for each row when (new.tower_id is not null and new.packaging_volume_id is not null) execute function private.guard_label();
create trigger guard_fit_tower before update of tower_id on public.volume_labels for each row when (new.tower_id is not null and new.packaging_volume_id is not null and new.tower_id is distinct from old.tower_id) execute function private.guard_label();
create function private.guard_reservation() returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select packaging_volume_id into v from public.volume_labels where id = new.volume_label_id;
  if v is not null then perform private.check_fit(v, new.tower_id, true); end if; return new;
end $$;
create trigger guard_fit before insert on public.inventory_reservations for each row execute function private.guard_reservation();
create function private.guard_shipment_item() returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select packaging_volume_id into v from public.volume_labels where id = new.volume_label_id;
  if v is null then return new; end if;
  if new.tower_id is null then raise exception 'Informe a torre de %.', private.volume_name(v) using errcode = 'P0001'; end if;
  perform private.check_fit(v, new.tower_id, false); return new;
end $$;
create trigger guard_fit before insert on public.shipment_items for each row execute function private.guard_shipment_item();

-- Quanto falta receber de um volume para uma torre. Nulo quando a torre não prevê o volume.
create function private.tower_miss(p_tower uuid, p_volume uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select (select sum(cv.quantity) from public.tower_compositions c join public.tower_revisions r on r.id = c.tower_revision_id join public.tower_composition_volumes cv on cv.composition_id = c.id where r.tower_id = p_tower and c.status = 'calculated' and cv.packaging_volume_id = p_volume)
    - (select count(*) from public.inventory_reservations z join public.volume_labels l on l.id = z.volume_label_id where z.tower_id = p_tower and z.released_at is null and l.packaging_volume_id = p_volume and l.divergence is null and l.inner_check <> 'divergent') $$;

-- ================================================================ lançamento com tipo e torre conferidos
create or replace function public.register_entries(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; v_kind text := p->>'kind'; v_on date := nullif(p->>'received_on','')::date; v_sup uuid; v_rec uuid; x jsonb; v_line uuid; v_vol public.packaging_volumes; v_cat uuid; v_qty numeric; v_unit numeric; v_total numeric;
  v_code text; v_lines integer := 0; v_labels integer := 0; v_skip integer := 0; v_at timestamptz; v_info jsonb; v_loc uuid; v_tower uuid; v_type text; v_miss bigint; v_new uuid[] := '{}'; v_same uuid; v_name text; v_inv text := coalesce(btrim(p->>'invoice'),''); lb public.volume_labels;
begin
  perform private.require(v_project, 'receipt.create');
  if v_kind is null or v_kind not in ('steel','cable','insulator','fastener','stub') then raise exception 'Escolha a categoria do lançamento.' using errcode = 'P0001'; end if;
  if v_on is null or v_on > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Informe a data do recebimento, sem data futura.' using errcode = 'P0001'; end if;
  if jsonb_array_length(coalesce(p->'lines','[]')) = 0 then raise exception 'Inclua pelo menos uma linha.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('entries' || v_project::text));
  if exists (select 1 from public.volume_labels where line_id = v_id or receipt_id = v_id) then return jsonb_build_object('id', v_id, 'repeated', true, 'lines', 0, 'labels', 0, 'skipped', 0); end if;
  v_sup := private.supplier(p->>'supplier'); v_at := (v_on + time '12:00') at time zone 'America/Sao_Paulo';
  -- A mesma NF pode chegar em várias linhas, categorias ou importações: continua sendo um recebimento só.
  select id into v_rec from public.inventory_receipts where project_id = v_project and received_on = v_on and invoice_number = v_inv and v_inv <> '' and supplier_id is not distinct from v_sup and status <> 'draft' order by confirmed_at limit 1;
  if v_rec is null then
    v_rec := v_id; insert into public.inventory_receipts (id, project_id, received_on, supplier_id, invoice_number, status, notes, received_by, confirmed_at) values (v_rec, v_project, v_on, v_sup, v_inv, 'confirmed', coalesce(p->>'notes',''), auth.uid(), now());
  end if;
  for x in select * from jsonb_array_elements(p->'lines') loop
    if nullif(x->>'line_key','') is not null and exists (select 1 from public.volume_labels where project_id = v_project and line_key = x->>'line_key') then v_skip := v_skip + 1; continue; end if;
    v_line := gen_random_uuid(); v_vol := null; v_qty := nullif(x->>'quantity','')::numeric; v_unit := nullif(x->>'unit_weight','')::numeric; v_total := nullif(x->>'weight','')::numeric; v_loc := nullif(x->>'location_id','')::uuid; v_tower := nullif(x->>'tower_id','')::uuid; v_type := upper(btrim(coalesce(x->>'type','')));
    if coalesce(v_qty,0) <= 0 then raise exception 'Informe a quantidade de cada linha.' using errcode = 'P0001'; end if;
    if v_loc is not null and not exists (select 1 from public.inventory_locations where id = v_loc and project_id = v_project) then raise exception 'Local não encontrado neste projeto.' using errcode = 'P0001'; end if;
    if v_tower is not null and not exists (select 1 from public.towers where id = v_tower and project_id = v_project) then raise exception 'Torre não encontrada neste projeto.' using errcode = 'P0001'; end if;
    v_info := jsonb_strip_nulls(jsonb_build_object('code', nullif(btrim(x->>'code'),''), 'type', nullif(btrim(x->>'type'),''), 'category', nullif(btrim(x->>'category'),''), 'reel', nullif(btrim(x->>'reel'),''), 'reel_type', nullif(btrim(x->>'reel_type'),''), 'position', nullif(btrim(x->>'position'),''), 'site', nullif(btrim(x->>'site'),'')));
    if v_kind = 'steel' and nullif(x->>'volume_id','') is not null then
      select * into v_vol from public.packaging_volumes where id = (x->>'volume_id')::uuid and project_id = v_project;
      if v_vol.id is null then raise exception 'Volume da matriz não encontrado neste projeto.' using errcode = 'P0001'; end if;
      v_name := private.volume_name(v_vol.id);
      if v_type <> '' and v_type <> upper(private.volume_type_of(v_vol.id)) then raise exception 'Material incompatível: % é do tipo %, e o lançamento é para %.', v_name, private.volume_type_of(v_vol.id), v_type using errcode = 'P0001'; end if;
      if not exists (select 1 from public.packaging_matrix_revisions where id = v_vol.matrix_revision_id and status = 'effective') then raise exception '% é de uma matriz que não está em vigor.', v_name using errcode = 'P0001'; end if;
      if v_qty <> trunc(v_qty) or v_qty > 2000 then raise exception 'A quantidade de volumes deve ser um número inteiro, até 2.000 por linha.' using errcode = 'P0001'; end if;
      if v_tower is not null then
        perform private.check_fit(v_vol.id, v_tower, true); v_miss := private.tower_miss(v_tower, v_vol.id);
        if v_miss is null then raise exception 'A torre % ainda não tem composição calculada. Lance sem indicar a torre.', (select number from public.towers where id = v_tower) using errcode = 'P0001'; end if;
        if v_qty > v_miss then raise exception 'A torre % só precisa receber mais % de %.', (select number from public.towers where id = v_tower), greatest(0, v_miss), v_name using errcode = 'P0001'; end if;
      end if;
    elsif v_kind = 'steel' and x->>'description' ~* '\(\s*(VOL|\d+\s*/\s*VOL)' then
      raise exception '% não está na matriz aprovada do tipo %.', btrim(x->>'description'), coalesce(nullif(v_type,''), 'informado') using errcode = 'P0001';
    end if;
    -- Mesma NF, fornecedor, romaneio, material e quantidade: é o mesmo lançamento, salvo confirmação de quem digita.
    if v_inv <> '' then
      select l.line_id into v_same from public.volume_labels l join public.inventory_receipts r on r.id = l.receipt_id
       where l.project_id = v_project and l.state <> 'written_off' and l.line_id is not null and l.line_id <> all (v_new) and r.invoice_number = v_inv and r.supplier_id is not distinct from v_sup and l.kind = v_kind and l.romaneio = coalesce(btrim(x->>'romaneio'),'')
         and (nullif(x->>'line_key','') is null or l.line_key is null) and case when v_vol.id is not null then l.packaging_volume_id = v_vol.id else l.packaging_volume_id is null and upper(btrim(l.description)) = upper(btrim(coalesce(x->>'description',''))) and upper(coalesce(l.info->>'type','')) = v_type end
       group by l.line_id having sum(l.quantity) = v_qty limit 1;
      if v_same is not null and nullif(x->>'line_key','') is not null then update public.volume_labels set line_key = x->>'line_key' where line_id = v_same; v_skip := v_skip + 1; continue; end if;
      if v_same is not null and v_kind <> 'cable' and not coalesce((p->>'allow_repeat')::boolean, false) then raise exception 'Já existe um lançamento igual na NF %: % (% un.).', v_inv, coalesce(v_name, btrim(x->>'description')), trim_scale(v_qty) using errcode = 'P0001', hint = 'repeat'; end if;
    end if;
    v_new := v_new || v_line;
    if v_vol.id is not null then
      v_unit := coalesce(v_unit, v_total / v_qty, v_vol.weight_kg);
      with n as (
        insert into public.volume_labels (project_id, label_code, generated, receipt_id, packaging_volume_id, category_id, quantity, unit, weight_kg, unit_weight_kg, state, location_id, kind, line_id, line_key, romaneio, info)
        select v_project, 'HUB-' || lpad(nextval('private.label_seq')::text, 6, '0'), true, v_rec, v_vol.id, v_vol.category_id, 1, 'VOL', v_unit, v_unit, case when v_loc is null then 'received' else 'stored' end, v_loc, 'steel', v_line, nullif(x->>'line_key',''), coalesce(btrim(x->>'romaneio'),''), v_info
          from generate_series(1, v_qty::integer) returning id)
      insert into public.inventory_movements (project_id, volume_label_id, kind, quantity, to_location_id, receipt_id, request_id, occurred_at, created_by) select v_project, n.id, 'receipt', 1, v_loc, v_rec, gen_random_uuid(), v_at, auth.uid() from n;
      if v_tower is not null then for lb in select * from public.volume_labels where line_id = v_line order by label_code loop perform private.reserve(lb, v_tower); end loop; end if;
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
    v_lines := v_lines + 1; v_name := null; v_same := null;
  end loop;
  if v_lines = 0 and v_rec = v_id then delete from public.inventory_receipts where id = v_rec; end if;
  return jsonb_build_object('id', v_rec, 'lines', v_lines, 'labels', v_labels, 'skipped', v_skip);
end $$;

-- ================================================================ saída: torre obrigatória nos volumes e solicitação numerada sem repetição
do $$ declare d text; begin
  select pg_get_functiondef('public.save_shipment(jsonb)'::regprocedure) into d;
  d := replace(d, 'v_key text; v_name text;', 'v_key text; v_name text; v_req jsonb := p->''request''; v_num text; v_main uuid;');
  d := replace(d, '  update public.shipments set destination =', '  -- Número da solicitação: sequencial quando não informado, e nunca repetido no projeto.
  if v_req is not null then
    v_num := btrim(coalesce(v_req->>''number'', ''''));
    if v_num = '''' then v_num := coalesce(nullif(s.request->>''number'', ''''), (coalesce((select max(substring(request->>''number'' from ''^[0-9]{1,9}'')::bigint) from public.shipments where project_id = v_project and id <> v_id), 0) + 1)::text); end if;
    if v_num is distinct from s.request->>''number'' and exists (select 1 from public.shipments where project_id = v_project and id <> v_id and upper(btrim(request->>''number'')) = upper(v_num)) then raise exception ''A solicitação % já existe neste projeto.'', v_num using errcode = ''P0001''; end if;
    v_req := v_req || jsonb_build_object(''number'', v_num);
  end if;
  v_main := nullif(coalesce(v_req, s.request)->>''tower_id'', '''')::uuid;
  update public.shipments set destination =');
  d := replace(d, 'request = coalesce(p->''request'', request)', 'request = coalesce(v_req, request)');
  d := replace(d, 'v_key := ''V:'' || v_vol.configuration; v_name := v_vol.label;', 'v_key := ''V:'' || v_vol.configuration; v_name := private.volume_name(v_vol.id); v_tower := coalesce(v_tower, v_main);
      if v_tower is null then raise exception ''Informe a torre de %.'', v_name using errcode = ''P0001''; end if;
      perform private.check_fit(v_vol.id, v_tower, true);');
  if d not like '%v_req || jsonb_build_object%' or d not like '%coalesce(v_req, request)%' or d not like '%private.check_fit(v_vol.id, v_tower, true)%' then raise exception 'A gravação da solicitação não foi atualizada.'; end if;
  execute d;
end $$;

-- ================================================================ romaneio emitido: número sequencial, revisões e arquivo guardado
create table public.shipment_documents (
  id uuid primary key default gen_random_uuid(), project_id uuid not null, shipment_id uuid not null, number integer not null check (number > 0), revision integer not null default 0 check (revision >= 0),
  content_hash text not null, document_id uuid, issued_by uuid references public.users_profiles(id), issued_at timestamptz not null default now(),
  unique (shipment_id, revision), unique (project_id, number, revision),
  foreign key (project_id, shipment_id) references public.shipments(project_id, id), foreign key (project_id, document_id) references public.documents(project_id, id));
alter table public.shipment_documents enable row level security;
revoke all on public.shipment_documents from public, anon, authenticated; grant select on public.shipment_documents to authenticated;
create policy project_read on public.shipment_documents for select to authenticated using (private.can_view(project_id));

-- Tudo o que aparece impresso. Se nada mudou, o romaneio já emitido é devolvido; se mudou, sai uma revisão nova com o mesmo número.
create function private.shipment_hash(p_shipment uuid) returns text language sql stable security definer set search_path = '' as $$
  select md5(jsonb_build_array(s.number, s.destination, s.scheduled_on, s.vehicle_plate, s.driver_name, s.notes, s.shipped_at, s.request, c.name, p.name, p.voltage_kv, (select data from public.project_templates where project_id = s.project_id),
      (select jsonb_agg(jsonb_build_array(l.label_code, i.tower_id, i.info, l.quantity, l.weight_kg, i.state) order by l.label_code) from public.shipment_items i join public.volume_labels l on l.id = i.volume_label_id where i.shipment_id = s.id and i.state = 'active'),
      (select e.id from public.engineering_revisions e where e.project_id = s.project_id and e.status = 'effective' order by e.sequence desc limit 1))::text)
    from public.shipments s join public.projects p on p.id = s.project_id left join public.companies c on c.id = s.carrier_id where s.id = p_shipment $$;
create function public.issue_romaneio(p_shipment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.shipments; d public.shipment_documents; h text;
begin
  select * into s from public.shipments where id = p_shipment;
  if s.id is null then raise exception 'Ordem não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(s.project_id, 'shipment.manage');
  perform pg_advisory_xact_lock(hashtext('romaneio' || s.project_id::text)); h := private.shipment_hash(p_shipment);
  if not exists (select 1 from public.shipment_items where shipment_id = p_shipment and state = 'active') then raise exception 'A solicitação não tem materiais.' using errcode = 'P0001'; end if;
  select * into d from public.shipment_documents where shipment_id = p_shipment order by revision desc limit 1;
  if d.id is null or (d.content_hash <> h and d.document_id is not null) then
    insert into public.shipment_documents (project_id, shipment_id, number, revision, content_hash, issued_by)
    values (s.project_id, p_shipment, coalesce(d.number, (select coalesce(max(number), 0) + 1 from public.shipment_documents where project_id = s.project_id)), coalesce(d.revision + 1, 0), h, auth.uid()) returning * into d;
  elsif d.content_hash <> h then update public.shipment_documents set content_hash = h, issued_at = now(), issued_by = auth.uid() where id = d.id returning * into d; end if;
  return jsonb_build_object('id', d.id, 'number', d.number, 'revision', d.revision, 'at', d.issued_at, 'path', (select storage_path from public.documents where id = d.document_id));
end $$;
create function public.attach_romaneio(p_document uuid, p_file jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare d public.shipment_documents;
begin
  select * into d from public.shipment_documents where id = p_document for update;
  if d.id is null then raise exception 'Romaneio não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(d.project_id, 'shipment.manage');
  if d.document_id is null then update public.shipment_documents set document_id = private.add_document(d.project_id, 'shipment_evidence', p_file) where id = d.id; end if;
end $$;
do $$ declare d text; begin
  select pg_get_functiondef('public.shipments_overview(uuid)'::regprocedure) into d;
  d := replace(d, 'where k.shipment_id = s.id) files', 'where k.shipment_id = s.id) files, (select jsonb_agg(jsonb_build_object(''number'', q.number, ''revision'', q.revision, ''at'', q.issued_at, ''by'', uu.full_name, ''path'', dd.storage_path, ''current'', q.content_hash = private.shipment_hash(s.id)) order by q.revision desc) from public.shipment_documents q join public.documents dd on dd.id = q.document_id left join public.users_profiles uu on uu.id = q.issued_by where q.shipment_id = s.id) docs');
  if d not like '%) docs%' then raise exception 'A consulta de saídas não foi atualizada.'; end if; execute d;
end $$;

-- ================================================================ data prevista de montagem
create table public.tower_plans (tower_id uuid primary key, project_id uuid not null, planned_on date not null, updated_by uuid references public.users_profiles(id), updated_at timestamptz not null default now(), foreign key (project_id, tower_id) references public.towers(project_id, id));
create index on public.tower_plans (project_id);
alter table public.tower_plans enable row level security;
revoke all on public.tower_plans from public, anon, authenticated; grant select on public.tower_plans to authenticated;
create policy project_read on public.tower_plans for select to authenticated using (private.can_view(project_id));
-- Recebe pares torre e data. Data vazia retira a previsão. Devolve as torres que não existem, sem gravar as demais pela metade.
create function public.set_tower_plans(p_project uuid, p_items jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_bad jsonb; n integer;
begin
  perform private.require(p_project, 'assembly.release');
  select jsonb_agg(distinct x->>'number') into v_bad from jsonb_array_elements(p_items) x where not exists (select 1 from public.towers t where t.project_id = p_project and upper(t.number) = upper(btrim(x->>'number')));
  if v_bad is not null then return jsonb_build_object('saved', 0, 'unknown', v_bad); end if;
  delete from public.tower_plans where project_id = p_project and tower_id in (select t.id from public.towers t join jsonb_array_elements(p_items) x on upper(t.number) = upper(btrim(x->>'number')) where t.project_id = p_project and nullif(x->>'date','') is null);
  insert into public.tower_plans (tower_id, project_id, planned_on, updated_by) select distinct on (t.id) t.id, p_project, (x.v->>'date')::date, auth.uid() from jsonb_array_elements(p_items) with ordinality x(v, i) join public.towers t on t.project_id = p_project and upper(t.number) = upper(btrim(x.v->>'number')) where nullif(x.v->>'date','') is not null order by t.id, x.i desc
  on conflict (tower_id) do update set planned_on = excluded.planned_on, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count; return jsonb_build_object('saved', n, 'unknown', '[]'::jsonb);
end $$;
do $$ declare d text; begin
  select pg_get_functiondef('public.line_status(uuid)'::regprocedure) into d;
  d := replace(d, 'a.updated_at, tt.code type,', 'a.updated_at, tt.code type, (select planned_on from public.tower_plans q where q.tower_id = t.id) plan,');
  d := replace(d, '''ready_on'', ready_on)', '''ready_on'', ready_on, ''plan'', plan)');
  if d not like '%tower_plans%' or d not like '%''plan'', plan%' then raise exception 'A situação da linha não foi atualizada.'; end if; execute d;
end $$;

-- ================================================================ liberação automática
-- Torre apta está liberada: ao iniciar a montagem, os volumes que o cálculo destinou a ela são reservados e a liberação fica registrada.
create function private.hold_tower(p_tower uuid) returns integer language plpgsql security definer set search_path = '' as $$
declare a public.tower_aptitude; x jsonb; l public.volume_labels; n integer := 0; k integer;
begin
  select * into a from public.tower_aptitude where tower_id = p_tower;
  perform pg_advisory_xact_lock(hashtext('allocate' || a.project_id::text));
  for x in select * from jsonb_array_elements(a.alloc) y where (y->>3)::integer > 0 loop
    k := 0;
    for l in select q.* from public.volume_labels q join public.inventory_receipts rc on rc.id = q.receipt_id where q.project_id = a.project_id and q.packaging_volume_id = (x->>0)::uuid and q.state in ('received','stored') and q.divergence is null and q.inner_check <> 'divergent' and q.tower_id is null
        and not exists (select 1 from public.inventory_reservations z where z.volume_label_id = q.id and z.released_at is null) order by rc.received_on, q.label_code limit (x->>3)::integer for update of q loop perform private.reserve(l, p_tower); k := k + 1; n := n + 1; end loop;
    if k < (x->>3)::integer then raise exception 'O material desta torre acabou de mudar. Atualize e tente de novo.' using errcode = 'P0001'; end if;
  end loop;
  return n;
end $$;
do $$ declare d text; begin
  select pg_get_functiondef('public.record_assembly(jsonb)'::regprocedure) into d;
  d := replace(d, '  if v_stage in (''in_progress'',''done'') and a.released_at is null then raise exception ''Libere a torre para montagem antes de apontar o início.''', '  if v_stage in (''in_progress'',''done'') and a.released_at is null and exists (select 1 from public.tower_aptitude where tower_id = a.tower_id and apt) then
    perform private.hold_tower(a.tower_id);
    update public.assembly_records set released_at = now(), released_by = auth.uid(), release_note = ''Liberação automática: material completo'' where id = a.id returning * into a;
    insert into public.assembly_history (project_id, assembly_record_id, status_id, progress_pct, reference_date, notes, recorded_by) values (a.project_id, a.id, private.stage_id(''assembly_status'',''released''), a.progress_pct, coalesce(v_start, v_today), ''Liberação automática: material completo'', auth.uid());
  end if;
  if v_stage in (''in_progress'',''done'') and a.released_at is null then raise exception ''O material desta torre não está completo. Libere com justificativa antes de apontar o início.''');
  if d not like '%hold_tower%' then raise exception 'O apontamento não foi atualizado.'; end if; execute d;
  select pg_get_functiondef('public.release_tower(uuid,text)'::regprocedure) into d;
  d := replace(d, '  select sum(needed), sum(received) into', '  if exists (select 1 from public.tower_aptitude where tower_id = p_tower and apt) then perform private.hold_tower(p_tower); end if;
  select sum(needed), sum(received) into');
  if d not like '%hold_tower%' then raise exception 'A liberação não foi atualizada.'; end if; execute d;
end $$;

-- ================================================================ privilégios
revoke all on function private.tower_type_of(uuid), private.volume_type_of(uuid), private.volume_name(uuid), private.check_fit(uuid, uuid, boolean), private.guard_label(), private.guard_reservation(), private.guard_shipment_item(), private.tower_miss(uuid, uuid), private.shipment_hash(uuid), private.hold_tower(uuid) from public, anon, authenticated;
revoke all on function public.issue_romaneio(uuid), public.attach_romaneio(uuid, jsonb), public.set_tower_plans(uuid, jsonb) from public, anon;
grant execute on function public.issue_romaneio(uuid), public.attach_romaneio(uuid, jsonb), public.set_tower_plans(uuid, jsonb) to authenticated;
