import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample} from '../scripts/partners/example.mjs';
import {discover,packageForPartner} from '../scripts/partners/connect.mjs';

const now='2026-12-15T12:00:00Z';
test('only explicit reservation calls discovery once; returns ids, not scraped personal data',async()=>{
  const {owner,prospect}=sample(now);
  const grant={owner,query:'ateliers',reservation:'admission1',country:'FR'};
  let calls=0;
  const invoke=async(fn,{body})=>{
    calls++;assert.equal(fn,'partner-find-prospects');assert.deepEqual(body,{query:grant.query});
    return {data:{inserted:1,skipped:0,prospects:[{...prospect,status:'identified'}]}};
  };
  const args={owner,query:grant.query,functions:{invoke},reserve:async()=>null};
  assert.equal((await discover(args)).state,'blocked');assert.equal(calls,0);
  args.reserve=async()=>grant;
  assert.deepEqual((await discover(args)).ids,[prospect.id]);
  assert.equal(calls,1);
  args.functions.invoke=async()=>{calls++;throw Error('timeout');};
  assert.equal((await discover(args)).state,'unknown');assert.equal(calls,2);
});
test('existing CRM admission and trusted services can supply an exact candidate, without opening outreach',async()=>{
  const x=sample(now), row=x.prospect;
  const db={from(table){
    return {select(){return this},eq(){return this},async maybeSingle(){return {data:table==='partner_prospects'?row:null}}};
  }};
  const args={db,owner:x.owner,id:row.id,resolve:async()=>x,clock:()=>now};
  const item=await packageForPartner(args);
  assert.equal(item.state,'preview');
  const held=await packageForPartner({...args,resolve:async()=>({...x,grant:undefined})});
  assert.equal(held.state,'blocked');
  row.status='rejected';let resolved=0;
  assert.equal((await packageForPartner({...args,resolve:async()=>{resolved++;return x;}})).state,'blocked');
  assert.equal(resolved,0);
});
