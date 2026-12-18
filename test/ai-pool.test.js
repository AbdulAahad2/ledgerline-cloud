'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, signup, client, mockAi } = require('./helpers'), T = require('../lib/ai-tasks');
let env, ai1, ai2, admin;
const TASK = () => T.researchPrompt('Kenya', 'KE', new Date().toISOString().slice(0, 10));
const ask = c => c.req('POST', '/api/ai/sample', { input:TASK() });
async function company(name, email){
  const c = await signup(env.base, name, email);
  assert.equal((await c.req('POST', '/api/ai/settings', { provider:'anthropic', baseUrl:ai1.url, model:'claude-sonnet-5-5', apiKey:'sk-ant-one' })).status, 200);
  const r = await c.req('POST', '/api/ai/connections', { provider:'compatible', baseUrl:ai2.url, model:'second-model', apiKey:'sk-two', label:'Second key' });
  assert.equal(r.status, 200); c.extraId = r.json.id; return c;
}
before(async()=>{ ai1 = await mockAi(); ai2 = await mockAi(); env = await startApp({ AI_SAMPLES_PER_HOUR:'100' }); admin = await company('Round Robin Co', 'rr@co.test'); });
after(async()=>{ await env.stop(); ai1.server.close(); ai2.server.close(); });

test('several AI connections are used in turn', async()=>{
  const a = ai1.requests.length, b = ai2.requests.length;
  for(let i = 0; i < 4; i++) assert.equal((await ask(admin)).status, 200);
  assert.equal(ai1.requests.length - a, 2); assert.equal(ai2.requests.length - b, 2, 'four requests: two each');
  assert.equal(ai1.requests.slice(-1)[0].headers['x-api-key'], 'sk-ant-one'); assert.equal(ai2.requests.slice(-1)[0].headers.authorization, 'Bearer sk-two', 'each with its own key');
});

test('a rate-limited connection rests, and the request moves on to the next without anyone noticing', async()=>{
  ai1.queue.push('__429'); const a = ai1.requests.length, b = ai2.requests.length;
  assert.equal((await ask(admin)).status, 200, 'the person still gets an answer');
  assert.equal(ai1.requests.length - a, 1); assert.equal(ai2.requests.length - b, 1, 'the first key said “busy”, the second answered');
  for(let i = 0; i < 2; i++) await ask(admin);
  assert.equal(ai1.requests.length - a, 1, 'the busy key is left alone while it rests'); assert.equal(ai2.requests.length - b, 3);
  const st = (await admin.req('GET', '/api/ai/settings')).json;
  assert.ok(st.mainStats.restingUntil > Date.now() && st.mainStats.restingUntil - Date.now() <= 60e3, 'resting for up to a minute');
});

test('a refused key rests for longer; a resting connection is still used as a last resort', async()=>{
  ai2.queue.push('__401'); const a = ai1.requests.length;
  assert.equal((await ask(admin)).status, 200, 'with the second key refused and the first resting, the first is tried anyway — and answers');
  assert.equal(ai1.requests.length - a, 1);
  const c = (await admin.req('GET', '/api/ai/settings')).json.connections.find(x=>x.id === admin.extraId);
  assert.ok(c.restingUntil - Date.now() > 9 * 60e3, 'a refused key rests about ten minutes'); assert.ok(c.lastError, 'and the error is shown to the administrator');
});

test('a request the AI cannot accept is not repeated on every key', async()=>{
  const fresh = await company('Bad Request Co', 'bad@co.test'), b = ai2.requests.length;
  ai1.queue.push('__400');
  assert.equal((await ask(fresh)).status, 502, 'the problem is reported');
  assert.equal(ai2.requests.length - b, 0, 'another key would not help, so it was not tried');
});

test('connections can be switched off and removed; only administrators manage them, and keys never come back', async()=>{
  const fresh = await company('Switch Co', 'switch@co.test'), b = ai2.requests.length;
  assert.equal((await fresh.req('POST', '/api/ai/connections/' + fresh.extraId, { enabled:false })).status, 200);
  for(let i = 0; i < 3; i++) await ask(fresh);
  assert.equal(ai2.requests.length - b, 0, 'a switched-off connection is not used');
  const list = (await fresh.req('GET', '/api/ai/settings')).json.connections;
  assert.equal(list[0].enabled, false); assert.equal(list[0].hasKey, true); assert.ok(!JSON.stringify(list).includes('sk-two'), 'the key itself is never sent back');
  const row = await env.app.store.db.prepare('SELECT key_enc FROM ai_connections WHERE id=?').get(fresh.extraId); assert.ok(row.key_enc && !row.key_enc.includes('sk-two'), 'it is stored encrypted');
  assert.equal((await fresh.req('DELETE', '/api/ai/connections/' + fresh.extraId)).status, 200);
  assert.equal((await fresh.req('GET', '/api/ai/settings')).json.connections.length, 0);
  assert.equal((await fresh.req('POST', '/api/team/users', { username:'clerk', name:'Clerk', password:'temporary pass 9', role:'Requester' })).status, 200);
  const me = (await fresh.req('GET', '/api/me')).json, c = client(env.base);
  await c.req('POST', '/api/auth/login', { company:me.companyCode, login:'clerk', password:'temporary pass 9' }); await c.req('POST', '/api/auth/first-setup', { password:'clerk own pass 26' });
  assert.equal((await c.req('POST', '/api/ai/connections', { provider:'openai', model:'x', apiKey:'k' })).status, 403, 'others cannot add connections');
});
