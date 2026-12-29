-- Fundação e montagem: mastros, pinos em saldo próprio, stubs por posição, saídas parciais e dado faltante. Projeto fictício à parte.
select public.save_project(jsonb_build_object('code','PC','name','Fundação','status_id',(select id from public.config_options where domain='project_status' limit 1),'lots',jsonb_build_array(jsonb_build_object('code','C1')))) pc \gset
select id lc from public.lots where project_id=:'pc' \gset
reset role; insert into storage.objects(bucket_id,name) select 'project-files', :'pc'||'/listas/'||g from generate_series(1,9) g; set role authenticated;
-- M1: um mastro (10 torres). M2: dois mastros (10). S1: autoportante (4). M0: estaiada sem mastro na lista (2).
create temp table lista (x jsonb);
insert into lista select jsonb_build_object('row',g,'order',g,'number',g||'/1','usefulHeight',30) || case when g<=10 then '{"type":"M1","mastE":30}'::jsonb when g<=20 then '{"type":"M2","mastE":30,"mastF":31.5}' when g<=24 then '{"type":"S1","extension":6,"legA":3,"legB":3,"legC":3,"legD":3}' else '{"type":"M0"}' end from generate_series(1,26) g;
select t.falha('coluna do tipo igual à do número é recusada', format($$select public.confirm_construction_list('%s','%s',t.arq('%s',1),'{"revision":"0A","document":"D"}',(select jsonb_agg(x || jsonb_build_object('type',x->>'number')) from lista),null)$$,:'pc',:'lc',:'pc'), 'coluna do tipo');
select public.confirm_construction_list(:'pc',:'lc',t.arq(:'pc',2),'{"revision":"0A","document":"D","columns":{"legA":9}}',(select jsonb_agg(x) from lista),null);
create function pg_temp.c(p uuid, tipo text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.stubs_overview(p)->'types') x where x->>'type'=tipo $$;
create function pg_temp.n(p uuid, tipo text, k text) returns bigint language sql as $$ select count(*) filter (where (x->'civil'->>'apt')::boolean = (k='apt') and (k<>'none' or x->'civil'->>'issue' is not null)) from jsonb_array_elements(public.line_status(p)->'towers') x join public.towers w on w.id=(x->>'id')::uuid join public.tower_revisions tr on tr.tower_id=w.id join public.engineering_revisions e on e.id=tr.revision_id and e.status='effective' join public.tower_types tt on tt.id=tr.tower_type_id where tt.code=tipo $$;
create function pg_temp.ent(p uuid, tipo text, pos text, q int) returns jsonb language sql as $$ select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',p,'kind','stub','received_on',current_date-2,'invoice','N'||coalesce(tipo,'')||pos||q,'lines',jsonb_build_array(jsonb_build_object('type',tipo,'position',pos,'quantity',q,'unit','UN','description',pos||coalesce(' - '||tipo,''))))) $$;
select t.ok('um mastro: 1 pino por torre', pg_temp.c(:'pc','M1') @> '{"towers":10,"masts":1,"per_mast":1,"pins_needed":10,"issue":null}');
select t.ok('dois mastros: 2 pinos por torre', pg_temp.c(:'pc','M2') @> '{"towers":10,"masts":2,"pins_needed":20,"issue":null}');
select t.ok('estaiada reconhecida pela falta de pernas, com pendência de mastros', pg_temp.c(:'pc','M0') @> '{"guyed":true,"masts":null,"pins_needed":0,"issue":"Informe quantos mastros tem o tipo M0."}');
select t.ok('autoportante sem posições de stub: pendência cadastral, e não zero', pg_temp.c(:'pc','S1') @> '{"stubs_needed":null,"issue":"Cadastre as posições de stub do tipo S1."}');
-- O cenário relatado: saldo atende várias torres. A quantidade total digitada como unitária é recusada.
select t.falha('total do projeto no lugar da quantidade por stub', format($$select public.save_stub_items('%s','[{"type":"M2","position":"PINO 228","per_stub":481,"stubs_per_tower":2}]')$$,:'pc'), 'total do projeto');
select t.falha('pinos por torre que não fecham com os mastros', format($$select public.save_stub_items('%s','[{"type":"M2","position":"PINO 228","per_stub":1,"stubs_per_tower":3}]')$$,:'pc'), 'não fecham');
select public.save_stub_items(:'pc','[{"type":"M2","position":"PINO 228","per_stub":1,"stubs_per_tower":2},{"type":"M1","position":"PINO 228","per_stub":1,"stubs_per_tower":1}]');
select pg_temp.ent(:'pc','M2','PINO 228',17);
select t.ok('17 pinos: 10 torres de um mastro e 3 de dois, sem depender do tipo do recebimento', pg_temp.n(:'pc','M1','apt')=10 and pg_temp.n(:'pc','M2','apt')=3);
select t.ok('pino que sobra fica em uma torre parcial, e nenhum conta duas vezes', (select sum((x->'civil'->>'have')::int)=17 from jsonb_array_elements(public.line_status(:'pc')->'towers') x));
select pg_temp.ent(:'pc','M1','PINO 228',8);
select t.ok('novo recebimento atualiza as aptas', pg_temp.n(:'pc','M2','apt')=7 and public.stubs_overview(:'pc')->'pins' @> '[{"pin":"PINO 228","needed":30,"received":25,"shipped":0}]');
-- Saída parcial: baixa do Hub sem perder o atendimento.
select key ik from jsonb_array_elements(public.stock_items(:'pc')->'items') x cross join lateral (select x->>'key' key) k limit 1 \gset
select gen_random_uuid() ex \gset
select public.register_exit(jsonb_build_object('id',:'ex','project_id',:'pc','destination','Praça 1','shipped_on',current_date,'driver','F','plate','AAA0A00','lines',jsonb_build_array(jsonb_build_object('item_key',:'ik','quantity',6,'description','Pino'))));
select t.ok('saída parcial: expedido sobe, saldo cai e as torres seguem atendidas', public.stubs_overview(:'pc')->'pins' @> '[{"received":25,"shipped":6}]' and pg_temp.n(:'pc','M1','apt')+pg_temp.n(:'pc','M2','apt')=17 and (select sum((x->'civil'->>'out')::int)=6 from jsonb_array_elements(public.line_status(:'pc')->'towers') x));
select t.falha('saída acima do saldo é recusada', format($$select public.register_exit(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','destination','X','shipped_on',current_date,'lines',jsonb_build_array(jsonb_build_object('item_key','%s','quantity',500,'description','Pino'))))$$,:'pc',:'ik'), 'Saldo insuficiente');
select (x->>'id')::uuid tu from jsonb_array_elements(public.towers_overview(:'pc')) x where x->>'number'='20/1' \gset
select public.register_exit(jsonb_build_object('id',gen_random_uuid(),'project_id',:'pc','destination','Torre 20/1','shipped_on',current_date,'driver','F','plate','AAA0A00','lines',jsonb_build_array(jsonb_build_object('item_key',:'ik','quantity',2,'description','Pino','tower_id',:'tu'))));
select t.ok('pino enviado a uma torre conta para ela, e só para ela', t.sit(:'pc','20/1')->'civil' @> '{"apt":true,"have":2,"out":2}' and pg_temp.n(:'pc','M1','apt')+pg_temp.n(:'pc','M2','apt')=17 and (select sum((x->'civil'->>'have')::int)=25 from jsonb_array_elements(public.line_status(:'pc')->'towers') x));
select public.cancel_shipment(:'ex','erro');
select t.ok('saída cancelada devolve o saldo', public.stubs_overview(:'pc')->'pins' @> '[{"received":25,"shipped":2}]' and pg_temp.n(:'pc','M1','apt')+pg_temp.n(:'pc','M2','apt')=17);
-- Dado que falta é informado uma vez, por tipo.
select t.falha('três mastros não existem no cadastro', format($$select public.set_tower_foundation('%s','M0',true,3,1,null)$$,:'pc'), '1 ou 2 mastros');
select public.set_tower_foundation(:'pc','M0',true,2,2,'PINO 228');
select t.ok('pinos por mastro da especificação: 2 mastros com 2 pinos pedem 4', pg_temp.c(:'pc','M0') @> '{"masts":2,"per_mast":2,"pins_needed":8,"issue":null}');
-- Stubs: a torre só fecha com todas as posições.
select public.save_stub_items(:'pc','[{"type":"S1","position":"800G","per_stub":1,"stubs_per_tower":4},{"type":"S1","position":"801DG","per_stub":6,"stubs_per_tower":4}]');
select pg_temp.ent(:'pc','S1','800G',16); select pg_temp.ent(:'pc','S1','801DG',50);
select t.ok('stub: 16 e 50 peças fecham 2 torres; as demais ficam parciais', pg_temp.n(:'pc','S1','apt')=2 and pg_temp.c(:'pc','S1') @> '{"stubs_needed":16,"stubs_received":8}' and (select sum((x->'civil'->>'have')::int)=25+66 from jsonb_array_elements(public.line_status(:'pc')->'towers') x));
select t.ok('fundação e montagem são independentes: apta para fundar, sem material para montar', t.sit(:'pc','21/1') @> '{"apt":false,"civil":{"apt":true}}');
-- Modelo de pino diferente não atende.
select pg_temp.ent(:'pc','M2','PINO',800);
select t.ok('pino sem o modelo da engenharia fica fora da conta e aparece como não identificado', pg_temp.n(:'pc','M2','apt')<=10 and public.stubs_overview(:'pc')->'loose' @> '[{"position":"PINO","received":800}]' and public.stubs_overview(:'pc')->'pins' @> '[{"pin":"PINO 228","received":25}]');
-- Montagem de estrutura de um mastro.
select public.import_matrix(:'pc',t.arq(:'pc',3),'{"type":"M1","family":"guyed"}',jsonb_build_array(t.vol('base','TORRE BASICA - M1 P/ MASTRO',null,1,1,900)));
select public.prepare_type(:'pc','M1',30);
select t.ok('um mastro: composição calculada sem exigir o segundo', (select bool_and(x->>'status'='calculated') from jsonb_array_elements(public.towers_overview(:'pc')) x where x->>'type'='M1'));
select id vm from public.packaging_volumes where project_id=:'pc' limit 1 \gset
select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'pc','kind','steel','received_on',current_date-1,'invoice','V1','lines',jsonb_build_array(jsonb_build_object('volume_id',:'vm','quantity',3))));
select t.ok('montagem: 3 torres básicas e pinos de sobra liberam 3 torres, também aptas para fundação', (select count(*)=3 and bool_and((x->'civil'->>'apt')::boolean) from jsonb_array_elements(public.line_status(:'pc')->'towers') x where (x->>'apt')::boolean));
select t.ok('apta para montagem conta o pino uma vez', (select bool_and(x @> '{"need":2,"have":2,"kits":[["base",null,1],["pin",null,1]]}') from jsonb_array_elements(public.line_status(:'pc')->'towers') x where (x->>'apt')::boolean));
-- O histórico do 4D chega aos mesmos totais.
select t.ok('4D: necessidade e recebimento de fundação iguais aos do painel', (with h as (select public.aptitude_history(:'pc')->'civil' c) select (select sum((n->>1)::int) from h, jsonb_array_elements(c->'towers') w, jsonb_array_elements(w->2) n)=(select sum((x->'civil'->>'need')::int) from jsonb_array_elements(public.line_status(:'pc')->'towers') x) and (select sum((e->>3)::numeric) from h, jsonb_array_elements(c->'events') e)=25+66));
-- Refazer a leitura da mesma revisão guarda a anterior.
select public.confirm_construction_list(:'pc',:'lc',t.arq(:'pc',4),'{"revision":"0A","document":"D","again":true,"columns":{"legA":9}}',(select jsonb_agg(x) from lista),(select id from public.engineering_revisions where project_id=:'pc' and status='effective'));
select t.ok('mesma revisão relida: a anterior fica como substituída', (select array_agg(revision_code||'|'||status order by sequence)='{"0A (leitura 1)|superseded","0A|effective"}' from public.engineering_revisions where project_id=:'pc') and pg_temp.n(:'pc','M1','apt')=10);
select t.falha('ninguém grava a fundação pela tela', $$update public.tower_civil set apt=true where true$$, 'permission denied');
-- Lote com dois trechos: a numeração recomeça, o estoque é um só.
select gen_random_uuid() c2 \gset
reset role; insert into public.lots (id, project_id, code) values (:'c2', :'pc', 'C2'); set role authenticated;
select public.confirm_construction_list(:'pc',:'c2',t.arq(:'pc',5),'{"revision":"0A","document":"D2","columns":{"legA":9}}','[{"row":1,"order":1,"number":"1/1","type":"M2","usefulHeight":30,"mastE":30,"mastF":30},{"row":2,"order":2,"number":"90/1","type":"M2","usefulHeight":30,"mastE":30,"mastF":30}]',null);
select t.ok('trechos: cada um com a sua lista vigente, sem retirar a outra', (select count(*)=28 and count(*) filter (where x->>'lot'='C2')=2 from jsonb_array_elements(public.towers_overview(:'pc')) x));
select t.ok('trechos: número repetido leva o trecho no nome; número único, não', (select array_agg(x->>'number' order by x->>'number')='{"1/1 (C1)","1/1 (C2)","90/1"}' and bool_and(x->>'short' in ('1/1','90/1')) from jsonb_array_elements(public.towers_overview(:'pc')) x where x->>'short' in ('1/1','90/1')));
select t.ok('trechos: programar pede o trecho quando o número se repete', public.set_tower_plans(:'pc','[{"number":"1/1","date":"2027-02-01"}]') @> '{"saved":0}' and public.set_tower_plans(:'pc','[{"number":"1/1 (c2)","date":"2027-02-01"}]') @> '{"saved":1}');
select t.ok('trechos: necessidade soma os dois e o saldo é único', pg_temp.c(:'pc','M2') @> '{"towers":12,"pins_needed":24}' and public.stubs_overview(:'pc')->'pins' @> '[{"pin":"PINO 228","received":25}]' and (select sum((x->'civil'->>'have')::int)=25+66 from jsonb_array_elements(public.line_status(:'pc')->'towers') x));
select pg_temp.ent(:'pc',null,'PINO 228',4);
select t.ok('pino entra sem tipo de torre e soma no saldo', public.stubs_overview(:'pc')->'pins' @> '[{"received":29}]');
