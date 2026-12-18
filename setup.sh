#!/usr/bin/env bash
# First-time setup on Linux (AlmaLinux, Ubuntu…): fills in server.env and prepares the database. Safe to run again.
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js 22 first (AlmaLinux: sudo dnf install -y nodejs npm)."; exit 1; }
[ -d node_modules/pg ] || npm install --omit=dev --no-audit --no-fund || exit 1
exec node tools/setup.js
