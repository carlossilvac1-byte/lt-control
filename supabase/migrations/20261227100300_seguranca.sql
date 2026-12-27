-- LT Control · Segurança: privilégios mínimos + Row Level Security em todas as tabelas.

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

grant execute on function private.is_active(), private.is_admin(), private.can_view(uuid), private.can(uuid, text) to authenticated;
grant execute on function public.my_context(), public.admin_set_user(uuid, text, boolean, jsonb), public.reorder_options(uuid[]), public.save_project(jsonb, integer) to authenticated;

do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('grant select on public.%I to authenticated', t.tablename);
  end loop;
  -- Tabelas com project_id: só quem participa do projeto lê.
  for t in select c.table_name from information_schema.columns c
           where c.table_schema = 'public' and c.column_name = 'project_id'
             and c.table_name not in ('audit_logs','app_settings','project_members') loop
    execute format('create policy project_read on public.%I for select to authenticated using (private.can_view(project_id))', t.table_name);
  end loop;
end $$;

create policy project_read on public.projects for select to authenticated using (private.can_view(id));
create policy batch_read on public.import_rows for select to authenticated using (
  exists (select 1 from public.import_batches b where b.id = batch_id and private.can_view(b.project_id)));

-- Usuário lê o próprio perfil; administrador lê todos. Alteração somente por função.
create policy own_or_admin on public.users_profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

-- Vínculo usuário × projeto × perfil: gravação somente por admin_set_user.
create policy member_read on public.project_members for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- Cadastros gerais: leitura para usuário ativo, gravação para administrador.
do $$ declare t text; begin
  foreach t in array array['roles','permissions','role_permissions','config_options','companies'] loop
    execute format('create policy active_read on public.%I for select to authenticated using ((select private.is_active()))', t);
  end loop;
  foreach t in array array['role_permissions','config_options','companies'] loop
    execute format('create policy admin_write on public.%I for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
  end loop;
end $$;
grant insert, delete on public.role_permissions to authenticated;
grant insert (domain, code, label, stage, color, sort_order, is_active), update (label, color, is_active), delete on public.config_options to authenticated;
grant insert (name, tax_id, kinds, is_active), update (name, tax_id, kinds, is_active) on public.companies to authenticated;

create policy settings_read on public.app_settings for select to authenticated
  using (case when project_id is null then (select private.is_active()) else private.can_view(project_id) end);
create policy audit_read on public.audit_logs for select to authenticated using ((select private.is_admin()));

-- Situações de sistema podem ser renomeadas, reordenadas ou desativadas, mas não excluídas.
create function private.protect_system_option() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_system then raise exception 'Item padrão do sistema: desative em vez de excluir.' using errcode = 'P0001'; end if;
  return old;
end $$;
create trigger protect_system before delete on public.config_options for each row execute function private.protect_system_option();

-- ---------------------------------------------------------------- arquivos (bucket privado)
-- Caminho: <project_id>/<tipo>/<arquivo>. O id é comparado como texto: nunca converter o nome para uuid na política.
insert into storage.buckets (id, name, public) values ('project-files', 'project-files', false) on conflict (id) do nothing;
create policy lt_files_read on storage.objects for select to authenticated using (
  bucket_id = 'project-files' and exists (
    select 1 from public.projects p where p.id::text = split_part(storage.objects.name, '/', 1) and private.can_view(p.id)));
-- O envio de arquivos é liberado na Fase 2, junto com a importação.
