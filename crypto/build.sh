#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir ../web/src/worker/pkg target/wasm32-unknown-unknown/release/room_crypto.wasm
sha256sum ../web/src/worker/pkg/room_crypto_bg.wasm
