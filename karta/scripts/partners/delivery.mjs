import { isIP } from 'node:net';
import { renderProject } from './render.mjs';
import { resolveArt } from './art.mjs';

// Offline build step only. The caller must verify the owner's approval of the
// exact profile, origin, content rights and destinations using approvalRef. No
// credentials, analytics, generated claims or data collection in the output.
function check(ok, field) {
  if (!ok) throw new TypeError('Invalid delivery profile: ' + field);
}
function fields(value, keys) {
  check(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(k => keys.includes(k)), 'fields');
}
function text(s, limit = 160) {
  check(typeof s === 'string' && s.trim() && s.length <= limit &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s), 'text');
  return s.trim().replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}
function baseOrigin(s) {
  check(typeof s === 'string' && s.length <= 260 && /^https:\/\/[a-z\d.-]+\.[a-z]{2,63}$/.test(s), 'HTTPS origin');
  const u = new URL(s);
  check(u.origin === s && !isIP(u.hostname) && !/\.(?:local|internal|localhost|home|lan|arpa|onion)$/.test(u.hostname)
    && u.hostname.split('.').every(p => p && p.length <= 63 && !p.startsWith('-') && !p.endsWith('-')), 'domain');
  return s;
}
function destination(origin, path) {
  check(typeof path === 'string' && path.length <= 220 &&
    /^\/(?:[A-Za-z0-9_-]+(?:\.[a-zA-Z]+)?\/)*[A-Za-z0-9_-]+(?:\.[a-zA-Z]+)?\/?$/.test(path), 'path');
  return origin + path;
}
function filters() {
  const box = document.getElementById('search');
  const count = document.getElementById('count');
  const cards = Array.from(document.querySelectorAll('article'));
  const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  const search = cards.map(c => fold(c.textContent));
  const saved = new Set();
  const only = document.getElementById('favorites');
  let chosen = false;
  const keys = only ? cards.map(card => card.querySelector('a').href) : [];
  if (only) {
    const key = 'purama.selection.v1.'+location.pathname+'|'+new URL(keys[0]).origin;
    const hint = document.getElementById('selection-info');
    try {
      const previous = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(previous)) for(const url of keys)if(previous.includes(url)) saved.add(url);
    } catch { hint.textContent='Sélection temporaire pour cette page.'; }
    cards.forEach((card,i)=>{
      const button = document.createElement('button');
      button.type='button';
      button.className='save';
      button.setAttribute('aria-label','Favori · '+card.querySelector('a').textContent);
      const sync = ()=>{
        button.textContent=saved.has(keys[i])?'Retirer des favoris':'Ajouter aux favoris';
        button.setAttribute('aria-pressed',String(saved.has(keys[i])));
      };
      sync();
      button.addEventListener('click',()=>{
        if (saved.has(keys[i])) saved.delete(keys[i]); else saved.add(keys[i]);
        try {
          if (saved.size) localStorage.setItem(key,JSON.stringify([...saved]));
          else localStorage.removeItem(key);
        } catch { hint.textContent='Sélection temporaire pour cette page.'; }
        sync();
        update();
        if(card.hidden)only.focus();
      });
      card.append(button);
    });
    only.hidden=false;
    only.addEventListener('click',()=>{
      chosen=!chosen;
      only.setAttribute('aria-pressed',String(chosen));
      only.textContent=chosen?'Voir tout':'Mes favoris';
      update();
    });
  }
  function update() {
    const term = fold(box.value);
    let shown = 0;
    cards.forEach((card, i) => {
      card.hidden = !search[i].includes(term) || (chosen && !saved.has(keys[i]));
      if (!card.hidden) shown++;
    });
    count.textContent = shown ? shown + (shown === 1 ? ' résultat' : ' résultats') : chosen && !saved.size ? 'Ajoutez un service depuis la liste complète.' : 'Aucun résultat. Essayez un autre mot.';
  }
  box.addEventListener('input',update);
  box.hidden = false;
  update();
}
const styles = `
.intro .action{margin-top:22px;border-radius:10px;padding:13px 20px;background:var(--accent);color:var(--ink)}
.intro a:focus-visible{outline-color:white}
.intro h1{font-size:clamp(2rem,4vw,3.8rem)}
.intro p+p{margin-top:8px}
input{display:block;width:100%;margin:8px 0 0;padding:13px;border:1px solid #879490;border-radius:10px;font:inherit;color:inherit}
input[hidden],button[hidden]{display:none}
button.save,#favorites{width:auto;min-height:44px;font-size:.95rem;background:#fff;border:1px solid currentColor;padding:9px 14px;margin-top:12px}
button.save[aria-pressed=true],#favorites[aria-pressed=true]{color:white;background:var(--ink)}
#selection-info{font-size:.87rem}
article{border-top:1px solid var(--line);margin-top:16px;padding-top:6px}
nav{display:flex;flex-wrap:wrap;column-gap:18px}
#count{font-size:.92rem}
footer{flex-wrap:wrap}
`;

