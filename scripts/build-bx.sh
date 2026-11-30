#!/bin/bash

# Rebuilds the bx-distance-models WebAssembly engine used by workers/compute-links.js
# and copies it into vendor/. Usage: scripts/build-bx.sh [path/to/bx-distance-models]
# Needs Rust with the wasm32-unknown-unknown target and wasm-pack.

set -euo pipefail
src=${1:-../bx-distance-models}
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

# no-modules: a classic script that scripts/bundle.js turns into vendor/bx_distance_models.mjs, the ES module the worker imports (#334)
wasm-pack build "$src" --release --target no-modules --out-dir "$out"
cp "$out/bx_distance_models.js" "$out/bx_distance_models_bg.wasm" vendor/
echo "Copied bx-distance-models ($(git -C "$src" rev-parse --short HEAD)) into vendor/"
