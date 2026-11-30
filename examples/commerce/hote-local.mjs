import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createWorkstationClient } from './assistant-poste.mjs';

const expectedStations = new Map([
  ['prix-incoherent', 'caisse'], ['code-illisible', 'caisse'],
  ['article-indisponible', 'drive'], ['bac-incoherent', 'drive'],
]);
const resourceTypes = new Map([
  ['index.html', 'text/html'], ['poste.js', 'text/javascript'], ['poste.css', 'text/css'],
  ['procedures.v1.json', 'application/json'],
]);
const capability = '<meta name="purama-workstation-rephrase" content="v1">';
const destination = 'https://iao-simulation.invalid';
const model = 'modele-simule-local';
const research = { maxSearches: 0, maxPages: 0, maxReviewers: 0, maxRounds: 1, concurrency: 1 };

async function loadDemo(assetsDir) {
  const files = new Map(await Promise.all([...resourceTypes.keys()].map(async name =>
    [name, await readFile(join(assetsDir, name), 'utf8')])));
  const html = files.get('index.html');
  if (!html.includes('</head>') || html.includes('name="purama-workstation-rephrase"')) {
    throw new Error('Le guide ONE attendu doit être fourni.');
  }
  files.set('index.html', html.replace('</head>', capability + '\n</head>'));
  const catalogue = JSON.parse(files.get('procedures.v1.json'));
  if (catalogue.schemaVersion !== 1 || catalogue.mode !== 'simulation') throw new Error('Catalogue incompatible.');
  const procedures = new Map();
  const prompts = new Map();
  for (const station of catalogue.stations) {
    for (const source of station.scenarios) {
      if (expectedStations.get(source.id) !== station.id || !expectedStations.has(source.id) || procedures.has(source.id) || !Array.isArray(source.steps)
        || !source.steps.length || source.steps.length > 8) throw new Error('Exercice invalide.');
      const strings = [source.title, ...source.steps, source.handoff];
      if (!strings.every(value => typeof value === 'string' && value.trim())
        || strings.join(' ').length > 1400) throw new Error('Fiche de procédure invalide.');
      procedures.set(source.id, source);
      prompts.set(source.id, ['Reformule uniquement cette procédure fictive.', ...strings].join('\n'));
    }
  }
  if (procedures.size !== expectedStations.size) throw new Error('Quatre exercices sont requis.');
  return { files, procedures, prompts };
}

// In-process demo of the two public API routes used on a fresh consultation.
// No external fetch, real key, disk state or configurable network origin is involved.
function simulateApi(procedure, expectedQuestion, operationId) {
  const profile = { reflection: 'standard', speed: 'standard', research };
  const catalog = { available: true, reason: 'ready', research: { search: false, scrape: false },
    models: [{ model, provider: 'simulation', maxOutputTokens: 1024, reflections: ['standard'],
      speeds: ['standard'], profiles: [profile] }] };
  return async (url, init) => {
    if (url.origin !== destination) throw new Error('Origine fictive attendue.');
    if (url.pathname === '/v1/iao/models' && init.method === 'GET') {
      return Response.json({ ok: true, catalog });
    }
    if (url.pathname !== '/v1/iao/consultations' || init.method !== 'POST') return new Response(null, {status: 404});
    const input = JSON.parse(init.body);
    if (input.operationId !== operationId || input.question !== expectedQuestion
      || input.preferences?.model !== model) return new Response(null, {status: 409});
    const [first, ...next] = procedure.steps;
    const answer = ['En premier : ' + first, ...next.map(step => 'Ensuite : ' + step),
      'Si vous avez besoin du responsable : ' + procedure.handoff].join('\n');
    if (answer.length > 1600) return new Response(null, { status: 502 });
    const result = { status: 'complete', reason: 'completed', answer, citedSourceIds: [], disagreements: [],
      uncertainties: [], sources: [], verificationStatus: 'unverified',
      plan: { model, ...profile, maxOutputTokens: 1024, timeoutMs: 10000 } };
    return Response.json({ ok: true, operation: { operationId, status: 'complete', cancelRequested: false, result } });
  };
}

async function reformulate(req, res, demo, origin) {
  if (req.headers.origin !== origin) return res.writeHead(403).end();
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return res.writeHead(415).end();
  if (Number(req.headers['content-length']) > 256) return res.writeHead(413).end();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return res.writeHead(400).end(); }
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length !== 1
    || !Object.hasOwn(payload, 'procedureId') || !demo.procedures.has(payload.procedureId)) {
    return res.writeHead(400).end();
  }
  const id = payload.procedureId;
  const operationId = randomUUID();
  const client = createWorkstationClient({ origin: destination, model, trustedProcedures: demo.prompts,
    key: 'iao_sk_' + randomUUID() + '.' + randomBytes(32).toString('base64url'),
    fetchImpl: simulateApi(demo.procedures.get(id), demo.prompts.get(id), operationId) });
  const receipt = await client.start(operationId, id);
  if (receipt.state !== 'complete' || receipt.operationId !== operationId) return res.writeHead(503).end();
  return res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({
    procedureId: id, mode: 'simulation', answer: receipt.answer, verificationStatus: receipt.verificationStatus,
  }));
}

export async function startWorkstationDemo(assetsDir) {
  const demo = await loadDemo(assetsDir);
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const host = '127.0.0.1:' + server.address().port;
    if (req.headers.host !== host) return res.writeHead(403).end();
    try {
      if (req.url === '/api/iao/workstation/rephrase' && req.method === 'POST') {
        await reformulate(req, res, demo, 'http://' + host);
        return;
      }
      if (req.method === 'GET' && req.url.startsWith('/iao-poste/')) {
        const name = req.url.slice('/iao-poste/'.length) || 'index.html';
        if (demo.files.has(name)) {
          res.writeHead(200, { 'Content-Type': resourceTypes.get(name) + '; charset=utf-8' }).end(demo.files.get(name));
          return;
        }
      }
      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(503);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error();
    const server = await startWorkstationDemo(process.argv[2]);
    console.log('http://127.0.0.1:' + server.address().port + '/iao-poste/');
  } catch {
    console.error('Indiquer le dossier public/iao-poste du guide ONE.');
    process.exitCode = 2;
  }
}
