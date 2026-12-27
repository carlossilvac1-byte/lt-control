\set QUIET on
\o /dev/null
create schema t;
create table t.r (n serial, nome text, ok boolean, detalhe text);
grant usage on schema t to authenticated, anon; grant insert, select on t.r to authenticated, anon; grant usage on sequence t.r_n_seq to authenticated, anon;
create function t.como(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce((select id::text from auth.users where email = u),''), false);
end $$;
create function t.ok(nome text, c boolean) returns void language sql as $$ insert into t.r(nome, ok) values (nome, coalesce(c,false)) $$;
-- Espera que o comando falhe contendo o texto indicado.
create function t.falha(nome text, cmd text, contem text) returns void language plpgsql as $$
begin
  begin execute cmd; exception when others then
    insert into t.r(nome, ok, detalhe) values (nome, sqlerrm ilike '%'||contem||'%', sqlerrm); return; end;
  insert into t.r(nome, ok, detalhe) values (nome, false, 'não falhou');
end $$;

insert into auth.users(email, raw_user_meta_data) values
 ('admin@t', '{"full_name":"Admin","is_admin":true,"status":"active"}'),('eng@t','{}'),('log@t','{}'),('novo@t','{}');
select t.ok('cadastro novo entra pendente e sem privilégio', (select bool_and(status='pending' and not is_admin) from public.users_profiles));
update public.users_profiles set status='active', is_admin=true where email='admin@t';

create view t.st as select id, domain, code from public.config_options; grant select on t.st to authenticated;
select t.como('admin@t'); set role authenticated;
insert into public.companies(name, tax_id, kinds) values ('Concessionária Teste','12345678000199','{concessionaire}'),('Fabricante Teste',null,'{manufacturer}');
select t.falha('empresa duplicada (maiúsculas/espaços)', $$insert into public.companies(name) values (' concessionária teste ')$$, 'companies_name_uq');
select public.save_project(jsonb_build_object('code','P1','name','Projeto 1','status_id',(select id from t.st where domain='project_status' and code='active'),
  'voltage_kv','500','crs_epsg','','lots','[{"code":"L1"},{"code":"L2"}]'::jsonb,'contacts','[{"name":"Fulano"}]'::jsonb));
select public.save_project(jsonb_build_object('code','P2','name','Projeto 2','status_id',(select id from t.st where domain='project_status' and code='planned'),'lots','[{"code":"L1"}]'::jsonb));
select t.ok('projeto gravado com lotes e responsável', (select count(*) from public.lots)=3 and (select count(*) from public.project_contacts)=1);
select t.falha('código de projeto repetido', format($$select public.save_project('{"code":"p1","name":"x","status_id":"%s","lots":[{"code":"A"}]}')$$,(select id from t.st where domain='project_status' limit 1)), 'projects_code_uq');
select t.falha('projeto sem lote', $$select public.save_project('{"code":"P9","name":"x","lots":[]}')$$, 'pelo menos um lote');
select t.falha('lotes repetidos', $$select public.save_project('{"code":"P9","name":"x","lots":[{"code":"A"},{"code":"a "}]}')$$, 'mesmo código');
select t.falha('término antes do início', $$select public.save_project('{"code":"P9","name":"x","planned_start":"2026-02-01","planned_end":"2026-01-01","lots":[{"code":"A"}]}')$$, 'término previsto');
select t.falha('situação de outra lista é recusada', format($$select public.save_project('{"code":"P9","name":"x","status_id":"%s","lots":[{"code":"A"}]}')$$,(select id from t.st where domain='location_kind' limit 1)), 'foreign key');
select t.ok('falha não deixa projeto pela metade', not exists (select 1 from public.projects where code='P9'));
select t.falha('edição concorrente é recusada', format($$select public.save_project('{"id":"%s","code":"P1","name":"y","lots":[{"code":"A"}]}', 0)$$,(select id from public.projects where code='P1')), 'outra pessoa');
select t.falha('último administrador protegido', format($$select public.admin_set_user('%s','active',false,'{}')$$,(select id from public.users_profiles where email='admin@t')), 'pelo menos um administrador');
select public.admin_set_user(u.id,'active',false,jsonb_build_object(p.id,r.id)) from public.projects p, public.users_profiles u, public.roles r where p.code='P2' and u.email='eng@t' and r.code='management';
select public.admin_set_user(u.id,'active',false,jsonb_build_object(p.id,r.id)) from public.projects p, public.users_profiles u, public.roles r where p.code='P1' and u.email='eng@t' and r.code='engineering';
select t.ok('acesso retirado e concedido na mesma gravação', (select count(*) from public.project_members)=1);
select public.admin_set_user(u.id,'active',false,jsonb_build_object(p.id,r.id)) from public.projects p, public.users_profiles u, public.roles r where p.code='P2' and u.email='log@t' and r.code='logistics';
select t.falha('perfil inexistente não altera nada', format($$select public.admin_set_user('%s','blocked',false,'{"%s":"%s"}')$$,(select id from public.users_profiles where email='log@t'),(select id from public.projects where code='P2'),gen_random_uuid()), 'foreign key');
select t.ok('usuário continua ativo após a falha', (select status='active' from public.users_profiles where email='log@t'));
select t.falha('situação padrão não é excluída', $$delete from public.config_options where code='active'$$, 'desative');
select t.falha('situação com significado inválido', $$insert into public.config_options(domain,code,label,stage) values ('project_status','x','X','leg')$$, 'stage_valid');
select t.ok('auditoria registra autor', (select bool_and(user_email='admin@t') from public.audit_logs where table_name='projects'));
select t.falha('auditoria não é apagada pelo usuário', $$delete from public.audit_logs where true$$, 'permission denied');
reset role;
select t.falha('auditoria imutável até para o dono do banco', $$delete from public.audit_logs where true$$, 'histórico');

