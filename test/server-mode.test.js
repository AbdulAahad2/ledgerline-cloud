'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { startApp, client } = require('./helpers');
let env, mail, mailbox = [], owner, ownerId;
const lastCode = () => { const m = mailbox.filter(x=>/Your Ledgerline code/.test(x.subject)).slice(-1)[0]; return m && m.subject.match(/(\d{6})$/)[1]; };
const withCode = async (method, path, body) => {        // send a fresh code, then make the change with it
  assert.equal((await owner.req('POST', '/api/owner/otp/send', {})).status, 200);
  return owner.req(method, path, body, { 'x-otp':lastCode() });
};
before(async()=>{
  mail = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ mailbox.push(JSON.parse(b || '{}')); res.writeHead(200, { 'content-type':'application/json' }); res.end('{}'); }); });
  await new Promise(ok=>mail.listen(0, '127.0.0.1', ok));
  env = await startApp({ LL_MODE:'server', BOOTSTRAP_ADMIN:'1', OWNER_EMAIL:'tachi@ledgerline.test', RESEND_API_KEY:'re_test', EMAIL_FROM:'codes@ledgerline.test', EMAIL_API_BASE:'http://127.0.0.1:' + mail.address().port, SALES_URL:'https://ledgerline.example' });
  owner = client(env.base);
  assert.equal((await owner.req('POST', '/api/auth/login', { company:'main', login:'admin', password:'admin' })).status, 200);
  assert.equal((await owner.req('POST', '/api/auth/first-setup', { password:'tachi laptop pass 1' })).status, 200);
});
after(async()=>{ await env.stop(); mail.close(); });

test('on the laptop there is no public sign-up — the website on Render handles requests', async()=>{
  const c = client(env.base);
  assert.equal((await c.req('GET', '/')).headers.get('location'), '/login', 'the address opens the sign-in page');
  assert.equal((await c.req('GET', '/signup')).headers.get('location'), '/login');
  assert.equal((await c.req('POST', '/api/auth/signup', { company:'Sneaky', country:'PK' })).status, 404);
});

test('every change by the owner needs a fresh code from the owner’s email — once, for two minutes', async()=>{
  const none = await owner.req('POST', '/api/owner/tenants', { name:'Lahore Looms' });
  assert.equal(none.status, 401); assert.equal(none.json.code, 'otp_required', 'without a code, nothing changes');
  const sent = await owner.req('POST', '/api/owner/otp/send', {});
  assert.equal(sent.status, 200); assert.equal(sent.json.sentTo, 't****@ledgerline.test'); assert.equal(sent.json.minutes, 2);
  const mailMsg = mailbox.slice(-1)[0]; assert.equal(mailMsg.to[0], 'tachi@ledgerline.test'); assert.match(mailMsg.text, /works once, for 2 minutes/);
  const code = lastCode();
  assert.equal((await owner.req('POST', '/api/owner/tenants', { name:'Lahore Looms' }, { 'x-otp':'000000' === code ? '111111' : '000000' })).status, 401, 'a wrong code is refused');
  const made = await owner.req('POST', '/api/owner/tenants', { name:'Lahore Looms' }, { 'x-otp':code });
  assert.equal(made.status, 200, 'with the right code, the company is created');
  assert.equal((await owner.req('POST', '/api/owner/tenants', { name:'Second Try' }, { 'x-otp':code })).status, 401, 'the same code cannot be used twice');
  await owner.req('POST', '/api/owner/otp/send', {}); const old = lastCode();
  await env.app.store.db.prepare('UPDATE otps SET expires_at=? WHERE used_at IS NULL').run(new Date(Date.now() - 1000).toISOString());
  assert.equal((await owner.req('POST', '/api/owner/tenants', { name:'Too Late' }, { 'x-otp':old })).status, 401, 'after two minutes the code no longer works');
  await owner.req('POST', '/api/owner/otp/send', {}); const fresh = lastCode();
  for(let i = 0; i < 5; i++) await owner.req('POST', '/api/owner/tenants', { name:'Guess' }, { 'x-otp':String((Number(fresh) + 1 + i) % 1000000).padStart(6, '0') });
  assert.equal((await owner.req('POST', '/api/owner/tenants', { name:'Guess' }, { 'x-otp':fresh })).status, 401, 'after five wrong tries even the right code stops working');
  const customer = client(env.base), t = (await env.app.store.listTenants()).find(x=>x.name === 'Lahore Looms');
  assert.equal((await customer.req('POST', '/api/auth/login', { company:t.code, login:'admin', password:'admin' })).status, 200);
  assert.equal((await customer.req('POST', '/api/owner/otp/send', {})).status, 403, 'a customer cannot ask for owner codes');
});

