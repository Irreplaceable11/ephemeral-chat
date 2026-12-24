#!/usr/bin/env bash
# Run on a fresh native runner with the shared frontend and compiled relay.
set -euo pipefail
archive="ephemeral-chat-${TAG:?}-linux-${ARCH:?}.tar.gz"
app=staging/ephemeral-chat
mkdir -p "$app/docs" release
install -m755 server/target/release/ephemeral-relay "$app/"
cp -R web/dist "$app/web"
cp server/relay.env.example server/nginx.conf.example "$app/"
cp README.md README.zh-CN.md SECURITY.md CHANGELOG.md verify-deployment.sh "$app/"
cp -R docs/guide*.md docs/screenshots "$app/docs/"
install -Dm644 crypto/README.md "$app/crypto/README.md"

# Keep source-only references usable in the binary archive.
repo="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$GITHUB_SHA"
sed -Ei "s@\]\(\.\./(web/|server/|check\.sh)@]($repo/\1@g; s@\]\(([^)]*-v2\.2\.md)\)@]($repo/docs/\1)@g" \
  "$app"/docs/guide*.md

tar -C staging -czf "release/$archive" ephemeral-chat
(cd release && sha256sum "$archive" > "SHA256SUMS-$ARCH" && sha256sum -c "SHA256SUMS-$ARCH")
tar -xzf "release/$archive"
test -x ephemeral-chat/ephemeral-relay
test -s ephemeral-chat/nginx.conf.example
test -s ephemeral-chat/relay.env.example
(cd ephemeral-chat/web && sha256sum -c SHA256SUMS)

# Leave the unpacked tree unchanged for the container build.
cp ephemeral-chat/relay.env.example staging/relay.env
printf '\nRELAY_ADDR=127.0.0.1:18787\nMAX_FILE_MIB=7\n' >> staging/relay.env
ephemeral-chat/ephemeral-relay --config staging/relay.env &
relay_pid=$!
trap 'kill "$relay_pid" 2>/dev/null || true' EXIT
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:18787/v1/limits |
  jq -e '.fileMiB == 7'
