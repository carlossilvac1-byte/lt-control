-- LT Control · Torres montáveis com o saldo livre e linhas da planilha que aguardam matriz.

create table public.pending_entries (project_id uuid not null references public.projects(id), line_key text not null, type text not null, data jsonb not null, created_at timestamptz not null default now(), primary key (project_id, line_key));
alter table public.pending_entries enable row level security;
create policy pending_read on public.pending_entries for select to authenticated using (private.can_view(project_id));
revoke all on public.pending_entries from public, anon, authenticated; grant select on public.pending_entries to authenticated;

-- Falta de cada torre e saldo livre por volume. A tela distribui o saldo sem usar o mesmo volume em duas torres.
create function public.assembly_potential(p_project uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with n as (select * from private.tower_needs(p_project)),
  f as (select l.packaging_volume_id volume_id, count(*) free from public.volume_labels l where l.project_id = p_project and l.packaging_volume_id is not null and l.state in ('received','stored') and l.divergence is null and l.inner_check <> 'divergent' and l.tower_id is null
         and not exists (select 1 from public.inventory_reservations s where s.volume_label_id = l.id and s.released_at is null) group by 1),
  v as (select volume_id, row_number() over (order by volume_id) - 1 i from (select distinct volume_id from n) z)
  select case when private.can_view(p_project) then jsonb_build_object(
    'volumes', coalesce((select jsonb_agg(jsonb_build_array(v.volume_id, coalesce(f.free,0)) order by v.i) from v left join f using (volume_id)), '[]'),
    'towers', coalesce((select jsonb_agg(jsonb_build_array(tower_id, miss) order by ord) from (select n.tower_id, min(n.ord) ord, coalesce(jsonb_agg(jsonb_build_array(v.i, n.needed - n.received)) filter (where n.needed > n.received), '[]') miss from n join v using (volume_id) group by 1) t), '[]'),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'guyed', tt.family = 'guyed', 'mast', tt.composition_params ? 'mast_base_m',
        'matrix', (select case when bool_or(r.status = 'effective') then 'effective' when bool_or(r.status = 'review') then 'review' end from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id),
        'rules', (select count(*) from public.composition_rules where tower_type_id = tt.id), 'waiting', (select count(*) from public.composition_rules where tower_type_id = tt.id and approved_at is null),
        'pending', (select count(*) from public.pending_entries p where p.project_id = p_project and p.type = tt.code),
        'received', (select count(*) from public.volume_labels l join public.packaging_volumes pv on pv.id = l.packaging_volume_id join public.packaging_matrix_revisions r on r.id = pv.matrix_revision_id join public.packaging_matrices m on m.id = r.matrix_id where m.tower_type_id = tt.id and l.state <> 'written_off'))) from public.tower_types tt where tt.project_id = p_project), '[]')) end $$;

create function public.save_pending_entries(p_project uuid, p_rows jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'receipt.create');
  insert into public.pending_entries (project_id, line_key, type, data) select p_project, x->>'line_key', x->>'type', x from jsonb_array_elements(p_rows) x
   where not exists (select 1 from public.volume_labels l where l.project_id = p_project and l.line_key = x->>'line_key') on conflict (project_id, line_key) do update set data = excluded.data, type = excluded.type;
  get diagnostics n = row_count; return n;
end $$;
-- Sai da espera o que já virou lançamento; com p_keys, também o que a pessoa descartar.
create function public.clear_pending_entries(p_project uuid, p_keys jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform private.require(p_project, 'receipt.create');
  delete from public.pending_entries p where p.project_id = p_project and (p.line_key in (select jsonb_array_elements_text(coalesce(p_keys,'[]'))) or exists (select 1 from public.volume_labels l where l.project_id = p_project and l.line_key = p.line_key));
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.assembly_potential(uuid), public.save_pending_entries(uuid, jsonb), public.clear_pending_entries(uuid, jsonb) from public, anon;
grant execute on function public.assembly_potential(uuid), public.save_pending_entries(uuid, jsonb), public.clear_pending_entries(uuid, jsonb) to authenticated;
