/* Runs before the ERP. The ERP was written for a host that provides window.claude (database, current user, downloads).
   This provides the same three things from this server, so the ERP runs unchanged. */
(function(){
  'use strict';
  var C = window.LL_CONFIG || {};
  async function api(method, url, body){
    var r = await fetch(url, { method:method, credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if(r.status === 401){ location.href = '/login'; throw Object.assign(new Error('Please sign in.'), { code:'auth' }); }
    if(r.status === 402){ location.href = '/billing'; throw Object.assign(new Error('Subscription required.'), { code:'payment_required' }); }
    var j = await r.json().catch(function(){ return {}; });
    if(!r.ok){ var e = new Error(j.error || ('Error ' + r.status)); e.code = j.code || (r.status === 403 ? 'permission_denied' : r.status === 507 ? 'quota_exceeded' : 'error'); throw e; }
    return j;
  }
  var enc = encodeURIComponent;
  var db = { collection: function(path){ var base = '/api/db/' + enc(path); return {
    get: async function(){ var j = await api('GET', base); return { docs: j.docs.map(function(d){ return { id:d.id, data:function(){ return d.data; } }; }) }; },
    add: async function(data){ var j = await api('POST', base, data); return { id:j.id }; },
    doc: function(id){ var u = base + '/' + enc(id); return {
      get: async function(){ var j = await api('GET', u); return j.exists ? { exists:true, id:id, data:function(){ return j.data; } } : { exists:false, id:id }; },
      set: async function(data){ await api('PUT', u, data); },
      update: async function(data){ await api('PATCH', u, data); } }; } }; } };
  var user = { id: async function(){ return C.userId; }, me: async function(){ return { name:C.name }; }, canEdit: async function(){ return !!C.isAdmin; }, isOwner: async function(){ return !!C.isAdmin; },
    search: async function(q){ return (await api('GET', '/api/users?q=' + enc(q || ''))).users; },
    profiles: async function(ids){ return (await api('POST', '/api/users/profiles', { ids:ids })).profiles; } };
  var downloads = { save: async function(o){ var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type:'text/plain;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = o.filename || 'download'; document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1500); return { status:'saved' }; } };
  // "ask Claude": answered on the server by the company's own AI (with web search where the provider offers it)
  var aiCall = function(url, body){ return fetch(url, { method:body ? 'POST' : 'GET', credentials:'same-origin', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' }, body:body ? JSON.stringify(body) : undefined })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if(!r.ok) throw { code:r.status === 429 ? 'rate_limited' : r.status === 403 ? 'not_granted' : r.status === 415 ? 'unsupported_type' : 'error', message:j.error || ('Request failed (' + r.status + ')') }; return j; }); }); };
  var sample = function(input, opts){ return aiCall('/api/ai/sample', { input:input, webSearch:!!(opts && opts.webSearch) }).then(function(r){ return { text:r.text || '', truncated:false, sources:r.sources || [] }; }); };
  sample.json = function(input, opts){ return sample(input, opts).then(function(r){ var t = String(r.text).replace(/```(?:json)?/gi, ''), a = t.indexOf('{'), b = t.lastIndexOf('}'), j;
    if(a < 0 || b <= a) throw { code:'bad_json', message:'The AI did not answer with JSON.' }; try{ j = JSON.parse(t.slice(a, b + 1)); }catch(e){ throw { code:'bad_json', message:'The AI’s answer was not valid JSON.' }; }
    if(j && typeof j === 'object' && !Array.isArray(j) && !(Array.isArray(j.sources) && j.sources.length) && r.sources.length) j.sources = r.sources;   // keep the pages it actually searched
    return j; }); };
  sample.limits = function(){ return aiCall('/api/ai/sample/limits').then(function(r){ return { webSearch:!!r.webSearch, images:false, available:!!r.available }; }); };
  // attachments: stored on the server, in the company's own database
  var assets = { upload:function(blob){ return new Promise(function(ok, no){ var rd = new FileReader();
      rd.onload = function(){ var s = String(rd.result), i = s.indexOf(','); aiCall('/api/files', { name:blob.name || 'file', type:blob.type || 'application/octet-stream', data:s.slice(i + 1) }).then(function(j){ ok({ id:j.id, url:j.url, contentType:j.contentType, sizeBytes:j.sizeBytes }); }, no); };
      rd.onerror = function(){ no({ code:'read_failed', message:'The file could not be read.' }); }; rd.readAsDataURL(blob); }); },
    delete:function(id){ return fetch('/api/files/' + encodeURIComponent(id), { method:'DELETE', credentials:'same-origin', headers:{ 'x-ledgerline':'1' } }).then(function(r){ return r.ok; }); } };
  window.claude = { use: async function(name){ return name === 'db' ? db : name === 'user' ? user : name === 'downloads' ? downloads : name === 'sample' ? sample : name === 'assets' ? assets : null; } };
  window.LL_API = api;
})();
