# Your Ledgerline website on Render — free

This folder holds exactly what the website needs, and nothing secret. Upload all of it; nothing else.
(Ledgerline itself — your customers' companies and their data — runs on your laptop or AWS, not here.)

## 1. Put these files on GitHub (private)
1. Make a free account at github.com → **New repository** → name it, e.g. `ledgerline-website` → choose **Private** → **Create repository**.
2. On the empty repository page click **uploading an existing file**, drag in **everything in this folder** — `lib`, `public`,
   `package.json`, `package-lock.json`, `server.js`, `render.yaml`, `.gitignore`, this file — and click **Commit changes**.
   `render.yaml` must sit at the top, not inside another folder.

## 2. An email service, so website requests reach you
Make a free account at resend.com **with your own email**, then **API Keys → Create API key** and copy the key.

## 3. Render
1. Make a free account at render.com → **New → Blueprint** → connect GitHub → choose `ledgerline-website`.
2. Render reads `render.yaml` and asks for:
   - `OWNER_EMAIL` — your email (the one you used for Resend)
   - `RESEND_API_KEY` — the key from step 2
   - `EMAIL_FROM` — `onboarding@resend.dev`
   - `APP_URL` — your laptop's fixed address from Tailscale Funnel (e.g. `https://my-laptop.tail1234.ts.net`); the website's **Sign in** takes customers there
   - `PRICE_TEXT` — optional, e.g. `PKR 9,999 a month`
3. **Apply.** After a few minutes your website is live at the address Render shows (for example `https://ledgerline-website.onrender.com`).
   Send yourself a request through its *Get Ledgerline* form — it should arrive in your email.
4. Put that address in `SALES_URL` in your laptop's `server.env`.

## Why it stays free
There is no database on Render, so nothing expires. The free web service sleeps after 15 minutes without visitors and takes
about a minute to open again for the next visitor. Render gives 750 free hours a month; one website fits easily, and a sleeping
website uses none. To change the website later, edit the files on GitHub — Render updates it by itself.
