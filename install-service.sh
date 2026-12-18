#!/usr/bin/env bash
# Makes Ledgerline start by itself whenever this Linux computer starts, and restart if it ever stops.
# Run once, after ./setup.sh:   sudo ./install-service.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"; RUN_AS="${SUDO_USER:-$(whoami)}"; NODE="$(command -v node)"
[ "$(id -u)" = 0 ] || { echo "Run it with sudo:  sudo ./install-service.sh"; exit 1; }
[ "$RUN_AS" != root ] || { echo "Run it with sudo from your normal user, not as root (PostgreSQL will not run as root)."; exit 1; }
[ -f "$DIR/server.env" ] || { echo "Run ./setup.sh first."; exit 1; }
cat > /etc/systemd/system/ledgerline.service <<UNIT
[Unit]
Description=Ledgerline
After=network-online.target
Wants=network-online.target
[Service]
User=$RUN_AS
WorkingDirectory=$DIR
ExecStart=$NODE $DIR/tools/start.js
Restart=always
RestartSec=5
# stopping Ledgerline leaves its own PostgreSQL running; start.js finds it running next time
KillMode=process
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now ledgerline
echo
echo "Ledgerline now starts with this computer."
echo "  Is it running?        systemctl status ledgerline"
echo "  Its messages (codes): journalctl -u ledgerline -f"
echo "  Stop / start:         sudo systemctl stop ledgerline   /   sudo systemctl start ledgerline"
