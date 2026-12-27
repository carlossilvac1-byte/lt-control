-- LT Control · atualização da Fase 1 para as Fases 2, 3 e 4. Arquivo gerado: não edite. Roda uma vez, inteiro ou não altera nada.
begin;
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
-- LT Control · Fase 4: liberação e apontamento de montagem, ficha da torre e painel.

alter table public.assembly_records add column release_note text not null default '';

create function private.assembly_row(p_tower uuid) returns public.assembly_records language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; t public.towers;
begin
  select * into t from public.towers where id = p_tower for update;
  if t.id is null then raise exception 'Torre não encontrada.' using errcode = 'P0001'; end if;
  select * into a from public.assembly_records where tower_id = p_tower;
  if a.id is null then insert into public.assembly_records (project_id, tower_id, status_id) values (t.project_id, p_tower, private.stage_id('assembly_status','not_started')) returning * into a; end if;
  return a;
end $$;

create function public.release_tower(p_tower uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; v_need bigint; v_rec bigint;
begin
  a := private.assembly_row(p_tower);
  perform private.require(a.project_id, 'assembly.release');
  if a.released_at is not null then raise exception 'Esta torre já está liberada.' using errcode = 'P0001'; end if;
  select sum(needed), sum(received) into v_need, v_rec from private.tower_needs(a.project_id) where tower_id = p_tower;
  if (v_need is null or v_rec < v_need) and coalesce(btrim(p_note),'') = '' then
    raise exception 'A torre não está com a composição completa. Para liberar assim mesmo, registre a justificativa.' using errcode = 'P0001'; end if;
  update public.assembly_records set released_at = now(), released_by = auth.uid(), release_note = coalesce(btrim(p_note),''), status_id = private.stage_id('assembly_status','released'), version = version + 1 where id = a.id;
  insert into public.assembly_history (project_id, assembly_record_id, status_id, progress_pct, reference_date, notes, recorded_by)
  values (a.project_id, a.id, private.stage_id('assembly_status','released'), a.progress_pct, (now() at time zone 'America/Sao_Paulo')::date, coalesce(nullif(btrim(p_note),''),'Liberada para montagem'), auth.uid());
end $$;

create function public.record_assembly(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.assembly_records; v_stage text; v_status uuid := (p->>'status_id')::uuid; v_pct numeric := coalesce(nullif(p->>'progress','')::numeric, 0); v_start date := nullif(p->>'started_on','')::date; v_end date := nullif(p->>'finished_on','')::date;
  v_ref date := nullif(p->>'reference_date','')::date; v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  a := private.assembly_row((p->>'tower_id')::uuid);
  perform private.require(a.project_id, 'assembly.record');
  if a.version <> coalesce((p->>'version')::integer, 1) then raise exception 'Outra pessoa apontou esta torre enquanto você preenchia. Reabra a ficha.' using errcode = 'P0001'; end if;
  select stage into v_stage from public.config_options where id = v_status and domain = 'assembly_status';
  if v_stage is null then raise exception 'Escolha a situação da montagem.' using errcode = 'P0001'; end if;
  if v_stage = 'released' and a.released_at is null then raise exception 'Use a liberação para montagem para esta situação.' using errcode = 'P0001'; end if;
  if v_stage in ('in_progress','done') and a.released_at is null then raise exception 'Libere a torre para montagem antes de apontar o início.' using errcode = 'P0001'; end if;
  if v_ref is null or greatest(v_ref, v_start, v_end) > v_today then raise exception 'Informe a data do apontamento. Datas futuras não são aceitas.' using errcode = 'P0001'; end if;
  if v_stage in ('in_progress','done') and v_start is null then raise exception 'Informe a data de início da montagem.' using errcode = 'P0001'; end if;
  if v_stage = 'done' and (v_end is null or v_pct <> 100) then raise exception 'Para concluir, informe a data de conclusão e avanço de 100%%.' using errcode = 'P0001'; end if;
  if v_stage <> 'done' and (v_end is not null or v_pct = 100) then raise exception 'Avanço de 100%% e data de conclusão valem apenas para montagem concluída.' using errcode = 'P0001'; end if;
  if v_end < v_start then raise exception 'A conclusão não pode ser anterior ao início.' using errcode = 'P0001'; end if;
  update public.assembly_records set status_id = v_status, progress_pct = v_pct, started_on = v_start, finished_on = v_end, team = coalesce(btrim(p->>'team'),''), notes = coalesce(p->>'notes',''), version = version + 1 where id = a.id;
  insert into public.assembly_history (project_id, assembly_record_id, status_id, progress_pct, reference_date, team, notes, recorded_by)
  values (a.project_id, a.id, v_status, v_pct, v_ref, coalesce(btrim(p->>'team'),''), coalesce(p->>'notes',''), auth.uid());
  return a.id;
end $$;

create function public.tower_sheet(p_tower uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'revision', (select to_jsonb(tr) || jsonb_build_object('revision', e.revision_code) from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id and e.status = 'effective' where tr.tower_id = t.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('revision', e.revision_code, 'kind', tr.change_kind, 'fields', tr.changed_fields, 'at', e.confirmed_at) order by e.sequence desc) from public.tower_revisions tr join public.engineering_revisions e on e.id = tr.revision_id where tr.tower_id = t.id), '[]'),
    'volumes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'configuration', v.configuration, 'index', v.volume_index, 'total', v.volume_total, 'group', o.label, 'pieces', v.pieces, 'weight', n.weight, 'needed', n.needed, 'received', n.received, 'shipped', n.shipped,
        'free', (select count(*) from public.volume_labels l where l.packaging_volume_id = v.id and l.state in ('received','stored') and l.divergence is null and l.tower_id is null and not exists (select 1 from public.inventory_reservations r where r.volume_label_id = l.id and r.released_at is null)))
        order by o.sort_order, v.measure_m, v.configuration, v.volume_index) from private.tower_needs(t.project_id) n join public.packaging_volumes v on v.id = n.volume_id join public.config_options o on o.id = v.category_id where n.tower_id = t.id), '[]'),
    'assembly', (select to_jsonb(a) || jsonb_build_object('released_by_name', u.full_name) from public.assembly_records a left join public.users_profiles u on u.id = a.released_by where a.tower_id = t.id),
    'records', coalesce((select jsonb_agg(jsonb_build_object('status_id', h.status_id, 'progress', h.progress_pct, 'date', h.reference_date, 'team', h.team, 'notes', h.notes, 'by', u.full_name, 'at', h.recorded_at) order by h.id desc)
        from public.assembly_history h join public.assembly_records a on a.id = h.assembly_record_id left join public.users_profiles u on u.id = h.recorded_by where a.tower_id = t.id), '[]'),
    'files', coalesce((select jsonb_agg(jsonb_build_object('name', d.file_name, 'path', d.storage_path)) from public.document_links k join public.documents d on d.id = k.document_id join public.assembly_records a on a.id = k.assembly_record_id where a.tower_id = t.id), '[]'))
    from public.towers t where t.id = p_tower and private.can_view(t.project_id) $$;

