const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../portal/domain');
const audit = require('../portal/audit');

test('partner promotion changes appear in the staff audit log', () => {
  const state = domain.seed();
  const product = state.products[0];
  const partner = state.partners[0];
  product.prices = { kg: 2000 };
  const before = audit.snapshot(state);
  domain.updatePromotion(state, {
    productId: product.id,
    partnerId: partner.id,
    unit: 'kg',
    kind: 'discount',
    value: 200,
  });
  audit.record(state, before, { id: 'admin', username: 'admin', action: 'promotions' });
  const event = state.auditLog.at(-1);
  assert.equal(event.action, 'promotions');
  const change = event.changes.find(
    (entry) => entry.collection === 'partners' && entry.id === partner.id,
  );
  assert.equal(change.after.promotions[product.id].kg.value, 200);
});

test('one spit rate and one promotion cover every weight in the selected price list', () => {
  const state = domain.seed(),
    product = state.products[0],
    partner = state.partners[0];
  const common = { productId: product.id, unit: 'kg' };
  domain.updatePrice(state, { ...common, price: 2000 });
  domain.updatePromotion(state, { ...common, kind: 'discount', value: 200 });
  for (const size of [5, 10, 15, 20, 30, 40, 50, 60])
    assert.equal(domain.priceFor(product, partner, 'nyars-' + size), size * 1800);
  assert.throws(() =>
    domain.updatePromotion(state, { ...common, units: ['nyars-20'], kind: 'fixed', value: 1 }),
  );
  domain.updatePrice(state, { ...common, partnerId: partner.id, price: 1500 });
  assert.equal(domain.priceFor(product, partner, 'nyars-40'), 60000);
  domain.updatePromotion(state, { ...common, partnerId: partner.id, kind: 'fixed', value: 1400 });
  assert.equal(domain.priceFor(product, partner, 'nyars-20'), 28000);
  domain.updatePromotion(state, { ...common, kind: 'none' });
  assert.equal(domain.priceFor(product, state.partners[1], 'nyars-60'), 120000);
});
test('legacy partial promotions are not extended to other sizes on migration', () => {
  const state = domain.seed(),
    product = state.products[0];
  product.prices = { 'nyars-20': 40000 };
  product.promotions = { 'nyars-20': { kind: 'discount', value: 4000 } };
  require('../portal/migrations').migrateSpitRates(state);
  assert.equal(domain.priceFor(product, state.partners[0], 'nyars-40'), 80000);
  domain.updatePrice(state, { productId: product.id, unit: 'kg', price: null });
  require('../portal/migrations').migrateSpitRates(state);
  assert.equal(domain.priceFor(product, state.partners[0], 'nyars-20'), null);
});
