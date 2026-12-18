'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, signup, client } = require('./helpers');
let env, admin, other;
const put = (c, coll, id, data) => c.req('PUT', '/api/db/' + coll + '/' + id, data), b64 = s => Buffer.from(s).toString('base64');
before(async()=>{
  env = await startApp({ MAX_FILE_MB:'1' }); admin = await signup(env.base, 'Karachi Traders', 'boss@kt.test'); other = await signup(env.base, 'Other Co', 'x@other.test');
  await put(admin, 'settings', 'company', { name:'Karachi Traders (Pvt) Ltd' }); await put(admin, 'settings', 'localization', { country:'PK', currency:'PKR' });
  await put(admin, 'materials', 'm1', { name:'Steel Rod 10mm', unit:'KG' }); await put(admin, 'suppliers', 's1', { name:'Alpha Steel', terms:'Net 30' });
  await put(admin, 'documents', 'po1', { type:'PO', number:'PO-20261216-0007', status:'APPROVED', total:90000, partnerId:'s1', createdAt:'2026-12-10T08:00:00Z', lines:[{ materialId:'m1', qty:500, unitPrice:180 }] });
});
after(async()=>{ await env.stop(); });

test('attachments are kept in the company’s own database and served safely', async()=>{
  const up = await admin.req('POST', '/api/files', { name:'quote.pdf', type:'application/pdf', data:b64('%PDF-1.4 quotation') });
  assert.equal(up.status, 200); assert.match(up.json.url, /^\/files\/f/);
  const got = await fetch(env.base + up.json.url, { headers:{ cookie:admin.cookie } });
  assert.equal(got.status, 200); assert.equal(got.headers.get('content-type'), 'application/pdf');
  assert.match(got.headers.get('content-disposition'), /^inline; filename="quote.pdf"/); assert.match(got.headers.get('content-security-policy'), /sandbox/, 'a file can never run anything');
  assert.equal(await got.text(), '%PDF-1.4 quotation');
  assert.equal((await fetch(env.base + up.json.url, { headers:{ cookie:other.cookie } })).status, 404, 'another company cannot open it');
  assert.notEqual((await fetch(env.base + up.json.url, { redirect:'manual' })).status, 200, 'nor can someone who is not signed in');
  assert.equal((await admin.req('POST', '/api/files', { name:'page.html', type:'text/html', data:b64('<script>alert(1)</script>') })).status, 415, 'web pages and scripts are refused');
  assert.equal((await admin.req('POST', '/api/files', { name:'big.pdf', type:'application/pdf', data:Buffer.alloc(1.2 * 1048576).toString('base64') })).status, 413, 'files over the limit are refused');
  const xl = await admin.req('POST', '/api/files', { name:'stock.xlsx', type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data:b64('PK spreadsheet') });
  assert.match((await fetch(env.base + xl.json.url, { headers:{ cookie:admin.cookie } })).headers.get('content-disposition'), /^attachment/, 'Office files download rather than open');
  assert.equal((await admin.req('DELETE', '/api/files/' + up.json.id)).status, 200);
  assert.equal((await fetch(env.base + up.json.url, { headers:{ cookie:admin.cookie } })).status, 404, 'and an attachment can be removed');
});

test('a document can be shared by link — no sign-in, one document, until it expires', async()=>{
  const r = await admin.req('POST', '/api/share', { docId:'po1' });
  assert.equal(r.status, 200); assert.match(r.json.url, /\/s\/[A-Za-z0-9_-]{20,}$/); assert.match(r.json.label, /PO-20261216-0007/);
  const path = new URL(r.json.url).pathname, page = await fetch(env.base + path), html = await page.text();
  assert.equal(page.status, 200, 'it opens without signing in');
  for(const want of ['PO-20261216-0007', 'Steel Rod 10mm', '90,000.00', 'Karachi Traders (Pvt) Ltd']) assert.ok(html.includes(want), 'the shared page shows: ' + want);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow', 'search engines are told not to list it'); assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await fetch(env.base + '/s/' + 'x'.repeat(43))).status, 404, 'a made-up link shows nothing');
  assert.equal((await other.req('POST', '/api/share', { docId:'po1' })).status, 404, 'another company cannot share it');
  await env.app.store.db.prepare('UPDATE shares SET expires_at=?').run('2000-01-01T00:00:00Z');
  assert.equal((await fetch(env.base + path)).status, 404, 'and once it expires, the link shows nothing');
});

test('it can be added to a phone’s home screen', async()=>{
  const m = await fetch(env.base + '/manifest.webmanifest'), j = await m.json();
  assert.equal(m.status, 200); assert.equal(j.start_url, '/app'); assert.equal(j.display, 'standalone'); assert.ok(j.icons.some(i=>i.sizes === '512x512'));
  const icon = await fetch(env.base + '/icon-192.png'), buf = Buffer.from(await icon.arrayBuffer());
  assert.equal(icon.headers.get('content-type'), 'image/png'); assert.equal(buf.subarray(1, 4).toString(), 'PNG'); assert.equal(buf.readUInt32BE(16), 192, 'a real 192 × 192 picture');
  assert.match((await admin.req('GET', '/app')).text, /<link rel="manifest" href="\/manifest.webmanifest">/, 'the app announces it');
  assert.match((await client(env.base).req('GET', '/')).text, /rel="apple-touch-icon"/, 'and so does the website, for iPhones');
});
