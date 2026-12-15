// Local, synthetic example only. No real order, provider, or persisted consent.
import {motif, sectorColors} from './render.mjs';

function simulate() {
  const get=id=>document.getElementById(id);
  const surfaces=['site','app'];
  const labels={site:'le site',app:'l’application'};
  const picks=()=>surfaces.filter(id=>get(id).checked);
  const name=selection=>selection.map(id=>labels[id]).join(' et ');
  let published=[];
  let preview='site';
  let mode='proposal';

  function paint() {
    const chosen=picks();
    const active=published.length>0;
    const changed=chosen.join()!==published.join();
    const visible=published.includes(preview);
    const draft=changed || mode==='proposal';
    const show=draft ? !chosen.length && !active || chosen.includes(preview) : visible;
    get('approve').disabled=!chosen.length || !changed;
    get('approve').textContent=active?'Confirmer la modification':'Accepter l’offre et diffuser';
    get('withdraw').hidden=!active;
    get('later').hidden=get('refuse').hidden=active;
    get('amount').textContent=active?'99,50 € HT':'199,00 € HT';
    get('billing').textContent=active?'Diffusion vérifiée dans la simulation':'Tarif habituel';
    get('preview').dataset.view=preview;
    get('placement').hidden=!show;
    get('visitor').textContent='';
    get('caption').textContent=show ? visible?'Diffusé ici dans la simulation':'Aperçu avant accord' :
      visible?'Aperçu après retrait':'Sans publicité';
    get('device').textContent=preview==='site'?'atelier.example.org':'Atelier du Lison';
    for(const id of surfaces) get('view-'+id).setAttribute('aria-pressed',String(id===preview));
    const status={
      proposal:'Aucune publicité en ligne. Choisissez où afficher l’encart.',
      later:'Décision reportée. Vous pourrez revenir dans Partenaires.',
      refuse:'Offre refusée. Vos deux supports restent sans publicité.',
      withdraw:'Publicité retirée. Les avantages déjà acquis sont conservés.',
      active:'Publicité diffusée sur '+name(published)+'.',
    };
    get('state').textContent=changed ? chosen.length ?
      'À confirmer sur '+name(chosen)+'. '+(active?'Diffusion actuelle sur '+name(published)+'.':'Aucune diffusion pour le moment.') :
      'Pour arrêter toute diffusion, choisissez « Retirer la publicité ».' : status[mode];
  }
  for(const id of surfaces) {
    get(id).addEventListener('change',()=>{
      preview=get(id).checked?id:picks()[0]||id;
      paint();
    });
    get('view-'+id).addEventListener('click',()=>{preview=id;paint();});
  }
  get('approve').addEventListener('click',()=>{
    if(!picks().length) return;
    published=picks();
    preview=published.includes(preview)?preview:published[0];
    mode='active';
    paint();
    get('state').focus({preventScroll:true});
  });
  for(const id of ['later','refuse','withdraw']){
    get(id).addEventListener('click',()=>{
      if(published.length && id!=='withdraw') return;
      mode=id;
      published=[];
      for(const field of surfaces)get(field).checked=false;
      paint();
      get('state').focus({preventScroll:true});
    });
  }
  for(const link of document.querySelectorAll('#placement a')){
    link.addEventListener('click',event=>{
      event.preventDefault();
      get('visitor').textContent='Ce lien présenterait l’offre au visiteur et attribuerait un achat admissible à l’atelier. Aucun clic enregistré.';
    });
  }
  paint();
}

