import {createHash,verify} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {planRelease,release} from './release.mjs';
import {quoteProject} from './quote.mjs';

// Trusted consumer of ONE's verified settlement ledger, never a public webhook.
// read must resolve fresh, authenticated provider state, entitlements, approval
// and latest sequence from the server. No snapshot or key is accepted via signal.
const resources = {
  atelier: {11:'quote_request',13:'appointment'},
  association: {43:'event_schedule',25:'approved_documents'},
  boutique: {8:'return_reason',9:'support_case'},
  services: {11:'quote_request',13:'appointment',9:'support_case'},
};
const ref = value => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
function requireRule(ok) { if (!ok) throw new Error('Unverified activation'); }
function timestamp(s) {
  requireRule(typeof s === 'string' && Number.isFinite(Date.parse(s)) &&
    [new Date(s).toISOString(),new Date(s).toISOString().replace('.000Z','Z')].includes(s));
  return Date.parse(s);
}
function matches(row, expected) {
  return Object.entries(expected).every(([k,v])=>Object.hasOwn(row,k) && isDeepStrictEqual(v,row[k]));
}
function scopeAgents(profile, grant) {
  const {kind,sector} = profile;
  const ids = grant.missions;
  requireRule((kind === 'association') === (sector === 'association') &&
    Array.isArray(ids) && ids.length > 0 && ids.length === new Set(ids).size);
  return ids.map(id=>{
    requireRule(Number.isSafeInteger(id) && Object.hasOwn(resources[sector],id));
    return {id,permission:'draft',resource:resources[sector][id]};
  });
}
function customerAuthority(request, merchant, context, now) {
  if (request === undefined) return null;
  const {accountId, mandateId} = request;
  requireRule(ref(accountId) && ref(mandateId) && accountId !== context.accountId &&
    matches(merchant,{...context,connectedAccount:accountId,mandateId,status:'active',
      onboarding:'complete',chargesEnabled:true,payoutsEnabled:true,sca:'provider_managed'}) &&
    timestamp(merchant.until) > now);
  // No direct debit, payout, bank management or customer credential scopes.
  return {accountId,mandateId,permission:'hosted_checkout_only'};
}
async function resolve(input, ports) {
  const {order,signature,receipt,grant,merchant} = structuredClone(await ports.read({...input}));
  const when = ports.clock();
  const now = timestamp(when);
  requireRule(matches(order,input) && !Object.hasOwn(order,'partner'));
  const {version} = planRelease(order,when,ports.registry);
  requireRule(ports.publicKey?.asymmetricKeyType === 'ed25519' &&
    verify(null,Buffer.from(version),ports.publicKey,signature));
  const context = {...input,version};
  const q = quoteProject({...order.commerce,products:order.profile.products},when);
  const a = order.agentGrant;
  requireRule(ref(a.id) && timestamp(a.until) > now &&
    matches(grant,{...context,id:a.id,status:'active',until:a.until}));
  // This route is for the initial settled subscription only. Funded access,
  // renewals and the merchant's own sales must not unlock an unrelated order.
  requireRule(q.subscription === 'new' && q.firstTotal > 0 &&
    matches(receipt,{...context,purpose:'purama_subscription',status:'paid',subscription:'active',
      disputed:false,refunded:0,captured:q.firstTotal,net:q.firstNet,tax:q.firstTax,currency:q.currency}) &&
    ref(receipt.id) && Number.isSafeInteger(receipt.revision) && receipt.revision > 0 &&
    receipt.revision === receipt.latestRevision && ['satisfied','not_required'].includes(receipt.sca) &&
    timestamp(receipt.settledAt) >= timestamp(q.issuedAt) && timestamp(receipt.settledAt) <= now);
  requireRule(order.commerce.receipts.first === q.subscriptionNet &&
    (!q.custom || order.commerce.receipts.custom === q.customNet));
  const key = createHash('sha256').update(JSON.stringify([
    'one-settlement-v1',input.environment,input.accountId,input.paymentRef,
  ])).digest('hex');
  const action = {...context,key,receiptId:receipt.id,revision:receipt.revision,
    mandateId:a.id,until:a.until,missions:scopeAgents(order.profile,a),
    customerPayments:customerAuthority(a.merchant,merchant,context,now)};
  return {action,order,signature};
}

// Server ports are supplied by the existing ledger and mission registry.
// reserve is atomic for key, receipt AND order, returning 'reserved' to one
// winner only. stage provisions inert, scoped drafts. commit must atomically
// recheck the grant and settlement revision, enable staged rights, and write
// the activation receipt. hold must quarantine any uncertain publication and
// keep missions disabled pending reconciliation, never retry or pay again.
export async function activatePaid(signal, ports) {
  let input, initial;
  try {
    requireRule(Object.keys(signal).length === 2 && Object.hasOwn(signal,'orderId') &&
      Object.hasOwn(signal,'paymentRef') && ref(signal.orderId) && ref(signal.paymentRef));
    const {owner,org,origin,accountId,environment} = ports.scope;
    requireRule([owner,org,accountId].every(ref) && ['test','live'].includes(environment));
    requireRule(['read','clock','reserve','stage','commit','hold'].every(k=>typeof ports[k] === 'function'));
    input = {owner,org,origin,accountId,environment,orderId:signal.orderId,paymentRef:signal.paymentRef};
    initial = await resolve(input,ports);
  } catch { return {state:'blocked'}; }

  const {action,order,signature} = initial;
  const {key,version} = action;
  const unknown = {state:'unknown',key,version};
  let lock;
  try {
    lock = structuredClone(await ports.reserve(structuredClone(action)));
    if (!matches(lock,action)) return unknown;
    if (lock.state === 'active' && ref(lock.activationRef)) {
      return {state:'replayed',key,version,activationRef:lock.activationRef};
    }
    if (lock.state !== 'reserved' || !ref(lock.reservation)) return {state:'blocked'};
  } catch { return unknown; }

  const check = async () => isDeepStrictEqual((await resolve(input,ports)).action,action);
  const reserved = {...action,reservation:lock.reservation};
  let pending = reserved;
  try {
    requireRule(await check());
    const staged = structuredClone(await ports.stage(structuredClone(reserved)));
    requireRule(matches(staged,reserved) && staged.state === 'staged' && ref(staged.stageRef));
    pending = {...reserved,stageRef:staged.stageRef};
    const published = await release({order,signature,root:ports.root,scope:input,
      publicKey:ports.publicKey,clock:ports.clock,registry:ports.registry,check});
    pending = {...pending,publishedVersion:published.version};
    requireRule(published.version === version && await check());
    const receipt = await ports.commit(structuredClone(pending));
    requireRule(matches(receipt,pending) && receipt.state === 'active' && ref(receipt.activationRef));
    return {state:'active',key,version,activationRef:receipt.activationRef};
  } catch {
    try {
      const hold = await ports.hold(structuredClone(pending));
      if (matches(hold,pending) && hold.state === 'held') return {state:'held',key,version};
    } catch { /* The external outcome cannot be inferred. */ }
    return unknown;
  }
}
