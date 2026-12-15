import {createHash} from 'node:crypto';
import {motif, sectorColors} from './render.mjs';

const editions = {
  atelier:     {paper:'#f7f4e9',type:'sans',radius:8},
  association: {paper:'#f1f5ea',type:'serif',radius:26},
  boutique:    {paper:'#fbf2ec',type:'serif',radius:4},
  services:    {paper:'#edf3f7',type:'sans',radius:16},
};
const hash = data => createHash('sha256').update(data).digest('hex');
const reference = id => typeof id === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(id);

function check(condition, reason) {
  if (!condition) throw new TypeError('Invalid design: '+reason);
}
function exact(data, keys) {
  check(data && Object.getPrototypeOf(data) === Object.prototype &&
    Reflect.ownKeys(data).length === keys.length &&
    keys.every(k=>Object.hasOwn(data,k) && Object.hasOwn(Object.getOwnPropertyDescriptor(data,k),'value')), 'schema');
}

function scope(products) {
  check(Array.isArray(products) && products.length > 0 && products.length <= 2 &&
    new Set(products).size === products.length && [...products].every(p => p === 'app' || p === 'site'), 'products');
  return [...products].sort().join('/');
}

// The server supplies a current, revocation-filtered snapshot of its private
// approvals. The public profile may only reference an ID, never supply a row.
// SHA-256 binds exact bytes. It does not grant a license or authenticate a vendor.
function approved(profile, registry) {
  check(reference(profile.designRef) && registry instanceof Map, 'reference');
  const row = registry.get(profile.designRef);
  exact(row, ['approvalRef','origin','products','source','licenseRef','sha256','json']);
  check(reference(row.approvalRef) && row.approvalRef === profile.approvalRef &&
    typeof row.origin === 'string' && row.origin.startsWith('https://') &&
    row.origin === profile.origin && scope(row.products) === scope(profile.products), 'scope');
  check(['client','horizonx'].includes(row.source) && reference(row.licenseRef), 'license');
  check(typeof row.json === 'string' && Buffer.byteLength(row.json) <= 4096 &&
    hash(row.json) === row.sha256, 'digest');
  // Flat schema. No permitted token contains a colon, so a sixth separator
  // would also indicate a repeated key that JSON.parse would silently discard.
  const keys=['ink','accent','paper','type','radius'];
  check(row.json.split(':').length === keys.length+1, 'token count');
  const tokens = JSON.parse(row.json);
  exact(tokens, keys);
  check(['serif','sans'].includes(tokens.type) && Number.isInteger(tokens.radius) &&
    tokens.radius >= 0 && tokens.radius <= 32, 'type or radius');
  return {tokens,source:row.source,sha256:row.sha256};
}

function luminance(color) {
  check(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color), 'sRGB');
  const linear = [1,3,5].map(i=>{
    const v = Number.parseInt(color.slice(i,i+2),16) / 255;
    return v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4;
  });
  return 0.2126*linear[0]+0.7152*linear[1]+0.0722*linear[2];
}

