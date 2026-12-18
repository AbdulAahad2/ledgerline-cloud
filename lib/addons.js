'use strict';
// Add-ons are built ONLY by AI, and they are DEFINITIONS — kinds of records, their fields, and the menu pages that show
// them — never program code. Whatever an AI sends back is checked here field by field; anything outside the allowed
// shape (scripts, code, formulas, HTML) is dropped, so nothing executable can ever be installed, and customers never
// see or handle code: they describe what they want, read a plain-English preview, and approve it.
const ROLES = ['Requester','Approver','Procurement','Warehouse','Finance','Sales','Auditor','Admin'];
const TYPES = ['text','number','boolean','date','select','reference'];
const CORE_REFS = { materials:'a material', customers:'a customer', suppliers:'a supplier' };
const RESERVED = new Set(['id','removed','createdat','createdby','updatedat','history','folderid','type','constructor','prototype','__proto__']);
const LIMITS = { models:8, fields:30, screens:10, options:30 };
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const words = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const slug = s => (String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'addon').slice(0, 24);

function validateSpec(raw){
  const errors = [], warnings = [];
  if(!raw || typeof raw !== 'object' || Array.isArray(raw)) return { spec:null, errors:['The AI did not return an add-on definition.'], warnings };
  const g = (raw.guide && typeof raw.guide === 'object') ? raw.guide : {};
  const spec = { name:clean(raw.name, 60), description:clean(raw.description, 400), guide:{ purpose:clean(g.purpose, 600), howto:clean(g.howto, 600), notes:clean(g.notes, 600) }, models:[], screens:[] };
  if(spec.name.length < 3) errors.push('The add-on needs a name.');
  if(words(spec.guide.purpose) < 4) errors.push('The guide must say what the add-on does (a sentence of 4 or more words).');
  if(words(spec.guide.howto) < 4) errors.push('The guide must say how people use it (a sentence of 4 or more words).');
  const models = Array.isArray(raw.models) ? raw.models : [];
  if(!models.length) errors.push('It needs at least one kind of record.');
  if(models.length > LIMITS.models) errors.push(`At most ${LIMITS.models} kinds of record per add-on.`);
  const keys = new Set();
  models.slice(0, LIMITS.models).forEach((m, i)=>{
    m = (m && typeof m === 'object') ? m : {};
    const key = clean(m.key, 31).toLowerCase(), label = clean(m.label, 60), mm = { key, label, labelPlural:clean(m.labelPlural, 60) || (label ? label + 's' : ''), fields:[] }, where = label || ('record type ' + (i+1));
    if(!/^[a-z][a-z0-9_]{1,30}$/.test(key)) errors.push(`${where}: its key must be lower-case letters, digits or _ (for example "vehicle").`);
    else if(keys.has(key)) errors.push(`The key "${key}" is used for two kinds of record.`);
    keys.add(key);
    if(!label) errors.push(`Record type ${i+1} needs a name.`);
    const fields = Array.isArray(m.fields) ? m.fields : [], names = new Set();
    if(!fields.length) errors.push(`${where}: it needs at least one field.`);
    if(fields.length > LIMITS.fields) errors.push(`${where}: at most ${LIMITS.fields} fields.`);
    fields.slice(0, LIMITS.fields).forEach((f, j)=>{
      f = (f && typeof f === 'object') ? f : {};
      const name = clean(f.name, 31).toLowerCase(), type = clean(f.type, 30), fw = `${where} → ${clean(f.label, 60) || name || 'field ' + (j+1)}`;
      if(!/^[a-z][a-z0-9_]{0,30}$/.test(name)) errors.push(`${fw}: its name must be lower-case letters, digits or _.`);
      else if(RESERVED.has(name.replace(/_/g, ''))) errors.push(`${fw}: "${name}" is a reserved name.`);
      else if(names.has(name)) errors.push(`${fw}: "${name}" is used twice.`);
      names.add(name);
      if(!TYPES.includes(type)) errors.push(`${fw}: the type "${type}" is not allowed — use ${TYPES.join(', ')}.`);
      const ff = { name, label:clean(f.label, 60) || name, type, options:[], ref:null };
      if(type === 'select'){
        const opts = Array.isArray(f.options) ? [...new Set(f.options.map(o=>clean(o, 60)).filter(Boolean))] : [];
        if(opts.length < 2) errors.push(`${fw}: a choice list needs at least two options.`);
        if(opts.length > LIMITS.options) errors.push(`${fw}: at most ${LIMITS.options} options.`);
        ff.options = opts.slice(0, LIMITS.options);
      }
      if(type === 'reference'){ const ref = clean(f.ref, 40); if(CORE_REFS[ref] || /^model:[a-z][a-z0-9_]{1,30}$/.test(ref)) ff.ref = ref; else errors.push(`${fw}: a link must point to materials, customers, suppliers or model:<key>.`); }
      mm.fields.push(ff);
    });
    spec.models.push(mm);
  });
  spec.models.forEach(m=>m.fields.forEach(f=>{ if(f.ref && f.ref.startsWith('model:') && !keys.has(f.ref.slice(6))) errors.push(`${m.label} → ${f.label}: links to "${f.ref.slice(6)}", which this add-on does not define.`); }));
  const screens = (Array.isArray(raw.screens) && raw.screens.length) ? raw.screens : spec.models.map(m=>({ model:m.key, label:m.labelPlural }));
  if(screens.length > LIMITS.screens) errors.push(`At most ${LIMITS.screens} menu pages per add-on.`);
  screens.slice(0, LIMITS.screens).forEach((s, i)=>{
    s = (s && typeof s === 'object') ? s : {};
    const model = clean(s.model, 31).toLowerCase(), m = spec.models.find(x=>x.key === model);
    if(!m){ errors.push(`Menu page ${i+1} shows "${model}", which is not defined.`); return; }
    const roles = [...new Set((Array.isArray(s.roles) ? s.roles : []).map(r=>clean(r, 20)).filter(r=>ROLES.includes(r)).concat(['Admin']))];
    spec.screens.push({ model, label:clean(s.label, 60) || m.labelPlural, roles });
  });
  const extra = Object.keys(raw).filter(k=>!['name','description','guide','models','screens'].includes(k));
  if(extra.length) warnings.push('Left out parts that add-ons cannot contain: ' + extra.map(k=>clean(k, 30)).join(', ') + '.');
  return { spec: errors.length ? null : spec, errors, warnings };
}

