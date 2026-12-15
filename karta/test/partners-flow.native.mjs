import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sample} from '../scripts/partners/example.mjs';
import {prepare, prepareBatch, saveDraft, loadProspect, persist, restore, preview} from '../scripts/partners/flow.mjs';

const now = '2026-12-15T12:00:00Z';
const make = () => sample(now);
test('CRM + registry + observations to one private proposal with site and PWA', () => {
  const x = make(), r = prepare(x, now);
  assert.equal(r.state, 'preview');
  assert.equal(r.quote.firstNet,9950);
  assert.equal(r.report.facts.length,1);
  assert.match(r.files['index.html'], /Voir le site/);
  assert.match(r.files['index.html'], /application/);
  assert.ok(r.files['app/manifest.webmanifest'] && r.files['site/main.js']);
  assert.ok(!r.files['app/sw.js']);
  assert.doesNotMatch(JSON.stringify(r.files), /contact@|12345678901234|beneficiaryId|claimToken/);
  assert.deepEqual(prepare(x, now), r);
  for(const p of ['site','app']) {
    const i=make(); i.products=[p];
    const files = prepare(i,now).files;
    assert.ok(files[p+'/index.html']);
    assert.ok(!files[(p==='site'?'app':'site')+'/index.html']);
  }
});
test('refuse cross-owner, opposed, no authorization, bad evidence and unexpected channel', () => {
  for (const change of [
    x=>x.prospect.user_id='other',x=>x.prospect.status='rejected',x=>x.prospect.has_replied=true,
    x=>x.suppressed=true,x=>delete x.suppressed,x=>x.grant.country='CA',x=>x.grant.until=now,
    x=>x.registry.payload.etablissement.statutDiffusionEtablissement='P',
    x=>x.registry.payload.etablissement.uniteLegale.denominationUniteLegale='Autre',
    x=>x.registry.observedAt='2020-01-01T10:00:00Z',x=>x.grant.channel='phone',
    x=>x.grant.contactsTenDays=3,x=>x.grant.previewRequested=false,
    x=>x.commerce.offer.beneficiaryId='different',x=>x.commerce.costs.first=1991,
    x=>x.commerce.offer.issuedAt='2026-12-01T12:00:00Z'
  ]) {
    const x=make();change(x);const r=prepare(x,now);
    assert.ok(!r.files, String(change));
  }
});
test('identified leads without preview request stay at diagnosis, duplicate imported ids do not generate twice',()=>{
  const x=make(); x.grant.previewRequested=false;
  assert.equal(prepare(x,now).state,'diagnostic');
  const y=make(); y.grant.prospectId=y.prospect.id='second';
  const batch=prepareBatch([make(),y],now);
  assert.deepEqual(batch.map(b=>b.state),['preview','duplicate']);
  y.suppressed=true;
  assert.ok(prepareBatch([make(),y],now).every(r=>!r.files));
  assert.ok(prepareBatch([y,make()],now).every(r=>!r.files));
});
test('association with current approved registry match, no SIRET required',()=>{
  const x=make();
  x.prospect.type='association';x.sector='association';
  x.registry={country:'FR',type:'rna',id:'W123456789',name:x.prospect.name,observedAt:now,active:true,source:'https://www.journal-officiel.gouv.fr/',publicUse:true};
  x.grant.beneficiaryId=x.commerce.offer.beneficiaryId='FR:rna:W123456789';
  assert.equal(prepare(x,now).state,'preview');
  x.registry.source='https://invalid.example/';
  assert.equal(prepare(x,now).state,'blocked');
});
test('atomic artifact receipt, replays, corruption, and another owner',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'purama-check-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const r=prepare(make(),now);
  const a=await Promise.all(Array.from({length:10},()=>persist(dir,r)));
  assert.equal(a.filter(x=>x.created).length,1);
  assert.deepEqual(await restore(dir,r.owner,r.version), r.files);
  await assert.rejects(restore(dir,'other',r.version));
  await writeFile(join(dir,r.version+'.json'),'{}');
  await assert.rejects(restore(dir,r.owner,r.version));
  await assert.rejects(persist(dir,r));
});
test('read only scoped active partner records and suppression with strict DB error handling',async()=>{
  const x=make(), calls=[];
  const db={from(table){
    calls.push(table);
    return {select(){return this},eq(k,v){calls.push([k,v]);return this},async maybeSingle(){return {data:table==='partner_prospects'?x.prospect:null,error:null}}};
  }};
  const result=await loadProspect(db,x.owner,x.prospect.id);
  assert.deepEqual(result,{prospect:x.prospect,suppressed:false});
  assert.equal(calls.filter(v=>v[0]==='user_id'&&v[1]===x.owner).length,2);
  assert.ok(calls.includes('partner_outreach_suppressions'));
  await assert.rejects(loadProspect({from(){throw Error('offline')}},x.owner,x.prospect.id));
});
test('CRM draft must be frozen under approval. Never send or retry an uncertain save',async()=>{
  const x=make(), r=prepare(x,now), calls=[];
  const db={async rpc(fn,args){
    calls.push(fn);
    if(fn==='partner_outreach_reserve')return {data:{claimed:true,status:'preparing',action_id:'a',config:{require_approval_outreach:true},prospect:x.prospect}};
    if(fn==='partner_outreach_finish')return {data:{status:'failed'}};
    assert.equal(fn,'partner_outreach_save_draft');
    assert.match(args.p_body_html,/site/);
    assert.match(args.p_body_html,/application/);
    assert.doesNotMatch(args.p_body_html,/localhost|127\.0\.0|contact@/);
    return {data:{status:'pending_approval',email_id:'e'}};
  }};
  const current=async()=>x;
  const args={db, current, version:r.version, clock:()=>now};
  assert.equal((await saveDraft(args)).state,'pending_approval');
  assert.deepEqual(calls,['partner_outreach_reserve','partner_outreach_save_draft']);
  calls.length=0;
  let count=0;
  assert.equal((await saveDraft({...args,current:async()=>++count===1?x:{...x,suppressed:true}})).state,'blocked');
  assert.deepEqual(calls,['partner_outreach_reserve','partner_outreach_finish']);
  const uncertain=await saveDraft({...args,db:{async rpc(){throw new Error('timeout')}}});
  assert.equal(uncertain.state,'unknown');
  assert.equal((await saveDraft({...args,version:'stale'})).state,'blocked');
});
test('from input to hosted proposal, withdrawal or evidence change closes every asset',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'purama-host-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const x=make(), running=await preview(dir,async()=>x,()=>Date.parse(now));
  t.after(()=>running.close());
  const get=path=>fetch(running.url+path);
  assert.match(await (await get('')).text(), /Estimation/);
  assert.match(await (await get('site/index.html')).text(), /Atelier du Lison/);
  assert.equal((await get('app/manifest.webmanifest')).status,200);
  x.suppressed=true;
  assert.equal((await get('site/main.js')).status,404);
  x.suppressed=false;
  x.commerce.catalog.monthlyNet+=2;
  assert.equal((await get('app/index.html')).status,404);
});
test('grant must match owner, organization and CRM recipient; malformed checks fail closed',()=>{
  for (const change of [x=>x.grant.owner='other',x=>x.grant.prospectId='not-this-one',
    x=>x.grant.beneficiaryId='FR:siren:000000000',x=>x.prospect.email='other@example.org',
    x=>x.prospect.email='bad@contact@example.org', x=>x.grant.until='2026-02-31T12:00:00Z']) {
    const x=make(); change(x);assert.equal(prepare(x,now).state,'blocked',String(change));
  }
});
test('a verified private hosting receipt binds one revocable link to both products; reject substitutions',async()=>{
  const x=make(), r=prepare(x,now);
  const proof={origin:'https://demo.example.org',owner:r.owner,version:r.version,
    url:'https://demo.example.org/p/'+'z'.repeat(43)+'/',expiresAt:r.expiresAt,revocable:true,verifiedAt:now};
  const calls=[];
  const db={async rpc(fn,args){
    calls.push(fn);
    if(fn==='partner_outreach_reserve')return {data:{claimed:true,status:'preparing',action_id:'a',config:{require_approval_outreach:true},prospect:x.prospect}};
    assert.match(args.p_body_html,/href="https:\/\/demo.example.org\/p\//);
    assert.match(args.p_body_html,/mentions/);
    return {data:{status:'pending_approval',email_id:'e'}};
  }};
  const args={db, current:async()=>x, version:r.version,clock:()=>now,previewOrigin:proof.origin,hostingReceipt:async()=>proof};
  for(const delta of [{version:'other'},{url:'http://127.0.0.1:8000/'},{url:proof.url+'?contact=test'},
    {verifiedAt:'2026-12-14T11:00:00Z'},{expiresAt:now},{owner:'other'},{revocable:false}]){
    assert.equal((await saveDraft({...args,hostingReceipt:async()=>({...proof,...delta})})).state,'blocked');
  }
  assert.equal(calls.length,0);
  assert.equal((await saveDraft(args)).state,'pending_approval');
});
