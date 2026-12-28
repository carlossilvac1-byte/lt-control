-- Regras das Fases 2 a 4, com torres e matriz fictícias.
\o /dev/null
\set QUIET on
select t.como('admin@t'); set role authenticated;
select id p1 from public.projects where code='P2' \gset
select id l1 from public.lots where project_id=:'p1' \gset
reset role;
insert into storage.objects(bucket_id,name) select 'project-files', :'p1'||'/listas/'||g from generate_series(1,9) g;
create function t.arq(p text, n int) returns jsonb language sql as $$ select jsonb_build_object('name','f'||n,'path',p||'/listas/'||n,'size',10,'type','x','sha256',repeat(n::text,64)) $$;
create function t.vol(c text, cfg text, m numeric, i int, t int, w numeric) returns jsonb language sql as $$
  select jsonb_build_object('label','EMB T ('||cfg||') (VOL.'||i||'/'||t||')','configuration',cfg,'category',c,'measure',m,'index',i,'total',t,'weight',w,'pieces',2,'items',jsonb_build_array(jsonb_build_object('code',left(md5(cfg||i),4),'description','L 40','quantity',2,'unitWeight',w/2,'totalWeight',w,'page',1))) $$;
grant execute on all functions in schema t to authenticated;
select t.como('admin@t'); set role authenticated;
create function pg_temp.lista(ext numeric, legc numeric, mais boolean) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('row',1,'order',1,'number','1/1','type','AA','extension',ext,'legA',3,'legB',3,'legC',legc,'legD',3),
  jsonb_build_object('row',2,'order',2,'number','1/2','type','AA','extension',0,'legA',3,'legB',3,'legC',3,'legD',3),
  jsonb_build_object('row',3,'order',3,'number','2/1','type','EE','mastE',37.5,'mastF',36)) || case when mais then '[{"row":4,"order":4,"number":"9/9","type":"AA","extension":6,"legA":75,"legB":3,"legC":3,"legD":3}]'::jsonb else '[]'::jsonb end $$;
