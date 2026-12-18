'use strict';
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { startApp, client, mockStripe, stripeSig, signup } = require('./helpers');
let env, stripe; before(async()=>{ stripe = await mockStripe(); env = await startApp({ STRIPE_API_BASE:stripe.url }); }); after(async()=>{ await env.stop(); stripe.server.close(); });
const hook = (c, event, secret = 'whsec_test') => { const body = JSON.stringify(event); return c.req('POST', '/api/stripe/webhook', body, { 'stripe-signature':stripeSig(body, secret), 'x-ledgerline':'' }); };
const tenantOf = async c => (await env.app.store.findUserByEmail((await c.req('GET', '/api/me')).json.email)).tenant_id;

test('your own company is free forever; customers get a trial', async()=>{
  const me = await signup(env.base, 'Owner Co', 'owner@example.com');
  const m = (await me.req('GET', '/api/me')).json; assert.equal(m.access.reason, 'owner'); assert.equal(m.isOwner, true);
  const t = await tenantOf(me); (await env.app.store.updateTenant(t, { trial_ends_at:'2000-01-01T00:00:00Z', status:'canceled' }));
  assert.equal((await me.req('GET', '/api/db/customers')).status, 200, 'even with no subscription at all, the owner’s company keeps access');
});
test('when a trial ends, the app and its data are locked — but billing still opens', async()=>{
  const c = await signup(env.base, 'Trial Co', 'boss@trial.test');
  assert.equal((await c.req('GET', '/api/db/customers')).status, 200);
  (await env.app.store.updateTenant(await tenantOf(c), { trial_ends_at:'2000-01-01T00:00:00Z' }));
  const r = await c.req('GET', '/api/db/customers'); assert.equal(r.status, 402); assert.equal(r.json.code, 'payment_required');
  const app = await c.req('GET', '/app'); assert.equal(app.status, 302); assert.equal(app.headers.get('location'), '/billing');
  const bill = await c.req('GET', '/billing'); assert.equal(bill.status, 200); assert.match(bill.text, /free trial has ended/);
});
test('subscribing sends the customer to Stripe checkout for their own company', async()=>{
  const c = client(env.base); await c.req('POST', '/api/auth/login', { email:'boss@trial.test', password:'correct horse battery' });
  const r = await c.req('POST', '/api/billing/checkout', {}); assert.equal(r.status, 200); assert.equal(r.json.url, 'https://checkout.stripe.test/cs_1');
  const sent = stripe.requests.find(x=>x.url === '/v1/checkout/sessions');
  assert.equal(sent.auth, 'Bearer sk_test_123'); assert.equal(sent.form['mode'], 'subscription'); assert.equal(sent.form['line_items[0][price]'], 'price_monthly');
  assert.equal(sent.form['client_reference_id'], await tenantOf(c)); assert.equal(sent.form['customer_email'], 'boss@trial.test');
});
test('Stripe confirms payment → access returns; renewal, failure and cancellation follow', async()=>{
  const c = client(env.base); await c.req('POST', '/api/auth/login', { email:'boss@trial.test', password:'correct horse battery' }); const t = await tenantOf(c);
  assert.equal((await hook(c, { id:'evt_1', type:'checkout.session.completed', data:{ object:{ client_reference_id:t, customer:'cus_1', subscription:'sub_1' } } })).json.result, 'ok');
  assert.equal((await c.req('GET', '/api/db/customers')).status, 200, 'paid: access is back');
  const later = Math.floor(Date.now()/1000) + 30*86400;
  await hook(c, { id:'evt_2', type:'customer.subscription.updated', data:{ object:{ id:'sub_1', customer:'cus_1', status:'active', items:{ data:[{ current_period_end:later }] } } } });
  assert.equal((await env.app.store.getTenant(t)).current_period_end, new Date(later*1000).toISOString(), 'the renewal date is recorded (newer Stripe API shape)');
  await hook(c, { id:'evt_3', type:'invoice.payment_failed', data:{ object:{ customer:'cus_1' } } });
  const me = (await c.req('GET', '/api/me')).json; assert.equal(me.access.reason, 'past_due'); assert.equal(me.access.ok, true, 'a failed payment gives a grace period, not an instant lock-out');
  await hook(c, { id:'evt_4', type:'customer.subscription.deleted', data:{ object:{ id:'sub_1', customer:'cus_1', status:'canceled' } } });
  assert.equal((await c.req('GET', '/api/db/customers')).status, 402, 'cancelled: locked again');
  assert.equal((await c.req('POST', '/api/billing/portal', {})).json.url, 'https://billing.stripe.test/portal_1', 'they can still reach Stripe to manage billing');
});
test('forged, stale and repeated Stripe messages are ignored', async()=>{
  const c = client(env.base), t = (await env.app.store.listTenants()).find(x=>x.name === 'Trial Co').id;
  const forged = await hook(c, { id:'evt_x', type:'checkout.session.completed', data:{ object:{ client_reference_id:t } } }, 'whsec_wrong');
  assert.equal(forged.status, 400, 'wrong signature'); assert.equal((await env.app.store.getTenant(t)).status, 'canceled');
  const body = JSON.stringify({ id:'evt_y', type:'checkout.session.completed', data:{ object:{ client_reference_id:t } } });
  const stale = await c.req('POST', '/api/stripe/webhook', body, { 'stripe-signature':stripeSig(body, 'whsec_test', Math.floor(Date.now()/1000) - 3600), 'x-ledgerline':'' });
  assert.equal(stale.status, 400, 'an old signature (a replay) is refused');
  assert.equal((await hook(c, { id:'evt_1', type:'checkout.session.completed', data:{ object:{ client_reference_id:t } } })).json.result, 'duplicate', 'an event already applied is not applied again');
  assert.equal((await env.app.store.getTenant(t)).status, 'canceled');
});
test('the owner console: only you can open it; free access and suspension work', async()=>{
  const owner = client(env.base); await owner.req('POST', '/api/auth/login', { email:'owner@example.com', password:'correct horse battery' });
  const other = client(env.base); await other.req('POST', '/api/auth/login', { email:'boss@trial.test', password:'correct horse battery' });
  assert.equal((await other.req('GET', '/api/owner/tenants')).status, 403, 'a customer cannot open the owner console');
  const list = (await owner.req('GET', '/api/owner/tenants')).json.tenants, trial = list.find(x=>x.name === 'Trial Co'), mine = list.find(x=>x.owner);
  assert.ok(trial && mine); assert.equal((await owner.req('GET', '/owner')).status, 200);
  await owner.req('POST', '/api/owner/tenants/' + trial.id, { comped:1 });
  assert.equal((await other.req('GET', '/api/db/customers')).status, 200, '“Make free” gives access without paying');
  await owner.req('POST', '/api/owner/tenants/' + trial.id, { suspended:1 });
  assert.equal((await other.req('GET', '/api/db/customers')).status, 402, '“Suspend” stops it, even when free');
  assert.equal((await owner.req('POST', '/api/owner/tenants/' + mine.id, { suspended:1 })).status, 400, 'your own company cannot be suspended by mistake');
  await owner.req('POST', '/api/owner/tenants/' + trial.id, { suspended:0, comped:0, extendTrialDays:14 });
  const me = (await other.req('GET', '/api/me')).json; assert.equal(me.access.reason, 'trial'); assert.ok(me.access.daysLeft >= 13, 'a trial can be extended');
});
