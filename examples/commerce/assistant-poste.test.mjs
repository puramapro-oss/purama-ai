import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkstationClient } from './assistant-poste.mjs';

const operationId = '00000000-0000-4000-8000-000000000001';
const key = 'iao_sk_' + operationId + '.' + 'A'.repeat(43);
const origin = 'https://example.invalid';
const model = 'demo-model';
const operationPath = '/v1/iao/consultations/' + operationId;
const limits = { maxSearches: 0, maxPages: 0, maxReviewers: 0, maxRounds: 1, concurrency: 1 };
const capability = {
  model, provider: 'demo', maxOutputTokens: 1024,
  reflections: ['standard'], speeds: ['standard'],
  profiles: [{ reflection: 'standard', speed: 'standard', research: limits }],
};

function catalog(changes = {}) {
  return { ok: true, catalog: {
    available: true, reason: 'ready', models: [capability],
    research: { search: false, scrape: false }, ...changes,
  } };
}

function operation(status, result = null) {
  return { ok: true, operation: { operationId, status, result, cancelRequested: false } };
}

const completedResult = {
  status: 'complete', reason: 'completed', answer: 'Consulter la procédure affichée.',
  plan: {
    model, reflection: 'standard', speed: 'standard', maxOutputTokens: 1024,
    timeoutMs: 30000, research: limits,
  },
  sources: [], citedSourceIds: [], disagreements: [], uncertainties: [],
  verificationStatus: 'unverified',
};

function json(data, status = 200) {
  return Response.json(data, { status });
}

function error(status, code) {
  return json({ ok: false, code, error: 'Message générique.' }, status);
}

function setup(...responses) {
  const calls = [];
  const client = createWorkstationClient({
    origin, key, model,
    fetchImpl: async (url, init) => {
      const req = new Request(url, init);
      calls.push({ url: req.url, method: req.method, headers: req.headers, redirect: req.redirect, body: await req.text() });
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error('Unexpected outbound call');
      return response;
    },
  });
  return { client, calls };
}

function routes(calls) {
  return calls.map(call => [call.method, new URL(call.url).pathname]);
}

for (const procedure of ['caisse', 'drive']) {
  test(procedure + ' sends a fixed procedure and only uses the configured server credential', async () => {
    const { client, calls } = setup(json(catalog()), json(operation('running'), 202));
    const receipt = await client.start(operationId, procedure);
    assert.equal(receipt.state, 'running');
    assert.equal(receipt.operationId, operationId);
    assert.deepEqual(routes(calls), [['GET', '/v1/iao/models'], ['POST', '/v1/iao/consultations']]);
    for (const call of calls) {
      assert.equal(new URL(call.url).origin, origin);
      assert.equal(call.headers.get('authorization'), 'Bearer ' + key);
      assert.ok(!call.body.includes(key) && !call.url.includes(key));
    }
    const body = JSON.parse(calls[1].body);
    assert.deepEqual(Object.keys(body).sort(), ['operationId', 'preferences', 'question']);
    assert.equal(body.operationId, operationId);
    assert.deepEqual(body.preferences, { model, speed: 'standard', reflection: 'standard' });
    assert.ok(typeof body.question === 'string' && body.question.trim().length > 0);
    assert.ok(!JSON.stringify(receipt).includes(key));
  });
}

test('free text and an unsafe operation path are rejected before transport', async () => {
  const { client, calls } = setup();
  await assert.rejects(async () => client.start(operationId, 'Client Martin a payé 120 €'));
  await assert.rejects(async () => client.read('../models'));
  assert.equal(calls.length, 0);
});

test('unavailable catalog or missing allowed profile does not submit a consultation', async () => {
  const profiles = [
    { reflection: 'standard', speed: 'fast', research: limits },
    { reflection: 'deep', speed: 'standard', research: limits },
  ];
  for (const changes of [
    { available: false, reason: 'paused', models: [] },
    { models: [{ ...capability, model: 'other-model' }] },
    { models: [{ ...capability, reflections: ['standard', 'deep'], speeds: ['standard', 'fast'], profiles }] },
  ]) {
    const { client, calls } = setup(json(catalog(changes)));
    assert.equal((await client.start(operationId, 'caisse')).state, 'unavailable');
    assert.deepEqual(routes(calls), [['GET', '/v1/iao/models']]);
  }
});

test('a lost POST response is reconciled once and the operation returns its original answer', async () => {
  const { client, calls } = setup(json(catalog()), new TypeError('Offline'),
    json(operation('complete', completedResult)));
  const receipt = await client.start(operationId, 'drive');
  assert.equal(receipt.state, 'complete');
  assert.equal(receipt.answer, completedResult.answer);
  assert.deepEqual(routes(calls), [
    ['GET', '/v1/iao/models'], ['POST', '/v1/iao/consultations'], ['GET', operationPath],
  ]);
});

test('a missing receipt after an ambiguous write never triggers a second POST', async () => {
  const { client, calls } = setup(json(catalog()), error(504, 'IAO_API_TIMEOUT'),
    error(404, 'IAO_API_NOT_FOUND'));
  assert.equal((await client.start(operationId, 'caisse')).state, 'unknown');
  assert.deepEqual(routes(calls), [
    ['GET', '/v1/iao/models'], ['POST', '/v1/iao/consultations'], ['GET', operationPath],
  ]);
});

