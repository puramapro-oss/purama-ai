import test from 'node:test';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {resolveArt} from '../scripts/partners/art.mjs';
import {renderProject} from '../scripts/partners/render.mjs';

const profile = {
  designRef:'studio-v4', sector:'atelier', products:['site','app'],
  origin:'https://lison.example', approvalRef:'client-42',
};
const tokens = {ink:'#122741',accent:'#FCBE89',paper:'#FCFAED',type:'sans',radius:16};
const sha = text => createHash('sha256').update(text).digest('hex');
function record(data=tokens) {
  const json=JSON.stringify(data);
  return {source:'client',licenseRef:'mandat-38',origin:profile.origin,
    approvalRef:profile.approvalRef, products:['app','site'], sha256:sha(json),json};
}
const registry=entry=>new Map([[profile.designRef,entry]]);
const render=entry=>resolveArt(profile,registry(entry));

test('four local editions retain their existing icons, add distinct art and stay offline',()=>{
  const results=new Set();
  for(const sector of ['atelier','association','boutique','services']){
    const input={name:'Lison', sector,products:['site','app']};
    const art=resolveArt(input);
    assert.deepEqual(art,resolveArt(input));
    assert.equal(art.source,'local');
    assert.equal(art.icon, renderProject(input)['site/icon.svg']);
    assert.ok(art.artwork.startsWith('<svg'));
    assert.notEqual(art.artwork,art.icon);
    assert.doesNotMatch(art.artwork+art.css,/<script|href=|onload|url\(|@import|HorizonX/i);
    assert.match(art.css,/prefers-reduced-motion/);
    assert.match(art.css,/forced-colors/);
    assert.match(art.css,/:focus-visible/);
    assert.match(art.css,/max-width:/);
    assert.match(art.css,/min-height:44px/);
    results.add(art.artwork);
  }
  assert.equal(results.size,4);
});

test('both kinds of approved token exports are data, never wholesale HTML or CSS',()=>{
  for (const source of ['client','horizonx']){
    const item={...record(),source};
    const art=render(item);
    assert.equal(art.source,source);
    assert.equal(art.sha256,item.sha256);
    assert.match(art.css,/--ink:#122741/);
    assert.match(art.css,/--accent:#fcbe89/i);
    assert.match(art.css,/--paper:#fcfaed/i);
    assert.match(art.css,/16px/);
    assert.match(art.artwork,/#fcbe89/i);
    assert.match(art.icon,/#122741/);
    assert.doesNotMatch(art.css+art.artwork+art.icon,/client-42|mandat-38|studio-v4|lison\.example|horizonx/i);
  }
});

test('invalid or revoked references fail closed instead of silently publishing local artwork',()=>{
  const valid=record();
  for(const ref of ['',null,false,'missing',{},'__proto__']) {
    assert.throws(()=>resolveArt({...profile,designRef:ref},registry(valid)));
  }
  assert.throws(()=>resolveArt(profile));
  assert.throws(()=>resolveArt(profile,{get:()=>valid}));
  const map=registry(valid);
  resolveArt(profile,map);
  map.clear();
  assert.throws(()=>resolveArt(profile,map));
  for (const change of [{origin:'https://other.example'}, {approvalRef:'other'}, {products:['site']},
    {products:['site','site']},{licenseRef:null},{licenseRef:''},{source:'web'}, {source:'HorizonX'},
    {sha256:'0'.repeat(64)}, {json:valid.json+' '}, {javascript:'alert(0)'}]) {
    assert.throws(()=>render({...valid,...change}));
  }
});

test('reject HTML, remote font URLs, arbitrary CSS, extra tokens and invalid ranges even with a matching hash',()=>{
  for(const delta of [{accent:'red'}, {ink:'#000000; color:red'}, {ink:['#123456']},
    {paper:'#ffffff\n'}, {type:'url(https://assets.example)'},{radius:'0'}, {radius:33},
    {radius:-1},{radius:0.5}, {type:'<script>'}, {css:'html{}'}, {url:'https://example.test'},
    {ink:undefined}, {accent:null}]) {
    assert.throws(()=>render(record({...tokens,...delta})));
  }
  for(const json of ['{','null','"hello"','[]',' '.repeat(4097)+record().json,
    '{"__proto__":{},"ink":"#002200","accent":"#ffdd22","type":"sans","radius":2,"paper":"#ffffff"}']) {
    assert.throws(()=>render({...record(),json,sha256:sha(json)}));
  }
  assert.throws(()=>resolveArt({sector:'toString'}));
});

test('4.5:1 minimum applies to ink on white, accent and paper including boundary values',()=>{
  for(const delta of [{ink:'#777777',accent:'#ffffff',paper:'#ffffff'},{ink:'#ffaa00'},
    {accent:'#122742'}, {paper:'#122742'}]){
    assert.throws(()=>render(record({...tokens,...delta})),/contrast/);
  }
  const near=render(record({...tokens,ink:'#767676',accent:'#ffffff',paper:'#ffffff',type:'serif',radius:0}));
  assert.match(near.css,/Georgia/);
});

test('authorized synthetic export reaches both delivery outputs without leaking license metadata',async()=>{
  const {buildDelivery}=await import('../scripts/partners/delivery.mjs');
  const x={...profile,name:'Lison',city:'Frasne',kind:'entreprise',summary:'Atelier',
    location:'Rue des ateliers',hours:'Lundi',services:[{title:'Entretien',description:'Révision',path:'/atelier'}],
    links:{support:'/contact',privacy:'/prive',legal:'/legal'}};
  const item={...record(),source:'horizonx'};
  const files=buildDelivery(x,registry(item));
  for(const p of profile.products){
    assert.ok(files[p+'/index.html'].includes('content="'+tokens.ink+'"'));
    assert.ok(files[p+'/style.css'].includes(tokens.accent));
    assert.ok(files[p+'/art.svg'].includes(tokens.accent));
  }
  assert.equal(JSON.parse(files['app/manifest.webmanifest']).theme_color,tokens.ink);
  for(const id of [profile.designRef,item.licenseRef,item.sha256,profile.approvalRef])
    assert.ok(!Object.values(files).join('').includes(id));
  assert.throws(()=>buildDelivery(x,new Map()));
  assert.throws(()=>buildDelivery({...x,products:['site']},registry(item)));
});
