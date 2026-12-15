import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', svg: 'image/svg+xml', webmanifest: 'application/manifest+json',
};
const headers = {
  'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow, noarchive', 'X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin', 'Cross-Origin-Opener-Policy':'same-origin',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; worker-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

function valid(value) {
  if (!value) throw new TypeError('Invalid private preview configuration');
}

// This capability is local-only and must not be logged or sent to a prospect.
// Serve immutable in-memory artifacts only. Never resolve a filesystem path.
export async function hostPreview({files, expiresAt, maxBytes, canRead, clock = Date.now}) {
  valid(typeof canRead === 'function' && typeof clock === 'function');
  valid(typeof expiresAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiresAt));
  const until = Date.parse(expiresAt);
  valid(Number.isFinite(until) && new Date(until).toISOString() ===
    (expiresAt.includes('.') ? expiresAt : expiresAt.slice(0, -1) + '.000Z'));
  valid(Number.isSafeInteger(maxBytes) && maxBytes > 0);
  valid(files && typeof files === 'object' && !Array.isArray(files));
  const assets = new Map();
  for (const [path, content] of Object.entries(files)) {
    valid(/^(?:(?:site|app)\/)?[a-zA-Z0-9_-]+\.(?:html|css|svg|js|webmanifest)$/.test(path) &&
      !/(?:^|\/)sw\.js$/i.test(path) && typeof content === 'string');
    assets.set(path, {body: Buffer.from(content), type: types[path.split('.').at(-1)]});
  }
  const main = ['index.html','site/index.html','app/index.html'].find(path => assets.has(path));
  valid(main);
  const base = '/' + randomBytes(32).toString('base64url') + '/';
  let revoked = false;
  function active() {
    const time = clock();
    return !revoked && Number.isSafeInteger(time) && time < until;
  }
  valid(active());
  let authority;
  let remaining = maxBytes;
  const server = createServer({headersTimeout:5000, requestTimeout:10000}, async (req, res) => {
    const deny = (status = 404) => res.writeHead(status, headers).end();
    try {
      if (!['GET','HEAD'].includes(req.method) || req.headers.host !== authority ||
        req.headersDistinct.host?.length !== 1 || !req.url.startsWith(base) || !active()) return deny();
      const asset = assets.get(req.url.slice(base.length) || main);
      if (!asset || await canRead() !== true || !active() || res.destroyed) return deny();
      // No await between checking and reserving the full UTF-8 response.
      if (req.method === 'GET') {
        if (asset.body.length > remaining) return deny(429);
        remaining -= asset.body.length;
      }
      res.writeHead(200, {...headers,'Content-Type':asset.type,'Content-Length':asset.body.length});
      res.end(req.method === 'GET' ? asset.body : undefined);
    } catch {
      if (!res.headersSent && !res.destroyed) deny();
      else res.destroy();
    }
  });
  server.maxConnections = 32;
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',() => {
      server.off('error',reject);
      authority = '127.0.0.1:' + server.address().port;
      resolve();
    });
  });
  function revoke() {
    revoked = true;
    assets.clear();
  }
  let closing;
  function close() {
    revoke();
    closing ??= new Promise(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    return closing;
  }
  return {url:'http://' + authority + base + (main === 'index.html' ? '' : main), revoke, close};
}
