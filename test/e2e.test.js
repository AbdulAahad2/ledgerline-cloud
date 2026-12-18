'use strict';
// The real ERP, unmodified, running in a simulated browser against this server.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, client, mockAi, signup, VEHICLES } = require('./helpers');
let JSDOM, VirtualConsole; try{ ({ JSDOM, VirtualConsole } = require('jsdom')); }catch(e){}
const skip = !JSDOM && 'jsdom is not installed — run npm install to include development tools';
const sleep = ms => new Promise(r=>setTimeout(r, ms));
let env, ai, admin, fid, tid;
async function openErp(c){
  const html = (await c.req('GET', '/app')).text, errors = [], vc = new VirtualConsole();
  vc.on('jsdomError', e=>errors.push(String(e.message || e))); vc.on('error', (...a)=>errors.push(a.join(' ')));
  const dom = new JSDOM(html, { url:env.base + '/app', runScripts:'dangerously', pretendToBeVisual:true, virtualConsole:vc,
    beforeParse(win){ win.CSS = win.CSS || {}; win.CSS.escape = win.CSS.escape || (v => String(v).replace(/[^\w-]/g, ch => '\\' + ch));   // browsers have this; some test-browser versions do not
      win.fetch = (u, o = {}) => fetch(new URL(u, env.base), { ...o, headers:{ ...(o.headers || {}), cookie:c.cookie } }); win.HTMLElement.prototype.scrollIntoView = function(){}; } });
  const w = dom.window, d = w.document;
  for(let i=0;i<150;i++){ await sleep(100); const rp = d.getElementById('rolePill'); if(d.querySelector('.navlink') && rp && rp.textContent !== '—') break; }
  await sleep(600);
  return { dom, w, d, errors, nav:()=>[...d.querySelectorAll('.navlink')].map(b=>b.textContent.trim()) };
}
before(async()=>{
  if(skip) return;
  ai = await mockAi(); env = await startApp(); admin = await signup(env.base, 'Erp Co', 'boss@erp.test');
  await admin.req('POST', '/api/ai/settings', { provider:'compatible', baseUrl:ai.url, model:'m', apiKey:'k' });
  ai.queue.push(JSON.stringify(VEHICLES));
  const d = (await admin.req('POST', '/api/ai/addons/draft', { request:'vehicles' })).json;
  fid = (await admin.req('POST', '/api/ai/addons/drafts/' + d.draftId + '/install', {})).json.folderId;
  tid = (await env.app.store.listTenants()).find(t=>t.name === 'Erp Co').id;
});
after(async()=>{ if(!skip){ await env.stop(); ai.server.close(); } });

