import {loadProspect,prepare} from './flow.mjs';

// Server-only integration for KARTA. Reserve the complete request in the parent
// quota/budget system before invoking any provider. A timeout is indeterminate.
export async function discover({owner,query,functions,reserve}) {
  const block={state:'blocked'};
  if(!owner||typeof query!=='string'||!query.trim()||query.length>1000||typeof reserve!=='function')return block;
  const grant=await reserve({owner,query});
  if(grant?.owner!==owner || grant?.query!==query || grant.country!=='FR' ||
     typeof grant.reservation!=='string'||!grant.reservation.trim())return block;
  const unknown={state:'unknown',reservation:grant.reservation};
  try{
    const {data,error}=await functions.invoke('partner-find-prospects',{body:{query}});
    if(error||!data||data.status==='unknown'||data.status==='failed'||!(data.skipped>=0)||
       !Number.isSafeInteger(data.skipped)||!Array.isArray(data.prospects)||
       data.inserted!==data.prospects.length||data.inserted+data.skipped>25||
       data.prospects.some(p=>!p?.id||p.user_id!==owner||p.status!=='identified'))return unknown;
    const ids=[...new Set(data.prospects.map(p=>p.id))];
    if(ids.length!==data.inserted)return unknown;
    return {state:'identified',reservation:grant.reservation,ids};
  }catch{return unknown;}
}

// resolve() is the trusted server interface to authoritative register snapshots,
// tenant-specific permission proof, approved source material and ONE terms.
// It must never come from the prospect, model output or a client request.
export function currentPartner({owner,id,db,resolve}) {
  return async()=>{
    const row=await loadProspect(db,owner,id);
    if(row.suppressed||row.prospect.has_replied!==false||
       !['identified','ready_to_contact'].includes(row.prospect.status)||
       row.prospect.last_contact_at!==null||row.prospect.first_contact_at!==null){
      return {...row,owner,suppressed:true};
    }
    const source=await resolve({owner,id,prospect:structuredClone(row.prospect)});
    return {...source,...row,owner};
  };
}

export async function packageForPartner(options) {
  const current=currentPartner(options);
  return prepare(await current(),options.clock?.()??new Date().toISOString());
}
