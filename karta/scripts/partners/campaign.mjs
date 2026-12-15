import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {decorate,placementPreview} from './placement.mjs';

// Private adapter for ONE. Decisions, link ownership, coverage, budgets and
// terms must be fetched from the authenticated registry, not a browser payload.
const ref=s=>typeof s==='string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(s);
const cents=n=>Number.isSafeInteger(n)&&n>=0;
const hash=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
function check(ok,reason){if(!ok)throw new TypeError('Invalid placement: '+reason);}
function time(s){
  const n=Date.parse(s);
  check(typeof s==='string'&&Number.isFinite(n)&&
    [new Date(n).toISOString(),new Date(n).toISOString().replace('.000Z','Z')].includes(s),'timestamp');
  return n;
}
function surfaces(values,allowed){
  return Array.isArray(values)&&values.length>0&&new Set(values).size===values.length&&
    [...values].every(s=>allowed.includes(s));
}
function terms(a,now,allow,products){
  const at=time(now),start=time(a.startsAt),end=time(a.endsAt);
  check(a.decision==='accept' && a.affiliateStatus==='active' &&
    [a.decisionRef,a.activationRef,a.agreementRef,a.rightsRef,a.affiliateLinkRef,a.offerRef,a.billingEligibilityRef].every(ref),'approval');
  check(time(a.paidAt)<=time(a.acceptedAt)&&time(a.acceptedAt)<=at&&start<=at&&at<end,'campaign window');
  check(surfaces(a.surfaces,products),'supports');
  placementPreview(a.visitor,a.affiliateUrl,a.endsAt);
  const target=new URL(a.affiliateUrl);
  check(allow instanceof Set&&allow.has(target.origin)&&target.href===a.affiliateUrl,'ONE destination');
  const h=a.hosting;
  check(ref(h.subscription)&&['EUR','GBP','USD','CAD'].includes(h.currency)&&
    time(h.periodStart)>time(a.acceptedAt)&&time(h.periodEnd)>time(h.periodStart)&&
    time(h.periodEnd)<=end&&time(h.periodStart)>=start,'billing period');
  check(cents(h.totalNet)&&cents(h.eligibleNet)&&h.eligibleNet>0&&h.eligibleNet<=h.totalNet&&
    h.eligibleNet%2===0&&cents(h.maxCost),'basis');
  const discountNet=h.eligibleNet/2;
  const netAfter=h.totalNet-discountNet;
  check(h.maxCost<=Math.floor(netAfter/5),'budget');
  return {discountNet,netAfter};
}

export function projectPlacement(files,order,now,allow){
  const a=order.partner;
  check(order.expected!==null&&['org','origin','owner','orderId','paymentRef'].every(k=>order[k]===a[k])&&
    ref(a.activationRef)&&ref(a.decisionRef)&&time(a.paidAt)<=time(now),'active publication');
  if(a.decision==='withdraw'){
    check(Array.isArray(a.surfaces)&&a.surfaces.length===0,'withdrawal');
    return files;
  }
  terms(a,now,allow,order.profile.products);
  check(a.hosting.currency===order.commerce.catalog.currency&&time(now)<time(a.hosting.periodStart),'new decision');
  return decorate(files,a);
}

