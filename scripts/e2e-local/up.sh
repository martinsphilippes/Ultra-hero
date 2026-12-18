#!/usr/bin/env bash
# Supabase local para os E2E, sem Docker e sem tocar em produção:
#   Postgres do sistema (cluster 16/main) + PostgREST + Supabase Auth (binários oficiais das páginas de release do
#   GitHub, conferidos por SHA-256) + portão Node (gateway.mjs) na porta 54321, com o armazenamento de arquivos.
# Recria o banco ultra_hero_e2e (migrações do Auth, shim, TODAS as migrações do repositório, inclusive as que ainda não
# foram para produção), cria as contas de teste e grava .e2e-stack/env com as variáveis do Next e dos specs.
#
#   scripts/e2e-local/up.sh            sobe (ou recria) tudo
#   scripts/e2e-local/run.sh <spec>    build do Next apontando para cá + Playwright
#   scripts/e2e-local/down.sh          para os processos
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STACK="${E2E_STACK_DIR:-$ROOT/.e2e-stack}"
DB="${E2E_DB_NAME:-ultra_hero_e2e}"
GATEWAY_PORT=54321
REST_PORT=54330
AUTH_PORT=54331
SITE_URL="${E2E_SITE_URL:-http://localhost:3100}"
PGRST_VERSION=v12.2.12
PGRST_SHA256=5de4092f1719da3353c40bf96c8dec6913f2254a7cd0b61cc05f233153b557d5
AUTH_VERSION=v2.177.0
AUTH_SHA256=fa48b1c1df11576c87b23e7f189ac6f01cd95265244eed7ff8a4e647858a0428

mkdir -p "$STACK/bin" "$STACK/logs" "$STACK/files"
run_as_pg() { if [ "$(id -u)" = "0" ]; then su postgres -c "$1"; else bash -c "$1"; fi; }
"$ROOT/scripts/e2e-local/down.sh" >/dev/null 2>&1 || true
rm -rf "$STACK/files" && mkdir -p "$STACK/files"

fetch() { # url sha256 destino
  local tmp="$STACK/bin/download.tmp"
  curl -fsSL --retry 3 -o "$tmp" "$1"
  if ! echo "$2  $tmp" | sha256sum -c --quiet -; then echo "checksum diferente: $1" >&2; rm -f "$tmp"; exit 1; fi
  mv "$tmp" "$3"
}
if [ ! -x "$STACK/bin/postgrest" ]; then
  echo "==> baixando PostgREST $PGRST_VERSION"
  fetch "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-linux-static-x86-64.tar.xz" "$PGRST_SHA256" "$STACK/bin/postgrest.tar.xz"
  tar -xJf "$STACK/bin/postgrest.tar.xz" -C "$STACK/bin" postgrest
fi
if [ ! -x "$STACK/bin/auth/auth" ]; then
  echo "==> baixando Supabase Auth $AUTH_VERSION"
  fetch "https://github.com/supabase/auth/releases/download/$AUTH_VERSION/auth-$AUTH_VERSION-x86.tar.gz" "$AUTH_SHA256" "$STACK/bin/auth.tar.gz"
  mkdir -p "$STACK/bin/auth" && tar -xzf "$STACK/bin/auth.tar.gz" -C "$STACK/bin/auth"
fi

# segredos locais (gerados uma vez; só valem neste banco)
if [ ! -f "$STACK/secrets" ]; then
  umask 077
  {
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "ADMIN_PW=$(openssl rand -hex 16)"
    echo "AUTHENTICATOR_PW=$(openssl rand -hex 16)"
    echo "E2E_PASSWORD=E2e-$(openssl rand -hex 8)"
    echo "CRON_SECRET=$(openssl rand -hex 16)"
  } > "$STACK/secrets"
  umask 022
fi
# shellcheck disable=SC1091
. "$STACK/secrets"

echo "==> banco $DB"
pg_lsclusters | grep -q "16 *main.*online" || pg_ctlcluster 16 main start
run_as_pg "psql -v ON_ERROR_STOP=1 -q" <<SQL
do \$\$ begin
  if not exists (select from pg_roles where rolname = 'e2e_admin') then create role e2e_admin login superuser; end if;
  if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit; end if;
end \$\$;
alter role e2e_admin password '$ADMIN_PW';
alter role authenticator password '$AUTHENTICATOR_PW';
SQL
run_as_pg "psql -q -c 'drop database if exists $DB with (force)'"
run_as_pg "psql -q -c 'create database $DB'"
run_as_pg "psql -q -c \"alter database $DB set search_path = public, extensions\""
# o Auth espera o schema dele criado (na Supabase, o init da imagem do Postgres cria)
run_as_pg "psql -q -d $DB -c 'create schema if not exists auth'"
DB_URL="postgres://e2e_admin:$ADMIN_PW@127.0.0.1:5432/$DB?sslmode=disable"

