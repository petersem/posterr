'use strict';
const MAX_GALLERY_BYTES=262144, MAX_PREFERENCES_BYTES=65536;
const providers=['steamgriddb','igdb'];
const statuses=['unconfigured','disabled','terms_required','ready','ambiguous','no_match','unavailable','rate_limited'];
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const text=(s,n=160)=>typeof s==='string'&&s.length>0&&s.length<=n&&!/[\u0000-\u001f\u007f]/.test(s);
const gameId=s=>typeof s==='string'&&!['__proto__','prototype','constructor'].includes(s)&&/^[A-Za-z0-9_-]{1,80}$/.test(s);
const assetId=s=>typeof s==='string'&&/^(?:(?:sony|manual):[a-f0-9]{64}|steamgriddb:(?:grid|hero):[1-9][0-9]{0,12}|igdb:(?:screenshot|artwork|cover):[A-Za-z0-9_]{1,80})$/.test(s);
const safeFile=s=>typeof s==='string'&&s.length<=100&&!s.includes('..')&&/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/.test(s);
const integer=(v,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const providerId=v=>Number.isSafeInteger(v)&&v>0&&v<=9999999999999;
function rotation(v){return exact(v,['enabled','intervalSeconds','shuffle'])&&typeof v.enabled==='boolean'&&Number.isInteger(v.intervalSeconds)&&v.intervalSeconds>=15&&v.intervalSeconds<=300&&typeof v.shuffle==='boolean';}
function defaultPreferences(){return {version:1,revision:0,rotation:{enabled:true,intervalSeconds:30,shuffle:false},games:{}};}
function validatePreferences(v){
 if(!exact(v,['version','revision','rotation','games'])||v.version!==1||!integer(v.revision)||!rotation(v.rotation)||!v.games||typeof v.games!=='object'||Array.isArray(v.games)||Object.keys(v.games).length>64)return null;
 for(const [id,g]of Object.entries(v.games)){
  if(!gameId(id)||!exact(g,['matches','search','pinned','hidden','refreshRequestedAt'])||!exact(g.matches,providers)||!providers.every(p=>g.matches[p]===null||providerId(g.matches[p]))||!integer(g.refreshRequestedAt))return null;
  if(!exact(g.search,providers)||!providers.every(p=>g.search[p]===null||(exact(g.search[p],['query','requestedAt'])&&text(g.search[p].query)&&integer(g.search[p].requestedAt))))return null;
  if(!Array.isArray(g.pinned)||g.pinned.length>10||!Array.isArray(g.hidden)||g.hidden.length>100)return null;
  if(![...g.pinned,...g.hidden].every(assetId)||new Set([...g.pinned,...g.hidden]).size!==g.pinned.length+g.hidden.length)return null;
 }
 return JSON.parse(JSON.stringify(v));
}
function defaultGamePreferences(){return {matches:{steamgriddb:null,igdb:null},search:{steamgriddb:null,igdb:null},pinned:[],hidden:[],refreshRequestedAt:0};}
function sourceURL(v){
 if(v===null)return true;
 if(typeof v!=='string'||v.length>500)return false;
 try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&['www.steamgriddb.com','www.igdb.com'].includes(u.hostname)&&/^\/[A-Za-z0-9_/-]*$/.test(u.pathname);}catch{return false;}
}
function metadata(v){
 if(v===null)return true;
 if(!exact(v,['source','gameId','sourceUrl','release','genres','modes','criticScore','companies',...(Object.hasOwn(v||{},'summary')?['summary']:[])])||v.source!=='igdb'||!providerId(v.gameId)||!sourceURL(v.sourceUrl)||(v.sourceUrl!==null&&!v.sourceUrl.startsWith('https://www.igdb.com/games/')))return false;
 if(Object.hasOwn(v,'summary')&&v.summary!==null&&!text(v.summary,600))return false;
 if(v.release!==null&&(!exact(v.release,['year','basis'])||!Number.isInteger(v.release.year)||v.release.year<1970||v.release.year>2200||!['ps5','original'].includes(v.release.basis)))return false;
 for(const a of [v.genres,v.modes])if(!Array.isArray(a)||a.length>8||!a.every(x=>text(x,80))||new Set(a).size!==a.length)return false;
 const c=v.criticScore;if(c!==null&&(!exact(c,['value','count'])||!Number.isFinite(c.value)||c.value<0||c.value>100||!(c.count===null||(integer(c.count,1000000)&&c.count>0))))return false;
 if(!Array.isArray(v.companies)||v.companies.length>8)return false;
 for(const c of v.companies){if(!exact(c,['name','developer','publisher','logo'])||!text(c.name)||typeof c.developer!=='boolean'||typeof c.publisher!=='boolean'||!(c.developer||c.publisher))return false;
 const l=c.logo;if(l!==null&&(!exact(l,['file','width','height'])||!/^igdb-logo-[a-f0-9]{64}\.png$/.test(l.file)||!integer(l.width,512)||!integer(l.height,512)||l.width<1||l.height<1))return false;}
 return true;
}
function validateGallery(v){
 if(!exact(v,['version','game','revision','updatedAt','prefsRevision','rotation','providers','images','selectedIds',...(Object.hasOwn(v||{},'metadata')?['metadata']:[])])||v.version!==1||!exact(v.game,['id','title'])||!gameId(v.game.id)||!text(v.game.title)||typeof v.revision!=='string'||!/^([a-f0-9]{24})$/.test(v.revision)||!integer(v.updatedAt)||!integer(v.prefsRevision)||!rotation(v.rotation)||!exact(v.providers,providers))return null;
 for(const p of providers){
  const x=v.providers[p];
  if(!exact(x,['status','match','candidates','retryAt'])||!statuses.includes(x.status)||!(x.retryAt===null||integer(x.retryAt))||!Array.isArray(x.candidates)||x.candidates.length>10)return null;
  if(x.match!==null&&(!exact(x.match,['id','name','method'])||!providerId(x.match.id)||!text(x.match.name)||!['automatic','manual'].includes(x.match.method)))return null;
  if(!x.candidates.every(c=>exact(c,['id','name'])&&providerId(c.id)&&text(c.name)))return null;
 }
 if(Object.hasOwn(v,'metadata')&&(!metadata(v.metadata)||(v.metadata!==null&&v.providers.igdb.match?.id!==v.metadata.gameId)))return null;
 if(!Array.isArray(v.images)||v.images.length>30||!Array.isArray(v.selectedIds)||v.selectedIds.length>10)return null;
 const ids=new Set();
 for(const x of v.images){
  if(!exact(x,['id','file','width','height','kind','category','source','sourceUrl','author','pinned','hidden'])||!assetId(x.id)||ids.has(x.id)||!(x.file===null||safeFile(x.file))||!integer(x.width,8192)||!integer(x.height,8192)||x.width<1||x.height<1||x.width*x.height>25000000||!['portrait','landscape','square'].includes(x.kind)||!['cover','poster','screenshot','artwork'].includes(x.category)||!['sony','manual','steamgriddb','igdb'].includes(x.source)||!sourceURL(x.sourceUrl)||!(x.author===null||text(x.author,200))||typeof x.pinned!=='boolean'||typeof x.hidden!=='boolean'||(x.pinned&&x.hidden))return null;
  if(!x.id.startsWith(x.source+':'))return null; ids.add(x.id);
 }
 if(new Set(v.selectedIds).size!==v.selectedIds.length||!v.selectedIds.every(id=>ids.has(id)&&!v.images.find(x=>x.id===id).hidden&&v.images.find(x=>x.id===id).file!==null))return null;
 return JSON.parse(JSON.stringify(v));
}
module.exports={MAX_GALLERY_BYTES,MAX_PREFERENCES_BYTES,providers,statuses,gameId,assetId,providerId,rotation,defaultPreferences,defaultGamePreferences,validatePreferences,validateGallery,metadata};
