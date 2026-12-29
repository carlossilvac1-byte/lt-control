# Arquitetura (resumo técnico)

O documento completo, com conflitos, regras do motor e critérios de validação por fase, é
"LT Control: arquitetura técnica e plano por fases": https://claude.ai/artifact/S73tynRYFLjuZkUyreDREN

- **Aplicação:** React + TypeScript + Vite, rotas em `#` (hospedagem estática). O navegador guarda só a sessão e o projeto aberto.
- **Banco:** 38 tabelas, RLS em todas. Funções de acesso em `private`: `is_active()`, `is_admin()`, `can_view(projeto)`, `can(projeto, permissão)`.
- **Escrita da Fase 1:** `save_project` (projeto + lotes + responsáveis, com versão), `admin_set_user` (situação + perfis), `reorder_options`; empresas, itens de lista e permissões por política de administrador.
- **Escrita das Fases 2 a 4:** só por funções transacionais, que conferem a permissão no projeto, bloqueiam as linhas envolvidas e gravam tudo ou nada. Engenharia em `fase2_engenharia`, logística em `fase3_logistica`, montagem em `fase4_montagem`.
- **Importação:** o arquivo é lido e conferido no navegador (`src/importers`). O banco repete as validações e guarda o original no Storage. PDF em imagem é recusado: use o modelo em Excel.
- **Motor de composição:** `private.recalc` liga cada medida da lista (extensão, pernas, mastros) à configuração da matriz do mesmo tipo, por regra aprovada. Medida sem volume correspondente bloqueia a torre e informa o motivo. Em estaiadas, a extensão do mastro é a altura do mastro menos a altura sem extensão, informada por tipo.
- **Volumes:** cada volume físico tem etiqueta própria. Sem etiqueta de fábrica, o recebimento gera `HUB-000001` em diante.
- **Isolamento:** chaves estrangeiras compostas `(project_id, id)`; um registro não aponta para outro projeto.
- **Histórico:** `audit_logs`, `inventory_movements` e `assembly_history` recusam UPDATE e DELETE por gatilho.
- **Unicidade por índice parcial:** uma revisão vigente por lote, uma reserva ativa por volume, um item de expedição ativo por volume.
- **Listas:** `label` é do usuário; `stage` é o significado fixo usado nas regras.
- **Storage:** bucket privado `project-files`, caminho `<project_id>/<tipo>/<arquivo>`, id comparado como texto.
- **Coordenadas:** `projects.crs_epsg` nulo bloqueia a conversão de UTM.
- **Ambiente 3D/4D:** MapLibre GL no terreno e Three.js nas torres, em uma só cena, carregados só quando a tela abre. A torre é desenhada por medidas da lista e sempre identificada como representação simplificada. O 4D soma reservas, saídas, entregas, devoluções e apontamentos (`public.timeline`); nada é estimado.
- **Serviços externos do mapa:** com o datum confirmado, o navegador pede imagens à Esri e relevo ao Terrain Tiles (AWS), que passam a conhecer a região consultada. Nenhum dado de torre é enviado.
- **Relatórios:** montados no navegador com as mesmas linhas da tela (`src/reports`), sem serviço externo.
- **Lançamentos:** `register_entries` grava uma NF por categoria. Ferragem com volume da matriz vira um volume físico por unidade; cabos, isoladores, fixadores e stubs entram como lote com quantidade. Saída parcial divide o lote (`split_from`), conservando quantidade e peso, sempre do mais antigo para o mais novo.
- **Stubs e pinos:** posições em `stub_items`; mastros e pinos por mastro no tipo de torre. O resultado por torre fica em `tower_civil`.