function describe(spec){
  const refText = r => r.startsWith('model:') ? 'a ' + ((spec.models.find(m=>m.key === r.slice(6)) || {}).label || r.slice(6)) : CORE_REFS[r];
  const typeText = f => {                    // only the matching description is computed (a plain field has no link target)
    switch(f.type){ case 'number': return 'a number'; case 'boolean': return 'yes / no'; case 'date': return 'a date';
      case 'select': return 'one of: ' + f.options.join(', '); case 'reference': return 'a link to ' + refText(f.ref); default: return 'text'; } };
  return { name:spec.name, description:spec.description, guide:spec.guide,
    screens: spec.screens.map(s=>({ label:s.label, roles:s.roles, shows:(spec.models.find(m=>m.key === s.model) || {}).labelPlural })),
    records: spec.models.map(m=>({ label:m.label, fields:m.fields.map(f=>({ label:f.label, kind:typeText(f) })) })) };
}
function changes(oldS, newS){
  if(!oldS) return [];
  const out = [], om = new Map(oldS.models.map(m=>[m.key, m])), nm = new Map(newS.models.map(m=>[m.key, m]));
  if(oldS.name !== newS.name) out.push(`Renamed from “${oldS.name}” to “${newS.name}”.`);
  newS.models.forEach(m=>{ const o = om.get(m.key);
    if(!o){ out.push(`Adds a new kind of record: ${m.label}.`); return; }
    const of = new Map(o.fields.map(f=>[f.name, f]));
    m.fields.forEach(f=>{ const x = of.get(f.name);
      if(!x) out.push(`${m.label}: adds “${f.label}”.`);
      else { if(x.type !== f.type) out.push(`${m.label}: “${f.label}” changes from ${x.type} to ${f.type} — values already saved stay as they are.`); else if(x.label !== f.label) out.push(`${m.label}: “${x.label}” is renamed “${f.label}”.`);
        if(f.type === 'select' && x.type === 'select' && x.options.join('|') !== f.options.join('|')) out.push(`${m.label}: the choices for “${f.label}” change to ${f.options.join(', ')}.`); } });
    o.fields.forEach(f=>{ if(!m.fields.some(x=>x.name === f.name)) out.push(`${m.label}: hides “${f.label}” — saved values are kept, not deleted.`); });
  });
  oldS.models.forEach(m=>{ if(!nm.has(m.key)) out.push(`Hides ${m.labelPlural} — saved records are kept, not deleted.`); });
  const sl = s => s.screens.map(x=>x.label + ' (' + x.roles.join(', ') + ')').join('; ');
  if(sl(oldS) !== sl(newS)) out.push('Menu pages: ' + sl(newS) + '.');
  if(oldS.guide.purpose !== newS.guide.purpose || oldS.guide.howto !== newS.guide.howto) out.push('The guide is updated.');
  return out.length ? out : ['No visible change.'];
}

