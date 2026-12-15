import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,readlink,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sample} from '../scripts/partners/example.mjs';
import {planRelease} from '../scripts/partners/release.mjs';
import {activatePaid} from '../scripts/partners/activation.mjs';

const now = '2026-12-15T12:00:00Z';
const until = '2026-12-15T13:00:00Z';
async function fixture(t) {
  const x = sample(now);
  const scope = {owner:x.owner,org:x.commerce.offer.beneficiaryId,origin:'https://atelier.example.org',
    accountId:'platform',environment:'test'};
  const signal = {orderId:'order-01',paymentRef:'settlement-01'};
  const order = {
    ...scope,...signal,expected:null,until,agentGrant:{id:'mandate-01',missions:[11],until},
    profile:{name:x.prospect.name,kind:'entreprise',sector:'atelier',city:'Frasne',
      products:['site','app'],locale:'fr',origin:scope.origin,approvalRef:'owner-v1',
      summary:'Maintenance des vélos',location:'Accueil sur rendez-vous',hours:'Lundi au vendredi, 9 h à 18 h',
      services:[{title:'Révision',description:'Vérification complète',path:'/revision'}],
      links:{support:'/contact',booking:'/rendez-vous',members:'/espace',legal:'/mentions-legales',privacy:'/confidentialite'}},
    commerce:{...x.commerce,receipts:{first:9950,renewal:19900}},
  };
  const root = await mkdtemp(join(tmpdir(),'purama-activation-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const receipt = {...scope,...signal,id:'receipt-01',revision:7,latestRevision:7,
    purpose:'purama_subscription',status:'paid',subscription:'active',disputed:false,refunded:0,
    captured:11940,net:9950,tax:1990,currency:'EUR',settledAt:now,sca:'satisfied'};
  const grant = {...scope,...signal,id:'mandate-01',status:'active',until};
  const source = {order,receipt,grant};
  function approve() {
    const {version} = planRelease(order, now);
    source.signature=sign(null,Buffer.from(version),privateKey);
    grant.version=receipt.version=version;
  }
  approve();
  let active;
  const calls = [];
  const ports = {
    scope,root,publicKey,clock:()=>now,read:async()=>source,
    reserve:async action=>{
      if(active) return active.state==='reserved' ? {...active,state:'busy'} : active;
      active={...action,state:'reserved',reservation:'lock-1'};
      return {...active};
    },
    stage:async action=>{
      calls.push(action);
      return {...action,state:'staged',stageRef:'dormant-1'};
    },
    commit:async action=>{
      assert.equal(await readlink(join(root,'current')),action.version);
      active={...action,state:'active',activationRef:'activation-1'};
      return active;
    },
    hold:async action=>{active={...action,state:'held'};return active;},
  };
  return {ports,signal,source,order,receipt,grant,approve,calls,root};
}

test('paid receipt immediately publishes approved files and enables only scoped dormant missions once',async t=>{
  const {ports,signal,calls,root}=await fixture(t);
  const first=await activatePaid(signal, ports);
  assert.equal(first.state,'active');
  assert.equal((await activatePaid(signal,ports)).state,'replayed');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].missions,[{id:11,permission:'draft',resource:'quote_request'}]);
  assert.equal(calls[0].org,ports.scope.org);
  assert.equal(calls[0].customerPayments,null);
  assert.doesNotMatch(JSON.stringify(calls),/privateKey|signature|commerce|receipt-01@/);
  assert.match(await readFile(join(root,'current','site','index.html'),'utf8'),/Révision/);
  assert.match(await readFile(join(root,'current','app','index.html'),'utf8'),/Révision/);
});

test('rejects forged flags, missing or tampered approval, cross-tenant and stale or partial payments',async t=>{
  const {ports,signal,calls,source,order,grant,receipt,root}=await fixture(t);
  const blocked=async (input=signal)=>assert.equal((await activatePaid(input,ports)).state,'blocked');
  await blocked({...signal,paid:true});
  await blocked({...signal,receipt});
  await blocked({...signal,paymentRef:'alien'});
  const changes = {
    org:'wrong',accountId:'wrong',owner:'wrong',environment:'live',orderId:'wrong',version:'wrong',
    revision:6,latestRevision:8,status:'pending',subscription:'paused',disputed:true,refunded:1,
    captured:11939,net:9951,tax:1991,currency:'USD',settledAt:until,sca:'requires_action',purpose:'customer_checkout',
  };
  for (const [k,v] of Object.entries(changes)) {
    const prior=receipt[k];receipt[k]=v;
    await blocked();
    receipt[k]=prior;
  }
  grant.status='revoked';await blocked();grant.status='active';
  order.profile.name='Forged';await blocked();
  source.signature=Buffer.alloc(64);await blocked();
  assert.equal(calls.length,0);
  await assert.rejects(readlink(join(root,'current')));
});

