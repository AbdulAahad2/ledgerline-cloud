'use strict';
// "Link any AI": each company can use the AI included with the service, or connect its own — Anthropic (Claude),
// OpenAI, Google Gemini, or any OpenAI-compatible service (OpenRouter, Groq, Together, a local Ollama or LM Studio).
// A company's API key is encrypted at rest and is never sent back to the browser.
const crypto = require('node:crypto'), dns = require('node:dns').promises, net = require('node:net');
const PROVIDERS = {
  anthropic:  { label:'Anthropic (Claude)', base:'https://api.anthropic.com', modelHint:'e.g. claude-sonnet-5-5' },
  openai:     { label:'OpenAI', base:'https://api.openai.com/v1', modelHint:'a chat model name from your OpenAI account' },
  gemini:     { label:'Google Gemini', base:'https://generativelanguage.googleapis.com/v1beta', modelHint:'a Gemini model name' },
  compatible: { label:'Any OpenAI-compatible service (OpenRouter, Groq, Together, Ollama…)', base:null, modelHint:'the model name that service uses' },
};
const keyOf = secret => crypto.createHash('sha256').update('ledgerline-ai-key:' + secret).digest();
function encrypt(text, secret){ const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv), ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); }
function decrypt(b64, secret){ const b = Buffer.from(String(b64), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0,12)); d.setAuthTag(b.subarray(12,28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
function isPrivateIp(ip){
  if(net.isIPv4(ip)){ const [a,b] = ip.split('.').map(Number); return a===0 || a===10 || a===127 || (a===169&&b===254) || (a===172&&b>=16&&b<=31) || (a===192&&b===168) || (a===100&&b>=64&&b<=127) || a>=224; }
  if(net.isIPv6(ip)){ const x = ip.toLowerCase(); if(x.startsWith('::ffff:')) return isPrivateIp(x.slice(7)); return x==='::1' || x==='::' || /^f[cd]/.test(x) || x.startsWith('fe80'); }
  return true;
}
// A company can type its own AI address, so the server must not be tricked into calling machines on its own network.
async function checkUrl(url, allowPrivate){
  let u; try{ u = new URL(url); }catch(e){ return 'That is not a valid web address.'; }
  if(!['https:','http:'].includes(u.protocol)) return 'The address must start with https://';
  if(allowPrivate) return '';
  if(u.protocol !== 'https:') return 'The address must start with https://';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address:host }] : await dns.lookup(host, { all:true }).catch(()=>[]);
  if(!addrs.length) return 'That address could not be found.';
  if(addrs.some(a=>isPrivateIp(a.address))) return 'That address points into a private network, which is not allowed.';
  return '';
}
function friendly(status, body){
  const msg = (body && (body.error && (body.error.message || body.error) || body.message)) || '';
  if(status === 401 || status === 403) return 'The AI service refused the API key. Check it under Your AI.';
  if(status === 404) return 'The AI service did not recognise that model name.' + (msg ? ' (' + String(msg).slice(0,120) + ')' : '');
  if(status === 429) return 'The AI service is busy or your quota is used up. Try again in a minute.';
  return 'The AI service returned an error' + (msg ? ': ' + String(msg).slice(0,160) : ' (' + status + ').');
}
// Several AI connections, used in turn. Each request goes to the next connection; one that is rate-limited, out of credit or
// failing rests for a while and the request moves straight on to the next, so one busy key never stops the company.
const rrNext = new Map(), resting = new Map(), stats = new Map();
function restFor(e){ const st = Number(e && e.status) || 0; if(st === 401 || st === 403) return 10 * 60e3; if(st === 429 || st >= 500 || !st) return 60e3; return 0; }   // other 4xx: the request itself is wrong — another key would not help
async function poolCall(pool, run){
  const list = pool.entries, n = list.length, start = (rrNext.get(pool.id) || 0) % n, now = Date.now(); rrNext.set(pool.id, start + 1);
  const ordered = [...Array(n).keys()].map(i => list[(start + i) % n]), awake = ordered.filter(c => !(resting.get(c.id) > now));
  let last;
  for(const c of awake.concat(ordered.filter(c => resting.get(c.id) > now))){       // resting connections only as a last resort
    try{ const r = await run(c); const was = stats.get(c.id) || {}; stats.set(c.id, { ...was, uses:(was.uses || 0) + 1, lastUsed:new Date().toISOString() }); resting.delete(c.id); return r; }
    catch(e){ last = e; const rest = restFor(e); stats.set(c.id, { ...(stats.get(c.id) || {}), lastError:String(e.message || e).slice(0, 200), lastErrorAt:new Date().toISOString() }); if(!rest) throw e; resting.set(c.id, Date.now() + rest); }
  }
  throw last || new Error('No AI connection is available.');
}
const poolStats = id => ({ uses:0, ...(stats.get(id) || {}), restingUntil:resting.get(id) || null });
async function callAi(s, cfg, system, user, images = []){
  if(s && s.provider === 'pool') return poolCall(s, c => callAi(c, cfg, system, user, images));        // images: [{ mediaType, data (base64) }] — a photo of a form to copy
  const p = PROVIDERS[s.provider]; if(!p) throw new Error('Unknown AI provider.');
  const base = String(s.baseUrl || p.base || '').replace(/\/$/, ''); if(!base) throw new Error('This AI needs a web address.');
  const bad = await checkUrl(base, cfg.allowPrivateAiUrls); if(bad) throw new Error(bad);
  const ctrl = new AbortController(), timer = setTimeout(()=>ctrl.abort(), cfg.aiTimeoutMs);
  const post = async (url, headers, body) => { const r = await fetch(url, { method:'POST', signal:ctrl.signal, headers:{ 'content-type':'application/json', ...headers }, body:JSON.stringify(body) }); const j = await r.json().catch(()=>({})); if(!r.ok) throw Object.assign(new Error(friendly(r.status, j)), { status:r.status }); return j; };
  try{
    if(s.provider === 'anthropic'){
      const content = images.length ? images.map(i=>({ type:'image', source:{ type:'base64', media_type:i.mediaType, data:i.data } })).concat([{ type:'text', text:user }]) : user;
      const j = await post(base + '/v1/messages', { 'x-api-key':s.apiKey, 'anthropic-version':'2023-06-01' }, { model:s.model, max_tokens:8000, system, messages:[{ role:'user', content }] });
      return (j.content || []).filter(c=>c.type === 'text').map(c=>c.text).join('');
    }
    if(s.provider === 'gemini'){
      const j = await post(`${base}/models/${encodeURIComponent(s.model)}:generateContent`, { 'x-goog-api-key':s.apiKey }, { systemInstruction:{ parts:[{ text:system }] }, contents:[{ role:'user', parts:images.map(i=>({ inlineData:{ mimeType:i.mediaType, data:i.data } })).concat([{ text:user }]) }], generationConfig:{ temperature:0.2 } });
      return (((j.candidates || [])[0] || {}).content || { parts:[] }).parts.map(x=>x.text || '').join('');
    }
    const j = await post(base + '/chat/completions', s.apiKey ? { authorization:'Bearer ' + s.apiKey } : {}, { model:s.model, temperature:0.2, messages:[{ role:'system', content:system }, { role:'user', content: images.length ? [{ type:'text', text:user }].concat(images.map(i=>({ type:'image_url', image_url:{ url:`data:${i.mediaType};base64,${i.data}` } }))) : user }] });
    return (((j.choices || [])[0] || {}).message || {}).content || '';
  }catch(e){ if(e.name === 'AbortError') throw new Error('The AI took too long to answer. Try again, or ask for something smaller.'); throw e; }
  finally{ clearTimeout(timer); }
}
// Research with sources. Anthropic models can search the web (a server-side tool) and cite what they found;
// other providers answer from what they already know, and the caller is told so (searched: false).
async function researchAi(s, cfg, system, user, webSearch){
  if(s && s.provider === 'pool'){ const entries = webSearch ? s.entries.filter(e => e.provider === 'anthropic').concat(s.entries.filter(e => e.provider !== 'anthropic')) : s.entries;   // searching needs Claude: try those first
    return poolCall({ ...s, id:s.id + (webSearch ? ':search' : ''), entries }, c => researchAi(c, cfg, system, user, webSearch)); }
  if(s.provider !== 'anthropic' || !webSearch) return { text:await callAi(s, cfg, system, user), sources:[], searched:false };
  const base = String(s.baseUrl || PROVIDERS.anthropic.base || '').replace(/\/$/, '');
  const bad = await checkUrl(base, cfg.allowPrivateAiUrls); if(bad) throw new Error(bad);
  const ctrl = new AbortController(), timer = setTimeout(()=>ctrl.abort(), Math.max(Number(cfg.aiTimeoutMs) || 0, 180000));
  try{
    const r = await fetch(base + '/v1/messages', { method:'POST', signal:ctrl.signal, headers:{ 'content-type':'application/json', 'x-api-key':s.apiKey, 'anthropic-version':'2023-06-01' },
      body:JSON.stringify({ model:s.model, max_tokens:8000, system, messages:[{ role:'user', content:user }], tools:[{ type:'web_search_20250305', name:'web_search', max_uses:8 }] }) });
    const j = await r.json().catch(()=>({})); if(!r.ok) throw Object.assign(new Error(friendly(r.status, j)), { status:r.status });
    const blocks = Array.isArray(j.content) ? j.content : [], found = new Map();
    for(const b of blocks){
      for(const c of (b.citations || [])) if(c && /^https?:\/\//.test(c.url || '')) found.set(c.url, c.title || c.url);
      if(b.type === 'web_search_tool_result' && Array.isArray(b.content)) for(const x of b.content) if(x && /^https?:\/\//.test(x.url || '')) found.set(x.url, x.title || x.url);
    }
    return { text:blocks.filter(b=>b.type === 'text').map(b=>b.text).join(''), sources:[...found].slice(0, 30).map(([url, title])=>({ url, title:String(title).slice(0, 200) })), searched:true };
  }catch(e){ if(e.name === 'AbortError') throw new Error('The research took too long. Try again.'); throw e; }
  finally{ clearTimeout(timer); }
}
function extractJson(text){
  const s = String(text || '').replace(/```(?:json)?/gi, ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if(a < 0 || b <= a) throw new Error('The AI did not return an add-on definition.');
  try{ return JSON.parse(s.slice(a, b+1)); }catch(e){ throw new Error('The AI returned something that is not a valid definition.'); }
}
module.exports = { PROVIDERS, encrypt, decrypt, checkUrl, isPrivateIp, callAi, researchAi, extractJson, poolStats };
