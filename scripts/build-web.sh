#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

bash scripts/build-wasm.sh

if [ ! -x node_modules/.bin/tsc ]; then
  echo "[build-web] Installing Node dependencies (including devDependencies)..."
  npm ci --include=dev
fi

echo "[build-web] Building Vite production bundle..."
npm run build

echo "[build-web] Writing dist/build-manifest.json..."
node -e '
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const safe = (cmd) => {
  try { return execSync(cmd, { encoding: "utf8" }).trim(); } catch { return "unknown"; }
};

const assetsDir = path.join("dist", "assets");
const assets = {};
if (fs.existsSync(assetsDir)) {
  for (const name of fs.readdirSync(assetsDir).sort()) {
    const full = path.join(assetsDir, name);
    if (fs.statSync(full).isFile()) {
      const buf = fs.readFileSync(full);
      assets[name] = {
        bytes: buf.length,
        sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      };
    }
  }
}

const manifest = {
  git_sha: safe("git rev-parse HEAD"),
  built_at: new Date().toISOString(),
  node: process.version,
  rustc: safe("rustc --version"),
  wasm_bindgen: safe("wasm-bindgen --version"),
  assets,
};
fs.writeFileSync(path.join("dist", "build-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("[build-web] Manifest written:", Object.keys(assets));
'
