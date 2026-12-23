#!/usr/bin/env bash
# Bateria dos fluxos prioritários (Roadmap Belgos + Groscove v2, item 10 / Fase 8, e o pedido de 22/12/2026) no Supabase
# local: cadastro, login e ligação ao perfil que já existe, aprovações (de cadastro e prévia), publicar pela equipe,
# lista de Heros (todos, Brasil e EUA), tarefas e anexos do plano, importação, notificações, negociação, agenda,
# números/CONAR/entrada, navegação por perfil e troca de tela (saídas da Onda fechada e rolagem no celular).
# Ver o mapa em scripts/e2e-local/README.md.
#
#   scripts/e2e-local/prioritarios.sh                 roda no banco que já está de pé (segunda rodada inclusive)
#   scripts/e2e-local/prioritarios.sh --banco-novo    recria o banco (up.sh) antes de rodar
#   E2E_SKIP_BUILD=1 scripts/e2e-local/prioritarios.sh   reaproveita o build do Next (só se o código não mudou)
# Outros argumentos vão para o Playwright (padrão: --project=desktop).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SPECS=(
  tests/e2e/profile-signup.spec.ts
  tests/e2e/cadastro-aprovacao.spec.ts
  tests/e2e/cadastro-continua-perfil.spec.ts
  tests/e2e/navegacao-perfis.spec.ts
  tests/e2e/troca-de-tela.spec.ts
  tests/e2e/publicar-groscove.spec.ts
  tests/e2e/heros-todos.spec.ts
  tests/e2e/aprovacao-previa.spec.ts
  tests/e2e/plano-belgos.spec.ts
  tests/e2e/importacao-plano.spec.ts
  tests/e2e/negociacao.spec.ts
  tests/e2e/rotina.spec.ts
  tests/e2e/numeros-conar-entrada.spec.ts
)
# Liga por alguns segundos a regra de e-mail dos Heros, que vale para o banco todo: ao mesmo tempo que os outros, ela
# recusava (como deve) os cadastros deles. Roda sozinho, depois.
SOZINHOS=(tests/e2e/acessos.spec.ts)
if [ "${1:-}" = "--banco-novo" ]; then
  shift
  "$ROOT/scripts/e2e-local/up.sh"
fi
[ "$#" -gt 0 ] || set -- --project=desktop
falhou=0
"$ROOT/scripts/e2e-local/run.sh" "${SPECS[@]}" "$@" || falhou=$?
E2E_SKIP_BUILD=1 "$ROOT/scripts/e2e-local/run.sh" "${SOZINHOS[@]}" "$@" || falhou=$?
exit "$falhou"
