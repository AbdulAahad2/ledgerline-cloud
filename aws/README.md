# Ledgerline on AWS

AWS replaces the laptop: it is always on, survives power cuts, and gives you a fixed (static) IP address. Nothing in Ledgerline
changes — it runs in the same server mode, with one database per customer company, the owner codes and the sealed program files.

## The simplest way: Amazon Lightsail
1. In the AWS console open **Lightsail → Create instance**: Linux, **Ubuntu 24.04**, region **Mumbai** (closest to Pakistan),
   the **$7 or $12** plan (2 GB of memory is comfortable for a handful of companies). New accounts get three months free on these plans.
2. **Networking**: create a **static IP** and attach it (free while attached to a running instance). In the firewall, allow **HTTPS (443)** and **HTTP (80)**.
3. At your domain registrar, add an **A record** — for example `erp.yourdomain.com` — pointing at that static IP.
4. Upload the `ledgerline-cloud` folder (SFTP, or `scp`), connect with the browser SSH button, and run inside the folder:
   `sudo DOMAIN=erp.yourdomain.com OWNER_EMAIL=you@example.com bash aws/setup-ubuntu.sh`
5. Put your email-service key in `/etc/ledgerline/server.env` and run `sudo systemctl restart ledgerline`.
6. Turn on **automatic snapshots** for the instance in Lightsail (a daily copy of the whole server).

## What the script sets up
Node.js 22, PostgreSQL (one database per company), **Caddy** for HTTPS (it obtains and renews the certificate for your domain by itself),
Ledgerline as a service that restarts on its own, a nightly backup of every database kept for 14 days in `/var/backups/ledgerline`,
and the program folder `/opt/ledgerline` read-only to the service — a second lock on top of Ledgerline's own seal.

## Updating Ledgerline later
Copy the new files into `/opt/ledgerline`, run `sudo systemctl restart ledgerline`, then open `https://erp.yourdomain.com/unlock`
and confirm the change with the code sent to your email.

## Later, as you grow
Move the databases to **Amazon RDS for PostgreSQL** (managed backups and patches) by changing `DATABASE_URL`, and send the owner
codes through **Amazon SES** if you prefer it to Resend. Note: Lightsail plans in Mumbai include half the data-transfer allowance of
other regions — ample for an ERP. A stopped instance is still charged; only deleting it stops the bill.