select t.como('eng@t'); set role authenticated;
select t.ok('engenharia vê só o projeto dela', (select array_agg(code) from public.projects)=array['P1']);
select t.ok('lotes de outro projeto invisíveis', (select count(*) from public.lots)=2);
select t.ok('não vê outros usuários', (select count(*) from public.users_profiles)=1);
select t.ok('não vê auditoria', (select count(*) from public.audit_logs)=0);
select t.ok('permissão do perfil', private.can((select id from public.projects),'engineering.import') and not private.can((select id from public.projects),'receipt.create'));
select t.falha('não se promove a administrador', $$update public.users_profiles set is_admin=true where true$$, 'permission denied');
select t.falha('não usa a função de administrador', $$select public.admin_set_user(auth.uid(),'active',true,'{}')$$, 'Somente o administrador');
select t.falha('não cria projeto', $$select public.save_project('{"code":"Z","name":"z","lots":[{"code":"A"}]}')$$, 'Somente o administrador');
select t.falha('não altera projeto sem permissão', format($$select public.save_project('{"id":"%s","code":"P1","name":"z","lots":[{"code":"A"}]}',1)$$,(select id from public.projects)), 'não permite');
select t.falha('não se vincula a outro projeto', $$insert into public.project_members select gen_random_uuid(), auth.uid(), id from public.roles limit 1$$, 'permission denied');
select t.falha('não cadastra empresa', $$insert into public.companies(name) values ('X')$$, 'row-level security');
select t.falha('gravação das próximas fases fechada', $$insert into public.towers(project_id,lot_id,number) select project_id,id,'1/1' from public.lots limit 1$$, 'permission denied');
reset role;

select t.como('novo@t'); set role authenticated;
select t.ok('pendente não vê nada', (select count(*) from public.projects)+(select count(*) from public.companies)+(select count(*) from public.roles)=0);
select t.ok('pendente recebe só o próprio contexto', public.my_context()->>'status'='pending' and public.my_context()->'permissions'='{}');
reset role;
set role anon;
select t.falha('visitante sem acesso às tabelas', $$select * from public.projects$$, 'permission denied');
select t.falha('visitante sem acesso às funções', $$select public.my_context()$$, 'permission denied');
reset role;

