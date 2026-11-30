import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startWorkstationDemo } from './hote-local.mjs';

const prefix = '/iao-poste/';
const endpoint = '/api/iao/workstation/rephrase';
const incident = (id, marker) => ({
  id, title: 'Exercice ' + marker,
  steps: ['Vérifiez ' + marker + '.', 'Relisez la consigne.', 'Validez avec un collègue.'],
  handoff: 'Demandez confirmation de ' + marker + '.',
});
const catalog = {
  schemaVersion: 1, mode: 'simulation', locale: 'fr',
  stations: [
    { id: 'caisse', label: 'Caisse', scenarios: [
      incident('prix-incoherent', 'étiquette-lilas'), incident('code-illisible', 'référence-indigo'),
    ] },
    { id: 'drive', label: 'Drive', scenarios: [
      incident('article-indisponible', 'rayon-safran'), incident('bac-incoherent', 'bac-ébène'),
    ] },
  ],
};
const fixtures = {
  'index.html': '<!doctype html><html lang="fr"><head><title>Exercices</title></head><body></body></html>',
  'poste.js': 'console.log("Exercice");',
  'poste.css': 'main { display: block; }',
  'procedures.v1.json': JSON.stringify(catalog),
};

let directory;
let server;
let origin;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'iao-workstation-fixture-'));
  await Promise.all(Object.entries(fixtures).map(([name, body]) => writeFile(join(directory, name), body)));
  server = await startWorkstationDemo(directory);
  const address = server.address();
  assert.ok(address && ['127.0.0.1', '::1'].includes(address.address));
  origin = 'http://' + (address.family === 'IPv6' ? '[::1]' : address.address) + ':' + address.port;
});

after(async () => {
  if (server) {
    const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

function post(data, requestOrigin = origin, type = 'application/json') {
  return fetch(origin + endpoint, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': type }, body: JSON.stringify(data),
  });
}

test('the browser receives the simulation capability and a same-origin content policy', async () => {
  const response = await fetch(origin + prefix);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(response.headers.get('content-security-policy'), /'self'/);
  const html = await response.text();
  assert.match(html, /<meta\b(?=[^>]*\bname=["']purama-workstation-rephrase["'])(?=[^>]*\bcontent=["']v1["'])[^>]*>/i);
  assert.doesNotMatch(html, /iao_sk_|IAO_API_KEY|authorization:\s*bearer/i);
});

test('static resources are available from the specified directory and unknown paths are closed', async () => {
  for (const filename of ['poste.js', 'poste.css', 'procedures.v1.json']) {
    const response = await fetch(origin + prefix + filename);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), fixtures[filename]);
  }
  const unknown = await fetch(origin + prefix + 'absent');
  assert.equal(unknown.status, 404);
});

test('each incident returns the content of its own fixture only', async () => {
  const markers = new Map([
    ['prix-incoherent', 'étiquette-lilas'], ['code-illisible', 'référence-indigo'],
    ['article-indisponible', 'rayon-safran'], ['bac-incoherent', 'bac-ébène'],
  ]);
  for (const [procedureId, marker] of markers) {
    const response = await post({ procedureId });
    assert.equal(response.status, 200);
    const receipt = await response.json();
    assert.deepEqual(Object.keys(receipt).sort(), ['answer', 'mode', 'procedureId', 'verificationStatus']);
    assert.equal(receipt.procedureId, procedureId);
    assert.equal(receipt.mode, 'simulation');
    assert.equal(receipt.verificationStatus, 'unverified');
    assert.ok(receipt.answer.includes(marker));
    for (const otherMarker of markers.values()) {
      if (otherMarker !== marker) assert.ok(!receipt.answer.includes(otherMarker));
    }
  }
});

test('an unknown ID, free-form field, foreign origin or unexpected media type never returns an answer', async () => {
  const requests = [
    [{ procedureId: 'outside-catalog' }],
    [{ procedureId: 'code-illisible', note: 'texte libre' }],
    [{ procedureId: 'prix-incoherent' }, 'https://foreign.invalid'],
    [{ procedureId: 'bac-incoherent' }, origin, 'text/plain'],
  ];
  for (const args of requests) {
    const response = await post(...args);
    assert.ok(response.status >= 400 && response.status < 500, 'expected a client error, got ' + response.status);
    assert.doesNotMatch(await response.text(), /étiquette-lilas|référence-indigo|rayon-safran|bac-ébène/);
  }
});
