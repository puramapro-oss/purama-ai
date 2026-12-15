import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sample} from '../scripts/partners/example.mjs';
import {planRelease,release} from '../scripts/partners/release.mjs';
import {hostingBenefit,applyChoice,invitation,respond,creditRenewal} from '../scripts/partners/campaign.mjs';

const paidAt='2026-12-15T12:00:00Z', now='2027-01-03T11:00:00Z';
const scope={owner:sample().owner,org:'FR:siren:123456789',origin:'https://atelier.example.org'};
const registry=new Map();
const allow=new Set(['https://purama.example.org']);
const terms={...scope,orderId:'sale-1',paymentRef:'settlement-1',activationRef:'activation-1',paidAt,
  decisionRef:'choice-1',decision:'accept',acceptedAt:'2027-01-03T10:00:00Z',surfaces:['site','app'],
  agreementRef:'terms-1',affiliateLinkRef:'link-1',affiliateUrl:'https://purama.example.org/affiliate?ref=opaqueDemoToken_123',
  rightsRef:'creative-v1',billingEligibilityRef:'funding-2',offerRef:'offer-1',affiliateStatus:'active',
  startsAt:'2027-01-03T10:00:00Z',endsAt:'2027-02-15T12:00:00Z',
  visitor:{product:'PURAMA ONE',percent:50,months:1},
  hosting:{subscription:'sub-1',periodStart:'2027-01-15T12:00:00Z',periodEnd:'2027-02-15T12:00:00Z',
    currency:'EUR',totalNet:19900,eligibleNet:15000,maxCost:2000}};
