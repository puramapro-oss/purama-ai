import { createHash } from 'node:crypto';

// Only the following editorial copy goes into client scripts. Customer fields are
// escaped text nodes or JSON manifest values, never source code, CSS or paths.
const missions = {
  atelier: {
    ink:'#19332c', accent:'#edaf53', label:'Atelier vélo', title:'Un vélo à réparer ?',
    lead:'Préparez votre demande de devis. L’atelier examine la pièce avant de vous proposer un prix.',
    desk:'Demandes de devis', fields:['Pièce à examiner','Dimensions de la pièce'],
    choices:[['Roue arrière','Roue avant','Pneu'],['À vérifier','Mesures disponibles']],
    action:'Préparer ma demande', review:'Trier le dossier',
    decide: ([part, info], [piece]) => info === 0
      ? ['Une précision utile',piece + ' · Quelle taille est indiquée sur le flanc du pneu ? Si vous préférez, nous pouvons la vérifier à l’atelier.','Demander la dimension avant chiffrage.']
      : ['Examen à préparer',piece + ' · Les dimensions seront à joindre au dossier. Le prix reste à confirmer après examen.','Examiner la pièce et vérifier les mesures.'],
  },
  association: {
    ink:'#204033', accent:'#d3e890', label:'Vie associative', title:'Une place pour aider.',
    lead:'Choisissez votre créneau et le nombre de bénévoles. L’équipe confirme chaque inscription.',
    desk:'Planning des bénévoles', fields:['Créneau du samedi','Nombre de personnes'],
    choices:[['9 h – 11 h · 1 place','14 h – 16 h · 4 places'],['1 personne','2 personnes','3 personnes','4 personnes']],
    action:'Vérifier les places', review:'Vérifier la capacité',
    decide: ([slot, people]) => {
      const capacity = slot === 0 ? 1 : 4;
      const left = capacity - people - 1;
      return left < 0
        ? ['Places insuffisantes','Le groupe ne tient pas sur le créneau du matin. Le créneau de 14 h peut accueillir les '+(people+1)+' personnes.','Proposer 14 h ou la liste d’attente. Ne pas séparer le groupe.']
        : ['Créneau possible','Après accord, il resterait '+left+' place'+(left>1?'s':'')+' sur ce créneau. Aucune inscription définitive.','Revérifier le nombre de places avant confirmation.'];
    },
  },
  boutique: {
    ink:'#482c38', accent:'#f7c997', label:'Service client', title:'Un retour à préparer ?',
    lead:'Retrouvez la marche à suivre pour votre commande d’exemple. Une seule demande suffit.',
    desk:'Suivi des retours', fields:['Article de la commande 8042','Motif du retour'],
    choices:[['Carnet cousu','Lot de cartes'],['Article abîmé','Erreur de référence','Changement d’avis']],
    action:'Voir ma démarche', review:'Rechercher un doublon',
    decide: ([item, reason], [article, motive]) => item === 0 && reason === 0
      ? ['Dossier déjà ouvert','Le signalement du carnet abîmé est déjà rattaché à votre commande. Inutile de recommencer.','Vérifier le compte, l’article et la commande avant tout rattachement.']
      : ['Demande distincte',article + ' · ' + motive + '. L’équipe vérifiera les conditions de retour applicables.','Conserver ce motif dans un dossier distinct. Aucun remboursement automatique.'],
  },
  services: {
    ink:'#182f4b', accent:'#bddaff', label:'Accueil', title:'Parlons de votre projet.',
    lead:'Choisissez votre priorité. Votre équipe peut ensuite vous proposer une prochaine étape adaptée.',
    desk:'Demandes entrantes', fields:['Votre priorité','Échange souhaité'],
    choices:[['Obtenir un devis','Prendre rendez-vous','Suivre un dossier'],['Sur place','À distance']],
    action:'Préparer ma demande', review:'Orienter la demande',
    decide: ([need,remote]) => [
      ['Devis à préparer','Disponibilités à vérifier','Suivi à organiser'][need],
      ['Précisez le résultat attendu et le délai.','Préparez deux créneaux possibles.','Gardez la référence du dossier à portée de main.'][need]+' '+(remote?'Un échange à distance est envisagé.':'Une rencontre sur place est envisagée.'),
      ['Confirmer le périmètre avant chiffrage.','Vérifier l’agenda avant proposition.','Vérifier les droits sur le dossier.'][need],
    ],
  },
};

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
}

