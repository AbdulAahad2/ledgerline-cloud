'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, client, signup } = require('./helpers');
let env; before(async()=>{ env = await startApp(); }); after(async()=>{ await env.stop(); });

test('sign-up creates a company with a trial; weak input is refused', async()=>{
  const c = client(env.base);
  assert.equal((await c.req('POST', '/api/auth/signup', { company:'Acme', name:'Al', email:'al@acme.test', password:'short' })).status, 400, 'short password refused');
  assert.equal((await c.req('POST', '/api/auth/signup', { company:'Acme', name:'Al', email:'not-an-email', password:'long enough password' })).status, 400, 'bad email refused');
  const r = await c.req('POST', '/api/auth/signup', { company:'Acme Traders', name:'Al Admin', email:'AL@acme.test', password:'long enough password' });
  assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /HttpOnly; Path=\/; SameSite=Lax/);
  const me = (await c.req('GET', '/api/me')).json;
  assert.equal(me.email, 'al@acme.test', 'email is stored in lower case'); assert.equal(me.isAdmin, true); assert.equal(me.access.reason, 'trial'); assert.equal(me.access.daysLeft, 14);
  assert.equal((await client(env.base).req('POST', '/api/auth/signup', { company:'Another Co', name:'Yan', email:'al@acme.test', password:'long enough password' })).status, 409, 'the same email cannot sign up twice');
});
test('sign-in, wrong password, sign-out, and the request header that stops other websites acting for you', async()=>{
  const c = client(env.base);
  assert.equal((await c.req('POST', '/api/auth/login', { email:'al@acme.test', password:'wrong password!!' })).status, 401);
  assert.equal((await c.req('POST', '/api/auth/login', { email:'al@acme.test', password:'long enough password' })).status, 200);
  assert.equal((await c.req('GET', '/api/me')).status, 200);
  assert.equal((await c.req('POST', '/api/db/customers', { name:'x' }, { 'x-ledgerline':'' })).status, 403, 'a write without the header is refused');
  assert.equal((await c.req('POST', '/api/auth/logout', {})).status, 200);
  assert.equal((await c.req('GET', '/api/me')).status, 401, 'signed out');
  assert.equal((await c.req('GET', '/app')).status, 302, 'the app sends you to sign in');
});
test('repeated wrong passwords are slowed down', async()=>{
  const c = client(env.base); let last;
  for(let i=0;i<11;i++) last = await c.req('POST', '/api/auth/login', { email:'victim@acme.test', password:'guess number ' + i });
  assert.equal(last.status, 429);
});
test('each company sees only its own data', async()=>{
  const a = await signup(env.base, 'Alpha Co', 'a@alpha.test'), b = await signup(env.base, 'Beta Co', 'b@beta.test');
  const id = (await a.req('POST', '/api/db/customers', { name:'Alpha secret customer' })).json.id;
  assert.ok(id);
  assert.equal((await a.req('GET', '/api/db/customers')).json.docs.length, 1);
  assert.equal((await b.req('GET', '/api/db/customers')).json.docs.length, 0, 'Beta sees none of Alpha’s customers');
  assert.equal((await b.req('GET', '/api/db/customers/' + id)).json.exists, false, 'not even by guessing the id');
  await b.req('PUT', '/api/db/customers/' + id, { name:'Beta overwrite' });
  assert.equal((await a.req('GET', '/api/db/customers/' + id)).json.data.name, 'Alpha secret customer', 'Beta writing the same id only touches Beta’s own books');
});
test('members versus administrators, and add-on records that no browser may write', async()=>{
  const admin = await signup(env.base, 'Gamma Co', 'admin@gamma.test');
  const inv = (await admin.req('POST', '/api/team/invite', { email:'member@gamma.test' })).json;
  assert.match(inv.link, /\/invite\/[A-Za-z0-9_-]{30,}$/);
  const member = client(env.base), token = inv.link.split('/').pop();
  assert.equal((await member.req('GET', '/invite/' + token)).status, 200);
  assert.equal((await member.req('POST', '/api/invite/accept', { token, name:'Mo Member', password:'member password 1' })).status, 200);
  assert.equal((await client(env.base).req('POST', '/api/invite/accept', { token, name:'Again', password:'member password 1' })).status, 400, 'an invitation works once');
  const me = (await member.req('GET', '/api/me')).json; assert.equal(me.isAdmin, false); assert.equal(me.tenantName, 'Gamma Co');
  assert.equal((await member.req('POST', '/api/db/materials', { name:'Bolt' })).status, 200, 'members record business data');
  assert.equal((await member.req('PUT', '/api/db/roles/' + me.userId, { role:'Admin' })).status, 403, 'a member cannot give themselves a role');
  assert.equal((await member.req('PUT', '/api/db/settings/company', { name:'x' })).status, 403, 'or change settings');
  assert.equal((await admin.req('PUT', '/api/db/settings/company', { name:'Gamma Co' })).status, 200, 'an administrator can');
  for(const c of ['addonFolders','addonModels','addonViews','customAddons'])
    assert.equal((await admin.req('PUT', '/api/db/' + c + '/x', { name:'hand-made' })).status, 403, c + ' cannot be written from a browser — not even by an administrator');
  assert.equal((await member.req('GET', '/api/team')).status, 403, 'members cannot manage the team');
  assert.equal((await member.req('POST', '/api/ai/addons/draft', { request:'anything at all' })).status, 403, 'or build add-ons');
  const team = (await admin.req('GET', '/api/team')).json.users, mem = team.find(u=>u.email === 'member@gamma.test');
  assert.equal((await admin.req('POST', '/api/team/' + mem.id + '/disable', {})).status, 200);
  assert.equal((await member.req('GET', '/api/me')).status, 401, 'switching someone off ends their session at once');
});
test('the people list and names only cover your own company', async()=>{
  const g = client(env.base); await g.req('POST', '/api/auth/login', { email:'admin@gamma.test', password:'correct horse battery' });
  const people = (await g.req('GET', '/api/users?q=')).json.users.map(u=>u.name);
  assert.ok(people.includes('Admin Person') && !people.some(n=>/Al Admin/.test(n)), 'no one from another company appears');
});
test('bad paths and oversized requests are refused', async()=>{
  const a = await signup(env.base, 'Delta Co', 'd@delta.test');
  assert.equal((await a.req('GET', '/api/db/..%2Fplatform')).status, 400);
  assert.equal((await a.req('GET', '/api/db/customers/a/b')).status, 400);
  assert.equal((await a.req('POST', '/api/db/customers', '[1,2]')).status, 400);
  assert.equal((await a.req('POST', '/api/db/customers', JSON.stringify({ big:'x'.repeat(1100000) }))).status, 413);
});
test('sign-ups from one address are limited, to stop bots creating companies', async()=>{
  const { startApp, client } = require('./helpers'), e2 = await startApp({ SIGNUPS_PER_HOUR:'3' }); let last;
  try{ for(let i=0;i<4;i++) last = await client(e2.base).req('POST', '/api/auth/signup', { company:'Bot Co '+i, name:'Bot', email:'bot'+i+'@spam.test', password:'long enough password' });
    assert.equal(last.status, 429); }
  finally{ await e2.stop(); }
});
