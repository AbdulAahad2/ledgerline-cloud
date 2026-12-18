/* Runs after the ERP. Replaces the code-based Custom Addons page with the AI add-on builder, and adds the account
   link and trial notice. Customers describe what they need; the AI designs it; they read a plain-English preview and
   install it. They never see or edit code — add-ons are definitions, built only by the AI and checked by the server. */
(function(){
  'use strict';
  var C = window.LL_CONFIG || {}, api = window.LL_API, H = esc;
  function topbar(){
    var right = document.querySelector('#topbar .right');
    if(right && !document.getElementById('accountBtn')){ var a = document.createElement('a'); a.id = 'accountBtn'; a.href = '/account'; a.textContent = 'Account'; a.className = 'ghost'; a.style.cssText = 'margin-right:8px;font-size:13px;text-decoration:none;padding:6px 10px;border:1px solid var(--border);border-radius:8px;color:inherit'; right.insertBefore(a, right.firstChild); }
    var acc = C.access || {};
    if((acc.reason === 'trial' || acc.warning) && !document.getElementById('trialBanner')){
      var b = document.createElement('div'); b.id = 'trialBanner'; b.className = 'banner'; b.style.margin = '12px 24px 0';
      b.innerHTML = acc.reason === 'trial' ? 'Free trial — ' + Number(acc.daysLeft) + ' day' + (acc.daysLeft === 1 ? '' : 's') + ' left. <a href="/billing">Subscribe</a> to keep your data and access.' : 'Your last payment did not go through. <a href="/billing">Update your billing details</a> to keep access.';
      var c = document.getElementById('content'); if(c) c.parentNode.insertBefore(b, c);
    }
  }
  function settingsForm(st){
    var opts = Object.keys(st.providers).map(function(k){ return '<option value="' + k + '"' + (st.provider === k ? ' selected' : '') + '>' + H(st.providers[k].label) + '</option>'; }).join('');
    return '<form id="aiSetForm" style="margin-top:10px">' + (st.platformAvailable ? '<label class="fi-check"><input type="radio" name="mode" value="platform"' + (st.usePlatform ? ' checked' : '') + '> Use the AI included with ' + H(C.productName || 'the service') + '</label>' : '') +
      '<label class="fi-check"><input type="radio" name="mode" value="own"' + (!st.usePlatform || !st.platformAvailable ? ' checked' : '') + '> Connect our own AI</label>' +
      '<div class="row" style="margin-top:8px"><div class="field"><label>Provider</label><select name="provider">' + opts + '</select></div><div class="field"><label>Model</label><input name="model" value="' + H(st.model) + '" placeholder="the model name" style="width:220px"></div></div>' +
      '<div class="row"><div class="field" style="flex:1"><label>Address (only for OpenAI-compatible services, or a custom endpoint)</label><input name="baseUrl" value="' + H(st.baseUrl) + '" placeholder="https://…" style="width:100%"></div></div>' +
      '<div class="row"><div class="field" style="flex:1"><label>API key</label><input name="apiKey" type="password" autocomplete="off" placeholder="' + (st.hasKey ? 'saved — leave blank to keep it' : 'paste the key from your AI provider') + '" style="width:100%"></div></div>' +
      '<p class="hint">Your key is encrypted on the server and never shown again — not even to you.</p><button class="primary" type="submit">Save</button><div id="aiSetMsg"></div></form>';
  }
  function addonCard(a){
    return '<div class="fi-seq" style="padding:12px 0;border-bottom:1px solid var(--border)" data-addon="' + H(a.folderId) + '"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><strong>' + H(a.name) + '</strong> <span class="fi-chip neutral">version ' + Number(a.version) + '</span><div class="fi-subtle">' + H(a.description || '') + '</div>' +
      '<div class="fi-subtle">Menu pages: ' + a.screens.map(function(s){ return H(s.label) + ' (' + s.roles.map(H).join(', ') + ')'; }).join('; ') + '</div></div>' +
      '<div style="display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap"><button data-ai="change" data-folder="' + H(a.folderId) + '">Change with AI</button><button data-ai="history" data-folder="' + H(a.folderId) + '">History</button><button class="danger" data-ai="remove" data-folder="' + H(a.folderId) + '">Remove</button></div></div>' +
      '<div class="ai-change" style="display:none;margin-top:8px"><textarea rows="3" style="width:100%" placeholder="What should change? e.g. add a Fuel cost field, and let Finance see the Vehicles page."></textarea><button class="primary" data-ai="design-change" data-folder="' + H(a.folderId) + '" style="margin-top:6px">Design the change</button></div><div class="ai-out"></div></div>';
  }
  function previewHtml(r){
    var p = r.preview;
    return '<div class="card" style="border:1px solid var(--accent);margin-top:10px" id="aiPreview"><h3 style="margin-top:0">' + H(p.name) + '</h3><p>' + H(p.description) + '</p>' +
      (r.isChange ? '<h4>What changes</h4><ul>' + r.changes.map(function(c){ return '<li>' + H(c) + '</li>'; }).join('') + '</ul>' : '') +
      '<h4>Menu pages</h4><ul>' + p.screens.map(function(s){ return '<li><strong>' + H(s.label) + '</strong> — lists ' + H(s.shows) + ' — for ' + s.roles.map(H).join(', ') + '</li>'; }).join('') + '</ul>' +
      '<h4>What you will record</h4>' + p.records.map(function(m){ return '<p style="margin:6px 0 2px"><strong>' + H(m.label) + '</strong></p><ul>' + m.fields.map(function(f){ return '<li>' + H(f.label) + ' — ' + H(f.kind) + '</li>'; }).join('') + '</ul>'; }).join('') +
      '<h4>Guide</h4><p><strong>What it does.</strong> ' + H(p.guide.purpose) + '</p><p><strong>How to use it.</strong> ' + H(p.guide.howto) + '</p>' +
      (r.warnings && r.warnings.length ? '<div class="fi-strip">' + r.warnings.map(H).join('<br>') + '</div>' : '') +
      '<p style="margin-top:12px"><button class="primary" data-ai="install" data-draft="' + H(r.draftId) + '">Install</button> <button data-ai="discard">Discard</button></p><p class="hint">Not quite right? Change your description and design it again — nothing is installed until you press Install.</p></div>';
  }
  function problemHtml(e){ return '<div class="fi-strip error" style="margin-top:10px">' + H(e.message) + (e.problems && e.problems.length ? '<ul>' + e.problems.map(function(x){ return '<li>' + H(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>'; }
  async function draft(body, out, btn){
    btn.disabled = true; var label = btn.textContent; btn.textContent = 'Designing… this can take up to a minute';
    out.innerHTML = '';
    try{
      var r = await fetch('/api/ai/addons/draft', { method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:JSON.stringify(body) }), j = await r.json().catch(function(){ return {}; });
      if(!r.ok){ var e = new Error(j.error || ('Error ' + r.status)); e.problems = j.problems; throw e; }
      out.innerHTML = previewHtml(j);
    }catch(e){ out.innerHTML = problemHtml(e); }
    finally{ btn.disabled = false; btn.textContent = label; }
  }
  function poolCard(st){
    var cs = st.connections || [], P = st.providers || {};
    return '<div class="card" id="aiPool"><h3 style="margin-top:0">More AI connections — used in turn</h3><p class="hint">Add API keys from Claude (Anthropic), OpenAI or Google Gemini — several of each if you like. Ledgerline takes turns between them; if one is busy, out of credit or failing, it moves on to the next by itself.</p>' +
      (cs.map(function(c){ var rest = c.restingUntil && c.restingUntil > Date.now();
        return '<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)"><div><strong>' + H(c.label || (P[c.provider] || {}).label || c.provider) + '</strong> · ' + H(c.model) + '<br><span class="hint">' +
          (!c.enabled ? 'switched off' : rest ? 'resting after an error — ' + H(c.lastError || '') : c.uses ? 'used ' + c.uses + ' time' + (c.uses === 1 ? '' : 's') + (c.lastError ? ' · last error: ' + H(c.lastError) : '') : 'ready') + '</span></div>' +
          '<div><button data-pool="toggle" data-id="' + H(c.id) + '" data-on="' + (c.enabled ? 0 : 1) + '">' + (c.enabled ? 'Switch off' : 'Switch on') + '</button> <button class="ghost" data-pool="remove" data-id="' + H(c.id) + '">Remove</button></div></div>'; }).join('') || '<p class="hint">None yet — only the connection above is used.</p>') +
      '<form id="aiPoolForm" class="row" style="margin-top:10px"><div class="field"><label>Provider</label><select name="provider">' + Object.keys(P).map(function(k){ return '<option value="' + H(k) + '">' + H(P[k].label) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Model</label><input name="model" required></div><div class="field"><label>API key</label><input name="apiKey" type="password" autocomplete="off"></div><div class="field"><label>Address (other services only)</label><input name="baseUrl"></div>' +
      '<div class="field"><label>Name (optional)</label><input name="label"></div><div class="field"><button class="primary" type="submit">Add</button></div></form><div id="aiPoolMsg"></div></div>';
  }
  Views.addons = async function(){
    var st, list;
    try{ st = await api('GET', '/api/ai/settings'); list = await api('GET', '/api/ai/addons'); }
    catch(e){ return '<div class="pagehead"><div><h2>Add-ons</h2></div></div><div class="banner">' + H(e.message) + '</div>'; }
    var aiLine = st.usePlatform && st.platformAvailable ? 'Using the AI included with ' + H(C.productName || 'the service') + '.' : (!st.usePlatform && st.provider ? 'Connected to ' + H((st.providers[st.provider] || {}).label || st.provider) + ' — model ' + H(st.model) + (st.hasKey ? ' (API key saved)' : '') + '.' : '<strong>No AI connected yet</strong> — connect one to start.');
    return '<div id="aiRoot"><div class="pagehead"><div><h2>Add-ons</h2><p>Describe what you need. The AI designs it, you check a plain-English preview, and you install it. Add-ons are built only by AI and checked before they install — there is no code to write or read.</p></div></div>' +
      '<div class="card"><h3 style="margin-top:0">Your AI</h3><p>' + aiLine + '</p><button data-ai="toggle-settings">Change AI</button><div id="aiSettings" style="display:none">' + settingsForm(st) + '</div></div>' + poolCard(st) +
      '<div class="card"><h3 style="margin-top:0">Ask for a new add-on</h3><textarea id="aiRequest" rows="4" style="width:100%" placeholder="e.g. Track our delivery vehicles: plate number, type, driver, the supplier we bought it from, and each service with its date, cost and notes. The warehouse team should be able to use it."></textarea>' +
      '<p style="margin-top:8px"><button class="primary" data-ai="design">Design it</button></p><div id="aiDraft"></div></div>' +
      '<div class="card"><h3 style="margin-top:0">Ready-made add-ons</h3><p class="hint">Install one with a click, then change it any way you like with “Change with AI”.</p>' +
        (list.starters || []).map(function(x){ return '<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)"><div><strong>' + H(x.name) + '</strong><div class="fi-subtle">' + H(x.description) + '</div></div>' +
          (x.installed ? '<span class="fi-chip success">Installed</span>' : '<button data-ai="starter" data-key="' + H(x.key) + '">Install</button>') + '</div>'; }).join('') + '</div>' +
      '<div class="card"><h3 style="margin-top:0">Installed add-ons</h3>' + (list.addons.map(addonCard).join('') || '<p class="hint">None yet.</p>') + '</div></div>';
  };
  document.addEventListener('submit', async function(e){
    if(!e.target || e.target.id !== 'aiPoolForm') return; e.preventDefault(); var f = e.target.elements;
    try{ await api('POST', '/api/ai/connections', { provider:f.provider.value, model:f.model.value, apiKey:f.apiKey.value, baseUrl:f.baseUrl.value, label:f.label.value }); toast('AI connection added'); route(); }
    catch(err){ document.getElementById('aiPoolMsg').innerHTML = '<div class="fi-strip error">' + H(err.message) + '</div>'; }
  });
  document.addEventListener('click', async function(e){
    var b = e.target.closest && e.target.closest('[data-pool]'); if(!b) return;
    try{ if(b.dataset.pool === 'remove'){ if(!b.dataset.armed){ b.dataset.armed = '1'; b.textContent = 'Click again to remove'; return; } await api('DELETE', '/api/ai/connections/' + b.dataset.id); }
      else await api('POST', '/api/ai/connections/' + b.dataset.id, { enabled:b.dataset.on === '1' });
      route(); }catch(err){ toast(err.message); }
  });
  document.addEventListener('submit', async function(e){
    if(!e.target || e.target.id !== 'aiSetForm') return; e.preventDefault();
    var f = e.target.elements, msg = document.getElementById('aiSetMsg'), mode = (e.target.querySelector('input[name=mode]:checked') || {}).value;
    try{ await api('POST', '/api/ai/settings', mode === 'platform' ? { usePlatform:true } : { provider:f.provider.value, model:f.model.value, baseUrl:f.baseUrl.value, apiKey:f.apiKey.value }); toast('AI settings saved'); route(); }
    catch(err){ msg.innerHTML = '<div class="fi-strip error">' + H(err.message) + '</div>'; }
  });
  document.addEventListener('click', async function(e){
    var b = e.target.closest && e.target.closest('[data-ai]'); if(!b || !document.getElementById('aiRoot')) return;
    var act = b.dataset.ai, box = b.closest('[data-addon]');
    if(act === 'toggle-settings'){ var s = document.getElementById('aiSettings'); s.style.display = s.style.display === 'none' ? 'block' : 'none'; }
    else if(act === 'design'){ var req = document.getElementById('aiRequest').value.trim(); if(req.length < 5){ toast('Describe what the add-on should do'); return; } await draft({ request:req }, document.getElementById('aiDraft'), b); }
    else if(act === 'change'){ var c = box.querySelector('.ai-change'); c.style.display = c.style.display === 'none' ? 'block' : 'none'; }
    else if(act === 'design-change'){ var t = box.querySelector('.ai-change textarea').value.trim(); if(t.length < 5){ toast('Describe the change'); return; } await draft({ request:t, folderId:b.dataset.folder }, box.querySelector('.ai-out'), b); }
    else if(act === 'install'){ b.disabled = true; try{ var r = await api('POST', '/api/ai/addons/drafts/' + encodeURIComponent(b.dataset.draft) + '/install', {}); toast('Installed — version ' + r.version + '. Reloading…'); setTimeout(function(){ location.reload(); }, 600); }catch(err){ b.disabled = false; b.insertAdjacentHTML('afterend', problemHtml(err)); } }
    else if(act === 'discard'){ var pv = b.closest('#aiPreview'); if(pv) pv.remove(); }
    else if(act === 'history'){ var out = box.querySelector('.ai-out'); try{ var v = await api('GET', '/api/ai/addons/' + encodeURIComponent(b.dataset.folder) + '/versions');
        out.innerHTML = '<table class="fi-table" style="margin-top:8px"><thead><tr><th>Version</th><th>When</th><th>Asked for</th><th></th></tr></thead><tbody>' + v.versions.map(function(x, i){ return '<tr><td>' + x.version + '</td><td>' + H(new Date(x.created_at).toLocaleString()) + '</td><td>' + H(x.request || '') + '</td><td>' + (i ? '<button data-ai="restore" data-folder="' + H(b.dataset.folder) + '" data-version="' + x.version + '">Restore</button>' : 'current') + '</td></tr>'; }).join('') + '</tbody></table>';
      }catch(err){ out.innerHTML = problemHtml(err); } }
    else if(act === 'restore'){ try{ var rr = await api('POST', '/api/ai/addons/' + encodeURIComponent(b.dataset.folder) + '/restore', { version:Number(b.dataset.version) }); toast('Restored as version ' + rr.version + '. Reloading…'); setTimeout(function(){ location.reload(); }, 600); }catch(err){ toast(err.message); } }
    else if(act === 'starter'){ b.disabled = true; try{ await api('POST', '/api/ai/addons/starter/' + encodeURIComponent(b.dataset.key), {}); toast('Installed. Reloading…'); setTimeout(function(){ location.reload(); }, 600); }catch(err){ b.disabled = false; toast(err.message); } }
    else if(act === 'remove'){
      if(!b.dataset.armed){ b.dataset.armed = '1'; b.textContent = 'Click again to remove (records are kept)'; return; }
      try{ await api('POST', '/api/ai/addons/' + encodeURIComponent(b.dataset.folder) + '/remove', {}); toast('Removed. Reloading…'); setTimeout(function(){ location.reload(); }, 600); }catch(err){ toast(err.message); }
    }
  });
  /* ---- printing goes through the server's layouts (yours, or the standard ones) ---- */
  var openPrint = function(path){ window.open(path + (path.indexOf('?') < 0 ? '?' : '&') + 'print=1', '_blank', 'noopener'); };
  printDocument = function(id){ openPrint('/print/doc/' + encodeURIComponent(id)); };
  printStatement = function(kind, partnerId){ openPrint('/print/statement/' + encodeURIComponent(kind) + '/' + encodeURIComponent(partnerId)); };
  printCheque = async function(id){ openPrint('/print/cheque/' + encodeURIComponent(id)); };
  printJournal = async function(id){ openPrint('/print/journal/' + encodeURIComponent(id)); };
  printPayslip = async function(runId, employeeId){ openPrint('/print/payslip/' + encodeURIComponent(runId) + (employeeId ? '/' + encodeURIComponent(employeeId) : '')); };
  /* ---- Print layouts: Admins redesign any printout by asking the AI, optionally with a photo of the form ---- */
  Ledgerline.addNavItem({ route:'print-layouts', label:'Print layouts', group:'Setup', roles:['Admin'], render: async function(){
    var t; try{ t = await api('GET', '/api/print/types'); }catch(e){ return '<div class="banner">' + H(e.message) + '</div>'; }
    return '<div id="plRoot"><div class="pagehead"><div><h2>Print layouts</h2><p>How each document, statement, voucher and cheque looks on paper. To change one, describe what you want — or attach a photo or scan of the form you use today — and the AI redesigns it. You see a preview before anything changes.</p></div></div>' +
      '<div class="card"><div class="tablewrap"><table class="fi-table"><thead><tr><th>Printout</th><th>Layout</th><th></th></tr></thead><tbody>' + t.types.map(function(x){
        return '<tr data-pl="' + H(x.type) + '"><td><strong>' + H(x.label) + '</strong></td><td>' + (x.custom ? '<span class="fi-chip success">Yours — version ' + Number(x.version) + '</span>' : '<span class="fi-chip neutral">Standard</span>') + '</td>' +
          '<td style="white-space:nowrap"><a class="ghost" href="/print/sample/' + H(x.type) + '" target="_blank" rel="noopener" style="padding:6px 10px;border:1px solid var(--border);border-radius:8px;text-decoration:none;color:inherit">Preview</a> <button data-plgo="change">Change with AI</button> <button data-plgo="history">History</button>' + (x.custom ? ' <button data-plgo="reset">Back to standard</button>' : '') + '</td></tr>' +
          '<tr class="pl-panel" data-plp="' + H(x.type) + '" style="display:none"><td colspan="3"><textarea rows="3" style="width:100%" placeholder="e.g. Put our logo text on the left, add our bank details at the bottom, and make the amount in words bold. For a cheque: our bank is Meezan — match the attached photo of a leaf."></textarea>' +
          '<div style="margin:6px 0"><label class="fi-subtle">Optional: a photo or scan of the form to copy (PNG, JPEG or WebP, up to 6 MB) <input type="file" accept="image/png,image/jpeg,image/webp" data-plfile></label></div>' +
          '<button class="primary" data-plgo="design">Design it</button><div class="pl-out"></div></td></tr>'; }).join('') + '</tbody></table></div></div></div>';
  } });
  async function readImage(input){
    var f = input && input.files && input.files[0]; if(!f) return null;
    if(f.size > 6*1024*1024) throw new Error('That picture is larger than 6 MB — try a smaller photo.');
    var data = await new Promise(function(ok, no){ var r = new FileReader(); r.onload = function(){ ok(String(r.result).split(',')[1]); }; r.onerror = no; r.readAsDataURL(f); });
    return { mediaType:f.type, data:data };
  }
  document.addEventListener('click', async function(e){
    var b = e.target.closest && e.target.closest('[data-plgo]'); if(!b || !document.getElementById('plRoot')) return;
    var row = b.closest('[data-pl]') || b.closest('[data-plp]'), type = row.dataset.pl || row.dataset.plp, panel = document.querySelector('[data-plp="' + type + '"]'), out = panel.querySelector('.pl-out'), go = b.dataset.plgo;
    if(go === 'change'){ panel.style.display = panel.style.display === 'none' ? '' : 'none'; return; }
    if(go === 'history'){ panel.style.display = ''; try{ var v = await api('GET', '/api/print/' + type + '/versions');
      out.innerHTML = v.versions.length ? '<table class="fi-table" style="margin-top:8px"><thead><tr><th>Version</th><th>When</th><th>Asked for</th><th></th></tr></thead><tbody>' + v.versions.map(function(x){ return '<tr><td>' + x.version + (x.active ? ' (in use)' : '') + '</td><td>' + H(new Date(x.created_at).toLocaleString()) + '</td><td>' + H(x.request || '') + '</td><td>' + (x.active ? '' : '<button data-plgo="restore" data-version="' + x.version + '">Use again</button>') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="hint">Still the standard layout — no changes yet.</p>';
      }catch(err){ out.innerHTML = '<div class="fi-strip error">' + H(err.message) + '</div>'; } return; }
    if(go === 'restore'){ try{ await api('POST', '/api/print/' + type + '/restore', { version:Number(b.dataset.version) }); toast('Layout restored'); route(); }catch(err){ toast(err.message); } return; }
    if(go === 'reset'){ if(!b.dataset.armed){ b.dataset.armed = '1'; b.textContent = 'Click again to go back to standard'; return; } await api('POST', '/api/print/' + type + '/reset', {}); toast('Back to the standard layout'); route(); return; }
    if(go === 'save'){ try{ var r = await api('POST', '/api/print/drafts/' + encodeURIComponent(b.dataset.draft) + '/save', {}); toast('Saved — version ' + r.version + ' is now used for every ' + type + ' printout'); route(); }catch(err){ toast(err.message); } return; }
    if(go === 'discard'){ out.innerHTML = ''; return; }
    if(go === 'design'){
      var request = panel.querySelector('textarea').value.trim(), image;
      try{ image = await readImage(panel.querySelector('[data-plfile]')); }catch(err){ out.innerHTML = '<div class="fi-strip error">' + H(err.message) + '</div>'; return; }
      if(request.length < 5 && !image){ toast('Describe the layout, or attach a picture of it'); return; }
      b.disabled = true; var label = b.textContent; b.textContent = 'Designing… this can take up to a minute'; out.innerHTML = '';
      try{ var res = await fetch('/api/print/design', { method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:JSON.stringify({ type:type, request:request, image:image || undefined }) }), j = await res.json().catch(function(){ return {}; });
        if(!res.ok) throw new Error(j.error || ('Error ' + res.status));
        out.innerHTML = '<div style="margin-top:10px"><iframe src="' + H(j.previewUrl) + '" sandbox="" style="width:100%;height:520px;border:1px solid var(--border);border-radius:8px;background:#fff" title="Preview"></iframe>' +
          '<p style="margin-top:8px"><button class="primary" data-plgo="save" data-draft="' + H(j.draftId) + '">Use this layout</button> <button data-plgo="discard">Discard</button> <span class="fi-subtle">The preview uses sample data. Nothing changes until you press “Use this layout”.</span></p></div>';
      }catch(err){ out.innerHTML = '<div class="fi-strip error">' + H(err.message) + '</div>'; }
      finally{ b.disabled = false; b.textContent = label; }
    }
  });
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', topbar); else topbar();
  setTimeout(topbar, 1500);
})();

/* ---- attendance devices and daily exchange rates (hosted version only) ---- */
(function(){
  if(typeof route !== 'function') return;
  var call = function(method, url, body){ return fetch(url, { method:method, credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:body ? JSON.stringify(body) : undefined }).then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ j.status = r.status; return j; }); }); };
  var h = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]; }); };
  async function devicesCard(){
    var host = document.getElementById('attTable'); if(!host || App.myRole !== 'Admin' || document.getElementById('devCard')) return;
    var r = await call('GET', '/api/devices'); if(r.status !== 200) return;
    var card = document.createElement('div'); card.className = 'card'; card.id = 'devCard';
    card.innerHTML = '<h3 style="margin-top:0">Devices and other systems</h3>' +
      '<p class="hint"><strong>Fingerprint or face terminals</strong> (ZKTeco and the many devices that speak its “ADMS / push” protocol): register the serial number, then in the device’s communication menu set the server address to <code>' + h(r.server) + '</code>. <strong>A website, app or another system</strong>: create a key and send punches to <code>' + h(r.punchUrl) + '</code> with the header <code>Authorization: Bearer &lt;key&gt;</code> and a body like <code>{"punches":[{"employeeNo":"E-001","time":"2026-12-16 09:02"}]}</code>. Employees are matched by their employee number.</p>' +
      '<div id="devList">' + (r.devices.map(function(d){ return '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span><strong>' + h(d.name) + '</strong> · ' + (d.kind === 'zk' ? 'terminal ' + h(d.serial) : 'key') + ' · ' + (d.last_seen ? 'last heard from ' + h(d.last_seen.slice(0,16).replace('T',' ')) : 'not heard from yet') + '</span><button class="ghost" data-devrm="' + h(d.id) + '">Remove</button></div>'; }).join('') || '<p class="hint">None yet.</p>') + '</div>' +
      '<div class="row" style="margin-top:10px"><div class="field"><label>Name</label><input id="devName" placeholder="e.g. Main gate"></div><div class="field"><label>Terminal serial number</label><input id="devSerial" placeholder="for a terminal"></div>' +
      '<div class="field"><button id="devAddZk">Register terminal</button></div><div class="field"><button id="devAddKey">Create a key for a system</button></div></div><div id="devMsg"></div>';
    host.closest('.card').after(card);
    var msg = function(t, ok){ document.getElementById('devMsg').innerHTML = '<div class="fi-strip ' + (ok ? 'success' : 'error') + '">' + t + '</div>'; };
    document.getElementById('devAddZk').onclick = async function(){ var x = await call('POST', '/api/devices', { kind:'zk', name:document.getElementById('devName').value, serial:document.getElementById('devSerial').value }); if(x.ok){ card.remove(); devicesCard(); } else msg(h(x.error || 'Could not register it.')); };
    document.getElementById('devAddKey').onclick = async function(){ var x = await call('POST', '/api/devices', { kind:'key', name:document.getElementById('devName').value }); if(!x.ok) return msg(h(x.error || 'Could not create a key.')); card.remove(); await devicesCard(); var m2 = document.getElementById('devMsg'); if(m2) m2.innerHTML = '<div class="fi-strip success">Copy this key now — it is shown only once: <code>' + h(x.key) + '</code></div>'; };
    card.querySelectorAll('[data-devrm]').forEach(function(b){ b.onclick = async function(){ if(!b.dataset.armed){ b.dataset.armed = '1'; b.textContent = 'Click again to remove'; return; } await call('DELETE', '/api/devices/' + encodeURIComponent(b.dataset.devrm)); card.remove(); devicesCard(); }; });
  }
  function ratesButton(){
    var fx = document.getElementById('fxCard'); if(!fx || ['Admin','Finance'].indexOf(App.myRole) < 0 || document.getElementById('fxFetchBtn')) return;
    var p = document.createElement('p'); p.innerHTML = '<button type="button" id="fxFetchBtn">Fetch today’s rates now</button> <span class="hint">Rates are also fetched by themselves every day; a rate you enter for a day always wins.</span>'; fx.appendChild(p);
    document.getElementById('fxFetchBtn').onclick = async function(){ var b = this; b.disabled = true; var x = await call('POST', '/api/fx/refresh');
      if(x.status !== 200){ toast(x.error || 'Rates could not be fetched'); b.disabled = false; return; }
      toast(x.updated && x.updated.length ? 'Today’s rate added for ' + x.updated.join(', ') : (x.note || 'Every currency already has a rate for today')); if(typeof loadFxRates === 'function') await loadFxRates(); route(); };
  }
  var original = route;
  route = async function(){ var r = await original.apply(this, arguments); try{ await devicesCard(); ratesButton(); }catch(e){} return r; };
})();

/* ---- share a document by link, WhatsApp or email (hosted version) ---- */
(function(){
  if(typeof docDetailModal !== 'function') return;
  var h = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]; }); };
  var base = docDetailModal;
  docDetailModal = function(id){ base(id); try{ addShare(id); }catch(e){} };
  function addShare(id){
    var cancel = document.querySelector('#modalRoot #modalCancel'); if(!cancel || ['Admin','Finance','Sales','Procurement'].indexOf(App.myRole) < 0 || document.getElementById('shareBtn')) return;
    var b = document.createElement('button'); b.type = 'button'; b.id = 'shareBtn'; b.textContent = 'Share link'; cancel.parentElement.insertBefore(b, cancel);
    b.onclick = async function(){ b.disabled = true;
      var r = await fetch('/api/share', { method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:JSON.stringify({ docId:id }) }), j = await r.json().catch(function(){ return {}; });
      b.disabled = false; if(!r.ok){ toast(j.error || 'The link could not be made'); return; }
      var msg = 'Here is ' + j.label + ': ' + j.url, box = document.getElementById('shareBox') || document.createElement('div');
      box.id = 'shareBox'; box.className = 'card'; box.style.marginTop = '10px';
      var btn = 'display:inline-block;padding:8px 12px;border:1px solid var(--border);border-radius:8px;text-decoration:none;margin:4px 6px 0 0';
      box.innerHTML = '<p><strong>Anyone with this link can view ' + h(j.label) + ' until ' + h(String(j.expiresAt).slice(0, 10)) + '.</strong></p><input readonly aria-label="Share link" style="width:100%" value="' + h(j.url) + '">'
        + '<p><button type="button" id="shareCopy">Copy link</button> <a style="' + btn + '" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(msg) + '">Send on WhatsApp</a>'
        + '<a style="' + btn + '" href="mailto:?subject=' + encodeURIComponent(j.label) + '&body=' + encodeURIComponent(msg) + '">Email</a></p>';
      cancel.parentElement.parentElement.insertBefore(box, cancel.parentElement.nextSibling);
      document.getElementById('shareCopy').onclick = function(){ if(navigator.clipboard) navigator.clipboard.writeText(j.url).then(function(){ toast('Link copied'); }, function(){ toast('Copy it from the box above'); }); };
    };
  }
})();
