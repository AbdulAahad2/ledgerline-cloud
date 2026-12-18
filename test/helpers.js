const pg = require('pg');
'use strict';
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const loadConfig = require('../lib/config'), { createApp } = require('../lib/app');
const listen = srv => new Promise(ok=>srv.listen(0, '127.0.0.1', ()=>ok(srv.address().port)));
// a stand-in AI provider (OpenAI-compatible and Anthropic formats); tests queue the answers it gives
async function mockAi(){
  const m = { queue:[], requests:[], judged:[], judge:null };
  m.server = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ const body = JSON.parse(b || '{}'); m.requests.push({ url:req.url, headers:req.headers, body });
    if(JSON.stringify(body).includes('gatekeeper for Ledgerline')){ m.requests.pop(); m.judged.push(body); res.writeHead(200, { 'content-type':'application/json' }); const jt = m.judge || '{"allow":true,"category":"ledgerline","reason":""}'; return res.end(JSON.stringify(req.url.endsWith('/v1/messages') ? { content:[{ type:'text', text:jt }] } : { choices:[{ message:{ content:jt } }] })); }
    const text = m.queue.length ? m.queue.shift() : '{}';
    if(text && typeof text === 'object'){ res.writeHead(200, { 'content-type':'application/json' }); return res.end(JSON.stringify(text)); }   // a whole response (e.g. with citations)
    for(const [code, st] of [['__429', 429], ['__500', 500], ['__400', 400]]) if(text === code){ res.writeHead(st, { 'content-type':'application/json' }); return res.end('{"error":{"message":"stand-in error ' + st + '"}}'); }
    if(text === '__401') { res.writeHead(401, { 'content-type':'application/json' }); return res.end('{"error":{"message":"bad key"}}'); }
    res.writeHead(200, { 'content-type':'application/json' });
    res.end(JSON.stringify(req.url.endsWith('/v1/messages') ? { content:[{ type:'text', text }] } : { choices:[{ message:{ content:text } }] })); }); });
  m.url = 'http://127.0.0.1:' + await listen(m.server); return m;
}
// a stand-in for Stripe's API
async function mockStripe(){
  const m = { requests:[] };
  m.server = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ m.requests.push({ url:req.url, auth:req.headers.authorization, form:Object.fromEntries(new URLSearchParams(b)) });
    res.writeHead(200, { 'content-type':'application/json' });
    res.end(JSON.stringify(req.url === '/v1/checkout/sessions' ? { id:'cs_1', url:'https://checkout.stripe.test/cs_1' } : { url:'https://billing.stripe.test/portal_1' })); }); });
  m.url = 'http://127.0.0.1:' + await listen(m.server); return m;
}
async function startApp(extraEnv = {}){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llc-'));
  // a throwaway PostgreSQL platform database for this run; every company database it creates shares its prefix and is dropped at the end
  const wantSqlite = process.env.TEST_DB_BACKEND === 'sqlite' || extraEnv.DATABASE_URL === '';   // the desktop edition's SQLite files
  const server = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres', tag = 'llt_' + crypto.randomBytes(4).toString('hex');
  let dbUrl = '';
  let createdPg = false;
  if(!wantSqlite){ createdPg = true; const admin = new pg.Client({ connectionString:server }); await admin.connect(); await admin.query('CREATE DATABASE ' + tag); await admin.end(); const u = new URL(server); u.pathname = '/' + tag; dbUrl = u.toString(); }
  const cfg = loadConfig({ DATABASE_URL:dbUrl, DB_PREFIX:tag + '_', DATA_DIR:dir, APP_SECRET:'test-secret-'.repeat(4), OWNER_EMAIL:'owner@example.com', TRIAL_DAYS:'14', ALLOW_PRIVATE_AI_URLS:'1',
    STRIPE_SECRET_KEY:'sk_test_123', STRIPE_PRICE_ID:'price_monthly', STRIPE_WEBHOOK_SECRET:'whsec_test', SIGNUPS_PER_HOUR:'1000', BOOTSTRAP_ADMIN:'0', ...extraEnv });
  const app = await createApp(cfg), port = await listen(app.server);
  cfg.publicUrl = 'http://127.0.0.1:' + port;
  const dropAll = async()=>{ const c = new pg.Client({ connectionString:server }); await c.connect();
    const dbs = (await c.query("SELECT datname FROM pg_database WHERE datname = $1 OR datname LIKE $2", [tag, tag + '\\_%'])).rows.map(r=>r.datname);
    for(const d of dbs) await c.query('DROP DATABASE IF EXISTS "' + d + '" WITH (FORCE)'); await c.end(); return dbs; };
  const sqlite = !cfg.databaseUrl;
  const dbExists = async name => { if(sqlite) return fs.existsSync(path.join(dir, 'companies', name + '.db')); const c = new pg.Client({ connectionString:server }); await c.connect(); const n = (await c.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rows.length; await c.end(); return n > 0; };
  return { app, cfg, base:cfg.publicUrl, dir, tag, server, sqlite, dbExists, stop: async()=>{ await app.close(); if(createdPg) await dropAll(); fs.rmSync(dir, { recursive:true, force:true }); } };
}
function client(base){
  let cookie = '';
  return { get cookie(){ return cookie; },
    async req(method, p, body, headers = {}){
      const r = await fetch(base + p, { method, redirect:'manual', headers:{ ...(body !== undefined ? { 'content-type':'application/json' } : {}), ...(method !== 'GET' ? { 'x-ledgerline':'1' } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
      const sc = r.headers.get('set-cookie'); if(sc){ const mm = sc.match(/ll_session=([^;]*)/); if(mm) cookie = mm[1] ? 'll_session=' + mm[1] : ''; }
      const text = await r.text(); let json = null; try{ json = JSON.parse(text); }catch(e){}
      return { status:r.status, json, text, headers:r.headers };
    } };
}
const stripeSig = (payload, secret, t = Math.floor(Date.now()/1000)) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
async function signup(base, company, email, name = 'Admin Person'){ const c = client(base); const r = await c.req('POST', '/api/auth/signup', { company, name, email, password:'correct horse battery' }); if(r.status !== 200) throw new Error('signup failed: ' + r.text); return c; }
const VEHICLES = { name:'Vehicle Maintenance', description:'Track delivery vehicles and their services.',
  guide:{ purpose:'Keeps a record of every delivery vehicle and each service it has had.', howto:'Open Vehicles, add each vehicle, then record services with their date, cost and notes.' },
  models:[ { key:'vehicle', label:'Vehicle', labelPlural:'Vehicles', fields:[ { name:'plate', label:'Plate number', type:'text' }, { name:'kind', label:'Type', type:'select', options:['Truck','Van'] }, { name:'dealer', label:'Bought from', type:'reference', ref:'suppliers' } ] },
           { key:'service', label:'Service', labelPlural:'Services', fields:[ { name:'vehicle', label:'Vehicle', type:'reference', ref:'model:vehicle' }, { name:'date', label:'Date', type:'date' }, { name:'cost', label:'Cost', type:'number' } ] } ],
  screens:[ { model:'vehicle', label:'Vehicles', roles:['Warehouse'] }, { model:'service', label:'Vehicle Services', roles:['Warehouse','Finance'] } ] };
module.exports = { startApp, client, mockAi, mockStripe, stripeSig, signup, VEHICLES };
