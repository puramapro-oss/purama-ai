import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const { Client, StdioClientTransport } = require('playwright-core/lib/utilsBundle');
const { version } = require('playwright/package.json');
const cli = join(dirname(require.resolve('playwright/package.json')), 'cli.js');
const executable = process.env.PLAYWRIGHT_MCP_EXECUTABLE_PATH;

// Serve only the shipped local workspace and its two modules. The application,
// including IndexedDB writes and recovery, runs unchanged in a fresh context.
const assets = new Map(await Promise.all(
  ['offline.html', 'offline-workspace.js', 'offline-library-backup.js'].map(async name => [
    '/' + name, await readFile(new URL('../public/' + name, import.meta.url)),
  ]),
));
const requests = new Map();
let origin;
const fixture = createServer((req, res) => {
  if (!origin || req.headers.host !== new URL(origin).host || req.headers.cookie || req.headers.authorization) {
    res.writeHead(403).end();
    return;
  }
  const asset = assets.get(req.url);
  if (req.method !== 'GET' || !asset) {
    res.writeHead(404).end();
    return;
  }
  requests.set(req.url, (requests.get(req.url) ?? 0) + 1);
  res.writeHead(200, {
    'Content-Type': req.url.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(asset);
});

const workDir = await mkdtemp(join(tmpdir(), 'purama-playwright-mcp-'));
const tempVariable = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
const originalTemp = process.env[tempVariable];
const client = new Client({ name: 'purama-playwright-qualification', version: '1.0' });
let browser;
async function call(name, args) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
  const text = result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
  if (result.isError) throw new Error(`${name} failed: ${text}`);
  return text;
}

function ref(snapshot, role, label) {
  const match = snapshot.match(new RegExp(role + ' "' + label + '"[^\\n]*?\\[ref=(\\w+)\\]'));
  assert.ok(match, `Missing accessible ${role} "${label}"`);
  return match[1];
}

try {
  // Playwright may create its profile before returning a browser handle. Keep
  // even failed launches inside this process's private, disposable directory.
  process.env[tempVariable] = workDir;
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  origin = `http://127.0.0.1:${fixture.address().port}`;
  // Only this fresh test browser can be attached, on a random loopback port.
  browser = await chromium.launchServer({
    host: '127.0.0.1', headless: true, executablePath: executable,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'mcp', '--headless', '--isolated', '--allowed-origins', origin, '--no-webmcp',
      '--block-service-workers', '--endpoint', browser.wsEndpoint(), '--output-dir', workDir],
    cwd: workDir, env: { [tempVariable]: workDir },
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  for (const name of ['browser_navigate', 'browser_snapshot', 'browser_fill_form', 'browser_click', 'browser_wait_for', 'browser_evaluate']) {
    assert.ok(tools.some(tool => tool.name === name), `Missing MCP tool ${name}`);
  }
  const url = origin + '/offline.html';
  const title = 'Note de qualification PURAMA';
  const body = 'Un seul brouillon persiste après la réouverture.';
  await call('browser_navigate', { url });
  await call('browser_wait_for', { text: 'Vos textes enregistrés apparaîtront ici.' });
  const before = await call('browser_snapshot', {});
  assert.match(before, /heading "Gardez le fil, même sans Internet\."/);
  await call('browser_fill_form', { fields: [
    { name: 'Titre', type: 'textbox', target: ref(before, 'textbox', 'Titre'), value: title },
    { name: 'Texte', type: 'textbox', target: ref(before, 'textbox', 'Texte'), value: body },
  ] });
  const filled = await call('browser_snapshot', {});
  await call('browser_click', { target: ref(filled, 'button', 'Enregistrer') });
  await call('browser_wait_for', { text: '1 texte' });

  // A second navigation creates a new document. The workspace reopens
  // IndexedDB and rebuilds the editor from stored records.
  await call('browser_navigate', { url });
  await call('browser_wait_for', { text: title });
  // Reference IDs belong to a single accessibility snapshot. Read the reopened
  // editor and its unfiltered library together, after recovery has rendered.
  const restored = await call('browser_evaluate', { function: `() => ({
    count: document.querySelectorAll('#document-list button[data-record-id]').length,
    title: document.getElementById('document-title').value,
    body: document.getElementById('document-body').value
  })` });
  const receipt = JSON.stringify({ count: 1, title, body }, null, 2);
  assert.ok(('\n' + restored + '\n').includes('\n' + receipt + '\n'),
    'The reopened workspace must contain exactly one draft with the original title and text');
  assert.equal(requests.get('/offline.html'), 2, 'The page must have loaded twice');
  for (const name of assets.keys()) assert.ok(requests.has(name), `Missing application asset ${name}`);
  console.log(`PASS Playwright MCP ${version} — page PURAMA offline.html, saisie et sauvegarde, puis un seul texte retrouvé avec son titre et son contenu après rechargement.`);
} finally {
  try {
    await client.close();
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        if (fixture.listening) {
          const closed = once(fixture, 'close');
          fixture.close();
          fixture.closeAllConnections();
          await closed;
        }
      } finally {
        if (originalTemp === undefined) delete process.env[tempVariable];
        else process.env[tempVariable] = originalTemp;
        await rm(workDir, { recursive: true, force: true });
      }
    }
  }
}
