#!/usr/bin/env bash
# Baut die Demo-Seite: Simulator + die echte Web-App (packages/eqiva-smart-lock-app.js/.css) in einen Ordner.
# Aufruf: demo/build.sh [Ausgabeordner]   (Standard: _site). Braucht python3 mit PyYAML.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-_site}"
rm -rf "$OUT"
mkdir -p "$OUT"
cp demo/index.html demo/app.html demo/demo-mock.js demo/demo-sim.js demo/demo-sim.css "$OUT/"
cp packages/eqiva-smart-lock-app.js "$OUT/app.js"
cp packages/eqiva-smart-lock-app.css "$OUT/app.css"
python3 demo/gen-meta.py "$OUT/demo-meta.js"
VER=$(sed -n "s/^ *const APP_VERSION = '\([^']*\)'.*/\1/p" packages/eqiva-smart-lock-app.js | head -1)
[ -n "$VER" ] || { echo "APP_VERSION nicht gefunden" >&2; exit 1; }
printf "window.EQA_DEMO = { version: '%s' };\n" "$VER" > "$OUT/demo-config.js"
echo "Demo gebaut in $OUT (App $VER)"
