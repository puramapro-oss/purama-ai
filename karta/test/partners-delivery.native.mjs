import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildDelivery } from '../scripts/partners/delivery.mjs';
import { renderProject } from '../scripts/partners/render.mjs';

function profile() {
  return {
    name:'Atelier du Lison', kind:'entreprise', sector:'atelier', city:'Frasne',
    products:['site','app'], locale:'fr', origin:'https://atelier.example.org', approvalRef:'owner-v1',
    summary:'Maintenance des vélos', location:'Accueil sur rendez-vous', hours:'Lundi au vendredi, 9 h à 18 h',
    services:[{title:'Révision',description:'Vérification complète',path:'/revision'},
      {title:'Réparation',description:'Montage des roues',path:'/reparation'}],
    links:{support:'/contact',booking:'/rendez-vous',members:'/espace',legal:'/mentions-legales',privacy:'/confidentialite'},
  };
}

test('authorized site and app contain only requested assets, shared branding and first-party service URLs', () => {
  for(const products of [['site'], ['app'], ['site','app']]) {
    const input = {...profile(),products};
    const files = buildDelivery(input);
    assert.deepEqual(files,buildDelivery(input));
    assert.ok(Object.keys(files).every(p=>products.includes(p.split('/')[0])));
    for(const product of products) {
      const html = files[product+'/index.html'];
      assert.equal(files[product+'/icon.svg'],renderProject(input)[product+'/icon.svg']);
      assert.match(html,/Révision/);
      assert.match(html,/Accueil sur rendez-vous/);
      assert.match(html,/9 h à 18 h/);
      assert.doesNotMatch(html,/Simulation|ficti|owner-v1|<form|<script(?! src)/i);
      for(const path of [...Object.values(input.links),...input.services.map(s=>s.path)]) {
        assert.ok(html.includes('href="'+input.origin+path+'"'));
      }
      for(const [,path] of html.matchAll(/(?:src|href)="(\.\.?\/[^"]+)"/g)) {
        const ref = new URL(path,input.origin+'/'+product+'/index.html').pathname.slice(1);
        assert.ok(files[ref],ref);
      }
    }
    if (products.includes('app')) {
      const manifest = JSON.parse(files['app/manifest.webmanifest']);
      assert.equal(manifest.name,input.name);
      assert.equal(manifest.start_url,'./index.html');
      assert.equal(manifest.scope,'./');
      assert.equal(manifest.display,'standalone');
    }
  }
});

test('filter handles accents, no results and clear without sending search terms anywhere', () => {
  const script = buildDelivery(profile())['app/main.js'];
  const cards = ['Révision complète','Montage des roues'].map(textContent=>({textContent}));
  const status = {};
  const elements = {search: {value:'',addEventListener(_,f){this.update=f;}}, count:status};
  vm.runInNewContext(script,{document:{getElementById:id=>elements[id],querySelectorAll:()=>cards}});
  for(const [term,hidden] of [['revision',[false,true]],['ROUES',[true,false]],['xyz',[true,true]],['',[false,false]]]){
    elements.search.value=term;
    elements.search.update();
    assert.deepEqual(cards.map(c=>c.hidden),hidden);
    assert.ok(status.textContent);
  }
});
test('neutralizes markup, omits absent actions, allows association services', () => {
  const input = profile();
  input.kind = input.sector = 'association';
  input.services[0].title = 'Aide <img src=x onerror=alert(1)> & activités';
  delete input.links.booking;
  delete input.links.members;
  const html = buildDelivery(input)['site/index.html'];
  assert.match(html,/Aide &lt;img/);
  assert.doesNotMatch(html,/<img src=x|\/rendez-vous|\/espace/);
});
test('deny unapproved output, private origin, ambiguous duplicate data and off-domain or token links', () => {
  const changes = [
    x=>delete x.approvalRef, x=>delete x.links.privacy, x=>delete x.links.legal, x=>delete x.links.support,
    x=>x.hours='', x=>x.location='', x=>x.services=[], x=>x.services.push(x.services[0]),
    x=>x.products=['site','site'], x=>x.products=['native'], x=>x.locale='de',
    x=>x.services[0].path='//other.example.org', x=>x.links.support='javascript:alert(1)',
    x=>x.links.legal='/a/../b', x=>x.links.members='/login?token=test',
    x=>x.links.privacy='/%2fsecret', x=>x.services[0].path='/private#abc',
    x=>x.origin='http://a.example.org', x=>x.origin='https://a.example.org/user',
    x=>x.origin='https://127.0.0.1', x=>x.origin='https://a.example.org@evil.org',
    x=>x.services[0].token='secret', x=>x.secret='secret', x=>x.links.external='/signup',
  ];
  for (const change of changes) {
    const input = profile();
    change(input);
    assert.throws(()=>buildDelivery(input),String(change));
  }
});
test('app provides saved services on this device and hides unavailable controls without JS',()=>{
  const files=buildDelivery(profile());
  assert.match(files['app/index.html'],/id="favorites" hidden/);
  assert.match(files['app/main.js'],/localStorage/);
  assert.doesNotMatch(files['site/index.html'],/id="favorites"/);
});