test('a customer company starts on Community; a payment unlocks Enterprise with the same key; it ends without losing data', async()=>{
  const t = (await env.app.store.listTenants()).find(x=>x.name === 'Lahore Looms'), cust = client(env.base);
  assert.match(t.licence_key, /^LLE-/, 'every company has its own licence key');
  await cust.req('POST', '/api/auth/login', { company:t.code, login:'admin', password:'admin' }); await cust.req('POST', '/api/auth/first-setup', { password:'lahore looms pass' });
  assert.match((await cust.req('GET', '/app')).text, /"edition":\{"edition":"community"/, 'Community to begin with — and nobody is locked out');
  await cust.req('PUT', '/api/db/materials/m1', { name:'Cotton yarn' });
  assert.equal((await owner.req('POST', '/api/owner/companies/' + t.id + '/enterprise', { days:30 })).status, 401, 'recording a payment needs a code too');
  const paid = await withCode('POST', '/api/owner/companies/' + t.id + '/enterprise', { days:30 });
  assert.equal(paid.status, 200); assert.equal(paid.json.key, t.licence_key);
  const app = (await cust.req('GET', '/app')).text;
  assert.match(app, /"edition":\{"edition":"enterprise"/); assert.match(app, new RegExp('"paidUntil":"' + paid.json.paidUntil + '"'));
  const again = await withCode('POST', '/api/owner/companies/' + t.id + '/enterprise', { days:30 });
  assert.equal(again.json.key, t.licence_key, 'renewing keeps the same key'); assert.ok(again.json.paidUntil > paid.json.paidUntil, 'and adds the days on top');
  const page = (await cust.req('GET', '/licence')).text;
  assert.ok(page.includes(t.licence_key) && page.includes('nothing to enter') && !page.includes('name="key"'), 'the customer sees their key and dates, with nothing to type');
  assert.equal((await withCode('POST', '/api/owner/companies/' + t.id + '/enterprise', { days:0 })).status, 200);
  assert.match((await cust.req('GET', '/app')).text, /"edition":\{"edition":"community"/, 'stopped: back to Community');
  assert.equal((await cust.req('GET', '/api/db/materials/m1')).json.data.name, 'Cotton yarn', 'and their data is still there');
});

test('if the program files change, everything locks until the owner confirms with an email code', async()=>{
  await env.app.store.db.prepare('UPDATE meta SET value=? WHERE key=?').run('0'.repeat(64), 'code_seal');
  assert.ok(await env.app.editions.recheckSeal(), 'the changed files are noticed');
  const c = client(env.base);
  assert.equal((await c.req('GET', '/login')).headers.get('location'), '/unlock', 'customers cannot sign in');
  assert.equal((await owner.req('GET', '/api/db/materials')).status, 503, 'and no data can be read or written');
  assert.ok((await c.req('GET', '/unlock')).text.includes('Email the owner a code'));
  assert.equal((await c.req('POST', '/api/unlock/send', {})).json.sentTo, 't****@ledgerline.test', 'the code goes only to the owner’s email');
  assert.equal((await c.req('POST', '/api/unlock/verify', { code:'123456' === lastCode() ? '654321' : '123456' })).status, 400, 'a guess does not unlock it');
  assert.equal((await c.req('POST', '/api/unlock/verify', { code:lastCode() })).status, 200);
  assert.equal(env.app.editions.isLocked(), false); assert.equal((await c.req('GET', '/login')).status, 200, 'confirmed: Ledgerline runs again');
  assert.equal(await env.app.editions.recheckSeal(), null, 'and the new files are now the trusted ones');
});

test('behind Cloudflare Tunnel each visitor is counted separately — and faked address headers from elsewhere change nothing', async()=>{
  const wrong = (c, h) => c.req('POST', '/api/auth/login', { company:'main', login:'admin', password:'not the password' }, h);
  const tunnel = client(env.base);                                   // arrives from this computer, like cloudflared
  for(let i = 0; i < 10; i++) assert.equal((await wrong(tunnel, { 'cf-connecting-ip':'203.0.113.7' })).status, 401);
  assert.equal((await wrong(tunnel, { 'cf-connecting-ip':'203.0.113.7' })).status, 429, 'one visitor guessing is stopped after ten tries');
  assert.equal((await wrong(tunnel, { 'cf-connecting-ip':'198.51.100.9' })).status, 401, 'but another visitor through the same tunnel is not blocked');
  const os = require('node:os'), addr = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal);
  if(!addr) return;                                                  // no second address on this machine: nothing more to test
  const outer = require('node:http').createServer((req, res) => env.app.server.emit('request', req, res));
  await new Promise(ok => outer.listen(0, '0.0.0.0', ok));
  try{
    const lan = client('http://' + addr.address + ':' + outer.address().port);   // arrives from another computer
    for(let i = 0; i < 10; i++) await wrong(lan, { 'x-forwarded-for':'10.9.' + i + '.1', 'cf-connecting-ip':'10.8.' + i + '.1' });
    assert.equal((await wrong(lan, { 'x-forwarded-for':'10.99.0.1', 'cf-connecting-ip':'10.98.0.1' })).status, 429, 'pretending to be someone new each time does not get round the limit');
  }finally{ outer.close(); }
});

test('behind a proxy on this computer that adds to the forwarded list (Tailscale Funnel), only the entry it wrote counts', async()=>{
  const wrong = h => client(env.base).req('POST', '/api/auth/login', { company:'main', login:'admin', password:'still not it' }, h);
  for(let i = 0; i < 10; i++) await wrong({ 'x-forwarded-for':'10.7.' + i + '.1, 192.0.2.77' });            // the visitor fakes the front; the proxy adds the real address
  assert.equal((await wrong({ 'x-forwarded-for':'10.6.6.6, 192.0.2.77' })).status, 429, 'faking the front of the list does not get round the limit');
  assert.equal((await wrong({ 'x-forwarded-for':'192.0.2.88' })).status, 401, 'and a different real visitor is not blocked');
});
