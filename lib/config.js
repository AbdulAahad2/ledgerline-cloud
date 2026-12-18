'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
// Every setting comes from the environment (see .env.example). Nothing secret is ever written into the code.
module.exports = function loadConfig(env = process.env){
  const dataDir = path.resolve(env.DATA_DIR || './data');
  fs.mkdirSync(dataDir, { recursive:true });
  let appSecret = env.APP_SECRET || '';
  if(appSecret.length < 32){
    if(env.NODE_ENV === 'production') throw new Error('APP_SECRET must be set to at least 32 random characters in production.');
    const f = path.join(dataDir, '.dev-secret');      // development only: a random secret kept beside the data
    if(!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode:0o600 });
    appSecret = fs.readFileSync(f, 'utf8').trim();
  }
  const publicUrl = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/$/, '');   // Render sets RENDER_EXTERNAL_URL
  return {
    port: Number(env.PORT || 8080), publicUrl, dataDir, appSecret,
    production: env.NODE_ENV === 'production',
    cookieSecure: publicUrl.startsWith('https://'),
    ownerEmail: String(env.OWNER_EMAIL || '').trim().toLowerCase(),
    productName: env.PRODUCT_NAME || 'Ledgerline',
    trialDays: Number(env.TRIAL_DAYS ?? 14),
    graceDays: Number(env.GRACE_DAYS ?? 7),
    priceText: env.PRICE_TEXT || 'Monthly, per company',
    mode: ['website','desktop','hosted','server'].includes(env.LL_MODE) ? env.LL_MODE : 'hosted',   // website (Render) · server (your laptop: all companies + licences) · desktop (.exe) · hosted
    salesUrl: (env.SALES_URL || '').replace(/\/$/, ''),
    appUrl: /^https?:\/\/[^\s]+$/.test(env.APP_URL || '') ? env.APP_URL.replace(/\/$/, '') : '',             // website: where Ledgerline itself runs (your laptop's fixed address) — Sign in goes there                                 // server: your website, where customers ask about Enterprise
    otpMinutes: Number(env.OTP_MINUTES ?? 2),                                           // how long an owner code works
    version: env.LL_VERSION || '1.0.0',
    licenseServer: (env.LICENSE_SERVER || '').replace(/\/$/, ''),                  // desktop: the website that answers licence keys
    licensePublicKey: env.LICENSE_PUBLIC_KEY || '',                                   // desktop: built into the .exe
    licensePrivateKey: env.LICENSE_PRIVATE_KEY || '',                                 // website: optional — otherwise created once and kept in the database
    licenceDays: Number(env.LICENCE_DAYS ?? 30), maxMachines: Number(env.MAX_MACHINES ?? 2),
    maxFileBytes: Number(env.MAX_FILE_MB ?? 5) * 1048576,                         // one attachment
    maxCompanyFileBytes: Number(env.MAX_COMPANY_FILES_MB ?? 200) * 1048576,        // all of a company's attachments
    shareDays: Number(env.SHARE_DAYS ?? 30),                                     // how long a shared link works                         // shown on the pricing page
    startingPasswordHours: Number(env.STARTING_PASSWORD_HOURS ?? 72),             // admin / admin stops working if not changed by then
    // PostgreSQL: the platform database is DATABASE_URL; each company gets its own database on the same server, named DB_PREFIX + its name
    databaseUrl: env.DATABASE_URL || '',
    databaseSsl: env.DATABASE_SSL === '1' || /sslmode=require/.test(env.DATABASE_URL || ''),
    dbPrefix: env.DB_PREFIX || 'll_',
    platformPoolMax: Number(env.PLATFORM_POOL_MAX ?? 5),
    tenantPoolMax: Number(env.TENANT_POOL_MAX ?? 2),
    renderFreeDb: env.RENDER_FREE_DB === '1',            // shows the owner how many days are left on Render's free database
    aiSamplesPerHour: Number(env.AI_SAMPLES_PER_HOUR ?? 20),                       // AI research requests per company per hour
    fxAuto: env.FX_AUTO !== '0',                                                   // fetch each company's exchange rates daily
    fxRatesUrl: env.FX_RATES_URL || 'https://open.er-api.com/v6/latest/{BASE}',     // {BASE} becomes the company's local currency
    maxUsersPerTenant: Number(env.MAX_USERS_PER_TENANT || 25),
    maxDocsPerTenant: Number(env.MAX_DOCS_PER_TENANT || 50000),
    planLabel: env.PLAN_LABEL || 'Monthly plan',
    stripe: { secretKey: env.STRIPE_SECRET_KEY || '', priceId: env.STRIPE_PRICE_ID || '', webhookSecret: env.STRIPE_WEBHOOK_SECRET || '', apiBase: (env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, '') },
    platformAi: { provider: env.PLATFORM_AI_PROVIDER || '', model: env.PLATFORM_AI_MODEL || '', apiKey: env.PLATFORM_AI_KEY || '', baseUrl: env.PLATFORM_AI_BASE_URL || '' },
    allowPrivateAiUrls: env.ALLOW_PRIVATE_AI_URLS === '1',
    aiTimeoutMs: Number(env.AI_TIMEOUT_MS || 90000),
    aiDraftsPerHour: Number(env.AI_DRAFTS_PER_HOUR || 30),
    signupsPerHour: Number(env.SIGNUPS_PER_HOUR || 5),
    bootstrapAdmin: env.BOOTSTRAP_ADMIN !== '0',
    initialAdminPassword: env.INITIAL_ADMIN_PASSWORD || 'admin',
    ownerCompanyName: env.OWNER_COMPANY_NAME || 'My Company',
    email: { from: env.EMAIL_FROM || '', resend: env.RESEND_API_KEY || '', postmark: env.POSTMARK_TOKEN || '', sendgrid: env.SENDGRID_API_KEY || '', apiBase: env.EMAIL_API_BASE || '' },
    printDesignsPerHour: Number(env.PRINT_DESIGNS_PER_HOUR || 20),
  };
};
