# Ledgerline Cloud

Your Ledgerline ERP as a product you sell by monthly subscription.

- **Every customer company gets its own private books** — a separate database file per company. No company can see another's data.
- **Customers pay monthly through Stripe.** Card details never touch your server. A trial runs first; when it ends or a subscription lapses, the ERP locks (data is kept) until they subscribe. **Your own company is always free.**
- **Add-ons are built only by AI.** A company administrator describes what they need, connects whichever AI they like (or uses the one you include), reads a plain-English preview, and installs it. Add-ons are *definitions* — record types, fields, links and menu pages — never program code. The server checks everything the AI returns and throws away anything else, so customers never see or write code, and nothing an AI writes can run.
- **You get an owner console** (`/owner`) listing every company: who is paying, on trial, or locked out — and buttons to give a company free access, extend a trial, or suspend it.

It runs on Node.js 22 with **no third-party packages** (the built-in SQLite database, encryption and web server are used).

> **On Windows, don't double-click `.js` files** — Windows opens them with its own old script engine (Windows Script Host) and shows a “JavaScript compilation error”. Use the `.bat` files (`start-server.bat`, `make-keys.bat`, `build-ledgerline.bat`) or run `node <file>` in a terminal. `make-keys` is only needed for the desktop-app plan, not for server mode.

## How Ledgerline runs: your website on Render, the software on your laptop

**Render** shows your website — what Ledgerline does, pricing — and the *Get Ledgerline* form. Each request is emailed to you and kept (`LL_MODE=website`; see `render.yaml`).

**Your laptop** runs Ledgerline itself (`LL_MODE=server`): every customer company, each in its own database, and their licences. Customers never receive the program — they only see the screens your laptop sends them — so there is nothing on their side to modify. Community/Enterprise rules and licences are checked on your laptop, where nobody else can reach them.

**The website on Render:** use `ledgerline-website-for-render.zip` — it holds exactly the files Render needs, with step-by-step instructions (`README-RENDER.md`). No database there, so nothing expires.

### Set up the laptop
1. Install **Node.js 22** and **PostgreSQL 16**. In PostgreSQL create a user that may create databases: `CREATE ROLE ledgerline LOGIN PASSWORD '…' CREATEDB; CREATE DATABASE ledgerline OWNER ledgerline;` (or leave `DATABASE_URL` empty to keep SQLite files instead).
2. Double-click **`setup.bat`**. It creates `server.env` and fills it in — a real random secret, your email, the address — then lists any PostgreSQL servers already running on the computer (Odoo installs its own) and prepares the data: **1** simple files (nothing to install), **2** an existing PostgreSQL server, or **3** Ledgerline's own PostgreSQL server — a separate server with its own data folder and its own free port, reachable only from this computer, so it never mixes with Odoo. `start-server.bat` starts that server whenever it is not running. Safe to run again; it keeps what is already set up unless you say otherwise. Add your email-service key to `server.env` afterwards.
3. Double-click `start-server.bat` and keep its window open. Your own company is **main**, user **admin**, password **admin** — choose your own password at once. The owner console is at `/owner`.

### A fixed address without a domain: Tailscale Funnel (free)
1. Install Tailscale on the laptop (tailscale.com/download) and sign in.
2. Open Command Prompt **as administrator** and run `tailscale funnel --bg 8080`. The first time it shows a link: open it and approve turning on HTTPS and Funnel. `--bg` keeps it running, also after the laptop restarts.
3. Run `tailscale funnel status` — it shows your address, like `https://my-laptop.tail1234.ts.net` (the first time it can take up to ten minutes to work).
4. Put that address in `PUBLIC_URL` in `server.env`, then close the black window and double-click `start-server.bat`.
5. On Render, set `APP_URL` to the same address: the website's **Sign in** then takes customers straight to your laptop, so they only need to remember your website.
With your own domain later, Cloudflare Tunnel gives an address like `https://erp.yourcompany.com` instead.

