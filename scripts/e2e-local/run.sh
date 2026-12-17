#!/usr/bin/env bash
# E2E contra o Supabase local (scripts/e2e-local/up.sh): build do Next com as variáveis de .e2e-stack/env e Playwright.
# Os argumentos vão para o Playwright. Ex.: scripts/e2e-local/run.sh tests/e2e/plano-belgos.spec.ts --project=desktop
# E2E_SKIP_BUILD=1 reaproveita o build anterior (só quando o código não mudou desde ele).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STACK="${E2E_STACK_DIR:-$ROOT/.e2e-stack}"
[ -f "$STACK/env" ] || { echo "Rode scripts/e2e-local/up.sh antes." >&2; exit 1; }
set -a
# shellcheck disable=SC1091
. "$STACK/env"
set +a
cd "$ROOT"
if [ "${E2E_SKIP_BUILD:-}" != "1" ]; then
  echo "==> next build (log em $STACK/logs/next-build.log)"
  npx next build > "$STACK/logs/next-build.log" 2>&1 || { tail -40 "$STACK/logs/next-build.log"; exit 1; }
fi
# outro servidor na porta 3100 (de outro build) seria reaproveitado pelo Playwright: este precisa ser o deste build
if curl -fsS -o /dev/null http://localhost:3100 2>/dev/null; then echo "Já há um servidor na porta 3100; pare-o antes." >&2; exit 1; fi
exec npx playwright test --trace "${E2E_TRACE:-off}" "$@"
