#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir ../web/src/worker/pkg target/wasm32-unknown-unknown/release/room_crypto.wasm
wasm=../web/src/worker/pkg/room_crypto_bg.wasm
../web/node_modules/.bin/wasm-opt "$wasm" -Oz \
  --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
  --enable-multivalue --enable-reference-types -o "$wasm.opt"
mv "$wasm.opt" "$wasm"
sha256sum "$wasm"
