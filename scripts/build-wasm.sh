#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

WASM_BINDGEN_VERSION="0.2.100"

# Ensure Cargo/Rustup are on PATH (handles Vercel / fresh Linux containers)
export PATH="$HOME/.cargo/bin:$PATH"

if ! command -v cargo >/dev/null 2>&1; then
  echo "[build-wasm] Installing Rust toolchain via rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal
  export PATH="$HOME/.cargo/bin:$PATH"
fi

if ! rustup target list --installed | grep -q "^wasm32-unknown-unknown$"; then
  echo "[build-wasm] Adding wasm32-unknown-unknown target..."
  rustup target add wasm32-unknown-unknown
fi

CURRENT_WB=""
if command -v wasm-bindgen >/dev/null 2>&1; then
  CURRENT_WB="$(wasm-bindgen --version | awk '{print $2}')"
fi
if [ "$CURRENT_WB" != "$WASM_BINDGEN_VERSION" ]; then
  echo "[build-wasm] Installing wasm-bindgen-cli ${WASM_BINDGEN_VERSION}..."
  cargo install --locked wasm-bindgen-cli --version "$WASM_BINDGEN_VERSION"
fi

echo "[build-wasm] Compiling music-studio-wasm (release, wasm32-unknown-unknown)..."
cargo build --target wasm32-unknown-unknown --release -p music-studio-wasm

echo "[build-wasm] Generating JS/TS bindings into src/wasm-pkg..."
rm -rf src/wasm-pkg
wasm-bindgen --target web --out-dir src/wasm-pkg target/wasm32-unknown-unknown/release/music_studio_wasm.wasm
ls -lh src/wasm-pkg/
