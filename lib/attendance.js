'use strict';
// Attendance from outside the app: fingerprint and face devices that push their punches (the ZKTeco-style "ADMS"/iclock
// protocol most such terminals speak), and any website or system that sends punches with a device key.
const crypto = require('node:crypto');
const r2 = x => Math.round(x * 100) / 100;
function hoursBetween(a, b){ if(!a || !b || b <= a) return 0; const [ah, am] = a.split(':').map(Number), [bh, bm] = b.split(':').map(Number); return r2(((bh * 60 + bm) - (ah * 60 + am)) / 60); }
// The first punch of a day is "in", the last is "out" — the same rule as clocking in and out in the app.
async function applyPunch(store, tid, employeeNo, when, source){
  const no = String(employeeNo == null ? '' : employeeNo).trim(); if(!no) return { ok:false, error:'missing employee number' };
  const m = String(when || '').trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/); if(!m) return { ok:false, error:'time must look like 2026-12-16 09:02:11' };
  const emp = (await store.listDocs(tid, 'employees')).map(r => ({ id:r.id, ...r.data })).find(e => String(e.employeeNo || '').trim().toLowerCase() === no.toLowerCase());   // listDocs gives { id, data }
  if(!emp) return { ok:false, error:'no employee with number ' + no };
  const date = m[1], time = m[2], id = emp.id + '_' + date, cur = (await store.getDoc(tid, 'attendance', id)) || { employeeId:emp.id, employeeName:emp.name, date, punches:[] };
  if((cur.punches || []).some(p => p.time === time && p.source === source)) return { ok:true, duplicate:true };   // devices resend; count each punch once
  const punches = (cur.punches || []).concat([{ time, source }]).sort((a, b) => a.time.localeCompare(b.time)), inT = punches[0].time, outT = punches.length > 1 ? punches[punches.length - 1].time : '';
  (await store.setDoc(tid, 'attendance', id, { ...cur, employeeName:emp.name, punches, in:inT, out:outT, hours:hoursBetween(inT, outT), status:'present', source, updatedAt:new Date().toISOString() }));
  return { ok:true };
}
// ATTLOG lines: PIN <tab> YYYY-MM-DD HH:MM:SS <tab> status <tab> verify …
function parseAttlog(body){ return String(body || '').split(/\r?\n/).map(l => l.split('\t')).filter(p => p.length >= 2 && p[0].trim() && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(p[1].trim())).map(p => ({ pin:p[0].trim(), time:p[1].trim() })); }
function admsOptions(sn){ return ['GET OPTION FROM: ' + sn, 'ATTLOGStamp=None', 'OPERLOGStamp=9999', 'ATTPHOTOStamp=None', 'ErrorDelay=30', 'Delay=10', 'TransTimes=00:00;14:05', 'TransInterval=1', 'TransFlag=TransData AttLog', 'Realtime=1', 'Encrypt=None'].join('\n') + '\n'; }
const newKey = () => 'llk_' + crypto.randomBytes(24).toString('base64url');
module.exports = { applyPunch, parseAttlog, admsOptions, newKey, hoursBetween };
