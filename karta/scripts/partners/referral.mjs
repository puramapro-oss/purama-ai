import {placementPreview} from './placement.mjs';

// Private handoff to ONE's authoritative commerce/affiliation.ts. No new
// attribution store, rate table, cookie, payout processor or refund engine.
// All inputs are server snapshots. Persist the returned checkout with the
// order in ONE. Never accept it back from a visitor or infer consent by click.
const valid=n=>Number.isSafeInteger(n)&&n>=0;
function check(value){if(!value)throw new TypeError('Invalid ONE referral');}
export function visitorCheckout({agreement:a,binding,subject,link,quote:q,consent,existing,allow,now},one){
  const at=Date.parse(now);
  check(a.decision==='accept'&&a.affiliateStatus==='active'&&binding.status==='live'&&
    binding.decisionRef===a.decisionRef&&binding.org===a.org&&binding.affiliateUrl===a.affiliateUrl&&
    binding.affiliateId===link.affiliateId&&a.affiliateLinkRef===link.linkId&&
    ['app','site'].includes(binding.surface)&&a.surfaces.includes(binding.surface)&&
    at>=Date.parse(a.startsAt)&&at<Date.parse(a.endsAt));
  placementPreview(a.visitor,a.affiliateUrl,a.endsAt);
  const target=new URL(a.affiliateUrl);
  check(allow instanceof Set&&allow.has(target.origin)&&target.href===a.affiliateUrl);
  const attribution=one.bindAttribution(subject,link,consent,at,existing);
  check(q.customerId===subject.customerId&&q.tenantId===subject.tenantId&&q.product===a.visitor.product&&
    typeof q.orderId==='string'&&q.orderId.length>0&&q.currency==='EUR'&&q.offerRef===a.offerRef&&
    q.eligible===true&&q.firstMonth===1&&q.months===a.visitor.months&&q.previousDiscount===0&&
    valid(q.nominalNet)&&valid(q.net)&&q.net>0&&valid(q.tax)&&valid(q.costs)&&q.costs<=Math.floor(q.net/5));
  const discountNet=q.nominalNet-q.net;
  // Refuse ambiguous half cents. ONE must resolve the policy before advertising.
  check(BigInt(discountNet)*100n===BigInt(q.nominalNet)*BigInt(a.visitor.percent)&&valid(q.net+q.tax));
  return {orderId:q.orderId,offerRef:a.offerRef,decisionRef:a.decisionRef,attribution,discountNet,
    currency:q.currency,net:q.net,tax:q.tax,total:q.net+q.tax};
}

// Allocation proposal for a settled sale. The caller must persist ONE's
// business keys once and use proposeAffiliationRefund on the original sale
// for later reversals, even if the ad or its program has since been retired.
export function allocateSale({checkout:c,receipt:r,policy,evidence,beneficiaries},one){
  check(r.status==='paid'&&r.orderId===c.orderId&&r.disputed===false&&r.refunded===0&&
    r.currency===c.currency&&r.paid===c.total&&r.tax===c.tax&&r.net===c.net&&
    policy.basis==='net_ex_tax'&&r.customerId===c.attribution.customerId);
  const {tenantId,paymentId,customerId,programId,programVersion,currency,paymentEvidenceRef,fundingAvailableCents}=r;
  return one.allocateAffiliation(policy,c.attribution,evidence,{tenantId,paymentId,customerId,programId,
    programVersion,currency,paymentEvidenceRef,fundingAvailableCents,basisCents:r.net,welcomeEligible:false},beneficiaries);
}