### A fixed address
Customers connect to a name, so it does not matter when their IP (or yours) changes. Two free ways, both working even when your internet provider gives you no public IP:
- **Cloudflare Tunnel** — needs a domain you own (added to Cloudflare); gives a permanent address such as `https://erp.yourdomain.com`.
- **Tailscale Funnel** — no domain needed; gives a permanent address such as `https://your-laptop.your-tailnet.ts.net`.
Run the tunnel on the laptop pointing at `http://localhost:8080`, and put the address in `PUBLIC_URL`.

### Customers and licences
In the owner console you create a customer's company; they sign in at your address with its company code and **admin** / **admin**, choose a password, and can install Ledgerline as an app from the browser. Every company has its own licence key (`LLE-…`). **Payment received: Enterprise +30 days** extends it — the key never changes; **Stop Enterprise** returns them to Community. Nothing is ever deleted. Customers see their key and dates under *Licence*.

### Locked by your email
- **Every change in the owner console needs a code** emailed to `OWNER_EMAIL`: six digits, single use, valid for 2 minutes (`OTP_MINUTES`), five tries; at most 20 codes in ten minutes. Until email is set up, codes appear in the server window instead.
- **The program files are sealed.** Ledgerline records a fingerprint of its files the first time it starts. If any file changes, it locks — nobody can sign in or read data — until you confirm at `/unlock` with a code from your email. When you update Ledgerline yourself, confirm it the same way.

### The AI stays on Ledgerline work
Customers can use the AI add-on designer and the AI print-layout designer without any code from you — what they create is a
definition stored in their own company's database, never program files, so the seal is unaffected. Every request is screened
first: attempts to take over the AI and harmful or abusive requests are refused without the AI seeing them; then the AI itself
checks, treating the request only as data, that it is about that Ledgerline task. The designers are told to decline anything
else, and what they return must still pass the field-by-field check (definitions only, never code). The research helper accepts
only Ledgerline's own country-research task. Every refusal is listed in your owner console.

### Each company's own AI — several keys, used in turn
Under Custom Addons → Your AI, a company connects its own AI: Claude (Anthropic), OpenAI or Google Gemini API keys — and under
*More AI connections* as many more as it likes, of any of these. Ledgerline uses them in turn; a key that is rate-limited, out of
credit or failing rests (a minute, or ten for a refused key) and the request moves straight on to the next. A request the AI cannot
accept is not repeated on every key. Keys are stored encrypted and never shown again.

Personal subscriptions: Anthropic does not allow Claude Free, Pro or Max logins in other apps, so Ledgerline does not offer them.
OpenAI's *Sign in with ChatGPT* lets Plus and Pro subscribers use their plan in apps OpenAI has approved — apply to OpenAI first; once
approved, it can be added. Google's subscription access is a pilot limited to listed coding tools, so Gemini needs an API key.

### On AWS instead of the laptop
See `aws/README.md`: an Amazon Lightsail server (from about $7 a month, with a free static IP and three months free for new
accounts) set up by one script — HTTPS for your domain, the service, nightly backups, and the program files read-only.

### Forgotten a password?
On the laptop, double-click **`reset-password.bat`**. It asks for the company code (press Enter for `main`) and the username (Enter for `admin`), then shows a temporary password; sign in with it and choose a new password straight away. That user is signed out everywhere, and nothing else changes. It only works on the computer where Ledgerline runs. Customers can also use *Forgot password* on the sign-in page with the recovery codes they were shown, or by email once email is set up.

### Keep it running
Plugged in and never sleeping (Windows Power settings), on a UPS for power cuts, on wired internet if you can. Back up every night: `pg_dump` from Task Scheduler, and each company can download a full backup under Import / Export. A laptop is one machine — if it is off, stolen or broken, every customer is affected. When you have paying customers, move the same setup to an always-on small PC or a rented server.

## Deploy on Render (free, to try it)

