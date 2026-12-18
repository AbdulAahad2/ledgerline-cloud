'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { startApp, signup, client } = require('./helpers');
let env, admin, other, staff, fxServer, fxCalls = 0, fxDown = false;
const put = (c, coll, id, data) => c.req('PUT', '/api/db/' + coll + '/' + id, data), get = (c, coll, id) => c.req('GET', '/api/db/' + coll + '/' + id).then(r=>r.json && r.json.data);
before(async()=>{
  fxServer = http.createServer((req, res)=>{ fxCalls++; if(fxDown){ res.writeHead(503); return res.end(); } res.writeHead(200, { 'content-type':'application/json' }); res.end(JSON.stringify({ result:'success', base_code:'PKR', rates:{ PKR:1, USD:0.0035714, EUR:0.0033 } })); });
  await new Promise(ok=>fxServer.listen(0, '127.0.0.1', ok));
  env = await startApp({ FX_AUTO:'0', FX_RATES_URL:'http://127.0.0.1:' + fxServer.address().port + '/latest/{BASE}' });
  admin = await signup(env.base, 'Karachi Traders', 'boss@kt.test'); other = await signup(env.base, 'Other Co', 'x@other.test');
  await put(admin, 'employees', 'e1', { name:'Ayesha Khan', employeeNo:'E-001', status:'active' }); await put(admin, 'employees', 'e2', { name:'Bilal', employeeNo:'102', status:'active' });
  await put(other, 'employees', 'o1', { name:'Someone Else', employeeNo:'E-001', status:'active' });
});
after(async()=>{ await env.stop(); fxServer.close(); });
const raw = (method, path, body, headers = {}) => fetch(env.base + path, { method, headers:{ 'content-type':'application/json', ...headers }, body:body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }).then(async r=>({ status:r.status, text:await r.text() }));

test('a website or system sends punches with its own key; the first is “in”, the last is “out”', async()=>{
  const k = await admin.req('POST', '/api/devices', { kind:'key', name:'HR website' });
  assert.equal(k.status, 200); assert.match(k.json.key, /^llk_/);
  const list = (await admin.req('GET', '/api/devices')).json;
  assert.ok(list.devices.some(d=>d.name === 'HR website') && !JSON.stringify(list).includes(k.json.key), 'the key itself is never shown again');
  const r = await raw('POST', '/api/attendance/punch', { punches:[{ employeeNo:'E-001', time:'2026-12-16 09:02:11' }, { employeeNo:'E-001', time:'2026-12-16 18:10:00' }, { employeeNo:'E-001', time:'2026-12-16 13:00:00' }, { employeeNo:'E-404', time:'2026-12-16 09:00' }, { employeeNo:'E-001', time:'yesterday' }] }, { authorization:'Bearer ' + k.json.key });
  assert.equal(r.status, 200, 'no browser header is needed — it is not a browser');
  const out = JSON.parse(r.text); assert.equal(out.accepted, 3); assert.deepEqual(out.rejected.map(x=>x.index), [3, 4]);
  const a = await get(admin, 'attendance', 'e1_2026-12-16');
  assert.equal(a.in, '09:02'); assert.equal(a.out, '18:10'); assert.equal(a.hours, 9.13, '09:02 to 18:10 is 9 h 8 min'); assert.equal(a.punches.length, 3); assert.equal(a.source, 'HR website');
  assert.equal((await raw('POST', '/api/attendance/punch', { employeeNo:'E-001', time:'2026-12-16 09:02' }, { authorization:'Bearer ' + k.json.key })).status, 200);
  assert.equal((await get(admin, 'attendance', 'e1_2026-12-16')).punches.length, 3, 'a punch sent twice counts once');
  assert.equal((await raw('POST', '/api/attendance/punch', { employeeNo:'E-001', time:'2026-12-16 09:00' }, { authorization:'Bearer llk_wrong' })).status, 401);
  assert.equal((await raw('POST', '/api/attendance/punch', { employeeNo:'E-001', time:'2026-12-16 09:00' })).status, 401, 'no key, no entry');
  const o = await other.req('GET', '/api/db/attendance/o1_2026-12-16'); assert.ok(!(o.json && o.json.data && o.json.data.in), 'the other company’s E-001 is untouched — a key belongs to one company');
  const id = list.devices.find(d=>d.name === 'HR website').id;
  assert.equal((await admin.req('DELETE', '/api/devices/' + id)).status, 200);
  assert.equal((await raw('POST', '/api/attendance/punch', { employeeNo:'E-001', time:'2026-12-17 09:00' }, { authorization:'Bearer ' + k.json.key })).status, 401, 'a removed key stops working');
});