// ONE's invoicing transaction consumes this proposal only once, with a unique
// subscription/period key and an atomic no-other-discount check. A signed ad
// build or a click is not proof of display or authorization to debit a bank.
export function hostingBenefit({agreement:a,version,bill,proof,now,allow}){
  const adjustment=terms(a,now,allow,['site','app']);
  const h=a.hosting;
  const age=time(now)-time(proof.verifiedAt);
  check(typeof version==='string'&&/^[a-f0-9]{64}$/.test(version)&&proof.version===version&&
    proof.decisionRef===a.decisionRef&&proof.status==='live'&&proof.current===true&&proof.subscription==='active'&&
    proof.org===a.org&&age>=0&&age<=300000&&surfaces(proof.observed,a.surfaces)&&
    proof.observed.length===a.surfaces.length,'current independent display proof');
  check(['subscription','periodStart','periodEnd','currency','totalNet','eligibleNet'].every(k=>bill[k]===h[k])&&
    time(now)>=time(h.periodStart)&&time(now)<time(h.periodEnd)&&bill.org===a.org&&
    bill.kind==='renewal'&&bill.previousDiscount===0,'eligible renewal');
  check(cents(bill.netReceiptAfter)&&bill.netReceiptAfter<=adjustment.netAfter&&cents(bill.actualCosts)&&
    bill.actualCosts<=Math.floor(bill.netReceiptAfter/5),'actual costs');
  const key=hash(['one-hosting-benefit-v1',a.org,h.subscription,time(h.periodStart)]);
  return {...adjustment,key,subscription:h.subscription,currency:h.currency,decisionRef:a.decisionRef};
}

// The trusted session resolves the current decision and signed order. A decline
// or "later" creates no publication order. Withdrawal needs no valid ad link.
export async function applyChoice(signal,ports){
  check(Object.keys(signal).length===1&&Object.hasOwn(signal,'decisionRef')&&ref(signal.decisionRef),'command');
  const {decisionRef}=signal;
  const {order,signature}=await ports.read({decisionRef,...ports.scope});
  check(order.partner?.decisionRef===decisionRef,'decision');
  const {release}=await import('./release.mjs');
  return release({...ports,order,signature,check:context=>ports.check({...context,decisionRef})});
}

const scoped=(data,scope)=>['owner','org','origin'].every(k=>typeof scope[k]==='string'&&data[k]===scope[k]);
const equalFields=(data,expected)=>Object.entries(expected).every(([k,v])=>isDeepStrictEqual(data[k],v));

// Render inside ONE's authenticated, CSRF-protected form. These are form
// controls only. Use getAll('surfaces') so duplicates cannot disappear.
export function invitation(entry,now,allow){
  const {id,version,products,offer,active}=entry;
  check(ref(id)&&typeof version==='string'&&/^[a-f0-9]{64}$/.test(version)&&
    surfaces(products,['site','app'])&&(offer||active),'invitation');
  const revision=hash(['one-choice-v1',entry]);
  let html='<input type="hidden" name="id" value="'+id+'"><input type="hidden" name="revision" value="'+revision+'">';
  if(active){
    check(ref(active.activationRef)&&ref(active.decisionRef),'current agreement');
    html+='<button type="submit" name="decision" value="withdraw">Retirer la publicité</button>';
  }
  if(offer){
    const sample={...offer,decision:'accept',decisionRef:id,acceptedAt:now,surfaces:products};
    let adjustment;
    try { adjustment=terms(sample,now,allow,products); }
    catch(error) {
      if(active)return {html,css:'',revision,hasOffer:false};
      throw error;
    }
    const {netAfter,discountNet}=adjustment;
    const h=offer.hosting;
    const fmt=n=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:h.currency}).format(n/100);
    const date=s=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short',timeZone:'UTC'}).format(new Date(s));
    const {html:preview,css}=placementPreview(offer.visitor,offer.affiliateUrl,offer.endsAt);
    const choices=products.map(p=>'<label><input type="checkbox" name="surfaces" value="'+p+'"> '+
      (p==='site'?'Site':'Application web')+'</label>').join(' ');
    html+='<h2>Partenariat facultatif</h2><p>Du '+date(h.periodStart)+' au '+date(h.periodEnd)+' UTC, '+
      fmt(h.totalNet)+' HT avant remise, '+fmt(netAfter)+' HT après vérification de la diffusion. '+
      'Vous économisez '+fmt(discountNet)+' HT, soit 50 % sur la part admissible. Une seule remise, sans cumul.</p>'+
      '<p>Encart en bas de page jusqu’au '+date(offer.endsAt)+' UTC. Commission éventuelle sur les ventes admissibles '+
      'après remboursements, selon la convention ONE. Vous pouvez retirer l’encart à tout moment.</p>'+
      '<div aria-label="Aperçu de la publicité" inert>'+preview.replace(/<a [^>]+>/,'<a>')+'</div>'+
      '<fieldset><legend>Où afficher la publicité ?</legend>'+choices+'</fieldset>'+
      '<button name="decision" value="accept" type="submit">Accepter les conditions et diffuser</button>';
    if(!active)html+='<button name="decision" value="later" type="submit">Plus tard</button> '+
      '<button name="decision" value="refuse" type="submit">Refuser</button>';
    return {html,css,revision,hasOffer:true};
  }
  return {html,css:'',revision,hasOffer:false};
}

