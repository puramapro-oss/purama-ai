// The only fields rendered are the approved product, customer-facing conditions
// and an existing opaque ONE attribution link. No browser storage or beacon.
const css = `
.p-offer{container-type:inline-size;display:block;margin:0 auto 1.4rem;padding:0;border:0;width:100%;font:400 1rem/1.45 system-ui,sans-serif;overflow-wrap:anywhere}
body>.p-offer{width:min(1080px,92%)}
.p-offer .p-ribbon{display:flex;flex-direction:column;align-items:flex-start;gap:15px;position:relative;isolation:isolate;overflow:hidden;padding:24px;border-radius:16px;background:radial-gradient(ellipse at 116% 2%,#414788 0%,transparent 63%),#151c39;color:white}
.p-offer .p-orbit{position:absolute;height:170px;width:170px;right:-48px;top:-40px;z-index:-1;color:#fac799;opacity:.65}
.p-offer .p-sun{fill:#ffca91;stroke:none}
.p-offer .p-word{font:650 .73rem/1.5 system-ui,sans-serif;letter-spacing:.11em;text-transform:uppercase;color:#ffd2a7;display:block;margin:0 62px 12px 0}
.p-offer .p-head{display:block;color:white;font:500 clamp(1.48rem,5cqi,1.9rem)/1.13 Georgia,serif;letter-spacing:-.02em;text-wrap:balance;max-width:28ch;margin:0 0 8px}
.p-offer .p-note{display:block;color:#e3e7fb;font:400 .83rem/1.5 system-ui,sans-serif;max-width:62ch;margin:0}
.p-offer a{font:650 .94rem/1.35 system-ui,sans-serif;background:#ffd2a7;color:#151c39;text-decoration:none;padding:13px 18px;min-height:46px;display:inline-flex;align-items:center;gap:1em;justify-content:center;border-radius:30px}
.p-offer a:hover{background:#ffe5cb;text-decoration:underline;text-underline-offset:.2em}
.p-offer a:focus-visible{outline:3px solid white;outline-offset:4px}
@container(max-width:27rem){
 .p-offer .p-ribbon{padding:20px}
 .p-offer .p-orbit{width:72px;height:72px;top:-8px;right:-8px}
 .p-offer .p-word{font-size:.7rem;letter-spacing:.07em;margin-right:43px;min-height:30px}
}
@container(min-width:42rem){
 .p-offer .p-ribbon{flex-direction:row;align-items:center;gap:26px;padding:26px 30px}
 .p-offer .p-orbit{position:static;flex:0 0 105px;width:105px;height:105px;opacity:1}
 .p-offer .p-word{margin:0 0 6px}
 .p-offer a{margin-left:auto;flex-shrink:0}
}
@media(prefers-reduced-motion:no-preference){.p-offer a span{transition:transform .19s ease-out}.p-offer a:hover span{transform:translate(2px,-2px)}}
@media(forced-colors:active){.p-offer a,.p-offer .p-ribbon{border:2px solid ButtonText}.p-offer .p-orbit{display:none}}
@media print{.p-offer{display:none}}
`;
const orbit = '<svg class="p-orbit" aria-hidden="true" viewBox="0 0 120 120" stroke="currentColor" fill="none" stroke-width="1">'+
  '<circle cx="60" cy="60" r="52" stroke-opacity=".4"/><circle class="p-sun" cx="60" cy="60" r="15"/>'+
  Array.from({length:9},(_,i)=>'<ellipse cx="60" cy="60" rx="45" ry="18" transform="rotate('+20*i+' 60 60)"/>').join('')+
  '<circle class="p-sun" cx="104" cy="32" r="3.5"/></svg>';

export function placementPreview({product,percent,months}, url, endsAt) {
  if(typeof product!=='string'|| !/^PURAMA(?: [A-Za-z0-9À-ÿ-]+){0,4}$/.test(product) ||
     !Number.isInteger(percent)||percent<=0||percent>=100||!Number.isInteger(months)||months<1||months>12 ||
     typeof url!=='string'||!/^https:\/\/[a-z\d.-]+\/(?:affiliate\?ref=[a-zA-Z0-9_-]{16,200}|go\/[a-zA-Z0-9_-]{1,160})$/.test(url))
    throw new TypeError('Invalid creative');
  const end=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',
    minute:'2-digit',timeZone:'UTC'}).format(new Date(endsAt));
  const duration=months===1?'le premier mois':'les '+months+' premiers mois';
  const html=`<aside class="p-offer" aria-label="Publicité PURAMA"><div class="p-ribbon">${orbit}
  <div><span class="p-word">Publicité · ${product}</span>
  <strong class="p-head">−${percent} % ${duration} sur ${product}</strong>
  <span class="p-note">Pour les nouveaux abonnés éligibles, avant le ${end} UTC.</span>
  <span class="p-note">L’éditeur bénéficie d’une remise et peut recevoir une commission via ce lien.</span></div>
  <a href="${url}" rel="sponsored nofollow noopener noreferrer">Voir l’offre <span aria-hidden="true">↗</span></a></div></aside>`;
  return {html,css};
}
function mount(html,from,until) {
  const valid=()=>Date.now()>=from && Date.now()<until;
  if(!valid()||document.querySelector('.p-offer'))return;
  document.body.insertAdjacentHTML('beforeend',html);
  const el=document.querySelector('.p-offer');
  let timer;
  function refresh(){
    clearTimeout(timer);
    if(!valid()){el.remove();return;}
    timer=setTimeout(refresh,Math.min(86400000,Math.max(1,until-Date.now())));
  }
  el.addEventListener('click',event=>{if(!valid()){event.preventDefault();refresh();}});
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',refresh);
  refresh();
}
export const tag='<link rel="stylesheet" href="./partner.css"><script defer src="./partner.js"></script>';
export function decorate(files, agreement){
  const {visitor,affiliateUrl,endsAt,startsAt,surfaces}=agreement;
  const {html}=placementPreview(visitor,affiliateUrl,endsAt);
  const script='('+mount.toString()+')('+JSON.stringify(html)+','+Date.parse(startsAt)+','+Date.parse(endsAt)+');\n';
  const result={...files};
  for(const p of surfaces){
    result[p+'/index.html']=files[p+'/index.html'].replace('</head>',tag+'</head>');
    result[p+'/partner.js']=script;
    result[p+'/partner.css']=css;
  }
  return result;
}
