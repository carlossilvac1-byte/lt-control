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
