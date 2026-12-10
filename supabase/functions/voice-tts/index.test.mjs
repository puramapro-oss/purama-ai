import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

// Runs the actual Edge handler with an isolated fake auth + transport.
// Does not contact Supabase or a paid provider.
const source = stripTypeScriptTypes(readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  .replace(/^import \{ createClient \} from .*;$/m, ''));
function harness({ keys = {}, upstream = () => new Response(new Uint8Array([1, 2, 3]), {headers: {'Content-Type': 'audio/mpeg'}}), authenticated = true } = {}) {
  const calls = [];
  const logs = [];
  let handler;
  const env = { ELEVENLABS_API_KEY: 'test-eleven', OPENAI_API_KEY: 'test-openai', ...keys };
  vm.runInNewContext(source, {
    Deno: { env: { get: k => env[k] }, serve: fn => { handler = fn; } },
    createClient: () => ({ auth: { getUser: async () => ({data: {user: authenticated ? {id: 'test'} : null}}) } }),
    Request, Response, AbortSignal, console: {error: (...args) => logs.push(args)},
    fetch: async (url, opts) => { calls.push({url, opts, body: JSON.parse(opts.body)}); return upstream(); },
  });
  const invoke = (body, authorization = 'Bearer test-token') => handler(new Request('https://test.invalid/voice', {
    method: 'POST', headers: {'Content-Type': 'application/json', ...(authorization ? {Authorization: authorization} : {})},
    body: JSON.stringify(body),
  }));
  return { invoke, calls, logs };
}

test('ElevenLabs receives the requested supported speech speed', async () => {
  const h = harness();
  assert.equal((await h.invoke({text:'Bonjour', provider:'elevenlabs', speed:0.85})).status, 200);
  assert.equal(h.calls[0].body.voice_settings.speed, 0.85);
});
test('ElevenLabs speed stays within the documented 0.7–1.2 range', async () => {
  const h = harness();
  await h.invoke({text:'Bonjour', provider:'elevenlabs', speed:2});
  assert.equal(h.calls[0].body.voice_settings.speed, 1.2);
});
test('missing explicit provider does not silently substitute another voice', async () => {
  const h = harness({keys:{ELEVENLABS_API_KEY:''}});
  assert.equal((await h.invoke({text:'Bonjour', provider:'elevenlabs'})).status, 503);
  assert.equal(h.calls.length, 0);
});
test('invalid providers, text types, voice paths and speed types fail before billing', async () => {
  const h = harness();
  for (const body of [null, [], {text:4}, {text:'test',provider:'unknown'}, {text:'test',provider:'elevenlabs',voice:'../voices'}, {text:'test',speed:'fast'}]) {
    assert.equal((await h.invoke(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(h.calls.length, 0);
});
test('long narration is rejected instead of silently truncated', async () => {
  const h = harness();
  assert.equal((await h.invoke({text:'x'.repeat(4001)})).status, 413);
  assert.equal(h.calls.length, 0);
});
test('provider errors are not returned or logged verbatim', async () => {
  const h = harness({upstream:()=>new Response('private-provider-detail',{status:429})});
  const r = await h.invoke({text:'test',provider:'elevenlabs'});
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /private-provider-detail/);
  assert.doesNotMatch(JSON.stringify(h.logs), /private-provider-detail/);
});
test('successful audio is private, transport is bounded and OpenAI speed is preserved', async () => {
  const h = harness();
  const r = await h.invoke({text:'test',provider:'openai',speed:0.9});
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.equal(h.calls[0].body.speed, 0.9);
  assert.equal(h.calls[0].body.response_format, 'mp3');
  assert.ok(h.calls[0].opts.signal instanceof AbortSignal);
  assert.equal(r.headers.get('X-Purama-TTS-Provider'), 'openai');
});
test('unauthenticated requests cannot invoke providers', async () => {
  const h = harness({authenticated:false});
  assert.equal((await h.invoke({text:'test'})).status, 401);
  assert.equal(h.calls.length, 0);
});
test('non-audio successful response is rejected', async () => {
  const h = harness({upstream:()=>new Response('{"error":"not audio"}',{headers:{'Content-Type':'application/json'}})});
  assert.equal((await h.invoke({text:'test'})).status, 502);
});
