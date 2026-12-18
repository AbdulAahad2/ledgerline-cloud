'use strict';
const { COUNTRIES } = require('./countries');
// The pages around the ERP: sign up, sign in, billing, team, and the owner console. Every value is escaped.
const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const CSS = `:root{--bg:#f6f7f9;--card:#fff;--text:#1d2330;--muted:#5d6778;--border:#e2e6ec;--accent:#2f9e6d;--danger:#c0392b;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--text:#e8ebf0;--muted:#9aa3b2;--border:#2d333d;--accent:#3fb983;--danger:#e57369;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:40px 20px}.narrow{max-width:420px}h1{font-size:26px;margin:0 0 6px}h2{font-size:18px;margin:0 0 10px}p{margin:6px 0 12px}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin:14px 0}.muted{color:var(--muted)}
label{display:block;font-size:13px;color:var(--muted);margin:10px 0 4px}input,select{width:100%;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}
button,.btn{display:inline-block;padding:10px 16px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font:inherit;cursor:pointer;text-decoration:none}
button.primary,.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}button:disabled{opacity:.6;cursor:default}
.msg{margin-top:10px;font-size:14px}.msg.err{color:var(--danger)}.msg.ok{color:var(--accent)}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--border);vertical-align:top}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}.row>*{flex:1;min-width:160px}.pill{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;border:1px solid var(--border)}
.pill.ok{border-color:var(--accent);color:var(--accent)}.pill.bad{border-color:var(--danger);color:var(--danger)}nav.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}nav.top a{color:var(--muted)}`;
const JS = `async function api(m,u,b,otp){const hd={'content-type':'application/json','x-ledgerline':'1'};if(otp)hd['x-otp']=otp;const r=await fetch(u,{method:m,credentials:'same-origin',headers:hd,body:b===undefined?undefined:JSON.stringify(b)});const j=await r.json().catch(()=>({}));if(r.status===401&&j.code==='otp_required'&&!otp){const sr=await fetch('/api/owner/otp/send',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-ledgerline':'1'},body:'{}'});const sj=await sr.json().catch(()=>({}));if(!sr.ok)throw new Error(sj.error||'The code could not be sent.');const c=prompt('Enter the 6-digit code sent to '+(sj.sentTo||'your email')+'. It works once, for '+(sj.minutes||2)+' minutes.');if(!c)throw new Error('Cancelled — nothing was changed.');return api(m,u,b,c.trim());}if(!r.ok)throw new Error(j.error||('Error '+r.status));return j;}
function say(id,t,ok){const e=document.getElementById(id);e.textContent=t;e.className='msg '+(ok?'ok':'err');}
function form(id,fn){const f=document.getElementById(id);if(!f)return;f.addEventListener('submit',async e=>{e.preventDefault();const b=f.querySelector('button[type=submit]');b.disabled=true;try{await fn(Object.fromEntries(new FormData(f)));}catch(err){say(id+'Msg',err.message);}finally{b.disabled=false;}});}`;
const layout = (cfg, title, body, script = '', narrow = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#2f9e6d"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>${h(title)} — ${h(cfg.productName)}</title><style>${CSS}</style></head>
<body><main class="wrap${narrow ? ' narrow' : ''}">${body}</main><script>${JS}${script}</script></body></html>`;
const navTop = (cfg, me) => `<nav class="top"><strong>${h(cfg.productName)}</strong><span>${me && me.access && me.access.ok ? '<a href="/app">Open the app</a> · ' : ''}<a href="/account">Account</a> · <a href="/billing">Billing</a>${me && me.isOwner ? ' · <a href="/owner">Owner console</a>' : ''} · <a href="#" id="logout">Sign out</a></span></nav>`;
const logoutJs = `const lo=document.getElementById('logout');if(lo)lo.onclick=async e=>{e.preventDefault();await api('POST','/api/auth/logout',{});location.href='/login';};`;

exports.login = cfg => layout(cfg, 'Sign in', `<h1>Sign in</h1><form id="f" class="card"><label>Company code <span class="muted">(leave blank if you sign in with your email)</span></label><input name="company" autocomplete="organization" autocapitalize="none">
  <label>Username or email</label><input name="login" required autocomplete="username" autocapitalize="none"><label>Password</label><input name="password" type="password" required autocomplete="current-password">
  <p style="margin-top:16px"><button class="primary" type="submit">Sign in</button> &nbsp; <a href="/forgot">Forgot password?</a></p><div id="fMsg" class="msg"></div></form><p class="muted">New here? <a href="/signup">Start a free trial</a></p>`,
  `form('f', async d=>{ const r = await api('POST','/api/auth/login',d); location.href = r.mustChange ? '/welcome' : '/app'; });`, true);
exports.reset = cfg => layout(cfg, 'Choose a new password', `<h1>Choose a new password</h1><form id="f" class="card"><label>New password (at least 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password">
  <label>Type it again</label><input name="again" type="password" minlength="10" required autocomplete="new-password"><p style="margin-top:16px"><button class="primary" type="submit">Save and sign in</button></p><div id="fMsg" class="msg"></div></form>`,
  `form('f', async d=>{ if(d.password!==d.again) throw new Error('The two passwords are different.'); await api('POST','/api/auth/reset',{ token:location.pathname.split('/').pop(), password:d.password }); location.href='/app'; });`, true);
exports.invite = (cfg, email) => layout(cfg, 'Join your team', `<h1>Join your team</h1><p class="muted">You were invited as <strong>${h(email)}</strong>.</p>
  <form id="f" class="card"><label>Your name</label><input name="name" required autocomplete="name"><label>Choose a password (at least 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password">
  <p style="margin-top:16px"><button class="primary" type="submit">Join</button></p><div id="fMsg" class="msg"></div></form>`,
  `form('f', async d=>{ await api('POST','/api/invite/accept',{ ...d, token: location.pathname.split('/').pop() }); location.href='/app'; });`, true);
exports.message = (cfg, text) => layout(cfg, 'Notice', `<h1>${h(cfg.productName)}</h1><div class="card"><p>${h(text)}</p><p><a href="/">Home</a></p></div>`, '', true);

exports.billing = (cfg, me) => {
  const a = me.access, d = s => s ? new Date(s).toLocaleDateString() : '—';
  const state = a.reason === 'owner' ? ['ok', 'Free — this is the service owner’s company.'] : a.reason === 'comped' ? ['ok', 'Free — provided at no charge.']
    : a.reason === 'active' ? ['ok', 'Subscribed' + (me.periodEnd ? ' — renews ' + d(me.periodEnd) : '') + '.'] : a.reason === 'trial' ? ['ok', `Free trial — ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left (ends ${d(me.trialEndsAt)}).`]
    : a.reason === 'past_due' && a.ok ? ['bad', 'Your last payment did not go through. Update your card to keep access.'] : a.reason === 'suspended' ? ['bad', 'This account is suspended. Contact the service owner.']
    : a.reason === 'trial_ended' ? ['bad', 'Your free trial has ended. Subscribe to keep using the app — your data is safe and waiting.'] : ['bad', 'Your subscription is not active. Subscribe to continue — your data is safe and waiting.'];
  const actions = !me.isAdmin ? '<p class="muted">Ask your company’s administrator to manage the subscription.</p>'
    : ['owner','comped'].includes(a.reason) ? '' : !me.billingReady ? '<p class="muted">Payments are not set up on this server yet.</p>'
    : `<p>${a.reason !== 'active' ? `<button class="primary" id="sub">Subscribe — ${h(me.planLabel)}</button> ` : ''}${me.hasSubscription ? '<button id="portal">Manage billing, card and invoices</button>' : ''}</p><div id="bMsg" class="msg"></div>`;
  return layout(cfg, 'Billing', navTop(cfg, me) + `<h1>Billing</h1><p class="muted">${h(me.tenantName)}</p><div class="card"><p><span class="pill ${state[0]}">${a.ok ? 'Access on' : 'Access off'}</span> ${h(state[1])}</p>${actions}
    <p class="muted" style="font-size:13px">Payments are handled by Stripe on its own secure page. Card details never reach this server.</p></div>`,
    logoutJs + `async function go(u){ try{ const r = await api('POST',u,{}); location.href = r.url; }catch(e){ say('bMsg', e.message); } }
    const s=document.getElementById('sub'); if(s) s.onclick=()=>go('/api/billing/checkout'); const p=document.getElementById('portal'); if(p) p.onclick=()=>go('/api/billing/portal');`);
};
exports.account = (cfg, me) => layout(cfg, 'Account', navTop(cfg, me) + `<h1>Account</h1><p class="muted">${h(me.name)} · ${h(me.email)} · ${h(me.tenantName)}${me.isAdmin ? ' · administrator' : ''}</p>
  ${me.isAdmin ? `<div class="card"><h2>Your team</h2><p class="muted">People sign in with company code <strong>${h(me.companyCode)}</strong> and their username. What each person can do inside the app is their role; you can change it later under Admin — Team Roles.</p>
    <h3 style="font-size:15px;margin:14px 0 0">Add a person</h3><form id="add"><div class="row"><div><label>Username</label><input name="username" required autocapitalize="none" placeholder="e.g. sara"></div><div><label>Full name</label><input name="name" required></div></div>
    <div class="row"><div><label>Temporary password (they change it at first sign-in)</label><input name="password" minlength="10" required></div><div><label>Role in the app</label><select name="role"><option value="">Decide later</option>${['Requester','Approver','Procurement','Warehouse','Finance','Sales','Auditor','Admin'].map(r=>`<option>${r}</option>`).join('')}</select></div></div>
    <div class="row"><div><label>Email (optional — lets them reset their own password)</label><input name="email" type="email"></div><div style="flex:0 0 auto"><label><input type="checkbox" name="isAdmin" value="1" style="width:auto"> Can manage the team and billing</label></div></div>
    <p style="margin-top:10px"><button class="primary" type="submit">Add person</button></p><div id="addMsg" class="msg"></div></form>
    <h3 style="font-size:15px;margin:18px 0 0">Or invite by email</h3><form id="inv" class="row"><div><label>Email</label><input name="email" type="email" required></div><div style="flex:0 0 auto"><label><input type="checkbox" name="isAdmin" value="1" style="width:auto"> Administrator</label></div><div style="flex:0 0 auto"><button type="submit">Create invitation link</button></div></form>
    <div id="invMsg" class="msg"></div><div id="team" style="margin-top:14px"></div></div>` : ''}
  <div class="card"><h2>Change your password</h2><form id="pw"><label>Current password</label><input name="current" type="password" required autocomplete="current-password"><label>New password (at least 10 characters)</label><input name="next" type="password" minlength="10" required autocomplete="new-password">
  <p style="margin-top:12px"><button type="submit">Change password</button></p><div id="pwMsg" class="msg"></div></form></div>`,
  logoutJs + `form('pw', async d=>{ await api('POST','/api/auth/password',d); say('pwMsg','Password changed.',true); document.getElementById('pw').reset(); });
  async function loadTeam(){ const box=document.getElementById('team'); if(!box) return; const t = await api('GET','/api/team'), esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    box.innerHTML = '<table><thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Access</th><th></th></tr></thead><tbody>' + t.users.map(u=>'<tr><td>'+esc(u.name)+'</td><td>'+esc(u.username)+'</td><td>'+esc(u.email||'—')+'</td><td>'+(u.disabled?'Switched off':(u.is_admin?'Administrator':'Member'))+(u.must_change_password?' · has not signed in yet':'')+'</td><td>'+
      (u.id===${JSON.stringify(me.userId)}?'(you)':'<button data-u="'+u.id+'" data-a="reset-link">Reset link</button> <button data-u="'+u.id+'" data-a="'+(u.disabled?'enable':'disable')+'">'+(u.disabled?'Switch on':'Switch off')+'</button>')+'</td></tr>').join('') + '</tbody></table><p class="muted">'+t.users.filter(u=>!u.disabled).length+' of '+t.maxUsers+' people.</p><div id="teamMsg" class="msg"></div>';
    box.querySelectorAll('button[data-u]').forEach(b=>b.onclick=async()=>{ const r = await api('POST','/api/team/'+b.dataset.u+'/'+b.dataset.a,{}); if(r.link){ say('teamMsg','Give them this link to choose a new password (valid 24 hours): '+r.link, true); return; } loadTeam(); }); }
  form('add', async d=>{ const r = await api('POST','/api/team/users',{ username:d.username, name:d.name, password:d.password, email:d.email, role:d.role, isAdmin:!!d.isAdmin }); say('addMsg','Added. They sign in with company code '+r.companyCode+', username '+r.username+' and the temporary password, then choose their own.', true); document.getElementById('add').reset(); loadTeam(); });
  form('inv', async d=>{ const r = await api('POST','/api/team/invite',{ email:d.email, isAdmin:!!d.isAdmin }); say('invMsg','Send this link to them (valid 7 days): '+r.link, true); document.getElementById('inv').reset(); loadTeam(); });
  loadTeam().catch(()=>{});`);
exports.owner = cfg => layout(cfg, 'Owner console', `<nav class="top"><strong>${h(cfg.productName)} — owner console</strong><span><a href="/app">Open the app</a> · <a href="/account">Account</a></span></nav>
  <h1>Your customers</h1><p class="muted">Every company using the service. Your own company is always free. “Free” gives a company access without paying; “Suspend” stops it.</p><div id="sum" class="card"></div>
  <div class="card"><h2>Set up a company for a customer</h2><p class="muted">They start with username <strong>admin</strong> and the initial password, and must choose their own at first sign-in. Then they add their people, rights and approvals.</p>
  <form id="nc" class="row"><div><label>Company name</label><input name="name" required></div><div><label>Company code (optional)</label><input name="code" placeholder="e.g. acme" autocapitalize="none"></div><div style="flex:0 0 auto"><label><input type="checkbox" name="comped" value="1" style="width:auto"> Free</label></div><div style="flex:0 0 auto"><button class="primary" type="submit">Create</button></div></form><div id="ncMsg" class="msg"></div></div>
  <div class="card" style="overflow-x:auto"><div id="list">Loading…</div><div id="lMsg" class="msg"></div></div>`,
  `const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), d=s=>s?new Date(s).toLocaleDateString():'—';
  async function load(){ const r = await api('GET','/api/owner/tenants'), t = r.tenants, n = f=>t.filter(f).length;
    document.getElementById('sum').innerHTML = '<strong>'+t.length+'</strong> companies · <strong>'+n(x=>x.access.reason==='active')+'</strong> paying · <strong>'+n(x=>x.access.reason==='trial')+'</strong> on trial · <strong>'+n(x=>x.access.reason==='comped')+'</strong> free · <strong>'+n(x=>!x.access.ok)+'</strong> without access' + (r.freeDb ? '<p class="msg err">Render free database: <strong>'+r.freeDb.daysLeft+'</strong> days left. Render deletes free databases 30 days after they are created (then 14 days’ grace) — move the database to a paid plan in Render before then, or every company’s data is lost.</p>' : '');
    document.getElementById('list').innerHTML = '<table><thead><tr><th>Company</th><th>Code</th><th>Database</th><th>Admin</th><th>People</th><th>Status</th><th>Trial / renews</th><th></th></tr></thead><tbody>' + t.map(x=>'<tr><td>'+esc(x.name)+(x.owner?' <span class="pill ok">you</span>':'')+(x.licenceKey && !x.owner ? '<br><span class="muted">'+(x.editionUntil && x.editionUntil >= new Date().toISOString().slice(0,10) ? 'Enterprise until '+esc(x.editionUntil) : 'Community')+' · <span class="mono">'+esc(x.licenceKey)+'</span></span>' : '')+'</td><td>'+esc(x.code||'')+'</td><td class="muted">'+esc(x.dbName||'')+'</td><td>'+esc(x.adminEmail||'')+'</td><td>'+x.users+'</td><td><span class="pill '+(x.access.ok?'ok':'bad')+'">'+esc(x.access.reason)+'</span></td><td>'+d(x.status==='active'?x.periodEnd:x.trialEndsAt)+'</td><td>'+
      (x.owner?'':'<button data-t="'+x.id+'" data-k="comped" data-v="'+(x.comped?0:1)+'">'+(x.comped?'Stop free':'Make free')+'</button> <button data-t="'+x.id+'" data-k="suspended" data-v="'+(x.suspended?0:1)+'">'+(x.suspended?'Unsuspend':'Suspend')+'</button> <button data-t="'+x.id+'" data-k="extendTrialDays" data-v="14">+14 days trial</button> ')+(x.licenceKey && !x.owner ? '<button data-e="'+x.id+'" data-d="30">Payment received: Enterprise +30 days</button> <button data-e="'+x.id+'" data-d="0">Stop Enterprise</button> ' : '')+'<button data-r="'+x.id+'">Admin reset link</button></td></tr>').join('') + '</tbody></table>';
    document.querySelectorAll('button[data-t]').forEach(b=>b.onclick=async()=>{ await api('POST','/api/owner/tenants/'+b.dataset.t,{ [b.dataset.k]: Number(b.dataset.v) }); load(); });
    document.querySelectorAll('button[data-e]').forEach(b=>b.onclick=async()=>{ try{ const r = await api('POST','/api/owner/companies/'+b.dataset.e+'/enterprise',{ days:Number(b.dataset.d) }); say('lMsg', r.message, true); load(); }catch(e){ say('lMsg', e.message); } });
    document.querySelectorAll('button[data-r]').forEach(b=>b.onclick=async()=>{ const r = await api('POST','/api/owner/tenants/'+b.dataset.r+'/reset-admin',{}); say('lMsg','Reset link for '+r.username+' at '+r.companyCode+' (valid 24 hours): '+r.link, true); }); }
  form('nc', async d=>{ const r = await api('POST','/api/owner/tenants',{ name:d.name, code:d.code, comped:!!d.comped }); say('ncMsg','Created. Give them: sign-in page '+r.loginUrl+' · company code '+r.companyCode+' · username '+r.username+' · password '+r.password+' (they must change it at first sign-in).', true); document.getElementById('nc').reset(); load(); });
  load().catch(e=>{ document.getElementById('list').textContent = e.message; });`);
/* ---- the public website ---- */
const SITE_CSS = `.site{max-width:1080px;margin:0 auto;padding:0 20px}.sitenav{display:flex;justify-content:space-between;align-items:center;padding:18px 0;gap:12px;flex-wrap:wrap}
.sitenav a{color:var(--text);text-decoration:none;margin-left:16px}.sitenav .brand{font-weight:700;font-size:18px;margin:0}.sitenav .btn.primary{color:#fff}
.hero{padding:44px 0 22px}.hero h1{font-size:40px;line-height:1.15;margin:0 0 12px}.hero p{font-size:18px;max-width:660px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}.grid .card{margin:0}.grid h3,.card h3{margin:0 0 6px;font-size:16px}
.steps li{margin:8px 0}.price{font-size:28px;font-weight:700;margin:6px 0}.faq dt{font-weight:600;margin-top:12px}.faq dd{margin:4px 0 0;color:var(--muted)}
footer.sitefoot{border-top:1px solid var(--border);margin-top:40px;padding:20px 0;color:var(--muted);font-size:13px;display:flex;gap:16px;flex-wrap:wrap}footer.sitefoot a{color:var(--muted)}
.legal h2{margin-top:18px}.note{border-left:3px solid var(--accent);padding:8px 12px;background:var(--card)}`;
const site = (cfg, title, body, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#2f9e6d"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>${h(title)} — ${h(cfg.productName)}</title>
<meta name="description" content="${h(cfg.productName)} is an online ERP — purchasing, sales, stock, manufacturing, accounting, payroll and HR — with each company’s books in its own database."><style>${CSS}${SITE_CSS}</style></head>
<body><div class="site"><nav class="sitenav"><a class="brand" href="/">◧ ${h(cfg.productName)}</a><span><a href="/features">Features</a><a href="/pricing">Pricing</a><a href="/login">Sign in</a><a class="btn primary" href="/signup">${cfg.mode === 'website' ? 'Get Ledgerline' : 'Start free trial'}</a></span></nav>
${body}<footer class="sitefoot"><span>© ${new Date().getFullYear()} ${h(cfg.productName)}</span><a href="/features">Features</a><a href="/pricing">Pricing</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a></footer></div><script>${JS}${script}</script></body></html>`;
const AREAS = [
  ['Buy, sell and keep stock', 'Purchase requests to orders, goods receipts and supplier invoices; sales orders, deliveries and invoices; stock in every location, with quality inspection.'],
  ['Accounting that adds up', 'A full ledger with your country’s tax, many currencies at the day’s rate, bank statements, cheques, fixed assets, budgets and the reports auditors ask for.'],
  ['Payroll and HR', 'Employees, leave, attendance from fingerprint and face devices, overtime, income tax and social contributions for your country, payslips and final settlements.'],
  ['Approvals on everything', 'Requests, orders, invoices, payments, payroll and leave go through the rules you set — by amount and role, in as many levels as you need.'],
  ['Your country, built in', 'Choose your country and its sales tax, withholding tax and payroll rules come with it — ready-made for Pakistan, India, the UK, the Gulf and the US, and researched with sources for anywhere else.'],
  ['Add-ons designed by AI', 'Describe what you need — a CRM, a maintenance log, a project tracker — and the AI designs it for you to approve. Print layouts too: show it a photo of your form.']];
exports.landing = cfg => site(cfg, 'Online ERP for growing companies', `<section class="hero"><h1>Run your whole company in one place.</h1>
  <p class="muted">Purchasing, sales, stock, manufacturing, full accounting, payroll and HR — in your browser. Every company’s books live in their own private database.</p>
  <p><a class="btn primary" href="/signup">${cfg.mode === 'website' ? 'Get Ledgerline — the Community edition is free' : 'Start your ' + cfg.trialDays + '-day free trial'}</a> &nbsp; <a class="btn" href="/features">See what’s inside</a></p></section>
  <section class="grid">${AREAS.map(([t,d])=>`<div class="card"><h3>${h(t)}</h3><p class="muted">${h(d)}</p></div>`).join('')}</section>
  <section class="card" style="margin-top:20px"><h2>How it works</h2><ol class="steps">${cfg.mode === 'website' ? '<li>Ask for Ledgerline with the form — we set up your company, with your country’s taxes, and send you your sign-in details.</li><li>Sign in from any browser — on a computer or a phone — and choose your own password straight away. You can install it like an app, too.</li><li>Upgrade to Enterprise whenever you need accounting and payroll — your licence key stays the same every time you renew.</li></ol><ol class="steps" style="display:none">' : ''}<li>Sign up with your company’s name and country — that creates your company’s own database, with your country’s taxes.</li>
  <li>Sign in as <strong>admin</strong> with the password <strong>admin</strong>, and choose your own password straight away.</li><li>Add your people, products, customers and suppliers — or import them from spreadsheets — and start working.</li></ol>
  <p><a class="btn primary" href="/signup">Create my company</a></p></section>`);
exports.features = cfg => site(cfg, 'Features', `<section class="hero"><h1>Everything a company runs on</h1><p class="muted">One system, one login, every department — with the controls an accountant and an auditor expect.</p></section>
  <div class="grid">${[
    ['Purchasing', 'Requisitions, purchase orders with approvals, goods receipts, three-way match, supplier invoices, landed costs, returns.'],
    ['Sales', 'Quotations and sales orders, pricing rules and discounts, deliveries, invoices, credit notes, customer statements.'],
    ['Inventory and quality', 'Locations, stock in quality inspection or blocked, inspection plans, valuation at moving average or standard price.'],
    ['Manufacturing', 'Bills of materials, planning, production orders and the costs they carry.'],
    ['Accounting', 'General ledger, receivables and payables, bank reconciliation, cheque register with post-dated cheques, fixed assets, accruals, budgets, period closing.'],
    ['Tax', 'Sales tax or VAT for your country, withholding tax on supplier payments with filer and non-filer rates, tax returns and registers.'],
    ['Multi-currency', 'Buy and sell in any currency; books stay in yours, converted at the day’s rate, with exchange gains and losses booked for you.'],
    ['Payroll', 'Income tax by your country’s bands, social contributions, overtime, 13th-month pay, gratuity, payslips and bank postings.'],
    ['HR', 'Employees, leave with approvals, attendance from devices or the app, final settlements.'],
    ['Controls', 'Roles, approvals, segregation of duties, an audit trail of every change, and salaries visible only to those who should see them.'],
    ['Printing', 'Every document, cheque, voucher and payslip prints — and the AI redesigns any layout from a description or a photo.'],
    ['Import and export', 'Bring your data in from spreadsheets and take it out whenever you like.']].map(([t,d])=>`<div class="card"><h3>${h(t)}</h3><p class="muted">${h(d)}</p></div>`).join('')}</div>
  <p style="margin-top:20px"><a class="btn primary" href="/signup">${cfg.mode === 'website' ? 'Get Ledgerline' : 'Start your free trial'}</a></p>`);
exports.pricing = cfg => site(cfg, 'Pricing', `<section class="hero"><h1>Simple pricing</h1><p class="muted">One subscription per company — every module, every role, your own database.</p></section>
  <div class="grid"><div class="card"><h3>Free trial</h3><p class="price">${cfg.trialDays} days</p><p class="muted">Everything included. No card needed.</p><p><a class="btn primary" href="/signup">Start free</a></p></div>
  <div class="card"><h3>Subscription</h3><p class="price">${h(cfg.priceText)}</p><p class="muted">Billed monthly by card. Cancel any time — your data stays yours to export.</p><p><a class="btn" href="/signup">Start with a trial</a></p></div></div>
  <dl class="faq card" style="margin-top:14px"><dt>Is my data separate from other companies’?</dt><dd>Yes. Each company has its own database.</dd>
  <dt>Can I take my data out?</dt><dd>Yes — Import / Export, at any time.</dd><dt>What happens when the trial ends?</dt><dd>Subscribe to keep working. Until you do, the app is locked but your data is kept.</dd>
  <dt>Do my staff need email addresses?</dt><dd>No. Your administrator adds people with a username and password, and resets them when needed.</dd></dl>`);
const legal = (cfg, title, sections) => site(cfg, title, `<div class="legal"><h1>${h(title)}</h1><p class="note">This is a starting template. Have a lawyer review and complete it before you sell the service.</p>${sections.map(([t,p])=>`<h2>${h(t)}</h2><p>${h(p)}</p>`).join('')}<p class="muted">Last updated: ${new Date().toISOString().slice(0,10)}</p></div>`);
exports.terms = cfg => legal(cfg, 'Terms of service', [['The service', cfg.productName + ' provides online business software by subscription. These terms apply to everyone who uses it.'],
  ['Your account', 'You are responsible for your users, their passwords and what they do in your company’s account.'], ['Your data', 'Your company’s data belongs to you. You can export it at any time.'],
  ['Payment', 'Subscriptions are billed monthly in advance. If a payment fails, access may be suspended after a grace period; your data is kept.'],
  ['Acceptable use', 'Do not use the service for anything unlawful, or try to reach other customers’ data.'], ['Tax and legal figures', 'Tax rates and payroll rules in the software are provided to help you; check them with your adviser. You remain responsible for your filings.'],
  ['Changes and ending', 'We may update these terms with notice. You may cancel at any time.']]);
exports.privacy = cfg => legal(cfg, 'Privacy policy', [['What we keep', 'Your company’s business data, your users’ names, usernames, optional email addresses and passwords (stored only as secure hashes), and billing details held by our payment processor.'],
  ['How it is used', 'Only to provide the service to you. We do not sell your data.'], ['Where it is kept', 'In a separate database for each company, with our hosting provider.'],
  ['AI features', 'When you use AI features, the text you send goes to the AI provider your company chooses.'], ['Your rights', 'You can export or ask us to delete your company’s data.'], ['Contact', 'Write to us at the address on our website.']]);
exports.signup = cfg => site(cfg, 'Start your free trial', `<div style="max-width:460px;margin:0 auto"><h1>Start your free trial</h1><p class="muted">${cfg.trialDays} days free. No card needed.</p>
  <form id="f" class="card"><label>Company name</label><input name="company" required minlength="2" maxlength="80" autocomplete="organization">
  <label>Country</label><select name="country" required><option value="">Choose…</option>${Object.entries(COUNTRIES).sort((a,b)=>a[1].name.localeCompare(b[1].name)).map(([c,x])=>`<option value="${c}">${h(x.name)}</option>`).join('')}</select>
  <label>Your email <span class="muted">(optional — for billing, and to reset your password by email)</span></label><input name="email" type="email" autocomplete="email">
  <p style="margin-top:16px"><button class="primary" type="submit">Create my company</button></p><div id="fMsg" class="msg"></div></form>
  <p class="muted">You’ll be signed in as <strong>admin</strong> (password <strong>admin</strong>) and asked to choose your own password straight away.</p><p class="muted">Already have an account? <a href="/login">Sign in</a></p></div>`,
  `form('f', async d=>{ if(!d.email) delete d.email; await api('POST','/api/auth/signup',d); location.href='/welcome'; });`);
exports.forgot = (cfg, emailReady) => layout(cfg, 'Forgot password', `<h1>Forgot your password?</h1>
  <form id="r" class="card"><h2>Use a recovery code</h2><p class="muted">Administrators get recovery codes when they first choose their password. Each works once.</p>
  <label>Company code</label><input name="company" required autocapitalize="none"><label>Username</label><input name="login" required autocapitalize="none" value="admin">
  <label>Recovery code</label><input name="code" required autocapitalize="characters" autocomplete="one-time-code" placeholder="XXXX-XXXX"><label>New password (at least 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password">
  <p style="margin-top:14px"><button class="primary" type="submit">Reset and sign in</button></p><div id="rMsg" class="msg"></div></form>
  <form id="f" class="card"><h2>Email me a link</h2><label>Company code <span class="muted">(blank if you use your email)</span></label><input name="company" autocapitalize="none"><label>Username or email</label><input name="login" required autocapitalize="none">
  <p style="margin-top:14px"><button type="submit">Send me a reset link</button></p><div id="fMsg" class="msg"></div>
  <p class="muted">${emailReady ? 'If your account has an email address, a link to choose a new password is sent to it. It works for one hour.' : 'Email is not set up on this server yet, so use a recovery code instead.'}</p></form>
  <p class="muted">Staff: your company’s administrator can set a new password for you under Account → Your team.</p><p><a href="/login">Back to sign in</a></p>`,
  `form('r', async d=>{ await api('POST','/api/auth/recover',d); location.href='/app'; });
  form('f', async d=>{ await api('POST','/api/auth/forgot',d); say('fMsg','If that account exists and has an email address, a reset link is on its way. If nothing arrives, use a recovery code or ask your administrator.', true); });`, true);
exports.welcome = (cfg, me) => layout(cfg, 'Welcome', `<h1>Welcome${me.name && me.name!=='Administrator' ? ', ' + h(me.name) : ''}</h1>
  <p class="muted">You signed in with the starting password. Choose your own now — the starting one stops working.</p>
  <div class="card"><p>Your company code: <strong style="font-size:18px">${h(me.companyCode)}</strong></p><p class="muted">Everyone in your company signs in with this code, their username and their password.</p></div>
  <form id="f" class="card">${me.isAdmin && me.isOwner ? `<label>Your company’s name</label><input name="companyName" value="${h(me.tenantName)}">` : ''}
  <label>Your name</label><input name="name" value="${h(me.name === 'Administrator' ? '' : me.name)}" autocomplete="name">
  <label>Your email <span class="muted">(optional — so you can also reset your password by email)</span></label><input name="email" type="email" value="${h(me.email || '')}" autocomplete="email">
  <label>New password (at least 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password"><label>Type it again</label><input name="again" type="password" minlength="10" required autocomplete="new-password">
  <p style="margin-top:16px"><button class="primary" type="submit">Save and continue</button></p><div id="fMsg" class="msg"></div></form><div id="codes"></div>`,
  `form('f', async d=>{ if(d.password!==d.again) throw new Error('The two passwords are different.'); const body = { password:d.password, name:d.name, email:d.email }; if(d.companyName) body.companyName = d.companyName;
    const r = await api('POST','/api/auth/first-setup', body);
    if(!(r.recoveryCodes && r.recoveryCodes.length)){ location.href='/app'; return; }
    document.getElementById('f').style.display='none'; const box = document.getElementById('codes'); box.className = 'card';
    const t = document.createElement('h2'); t.textContent = 'Save your recovery codes'; const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'If you forget your password and have no email set up, each code lets you choose a new one — once. Write them down or print them, and keep them away from your computer.';
    const pre = document.createElement('pre'); pre.style.cssText = 'font-size:17px;line-height:1.9'; pre.textContent = r.recoveryCodes.join('\\n');
    const a = document.createElement('a'); a.className = 'btn primary'; a.href = '/app'; a.textContent = 'I’ve saved them — continue'; box.append(t, p, pre, a); });`, true);
/* ---- editions: desktop first start, the website's request form, the desktop licence page, the owner's licence console ---- */
const countryOpts = byName => Object.entries(COUNTRIES).sort((a,b)=>a[1].name.localeCompare(b[1].name)).map(([c,x])=>`<option value="${byName ? h(x.name) : c}">${h(x.name)}</option>`).join('');
exports.setup = cfg => layout(cfg, 'Set up Ledgerline', `<h1>Welcome to ${h(cfg.productName)}</h1><p class="muted">Two questions and you’re ready. Your company’s data stays on this computer.</p>
  <form id="f" class="card"><label>Your company’s name</label><input name="company" required minlength="2" maxlength="80" autocomplete="organization">
  <label>Country</label><select name="country" required><option value="">Choose…</option>${countryOpts(false)}</select>
  <p style="margin-top:16px"><button class="primary" type="submit">Set up my company</button></p><div id="fMsg" class="msg"></div></form>
  <p class="muted">You’ll be signed in as <strong>admin</strong> (password <strong>admin</strong>) and asked to choose your own password straight away.</p>`,
  `form('f', async d=>{ await api('POST','/api/setup',d); location.href='/welcome'; });`, true);
exports.request = cfg => site(cfg, 'Get Ledgerline', `<div style="max-width:520px;margin:0 auto"><h1>Get Ledgerline</h1>
  <p class="muted">Tell us about your company and we’ll set Ledgerline up for you and send you your sign-in details. The Community edition is free; Enterprise adds accounting, payroll and more.</p>
  <form id="f" class="card"><label>Your name</label><input name="name" required minlength="2" autocomplete="name"><label>Company</label><input name="company" required minlength="2" autocomplete="organization">
  <label>Country</label><select name="country"><option value="">Choose…</option>${countryOpts(true)}</select>
  <label>Email</label><input name="email" type="email" autocomplete="email"><label>Phone or WhatsApp</label><input name="phone" autocomplete="tel">
  <label>Anything we should know? <span class="muted">(optional)</span></label><textarea name="message" rows="3"></textarea>
  <p style="margin-top:16px"><button class="primary" type="submit">Send my request</button></p><div id="fMsg" class="msg"></div></form>
  <div id="done" class="card" style="display:none"><h2>Thank you!</h2><p>We’ve received your request and will be in touch soon with your sign-in details.</p></div></div>`,
  `form('f', async d=>{ await api('POST','/api/request',d); document.getElementById('f').style.display='none'; document.getElementById('done').style.display='block'; });`);
exports.licence = (cfg, st, admin) => layout(cfg, 'Licence', `<nav class="top"><strong>◧ ${h(cfg.productName)}</strong><a href="/app">Back to Ledgerline</a></nav>
  <h1>Your edition: ${st.edition === 'enterprise' ? 'Enterprise' : 'Community'}</h1>
  <div class="card">${st.edition === 'enterprise' ? `<p><strong>Enterprise is active</strong>${st.customer ? ' for ' + h(st.customer) : ''} until <strong>${h(st.paidUntil)}</strong> — ${st.daysLeft} day${st.daysLeft === 1 ? '' : 's'} left.</p>`
    : st.expired ? `<p><strong>Enterprise ended on ${h(st.paidUntil)}.</strong> Accounting, payroll and the other Enterprise features are hidden — nothing has been deleted. Renew to bring them back.</p>`
    : `<p>You’re using the free <strong>Community</strong> edition. Enterprise adds accounting, payroll, the AI features and the audit trail — your existing data appears there straight away.</p>`}
    ${st.clockProblem ? '<p class="msg err">This computer’s clock seems to have been turned back. Set the correct date and time, then press Check now.</p>' : ''}
    ${st.lastCheck ? `<p class="muted">Last checked ${h(String(st.lastCheck).slice(0,16).replace('T',' '))}${st.lastError ? ' — ' + h(st.lastError) : ''}</p>` : ''}</div>
  ${admin ? `<form id="k" class="card"><h2>Licence key</h2><label>The key you received</label><input name="key" value="${h(st.key || '')}" placeholder="LLE-XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" required>
    <p style="margin-top:12px"><button class="primary" type="submit">Activate</button> ${st.key ? '<button type="button" id="chk">Check now</button>' : ''}</p><div id="kMsg" class="msg"></div>
    <p class="muted">When you pay again your key stays the same — Ledgerline picks up the renewal by itself whenever this computer is online.</p></form>
    <form id="o" class="card"><h2>No internet? Use an offline code</h2><p class="muted">Give the seller this computer’s ID: <strong class="mono">${h(st.machine || '')}</strong></p>
    <label>Offline code</label><textarea name="code" rows="3" required></textarea><p style="margin-top:12px"><button type="submit">Use the code</button></p><div id="oMsg" class="msg"></div></form>`
    : '<p class="muted">Only an administrator can change the licence.</p>'}
  ${cfg.licenseServer ? `<p class="muted">Buy or renew Enterprise: <a href="${h(cfg.licenseServer)}/signup" target="_blank" rel="noopener">${h(cfg.licenseServer.replace(/^https?:\/\//, ''))}</a></p>` : ''}`,
  `form('k', async d=>{ await api('POST','/api/licence/activate',d); location.reload(); }); form('o', async d=>{ await api('POST','/api/licence/offline',d); location.reload(); });
  const c = document.getElementById('chk'); if(c) c.onclick = async()=>{ c.disabled = true; try{ await api('POST','/api/licence/refresh',{}); location.reload(); }catch(e){ say('kMsg', e.message); c.disabled = false; } };`, true);
exports.licences = cfg => layout(cfg, 'Licences', `<nav class="top"><strong>◧ ${h(cfg.productName)} — owner</strong><a href="/account">Account</a></nav>
  <h1>Licences</h1><div id="pk" class="card muted">Loading…</div>
  <form id="n" class="card"><h2>New Enterprise licence</h2><div class="row2"><div><label>Customer</label><input name="customer" required></div><div><label>Email</label><input name="email" type="email"></div></div>
  <div class="row2"><div><label>Phone</label><input name="phone"></div><div><label>Days paid now (0 = not yet)</label><input name="days" type="number" value="${cfg.licenceDays}" min="0"></div></div>
  <div class="row2"><div><label>Amount received (optional)</label><input name="amount"></div><div><label>Computers allowed</label><input name="maxMachines" type="number" value="${cfg.maxMachines}" min="1"></div></div>
  <p style="margin-top:12px"><button class="primary" type="submit">Create the licence</button></p><div id="nMsg" class="msg"></div></form>
  <div class="card"><h2>All licences</h2><div id="list">Loading…</div><div id="code"></div></div><div class="card"><h2>Requests from the website</h2><div id="reqs">Loading…</div></div>`,
  `const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  async function load(){
    const r = await api('GET','/api/owner/licences'), q = await api('GET','/api/owner/requests'), today = new Date().toISOString().slice(0,10);
    document.getElementById('pk').innerHTML = '<strong>Public key for building Ledgerline.exe</strong> (set it as LICENSE_PUBLIC_KEY when you build — it lets the app trust this website’s licences):<br><code style="word-break:break-all">'+esc(r.publicKey)+'</code><br>Licence service: <code>'+esc(r.server)+'</code>'
      + (r.keySource === 'database' ? '<p class="msg err">The signing key is kept only in this database. If the database is ever lost (Render deletes free databases after 30 days), copies of Ledgerline built with this key will stop accepting renewals. Create keys with <code>node tools/make-keys.js</code> and put them in Render’s environment (LICENSE_PRIVATE_KEY, LICENSE_PUBLIC_KEY) before you build the app for customers.</p>' : '')
      + (r.freeDbDaysLeft != null ? '<p class="msg err">Render free database: <strong>'+r.freeDbDaysLeft+'</strong> days left. Licences and requests are kept in it — move it to a paid plan before then.</p>' : '');
    document.getElementById('list').innerHTML = r.licences.length ? '<table><thead><tr><th>Key</th><th>Customer</th><th>Paid until</th><th>Computers</th><th></th></tr></thead><tbody>' + r.licences.map(l => '<tr><td class="mono">'+esc(l.key)+'</td><td>'+esc(l.customer)+(l.email ? '<br><span class="muted">'+esc(l.email)+'</span>' : '')+'</td><td>'
      + (l.revoked ? '<span class="msg err">withdrawn</span>' : l.paid_until ? esc(l.paid_until)+(l.paid_until >= today ? ' ✓' : ' (ended)') : 'not paid')+'</td><td>'+l.machines+' of '+l.max_machines+'</td><td>'
      + '<button data-a="payment" data-k="'+esc(l.key)+'">Payment received: +${cfg.licenceDays} days</button> <button data-a="offline-code" data-k="'+esc(l.key)+'">Offline code</button> <button data-a="reset-machines" data-k="'+esc(l.key)+'">Reset computers</button> <button data-a="'+(l.revoked ? 'restore' : 'revoke')+'" data-k="'+esc(l.key)+'">'+(l.revoked ? 'Restore' : 'Withdraw')+'</button></td></tr>').join('') + '</tbody></table>' : '<p class="muted">No licences yet.</p>';
    document.getElementById('reqs').innerHTML = q.requests.length ? '<table><thead><tr><th>When</th><th>Who</th><th>Contact</th><th>Message</th><th></th></tr></thead><tbody>' + q.requests.map(x => '<tr><td>'+esc(String(x.created_at).slice(0,10))+'</td><td>'+esc(x.name)+'<br><span class="muted">'+esc(x.company)+(x.country ? ', '+esc(x.country) : '')+'</span></td><td>'+esc(x.email)+'<br>'+esc(x.phone)+'</td><td>'+esc(x.message)+'</td><td>'+(x.handled ? 'done' : '<button data-r="'+esc(x.id)+'">Mark done</button>')+'</td></tr>').join('') + '</tbody></table>' : '<p class="muted">No requests yet.</p>';
    document.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { const a = b.dataset.a, k = b.dataset.k, body = {};
      if(a === 'payment'){ body.amount = prompt('Amount received (optional)') || ''; }
      if(a === 'offline-code'){ body.machine = (prompt('The customer’s computer ID (shown on their Licence page) — or leave blank') || '').trim(); }
      if(['revoke','reset-machines'].includes(a) && !confirm(a === 'revoke' ? 'Withdraw this licence? Enterprise stops on their computer at the next check.' : 'Let this key be used on new computers?')) return;
      const res = await api('POST','/api/owner/licences/'+k+'/'+a, body);
      if(a === 'offline-code') document.getElementById('code').innerHTML = '<p><strong>Offline code for '+esc(k)+'</strong> (paid until '+esc(res.paidUntil || '—')+'):</p><textarea rows="4" style="width:100%" readonly>'+esc(res.code)+'</textarea>';
      else load(); });
    document.querySelectorAll('[data-r]').forEach(b => b.onclick = async () => { await api('POST','/api/owner/requests/'+b.dataset.r+'/handled',{}); load(); });
  }
  form('n', async d=>{ const r = await api('POST','/api/owner/licences', d); say('nMsg', 'Licence created: ' + r.key + (r.paidUntil ? ' — paid until ' + r.paidUntil : ''), true); load(); });
  load();`);
const LOGIN_COMPANY = '<label>Company code <span class="muted">(leave blank if you sign in with your email)</span></label><input name="company" autocomplete="organization" autocapitalize="none">';
const loginBase = exports.login;
exports.login = cfg => { const html = loginBase(cfg); return cfg.mode === 'desktop' ? html.replace(LOGIN_COMPANY, '<input type="hidden" name="company" value="">') : html; };
const pricingHosted = exports.pricing;
exports.pricing = cfg => cfg.mode !== 'website' ? pricingHosted(cfg) : site(cfg, 'Pricing', `<section class="hero"><h1>Simple pricing</h1><p class="muted">Start free. Upgrade when you need accounting and payroll — your data is already there.</p></section>
  <div class="grid"><div class="card"><h3>Community</h3><p class="price">Free</p><p class="muted">Purchasing, sales, stock, manufacturing, quality, approvals, HR and attendance, printing, import and export.</p><p><a class="btn primary" href="/signup">Get Ledgerline</a></p></div>
  <div class="card"><h3>Enterprise</h3><p class="price">${h(cfg.priceText)}</p><p class="muted">Everything in Community, plus accounting and tax, payroll, the AI features and the audit trail. Paid monthly; your licence key stays the same when you renew.</p><p><a class="btn" href="/signup">Ask about Enterprise</a></p></div></div>`);

/* ---- server mode: the customer's licence page is information only; the owner records payments ---- */
const licenceDesktop = exports.licence;
exports.licence = (cfg, st, admin) => cfg.mode !== 'server' ? licenceDesktop(cfg, st, admin) : layout(cfg, 'Licence', `<nav class="top"><strong>◧ ${h(cfg.productName)}</strong><a href="/app">Back to Ledgerline</a></nav>
  <h1>Your edition: ${st.edition === 'enterprise' ? 'Enterprise' : 'Community'}</h1>
  <div class="card">${st.edition === 'enterprise' ? `<p><strong>Enterprise is active</strong> until <strong>${h(st.paidUntil)}</strong> — ${st.daysLeft} day${st.daysLeft === 1 ? '' : 's'} left.</p>`
    : st.expired ? `<p><strong>Enterprise ended on ${h(st.paidUntil)}.</strong> Accounting, payroll and the other Enterprise features are hidden — nothing has been deleted. They come back as soon as your payment is recorded.</p>`
    : '<p>You’re using the free <strong>Community</strong> edition. Enterprise adds accounting, payroll, the AI features and the audit trail.</p>'}
    <p>Your licence key: <strong class="mono">${h(st.key || '')}</strong> — it stays the same every time you renew. Quote it when you pay; there is nothing to enter here.</p></div>
  ${cfg.salesUrl ? `<p class="muted">Buy or renew Enterprise: <a href="${h(cfg.salesUrl)}/signup" target="_blank" rel="noopener">${h(cfg.salesUrl.replace(/^https?:\/\//, ''))}</a></p>` : ''}`, '', true);
exports.unlock = cfg => layout(cfg, 'Ledgerline is locked', `<h1>Ledgerline is locked</h1>
  <div class="card"><p>Ledgerline’s program files have changed since the owner last confirmed them, so it has stopped to protect your data.</p>
  <p>The owner can unlock it: a code is sent to the owner’s email. It works once, for ${cfg.otpMinutes} minutes.</p>
  <p><button class="primary" type="button" id="send">Email the owner a code</button></p>
  <form id="f" style="display:none"><label>Code from the email</label><input name="code" inputmode="numeric" autocomplete="one-time-code" required><p style="margin-top:12px"><button type="submit">Confirm the change and unlock</button></p></form><div id="fMsg" class="msg"></div></div>`,
  `document.getElementById('send').onclick = async () => { try{ const r = await api('POST','/api/unlock/send',{}); document.getElementById('f').style.display='block'; say('fMsg','A code was sent to '+r.sentTo+'.', true); }catch(e){ say('fMsg', e.message); } };
  form('f', async d=>{ await api('POST','/api/unlock/verify',d); location.href='/login'; });`, true);

/* ---- the owner console also lists AI requests that were refused ---- */
const ownerBase = exports.owner;
exports.owner = cfg => ownerBase(cfg).replace('</body>', `<div class="wrap"><div class="card"><h2>AI requests that were refused</h2><p class="muted">Ledgerline’s AI only does Ledgerline work. Requests that tried something else are listed here.</p><div id="aiRef">Loading…</div></div></div>
<script>(async()=>{ const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  try{ const r = await (await fetch('/api/owner/ai-refusals', { credentials:'same-origin' })).json(); document.getElementById('aiRef').innerHTML = (r.refusals || []).length ? '<table><thead><tr><th>When</th><th>Company</th><th>For</th><th>Why</th><th>What was asked</th></tr></thead><tbody>' + r.refusals.map(x => '<tr><td>'+e(String(x.created_at).slice(0,16).replace('T',' '))+'</td><td>'+e(x.company)+'</td><td>'+e(x.purpose)+'</td><td>'+e(x.category)+'</td><td>'+e(x.excerpt)+'</td></tr>').join('') + '</tbody></table>' : '<p class="muted">None.</p>'; }catch(err){ document.getElementById('aiRef').textContent = 'Could not load.'; } })();</script></body>`);
