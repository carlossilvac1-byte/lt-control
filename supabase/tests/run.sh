#!/usr/bin/env bash
# Sobe um banco vazio, aplica as migrations na ordem e roda os testes de regra e de acesso.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-lt_control_test}
export PGOPTIONS='-c client_min_messages=warning'
psql -qX -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
# As regras usam a data de Brasília; os testes também, senão falham entre 21h e meia-noite.
psql -qX -d postgres -c "alter database $DB set timezone = 'America/Sao_Paulo'"
P="psql -qX -v ON_ERROR_STOP=1 -d $DB"
$P -f tests/shim.sql
for f in migrations/*.sql; do $P -1 -f "$f"; done
# Mesma trava do Supabase: UPDATE e DELETE sem WHERE são recusados. No CI ela é obrigatória.
if [ -f "$(pg_config --pkglibdir)/safeupdate.so" ]; then psql -qX -d postgres -c "alter database $DB set session_preload_libraries = 'safeupdate'"
elif [ "${CI:-}" ]; then echo "Falta a extensão safeupdate" >&2; exit 1; else echo "Aviso: teste sem a trava safeupdate" >&2; fi
[ "${ONLY_SCHEMA:-}" ] || $P -f tests/rules.sql
