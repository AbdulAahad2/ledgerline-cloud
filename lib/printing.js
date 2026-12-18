'use strict';
// Printing. Layouts are HTML + CSS with placeholders, filled in ON THE SERVER from the company's own data, and served as
// a page that is allowed no scripts and no outside resources at all. Companies change layouts by asking the AI (optionally
// showing it a photo of the form they want); they never handle the layout code, and nothing in a layout can run.
const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;

/* ---- the template language: {{path}}, {{helper path}}, {{#each list}}…{{/each}}, {{#if x}}…{{else}}…{{/if}} ---- */
function compile(src){
  const root = { kind:'root', body:[] }, stack = [root], re = /\{\{\s*([#\/]?)\s*([^}]*?)\s*\}\}/g, cur = () => { const n = stack[stack.length-1]; return n.kind === 'root' ? n.body : n.cur; };
  let last = 0, m;
  while((m = re.exec(src))){
    if(m.index > last) cur().push({ kind:'text', v:src.slice(last, m.index) });
    last = re.lastIndex; const sig = m[1], inner = m[2].trim();
    if(sig === '#'){ const [kw, path = ''] = inner.split(/\s+/); if(!['each','if','unless'].includes(kw)) throw new Error('Unknown block “' + kw + '”.'); const n = { kind:kw, path, body:[], alt:[] }; n.cur = n.body; cur().push(n); stack.push(n); }
    else if(sig === '/'){ const top = stack[stack.length-1]; if(stack.length < 2 || top.kind !== inner) throw new Error('“{{/' + inner + '}}” does not close an open block.'); stack.pop(); }
    else if(inner === 'else'){ const top = stack[stack.length-1]; if(stack.length < 2) throw new Error('“{{else}}” outside a block.'); top.cur = top.alt; }
    else { const parts = inner.split(/\s+/); cur().push(parts.length > 1 ? { kind:'var', helper:parts[0], path:parts[1] } : { kind:'var', path:parts[0] }); }
  }
  if(last < src.length) cur().push({ kind:'text', v:src.slice(last) });
  if(stack.length !== 1) throw new Error('A “{{#' + stack[stack.length-1].kind + '}}” block is never closed.');
  return root;
}
const BAD = new Set(['__proto__','constructor','prototype']);
function lookup(scopes, path){
  if(path === 'this' || path === '.') return scopes[scopes.length-1];
  const parts = String(path).split('.');
  for(let i = scopes.length-1; i >= 0; i--){
    let v = scopes[i], ok = true;
    for(const p of parts){ if(BAD.has(p) || v == null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, p)){ ok = false; break; } v = v[p]; }
    if(ok) return v;
  }
  return undefined;
}
const truthy = v => Array.isArray(v) ? v.length > 0 : !!v && v !== '0';
function render(src, ctx){
  const tree = typeof src === 'string' ? compile(src) : src, H = helpers(ctx);
  const out = (nodes, scopes) => nodes.map(n=>{
    if(n.kind === 'text') return n.v;
    if(n.kind === 'var'){ const v = lookup(scopes, n.path); if(n.helper){ const f = H[n.helper]; if(!f) throw new Error('Unknown helper “' + n.helper + '”.'); return h(f(v)); } return h(v == null ? '' : (typeof v === 'object' ? '' : v)); }
    const v = lookup(scopes, n.path);
    if(n.kind === 'if') return truthy(v) ? out(n.body, scopes) : out(n.alt, scopes);
    if(n.kind === 'unless') return !truthy(v) ? out(n.body, scopes) : out(n.alt, scopes);
    const list = Array.isArray(v) ? v.slice(0, 2000) : [];
    if(!list.length) return out(n.alt, scopes);
    return list.map((item, i)=>out(n.body, scopes.concat([{ '@n':i+1, '@index':i, '@first':i === 0, '@last':i === list.length-1 }, item]))).join('');
  }).join('');
  return out(tree.body, [ctx]);
}
function helpers(ctx){
  const num = v => Number(v);
  return {
    money: v => isNaN(num(v)) || v === '' || v == null ? '' : num(v).toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:2 }),
    number: v => isNaN(num(v)) || v === '' || v == null ? '' : num(v).toLocaleString('en-US', { maximumFractionDigits:4 }),
    date: v => fmtDate(v, ctx.dateFormat), words: v => amountInWords(v, ctx.currencyCode, ctx.wordsStyle),
    upper: v => String(v == null ? '' : v).toUpperCase(), lower: v => String(v == null ? '' : v).toLowerCase(),
  };
}
function fmtDate(v, fmt){
  if(!v) return ''; const d = new Date(v); if(isNaN(d)) return String(v);
  const dd = String(d.getUTCDate()).padStart(2,'0'), mm = String(d.getUTCMonth()+1).padStart(2,'0'), yy = d.getUTCFullYear();
  return fmt === 'MM/DD/YYYY' ? `${mm}/${dd}/${yy}` : fmt === 'YYYY-MM-DD' ? `${yy}-${mm}-${dd}` : `${dd}-${mm}-${yy}`;
}
/* ---- amount in words, international (million) or South Asian (lakh, crore) ---- */
const ONES = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
const TENS = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
const below1000 = n => { const hu = Math.floor(n/100), r = n % 100, w = []; if(hu) w.push(ONES[hu] + ' Hundred'); if(r){ if(r < 20) w.push(ONES[r]); else w.push(TENS[Math.floor(r/10)] + (r % 10 ? ' ' + ONES[r % 10] : '')); } return w.join(' '); };
function numberToWords(n, style){
  n = Math.floor(Math.abs(Number(n) || 0)); if(n === 0) return 'Zero';
  const scales = style === 'southasian' ? [[1e9,'Arab',100],[1e7,'Crore',100],[1e5,'Lakh',100],[1e3,'Thousand',100]] : [[1e12,'Trillion',1000],[1e9,'Billion',1000],[1e6,'Million',1000],[1e3,'Thousand',1000]];
  const w = [];
  for(const [size, name] of scales){ if(n >= size){ const q = Math.floor(n / size); w.push((q >= 1000 ? numberToWords(q, style) : below1000(q)) + ' ' + name); n %= size; } }
  if(n) w.push(below1000(n));
  return w.join(' ');
}
const CCY_WORDS = { PKR:['Rupees','Paisa'], INR:['Rupees','Paise'], LKR:['Rupees','Cents'], BDT:['Taka','Poisha'], USD:['Dollars','Cents'], AUD:['Dollars','Cents'], CAD:['Dollars','Cents'], SGD:['Dollars','Cents'], GBP:['Pounds','Pence'], EUR:['Euros','Cents'], AED:['Dirhams','Fils'], SAR:['Riyals','Halalas'], ZAR:['Rand','Cents'] };
function amountInWords(amount, currency, style){
  const a = Math.abs(Number(amount) || 0), whole = Math.floor(a + 1e-9), cents = Math.round((a - whole) * 100), [major, minor] = CCY_WORDS[currency] || [currency || '', 'Cents'];
  return [major, numberToWords(whole, style), cents ? 'and ' + minor + ' ' + numberToWords(cents, style) : '', 'Only'].filter(Boolean).join(' ');
}
/* ---- remove anything a layout must not contain (the print page's own policy also blocks it) ---- */
function sanitize(html){
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\s*(script|iframe|object|embed|form|input|button|textarea|select|link|meta|base|frame|frameset|svg|math|template|noscript)\b[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, '');
  s = s.replace(/<\s*\/?\s*(script|iframe|object|embed|form|input|button|textarea|select|link|meta|base|frame|frameset|svg|math|template|noscript)\b[^>]*>/gi, '');
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s(href|src|action|formaction|xlink:href|srcset|background|poster)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (all, attr, val)=>/^["']?\s*data:image\//i.test(val) ? all : '');
  s = s.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!data:image\/)[^)]*\)/gi, 'none').replace(/expression\s*\(/gi, '(');
  return s;
}

