// Operator-only release to one pre-provisioned POSIX volume per origin.
// Public keys and the grant checker must come from the trusted deployment host.
// Neither a model nor a CRM row is an authority for operating a hosting volume.
import {createHash,verify,randomUUID} from 'node:crypto';
import {lstat,readlink,readFile,writeFile,mkdir,rename,symlink,unlink,rmdir,readdir} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {buildDelivery} from './delivery.mjs';
import {quoteProject} from './quote.mjs';
import {projectPlacement} from './campaign.mjs';
import {tag} from './placement.mjs';

function requireRule(value,reason){if(!value)throw new Error('Release denied: '+reason);}
const ref=id=>typeof id==='string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(id);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function planRelease(order, now, registry, allow){
  const {owner,org,profile,expected,commerce,until,origin,orderId,paymentRef}=order;
  requireRule([owner,org,orderId,paymentRef].every(ref),'order reference');
  requireRule(origin===profile.origin && org===commerce.offer.beneficiaryId,'origin and billing scope');
  requireRule(expected===null||validHash(expected),'base');
  requireRule(typeof until==='string'&&Number.isFinite(Date.parse(until))&&
    [new Date(until).toISOString(),new Date(until).toISOString().replace('.000Z','Z')].includes(until)&&
    Date.parse(now)<Date.parse(until),'expired authority');
  // A later editorial change is not a new sale. Reconstruct the paid
  // snapshot, then require a fresh grant and identical non-ad assets.
  const edit=Object.hasOwn(order,'partner');
  const q=quoteProject({...commerce,products:profile.products},edit?order.partner.paidAt:now);
  requireRule(q.status==='quoted' && q.costBasis==='receipts' && q.hosting.mode==='included','cost or allocation');
  requireRule(!q.custom || (order.acceptedScope===q.custom.id && ref(order.approvalRef)),'custom scope');
  const clean=buildDelivery(profile,registry);
  const files=edit?projectPlacement(clean,order,now,allow):clean;
  const bytes=Object.values(files).reduce((total,content)=>total+Buffer.byteLength(content),0);
  requireRule(bytes<=q.hosting.storageMB*1000000,'storage');
  requireRule(Object.keys(files).every(p=>/^(site|app)\/[a-zA-Z0-9._-]+\.(?:css|js|html|svg|webmanifest)$/.test(p)),'path');
  const version=digest(['purama-private-release-v1',order,files]);
  return {version,files,bytes};
}
async function inspect(dir,files){
  requireRule((await lstat(dir)).isDirectory(),'release root');
  const folders=[...new Set(Object.keys(files).map(p=>p.split('/')[0]))];
  requireRule((await readdir(dir)).length===folders.length,'unexpected directory');
  for(const d of folders){
    const folder=join(dir,d);
    requireRule((await lstat(folder)).isDirectory(),'asset directory');
    requireRule((await readdir(folder)).length===Object.keys(files).filter(p=>p.startsWith(d+'/')).length,'unexpected asset');
  }
  for(const [name,value] of Object.entries(files)){
    const path=join(dir,name);
    requireRule((await lstat(path)).isFile()&&await readFile(path,'utf8')===value,'asset mismatch');
  }
}
async function pointer(root) {
  try{return await readlink(join(root,'current'));}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function sameProject(dir,files){
  requireRule((await lstat(dir)).isDirectory(),'base directory');
  const products=new Set(Object.keys(files).map(p=>p.split('/')[0]));
  requireRule((await readdir(dir)).length===products.size,'different project');
  for(const p of products){
    const folder=join(dir,p);
    requireRule((await lstat(folder)).isDirectory(),'base assets');
    const keys=Object.keys(files).filter(k=>k.startsWith(p+'/')&&!k.includes('/partner.'));
    const existing=(await readdir(folder)).filter(f=>!['partner.css','partner.js'].includes(f));
    requireRule(keys.length===existing.length,'different assets');
    for(const k of keys){
      const path=join(dir,k);
      requireRule((await lstat(path)).isFile(),'base asset');
      const old=await readFile(path,'utf8');
      const clean=value=>k.endsWith('/index.html')?value.replace(tag,''):value;
      requireRule(clean(old)===clean(files[k]),'different content');
    }
  }
}
export async function release({root,scope,publicKey,signature,order:input,clock=()=>new Date().toISOString(),check,registry,allow}){
  const order=structuredClone(input);
  const {version,files,bytes}=planRelease(order,clock(),registry,allow);
  requireRule(['org','owner','origin'].every(k=>order[k]===scope[k]),'wrong tenant');
  requireRule(publicKey?.asymmetricKeyType==='ed25519'&&
    verify(null,Buffer.from(version),publicKey,signature),'signature');
  requireRule(isAbsolute(root)&&(await lstat(root)).isDirectory(),'managed volume');
  // If the process crashes, retain the lock and prior target until reconciliation.
  const lock=join(root,'.release-lock');
  await mkdir(lock,{mode:0o700});
  try{
    const before=await pointer(root);
    requireRule(before===order.expected||before===version,'stale release');
    if(order.partner)await sameProject(join(root,before),files);
    const fresh=async()=>{
      const approved=await check({version,orderId:order.orderId,paymentRef:order.paymentRef,
        owner:order.owner,org:order.org,origin:order.origin});
      requireRule(approved===true&&planRelease(order,clock(),registry,allow).version===version,'authority changed');
    };
    await fresh();
    const dir=join(root,version);
    let exists=false;
    try{await lstat(dir);exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}
    if(!exists){
      const temp=join(root,'.build-'+randomUUID());
      await mkdir(temp,{mode:0o750});
      for(const folder of new Set(Object.keys(files).map(p=>p.split('/')[0])))await mkdir(join(temp,folder),{mode:0o750});
      for(const [name,value] of Object.entries(files)){
        await writeFile(join(temp,name),value,{flag:'wx',flush:true,mode:0o640});
      }
      await inspect(temp,files);
      await rename(temp,dir);
    }
    await inspect(dir,files);
    if(before===version)return {version,changed:false,bytes};
    const next=join(root,'.activate-'+randomUUID());
    await symlink(version,next,'dir');
    try{
      await fresh();
      requireRule(await pointer(root)===before,'concurrent change');
      await rename(next,join(root,'current'));
    }catch(error){await unlink(next);throw error;}
    requireRule(await pointer(root)===version,'activation unknown');
    return {version,changed:true,previous:before,bytes};
  }finally{await rmdir(lock);}
}