# search_path=auth: como o papel do Auth na Supabase (as migrações dele criam tipos sem o schema no nome)
AUTH_ENV=(
  API_EXTERNAL_URL="http://127.0.0.1:$GATEWAY_PORT/auth/v1" GOTRUE_API_HOST=127.0.0.1 PORT="$AUTH_PORT"
  GOTRUE_DB_DRIVER=postgres DATABASE_URL="$DB_URL&search_path=auth" GOTRUE_DB_MIGRATIONS_PATH="$STACK/bin/auth/migrations"
  GOTRUE_SITE_URL="$SITE_URL" GOTRUE_URI_ALLOW_LIST="$SITE_URL/**"
  GOTRUE_DISABLE_SIGNUP=false GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true
  GOTRUE_JWT_SECRET="$JWT_SECRET" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated
  GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_ADMIN_ROLES=service_role
  GOTRUE_RATE_LIMIT_TOKEN_REFRESH=10000 GOTRUE_RATE_LIMIT_VERIFY=10000 GOTRUE_LOG_LEVEL=warn
)

echo "==> migrações do Auth, shim e migrações do repositório"
env "${AUTH_ENV[@]}" "$STACK/bin/auth/auth" migrate > "$STACK/logs/auth-migrate.log" 2>&1
run_as_pg "psql -v ON_ERROR_STOP=1 -q -d $DB -f $ROOT/supabase/local/shim_supabase.sql" > "$STACK/logs/migrations.log" 2>&1
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "-- $(basename "$f")" >> "$STACK/logs/migrations.log"
  run_as_pg "psql -v ON_ERROR_STOP=1 -q -d $DB -f $f" >> "$STACK/logs/migrations.log" 2>&1 || { echo "falhou: $(basename "$f") (veja $STACK/logs/migrations.log)" >&2; exit 1; }
done
run_as_pg "psql -v ON_ERROR_STOP=1 -q -d $DB -c 'grant anon, authenticated, service_role to authenticator'"

# chaves no formato antigo (JWT HS256), que o supabase-js aceita como chave publicável e de serviço
read -r ANON_KEY SERVICE_KEY < <(JWT_SECRET="$JWT_SECRET" node -e '
  const { createHmac } = require("node:crypto");
  const sign = (p) => { const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const b = Buffer.from(JSON.stringify(p)).toString("base64url");
    return `${h}.${b}.${createHmac("sha256", process.env.JWT_SECRET).update(`${h}.${b}`).digest("base64url")}`; };
  const exp = Math.floor(Date.now() / 1000) + 10 * 365 * 24 * 3600;
  console.log(sign({ iss: "supabase-e2e", role: "anon", exp }), sign({ iss: "supabase-e2e", role: "service_role", exp }));')

cat > "$STACK/postgrest.conf" <<CONF
db-uri = "postgres://authenticator:$AUTHENTICATOR_PW@127.0.0.1:5432/$DB"
db-schemas = "public"
db-anon-role = "anon"
db-extra-search-path = "public, extensions"
db-max-rows = 1000
jwt-secret = "$JWT_SECRET"
server-host = "127.0.0.1"
server-port = $REST_PORT
CONF
chmod 600 "$STACK/postgrest.conf"

start() { # nome comando...
  local name="$1"; shift
  setsid nohup "$@" > "$STACK/logs/$name.log" 2>&1 < /dev/null &
  echo $! > "$STACK/$name.pid"
}
echo "==> subindo PostgREST, Auth e portão"
start postgrest "$STACK/bin/postgrest" "$STACK/postgrest.conf"
start auth env "${AUTH_ENV[@]}" "$STACK/bin/auth/auth" serve
start gateway env E2E_GATEWAY_PORT="$GATEWAY_PORT" E2E_REST_URL="http://127.0.0.1:$REST_PORT" E2E_AUTH_URL="http://127.0.0.1:$AUTH_PORT" \
  E2E_JWT_SECRET="$JWT_SECRET" E2E_DB_URL="$DB_URL" E2E_FILES_DIR="$STACK/files" node "$ROOT/scripts/e2e-local/gateway.mjs"

GATEWAY="http://127.0.0.1:$GATEWAY_PORT"
for _ in $(seq 1 80); do
  if curl -fsS "$GATEWAY/auth/v1/health" >/dev/null 2>&1 && curl -fsS -H "apikey: $ANON_KEY" "$GATEWAY/rest/v1/" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
[ "${ready:-}" = 1 ] || { echo "a pilha não respondeu (veja $STACK/logs)" >&2; exit 1; }

echo "==> contas de teste"
TERMS_VERSION="$(sed -n 's/^export const PARTNER_TERMS_VERSION = "\(.*\)";$/\1/p' "$ROOT/src/lib/partner-terms/version.ts")"
SEEDED="$(E2E_GATEWAY_URL="$GATEWAY" E2E_SERVICE_KEY="$SERVICE_KEY" E2E_DB_URL="$DB_URL" E2E_PASSWORD="$E2E_PASSWORD" \
  E2E_PARTNER_TERMS_VERSION="$TERMS_VERSION" node "$ROOT/scripts/e2e-local/seed.mjs")"

umask 077
cat > "$STACK/env" <<ENV
NEXT_PUBLIC_SUPABASE_URL=$GATEWAY
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_KEY
NEXT_PUBLIC_SITE_URL=$SITE_URL
CRON_SECRET=$CRON_SECRET
E2E_LOCAL_STACK=1
E2E_PASSWORD=$E2E_PASSWORD
E2E_DB_URL=$DB_URL
$SEEDED
ENV
echo "OK: Supabase local em $GATEWAY (variáveis em $STACK/env)."