test('a fingerprint or face terminal pushes its punches over ADMS', async()=>{
  assert.equal((await admin.req('POST', '/api/devices', { kind:'zk', name:'Main gate', serial:'CKJ1234567' })).status, 200);
  assert.equal((await other.req('POST', '/api/devices', { kind:'zk', name:'Copy', serial:'CKJ1234567' })).status, 409, 'a serial number belongs to one company');
  const hs = await raw('GET', '/iclock/cdata?SN=CKJ1234567&options=all');
  assert.equal(hs.status, 200); assert.match(hs.text, /GET OPTION FROM: CKJ1234567/); assert.match(hs.text, /TransFlag=TransData AttLog/);
  const body = '102\t2026-12-16 08:55:31\t0\t1\t0\t0\n102\t2026-12-16 17:40:02\t1\t1\t0\t0\n999\t2026-12-16 09:00:00\t0\t1\t0\t0\n';
  const up = await raw('POST', '/iclock/cdata?SN=CKJ1234567&table=ATTLOG&Stamp=9999', body, { 'content-type':'text/plain' });
  assert.equal(up.status, 200); assert.equal(up.text, 'OK: 2', 'two punches for a known employee; the unknown PIN is skipped');
  const a = await get(admin, 'attendance', 'e2_2026-12-16'); assert.equal(a.in, '08:55'); assert.equal(a.out, '17:40'); assert.equal(a.source, 'Main gate');
  assert.equal((await raw('POST', '/iclock/cdata?SN=CKJ1234567&table=ATTLOG', body, { 'content-type':'text/plain' })).text, 'OK: 2'); assert.equal((await get(admin, 'attendance', 'e2_2026-12-16')).punches.length, 2, 'a terminal resending its log adds nothing');
  assert.equal((await raw('GET', '/iclock/getrequest?SN=CKJ1234567')).text, 'OK');
  assert.equal((await raw('GET', '/iclock/cdata?SN=UNKNOWN99')).status, 403, 'an unregistered terminal is refused');
  const dev = (await admin.req('GET', '/api/devices')).json.devices.find(d=>d.serial === 'CKJ1234567'); assert.ok(dev.last_seen, 'the list shows when the terminal was last heard from');
});

test('only administrators manage devices', async()=>{
  assert.equal((await admin.req('POST', '/api/team/users', { username:'clerk', name:'Clerk', password:'temporary pass 9', role:'Finance' })).status, 200);
  const me = (await admin.req('GET', '/api/me')).json, c = client(env.base);
  const li = await c.req('POST', '/api/auth/login', { company:me.companyCode, login:'clerk', password:'temporary pass 9' });
  assert.equal(li.status, 200, 'the clerk signs in');
  assert.equal((await c.req('POST', '/api/auth/first-setup', { password:'Clerk own pass 2026' })).status, 200, 'and chooses their own password first, on the welcome screen, as every new person must');
  const r = await c.req('GET', '/api/devices');
  assert.equal(r.status, 403); assert.match(r.json.error, /Only an administrator can manage attendance devices/);
  assert.equal((await c.req('POST', '/api/devices', { kind:'key', name:'sneaky' })).status, 403, 'nor create a key');
});

test('exchange rates come in daily; a rate someone entered for the day is kept', async()=>{
  assert.equal((await admin.req('POST', '/api/fx/refresh')).json.note, 'Choose the company’s country first.');
  await put(admin, 'settings', 'localization', { country:'PK', currency:'PKR' });
  await put(admin, 'suppliers', 's1', { name:'US Bearings Inc', currency:'USD' }); await put(admin, 'customers', 'c1', { name:'EU Buyer GmbH', currency:'EUR' });
  const today = new Date().toISOString().slice(0, 10);
  await put(admin, 'fxRates', 'EUR', { code:'EUR', rates:[{ date:today, rate:305 }] });
  const r = await admin.req('POST', '/api/fx/refresh');
  assert.equal(r.status, 200); assert.deepEqual(r.json.updated, ['USD'], 'USD (a supplier’s currency) is fetched; EUR already has today’s rate');
  const usd = await get(admin, 'fxRates', 'USD'); assert.equal(usd.rates[0].date, today); assert.equal(usd.rates[0].rate, 280.00224, 'PKR per dollar = 1 ÷ 0.0035714'); assert.equal(usd.rates[0].source, 'daily feed');
  assert.equal((await get(admin, 'fxRates', 'EUR')).rates.length, 1, 'the EUR rate someone entered by hand is not overwritten');
  const calls = fxCalls; assert.deepEqual((await admin.req('POST', '/api/fx/refresh')).json.updated, []); assert.equal(fxCalls, calls, 'once today’s rates are in, the provider is not asked again');
  await put(admin, 'fxRates', 'USD', { code:'USD', rates:[] }); fxDown = true;
  const down = await admin.req('POST', '/api/fx/refresh'); assert.equal(down.status, 502); assert.match(down.json.error, /could not be fetched/);
  fxDown = false;
});
