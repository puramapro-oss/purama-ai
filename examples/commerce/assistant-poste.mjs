import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Fixed, fictional procedures. A shared device selects a button, never a free-text field.
const tutorialProcedures = new Map([
  ['caisse', 'Magasin fictif. Procédure approuvée pour un ticket illisible : garder la caisse disponible, proposer un duplicata par le menu prévu, puis solliciter le responsable en cas d’échec. Reformule uniquement ces étapes en français simple.'],
  ['drive', 'Magasin fictif. Procédure approuvée pour un emplacement de retrait introuvable : vérifier la signalétique, consulter le plan local puis demander de l’aide à l’accueil. Reformule uniquement ces étapes en français simple.'],
]);
const operationIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$(?![\s\S])/i;
const keyPattern = /^iao_sk_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$(?![\s\S])/;
const modelPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$(?![\s\S])/;
const statuses = new Set(['running', 'complete', 'partial', 'failed', 'blocked', 'cancelled', 'reconciliation_required']);
const responseLimit = 524288;

function checkId(id) {
  if (typeof id !== 'string' || !operationIdPattern.test(id)) throw new TypeError('Identifiant UUID requis.');
  return id.toLowerCase();
}

async function boundedJson(response) {
  if (!response.body) throw new Error('Réponse vide.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > responseLimit) throw new Error('Réponse trop longue.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

function projectOperation(body, status, id, cancellation) {
  const operation = body?.operation;
  if (body?.ok !== true || operation?.operationId !== id || !statuses.has(operation.status)
    || typeof operation.cancelRequested !== 'boolean'
    || status !== (operation.status === 'running' ? 202 : 200)) {
    throw new Error('Reçu incompatible.');
  }
  const receipt = { operationId: id, state: operation.status, cancelRequested: operation.cancelRequested };
  if (cancellation) {
    if (Object.hasOwn(operation, 'result')) throw new Error('Reçu d’annulation incompatible.');
    return receipt;
  }
  if (!Object.hasOwn(operation, 'result')) throw new Error('Résultat manquant.');
  if (['complete', 'partial'].includes(operation.status)) {
    const result = operation.result;
    if (result?.status !== operation.status || result.verificationStatus !== 'unverified'
      || typeof result.answer !== 'string' || !result.answer.trim() || result.answer.length > 32000) {
      throw new Error('Réponse consultative incompatible.');
    }
    return { ...receipt, answer: result.answer, verificationStatus: 'unverified' };
  }
  return receipt;
}

function errorState(status) {
  if (status === 401 || status === 403) return 'denied';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'limited';
  if (status >= 400 && status < 500) return 'rejected';
  return 'unavailable';
}

/** Server-side only. The operator configures the origin, project key and authorised model. */
export function createWorkstationClient({ origin, key, model, fetchImpl = fetch, trustedProcedures = tutorialProcedures }) {
  const procedures = new Map(trustedProcedures);
  for (const [id, prompt] of procedures) {
    if (typeof id !== 'string' || !/^[a-z][a-z-]{0,63}$(?![\s\S])/.test(id)
      || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) {
      throw new TypeError('Catalogue serveur invalide.');
    }
  }
  const endpoint = new URL(origin);
  if (endpoint.protocol !== 'https:' || endpoint.href !== endpoint.origin + '/'
    || typeof key !== 'string' || !keyPattern.test(key)
    || typeof model !== 'string' || !modelPattern.test(model)) {
    throw new TypeError('Origine HTTPS, clé de projet et modèle serveur valides requis.');
  }

  async function request(path, method, payload, timeoutMs) {
    const headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' };
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetchImpl(new URL('/v1/iao/' + path, endpoint), {
      method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status };
    }
    return { status: response.status, body: await boundedJson(response) };
  }

  async function read(inputId) {
    const operationId = checkId(inputId);
    try {
      const { status, body } = await request('consultations/' + operationId, 'GET', undefined, 22000);
      return body
        ? projectOperation(body, status, operationId, false)
        : { operationId, state: errorState(status) };
    } catch {
      return { operationId, state: 'unavailable' };
    }
  }

  // An uncertain write triggers exactly one read. No handler ever retries a POST.
  async function write(operationId, cancellation, payload) {
    const route = cancellation ? 'consultations/' + operationId + '/cancel' : 'consultations';
    try {
      const { status, body } = await request(route, 'POST', payload, cancellation ? 22000 : 150000);
      if (body) return projectOperation(body, status, operationId, cancellation);
      if (status < 500 && status !== 408) return { operationId, state: errorState(status) };
    } catch { /* Lost or unreadable receipt. Recover by the same operation ID below. */ }
    const receipt = await read(operationId);
    if (!statuses.has(receipt.state)) return { operationId, state: 'unknown' };
    // A cancellation acknowledgement never exposes the consultation contents.
    if (cancellation) return { operationId, state: receipt.state, cancelRequested: receipt.cancelRequested };
    return receipt;
  }

  async function start(inputId, procedure) {
    const operationId = checkId(inputId);
    if (!procedures.has(procedure)) throw new TypeError('Procédure inconnue.');
    let catalog;
    try {
      const { status, body } = await request('models', 'GET', undefined, 22000);
      if (status !== 200 || !body) return { operationId, state: errorState(status) };
      catalog = body.ok === true && body.catalog;
      const allowed = catalog?.available === true && catalog.reason === 'ready'
        && Array.isArray(catalog.models) && catalog.models.some(entry => entry?.model === model
          && Array.isArray(entry.profiles) && entry.profiles.some(profile =>
            profile?.reflection === 'standard' && profile.speed === 'standard'));
      if (!allowed) return { operationId, state: 'unavailable' };
    } catch {
      return { operationId, state: 'unavailable' };
    }
    return write(operationId, false, { operationId, question: procedures.get(procedure),
      preferences: { model, reflection: 'standard', speed: 'standard' } });
  }

  return { start, read, cancel: id => write(checkId(id), true, undefined) };
}

async function main(args) {
  if (args.length === 1 && args[0] === 'new-id') return { operationId: randomUUID() };
  const [action, id, procedure] = args;
  if (!(action === 'start' && args.length === 3)
    && !(['read', 'cancel'].includes(action) && args.length === 2)) {
    throw new Error('Usage : new-id | start UUID caisse|drive | read UUID | cancel UUID.');
  }
  const client = createWorkstationClient({ origin: process.env.IAO_API_ORIGIN,
    key: process.env.IAO_API_KEY, model: process.env.IAO_API_MODEL });
  return action === 'start' ? client.start(id, procedure) : client[action](id);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(JSON.stringify(await main(process.argv.slice(2))) + '\n');
  } catch {
    process.stderr.write('Vérifier la commande et la configuration serveur.\n');
    process.exitCode = 2;
  }
}
