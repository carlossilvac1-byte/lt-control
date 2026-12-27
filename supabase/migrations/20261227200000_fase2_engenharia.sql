-- LT Control · Fase 2: importação confirmada, revisões, matrizes, regras e motor de composição.

alter table public.packaging_matrix_revisions
  add column issues jsonb not null default '[]', add column summary jsonb not null default '{}', add column issued_at text not null default '';
alter table public.engineering_revisions add column summary jsonb not null default '{}';
alter table public.tower_compositions add column signature text not null default '';
alter table public.tower_compositions drop constraint tower_compositions_check, add constraint tower_compositions_matrix check (status <> 'calculated' or matrix_revision_id is not null);
alter table public.packaging_volumes add column black_weight_kg numeric(14,3), add column pieces integer;
alter table public.materials add column length_mm integer;
create index on public.tower_composition_volumes (composition_id);
create index on public.packaging_volumes (matrix_revision_id, configuration);
create index on public.tower_compositions (project_id) where status <> 'superseded';

create function private.require(p_project uuid, p_permission text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can(p_project, p_permission) then raise exception 'Seu perfil não permite esta operação neste projeto.' using errcode = '42501'; end if;
end $$;

-- Arquivo já enviado ao Storage pelo navegador: aqui só entra o registro, conferindo o caminho do projeto.
create function private.add_document(p_project uuid, p_kind text, d jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if split_part(d->>'path','/',1) <> p_project::text or not exists (select 1 from storage.objects o where o.bucket_id = 'project-files' and o.name = d->>'path') then
    raise exception 'O arquivo não chegou ao servidor. Envie de novo.' using errcode = 'P0001';
  end if;
  insert into public.documents (project_id, kind, file_name, storage_path, mime_type, size_bytes, sha256, uploaded_by)
  values (p_project, p_kind, left(d->>'name',200), d->>'path', coalesce(d->>'type',''), (d->>'size')::bigint, d->>'sha256', auth.uid()) returning id into v;
  return v;
end $$;

-- ================================================================ lista de construção
create function public.confirm_construction_list(p_project uuid, p_lot uuid, p_file jsonb, p_meta jsonb, p_rows jsonb, p_expected uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_prev uuid; v_seq integer; v_rev uuid; v_doc uuid; v_batch uuid; r jsonb;
begin
  perform private.require(p_project, 'engineering.import');
  perform private.require(p_project, 'engineering.approve');
  perform 1 from public.lots where id = p_lot and project_id = p_project for update;
  if not found then raise exception 'Lote não encontrado neste projeto.' using errcode = 'P0001'; end if;
  select id into v_prev from public.engineering_revisions where lot_id = p_lot and status = 'effective';
  if v_prev is distinct from p_expected then raise exception 'Outra revisão foi confirmada enquanto você conferia. Refaça a leitura.' using errcode = 'P0001'; end if;
  if coalesce(btrim(p_meta->>'revision'),'') = '' then raise exception 'Informe a revisão do documento.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.engineering_revisions where lot_id = p_lot and document_code = btrim(coalesce(p_meta->>'document','')) and revision_code = btrim(p_meta->>'revision')) then
    raise exception 'A revisão % deste documento já foi importada neste lote.', p_meta->>'revision' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_rows) = 0 or exists (select 1 from jsonb_array_elements(p_rows) x where coalesce(x->>'number','') = '' or coalesce(x->>'type','') = '')
     or exists (select 1 from jsonb_array_elements(p_rows) x group by x->>'number' having count(*) > 1) then
    raise exception 'A lista tem torre sem número, sem tipo ou repetida.' using errcode = 'P0001'; end if;

  v_doc := private.add_document(p_project, 'construction_list', p_file);
  insert into public.import_batches (project_id, document_id, target, status, column_map, created_by, finished_at)
  values (p_project, v_doc, 'construction_list', 'confirmed', coalesce(p_meta->'columns','{}'), auth.uid(), now()) returning id into v_batch;
  insert into public.import_rows (batch_id, sheet, row_number, raw, issues, severity)
  select v_batch, coalesce(p_meta->>'sheet',''), (x->>'row')::int, x - 'issues', coalesce(x->'issues','[]'), case when jsonb_array_length(coalesce(x->'issues','[]')) > 0 then 'warning' else 'ok' end
    from jsonb_array_elements(p_rows) x;

  insert into public.tower_types (project_id, code, family)
  select p_project, t.code, case when t.guyed then 'guyed' else 'self_supporting' end
    from (select x->>'type' code, bool_or((x->>'mastE') is not null and (x->>'legA') is null) guyed from jsonb_array_elements(p_rows) x group by 1) t
   where not exists (select 1 from public.tower_types tt where tt.project_id = p_project and upper(tt.code) = upper(t.code));
  insert into public.towers (project_id, lot_id, number) select p_project, p_lot, x->>'number' from jsonb_array_elements(p_rows) x on conflict (lot_id, number) do nothing;

  select coalesce(max(sequence),0) + 1 into v_seq from public.engineering_revisions where lot_id = p_lot;
  update public.engineering_revisions set status = 'superseded' where id = v_prev;
  insert into public.engineering_revisions (project_id, lot_id, document_code, revision_code, sequence, status, document_id, import_batch_id, confirmed_by, confirmed_at)
  values (p_project, p_lot, btrim(coalesce(p_meta->>'document','')), btrim(p_meta->>'revision'), v_seq, 'effective', v_doc, v_batch, auth.uid(), now()) returning id into v_rev;

  insert into public.tower_revisions (project_id, tower_id, revision_id, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m,
      ground_elevation_m, utm_x, utm_y, foundation, technical, issues, change_kind)
  select p_project, t.id, v_rev, tt.id, (x->>'order')::int, (x->>'height')::numeric, (x->>'usefulHeight')::numeric, (x->>'extension')::numeric, (x->>'legA')::numeric, (x->>'legB')::numeric,
      (x->>'legC')::numeric, (x->>'legD')::numeric, (x->>'mastE')::numeric, (x->>'mastF')::numeric, (x->>'elevation')::numeric, (x->>'utmX')::numeric, (x->>'utmY')::numeric,
      coalesce(x->'foundation','{}'), coalesce(x->'technical','{}'), coalesce(x->'issues','[]'), 'added'
    from jsonb_array_elements(p_rows) x join public.towers t on t.lot_id = p_lot and t.number = x->>'number'
    join public.tower_types tt on tt.project_id = p_project and upper(tt.code) = upper(x->>'type');

  if v_prev is not null then
    update public.tower_revisions t set change_kind = case when d.f is null then 'unchanged' else 'changed' end, changed_fields = coalesce(d.f, '{}')
      from (select n.id, (select array_agg(k.key order by k.key) from jsonb_each(to_jsonb(n)) k
              where k.key not in ('id','revision_id','line_order','issues','change_kind','changed_fields') and k.value is distinct from to_jsonb(o)->k.key) f
              from public.tower_revisions n join public.tower_revisions o on o.tower_id = n.tower_id and o.revision_id = v_prev and o.change_kind <> 'removed' where n.revision_id = v_rev) d
     where t.id = d.id;
    insert into public.tower_revisions (project_id, tower_id, revision_id, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m,
        ground_elevation_m, utm_x, utm_y, foundation, technical, change_kind)
    select project_id, tower_id, v_rev, tower_type_id, line_order, height_m, useful_height_m, extension_m, leg_a_m, leg_b_m, leg_c_m, leg_d_m, mast_e_m, mast_f_m, ground_elevation_m, utm_x, utm_y, foundation, technical, 'removed'
      from public.tower_revisions o where o.revision_id = v_prev and o.change_kind <> 'removed' and not exists (select 1 from public.tower_revisions n where n.revision_id = v_rev and n.tower_id = o.tower_id);
  end if;
  select jsonb_object_agg(change_kind, n) into r from (select change_kind, count(*) n from public.tower_revisions where revision_id = v_rev group by 1) z;
  update public.engineering_revisions set summary = r where id = v_rev;
  update public.import_batches set summary = r where id = v_batch;
  perform private.suggest_rules(p_project);
  return r || private.recalc(p_project);
end $$;

-- ================================================================ matriz de embalagem
create function public.import_matrix(p_project uuid, p_file jsonb, p_meta jsonb, p_volumes jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_type uuid; v_matrix uuid; v_rev uuid; v_doc uuid; v_batch uuid; v_seq integer; v_code text := upper(btrim(coalesce(p_meta->>'type','')));
begin
  perform private.require(p_project, 'engineering.import');
  if v_code = '' or jsonb_array_length(p_volumes) = 0 then raise exception 'A matriz não tem tipo de torre ou volumes.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.documents d join public.packaging_matrix_revisions m on m.document_id = d.id where d.project_id = p_project and d.sha256 = p_file->>'sha256' and m.status <> 'cancelled') then
    raise exception 'Este mesmo arquivo já foi importado neste projeto.' using errcode = 'P0001'; end if;
  insert into public.tower_types (project_id, code, family) values (p_project, v_code, coalesce(nullif(p_meta->>'family',''),'other')) on conflict (project_id, upper(btrim(code))) do nothing;
  select id into v_type from public.tower_types where project_id = p_project and upper(code) = v_code;
  select id into v_matrix from public.packaging_matrices where project_id = p_project and tower_type_id = v_type for update;
  if v_matrix is null then
    insert into public.packaging_matrices (project_id, tower_type_id, manufacturer_id, title) values (p_project, v_type, nullif(p_meta->>'manufacturer','')::uuid, 'Matriz ' || v_code) returning id into v_matrix;
  end if;
  v_doc := private.add_document(p_project, 'packaging_matrix', p_file);
  insert into public.import_batches (project_id, document_id, target, status, created_by) values (p_project, v_doc, 'packaging_matrix', 'review', auth.uid()) returning id into v_batch;
  update public.packaging_matrix_revisions set status = 'cancelled' where matrix_id = v_matrix and status = 'review';
  select coalesce(max(sequence),0) + 1 into v_seq from public.packaging_matrix_revisions where matrix_id = v_matrix;
  insert into public.packaging_matrix_revisions (project_id, matrix_id, revision_code, sequence, document_id, import_batch_id, declared_weight_kg, issues, issued_at)
  values (p_project, v_matrix, coalesce(nullif(btrim(p_meta->>'revision'),''), 'v' || v_seq), v_seq, v_doc, v_batch, (p_meta->>'totalWeight')::numeric, coalesce(p_meta->'issues','[]'), coalesce(p_meta->>'issuedAt','')) returning id into v_rev;

  create temp table _v on commit drop as select gen_random_uuid() id, x from jsonb_array_elements(p_volumes) x;
  insert into public.packaging_volumes (id, project_id, matrix_revision_id, category_id, configuration, measure_m, volume_index, volume_total, label, weight_kg, black_weight_kg, pieces)
  select v.id, p_project, v_rev, o.id, v.x->>'configuration', (v.x->>'measure')::numeric, (v.x->>'index')::int, (v.x->>'total')::int, v.x->>'label', (v.x->>'weight')::numeric, (v.x->>'blackWeight')::numeric, (v.x->>'pieces')::numeric::int
    from pg_temp._v v join public.config_options o on o.domain = 'material_category' and o.code = v.x->>'category';
  create temp table _i on commit drop as select v.id volume_id, v_code || '-' || (i->>'code') code, i from pg_temp._v v, jsonb_array_elements(v.x->'items') i;
  -- A posição só é única dentro do tipo de torre: por isso o código do material leva o tipo na frente.
  insert into public.materials (project_id, code, description, unit_weight_kg, length_mm)
  select distinct on (upper(code)) p_project, code, coalesce(i->>'description',''), (i->>'unitWeight')::numeric, (i->>'lengthMm')::numeric::int from pg_temp._i order by upper(code)
  on conflict (project_id, upper(btrim(code))) do update set description = excluded.description, unit_weight_kg = excluded.unit_weight_kg, length_mm = excluded.length_mm;
  insert into public.packaging_volume_items (project_id, packaging_volume_id, material_id, quantity, unit_weight_kg, total_weight_kg, source_line)
  select p_project, x.volume_id, m.id, (i->>'quantity')::numeric, (i->>'unitWeight')::numeric, (i->>'totalWeight')::numeric, (i->>'page')::int
    from pg_temp._i x join public.materials m on m.project_id = p_project and upper(btrim(m.code)) = upper(btrim(x.code));
  update public.packaging_matrix_revisions set summary = (select jsonb_build_object('volumes', count(*), 'pieces', sum(pieces), 'weight', sum(weight_kg)) from public.packaging_volumes where matrix_revision_id = v_rev) where id = v_rev;
  drop table pg_temp._v; drop table pg_temp._i;
  return v_rev;
end $$;

create function public.decide_matrix(p_revision uuid, p_approve boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.packaging_matrix_revisions where id = p_revision for update;
  if m.id is null then raise exception 'Matriz não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(m.project_id, 'engineering.approve');
  if m.status <> 'review' then raise exception 'Esta matriz não está mais em conferência.' using errcode = 'P0001'; end if;
  update public.import_batches set status = case when p_approve then 'confirmed' else 'cancelled' end, finished_at = now() where id = m.import_batch_id;
  if not p_approve then update public.packaging_matrix_revisions set status = 'cancelled' where id = p_revision; return '{}'; end if;
  if m.issues @> '[{"level":"error"}]' then raise exception 'A matriz tem erros de conferência e não pode ser aprovada. Corrija o arquivo e importe de novo.' using errcode = 'P0001'; end if;
  update public.packaging_matrix_revisions set status = 'superseded' where matrix_id = m.matrix_id and status = 'effective';
  update public.packaging_matrix_revisions set status = 'effective', confirmed_by = auth.uid(), confirmed_at = now() where id = p_revision;
  -- Volumes físicos já recebidos passam a apontar para o mesmo volume da nova revisão, quando ele continua existindo.
  update public.volume_labels l set packaging_volume_id = n.id from public.packaging_volumes o
    join public.packaging_matrix_revisions om on om.id = o.matrix_revision_id and om.matrix_id = m.matrix_id
    join public.packaging_volumes n on n.matrix_revision_id = p_revision and n.configuration = o.configuration and n.volume_index = o.volume_index
   where l.packaging_volume_id = o.id and o.id <> n.id;
  perform private.suggest_rules(m.project_id);
  return private.recalc(m.project_id);
end $$;

-- ================================================================ regras de composição
-- Sugere vínculos somente quando tipo, grupo e medida coincidem. Toda sugestão espera aprovação da engenharia.
create function private.suggest_rules(p_project uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.composition_rules where project_id = p_project and origin = 'suggested' and approved_at is null;
  with tt as (
    select t.id, t.family, (t.composition_params->>'mast_base_m')::numeric base_m, r.id rev from public.tower_types t
      join public.packaging_matrices m on m.tower_type_id = t.id join public.packaging_matrix_revisions r on r.matrix_id = m.id and r.status = 'effective' where t.project_id = p_project),
  cfg as (select distinct tt.id type_id, tt.family, tt.base_m, v.configuration, v.measure_m, o.stage from tt join public.packaging_volumes v on v.matrix_revision_id = tt.rev join public.config_options o on o.id = v.category_id),
  masts as (
    select distinct tt.id type_id, f.field, f.val, f.val - tt.base_m len from tt join public.tower_revisions tr on tr.tower_type_id = tt.id
      join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' cross join lateral (values ('mast_e_m', tr.mast_e_m), ('mast_f_m', tr.mast_f_m)) f(field, val)
     where tt.family = 'guyed' and f.val > tt.base_m),
  big as (select type_id, max(measure_m) m from cfg where stage = 'extension' group by 1),
  s as (
    -- "P/ MASTRO" no nome da fábrica indica um conjunto por mastro: duas unidades por torre estaiada.
    select type_id, 'always' field, null::numeric val, configuration, case when family = 'guyed' and upper(configuration) ~ 'P/ ?MASTRO' then 2 else 1 end mult from cfg where stage = 'base'
    union all select type_id, 'extension_m', measure_m, configuration, 1 from cfg where stage = 'extension' and family <> 'guyed' and measure_m is not null
    union all select type_id, l.f, measure_m, configuration, 1 from cfg cross join (values ('leg_a_m'),('leg_b_m'),('leg_c_m'),('leg_d_m')) l(f) where stage = 'leg' and measure_m is not null
    -- Mastro: o maior módulo repetido e um módulo com a medida exata da sobra. Se não fechar, nada é sugerido.
    union all select m.type_id, m.field, m.val, c.configuration, case when c.measure_m = b.m then floor(m.len / b.m)::int else 1 end
      from masts m join big b using (type_id) join cfg c on c.type_id = m.type_id and c.stage = 'extension'
     where (c.measure_m = b.m and m.len >= b.m or c.measure_m = m.len % b.m)
       and (m.len % b.m = 0 or exists (select 1 from cfg z where z.type_id = m.type_id and z.stage = 'extension' and z.measure_m = m.len % b.m)))
  insert into public.composition_rules (project_id, tower_type_id, source_field, source_value, configuration, multiplier, origin)
  select p_project, type_id, field, val, configuration, mult, 'suggested' from s
   where not exists (select 1 from public.composition_rules r join cfg c on c.type_id = r.tower_type_id and c.configuration = r.configuration
                      where r.tower_type_id = s.type_id and r.source_field = s.field and r.source_value is not distinct from s.val and (s.field <> 'always' or r.configuration = s.configuration))
  on conflict do nothing;
end $$;

create function public.set_tower_type(p_type uuid, p_family text, p_mast_base numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type for update;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  update public.tower_types set family = p_family, composition_params = case when p_mast_base is null then composition_params - 'mast_base_m' else composition_params || jsonb_build_object('mast_base_m', p_mast_base) end where id = p_type;
  delete from public.composition_rules where tower_type_id = p_type and origin = 'suggested' and source_field like 'mast%';
  perform private.suggest_rules(v_project);
  return private.recalc(v_project);
end $$;

create function public.approve_rules(p_type uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  update public.composition_rules set approved_by = auth.uid(), approved_at = now() where tower_type_id = p_type and approved_at is null;
  return private.recalc(v_project);
end $$;

create function public.save_rule(p_type uuid, p_field text, p_value numeric, p_configuration text, p_multiplier integer) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.tower_types where id = p_type;
  if v_project is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  if not exists (select 1 from public.packaging_volumes v join public.packaging_matrix_revisions r on r.id = v.matrix_revision_id and r.status = 'effective'
                 join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = p_type and v.configuration = p_configuration) then
    raise exception 'Esta configuração não existe na matriz vigente do tipo.' using errcode = 'P0001'; end if;
  insert into public.composition_rules (project_id, tower_type_id, source_field, source_value, configuration, multiplier, origin, approved_by, approved_at)
  values (v_project, p_type, p_field, case when p_field = 'always' then null else p_value end, p_configuration, p_multiplier, 'manual', auth.uid(), now())
  on conflict (tower_type_id, source_field, source_value, configuration) do update set multiplier = excluded.multiplier, origin = 'manual', approved_by = auth.uid(), approved_at = now();
  return private.recalc(v_project);
end $$;

create function public.delete_rule(p_rule uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.composition_rules where id = p_rule;
  if v_project is null then raise exception 'Regra não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'engineering.approve');
  delete from public.composition_rules where id = p_rule;
  return private.recalc(v_project);
end $$;

-- ================================================================ motor
-- Recalcula o projeto inteiro, mas só substitui a composição das torres cujo resultado mudou.
create function private.recalc(p_project uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_changed integer; v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('recalc' || p_project::text));
  drop table if exists pg_temp._need; drop table if exists pg_temp._line; drop table if exists pg_temp._res;
  create temp table _need on commit drop as
  select tr.id trid, tt.id type_id, tt.code, tt.family, (tt.composition_params->>'mast_base_m')::numeric base_m, mr.id rev, f.field, f.val, f.place, f.name
    from public.tower_revisions tr join public.engineering_revisions er on er.id = tr.revision_id and er.status = 'effective' and er.project_id = p_project
    left join public.tower_types tt on tt.id = tr.tower_type_id
    left join public.packaging_matrices pm on pm.tower_type_id = tt.id
    left join public.packaging_matrix_revisions mr on mr.matrix_id = pm.id and mr.status = 'effective'
    cross join lateral (values ('always', null::numeric, 'body', 'Conjunto básico'), ('extension_m', tr.extension_m, 'body', 'Extensão'),
      ('leg_a_m', tr.leg_a_m, 'leg_a', 'Perna A'), ('leg_b_m', tr.leg_b_m, 'leg_b', 'Perna B'), ('leg_c_m', tr.leg_c_m, 'leg_c', 'Perna C'), ('leg_d_m', tr.leg_d_m, 'leg_d', 'Perna D'),
      ('mast_e_m', tr.mast_e_m, 'mast_e', 'Mastro E'), ('mast_f_m', tr.mast_f_m, 'mast_f', 'Mastro F')) f(field, val, place, name)
   where tr.change_kind <> 'removed' and (f.field = 'always' or (tt.family = 'guyed') = (f.field like 'mast%'));
  create temp table _line on commit drop as
  select n.trid, n.field, n.place, v.id volume_id, r.multiplier q, v.weight_kg w, r.approved_at is not null ok
    from pg_temp._need n join public.composition_rules r on r.tower_type_id = n.type_id and r.source_field = n.field and r.source_value is not distinct from n.val
    join public.packaging_volumes v on v.matrix_revision_id = n.rev and v.configuration = r.configuration
   where n.field = 'always' or n.val is not null;
  create index on pg_temp._line (trid, field);
  analyze pg_temp._need; analyze pg_temp._line;
  create temp table _res on commit drop as
  select n.trid, (array_agg(n.rev))[1] rev, coalesce(jsonb_agg(distinct x.reason) filter (where x.reason is not null), '[]') reasons
    from pg_temp._need n left join lateral (select bool_and(l.ok) ok from pg_temp._line l where l.trid = n.trid and l.field = n.field) l on true
    cross join lateral (select case
      when n.type_id is null then 'Tipo de torre não informado na lista de construção.'
      when n.rev is null then 'Falta a matriz de embalagem do tipo ' || n.code || '.'
      when n.field <> 'always' and n.val is null then n.name || ' não informada na lista de construção.'
      when n.field = 'extension_m' and n.val = 0 then null
      when n.field like 'mast%' and n.base_m is null then 'Informe a altura do mastro sem extensão do tipo ' || n.code || '.'
      when n.field like 'mast%' and n.val = n.base_m then null
      when l.ok is null then case when n.field = 'always' then 'A matriz ' || n.code || ' não tem conjunto básico associado.'
        else n.name || ' de ' || replace(trim_scale(n.val)::text, '.', ',') || ' m sem volume correspondente na matriz ' || n.code || '.' end
      when not l.ok then 'As regras de composição do tipo ' || n.code || ' aguardam aprovação.' end reason) x
   group by n.trid;
  alter table pg_temp._res add sig text;
  update pg_temp._res r set sig = md5(coalesce(r.rev::text,'') || r.reasons::text || coalesce((select string_agg(l.volume_id::text || l.place || l.q, ',' order by l.volume_id, l.place) from pg_temp._line l where l.trid = r.trid),''));

  create index on pg_temp._res (trid); analyze pg_temp._res;
  update public.tower_compositions c set status = 'superseded' where c.project_id = p_project and c.status <> 'superseded'
     and not exists (select 1 from pg_temp._res r where r.trid = c.tower_revision_id and r.sig = c.signature);
  with ins as (
    insert into public.tower_compositions (project_id, tower_revision_id, matrix_revision_id, status, blocked_reasons, expected_weight_kg, signature)
    select p_project, r.trid, r.rev, case when r.reasons = '[]' then 'calculated' else 'blocked' end, r.reasons,
           case when r.reasons = '[]' then (select sum(l.q * l.w) from pg_temp._line l where l.trid = r.trid) end, r.sig
      from pg_temp._res r where not exists (select 1 from public.tower_compositions c where c.tower_revision_id = r.trid and c.status <> 'superseded')
    returning id, tower_revision_id, status),
  vol as (
    insert into public.tower_composition_volumes (project_id, composition_id, packaging_volume_id, placement, quantity)
    select p_project, i.id, l.volume_id, l.place, sum(l.q) from ins i join pg_temp._line l on l.trid = i.tower_revision_id where i.status = 'calculated' group by 2, 3, 4 returning 1)
  select count(*) into v_changed from ins;
  select jsonb_build_object('recalculated', v_changed, 'calculated', count(*) filter (where status = 'calculated'), 'blocked', count(*) filter (where status = 'blocked')) into v
    from public.tower_compositions where project_id = p_project and status <> 'superseded';
  drop table pg_temp._need; drop table pg_temp._line; drop table pg_temp._res;
  return v;
end $$;

-- ================================================================ consultas (um único JSON: sem limite de linhas da API)
create function public.engineering_overview(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then jsonb_build_object(
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'lot_id', e.lot_id, 'document', e.document_code, 'revision', e.revision_code, 'sequence', e.sequence, 'status', e.status, 'summary', e.summary,
        'at', e.confirmed_at, 'by', u.full_name, 'file', d.file_name, 'path', d.storage_path) order by e.lot_id, e.sequence desc)
      from public.engineering_revisions e join public.documents d on d.id = e.document_id left join public.users_profiles u on u.id = e.confirmed_by where e.project_id = p_project), '[]'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'family', t.family, 'mast_base', t.composition_params->'mast_base_m', 'towers', coalesce(c.n,0), 'calculated', coalesce(c.ok,0), 'weight', c.w,
        'configurations', (select jsonb_agg(z) from (select v.configuration, o.label "group", o.stage, count(*) volumes, sum(v.weight_kg) weight from public.packaging_volumes v join public.config_options o on o.id = v.category_id
            where v.matrix_revision_id = (select r.id from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = t.id and r.status = 'effective') group by 1,2,3,o.sort_order,v.measure_m order by o.sort_order, v.measure_m) z),
        'matrices', (select jsonb_agg(jsonb_build_object('id', r.id, 'revision', r.revision_code, 'status', r.status, 'summary', r.summary, 'issues', r.issues, 'issued_at', r.issued_at, 'at', r.confirmed_at, 'file', d.file_name, 'path', d.storage_path) order by r.sequence desc)
            from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id join public.documents d on d.id = r.document_id where m.tower_type_id = t.id),
        'rules', (select jsonb_agg(jsonb_build_object('id', r.id, 'field', r.source_field, 'value', r.source_value, 'configuration', r.configuration, 'multiplier', r.multiplier, 'origin', r.origin, 'approved', r.approved_at is not null) order by r.source_field, r.source_value, r.configuration)
            from public.composition_rules r where r.tower_type_id = t.id)) order by t.code)
      from public.tower_types t left join (select tr.tower_type_id, count(*) n, count(*) filter (where c.status = 'calculated') ok, sum(c.expected_weight_kg) w from public.tower_revisions tr
          join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' left join public.tower_compositions c on c.tower_revision_id = tr.id and c.status <> 'superseded'
          where tr.project_id = p_project and tr.change_kind <> 'removed' group by 1) c on c.tower_type_id = t.id where t.project_id = p_project), '[]')) end $$;

create function public.revision_changes(p_revision uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tower', t.number, 'kind', n.change_kind, 'fields', (select jsonb_agg(jsonb_build_object('field', f, 'from', case when f = 'tower_type_id' then to_jsonb(ot.code) else to_jsonb(o)->f end, 'to', case when f = 'tower_type_id' then to_jsonb(nt.code) else to_jsonb(n)->f end)) from unnest(n.changed_fields) f)) order by n.line_order), '[]')
    from public.tower_revisions n join public.towers t on t.id = n.tower_id join public.engineering_revisions e on e.id = n.revision_id
    left join public.engineering_revisions pe on pe.lot_id = e.lot_id and pe.sequence = (select max(sequence) from public.engineering_revisions z where z.lot_id = e.lot_id and z.sequence < e.sequence and z.status <> 'cancelled')
    left join public.tower_revisions o on o.revision_id = pe.id and o.tower_id = n.tower_id left join public.tower_types nt on nt.id = n.tower_type_id left join public.tower_types ot on ot.id = o.tower_type_id
   where n.revision_id = p_revision and n.change_kind <> 'unchanged' and private.can_view(e.project_id) and e.sequence > 1 $$;

create policy lt_files_engineering on storage.objects for insert to authenticated with check (
  bucket_id = 'project-files' and split_part(storage.objects.name, '/', 2) in ('listas','matrizes') and exists (
    select 1 from public.projects p where p.id::text = split_part(storage.objects.name, '/', 1) and private.can(p.id, 'engineering.import')));
