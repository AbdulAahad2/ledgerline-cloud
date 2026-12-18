'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const AT = require('./attendance'), FX = require('./fx'), { COUNTRIES } = require('./countries'), ED = require('./editions'), AG = require('./ai-guard'), ATASK = require('./ai-tasks');
const { Store } = require('./store'), A = require('./auth'), B = require('./billing'), AI = require('./ai'), AD = require('./addons'), P = require('./pages'), EM = require('./email'), PR = require('./printing'), ST = require('./starters'), crypto = require('node:crypto');

const AI_ONLY = new Set(['addonFolders','addonModels','addonViews','customAddons']);   // written by the AI builder only — never by a browser
const ADMIN_WRITE = new Set(['roles','settings','fiscalPeriods']);                     // a company's administrators only
const COLL_RE = /^[A-Za-z0-9_-]{1,120}$/, ID_RE = /^[A-Za-z0-9_.:@-]{1,200}$/, MAX_BODY = 1024 * 1024;

async function createApp(cfg){
  const store = await new Store(cfg).init();
  const RC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', newRecoveryCode = () => { const b = require('node:crypto').randomBytes(8); let s = ''; for(let i = 0; i < 8; i++) s += RC[b[i] % RC.length]; return s.slice(0, 4) + '-' + s.slice(4); };
  const codeHash = c => A.sha256(String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const ICONS = Object.fromEntries(['/icon-192.png','/icon-512.png','/apple-touch-icon.png'].map(f=>[f, fs.readFileSync(path.join(__dirname, '..', 'public', f.slice(1)))]));
  const MANIFEST = JSON.stringify({ name:cfg.productName, short_name:cfg.productName, description:'Your company’s ERP — approvals, documents, stock, accounts and people.', start_url:'/app', scope:'/', display:'standalone', background_color:'#ffffff', theme_color:'#2f9e6d',
    icons:[{ src:'/icon-192.png', sizes:'192x192', type:'image/png' }, { src:'/icon-512.png', sizes:'512x512', type:'image/png' }, { src:'/icon-512.png', sizes:'512x512', type:'image/png', purpose:'maskable' }] });
  const FILE_TYPES = new Set(['image/png','image/jpeg','image/gif','image/webp','application/pdf','text/plain','text/csv','application/msword','application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
  const accessOf = t => cfg.mode === 'server' ? { ok:true, state:'active', reason:'' } : B.accessState(t, cfg.graceDays);   // server mode: Community is free, so nobody is locked out
  async function refuseAi(purpose, category, text, s, tid){      // kept for the owner console
    await store.db.prepare('INSERT INTO ai_refusals(id,tenant_id,user_id,purpose,category,excerpt,created_at) VALUES (?,?,?,?,?,?,?)').run('ar' + crypto.randomBytes(8).toString('hex'), tid || null, (s && s.user && s.user.id) || null, purpose, category, String(text || '').slice(0, 300), new Date().toISOString());
  }
  async function aiGuard(purpose, text, ai, s, tid){            // null when the request may go ahead
    const g = AG.screen(text) || await AG.judge(AI, ai, cfg, purpose, text);
    if(g.allow) return null; await refuseAi(purpose, g.category, text, s, tid); return g;
  }
  let edInst = null; const ed = () => edInst || (edInst = ED.create({ cfg, store, A, EM, P, json, fail, page, redirect, readJson, ipOf, newSessionCookie, isOwnerUser, sessionOf }));
  const freeDbInfo = async () => { if(!cfg.renderFreeDb) return null; const c = await store.metaGet('created_at'); return { createdAt:c, daysLeft:Math.max(0, 30 - Math.floor((Date.now() - Date.parse(c)) / 864e5)) }; };
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const erpHtml = read('ledgerline.html'), shimJs = read('shim.js'), saasJs = read('saas.js');
  const loginLimit = new A.RateLimiter(10, 15*60e3), signupLimit = new A.RateLimiter(cfg.signupsPerHour, 60*60e3);
  // First run on a brand-new server: your company, with username "admin" and password "admin" (or INITIAL_ADMIN_PASSWORD),
  // which must be changed at the first sign-in before anything else opens.
  if(cfg.bootstrapAdmin && (await store.countTenants()) === 0){
    const t = (await store.createTenant({ name:cfg.ownerCompanyName, trialDays:cfg.trialDays, ownerTenant:true, code:'main' }));
    (await store.createUser({ tenantId:t.id, username:'admin', name:'Administrator', passwordHash:A.hashPassword(cfg.initialAdminPassword), isAdmin:true, mustChange:true }));
    console.log(`First run: sign in at ${cfg.publicUrl}/login with username "admin" and the initial password — you will be asked to choose a new one. Do this now: until you do, anyone who reaches this server could.`);
  }
  const isOwnerUser = async u => { const t = (await store.getTenant(u.tenant_id)); return !!(t && t.is_owner_tenant && u.is_admin); };
  const resetLink = async (userId, hours, createdBy) => { const tok = A.newToken(); (await store.createReset({ tokenHash:A.sha256(tok), userId, hours, createdBy })); return `${cfg.publicUrl}/reset/${tok}`; };
  const headersBase = { 'x-content-type-options':'nosniff', 'referrer-policy':'same-origin', 'x-frame-options':'DENY', 'cross-origin-opener-policy':'same-origin',
    'content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    ...(cfg.cookieSecure ? { 'strict-transport-security':'max-age=31536000' } : {}) };
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...headersBase, 'cache-control':'no-store', ...headers }); res.end(body); };
  const json = (res, status, obj, headers = {}) => send(res, status, JSON.stringify(obj), { 'content-type':'application/json; charset=utf-8', ...headers });
  const fail = (res, status, error, code) => json(res, status, { error, code:code || null });
  const page = (res, status, body) => send(res, status, body, { 'content-type':'text/html; charset=utf-8' });
  const redirect = (res, to) => send(res, 302, '', { location:to });
  const ipOf = req => {                     // who is visiting — taken only from what cannot be faked
    const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''), local = sock === '127.0.0.1' || sock === '::1';
    if(local && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']).trim();   // Cloudflare Tunnel: cloudflared runs on this computer, and Cloudflare writes this itself
    if(cfg.mode === 'server' || cfg.mode === 'desktop') return local ? (String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean).pop() || sock) : sock;   // only a proxy on this computer (Caddy, Tailscale) may name the visitor — the LAST entry, which that proxy wrote itself
    return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();   // the website behind Render's proxy: as before
  };
  function readBody(req, max = MAX_BODY){ return new Promise((ok, no)=>{ let size = 0, over = false; const chunks = []; req.on('data', c=>{ if(over) return; size += c.length; if(size > max){ over = true; chunks.length = 0; no(Object.assign(new Error('That request is too large.'), { status:413 })); } else chunks.push(c); }); req.on('end', ()=>{ if(!over) ok(Buffer.concat(chunks).toString('utf8')); }); req.on('error', no); }); }
  async function readJson(req, max){ const s = await readBody(req, max); if(!s) return {}; try{ return JSON.parse(s); }catch(e){ throw Object.assign(new Error('The request was not valid JSON.'), { status:400 }); } }
  async function sessionOf(req){
    const tok = A.parseCookies(req.headers.cookie).ll_session; if(!tok) return null;
    const s = (await store.getSession(A.sha256(tok))); if(!s) return null;
    const user = (await store.getUser(s.user_id)); if(!user || user.disabled) return null;
    const tenant = (await store.getTenant(user.tenant_id)); return tenant ? { token:tok, user, tenant } : null;
  }
  const newSessionCookie = async userId => { const tok = A.newToken(); (await store.createSession(userId, A.sha256(tok), 30)); return A.sessionCookie(tok, cfg.cookieSecure, 30*86400); };
  async function meOf(s){
    const t = s.tenant;
    return { userId:s.user.id, name:s.user.name, email:s.user.email, username:s.user.username, companyCode:t.code, mustChange:!!s.user.must_change_password, emailReady:EM.emailReady(cfg),
      isAdmin:!!s.user.is_admin, isOwner:(await isOwnerUser(s.user)), tenantName:t.name, productName:cfg.productName,
      access:accessOf(t), status:t.status, trialEndsAt:t.trial_ends_at, periodEnd:t.current_period_end, hasSubscription:!!t.stripe_customer_id,
      billingReady:!!(cfg.stripe.secretKey && cfg.stripe.priceId), planLabel:cfg.planLabel };
  }
  function erpPage(s){
    const conf = { userId:s.user.id, name:s.user.name, isAdmin:!!s.user.is_admin, tenantName:s.tenant.name, productName:cfg.productName, access:accessOf(s.tenant),
      mode:cfg.mode, edition:ed().info(s.tenant), licenceUrl:['desktop','server'].includes(cfg.mode) ? '/licence' : null, salesUrl:cfg.salesUrl ? cfg.salesUrl + '/signup' : cfg.licenseServer ? cfg.licenseServer + '/signup' : null };
    const head = `<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#2f9e6d"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><script>window.LL_CONFIG=${JSON.stringify(conf).replace(/</g, '\\u003c')};</script><script>${shimJs}</script>`;
    return erpHtml.replace(/<head>/i, '<head>' + head).replace(/<\/body>(?![\s\S]*<\/body>)/i, `<script>${saasJs}</script></body>`);
  }

  const server = http.createServer(async (req, res)=>{
    try{ await handle(req, res); }
    catch(e){ const st = e.status || 500; if(st >= 500) console.error(e);
      if(st === 413){ res.setHeader('connection', 'close'); res.on('finish', ()=>req.destroy()); }   // answer clearly, then drop the rest of an oversized upload
      if(!res.headersSent) fail(res, st, st >= 500 ? 'Something went wrong on the server.' : e.message); }
  });

  async function handle(req, res){
    const url = new URL(req.url, 'http://localhost'), p = url.pathname, m = req.method;
    // Every state-changing API call must carry this header. Another website cannot add it, so it cannot act for a signed-in person.
    if(p.startsWith('/api/') && m !== 'GET' && p !== '/api/stripe/webhook' && p !== '/api/attendance/punch' && req.headers['x-ledgerline'] !== '1') return fail(res, 403, 'Missing request header.', 'csrf');
    if(m === 'GET' && p === '/health') return json(res, 200, { ok:true });
    { const r = await ed().publicRoute(req, res, p, m); if(r !== false) return r; }          // website and desktop editions
    if(m === 'GET' && p === '/manifest.webmanifest') return send(res, 200, MANIFEST, { 'content-type':'application/manifest+json; charset=utf-8', 'cache-control':'public, max-age=86400' });
    if(m === 'GET' && ICONS[p]) return send(res, 200, ICONS[p], { 'content-type':'image/png', 'cache-control':'public, max-age=604800' });
    if(m === 'GET' && p.startsWith('/s/')) return sharedDoc(res, p.slice(3));          // a shared document: no sign-in, one document, until the link expires
    if(m === 'GET' && p === '/') return (await sessionOf(req)) ? redirect(res, '/app') : page(res, 200, P.landing(cfg));
    if(m === 'GET' && p === '/features') return page(res, 200, P.features(cfg));
    if(m === 'GET' && p === '/pricing') return page(res, 200, P.pricing(cfg));
    if(m === 'GET' && p === '/terms') return page(res, 200, P.terms(cfg));
    if(m === 'GET' && p === '/privacy') return page(res, 200, P.privacy(cfg));
    if(m === 'GET' && p === '/signup') return page(res, 200, P.signup(cfg));
    if(m === 'GET' && p === '/login') return page(res, 200, P.login(cfg));
    if(m === 'GET' && p.startsWith('/invite/')){ const inv = (await store.getInvite(A.sha256(p.slice(8)))); return page(res, inv ? 200 : 404, inv ? P.invite(cfg, inv.email) : P.message(cfg, 'This invitation has expired or was already used. Ask for a new one.')); }
    if(m === 'POST' && p === '/api/stripe/webhook') return stripeWebhook(req, res);
    if(m === 'POST' && p === '/api/auth/signup') return signup(req, res);
    if(m === 'POST' && p === '/api/auth/login') return login(req, res);
    if(m === 'POST' && p === '/api/invite/accept') return acceptInvite(req, res);
    if(m === 'GET' && p === '/forgot') return page(res, 200, P.forgot(cfg, EM.emailReady(cfg)));
    if(m === 'POST' && p === '/api/auth/forgot') return forgot(req, res);
    if(m === 'GET' && p.startsWith('/reset/')){ const r = (await store.getReset(A.sha256(p.slice(7)))); return page(res, r ? 200 : 404, r ? P.reset(cfg) : P.message(cfg, 'This reset link has expired or was already used. Ask for a new one.')); }
    if(m === 'POST' && p === '/api/auth/reset') return resetPassword(req, res);
    if(m === 'POST' && p === '/api/auth/recover') return recover(req, res);

    // Attendance from devices and other systems: authenticated by their own key or registered serial number, not a browser session.
    if(m === 'POST' && p === '/api/attendance/punch') return devicePunch(req, res);
    if(p === '/iclock/cdata' || p === '/iclock/getrequest' || p === '/iclock/devicecmd') return adms(req, res, url);

    const s = (await sessionOf(req));
    if(!s) return p.startsWith('/api/') ? fail(res, 401, 'Please sign in.', 'auth') : redirect(res, '/login');
    if(m === 'POST' && p === '/api/auth/logout'){ (await store.deleteSession(A.sha256(s.token))); return json(res, 200, { ok:true }, { 'set-cookie':A.sessionCookie('', cfg.cookieSecure, 0) }); }
    if(m === 'GET' && p === '/api/me') return json(res, 200, (await meOf(s)));
    // someone signing in with a temporary password (such as admin/admin) must choose their own before anything else
    if(s.user.must_change_password){
      if(m === 'GET' && p === '/welcome') return page(res, 200, P.welcome(cfg, (await meOf(s))));
      if(m === 'POST' && p === '/api/auth/first-setup') return firstSetup(req, res, s);
      return p.startsWith('/api/') ? fail(res, 403, 'Choose your own password first.', 'must_change_password') : redirect(res, '/welcome');
    }
    if(m === 'POST' && p === '/api/auth/password') return changePassword(req, res, s);
    { const r = await ed().authedRoute(req, res, s, p, m); if(r !== false) return r; }
    if(m === 'GET' && p === '/billing') return page(res, 200, P.billing(cfg, (await meOf(s))));
    if(m === 'GET' && p === '/account') return page(res, 200, P.account(cfg, (await meOf(s))));
    if(m === 'POST' && (p === '/api/billing/checkout' || p === '/api/billing/portal')){
      if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can manage the subscription.');
      return json(res, 200, { url: p.endsWith('checkout') ? await B.createCheckout(cfg, s.tenant, s.user) : await B.createPortal(cfg, s.tenant) });
    }
    if(p.startsWith('/api/team')) return team(req, res, s, p, m);
    if(p === '/owner' || p.startsWith('/api/owner/')) return owner(req, res, s, p, m);

    const access = accessOf(s.tenant);   // the ERP and its data need an active subscription (your own company is always free)
    if(!access.ok) return p.startsWith('/api/') ? fail(res, 402, 'Your subscription is not active.', 'payment_required') : redirect(res, '/billing');
    if(m === 'GET' && (p === '/app' || p === '/app/')) return page(res, 200, erpPage(s));
    if(m === 'POST' && p === '/api/files'){             // an attachment, stored in the company's own database
      const b = await readJson(req, Math.ceil(cfg.maxFileBytes * 1.4) + 8192), type = String(b.type || '').toLowerCase().split(';')[0].trim(), name = String(b.name || 'file').replace(/[\\/\u0000-\u001f"]/g, '_').slice(0, 120);
      if(!FILE_TYPES.has(type)) return fail(res, 415, 'That kind of file can’t be attached — PDFs, pictures, text, CSV, Word and Excel files work.', 'unsupported_type');
      const data = Buffer.from(String(b.data || ''), 'base64');
      if(!data.length) return fail(res, 400, 'The file was empty.');
      if(data.length > cfg.maxFileBytes) return fail(res, 413, 'Files can be up to ' + Math.round(cfg.maxFileBytes / 1048576) + ' MB.', 'too_large');
      if((await store.fileUsage(s.tenant.id)).bytes + data.length > cfg.maxCompanyFileBytes) return fail(res, 507, 'Your company’s space for attachments is full.', 'quota_exceeded');
      const id = await store.addFile(s.tenant.id, { name, type, size:data.length, data, createdBy:s.user.id });
      return json(res, 200, { id, url:'/files/' + id, contentType:type, sizeBytes:data.length });
    }
    const fm = p.match(/^\/(?:api\/)?files\/(f[A-Za-z0-9_-]{8,40})$/);
    if(fm && m === 'GET' && p.startsWith('/files/')){
      const f = await store.getFile(s.tenant.id, fm[1]); if(!f) return fail(res, 404, 'Not found.');
      const inline = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(f.type);
      return send(res, 200, f.data, { 'content-type':f.type + (f.type.startsWith('text/') ? '; charset=utf-8' : ''), 'content-disposition':(inline ? 'inline' : 'attachment') + '; filename="' + f.name.replace(/[^\w.\- ]/g, '_') + '"',
        'content-security-policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'x-content-type-options':'nosniff', 'cache-control':'private, max-age=3600' });
    }
    if(fm && m === 'DELETE' && p.startsWith('/api/files/')){
      const f = await store.getFile(s.tenant.id, fm[1]); if(!f) return fail(res, 404, 'Not found.');
      if(f.created_by !== s.user.id && !s.user.is_admin) return fail(res, 403, 'Only the person who attached it, or an administrator, can remove it.');
      await store.deleteFile(s.tenant.id, fm[1]); return json(res, 200, { ok:true });
    }
    if(m === 'POST' && p === '/api/share'){             // a link a customer or supplier can open without signing in
      const b = await readJson(req), docId = String(b.docId || ''), d = /^[A-Za-z0-9_.:@-]{1,200}$/.test(docId) ? await store.getDoc(s.tenant.id, 'documents', docId) : null;
      if(!d) return fail(res, 404, 'That document was not found.');
      const role = (((await store.getDoc(s.tenant.id, 'roles', s.user.id)) || {}).role) || '';
      if(!s.user.is_admin && !['Admin','Finance','Sales','Procurement'].includes(role)) return fail(res, 403, 'Your role cannot share documents.');
      const tok = A.newToken(); await store.createShare({ tokenHash:A.sha256(tok), tenantId:s.tenant.id, kind:'doc', refId:docId, createdBy:s.user.id, days:cfg.shareDays });
      return json(res, 200, { url:cfg.publicUrl + '/s/' + tok, label:(PR.TYPES[d.type] || d.type) + ' ' + (d.number || ''), expiresAt:new Date(Date.now() + cfg.shareDays * 864e5).toISOString() });
    }
    if(p === '/api/devices' || p.startsWith('/api/devices/')){
      if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can manage attendance devices.');
      if(m === 'GET') return json(res, 200, { devices:(await store.listDevices(s.tenant.id)), punchUrl:cfg.publicUrl + '/api/attendance/punch', server:cfg.publicUrl });
      if(m === 'POST' && p === '/api/devices'){ const b = await readJson(req), name = String(b.name || '').trim().slice(0, 60) || 'Attendance device';
        if(b.kind === 'zk'){ const serial = String(b.serial || '').trim(); if(!/^[A-Za-z0-9_-]{4,40}$/.test(serial)) return fail(res, 400, 'Enter the device’s serial number (letters and digits, as shown in its menu).');
          if((await store.deviceBySerial(serial))) return fail(res, 409, 'A device with that serial number is already registered.'); (await store.addDevice(s.tenant.id, 'zk', name, null, serial)); return json(res, 200, { ok:true }); }
        const key = AT.newKey(); (await store.addDevice(s.tenant.id, 'key', name, A.sha256(key), null)); return json(res, 200, { ok:true, key }); }
      const dm = p.match(/^\/api\/devices\/([A-Za-z0-9_-]{3,40})$/);
      if(m === 'DELETE' && dm) return (await store.removeDevice(s.tenant.id, dm[1])) ? json(res, 200, { ok:true }) : fail(res, 404, 'Not found.');
      return fail(res, 404, 'Not found.');
    }
    if(m === 'GET' && p === '/api/ai/sample/limits'){ const ai = (await aiFor(s.tenant.id)); return json(res, 200, { available:!!ai, webSearch:!!(ai && (ai.provider === 'anthropic' || (ai.entries || []).some(e => e.provider === 'anthropic'))) }); }
    if(m === 'POST' && p === '/api/ai/sample'){           // the ERP's "ask Claude" — answered by the company's own AI
      const role = (((await store.getDoc(s.tenant.id, 'roles', s.user.id)) || {}).role) || '';
      if(!s.user.is_admin && !['Admin','Finance'].includes(role)) return fail(res, 403, 'Only an administrator or Finance can run AI research.', 'permission_denied');
      const ai = (await aiFor(s.tenant.id)); if(!ai) return fail(res, 400, 'Connect an AI first (Custom Addons → Your AI).', 'no_ai');
      const b = await readJson(req, 256 * 1024), input = Array.isArray(b.input) ? b.input.filter(t => t && t.role === 'user').map(t => String(t.content || '')).join('\n\n') : String(b.input || '');
      if(!input.trim() || input.length > 60000) return fail(res, 400, 'Send a question of up to 60,000 characters.');
      if(!ATASK.isKnownTask(input)){ await refuseAi('research', 'off_topic', input, s, s.tenant.id); return fail(res, 400, 'Ledgerline’s AI here only researches your country’s tax and payroll rules.', 'ai_refused'); }
      const hits = (sampleHits.get(s.tenant.id) || []).filter(t => t > Date.now() - 3600e3);
      if(hits.length >= cfg.aiSamplesPerHour) return fail(res, 429, 'That is a lot of AI research in one hour — please wait a little.', 'rate_limited');
      sampleHits.set(s.tenant.id, hits.concat([Date.now()]));
      try{ return json(res, 200, await AI.researchAi(ai, cfg, 'You are a careful research assistant inside an accounting and payroll system. Follow the instructions in the message exactly; when asked for JSON, return only JSON.', input, !!b.webSearch)); }
      catch(e){ return fail(res, 502, e.message); }
    }
    if(m === 'POST' && p === '/api/fx/refresh'){
      try{ return json(res, 200, await FX.refreshCompany(store, s.tenant.id, cfg)); }catch(e){ return fail(res, 502, 'Today’s rates could not be fetched (' + e.message + '). Enter them by hand meanwhile.'); }
    }
    if(p.startsWith('/api/db/')) return dbApi(req, res, s, p, m);
    if(m === 'GET' && p === '/api/users'){ const q = String(url.searchParams.get('q') || '').toLowerCase(); return json(res, 200, { users: (await store.listUsers(s.tenant.id)).filter(u=>!u.disabled && (!q || u.name.toLowerCase().includes(q) || u.email.includes(q))).slice(0, 20).map(u=>({ id:u.id, name:u.name })) }); }
    if(m === 'POST' && p === '/api/users/profiles'){ const { ids } = await readJson(req), mine = new Map((await store.listUsers(s.tenant.id)).map(u=>[u.id, u])); return json(res, 200, { profiles: Object.fromEntries((Array.isArray(ids) ? ids : []).slice(0, 200).map(id=>[id, { name:(mine.get(id) || {}).name || '' }])) }); }
    if(m === 'GET' && p.startsWith('/print/')) return (await printPage(res, s, url, p));
    if(p.startsWith('/api/print/')) return printApi(req, res, s, p, m);
    if(p.startsWith('/api/ai/')) return aiApi(req, res, s, p, m);
    return fail(res, 404, 'Not found.');
  }

  /* ---- accounts ---- */
  async function signup(req, res){
    if(!signupLimit.hit(ipOf(req))) return fail(res, 429, 'Too many sign-ups from here. Try again later.');
    const b = await readJson(req), email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 80), company = String(b.company || '').trim().slice(0, 80);
    if(company.length < 2) return fail(res, 400, 'Enter your company name.');
    if(b.password === undefined){      // the website's sign-up: company name and country; the administrator starts as admin / admin
      const country = String(b.country || '').toUpperCase(); if(!COUNTRIES[country]) return fail(res, 400, 'Choose your country.');
      if(email && !A.validEmail(email)) return fail(res, 400, 'Enter a valid email address, or leave it blank.');
      if(email && (await store.findUserByEmail(email))) return fail(res, 409, 'An account with that email already exists. Sign in instead.');
      const user = await store.tx(async ()=>{ const t = await store.createTenant({ name:company, trialDays:cfg.trialDays, country, ownerTenant: !!cfg.ownerEmail && !!email && email === cfg.ownerEmail && !(await store.ownerTenant()) });
        return store.createUser({ tenantId:t.id, username:'admin', email:email || null, name:'Administrator', passwordHash:A.hashPassword('admin'), isAdmin:true, mustChange:true }); });
      await store.setDoc(user.tenant_id, 'settings', 'onboarding', { country, companyName:company, at:new Date().toISOString() });   // the ERP applies the country on first open
      const t = await store.getTenant(user.tenant_id);
      return json(res, 200, { ok:true, companyCode:t.code, username:user.username, database:t.db_name, mustChange:true }, { 'set-cookie':(await newSessionCookie(user.id)) });
    }
    if(name.length < 2) return fail(res, 400, 'Enter your name.');
    if(!A.validEmail(email)) return fail(res, 400, 'Enter a valid email address.');
    const pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, pw);
    if((await store.findUserByEmail(email))) return fail(res, 409, 'An account with that email already exists. Sign in instead.');
    const user = (await store.tx(async ()=>{ const t = (await store.createTenant({ name:company, trialDays:cfg.trialDays, ownerTenant: !!cfg.ownerEmail && email === cfg.ownerEmail && !(await store.ownerTenant()) })); return (await store.createUser({ tenantId:t.id, email, name, passwordHash:A.hashPassword(b.password), isAdmin:true })); }));
    return json(res, 200, { ok:true }, { 'set-cookie':(await newSessionCookie(user.id)) });
  }
  async function findLogin(b){       // a username needs a company code (unless this server has just one company); an email does not
    const ident = String(b.login || b.email || '').trim().toLowerCase(), code = String(b.company || '').trim().toLowerCase();
    if(!ident) return { error:'Enter your username or email.' };
    if(ident.includes('@')) return { user:(await store.findUserByEmail(ident)), key:ident };
    let t = code ? (await store.getTenantByCode(code)) : null;
    if(!code && (await store.countTenants()) === 1) t = (await store.listTenants())[0];
    if(!t) return { error: code ? 'No company has that code.' : 'Enter your company code (or sign in with your email).', code:'need_company' };
    return { user:(await store.findUserByUsername(t.id, ident)), key:t.code + '/' + ident };
  }
  async function login(req, res){
    const b = await readJson(req), f = (await findLogin(b));
    if(f.error) return fail(res, 400, f.error, f.code);
    if(!loginLimit.hit(ipOf(req) + '|' + f.key)) return fail(res, 429, 'Too many attempts. Wait a few minutes and try again.');
    const u = f.user;
    if(!u || !A.verifyPassword(b.password, u.password_hash)) return fail(res, 401, 'That username and password do not match.');
    if(u.disabled) return fail(res, 403, 'This account has been switched off by your administrator.');
    if(u.must_change_password && b.password === 'admin'){          // the starting password admin / admin works only for a few days
      const t = await store.getTenant(u.tenant_id);
      if(t && !t.is_owner_tenant && Date.now() - Date.parse(t.created_at) > cfg.startingPasswordHours * 3600e3)
        return fail(res, 403, 'The starting password has expired because it was not changed within ' + Math.round(cfg.startingPasswordHours / 24) + ' days. Use a recovery code, or ask ' + cfg.productName + ' support to reset it.', 'starting_password_expired');
    }
    return json(res, 200, { ok:true, mustChange:!!u.must_change_password }, { 'set-cookie':(await newSessionCookie(u.id)) });
  }
  async function firstSetup(req, res, s){
    const b = await readJson(req), pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, pw);
    if(A.verifyPassword(b.password, s.user.password_hash)) return fail(res, 400, 'Choose a different password from the one you were given.');
    const email = String(b.email || '').trim().toLowerCase();
    if(email){ if(!A.validEmail(email)) return fail(res, 400, 'Enter a valid email address, or leave it blank.'); const other = (await store.findUserByEmail(email)); if(other && other.id !== s.user.id) return fail(res, 409, 'That email is already used by another account.'); }
    const name = String(b.name || '').trim().slice(0, 80), company = String(b.companyName || '').trim().slice(0, 80);
    (await store.setUserFields(s.user.id, { password_hash:A.hashPassword(b.password), must_change_password:0, ...(email ? { email } : {}), ...(name.length >= 2 ? { name } : {}) }));
    if(company.length >= 2 && s.user.is_admin) (await store.updateTenant(s.tenant.id, { name:company }));
    (await store.deleteUserSessions(s.user.id));
    let recoveryCodes = [];      // administrators get one-time recovery codes: a way back in without email
    if(s.user.is_admin){ recoveryCodes = Array.from({ length:8 }, newRecoveryCode); await store.setRecoveryCodes(s.user.id, recoveryCodes.map(codeHash)); }
    return json(res, 200, { ok:true, recoveryCodes }, { 'set-cookie':(await newSessionCookie(s.user.id)) });
  }
  async function forgot(req, res){
    const b = await readJson(req), f = (await findLogin(b));
    if(!loginLimit.hit('forgot|' + ipOf(req))) return fail(res, 429, 'Too many requests. Wait a few minutes.');
    const generic = { ok:true, emailReady:EM.emailReady(cfg) };      // the same answer whether or not the account exists
    if(f.error || !f.user || f.user.disabled || !f.user.email || !EM.emailReady(cfg)) return json(res, 200, generic);
    const link = (await resetLink(f.user.id, 1, null));
    await EM.sendEmail(cfg, { to:f.user.email, subject:cfg.productName + ': reset your password', text:`Hello ${f.user.name},\n\nSomeone (hopefully you) asked to reset your ${cfg.productName} password. Open this link within one hour to choose a new one:\n\n${link}\n\nIf you did not ask for this, ignore this email — your password stays the same.` });
    return json(res, 200, generic);
  }
  async function recover(req, res){          // a one-time recovery code instead of an email link
    const b = await readJson(req), f = await findLogin({ company:b.company, login:b.login });
    if(f.error) return fail(res, 400, f.error, f.code);
    if(!loginLimit.hit(ipOf(req) + '|recover|' + f.key)) return fail(res, 429, 'Too many attempts. Wait a few minutes and try again.');
    const pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, pw);
    const u = f.user;
    if(!u || u.disabled || !(await store.useRecoveryCode(u.id, codeHash(b.code)))) return fail(res, 400, 'That recovery code is not right, or it has already been used.');
    await store.setUserFields(u.id, { password_hash:A.hashPassword(b.password), must_change_password:0 }); await store.deleteUserSessions(u.id);
    return json(res, 200, { ok:true }, { 'set-cookie':(await newSessionCookie(u.id)) });
  }
  async function resetPassword(req, res){
    const b = await readJson(req), r = (await store.getReset(A.sha256(b.token || '')));
    if(!r) return fail(res, 400, 'This reset link has expired or was already used. Ask for a new one.');
    const pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, pw);
    const u = (await store.getUser(r.user_id)); if(!u || u.disabled) return fail(res, 400, 'This account cannot be reset.');
    (await store.tx(async ()=>{ (await store.useReset(r.token_hash)); (await store.setUserFields(u.id, { password_hash:A.hashPassword(b.password), must_change_password:0 })); (await store.deleteUserSessions(u.id)); }));
    return json(res, 200, { ok:true }, { 'set-cookie':(await newSessionCookie(u.id)) });
  }
  async function changePassword(req, res, s){
    const b = await readJson(req);
    if(!A.verifyPassword(b.current, s.user.password_hash)) return fail(res, 400, 'Your current password is not right.');
    const pw = A.passwordProblem(b.next); if(pw) return fail(res, 400, pw);
    (await store.setUserFields(s.user.id, { password_hash:A.hashPassword(b.next) })); (await store.deleteUserSessions(s.user.id));
    return json(res, 200, { ok:true }, { 'set-cookie':(await newSessionCookie(s.user.id)) });
  }
  async function acceptInvite(req, res){
    const b = await readJson(req), inv = (await store.getInvite(A.sha256(b.token || '')));
    if(!inv) return fail(res, 400, 'This invitation has expired or was already used.');
    const name = String(b.name || '').trim().slice(0, 80); if(name.length < 2) return fail(res, 400, 'Enter your name.');
    const pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, pw);
    if((await store.findUserByEmail(inv.email))) return fail(res, 409, 'That email already has an account. Sign in instead.');
    if((await store.countActiveUsers(inv.tenant_id)) >= cfg.maxUsersPerTenant) return fail(res, 403, 'This company has reached its user limit.');
    const u = (await store.tx(async ()=>{ (await store.acceptInvite(inv.token_hash)); return (await store.createUser({ tenantId:inv.tenant_id, email:inv.email, name, passwordHash:A.hashPassword(b.password), isAdmin:!!inv.is_admin })); }));
    return json(res, 200, { ok:true }, { 'set-cookie':(await newSessionCookie(u.id)) });
  }
  async function team(req, res, s, p, m){
    if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can manage the team.');
    if(m === 'GET' && p === '/api/team') return json(res, 200, { users:(await store.listUsers(s.tenant.id)), maxUsers:cfg.maxUsersPerTenant, companyCode:s.tenant.code, roles:AD.ROLES });
    if(m === 'POST' && p === '/api/team/users'){      // create a person directly: username + temporary password (no email needed)
      const b = await readJson(req), username = String(b.username || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 80), email = String(b.email || '').trim().toLowerCase();
      if(!/^[a-z0-9._-]{2,40}$/.test(username)) return fail(res, 400, 'Usernames use 2–40 letters, digits, dots, dashes or underscores.');
      if(name.length < 2) return fail(res, 400, 'Enter the person’s name.');
      if(email && (!A.validEmail(email) || (await store.findUserByEmail(email)))) return fail(res, 400, A.validEmail(email) ? 'That email already has an account.' : 'Enter a valid email address, or leave it blank.');
      const pw = A.passwordProblem(b.password); if(pw) return fail(res, 400, 'Use a temporary password of at least 10 characters.');
      if((await store.findUserByUsername(s.tenant.id, username))) return fail(res, 409, 'Someone in your company already has that username.');
      if((await store.countActiveUsers(s.tenant.id)) >= cfg.maxUsersPerTenant) return fail(res, 403, 'Your plan allows ' + cfg.maxUsersPerTenant + ' people.');
      if(b.role && !AD.ROLES.includes(b.role)) return fail(res, 400, 'Unknown role.');
      const u = (await store.createUser({ tenantId:s.tenant.id, username, email:email || null, name, passwordHash:A.hashPassword(b.password), isAdmin:!!b.isAdmin, mustChange:true }));
      if(b.role) (await store.setDoc(s.tenant.id, 'roles', u.id, { role:b.role }));     // their rights inside the ERP
      return json(res, 200, { ok:true, userId:u.id, username:u.username, companyCode:s.tenant.code });
    }
    if(m === 'POST' && p === '/api/team/invite'){
      const b = await readJson(req), email = String(b.email || '').trim().toLowerCase();
      if(!A.validEmail(email)) return fail(res, 400, 'Enter a valid email address.');
      if((await store.findUserByEmail(email))) return fail(res, 409, 'That email already has an account.');
      if((await store.countActiveUsers(s.tenant.id)) >= cfg.maxUsersPerTenant) return fail(res, 403, 'Your plan allows ' + cfg.maxUsersPerTenant + ' people.');
      const tok = A.newToken(); (await store.createInvite({ tokenHash:A.sha256(tok), tenantId:s.tenant.id, email, isAdmin:!!b.isAdmin, createdBy:s.user.id, days:7 }));
      return json(res, 200, { link:`${cfg.publicUrl}/invite/${tok}`, expiresInDays:7 });
    }
    const rl = p.match(/^\/api\/team\/(u_[A-Za-z0-9_-]+)\/reset-link$/);
    if(m === 'POST' && rl){ const u = (await store.getUser(rl[1])); if(!u || u.tenant_id !== s.tenant.id) return fail(res, 404, 'No such person in your company.'); return json(res, 200, { link:(await resetLink(u.id, 24, s.user.id)), expiresInHours:24 }); }
    const mm = p.match(/^\/api\/team\/(u_[A-Za-z0-9_-]+)\/(disable|enable|admin)$/);
    if(m === 'POST' && mm){
      const u = (await store.getUser(mm[1])); if(!u || u.tenant_id !== s.tenant.id) return fail(res, 404, 'No such person in your company.');
      if(u.id === s.user.id) return fail(res, 400, 'You cannot change your own access here.');
      if(mm[2] === 'admin'){ const b = await readJson(req); (await store.setUserFields(u.id, { is_admin:b.isAdmin ? 1 : 0 })); }
      else { (await store.setUserFields(u.id, { disabled:mm[2] === 'disable' ? 1 : 0 })); if(mm[2] === 'disable') (await store.deleteUserSessions(u.id)); }
      return json(res, 200, { ok:true });
    }
    return fail(res, 404, 'Not found.');
  }
  /* ---- the company's business data (what the ERP reads and writes) ---- */
  async function dbApi(req, res, s, p, m){
    const parts = p.slice(8).split('/').map(x=>{ try{ return decodeURIComponent(x); }catch(e){ return '\u0000'; } }), [c, id] = parts, tid = s.tenant.id;
    if(parts.length > 2 || !COLL_RE.test(c || '') || (id !== undefined && !ID_RE.test(id))) return fail(res, 400, 'Bad path.');
    // Salaries and settlements: HR, Finance, auditors and administrators see everything; anyone else sees only their own record and payslip lines.
    if(['employees','payrollRuns','settlements'].includes(c) && !s.user.is_admin && !['Admin','Finance','Auditor'].includes((((await store.getDoc(tid, 'roles', s.user.id)) || {}).role) || '')){
      if(m !== 'GET') return fail(res, 403, 'Only HR, Finance or an administrator can change this.', 'permission_denied');
      const me = (await store.listDocs(tid, 'employees')).find(r => r.data && r.data.userId === s.user.id), myId = me && me.id;
      const view = (cid, d) => c === 'employees' ? (cid === myId ? d : null) : c === 'settlements' ? (myId && d.employeeId === myId ? d : null)
        : (() => { const lines = (d.lines || []).filter(l => myId && l.employeeId === myId); return lines.length ? { period:d.period, status:d.status, lines } : null; })();
      if(id === undefined) return json(res, 200, { docs:(await store.listDocs(tid, c)).map(r => ({ id:r.id, data:view(r.id, r.data) })).filter(r => r.data) });
      const d = (await store.getDoc(tid, c, id)), v = d && view(id, d); return json(res, 200, v ? { exists:true, data:v } : { exists:false });
    }
    if(m === 'GET') return id === undefined ? json(res, 200, { docs:(await store.listDocs(tid, c)) }) : (d => json(res, 200, d ? { exists:true, data:d } : { exists:false }))((await store.getDoc(tid, c, id)));
    if(AI_ONLY.has(c)) return fail(res, 403, 'Add-ons are created by the AI builder only.', 'permission_denied');
    if(ADMIN_WRITE.has(c) && !s.user.is_admin) return fail(res, 403, 'Only an administrator can change this.', 'permission_denied');
    const body = await readJson(req); if(!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'Expected a document.');
    const full = async () => (await store.countDocs(tid)) >= cfg.maxDocsPerTenant;
    if(m === 'POST' && id === undefined){ if((await full())) return fail(res, 507, 'Your storage is full.', 'quota_exceeded'); return json(res, 200, { id:(await store.addDoc(tid, c, body)) }); }
    if(m === 'PUT' && id !== undefined){ if(!(await store.getDoc(tid, c, id)) && (await full())) return fail(res, 507, 'Your storage is full.', 'quota_exceeded'); (await store.setDoc(tid, c, id, body)); return json(res, 200, { ok:true }); }
    if(m === 'PATCH' && id !== undefined) return (await store.updateDoc(tid, c, id, body)) ? json(res, 200, { ok:true }) : fail(res, 404, 'Not found.', 'not_found');
    return fail(res, 405, 'Not allowed.');
  }
  /* ---- AI: settings and the add-on builder (administrators only) ---- */
  const platformReady = () => !!(cfg.platformAi.provider && cfg.platformAi.model && (cfg.platformAi.apiKey || cfg.platformAi.provider === 'compatible'));
  async function aiFor(tid){
    const st = (await store.getAiSettings(tid)), entries = [];
    if(st && !st.use_platform && st.provider) entries.push({ id:'main-' + tid, provider:st.provider, model:st.model, baseUrl:st.base_url || '', apiKey: st.key_enc ? AI.decrypt(st.key_enc, cfg.appSecret) : '' });
    for(const r of await store.db.prepare('SELECT * FROM ai_connections WHERE tenant_id=? AND enabled=1 ORDER BY created_at').all(tid))
      entries.push({ id:r.id, provider:r.provider, model:r.model, baseUrl:r.base_url || '', apiKey:r.key_enc ? AI.decrypt(r.key_enc, cfg.appSecret) : '' });
    if(entries.length === 1) return entries[0];
    if(entries.length > 1) return { provider:'pool', id:tid, entries };          // several connections: used in turn
    if(platformReady()) return { ...cfg.platformAi };
    return null;
  }
  async function aiApi(req, res, s, p, m){
    if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can build add-ons.');
    const tid = s.tenant.id;
    if(m === 'GET' && p === '/api/ai/settings'){ const st = (await store.getAiSettings(tid));
      const rows = await store.db.prepare('SELECT * FROM ai_connections WHERE tenant_id=? ORDER BY created_at').all(tid);
      return json(res, 200, { connections:rows.map(r => ({ id:r.id, provider:r.provider, model:r.model, baseUrl:r.base_url || '', label:r.label || '', hasKey:!!r.key_enc, enabled:!!r.enabled, ...AI.poolStats(r.id) })), mainStats:AI.poolStats('main-' + tid),
        usePlatform: !st || !!st.use_platform, provider:(st && st.provider) || '', model:(st && st.model) || '', baseUrl:(st && st.base_url) || '', hasKey:!!(st && st.key_enc), platformAvailable:platformReady(),
        providers:Object.fromEntries(Object.entries(AI.PROVIDERS).map(([k, v])=>[k, { label:v.label, modelHint:v.modelHint, needsUrl:!v.base }])) }); }
    if(p === '/api/ai/connections' || p.startsWith('/api/ai/connections/')){    // more AI connections, used in turn
      if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can change the AI connections.');
      if(m === 'POST' && p === '/api/ai/connections'){
        const b = await readJson(req), provider = String(b.provider || ''); if(!AI.PROVIDERS[provider]) return fail(res, 400, 'Choose an AI provider.');
        const model = String(b.model || '').trim().slice(0, 120); if(!model) return fail(res, 400, 'Enter the model name.');
        const baseUrl = String(b.baseUrl || '').trim().slice(0, 300); if(!AI.PROVIDERS[provider].base && !baseUrl) return fail(res, 400, 'Enter the address of that AI service.');
        if(baseUrl){ const bad = await AI.checkUrl(baseUrl, cfg.allowPrivateAiUrls); if(bad) return fail(res, 400, bad); }
        const key = String(b.apiKey || '').trim(); if(!key && provider !== 'compatible') return fail(res, 400, 'Enter the API key from your AI provider.');
        if((await store.db.prepare('SELECT COUNT(*) AS n FROM ai_connections WHERE tenant_id=?').get(tid)).n >= 20) return fail(res, 400, 'Up to 20 AI connections can be added.');
        const id = 'ac' + crypto.randomBytes(8).toString('hex');
        await store.db.prepare('INSERT INTO ai_connections(id,tenant_id,provider,model,base_url,key_enc,label,enabled,created_at) VALUES (?,?,?,?,?,?,?,1,?)').run(id, tid, provider, model, baseUrl || null, key ? AI.encrypt(key, cfg.appSecret) : null, String(b.label || '').trim().slice(0, 60), new Date().toISOString());
        return json(res, 200, { ok:true, id });
      }
      const cm = p.match(/^\/api\/ai\/connections\/(ac[a-f0-9]{16})$/); if(!cm) return fail(res, 404, 'Not found.');
      if(m === 'DELETE') return (await store.db.prepare('DELETE FROM ai_connections WHERE tenant_id=? AND id=?').run(tid, cm[1])).changes ? json(res, 200, { ok:true }) : fail(res, 404, 'Not found.');
      if(m === 'POST'){ const b = await readJson(req); return (await store.db.prepare('UPDATE ai_connections SET enabled=? WHERE tenant_id=? AND id=?').run(b.enabled ? 1 : 0, tid, cm[1])).changes ? json(res, 200, { ok:true }) : fail(res, 404, 'Not found.'); }
      return fail(res, 404, 'Not found.');
    }
    if(m === 'POST' && p === '/api/ai/settings'){
      const b = await readJson(req), st = (await store.getAiSettings(tid)) || {};
      if(b.usePlatform){ if(!platformReady()) return fail(res, 400, 'The included AI is not available on this server — connect your own.'); (await store.setAiSettings(tid, { ...st, use_platform:1 })); return json(res, 200, { ok:true }); }
      const provider = String(b.provider || ''); if(!AI.PROVIDERS[provider]) return fail(res, 400, 'Choose an AI provider.');
      const model = String(b.model || '').trim().slice(0, 120); if(!model) return fail(res, 400, 'Enter the model name.');
      const baseUrl = String(b.baseUrl || '').trim().slice(0, 300);
      if(!AI.PROVIDERS[provider].base && !baseUrl) return fail(res, 400, 'Enter the address of that AI service.');
      if(baseUrl){ const bad = await AI.checkUrl(baseUrl, cfg.allowPrivateAiUrls); if(bad) return fail(res, 400, bad); }
      const key = String(b.apiKey || '').trim(), sameProvider = st.provider === provider;
      if(!key && !(sameProvider && st.key_enc) && provider !== 'compatible') return fail(res, 400, 'Enter the API key from your AI provider.');
      (await store.setAiSettings(tid, { provider, model, base_url:baseUrl, key_enc: key ? AI.encrypt(key, cfg.appSecret) : (sameProvider ? st.key_enc : null), use_platform:0 }));
      return json(res, 200, { ok:true });
    }
    if(m === 'GET' && p === '/api/ai/addons'){
      const views = (await store.listDocs(tid, 'addonViews')).map(d=>d.data).filter(v=>!v.removed);
      const folders = (await store.listDocs(tid, 'addonFolders')).map(d=>d.data);
      return json(res, 200, { starters:Object.entries(ST).map(([key, sp])=>({ key, name:sp.name, description:sp.description, installed:folders.some(f=>f.starter === key && !f.removed) })),
        addons: folders.filter(f=>f.aiManaged && !f.removed).map(f=>({ folderId:f.id, name:f.name, description:f.description, version:Number(f.version), guide:f.guide, updatedAt:f.updatedAt,
        screens:views.filter(v=>v.folderId === f.id).map(v=>({ label:v.label, roles:v.roles })) })) });
    }
    if(m === 'POST' && p === '/api/ai/addons/draft'){
      const b = await readJson(req), request = String(b.request || '').trim();
      if(request.length < 5) return fail(res, 400, 'Describe what the add-on should do.');
      if(request.length > 4000) return fail(res, 400, 'Please keep the description under 4,000 characters.');
      if((await store.countDraftsSince(tid, new Date(Date.now() - 3600e3).toISOString())) >= cfg.aiDraftsPerHour) return fail(res, 429, 'That is a lot of designs in one hour — please wait a little.');
      let current = null;
      if(b.folderId){ const f = (await store.getDoc(tid, 'addonFolders', String(b.folderId))), v = f && f.aiManaged && !f.removed && (await store.latestVersion(tid, f.id)); if(!v) return fail(res, 404, 'That add-on was not found.'); current = v.spec; }
      const ai = (await aiFor(tid)); if(!ai) return fail(res, 400, 'Connect an AI first (Your AI, above).', 'no_ai');
      { const g = await aiGuard('addon', request, ai, s, tid); if(g) return fail(res, 400, g.reason || 'Ledgerline’s AI only designs Ledgerline add-ons.', 'ai_refused'); }
      let prompt = AD.buildPrompt(request, current), result = null;
      for(let attempt = 0; attempt < 2; attempt++){          // one automatic retry, telling the AI exactly what was wrong
        let text; try{ text = await AI.callAi(ai, cfg, AD.SYSTEM_PROMPT + AG.REFUSAL_RULE, prompt); }catch(e){ return fail(res, 502, e.message); }   // a service error (bad key, outage) will not fix itself: say so at once
        let raw; try{ raw = AI.extractJson(text); }catch(e){ if(attempt) return fail(res, 502, e.message); prompt += '\n\nYour previous answer could not be read (' + e.message + '). Reply with the JSON object only.'; continue; }
        if(raw && raw.refused === true){ await refuseAi('addon', 'refused', request, s, tid); return fail(res, 400, 'Ledgerline’s AI only designs Ledgerline add-ons: ' + String(raw.reason || 'that request is not something it can help with.').slice(0, 200), 'ai_refused'); }
        result = AD.validateSpec(raw);
        if(!result.errors.length) break;
        prompt = AD.buildPrompt(request, current) + '\n\nYOUR PREVIOUS ANSWER HAD THESE PROBLEMS — fix them and return the complete JSON again:\n- ' + result.errors.join('\n- ');
      }
      if(!result || result.errors.length) return json(res, 422, { error:'The AI could not produce a valid add-on. Try describing it differently.', problems:result ? result.errors : [] });
      const draftId = (await store.createDraft({ tenantId:tid, folderId:b.folderId || null, request, spec:result.spec, createdBy:s.user.id }));
      return json(res, 200, { draftId, preview:AD.describe(result.spec), changes:AD.changes(current, result.spec), warnings:result.warnings, isChange:!!current });
    }
    const sm = p.match(/^\/api\/ai\/addons\/starter\/([a-z]+)$/);
    if(m === 'POST' && sm){        // a ready-made add-on, checked like anything the AI writes
      const v = ST[sm[1]] ? AD.validateSpec(ST[sm[1]]) : null; if(!v || v.errors.length) return fail(res, 404, 'No such ready-made add-on.');
      if((await store.listDocs(tid, 'addonFolders')).some(d=>d.data.starter === sm[1] && !d.data.removed)) return fail(res, 409, 'That add-on is already installed.');
      const fid = (await store.tx(async ()=>{ const fid = (await AD.install(store, tid, v.spec, { version:1, userName:s.user.name })); (await store.updateDoc(tid, 'addonFolders', fid, { starter:sm[1] }));
        (await store.addVersion({ tenantId:tid, folderId:fid, version:1, spec:v.spec, request:'Installed the ready-made ' + v.spec.name, createdBy:s.user.id })); return fid; }));
      return json(res, 200, { ok:true, folderId:fid });
    }
    let mm = p.match(/^\/api\/ai\/addons\/drafts\/(dr_[A-Za-z0-9_-]+)\/install$/);
    if(m === 'POST' && mm){
      const d = (await store.getDraft(tid, mm[1])); if(!d || d.installed_at) return fail(res, 404, 'That design was not found or is already installed.');
      const latest = d.folder_id ? (await store.latestVersion(tid, d.folder_id)) : null, version = (latest ? latest.version : 0) + 1;
      const folderId = (await store.tx(async ()=>{ const fid = (await AD.install(store, tid, d.spec, { folderId:d.folder_id, version, userName:s.user.name })); (await store.addVersion({ tenantId:tid, folderId:fid, version, spec:d.spec, request:d.request, createdBy:s.user.id })); (await store.markDraftInstalled(d.id)); return fid; }));
      return json(res, 200, { ok:true, folderId, version });
    }
    mm = p.match(/^\/api\/ai\/addons\/([A-Za-z0-9_-]{3,80})\/(versions|restore|remove)$/);
    if(mm){
      const f = (await store.getDoc(tid, 'addonFolders', mm[1])); if(!f || !f.aiManaged || f.removed) return fail(res, 404, 'That add-on was not found.');
      if(m === 'GET' && mm[2] === 'versions') return json(res, 200, { versions:(await store.listVersions(tid, f.id)) });
      if(m === 'POST' && mm[2] === 'remove'){ (await AD.remove(store, tid, f.id)); return json(res, 200, { ok:true }); }
      if(m === 'POST' && mm[2] === 'restore'){
        const b = await readJson(req), v = (await store.getVersion(tid, f.id, Number(b.version))); if(!v) return fail(res, 404, 'That version was not found.');
        const version = (await store.latestVersion(tid, f.id)).version + 1;
        (await store.tx(async ()=>{ (await AD.install(store, tid, v.spec, { folderId:f.id, version, userName:s.user.name })); (await store.addVersion({ tenantId:tid, folderId:f.id, version, spec:v.spec, request:'Restored version ' + v.version, createdBy:s.user.id })); }));
        return json(res, 200, { ok:true, version });
      }
    }
    return fail(res, 404, 'Not found.');
  }
  /* ---- printing: filled in here, served as a page that may run no scripts but its own print call ---- */
  function sendPrint(res, title, body, autoPrint){
    const nonce = crypto.randomBytes(16).toString('base64');
    send(res, 200, PR.page(title, body, nonce, autoPrint), { 'content-type':'text/html; charset=utf-8', 'x-frame-options':'SAMEORIGIN',
      'content-security-policy':`default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` });
  }
  async function printPage(res, s, url, p){
    const tid = s.tenant.id, auto = url.searchParams.get('print') === '1', ID = '([A-Za-z0-9_.:@-]{1,200})';
    const layoutOf = async type => { const t = (await store.activeTemplate(tid, type)); return t ? t.html : PR.defaultLayout(type); };
    const out = async (title, type, ctx, html) => { let body;
      try{ body = PR.render(html || (await layoutOf(type)), ctx); }catch(e){ body = '<p class="noprint">This layout could not be used (' + PR.h(e.message) + '), so the standard one is shown.</p>' + PR.render(PR.defaultLayout(type), ctx); }
      return sendPrint(res, title, body, auto); };
    const missing = msg => page(res, 404, P.message(cfg, msg)); let mm;
    if((mm = p.match(new RegExp('^/print/doc/' + ID + '$')))){ const d = (await store.getDoc(tid, 'documents', mm[1])); return d ? (await out((PR.TYPES[d.type] || d.type) + ' ' + d.number, d.type, (await PR.docContext(store, tid, d)))) : missing('That document was not found.'); }
    if((mm = p.match(new RegExp('^/print/cheque/' + ID + '$')))){ const d = (await store.getDoc(tid, 'documents', mm[1])); return d && d.type === 'PAY' ? (await out('Cheque ' + d.number, 'cheque', (await PR.chequeContext(store, tid, d)))) : missing('Cheques are printed from a payment.'); }
    if((mm = p.match(new RegExp('^/print/statement/(ar|ap)/' + ID + '$')))) return (await out('Statement of account', 'statement', (await PR.statementContext(store, tid, mm[1], mm[2]))));
    if((mm = p.match(new RegExp('^/print/journal/' + ID + '$')))){ const je = (await store.getDoc(tid, 'journalEntries', mm[1])); return je ? (await out('Journal voucher', 'journal', (await PR.journalContext(store, tid, je)))) : missing('That journal entry was not found.'); }
    if((mm = p.match(new RegExp('^/print/payslip/' + ID + '(?:/' + ID + ')?$')))){
      const run = (await store.getDoc(tid, 'payrollRuns', mm[1])), lines = run ? (run.lines || []).filter(l=>!mm[2] || l.employeeId === mm[2]) : [];
      if(!lines.length) return missing('That payslip was not found.');
      const t = (await store.activeTemplate(tid, 'payslip')), layout = t ? t.html : PR.defaultLayout('payslip');
      const ctxs = await Promise.all(lines.map(l=>PR.payslipContext(store, tid, run, l)));
      let body; try{ body = ctxs.map(c=>'<div style="page-break-after:always">' + PR.render(layout, c) + '</div>').join(''); }
      catch(e){ body = ctxs.map(c=>'<div style="page-break-after:always">' + PR.render(PR.defaultLayout('payslip'), c) + '</div>').join(''); }
      return sendPrint(res, 'Payslips ' + run.period, body, auto);
    }
    if((mm = p.match(/^\/print\/sample\/([A-Za-z]{2,12})$/)) && PR.TYPES[mm[1]]) return (await out('Sample — ' + PR.TYPES[mm[1]], mm[1], (await PR.sampleContext(mm[1]))));
    if((mm = p.match(/^\/print\/draft\/(pd_[A-Za-z0-9_-]+)$/))){ if(!s.user.is_admin) return missing('Not found.'); const d = (await store.getPrintDraft(tid, mm[1])); return d ? (await out('Preview — ' + PR.TYPES[d.type], d.type, (await PR.sampleContext(d.type)), d.html)) : missing('That design was not found.'); }
    return missing('Not found.');
  }
  async function printApi(req, res, s, p, m){
    const tid = s.tenant.id;
    if(m === 'GET' && p === '/api/print/types') return json(res, 200, { canDesign:!!s.user.is_admin, types:await Promise.all(Object.entries(PR.TYPES).map(async ([type, label])=>{ const t = (await store.activeTemplate(tid, type)); return { type, label, custom:!!t, version:t ? t.version : 0, updatedAt:t ? t.created_at : null }; })) });
    if(!s.user.is_admin) return fail(res, 403, 'Only an administrator can change print layouts.');
    if(m === 'POST' && p === '/api/print/design'){
      const b = await readJson(req, 9*1024*1024), type = String(b.type || ''), request = String(b.request || '').trim().slice(0, 4000);
      if(!PR.TYPES[type]) return fail(res, 400, 'Choose what to print.');
      if(request.length < 5 && !b.image) return fail(res, 400, 'Describe the layout you want, or attach a picture of it.');
      let images = [];
      if(b.image){ const mt = String(b.image.mediaType || ''), data = String(b.image.data || '');
        if(!/^image\/(png|jpeg|webp|gif)$/.test(mt)) return fail(res, 400, 'The picture must be a PNG, JPEG, WebP or GIF.');
        if(!data || data.length > 8*1024*1024 || !/^[A-Za-z0-9+/=]+$/.test(data)) return fail(res, 400, 'The picture could not be read, or it is larger than about 6 MB.');
        images = [{ mediaType:mt, data }]; }
      if((await store.countPrintDraftsSince(tid, new Date(Date.now() - 3600e3).toISOString())) >= cfg.printDesignsPerHour) return fail(res, 429, 'That is a lot of designs in one hour — please wait a little.');
      const ai = (await aiFor(tid)); if(!ai) return fail(res, 400, 'Connect an AI first (Custom Addons → Your AI).', 'no_ai');
      if(request){ const g = await aiGuard('print', request, ai, s, tid); if(g) return fail(res, 400, g.reason || 'Ledgerline’s AI only designs Ledgerline print layouts.', 'ai_refused'); }
      const cur = (await store.activeTemplate(tid, type));
      const msg = 'LAYOUT FOR: ' + PR.TYPES[type] + '\n\nCURRENT LAYOUT (change it as asked; if a picture is attached, follow the picture):\n' + (cur ? cur.html : PR.defaultLayout(type)) + '\n\nREQUEST:\n' + (request || 'Reproduce the form in the picture.') + (images.length ? '\n\nA PICTURE OF THE FORM IS ATTACHED.' : '');
      let html = null, problem = '';
      for(let attempt = 0; attempt < 2 && !html; attempt++){
        let text; try{ text = await AI.callAi(ai, cfg, PR.DESIGN_PROMPT + AG.REFUSAL_RULE, msg + (problem ? '\n\nYOUR PREVIOUS ANSWER HAD A PROBLEM: ' + problem + ' Return the corrected JSON.' : ''), images); }catch(e){ return fail(res, 502, e.message); }
        try{ const raw = AI.extractJson(text), clean = PR.sanitize(raw && typeof raw.html === 'string' ? raw.html : '');
          if(raw && raw.refused === true){ await refuseAi('print', 'refused', request, s, tid); return fail(res, 400, 'Ledgerline’s AI only designs Ledgerline print layouts: ' + String(raw.reason || 'that request is not something it can help with.').slice(0, 200), 'ai_refused'); }
          if(!clean.includes('{{')) throw new Error('The layout has no placeholders, so it would print no data.');
          if(clean.length > 80000) throw new Error('The layout is far too long.');
          PR.render(clean, (await PR.sampleContext(type))); html = clean; }
        catch(e){ problem = e.message; }
      }
      if(!html) return json(res, 422, { error:'The AI could not produce a usable layout. ' + problem });
      const draftId = (await store.createPrintDraft({ tenantId:tid, type, html, request:request || '(copied from a picture)', createdBy:s.user.id }));
      return json(res, 200, { draftId, previewUrl:'/print/draft/' + draftId });
    }
    let mm = p.match(/^\/api\/print\/drafts\/(pd_[A-Za-z0-9_-]+)\/save$/);
    if(m === 'POST' && mm){ const d = (await store.getPrintDraft(tid, mm[1])); if(!d) return fail(res, 404, 'That design was not found.'); return json(res, 200, { ok:true, version:(await store.saveTemplate(tid, d.type, d.html, d.request, s.user.id)) }); }
    mm = p.match(/^\/api\/print\/([A-Za-z]{2,12})\/(versions|restore|reset)$/);
    if(mm && PR.TYPES[mm[1]]){
      if(m === 'GET' && mm[2] === 'versions') return json(res, 200, { versions:(await store.templateVersions(tid, mm[1])) });
      if(m === 'POST' && mm[2] === 'reset'){ (await store.resetTemplate(tid, mm[1])); return json(res, 200, { ok:true }); }
      if(m === 'POST' && mm[2] === 'restore'){ const b = await readJson(req), v = (await store.getTemplateVersion(tid, mm[1], Number(b.version))); if(!v) return fail(res, 404, 'That version was not found.');
        return json(res, 200, { ok:true, version:(await store.saveTemplate(tid, mm[1], v.html, 'Restored version ' + v.version, s.user.id)) }); }
    }
    return fail(res, 404, 'Not found.');
  }
  /* ---- Stripe tells us when a subscription starts, renews, fails or ends ---- */
  async function stripeWebhook(req, res){
    const raw = await readBody(req);
    if(!B.verifySignature(raw, req.headers['stripe-signature'], cfg.stripe.webhookSecret)) return fail(res, 400, 'Bad signature.');
    let event; try{ event = JSON.parse(raw); }catch(e){ return fail(res, 400, 'Bad JSON.'); }
    return json(res, 200, { received:true, result:(await B.applyEvent(store, event)) });
  }
  /* ---- you, the owner of the service ---- */
  async function owner(req, res, s, p, m){
    if(!(await isOwnerUser(s.user))) return p.startsWith('/api/') ? fail(res, 403, 'Owner only.') : page(res, 403, P.message(cfg, 'This page is only for the owner of the service.'));
    if(m === 'GET' && p === '/owner') return page(res, 200, P.owner(cfg));
    if(m === 'GET' && p === '/api/owner/ai-refusals') return json(res, 200, { refusals:await store.db.prepare('SELECT r.id, r.purpose, r.category, r.excerpt, r.created_at, t.name AS company FROM ai_refusals r LEFT JOIN tenants t ON t.id=r.tenant_id ORDER BY r.created_at DESC LIMIT 100').all() });
    if(m === 'GET' && p === '/api/owner/tenants') return json(res, 200, { freeDb:await freeDbInfo(), tenants:(await store.listTenants()).map(t=>({ id:t.id, code:t.code, name:t.name, dbName:t.db_name, country:t.country, licenceKey:cfg.mode === 'server' ? t.licence_key : null, editionUntil:t.edition_until, createdAt:t.created_at, status:t.status, trialEndsAt:t.trial_ends_at, periodEnd:t.current_period_end,
      users:t.user_count, adminEmail:t.admin_email, owner:!!t.is_owner_tenant, comped:!!t.comped, suspended:!!t.suspended, paying:!!t.stripe_subscription_id, access:accessOf(t) })) });
    if(m === 'POST' && p === '/api/owner/tenants'){       // set up a company for a customer: they start with admin / admin
      const b = await readJson(req), name = String(b.name || '').trim().slice(0, 80); if(name.length < 2) return fail(res, 400, 'Enter the company name.');
      const code = String(b.code || '').trim().toLowerCase(); if(code && (!/^[a-z0-9]{2,20}$/.test(code) || (await store.getTenantByCode(code)))) return fail(res, 400, 'That company code is not available (2–20 letters or digits).');
      const t = (await store.tx(async ()=>{ const t = (await store.createTenant({ name, trialDays:Number(b.trialDays ?? cfg.trialDays), code:code || undefined })); if(b.comped) (await store.updateTenant(t.id, { comped:1 }));
        (await store.createUser({ tenantId:t.id, username:'admin', name:'Administrator', passwordHash:A.hashPassword(cfg.initialAdminPassword), isAdmin:true, mustChange:true })); return (await store.getTenant(t.id)); }));
      return json(res, 200, { ok:true, tenantId:t.id, companyCode:t.code, username:'admin', password:cfg.initialAdminPassword, loginUrl:cfg.publicUrl + '/login' });
    }
    const ra = p.match(/^\/api\/owner\/tenants\/(t_[A-Za-z0-9_-]+)\/reset-admin$/);
    if(m === 'POST' && ra){ const t = (await store.getTenant(ra[1])), u = t && (await store.firstAdmin(t.id)); if(!u) return fail(res, 404, 'That company has no administrator.'); return json(res, 200, { link:(await resetLink(u.id, 24, s.user.id)), username:u.username, companyCode:t.code }); }
    const mm = p.match(/^\/api\/owner\/tenants\/(t_[A-Za-z0-9_-]+)$/);
    if(m === 'POST' && mm){
      const t = (await store.getTenant(mm[1])); if(!t) return fail(res, 404, 'No such company.');
      if(t.is_owner_tenant) return fail(res, 400, 'Your own company is always free and cannot be suspended.');
      const b = await readJson(req), f = {};
      if('comped' in b) f.comped = b.comped ? 1 : 0;
      if('suspended' in b) f.suspended = b.suspended ? 1 : 0;
      if(Number(b.extendTrialDays) > 0){ const base = Math.max(Date.now(), Date.parse(t.trial_ends_at || 0) || 0); f.trial_ends_at = new Date(base + Number(b.extendTrialDays)*864e5).toISOString(); if(t.status !== 'active') f.status = 'trialing'; }
      (await store.updateTenant(t.id, f)); return json(res, 200, { ok:true });
    }
    return fail(res, 404, 'Not found.');
  }
  const sampleHits = new Map();
  const deviceTenantOk = async id => { const t = (await store.getTenant(id)); return !!t && accessOf(t).ok; };
  async function sharedDoc(res, tok){
    const gone = () => page(res, 404, P.message(cfg, 'This link has expired or is no longer available. Ask the sender for a new one.'));
    const sh = /^[A-Za-z0-9_-]{20,200}$/.test(tok) ? await store.getShare(A.sha256(tok)) : null;
    if(!sh || !(await deviceTenantOk(sh.tenant_id))) return gone();
    const d = await store.getDoc(sh.tenant_id, 'documents', sh.ref_id); if(!d) return gone();
    const t = await store.activeTemplate(sh.tenant_id, d.type), ctx = await PR.docContext(store, sh.tenant_id, d);
    let body; try{ body = PR.render(t ? t.html : PR.defaultLayout(d.type), ctx); }catch(e){ body = PR.render(PR.defaultLayout(d.type), ctx); }
    await store.touchShare(sh.token_hash);
    const nonce = crypto.randomBytes(16).toString('base64');
    return send(res, 200, PR.page((PR.TYPES[d.type] || d.type) + ' ' + (d.number || ''), body, nonce, false), { 'content-type':'text/html; charset=utf-8', 'x-robots-tag':'noindex, nofollow', 'referrer-policy':'no-referrer',
      'content-security-policy':`default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
  }
  async function devicePunch(req, res){
    const auth = String(req.headers.authorization || ''), key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '', dev = key ? (await store.deviceByKey(A.sha256(key))) : null;
    if(!dev || dev.kind !== 'key') return fail(res, 401, 'Unknown or revoked device key.', 'device');
    if(!(await deviceTenantOk(dev.tenant_id))) return fail(res, 402, 'This company’s subscription is not active.', 'payment_required');
    let b; try{ b = await readJson(req, 512 * 1024); }catch(e){ return fail(res, 400, 'Send JSON like {"punches":[{"employeeNo":"E-001","time":"2026-12-16 09:02:11"}]}.'); }
    const list = Array.isArray(b.punches) ? b.punches : [b]; if(list.length > 5000) return fail(res, 413, 'Send at most 5,000 punches at a time.');
    const rejected = []; let accepted = 0;
    for(let i = 0; i < list.length; i++){ const x = list[i], r = (await AT.applyPunch(store, dev.tenant_id, x && x.employeeNo, x && x.time, dev.name)); if(r.ok) accepted++; else rejected.push({ index:i, error:r.error }); }
    (await store.touchDevice(dev.id)); return json(res, 200, { accepted, rejected });
  }
  async function adms(req, res, url){
    const sn = String(url.searchParams.get('SN') || '').trim(), dev = sn ? (await store.deviceBySerial(sn)) : null, text = (st, body) => send(res, st, body, { 'content-type':'text/plain; charset=utf-8' });
    if(!dev || dev.kind !== 'zk') return text(403, 'Unknown device');
    if(!(await deviceTenantOk(dev.tenant_id))) return text(402, 'Subscription not active');
    (await store.touchDevice(dev.id));
    if(req.method === 'GET' && url.pathname === '/iclock/cdata') return text(200, AT.admsOptions(sn));
    if(req.method === 'POST' && url.pathname === '/iclock/cdata'){
      const body = await readBody(req, 2 * 1024 * 1024); if(String(url.searchParams.get('table') || '').toUpperCase() !== 'ATTLOG') return text(200, 'OK');
      let n = 0; for(const x of AT.parseAttlog(body)) if((await AT.applyPunch(store, dev.tenant_id, x.pin, x.time, dev.name)).ok) n++; return text(200, 'OK: ' + n);
    }
    return text(200, 'OK');
  }
  let fxTimer = null;
  const fxRound = async () => { try{ const cache = new Map(); for(const id of (await store.allTenantIds())){ try{ if((await deviceTenantOk(id))) await FX.refreshCompany(store, id, cfg, cache); }catch(e){ /* the provider is unreachable: the next round tries again */ } } }catch(e){ console.log('Exchange rates: skipped this round (' + e.message + ') — Ledgerline tries again later.'); } };
  if(cfg.fxAuto){ setTimeout(fxRound, 30000).unref(); fxTimer = setInterval(fxRound, 6 * 3600 * 1000); fxTimer.unref(); }
  await ed().start();
  return { server, store, fxRound, editions:ed(), close:()=>new Promise(ok=>{ ed().stop(); if(fxTimer) clearInterval(fxTimer); server.close(async ()=>{ (await store.close()); ok(); }); }) };
}
module.exports = { createApp };