test('the ERP starts against the server, and the AI add-on is in its menu', { skip }, async()=>{
  const e = await openErp(admin);
  assert.equal(e.d.getElementById('rolePill').textContent, 'Admin', 'the company administrator is Admin inside the ERP');
  assert.ok(e.nav().includes('Vehicles') && e.nav().includes('Vehicle Services'), 'menu: ' + e.nav().join(', '));
  assert.ok(e.d.getElementById('accountBtn'), 'an Account link is in the top bar');
  assert.match(e.d.getElementById('trialBanner').textContent, /Free trial — 14 days left/);
  const folders = (await admin.req('GET', '/api/db/addonFolders')).json.docs.map(x=>x.id);
  assert.deepEqual(folders, [fid], 'the ERP’s old demo add-on could not be written — only the AI’s add-on exists');
  [...e.d.querySelectorAll('.navlink')].find(b=>b.textContent === 'Vehicles').click(); await sleep(900);
  const page = e.d.getElementById('content').textContent;
  assert.match(page, /\+ New Vehicle/); assert.match(page, /Keeps a record of every delivery vehicle/, 'the AI-written guide shows on the page');
  await e.w.eval(`Store.add('caddon_${fid}_vehicle', { plate:'LHR-7', kind:'Van' })`);
  const rec = (await admin.req('GET', '/api/db/caddon_' + fid + '_vehicle')).json.docs; assert.ok(rec.some(r=>r.data.plate === 'LHR-7'), 'a record saved in the ERP lands in this company’s database');
  assert.deepEqual(e.errors, [], 'no errors in the browser');
  e.dom.window.close();
});
test('Custom Addons is now the AI builder — no code anywhere', { skip }, async()=>{
  const e = await openErp(admin);
  e.w.location.hash = '#addons'; await sleep(1200);
  const t = e.d.getElementById('content').textContent;
  assert.match(t, /Describe what you need/); assert.match(t, /Your AI/); assert.match(t, /Vehicle Maintenance/); assert.match(t, /version 1/);
  assert.ok(!e.d.querySelector('[data-action="new-addon-folder"]') && !e.d.querySelector('textarea[name="code"]'), 'the old hand-made add-on tools are gone');
  ai.queue.push(JSON.stringify({ ...VEHICLES, name:'Fleet Costs' }));
  e.d.getElementById('aiRequest').value = 'Track fleet costs per vehicle';
  e.d.querySelector('[data-ai="design"]').click();
  for(let i=0;i<50 && !e.d.getElementById('aiPreview');i++) await sleep(100);
  const pv = e.d.getElementById('aiPreview').textContent;
  assert.match(pv, /Fleet Costs/); assert.match(pv, /What you will record/); assert.match(pv, /Bought from — a link to a supplier/); assert.ok(!/refModel|"type"|function|=>/.test(pv), 'the preview is plain English, not code');
  assert.deepEqual(e.errors, []);
  e.dom.window.close();
});
test('a member sees add-on pages only once their role allows it', { skip }, async()=>{
  const inv = (await admin.req('POST', '/api/team/invite', { email:'wh@erp.test' })).json, mem = client(env.base);
  await mem.req('POST', '/api/invite/accept', { token:inv.link.split('/').pop(), name:'Wen Warehouse', password:'warehouse pass 1' });
  let e = await openErp(mem);
  assert.equal(e.d.getElementById('rolePill').textContent, 'Unassigned'); assert.ok(!e.nav().includes('Vehicles') && !e.nav().includes('Custom Addons'));
  e.dom.window.close();
  const memberId = (await mem.req('GET', '/api/me')).json.userId;
  assert.equal((await admin.req('PUT', '/api/db/roles/' + memberId, { role:'Warehouse' })).status, 200);
  e = await openErp(mem);
  assert.equal(e.d.getElementById('rolePill').textContent, 'Warehouse');
  assert.ok(e.nav().includes('Vehicles'), 'Warehouse now sees Vehicles');
  assert.ok(!e.nav().includes('Custom Addons'), 'but not the add-on builder');
  e.dom.window.close();
});
test('even a hostile label written straight into the database cannot run in the ERP', { skip }, async()=>{
  (await env.app.store.setDoc(tid, 'addonViews', 'v-legacy', { id:'v-legacy', folderId:fid, modelId:'m-' + fid + '-vehicle', route:'x_legacy', label:'<img src=x onerror="window.__pwned=1">Legacy', group:'Custom', roles:['Admin'], removed:false }));
  const e = await openErp(admin);
  assert.ok(e.nav().some(x=>x.includes('<img')), 'the label shows as text');
  assert.equal(e.d.querySelector('#nav img, .navlink img'), null); assert.equal(e.w.__pwned, undefined, 'and nothing ran');
  e.dom.window.close();
});
test('in the hosted ERP, printing uses the server’s layouts, and Admins get Approvals, Print layouts and ready-made add-ons', { skip }, async()=>{
  const e = await openErp(admin), opened = []; e.w.open = u => { opened.push(u); return null; };
  e.w.printDocument('abc'); e.w.printStatement('ar', 'c1'); await e.w.printCheque('p1'); await e.w.printJournal('j1');
  assert.deepEqual(opened, ['/print/doc/abc?print=1', '/print/statement/ar/c1?print=1', '/print/cheque/p1?print=1', '/print/journal/j1?print=1']);
  assert.ok(e.nav().includes('Approvals') && e.nav().includes('Print layouts'), 'menu: ' + e.nav().join(', '));
  e.w.location.hash = '#print-layouts'; await sleep(1300);
  const pl = e.d.getElementById('content').textContent;
  assert.match(pl, /Print layouts/); assert.match(pl, /Cheque/); assert.match(pl, /Statement of Account/); assert.match(pl, /Journal Voucher/); assert.match(pl, /Change with AI/);
  e.w.location.hash = '#addons'; await sleep(1300);
  assert.match(e.d.getElementById('content').textContent, /Ready-made add-ons[\s\S]*CRM — Leads & Activities/);
  e.w.location.hash = '#approvals'; await sleep(1300);
  assert.match(e.d.getElementById('content').textContent, /Approval rules/);
  assert.deepEqual(e.errors, []);
  e.dom.window.close();
});
test('when the subscription lapses, the ERP is not served', { skip }, async()=>{
  (await env.app.store.updateTenant(tid, { trial_ends_at:'2000-01-01T00:00:00Z' }));
  const r = await admin.req('GET', '/app'); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/billing');
});

