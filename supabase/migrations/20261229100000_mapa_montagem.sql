-- LT Control · Mapa de montagem automático: necessário x recebido por torre, na ordem da linha, e liberação do tipo em um passo.

-- Aprova a matriz sem recalcular, para que matriz, mastro e regras entrem em um único cálculo.
create function private.approve_matrix(p_revision uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.packaging_matrix_revisions where id = p_revision for update;
  if m.status <> 'review' then raise exception 'Esta matriz não está mais em conferência.' using errcode = 'P0001'; end if;
  if m.issues @> '[{"level":"error"}]' then raise exception 'A matriz tem erros de conferência e não pode ser aprovada. Corrija o arquivo e importe de novo.' using errcode = 'P0001'; end if;
  update public.import_batches set status = 'confirmed', finished_at = now() where id = m.import_batch_id;
  update public.packaging_matrix_revisions set status = 'superseded' where matrix_id = m.matrix_id and status = 'effective';
  update public.packaging_matrix_revisions set status = 'effective', confirmed_by = auth.uid(), confirmed_at = now() where id = p_revision;
  update public.volume_labels l set packaging_volume_id = n.id from public.packaging_volumes o
    join public.packaging_matrix_revisions om on om.id = o.matrix_revision_id and om.matrix_id = m.matrix_id
    join public.packaging_volumes n on n.matrix_revision_id = p_revision and n.configuration = o.configuration and n.volume_index = o.volume_index
   where l.packaging_volume_id = o.id and o.id <> n.id;
  return m.project_id;
end $$;

create or replace function public.decide_matrix(p_revision uuid, p_approve boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.packaging_matrix_revisions where id = p_revision for update;
  if m.id is null then raise exception 'Matriz não encontrada.' using errcode = 'P0001'; end if;
  perform private.require(m.project_id, 'engineering.approve');
  if m.status <> 'review' then raise exception 'Esta matriz não está mais em conferência.' using errcode = 'P0001'; end if;
  if not p_approve then
    update public.import_batches set status = 'cancelled', finished_at = now() where id = m.import_batch_id;
    update public.packaging_matrix_revisions set status = 'cancelled' where id = p_revision; return '{}';
  end if;
  perform private.approve_matrix(p_revision);
  perform private.suggest_rules(m.project_id);
  return private.recalc(m.project_id);
end $$;

-- Um passo por tipo: aprova a matriz em conferência, grava a altura do mastro confirmada pela pessoa e aprova as regras sugeridas.
create function public.prepare_type(p_project uuid, p_code text, p_mast numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t record; v_review uuid;
begin
  perform private.require(p_project, 'engineering.approve');
  select * into t from public.tower_types where project_id = p_project and code = upper(btrim(p_code)) for update;
  if t.id is null then raise exception 'Tipo de torre não encontrado.' using errcode = 'P0001'; end if;
  select r.id into v_review from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = t.id and r.status = 'review' order by r.sequence desc limit 1;
  if v_review is not null then perform private.approve_matrix(v_review);
  elsif not exists (select 1 from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = t.id and r.status = 'effective') then
    raise exception 'Importe primeiro a matriz de embalagem do tipo %.', t.code using errcode = 'P0001'; end if;
  if t.family = 'guyed' then
    if p_mast is null and not t.composition_params ? 'mast_base_m' then raise exception 'Confirme a altura do mastro sem extensão do tipo %.', t.code using errcode = 'P0001'; end if;
    if p_mast is not null then
      if p_mast <= 0 then raise exception 'Altura do mastro inválida.' using errcode = 'P0001'; end if;
      update public.tower_types set composition_params = composition_params || jsonb_build_object('mast_base_m', p_mast) where id = t.id;
      delete from public.composition_rules where tower_type_id = t.id and origin = 'suggested' and source_field like 'mast%';
    end if;
  end if;
  perform private.suggest_rules(p_project);
  update public.composition_rules set approved_by = auth.uid(), approved_at = now() where tower_type_id = t.id and approved_at is null;
  return private.recalc(p_project);
end $$;

-- Necessário, falta e saldo por torre. "kits" traz o necessário por medida, como no mapa da linha; "pins" limita as estaiadas quando as posições estão cadastradas.
create or replace function public.assembly_potential(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as materialized (select * from private.tower_needs(p_project)),
  f as (select l.packaging_volume_id volume_id, count(*) free from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
         and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1),
  v as materialized (select z.volume_id, row_number() over (order by z.volume_id) - 1 i, o.stage, pv.measure_m from (select distinct volume_id from n) z join public.packaging_volumes pv on pv.id = z.volume_id join public.config_options o on o.id = pv.category_id),
  k as (select n.tower_id, v.stage, v.measure_m, max(n.needed) q from n join v using (volume_id) group by 1, 2, 3),
  kt as (select tower_id, jsonb_agg(jsonb_build_array(stage, measure_m, q) order by stage, measure_m) kits from k group by 1),
  t as (select n.tower_id, min(n.ord) ord, coalesce(jsonb_agg(jsonb_build_array(v.i, n.needed - n.received)) filter (where n.needed > n.received), '[]') miss from n join v using (volume_id) group by 1),
  pin as (select s.tower_type, min(floor(coalesce(l.got,0) / s.per_stub))::int units, max(s.stubs_per_tower) per from public.stub_items s
      join public.tower_types tt on tt.project_id = s.project_id and tt.code = s.tower_type and tt.family = 'guyed'
      left join (select upper(info->>'type') code, upper(info->>'position') position, sum(quantity) got from public.volume_labels where project_id = p_project and kind = 'stub' and state <> 'written_off' and divergence is null group by 1, 2) l on l.code = s.tower_type and l.position = s.position
     where s.project_id = p_project group by 1)
  select case when private.can_view(p_project) then jsonb_build_object(
    'volumes', coalesce((select jsonb_agg(jsonb_build_array(v.volume_id, coalesce(f.free,0), v.stage, v.measure_m) order by v.i) from v left join f using (volume_id)), '[]'),
    'towers', coalesce((select jsonb_agg(jsonb_build_array(t.tower_id, t.miss, kt.kits) order by t.ord) from t join kt using (tower_id)), '[]'),
    'pins', coalesce((select jsonb_object_agg(tower_type, jsonb_build_array(units, per)) from pin), '{}'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'guyed', tt.family = 'guyed', 'mast', tt.composition_params ? 'mast_base_m',
        'matrix', (select case when bool_or(r.status = 'effective') then 'effective' when bool_or(r.status = 'review') then 'review' end from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id),
        'rules', (select count(*) from public.composition_rules where tower_type_id = tt.id), 'waiting', (select count(*) from public.composition_rules where tower_type_id = tt.id and approved_at is null),
        'pending', (select count(*) from public.pending_entries p where p.project_id = p_project and p.type = tt.code),
        'received', (select count(*) from public.volume_labels l join public.packaging_volumes pv on pv.id = l.packaging_volume_id join public.packaging_matrix_revisions r on r.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id and l.state <> 'written_off'))) from public.tower_types tt where tt.project_id = p_project), '[]')) end $$;

revoke all on function private.approve_matrix(uuid) from public, anon, authenticated;
revoke all on function public.prepare_type(uuid, text, numeric) from public, anon; grant execute on function public.prepare_type(uuid, text, numeric) to authenticated;
