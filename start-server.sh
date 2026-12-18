#!/usr/bin/env bash
# Starts Ledgerline (server mode) in this terminal. Keep it open — or run sudo ./install-service.sh once so it starts by itself.
cd "$(dirname "$0")" || exit 1
head -1 server.js | grep -q "^'use strict';" || { echo "server.js has been changed — take a fresh one from the ledgerline-cloud zip."; exit 1; }
[ -f server.env ] || { echo "Run ./setup.sh first — it creates server.env."; exit 1; }
LEFT=$(grep -o "^[A-Z_]*=.*CHANGE-ME" server.env | cut -d= -f1 | tr "\n" " ")
[ -n "$LEFT" ] && { echo "server.env still has the example placeholder in: $LEFT— run ./setup.sh and let it finish (it ends with \"Done\")."; exit 1; }
[ -d node_modules/pg ] || npm install --omit=dev --no-audit --no-fund || exit 1
exec node tools/start.js
