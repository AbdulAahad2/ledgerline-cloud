'use strict';
// Storage on PostgreSQL (DATABASE_URL set: Render, hosting) or SQLite files (the desktop edition). One platform database (companies, users, sessions, billing, AI settings, add-on history, print layouts,
// devices) and ONE SEPARATE DATABASE PER COMPANY for its business data, named after the company (e.g. ll_karachi_traders),
// created on the same PostgreSQL server — so one customer's books never sit beside another's.
const crypto = require('node:crypto'), { AsyncLocalStorage } = require('node:async_hooks'), fs = require('node:fs'), path = require('node:path'), { SqliteDb } = require('./sqlite');
let pg = null; const loadPg = () => { if(!pg){ pg = require('pg'); pg.types.setTypeParser(20, v => parseInt(v, 10)); } return pg; };   // only when PostgreSQL is used; COUNT(*) as a number
const newId = p => p + crypto.randomBytes(12).toString('base64url');
const now = () => new Date().toISOString();
const toPg = sql => { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); };   // the SQL below is written with ? placeholders
const quoteIdent = n => '"' + String(n).replace(/"/g, '""') + '"';

// The same small interface the code used before — prepare(sql).get/all/run — but asynchronous. Inside tx(), every query
// runs on that transaction's connection (AsyncLocalStorage), so a sign-up either happens completely or not at all.
class Db {
  constructor(pool){ this.pool = pool; this.als = new AsyncLocalStorage(); }
  q(sql, args){ return (this.als.getStore() || this.pool).query(toPg(sql), args || []); }
  prepare(sql){ return { get:async (...a) => (await this.q(sql, a)).rows[0], all:async (...a) => (await this.q(sql, a)).rows, run:async (...a) => ({ changes:(await this.q(sql, a)).rowCount }) }; }
  async exec(sql){ await (this.als.getStore() || this.pool).query(sql); }
  async tx(fn){
    if(this.als.getStore()) return fn();
    const c = await this.pool.connect();
    try{ await c.query('BEGIN'); const r = await this.als.run(c, fn); await c.query('COMMIT'); return r; }
    catch(e){ try{ await c.query('ROLLBACK'); }catch(_){} throw e; }
    finally{ c.release(); }
  }
}
const PLATFORM_SQL = `
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL,
    trial_ends_at TEXT, current_period_end TEXT, stripe_customer_id TEXT, stripe_subscription_id TEXT,
    is_owner_tenant INTEGER NOT NULL DEFAULT 0, comped INTEGER NOT NULL DEFAULT 0, suspended INTEGER NOT NULL DEFAULT 0, db_name TEXT UNIQUE, country TEXT, licence_key TEXT UNIQUE, edition_until TEXT);
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), username TEXT NOT NULL, email TEXT UNIQUE, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, must_change_password INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    recovery_codes TEXT, UNIQUE(tenant_id, username));
  CREATE TABLE IF NOT EXISTS password_resets(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, used_at TEXT, created_by TEXT);
  CREATE TABLE IF NOT EXISTS print_templates(tenant_id TEXT NOT NULL, type TEXT NOT NULL, version INTEGER NOT NULL, html TEXT NOT NULL, request TEXT, created_by TEXT, created_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(tenant_id, type, version));
  CREATE TABLE IF NOT EXISTS print_drafts(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, type TEXT NOT NULL, html TEXT NOT NULL, request TEXT, created_by TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS invites(token_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), email TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
    created_by TEXT, expires_at TEXT NOT NULL, accepted_at TEXT);
  CREATE TABLE IF NOT EXISTS ai_settings(tenant_id TEXT PRIMARY KEY REFERENCES tenants(id), provider TEXT, model TEXT, base_url TEXT, key_enc TEXT,
    use_platform INTEGER NOT NULL DEFAULT 1, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS addon_drafts(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, folder_id TEXT, request TEXT NOT NULL, spec_json TEXT NOT NULL,
    created_by TEXT, created_at TEXT NOT NULL, installed_at TEXT);
  CREATE TABLE IF NOT EXISTS addon_versions(tenant_id TEXT NOT NULL, folder_id TEXT NOT NULL, version INTEGER NOT NULL, spec_json TEXT NOT NULL, request TEXT,
    created_by TEXT, created_at TEXT NOT NULL, PRIMARY KEY(tenant_id, folder_id, version));
  CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), kind TEXT NOT NULL, name TEXT NOT NULL, key_hash TEXT UNIQUE, serial TEXT UNIQUE, created_at TEXT NOT NULL, last_seen TEXT);
  CREATE TABLE IF NOT EXISTS stripe_events(id TEXT PRIMARY KEY, type TEXT, processed_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS shares(token_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), kind TEXT NOT NULL, ref_id TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, last_viewed TEXT);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS licences(key TEXT PRIMARY KEY, customer TEXT NOT NULL, email TEXT, phone TEXT, paid_until TEXT, created_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, max_machines INTEGER NOT NULL DEFAULT 2, notes TEXT);
  CREATE TABLE IF NOT EXISTS licence_machines(key TEXT NOT NULL, machine TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, PRIMARY KEY(key, machine));
  CREATE TABLE IF NOT EXISTS licence_payments(id TEXT PRIMARY KEY, key TEXT NOT NULL, days INTEGER NOT NULL, amount TEXT, note TEXT, created_at TEXT NOT NULL, paid_until TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_connections(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), provider TEXT NOT NULL, model TEXT NOT NULL, base_url TEXT, key_enc TEXT, label TEXT, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_refusals(id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, purpose TEXT, category TEXT, excerpt TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS otps(id TEXT PRIMARY KEY, purpose TEXT NOT NULL, user_id TEXT, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, name TEXT, company TEXT, country TEXT, email TEXT, phone TEXT, message TEXT, created_at TEXT NOT NULL, emailed INTEGER NOT NULL DEFAULT 0, handled INTEGER NOT NULL DEFAULT 0);`;
const PG_MIGRATIONS = 'ALTER TABLE tenants ADD COLUMN IF NOT EXISTS licence_key TEXT; ALTER TABLE tenants ADD COLUMN IF NOT EXISTS edition_until TEXT; ALTER TABLE tenants ADD COLUMN IF NOT EXISTS db_name TEXT; ALTER TABLE tenants ADD COLUMN IF NOT EXISTS country TEXT; ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_codes TEXT;';
const DOCS_SQL = 'CREATE TABLE IF NOT EXISTS docs(collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(collection, id)); '
  + 'CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, data BYTEA NOT NULL, created_at TEXT NOT NULL, created_by TEXT)';   // attachments live in the company's own database too

class Store {
  constructor(cfg){
    this.cfg = cfg; this.prefix = cfg.dbPrefix || 'll_'; this.kind = cfg.databaseUrl ? 'pg' : 'sqlite';
    if(this.kind === 'pg'){ this.pool = this.makePool(null, cfg.platformPoolMax || 5); this.db = new Db(this.pool); }
    else { fs.mkdirSync(path.join(cfg.dataDir, 'companies'), { recursive:true }); this.db = new SqliteDb(path.join(cfg.dataDir, 'ledgerline.db')); this.pool = this.db; }
    this.tenantPools = new Map(); this.ready = new Set(); this.dbNames = new Map();
  }
  makePool(database, max){
    const u = new URL(this.cfg.databaseUrl); if(database) u.pathname = '/' + database;
    const p = new (loadPg().Pool)({ connectionString:u.toString(), max, idleTimeoutMillis:15000, ssl:this.cfg.databaseSsl ? { rejectUnauthorized:false } : undefined });
    p.on('error', () => {});                       // an idle connection dropped by the server is simply replaced next time
    return p;
  }
  async init(){
    await this.db.exec(PLATFORM_SQL); if(this.kind === 'pg') await this.db.exec(PG_MIGRATIONS);
    else for(const c of ['licence_key TEXT', 'edition_until TEXT']){ try{ await this.db.exec('ALTER TABLE tenants ADD COLUMN ' + c); }catch(e){ /* already there */ } }
    await this.db.prepare('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING').run('created_at', now());
    return this;
  }
  async metaGet(key){ const r = await this.db.prepare('SELECT value FROM meta WHERE key=?').get(key); return r ? r.value : null; }
  async close(){ for(const p of this.tenantPools.values()) await Promise.resolve(p.end()).catch(()=>{}); this.tenantPools.clear(); await Promise.resolve(this.pool.end()).catch(()=>{}); }
  tx(fn){ return this.db.tx(fn); }

  /* ---- attendance devices and systems: a device key (stored only as a hash) or a registered serial number ---- */
  async addDevice(tenantId, kind, name, keyHash, serial){ const id = newId('dv'); await this.db.prepare('INSERT INTO devices(id,tenant_id,kind,name,key_hash,serial,created_at) VALUES (?,?,?,?,?,?,?)').run(id, tenantId, kind, name, keyHash || null, serial || null, now()); return id; }
  listDevices(tenantId){ return this.db.prepare('SELECT id, kind, name, serial, created_at, last_seen FROM devices WHERE tenant_id=? ORDER BY created_at').all(tenantId); }
  async deviceByKey(keyHash){ return (await this.db.prepare('SELECT * FROM devices WHERE key_hash=?').get(keyHash)) || null; }
  async deviceBySerial(serial){ return (await this.db.prepare('SELECT * FROM devices WHERE serial=?').get(serial)) || null; }
  async removeDevice(tenantId, id){ return (await this.db.prepare('DELETE FROM devices WHERE tenant_id=? AND id=?').run(tenantId, id)).changes > 0; }
  async touchDevice(id){ await this.db.prepare('UPDATE devices SET last_seen=? WHERE id=?').run(now(), id); }
  async allTenantIds(){ return (await this.db.prepare('SELECT id FROM tenants').all()).map(r=>r.id); }

  /* ---- companies: each gets its own database, named after it ---- */
  dbNameFor(name){ const slug = String(name || 'company').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'company'; return (this.prefix + slug).slice(0, 55).replace(/_+$/, ''); }
  companyFile(name){ return path.join(this.cfg.dataDir, 'companies', name + '.db'); }
  async databaseExists(name){ return this.kind === 'pg' ? !!(await this.pool.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rows[0] : fs.existsSync(this.companyFile(name)); }
  async createCompanyDatabase(name){
    const base = this.dbNameFor(name); let n = base, i = 1;
    while(await this.databaseExists(n) || await this.db.prepare('SELECT 1 FROM tenants WHERE db_name=?').get(n)) n = base + '_' + (++i);
    let p;
    if(this.kind === 'pg'){ await this.pool.query('CREATE DATABASE ' + quoteIdent(n)); p = this.makePool(n, this.cfg.tenantPoolMax || 2); }   // never inside a transaction — PostgreSQL does not allow it
    else p = new SqliteDb(this.companyFile(n));                                                                                              // the desktop edition: one file per company
    await (p.exec ? p.exec(DOCS_SQL) : p.query(DOCS_SQL)); this.tenantPools.set(n, p); this.ready.add(n);
    return n;
  }
  async createTenant({ name, trialDays, ownerTenant, code, country }){
    const id = newId('t_'), trialEnd = new Date(Date.now() + Math.max(0, trialDays) * 864e5).toISOString();
    const base = (code || String(name).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12)) || 'company';
    let c = base, i = 1; while(await this.getTenantByCode(c)) c = base + (++i);
    const dbName = await this.createCompanyDatabase(name);
    await this.db.prepare('INSERT INTO tenants(id,code,name,created_at,status,trial_ends_at,is_owner_tenant,db_name,country,licence_key) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, c, name, now(), 'trialing', trialEnd, ownerTenant ? 1 : 0, dbName, country || null, require('./license').newLicenceKey());
    this.dbNames.set(id, dbName);
    return this.getTenant(id);
  }
  async getTenantByCode(code){ return (await this.db.prepare('SELECT * FROM tenants WHERE code=?').get(String(code || '').toLowerCase().trim())) || null; }
  async countTenants(){ return (await this.db.prepare('SELECT COUNT(*) AS n FROM tenants').get()).n; }
  async ownerTenant(){ return (await this.db.prepare('SELECT * FROM tenants WHERE is_owner_tenant=1 ORDER BY created_at LIMIT 1').get()) || null; }
  async getTenant(id){ return (await this.db.prepare('SELECT * FROM tenants WHERE id=?').get(id)) || null; }
  async findTenantByCustomer(cust){ return cust ? ((await this.db.prepare('SELECT * FROM tenants WHERE stripe_customer_id=?').get(cust)) || null) : null; }
  async updateTenant(id, fields){
    const allowed = ['name','status','trial_ends_at','current_period_end','stripe_customer_id','stripe_subscription_id','is_owner_tenant','comped','suspended','country','edition_until'];
    const keys = Object.keys(fields).filter(k=>allowed.includes(k)); if(!keys.length) return;
    await this.db.prepare(`UPDATE tenants SET ${keys.map(k=>k+'=?').join(', ')} WHERE id=?`).run(...keys.map(k=>fields[k]), id);
  }
  listTenants(){
    return this.db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM users u WHERE u.tenant_id=t.id AND u.disabled=0) AS user_count,
      (SELECT email FROM users u WHERE u.tenant_id=t.id AND u.is_admin=1 ORDER BY created_at LIMIT 1) AS admin_email FROM tenants t ORDER BY t.created_at DESC`).all();
  }
  /* ---- people ---- */
  async createUser({ tenantId, username, email, name, passwordHash, isAdmin, mustChange }){
    const id = newId('u_'), em = email ? String(email).toLowerCase() : null;
    const un = String(username || (em ? em.split('@')[0] : 'user')).toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'user';
    let u = un, i = 1; while(await this.findUserByUsername(tenantId, u)) u = un + (++i);
    await this.db.prepare('INSERT INTO users(id,tenant_id,username,email,name,password_hash,is_admin,must_change_password,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, tenantId, u, em, name, passwordHash, isAdmin ? 1 : 0, mustChange ? 1 : 0, now());
    return this.getUser(id);
  }
  async findUserByUsername(tenantId, username){ return (await this.db.prepare('SELECT * FROM users WHERE tenant_id=? AND username=?').get(tenantId, String(username || '').toLowerCase().trim())) || null; }
  async firstAdmin(tenantId){ return (await this.db.prepare('SELECT * FROM users WHERE tenant_id=? AND is_admin=1 AND disabled=0 ORDER BY created_at LIMIT 1').get(tenantId)) || null; }
  async createReset({ tokenHash, userId, hours, createdBy }){ await this.db.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at,created_by) VALUES (?,?,?,?)').run(tokenHash, userId, new Date(Date.now()+hours*3600e3).toISOString(), createdBy || null); }
  async getReset(tokenHash){ const r = await this.db.prepare('SELECT * FROM password_resets WHERE token_hash=?').get(tokenHash); return (r && !r.used_at && Date.parse(r.expires_at) > Date.now()) ? r : null; }
  async useReset(tokenHash){ await this.db.prepare('UPDATE password_resets SET used_at=? WHERE token_hash=?').run(now(), tokenHash); }
  // one-time recovery codes: reset a password without email. Only their hashes are kept; each works once.
  async setRecoveryCodes(userId, hashes){ await this.db.prepare('UPDATE users SET recovery_codes=? WHERE id=?').run(JSON.stringify(hashes), userId); }
  async useRecoveryCode(userId, hash){
    return this.tx(async()=>{ const u = await this.db.prepare('SELECT recovery_codes FROM users WHERE id=?' + (this.kind === 'pg' ? ' FOR UPDATE' : '')).get(userId); const list = u && u.recovery_codes ? JSON.parse(u.recovery_codes) : [];
      if(!list.includes(hash)) return false; await this.setRecoveryCodes(userId, list.filter(h=>h!==hash)); return true; });
  }
  /* ---- print layouts: kept on the server, never sent to the browser as code ---- */
  async activeTemplate(tenantId, type){ return (await this.db.prepare('SELECT * FROM print_templates WHERE tenant_id=? AND type=? AND active=1 ORDER BY version DESC LIMIT 1').get(tenantId, type)) || null; }
  saveTemplate(tenantId, type, html, request, createdBy){
    return this.tx(async()=>{
      const v = ((await this.db.prepare('SELECT MAX(version) AS v FROM print_templates WHERE tenant_id=? AND type=?').get(tenantId, type)).v || 0) + 1;
      await this.db.prepare('UPDATE print_templates SET active=0 WHERE tenant_id=? AND type=?').run(tenantId, type);
      await this.db.prepare('INSERT INTO print_templates(tenant_id,type,version,html,request,created_by,created_at,active) VALUES (?,?,?,?,?,?,?,1)').run(tenantId, type, v, html, request || null, createdBy || null, now());
      return v; });
  }
  async resetTemplate(tenantId, type){ await this.db.prepare('UPDATE print_templates SET active=0 WHERE tenant_id=? AND type=?').run(tenantId, type); }
  templateVersions(tenantId, type){ return this.db.prepare('SELECT version, request, created_at, active FROM print_templates WHERE tenant_id=? AND type=? ORDER BY version DESC').all(tenantId, type); }
  async getTemplateVersion(tenantId, type, version){ return (await this.db.prepare('SELECT * FROM print_templates WHERE tenant_id=? AND type=? AND version=?').get(tenantId, type, version)) || null; }
  async createPrintDraft(d){ const id = newId('pd_'); await this.db.prepare('INSERT INTO print_drafts(id,tenant_id,type,html,request,created_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, d.tenantId, d.type, d.html, d.request || null, d.createdBy || null, now()); return id; }
  async getPrintDraft(tenantId, id){ return (await this.db.prepare('SELECT * FROM print_drafts WHERE id=? AND tenant_id=?').get(id, tenantId)) || null; }
  async countPrintDraftsSince(tenantId, sinceIso){ return (await this.db.prepare('SELECT COUNT(*) AS n FROM print_drafts WHERE tenant_id=? AND created_at>?').get(tenantId, sinceIso)).n; }
  async getUser(id){ return (await this.db.prepare('SELECT * FROM users WHERE id=?').get(id)) || null; }
  async findUserByEmail(email){ return (await this.db.prepare('SELECT * FROM users WHERE email=?').get(String(email).toLowerCase())) || null; }
  listUsers(tenantId){ return this.db.prepare('SELECT id,username,email,name,is_admin,disabled,must_change_password,created_at FROM users WHERE tenant_id=? ORDER BY created_at').all(tenantId); }
  async countActiveUsers(tenantId){ return (await this.db.prepare('SELECT COUNT(*) AS n FROM users WHERE tenant_id=? AND disabled=0').get(tenantId)).n; }
  async setUserFields(id, fields){ const allowed = ['name','password_hash','is_admin','disabled','must_change_password','email']; const keys = Object.keys(fields).filter(k=>allowed.includes(k)); if(keys.length) await this.db.prepare(`UPDATE users SET ${keys.map(k=>k+'=?').join(', ')} WHERE id=?`).run(...keys.map(k=>fields[k]), id); }
  /* ---- sessions and invitations ---- */
  async createSession(userId, tokenHash, days){ await this.db.prepare('INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)').run(tokenHash, userId, now(), new Date(Date.now()+days*864e5).toISOString()); }
  async getSession(tokenHash){ const s = await this.db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(tokenHash); if(!s) return null; if(Date.parse(s.expires_at) < Date.now()){ await this.deleteSession(tokenHash); return null; } return s; }
  async deleteSession(tokenHash){ await this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash); }
  async deleteUserSessions(userId){ await this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId); }
  async createInvite({ tokenHash, tenantId, email, isAdmin, createdBy, days }){ await this.db.prepare('INSERT INTO invites(token_hash,tenant_id,email,is_admin,created_by,expires_at) VALUES (?,?,?,?,?,?)').run(tokenHash, tenantId, email, isAdmin ? 1 : 0, createdBy, new Date(Date.now()+days*864e5).toISOString()); }
  async getInvite(tokenHash){ const i = await this.db.prepare('SELECT * FROM invites WHERE token_hash=?').get(tokenHash); return (i && !i.accepted_at && Date.parse(i.expires_at) > Date.now()) ? i : null; }
  async acceptInvite(tokenHash){ await this.db.prepare('UPDATE invites SET accepted_at=? WHERE token_hash=?').run(now(), tokenHash); }
  /* ---- AI settings and add-on history ---- */
  async getAiSettings(tenantId){ return (await this.db.prepare('SELECT * FROM ai_settings WHERE tenant_id=?').get(tenantId)) || null; }
  async setAiSettings(tenantId, s){
    await this.db.prepare(`INSERT INTO ai_settings(tenant_id,provider,model,base_url,key_enc,use_platform,updated_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(tenant_id) DO UPDATE SET provider=excluded.provider, model=excluded.model, base_url=excluded.base_url, key_enc=excluded.key_enc, use_platform=excluded.use_platform, updated_at=excluded.updated_at`)
      .run(tenantId, s.provider||null, s.model||null, s.base_url||null, s.key_enc||null, s.use_platform ? 1 : 0, now());
  }
  async createDraft(d){ const id = newId('dr_'); await this.db.prepare('INSERT INTO addon_drafts(id,tenant_id,folder_id,request,spec_json,created_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, d.tenantId, d.folderId||null, d.request, JSON.stringify(d.spec), d.createdBy, now()); return id; }
  async getDraft(tenantId, id){ const d = await this.db.prepare('SELECT * FROM addon_drafts WHERE id=? AND tenant_id=?').get(id, tenantId); return d ? { ...d, spec:JSON.parse(d.spec_json) } : null; }
  async markDraftInstalled(id){ await this.db.prepare('UPDATE addon_drafts SET installed_at=? WHERE id=?').run(now(), id); }
  async addVersion(v){ await this.db.prepare('INSERT INTO addon_versions(tenant_id,folder_id,version,spec_json,request,created_by,created_at) VALUES (?,?,?,?,?,?,?)').run(v.tenantId, v.folderId, v.version, JSON.stringify(v.spec), v.request||null, v.createdBy||null, now()); }
  async latestVersion(tenantId, folderId){ const r = await this.db.prepare('SELECT * FROM addon_versions WHERE tenant_id=? AND folder_id=? ORDER BY version DESC LIMIT 1').get(tenantId, folderId); return r ? { ...r, spec:JSON.parse(r.spec_json) } : null; }
  async getVersion(tenantId, folderId, version){ const r = await this.db.prepare('SELECT * FROM addon_versions WHERE tenant_id=? AND folder_id=? AND version=?').get(tenantId, folderId, version); return r ? { ...r, spec:JSON.parse(r.spec_json) } : null; }
  listVersions(tenantId, folderId){ return this.db.prepare('SELECT version, request, created_at FROM addon_versions WHERE tenant_id=? AND folder_id=? ORDER BY version DESC').all(tenantId, folderId); }
  async countDraftsSince(tenantId, sinceIso){ return (await this.db.prepare('SELECT COUNT(*) AS n FROM addon_drafts WHERE tenant_id=? AND created_at>?').get(tenantId, sinceIso)).n; }
  /* ---- Stripe events: each one is applied once ---- */
  async hasStripeEvent(id){ return !!(await this.db.prepare('SELECT 1 FROM stripe_events WHERE id=?').get(id)); }
  async markStripeEvent(id, type){ await this.db.prepare('INSERT INTO stripe_events(id,type,processed_at) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(id, type, now()); }

  /* ---- a company's own business data: a simple document store in its own database ---- */
  async tenantPool(tenantId){
    if(!/^t_[A-Za-z0-9_-]{8,40}$/.test(tenantId)) throw new Error('bad tenant id');
    let name = this.dbNames.get(tenantId);
    if(!name){ const t = await this.getTenant(tenantId); if(!t || !t.db_name) throw new Error('unknown company'); name = t.db_name; this.dbNames.set(tenantId, name); }
    let p = this.tenantPools.get(name); if(!p){ p = this.kind === 'pg' ? this.makePool(name, this.cfg.tenantPoolMax || 2) : new SqliteDb(this.companyFile(name)); this.tenantPools.set(name, p); }
    if(!this.ready.has(name)){ await (p.exec ? p.exec(DOCS_SQL) : p.query(DOCS_SQL)); this.ready.add(name); }
    return p;
  }
  async listDocs(t, c){ return (await (await this.tenantPool(t)).query('SELECT id, data FROM docs WHERE collection=$1 ORDER BY id', [c])).rows.map(r=>({ id:r.id, data:JSON.parse(r.data) })); }
  async getDoc(t, c, id){ const r = (await (await this.tenantPool(t)).query('SELECT data FROM docs WHERE collection=$1 AND id=$2', [c, id])).rows[0]; return r ? JSON.parse(r.data) : null; }
  async setDoc(t, c, id, data){ await (await this.tenantPool(t)).query('INSERT INTO docs(collection,id,data,updated_at) VALUES ($1,$2,$3,$4) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at', [c, id, JSON.stringify(data), now()]); }
  async updateDoc(t, c, id, patch){ const cur = await this.getDoc(t, c, id); if(!cur) return false; await this.setDoc(t, c, id, { ...cur, ...patch }); return true; }
  async addDoc(t, c, data){ const id = newId('d'); await this.setDoc(t, c, id, data); return id; }
  // attachments: kept in the company's own database, never mixed with another company's
  async addFile(t, f){ const id = newId('f'); await (await this.tenantPool(t)).query('INSERT INTO files(id,name,type,size,data,created_at,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, f.name, f.type, f.size, f.data, now(), f.createdBy || null]); return id; }
  async getFile(t, id){ const r = (await (await this.tenantPool(t)).query('SELECT * FROM files WHERE id=$1', [id])).rows[0] || null; if(r && !Buffer.isBuffer(r.data)) r.data = Buffer.from(r.data); return r; }
  async deleteFile(t, id){ return (await (await this.tenantPool(t)).query('DELETE FROM files WHERE id=$1', [id])).rowCount > 0; }
  async fileUsage(t){ const r = (await (await this.tenantPool(t)).query('SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files')).rows[0]; return { count:Number(r.n), bytes:Number(r.bytes) }; }
  // share links: only a hash of the token is kept; a link shows one document until it expires
  async createShare({ tokenHash, tenantId, kind, refId, createdBy, days }){ await this.db.prepare('INSERT INTO shares(token_hash,tenant_id,kind,ref_id,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?,?)').run(tokenHash, tenantId, kind, refId, createdBy || null, now(), new Date(Date.now() + days*864e5).toISOString()); }
  async getShare(tokenHash){ const r = await this.db.prepare('SELECT * FROM shares WHERE token_hash=?').get(tokenHash); return (r && Date.parse(r.expires_at) > Date.now()) ? r : null; }
  async touchShare(tokenHash){ await this.db.prepare('UPDATE shares SET views=views+1, last_viewed=? WHERE token_hash=?').run(now(), tokenHash); }
  async countDocs(t){ return (await (await this.tenantPool(t)).query('SELECT COUNT(*) AS n FROM docs')).rows[0].n; }
}
module.exports = { Store, newId };
