'use strict';
// Enterprise licences. A licence KEY never changes; each payment extends how long it is paid for. The licence service (the website)
// answers a key with a signed LEASE — key, customer, paid-until date, computer — signed with the owner's private key. The desktop
// app checks it with the public key built into it, so a lease cannot be forged or edited, and it keeps working offline until its
// paid-until date. The same lease can be handed over as a one-time offline code.
const crypto = require('node:crypto'), os = require('node:os');
function generateKeyPair(){
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicKey:publicKey.export({ type:'spki', format:'der' }).toString('base64'), privateKey:privateKey.export({ type:'pkcs8', format:'der' }).toString('base64') };
}
function publicFromPrivate(privateKeyB64){ return crypto.createPublicKey(privKey(privateKeyB64)).export({ type:'spki', format:'der' }).toString('base64'); }
const pubKey = b64 => crypto.createPublicKey({ key:Buffer.from(b64, 'base64'), format:'der', type:'spki' });
const privKey = b64 => crypto.createPrivateKey({ key:Buffer.from(b64, 'base64'), format:'der', type:'pkcs8' });
function signLease(lease, privateKeyB64){ const body = Buffer.from(JSON.stringify(lease)).toString('base64url'); return body + '.' + crypto.sign(null, Buffer.from(body), privKey(privateKeyB64)).toString('base64url'); }
function verifyLease(code, publicKeyB64){
  const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(code || '').replace(/\s+/g, ''));
  if(!m || !publicKeyB64) return null;
  try{ if(!crypto.verify(null, Buffer.from(m[1]), pubKey(publicKeyB64), Buffer.from(m[2], 'base64url'))) return null;
    const l = JSON.parse(Buffer.from(m[1], 'base64url').toString()); return l && l.v === 1 && l.key && /^\d{4}-\d{2}-\d{2}$/.test(l.paidUntil) ? l : null; }catch(e){ return null; }
}
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newLicenceKey(){ const b = crypto.randomBytes(16); let s = ''; for(let i = 0; i < 16; i++) s += ALPHABET[b[i] % 32]; return 'LLE-' + s.match(/.{4}/g).join('-'); }
const normKey = k => { const s = String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^LLE/, ''); return s.length === 16 ? 'LLE-' + s.match(/.{4}/g).join('-') : ''; };
function machineId(){       // the same on every start of this computer; not personal information
  const macs = Object.values(os.networkInterfaces()).flat().filter(n => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00').map(n => n.mac).sort();
  return crypto.createHash('sha256').update(os.hostname() + '|' + macs.join(',')).digest('hex').slice(0, 24);
}
function leaseStatus(lease, now = Date.now()){
  if(!lease) return { edition:'community' };
  const until = Date.parse(lease.paidUntil + 'T23:59:59Z'), active = until > now;
  return { edition:active ? 'enterprise' : 'community', key:lease.key, customer:lease.customer, paidUntil:lease.paidUntil, daysLeft:Math.max(0, Math.ceil((until - now) / 864e5)), expired:!active };
}
async function fetchLease(server, key, machine, version){
  const r = await fetch(String(server).replace(/\/$/, '') + '/api/licence/check', { method:'POST', headers:{ 'content-type':'application/json', 'x-ledgerline':'1' },
    body:JSON.stringify({ key, machine, version }), signal:AbortSignal.timeout(25000) });
  const j = await r.json().catch(() => ({}));
  if(!r.ok){ const e = new Error(j.error || ('The licence service answered ' + r.status + '.')); e.status = r.status; throw e; }
  return j.lease;
}
module.exports = { generateKeyPair, publicFromPrivate, signLease, verifyLease, newLicenceKey, normKey, machineId, leaseStatus, fetchLease };
