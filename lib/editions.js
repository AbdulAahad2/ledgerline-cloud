'use strict';
// The three ways Ledgerline runs:
//   website — on Render: the public website, the "Get Ledgerline" request form (emailed to the owner), the licence service, and the owner's licence console;
//   desktop — the .exe on a customer's computer: one company, SQLite files, Community until an Enterprise licence is active;
//   hosted  — the multi-company online service (unchanged).
const L = require('./license'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
exports.create = h => {
  const { cfg, store, A, EM, P, json, fail, page, redirect, readJson, ipOf, newSessionCookie, isOwnerUser, sessionOf } = h;
  const checkLimit = new A.RateLimiter(60, 60 * 60e3), requestLimit = new A.RateLimiter(20, 60 * 60e3);
  const machine = L.machineId(), today = () => new Date().toISOString().slice(0, 10);
  let cached = { edition:cfg.mode === 'desktop' ? 'community' : 'enterprise' }, timer = null, locked = null;
  const otpSendLimit = new A.RateLimiter(20, 10 * 60e3);   // every change needs its own code, so allow a busy session — but not a flood
  /* ---- server mode: a company's edition comes from the Enterprise date the owner records ---- */
  const serverEdition = t => !t ? { edition:'community' } : t.edition_until ? { ...L.leaseStatus({ key:t.licence_key, customer:t.name, paidUntil:t.edition_until }), key:t.licence_key } : { edition:'community', key:t.licence_key };
  /* ---- one-time codes for the owner: 6 digits, emailed, single use, valid for a couple of minutes, five tries ---- */
  const mask = e => String(e || '').replace(/^(.)(.*)(@.*)$/, (m, a, b, c) => a + '*'.repeat(Math.min(6, b.length)) + c);
  async function sendOtp(purpose, userId, email){
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'), id = 'ot' + crypto.randomBytes(8).toString('hex'), now = Date.now();
    await store.db.prepare('UPDATE otps SET used_at=? WHERE purpose=? AND COALESCE(user_id,\'\')=? AND used_at IS NULL').run(new Date(now).toISOString(), purpose, userId || '');   // only the newest code counts
    await store.db.prepare('INSERT INTO otps(id,purpose,user_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?,?)').run(id, purpose, userId || null, A.sha256(id + ':' + code), new Date(now + cfg.otpMinutes * 60e3).toISOString(), new Date(now).toISOString());
    const to = email || cfg.ownerEmail, text = `Your Ledgerline code is ${code}.\n\nIt works once, for ${cfg.otpMinutes} minutes. If you did not ask for it, someone may be trying to change Ledgerline — change your password.`;
    if(to && await EM.sendEmail(cfg, { to, subject:'Your Ledgerline code: ' + code, text })) return { sentTo:mask(to), minutes:cfg.otpMinutes };
    console.log('\n  ==================================================\n   YOUR LEDGERLINE CODE:   ' + code + '\n   Type it in your browser within ' + cfg.otpMinutes + ' minutes. It works once.\n  ==================================================\n  (Ledgerline code (' + purpose + '): ' + code + ' — to get codes by email instead, set RESEND_API_KEY, EMAIL_FROM and OWNER_EMAIL in server.env.)\n');
    return { sentTo:'the black Ledgerline window on this computer — the one start-server.bat opened (email is not set up yet)', minutes:cfg.otpMinutes };
  }
  async function checkOtp(purpose, userId, code){
    const c = String(code || '').replace(/\D/g, ''); if(c.length !== 6) return false;
    const o = await store.db.prepare('SELECT * FROM otps WHERE purpose=? AND COALESCE(user_id,\'\')=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1').get(purpose, userId || '');
    if(!o || Date.parse(o.expires_at) < Date.now() || o.attempts >= 5) return false;
    await store.db.prepare('UPDATE otps SET attempts=attempts+1 WHERE id=?').run(o.id);
    const a = Buffer.from(A.sha256(o.id + ':' + c)), b = Buffer.from(o.code_hash);
    if(a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    await store.db.prepare('UPDATE otps SET used_at=? WHERE id=?').run(new Date().toISOString(), o.id); return true;
  }
  /* ---- the seal: a fingerprint of the program files; if they change, Ledgerline locks until the owner confirms with a code ---- */
  function codeDigest(){
    const root = path.join(__dirname, '..'), files = [];
    const walk = d => { for(const f of fs.readdirSync(path.join(root, d), { withFileTypes:true })){ const rel = d + '/' + f.name; if(f.isDirectory()) walk(rel); else files.push(rel); } };
    ['lib', 'public'].forEach(d => { try{ walk(d); }catch(e){} }); ['server.js', 'package.json'].forEach(f => { if(fs.existsSync(path.join(root, f))) files.push(f); });
    const h = crypto.createHash('sha256');
    files.filter(f => !/build-info\.json$/.test(f)).sort().forEach(f => { h.update(f + '\0'); h.update(fs.readFileSync(path.join(root, f))); h.update('\0'); });
    return h.digest('hex');
  }
  async function checkSeal(){
    if(cfg.mode !== 'server') return null;
    const now = codeDigest(), sealed = await store.metaGet('code_seal');
    if(!sealed){ await setMeta('code_seal', now); locked = null; return null; }           // the first start is trusted
    locked = sealed === now ? null : { digest:now, since:new Date().toISOString() };
    if(locked) console.log('\n  Ledgerline’s program files have changed since they were last confirmed. It is locked until the owner confirms, at ' + cfg.publicUrl + '/unlock\n');
    return locked;
  }
  /* ---- website: the signing key (env, or created once and kept in the database) ---- */
  async function keys(){
    if(cfg.licensePrivateKey) return { privateKey:cfg.licensePrivateKey, publicKey:cfg.licensePublicKey || L.publicFromPrivate(cfg.licensePrivateKey), source:'env' };
    let priv = await store.metaGet('licence_private_key'), pub = await store.metaGet('licence_public_key');
    if(!priv){ const k = L.generateKeyPair(); priv = k.privateKey; pub = k.publicKey;
      await store.db.prepare('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING').run('licence_private_key', priv);
      await store.db.prepare('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING').run('licence_public_key', pub);
      priv = await store.metaGet('licence_private_key'); pub = await store.metaGet('licence_public_key'); }
    return { privateKey:priv, publicKey:pub, source:'database' };
  }
  const getLicence = async k => (await store.db.prepare('SELECT * FROM licences WHERE key=?').get(L.normKey(k))) || null;
  async function leaseFor(lic, mach, kind){ return L.signLease({ v:1, key:lic.key, customer:lic.customer, paidUntil:lic.paid_until || '1970-01-01', issuedAt:new Date().toISOString(), machine:mach || null, kind }, (await keys()).privateKey); }
  /* ---- desktop: the licence kept on this computer ---- */
  const setMeta = (k, v) => store.db.prepare('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v == null ? '' : String(v));
  async function computeStatus(){
    if(cfg.mode !== 'desktop') return (cached = { edition:'enterprise' });
    const code = await store.metaGet('licence_lease'), key = await store.metaGet('licence_key'), lease = code ? L.verifyLease(code, cfg.licensePublicKey) : null;
    const hw = Number(await store.metaGet('clock_high_water')) || 0, now = Date.now();
    if(now > hw) await setMeta('clock_high_water', now);
    let st = (lease && (!lease.machine || lease.machine === machine) && (!key || lease.key === key)) ? L.leaseStatus(lease, now) : { edition:'community' };
    if(hw && now < hw - 36 * 3600e3) st = { ...st, edition:'community', clockProblem:true };       // the computer's clock was turned back
    st.key = key || st.key || ''; st.lastCheck = await store.metaGet('licence_checked_at'); st.lastError = await store.metaGet('licence_last_error'); st.machine = machine; st.server = !!cfg.licenseServer;
    return (cached = st);
  }
  async function activate(key){
    const k = L.normKey(key); if(!k) return { ok:false, status:400, error:'That does not look like a licence key (LLE-XXXX-XXXX-XXXX-XXXX).' };
    if(!cfg.licenseServer) return { ok:false, status:400, error:'This copy has no licence service set — use an offline code.' };
    let code; try{ code = await L.fetchLease(cfg.licenseServer, k, machine, cfg.version); }
    catch(e){ await setMeta('licence_last_error', e.message); return { ok:false, status:e.status && e.status < 500 ? e.status : 502, error:e.status ? e.message : 'The licence service could not be reached. Check the internet connection, or ask for an offline code.' }; }
    const lease = L.verifyLease(code, cfg.licensePublicKey);
    if(!lease || lease.key !== k || (lease.machine && lease.machine !== machine)) return { ok:false, status:400, error:'The licence service sent an answer this copy cannot trust.' };
    await setMeta('licence_key', k); await setMeta('licence_lease', code); await setMeta('licence_checked_at', new Date().toISOString()); await setMeta('licence_last_error', '');
    return { ok:true, status:200, licence:await computeStatus() };
  }
  async function offline(code){
    const lease = L.verifyLease(code, cfg.licensePublicKey);
    if(!lease) return { ok:false, status:400, error:'That offline code is not valid — check it was copied completely.' };
    if(lease.machine && lease.machine !== machine) return { ok:false, status:400, error:'That code was made for another computer.' };
    await setMeta('licence_key', lease.key); await setMeta('licence_lease', String(code).replace(/\s+/g, '')); await setMeta('licence_checked_at', new Date().toISOString()); await setMeta('licence_last_error', '');
    return { ok:true, status:200, licence:await computeStatus() };
  }
  async function refresh(){ const key = await store.metaGet('licence_key'); if(key && cfg.licenseServer) await activate(key); return computeStatus(); }
  const isAdmin = s => !!(s && s.user && s.user.is_admin);
  return {
    info: t => cfg.mode === 'server' ? serverEdition(t) : cached,
    recheckSeal: checkSeal, isLocked: () => !!locked,
    async start(){ await computeStatus(); await checkSeal();
      if(cfg.mode === 'website' && (!cfg.ownerEmail || !EM.emailReady(cfg))) console.log('WARNING: requests from the website cannot be emailed — set ' + (cfg.ownerEmail ? '' : 'OWNER_EMAIL, ') + (EM.emailReady(cfg) ? '' : 'RESEND_API_KEY and EMAIL_FROM') + '. Until then each request is written to this log.'); if(cfg.mode === 'desktop' && cfg.licenseServer){ timer = setInterval(()=>{ refresh().catch(()=>{}); }, 6 * 3600e3); timer.unref(); setTimeout(()=>{ refresh().catch(()=>{}); }, 15000).unref(); } },
    stop(){ if(timer) clearInterval(timer); },
    computeStatus,
    // routes that need no sign-in
    async publicRoute(req, res, p, m){
      if(cfg.mode === 'website' && cfg.appUrl && m === 'GET' && (p === '/login' || p === '/forgot' || p === '/app' || p.startsWith('/app/'))) return redirect(res, cfg.appUrl + (p.startsWith('/app') ? '/app' : p));   // Sign in → your laptop
      if(cfg.mode === 'server'){
        if(locked){                                    // nothing works until the owner confirms the change
          if(m === 'GET' && p === '/unlock') return page(res, 200, P.unlock(cfg));
          if(m === 'POST' && p === '/api/unlock/send'){ if(!otpSendLimit.hit('unlock')) return fail(res, 429, 'Too many codes in ten minutes. Wait a little.'); return json(res, 200, await sendOtp('unlock', null)); }
          if(m === 'POST' && p === '/api/unlock/verify'){ const b = await readJson(req); if(!(await checkOtp('unlock', null, b.code))) return fail(res, 400, 'That code is not right, or it has expired. Ask for a new one.');
            await setMeta('code_seal', locked.digest); locked = null; return json(res, 200, { ok:true }); }
          return p.startsWith('/api/') ? fail(res, 503, 'Ledgerline is locked until the owner confirms a change.', 'locked') : redirect(res, '/unlock');
        }
        if(m === 'GET' && p === '/unlock') return redirect(res, '/login');
        if(m === 'GET' && p === '/') return redirect(res, (await sessionOf(req)) ? '/app' : '/login');
        if(m === 'GET' && ['/signup','/features','/pricing','/terms','/privacy'].includes(p)) return redirect(res, '/login');
        if(m === 'POST' && p === '/api/auth/signup') return fail(res, 404, 'Not available — ask for Ledgerline on our website.');
      }
      if(cfg.mode === 'desktop'){
        const fresh = (await store.countTenants()) === 0;
        if(m === 'GET' && p === '/') return fresh ? page(res, 200, P.setup(cfg)) : redirect(res, (await sessionOf(req)) ? '/app' : '/login');
        if(m === 'GET' && ['/signup','/features','/pricing','/terms','/privacy','/billing'].includes(p)) return redirect(res, '/');
        if(m === 'POST' && p === '/api/auth/signup') return fail(res, 404, 'Not available.');
        if(m === 'POST' && p === '/api/setup'){       // the first start: the company's name and country; the administrator is admin / admin
          if(!fresh) return fail(res, 409, 'Ledgerline is already set up on this computer.');
          const b = await readJson(req), company = String(b.company || '').trim().slice(0, 80), country = String(b.country || '').toUpperCase(), { COUNTRIES } = require('./countries');
          if(company.length < 2) return fail(res, 400, 'Enter your company’s name.'); if(!COUNTRIES[country]) return fail(res, 400, 'Choose your country.');
          const user = await store.tx(async ()=>{ const t = await store.createTenant({ name:company, trialDays:0, ownerTenant:true, code:'main', country });
            await store.updateTenant(t.id, { comped:1, status:'active' });
            return store.createUser({ tenantId:t.id, username:'admin', name:'Administrator', passwordHash:A.hashPassword('admin'), isAdmin:true, mustChange:true }); });
          await store.setDoc(user.tenant_id, 'settings', 'onboarding', { country, companyName:company, at:new Date().toISOString() });
          return json(res, 200, { ok:true, username:'admin' }, { 'set-cookie':await newSessionCookie(user.id) });
        }
      }
      if(cfg.mode === 'website'){
        if(m === 'GET' && p === '/signup') return page(res, 200, P.request(cfg));
        if(m === 'POST' && p === '/api/auth/signup') return fail(res, 404, 'Not available.');
        if(m === 'POST' && p === '/api/request'){     // "Get Ledgerline": kept, and emailed to the owner
          if(!requestLimit.hit(ipOf(req))) return fail(res, 429, 'Too many requests from here. Try again later.');
          const b = await readJson(req), f = k => String(b[k] || '').replace(/[\u0000-\u001f]/g, ' ').trim();
          const r = { name:f('name').slice(0, 80), company:f('company').slice(0, 80), country:f('country').slice(0, 60), email:f('email').toLowerCase().slice(0, 120), phone:f('phone').slice(0, 40), message:f('message').slice(0, 2000) };
          if(r.name.length < 2 || r.company.length < 2) return fail(res, 400, 'Enter your name and your company’s name.');
          if(!A.validEmail(r.email) && r.phone.replace(/\D/g, '').length < 7) return fail(res, 400, 'Enter an email address or a phone number so we can reach you.');
          const id = 'rq' + crypto.randomBytes(8).toString('hex');
          await store.db.prepare('INSERT INTO requests(id,name,company,country,email,phone,message,created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, r.name, r.company, r.country, r.email, r.phone, r.message, new Date().toISOString());
          const emailed = cfg.ownerEmail ? await EM.sendEmail(cfg, { to:cfg.ownerEmail, subject:'Ledgerline request — ' + r.company,
            text:`${r.name} from ${r.company}${r.country ? ' (' + r.country + ')' : ''} would like Ledgerline.\n\nEmail: ${r.email || '—'}\nPhone: ${r.phone || '—'}\n\n${r.message || '(no message)'}` }) : false;
          if(emailed){ await store.db.prepare('UPDATE requests SET emailed=1 WHERE id=?').run(id); console.log('Get Ledgerline: request from ' + r.company + ' — emailed to ' + EM.mask(cfg.ownerEmail) + '.'); }
          else console.log('Get Ledgerline: request from ' + r.company + ' — NOT emailed (' + (cfg.ownerEmail ? EM.state.lastError || 'unknown reason' : 'OWNER_EMAIL is not set') + '). So it is not lost: ' +
            [r.name, r.email || 'no email', r.phone || 'no phone', r.country || 'no country'].join(' · ') + (r.message ? ' — “' + r.message + '”' : ''));
          return json(res, 200, { ok:true });
        }
        if(m === 'POST' && p === '/api/licence/check'){  // asked by a customer's desktop copy
          if(!checkLimit.hit(ipOf(req))) return fail(res, 429, 'Too many checks. Try again later.');
          const b = await readJson(req), lic = await getLicence(b.key), mach = /^[a-f0-9]{8,64}$/.test(String(b.machine || '')) ? String(b.machine) : null;
          if(!lic) return fail(res, 404, 'This licence key was not found. Check it was typed correctly.');
          if(lic.revoked) return fail(res, 403, 'This licence has been withdrawn. Please contact the seller.');
          if(mach){ const seen = await store.db.prepare('SELECT machine FROM licence_machines WHERE key=?').all(lic.key);
            if(!seen.some(x => x.machine === mach) && seen.length >= lic.max_machines) return fail(res, 409, 'This key is already used on ' + seen.length + ' computer' + (seen.length === 1 ? '' : 's') + '. Ask the seller to move it to this one.');
            const now = new Date().toISOString(); await store.db.prepare('INSERT INTO licence_machines(key,machine,first_seen,last_seen) VALUES (?,?,?,?) ON CONFLICT(key,machine) DO UPDATE SET last_seen=excluded.last_seen').run(lic.key, mach, now, now); }
          return json(res, 200, { lease:await leaseFor(lic, mach, 'online') });
        }
      }
      return false;
    },
    // routes for people who are signed in
    async authedRoute(req, res, s, p, m){
      if(cfg.mode === 'server'){
        if(m === 'GET' && p === '/licence') return page(res, 200, P.licence(cfg, serverEdition(s.tenant), isAdmin(s)));
        if(m === 'GET' && p === '/api/licence') return json(res, 200, serverEdition(s.tenant));
        if(m !== 'GET' && p.startsWith('/api/owner/')){        // every change by the owner needs a fresh code from the owner's email
          if(!(await isOwnerUser(s.user))) return fail(res, 403, 'Only the owner can do this.');
          if(p === '/api/owner/otp/send'){ if(!otpSendLimit.hit(s.user.id)) return fail(res, 429, 'Too many codes in ten minutes. Wait a little.'); return json(res, 200, await sendOtp('owner', s.user.id, cfg.ownerEmail || s.user.email)); }
          if(!(await checkOtp('owner', s.user.id, req.headers['x-otp']))) return fail(res, 401, 'Enter the code sent to your email — it works once, for ' + cfg.otpMinutes + ' minutes.', 'otp_required');
          const em = p.match(/^\/api\/owner\/companies\/(t_[A-Za-z0-9_-]{8,40})\/enterprise$/);
          if(em){ const t = await store.getTenant(em[1]); if(!t) return fail(res, 404, 'Not found.');
            const b = await readJson(req), days = Math.max(0, Math.min(3660, Number(b.days) || 0)), today = new Date().toISOString().slice(0, 10);
            if(!days){ await store.updateTenant(t.id, { edition_until:null }); return json(res, 200, { ok:true, message:t.name + ' is back on Community. Their data is kept.' }); }
            const from = t.edition_until && t.edition_until >= today ? Date.parse(t.edition_until + 'T00:00:00Z') : Date.parse(today + 'T00:00:00Z'), until = new Date(from + days * 864e5).toISOString().slice(0, 10);
            await store.updateTenant(t.id, { edition_until:until });
            await store.db.prepare('INSERT INTO licence_payments(id,key,days,amount,note,created_at,paid_until) VALUES (?,?,?,?,?,?,?)').run('pm' + crypto.randomBytes(8).toString('hex'), t.licence_key || t.id, days, String(b.amount || ''), t.name, new Date().toISOString(), until);
            return json(res, 200, { ok:true, key:t.licence_key, paidUntil:until, message:t.name + ' has Enterprise until ' + until + ' (key ' + t.licence_key + ').' }); }
          return false;                                      // the code was right: the owner console carries on as usual
        }
      }
      if(cfg.mode === 'desktop'){
        if(m === 'GET' && p === '/licence') return page(res, 200, P.licence(cfg, await computeStatus(), isAdmin(s)));
        if(p.startsWith('/api/licence')){
          if(m === 'GET' && p === '/api/licence') return json(res, 200, await computeStatus());
          if(!isAdmin(s)) return fail(res, 403, 'Only an administrator can change the licence.');
          const b = m === 'POST' ? await readJson(req) : {};
          const r = p === '/api/licence/activate' ? await activate(b.key) : p === '/api/licence/offline' ? await offline(b.code) : p === '/api/licence/refresh' ? { ok:true, status:200, licence:await refresh() } : { ok:false, status:404, error:'Not found.' };
          return r.ok ? json(res, 200, r.licence) : fail(res, r.status, r.error);
        }
        if(p === '/owner' || p.startsWith('/api/owner/')) return redirect(res, '/app');
      }
      if(cfg.mode === 'website'){
        if(m === 'GET' && (p === '/app' || p === '/app/')) return redirect(res, '/owner');
        if(p === '/owner' || p.startsWith('/api/owner/')){
          if(!(await isOwnerUser(s.user))) return fail(res, 403, 'Only the owner can open this.');
          if(m === 'GET' && p === '/owner') return page(res, 200, P.licences(cfg));
          if(m === 'GET' && p === '/api/owner/licences'){
            const list = await store.db.prepare('SELECT l.*, (SELECT COUNT(*) FROM licence_machines x WHERE x.key=l.key) AS machines FROM licences l ORDER BY l.created_at DESC').all();
            const k = await keys(), made = await store.metaGet('created_at'), freeDays = cfg.renderFreeDb && made ? Math.max(0, 30 - Math.floor((Date.now() - Date.parse(made)) / 864e5)) : null;
            return json(res, 200, { licences:list.map(l => ({ ...l, active:!l.revoked && !!l.paid_until && l.paid_until >= today() })), publicKey:k.publicKey, keySource:k.source, freeDbDaysLeft:freeDays, server:cfg.publicUrl });
          }
          if(m === 'GET' && p === '/api/owner/requests') return json(res, 200, { requests:await store.db.prepare('SELECT * FROM requests ORDER BY created_at DESC LIMIT 500').all() });
          const b = m === 'POST' ? await readJson(req) : {};
          if(m === 'POST' && p === '/api/owner/licences'){
            const customer = String(b.customer || '').trim().slice(0, 100); if(customer.length < 2) return fail(res, 400, 'Enter the customer’s name.');
            const key = L.newLicenceKey(), days = Math.max(0, Math.min(3660, Number(b.days) || 0)), until = days ? new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) : null;
            await store.db.prepare('INSERT INTO licences(key,customer,email,phone,paid_until,created_at,max_machines,notes) VALUES (?,?,?,?,?,?,?,?)').run(key, customer, String(b.email || '').slice(0, 120), String(b.phone || '').slice(0, 40), until, new Date().toISOString(), Math.max(1, Math.min(50, Number(b.maxMachines) || cfg.maxMachines)), String(b.notes || '').slice(0, 500));
            if(days) await store.db.prepare('INSERT INTO licence_payments(id,key,days,amount,note,created_at,paid_until) VALUES (?,?,?,?,?,?,?)').run('pm' + crypto.randomBytes(8).toString('hex'), key, days, String(b.amount || ''), 'first payment', new Date().toISOString(), until);
            return json(res, 200, { key, paidUntil:until });
          }
          const lm = p.match(/^\/api\/owner\/licences\/(LLE-[A-Z0-9-]{19})\/(payment|offline-code|revoke|restore|reset-machines)$/);
          if(m === 'POST' && lm){
            const lic = await getLicence(lm[1]); if(!lic) return fail(res, 404, 'Not found.');
            if(lm[2] === 'payment'){       // the same key, paid for longer: from today or from the current end, whichever is later
              const days = Math.max(1, Math.min(3660, Number(b.days) || cfg.licenceDays)), from = lic.paid_until && lic.paid_until >= today() ? Date.parse(lic.paid_until + 'T00:00:00Z') : Date.parse(today() + 'T00:00:00Z');
              const until = new Date(from + days * 864e5).toISOString().slice(0, 10);
              await store.db.prepare('UPDATE licences SET paid_until=?, revoked=0 WHERE key=?').run(until, lic.key);
              await store.db.prepare('INSERT INTO licence_payments(id,key,days,amount,note,created_at,paid_until) VALUES (?,?,?,?,?,?,?)').run('pm' + crypto.randomBytes(8).toString('hex'), lic.key, days, String(b.amount || ''), String(b.note || '').slice(0, 200), new Date().toISOString(), until);
              return json(res, 200, { key:lic.key, paidUntil:until });
            }
            if(lm[2] === 'offline-code'){ const mach = /^[a-f0-9]{8,64}$/.test(String(b.machine || '')) ? String(b.machine) : null; return json(res, 200, { code:await leaseFor(lic, mach, 'offline'), paidUntil:lic.paid_until }); }
            if(lm[2] === 'revoke'){ await store.db.prepare('UPDATE licences SET revoked=1 WHERE key=?').run(lic.key); return json(res, 200, { ok:true }); }
            if(lm[2] === 'restore'){ await store.db.prepare('UPDATE licences SET revoked=0 WHERE key=?').run(lic.key); return json(res, 200, { ok:true }); }
            await store.db.prepare('DELETE FROM licence_machines WHERE key=?').run(lic.key); return json(res, 200, { ok:true });
          }
          const rm = p.match(/^\/api\/owner\/requests\/(rq[a-f0-9]{16})\/handled$/);
          if(m === 'POST' && rm){ await store.db.prepare('UPDATE requests SET handled=1 WHERE id=?').run(rm[1]); return json(res, 200, { ok:true }); }
          return fail(res, 404, 'Not found.');
        }
      }
      return false;
    }
  };
};