test('a company that signed up on the website: on first open the ERP applies its country and name', { skip }, async()=>{
  const c = client(env.base), r = await c.req('POST', '/api/auth/signup', { company:'Faisalabad Fabrics', country:'PK' });
  assert.equal(r.status, 200); assert.equal((await c.req('POST', '/api/auth/first-setup', { password:'faisalabad pass 1' })).status, 200);
  const e = await openErp(c);
  assert.equal(e.d.getElementById('rolePill').textContent, 'Admin', 'the person who signed up is the Admin');
  const get = async id => (await c.req('GET', '/api/db/settings/' + id)).json.data;
  const loc = await get('localization');
  assert.equal(loc.country, 'PK'); assert.equal(loc.currency, 'PKR'); assert.ok(loc.codes.some(x=>x.code === 'GST18'), 'Pakistan’s sales tax codes are in place');
  assert.equal((await get('company')).name, 'Faisalabad Fabrics', 'and the company’s name');
  assert.ok((await get('withholding')).codes.some(x=>x.code === '153-GOODS-CO'), 'and Pakistan’s withholding codes');
  assert.deepEqual(e.errors, [], 'no errors in the browser');
  e.dom.window.close();
});

test('in the hosted ERP, a note’s attachment is stored on the server, and documents can be shared', { skip }, async()=>{
  const co = await signup(env.base, 'Shared Docs Co', 'docs@shared.test');      // its own company: an earlier test lets another company's subscription lapse
  await co.req('PUT', '/api/db/documents/po77', { type:'PO', number:'PO-E2E-77', status:'APPROVED', total:1000, createdAt:new Date().toISOString(), lines:[] });
  const e = await openErp(co);
  await e.w.eval(`(async()=>{ await refresh(['documents','materials','suppliers','customers']); docDetailModal('po77'); })()`); await sleep(900);
  const form = e.d.querySelector('#modalRoot .chat-form');
  assert.ok(form && form.elements.file, 'the discussion offers attachments, stored by the server'); assert.ok(e.d.getElementById('shareBtn'), 'and there is a Share link button');
  form.elements.text.value = 'Signed delivery note attached';
  Object.defineProperty(form.elements.file, 'files', { value:[ new e.w.File(['%PDF-1.4 signed'], 'signed.pdf', { type:'application/pdf' }) ] });
  form.dispatchEvent(new e.w.Event('submit', { bubbles:true, cancelable:true }));
  for(let i = 0; i < 40; i++){ await sleep(150); if(e.d.querySelector('#modalRoot .chat-file')) break; }
  const n = (await co.req('GET', '/api/db/notes')).json.docs.map(x=>x.data).find(x=>x.text === 'Signed delivery note attached');
  assert.ok(n && /^\/files\/f/.test(n.file.url), 'the note points at the stored file');
  assert.equal(await (await fetch(env.base + n.file.url, { headers:{ cookie:co.cookie } })).text(), '%PDF-1.4 signed', 'and the file is there');
  assert.deepEqual(e.errors, [], 'no errors in the browser');
  e.dom.window.close();
});

test('the ERP and the server word the research task exactly alike', { skip }, async()=>{
  const co = await signup(env.base, 'Prompt Check Co', 'prompts@check.test'), e = await openErp(co), T = require('../lib/ai-tasks'), today = new Date().toISOString().slice(0, 10);
  for(const [name, cc] of [['Kenya', 'KE'], ['Pakistan', 'PK'], ['Côte d’Ivoire', 'CI']]){
    const fromErp = e.w.eval(`researchPrompt(${JSON.stringify(name)}, ${JSON.stringify(cc)}, ${JSON.stringify(today)})`);
    assert.equal(fromErp, T.researchPrompt(name, cc, today), name); assert.ok(T.isKnownTask(fromErp), name + ' is accepted by the server');
  }
  e.dom.window.close();
});
