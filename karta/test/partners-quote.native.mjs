import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteProject } from '../scripts/partners/quote.mjs';

// Synthetic ONE snapshot. Amounts in minor units. No provider or customer data.
const start = '2026-12-15T10:00:00Z';
const fixture = () => ({
  products: ['site', 'app'],
  catalog: {
    id: 'ONE-test', currency: 'EUR', monthlyNet: 19900, monthlyTax: 3980, promoTax: 1990,
    includedProducts: ['site', 'app'], hosting: { projects: 2, storageMB: 1024, trafficMB: 4096 },
  },
  offer: {
    id: 'demo1', beneficiaryId: 'org1', issuedAt: start, firstMonthEligible: true,
    subscription: 'new', hosting: 'included',
  },
  costs: { first: 1800, renewal: 1800 },
});
function bespoke(input) {
  input.catalog.coveredScopeIds = [];
  input.custom = { id: 'scope1', scope: 'Import du catalogue', net: 10000, tax: 1500, products: ['site'] };
  input.costs.custom = 1000;
  return input;
}
test('one project, one first month, one subscription even with both outputs', () => {
  for (const products of [['site'], ['app'], ['site', 'app']]) {
    const input = { ...fixture(), products };
    const q = quoteProject(input, start);
    assert.deepEqual(q.products, products);
    assert.equal(q.status, 'quoted');
    assert.equal(q.firstNet, 9950);
    assert.equal(q.firstTax, 1990);
    assert.equal(q.firstTotal, 11940);
    assert.equal(q.renewalNet, 19900);
    assert.equal(q.renewalTax, 3980);
    assert.equal(q.renewalTotal, 23880);
    assert.equal(q.customNet, 0);
    assert.equal(q.discountNet, 9950);
    assert.equal(q.activationAllowed, false);
    assert.equal(q.hosting.overage, 'blocked');
    assert.equal(q.hosting.storageMB, 1024);
    assert.deepEqual(q, quoteProject(input, start));
  }
});
test('window uses initial UTC issue time and an exclusive final instant', () => {
  const input = fixture();
  const last = quoteProject(input, '2026-12-29T09:59:59.999Z');
  assert.equal(last.expiresAt, '2026-12-29T10:00:00.000Z');
  assert.equal(last.discountNet, 9950);
  for (const moment of ['2026-12-29T10:00:00Z', '2027-01-01T10:00:00Z', '2026-12-15T09:59:59Z']) {
    const q = quoteProject(input, moment);
    assert.equal(q.firstTotal, 23880);
    assert.equal(q.status, 'review');
    assert.equal(q.discountNet, 0);
    assert.equal(q.expiresAt, last.expiresAt);
  }
  input.offer.firstMonthEligible = false;
  assert.equal(quoteProject(input, start).firstNet, 19900);
});
test('do not resell a funded or active subscription, including promotion flags', () => {
  for (const subscription of ['existing', 'funded']) {
    const input = fixture();
    input.offer.subscription = subscription;
    const unallocated = quoteProject(input, start);
    assert.equal(unallocated.status, 'review');
    input.offer.allocatedNet = 9000;
    const q = quoteProject(input, start);
    assert.equal(q.status, 'quoted');
    assert.equal(q.firstTotal + q.renewalTotal + q.discountNet, 0);
    const extra = quoteProject(bespoke(input), start);
    assert.equal(extra.firstTotal, 11500);
    assert.equal(extra.renewalTotal, 0);
  }
});
test('custom work listed once, outside promotion, explicit scope and taxes', () => {
  const input = bespoke(fixture());
  const q = quoteProject(input, start);
  assert.equal(q.firstNet, 19950);
  assert.equal(q.firstTax, 3490);
  assert.equal(q.firstTotal, 23440);
  assert.equal(q.renewalNet, 19900);
  assert.equal(q.customNet, 10000);
  assert.equal(q.custom.scope, input.custom.scope);
  assert.equal(q.custom.requiresSignedApproval, true);
  assert.equal(q.status, 'quoted');
  input.products = ['app'];
  assert.throws(() => quoteProject(input, start));
});
test('quota shortfall never creates a paid overage, and external hosting stays external', () => {
  const input = fixture();
  input.catalog.hosting.projects = 1;
  assert.equal(quoteProject(input, start).status, 'review');
  input.offer.hosting = 'external';
  delete input.catalog.hosting;
  assert.equal(quoteProject(input, start).hosting.mode, 'external');
  assert.equal(quoteProject(input, start).status, 'quoted');
  input.catalog.includedProducts = ['site'];
  assert.equal(quoteProject(input, start).status, 'review');
  input.products = ['site'];
  assert.equal(quoteProject(input, start).status, 'quoted');
});
test('full cost ceiling enforced separately on each revenue source, including lower receipts', () => {
  const input = bespoke(fixture());
  input.costs = {first: 1990, renewal: 3980, custom: 2000};
  assert.equal(quoteProject(input, start).status, 'quoted');
  for (const field of ['first', 'renewal', 'custom']) {
    input.costs[field]++;
    assert.equal(quoteProject(input, start).status, 'review');
    input.costs[field]--;
  }
  input.receipts = { first: 9949, renewal: 19900, custom: 10000 };
  assert.equal(quoteProject(input, start).status, 'review');
  input.receipts.first = 9951;
  assert.throws(() => quoteProject(input, start));
});
test('fail closed on malformed or incomplete snapshots, unknown fee, ambiguous rounding, or overflow', () => {
  const mutations = [
    x => { x.products = []; }, x => { x.products = ['site','site']; },
    x => { x.products = ['mobile']; }, x => { x.offer.beneficiaryId = ' '; },
    x => { x.offer.issuedAt = '2026-12-15'; }, x => { x.offer.issuedAt = '2026-02-31T12:00:00Z'; },
    x => { x.offer.subscription = 'free'; }, x => { x.offer.firstMonthEligible = 'false'; },
    x => { x.catalog.monthlyNet = 19901; }, x => { delete x.catalog.promoTax; },
    x => { x.catalog.monthlyTax = -1; }, x => { x.catalog.monthlyTax = Number.MAX_SAFE_INTEGER; },
    x => { x.catalog.hosting.storageMB = 0; }, x => { x.costs.first = NaN; },
    x => { x.catalog.currency = ''; }, x => { x.costs.renewal = 123.45; },
    x => { x.extraFee = 50; }, x => { x.catalog.hosting.overage = 200; },
    x => { bespoke(x).custom.scope = ''; }, x => { delete bespoke(x).costs.custom; },
  ];
  for (const mutate of mutations) {
    const input = fixture();
    mutate(input);
    assert.throws(() => quoteProject(input, start), String(mutate));
  }
});
test('a custom scope already financed, included or paid for is never invoiced twice', () => {
  const x = bespoke(fixture());
  x.catalog.coveredScopeIds = ['scope1'];
  const paid = quoteProject(x, start);
  assert.equal(paid.customNet, 0);
  assert.equal(paid.customTax, 0);
  assert.equal(paid.custom, null);
  assert.equal(paid.firstTotal, 11940);
  assert.equal(paid.status, 'review');
  assert.ok(paid.reasons.includes('scope_already_covered'));
  delete x.catalog.coveredScopeIds;
  assert.throws(() => quoteProject(x, start));
});
