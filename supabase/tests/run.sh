#!/usr/bin/env bash
# Sobe um banco vazio, aplica as migrations na ordem e roda os testes de regra e de acesso.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-lt_control_test}
export PGOPTIONS='-c client_min_messages=warning'
psql -qX -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
P="psql -qX -v ON_ERROR_STOP=1 -d $DB"
$P -f tests/shim.sql
for f in migrations/*.sql; do $P -1 -f "$f"; done
[ "${ONLY_SCHEMA:-}" ] || $P -f tests/rules.sql