-- Regras estruturais das próximas fases (executadas como dono do banco).
select t.como('admin@t');
select id p1 from public.projects where code='P1' \gset
select id p2 from public.projects where code='P2' \gset
select id l1 from public.lots where project_id=:'p1' and code='L1' \gset
select id lp2 from public.lots where project_id=:'p2' \gset
select id adm from public.users_profiles where email='admin@t' \gset
insert into public.towers(project_id,lot_id,number) values (:'p1',:'l1','T-1'),(:'p1',:'l1','T-2');
select id t1 from public.towers where number='T-1' \gset
select id t2 from public.towers where number='T-2' \gset
select t.falha('torre não aponta para lote de outro projeto', format($$insert into public.towers(project_id,lot_id,number) values ('%s','%s','X')$$,:'p1',:'lp2'), 'foreign key');
insert into public.documents(project_id,kind,file_name,storage_path,size_bytes,sha256) values (:'p1','construction_list','a.xlsx','a',1,repeat('a',64)) returning id doc \gset
insert into public.engineering_revisions(project_id,lot_id,document_code,revision_code,sequence,status,document_id) values (:'p1',:'l1','LC','0A',1,'effective',:'doc');
select t.falha('só uma revisão vigente por lote', format($$insert into public.engineering_revisions(project_id,lot_id,document_code,revision_code,sequence,status,document_id) values ('%s','%s','LC','0B',2,'effective','%s')$$,:'p1',:'l1',:'doc'), 'engineering_one_effective');
insert into public.inventory_receipts(project_id,received_on) values (:'p1',current_date) returning id rec \gset
insert into public.volume_labels(project_id,label_code,receipt_id) values (:'p1','ETQ-1',:'rec') returning id v1 \gset
insert into public.volume_labels(project_id,label_code,receipt_id,tower_id) values (:'p1','ETQ-2',:'rec',:'t2') returning id v2 \gset
select t.falha('etiqueta duplicada', format($$insert into public.volume_labels(project_id,label_code,receipt_id) values ('%s',' etq-1','%s')$$,:'p1',:'rec'), 'volume_labels_code_uq');
insert into public.inventory_reservations(project_id,volume_label_id,tower_id) values (:'p1',:'v1',:'t1');
select t.falha('volume não entra em duas torres', format($$insert into public.inventory_reservations(project_id,volume_label_id,tower_id) values ('%s','%s','%s')$$,:'p1',:'v1',:'t2'), 'reservation_one_active');
select t.falha('reserva respeita o destino da etiqueta', format($$insert into public.inventory_reservations(project_id,volume_label_id,tower_id) values ('%s','%s','%s')$$,:'p1',:'v2',:'t1'), 'outra torre');
insert into public.inventory_movements(project_id,volume_label_id,kind,quantity,request_id,occurred_at,created_by) values (:'p1',:'v1','receipt',1,'11111111-1111-1111-1111-111111111111',now(),:'adm');
select t.falha('movimentação não é excluída', $$delete from public.inventory_movements where true$$, 'histórico');
select t.falha('movimentação não é alterada', $$update public.inventory_movements set quantity=2 where true$$, 'histórico');
select t.falha('reenvio não duplica movimentação', format($$insert into public.inventory_movements(project_id,volume_label_id,kind,quantity,request_id,occurred_at,created_by) values ('%s','%s','receipt',1,'11111111-1111-1111-1111-111111111111',now(),'%s')$$,:'p1',:'v1',:'adm'), 'request_id');
select t.falha('ajuste exige justificativa', format($$insert into public.inventory_movements(project_id,volume_label_id,kind,quantity,request_id,occurred_at,created_by) values ('%s','%s','adjustment',1,gen_random_uuid(),now(),'%s')$$,:'p1',:'v1',:'adm'), 'check constraint');
select t.falha('lote com torres não é excluído', format($$select public.save_project('{"id":"%s","code":"P1","name":"y","status_id":"%s","lots":[{"code":"NOVO"}]}', %s)$$,:'p1',(select status_id from public.projects where id=:'p1'),(select version from public.projects where id=:'p1')), 'dados vinculados');
insert into storage.objects(bucket_id,name) values ('project-files',:'p1'||'/lc/a.xlsx'),('project-files',:'p2'||'/lc/b.xlsx'),('project-files','nome-solto.txt');
select t.como('eng@t'); set role authenticated;
select t.ok('arquivos só do próprio projeto', (select count(*) from storage.objects)=1);
reset role;
select t.ok('RLS ativo em todas as tabelas', not exists (select 1 from pg_tables where schemaname='public' and not rowsecurity));
select t.ok('nenhuma tabela liberada para visitante', not exists (select 1 from information_schema.role_table_grants where table_schema='public' and grantee='anon'));

\ir phases.sql
\pset footer off
\pset tuples_only on
select case when ok then '  ok   ' else ' FALHA ' end || nome || case when ok then '' else ' -> '||coalesce(detalhe,'') end from t.r order by n;
select count(*) filter (where ok) || ' de ' || count(*) || ' verificações aprovadas' from t.r;
do $$ begin if exists (select 1 from t.r where not ok) then raise exception 'Há verificações reprovadas.'; end if; end $$;
