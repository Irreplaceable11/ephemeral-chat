#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
(cd docs && node verify-record.mjs)
for project in server crypto; do
  cargo test --locked --manifest-path "$project/Cargo.toml"
  cargo clippy --locked --manifest-path "$project/Cargo.toml" --all-targets -- -D warnings
done
node crypto/test-wasm.mjs
cd web
npm test
npm run build
(cd dist && sha256sum -c SHA256SUMS)
if [[ ${1:-} == --browser ]]; then
  npm run e2e
fi
