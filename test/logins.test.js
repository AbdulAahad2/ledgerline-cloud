'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { startApp, client } = require('./helpers');
let env, mail, mailbox = [];
before(async()=>{
  mail = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ mailbox.push({ url:req.url, auth:req.headers.authorization, body:JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type':'application/json' }); res.end('{"id":"m1"}'); }); });
  await new Promise(ok=>mail.listen(0, '127.0.0.1', ok));
  env = await startApp({ BOOTSTRAP_ADMIN:'1', OWNER_EMAIL:'', RESEND_API_KEY:'re_test', EMAIL_FROM:'noreply@ledgerline.test', EMAIL_API_BASE:'http://127.0.0.1:' + mail.address().port });
});
after(async()=>{ await env.stop(); mail.close(); });
const login = async (c, company, login, password) => c.req('POST', '/api/auth/login', { company, login, password });
const linkFrom = text => (String(text).match(/\/reset\/([A-Za-z0-9_-]+)/) || [])[1];

test('a brand-new server starts with admin / admin, which must be changed before anything else opens', async()=>{
  const c = client(env.base);
  const page = (await c.req('GET', '/login')).text; assert.match(page, /Company code/); assert.match(page, /Forgot password\?/);
  const r = await login(c, '', 'admin', 'admin'); assert.equal(r.status, 200, 'one company on the server: no company code needed'); assert.equal(r.json.mustChange, true);
  const blocked = await c.req('GET', '/api/db/customers'); assert.equal(blocked.status, 403); assert.equal(blocked.json.code, 'must_change_password');
  const app = await c.req('GET', '/app'); assert.equal(app.status, 302); assert.equal(app.headers.get('location'), '/welcome');
  assert.match((await c.req('GET', '/welcome')).text, /Your company’s name/);
  assert.equal((await c.req('POST', '/api/auth/first-setup', { password:'admin' })).status, 400, '"admin" is far too short to keep');
  const ok = await c.req('POST', '/api/auth/first-setup', { password:'tachi strong pass', companyName:'Tachi Traders', name:'Tachi', email:'tachi@tachi.test' });
  assert.equal(ok.status, 200);
  assert.equal((await c.req('GET', '/api/db/customers')).status, 200, 'now everything opens');
  const me = (await c.req('GET', '/api/me')).json; assert.equal(me.tenantName, 'Tachi Traders'); assert.equal(me.companyCode, 'main'); assert.equal(me.isOwner, true); assert.equal(me.access.reason, 'owner');
  assert.equal((await login(client(env.base), '', 'admin', 'admin')).status, 401, 'admin / admin no longer works');
  assert.equal((await login(client(env.base), '', 'admin', 'tachi strong pass')).json.mustChange, false);
  assert.equal((await login(client(env.base), '', 'tachi@tachi.test', 'tachi strong pass')).status, 200, 'email works too');
});
test('you set up a customer’s company from the owner console; they also start with admin / admin', async()=>{
  const owner = client(env.base); await login(owner, '', 'tachi@tachi.test', 'tachi strong pass');
  const r = await owner.req('POST', '/api/owner/tenants', { name:'Acme Ltd', code:'acme' });
  assert.equal(r.status, 200); assert.equal(r.json.companyCode, 'acme'); assert.equal(r.json.username, 'admin'); assert.equal(r.json.password, 'admin');
  assert.equal((await owner.req('POST', '/api/owner/tenants', { name:'Copycat', code:'acme' })).status, 400, 'codes are unique');
  const nc = await login(client(env.base), '', 'admin', 'admin'); assert.equal(nc.status, 400); assert.equal(nc.json.code, 'need_company', 'with two companies, a username needs the company code');
  const acme = client(env.base); const a = await login(acme, 'ACME', 'Admin', 'admin');
  assert.equal(a.status, 200, 'codes and usernames are not case-sensitive'); assert.equal(a.json.mustChange, true);
  await acme.req('POST', '/api/auth/first-setup', { password:'acme strong pass', email:'boss@acme.test' });
  const me = (await acme.req('GET', '/api/me')).json; assert.equal(me.tenantName, 'Acme Ltd'); assert.equal(me.isOwner, false); assert.equal(me.access.reason, 'trial');
  assert.equal((await acme.req('GET', '/api/owner/tenants')).status, 403, 'a customer cannot open your owner console');
  assert.equal((await login(client(env.base), 'main', 'admin', 'tachi strong pass')).status, 200, 'your own admin signs in with code "main"');
});
test('an admin adds a person with a username, temporary password and role — no email needed', async()=>{
  const acme = client(env.base); await login(acme, 'acme', 'admin', 'acme strong pass');
  const r = await acme.req('POST', '/api/team/users', { username:'Sara', name:'Sara Khan', password:'temporary pass 1', role:'Finance' });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.username, 'sara'); assert.equal(r.json.companyCode, 'acme');
  const tid = (await env.app.store.getTenantByCode('acme')).id;
  assert.deepEqual((await env.app.store.getDoc(tid, 'roles', r.json.userId)), { role:'Finance' }, 'her role in the ERP is set at the same time');
  assert.equal((await acme.req('POST', '/api/team/users', { username:'sara', name:'Another Sara', password:'temporary pass 2' })).status, 409, 'usernames are unique within a company');
  assert.equal((await acme.req('POST', '/api/team/users', { username:'bob', name:'Bob', password:'short' })).status, 400, 'temporary passwords need 10 characters');
  const owner = client(env.base); await login(owner, 'main', 'admin', 'tachi strong pass');
  assert.equal((await owner.req('POST', '/api/team/users', { username:'sara', name:'Sara in Tachi Traders', password:'temporary pass 3' })).status, 200, 'another company can have its own “sara”');
  const sara = client(env.base); const l = await login(sara, 'acme', 'sara', 'temporary pass 1');
  assert.equal(l.json.mustChange, true, 'she must choose her own password at first sign-in');
  await sara.req('POST', '/api/auth/first-setup', { password:'sara own password' });
  assert.equal((await sara.req('GET', '/api/me')).json.username, 'sara');
  assert.equal((await sara.req('GET', '/api/team')).status, 403, 'a member cannot manage the team');
});
test('forgot password: an admin’s reset link', async()=>{
  const acme = client(env.base); await login(acme, 'acme', 'admin', 'acme strong pass');
  const sara = client(env.base); await login(sara, 'acme', 'sara', 'sara own password');
  const saraId = (await sara.req('GET', '/api/me')).json.userId;
  const r = await acme.req('POST', '/api/team/' + saraId + '/reset-link', {}); assert.equal(r.status, 200); const tok = linkFrom(r.json.link); assert.ok(tok);
  const fresh = client(env.base); assert.equal((await fresh.req('GET', '/reset/' + tok)).status, 200);
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token:tok, password:'sara newest pass' })).status, 200);
  assert.equal((await sara.req('GET', '/api/me')).status, 401, 'her old sessions are signed out');
  assert.equal((await login(client(env.base), 'acme', 'sara', 'sara own password')).status, 401, 'the old password stops working');
  assert.equal((await login(client(env.base), 'acme', 'sara', 'sara newest pass')).status, 200);
  assert.equal((await client(env.base).req('POST', '/api/auth/reset', { token:tok, password:'another new pass' })).status, 400, 'a link works once');
  const other = client(env.base); await login(other, 'main', 'admin', 'tachi strong pass');
  assert.equal((await other.req('POST', '/api/team/' + saraId + '/reset-link', {})).status, 404, 'an admin cannot reset someone in another company');
});
test('forgot password: an emailed link, with the same answer whether or not the account exists', async()=>{
  const c = client(env.base);
  assert.match((await c.req('GET', '/forgot')).text, /a link to choose a new password is sent/);
  mailbox = [];
  const r = await c.req('POST', '/api/auth/forgot', { login:'boss@acme.test' });
  assert.equal(r.status, 200); assert.equal(mailbox.length, 1);
  assert.equal(mailbox[0].url, '/emails'); assert.equal(mailbox[0].auth, 'Bearer re_test'); assert.deepEqual(mailbox[0].body.to, ['boss@acme.test']); assert.equal(mailbox[0].body.from, 'noreply@ledgerline.test');
  const tok = linkFrom(mailbox[0].body.text); assert.ok(tok, 'the email contains a reset link');
  assert.equal((await c.req('POST', '/api/auth/reset', { token:tok, password:'acme newer pass' })).status, 200);
  assert.equal((await login(client(env.base), 'acme', 'admin', 'acme newer pass')).status, 200);
  const none = await c.req('POST', '/api/auth/forgot', { login:'nobody@nowhere.test' });
  assert.equal(none.status, 200); assert.deepEqual(none.json, r.json, 'an unknown account gets the very same answer'); assert.equal(mailbox.length, 1, 'and no email');
  await c.req('POST', '/api/auth/forgot', { company:'acme', login:'sara' }); assert.equal(mailbox.length, 1, 'someone with no email address gets no email — their admin creates a link instead');
  await c.req('POST', '/api/auth/forgot', { login:'tachi@tachi.test' }); const t2 = linkFrom(mailbox.at(-1).body.text);
  await env.app.store.db.prepare('UPDATE password_resets SET expires_at=?').run('2000-01-01T00:00:00Z');
  assert.equal((await c.req('POST', '/api/auth/reset', { token:t2, password:'too late pass' })).status, 400, 'an expired link is refused');
});
test('the owner can send a reset link for a customer company’s admin', async()=>{
  const owner = client(env.base); await login(owner, 'main', 'admin', 'tachi strong pass');
  const t = (await env.app.store.getTenantByCode('acme'));
  const r = await owner.req('POST', '/api/owner/tenants/' + t.id + '/reset-admin', {}); assert.equal(r.status, 200); assert.equal(r.json.username, 'admin');
  assert.equal((await client(env.base).req('POST', '/api/auth/reset', { token:linkFrom(r.json.link), password:'acme reset by owner' })).status, 200);
  assert.equal((await login(client(env.base), 'acme', 'admin', 'acme reset by owner')).status, 200);
});
test('a different starting password can be set, and must still be changed', async()=>{
  const e2 = await startApp({ BOOTSTRAP_ADMIN:'1', INITIAL_ADMIN_PASSWORD:'Start-Here-2026!' });
  try{
    const c = client(e2.base);
    assert.equal((await login(c, '', 'admin', 'admin')).status, 401);
    assert.equal((await login(c, '', 'admin', 'Start-Here-2026!')).json.mustChange, true);
    assert.equal((await c.req('POST', '/api/auth/first-setup', { password:'Start-Here-2026!' })).status, 400, 'keeping the starting password is not allowed');
  }finally{ await e2.stop(); }
});