// authorize validates the authenticated owner, CSRF and live invitation.
// store must conditionally consume the invitation revision, preserve the
// decision and produce the matching signed order using the existing authority.
export async function respond(signal,ports){
  const {id,revision,decision,surfaces:chosen}=structuredClone(signal);
  check(Object.keys(signal).length===4&&ref(id)&&['accept','withdraw','refuse','later'].includes(decision),'response');
  const entry=structuredClone(await ports.authorize({id,...ports.scope}));
  const now=ports.clock();
  check(entry?.id===id,'invalid invitation');
  const form=invitation(entry,now,ports.allow);
  check(revision===form.revision&&(form.hasOffer||decision==='withdraw'),'stale form');
  const withdraw=decision==='withdraw';
  const base=withdraw?entry.active:entry.offer;
  check(base&&scoped(base,ports.scope)&&(!entry.active||withdraw||decision==='accept'),'owner');
  check(Array.isArray(chosen)&&surfaces(chosen.length?chosen:entry.products,entry.products)&&
    (decision!=='accept'||chosen.length>0),'selections');
  const row={...ports.scope,id,revision,decision,version:entry.version,at:now,
    activationRef:base.activationRef,surfaces:decision==='accept'?chosen:[]};
  const receipt=await ports.store(structuredClone(row));
  check(ref(receipt?.decisionRef),'record');
  if(['later','refuse'].includes(decision))return {state:decision};
  const {decisionRef}=receipt;
  const read=async q=>{
    const data=structuredClone(await ports.read(q));
    const {order}=data;
    check(order.expected===entry.version&&order.partner.activationRef===base.activationRef&&
      order.partner.decision===decision&&isDeepStrictEqual(order.partner.surfaces,row.surfaces)&&
      order.orderId===base.orderId&&order.paymentRef===base.paymentRef&&
      (withdraw||equalFields(order.partner,{...base,acceptedAt:now})),'different terms');
    return data;
  };
  const result=await applyChoice({decisionRef},{...ports,read});
  return {state:withdraw?'withdrawn':'published',version:result.version,decisionRef};
}

// The credit port must recheck the active decision, invoice and proof in ONE
// and write the adjustment with a unique key in that same transaction.
export async function creditRenewal(signal,ports){
  let op;
  try{
    check(ref(signal.decisionRef)&&Object.keys(signal).length===1,'credit command');
    const data=structuredClone(await ports.read({...ports.scope,decisionRef:signal.decisionRef}));
    check(scoped(data.agreement,ports.scope)&&signal.decisionRef===data.agreement.decisionRef,'credit scope');
    op={...hostingBenefit({...data,now:ports.clock(),allow:ports.allow}),version:data.version,
      org:ports.scope.org,periodStart:data.bill.periodStart,verifiedAt:data.proof.verifiedAt};
  }catch{return {state:'blocked'};}
  try{
    const reply=await ports.credit({...op});
    if(['applied','existing'].includes(reply.status)&&equalFields(reply,op))return {...op,state:reply.status};
  }catch{ /* Resolve this key in ONE before retrying an ambiguous operation. */ }
  return {state:'unknown',key:op.key};
}