export function sectorColors(sector) {
  const {ink,accent}=missions[sector];
  return {ink,accent};
}

export function motif(sector, ink, accent) {
  const spokes = Array.from({length:24},(_,n) => '<path transform="rotate('+n*15+')" d="M-5 0L6 -81"/>').join('');
  const petals = Array.from({length:8},(_,n) => '<path transform="rotate('+n*45+')" d="M0 -3Q-42 -46 0 -89Q42 -46 0 -3Z"/>').join('');
  const shapes = {
    atelier: '<circle r="87" stroke-width="8"/><circle r="80"/>'+spokes+'<circle r="10" stroke-width="4"/>',
    association: petals+'<circle r="14" fill="'+accent+'"/>',
    boutique: '<g transform="rotate(-16)"><rect x="-45" y="-62" width="100" height="138" rx="6"/><rect x="-54" y="-72" width="100" height="138" fill="'+ink+'" rx="6"/><path d="M-39 -72V66M-18 -44H28M-18 -35H28"/><circle cx="4" cy="8" r="13"/></g>',
    services: '<circle r="83"/><path d="M0 -78L13 -12L78 0L13 12L0 78L-13 12L-78 0L-13 -12Z"/><circle r="38"/><circle r="6" fill="'+accent+'"/>',
  };
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-110 -110 220 220"><rect x="-110" y="-110" width="220" height="220" rx="38" fill="'+ink+'"/><g stroke="'+accent+'" stroke-width="2" fill="none">'+shapes[sector]+'</g></svg>';
}

// The demo operates on fixture options only. It never submits a form or stores
// personal data. Recompute the same answer when switching product perspectives.
function interact(decisions) {
  const form = document.querySelector('form');
  const picks = Array.from(form.querySelectorAll('select'));
  const result = document.getElementById('result');
  const link = document.getElementById('switch');
  function setExample(key) {
    if (link) link.hash = key;
    // Only the two fixture indexes are shared. Clearing must survive reload.
    if (/^https?:$/.test(location.protocol)) {
      history.replaceState(null,'',location.href.split('#')[0]+(key?'#'+key:''));
    }
  }
  function clear() {
    result.hidden = true;
    setExample('');
  }
  function assess() {
    const [a,b] = picks.map(x => x.selectedIndex);
    const [title, body, next] = decisions[a][b];
    result.hidden = false;
    document.getElementById('heading').textContent = title;
    document.getElementById('answer').textContent = body;
    document.getElementById('next').textContent = next;
    setExample(a+'-'+b);
  }
  form.addEventListener('change',clear);
  form.addEventListener('reset',clear);
  form.addEventListener('submit', event => {event.preventDefault();assess();});
  const state = /^#(\d)-(\d)$/.exec(location.hash);
  if (state && decisions[state[1]]?.[state[2]]) {
    picks[0].selectedIndex = +state[1];
    picks[1].selectedIndex = +state[2];
    assess();
  }
}

