'use strict';
// Subscriptions through Stripe. The server never sees card numbers: customers pay on Stripe's own checkout page, and
// Stripe tells this server what happened through signed webhooks. Access is decided from that recorded state.
const crypto = require('node:crypto');
function accessState(t, graceDays, at = Date.now()){
  if(!t) return { ok:false, reason:'missing' };
  if(t.suspended) return { ok:false, reason:'suspended' };
  if(t.is_owner_tenant) return { ok:true, reason:'owner' };
  if(t.comped) return { ok:true, reason:'comped' };
  if(t.status === 'active') return { ok:true, reason:'active' };
  if(t.status === 'trialing'){ const end = Date.parse(t.trial_ends_at || 0); return end > at ? { ok:true, reason:'trial', daysLeft:Math.ceil((end-at)/864e5) } : { ok:false, reason:'trial_ended' }; }
  if(t.status === 'past_due'){ const end = Date.parse(t.current_period_end || 0); return end + graceDays*864e5 > at ? { ok:true, reason:'past_due', warning:true } : { ok:false, reason:'past_due' }; }
  return { ok:false, reason:t.status || 'inactive' };
}
function flatten(obj, prefix = '', out = {}){
  for(const [k, v] of Object.entries(obj)){ const key = prefix ? `${prefix}[${k}]` : k;
    if(v !== null && typeof v === 'object') flatten(v, key, out); else if(v !== undefined && v !== null) out[key] = String(v); }
  return out;
}
async function stripe(cfg, method, path, params){
  if(!cfg.stripe.secretKey) throw Object.assign(new Error('Payments are not set up on this server yet.'), { status:503 });
  const res = await fetch(cfg.stripe.apiBase + path, { method, headers:{ authorization:'Bearer ' + cfg.stripe.secretKey, 'content-type':'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(flatten(params)).toString() : undefined });
  const json = await res.json().catch(()=>({}));
  if(!res.ok) throw Object.assign(new Error((json.error && json.error.message) || ('Stripe error ' + res.status)), { status:502 });
  return json;
}
async function createCheckout(cfg, tenant, user){
  if(!cfg.stripe.priceId) throw Object.assign(new Error('No subscription price is configured (STRIPE_PRICE_ID).'), { status:503 });
  const s = await stripe(cfg, 'POST', '/v1/checkout/sessions', {
    mode:'subscription', line_items:[{ price:cfg.stripe.priceId, quantity:1 }], client_reference_id:tenant.id,
    ...(tenant.stripe_customer_id ? { customer:tenant.stripe_customer_id } : { customer_email:user.email }),
    subscription_data:{ metadata:{ tenant_id:tenant.id } }, metadata:{ tenant_id:tenant.id },
    success_url:`${cfg.publicUrl}/billing?done=1`, cancel_url:`${cfg.publicUrl}/billing`, allow_promotion_codes:true });
  return s.url;
}
async function createPortal(cfg, tenant){
  if(!tenant.stripe_customer_id) throw Object.assign(new Error('There is no subscription to manage yet.'), { status:400 });
  return (await stripe(cfg, 'POST', '/v1/billing_portal/sessions', { customer:tenant.stripe_customer_id, return_url:`${cfg.publicUrl}/billing` })).url;
}
function verifySignature(rawBody, header, secret, toleranceSec = 300, at = Date.now()){
  if(!secret || !header) return false;
  const parts = String(header).split(','), t = (parts.find(p=>p.startsWith('t=')) || '').slice(2), sigs = parts.filter(p=>p.startsWith('v1=')).map(p=>p.slice(3));
  if(!t || !sigs.length || Math.abs(at/1000 - Number(t)) > toleranceSec) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex'));
  return sigs.some(s=>{ const b = Buffer.from(s); return b.length === expected.length && crypto.timingSafeEqual(b, expected); });
}
async function applyEvent(store, event){
  if(!event || !event.id || !event.type) return 'invalid';
  if((await store.hasStripeEvent(event.id))) return 'duplicate';
  const o = (event.data && event.data.object) || {}, iso = s => s ? new Date(s*1000).toISOString() : null;
  let result = 'ignored';
  if(event.type === 'checkout.session.completed'){
    const t = (await store.getTenant(o.client_reference_id || (o.metadata && o.metadata.tenant_id) || ''));
    if(t){ (await store.updateTenant(t.id, { stripe_customer_id:o.customer || t.stripe_customer_id, stripe_subscription_id:o.subscription || t.stripe_subscription_id, status:'active' })); result = 'ok'; } else result = 'unknown-tenant';
  } else if(/^customer\.subscription\.(created|updated|deleted)$/.test(event.type)){
    const t = (o.metadata && o.metadata.tenant_id && (await store.getTenant(o.metadata.tenant_id))) || (await store.findTenantByCustomer(o.customer));
    if(t){
      const pe = o.current_period_end || (o.items && o.items.data && o.items.data[0] && o.items.data[0].current_period_end);
      (await store.updateTenant(t.id, { status: event.type.endsWith('deleted') ? 'canceled' : String(o.status || 'canceled'), stripe_subscription_id:o.id || t.stripe_subscription_id,
        stripe_customer_id:o.customer || t.stripe_customer_id, current_period_end: iso(pe) || t.current_period_end, ...(o.status === 'trialing' && o.trial_end ? { trial_ends_at:iso(o.trial_end) } : {}) }));
      result = 'ok';
    } else result = 'unknown-tenant';
  } else if(event.type === 'invoice.payment_failed'){
    const t = (await store.findTenantByCustomer(o.customer)); if(t && t.status === 'active') (await store.updateTenant(t.id, { status:'past_due' })); result = t ? 'ok' : 'unknown-tenant';
  }
  (await store.markStripeEvent(event.id, event.type));
  return result;
}
module.exports = { accessState, createCheckout, createPortal, verifySignature, applyEvent };