1. Put this folder in a GitHub repository (it can be private).
2. In Render choose **New → Blueprint**, connect the repository and confirm. Render reads `render.yaml` and creates the website and a free PostgreSQL database in Singapore.
3. Open the address Render gives you (`https://…onrender.com`). That is your website: home, features, pricing, sign-up and sign-in.
4. Your own company is created on first start: sign in with company code **main**, username **admin**, password **admin**, choose your own password, and keep the recovery codes it shows. The owner console is at `/owner`.
5. Customers sign up at `/signup` with their company's name and country. That creates their company's own database (named `ll_` plus the company's name), loads their country's taxes and payroll rules, and signs them in as **admin** / **admin**; they must choose their own password at once. An unchanged starting password stops working after three days (`STARTING_PASSWORD_HOURS`).

**Free plan limits.** The website sleeps after 15 minutes without visitors, and the first visit after that takes about a minute. The free database is **deleted 30 days after it is created** (with 14 days' grace) — before then, change the database to a paid plan in Render (your data is kept), and the web service to Starter if you want it always awake. The owner console counts the days down. Do not keep real customers' data on the free database.

**Passwords without email.** Administrators reset their staff's passwords under Account → Your team. Administrators get eight one-time recovery codes when they first choose their password, and can use one on the *Forgot password* page. You can reset any company's administrator from the owner console. Once someone adds a real email address and the server has an email service (see `.env.example`), *Forgot password* also emails them a link.

**Running it yourself.** Install PostgreSQL 13 or later, set `DATABASE_URL` (see `.env.example`), then `npm install` and `node server.js`. The database user must be allowed to create databases. Tests: `TEST_DATABASE_URL=postgres://postgres:…@localhost:5432/postgres node --test test/`.

## Run it on your computer

```bash
cp .env.example .env          # leave NODE_ENV unset for local use
node --disable-warning=ExperimentalWarning --env-file=.env server.js
```
Open http://localhost:8080/login and sign in with username **admin** and password **admin**. You are asked to choose your own password (and, optionally, your company name and email) before anything else opens. This is your company: free forever, with the owner console at `/owner`.

## Selling it: the first sign-in for each customer

In the owner console, **Set up a company for a customer** creates their company with a short **company code** (e.g. `acme`) and username **admin** / password **admin**. Give them the sign-in address, the code and those details. At their first sign-in they must choose their own password; then, under **Account → Your team**, they add their people (username, temporary password and role — no email needed), and inside the ERP they set rights under **Admin — Team Roles** and approval rules under **Approvals**.

People sign in with *company code + username + password*, or with their *email + password* if they have one. On a server with only one company, the code can be left blank.

**Forgot password:** with an email service configured (Resend, Postmark or SendGrid), people get a one-hour reset link by email. Otherwise — or for people without an email address — a company administrator creates a 24-hour reset link under Account → Your team, and you can create one for any customer's admin from the owner console.

## Put it online

1. **A server with a persistent disk**, e.g. a small VPS, Render, Railway or Fly.io. With Docker:
   ```bash
   docker build -t ledgerline-cloud .
   docker run -d -p 8080:8080 -v ledgerline-data:/data --env-file .env --restart unless-stopped ledgerline-cloud
   ```
2. **HTTPS in front of it** (Caddy, nginx, or your platform's built-in TLS), with `PUBLIC_URL=https://…`.
3. **Back up the data directory** every day. It holds every customer's books.

## Set up Stripe

1. Create a **Product** with a **monthly recurring Price**. Put its id (`price_…`) in `STRIPE_PRICE_ID`.
2. Put your **secret key** in `STRIPE_SECRET_KEY` (test keys first).
3. Add a **webhook endpoint**: `https://YOUR-DOMAIN/api/stripe/webhook` with the events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` and `invoice.payment_failed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
4. In Stripe, switch on the **Customer portal** so customers can change their card, see invoices and cancel.
5. Test with Stripe's test card `4242 4242 4242 4242` before switching to live keys.

## Printing

Every document prints from the company's own layout — purchase requisitions and orders, goods receipts, vendor invoices and bills, payment and receipt vouchers, sales orders, delivery notes, sales invoices, credit and debit notes, statements of account, journal vouchers, and **cheques** (payee, DDMMYYYY date, amount in figures and in words — international or lakh/crore — and the “A/C Payee Only” crossing, with offsets to line up with a bank's leaf).

Admins change any layout under **Print layouts**: describe it, and/or attach a photo or scan of the form they already use; the AI redesigns it, they preview it with sample data, and save. Every version is kept, any can be restored, and “Back to standard” is always there. Layouts are HTML and CSS with placeholders, filled in on the server; the print page is allowed no scripts (except its own print call) and no outside resources, and the server strips anything unsafe from what the AI writes — so a layout can never run code or leak data.

## Payroll, leave and cheques (built into the ERP)

**Country packs.** Choosing a company's country loads its payroll pack — income tax bands, statutory contributions, overtime rule, tax year and leave allowances — for Pakistan (income tax, EOBI on the Rs 40,700 minimum wage, overtime at twice the rate after 9 hours a day or 48 a week), India (new regime with the standard deduction, Section 87A rebate and cess; EPF and ESI), the United Kingdom (2026/27 bands and National Insurance), the UAE (GPSSA), Saudi Arabia (GOSI) and the United States (Social Security with its annual cap, Medicare). Each pack shows when and from what it was checked (December 2026); a company can change any figure, add rows, or reload the pack. US federal and state income tax withholding is not included (it depends on each W-4 and state).

**Overtime and attendance.** Overtime is switched on or off per company, with its rate, daily and weekly limits and hourly basis. Attendance is marked per day in the app, by people clocking in and out, or imported from a device's file — and on this server, fingerprint and face terminals that speak the ZKTeco-style ADMS/push protocol send punches directly (register the terminal's serial number and point it at this server), while any website or system can post punches to `/api/attendance/punch` with a device key. Admins manage both under People & Payroll → Attendance.

**Every country.** Any country can be chosen. Ready-made packs (checked against published sources, each with its date and the tax year it covers) exist for Pakistan, India, the UK, the UAE, Saudi Arabia, Oman and the US. For any other country — or to refresh a pack — *Research with AI* (People & Payroll → Settings) drafts its sales tax, withholding on supplier payments, salary income tax, social contributions, overtime and ordinary-rate rules, end-of-service gratuity, extra salaries and leave, with sources. It uses the company's own AI; with an Anthropic model it searches the web and returns the pages it cited, other providers answer from what they know and the draft says so. An administrator must confirm the figures before payroll can post, and every pack asks to be re-checked when its tax year ends. `AI_SAMPLES_PER_HOUR` (default 20) limits research per company.

**Gratuity, settlements and withholding.** Gratuity is accrued every payroll as a provision; a final settlement pays it out with unused leave when someone leaves. Withholding codes carry a second rate for suppliers not on the active taxpayers list.

**My work, discussions and attachments.** Everyone has a *My work* page (and a bell in the top bar) listing what is waiting for them — approvals that are their turn, @mentions, notes on their documents, their own requests once decided, and for Finance the overdue invoices, bills due, cheques to deposit and the month's payroll. Every document has a discussion with @mentions and attachments; attachments are stored in the company's own database (`MAX_FILE_MB`, default 5 MB each; `MAX_COMPANY_FILES_MB`, default 200 MB per company — keep this low on Render's 1 GB free database). Only PDFs, pictures, text, CSV, Word and Excel files are accepted, and they are served so they can never run anything.

**Sharing and phones.** Admin, Finance, Sales and Procurement can share a document as a link — by WhatsApp, email or copy — that opens without signing in, shows only that document, is hidden from search engines and expires after `SHARE_DAYS` (default 30). The site and app can be added to a phone's home screen, and on a phone the menu folds into one button.

**Backups.** Administrators can download a full backup of their company from Import / Export and restore it there later (attachments are not inside the file).

**Payroll privacy.** Employees, payroll runs and settlements are readable in full only by administrators and people with the Admin, Finance or Auditor role; anyone else sees only their own employee record and payslip lines, and the audit trail records that payroll data changed without recording the values.

**Daily exchange rates.** Books stay in the local currency (a US-owned company operating in Pakistan keeps its books in PKR while buying and selling in USD); the server fetches each foreign currency's rate once a day, and a rate entered by hand for a day always wins.

**People & Payroll** holds employees (basic salary, allowances marked taxable or not, fixed deductions such as loan instalments), leave requests and the monthly payroll. Income tax is deducted by the year-to-date method; the Pakistan table is tax year 2027 (1 July 2026 – 30 June 2027) under the Finance Act 2026 — checked in December 2026 against several published summaries of the gazetted Act, so confirm it with the FBR or your tax adviser — and any other country can enter its own bands. Contributions (EOBI, social security, provident fund) are set by each company; no rates are built in. Leave requests and payroll postings go through the approval rules. Posting books salaries, tax withheld, contributions and net pay to the ledger; paying salaries takes the net from the bank; payslips print from an AI-editable layout.

The **cheque register** (Accounting → Cheques) numbers cheques from your cheque books, tracks post-dated cheques issued and received, clears cheques matched on the bank statement, and reverses the payment or receipt when a cheque bounces or is cancelled — reopening the invoice.

## Ready-made add-ons

CRM (leads and activities), Projects (projects, tasks, timesheets) and Plant Maintenance (equipment and work orders) install with one click under Custom Addons, and can then be changed with AI like any other add-on.

## AI

- **Included AI (optional):** set `PLATFORM_AI_*`. Its cost is yours, so it's built into your price; `AI_DRAFTS_PER_HOUR` caps use per company.
- **Their own AI:** under *Custom Addons → Your AI*, a company picks Anthropic (Claude), OpenAI, Google Gemini, or any OpenAI-compatible service (OpenRouter, Groq, Together, a hosted Ollama…), and pastes its key. Keys are encrypted with `APP_SECRET` and never shown again. The server refuses AI addresses inside its own network.

## What is checked, and how

| | |
|---|---|
| Company data | One database file per company; every request is tied to the signed-in person's company. |
| Roles | Company admins manage the team, AI and billing; inside the ERP, its own roles apply. Only admins write roles, settings and period locks. |
| Add-ons | No browser can write add-on definitions — not even an admin's. Only the server's AI builder can, after checking the definition. |
| Sign-in | scrypt-hashed passwords; HttpOnly session cookies; rate-limited sign-in and sign-up. |
| Other websites | Every change needs a header other sites cannot send; a strict Content Security Policy; no framing. |
| Payments | Stripe webhooks are signature-checked, time-limited and applied once each. |

## Tests

```bash
npm install      # development tools only (a simulated browser for the end-to-end test)
npm test
```
The suites cover sign-up and sign-in, company isolation, member-versus-admin rules, invitations, trials, Stripe checkout and webhooks (including forged and replayed ones), the owner console, the AI connector for each provider format, definition checking against hostile AI output, add-on change history and restore — and the real ERP running in a simulated browser against the server.

## Not built yet — do these before selling to the public

- **Payroll extras.** Filing statutory returns (such as Pakistan's withholding statements), weekly or fortnightly pay runs, US federal and state income tax, Scotland's bands, India's surcharge above ₹50 lakh, Pakistan's rent withholding for individual landlords (a sliding scale) and income tax on final settlements are not built yet. Countries without a ready-made pack rely on AI research that an administrator must check and confirm.
- **Legal and tax.** Terms of service, a privacy policy, and sales tax on your subscriptions (Stripe Tax can calculate it).
- **Scale.** One server process with SQLite suits many small companies. For hundreds of busy companies, or several servers, move to PostgreSQL and a shared rate limiter.
- **The in-app User Guide** still describes some features of the artifact version (such as hand-made add-ons).
- **A custom AI address is checked when saved**, not again at every request. A determined attacker controlling DNS could still point it elsewhere later. Keep `ALLOW_PRIVATE_AI_URLS=0` and run the server without access to sensitive internal services.