const setup=async t=>{
  const root=await mkdtemp(join(tmpdir(),'purama-partner-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const x=sample(paidAt);
  const profile={...scope,name:x.prospect.name,kind:'entreprise',sector:'atelier',city:'Frasne',
    products:['site','app'],approvalRef:'owner-v1',summary:'Maintenance',location:'Accueil',hours:'Lundi',
    services:[{title:'Révision',description:'Vérification complète',path:'/revision'}],
    links:{support:'/contact',legal:'/legal',privacy:'/prive'}};
  delete profile.owner;delete profile.org;
  const order={...scope,orderId:'sale-1',paymentRef:'settlement-1',expected:null,
    until:'2026-12-15T13:00:00Z',profile,commerce:{...x.commerce,receipts:{first:9950,renewal:19900}}};
  const args={root,order,scope,registry,allow,publicKey,check:async()=>true,clock:()=>paidAt};
  function approve(){
    const plan=planRelease(order,args.clock(),registry,allow);
    args.signature=sign(null,Buffer.from(plan.version),privateKey);
    return plan;
  }
  approve();
  const first=await release(args);
  order.expected=first.version;
  order.until='2027-01-03T12:00:00Z';args.clock=()=>now;
  order.partner=structuredClone(terms);
  return {order,args,approve,get:path=>readFile(join(root,'current',path),'utf8')};
};
test('post-payment acceptance, replay, independent supports, revocation after initial quote expiry',async t=>{
  const {order,args,approve,get}=await setup(t);
  const initial=await get('site/index.html');
  assert.doesNotMatch(initial,/partner.js/);
  const approved=approve();
  const change=async()=>applyChoice({decisionRef:order.partner.decisionRef}, {...args,read:async()=>args});
  assert.equal((await change()).version,approved.version);
  assert.equal((await change()).changed,false);
  for(const p of ['site','app']){
    assert.match(await get(p+'/index.html'),/partner.js/);
    const script=await get(p+'/partner.js');
    assert.match(script,/Publicité/);assert.match(script,/sponsored/);assert.match(script,/opaqueDemoToken/);
    assert.doesNotMatch(script,/localStorage|fetch\(|document.cookie|choice-1|terms-1|FR:siren|settlement-1/);
  }
  order.expected=approved.version;order.partner.surfaces=['app'];order.partner.decisionRef='choice-2';
  approve();order.expected=(await change()).version;
  assert.equal(await get('site/index.html'),initial);
  assert.match(await get('app/index.html'),/partner.js/);
  const {owner,org,origin,orderId,paymentRef,activationRef,paidAt}=terms;
  order.partner={owner,org,origin,orderId,paymentRef,activationRef,paidAt,decision:'withdraw',decisionRef:'choice-3',surfaces:[]};
  args.clock=()=> '2027-03-05T12:00:00Z';order.until='2027-03-05T13:00:00Z';
  approve();await change();
  assert.equal(await get('site/index.html'),initial);
  assert.doesNotMatch(await get('app/index.html'),/partner.js/);
  await assert.rejects(get('app/partner.js'));
});
test('unverified, stale, cross-tenant, unsafe or out-of-scope orders cannot add an ad',async t=>{
  const {order,args,approve,get}=await setup(t);
  for(const edit of [x=>x.owner='else',x=>x.org='other',x=>x.orderId='other',x=>x.paymentRef='other',
    x=>x.activationRef='',x=>x.rightsRef='',x=>x.agreementRef='',x=>x.acceptedAt='2026-12-14T01:00:00Z',
    x=>x.startsAt=x.endsAt,x=>x.affiliateStatus='pending',x=>x.surfaces=[],x=>x.surfaces=['site','site'],
    x=>x.surfaces=['native'],x=>x.visitor.percent=101,x=>x.visitor.product='<script>',x=>x.hosting.maxCost=2481,
    x=>x.hosting.eligibleNet=0,x=>x.hosting.periodStart=x.hosting.periodEnd,x=>x.affiliateUrl+='&x=1',
    x=>x.affiliateUrl='https://evil.example/affiliate?ref=opaqueDemoToken_123',x=>x.decision='later']){
    order.partner=structuredClone(terms);edit(order.partner);assert.throws(approve,String(edit));
  }
  order.partner=structuredClone(terms);
  assert.throws(()=>planRelease({...order,expected:null},now,registry,allow));
  assert.throws(()=>planRelease(order,now,registry));
  approve();
  const trigger={decisionRef:terms.decisionRef};
  for(const signal of [{...trigger,accept:true},{decisionRef:'other'}])
    await assert.rejects(applyChoice(signal,{...args,read:async()=>args}));
  await assert.rejects(applyChoice(trigger,{...args,read:async()=>args,check:async()=>false}));
  order.partner.surfaces=['site'];await assert.rejects(release(args));
  order.profile.name='Nouveau nom';approve();await assert.rejects(release(args));
  assert.doesNotMatch(await get('site/index.html'),/partner.js/);
});
test('ONE renewal adjustment only on verified display and exact agreed net basis, one key per period',()=>{
  const version='a'.repeat(64), renewal=terms.hosting.periodStart;
  const bill={...terms.hosting,kind:'renewal',org:scope.org,previousDiscount:0,netReceiptAfter:12400,actualCosts:2480};
  const proof={version,decisionRef:terms.decisionRef,observed:['app','site'],verifiedAt:renewal,
    status:'live',subscription:'active',current:true,org:scope.org};
  const quote=(over={},audit={},agreement=terms)=>hostingBenefit({agreement,version,bill:{...bill,...over},
    proof:{...proof,...audit},now:renewal,allow});
  assert.deepEqual(quote().netAfter,12400);assert.equal(quote().discountNet,7500);
  assert.equal(quote().key,quote({}, {observed:['site']},{...terms,surfaces:['site']}).key);
  for(const change of [{kind:'welcome'},{previousDiscount:9950},{periodStart:paidAt},{netReceiptAfter:12401},
    {actualCosts:2481},{currency:'USD'},{eligibleNet:15001},{org:'other'}]) assert.throws(()=>quote(change));
  for(const change of [{version:'b'.repeat(64)},{status:'queued'},{current:false},{observed:['site']},
    {observed:['site','site']},{verifiedAt:now},{subscription:'paused'},{org:'other'}]) assert.throws(()=>quote({},change));
});

test('owner decision form is bound to the exact terms, authenticated owner, choices and active release',async t=>{
  const {args,order,approve,get}=await setup(t);
  const {surfaces,decision,decisionRef,acceptedAt,...offer}=terms;
  const entry={id:'invite-1',version:order.expected,products:['site','app'],offer};
  const form=invitation(entry,now,allow);
  assert.match(form.html,/124,00/);
  assert.match(form.html,/75,00/);
  assert.doesNotMatch(form.html,/ checked|opaqueDemoToken|FR:siren/);
  const records=[];
  const ports={...args,authorize:async()=>entry,store:async row=>{
    records.push(row);
    if(['refuse','later'].includes(row.decision))return {decisionRef:'no-order-'+row.decision};
    order.partner={...offer,decision:row.decision,decisionRef,acceptedAt:row.at,surfaces:row.surfaces};
    approve();
    return {decisionRef};
  },read:async()=>({order,signature:args.signature})};
  const ask=(decision,surfaces=[])=>({id:entry.id,revision:form.revision,decision,surfaces});
  await assert.rejects(respond(ask('accept',['site']),{...ports,authorize:async()=>null}));
  for(const s of [ask('accept'),ask('accept',['other']),ask('accept',['app','app']),{...ask('accept',['app']),price:1},
    {...ask('accept',['site']),revision:'0'.repeat(64)}])await assert.rejects(respond(s,ports));
  assert.equal(records.length,0);
  for(const d of ['later','refuse']){
    assert.equal((await respond(ask(d),ports)).state,d);
    assert.doesNotMatch(await get('site/index.html'),/partner.js/);
  }
  const result=await respond(ask('accept',['site']),ports);
  assert.equal(result.state,'published');
  assert.match(await get('site/index.html'),/partner.js/);
  assert.doesNotMatch(await get('app/index.html'),/partner.js/);
  assert.equal(records.length,3);
  const revoke={...entry,version:result.version,active:terms};
  const withdrawal=invitation(revoke,'2027-03-05T12:00:00Z');
  assert.match(withdrawal.html,/Retirer/);
  assert.doesNotMatch(withdrawal.html,/Accepter/);
  order.expected=result.version;
  const withdrawn=await respond({id:entry.id,revision:withdrawal.revision,decision:'withdraw',surfaces:[]},{
    ...ports,authorize:async()=>revoke,allow:undefined});
  assert.equal(withdrawn.state,'withdrawn');
  assert.doesNotMatch(await get('site/index.html'),/partner.js/);
});

test('a concurrent ONE credit is consumed once and ambiguous outcomes never imply a discount',async()=>{
  const version='b'.repeat(64);
  const bill={...terms.hosting,kind:'renewal',org:scope.org,previousDiscount:0,netReceiptAfter:12400,actualCosts:2000};
  const proof={version,decisionRef:terms.decisionRef,observed:['app','site'],verifiedAt:terms.hosting.periodStart,
    status:'live',subscription:'active',current:true,org:scope.org};
  const credits=new Map();
  const ports={scope,allow,clock:()=>terms.hosting.periodStart,read:async()=>({agreement:terms,version,bill,proof}),
    credit:async op=>{
      if(credits.has(op.key))return {...op,status:'existing'};
      credits.set(op.key,op);return {...op,status:'applied'};
    }};
  const signal={decisionRef:terms.decisionRef};
  const attempts=await Promise.all(Array.from({length:6},()=>creditRenewal(signal,ports)));
  assert.equal(credits.size,1);
  assert.equal(attempts.filter(x=>x.state==='applied').length,1);
  assert.equal(attempts.filter(x=>x.state==='existing').length,5);
  assert.equal((await creditRenewal(signal,{...ports,credit:async()=>({status:'applied'})})).state,'unknown');
  assert.equal((await creditRenewal(signal,{...ports,scope:{...scope,org:'other'}})).state,'blocked');
});
