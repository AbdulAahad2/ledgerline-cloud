'use strict';
// Daily exchange rates. A company's books are kept in its local currency; for each foreign currency it uses (its rate
// table, suppliers and customers), the server adds the day's rate — local currency per 1 unit — unless someone has
// already entered a rate for that day, which always wins.
const r6 = x => Math.round(x * 1e6) / 1e6;
async function fetchTable(cfg, base){
  const r = await fetch(cfg.fxRatesUrl.replace('{BASE}', encodeURIComponent(base)), { signal:AbortSignal.timeout(15000) });
  if(!r.ok) throw new Error('the rate provider answered ' + r.status);
  const j = await r.json(), rates = j.rates || j.conversion_rates;
  if(!rates || typeof rates !== 'object') throw new Error('the rate provider sent no rates');
  return rates;   // units of each currency per 1 unit of the base
}
async function currenciesInUse(store, tid, local){
  const set = new Set((await store.listDocs(tid, 'fxRates')).map(d => String((d.data && d.data.code) || d.id).toUpperCase()));   // listDocs gives { id, data }
  for(const c of ['suppliers', 'customers']) (await store.listDocs(tid, c)).forEach(p => { if(p.data && p.data.currency) set.add(String(p.data.currency).toUpperCase()); });
  set.delete(local); return [...set].filter(c => /^[A-Z]{3}$/.test(c)).sort();
}
async function refreshCompany(store, tid, cfg, cache = new Map(), today = new Date().toISOString().slice(0, 10)){
  const loc = (await store.getDoc(tid, 'settings', 'localization')) || {}, local = String(loc.currency || '').toUpperCase();
  if(!/^[A-Z]{3}$/.test(local)) return { updated:[], date:today, note:'Choose the company’s country first.' };
  const doc = async c => (await store.getDoc(tid, 'fxRates', c)) || { code:c, rates:[] };
  const need = []; for(const c of await currenciesInUse(store, tid, local)) if(!(((await doc(c)).rates) || []).some(r => r.date === today)) need.push(c);
  if(!need.length) return { updated:[], date:today };
  if(!cache.has(local)) cache.set(local, fetchTable(cfg, local));
  const table = await cache.get(local), updated = [];
  for(const c of need){ const per = Number(table[c]); if(!(per > 0)) continue; const d = (await doc(c));
    (await store.setDoc(tid, 'fxRates', c, { ...d, code:c, rates:(d.rates || []).concat([{ date:today, rate:r6(1 / per), source:'daily feed' }]).sort((a, b) => a.date.localeCompare(b.date)) })); updated.push(c); }
  return { updated, date:today };
}
module.exports = { refreshCompany, currenciesInUse };
