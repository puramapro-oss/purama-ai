import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSirene, serveSirene } from '../../supabase/functions/insee-verify-siret/sirene.ts';

const id = '12345678901234'; // Synthetic, never sent over the network.
function fixture() {
  return { etablissement: {
    siret: id, siren: id.slice(0, 9), statutDiffusionEtablissement: 'O',
    uniteLegale: {
      statutDiffusionUniteLegale: 'O', etatAdministratifUniteLegale: 'A',
      denominationUniteLegale: 'Atelier fictif', categorieJuridiqueUniteLegale: '5499',
      nomUniteLegale: 'PERSONNE', prenomUsuelUniteLegale: 'PRIVÉ',
    },
    adresseEtablissement: { numeroVoieEtablissement: '2', typeVoieEtablissement: 'RUE',
      libelleVoieEtablissement: 'DU TEST', codePostalEtablissement: '00000', libelleCommuneEtablissement: 'FICTIVE' },
    periodesEtablissement: [
      { dateDebut: '2019-01-01', dateFin: '2019-12-31', etatAdministratifEtablissement: 'F' },
      { dateDebut: '2020-01-01', dateFin: null, etatAdministratifEtablissement: 'A', activitePrincipaleEtablissement: '47.99A' },
    ],
  } };
}

test('current period, both diffusion statuses, previous tax form contract', () => {
  const f = fixture();
  const r = parseSirene(f, id);
  assert.equal(r.status, 'active');
  assert.ok(r.valid && r.active && r.registryEligible);
  assert.equal(r.etablissement.etatAdministratifEtablissement, 'A');
  assert.equal(r.etablissement.activitePrincipaleEtablissement, '47.99A');
  assert.equal(r.etablissement.adresse.voie, 'RUE DU TEST');
  assert.equal(r.etablissement.denominationUniteLegale, 'Atelier fictif');
  assert.deepEqual(r.diffusion, { etablissement: 'O', uniteLegale: 'O' });
  assert.doesNotMatch(JSON.stringify(r), /PERSONNE|PRIVÉ/);
  f.etablissement.periodesEtablissement.reverse();
  assert.deepEqual(parseSirene(f, id), r);
});

test('verified closed is distinct from unavailable or malformed', () => {
  const f = fixture();
  f.etablissement.periodesEtablissement[1].etatAdministratifEtablissement = 'F';
  f.etablissement.uniteLegale.etatAdministratifUniteLegale = 'C';
  const r = parseSirene(f, id);
  assert.equal(r.status, 'closed');
  assert.ok(r.valid && !r.active && !r.registryEligible);
  assert.equal(r.etablissement.etatAdministratifEtablissement, 'F');
});

for (const [label, change] of Object.entries({
  'partial establishment': e => e.statutDiffusionEtablissement = 'P',
  'partial unit': e => e.uniteLegale.statutDiffusionUniteLegale = 'P',
  'undisclosed': e => e.statutDiffusionEtablissement = 'N',
  'missing establishment diffusion': e => delete e.statutDiffusionEtablissement,
  'missing unit diffusion': e => delete e.uniteLegale.statutDiffusionUniteLegale,
  'unrecognized status': e => e.uniteLegale.statutDiffusionUniteLegale = 'X',
  'different SIRET': e => e.siret = id.slice(0, -1) + '5',
  'different SIREN': e => e.siren = '000000000',
  'missing period': e => e.periodesEtablissement = [],
  'ambiguous current period': e => e.periodesEtablissement[0].dateFin = null,
  'outdated': e => e.periodesEtablissement.pop(),
  'period not explicit': e => delete e.periodesEtablissement[1].dateFin,
  'future period': e => e.periodesEtablissement[1].dateDebut = '2999-12-31',
  'invalid date': e => e.periodesEtablissement[1].dateDebut = '2021-02-29',
  'unknown state': e => e.periodesEtablissement[1].etatAdministratifEtablissement = 'X',
  'ceased legal unit with active office': e => e.uniteLegale.etatAdministratifUniteLegale = 'C',
  'missing legal status': e => delete e.uniteLegale.etatAdministratifUniteLegale,
  'contradictory status': e => e.etatAdministratifEtablissement = 'F',
  'malformed history': e => e.periodesEtablissement.push(null),
})) {
  test('no disclosure or approval for ' + label, () => {
    const f = fixture();
    change(f.etablissement);
    const r = parseSirene(f, id);
    assert.ok(!r.valid && !r.active && r.registryEligible === false);
    assert.ok(['restricted', 'unknown'].includes(r.status));
    assert.ok(!r.etablissement);
    assert.doesNotMatch(JSON.stringify(r), /Atelier|PERSONNE|PRIVÉ|DU TEST/);
  });
}

test('personal address and fallback names are never supplied for sole traders', () => {
  const f = fixture();
  f.etablissement.uniteLegale.categorieJuridiqueUniteLegale = '1000';
  delete f.etablissement.uniteLegale.denominationUniteLegale;
  const r = parseSirene(f, id);
  assert.equal(r.registryEligible, false);
  assert.doesNotMatch(JSON.stringify(r), /FICTIVE|PERSONNE|PRIVÉ|DU TEST/);
});

const req = (body = JSON.stringify({ siret: id }), method = 'POST') =>
  new Request('https://edge.invalid/', { method, body: method === 'POST' ? body : undefined });
test('only POST with valid ID and a server key can query the registry', async () => {
  let calls = 0;
  for (const [request, key, status] of [
    [req('', 'GET'), 'test', 405], [req('', 'OPTIONS'), 'test', 204], [req('bad-json'), 'test', 400],
    [req('null'), 'test', 400], [req('{"siret":"1234"}'), 'test', 400], [req(), undefined, 503],
  ]) {
    const response = await serveSirene(request, key, () => { calls++; throw Error('unexpected'); });
    assert.equal(response.status, status);
    if (status !== 204) assert.equal((await response.json()).registryEligible, false);
  }
  assert.equal(calls, 0);
});

test('official endpoint, credential isolation, no caching or redirects', async () => {
  let calls = 0;
  const response = await serveSirene(req(), 'TEST-KEY', async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.insee.fr/api-sirene/3.11/siret/' + id);
    assert.equal(new Headers(init.headers).get('X-INSEE-Api-Key-Integration'), 'TEST-KEY');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json(fixture());
  });
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const r = await response.json();
  assert.equal(r.registryEligible, true);
  assert.doesNotMatch(JSON.stringify(r), /TEST-KEY/);
});

test('upstream failures and malformed responses stay closed, without exposing errors or secrets', async () => {
  for (const [send, status] of [
    [async () => Response.json({}, {status:404}), 'not_found'],
    [async () => new Response('hidden', {status:429}), 'unavailable'],
    [async () => new Response('hidden', {status:500}), 'unavailable'],
    [async () => new Response('hidden'), 'unavailable'],
    [async () => Response.json({}), 'unknown'],
    [async () => Response.json({ ...fixture(), header:{statut:403} }), 'unknown'],
    [async () => { throw Error('hidden'); }, 'unavailable'],
  ]) {
    const r = await (await serveSirene(req(), 'TEST-KEY', send)).json();
    assert.equal(r.status, status);
    assert.equal(r.registryEligible, false);
    assert.doesNotMatch(JSON.stringify(r), /hidden|TEST-KEY/);
  }
});