const styles=`
*{box-sizing:border-box}
:root{color-scheme:light;--ink:#19332c;--soft:#445f55;--line:#cbd2c8;--gold:#eab35d;--paper:#f8f7f1}
body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
[hidden]{display:none!important}
h1,h2,p,figure,fieldset,legend{margin:0;padding:0;border:0}
button,input{font:inherit;color:inherit;cursor:pointer}
button{border:none;background:none;min-height:44px;padding:8px 14px;font-weight:630;line-height:1.28;border-radius:8px}
button:disabled{background:#dce1d8;color:#496056;cursor:default}
button:not(:disabled):hover{background:#e2e8de}
:focus-visible{outline:3px solid #1855a0;outline-offset:4px}
#state:focus{outline:none}
.wrap{width:min(1176px,90%);margin:auto}
.top,.identity,.views,.head,.strip,.account,.bill,.secondary,.window,.workshop,.device-line{display:flex;align-items:center}
.top,.head,.account,.bill,.window{justify-content:space-between}
.top{border-bottom:1px solid var(--line);padding:17px 0;gap:14px}
.identity{gap:10px;font-weight:780;letter-spacing:.13em;font-size:.96rem;white-space:nowrap;flex-shrink:0}
.identity svg{width:30px}
.sim{font-size:.83rem;color:var(--soft);text-align:right}
.head{padding:clamp(24px,3vw,44px) 0;gap:20px}
.eyebrow{font-size:.72rem;text-transform:uppercase;letter-spacing:.13em;font-weight:740;color:var(--soft)}
h1,h2,.workshop strong{font-family:Georgia,serif;font-weight:400;text-wrap:balance;line-height:1.07;letter-spacing:-.043em}
h1{font-size:clamp(2.4rem,4.2vw,4rem);margin:7px 0 15px}
.strip{flex-wrap:wrap;gap:4px 16px;font-size:.93rem}
.strip span:before{content:'✓';margin-right:6px;color:#186542;font-weight:800}
.account{align-items:flex-start;flex-direction:column;gap:3px;border-left:1px solid var(--line);padding-left:26px;font-size:.9rem;color:var(--soft)}
.account b{font-size:1.45rem;color:var(--ink);font-variant-numeric:tabular-nums}
main{border-block:1px solid var(--line);padding:clamp(22px,3vw,38px) 0;display:grid;grid-template-columns: minmax(0,.84fr) minmax(0,1.16fr);grid-template-areas:'intro example' 'choice example' 'confirm example';gap:18px clamp(28px,5vw,72px);align-items:start}
.offer{grid-area:intro}
h2{font-size:clamp(1.95rem,3vw,2.85rem);margin:9px 0 13px}
.offer p:not(.eyebrow){font-size:.97rem}
.explain,.note,.bill small,.status,.caption,#visitor,.extras,footer{font-size:.875rem;line-height:1.48;color:var(--soft)}
.explain{margin-top:9px}
.choice{grid-area:choice;min-width:0}
legend{font-weight:680;margin-bottom:8px}
.options{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.options label{background:white;border:1px solid #8a9b91;display:flex;align-items:center;gap:10px;cursor:pointer;min-height:51px;border-radius:10px;padding:10px 12px;font-weight:600;line-height:1.3}
.options label:has(:checked){background:#e0ede1;border-color:#1d563c;box-shadow:inset 0 0 0 1px #1d563c}
.options input{width:20px;height:20px;accent-color:var(--ink);margin:0;flex-shrink:0}
.options label:hover{border-color:var(--ink)}
.confirm{grid-area:confirm}
.bill{gap:12px;padding:14px 0;border-top:1px solid var(--line)}
.bill small{display:block}
#amount{font-weight:680;font-size:1.22rem;font-variant-numeric:tabular-nums;white-space:nowrap}
#approve{width:100%;min-height:50px}
#approve:enabled,.views [aria-pressed=true]{background:var(--ink);color:#fff}
#approve:enabled:hover,.views [aria-pressed=true]:hover{background:#305747}
.secondary{justify-content:center;gap:6px;flex-wrap:wrap;font-size:.92rem;margin:3px 0}
.secondary button{text-decoration:underline;text-underline-offset:4px}
.status{min-height:2.96em;text-align:center}
.example{grid-area:example;background:#ebece4;border-radius:20px;padding:clamp(14px,2.5vw,32px);width:100%;min-width:0}
.window{gap:10px;flex-wrap:wrap;margin-bottom:18px}
.views{background:white;border-radius:10px;padding:3px;gap:2px;font-size:.895rem}
.device{margin:auto;box-shadow:0 12px 32px #1b392917;border-radius:13px;background:#fff;overflow:hidden}
.device-line{background:#f7f8f6;padding:11px 15px;justify-content:center;border-bottom:1px solid var(--line);gap:8px;font-size:.75rem;color:#486357}
.device-line svg{width:13px;height:14px}
.workshop{padding:clamp(16px,2.2vw,30px);justify-content:space-between;background:#19332c;color:white;gap:12px}
.workshop strong{display:block;font-size:clamp(1.65rem,2.6vw,2.15rem);margin:5px 0}
.workshop small{display:block;color:#ffca78;font-size:.75rem;letter-spacing:.1em;text-transform:uppercase;font-weight:680}
.workshop svg{width:clamp(65px,8vw,112px);flex-shrink:0}
.workshop p{color:#e1e9e4;font-size:.9rem}
.extras{display:flex;flex-wrap:wrap;gap:6px 20px;justify-content:space-between;padding:15px 20px;font-size:.8rem}
#preview[data-view=app] .device{width:min(100%,372px);border:5px solid var(--ink);border-radius:26px}
#preview[data-view=app] .workshop svg{width:68px}
#preview[data-view=app] .workshop{padding:20px 14px}
#preview[data-view=app] .workshop strong{font-size:1.7rem}
#preview[data-view=app] .extras{padding:14px 12px}
#placement{container-type:inline-size}
#preview .p-offer{max-width:100%;margin-bottom:0}
#visitor:not(:empty){margin-top:14px}
.caption{margin-top:17px;font-weight:650;text-align:center}
footer{padding:19px 0 32px;display:grid;gap:8px}
summary{font-weight:660;cursor:pointer;padding:11px 0}
details p{max-width:83ch;margin-bottom:10px}
@media(max-width:900px){
 .wrap{width:min(92%,660px)}
 .head{align-items:flex-start;flex-direction:column;gap:14px}
 .account{flex-direction:row;align-items:baseline;gap:4px 13px;flex-wrap:wrap;border:0;padding:0}
 .account b{font-size:1rem}
 main{grid-template-columns:minmax(0,1fr);grid-template-areas:'intro' 'choice' 'example' 'confirm';gap:20px}
 .status{min-height:0}
 .example{padding:18px}
 .workshop svg{width:76px}
}
@media(max-width:480px){
 .wrap{width:90%}
 .top{padding:12px 0}
 .identity{gap:6px;font-size:.84rem}
 .identity svg{width:24px}
 .sim{font-size:.76rem}
 .head{gap:11px}
 .strip{font-size:.875rem;gap:4px 9px}
 h1{font-size:2.15rem}
 .account{font-size:.85rem}
 .options label{padding:9px;gap:8px;font-size:.93rem}
 .example{padding:0;background:transparent}
 .window{margin-bottom:13px}
 .device{border:1px solid var(--line)}
 .bill{padding-top:0;border:0;flex-wrap:wrap;gap:4px 10px}
 #amount{font-size:1.14rem}
 .workshop small{font-size:.68rem}
 .workshop svg{width:60px}
 .extras{padding:13px 15px}
 .secondary button{padding-inline:10px}
}
@media(forced-colors:active){button,.options label,.views [aria-pressed=true]{border:1px solid ButtonText}.views [aria-pressed=true]{outline:2px solid Highlight}}
`;

