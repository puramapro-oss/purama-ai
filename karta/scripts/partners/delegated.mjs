import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

// Server-only adapter for ONE's existing payment authority. No provider client,
// webhooks, bank operations, secrets, customer card data or local ledger.
// read must authenticate the latest owner approval, immutable product order,
// authorization and mandate independently. No client-supplied payment facts.
const id = s => typeof s === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(s);
const hash = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n > 0;
const matches = (row, facts) => Object.entries(facts).every(([k,v])=>Object.hasOwn(row,k) && row[k]===v);
function requireRule(ok) { if (!ok) throw new Error('Unverified operation'); }
function time(s) {
  requireRule(typeof s==='string' && Number.isFinite(Date.parse(s)) &&
    [new Date(s).toISOString(),new Date(s).toISOString().replace('.000Z','Z')].includes(s));
  return Date.parse(s);
}
async function resolve(input, ports, reservation) {
  const {order,mandate,provider}=structuredClone(await ports.read({...input,reservation}));
  const now=time(ports.clock());
  const {version,productHash,beneficiary,currency,amount,until}=order;
  const facts={...input,version,productHash,beneficiary,currency,amount,until,purpose:'delegated_purchase'};
  requireRule(hash(version) && hash(productHash) && id(beneficiary) && positive(amount) &&
    ['EUR','GBP','USD','CAD'].includes(currency) && time(until)>now);
  requireRule(matches(order,{...facts,state:'approved'}) &&
    matches(mandate,{...facts,state:'active',mode:'single_use'}) && matches(provider,facts));
  const {authorizationRef,revision}=provider;
  const refs=[input.orderId,input.paymentRef,input.mandateId,authorizationRef,
    order.subscriptionRef,order.checkoutRef].filter(v=>v!==null);
  requireRule(id(authorizationRef) && refs.every(id) && new Set(refs).size===refs.length);
  requireRule(positive(mandate.perOperation) && positive(mandate.remaining) &&
    amount<=mandate.perOperation && amount<=mandate.remaining);
  // remaining includes the amount secured by *this* reservation when supplied.
  const age=now-time(provider.verifiedAt);
  requireRule(age>=0 && age<=60000 && positive(revision) && provider.latestRevision===revision);
  if(provider.sca==='required' && provider.state==='requires_action'){
    requireRule(id(provider.actionRef));
    return {state:'step_up',actionRef:provider.actionRef};
  }
  requireRule(provider.state==='authorized' && ['satisfied','not_required'].includes(provider.sca));
  const key=createHash('sha256').update(JSON.stringify([
    'one-delegated-v1',input.environment,input.merchant,input.paymentRef,
  ])).digest('hex');
  return {...facts,key,authorizationRef,revision};
}

// reserve must atomically lock the order, transaction, authorization and one-use
// mandate AND reserve the budget, even across competing application instances.
// Only a fresh winner gets 'reserved'. submit must use key as an idempotency
// key and enforce the current revision, expiration and scope at the provider.
// commit consumes the mandate and budget atomically with the verified receipt.
// hold must freeze uncertain outcomes pending reconciliation; never retry,
// reverse, or release a reservation merely because an acknowledgement was lost.
export async function delegatePayment(signal,ports) {
  let input, action;
  try {
    const {owner,org,merchant,environment}=ports.scope;
    const {orderId,paymentRef,mandateId}=signal;
    requireRule(Object.keys(signal).length===3 &&
      ['orderId','paymentRef','mandateId'].every(k=>Object.hasOwn(signal,k)));
    requireRule([owner,org,merchant,orderId,paymentRef,mandateId].every(id) &&
      ['test','live'].includes(environment));
    requireRule(['clock','read','reserve','submit','commit','hold'].every(k=>typeof ports[k]==='function'));
    input={owner,org,merchant,environment,orderId,paymentRef,mandateId};
    action=await resolve(input,ports);
    if(action.state==='step_up') return action;
  }catch{return {state:'blocked'};}
  const {key}=action;
  const unknown={state:'unknown',key};
  let bound;
  try{
    const lock=structuredClone(await ports.reserve({...action}));
    if(!matches(lock,action)) return unknown;
    if(lock.state==='confirmed' && id(lock.receiptRef)) return {state:'replayed',key,receiptRef:lock.receiptRef};
    if(lock.state!=='reserved') return {state:'blocked'};
    if(!id(lock.reservation) || lock.reservedAmount!==action.amount) return unknown;
    bound={...action,reservation:lock.reservation};
  }catch{return unknown;}
  try{
    requireRule(isDeepStrictEqual(await resolve(input,ports,bound.reservation),action));
    const result=structuredClone(await ports.submit({...bound}));
    requireRule(matches(result,bound) && result.state==='confirmed' && id(result.receiptRef));
    bound={...bound,receiptRef:result.receiptRef};
    const recorded=await ports.commit({...bound});
    requireRule(matches(recorded,bound) && recorded.state==='confirmed');
    return {state:'confirmed',key,receiptRef:bound.receiptRef};
  }catch{
    try{
      const held=await ports.hold({...bound});
      if(matches(held,bound) && held.state==='held') return {state:'held',key};
    }catch{ /* no proof of reconciliation */ }
    return unknown;
  }
}
