import { isIP } from 'node:net';

// Source snapshots come exclusively from the CRM's authorized collection layer.
// No fetch, DOM evaluation, copied prose, guessed contact, or ownership claim.
function requireValid(value, field) {
  if (!value) throw new TypeError('Invalid presence evidence: ' + field);
}
function timestamp(s) {
  requireValid(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s), 'UTC date');
  const ms = Date.parse(s);
  requireValid(Number.isFinite(ms) && new Date(ms).toISOString() ===
    (s.includes('.') ? s : s.slice(0, -1) + '.000Z'), 'calendar date');
  return ms;
}
function source(s, now) {
  requireValid(s?.license === 'approved', 'license');
  const age = now - timestamp(s.observedAt);
  requireValid(age >= 0 && age <= 30 * 86400000, 'freshness');
}
function publicURL(raw) {
  requireValid(typeof raw === 'string' && raw.length <= 2048 && !/\/\.{1,2}(?:\/|$)/.test(raw) &&
    /^https:\/\/[a-z\d.-]+(?:[/?]|$)/i.test(raw) && !/[#%\\\s\u0000-\u001f]/u.test(raw), 'URL');
  const u = new URL(raw);
  requireValid(!isIP(u.hostname) && /^[a-z\d.-]+\.[a-z]{2,63}$/.test(u.hostname) &&
    !/\.(?:local|internal|localhost|home|lan|arpa|onion)$/.test(u.hostname) &&
    u.hostname.split('.').every(p => p && p.length <= 63 && !p.startsWith('-') && !p.endsWith('-')), 'domain');
  return u;
}
function siteURL(raw) {
  const u = publicURL(raw);
  // Only public navigation paths. Never forward a profile path, token or text.
  requireValid(!raw.includes('?') &&
    /^\/(?:[a-z]{2}\/)?(?:(?:contact|accueil|services|boutique|shop|catalogue|panier|cart|booking|reservation|agenda|events|inscription|adhesion|aide|about|support|index)(?:\.html?)?\/?)?$/i.test(u.pathname), 'public page');
  return u;
}
function listing(app) {
  const u = publicURL(app.url);
  if (u.hostname === 'apps.apple.com') {
    const m = /^\/(?:[a-z]{2}\/)?app\/(?:[a-zA-Z0-9-]+\/)?(id\d{5,16})\/?$/.exec(u.pathname);
    requireValid(m && !u.search, 'Apple listing');
    return u.origin + '/app/' + m[1];
  }
  requireValid(u.hostname === 'play.google.com' && u.pathname === '/store/apps/details' &&
    /^\?id=[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/.test(u.search), 'Play listing');
  return u.href;
}
const checks = {
  form: ['La page contient une balise de formulaire.', 'Tester si un formulaire guidé simplifie une demande.'],
  email: ['La page contient un lien de contact par courriel.', 'Essayer un brouillon de réponse sans envoi.'],
  phone: ['La page contient un lien de contact téléphonique.', 'Vérifier le parcours de rappel demandé.'],
  booking: ['La page contient un lien vers un parcours de réservation.', 'Simuler deux demandes pour la dernière place.'],
  cart: ['La page contient un lien vers un panier.', 'Tester le suivi d’une commande fictive.'],
  manifest: ['La page référence un manifeste web.', 'Vérifier les usages mobiles avant de proposer une nouvelle application.'],
};

// Bounded, conservative markup cues only; no interpretation of page instructions.
// Quoted attributes, comments and inert text cannot provide synthetic HTML tags.
function signals(html) {
  requireValid(typeof html === 'string' && Buffer.byteLength(html) <= 256 * 1024, 'page size');
  const found = new Set();
  const tag = /<([a-z][\w:-]{0,127})(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*)>/iy;
  const attr = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gy;
  const lower = html.replace(/[A-Z]/g, c => c.toLowerCase());
  let cursor = 0;
  while ((cursor = lower.indexOf('<', cursor)) !== -1) {
    if (lower.startsWith('<!--', cursor)) {
      const end = lower.indexOf('-->', cursor + 4);
      if (end === -1) break;
      cursor = end + 3;
      continue;
    }
    if (!/[a-z]/.test(lower[cursor + 1] ?? '')) { cursor++; continue; }
    tag.lastIndex = cursor;
    const match = tag.exec(lower);
    if (!match) break;
    cursor = tag.lastIndex;
    const [, name, body] = match;
    if (['script','style','textarea','template','noscript','iframe','title','xmp'].includes(name)) {
      const endTag = '</' + name + '>';
      const end = lower.indexOf(endTag, cursor);
      if (end === -1) break;
      cursor = end + endTag.length;
      continue;
    }
    if (name === 'form') found.add('form');
    if (!['a','link'].includes(name)) continue;
    const attributes = new Map();
    attr.lastIndex = 0;
    let a;
    while ((a = attr.exec(body))) {
      if (!attributes.has(a[1])) attributes.set(a[1], a[2] ?? a[3] ?? a[4] ?? '');
    }
    const href = attributes.get('href');
    if (!href) continue;
    if (name === 'link' && attributes.get('rel') === 'manifest') found.add('manifest');
    if (name !== 'a') continue;
    if (href.startsWith('mailto:')) found.add('email');
    if (href.startsWith('tel:')) found.add('phone');
    if (/^\/(?:[a-z]{2}\/)?(?:booking|reservation|reserver)(?:[/?#]|$)/.test(href)) found.add('booking');
    if (/^\/(?:[a-z]{2}\/)?(?:cart|panier)(?:[/?#]|$)/.test(href)) found.add('cart');
  }
  return found;
}

export function auditPresence({website, pages = [], app}, nowISO) {
  const now = timestamp(nowISO);
  const domain = website === null ? null : siteURL(website).origin;
  requireValid(Array.isArray(pages) && pages.length <= 10, 'page count');
  const facts = [];
  const suggestions = new Set();
  const seen = new Set();
  for (const page of pages) {
    source(page, now);
    const u = siteURL(page.url);
    requireValid(u.origin === domain, 'origin');
    for (const signal of signals(page.html)) {
      if (seen.has(signal)) continue;
      seen.add(signal);
      const [text, suggestion] = checks[signal];
      facts.push({text, url: u.href, observedAt: page.observedAt});
      suggestions.add(suggestion);
    }
  }
  if (app != null) {
    source(app, now);
    const url = listing(app);
    requireValid(typeof app.version === 'string' && /^\d{1,6}(?:\.\d{1,6}){0,3}$/.test(app.version), 'version');
    facts.push({text: 'La fiche fournie indique la version ' + app.version + '. Éditeur à confirmer.', url, observedAt: app.observedAt});
    suggestions.add('Confirmer le lien entre l’éditeur et l’organisation avant toute intégration.');
  }
  if (!facts.length) suggestions.add('Demander quels outils sont déjà utilisés. Présence numérique à confirmer.');
  return {facts, suggestions: [...suggestions].slice(0, 3)};
}
