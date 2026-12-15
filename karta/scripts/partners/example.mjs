// Entirely synthetic, no customer file, provider, send or payment.
import {pathToFileURL} from 'node:url';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

export function sample(now=new Date().toISOString()) {
  const owner='00000000-0000-4000-8000-000000000001', siret='12345678901234', name='Atelier du Lison';
  const after = n=>new Date(Date.parse(now)+n).toISOString();
  return {owner,sector:'atelier',city:'Frasne',products:['site','app'],suppressed:false,
    prospect:{id:'00000000-0000-4000-8000-000000000002',user_id:owner,name,type:'commerce',
      status:'ready_to_contact',website:'https://atelier.example.org',email:'contact@atelier.example.org',
      has_replied:false,last_contact_at:null,first_contact_at:null,relance_count:0},
    grant:{owner,prospectId:'00000000-0000-4000-8000-000000000002',beneficiaryId:'FR:siren:123456789',
      recipient:'contact@atelier.example.org',country:'FR',channel:'email',basis:'approved-professional',checkedAt:now,until:after(3600000),
      seller:{name:'PURAMA Exemple',contact:'demo@example.org',source:'Fiche de test',privacy:'https://demo.example.org/mentions'},
      evidenceId:'synthetic-approval',contactsTenDays:0,previewRequested:true,locale:'fr-FR'},
    registry:{country:'FR',type:'sirene',id:siret,observedAt:now,payload:{etablissement:{
      siren:siret.slice(0,9),siret,statutDiffusionEtablissement:'O',uniteLegale:{statutDiffusionUniteLegale:'O',
        etatAdministratifUniteLegale:'A',categorieJuridiqueUniteLegale:'5499',denominationUniteLegale:name},
      periodesEtablissement:[{dateDebut:'2020-01-01',dateFin:null,etatAdministratifEtablissement:'A'}]}}},
    pages:[{url:'https://atelier.example.org/contact',html:'<form></form>',license:'approved',observedAt:now}],
    commerce:{catalog:{id:'ONE-illustration',currency:'EUR',monthlyNet:19900,monthlyTax:3980,promoTax:1990,
      includedProducts:['site','app'],hosting:{projects:2,storageMB:1024,trafficMB:4096}},
      offer:{id:'demo1',beneficiaryId:'FR:siren:123456789',issuedAt:now,firstMonthEligible:true,
        subscription:'new',hosting:'included'},costs:{first:1800,renewal:1800}}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {preview} = await import('./flow.mjs');
  const {rm}=await import('node:fs/promises');
  const dir=await mkdtemp(join(tmpdir(),'iao-example-'));
  const x=sample();
  const running=await preview(dir,async()=>x);
  console.log('Exemple local fictif, lien privé pendant 10 minutes. Ctrl+C pour fermer.',running.url);
  const stop=async()=>{clearTimeout(timer);running.revoke();await running.close();await rm(dir,{recursive:true,force:true});};
  const timer=setTimeout(stop,600000);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
