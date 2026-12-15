/**
 * Server-only handoff. Input is a trusted snapshot from CRM, registry, approval
 * and ONE, never a request body. No client-controlled prices, mandates or URLs.
 * Uses existing outreach locks. No send, charge, public deploy or contact log.
 */
import {createHash, randomUUID} from 'node:crypto';
import {writeFile,readFile,link,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {parseSirene} from '../../../supabase/functions/insee-verify-siret/sirene.ts';
import {auditPresence} from './evidence.mjs';
import {quoteProject} from './quote.mjs';
import {renderProject} from './render.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clean=(s,max=120)=>typeof s==='string' && s.length<=max && !!s.trim() &&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s);
const eqName=(a,b)=>clean(a)&&clean(b)&&a.trim().normalize('NFC').toLowerCase()===b.trim().normalize('NFC').toLowerCase();
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const blocked=reason=>({state:'blocked',reason});
function time(iso) {
  const ms=Date.parse(iso);
  if (!Number.isFinite(ms) || ![new Date(ms).toISOString(),new Date(ms).toISOString().replace('.000Z','Z')].includes(iso)) return NaN;
  return ms;
}
function idFor(reg) {
  if(reg?.country!=='FR') return null;
  if(reg.type==='sirene' && /^\d{14}$/.test(reg.id)) return 'FR:siren:'+reg.id.slice(0,9);
  if(reg.type==='rna' && /^W\d{9}$/.test(reg.id)) return 'FR:rna:'+reg.id;
  return null;
}
function registryCheck(reg,p,now) {
  const age=time(now)-time(reg.observedAt);
  if(!(age>=0 && age<86400000))return false;
  if(reg.type==='sirene'){
    const match=parseSirene(reg.payload,reg.id,now.slice(0,10));
    return match.registryEligible===true && eqName(match.etablissement?.denominationUniteLegale,p.name);
  }
  // An RNA attestation comes from the approved register importer, not a scraped form.
  return p.type==='association' && reg.active===true && reg.publicUse===true &&
    eqName(reg.name,p.name) && /^https:\/\/(?:www\.)?(?:journal-officiel\.gouv\.fr|data\.gouv\.fr)\//.test(reg.source);
}

function cover(name,report,quote){
  const money=n=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:quote.currency}).format(n/100);
  const links=quote.products.map(p=>'<a href="./'+p+'/index.html">'+(p==='site'?'Voir le site':'Essayer l’application')+' →</a>').join('');
  const limits=quote.hosting.mode==='included'?'Hébergement prévu sous réserve de validation. '+quote.hosting.storageMB+' Mo de stockage et '+quote.hosting.trafficMB+' Mo de trafic selon le forfait.':'Hébergement externe à confirmer séparément.';
  const scope=quote.custom?'<p>Dont '+money(quote.customNet+quote.customTax)+' TTC pour « '+escape(quote.custom.scope)+' », uniquement sur devis accepté.</p>':'<p>Aucun frais de création séparé dans cette estimation.</p>';
  const terms=quote.subscription==='new'?
    '<p>'+(quote.discountNet?'Remise de 50 % sur la première mensualité. ':'')+'Abonnement au renouvellement, '+money(quote.renewalTotal)+' TTC par mois.</p>':
    '<p>Aucun nouvel abonnement facturé pour les droits existants ou financés.</p>';
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aperçu privé · ${escape(name)}</title><style>body{background:#f6f5ee;color:#153a33;font:1rem/1.55 system-ui;max-width:48rem;margin:auto;padding:5vmin;overflow-wrap:anywhere}
h1{font-size:clamp(2rem,7vw,4rem);line-height:1.04;letter-spacing:-.04em}small{font-weight:bold}nav{display:flex;gap:.8rem;flex-wrap:wrap;margin:2rem 0}a{padding:.9rem 1.15rem;border-radius:.65rem;background:#153a33;color:white;font-weight:650;text-decoration:none}
section{padding:1.2rem;background:white;border-radius:1rem}h2{font-size:1.28rem;margin-top:0}</style>
<main><small>PURAMA / IAO · APERÇU PRIVÉ</small><h1>${escape(name)}</h1>
<p>Explorez le parcours avec des données fictives. Aucun envoi ni engagement.</p>
<nav>${links}</nav><h2>À vérifier avec votre équipe</h2>
<ul>${report.suggestions.map(s=>'<li>'+escape(s)+'</li>').join('')}</ul>
<section><h2>Estimation · première facture de ${money(quote.firstTotal)} TTC</h2>
<p>${money(quote.firstNet)} HT + ${money(quote.firstTax)} de taxes.</p>${terms}${scope}
<p>${limits}</p><small>Estimation valable jusqu’au ${new Date(quote.expiresAt).toLocaleString('fr-FR',{timeZone:'UTC'})} UTC. Aucun paiement ici.</small></section></main></html>`;
}

function bundle(owner,subject,expiresAt,files){
  return {owner,subject,expiresAt,files};
}

export function prepare(input,now=new Date().toISOString()){
  const {prospect:p,owner,registry:reg,grant,commerce,sector,city,products}=input;
  const org=idFor(reg);
  if(!clean(owner)||!clean(p?.id)||owner!==p.user_id||!org||!clean(p.name)||input.suppressed!==false||
     p.has_replied!==false||p.first_contact_at!==null||p.last_contact_at!==null||p.relance_count!==0||
     !['identified','ready_to_contact'].includes(p.status))return blocked('crm');
  if(!registryCheck(reg,p,now))return blocked('registry');
  const current=time(now), age=current-time(grant?.checkedAt);
  if(grant?.owner!==owner||grant.prospectId!==p.id||grant.beneficiaryId!==org||grant.recipient!==p.email||
     !clean(p.email,254)||!(/^[^@\s]+@[^@\s]+\.[^@\s]+$/).test(p.email)||grant.country!=='FR'|| grant.locale!=='fr-FR'||grant.channel!=='email'||grant.basis!=='approved-professional'||
     !clean(grant.evidenceId)||!(age>=0&&age<86400000)||!(time(grant.until)>current)||
     !Number.isInteger(grant.contactsTenDays)||grant.contactsTenDays<0||grant.contactsTenDays>=3)return blocked('grant');
  const report=auditPresence({website:p.website,pages:input.pages,app:input.app},now);
  if(p.status!=='ready_to_contact'||
     grant.previewRequested!==true) return {state:'diagnostic',report};
  if(commerce?.offer?.beneficiaryId!==org||commerce.catalog?.currency!=='EUR')return blocked('billing_identity');
  const quote=quoteProject({...commerce,products},now);
  if(quote.status!=='quoted')return {state:'review',reasons:quote.reasons};
  const files=renderProject({name:p.name,kind:p.type==='association'?'association':'entreprise',
    sector,city:clean(city)?city:'',products,observation:report.facts[0]?.text,locale:grant.locale});
  files['index.html']=cover(p.name,report,quote);
  const bytes=Object.values(files).reduce((n,s)=>n+Buffer.byteLength(s),0);
  if(quote.hosting.mode==='included'&&bytes>quote.hosting.storageMB*1000000)return blocked('storage');
  const expiresAt=new Date(Math.min(time(quote.expiresAt),time(grant.until),time(reg.observedAt)+86400000,
    time(grant.checkedAt)+86400000)).toISOString();
  const subject=hash([owner,org,p.id,p.email,p.type,p.website,grant.evidenceId,grant.seller,report,quote]);
  const data=bundle(owner,subject,expiresAt,files);
  return {state:'preview', ...data, version:hash(data), report, quote};
}

export function prepareBatch(inputs,now=new Date().toISOString()){
  if(!Array.isArray(inputs)||inputs.length>25)throw new RangeError('Discovery batch limit');
  const seen=new Set(), excluded=new Set();
  const key=x=>hash([x.owner,idFor(x.registry)]);
  // Suppression wins even if a reimport with another CRM id comes first.
  for(const x of inputs)if(x.suppressed!==false||x.prospect?.has_replied!==false||
    !['identified','ready_to_contact'].includes(x.prospect?.status)||x.prospect?.last_contact_at!==null)
    excluded.add(key(x));
  return inputs.map(x=>{
    const k=key(x);
    if(excluded.has(k))return blocked('suppressed_or_contacted');
    if(seen.has(k))return {state:'duplicate'};
    try{const item=prepare(x,now);if(item.state==='preview')seen.add(k);return item;}
    catch{return blocked('invalid_snapshot');}
  });
}

// Content-addressed immutable snapshots on an operator-owned private volume.
// No public document root. Only one writer can claim a given digest.
export async function persist(dir,r){
  const data=bundle(r.owner,r.subject,r.expiresAt,r.files);
  if(r.state!=='preview'||r.version!==hash(data))throw new Error('Rejected preview');
  const temp=join(dir,randomUUID()+'.tmp'), target=join(dir,r.version+'.json');
  await writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true});
  let created=true;
  try {await link(temp,target);}
  catch(e){if(e.code!=='EEXIST')throw e;created=false;}
  finally{await unlink(temp);}
  await restore(dir,r.owner,r.version);
  return {version:r.version,created};
}
export async function restore(dir,owner,version){
  if(!/^[a-f0-9]{64}$/.test(version))throw new Error('Invalid version');
  const saved=JSON.parse(await readFile(join(dir,version+'.json'),'utf8'));
  if(saved.owner!==owner||hash(saved)!==version)throw new Error('Snapshot mismatch');
  return saved.files;
}

export async function preview(dir,current,clock=()=>Date.now()){
  const {hostPreview}=await import('./host.mjs');
  const read=async()=>prepare(await current(),new Date(clock()).toISOString());
  const r=await read();
  if(r.state!=='preview')throw new Error('Private preview not admitted: '+r.state);
  await persist(dir,r);
  const files=await restore(dir,r.owner,r.version);
  const maxBytes=Math.min(32_000_000,(r.quote.hosting.trafficMB??32)*1_000_000);
  return hostPreview({files,expiresAt:r.expiresAt,maxBytes,clock,canRead:async()=>(await read()).version===r.version});
}

// Server-scoped purama_ai client. No marketing permissions inferred from emails.
export async function loadProspect(db,owner,id){
  const {data:prospect,error}=await db.from('partner_prospects')
    .select('id,user_id,name,type,status,website,email,has_replied,last_contact_at,first_contact_at,relance_count')
    .eq('user_id',owner).eq('id',id).maybeSingle();
  if(error||!prospect||prospect.user_id!==owner||prospect.id!==id||!clean(prospect.email,254))throw new Error('CRM unavailable');
  const check=await db.from('partner_outreach_suppressions').select('email_normalized')
    .eq('user_id',owner).eq('email_normalized',prospect.email.trim().toLowerCase()).maybeSingle();
  if(check.error||check.data===undefined)throw new Error('Suppression status unavailable');
  return {prospect,suppressed:check.data!==null};
}

// The approval system must own the reviewed offer, recipient, time and sender.
// Do not place a loopback URL or restricted details into an outward-facing email.
export async function saveDraft({db,current,version,previewOrigin,hostingReceipt,clock=()=>new Date().toISOString()}){
  const readLink=async r=>{
    if(!hostingReceipt)return '';
    const h=await hostingReceipt();
    if(!/^https:\/\/[a-z\d.-]+\.[a-z]{2,}$/.test(previewOrigin)||!h||h.origin!==previewOrigin||
       h.owner!==r.owner||h.version!==version||h.revocable!==true||typeof h.url!=='string'||
       !h.url.startsWith(previewOrigin+'/p/')||!/^\/p\/[a-zA-Z0-9_-]{43}\/$/.test(h.url.slice(previewOrigin.length)))return null;
    const age=time(clock())-time(h.verifiedAt);
    return age>=0 && age<300000 && time(h.expiresAt)>time(clock()) &&
      time(h.expiresAt)<=time(r.expiresAt)?h.url:null;
  };
  const x=await current(), r=prepare(x,clock());
  if(r.state!=='preview'||r.version!==version)return blocked('stale_preview');
  const seller=x.grant.seller;
  if(!clean(seller?.name)||!clean(seller?.contact)||!clean(seller?.source)||
     !/^https:\/\/[a-z\d.-]+\.[a-z]{2,}\/[a-zA-Z0-9_/-]+$/.test(seller?.privacy))return blocked('sender');
  const link=await readLink(r);
  if(link===null)return blocked('unverified_host');
  const token=randomUUID();
  const args={p_user_id:r.owner,p_claim_token:token};
  const p=x.prospect;
  let id;
  try{
    const reply=await db.rpc('partner_outreach_reserve',{...args,p_prospect_id:p.id,p_step:'outreach'});
    const a=reply.data;
    if(reply.error||!a)return {state:'unknown'};
    if(!a.claimed||a.status!=='preparing')return blocked('not_reserved');
    id=a.action_id;
    const finish=async()=>{
      const f=await db.rpc('partner_outreach_finish',{...args,p_action_id:id,p_outcome:'failed',p_provider_message_id:null});
      return f.error||f.data?.status!=='failed'?{state:'unknown',id}:blocked('review_required');
    };
    if(!id||a.config?.require_approval_outreach!==true||a.prospect?.id!==p.id||
       a.prospect.user_id!==x.owner||a.prospect.email!==p.email||a.prospect.name!==p.name||
       prepare(await current(),clock()).version!==version||await readLink(r)!==link)return await finish();
    const label=r.quote.products.length===2?'le site et l’application':r.quote.products[0]==='app'?'l’application':'le site';
    const name=escape(p.name);
    const subject='Aperçu privé pour '+p.name;
    const body='<p>Bonjour, je suis IAO, l’assistant IA de '+escape(seller.name)+'.</p><p>Nous avons préparé '+label+
      ' pour '+name+' sous forme de démonstration privée sur données fictives.</p>'+
      (link?'<p><a href="'+escape(link)+'">Découvrir le parcours privé</a></p>':'<p>Souhaitez-vous découvrir ce parcours ?</p>')+
      '<p>'+escape(seller.contact)+' · Source professionnelle : '+escape(seller.source)+
      ' · <a href="'+escape(seller.privacy)+'">Informations et droits</a></p>'+
      '<p>Pour ne plus recevoir de proposition, répondez « stop ».</p>';
    const saved=await db.rpc('partner_outreach_save_draft',{...args,p_action_id:id,p_subject:subject,p_body_html:body});
    if(saved.error||saved.data?.status!=='pending_approval')return {state:'unknown',id};
    return {state:'pending_approval',id,emailId:saved.data.email_id};
  }catch{return {state:'unknown',id};}
}
