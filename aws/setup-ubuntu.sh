#!/usr/bin/env bash
# One-time setup of Ledgerline (server mode) on a fresh Ubuntu 24.04 server — AWS Lightsail or EC2.
# Upload the unzipped ledgerline-cloud folder, then from inside it:
#   sudo DOMAIN=erp.example.com OWNER_EMAIL=you@example.com bash aws/setup-ubuntu.sh
# Before running: point your domain's A record at the server's static IP, and open ports 80 and 443 in the AWS firewall.
set -euo pipefail
: "${DOMAIN:?Set DOMAIN, for example DOMAIN=erp.example.com}"; : "${OWNER_EMAIL:?Set OWNER_EMAIL to your email}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"; APP=/opt/ledgerline; DATA=/var/lib/ledgerline; ENVF=/etc/ledgerline/server.env
export DEBIAN_FRONTEND=noninteractive
echo "== packages"; apt-get update -y
apt-get install -y ca-certificates curl gnupg openssl postgresql postgresql-contrib debian-keyring debian-archive-keyring apt-transport-https
echo "== Node.js 22"; curl -fsSL https://deb.nodesource.com/setup_22.x | bash -; apt-get install -y nodejs
echo "== Caddy (automatic HTTPS)"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y; apt-get install -y caddy
echo "== Ledgerline files (read-only for the service: the program cannot be changed by it)"
id ledgerline >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin ledgerline
mkdir -p "$APP" "$DATA" /etc/ledgerline /var/backups/ledgerline
cp -r "$SRC"/lib "$SRC"/public "$SRC"/server.js "$SRC"/package.json "$SRC"/package-lock.json "$APP"/
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund)
chown -R root:root "$APP"; chmod -R go-w "$APP"; chown -R ledgerline:ledgerline "$DATA"
echo "== PostgreSQL: Ledgerline's own database, and the right to create one per customer company"
DBPASS=$(openssl rand -hex 24)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='ledgerline') THEN CREATE ROLE ledgerline LOGIN CREATEDB PASSWORD '$DBPASS'; ELSE ALTER ROLE ledgerline WITH LOGIN CREATEDB PASSWORD '$DBPASS'; END IF; END \$\$;"
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='ledgerline'" | grep -q 1 || sudo -u postgres createdb -O ledgerline ledgerline
echo "== settings"
if [ -f "$ENVF" ]; then sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgres://ledgerline:$DBPASS@localhost:5432/ledgerline|" "$ENVF"
else cat > "$ENVF" <<CONF
LL_MODE=server
PORT=8080
PUBLIC_URL=https://$DOMAIN
DATABASE_URL=postgres://ledgerline:$DBPASS@localhost:5432/ledgerline
DATA_DIR=$DATA
APP_SECRET=$(openssl rand -hex 32)
OWNER_EMAIL=$OWNER_EMAIL
# an email service for the owner codes — e.g. a free Resend account; onboarding@resend.dev can send to your own address
RESEND_API_KEY=
EMAIL_FROM=onboarding@resend.dev
SALES_URL=
OTP_MINUTES=2
FX_AUTO=1
CONF
fi
chown root:ledgerline "$ENVF"; chmod 640 "$ENVF"
echo "== service"
cat > /etc/systemd/system/ledgerline.service <<UNIT
[Unit]
Description=Ledgerline
After=network-online.target postgresql.service
Wants=network-online.target
[Service]
User=ledgerline
Group=ledgerline
WorkingDirectory=$APP
ExecStart=/usr/bin/node --env-file=$ENVF server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
UNIT
printf '%s {\n  encode gzip\n  reverse_proxy localhost:8080\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
echo "== nightly backup of every company's database, kept 14 days"
chown postgres:postgres /var/backups/ledgerline; chmod 700 /var/backups/ledgerline
printf '30 2 * * * postgres pg_dumpall | gzip > /var/backups/ledgerline/all-$(date +\\%%F).sql.gz && find /var/backups/ledgerline -name "all-*.sql.gz" -mtime +14 -delete\n' > /etc/cron.d/ledgerline-backup
systemctl daemon-reload; systemctl enable --now ledgerline; systemctl reload caddy || systemctl restart caddy
echo; echo "Done. Open https://$DOMAIN — sign in with company code main, user admin, password admin, and choose your own password at once."
echo "Add your email-service key to $ENVF (RESEND_API_KEY), then: sudo systemctl restart ledgerline"