create function public.volume_items(p_volume uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'description', m.description, 'length', m.length_mm, 'quantity', i.quantity, 'weight', i.total_weight_kg) order by i.source_line, m.code), '[]')
    from public.packaging_volume_items i join public.materials m on m.id = i.material_id where i.packaging_volume_id = p_volume and private.can_view(i.project_id) $$;

create function public.project_alerts(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.can_view(p_project) then jsonb_build_object(
    'unidentified', (select count(*) from public.volume_labels where project_id = p_project and packaging_volume_id is null and category_id is null and state <> 'written_off'),
    'divergent', (select count(*) from public.volume_labels where project_id = p_project and (divergence is not null or inner_check = 'divergent') and state <> 'written_off'),
    'no_location', (select count(*) from public.volume_labels where project_id = p_project and location_id is null and state in ('received','picked')),
    'pending_matrices', (select count(*) from public.packaging_matrix_revisions where project_id = p_project and status = 'review'),
    'pending_rules', (select count(distinct tower_type_id) from public.composition_rules where project_id = p_project and approved_at is null),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'volumes', n, 'weight', w) order by m) from (select to_char(r.received_on,'YYYY-MM') m, count(*) n, sum(l.weight_kg) w from public.inventory_receipts r join public.volume_labels l on l.receipt_id = r.id where r.project_id = p_project and l.state <> 'written_off' group by 1) z), '[]'),
    'assembly', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'towers', n) order by m) from (select to_char(finished_on,'YYYY-MM') m, count(*) n from public.assembly_records where project_id = p_project and finished_on is not null group by 1) z), '[]')) end $$;

-- ================================================================ privilégios: nada fica aberto por padrão
revoke all on all functions in schema public from public, anon;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_active(), private.is_admin(), private.can_view(uuid), private.can(uuid, text) to authenticated;
grant execute on all functions in schema public to authenticated;
-- O Supabase recusa UPDATE sem WHERE nas chamadas da API (extensão safeupdate). Só o filtro do UPDATE em _res mudou.
create or replace function private.recalc(p_project uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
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
  update pg_temp._res r set sig = md5(coalesce(r.rev::text,'') || r.reasons::text || coalesce((select string_agg(l.volume_id::text || l.place || l.q, ',' order by l.volume_id, l.place) from pg_temp._line l where l.trid = r.trid),'')) where r.trid is not null;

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
commit;
