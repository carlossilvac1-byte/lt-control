#!/usr/bin/env bash
# Junta todas as migrations em um arquivo único para colar no SQL Editor do Supabase (instalação nova).
set -euo pipefail
cd "$(dirname "$0")/.."
{
  echo "-- LT Control · instalação completa em banco NOVO. Arquivo gerado: não edite. Roda inteiro ou não altera nada."
  echo "begin;"
  cat migrations/*.sql
  echo "commit;"
} > scripts/instalar-banco.sql
{
  echo "-- LT Control · atualização da Fase 1 para as Fases 2, 3 e 4. Arquivo gerado: não edite. Roda uma vez, inteiro ou não altera nada."
  echo "begin;"
  cat migrations/2026122720*.sql migrations/2026122721*.sql
  echo "commit;"
} > scripts/atualizar-fases-2-a-4.sql
