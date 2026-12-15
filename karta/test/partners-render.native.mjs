import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderProject } from '../scripts/partners/render.mjs';

const client = {name:'Atelier du Lison', city:'Frasne', kind:'entreprise', sector:'atelier', products:['site','app'], observation:'Demande de devis par téléphone'};

for (const sector of ['atelier','association','boutique','services']) {
  test('render ' + sector + ' deterministically, without outside resources', () => {
    const input = {...client, sector, kind: sector === 'association' ? 'association' : 'entreprise'};
    const files = renderProject(input);
    assert.deepEqual(files, renderProject(input));
    for (const product of input.products) {
      const page = files[product+'/index.html'];
      assert.match(page, /<html lang="fr/);
      assert.match(page, /Atelier du Lison/);
      assert.match(page, /Frasne/);
      assert.match(page, /<main/);
      assert.match(page, /<form/);
      assert.match(page, /role="status"/);
      assert.doesNotMatch(page, /(?:src|href)="(?:https?:|\/)| on\w+=|<script(?! src)/);
      for (const [,path] of page.matchAll(/(?:src|href)="([^"#?]+)"/g)) {
        const url = new URL(path, 'https://t.invalid/id/'+product+'/index.html');
        assert.ok(files[url.pathname.slice(4)], path);
      }
    }
    for (const [key, value] of Object.entries(files)) {
      assert.equal(typeof value,'string');
      if (key.endsWith('.js')) new vm.Script(value);
    }
    assert.ok(!files['app/sw.js'], 'private preview must not persist offline');
    assert.doesNotMatch(files['app/main.js'],/serviceWorker/);
  });
}

test('standalone site and app contain only their own assets', () => {
  for (const p of client.products) {
    const files = renderProject({...client,products:[p]});
    assert.ok(Object.keys(files).every(k => k.startsWith(p+'/')));
    assert.doesNotMatch(files[p+'/index.html'], /\.\.\//);
  }
});

test('labels are treated as text and cannot alter JavaScript or markup', () => {
  const x = '</title><script>window.injected=1</script><img src=x>';
  const clean = renderProject(client);
  const hostile = renderProject({...client,name:x,city:x,observation:x,theme:x,locale:x});
  for (const p of client.products) {
    assert.doesNotMatch(hostile[p+'/index.html'], /<script>|<img src=x/);
    assert.match(hostile[p+'/index.html'], /&lt;script&gt;/);
    assert.equal(hostile[p+'/main.js'],clean[p+'/main.js']);
    assert.equal(hostile[p+'/style.css'],clean[p+'/style.css']);
  }
  assert.equal(JSON.parse(hostile['app/manifest.webmanifest']).name.includes('<script>'),true);
});

test('empty scope, unknown product and sector are rejected', () => {
  for(const scope of [{products:[]},{products:['site','other']},{sector:'constructor'},{name:'  '}])
    assert.throws(() => renderProject({...client,...scope}));
});

test('explicit offline app ships a scoped manifest and local cache worker', () => {
  const files = renderProject({...client,offline:true});
  const manifest = JSON.parse(files['app/manifest.webmanifest']);
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.scope,'./');
  assert.equal(manifest.start_url,'./index.html');
  for (const icon of manifest.icons) assert.ok(files['app/'+icon.src.replace(/^\.\//,'')]);
  assert.match(files['app/main.js'], /serviceWorker/);
  assert.match(files['app/sw.js'], /caches\.open/);
  new vm.Script(files['app/sw.js']);
});