/* ---- what a layout can show ---- */
const TYPES = {
  PR:'Purchase Requisition', PO:'Purchase Order', GRN:'Goods Receipt Note', INV:'Vendor Invoice', EXP:'Vendor Bill', LC:'Landed Cost Bill', PAY:'Payment Voucher',
  VCN:'Debit Note (Vendor Credit Note)', SO:'Sales Order', DO:'Delivery Note', SINV:'Sales Invoice', RCPT:'Receipt Voucher', SCN:'Credit Note', RTV:'Return to Vendor',
  PRODORD:'Production Order', journal:'Journal Voucher', statement:'Statement of Account', cheque:'Cheque', payslip:'Payslip' };
const CUSTOMER_SIDE = ['SO','DO','SINV','RCPT','SCN'];
const termDays = p => { const m = String((p && p.terms) || '').match(/(\d+)/); return m ? Number(m[1]) : 30; };
async function chequeSettings(store, tid){
  const s = (await store.getDoc(tid, 'settings', 'cheque')) || {};
  return { offsetX:Number(s.offsetX) || 0, offsetY:Number(s.offsetY) || 0, wordsStyle:s.wordsStyle === 'southasian' ? 'southasian' : 'international', crossing:s.crossing !== false, widthMm:Number(s.widthMm) || 203, heightMm:Number(s.heightMm) || 89, dateFormat:s.dateFormat || 'DD-MM-YYYY' };
}
async function companyOf(store, tid){
  const c = (await store.getDoc(tid, 'settings', 'company')) || {}, loc = (await store.getDoc(tid, 'settings', 'localization')) || {};
  return { company:{ name:c.name || '', taxId:c.taxId || '', address:c.address || '', phone:c.phone || '', email:c.email || '', taxIdLabel:loc.taxIdLabel || 'Tax ID' }, localCcy:loc.currency || '' };
}
async function docContext(store, tid, doc){
  const { company, localCcy } = (await companyOf(store, tid)), cs = (await chequeSettings(store, tid));
  const mats = Object.fromEntries((await store.listDocs(tid, 'materials')).map(d=>[d.id, d.data]));
  const partner = (doc.partnerId && (await store.getDoc(tid, CUSTOMER_SIDE.includes(doc.type) ? 'customers' : 'suppliers', doc.partnerId))) || {};
  const src = doc.sourceDocId ? (await store.getDoc(tid, 'documents', doc.sourceDocId)) : null, cur = doc.currency || localCcy;
  let lines = (doc.lines || []).map((l, i)=>{ const m = mats[l.materialId] || {}, amount = l.net != null ? Number(l.net) : r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
    return { n:i+1, item:m.name || l.description || '', unit:m.unit || '', qty:l.qty != null ? l.qty : 1, unitPrice:l.unitPrice != null ? l.unitPrice : amount, amount }; });
  if(['PAY','RCPT','SCN','VCN'].includes(doc.type)) lines = [{ n:1, item:(doc.type === 'PAY' ? 'Payment against ' : doc.type === 'RCPT' ? 'Receipt against ' : 'Credit against ') + ((src && src.number) || '') + (doc.notes ? ' — ' + doc.notes : ''), unit:'', qty:1, unitPrice:doc.total, amount:doc.total }];
  const taxes = (doc.taxBreakdown || []).map(t=>({ label:t.label || t.code, rate:t.rate, base:t.base, amount:t.amount }));
  const tax = r2(taxes.reduce((s, t)=>s + (Number(t.amount) || 0), 0)), total = r2(doc.total);
  return { currencyCode:cur, wordsStyle:cs.wordsStyle, dateFormat:cs.dateFormat, company,
    doc:{ number:doc.number, type:doc.type, title:TYPES[doc.type] || doc.type, status:doc.status, date:doc.valueDate || doc.createdAt, notes:doc.notes || '', ref:doc.externalRef || doc.vendorRef || '',
      createdBy:doc.createdByName || '', approvedBy:doc.approvedByName || '', currency:cur, partyLabel:CUSTOMER_SIDE.includes(doc.type) ? 'Customer' : 'Supplier',
      withheld:doc.whtAmount ? r2(doc.whtAmount) : 0, cash:doc.cashAmount != null ? r2(doc.cashAmount) : total },
    partner:{ name:partner.name || '', taxId:partner.taxId || '', email:partner.email || '', phone:partner.phone || '', address:partner.address || '', terms:partner.terms || '' },
    source: src ? { number:src.number, title:TYPES[src.type] || src.type } : null, lines, taxes,
    totals:{ subtotal:doc.netAmount != null ? r2(doc.netAmount) : r2(total - tax), tax, total, hasTax:taxes.length > 0 },
    approvals:((doc.approval && doc.approval.levels) || []).filter(l=>l.status === 'approved').map(l=>({ label:l.label, by:l.byName || '', date:l.at || '' })) };
}
async function chequeContext(store, tid, doc){
  const base = (await docContext(store, tid, doc)), cs = (await chequeSettings(store, tid)), { localCcy } = (await companyOf(store, tid));
  const amount = r2(doc.localCash != null ? doc.localCash : (doc.cashAmount != null ? doc.cashAmount : doc.total)), d = new Date(doc.valueDate || doc.createdAt);
  const digits = isNaN(d) ? '' : String(d.getUTCDate()).padStart(2,'0') + String(d.getUTCMonth()+1).padStart(2,'0') + d.getUTCFullYear();
  const at = (x, y) => ({ x:r2(x + cs.offsetX), y:r2(y + cs.offsetY) });
  return { ...base, currencyCode:localCcy || base.currencyCode, cheque:{ payee:base.partner.name, amount, words:amountInWords(amount, localCcy || base.currencyCode, cs.wordsStyle), date:doc.valueDate || doc.createdAt, dateDigits:digits,
    crossing:cs.crossing, widthMm:cs.widthMm, heightMm:cs.heightMm, pos:{ crossing:at(6,4), date:at(150,9), payee:at(24,23), words:at(30,32), figures:at(160,37) } } };
}
async function statementContext(store, tid, kind, partnerId){
  const { company, localCcy } = (await companyOf(store, tid)), cs = (await chequeSettings(store, tid)), docs = (await store.listDocs(tid, 'documents')).map(d=>({ id:d.id, ...d.data }));
  const partner = (await store.getDoc(tid, kind === 'ar' ? 'customers' : 'suppliers', partnerId)) || {}, types = kind === 'ar' ? ['SINV'] : ['INV','LC','EXP'], clearing = kind === 'ar' ? ['RCPT','SCN'] : ['PAY','VCN'];
  const items = docs.filter(d=>types.includes(d.type) && d.status === 'POSTED' && d.partnerId === partnerId).map(inv=>{
    const paid = r2(docs.filter(p=>clearing.includes(p.type) && p.sourceDocId === inv.id && p.status === 'POSTED').reduce((s, p)=>s + (Number(p.total) || 0), 0)), issued = new Date(inv.valueDate || inv.createdAt), due = new Date(issued.getTime() + termDays(partner)*864e5);
    return { number:inv.number, date:issued.toISOString(), due:due.toISOString(), amount:r2(inv.total), paid, open:r2(inv.total - paid), daysOverdue:Math.max(0, Math.floor((Date.now() - due.getTime())/864e5)), currency:inv.currency || localCcy };
  }).filter(i=>i.open > 0.005).sort((a, b)=>a.due.localeCompare(b.due));
  return { currencyCode:partner.currency || localCcy, wordsStyle:cs.wordsStyle, dateFormat:cs.dateFormat, company, doc:{ title:TYPES.statement, date:new Date().toISOString(), partyLabel:kind === 'ar' ? 'Customer' : 'Supplier', isCustomer:kind === 'ar' },
    partner:{ name:partner.name || '', taxId:partner.taxId || '', terms:partner.terms || '' }, items, totals:{ open:r2(items.reduce((s, i)=>s + i.open, 0)), overdue:r2(items.filter(i=>i.daysOverdue > 0).reduce((s, i)=>s + i.open, 0)) } };
}
async function journalContext(store, tid, je){
  const { company, localCcy } = (await companyOf(store, tid)), cs = (await chequeSettings(store, tid)), names = Object.fromEntries((await store.listDocs(tid, 'glAccounts')).map(d=>[d.data.code || d.id, d.data.name]));
  const lines = (je.lines || []).map((l, i)=>({ n:i+1, account:l.account, name:names[l.account] || '', debit:Number(l.debit) || 0, credit:Number(l.credit) || 0, costCenter:l.costCenter || '' }));
  const total = r2(lines.reduce((s, l)=>s + l.debit, 0));
  return { currencyCode:localCcy, wordsStyle:cs.wordsStyle, dateFormat:cs.dateFormat, company, doc:{ title:TYPES.journal, number:je.reference || je.id, date:je.date || je.postedAt, notes:je.description || '', createdBy:je.postedByName || '' }, lines, totals:{ total } };
}
async function payslipContext(store, tid, run, l){
  const { company, localCcy } = (await companyOf(store, tid)), cs = (await chequeSettings(store, tid)), dim = Number(l.days) || 30;
  return { currencyCode:localCcy, wordsStyle:cs.wordsStyle, dateFormat:cs.dateFormat, company, doc:{ title:'Payslip', number:run.period, period:run.period, date:run.period + '-' + String(dim).padStart(2,'0') },
    employee:{ name:l.name, employeeNo:l.employeeNo || '', designation:l.designation || '', department:l.department || '', idNumber:l.idNumber || '', bankAccount:l.bankAccount || '', paymentMethod:l.paymentMethod || '' },
    days:{ total:dim, paid:r2((Number(l.worked) || 0) - (Number(l.unpaid) || 0)), unpaid:Number(l.unpaid) || 0 },
    earnings:(l.earnings || []).map(e=>({ name:e.name, amount:e.amount, taxable:e.taxable !== false })),
    deductions:[{ name:'Income tax', amount:Number(l.tax) || 0 }].concat((l.contributions || []).map(c=>({ name:c.name, amount:c.employee }))).concat((l.deductions || []).map(d=>({ name:d.name, amount:d.amount }))).filter(d=>d.amount > 0 || d.name === 'Income tax'),
    totals:{ gross:Number(l.gross) || 0, deductions:r2((Number(l.gross) || 0) - (Number(l.net) || 0)), net:Number(l.net) || 0, total:Number(l.net) || 0 } };
}
async function sampleContext(type){
  const now = new Date().toISOString(), company = { name:'Your Company Ltd', taxId:'1234567-8', address:'12 Main Boulevard, Karachi', phone:'+92 21 0000000', email:'accounts@example.com', taxIdLabel:'NTN / STRN' };
  if(type === 'statement') return { currencyCode:'PKR', company, doc:{ title:TYPES.statement, date:now, partyLabel:'Customer', isCustomer:true }, partner:{ name:'Sample Customer (Pvt) Ltd', taxId:'7654321-0', terms:'Net 30' },
    items:[{ number:'SINV-1001', date:now, due:now, amount:118000, paid:18000, open:100000, daysOverdue:12, currency:'PKR' }], totals:{ open:100000, overdue:100000 } };
  if(type === 'payslip') return (await payslipContext({ getDoc:()=>null, listDocs:()=>[] }, '', { period:'2026-12' }, { name:'Ayesha Khan', employeeNo:'E-001', designation:'Accountant', department:'Finance', idNumber:'35202-1234567-1', bankAccount:'PK00 MEZN 0000 0000 0000', paymentMethod:'bank', days:31, worked:31, unpaid:0,
    earnings:[{ name:'Basic salary', amount:150000, taxable:true }, { name:'House rent', amount:45000, taxable:true }, { name:'Medical', amount:15000, taxable:false }], tax:12000, contributions:[{ name:'Provident fund', employee:12495 }], deductions:[{ name:'Loan instalment', amount:5000 }], gross:210000, net:180505 }));
  if(type === 'journal') return { currencyCode:'PKR', company, doc:{ title:TYPES.journal, number:'JV-0042', date:now, notes:'Monthly rent accrual', createdBy:'Accounts' }, lines:[{ n:1, account:'6000', name:'Rent Expense', debit:150000, credit:0, costCenter:'ADMIN' }, { n:2, account:'2000', name:'Accrued Liabilities', debit:0, credit:150000, costCenter:'' }], totals:{ total:150000 } };
  const t = type === 'cheque' ? 'PAY' : type, customer = CUSTOMER_SIDE.includes(t);
  const ctx = { currencyCode:'PKR', wordsStyle:'international', dateFormat:'DD-MM-YYYY', company,
    doc:{ number:t + '-20261216-0001', type:t, title:TYPES[t] || t, status:'POSTED', date:now, notes:'', ref:'REF-77', createdBy:'Sara Khan', approvedBy:'Gina GM', currency:'PKR', partyLabel:customer ? 'Customer' : 'Supplier', withheld:0, cash:118000 },
    partner:{ name:customer ? 'Sample Customer (Pvt) Ltd' : 'Sample Supplier Traders', taxId:'7654321-0', email:'', phone:'', address:'Plot 5, Industrial Area', terms:'Net 30' }, source:{ number:'PO-20261201-0009', title:'Purchase Order' },
    lines:[{ n:1, item:'Steel Rod 10mm', unit:'KG', qty:500, unitPrice:180, amount:90000 }, { n:2, item:'Packaging Box — Medium', unit:'PCS', qty:100, unitPrice:100, amount:10000 }],
    taxes:[{ label:'Sales tax 18%', rate:18, base:100000, amount:18000 }], totals:{ subtotal:100000, tax:18000, total:118000, hasTax:true }, approvals:[{ label:'Manager', by:'Pat Procurement', date:now }] };
  if(type === 'cheque') ctx.cheque = { payee:'Sample Supplier Traders', amount:118000, words:amountInWords(118000, 'PKR', 'international'), date:now, dateDigits:'16122026', crossing:true, widthMm:203, heightMm:89,
    pos:{ crossing:{x:6,y:4}, date:{x:150,y:9}, payee:{x:24,y:23}, words:{x:30,y:32}, figures:{x:160,y:37} } };
  return ctx;
}

