import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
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

for (const runtime of ['lmstudio', 'colibri']) {
  test(`pins ${runtime} model over a real loopback HTTP connection`, async () => {
    const requests = [];
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      requests.push({ path: req.url, raw });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') {
        res.end(JSON.stringify(runtime === 'colibri'
          ? { object: 'list', data: [{ id: model, object: 'model', owned_by: 'colibri', capabilities: ['chat'] }] }
          : { models: [{ type: 'llm', format: 'gguf', loaded_instances: [{ id: model }] }] }));
      } else {
        res.end(JSON.stringify({ model: JSON.parse(raw).model }));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const baseURL = `http://127.0.0.1:${server.address().port}`;
      const transport = createLmStudioTransport({ model, runtime, baseURL });
      const signal = AbortSignal.timeout(3000);
      const body = `{"model":"unqualified","model":"${model}","messages":[]}`;
      const result = await transport.run(signal, false, () => transport.clientOptions.fetch(`${baseURL}/v1/messages`, {
        method: 'POST', signal, body, headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
      }));
      assert.deepEqual(await result.json(), { model });
      assert.deepEqual(requests.map(r => r.path), [runtime === 'colibri' ? '/v1/models' : '/api/v1/models', '/v1/messages']);
      assert.equal(requests[1].raw, JSON.stringify({ model, messages: [] }));
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
}
