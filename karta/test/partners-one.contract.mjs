// Run with ONE_AFFILIATION_MODULE pointing to the audited ONE source file.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {visitorCheckout,allocateSale} from '../scripts/partners/referral.mjs';

const path=process.env.ONE_AFFILIATION_MODULE;
assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),
  '0e02dbfa43f0b86395599debba8f72cbbed9951e3494d9e5840cc5906e45cd0d','Review the ONE version first');
const one=await import(pathToFileURL(path));
const now='2026-12-15T12:00:00Z';
const ids={tenantId:'tenant',programId:'program',programVersion:'v1'};
const affiliateId='atelier',customerId='client';
const subject={tenantId:ids.tenantId,customerId};
const origin='https://one.example.org',token='test_opaquelink_5678';
const affiliateUrl=one.affiliateLinkPayload(origin,token).url;
const link={...ids,affiliateId,linkId:'link1',sponsorId:null,venueId:null,enabled:true,
  expiresAtMs:Date.parse(now)+3600000,evidenceRef:'identity-1'};
const agreement={org:'atelier-org',affiliateLinkRef:'link1',affiliateUrl,decision:'accept',affiliateStatus:'active',
  decisionRef:'choice-1',offerRef:'offer-1',surfaces:['app'],startsAt:'2026-12-14T12:00:00Z',endsAt:'2026-12-15T13:00:00Z',
  visitor:{product:'PURAMA ONE',percent:50,months:1}};
const quote={...subject,orderId:'sale1',currency:'EUR',offerRef:'offer-1',eligible:true,firstMonth:1,
  previousDiscount:0,nominalNet:8000,net:4000,tax:800,product:'PURAMA ONE',costs:700,months:1};
const binding={affiliateUrl,decisionRef:'choice-1',org:'atelier-org',affiliateId,status:'live',surface:'app'};
const input={agreement,link,subject,binding,quote,now,consent:'consent-1',existing:null,allow:new Set([origin])};
const policy={programId:ids.programId,version:ids.programVersion,decisionRef:'fixture',currency:'EUR',
  basis:'net_ex_tax',rounding:'floor',shares:[{role:'affiliate',rateBps:3000}],
  bonuses:{ownCustomersThreshold:10,sponsoredCustomersThreshold:3,additionalRateBpsEach:500,permanent:true},
  maximumAffiliateRateBps:4000,maximumCommissionCents:null,
  refund:{basis:'original_basis',afterPaid:'manual_review',welcome:'reverse_pro_rata',decisionRef:'fixture-refund'}};
const evidence={...ids,affiliateId,verifiedCustomerIds:[],sponsoredAffiliateId:null,sponsoredVerifiedCustomerIds:[],
  previousOwnBonus:false,previousSponsorBonus:false,evidenceRef:'qualification'};
const receipt={...ids,customerId,orderId:'sale1',paymentId:'payment1',paymentEvidenceRef:'receipt1',currency:'EUR',
  paid:4800,net:4000,tax:800,refunded:0,status:'paid',disputed:false,fundingAvailableCents:0};
test('real ONE binding, eligible visitor reduction, net commission and refund replay',()=>{
  const checkout=visitorCheckout(input,one);
  assert.equal(checkout.total,4800);assert.equal(checkout.discountNet,4000);
  const sale=allocateSale({checkout,receipt,policy,evidence,beneficiaries:{affiliate:affiliateId}},one);
  assert.equal(sale.lines[0].amountCents,1200);
  const refund={refundId:'refund-1',evidenceRef:'evidence-1',amountCents:1000};
  const reversal=one.proposeAffiliationRefund(policy,sale,{...ids,paymentId:receipt.paymentId,refunds:[]},refund);
  assert.equal(reversal.duplicate,false);
  assert.equal(one.proposeAffiliationRefund(policy,sale,reversal.state,refund).lines.length,0);
  for(const change of [{net:8000},{paid:4900},{status:'pending'},{customerId:affiliateId},{disputed:true},
    {refunded:100},{orderId:'other'}])
    assert.throws(()=>allocateSale({checkout,receipt:{...receipt,...change},policy,evidence,beneficiaries:{affiliate:affiliateId}},one));
});
test('refuse self-referrals, expired, changed, unverified, stacked or underfunded offers',()=>{
  for(const change of [{link:{...link,enabled:false}},{consent:''},{now:agreement.endsAt},{allow:new Set()},
    {binding:{...binding,org:'other'}},{binding:{...binding,status:'revoked'}},{binding:{...binding,surface:'site'}},
    {subject:{...subject,customerId:affiliateId},quote:{...quote,customerId:affiliateId}},
    ...[{eligible:false},{net:7999},{previousDiscount:500},{costs:801},{months:2},{product:'Other'}].map(q=>({quote:{...quote,...q}}))])
    assert.throws(()=>visitorCheckout({...input,...change},one));
});
