'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, signup, client, mockAi } = require('./helpers');
const TASK = require('../lib/ai-tasks').researchPrompt('Kenya', 'KE', new Date().toISOString().slice(0, 10));   // the one research task the server accepts
let env, ai, admin, clerk, fin; const ids = {};
const put = (c, coll, id, data) => c.req('PUT', '/api/db/' + coll + '/' + id, data);
async function newUser(username, role){
  assert.equal((await admin.req('POST', '/api/team/users', { username, name:username, password:'temporary pass 9', role })).status, 200);
  const me = (await admin.req('GET', '/api/me')).json, c = client(env.base);
  assert.equal((await c.req('POST', '/api/auth/login', { company:me.companyCode, login:username, password:'temporary pass 9' })).status, 200);
  assert.equal((await c.req('POST', '/api/auth/first-setup', { password:username + ' own pass 2026' })).status, 200);
  return c;
}
before(async()=>{
  ai = await mockAi(); env = await startApp({ FX_AUTO:'0', AI_SAMPLES_PER_HOUR:'3' }); admin = await signup(env.base, 'Karachi Traders', 'boss@kt.test');
  clerk = await newUser('clerk', 'Requester'); fin = await newUser('fay', 'Finance');
  ids.clerk = (await clerk.req('GET', '/api/me')).json.userId; ids.fin = (await fin.req('GET', '/api/me')).json.userId;
  await put(admin, 'roles', ids.clerk, { role:'Requester' }); await put(admin, 'roles', ids.fin, { role:'Finance' });
  await put(admin, 'employees', 'e1', { name:'Clerk Person', employeeNo:'E-1', basic:100000, userId:ids.clerk, status:'active' });
  await put(admin, 'employees', 'e2', { name:'Boss Person', employeeNo:'E-2', basic:900000, status:'active' });
  await put(admin, 'payrollRuns', 'r1', { period:'2026-12', status:'POSTED', totals:{ gross:1000000, net:800000 }, lines:[{ employeeId:'e1', name:'Clerk Person', gross:100000, net:95000 }, { employeeId:'e2', name:'Boss Person', gross:900000, net:705000 }] });
  await put(admin, 'settlements', 's2', { employeeId:'e2', employeeName:'Boss Person', total:5000000 });
});
after(async()=>{ await env.stop(); ai.server.close(); });

test('salaries are private: others see only their own record and payslip line', async()=>{
  const emps = (await clerk.req('GET', '/api/db/employees')).json.docs;
  assert.deepEqual(emps.map(d=>d.id), ['e1'], 'the clerk sees only their own employee record');
  assert.equal((await clerk.req('GET', '/api/db/employees/e2')).json.exists, false, 'and cannot open anyone else’s');
  const runs = (await clerk.req('GET', '/api/db/payrollRuns')).json.docs;
  assert.equal(runs.length, 1); assert.deepEqual(runs[0].data.lines.map(l=>l.employeeId), ['e1'], 'only their own payslip line'); assert.equal(runs[0].data.totals, undefined, 'not the company totals');
  assert.equal((await clerk.req('GET', '/api/db/settlements')).json.docs.length, 0, 'nor anyone’s final settlement');
  assert.equal((await clerk.req('PUT', '/api/db/employees/e1', { name:'Clerk Person', basic:999999, userId:ids.clerk })).status, 403, 'and cannot raise their own salary');
  assert.equal((await fin.req('GET', '/api/db/employees')).json.docs.length, 2, 'Finance sees everyone');
  assert.equal((await fin.req('GET', '/api/db/payrollRuns/r1')).json.data.totals.gross, 1000000);
  assert.equal((await admin.req('GET', '/api/db/settlements')).json.docs.length, 1, 'and so does an administrator');
});

test('AI research uses the company’s own AI, with web search, and returns what it cited', async()=>{
  assert.equal((await admin.req('POST', '/api/ai/settings', { provider:'anthropic', baseUrl:ai.url, model:'claude-sonnet-5-5', apiKey:'sk-ant-xyz' })).status, 200);
  assert.deepEqual((await fin.req('GET', '/api/ai/sample/limits')).json, { available:true, webSearch:true });
  ai.queue.push({ content:[ { type:'server_tool_use', id:'st1', name:'web_search', input:{ query:'Kenya PAYE bands' } },
    { type:'web_search_tool_result', tool_use_id:'st1', content:[{ type:'web_search_result', url:'https://www.kra.go.ke/paye', title:'PAYE — Kenya Revenue Authority' }, { type:'web_search_result', url:'javascript:alert(1)', title:'bad' }] },
    { type:'text', text:'{"country":"KE","incomeTax":{"bands":[]}}', citations:[{ type:'web_search_result_location', url:'https://www.kra.go.ke/paye', title:'PAYE — Kenya Revenue Authority' }] } ] });
  const r = await fin.req('POST', '/api/ai/sample', { input:TASK, webSearch:true });
  assert.equal(r.status, 200); assert.equal(r.json.searched, true); assert.match(r.json.text, /"country":"KE"/);
  assert.deepEqual(r.json.sources, [{ url:'https://www.kra.go.ke/paye', title:'PAYE — Kenya Revenue Authority' }], 'the page it searched is returned as a source; a non-web link is dropped');
  const sent = ai.requests[ai.requests.length - 1];
  assert.equal(sent.url, '/v1/messages'); assert.equal(sent.headers['x-api-key'], 'sk-ant-xyz'); assert.equal(sent.body.tools[0].type, 'web_search_20250305', 'web search was turned on');
  assert.equal((await clerk.req('POST', '/api/ai/sample', { input:'hi' })).status, 403, 'a clerk cannot run research');
  assert.equal((await admin.req('POST', '/api/ai/settings', { provider:'compatible', baseUrl:ai.url, model:'local-model' })).status, 200);
  assert.deepEqual((await admin.req('GET', '/api/ai/sample/limits')).json, { available:true, webSearch:false }, 'other providers answer without web search — and say so');
  ai.queue.push('{"country":"KE"}');
  const r2 = await admin.req('POST', '/api/ai/sample', { input:TASK, webSearch:true });
  assert.equal(r2.json.searched, false); assert.equal(ai.requests[ai.requests.length - 1].body.tools, undefined);
  ai.queue.push('{}'); assert.equal((await admin.req('POST', '/api/ai/sample', { input:TASK })).status, 200);
  assert.equal((await admin.req('POST', '/api/ai/sample', { input:TASK })).status, 429, 'the hourly limit holds');
});
