'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { startApp, client } = require('./helpers');
let env, mail, mailbox = [], reject = null;
before(async()=>{
  mail = http.createServer((req, res)=>{ let b = ''; req.on('data', c=>b += c); req.on('end', ()=>{ if(reject){ res.writeHead(403, { 'content-type':'application/json' }); return res.end(JSON.stringify({ statusCode:403, message:reject })); } mailbox.push(JSON.parse(b || '{}')); res.writeHead(200, { 'content-type':'application/json' }); res.end('{}'); }); });
  await new Promise(ok=>mail.listen(0, '127.0.0.1', ok));
  env = await startApp({ LL_MODE:'website', BOOTSTRAP_ADMIN:'0', OWNER_EMAIL:'tachi@ledgerline.test', RESEND_API_KEY:'re_test', EMAIL_FROM:'site@ledgerline.test', EMAIL_API_BASE:'http://127.0.0.1:' + mail.address().port });
});
after(async()=>{ await env.stop(); mail.close(); });

test('the free website on Render: pages and the request form work, and requests are emailed to the owner', async()=>{
  const c = client(env.base);
  assert.equal((await c.req('GET', '/')).status, 200);
  const r = await c.req('POST', '/api/request', { name:'Ali', company:'Lahore Looms', country:'Pakistan', email:'ali@lahorelooms.pk', phone:'+92 300 1234567', message:'We have 40 staff' });
  assert.equal(r.status, 200);
  const m = mailbox.find(x => JSON.stringify(x.to).includes('tachi@ledgerline.test'));
  assert.ok(m && /Lahore Looms/.test(m.text || m.html || JSON.stringify(m)), 'the request reaches the owner by email');
  assert.ok(!/\/owner/.test(m.text), 'and does not point to an owner page the website does not have');
});

test('there is no sign-in on the website — no admin account exists to take over', async()=>{
  const c = client(env.base);
  assert.notEqual((await c.req('POST', '/api/auth/login', { company:'main', login:'admin', password:'admin' })).status, 200, 'admin / admin does not work');
  assert.equal((await env.app.store.listTenants()).length, 0, 'no company or account was created');
  assert.notEqual((await c.req('GET', '/app')).status, 200, 'the ERP itself is never served');
});

test('if the email cannot be sent, the reason and the request itself go to the server log — nothing is lost silently', async()=>{
  const lines = [], keep = { log:console.log, error:console.error };
  console.log = (...a) => lines.push(a.join(' ')); console.error = (...a) => lines.push(a.join(' '));
  reject = 'You can only send testing emails to your own email address (someone.else@gmail.com).';
  try{
    const c = client(env.base);
    assert.equal((await c.req('POST', '/api/request', { name:'Sana', company:'Karachi Spinners', country:'Pakistan', email:'sana@ks.pk', phone:'+92 321 0000000', message:'20 staff' })).status, 200, 'the visitor is still thanked');
  }finally{ console.log = keep.log; console.error = keep.error; reject = null; }
  const all = lines.join('\n');
  assert.match(all, /NOT emailed \(the email service said \(403\): You can only send testing emails to your own email address/, 'Resend’s own explanation is in the log');
  assert.match(all, /Sana · sana@ks\.pk · \+92 321 0000000 · Pakistan — “20 staff”/, 'and so is the request, so it is not lost');
  assert.ok(!all.includes('tachi@ledgerline.test'), 'the owner’s address is masked in the log');
});

test('the website promises sign-in details, not a Windows download', async()=>{
  const page = (await client(env.base).req('GET', '/signup')).text;
  assert.ok(page.includes('send you your sign-in details') && !page.includes('Ledgerline for Windows'));
});

test('with APP_URL set, Sign in on the website takes customers to Ledgerline on the laptop', async()=>{
  const env2 = await startApp({ LL_MODE:'website', BOOTSTRAP_ADMIN:'0', APP_URL:'https://my-laptop.tail1234.ts.net/' });
  try{
    const c = client(env2.base);
    for(const [from, to] of [['/login', '/login'], ['/forgot', '/forgot'], ['/app', '/app']]){
      const r = await c.req('GET', from); assert.equal(r.headers.get('location'), 'https://my-laptop.tail1234.ts.net' + to, from); }
    assert.equal((await c.req('GET', '/')).status, 200, 'the website itself still shows');
  }finally{ await env2.stop(); }
});