function stylesheet(ink,accent) {
  return `
*{box-sizing:border-box}
:root{--ink:${ink};--accent:${accent};--line:#d5d9d4;--paper:#f6f5ee}
body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.53 system-ui,sans-serif;overflow-wrap:anywhere}
header,main,footer{margin:auto;width:min(1080px,92%)}
header,footer,.brand,.controls{display:flex;align-items:center;gap:14px}
header,footer{justify-content:space-between;padding:24px 0}
.brand{font-size:clamp(1rem,2vw,1.3rem);font-weight:680;line-height:1.2}
.brand img{width:44px;height:44px;border-radius:12px}
small,.kicker{font-size:.77rem;line-height:1.5}
small{font-weight:500;display:block;margin-top:3px}
.kicker{font-weight:720;letter-spacing:.1em;text-transform:uppercase}
.notice{font-size:.85rem;flex-shrink:0}
main{display:grid;grid-template-columns:1fr 1.04fr;background:white;border-radius:24px;box-shadow:0 12px 55px #18352d0b}
section{padding:clamp(24px,4vw,54px);min-width:0}
.intro{background:var(--ink);color:#fff;border-radius:22px;display:flex;flex-direction:column;align-items:flex-start}
.intro .kicker{color:var(--accent)}
.art{align-self:flex-end;height:clamp(130px,15vw,180px);margin:16px -10px 24px auto}
h1,h2,h3,p{margin:0}
h1{font:500 clamp(2.65rem,5vw,4.35rem)/1.01 Georgia,serif;letter-spacing:-.043em;text-wrap:balance;margin:auto 0 20px}
.intro p{max-width:39ch;color:#fff;line-height:1.6}
h2{font-size:clamp(1.45rem,3vw,2rem);line-height:1.15;letter-spacing:-.035em;margin:8px 0 28px}
label{display:block;font-weight:650;font-size:.95rem;margin-bottom:18px}
select,button{display:block;background:white;width:100%;padding:14px 12px;border:1px solid #879490;border-radius:9px;color:inherit;font:inherit;font-size:1rem;cursor:pointer}
select{font-weight:400;margin-top:6px;min-height:50px}
button{color:var(--ink);background:var(--accent);border:0;font-weight:680}
button[type=reset]{flex-shrink:0;white-space:nowrap;font-size:.9rem;background:none;width:auto;padding-inline:0;text-decoration:underline;text-underline-offset:3px}
button:hover,a:hover{filter:brightness(.93)}
:focus-visible{outline:3px solid #2260bd;outline-offset:4px}
#result{margin-top:22px;border-left:3px solid var(--ink);padding:4px 0 4px 16px}
#answer,#next{margin-top:6px}
#next{font-weight:650}
a{display:inline-block;color:var(--ink);font-weight:660;text-underline-offset:5px;padding:12px 0}
.switch{margin-top:20px;border-top:1px solid var(--line);padding-top:7px}
footer,aside{font-size:.87rem}
aside{margin-top:22px;border-top:1px solid var(--line);padding-top:14px}
footer span{flex-shrink:0;font-weight:700}
@media(max-width:740px){
header,footer{padding:16px 0;align-items:flex-start;flex-wrap:wrap;gap:9px}
.brand img{width:38px;height:38px}
.notice{font-size:.77rem}
main{display:block}
.intro{display:block;position:relative;padding:23px}
.art{position:absolute;height:55px;top:11px;right:13px;margin:0}
.intro .kicker{padding-right:46px;display:block;font-size:.7rem}
.intro p{font-size:.93rem}
h1{font-size:clamp(2rem,8vw,3rem);margin:25px 0 12px}
h2{margin-bottom:20px}
section{padding:24px 20px}
.controls{flex-wrap:wrap;gap:0}
.controls button{font-size:.94rem}
}
`;
}

function formFields({fields, choices}) {
  return fields.map((field,index) => '<label>'+field+'<select>'+choices[index].map(option => '<option>'+option+'</option>').join('')+'</select></label>').join('');
}

// Optional offline support is restricted to public fixture assets and a dedicated
// origin per installation. Never enable for revocable private access links.
function setupOffline(version) {
  const scope = self.registration.scope;
  const prefix = 'iao:'+scope+':';
  const id = prefix+version;
  const paths = ['index.html','main.js','style.css','icon.svg','manifest.webmanifest'];
  const urls = paths.map(p => new URL(p,scope).href);
  self.addEventListener('install', e => e.waitUntil((async () => {
    const responses = await Promise.all(urls.map(url => fetch(url,{credentials:'omit',cache:'reload',redirect:'error'})));
    if (responses.some(r => !r.ok || /no-store|private/i.test(r.headers.get('Cache-Control') || ''))) {
      throw new Error('Public files only');
    }
    const cache = await caches.open(id);
    await Promise.all(responses.map((response,n) => cache.put(urls[n],response)));
  })()));
  self.addEventListener('activate', e => e.waitUntil((async () => {
    for(const key of await caches.keys()) if (key.startsWith(prefix) && key !== id) await caches.delete(key);
    await self.clients.claim();
  })()));
  self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET') return;
    const [resource] = e.request.url.split('#');
    const url = resource === scope ? urls[0] : resource;
    if (urls.includes(url)) e.respondWith(caches.open(id).then(c => c.match(url)).then(r => r || fetch(e.request)));
  });
}

