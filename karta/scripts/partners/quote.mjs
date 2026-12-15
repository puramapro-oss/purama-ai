/**
 * Private §29 estimate using an authoritative ONE snapshot. No provider, payment,
 * entitlement or send actions. A server must resolve catalog, beneficiary, original
 * offer time and first-month eligibility again before checkout. Never source those
 * values from a prospect, a URL or an agent's generated text.
 *
 * Amounts are integer cents in a single market. Taxes are already resolved by
 * the caller. An odd-cent reference price requires a separate rounding policy.
 */
function check(valid, field) {
  if (!valid) throw new TypeError('Invalid project quote: ' + field);
}

function fields(record, allowed) {
  check(record && Object.getPrototypeOf(record) === Object.prototype, 'record');
  for (const key of Object.keys(record)) check(allowed.includes(key), 'unexpected field ' + key);
}

function label(value, field) {
  check(typeof value === 'string' && value.trim() && value.length <= 512 &&
    !/[\u0000-\u001f\u007f]/u.test(value), field);
  return value;
}

function amount(value, field, minimum = 0) {
  check(Number.isSafeInteger(value) && value >= minimum, field);
  return value;
}

function outputs(items, allowEmpty = false) {
  check(Array.isArray(items) && (allowEmpty || items.length > 0) &&
    new Set(items).size === items.length, 'products');
  for (const item of items) check(item === 'site' || item === 'app', 'product');
}

function instant(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value), 'UTC time');
  const ms = Date.parse(value);
  check(Number.isFinite(ms) && new Date(ms).toISOString() ===
    (value.includes('.') ? value : value.slice(0, -1) + '.000Z'), 'calendar date');
  return ms;
}

function hostingPlan(catalog, offer, products, reasons) {
  const mode = offer.hosting;
  check(mode === 'included' || mode === 'external', 'hosting');
  if (catalog.hosting !== undefined) {
    fields(catalog.hosting, ['projects', 'storageMB', 'trafficMB']);
    for (const field of ['projects', 'storageMB', 'trafficMB']) amount(catalog.hosting[field], field, 1);
  }
  if (mode === 'external') return {mode, overage: 'blocked'};
  check(catalog.hosting !== undefined, 'missing hosting limits');
  if (catalog.hosting.projects < products.length) reasons.push('hosting_capacity');
  return {mode, ...catalog.hosting, overage: 'blocked'};
}

