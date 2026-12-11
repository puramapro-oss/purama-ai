import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLmStudioTransport } from '../src/claude/lmstudio.ts';

const model = 'fixture-model';
const origin = 'http://127.0.0.1:1234';
const target = `${origin}/v1/messages`;

function withTransport(run) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return Response.json({ ok: true });
  };
  return Promise.resolve().then(() => run(createLmStudioTransport({ model }), requests))
    .finally(() => { globalThis.fetch = original; });
}

for (const [name, body] of [
  ['different model', JSON.stringify({ model: 'unqualified', messages: [] })],
  ['missing model', JSON.stringify({ messages: [] })],
  ['null model', JSON.stringify({ model: null })],
  ['array model', JSON.stringify({ model: [model] })],
  ['malformed JSON', '{'],
  ['array payload', JSON.stringify([{ model }])],
  ['null payload', 'null'],
  ['missing body', undefined],
  ['non-string body', new Uint8Array(Buffer.from(JSON.stringify({ model })))],
]) {
  test(`rejects ${name} before network`, () => withTransport(async (transport, requests) => {
    await assert.rejects(transport.clientOptions.fetch(target, { method: 'POST', body }));
    assert.equal(requests.length, 0);
  }));
}

test('normalizes duplicate model fields before transport', () => withTransport(async (transport, requests) => {
  const body = `{"model":"unqualified","model":"${model}","messages":[]}`;
  await transport.clientOptions.fetch(target, { method: 'POST', body });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.body, JSON.stringify({ model, messages: [] }));
}));

test('accepts pinned model and preserves content and local credentials', () => withTransport(async (transport, requests) => {
  const body = JSON.stringify({ model, max_tokens: 256, messages: [{ role: 'user', content: 'Bonjour été' }] });
  const response = await transport.clientOptions.fetch(target, { method: 'POST', body, headers: { authorization: 'fixture-not-local', cookie: 'fixture-secret' } });
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(requests.length, 1);
  const { url, init } = requests[0];
  assert.equal(url, target);
  assert.equal(init.body, body);
  assert.equal(init.headers.get('authorization'), null);
  assert.equal(init.headers.get('cookie'), null);
  assert.equal(init.headers.get('x-api-key'), 'lm-studio-local');
  assert.equal(init.redirect, 'error');
}));