select t.falha('lista sem revisão', format($$select public.confirm_construction_list('%s','%s',t.arq('%s',1),'{}',pg_temp.lista(6,3,true),null)$$,:'p1',:'l1',:'p1'), 'Informe a revisão');
select public.confirm_construction_list(:'p1',:'l1',t.arq(:'p1',1),'{"revision":"0A","document":"DOC"}',pg_temp.lista(6,3,true),null) r1 \gset
select t.ok('lista confirmada: 4 torres, bloqueadas por falta de matriz', (:'r1')::jsonb @> '{"added":4,"blocked":4,"calculated":0}');
select t.falha('mesma revisão não entra duas vezes', format($$select public.confirm_construction_list('%s','%s',t.arq('%s',2),'{"revision":"0A","document":"DOC"}',pg_temp.lista(6,3,true),(select id from public.engineering_revisions where status='effective' and project_id='%s'))$$,:'p1',:'l1',:'p1',:'p1'), 'já foi importada');
select t.falha('conferência desatualizada é recusada', format($$select public.confirm_construction_list('%s','%s',t.arq('%s',2),'{"revision":"0B","document":"DOC"}',pg_temp.lista(6,3,true),null)$$,:'p1',:'l1',:'p1'), 'Outra revisão');
select t.falha('arquivo que não chegou é recusado', format($$select public.import_matrix('%s','{"name":"x","path":"%s/nao/existe","size":1,"sha256":"%s"}','{"type":"AA"}','[{}]')$$,:'p1',:'p1',repeat('9',64)), 'não chegou');
select public.import_matrix(:'p1',t.arq(:'p1',3),'{"type":"aa","family":"self_supporting"}',jsonb_build_array(t.vol('base','TORRE BASICA - AA',null,1,2,100),t.vol('base','TORRE BASICA - AA',null,2,2,50),t.vol('extension','EXT 6,0M - AA',6,1,1,40),t.vol('leg','PERNA 3,0M - AA',3,1,1,10))) m1 \gset
select t.ok('matriz em conferência não calcula nada', not exists (select 1 from public.tower_compositions where project_id=:'p1' and status='calculated'));
select public.decide_matrix(:'m1',true) r2 \gset
select t.ok('regras sugeridas aguardam aprovação', (:'r2')::jsonb @> '{"calculated":0}' and exists (select 1 from public.tower_compositions where status='blocked' and blocked_reasons::text like '%aguardam aprovação%'));
select public.approve_rules((select id from public.tower_types where project_id=:'p1' and code='AA')) r3 \gset
select t.ok('autoportante calculada após aprovação', (:'r3')::jsonb @> '{"calculated":2,"blocked":2}');
select t.ok('peso: básica + extensão + 4 pernas', (select expected_weight_kg from public.tower_compositions c join public.tower_revisions r on r.id=c.tower_revision_id join public.towers t on t.id=r.tower_id where t.number='1/1' and c.status='calculated')=230);
select t.ok('extensão zero não pede volume', (select expected_weight_kg from public.tower_compositions c join public.tower_revisions r on r.id=c.tower_revision_id join public.towers t on t.id=r.tower_id where t.number='1/2' and c.status='calculated')=190);
select t.ok('perna fora da matriz bloqueia com motivo', exists (select 1 from public.tower_compositions where status='blocked' and blocked_reasons::text like '%Perna A de 75 m sem volume%'));
select public.import_matrix(:'p1',t.arq(:'p1',4),'{"type":"EE","family":"guyed"}',jsonb_build_array(t.vol('base','TORRE BASICA - EE P/ MASTRO',null,1,1,1000),t.vol('extension','EXT 4,5M - EE',4.5,1,1,45),t.vol('extension','EXT 6,0M - EE',6,1,1,60))) m2 \gset
select public.decide_matrix(:'m2',true);
select t.ok('estaiada pede a altura do mastro', exists (select 1 from public.tower_compositions where status='blocked' and blocked_reasons::text like '%altura do mastro sem extensão%'));
select public.set_tower_type((select id from public.tower_types where project_id=:'p1' and code='EE'),'guyed',25.5);
select public.approve_rules((select id from public.tower_types where project_id=:'p1' and code='EE'));
-- E: 12 m = 2×6; F: 10,5 m = 6 + 4,5; básica por mastro × 2
select t.ok('estaiada: 2 básicas + 3×6 + 1×4,5', (select expected_weight_kg from public.tower_compositions c join public.tower_revisions r on r.id=c.tower_revision_id join public.towers t on t.id=r.tower_id where t.number='2/1' and c.status='calculated')=2225);
select id rv from public.engineering_revisions where status='effective' and project_id=:'p1' \gset
select public.confirm_construction_list(:'p1',:'l1',t.arq(:'p1',5),'{"revision":"0B","document":"DOC"}',pg_temp.lista(0,3,false),:'rv') r4 \gset
select t.ok('nova revisão compara torre a torre', (:'r4')::jsonb @> '{"changed":1,"unchanged":2,"removed":1}');
select t.ok('revisão anterior preservada', (select status from public.engineering_revisions where id=:'rv')='superseded' and (select count(*) from public.tower_revisions where revision_id=:'rv')=4);
select t.ok('mudança registrada com antes e depois', public.revision_changes((select id from public.engineering_revisions where status='effective' and project_id=:'p1'))->0->'fields'->0 @> '{"field":"extension_m","from":6.00,"to":0.00}');
-- recebimento
select id t11 from public.towers where project_id=:'p1' and number='1/1' \gset
select id t12 from public.towers where project_id=:'p1' and number='1/2' \gset
select id vb1 from public.packaging_volumes where project_id=:'p1' and configuration='TORRE BASICA - AA' and volume_index=1 \gset
select id vb2 from public.packaging_volumes where project_id=:'p1' and configuration='TORRE BASICA - AA' and volume_index=2 \gset
select id vp from public.packaging_volumes where project_id=:'p1' and configuration='PERNA 3,0M - AA' \gset
select id kd from public.config_options where code='street' \gset
select public.save_locations(:'p1', jsonb_build_array(jsonb_build_object('code','r1','kind_id',:'kd')));
select id loc from public.inventory_locations where project_id=:'p1' \gset
select gen_random_uuid() rid \gset
create function pg_temp.rec(i uuid, p uuid, l jsonb) returns jsonb language sql as $$ select jsonb_build_object('id',i,'project_id',p,'received_on',current_date-1,'invoice','123','lines',l) $$;
select public.register_receipt(pg_temp.rec(:'rid',:'p1',jsonb_build_array(jsonb_build_object('volume_id',:'vb1','copies',1,'location_id',:'loc'),jsonb_build_object('volume_id',:'vb2','copies',1),jsonb_build_object('volume_id',:'vp','copies',5),jsonb_build_object('label','abc-1')))) r5 \gset
select t.ok('recebimento de volumes iguais gera identificação', (:'r5')::jsonb @> '{"volumes":8}' and jsonb_array_length((:'r5')::jsonb->'codes')=7);
select t.ok('reenviar o mesmo recebimento não duplica', public.register_receipt(pg_temp.rec(:'rid',:'p1','[{"label":"zz"}]')) @> '{"repeated":true}' and (select count(*) from public.volume_labels where receipt_id=:'rid')=8);
select t.falha('etiqueta repetida é recusada', format($$select public.register_receipt(pg_temp.rec(gen_random_uuid(),'%s','[{"label":"ABC-1"}]'))$$,:'p1'), 'já foi recebida');
select t.ok('alertas de volume não identificado e sem local', public.project_alerts(:'p1') @> '{"unidentified":1,"no_location":7}');
select public.allocate_towers(:'p1',array[:'t11',:'t12']::uuid[],true) r6 \gset
select t.ok('distribuição atende só a torre que fecha o kit', (:'r6')::jsonb = '{"volumes":6,"towers":1}');
select t.ok('estoque livre desconta reservas', (select (x->>'free')::int from jsonb_array_elements(public.volumes_overview(:'p1')) x where x->>'id'=:'vp')=1);
select t.falha('volume reservado não vai para outra torre', format($$select public.reserve_volumes('%s',(select array_agg(volume_label_id) from (select volume_label_id from public.inventory_reservations where project_id='%s' limit 1) z))$$,:'t12',:'p1'), 'já está reservado');
select t.falha('torre recusa volume que não precisa', format($$select public.reserve_volumes('%s',(select array_agg(id) from (select id from public.volume_labels where packaging_volume_id='%s' and id not in (select volume_label_id from public.inventory_reservations) limit 1) z))$$,:'t11',:'vp'), 'não precisa');
-- expedição
select gen_random_uuid() sid \gset
select public.save_shipment(jsonb_build_object('id',:'sid','project_id',:'p1','towers',jsonb_build_array(:'t11')));
select t.falha('saída exige destino e placa', format($$select public.advance_shipment('%s',(select id from public.config_options where code='in_transit'),null,null)$$,:'sid'), 'destino e placa');
select public.save_shipment(jsonb_build_object('id',:'sid','project_id',:'p1','destination','Torre 1/1','plate','abc1d23'));
select t.falha('entrega antes da saída', format($$select public.advance_shipment('%s',(select id from public.config_options where code='delivered'),null,null)$$,:'sid'), 'Confirme a saída');
select public.advance_shipment(:'sid',(select id from public.config_options where code='in_transit'),null,null);
select t.ok('saída baixa o estoque e mantém a torre atendida', (select bool_and(state='shipped' and location_id is null) from public.volume_labels where id in (select volume_label_id from public.shipment_items where shipment_id=:'sid')) and (select x @> '{"received":6,"shipped":6}' from jsonb_array_elements(public.towers_overview(:'p1')) x where x->>'number'='1/1'));
select t.falha('ordem que saiu não muda', format($$select public.save_shipment(jsonb_build_object('id','%s','project_id','%s'))$$,:'sid',:'p1'), 'já saiu');
select public.advance_shipment(:'sid',(select id from public.config_options where code='delivered'),null,null);
-- montagem
select t.ok('expedir e entregar não monta a torre', not exists (select 1 from public.assembly_records where tower_id=:'t11'));
select t.falha('apontar montagem incompleta exige liberação', format($$select public.record_assembly(jsonb_build_object('tower_id','%s','status_id',(select id from public.config_options where code='in_progress'),'reference_date',current_date-1,'started_on',current_date-1,'progress',10))$$,:'t12'), 'não está completo');
select t.falha('liberar torre incompleta exige justificativa', format($$select public.release_tower('%s','')$$,:'t12'), 'justificativa');
select public.release_tower(:'t11','');
select t.falha('concluir exige 100%', format($$select public.record_assembly(jsonb_build_object('tower_id','%s','version',2,'status_id',(select id from public.config_options where code='done'),'reference_date',current_date-1,'started_on',current_date-2,'progress',90))$$,:'t11'), '100%');
select t.falha('data futura é recusada', format($$select public.record_assembly(jsonb_build_object('tower_id','%s','version',2,'status_id',(select id from public.config_options where code='in_progress'),'reference_date',current_date+9,'started_on',current_date-2,'progress',9))$$,:'t11'), 'futuras');
select public.record_assembly(jsonb_build_object('tower_id',:'t11','version',2,'status_id',(select id from public.config_options where code='done'),'reference_date',current_date-1,'started_on',current_date-2,'finished_on',current_date-1,'progress',100,'team','A'));
select t.ok('histórico guarda liberação e conclusão', jsonb_array_length(public.tower_sheet(:'t11')->'records')=2);
select t.falha('devolução exige motivo', format($$select public.adjust_volume((select volume_label_id from public.shipment_items where shipment_id='%s' limit 1),'return',null,null,'')$$,:'sid'), 'justificativa');
select id vl from public.volume_labels where packaging_volume_id=:'vp' and state in ('received','stored') limit 1 \gset
select public.check_volume(:'vl',(select jsonb_agg(jsonb_build_object('material_id',material_id,'quantity',1)) from public.packaging_volume_items where packaging_volume_id=:'vp')) ck \gset
select t.ok('conferência interna acusa falta de peça e tira do disponível', :'ck'='divergent' and (select (x->>'free')::int from jsonb_array_elements(public.volumes_overview(:'p1')) x where x->>'id'=:'vp')=0);
-- consultas das fases 5 e 6
select t.ok('linha do tempo termina igual à situação atual', (select sum((m->>2)::int)=(select sum((x->>'received')::int) from jsonb_array_elements(public.towers_overview(:'p1')) x) and sum((m->>3)::int)=(select sum((x->>'shipped')::int) from jsonb_array_elements(public.towers_overview(:'p1')) x) and sum((m->>4)::int)=(select sum((x->>'delivered')::int) from jsonb_array_elements(public.towers_overview(:'p1')) x) from jsonb_array_elements(public.timeline(:'p1')->'material') m));
select t.ok('linha do tempo traz os apontamentos nas datas informadas', (select count(*)=2 and bool_or((a->>0)::date=current_date-1 and (a->>3)::numeric=100) from jsonb_array_elements(public.timeline(:'p1')->'assembly') a));
select t.ok('coordenadas saem sem conversão, uma por torre', jsonb_array_length(public.line_geometry(:'p1'))=jsonb_array_length(public.towers_overview(:'p1')));
select t.ok('relatório de volumes: pátio é parte do total', jsonb_array_length(public.labels_report(:'p1',true)) between 1 and jsonb_array_length(public.labels_report(:'p1',false))-1);
select t.ok('movimentações completas e período respeitado', jsonb_array_length(public.movements_report(:'p1',null,null))=(select count(*) from public.inventory_movements where project_id=:'p1') and public.movements_report(:'p1','2001-01-01','2001-01-02')='[]');
select t.ok('peças faltantes separam pendência e diferença de conferência', (select sum((x->>'pending')::numeric)>0 and sum((x->>'short')::numeric)>0 from jsonb_array_elements(public.missing_items(:'p1')) x));
-- lançamentos por categoria e saída por quantidade
create temp table j(k text primary key, v jsonb); grant all on j to authenticated;
insert into j values ('f', public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','fastener','received_on','2026-01-10','invoice','900','supplier','Fábrica X','lines','[{"description":"PARAF M16 X 50","quantity":100,"unit_weight":0.107,"category":"PARAFUSOS","line_key":"k1"},{"description":"PORCA M16","quantity":50,"unit_weight":0.033,"line_key":"k2"}]'::jsonb)));
insert into j values ('f2', public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','fastener','received_on','2026-01-12','invoice','901','supplier','fábrica x','lines','[{"description":"paraf m16 x 50","quantity":60,"unit_weight":0.107}]'::jsonb)));
insert into j values ('r', public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','fastener','received_on','2026-01-10','invoice','900','supplier','Fábrica X','lines','[{"description":"PARAF M16 X 50","quantity":100,"unit_weight":0.107,"line_key":"k1"},{"description":"ARRUELA M16","quantity":10,"line_key":"k3"}]'::jsonb)));
select t.ok('reimportar não duplica linha e usa a mesma NF', (select v from j where k='r') @> '{"lines":1,"skipped":1}' and (select v->>'id' from j where k='r')=(select v->>'id' from j where k='f') and (select count(*) from public.companies where upper(name)='FÁBRICA X')=1);
insert into j values ('c', public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','cable','received_on','2026-01-10','invoice','902','supplier','Cabos Y','lines','[{"description":"CABO TESTE","reel":"C1/1","quantity":2479,"weight":2900,"reel_type":"190/100"}]'::jsonb)));
select t.falha('carretel repetido é recusado', format($$select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','kind','cable','received_on','2026-01-11','invoice','903','lines','[{"description":"CABO TESTE","reel":"c1/1","quantity":1}]'::jsonb))$$,:'p1'), 'já foi lançado');
insert into j values ('s', public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','steel','received_on','2026-01-10','invoice','904','lines',jsonb_build_array(jsonb_build_object('volume_id',:'vp','quantity',5,'unit_weight',12)))));
select t.ok('ferragem com matriz vira um volume físico por unidade', (select v from j where k='s') @> '{"lines":1,"labels":5}');
insert into j select 'i', x from jsonb_array_elements(public.stock_items(:'p1')->'items') x where x->>'description' ilike 'paraf m16 x 50';
select t.ok('saldo soma lotes do mesmo material', (select (v->>'free')::numeric from j where k='i')=160);
select gen_random_uuid() s2 \gset
select public.save_shipment(jsonb_build_object('id',:'s2','project_id',:'p1','destination','Torre 1/2','plate','abc1d23','request','{"number":"237"}'::jsonb,'lines',jsonb_build_array(jsonb_build_object('item_key',(select v->>'key' from j where k='i'),'quantity',130,'sap','38009951','tower_id',:'t12'))));
select t.ok('saída parcial divide o lote mais novo e conserva quantidade e peso', (select sum(quantity)=160 and round(sum(weight_kg),2)=17.12 and count(*)=3 from public.volume_labels where project_id=:'p1' and upper(description)='PARAF M16 X 50') and (select (x->>'free')::numeric=30 and x->>'sap'='38009951' from jsonb_array_elements(public.stock_items(:'p1')->'items') x where x->>'description' ilike 'paraf m16 x 50'));
select t.falha('não sai mais do que o saldo', format($$select public.save_shipment(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','lines',jsonb_build_array(jsonb_build_object('item_key','%s','quantity',31))))$$,:'p1',(select v->>'key' from j where k='i')), 'Saldo insuficiente');
select t.falha('torre não recebe volume além do que precisa', format($$select public.save_shipment(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','lines',jsonb_build_array(jsonb_build_object('volume_id','%s','tower_id','%s','quantity',50))))$$,:'p1',:'vp',:'t12'), 'não precisa');
select public.advance_shipment(:'s2',(select id from public.config_options where code='in_transit'),null,null);
select t.ok('lançamento mostra entrada, saída e saldo na mesma linha', (select x @> '{"quantity":60,"shipped":30,"balance":30}' from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'invoice'='901') and (select x @> '{"quantity":100,"shipped":100,"balance":0}' from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'invoice'='900' and x->>'description'='PARAF M16 X 50'));
select t.falha('lançamento que já saiu não é cancelado', format($$select public.cancel_entry('%s','erro')$$,(select x->>'id' from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'invoice'='901')), 'não pode ser cancelado');
select public.cancel_entry((select (x->>'id')::uuid from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'invoice'='902'),'NF errada');
select t.ok('cancelado sai do saldo e libera o carretel', not exists (select 1 from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'invoice'='902') and (public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','cable','received_on','2026-01-11','invoice','903','lines','[{"description":"CABO TESTE","reel":"C1/1","quantity":10}]'::jsonb))->>'lines')='1');
select t.ok('potencial traz saldo livre e falta de cada torre', (select jsonb_array_length(x->'towers')>=1 and jsonb_array_length(x->'volumes')>=1 and (select sum((v->>1)::int) from jsonb_array_elements(x->'volumes') v)=(select sum((o->>'free')::int) from jsonb_array_elements(public.volumes_overview(:'p1')) o where (o->>'needed')::int>0) from public.assembly_potential(:'p1') x));
select public.save_pending_entries(:'p1','[{"line_key":"w1","type":"ZZ"},{"line_key":"k2","type":"ZZ"}]') w \gset
select t.ok('linha já lançada não volta para a espera', :'w'='1' and public.clear_pending_entries(:'p1','["w1"]')=1);
select public.save_stub_items(:'p1', jsonb_build_array(jsonb_build_object('type',(select x->>'type' from jsonb_array_elements(public.towers_overview(:'p1')) x where x->>'number'='1/1'),'position','800G','per_stub',1,'stubs_per_tower',4),jsonb_build_object('type',(select x->>'type' from jsonb_array_elements(public.towers_overview(:'p1')) x where x->>'number'='1/1'),'position','801DG','per_stub',6,'stubs_per_tower',4)));
select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','stub','received_on','2026-01-10','invoice','905','lines',jsonb_build_array(jsonb_build_object('description','STUB 800G','type',(select x->>'type' from jsonb_array_elements(public.towers_overview(:'p1')) x where x->>'number'='1/1'),'position','800g','quantity',9),jsonb_build_object('description','STUB 801DG','type',(select x->>'type' from jsonb_array_elements(public.towers_overview(:'p1')) x where x->>'number'='1/1'),'position','801DG','quantity',41))));
select t.ok('stubs: menor posição limita os montáveis e as torres aptas', (select x @> '{"stubs":6,"ready":1}' from jsonb_array_elements(public.stubs_overview(:'p1')->'types') x where (x->>'stubs') is not null));
-- mapa de montagem e liberação do tipo em um passo
select t.ok('mapa traz o necessário por medida', exists (select 1 from jsonb_array_elements(public.assembly_potential(:'p1')->'towers') x where x->0 = to_jsonb(:'t12'::text) and x->2 @> '[["base",null,1],["leg",3.00,4]]'));
select t.ok('sem posições de pino cadastradas não há limite por pino', public.assembly_potential(:'p1')->'pins' = '{}');
select t.falha('tipo sem matriz não é liberado', format($$select public.prepare_type('%s','ZZ',null)$$,:'p1'), 'não encontrado');
select public.save_stub_items(:'p1','[{"type":"EE","position":"PINO T","per_stub":1,"stubs_per_tower":2},{"type":"AA","position":"S1","per_stub":1,"stubs_per_tower":4}]');
select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','stub','received_on',current_date-1,'invoice','9','supplier','F','lines','[{"type":"EE","position":"PINO T","quantity":5,"unit":"UN","description":"PINO T - EE"}]'::jsonb));
select t.ok('pino recebido e necessário por torre, só nas estaiadas', public.assembly_potential(:'p1')->'pins' = '{"EE":[5,2]}');
select public.import_matrix(:'p1',t.arq(:'p1',6),'{"type":"EE","family":"guyed"}',jsonb_build_array(t.vol('base','TORRE BASICA - EE P/ MASTRO',null,1,1,1001),t.vol('extension','EXT 4,5M - EE',4.5,1,1,45),t.vol('extension','EXT 6,0M - EE',6,1,1,60)));
reset role; update public.tower_types set composition_params = composition_params - 'mast_base_m' where project_id=:'p1' and code='EE'; delete from public.composition_rules where tower_type_id=(select id from public.tower_types where project_id=:'p1' and code='EE'); select t.como('admin@t'); set role authenticated;
select t.falha('estaiada só é liberada com a altura do mastro', format($$select public.prepare_type('%s','EE',null)$$,:'p1'), 'altura do mastro');
select public.prepare_type(:'p1','ee',25.5) r9 \gset
select t.ok('um passo aprova matriz, mastro e regras', (:'r9')::jsonb @> '{"blocked":0}' and not exists (select 1 from public.composition_rules r join public.tower_types x on x.id=r.tower_type_id where x.code='EE' and x.project_id=:'p1' and r.approved_at is null) and (select count(*) from public.packaging_matrix_revisions r join public.packaging_matrices m on m.id=r.matrix_id join public.tower_types x on x.id=m.tower_type_id where x.code='EE' and x.project_id=:'p1' and r.status='effective')=1);
-- motor de aptidão: calculado pelo banco a cada gravação, sem volume contado duas vezes
reset role;
create function t.coerente(p uuid) returns boolean language plpgsql as $$
declare ok boolean;
begin
  -- alocado nunca passa do livre; apta só com tudo destinado; consolidado igual à soma dos volumes individuais
  select not exists (select 1 from (select x->>0 v, sum((x->>3)::int) n from public.tower_aptitude a, jsonb_array_elements(a.alloc) x where a.project_id=p group by 1) z where n > (select count(*) from public.volume_labels l where l.packaging_volume_id=z.v::uuid and l.state in ('received','stored') and l.divergence is null and l.inner_check<>'divergent' and l.tower_id is null and not exists (select 1 from public.inventory_reservations r where r.volume_label_id=l.id and r.released_at is null)))
     and not exists (select 1 from public.tower_aptitude a where a.project_id=p and a.apt <> (a.needed = a.allocated))
     and not exists (select 1 from jsonb_array_elements(public.stock_summary(p)) x where (x->>'received')::numeric <> (x->>'free')::numeric+(x->>'reserved')::numeric+(x->>'divergent')::numeric+(x->>'transit')::numeric+(x->>'site')::numeric+(x->>'consumed')::numeric or (x->>'balance')::numeric <> (x->>'free')::numeric+(x->>'reserved')::numeric+(x->>'divergent')::numeric)
     and (select sum((x->>'received')::numeric) from jsonb_array_elements(public.stock_summary(p)) x) = (select sum(quantity) from public.volume_labels where project_id=p and state<>'written_off') into ok;
  return ok;
end $$;
create function t.sit(p uuid, n text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.line_status(p)->'towers') x join public.towers w on w.id=(x->>'id')::uuid where w.number=n and w.project_id=p $$;
set role authenticated;
-- lançamento e baixa em transações próprias: o cálculo roda no fim de cada uma
select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','steel','received_on',current_date-3,'invoice','M1','lines',jsonb_build_array(jsonb_build_object('volume_id',:'vb1','quantity',3),jsonb_build_object('volume_id',:'vp','quantity',20))));
select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id',:'p1','kind','steel','received_on',current_date-2,'invoice','M2','lines',jsonb_build_array(jsonb_build_object('volume_id',:'vb2','quantity',3))));
select t.ok('entrada torna a torre apta sem nenhuma ação', t.sit(:'p1','1/2') @> '{"s":"apt","apt":true,"lack":[]}');
select t.ok('data de disponibilidade é a do último volume recebido que a atende', (t.sit(:'p1','1/2')->>'ready_on')::date >= current_date-3);
select t.ok('alocação e saldos coerentes após a entrada', t.coerente(:'p1'));
select x->>'id' lx from jsonb_array_elements(public.search_labels(:'p1',jsonb_build_object('volume',:'vb2','view','free'))->'rows') x limit 1 \gset
reset role; create temp table livre as select l.id from public.volume_labels l where l.packaging_volume_id=:'vb2' and l.state in ('received','stored') and not exists (select 1 from public.inventory_reservations r where r.volume_label_id=l.id and r.released_at is null); grant select on livre to authenticated; set role authenticated;
select count(public.adjust_volume(id,'write_off',null,null,'teste')) from livre;
select t.ok('baixa do volume tira a aptidão e diz o que impede', t.sit(:'p1','1/2') @> '{"s":"pending","apt":false,"lack":[["base",null,1,true]]}');
select t.ok('material que mais impede aparece no consolidado', public.line_status(:'p1')->'gaps' @> jsonb_build_array(jsonb_build_object('volume_id',:'vb2','missing',1,'blocks',1)));
select count(public.adjust_volume(id,'restore',null,null,'teste')) from livre;
select t.ok('estorno devolve a aptidão', t.sit(:'p1','1/2') @> '{"s":"apt"}' and t.coerente(:'p1'));
-- reserva, saída, chegada ao canteiro e consumo são etapas diferentes
select gen_random_uuid() s9 \gset
select public.save_shipment(jsonb_build_object('id',:'s9','project_id',:'p1','destination','Canteiro 1','plate','AAA0A00','lines',(select jsonb_agg(jsonb_build_object('volume_id',x->>'id','tower_id',:'t12','quantity',(x->>'needed')::int-(select coalesce(sum((y->>'held')::int),0) from jsonb_array_elements(public.tower_materials(:'t12')->'volumes') y where y->>'id'=x->>'id' and y->'places' @> '[["Em trânsito"]]'))) from jsonb_array_elements(public.tower_materials(:'t12')->'volumes') x)));
select t.ok('separado para a torre: segue apta e reservado', t.sit(:'p1','1/2') @> '{"apt":true}' and t.coerente(:'p1'));
select public.advance_shipment(:'s9',(select id from public.config_options where code='in_transit'),null,null);
select t.ok('expedido não é consumido: só a torre 1/1, já concluída, tem consumo', (select sum((x->>'transit')::numeric)=6 and sum((x->>'consumed')::numeric)=6 from jsonb_array_elements(public.stock_summary(:'p1')) x where x->>'volume_id' in (:'vb1',:'vb2',:'vp')) and t.coerente(:'p1'));
select public.advance_shipment(:'s9',(select id from public.config_options where code='delivered'),null,null);
select t.ok('chegada ao canteiro fica no histórico da torre', public.tower_materials(:'t12')->'moves' @> '[{"kind":"delivery","n":6}]' and public.tower_materials(:'t12')->'volumes'->0->'places'->0->>0 = 'No canteiro');
select public.release_tower(:'t12','ok');
select public.record_assembly(jsonb_build_object('tower_id',:'t12','version',(select version from public.assembly_records where tower_id=:'t12'),'status_id',(select id from public.config_options where code='in_progress'),'progress',50,'started_on',current_date,'reference_date',current_date));
select t.ok('em montagem', t.sit(:'p1','1/2') @> '{"s":"assembly"}');
select public.record_assembly(jsonb_build_object('tower_id',:'t12','version',(select version from public.assembly_records where tower_id=:'t12'),'status_id',(select id from public.config_options where code='done'),'progress',100,'started_on',current_date,'finished_on',current_date,'reference_date',current_date));
select t.ok('conclusão consome o material do canteiro', t.sit(:'p1','1/2') @> '{"s":"done"}' and public.tower_materials(:'t12')->'moves' @> '[{"kind":"consumption","n":6}]' and t.coerente(:'p1'));
select t.falha('consumido não volta ao pátio por devolução', format($$select public.adjust_volume((select volume_label_id from public.shipment_items where shipment_id='%s' limit 1),'return',null,null,'x')$$,:'s9'), 'não saiu do pátio');
select public.record_assembly(jsonb_build_object('tower_id',:'t12','version',(select version from public.assembly_records where tower_id=:'t12'),'status_id',(select id from public.config_options where code='in_progress'),'progress',90,'started_on',current_date,'reference_date',current_date));
select t.ok('reabrir a montagem desfaz o consumo e mantém o registro', (select bool_and(l.state='delivered') from public.volume_labels l join public.shipment_items i on i.volume_label_id=l.id where i.shipment_id=:'s9') and t.coerente(:'p1'));
select t.falha('só material no canteiro pode ser consumido', format($$select public.consume_volume((select id from public.volume_labels where project_id='%s' and state='received' limit 1),false,'')$$,:'p1'), 'recebido no canteiro');
select t.ok('consulta individual acha por fornecedor, romaneio e material', (public.search_labels(:'p1','{"view":"site"}')->>'total')::int >= 6 and public.search_labels(:'p1','{}')->'rows'->0 ? 'supplier');
select public.set_tower_shape((select id from public.tower_types where project_id=:'p1' and code='AA'),'{"base_m":8.5}');
select t.falha('medida fora do limite é recusada', format($$select public.set_tower_shape((select id from public.tower_types where project_id='%s' and code='AA'),'{"base_m":900}')$$,:'p1'), '0,3 e 120');
-- material só para a torre certa: a trava está no banco, não na tela
select v.id ve from public.packaging_volumes v join public.packaging_matrix_revisions r on r.id=v.matrix_revision_id and r.status='effective' where v.project_id=:'p1' and v.configuration='EXT 6,0M - EE' \gset
select v.id vx from public.packaging_volumes v join public.packaging_matrix_revisions r on r.id=v.matrix_revision_id and r.status='effective' where v.project_id=:'p1' and v.configuration='EXT 6,0M - AA' \gset
select id t21 from public.towers where project_id=:'p1' and number='2/1' \gset
create function pg_temp.lan(p uuid, nf text, l jsonb, m jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('id',gen_random_uuid(),'project_id',p,'kind','steel','received_on',current_date-1,'invoice',nf,'supplier','Fab','lines',jsonb_build_array(l)) || m $$;
select t.falha('lançamento para tipo diferente do volume é recusado', format($$select public.register_entries(pg_temp.lan('%s','C1',jsonb_build_object('volume_id','%s','type','AA','quantity',1)))$$,:'p1',:'ve'), 'é do tipo EE, e o lançamento é para AA');
select t.falha('lançamento para torre de outro tipo é recusado', format($$select public.register_entries(pg_temp.lan('%s','C1',jsonb_build_object('volume_id','%s','tower_id','%s','quantity',1)))$$,:'p1',:'ve',:'t12'), 'a torre 1/2 é AA');
select t.falha('volume do mesmo tipo fora da composição é recusado', format($$select public.register_entries(pg_temp.lan('%s','C1',jsonb_build_object('volume_id','%s','tower_id','%s','quantity',1)))$$,:'p1',:'vx',:'t12'), 'A composição da torre 1/2 não tem');
select t.falha('texto de volume que não existe na matriz é recusado', format($$select public.register_entries(pg_temp.lan('%s','C1','{"description":"EXT 9,0M - AA (VOL.1/1)","type":"AA","quantity":1}'))$$,:'p1'), 'não está na matriz');
select t.falha('etiqueta para torre de outro tipo é recusada', format($$select public.register_receipt(pg_temp.rec(gen_random_uuid(),'%s',jsonb_build_array(jsonb_build_object('volume_id','%s','tower_id','%s'))))$$,:'p1',:'ve',:'t12'), 'Material incompatível');
select t.ok('nada foi gravado pelas tentativas recusadas', not exists (select 1 from public.inventory_receipts where project_id=:'p1' and invoice_number='C1'));
select t.falha('torre não recebe mais do que a composição pede', format($$select public.register_entries(pg_temp.lan('%s','C2',jsonb_build_object('volume_id','%s','tower_id','%s','quantity',4)))$$,:'p1',:'ve',:'t21'), 'só precisa receber mais 3');
select public.register_entries(pg_temp.lan(:'p1','C2',jsonb_build_object('volume_id',:'ve','type','EE','tower_id',:'t21','quantity',2)));
select t.ok('recebimento parcial fica destinado à torre e some do saldo livre', (select x @> '{"needed":3,"held":2,"missing":1}' from jsonb_array_elements(public.tower_materials(:'t21')->'volumes') x where x->>'id'=:'ve') and (select (x->>'free')::int=0 and (x->>'received')::int=2 from jsonb_array_elements(public.volumes_overview(:'p1')) x where x->>'id'=:'ve') and t.coerente(:'p1'));
select t.falha('lançamento igual na mesma NF é recusado', format($$select public.register_entries(pg_temp.lan('%s','C2',jsonb_build_object('volume_id','%s','quantity',2)))$$,:'p1',:'ve'), 'Já existe um lançamento igual');
select t.ok('com confirmação, a repetição entra', (public.register_entries(pg_temp.lan(:'p1','C2',jsonb_build_object('volume_id',:'ve','quantity',2),'{"allow_repeat":true}'))->>'labels')::int=2);
select t.ok('planilha reconhece o que já foi digitado, sem duplicar', (public.register_entries(pg_temp.lan(:'p1','C2',jsonb_build_object('volume_id',:'ve','quantity',2,'line_key','kx')))->>'skipped')::int=1);
select t.falha('reserva para torre de outro tipo é recusada', format($$select public.reserve_volumes('%s',(select array_agg(id) from (select l.id from public.volume_labels l where l.packaging_volume_id='%s' and not exists (select 1 from public.inventory_reservations r where r.volume_label_id=l.id) limit 1) z))$$,:'t12',:'ve'), '');
select t.falha('saída de volume sem torre é recusada', format($$select public.save_shipment(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','lines',jsonb_build_array(jsonb_build_object('volume_id','%s','quantity',1))))$$,:'p1',:'ve'), 'Informe a torre');
select t.falha('saída de volume para torre de outro tipo é recusada', format($$select public.save_shipment(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','request',jsonb_build_object('tower_id','%s'),'lines',jsonb_build_array(jsonb_build_object('volume_id','%s','quantity',1))))$$,:'p1',:'t12',:'ve'), 'Material incompatível');
-- solicitação numerada e romaneio emitido
select gen_random_uuid() s10 \gset
select public.save_shipment(jsonb_build_object('id',:'s10','project_id',:'p1','destination','Torre 2/1','plate','aaa1a11','request',jsonb_build_object('tower_id',:'t21'),'lines',jsonb_build_array(jsonb_build_object('volume_id',:'ve','quantity',1))));
select t.ok('solicitação sem número recebe o seguinte, e a torre principal vale para os volumes', (select request->>'number'='238' from public.shipments where id=:'s10') and (select bool_and(tower_id=:'t21') from public.shipment_items where shipment_id=:'s10'));
select t.falha('número de solicitação não se repete', format($$select public.save_shipment(jsonb_build_object('id','%s','project_id','%s','request','{"number":"237"}'::jsonb))$$,:'s10',:'p1'), 'já existe neste projeto');
create temp table rom (k text, v jsonb); insert into rom values ('a', public.issue_romaneio(:'s10'));
reset role; insert into storage.objects(bucket_id,name) values ('project-files', :'p1'||'/evidencias/rom1'); set role authenticated;
select public.attach_romaneio((select (v->>'id')::uuid from rom where k='a'), jsonb_build_object('name','r.pdf','path',:'p1'||'/evidencias/rom1','size',10,'type','application/pdf','sha256',repeat('a',64)));
insert into rom values ('b', public.issue_romaneio(:'s10'));
select public.save_shipment(jsonb_build_object('id',:'s10','project_id',:'p1','destination','Torre 2/1','driver','Fulano','plate','aaa1a11')); insert into rom values ('c', public.issue_romaneio(:'s10'));
select t.ok('romaneio repetido devolve o mesmo arquivo; mudança gera revisão com o mesmo número', (select v @> '{"number":1,"revision":0}' and v->>'path' is null from rom where k='a') and (select v @> '{"number":1,"revision":0}' and v->>'path' is not null from rom where k='b') and (select v @> '{"number":1,"revision":1}' from rom where k='c'));
select t.ok('saída lista os romaneios emitidos', (select jsonb_array_length(x->'docs')=1 from jsonb_array_elements(public.shipments_overview(:'p1')) x where x->>'id'=:'s10'));
select public.advance_shipment(:'s10',(select id from public.config_options where code='in_transit'),null,null);
select t.falha('a mesma saída não é baixada duas vezes', format($$select public.save_shipment(jsonb_build_object('id','%s','project_id','%s'))$$,:'s10',:'p1'), 'já saiu');
-- previsão e liberação automática
select t.ok('torre desconhecida impede a programação inteira', public.set_tower_plans(:'p1','[{"number":"1/2","date":"2027-01-10"},{"number":"8/8","date":"2027-01-10"}]') @> '{"saved":0,"unknown":["8/8"]}' and not exists (select 1 from public.tower_plans));
select t.ok('data prevista aparece na situação da linha e pode ser retirada', public.set_tower_plans(:'p1','[{"number":"1/2","date":"2027-01-10"}]') @> '{"saved":1}' and t.sit(:'p1','1/2')->>'plan'='2027-01-10' and public.set_tower_plans(:'p1','[{"number":"1/2","date":""}]') @> '{"saved":0}' and t.sit(:'p1','1/2')->>'plan' is null);
select public.register_entries(pg_temp.lan(:'p1','C3',v)) from (select jsonb_build_object('volume_id',x->>'id','quantity',(x->>'missing')::int) v from jsonb_array_elements(public.tower_materials(:'t21')->'volumes') x where (x->>'missing')::int > 0) z;
select t.ok('estaiada completa fica apta', t.sit(:'p1','2/1') @> '{"s":"apt"}');
select public.record_assembly(jsonb_build_object('tower_id',:'t21','version',1,'status_id',(select id from public.config_options where code='in_progress'),'progress',5,'started_on',current_date,'reference_date',current_date));
select t.ok('torre apta começa sem liberação manual, com o material reservado e o registro', t.sit(:'p1','2/1') @> '{"s":"assembly"}' and (select bool_and((x->>'alloc')::int=0 and (x->>'missing')::int=0) from jsonb_array_elements(public.tower_materials(:'t21')->'volumes') x) and public.tower_sheet(:'t21')->'assembly'->>'release_note' like 'Liberação automática%' and t.coerente(:'p1'));
-- recebimento como documento único
create temp table doc (k text, v jsonb); select id tr from public.companies limit 1 \gset
create function pg_temp.doc(p uuid, i uuid, nf text, l jsonb, m jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('id',i,'project_id',p,'received_on',current_date-1,'delivered_on',current_date-1,'invoice',nf,'supplier','Fab Doc','plate','doc1a23','notes','obs','lines',l) || m $$;
select gen_random_uuid() d1 \gset
select max(number) last_number from public.inventory_receipts where project_id=:'p1' \gset
insert into doc values ('a', public.register_document(pg_temp.doc(:'p1',:'d1','DOC1',jsonb_build_array(jsonb_build_object('kind','steel','volume_id',:'vp','type','AA','quantity',2),jsonb_build_object('kind','fastener','description','PARAF DOC','quantity',50,'unit_weight',0.1),jsonb_build_object('kind','steel','volume_id',:'vb1','quantity',1)))));
select t.ok('documento com duas categorias gera um só recebimento numerado, com transporte', (select v @> '{"lines":3,"labels":4,"joined":false}' and (v->>'number')::int = :last_number + 1 from doc where k='a') and (select count(*)=1 from public.inventory_receipts where project_id=:'p1' and invoice_number='DOC1' and vehicle_plate='DOC1A23' and delivered_on=current_date-1) and (select count(*)=4 from public.volume_labels where receipt_id=:'d1'));
select t.ok('reenviar o mesmo documento não duplica', public.register_document(pg_temp.doc(:'p1',:'d1','DOC1','[{}]')) @> '{"repeated":true}');
select t.falha('item incompatível impede o documento inteiro', format($$select public.register_document(pg_temp.doc('%s',gen_random_uuid(),'DOC2',jsonb_build_array(jsonb_build_object('kind','fastener','description','PARAF DOC','quantity',50),jsonb_build_object('kind','steel','volume_id','%s','type','AA','quantity',1))))$$,:'p1',:'ve'), 'Material incompatível');
select t.ok('nada do documento recusado ficou gravado', not exists (select 1 from public.inventory_receipts where project_id=:'p1' and invoice_number='DOC2'));
insert into doc values ('b', public.register_document(pg_temp.doc(:'p1',gen_random_uuid(),'DOC1','[{"kind":"fastener","description":"PORCA DOC","quantity":9}]')));
select t.ok('mesma NF continua no mesmo recebimento', (select v @> '{"joined":true}' and v->>'id'=:'d1' from doc where k='b'));
select t.falha('documento igual na mesma NF pede confirmação', format($$select public.register_document(pg_temp.doc('%s',gen_random_uuid(),'DOC1',jsonb_build_array(jsonb_build_object('kind','steel','volume_id','%s','type','AA','quantity',2))))$$,:'p1',:'vp'), 'Já existe um lançamento igual');
select public.update_receipt(:'d1', jsonb_build_object('plate','xyz9z99','delivered_on',current_date-2,'notes','corrigido','carrier_id',:'tr'));
select t.ok('edição muda só dados complementares e aparece na lista', (select x @> '{"plate":"XYZ9Z99","notes":"corrigido","invoice":"DOC1"}' and (x->>'number')::int = :last_number + 1 from jsonb_array_elements(public.receipts_overview(:'p1')) x where x->>'id'=:'d1') and exists (select 1 from jsonb_array_elements(public.entries_overview(:'p1')) x where x->>'description'='PORCA DOC' and (x->>'number')::int = :last_number + 1));
select t.falha('data de entrega futura é recusada', format($$select public.update_receipt('%s', jsonb_build_object('delivered_on',current_date+3))$$,:'d1'), 'futura');
-- operação simplificada: excedente, saída em um passo, outra finalidade, cancelamento, filtros, histórico
reset role; select t.como('admin@t'); set role authenticated;
select t.falha('excedente continua avisando antes', format($$select public.register_entries(pg_temp.lan('%s','X1',jsonb_build_object('volume_id','%s','tower_id','%s','quantity',9)))$$,:'p1',:'ve',:'t21'), 'só precisa receber mais');
create temp table antes as select (x->>'free')::int free, (x->>'received')::int got from jsonb_array_elements(public.volumes_overview(:'p1')) x where x->>'id'=:'ve';
select coalesce((select (x->>'missing')::int + (x->>'needed')::int - (x->>'held')::int - (x->>'missing')::int from jsonb_array_elements(public.tower_materials(:'t21')->'volumes') x where x->>'id'=:'ve'),0) falta \gset
select public.register_entries(pg_temp.lan(:'p1','X1',jsonb_build_object('volume_id',:'ve','tower_id',:'t21','quantity',9),'{"allow_extra":true}'));
select t.ok('excedente confirmado entra: a torre leva o que precisa e o resto fica livre', (select (x->>'free')::int = a.free + 9 - :falta and (x->>'received')::int = a.got + 9 from jsonb_array_elements(public.volumes_overview(:'p1')) x, antes a where x->>'id'=:'ve') and t.coerente(:'p1'));
select public.register_entries(pg_temp.lan(:'p1','X2','{"description":"EXT 9,0M - AA (VOL.1/1)","type":"AA","quantity":1}','{"allow_extra":true}'));
select public.register_entries(pg_temp.lan(:'p1','X2',jsonb_build_object('volume_id',:'vx','tower_id',:'t12','quantity',2),'{"allow_extra":true}'));
select t.ok('não previsto entra no estoque geral, sem torre', exists (select 1 from public.volume_labels where description='EXT 9,0M - AA (VOL.1/1)' and packaging_volume_id is null) and not exists (select 1 from public.volume_labels l join public.inventory_reservations r on r.volume_label_id=l.id where l.packaging_volume_id=:'vx' and r.tower_id=:'t12'));
select t.falha('tipo diferente nunca entra para a torre', format($$select public.register_entries(pg_temp.lan('%s','X3',jsonb_build_object('volume_id','%s','tower_id','%s','quantity',1),'{"allow_extra":true}'))$$,:'p1',:'ve',:'t12'), 'a torre 1/2 é AA');
select public.register_entries(pg_temp.lan(:'p1','X4','{"description":"LONA","quantity":2,"unit":"un"}','{"kind":"other"}'));
select public.save_catalog(:'p1','[{"kind":"fastener","description":"Porca M20","code":"77","unit":"un","unit_weight":0.1},{"kind":"other","description":"lona","unit":"UN"}]') nc \gset
select t.ok('cadastro aceita material e junta com o já recebido', :nc=2 and (select count(*) from jsonb_array_elements(public.catalog(:'p1')) x where upper(x->>'description')='LONA' and (x->>'received')::boolean and x->>'id' is not null)=1);
create function pg_temp.saida(p uuid, i uuid, d date, l jsonb) returns jsonb language sql as $$ select jsonb_build_object('id',i,'project_id',p,'shipped_on',d,'destination','CANTEIRO X','plate','abc1d23','driver','M','request','{"requester":"S"}'::jsonb,'towers','[]'::jsonb,'lines',jsonb_build_array(l)) $$;
select gen_random_uuid() e1 \gset
select gen_random_uuid() e2 \gset
create temp table ap as select (x->>'free')::int free from jsonb_array_elements(public.volumes_overview(:'p1')) x where x->>'id'=:'ve';
select t.falha('saída acima do saldo é recusada por inteiro', format($$select public.register_exit(pg_temp.saida('%s','%s',current_date-1,jsonb_build_object('volume_id','%s','quantity',500,'other','Reserva')))$$,:'p1',:'e1',:'ve'), 'Saldo insuficiente');
select t.falha('saída sem torre exige o motivo', format($$select public.register_exit(pg_temp.saida('%s','%s',current_date-1,jsonb_build_object('volume_id','%s','quantity',1)))$$,:'p1',:'e1',:'ve'), 'Informe a torre');
select t.falha('saída antes do recebimento é recusada', format($$select public.register_exit(pg_temp.saida('%s','%s',current_date-400,jsonb_build_object('volume_id','%s','quantity',1,'other','Reserva')))$$,:'p1',:'e1',:'ve'), 'anterior ao recebimento');
select t.falha('saída futura é recusada', format($$select public.register_exit(pg_temp.saida('%s','%s',current_date+2,jsonb_build_object('volume_id','%s','quantity',1,'other','Reserva')))$$,:'p1',:'e1',:'ve'), 'sem data futura');
select t.ok('nenhuma tentativa deixou ordem', not exists (select 1 from public.shipments where id=:'e1'));
select public.register_exit(pg_temp.saida(:'p1',:'e1',(now() at time zone 'America/Sao_Paulo')::date-1,jsonb_build_object('volume_id',:'ve','quantity',1,'other','Emergência em outra linha')));
select t.ok('saída em um passo baixa o estoque, na data informada', (select (x->>'free')::int = a.free-1 from jsonb_array_elements(public.volumes_overview(:'p1')) x, ap a where x->>'id'=:'ve') and (select (shipped_at at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date-1 from public.shipments where id=:'e1') and exists (select 1 from public.inventory_movements where shipment_id=:'e1' and kind='shipment' and (occurred_at at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date-1) and t.coerente(:'p1'));
select t.ok('repetir o mesmo envio não duplica', (public.register_exit(pg_temp.saida(:'p1',:'e1',current_date-1,jsonb_build_object('volume_id',:'ve','quantity',1,'other','x')))->>'repeated')::boolean and (select count(*)=1 from public.shipment_items where shipment_id=:'e1'));
select t.falha('cancelar exige justificativa', format($$select public.cancel_shipment('%s',' ')$$,:'e1'), 'justificativa');
select public.cancel_shipment(:'e1','Lançada errada');
select t.ok('cancelar devolve o material e mantém o registro', (select (x->>'free')::int = a.free from jsonb_array_elements(public.volumes_overview(:'p1')) x, ap a where x->>'id'=:'ve') and (select o.stage='cancelled' from public.shipments s join public.config_options o on o.id=s.status_id where s.id=:'e1') and exists (select 1 from public.inventory_movements where shipment_id=:'e1' and kind='return' and reason like 'Saída cancelada:%'));
select t.falha('ordem cancelada não volta a sair', format($$select public.advance_shipment('%s',(select id from public.config_options where domain='shipment_status' and stage='in_transit'),null,null)$$,:'e1'), 'encerrada');
select t.ok('estoque filtra por fornecedor e por torre', (select bool_and(x->'suppliers' ? 'Fab') and count(*)>0 from jsonb_array_elements(public.stock_summary(:'p1','{"supplier":"Fab"}')) x) and jsonb_array_length(public.stock_summary(:'p1','{"supplier":"NINGUEM"}'))=0 and jsonb_array_length(public.stock_summary(:'p1',jsonb_build_object('tower',:'t21')))>0);
select t.ok('expedido é a soma do que saiu', (select bool_and((x->>'received')::numeric = (x->>'balance')::numeric + (x->>'shipped')::numeric) from jsonb_array_elements(public.stock_summary(:'p1')) x));
-- o histórico somado até hoje tem de dar o mesmo saldo livre que o estoque
create temp table hist as select public.aptitude_history(:'p1') h;
select t.ok('histórico até hoje fecha com o saldo livre de cada volume', (with ids as (select volume_id, row_number() over (order by volume_id)-1 i from (select distinct cv.packaging_volume_id volume_id from public.tower_composition_volumes cv join public.tower_compositions c on c.id=cv.composition_id join public.tower_revisions r on r.id=c.tower_revision_id join public.engineering_revisions e on e.id=r.revision_id and e.status='effective' where c.project_id=:'p1' and c.status='calculated') z),
  s as (select (x->>1)::int i, sum((x->>3)::int) q from hist, jsonb_array_elements(h->'events') x where x->>2 is null group by 1),
  v as (select (x->>'id')::uuid id, (x->>'free')::int free, (x->>'reserved')::int res from jsonb_array_elements(public.volumes_overview(:'p1')) x)
  select bool_and(coalesce(s.q,0)=v.free) from ids join v on v.id=ids.volume_id left join s using (i)));
select public.log_backup(:'p1', 10); select t.ok('cópia de segurança fica registrada', (select count(*)=1 from public.backup_logs where project_id=:'p1'));
select t.ok('situação da linha traz o que já saiu', (select bool_or((x->>'out')::int > 0) from jsonb_array_elements(public.line_status(:'p1')->'towers') x));
select t.falha('ninguém grava aptidão pela tela', $$update public.tower_aptitude set apt=true where true$$, 'permission denied');
reset role;
select t.como('eng@t'); set role authenticated;
select t.ok('outro projeto: consultas voltam vazias', public.towers_overview(:'p1') is null and public.volumes_overview(:'p1') is null and public.search_labels(:'p1','{}') is null and public.tower_sheet(:'t11') is null);
select t.ok('outro projeto: 3D, 4D e relatórios vazios', public.line_geometry(:'p1') is null and public.timeline(:'p1') is null and public.labels_report(:'p1',false) is null and public.movements_report(:'p1',null,null) is null and public.missing_items(:'p1') is null and public.assembly_report(:'p1') is null);
select t.ok('outro projeto: lançamentos, saldo e stubs vazios', public.entries_overview(:'p1') is null and public.stock_items(:'p1') is null and public.stubs_overview(:'p1') is null and public.entry_keys(:'p1') is null and not exists (select 1 from public.stub_items) and not exists (select 1 from public.item_codes));
select t.ok('outro projeto: aptidão, estoque e materiais vazios', public.line_status(:'p1') is null and public.stock_summary(:'p1') is null and public.tower_materials(:'t11') is null and not exists (select 1 from public.tower_aptitude));
select t.ok('outro projeto: cadastro, histórico e cópias vazios', public.catalog(:'p1') is null and public.aptitude_history(:'p1') is null and public.stock_summary(:'p1','{}') is null and not exists (select 1 from public.item_catalog) and not exists (select 1 from public.backup_logs));
select t.falha('outro projeto: não registra saída', format($$select public.register_exit(jsonb_build_object('id',gen_random_uuid(),'project_id','%s'))$$,:'p1'), 'não permite');
select t.falha('outro projeto: não cancela saída', format($$select public.cancel_shipment('%s','x')$$,:'e1'), 'não permite');
select t.falha('outro projeto: não grava cadastro', format($$select public.save_catalog('%s','[]')$$,:'p1'), 'não permite');
select t.falha('outro projeto: não grava documento', format($$select public.register_document(jsonb_build_object('id',gen_random_uuid(),'project_id','%s'))$$,:'p1'), 'não permite');
select t.falha('outro projeto: não edita recebimento', format($$select public.update_receipt('%s','{}')$$,:'d1'), 'não permite');
select t.falha('outro projeto: não emite romaneio', format($$select public.issue_romaneio('%s')$$,:'s10'), 'não permite');
select t.falha('outro projeto: não programa montagem', format($$select public.set_tower_plans('%s','[]')$$,:'p1'), 'não permite');
select t.ok('outro projeto: romaneios e previsões vazios', not exists (select 1 from public.shipment_documents) and not exists (select 1 from public.tower_plans));
select t.falha('outro projeto: não muda a posição da linha', format($$select public.set_project_crs('%s',31983)$$,:'p1'), 'não permite');
select t.ok('outro projeto: montáveis e espera vazios', public.assembly_potential(:'p1') is null and not exists (select 1 from public.pending_entries));
select t.falha('outro projeto: não libera tipo', format($$select public.prepare_type('%s','AA',null)$$,:'p1'), 'não permite');
select t.falha('outro projeto: não guarda linhas em espera', format($$select public.save_pending_entries('%s','[]')$$,:'p1'), 'não permite');
select t.falha('outro projeto: não lança material', format($$select public.register_entries(jsonb_build_object('id',gen_random_uuid(),'project_id','%s','kind','cable'))$$,:'p1'), 'não permite');
select t.falha('outro projeto: não recebe material', format($$select public.register_receipt(pg_temp.rec2('%s'))$$,:'p1'), '');
select t.falha('outro projeto: não libera torre', format($$select public.release_tower('%s','x')$$,:'t12'), 'não permite');
reset role; set role anon;
select t.falha('visitante não executa as funções novas', format($$select public.towers_overview('%s')$$,:'p1'), 'permission denied');
reset role;
select t.ok('visitante e público sem função liberada', not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and has_function_privilege('anon',p.oid,'execute')));
\o