export function quoteProject(input, nowISO) {
  fields(input, ['products', 'catalog', 'offer', 'costs', 'custom', 'receipts']);
  const {products, catalog, offer, costs, custom, receipts} = input;
  fields(catalog, ['id', 'currency', 'monthlyNet', 'monthlyTax', 'promoTax', 'includedProducts', 'hosting', 'coveredScopeIds']);
  fields(offer, ['id', 'beneficiaryId', 'issuedAt', 'firstMonthEligible', 'subscription', 'hosting', 'allocatedNet']);
  const costKeys = custom === undefined ? ['first', 'renewal'] : ['first', 'renewal', 'custom'];
  fields(costs, costKeys);
  outputs(products);
  outputs(catalog.includedProducts, true);
  label(catalog.id, 'catalog.id');
  label(offer.id, 'offer.id');
  label(offer.beneficiaryId, 'beneficiaryId');
  check(['EUR', 'GBP', 'CAD', 'USD'].includes(catalog.currency), 'currency');
  check(['new', 'existing', 'funded'].includes(offer.subscription), 'subscription');
  check(typeof offer.firstMonthEligible === 'boolean', 'firstMonthEligible');
  const isNew = offer.subscription === 'new';
  const nominal = amount(catalog.monthlyNet, 'monthlyNet', isNew ? 1 : 0);
  amount(catalog.monthlyTax, 'monthlyTax');
  if (catalog.promoTax !== undefined) amount(catalog.promoTax, 'promoTax');
  const reasons = [];
  const hosting = hostingPlan(catalog, offer, products, reasons);
  const issued = instant(offer.issuedAt);
  const now = instant(nowISO);
  const expires = issued + 14 * 86400000;
  if (now < issued) reasons.push('not_yet_issued');
  if (now >= expires) reasons.push('expired_requote_required');

  const promotional = isNew && offer.firstMonthEligible && now >= issued && now < expires;
  if (promotional) check(nominal % 2 === 0, 'half-cent discount');
  const discountNet = promotional ? nominal / 2 : 0;
  const renewalNet = isNew ? nominal : 0;
  const renewalTax = isNew ? catalog.monthlyTax : 0;
  const subscriptionNet = renewalNet - discountNet;
  const subscriptionTax = promotional ? amount(catalog.promoTax, 'promoTax') : renewalTax;
  if (custom !== undefined || catalog.coveredScopeIds !== undefined) {
    check(Array.isArray(catalog.coveredScopeIds), 'missing scope history');
    for (const id of catalog.coveredScopeIds) label(id, 'coveredScopeIds');
  }
  let customNet = 0;
  let customTax = 0;
  if (custom !== undefined) {
    fields(custom, ['id', 'scope', 'net', 'tax', 'products']);
    label(custom.id, 'custom.id');
    label(custom.scope, 'custom.scope');
    outputs(custom.products);
    check(custom.products.every(p => products.includes(p)), 'unrequested work');
    customNet = amount(custom.net, 'custom.net', 1);
    customTax = amount(custom.tax, 'custom.tax');
    if (catalog.coveredScopeIds.includes(custom.id)) {
      reasons.push('scope_already_covered');
      customNet = customTax = 0;
    }
  }
  if (products.some(p => !catalog.includedProducts.includes(p) && !custom?.products.includes(p))) {
    reasons.push('uncovered_product');
  }

  // Existing access or a funded mandate has no incremental subscription line.
  // Never count the full price of an existing plan as available project budget.
  check(!isNew || offer.allocatedNet === undefined, 'unexpected allocation');
  const allocation = offer.allocatedNet === undefined ? 0 : amount(offer.allocatedNet, 'allocatedNet');
  if (offer.subscription === 'existing') check(allocation <= nominal, 'allocation exceeds plan');
  const bases = {first: subscriptionNet + allocation, renewal: renewalNet + allocation, custom: customNet};
  if (receipts !== undefined) fields(receipts, costKeys);
  const ceilings = {};
  for (const key of costKeys) {
    // All-in maximum costs, including failed acquisitions and hosting. Never
    // subsidize a recurring shortfall with a one-off fee or a future monthly bill.
    const net = receipts === undefined ? bases[key] : amount(receipts[key], 'receipt.' + key);
    check(net <= bases[key], 'receipt exceeds net allocation');
    ceilings[key] = Math.floor(net / 5);
    if (amount(costs[key], 'costs.' + key) > ceilings[key]) reasons.push('cost_limit_' + key);
  }
  const firstNet = amount(subscriptionNet + customNet, 'firstNet');
  const firstTax = amount(subscriptionTax + customTax, 'firstTax');
  return {
    status: reasons.length ? 'review' : 'quoted', reasons, activationAllowed: false,
    catalogId: catalog.id, currency: catalog.currency, offerId: offer.id,
    beneficiaryId: offer.beneficiaryId, subscription: offer.subscription,
    products: [...products], hosting, issuedAt: offer.issuedAt, expiresAt: new Date(expires).toISOString(),
    discountNet, subscriptionNet, subscriptionTax, customNet, customTax,
    custom: customNet ? {...custom, products: [...custom.products], requiresSignedApproval: true} : null,
    firstNet, firstTax, firstTotal: amount(firstNet + firstTax, 'firstTotal'),
    renewalNet, renewalTax, renewalTotal: amount(renewalNet + renewalTax, 'renewalTotal'),
    costBasis: receipts === undefined ? 'forecast' : 'receipts', ceilings,
  };
}