/* ---- the built-in layouts ---- */
const BASE_CSS = `@page{size:A4;margin:14mm}body{font:12px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:0}.hdr{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:8px}
.co{font-size:18px;font-weight:700}.title{font-size:20px;font-weight:700;text-align:right}.meta{text-align:right}.party{margin:12px 0;padding:8px;border:1px solid #ccc}
table.lines{width:100%;border-collapse:collapse;margin-top:10px}table.lines th,table.lines td{border-bottom:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}.n{text-align:right!important}
table.totals{margin-left:auto;margin-top:10px;min-width:45%;border-collapse:collapse}table.totals td{padding:4px 6px}tr.grand td{border-top:2px solid #111;font-weight:700;font-size:14px}
.words{margin-top:8px;font-style:italic}.sig{display:flex;gap:24px;margin-top:56px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;font-size:11px}`;
const DOC_LAYOUT = `<style>${BASE_CSS}</style>
<div class="hdr"><div><div class="co">{{company.name}}</div>{{#if company.address}}<div>{{company.address}}</div>{{/if}}{{#if company.taxId}}<div>{{company.taxIdLabel}}: {{company.taxId}}</div>{{/if}}</div>
<div><div class="title">{{doc.title}}</div><div class="meta">No. <strong>{{doc.number}}</strong><br>Date: {{date doc.date}}{{#if source}}<br>Against: {{source.title}} {{source.number}}{{/if}}{{#if doc.ref}}<br>Reference: {{doc.ref}}{{/if}}</div></div></div>
{{#if partner.name}}<div class="party"><strong>{{doc.partyLabel}}:</strong> {{partner.name}}{{#if partner.address}} — {{partner.address}}{{/if}}{{#if partner.taxId}}<br>{{company.taxIdLabel}}: {{partner.taxId}}{{/if}}</div>{{/if}}
<table class="lines"><thead><tr><th>#</th><th>Description</th><th class="n">Quantity</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
{{#each lines}}<tr><td>{{@n}}</td><td>{{item}}</td><td class="n">{{number qty}} {{unit}}</td><td class="n">{{money unitPrice}}</td><td class="n">{{money amount}}</td></tr>{{/each}}</tbody></table>
<table class="totals">{{#if totals.hasTax}}<tr><td>Subtotal</td><td class="n">{{money totals.subtotal}}</td></tr>{{#each taxes}}<tr><td>{{label}}</td><td class="n">{{money amount}}</td></tr>{{/each}}{{/if}}
<tr class="grand"><td>Total {{doc.currency}}</td><td class="n">{{money totals.total}}</td></tr>{{#if doc.withheld}}<tr><td>Tax withheld</td><td class="n">{{money doc.withheld}}</td></tr><tr><td>Paid in cash / bank</td><td class="n">{{money doc.cash}}</td></tr>{{/if}}</table>
<div class="words">{{words totals.total}}</div>{{#if doc.notes}}<p>Notes: {{doc.notes}}</p>{{/if}}
<div class="sig"><div>Prepared by<br><strong>{{doc.createdBy}}</strong></div>{{#each approvals}}<div>{{label}}<br><strong>{{by}}</strong> · {{date date}}</div>{{/each}}<div>Received by</div></div>`;
const STATEMENT_LAYOUT = `<style>${BASE_CSS}</style>
<div class="hdr"><div><div class="co">{{company.name}}</div>{{#if company.taxId}}<div>{{company.taxIdLabel}}: {{company.taxId}}</div>{{/if}}</div><div><div class="title">{{doc.title}}</div><div class="meta">As of {{date doc.date}}</div></div></div>
<div class="party"><strong>{{doc.partyLabel}}:</strong> {{partner.name}}{{#if partner.taxId}} · {{company.taxIdLabel}}: {{partner.taxId}}{{/if}}{{#if partner.terms}} · Terms: {{partner.terms}}{{/if}}</div>
<table class="lines"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="n">Amount</th><th class="n">Paid</th><th class="n">Open</th><th class="n">Days overdue</th></tr></thead><tbody>
{{#each items}}<tr><td>{{number}}</td><td>{{date date}}</td><td>{{date due}}</td><td class="n">{{money amount}}</td><td class="n">{{money paid}}</td><td class="n">{{money open}}</td><td class="n">{{daysOverdue}}</td></tr>{{else}}<tr><td colspan="7">Nothing outstanding.</td></tr>{{/each}}</tbody></table>
<table class="totals"><tr class="grand"><td>{{#if doc.isCustomer}}Total due from you{{else}}Total we owe{{/if}}</td><td class="n">{{money totals.open}}</td></tr><tr><td>Of which overdue</td><td class="n">{{money totals.overdue}}</td></tr></table>`;
const JOURNAL_LAYOUT = `<style>${BASE_CSS}</style>
<div class="hdr"><div><div class="co">{{company.name}}</div></div><div><div class="title">{{doc.title}}</div><div class="meta">No. <strong>{{doc.number}}</strong><br>Date: {{date doc.date}}</div></div></div>
{{#if doc.notes}}<p><strong>Narration:</strong> {{doc.notes}}</p>{{/if}}
<table class="lines"><thead><tr><th>#</th><th>Account</th><th>Cost center</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>
{{#each lines}}<tr><td>{{@n}}</td><td>{{account}} — {{name}}</td><td>{{costCenter}}</td><td class="n">{{#if debit}}{{money debit}}{{/if}}</td><td class="n">{{#if credit}}{{money credit}}{{/if}}</td></tr>{{/each}}</tbody></table>
<table class="totals"><tr class="grand"><td>Total</td><td class="n">{{money totals.total}}</td></tr></table><div class="words">{{words totals.total}}</div>
<div class="sig"><div>Prepared by<br><strong>{{doc.createdBy}}</strong></div><div>Checked by</div><div>Approved by</div></div>`;
const CHEQUE_LAYOUT = `<style>@page{size:{{cheque.widthMm}}mm {{cheque.heightMm}}mm;margin:0}body{margin:0;font:14px Arial,Helvetica,sans-serif}.cq{position:relative;width:{{cheque.widthMm}}mm;height:{{cheque.heightMm}}mm}.f{position:absolute;white-space:nowrap}
.cross{transform:rotate(-18deg);border-top:1px solid #000;border-bottom:1px solid #000;padding:1mm 3mm;font-size:10px;font-weight:700}.digits{letter-spacing:3.6mm;font-size:15px}.words{white-space:normal;width:120mm;line-height:8mm}.fig{font-size:16px;font-weight:700}</style>
<div class="cq">{{#if cheque.crossing}}<div class="f cross" style="left:{{cheque.pos.crossing.x}}mm;top:{{cheque.pos.crossing.y}}mm">A/C PAYEE ONLY</div>{{/if}}
<div class="f digits" style="left:{{cheque.pos.date.x}}mm;top:{{cheque.pos.date.y}}mm">{{cheque.dateDigits}}</div>
<div class="f" style="left:{{cheque.pos.payee.x}}mm;top:{{cheque.pos.payee.y}}mm">{{cheque.payee}}</div>
<div class="f words" style="left:{{cheque.pos.words.x}}mm;top:{{cheque.pos.words.y}}mm">{{cheque.words}}</div>
<div class="f fig" style="left:{{cheque.pos.figures.x}}mm;top:{{cheque.pos.figures.y}}mm">{{money cheque.amount}}/-</div></div>`;
const PAYSLIP_LAYOUT = `<style>${BASE_CSS}.cols{display:flex;gap:20px}.cols table{flex:1}.net{margin-top:14px;padding:10px;border:2px solid #111;font-size:15px;font-weight:700;display:flex;justify-content:space-between}</style>
<div class="hdr"><div><div class="co">{{company.name}}</div>{{#if company.address}}<div>{{company.address}}</div>{{/if}}</div><div><div class="title">Payslip</div><div class="meta">Month: <strong>{{doc.period}}</strong></div></div></div>
<div class="party"><strong>{{employee.name}}</strong>{{#if employee.employeeNo}} · {{employee.employeeNo}}{{/if}}{{#if employee.designation}} · {{employee.designation}}{{/if}}{{#if employee.department}} · {{employee.department}}{{/if}}{{#if employee.idNumber}}<br>ID: {{employee.idNumber}}{{/if}}<br>Days paid: {{days.paid}} of {{days.total}}{{#if days.unpaid}} ({{days.unpaid}} unpaid leave){{/if}}</div>
<div class="cols"><table class="lines"><thead><tr><th>Earnings</th><th class="n">Amount</th></tr></thead><tbody>{{#each earnings}}<tr><td>{{name}}{{#unless taxable}} (not taxable){{/unless}}</td><td class="n">{{money amount}}</td></tr>{{/each}}<tr><td><strong>Gross</strong></td><td class="n"><strong>{{money totals.gross}}</strong></td></tr></tbody></table>
<table class="lines"><thead><tr><th>Deductions</th><th class="n">Amount</th></tr></thead><tbody>{{#each deductions}}<tr><td>{{name}}</td><td class="n">{{money amount}}</td></tr>{{/each}}<tr><td><strong>Total deductions</strong></td><td class="n"><strong>{{money totals.deductions}}</strong></td></tr></tbody></table></div>
<div class="net"><span>Net pay</span><span>{{money totals.net}}</span></div><div class="words">{{words totals.net}}</div>
<p style="font-size:11px;margin-top:10px">Paid by {{employee.paymentMethod}}{{#if employee.bankAccount}} to {{employee.bankAccount}}{{/if}}.</p>`;
const defaultLayout = type => type === 'statement' ? STATEMENT_LAYOUT : type === 'journal' ? JOURNAL_LAYOUT : type === 'cheque' ? CHEQUE_LAYOUT : type === 'payslip' ? PAYSLIP_LAYOUT : DOC_LAYOUT;
function page(title, body, nonce, autoPrint){
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><style>@media print{.noprint{display:none!important}}.noprint{font:13px Arial,sans-serif;background:#fffbe6;border-bottom:1px solid #e6d58a;padding:8px 12px;margin:0 0 10px}</style></head>
<body><div class="noprint">Press <strong>Ctrl + P</strong> (⌘P on a Mac) to print or save as PDF.</div>${body}${autoPrint ? `<script nonce="${nonce}">window.addEventListener('load',function(){setTimeout(function(){window.print()},300)})</script>` : ''}</body></html>`;
}
const FIELD_GUIDE = `Placeholders (all text is inserted safely): {{company.name}} {{company.address}} {{company.taxId}} {{company.taxIdLabel}} {{company.phone}} {{company.email}}
{{doc.title}} {{doc.number}} {{doc.date}} {{doc.ref}} {{doc.notes}} {{doc.currency}} {{doc.createdBy}} {{doc.approvedBy}} {{doc.partyLabel}} {{doc.withheld}} {{doc.cash}}
{{partner.name}} {{partner.address}} {{partner.taxId}} {{partner.terms}} {{source.title}} {{source.number}}
Lines: {{#each lines}} {{@n}} {{item}} {{unit}} {{qty}} {{unitPrice}} {{amount}} {{/each}} — taxes: {{#each taxes}} {{label}} {{rate}} {{base}} {{amount}} {{/each}}
Totals: {{totals.subtotal}} {{totals.tax}} {{totals.total}} {{totals.hasTax}} — approvals: {{#each approvals}} {{label}} {{by}} {{date}} {{/each}}
Statement only: {{#each items}} {{number}} {{date}} {{due}} {{amount}} {{paid}} {{open}} {{daysOverdue}} {{/each}} {{totals.open}} {{totals.overdue}} {{doc.isCustomer}}
Payslip only: {{doc.period}} {{employee.name}} {{employee.employeeNo}} {{employee.designation}} {{employee.department}} {{employee.idNumber}} {{employee.bankAccount}} {{employee.paymentMethod}} {{days.paid}} {{days.total}} {{days.unpaid}} {{#each earnings}} {{name}} {{amount}} {{taxable}} {{/each}} {{#each deductions}} {{name}} {{amount}} {{/each}} {{totals.gross}} {{totals.deductions}} {{totals.net}}
Journal voucher only: {{#each lines}} {{account}} {{name}} {{costCenter}} {{debit}} {{credit}} {{/each}}
Cheque only: {{cheque.payee}} {{cheque.amount}} {{cheque.words}} {{cheque.date}} {{cheque.dateDigits}} (DDMMYYYY) {{cheque.crossing}} {{cheque.widthMm}} {{cheque.heightMm}} and positions in mm that include the company's calibration: {{cheque.pos.date.x}} {{cheque.pos.date.y}} {{cheque.pos.payee.x}} {{cheque.pos.payee.y}} {{cheque.pos.words.x}} {{cheque.pos.words.y}} {{cheque.pos.figures.x}} {{cheque.pos.figures.y}} {{cheque.pos.crossing.x}} {{cheque.pos.crossing.y}}
Helpers: {{money x}} {{number x}} {{date x}} {{words x}} (amount in words with the currency, e.g. "Rupees Five Thousand Only") {{upper x}} {{lower x}}
Blocks: {{#each list}}…{{else}}shown when empty{{/each}}  {{#if x}}…{{else}}…{{/if}}  {{#unless x}}…{{/unless}}`;
const DESIGN_PROMPT = `You design print layouts for Ledgerline, a business ERP. Reply with ONE JSON object and nothing else: {"html":"<style>…</style> …"}.
The html is a complete printable layout made ONLY of HTML and CSS plus the placeholders below. Rules:
- No <script>, no event attributes (onclick…), no forms, no external links, fonts, stylesheets or images. Inline CSS only; an image only as a data: URL. Anything else is removed.
- Use @page for the paper size and mm units for positions. Keep a document to one page where possible.
- Repeat rows with {{#each lines}}…{{/each}}. Use {{money …}} for amounts, {{date …}} for dates, {{words …}} for amounts in words.
- For a cheque, position each field absolutely with left/top taken from the {{cheque.pos.*}} placeholders (they include the company's calibration), so it lines up with the bank's printed cheque leaf.
- If you are shown a picture of an existing form, reproduce its layout, wording, order and proportions as closely as you can, using the placeholders for the data.
- If you are given the current layout to change, return the COMPLETE new layout.
${FIELD_GUIDE}`;
module.exports = { compile, render, sanitize, amountInWords, numberToWords, fmtDate, TYPES, docContext, chequeContext, statementContext, journalContext, payslipContext, sampleContext, defaultLayout, page, DESIGN_PROMPT, h };
