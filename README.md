# LT Control

Gestão logística, composição e montagem de linhas de transmissão. React + TypeScript + Supabase.

**Situação:** Fases 1 a 6 prontas (fundação, engenharia, logística, montagem, ambiente 3D/4D e relatórios). Arquitetura em `docs/ARQUITETURA.md`, instalação em `docs/ATIVACAO.md`.

```
npm ci
cp .env.example .env.local   # endereço e chave pública do Supabase
npm run dev
```

| Comando | O que faz |
| --- | --- |
| `npm run build` | Verifica os tipos e gera `dist/` |
| `npm run test:db` | Aplica as migrations em um PostgreSQL 15+ local e testa regras e acessos |
| `npm run test:e2e` | Testa as telas no navegador, com PostgREST (`POSTGREST_BIN`) e Chrome (`CHROME_PATH`) |
| `npm run sql:instalar` | Regera `supabase/scripts/instalar-banco.sql` |

## Regras

- Migration aplicada não se edita: toda mudança de banco é uma migration nova.
- Toda tabela nasce com RLS. Permissão na tela é conveniência; quem decide é o banco.
- Operação que altera mais de um registro é uma função SQL transacional.
- Situações usam `config_options.stage` nas regras, nunca o nome exibido.
- Nenhum dado de obra, senha ou chave privada entra no repositório.

`src/features` telas · `src/components` peças comuns · `src/three` cenas 3D · `src/reports` saída em Excel e PDF · `src/importers` leitura da lista de construção e das matrizes · `src/lib` acesso a dados e sessão · `supabase/migrations` banco · `tests/e2e` navegador
