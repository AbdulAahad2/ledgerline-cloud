'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { startApp, client } = require('./helpers'), L = require('../lib/license');
let site, desk, mail, mailbox = [], owner, deskAdmin, publicKey;
before(async()=>{
  mail = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ mailbox.push(JSON.parse(b || '{}')); res.writeHead(200, { 'content-type':'application/json' }); res.end('{}'); }); });
  await new Promise(ok=>mail.listen(0, '127.0.0.1', ok));
  site = await startApp({ LL_MODE:'website', BOOTSTRAP_ADMIN:'1', OWNER_EMAIL:'tachi@ledgerline.test', RESEND_API_KEY:'re_test', EMAIL_FROM:'site@ledgerline.test', EMAIL_API_BASE:'http://127.0.0.1:' + mail.address().port });
  owner = client(site.base);
  assert.equal((await owner.req('POST', '/api/auth/login', { company:'main', login:'admin', password:'admin' })).status, 200);
  assert.equal((await owner.req('POST', '/api/auth/first-setup', { password:'tachi owner pass 1' })).status, 200);
  publicKey = (await owner.req('GET', '/api/owner/licences')).json.publicKey;
  desk = await startApp({ LL_MODE:'desktop', DATABASE_URL:'', BOOTSTRAP_ADMIN:'0', LICENSE_SERVER:site.base, LICENSE_PUBLIC_KEY:publicKey });
});
after(async()=>{ await desk.stop(); await site.stop(); mail.close(); });

test('the website: “Get Ledgerline” keeps the request and emails it to the owner', async()=>{
  const c = client(site.base), page = await c.req('GET', '/signup');
  assert.ok(page.text.includes('Get Ledgerline') && page.text.includes('name="company"'), 'the website’s sign-up is now a request form');
  assert.ok((await c.req('GET', '/')).text.includes('Get Ledgerline'), 'and the home page asks people to get Ledgerline');
  assert.ok((await c.req('GET', '/pricing')).text.includes('Community') && (await c.req('GET', '/pricing')).text.includes('Enterprise'), 'pricing shows Community and Enterprise');
  assert.equal((await c.req('POST', '/api/auth/signup', { company:'Sneaky Ltd', country:'PK' })).status, 404, 'companies cannot sign themselves up on the website');
  assert.equal((await c.req('POST', '/api/request', { name:'Ali', company:'Lahore Looms', country:'Pakistan', email:'ali@lahorelooms.pk', phone:'+92 300 1234567', message:'We have 40 staff' })).status, 200);
  const sent = mailbox.find(x=>/Lahore Looms/.test(x.subject));
  assert.ok(sent && sent.to[0] === 'tachi@ledgerline.test' && /ali@lahorelooms\.pk/.test(sent.text) && /\+92 300 1234567/.test(sent.text), 'the owner gets an email with the contact details');
  const reqs = (await owner.req('GET', '/api/owner/requests')).json.requests;
  assert.ok(reqs.some(r=>r.company === 'Lahore Looms' && r.emailed === 1), 'and it is kept in the owner console');
  assert.equal((await c.req('POST', '/api/request', { name:'X', company:'Y' })).status, 400, 'a request needs a name, a company and a way to reach them');
  assert.equal((await owner.req('GET', '/app')).status, 302, 'the website runs no ERP — the owner goes to the licence console');
});

