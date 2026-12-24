#!/usr/bin/env bash
# Run on an isolated Linux runner with ports 80 and 443 free.
set -euo pipefail
export DOMAIN=localhost PIANYU_IMAGE=${1:?local image required}
manifest=${2:?trusted frontend SHA256SUMS required}
tmp=$(mktemp -d)
export COMPOSE_PROJECT_NAME="pianyu-test-$$" CURL_CA_BUNDLE="$tmp/root.crt"
cleanup() {
  docker compose down --volumes --timeout 2
  rm -f "$tmp/root.crt" "$tmp/logs"
  rmdir "$tmp"
}
trap cleanup EXIT
docker compose up --no-build -d
for attempt in {1..20}; do
  if docker compose cp web:/data/caddy/pki/authorities/local/root.crt "$CURL_CA_BUNDLE" 2>/dev/null; then
    break
  fi
  sleep 1
done
curl -fsS --retry 5 --retry-connrefused https://localhost/v1/limits
bash verify-deployment.sh https://localhost "$manifest"
python3 .github/test-proxy.py "$manifest"

docker compose stop -t 2 relay
exit_code=$(docker inspect --format '{{.State.ExitCode}}' "$(docker compose ps -aq relay)")
if [[ $exit_code != 0 && $exit_code != 143 ]]; then
  echo "Unexpected relay exit code on stop: $exit_code" >&2
  exit 1
fi
status=$(curl -sS -o /dev/null -w '%{response_code}' \
  "https://localhost/r/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA?test-log-marker")
test "$status" = 503
docker compose logs --no-color > "$tmp/logs" 2>&1
if grep -Eq '/r/|test-log-marker|joinVerifier|creatorTicket' "$tmp/logs"; then
  echo 'Request data found in container logs' >&2
  exit 1
fi