test('a plain status lookup distinguishes a missing operation from an ambiguous write', async () => {
  const { client, calls } = setup(error(404, 'IAO_API_NOT_FOUND'));
  assert.equal((await client.read(operationId)).state, 'not_found');
  assert.deepEqual(routes(calls), [['GET', operationPath]]);
});

test('conflict exposes no other operation and sends no follow-up request', async () => {
  const { client, calls } = setup(json(catalog()), error(409, 'IAO_CONFLICT'));
  assert.equal((await client.start(operationId, 'drive')).state, 'conflict');
  assert.deepEqual(routes(calls), [['GET', '/v1/iao/models'], ['POST', '/v1/iao/consultations']]);
});

test('revocation and a missing scope stop the operation', async () => {
  for (const [status, code] of [[401, 'IAO_API_UNAUTHORIZED'], [403, 'IAO_API_FORBIDDEN']]) {
    const { client, calls } = setup(error(status, code));
    assert.equal((await client.read(operationId)).state, 'denied');
    assert.deepEqual(routes(calls), [['GET', operationPath]]);
  }
});

test('cancellation sends an empty body and reports a pending acknowledgement', async () => {
  const { client, calls } = setup(json({
    ok: true, operation: { operationId, status: 'running', cancelRequested: true },
  }, 202));
  const receipt = await client.cancel(operationId);
  assert.equal(receipt.state, 'running');
  assert.equal(receipt.cancelRequested, true);
  assert.deepEqual(routes(calls), [['POST', operationPath + '/cancel']]);
  assert.equal(calls[0].body, '');
});

test('an ambiguous cancellation reads the existing receipt without repeating the cancellation', async () => {
  const { client, calls } = setup(new TypeError('Offline'), json(operation('cancelled')));
  assert.equal((await client.cancel(operationId)).state, 'cancelled');
  assert.deepEqual(routes(calls), [['POST', operationPath + '/cancel'], ['GET', operationPath]]);
});

test('a finished operation preserves its status when cancellation is too late', async () => {
  const { client, calls } = setup(json({
    ok: true, operation: { operationId, status: 'complete', cancelRequested: false },
  }));
  const receipt = await client.cancel(operationId);
  assert.equal(receipt.state, 'complete');
  assert.equal(receipt.cancelRequested, false);
  assert.ok(!receipt.answer);
  assert.deepEqual(routes(calls), [['POST', operationPath + '/cancel']]);
});

test('a rate limit never retries, whether it occurs before or during creation', async () => {
  const limited = () => error(429, 'IAO_API_RATE_LIMIT');
  for (const responses of [[limited()], [json(catalog()), limited()]]) {
    const { client, calls } = setup(...responses);
    assert.equal((await client.start(operationId, 'caisse')).state, 'limited');
    assert.equal(calls.length, responses.length);
    assert.equal(calls.filter(call => call.method === 'POST').length, responses.length - 1);
  }
});

test('a partial result retains its qualification and answer', async () => {
  const partial = { ...completedResult, status: 'partial', reason: 'some_calls_unavailable' };
  const { client } = setup(json(operation('partial', partial)));
  const receipt = await client.read(operationId);
  assert.equal(receipt.state, 'partial');
  assert.equal(receipt.answer, partial.answer);
  assert.equal(receipt.verificationStatus, 'unverified');
});

test('configuration rejects cleartext, credentials in URLs, and query strings', () => {
  for (const candidate of ['http://example.invalid', 'https://user:pass@example.invalid',
    'https://example.invalid/?tenant=someone']) {
    assert.throws(() => createWorkstationClient({ origin: candidate, key, model }));
  }
});

test('a foreign receipt cannot disclose its answer or replace the requested UUID', async () => {
  const foreign = operation('complete', completedResult);
  foreign.operation.operationId = '00000000-0000-4000-8000-000000000002';
  const { client, calls } = setup(json(foreign));
  const receipt = await client.read(operationId);
  assert.equal(receipt.operationId, operationId);
  assert.equal(receipt.state, 'unavailable');
  assert.ok(!receipt.answer);
  assert.deepEqual(routes(calls), [['GET', operationPath]]);
});

test('a redirect from the upstream never forwards the project key to a second origin', async () => {
  const { client, calls } = setup(Response.redirect('https://other.invalid/', 307));
  const receipt = await client.start(operationId, 'drive');
  assert.equal(receipt.state, 'unavailable');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].redirect, 'error');
  assert.equal(new URL(calls[0].url).origin, origin);
});

test('cancellation reconciliation cannot disclose a completed answer', async () => {
  const { client, calls } = setup(new TypeError('Offline'), json(operation('complete', completedResult)));
  const receipt = await client.cancel(operationId);
  assert.equal(receipt.state, 'complete');
  assert.equal(receipt.cancelRequested, false);
  assert.ok(!receipt.answer);
  assert.deepEqual(routes(calls), [['POST', operationPath + '/cancel'], ['GET', operationPath]]);
});
