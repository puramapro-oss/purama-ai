import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile,readlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sample} from '../scripts/partners/example.mjs';
import {planRelease,release} from '../scripts/partners/release.mjs';

const now='2026-12-15T12:00:00Z';
const make=async t=>{
  const root=await mkdtemp(join(tmpdir(),'purama-delivery-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const x=sample(now);
  const scope={owner:x.owner,org:x.commerce.offer.beneficiaryId,origin:'https://atelier.example.org'};
  const profile={name:x.prospect.name,kind:'entreprise',sector:'atelier',city:'Frasne',
    products:['site','app'],locale:'fr',origin:scope.origin,approvalRef:'owner-v1',
    summary:'Maintenance des vélos',location:'Accueil sur rendez-vous',hours:'Lundi au vendredi, 9 h à 18 h',
    services:[{title:'Révision',description:'Vérification complète',path:'/revision'}],
    links:{support:'/contact',booking:'/rendez-vous',members:'/espace',legal:'/mentions-legales',privacy:'/confidentialite'}};
  const order={...scope,orderId:'order-001',paymentRef:'settlement-001',expected:null,
    until:'2026-12-15T13:00:00Z',profile,commerce:{...x.commerce,receipts:{first:9950,renewal:19900}}};
  const args={root,publicKey,scope,order,clock:()=>now,check:async()=>true};
  function approve(){
    const plan=planRelease(order, now);
    args.signature=sign(null,Buffer.from(plan.version),privateKey);
    return plan;
  }
  return {args,approve,order,root};
};

test('publish both, accept replay, update, roll back under a new grant, never overwrite a release',async t=>{
  const {args,approve,order,root}=await make(t);
  const a=approve();
  const first=await release(args);
  assert.equal(first.version,a.version);
  assert.equal((await release(args)).changed,false);
  const get=path=>readFile(join(root,'current',path),'utf8');
  assert.match(await get('site/index.html'),/Révision/);
  assert.ok(JSON.parse(await get('app/manifest.webmanifest')).name);
  order.expected=a.version;const initial=order.profile.hours;
  order.profile.hours='Sur rendez-vous le jeudi';
  const b=approve();await release(args);
  assert.match(await get('app/index.html'),/jeudi/);
  order.expected=b.version;order.profile.hours=initial;
  approve();await release(args);
  assert.match(await get('site/index.html'),/vendredi/);
  assert.equal(await readFile(join(root,a.version,'site/index.html'),'utf8'),await get('site/index.html'));
});
test('unsigned, modified, expired, unpaid, wrong org, revoked, invalid quote and stale base cannot activate',async t=>{
  const {args,approve,order,root}=await make(t);approve();
  for(const a of [{signature:Buffer.alloc(64)}, {scope:{...args.scope,owner:'alien'}},
    {check:async()=>false},{clock:()=>order.until},{order:{...order,paymentRef:''}}]){
    await assert.rejects(release({...args,...a}));
  }
  order.profile.hours='Dimanche uniquement';await assert.rejects(release(args));
  order.commerce.receipts.first=2000;
  assert.throws(approve);
  order.commerce.receipts.first=9950;
  order.expected='0'.repeat(64);approve();await assert.rejects(release(args));
  await assert.rejects(readlink(join(root,'current')));
});
test('tampering on the volume prevents reactivation; two writers never double promote',async t=>{
  const {args,approve,root}=await make(t);const plan=approve();
  const res=await Promise.allSettled([release(args),release(args)]);
  assert.equal(res.filter(r=>r.value?.changed).length,1);
  await writeFile(join(root,plan.version,'site/index.html'),'broken');
  await assert.rejects(release(args));
});