test('the desktop copy: the first start asks for the company and country, then admin / admin', async()=>{
  const c = client(desk.base);
  assert.ok((await c.req('GET', '/')).text.includes('Set up my company'), 'the first start shows the setup page');
  const r = await c.req('POST', '/api/setup', { company:'Karachi Traders', country:'PK' });
  assert.equal(r.status, 200); assert.ok(await desk.dbExists(desk.tag + '_karachi_traders'), 'the company’s own database file, named after it');
  assert.equal((await client(desk.base).req('POST', '/api/setup', { company:'Another', country:'PK' })).status, 409, 'setup happens once');
  assert.ok(!(await client(desk.base).req('GET', '/login')).text.includes('Company code'), 'one company, so no company code to type');
  assert.equal((await c.req('POST', '/api/auth/first-setup', { password:'karachi desk pass' })).status, 200);
  deskAdmin = c;
  const app = (await c.req('GET', '/app')).text;
  assert.match(app, /"edition":\{"edition":"community"/, 'it starts as Community'); assert.match(app, /"licenceUrl":"\/licence"/);
});

test('Enterprise: the owner’s key unlocks it; when it ends it hides; a payment brings it back with the same key', async()=>{
  const k = (await owner.req('POST', '/api/owner/licences', { customer:'Karachi Traders', email:'boss@kt.pk', days:30, amount:'PKR 9,999' })).json;
  assert.match(k.key, /^LLE-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await deskAdmin.req('POST', '/api/licence/activate', { key:'LLE-AAAA-BBBB-CCCC-DDDD' })).status, 404, 'a wrong key is refused');
  const on = await deskAdmin.req('POST', '/api/licence/activate', { key:k.key.toLowerCase().replace(/-/g, ' ') });
  assert.equal(on.status, 200, 'the right key works, however it is typed'); assert.equal(on.json.edition, 'enterprise'); assert.equal(on.json.paidUntil, k.paidUntil); assert.ok(on.json.daysLeft >= 29);
  assert.match((await deskAdmin.req('GET', '/app')).text, /"edition":\{"edition":"enterprise"/, 'the ERP now opens as Enterprise');
  await site.app.store.db.prepare('UPDATE licences SET paid_until=? WHERE key=?').run('2020-01-31', k.key);
  const ended = (await deskAdmin.req('POST', '/api/licence/refresh', {})).json;
  assert.equal(ended.edition, 'community'); assert.equal(ended.expired, true); assert.equal(ended.paidUntil, '2020-01-31');
  const t = (await desk.app.store.listTenants())[0]; assert.ok(t, 'the company and its data are untouched');
  const paid = (await owner.req('POST', '/api/owner/licences/' + k.key + '/payment', { amount:'PKR 9,999' })).json;
  assert.equal(paid.key, k.key, 'the same key'); assert.ok(paid.paidUntil > new Date().toISOString().slice(0, 10));
  const back = (await deskAdmin.req('POST', '/api/licence/refresh', {})).json;
  assert.equal(back.edition, 'enterprise'); assert.equal(back.key, k.key); assert.equal(back.paidUntil, paid.paidUntil, 'Enterprise is back, with the same key');
  await owner.req('POST', '/api/owner/licences/' + k.key + '/revoke', {});
  assert.equal((await deskAdmin.req('POST', '/api/licence/activate', { key:k.key })).status, 403, 'a withdrawn key is refused'); await owner.req('POST', '/api/owner/licences/' + k.key + '/restore', {});
  await site.app.store.db.prepare('UPDATE licences SET max_machines=1 WHERE key=?').run(k.key);
  const other = await fetch(site.base + '/api/licence/check', { method:'POST', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:JSON.stringify({ key:k.key, machine:'abcdef0123456789abcdef01' }) });
  assert.equal(other.status, 409, 'a key allowed on one computer cannot be used on a second'); await owner.req('POST', '/api/owner/licences/' + k.key + '/reset-machines', {});
  assert.equal((await client(desk.base).req('POST', '/api/licence/activate', { key:k.key })).status, 401, 'only a signed-in administrator can enter a key');
});

test('offline codes cannot be edited, moved to another computer or forged', async()=>{
  const k = (await owner.req('POST', '/api/owner/licences', { customer:'Offline Mills', days:30 })).json, mine = (await deskAdmin.req('GET', '/api/licence')).json.machine;
  const code = (await owner.req('POST', '/api/owner/licences/' + k.key + '/offline-code', { machine:mine })).json.code;
  const used = await deskAdmin.req('POST', '/api/licence/offline', { code });
  assert.equal(used.status, 200); assert.equal(used.json.edition, 'enterprise'); assert.equal(used.json.customer, 'Offline Mills');
  const [body, sig] = code.split('.'), lease = JSON.parse(Buffer.from(body, 'base64url').toString()); lease.paidUntil = '2099-12-31';
  assert.equal((await deskAdmin.req('POST', '/api/licence/offline', { code:Buffer.from(JSON.stringify(lease)).toString('base64url') + '.' + sig })).status, 400, 'changing the date breaks the signature');
  const elsewhere = (await owner.req('POST', '/api/owner/licences/' + k.key + '/offline-code', { machine:'0123456789abcdef01234567' })).json.code;
  assert.equal((await deskAdmin.req('POST', '/api/licence/offline', { code:elsewhere })).status, 400, 'a code made for another computer is refused');
  const fake = L.generateKeyPair(), forged = L.signLease({ v:1, key:k.key, customer:'Me', paidUntil:'2099-12-31', issuedAt:new Date().toISOString(), machine:null, kind:'offline' }, fake.privateKey);
  assert.equal((await deskAdmin.req('POST', '/api/licence/offline', { code:forged })).status, 400, 'a code signed by anyone but the owner is refused');
});

test('turning the computer’s clock back does not keep Enterprise going', async()=>{
  await desk.app.store.db.prepare('UPDATE meta SET value=? WHERE key=?').run(String(Date.now() + 10 * 864e5), 'clock_high_water');
  const st = await desk.app.editions.computeStatus();
  assert.equal(st.edition, 'community'); assert.equal(st.clockProblem, true);
  assert.ok((await deskAdmin.req('GET', '/licence')).text.includes('clock seems to have been turned back'), 'the licence page explains it');
  await desk.app.store.db.prepare('UPDATE meta SET value=? WHERE key=?').run(String(Date.now()), 'clock_high_water');
});
