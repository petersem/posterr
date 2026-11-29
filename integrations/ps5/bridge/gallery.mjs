import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {readBounded,atomicWrite} from './files.mjs';
import {exactMatch,cleanText,normalizedTitle} from './provider-network.mjs';
const S=createRequire(import.meta.url)('../posterr/gallery-schema.js');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const emptyStatus=status=>({status,match:null,candidates:[],retryAt:null});
const idok=S.providerId;
export class GalleryService{
 constructor({stateDir,controlDir,cache,providers={},approved={},termsReviewed=false,now=Date.now,cooldownMs=300000}){
  this.stateDir=stateDir;this.controlDir=controlDir;this.cache=cache;this.providers=providers;this.approved=approved;this.termsReviewed=termsReviewed;this.now=now;this.cooldownMs=Math.max(60000,cooldownMs);
  this.prefs=S.defaultPreferences();this.havePrefs=false;this.current=null;this.last=null;this.epoch=0;this.job=null;this.closed=false;this.lastFetch=new Map();this.matches={};this.catalog=new Map();this.history=new Map();this.requestKeys=new Map();this.pending=new Set();this.loaded=false;this.writes=Promise.resolve();this.observations=Promise.resolve();
 }
 async load(){
  if(this.loaded)return;this.loaded=true;
  try{const v=JSON.parse(await readBounded(path.join(this.stateDir,'artwork-matches.json'),65536));
   if(v.version===1&&v.games&&typeof v.games==='object'&&!Array.isArray(v.games)&&Object.keys(v.games).length<=64){
    for(const [id,m]of Object.entries(v.games)){if(!S.gameId(id)||!m||typeof m!=='object')continue;const safe={};for(const p of S.providers){const x=m[p];if(x&&idok(x.id)&&cleanText(x.name)&&['manual','automatic'].includes(x.method))safe[p]={id:x.id,name:x.name,method:x.method};}this.matches[id]=safe;}
   }
  }catch{}
  try{const v=S.validateGallery(JSON.parse(await readBounded(path.join(this.stateDir,'gallery.json'),S.MAX_GALLERY_BYTES)));if(v&&v.updatedAt<=this.now())this.last=v;}catch{}
 }
 async preferences(){
  if(!this.controlDir)return this.prefs;
  try{const v=S.validatePreferences(JSON.parse(await readBounded(path.join(this.controlDir,'preferences.json'),S.MAX_PREFERENCES_BYTES)));if(!v)throw Error();if(!this.havePrefs||v.revision>=this.prefs.revision){this.prefs=v;this.havePrefs=true;}}
  catch{/* Last valid preferences survive malformed or concurrently replaced controls. */}
  return this.prefs;
 }
 observe(game,fallbackFile){const next=this.observations.then(()=>this._observe(game,fallbackFile));this.observations=next.catch(()=>{});return next;}
 async _observe(game,fallbackFile){
  if(this.closed)return;await this.load();const prefs=await this.preferences();
  if(!game){
   if(this.current||this.last){this.current=null;this.epoch++;this.last=null;await this.write(null,this.epoch);}
   return;
  }
  if(!S.gameId(game.id)||!cleanText(game.title))return;
  const changed=this.current?.id!==game.id||this.current?.title!==game.title;
  this.current={id:game.id,title:game.title,fallbackFile};
  if(changed){this.epoch++;this.pending.clear();}
  const mappingKey=JSON.stringify([game.id,...S.providers.map(p=>prefs.games[game.id]?.matches[p]??null)]);
  if(this.mappingKey!==undefined&&this.mappingKey!==mappingKey)this.epoch++;
  this.mappingKey=mappingKey;
  const epoch=this.epoch;
  const affected=S.providers.filter(p=>{const prior=this.last?.providers[p].match,desired=prefs.games[game.id]?.matches[p]??null;return prior&&((desired===null&&['call of duty','call of duty hq'].includes(normalizedTitle(game.title)))||this.last.game.id!==game.id||(prior.method==='manual'?desired!==prior.id:desired!==null));});
  if(this.last&&affected.length){
   const images=this.last.images.filter(x=>!affected.includes(x.source)),allowed=new Set(images.map(x=>x.id)),providers={...this.last.providers};
   for(const p of affected)providers[p]={...providers[p],match:null};
   const cleared={...this.last,providers,metadata:affected.includes('igdb')?null:this.last.metadata??null,images,selectedIds:this.last.selectedIds.filter(id=>allowed.has(id))};cleared.revision=digest({revision:cleared.revision,affected});this.last=cleared;await this.write(cleared,epoch);
  }
  if(this.job)return; // Never overlap provider jobs; next Sony observation picks up changed game/preferences.
  const gp=prefs.games[game.id]||S.defaultGamePreferences();
  const same=this.last?.game.id===game.id;
  const fallbackMissing=!!fallbackFile&&!this.last?.images.some(x=>x.file===fallbackFile);
  const retryNeeded=same&&Object.values(this.last.providers).some(p=>['unconfigured','unavailable','rate_limited'].includes(p.status)&&(p.retryAt?this.now()>=p.retryAt:this.now()-(this.lastFetch.get(game.id)||0)>=60000));
  const requestChanged=!same||this.last.prefsRevision!==prefs.revision||fallbackMissing||(this.pending.has(game.id)&&this.now()>=(this.artRetryAt||0))||retryNeeded;
  const due=this.now()-(this.lastFetch.get(game.id)||-Infinity)>=3600000;
  if(!changed&&!requestChanged&&!due)return;
  this.job=this.build({...this.current},prefs,gp,epoch).catch(()=>{}).finally(()=>{this.job=null;});
 }
 async write(value,epoch){
  const job=this.writes.then(async()=>{if(this.closed||epoch!==this.epoch)return;await atomicWrite(this.stateDir,'gallery.json',JSON.stringify(value)+'\n');});
  this.writes=job.catch(()=>{});return job;
 }
 async fallback(game,gp){
  if(!game.fallbackFile)return null;const found=await this.cache.existing(game.fallbackFile);if(!found)return null;
  const source=game.fallbackFile.startsWith('sony-')?'sony':'manual';
  const id=source+':'+crypto.createHash('sha256').update(game.fallbackFile).digest('hex');
  return {id,file:found.file,width:found.width,height:found.height,kind:found.kind,category:'cover',source,sourceUrl:null,author:null,pinned:gp.pinned.includes(id),hidden:gp.hidden.includes(id)};
 }
 async providerGallery(p,game,gp,old,fetchAllowed){
  if(this.approved[p]!==true)return {status:emptyStatus('disabled'),assets:[]};
  if(p==='steamgriddb'&&!this.termsReviewed)return {status:emptyStatus('terms_required'),assets:[]};
  const provider=this.providers[p];if(!provider)return {status:emptyStatus('unconfigured'),assets:[]};
  const previous=old?.providers[p],cached=this.matches[game.id]?.[p],manual=gp.matches[p];
  const requiresManual=['call of duty','call of duty hq'].includes(normalizedTitle(game.title));
  const expected=previous?.match||cached,mappingChanged=!!expected&&((requiresManual&&manual===null)|| (expected.method==='manual'?manual!==expected.id:manual!==null));
  if(mappingChanged)this.catalog.delete(game.id+':'+p);
  if(!fetchAllowed&&previous)return {status:mappingChanged?{...previous,match:null,status:'rate_limited'}:previous,assets:mappingChanged?[]:this.catalog.get(game.id+':'+p)||null};
  let candidates=[],chosen=null,method='automatic';
  try{
   const query=gp.search[p]?.query||game.title;
   candidates=await provider.search(query);
   if(!Array.isArray(candidates))throw Error();
   candidates=candidates.filter(c=>idok(c.id)&&cleanText(c.name)).slice(0,10).map(c=>({id:c.id,name:c.name}));
   if(manual!==null){
    const known=[...(previous?.candidates||[]),...(previous?.match?[previous.match]:[]),...(cached?.method==='manual'?[cached]:[])];
    if(!known.some(c=>c.id===manual))return {status:{status:'ambiguous',match:mappingChanged?null:previous?.match||null,candidates,retryAt:null},assets:mappingChanged?[]:null};
    chosen=await provider.game(manual);method='manual';
   }else if(requiresManual)return {status:{status:'ambiguous',match:null,candidates,retryAt:null},assets:[]};
   else if(cached&&cached.method==='automatic'&&exactMatch(game.title,[cached]))chosen=await provider.game(cached.id);
   else if(!gp.search[p]||exactMatch(game.title,[{name:query}])){const found=exactMatch(game.title,candidates);if(found)chosen=await provider.game(found.id);}
   if(!chosen)return {status:{status:candidates.length?'ambiguous':'no_match',match:null,candidates,retryAt:null},assets:[]};
   if(method==='automatic'&&!exactMatch(game.title,[chosen]))return {status:{status:'ambiguous',match:null,candidates,retryAt:null},assets:[]};
   const match={id:chosen.id,name:chosen.name,method};
   const assets=await provider.assets(chosen.id,chosen);this.catalog.set(game.id+':'+p,assets);if(this.catalog.size>8)this.catalog.delete(this.catalog.keys().next().value);
   this.matches[game.id]={...(this.matches[game.id]||{}),[p]:match};
   return {status:{status:'ready',match,candidates,retryAt:null},assets,metadata:p==='igdb'?chosen.metadata||null:null};
  }catch(e){
   const status=/connection required|not approved/.test(e.message||'')?'unconfigured':e.code==='rate_limited'?'rate_limited':'unavailable';
   return {status:{status,match:mappingChanged?null:previous?.match||null,candidates:candidates.length?candidates:previous?.candidates||[],retryAt:Number.isSafeInteger(e.retryAt)?e.retryAt:null},assets:mappingChanged?[]:null};
  }
 }
 async build(game,prefs,gp,epoch){
  const old=this.last?.game.id===game.id?this.last:this.history.get(game.id)||null,now=this.now();
  const lastFetch=this.lastFetch.get(game.id)??-Infinity,requestKey=JSON.stringify([gp.matches,gp.search,gp.refreshRequestedAt]),explicitChanged=this.requestKeys.get(game.id)!==requestKey;
  const errorRetry=old&&Object.values(old.providers).some(p=>['unconfigured','unavailable','rate_limited'].includes(p.status)&&(p.retryAt?now>=p.retryAt:now-lastFetch>=60000));
  const fetchAllowed=now-lastFetch>=this.cooldownMs||(explicitChanged&&now-lastFetch>=15000)||errorRetry;
  if(explicitChanged&&!fetchAllowed)this.pending.add(game.id);else this.pending.delete(game.id);
  const statuses={},records=[];let metadata=null,budgetExhausted=false;const downloadDeadline=this.now()+45000;
  const fallback=await this.fallback(game,gp);if(fallback)records.push(fallback);
  for(const p of S.providers){
   if(this.closed||epoch!==this.epoch)return;
   const result=await this.providerGallery(p,game,gp,old,fetchAllowed);statuses[p]=result.status;
   if(p==='igdb'&&result.status.match){
    const m=result.metadata===undefined?old?.metadata:result.metadata;
    if(m?.gameId===result.status.match.id){metadata=JSON.parse(JSON.stringify(m));for(const company of metadata.companies){
     if(this.closed||epoch!==this.epoch)return;
     if(company.logoUrl){if(this.now()<downloadDeadline)company.logo=await this.cache.logo(company.logoUrl);else{company.logo=null;budgetExhausted=true;}delete company.logoUrl;}
    }}
   }
   if(explicitChanged&&!fetchAllowed&&this.approved[p])statuses[p]={...result.status,status:'rate_limited',retryAt:lastFetch+15000};
   if(result.assets===null){for(const x of old?.images||[])if(x.source===p)records.push({...x,pinned:gp.pinned.includes(x.id),hidden:gp.hidden.includes(x.id)});continue;}
   const assets=result.assets||[];
   // Pinned first; otherwise provider order. Only ten downloads per source, bounded catalog.
   const ordered=[...assets].sort((a,b)=>Number(gp.pinned.includes(b.id))-Number(gp.pinned.includes(a.id)));
   let downloaded=0;
   for(const a of ordered.slice(0,14)){
    if(this.closed||epoch!==this.epoch)return;
    const hidden=gp.hidden.includes(a.id);let found=null;
    if(!hidden&&downloaded<10){if(this.now()<downloadDeadline){found=await this.cache.get(a.url);downloaded++;}else budgetExhausted=true;}
    if(this.closed||epoch!==this.epoch)return;
    const width=found?.width||a.width,height=found?.height||a.height;
    records.push({id:a.id,file:found?.file||null,width,height,kind:found?.kind||(width/height<.8?'portrait':width/height>1.2?'landscape':'square'),category:a.category,source:a.source,sourceUrl:a.sourceUrl,author:a.author,pinned:gp.pinned.includes(a.id),hidden});
   }
  }
  if(this.closed||epoch!==this.epoch)return;
  if(fetchAllowed){this.lastFetch.set(game.id,this.now());this.requestKeys.set(game.id,requestKey);}
  const unique=[...new Map(records.map(x=>[x.id,x])).values()].slice(0,30),content=new Map();
  for(const image of unique){if(!image.file)continue;const info=await this.cache.existing(image.file);if(!info){image.file=null;continue;}content.set(image.id,info.contentHash||image.file);}
  if(this.closed||epoch!==this.epoch)return;
  const available=unique.filter(x=>x.file&&!x.hidden),selected=[],seen=new Set();
  const select=x=>{if(x&&selected.length<10&&!seen.has(content.get(x.id))){seen.add(content.get(x.id));selected.push(x);}};
  // Pick one usable source only. Cross-provider pins stay saved but dormant.
  // Cache existence, not provider health, decides whether retained art is usable.
  const source=S.providers.find(p=>available.some(x=>x.source===p));
  const pool=source?available.filter(x=>x.source===source):available.filter(x=>['sony','manual'].includes(x.source));
  for(const x of pool.filter(x=>x.pinned))select(x);
  for(const x of pool.filter(x=>!x.pinned))select(x);
  const base={version:1,game:{id:game.id,title:game.title},prefsRevision:prefs.revision,rotation:prefs.rotation,providers:statuses,metadata,images:unique,selectedIds:selected.map(x=>x.id)};
  // Do not reload the display on timestamps/provider retry changes. Only visual selection changes.
  const visual={metadata:base.metadata,game:base.game,rotation:base.rotation,images:selected.map(({id,file,width,height,kind,category,source,sourceUrl,author})=>({id,file,width,height,kind,category,source,sourceUrl,author}))};
  const gallery={...base,revision:digest(visual),updatedAt:this.now()};
  if(!S.validateGallery(gallery))throw Error('Invalid gallery');
  await this.write(gallery,epoch);if(this.closed||epoch!==this.epoch)return;this.last=gallery;this.history.set(game.id,gallery);if(this.history.size>8)this.history.delete(this.history.keys().next().value);
  for(const m of [this.lastFetch,this.requestKeys])if(m.size>64)m.delete(m.keys().next().value);
  const ids=Object.keys(this.matches);for(const id of ids.slice(0,Math.max(0,ids.length-64)))delete this.matches[id];
  await atomicWrite(this.stateDir,'artwork-matches.json',JSON.stringify({version:1,games:this.matches})+'\n');
  if(budgetExhausted){this.pending.add(game.id);this.artRetryAt=this.now()+60000;}
  await this.cache.prune([...unique.filter(x=>x.file).map(x=>x.file),...(metadata?.companies||[]).map(x=>x.logo?.file).filter(Boolean)]);
 }
 async close(){await this.observe(null,null);this.closed=true;this.epoch++;await this.observations;await this.job;await this.writes;for(const p of Object.values(this.providers))p.close?.();}
}
