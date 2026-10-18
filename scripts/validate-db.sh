#!/usr/bin/env bash
# Applies every migration to a throwaway local Postgres (with stubbed Supabase schemas), runs the SQL tests
# on the empty schema, then loads the sample seed to prove it applies cleanly.
set -euo pipefail
cd "$(dirname "$0")/.."
PGDB=${PGDB:-hb_validate}
PSQL="psql -v ON_ERROR_STOP=1 -q -X -U postgres -h /var/run/postgresql"
$PSQL -d postgres -c "drop database if exists $PGDB" -c "create database $PGDB"
$PSQL -d $PGDB -f scripts/stub-supabase.sql
for f in supabase/migrations/*.sql; do echo "== $f"; $PSQL -d $PGDB -f "$f"; done
for t in supabase/tests/*.sql; do echo "== test $t"; $PSQL -o /dev/null -d $PGDB -f "$t"; done
echo "== seed.sql"; $PSQL -d $PGDB -f supabase/seed.sql
echo "DB validation OK"