// Both fragments come exclusively from the trusted sample campaign renderer.
// Replace the attribution link at build time, before the document is opened.
export function renderAftercare({html,css}) {
  const offer=html.replace(/<a\b[^>]*>/gi,'<a href="#visitor">')
    .replace(/<aside\b[^>]*>/i,tag=>tag.replace(/\s+hidden(?:="[^"]*")?/i,''));
  const {ink,accent}=sectorColors('atelier');
  const wheel=motif('atelier',ink,accent).replace('<svg ','<svg aria-hidden="true" ');
  const petals=Array.from({length:6},(_,i)=>'<ellipse rx="6" ry="15" transform="rotate('+30*i+')"/>').join('');
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Atelier du Lison · Partenaires PURAMA · Démonstration</title>
<style>${styles}\n${css}</style></head>
<body><div class="wrap">
<header>
<div class="top">
<div class="identity"><svg aria-hidden="true" viewBox="-17 -17 34 34" fill="none" stroke="currentColor" stroke-width="1.25">${petals}</svg>PURAMA</div>
<span class="sim">Démo hors ligne · Aucun débit</span>
</div>
<div class="head"><div><p class="eyebrow">Atelier du Lison · Frasne</p>
<h1>Votre atelier est en ligne.</h1>
<div class="strip"><span>Site publié</span><span>Application web publiée</span><span>IAO prêt à trier les devis</span></div></div>
<div class="account"><span>Paiement simulé · 1ᵉʳ mois</span><b>99,50 € HT</b><span>Remise de bienvenue de 50 % incluse</span></div></div>
</header>
<main>
<section class="offer"><p class="eyebrow">Partenariat facultatif</p>
<h2>Votre prochain mois à moitié prix.</h2>
<p>Affichez l’encart PURAMA en bas de page jusqu’au 15 février 2027. Après vérification, votre hébergement passe de <strong>199 € à 99,50 € HT</strong> pour la mensualité du 15 janvier.</p>
<div class="explain">Une seule remise, même sur les deux supports. Elle ne se cumule pas avec celle de bienvenue. Votre lien personnel peut aussi rapporter une commission sur les ventes admissibles, après remboursements, au taux prévu par ONE.</div>
</section>
<fieldset class="choice"><legend>Où souhaitez-vous diffuser l’encart ?</legend>
<div class="options"><label><input id="site" type="checkbox" autocomplete="off">Site web</label><label><input id="app" type="checkbox" autocomplete="off">Application</label></div>
</fieldset>
<figure id="preview" class="example" data-view="site">
<div class="window"><span class="eyebrow">Vue visiteur · Démo</span>
<div class="views" role="group" aria-label="Choisir l’aperçu"><button id="view-site" aria-pressed="true">Site</button><button id="view-app" aria-pressed="false">Application</button></div></div>
<div class="device">
<div class="device-line"><svg aria-hidden="true" viewBox="0 0 14 16" stroke="currentColor" stroke-width="1.4" fill="none"><path d="M4 7V5a3 3 0 0 1 6 0v2"/><rect x="2" y="7" width="10" height="8" rx="2"/></svg><span id="device">atelier.example.org</span></div>
<div class="workshop"><div><small>Cycles · Frasne</small><strong>Atelier du Lison</strong><p>Révision et réparation sur rendez-vous.</p></div>${wheel}</div>
<div class="extras"><span>Du mardi au samedi</span><span>9 h – 18 h</span></div>
<div id="placement">${offer}</div></div>
<figcaption id="caption" class="caption">Aperçu avant accord</figcaption><p id="visitor" role="status"></p>
</figure>
<section class="confirm" aria-label="Décider du partenariat">
<div class="bill"><div>Prochaine mensualité<small id="billing">Tarif habituel</small></div><strong id="amount">199,00 € HT</strong></div>
<button id="approve" disabled>Accepter l’offre et diffuser</button>
<div class="secondary"><button id="later">Plus tard</button><button id="refuse">Refuser</button><button id="withdraw" hidden>Retirer la publicité</button></div>
<p class="status" id="state" role="status" tabindex="-1">Aucune publicité en ligne. Choisissez où afficher l’encart.</p>
</section>
</main>
<footer><details><summary>Encaissements et paiements délégués</summary>
<p>Pour encaisser vos ventes, validez votre identité et votre compte de versement auprès du prestataire de paiement. IAO ne peut payer pour vous que dans les limites d’un mandat distinct et avec les validations demandées par la banque.</p></details>
<p>Atelier fictif. Exemple avec un abonnement entièrement admissible. Aucun achat attribué, paiement ni changement réel. Vos choix s’effacent à la fermeture.</p>
</footer></div><script>(${simulate.toString()})();</script></body></html>`;
}
