#!/usr/bin/env bash
# Para os processos do Supabase local dos E2E (scripts/e2e-local/up.sh). O banco fica até o próximo up.sh.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STACK="${E2E_STACK_DIR:-$ROOT/.e2e-stack}"
for name in gateway auth postgrest; do
  pidfile="$STACK/$name.pid"
  [ -f "$pidfile" ] || continue
  pid="$(cat "$pidfile")"
  # setsid: o pid é o líder do grupo; encerra o grupo inteiro (env + processo)
  kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
  rm -f "$pidfile"
done
echo "Supabase local parado."