export function renderProject({name,kind,sector,city,products,observation,locale,offline=false}) {
  sector ??= kind === 'association' ? 'association' : 'services';
  if (!Object.hasOwn(missions,sector) || typeof name !== 'string' || !name.trim() ||
      !Array.isArray(products) || !products.length || products.some(p => !['site','app'].includes(p))) {
    throw new TypeError('Organisation, activité et produits requis');
  }
  const m = missions[sector];
  const lang = /^fr(?:-[A-Z]{2})?$/.test(locale) ? locale : 'fr';
  const decisions = m.choices[0].map((x,i) => m.choices[1].map((y,j) => m.decide([i,j],[x,y])));
  const files = {};
  for (const product of new Set(products)) {
    const desk = product === 'app';
    const switchTo = desk ? 'site' : 'app';
    const file = path => product+'/'+path;
    const show = typeof observation === 'string' ? observation.trim() : '';
    const canCache = desk && offline === true;
    files[file('icon.svg')] = motif(sector,m.ink,m.accent);
    files[file('style.css')] = stylesheet(m.ink,m.accent);
    files[file('index.html')] = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="${m.ink}">
<title>${escapeHTML(name)} · ${desk ? m.desk : m.label}</title>
<link rel="icon" href="./icon.svg"><link rel="stylesheet" href="./style.css">
${desk ? '<link rel="manifest" href="./manifest.webmanifest">' : ''}
<script src="./main.js" defer></script></head>
<body>
<header><div class="brand"><img src="./icon.svg" alt=""><div>${escapeHTML(name)}<small>${escapeHTML(city || m.label)}</small></div></div><div class="notice">Simulation · Données fictives</div></header>
<main>
<section class="intro"><span class="kicker">${desk?'Application équipe':m.label}</span>
<img class="art" src="./icon.svg" alt="">
<h1>${desk?m.desk:m.title}</h1>
<p>${desk?'Modifiez la demande fictive pour vérifier la réponse préparée par IAO. Votre équipe garde la décision finale.':m.lead}</p>
</section>
<section>
<span class="kicker">${desk?'IAO · Aide à la décision':'Exemple interactif'}</span>
<h2>${desk?'Dossier à examiner':'Votre demande'}</h2>
<noscript>Activez JavaScript pour essayer cette simulation locale.</noscript>
<form>${formFields(m)}<div class="controls"><button type="submit">${desk?m.review:m.action}</button><button type="reset">Réinitialiser</button></div></form>
<div role="status" aria-live="polite" aria-atomic="true"><div id="result" hidden><h3 id="heading"></h3><p id="answer"></p><p id="next"${desk?'':' hidden'}></p></div></div>
${products.includes(switchTo)?'<div class="switch"><a id="switch" href="../'+switchTo+'/index.html">'+(desk?'Voir le site visiteur':'Voir l’application de l’équipe')+' →</a></div>':''}
${desk && show ? '<aside><strong>Observation à confirmer</strong><p>'+escapeHTML(show)+'</p></aside>':''}
</section>
</main>
<footer><span>PURAMA / IAO</span><p>Aucun envoi, paiement ou engagement.</p></footer>
</body></html>`;
    files[file('main.js')] = '('+interact.toString()+')('+JSON.stringify(decisions)+');\n';
    if (desk) {
      files[file('manifest.webmanifest')] = JSON.stringify({
        name: name.trim(), short_name: Array.from(name.trim()).slice(0,24).join(''),lang,
        id:'./', start_url:'./index.html',scope:'./',display:'standalone',
        background_color:'#f6f5ee',theme_color:m.ink,
        icons:[{src:'./icon.svg',type:'image/svg+xml',sizes:'any',purpose:'any'}],
      });
      if (canCache) {
        files[file('main.js')] += "if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');\n";
        const hash = createHash('sha256');
        for (const [key,value] of Object.entries(files)) if (key.startsWith('app/')) hash.update(value);
        files[file('sw.js')] = '('+setupOffline.toString()+')("'+hash.digest('hex')+'");\n';
      }
    }
  }
  return files;
}