export function buildDelivery(profile, registry) {
  fields(profile, ['name','kind','sector','city','products','locale','origin','approvalRef','summary','location','hours','services','links','designRef']);
  const {name,kind,sector,city,products,locale='fr',links,services} = profile;
  const origin = baseOrigin(profile.origin);
  text(profile.approvalRef);
  check(['entreprise','association'].includes(kind), 'kind');
  check(['association','atelier','services','boutique'].includes(sector), 'sector');
  check(Array.isArray(products) && products.length && new Set(products).size === products.length, 'products');
  for(const p of products) check(p === 'site' || p === 'app', 'product');
  check(typeof locale === 'string' && /^fr(?:-[A-Z]{2})?$/.test(locale),'locale');
  fields(links, ['support','booking','members','privacy','legal']);
  const anchor = (path, title, action = false) => '<a' + (action ? ' class="action"' : '') +
    ' href="' + destination(origin,path) + '" rel="noreferrer">' + title + '</a>';
  const support = anchor(links.support,'Nous contacter');
  const legal = anchor(links.legal,'Mentions légales') + anchor(links.privacy,'Confidentialité');
  const booking = Object.hasOwn(links,'booking') ? anchor(links.booking,'Prendre rendez-vous',true) :
    anchor(links.support,'Nous contacter',true);
  const members = Object.hasOwn(links,'members') ? anchor(links.members,kind === 'association' ? 'Espace adhérent' : 'Mon espace') : '';
  check(Array.isArray(services) && services.length && services.length <= 100, 'services');
  const seen = new Set();
  const destinations = new Set();
  const cards = [];
  for(const item of services) {
    fields(item, ['title','description','path']);
    const title = text(item.title,100);
    const id = title.normalize('NFC').toLowerCase();
    check(!seen.has(id),'duplicate service');
    seen.add(id);
    check(!destinations.has(item.path),'duplicate route');
    destinations.add(item.path);
    cards.push('<article><h3>'+anchor(item.path,title)+'</h3> <p>'+text(item.description,800)+'</p></article>');
  }
  const brand = text(name,120);
  const place = text(city);
  const summary = text(profile.summary,600);
  const hours = text(profile.hours,320);
  const location = text(profile.location,240);
  // Only shared design assets and the scoped install manifest are copied.
  // Private or mutable material is never cached by a service worker here.
  const assets = renderProject({name,kind,sector,city,products,locale});
  const art = resolveArt(profile, registry);
  const result = {};
  for(const p of products) {
    const file = s => p + '/' + s;
    const app = p === 'app';
    const alt = app ? 'site' : 'app';
    const jump = products.includes(alt) ? '<a href="../'+alt+'/index.html">'+(app ? 'Voir le site' : 'Ouvrir l’application')+'</a>' : '';
    result[file('icon.svg')] = art.icon;
    result[file('art.svg')] = art.artwork;
    result[file('style.css')] = assets[file('style.css')] + styles + art.css;
    result[file('main.js')] = '(' + filters.toString() + ')();\n';
    if(app) result[file('manifest.webmanifest')] = JSON.stringify({
      ...JSON.parse(assets[file('manifest.webmanifest')]),theme_color:art.ink,background_color:art.paper,
    });
    result[file('index.html')] = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="${art.ink}">
<meta name="referrer" content="no-referrer"><meta name="description" content="${summary}">
<title>${brand} · ${place}</title>
<link rel="icon" href="./icon.svg"><link rel="stylesheet" href="./style.css">
${app ? '<link rel="manifest" href="./manifest.webmanifest">' : ''}
<script src="./main.js" defer></script></head>
<body>
<header><div class="brand"><img src="./icon.svg" alt=""><div>${brand}<small>${place}</small></div></div>
<nav aria-label="Accès rapides">${support}${members}</nav></header>
<main>
<section class="intro"><span class="kicker">${place}</span><img class="art" src="./art.svg" alt="">
<h1>${brand}</h1><p>${summary}</p>
<p><strong>Accueil</strong><br>${location}</p><p><strong>Horaires</strong><br>${hours}</p>${booking}</section>
<section><h2>${kind === 'association' ? 'Nos activités' : 'Nos services'}</h2>
<label>Rechercher<input hidden id="search" type="search" maxlength="120" autocomplete="off"></label>
${app?'<button type="button" id="favorites" hidden aria-pressed="false">Mes favoris</button><small id="selection-info">Favoris enregistrés sur cet appareil.</small>':''}
<p id="count" role="status" aria-live="polite"></p>${cards.join('\n')}</section>
</main>
<footer><span>${brand}</span><nav aria-label="Informations">${jump}${legal}</nav></footer>
</body></html>`;
  }
  return result;
}