// Original sector-specific line art. No customer paths, URLs, markup, fonts
// or code can enter this surface. Keep it decorative with an empty HTML alt.
function illustration(sector,{ink,accent}) {
  const spokes=Array.from({length:12},(_,i)=>
    '<path transform="rotate('+i*30+')" d="M0 0V-45"/>').join('');
  const wheel=x=>`<g transform="translate(${x} 131)">
    <circle r="50" fill="${ink}" stroke-width="5"/><g stroke-width="1">${spokes}</g>
    <circle r="6" fill="${ink}"/></g>`;
  const linework={
    atelier:`
      <path d="M4 122L103 28L167 77L253 9L369 101L426 41L477 85M83 47L105 53L118 41L136 54M227 30L253 44L273 26" opacity=".6"/>
      <circle cx="360" cy="33" r="20" fill="${accent}"/>
      <path d="M14 182H465M23 148H94M49 159H107M393 160H457" stroke-width="2"/>
      ${wheel(158)}${wheel(330)}
      <g stroke-width="5"><path d="M158 131L213 66L303 66L236 131H158M236 131L204 42M330 131L291 31H317Q341 31 328 46"/>
      <path d="M185 40H221M236 131L249 148H262"/><circle cx="236" cy="131" r="12" fill="${ink}"/></g>`,
    association:`
      <circle cx="389" cy="52" r="31" fill="${accent}"/>
      <path d="M4 155Q105 67 220 157T476 120M3 171Q111 104 213 167T477 140M6 183Q120 129 211 178M264 142Q372 39 477 106M278 154Q379 66 477 120"/>
      <path d="M232 162Q247 103 225 52M234 130L167 81M238 103L303 61" stroke-width="5"/>
      <path fill="${accent}" d="M226 81Q161 38 203 4Q250 7 226 81ZM214 117Q146 125 123 61Q196 47 214 117ZM254 99Q264 32 337 37Q326 99 254 99Z"/>
      <path stroke="${ink}" d="M225 77L206 25M212 115L149 78M255 98L307 54"/>
      <path d="M32 123Q33 74 75 84Q74 112 32 123ZM65 106L65 60M65 76Q30 74 25 43Q60 46 65 76Z"/>`,
    boutique:`
      <g transform="translate(90 104) rotate(-17)">
       <rect x="-53" y="-62" width="147" height="133" rx="4"/>
       <rect x="-42" y="-51" width="125" height="111" rx="2"/>
       <path d="M-21 -23H61M-21 -12H24M-21 23H32M-21 34H10"/>
      </g>
      <g transform="translate(370 102) rotate(12)">
       <rect x="-88" y="-49" width="176" height="98" fill="${ink}"/>
       <path d="M-88 -49L0 14L88 -49M-88 49L-10 7M88 49L10 7"/>
       <circle cy="14" r="15" fill="${accent}"/>
      </g>
      <g transform="translate(226 97) rotate(5)">
       <rect x="-64" y="-83" width="128" height="166" fill="${ink}" rx="7" stroke-width="4"/>
       <path d="M-44 -82V83M-52 -82V83M35 -82V83M-53 72H62"/>
       <rect x="-25" y="-56" width="45" height="41"/><path d="M-15 -44H10M-15 -33H4"/>
      </g>`,
    services:`
      <path d="M4 177H476M36 177V74H122V177M57 77V177M84 77V177M148 177V45L235 7L304 45V177M149 45H304M235 7V177M153 109L235 74L303 109M372 177V92M395 177V92M419 177V92"/>
      <path d="M336 177V94Q336 34 395 34T454 94V177M339 94H452M166 177V114L234 84" stroke-width="4"/>
      <circle cx="67" cy="35" r="19" fill="${accent}"/>
      <path d="M4 187H477M76 196H391" opacity=".55"/>`,
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 200"><g fill="none" stroke="${accent}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${linework[sector]}</g></svg>`;
}

function style({ink,accent,paper,type,radius}) {
  const heading = type === 'serif' ? 'Georgia,serif' : 'system-ui,sans-serif';
  return `
:root{--ink:${ink};--paper:${paper};--accent:${accent};--edge:${radius}px}
body{padding-inline:env(safe-area-inset-left,0px) env(safe-area-inset-right,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
main,.intro{border-radius:var(--edge)}
main{grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);align-items:start;box-shadow:none}
header,.brand,nav,footer{min-width:0;flex-wrap:wrap}
.brand{flex-wrap:nowrap;max-width:100%}
.brand img{flex:none}
.brand div,footer span{min-width:0;max-width:100%}
nav a,.intro .action,article h3 a{max-width:100%;min-height:44px}
main .intro .art{position:static;display:block;width:100%;height:auto;aspect-ratio:12/5;margin:clamp(16px,2.4vw,36px) 0}
.intro{align-self:stretch}
main .intro h1{font-family:${heading};font-weight:${type==='serif'?500:700};line-height:1.08;letter-spacing:-.032em;font-size:clamp(2rem,4vw,3.8rem);margin:0 0 1.1rem;text-wrap:balance}
.intro p,.intro a,.intro .kicker{max-width:100%}
.intro p+p{border-top:1px solid var(--accent);margin-top:20px;padding-top:14px}
.intro .action{border-radius:min(var(--edge),14px);font-size:1rem;line-height:1.4;text-align:center;text-decoration:none}
#search{background:#fff;border:1px solid var(--ink);border-radius:min(var(--edge),12px);min-height:44px;font-size:max(1rem,16px)}
#count{margin-top:18px;font-variant-numeric:tabular-nums}
article{padding:10px 0 16px;margin-top:8px;line-height:1.6}
article h3{margin:0;font-size:clamp(1.1rem,1.7vw,1.35rem)}
article h3 a{padding:6px 0 12px;text-decoration-thickness:1px}
article p{max-width:64ch}
a,button,input{scroll-margin-block:1.25rem}
a:hover,button:hover{filter:none;text-decoration:underline;text-underline-offset:.2em}
a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.intro a:focus-visible{outline-color:var(--accent)}
@media(max-width:50rem){
 main{display:block}
 main .intro .kicker{padding-right:0}
 main .intro .art{width:min(100%,300px);margin:12px auto 16px}
 main section{padding:clamp(18px,5vw,36px)}
 header,footer{gap:4px;padding-block:12px}
 nav{column-gap:1rem}
}
@media(prefers-reduced-motion:no-preference){
 .intro .action{transition:transform 150ms ease-out}
 .intro .action:active{transform:translateY(1px)}
}
@media(prefers-reduced-motion:reduce){.intro .action{transition:none;transform:none}}
@media(forced-colors:active){
 button,.intro .action{border:2px solid ButtonText}
 [aria-pressed=true]{border:3px double Highlight}
 a:focus-visible,button:focus-visible,input:focus-visible,.intro a:focus-visible{outline-color:Highlight}
}
`;
}

export function resolveArt(profile, registry) {
  const sector=profile.sector;
  check(typeof sector==='string' && Object.hasOwn(editions,sector), 'sector');
  const defaults={...sectorColors(sector),...editions[sector]};
  const selection=Object.hasOwn(profile,'designRef') ? approved(profile,registry) :
    {tokens:defaults,source:'local',sha256:hash(JSON.stringify(defaults))};
  const {tokens,source,sha256}=selection;
  const {ink,accent,paper}=tokens;
  const dark=luminance(ink);
  for(const light of [paper,accent,'#ffffff']) {
    check((luminance(light)+0.05)/(dark+0.05)>=4.5,'contrast');
  }
  return Object.freeze({ink,accent,paper,source,sha256,
    css:style(tokens),icon:motif(sector,ink,accent),artwork:illustration(sector,tokens)});
}
