import test from 'node:test';
import assert from 'node:assert/strict';
import {delegatePayment} from '../scripts/partners/delegated.mjs';

function fixture(){
  const now='2026-12-15T12:00:00Z';
  const until='2026-12-15T12:15:00Z';
  const scope={owner:'owner1',org:'org1',merchant:'shop1',environment:'test'};
  const signal={orderId:'order1',paymentRef:'transaction1',mandateId:'mandate1'};
  const common={...scope,...signal,version:'a'.repeat(64),productHash:'b'.repeat(64),
    amount:1500,currency:'EUR',beneficiary:'supplier1',purpose:'delegated_purchase',until};
  const order={...common,state:'approved',subscriptionRef:'subscription1',checkoutRef:'checkout1'};
  const mandate={...common,state:'active',mode:'single_use',perOperation:1500,remaining:1500};
  const provider={...common,state:'authorized',authorizationRef:'authorization1',sca:'satisfied',
    revision:2,latestRevision:2,verifiedAt:now};
  const source={order,mandate,provider};
  let lock;
  const calls=[];
  const ports={
    scope,clock:()=>now,read:async()=>source,
    reserve:async a=>{
      if(lock) return lock.state==='reserved'?{...lock,state:'busy'}:lock;
      lock={...a,state:'reserved',reservation:'lock1',reservedAmount:a.amount};
      return lock;
    },
    submit:async a=>{
      calls.push(a);
      return {...a,state:'confirmed',receiptRef:'receipt1'};
    },
    commit:async a=>(lock={...a,state:'confirmed'}),
    hold:async a=>(lock={...a,state:'held'}),
  };
  return {ports,signal,source,calls};
}
test('only one submission under races and replay, with exact product order and amount',async()=>{
  const {ports,signal,calls}=fixture();
  const results=await Promise.all(Array.from({length:8},()=>delegatePayment(signal,ports)));
  assert.equal(results.filter(x=>x.state==='confirmed').length,1);
  assert.equal((await delegatePayment(signal,ports)).state,'replayed');
  assert.equal(calls.length,1);
  assert.equal(calls[0].productHash,'b'.repeat(64));
  assert.equal(calls[0].amount,1500);
  assert.equal(calls[0].beneficiary,'supplier1');
});
test('provider challenge stays with the owner, with no automated submission',async()=>{
  const {ports,signal,source,calls}=fixture();
  source.provider.state='requires_action';
  source.provider.sca='required';
  source.provider.actionRef='challenge1';
  assert.deepEqual(await delegatePayment(signal,ports),{state:'step_up',actionRef:'challenge1'});
  source.provider.actionRef='https://invalid.example';
  assert.equal((await delegatePayment(signal,ports)).state,'blocked');
  assert.equal(calls.length,0);
});
test('rejects forged flags, broken bindings, stale verification, reused grants and inadequate budgets',async()=>{
  const {ports,signal,calls,source}=fixture();
  assert.equal((await delegatePayment({...signal,approved:true},ports)).state,'blocked');
  for(const [entity,changes] of Object.entries({
    order:{amount:1501,currency:'USD',org:'wrong',paymentRef:'bad',subscriptionRef:'mandate1',checkoutRef:'mandate1',state:'cancelled'},
    mandate:{state:'revoked',beneficiary:'wrong',merchant:'wrong',mode:'recurring',purpose:'purama_subscription',remaining:1499,
      perOperation:1499,owner:'bad',version:'c'.repeat(64),until:'2026-12-15T11:00:00Z'},
    provider:{state:'expired',revision:1,environment:'live',purpose:'customer_checkout',amount:1499,
      sca:'bypass',authorizationRef:'mandate1',productHash:'c'.repeat(64),verifiedAt:'2026-12-15T11:00:00Z'},
  })){
    for(const [key,value] of Object.entries(changes)){
      const old=source[entity][key];
      source[entity][key]=value;
      assert.equal((await delegatePayment(signal,ports)).state,'blocked',entity+'.'+key);
      source[entity][key]=old;
    }
  }
  ports.clock=()=>source.order.until;
  assert.equal((await delegatePayment(signal,ports)).state,'blocked');
  assert.equal(calls.length,0);
});
test('revocation after reservation prevents submission; unknown result stays on hold and is never retried',async()=>{
  for(const fault of ['revoked','timeout','wrong_amount','lost_ack']) {
    const {ports,signal,source,calls}=fixture();
    const {reserve,submit}=ports;
    if(fault==='revoked') ports.reserve=async a=>{source.mandate.state='revoked';return reserve(a);};
    if(fault==='timeout') ports.submit=async a=>{await submit(a);throw Error('uncertain');};
    if(fault==='wrong_amount') ports.submit=async a=>({...await submit(a),amount:1});
    if(fault==='lost_ack') ports.commit=async()=>{throw Error('uncertain');};
    assert.equal((await delegatePayment(signal,ports)).state,'held');
    assert.equal((await delegatePayment(signal,ports)).state,'blocked');
    assert.equal(calls.length,fault==='revoked'?0:1);
  }
  const {ports,signal,calls}=fixture();
  ports.reserve=async a=>({...a,state:'reserved',reservation:'lock1',reservedAmount:2});
  assert.equal((await delegatePayment(signal,ports)).state,'unknown');
  assert.equal(calls.length,0);
});
