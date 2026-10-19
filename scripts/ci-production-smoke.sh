#!/usr/bin/env bash
set -euo pipefail

temp_root=${RUNNER_TEMP:-/tmp}
cert_dir=$(mktemp -d "$temp_root/eti-prod-smoke.XXXXXXXX")
network=''
database=''
app=''
cleanup() {
  if [[ -n "$app" ]]; then docker rm --force "$app" >/dev/null 2>&1 || true; fi
  if [[ -n "$database" ]]; then docker rm --force "$database" >/dev/null 2>&1 || true; fi
  if [[ -n "$network" ]]; then docker network rm "$network" >/dev/null 2>&1 || true; fi
  if [[ "$cert_dir" == "$temp_root"/eti-prod-smoke.* && -d "$cert_dir" ]]; then
    rm -rf -- "$cert_dir"
  fi
}
trap cleanup EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=eti-db' \
  -addext 'subjectAltName=DNS:eti-db' \
  -keyout "$cert_dir/server.key" -out "$cert_dir/server.crt" >/dev/null 2>&1
chmod 755 "$cert_dir"
chmod 600 "$cert_dir/server.key"
chmod 644 "$cert_dir/server.crt"
postgres_uid=$(docker run --rm --entrypoint id postgres:17-alpine -u postgres)
sudo chown "$postgres_uid" "$cert_dir/server.key"

network=$(docker network create "eti-prod-smoke-$RANDOM-$$")
database=$(docker run --detach --network "$network" --network-alias eti-db \
  --env POSTGRES_PASSWORD=synthetic-ci-only --env POSTGRES_DB=etravel_test \
  --volume "$cert_dir:/tls:ro" postgres:17-alpine \
  -c ssl=on -c ssl_cert_file=/tls/server.crt -c ssl_key_file=/tls/server.key)

ready=false
for attempt in {1..30}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d etravel_test >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then docker logs "$database"; exit 1; fi

docker run --rm --network "$network" \
  --env DATABASE_URL=postgresql://postgres:synthetic-ci-only@eti-db:5432/etravel_test \
  --entrypoint node etravel:ci dist/server/migrate.js
docker exec "$database" psql -U postgres -d etravel_test -v ON_ERROR_STOP=1 \
  -c "CREATE ROLE eti_ci_runtime LOGIN PASSWORD 'synthetic-ci-only' NOSUPERUSER NOBYPASSRLS; GRANT etravel_runtime TO eti_ci_runtime;"

app=$(docker run --detach --network "$network" --volume "$cert_dir:/tls:ro" \
  --env DATABASE_URL='postgresql://eti_ci_runtime:synthetic-ci-only@eti-db:5432/etravel_test?sslmode=verify-full&sslrootcert=/tls/server.crt' \
  --env DATA_ENCRYPTION_KEY --env NODE_ENV=production --env DEV_LOGIN=false \
  --env APP_ORIGIN=https://eti.invalid --env OIDC_ISSUER=https://oidc.invalid \
  --env OIDC_CLIENT_ID=synthetic --env OIDC_CLIENT_SECRET=synthetic-ci-only \
  --env OIDC_REDIRECT_URI=https://eti.invalid/api/v1/auth/callback etravel:ci)

ready=false
for attempt in {1..30}; do
  if docker exec "$app" node -e 'fetch("http://127.0.0.1:4180/api/v1/health/ready").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then docker logs "$app"; exit 1; fi

docker exec "$app" node --input-type=module -e '
  const base = "http://127.0.0.1:4180";
  const live = await (await fetch(base + "/api/v1/health/live")).json();
  if (live.status !== "ok" || live.mode !== "live" || live.noCoverage !== true)
    throw new Error("production-mode health must not imply coverage");
  const catalogue = await (await fetch(base + "/api/v1/catalogue")).json();
  if (catalogue.synthetic !== false || catalogue.products.length !== 0)
    throw new Error("production mode exposed synthetic products");
  const page = await fetch(base + "/");
  if (!page.ok || !(await page.text()).includes("id=\"root\""))
    throw new Error("packaged web entry was not served");
  const reference = await fetch(base + "/reference/lao-places.json");
  if (!reference.ok || !(await reference.json()).provinces?.length)
    throw new Error("packaged Lao reference was not served");
'
echo 'PASS: isolated production-mode startup, verified-TLS database, no-coverage health and web assets.'
