# Arquitetura (resumo técnico)

O documento completo, com conflitos, regras do motor e critérios de validação por fase, é
"LT Control: arquitetura técnica e plano por fases": https://claude.ai/artifact/S73tynRYFLjuZkUyreDREN

- **Aplicação:** React + TypeScript + Vite, rotas em `#` (hospedagem estática). O navegador guarda só a sessão e o projeto aberto.
- **Banco:** 38 tabelas, RLS em todas. Funções de acesso em `private`: `is_active()`, `is_admin()`, `can_view(projeto)`, `can(projeto, permissão)`.
- **Escrita da Fase 1:** `save_project` (projeto + lotes + responsáveis, com versão), `admin_set_user` (situação + perfis), `reorder_options`; empresas, itens de lista e permissões por política de administrador.
- **Fases 2 a 4:** tabelas criadas, só leitura. Cada fase abre a gravação por funções transacionais em migration própria.
- **Isolamento:** chaves estrangeiras compostas `(project_id, id)`; um registro não aponta para outro projeto.
- **Histórico:** `audit_logs`, `inventory_movements` e `assembly_history` recusam UPDATE e DELETE por gatilho.
- **Unicidade por índice parcial:** uma revisão vigente por lote, uma reserva ativa por volume, um item de expedição ativo por volume.
- **Listas:** `label` é do usuário; `stage` é o significado fixo usado nas regras.
- **Storage:** bucket privado `project-files`, caminho `<project_id>/<tipo>/<arquivo>`, id comparado como texto.
- **Coordenadas:** `projects.crs_epsg` nulo bloqueia a conversão de UTM.
