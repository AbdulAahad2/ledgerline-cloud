'use strict';
// Sends email through an HTTP email service (no mail server needed). Set ONE of RESEND_API_KEY, POSTMARK_TOKEN or
// SENDGRID_API_KEY, plus EMAIL_FROM. Without one, nothing is sent and the app offers administrator reset links instead.
function emailReady(cfg){ return !!(cfg.email.from && (cfg.email.resend || cfg.email.postmark || cfg.email.sendgrid)); }
const state = { lastError:'' };
const mask = a => String(a || '').replace(/^(.)(.*)(@.*)$/, (m, x, y, z) => x + '*'.repeat(Math.min(6, y.length)) + z);
async function sendEmail(cfg, { to, subject, text }){
  const e = cfg.email; state.lastError = '';
  if(!emailReady(cfg)){ state.lastError = 'email is not set up (needs RESEND_API_KEY, POSTMARK_TOKEN or SENDGRID_API_KEY, plus EMAIL_FROM)'; return false; }
  const post = async (url, headers, body) => { const r = await fetch(url, { method:'POST', headers:{ 'content-type':'application/json', ...headers }, body:JSON.stringify(body) });
    if(r.ok) return true;
    const t = await r.text().catch(() => ''); let why = t; try{ const j = JSON.parse(t); why = j.message || j.Message || (j.errors && j.errors[0] && j.errors[0].message) || (j.error && (j.error.message || j.error)) || t; }catch(x){}
    state.lastError = 'the email service said (' + r.status + '): ' + String(why).slice(0, 300);
    console.error('Email to ' + mask(to) + ' was not sent — ' + state.lastError); return false; };
  try{
    if(e.resend) return await post((e.apiBase || 'https://api.resend.com') + '/emails', { authorization:'Bearer ' + e.resend }, { from:e.from, to:[to], subject, text });
    if(e.postmark) return await post((e.apiBase || 'https://api.postmarkapp.com') + '/email', { 'x-postmark-server-token':e.postmark, accept:'application/json' }, { From:e.from, To:to, Subject:subject, TextBody:text });
    return await post((e.apiBase || 'https://api.sendgrid.com') + '/v3/mail/send', { authorization:'Bearer ' + e.sendgrid }, { personalizations:[{ to:[{ email:to }] }], from:{ email:e.from }, subject, content:[{ type:'text/plain', value:text }] });
  }catch(err){ state.lastError = 'could not reach the email service: ' + err.message; console.error('Email to ' + mask(to) + ' was not sent — ' + state.lastError); return false; }
}
module.exports = { emailReady, sendEmail, state, mask };
