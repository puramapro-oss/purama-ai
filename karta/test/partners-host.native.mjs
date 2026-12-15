import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { hostPreview } from '../scripts/partners/host.mjs';
import { renderProject } from '../scripts/partners/render.mjs';

const now = Date.parse('2026-12-15T10:00:00Z');
const options = () => ({
  files: {'index.html':'<p>é</p>'}, expiresAt:new Date(now + 60000).toISOString(),
  canRead:async () => true, clock:() => now, maxBytes:1024 * 1024,
});
async function open(t, extra = {}) {
  const x = await hostPreview({...options(), ...extra});
  t.after(() => x.close());
  return x;
}

test('loopback preview serves the generated pair, exact bytes and CSP, without a shared token', async t => {
  const files = renderProject({name:'Atelier du Lison', city:'Frasne', sector:'atelier', kind:'entreprise',
    products:['site','app'], observation:'Demande de devis'});
  files['index.html'] = '<a href="./site/index.html">Site</a>';
  const host = await open(t, {files});
  assert.match(host.url, /^http:\/\/127\.0\.0\.1:\d+\/[a-zA-Z0-9_-]{43}\/$/);
  const second = await open(t);
  assert.notEqual(new URL(second.url).pathname, new URL(host.url).pathname);
  for (const [path, data] of Object.entries(files)) {
    const reply = await fetch(new URL(path, host.url));
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('cache-control'), /no-store/);
    assert.match(reply.headers.get('x-robots-tag'), /noindex/);
    assert.match(reply.headers.get('content-security-policy'), /script-src 'self';/);
    assert.equal(reply.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(await reply.text(), data);
  }
  files['index.html'] = 'mutated';
  assert.match(await (await fetch(host.url)).text(), /Site/);
  delete files['index.html'];
  const fallback = await open(t, {files});
  assert.match(fallback.url,/\/site\/index.html$/);
  assert.match(await (await fetch(fallback.url)).text(), /Atelier du Lison/);
});

test('wrong host, absent token, private resources, non-GET and query strings cannot fetch bytes', async t => {
  const {url} = await open(t);
  for (const path of ['/', '/index.html','?token=test','site/', 'x.html','%69ndex.html']) {
    const response = await fetch(new URL(path, url));
    assert.equal(response.status, 404);
    assert.equal(await response.text(), '');
  }
  assert.equal((await fetch(url, {method:'POST'})).status,404);
  const status = await new Promise((resolve,reject) => {
    get(url, {headers:{Host:'untrusted.example'}}, r => {r.resume(); resolve(r.statusCode);}).on('error',reject);
  });
  assert.equal(status,404);
});

test('every access rechecks authority and expiry, including while permission resolves', async t => {
  let gate = async () => true;
  let time = now;
  const host = await open(t, {canRead:() => gate(),clock:() => time});
  assert.equal((await fetch(host.url)).status,200);
  for (gate of [async () => false, async () => 'yes', async () => { throw Error('private'); },
    async () => {time += 60000;return true;}]) {
    const response = await fetch(host.url);
    assert.equal(response.status,404);
    assert.equal(await response.text(),'');
  }
  const revoked = await open(t, {canRead:async () => {revoked.revoke();return true;}});
  assert.equal((await fetch(revoked.url)).status,404);
  const fresh = await open(t);
  fresh.revoke();
  assert.equal((await fetch(fresh.url)).status,404);
  await fresh.close();
  await fresh.close();
});

test('UTF-8 body traffic is atomically metered under concurrent access', async t => {
  const {url} = await open(t, {maxBytes:9});
  assert.equal((await fetch(url,{method:'HEAD'})).status,200);
  const responses = await Promise.all([fetch(url),fetch(url)]);
  assert.deepEqual(responses.map(r => r.status).sort(),[200,429]);
  assert.equal((await fetch(url)).status,429);
});

test('invalid input fails before opening a listener', async () => {
  for (const change of [{files:{}},{files:{'../index.html':'x'}},{files:{'index.html':'x','app/sw.js':'offline'}},
    {files:{'index.html':'x','secret.json':'private'}},{canRead:null},{maxBytes:-1},
    {expiresAt:'2026-02-31T12:00:00Z'},{expiresAt:new Date(now).toISOString()},{clock:()=>NaN}]) {
    await assert.rejects(() => hostPreview({...options(),...change}));
  }
});