test('merchant collection stays separate from the subscription payment; Connect and mandate required',async t=>{
  const {ports,signal,calls,source,order,approve}=await fixture(t);
  order.agentGrant.merchant={accountId:'client-shop',mandateId:'shop-authority'};
  approve();
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
  const merchant = source.merchant={...ports.scope,...signal,version:source.grant.version,
    connectedAccount:'client-shop',mandateId:'shop-authority',until,status:'active',onboarding:'complete',
    chargesEnabled:true,payoutsEnabled:true,sca:'provider_managed'};
  for(const [k,v] of Object.entries({connectedAccount:'platform',org:'wrong',mandateId:'wrong',until:now,
      status:'paused',onboarding:'pending',chargesEnabled:false,payoutsEnabled:false,sca:'bypass'})){
    const prior=merchant[k];merchant[k]=v;
    assert.equal((await activatePaid(signal,ports)).state,'blocked');
    merchant[k]=prior;
  }
  assert.equal((await activatePaid(signal,ports)).state,'active');
  assert.deepEqual(calls[0].customerPayments,{accountId:'client-shop',mandateId:'shop-authority',permission:'hosted_checkout_only'});
});
test('association scopes match the profile and never activate unsupported actions',async t=>{
  const {ports,signal,order,approve,calls}=await fixture(t);
  order.profile.kind=order.profile.sector='association';
  for (const missions of [[11],[43,43],[],['bank.transfer'],[43,999]]) {
    order.agentGrant.missions=missions;approve();
    assert.equal((await activatePaid(signal,ports)).state,'blocked');
  }
  order.agentGrant.missions=[43];approve();
  assert.equal((await activatePaid(signal,ports)).state,'active');
  assert.deepEqual(calls[0].missions,[{id:43,permission:'draft',resource:'event_schedule'}]);
});

test('receipt changed after staging suspends the reservation before publication',async t=>{
  const {ports,signal,receipt,root}=await fixture(t);
  const original=ports.stage;
  ports.stage=async a=>{const r=await original(a);receipt.status='refunded';return r;};
  assert.equal((await activatePaid(signal,ports)).state,'held');
  await assert.rejects(readlink(join(root,'current')));
});

test('no retries on ambiguous provider acknowledgement, no activation for unrelated receipt',async t=>{
  const {ports,signal,calls}=await fixture(t);
  ports.stage=async a=>({...a,state:'staged',stageRef:'x',version:'mismatch'});
  assert.equal((await activatePaid(signal,ports)).state,'held');
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
  ports.reserve=async()=>{throw Error('unknown transaction');};
  assert.equal((await activatePaid(signal,ports)).state,'unknown');
  assert.equal(calls.length,0);
});
test('simultaneous arrivals share one reservation, a refund blocks even a later replay',async t=>{
  const {ports,signal,receipt,calls}=await fixture(t);
  const responses=await Promise.all(Array.from({length:8},()=>activatePaid(signal,ports)));
  assert.equal(calls.length,1);
  assert.equal(responses.filter(r=>r.state==='active').length,1);
  assert.equal((await activatePaid(signal,ports)).state,'replayed');
  receipt.refunded=receipt.captured;
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
  assert.equal(calls.length,1);
});

test('rejects optional partner enrollment and incomplete receipt allocation before staging',async t=>{
  const {ports,signal,order,approve,calls}=await fixture(t);
  order.partner={approved:true};
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
  delete order.partner;
  order.commerce.receipts.first=9900;
  approve();
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
  assert.equal(calls.length,0);
});
test('failed commit after publication is explicitly quarantined, not reported as live',async t=>{
  const {ports,signal,root}=await fixture(t);
  const hold=ports.hold;
  let observed;
  ports.commit=async()=>{throw Error('timeout');};
  ports.hold=async action=>{observed=action.publishedVersion;return hold(action);};
  const r=await activatePaid(signal,ports);
  assert.equal(r.state,'held');
  assert.equal(observed,r.version);
  assert.equal(await readlink(join(root,'current')),observed);
  assert.equal((await activatePaid(signal,ports)).state,'blocked');
});
