-- LT Control · Configuração inicial. Nenhum dado de obra: apenas perfis, permissões e listas da especificação.

insert into public.roles (code, name, description, sort_order, is_system) values
 ('engineering','Engenharia','Listas de construção, revisões e dados técnicos',1,true),
 ('logistics','Logística','Recebimento, estoque, movimentação e expedição',2,true),
 ('warehouse','Almoxarifado','Conferência, localização e movimentações autorizadas',3,true),
 ('assembly','Montagem','Apontamento e acompanhamento físico',4,true),
 ('management','Gestão','Painel, indicadores e relatórios',5,true);

insert into public.permissions (code, module, description, sort_order) values
 ('project.manage','Projetos','Alterar o cadastro do projeto, lotes e responsáveis',10),
 ('engineering.import','Engenharia','Importar listas de construção e matrizes',20),
 ('engineering.approve','Engenharia','Confirmar revisões e regras de composição',21),
 ('material.manage','Engenharia','Cadastrar e editar materiais e tipos de torre',22),
 ('receipt.create','Recebimento','Registrar e confirmar recebimentos',30),
 ('volume.check','Recebimento','Conferir a composição interna dos volumes',31),
 ('yard.manage','Estoque e pátio','Cadastrar ruas, quadras, posições e áreas',40),
 ('stock.move','Estoque e pátio','Armazenar, transferir e separar volumes',41),
 ('stock.reserve','Estoque e pátio','Reservar volumes para torres',42),
 ('stock.adjust','Estoque e pátio','Lançar ajustes de inventário',43),
 ('shipment.manage','Expedição','Criar ordens de expedição e registrar entregas',50),
 ('shipment.confirm','Expedição','Confirmar a saída do pátio',51),
 ('assembly.release','Montagem','Liberar torre para montagem',60),
 ('assembly.record','Montagem','Apontar avanço, início e conclusão',61),
 ('report.export','Relatórios','Exportar relatórios em Excel e PDF',70);

-- Distribuição inicial, editável em Administração > Perfis e permissões.
insert into public.role_permissions (role_id, permission_code)
select r.id, x.p from public.roles r join (values
 ('engineering','engineering.import'),('engineering','engineering.approve'),('engineering','material.manage'),('engineering','report.export'),
 ('logistics','receipt.create'),('logistics','volume.check'),('logistics','yard.manage'),('logistics','stock.move'),('logistics','stock.reserve'),
 ('logistics','stock.adjust'),('logistics','shipment.manage'),('logistics','shipment.confirm'),('logistics','report.export'),
 ('warehouse','receipt.create'),('warehouse','volume.check'),('warehouse','stock.move'),
 ('assembly','assembly.record'),('assembly','report.export'),
 ('management','report.export')) x(r,p) on x.r = r.code;

insert into public.config_options (domain, code, label, stage, color, sort_order, is_system) values
 ('project_status','planned','Planejado','planned','slate',1,true),
 ('project_status','active','Em andamento','active','teal',2,true),
 ('project_status','suspended','Suspenso','suspended','amber',3,true),
 ('project_status','closed','Concluído','closed','green',4,true),
 ('shipment_status','preparing','Em preparação','preparing','slate',1,true),
 ('shipment_status','picking','Em separação','picking','blue',2,true),
 ('shipment_status','waiting_load','Aguardando carregamento','waiting_load','amber',3,true),
 ('shipment_status','loaded','Carregado','loaded','violet',4,true),
 ('shipment_status','in_transit','Em trânsito','in_transit','teal',5,true),
 ('shipment_status','delivered','Entregue','delivered','green',6,true),
 ('shipment_status','divergent','Com divergência','divergent','red',7,true),
 ('assembly_status','not_started','Não iniciada','not_started','slate',1,true),
 ('assembly_status','waiting_material','Aguardando materiais','waiting_material','amber',2,true),
 ('assembly_status','material_available','Materiais disponíveis','material_available','blue',3,true),
 ('assembly_status','released','Liberada para montagem','released','violet',4,true),
 ('assembly_status','in_progress','Em montagem','in_progress','teal',5,true),
 ('assembly_status','done','Montagem concluída','done','green',6,true),
 ('assembly_status','pending_issue','Com pendência','pending_issue','red',7,true),
 ('material_category','base','Torre básica','base','slate',1,true),
 ('material_category','extension','Extensão','extension','blue',2,true),
 ('material_category','leg','Perna','leg','teal',3,true),
 ('material_category','mast','Mastro','mast','violet',4,true),
 ('material_category','stub','Stub','stub','amber',5,true),
 ('material_category','pin','Pinos','pin','slate',6,true),
 ('material_category','hardware','Ferragens','hardware','green',7,true),
 ('material_category','other','Outros componentes','other','slate',8,true),
 ('location_kind','street','Rua','street','slate',1,true),
 ('location_kind','block','Quadra','block','blue',2,true),
 ('location_kind','position','Posição','position','teal',3,true),
 ('location_kind','open_area','Área aberta','open_area','green',4,true),
 ('location_kind','special_area','Área de materiais especiais','special_area','amber',5,true);
