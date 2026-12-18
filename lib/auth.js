'use strict';
const crypto = require('node:crypto');
const SCRYPT = { N:16384, r:8, p:1, maxmem:64*1024*1024 };
function hashPassword(pw){ const salt = crypto.randomBytes(16), h = crypto.scryptSync(String(pw), salt, 32, SCRYPT); return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${h.toString('base64')}`; }
function verifyPassword(pw, stored){
  const [kind, N, s, h] = String(stored||'').split('$'); if(kind !== 'scrypt' || !s || !h) return false;
  const exp = Buffer.from(h, 'base64'), got = crypto.scryptSync(String(pw), Buffer.from(s, 'base64'), exp.length, { ...SCRYPT, N:Number(N) });
  return got.length === exp.length && crypto.timingSafeEqual(got, exp);
}
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
function parseCookies(h){ const out = {}; String(h||'').split(';').forEach(p=>{ const i = p.indexOf('='); if(i>0) out[p.slice(0,i).trim()] = decodeURIComponent(p.slice(i+1).trim()); }); return out; }
const sessionCookie = (token, secure, maxAge) => `ll_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const validEmail = e => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(String(e||''));
const passwordProblem = pw => String(pw||'').length < 10 ? 'Use a password of at least 10 characters.' : '';
class RateLimiter {                         // small in-memory limiter: enough for one server process
  constructor(max, windowMs){ this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  hit(key){ const t = Date.now(), arr = (this.hits.get(key) || []).filter(x=>t-x < this.windowMs); arr.push(t); this.hits.set(key, arr); return arr.length <= this.max; }
}
module.exports = { hashPassword, verifyPassword, sha256, newToken, parseCookies, sessionCookie, validEmail, passwordProblem, RateLimiter };
