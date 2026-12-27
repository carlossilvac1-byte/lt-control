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
