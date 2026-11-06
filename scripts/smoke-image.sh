#!/usr/bin/env bash
# Starts a built image twice on the same data folder, the way a user would, and
# checks that it comes up. Tests run from source, so only this notices a build
# that drops the migrations or a start command that stops opening the database.
#   scripts/smoke-image.sh <image>
set -euo pipefail

image=${1:?usage: smoke-image.sh <image>}
workdir=$(mktemp -d)
# Left missing on purpose: Docker then creates it as root, as on a first install.
data=$workdir/data
name=mainquest-smoke-$$

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  # The files belong to the container's user, not to whoever runs this script.
  docker run --rm -v "$workdir:/work" --entrypoint rm "$image" -rf /work/data
  rmdir "$workdir"
}
trap cleanup EXIT

fail() {
  echo "smoke: $1" >&2
  docker logs "$name" >&2 || true
  exit 1
}

start() {
  docker run -d --name "$name" -p 127.0.0.1::3000 -v "$data:/data" \
    -e APP_SECRET=smoke-test-secret-smoke-test-secret -e APP_URL=http://127.0.0.1 \
    "$image" >/dev/null
  url=http://$(docker port "$name" 3000/tcp | head -1)
  for _ in $(seq 1 30); do
    if curl -fsS "$url/healthz" >/dev/null 2>&1; then
      return
    fi
    sleep 1
  done
  fail "/healthz did not answer"
}

stop() {
  docker stop "$name" >/dev/null
  # 137 would mean that Docker gave up and killed it.
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] || fail "did not stop on SIGTERM"
  docker rm "$name" >/dev/null
}

check_run() {
  curl -fsS "$url/" | grep -q '<div id="root">' || fail "/ is not the web app"
  curl -fsS "$url/diary" | grep -q '<div id="root">' || fail "/diary is not the web app"
  [ -s "$data/mainquest.db" ] || fail "no mainquest.db in the data folder"
  [ "$(stat -c %u "$data/mainquest.db")" = 1000 ] || fail "the app did not run as node"
}

check_reset_command() {
  # Run the documented way, next to the running server.
  local output
  curl -fsS -H 'content-type: application/json' \
    -d '{"name":"Smoke","email":"smoke@example.com","password":"smoke test password"}' \
    "$url/api/auth/first-admin" >/dev/null || fail "could not create the first admin"
  output=$(docker exec -u node "$name" node dist/cli.mjs reset-password smoke@example.com) ||
    fail "reset-password failed for a known address"
  grep -q '/reset/' <<<"$output" || fail "reset-password printed no link: $output"
  if output=$(docker exec -u node "$name" node dist/cli.mjs reset-password nobody@example.com 2>&1); then
    fail "reset-password accepted an unknown address"
  fi
  grep -q 'User not found' <<<"$output" || fail "no clear message for an unknown address: $output"
}

check_refuses() {
  local output
  if output=$(docker run --rm "$@" "$image" 2>&1); then
    fail "started with $1 $2"
  fi
  grep -q "$expected" <<<"$output" || fail "no clear message for $1 $2: $output"
}

expected=APP_SECRET check_refuses -e APP_SECRET=change-me -e APP_URL=http://127.0.0.1
expected=APP_URL check_refuses -e APP_SECRET=smoke-test-secret-smoke-test-secret

start
check_run
check_reset_command
stop

start
check_run
stop

echo "smoke: ok"
