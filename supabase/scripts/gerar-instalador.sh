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