const SYSTEM_PROMPT = `You design add-ons for Ledgerline, a business ERP. An add-on adds new kinds of records, with menu pages to list, create and edit them.
Reply with ONE JSON object and nothing else, in exactly this shape:
{"name":"Short add-on name","description":"One sentence.",
 "guide":{"purpose":"What it does, 1-2 plain sentences.","howto":"How people use it, 1-3 plain sentences.","notes":"Optional."},
 "models":[{"key":"lower_snake_singular","label":"Singular name","labelPlural":"Plural name",
   "fields":[{"name":"lower_snake","label":"Label people see","type":"text|number|boolean|date|select|reference","options":["select only, 2-30 choices"],"ref":"reference only: materials | customers | suppliers | model:<key of another record type in THIS add-on>"}]}],
 "screens":[{"model":"<record key>","label":"Menu name","roles":["Admin","Requester","Approver","Procurement","Warehouse","Finance","Sales","Auditor"]}]}
Rules:
- Only those six field types. No code, scripts, formulas, HTML or automation — the system cannot run them and will discard them.
- At most ${LIMITS.models} record types, ${LIMITS.fields} fields each, ${LIMITS.screens} menu pages. Keys and field names: lower-case letters, digits and _.
- Link to the company's existing materials, customers or suppliers whenever the request mentions products, items, stock, clients or vendors.
- Choose roles for each menu page from the list above according to who would use it; Admin always has access.
- The guide is required and must be written for everyday users, not developers.
- When asked to CHANGE an existing add-on you are given its current definition: return the COMPLETE new definition, keeping the same keys and field names for everything that stays, so saved records stay attached.`;
function buildPrompt(request, current){
  return (current ? 'CURRENT DEFINITION OF THE ADD-ON TO CHANGE:\n' + JSON.stringify(current) + '\n\nCHANGE REQUESTED:\n' : 'NEW ADD-ON REQUESTED:\n') + String(request).slice(0, 4000);
}

// Writes a checked definition into the company's database in the format the ERP already renders.
async function install(store, tenantId, spec, { folderId, version, userName }){
  const fid = folderId || ('ai-' + slug(spec.name) + '-' + Math.random().toString(36).slice(2, 7)), when = new Date().toISOString();
  const prev = (await store.getDoc(tenantId, 'addonFolders', fid));
  (await store.setDoc(tenantId, 'addonFolders', fid, { id:fid, name:spec.name, description:spec.description, version:String(version), author:'AI', aiManaged:true,
    guide:spec.guide, enabled:true, removed:false, createdByName:(prev && prev.createdByName) || userName, createdAt:(prev && prev.createdAt) || when, updatedAt:when }));
  const mid = key => 'm-' + fid + '-' + key, keep = new Set(spec.models.map(m=>mid(m.key)));
  for(const d of (await store.listDocs(tenantId, 'addonModels')).filter(d=>d.data.folderId === fid && !keep.has(d.id))) await store.setDoc(tenantId, 'addonModels', d.id, { ...d.data, removed:true });
  for(const m of spec.models) await store.setDoc(tenantId, 'addonModels', mid(m.key), { id:mid(m.key), folderId:fid, slug:m.key, label:m.label, labelPlural:m.labelPlural, removed:false,
    fields:m.fields.map(f=>({ name:f.name, label:f.label, type:f.type, options:f.options, refModel: f.type === 'reference' ? (f.ref.startsWith('model:') ? mid(f.ref.slice(6)) : f.ref) : null })) });
  const routeBase = 'x_' + fid.replace(/[^a-z0-9]/gi, '_'), views = spec.screens.map((s, i)=>({ id:'v-' + fid + '-' + i, route:routeBase + '_' + s.model + (i ? '_' + i : ''), s }));
  const keepV = new Set(views.map(v=>v.id));
  for(const d of (await store.listDocs(tenantId, 'addonViews')).filter(d=>d.data.folderId === fid && !keepV.has(d.id))) await store.setDoc(tenantId, 'addonViews', d.id, { ...d.data, removed:true });
  for(const v of views) await store.setDoc(tenantId, 'addonViews', v.id, { id:v.id, folderId:fid, modelId:mid(v.s.model), route:v.route, label:v.s.label, group:'Custom', roles:v.s.roles, removed:false });
  return fid;
}
async function remove(store, tenantId, folderId){
  const f = (await store.getDoc(tenantId, 'addonFolders', folderId)); if(!f || !f.aiManaged) return false;
  (await store.setDoc(tenantId, 'addonFolders', folderId, { ...f, enabled:false, removed:true, updatedAt:new Date().toISOString() }));
  return true;                                   // records are kept: removing an add-on never deletes business data
}
module.exports = { ROLES, TYPES, LIMITS, validateSpec, describe, changes, SYSTEM_PROMPT, buildPrompt, install, remove };
