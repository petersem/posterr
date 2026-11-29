'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {readBounded,readArt,safeArtName}=require('./files');
const {validateGallery,MAX_GALLERY_BYTES}=require('./gallery-schema');
const {readPreferences}=require('./preferences-store');
const {readUploads}=require('./uploads-store');
const customSelections=new WeakMap();
const crypto=require('node:crypto');
// Request-local preference overlay; never add unvalidated fields to the manifest.
const savedHiddenBase=new WeakMap();
// Cache only validated content hashes, never bytes. Every projection rechecks
// path/type/identity/timestamps, so deleted, replaced or linked files fail closed.
const artProof=new Map(),MAX_ART_PROOFS=128;
function artIdentity(file){
 if(fs.realpathSync(file)!==file)return null;const s=fs.lstatSync(file);
 return s.isFile()&&s.size>0&&s.size<=5*1024*1024?[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':'):null;
}
function usableArt(dir,name){
 if(typeof dir!=='string'||!path.isAbsolute(dir)||!safeArtName(name))return null;
 const file=path.resolve(dir,name);
 try{const identity=artIdentity(file);if(!identity){artProof.delete(file);return null;}const cached=artProof.get(file);if(cached?.identity===identity){artProof.delete(file);artProof.set(file,cached);return cached.hash;}
  const art=readArt(dir,name);if(!art||artIdentity(file)!==identity){artProof.delete(file);return null;}
  const proof={identity,hash:crypto.createHash('sha256').update(art.bytes).digest('hex')};artProof.delete(file);artProof.set(file,proof);while(artProof.size>MAX_ART_PROOFS)artProof.delete(artProof.keys().next().value);return proof.hash;
 }catch{artProof.delete(file);return null;}
}
function projectSelection(g,dir,excluded){
 const eligible=g.images.filter(x=>!x.hidden&&x.file&&!excluded.includes(x.source));
 let pool=[];
 for(const sources of [['steamgriddb'],['igdb'],['sony','manual']]){
  pool=eligible.filter(x=>sources.includes(x.source)).map(image=>({image,hash:usableArt(dir,image.file)})).filter(x=>x.hash);
  if(pool.length)break;
 }
 const selected=[],seen=new Set();for(const x of [...pool.filter(x=>x.image.pinned),...pool.filter(x=>!x.image.pinned)])if(selected.length<10&&!seen.has(x.hash)){seen.add(x.hash);selected.push(x.image.id);}return selected;
}
function readProviderGallery(config,presence,now=Date.now()){
 if(presence?.state!=='active'||!presence.game)return null;
 try{const g=validateGallery(JSON.parse(readBounded(config.galleryFile||path.join(path.dirname(config.stateFile),'gallery.json'),MAX_GALLERY_BYTES).toString('utf8')));if(!g||g.game.id!==presence.game.id||g.updatedAt>now+5000)return null;
  const remapping=[];
  // Apply saved hides immediately while the reader catches up. Never add an
  // undownloaded pin to public rotation. Preference errors do not expose data.
  if(config.controlDir){try{const p=readPreferences(config.controlDir),entry=Object.hasOwn(p.games,g.game.id)?p.games[g.game.id]:null;const art=presence.game.art;if(entry&&p.revision>=g.prefsRevision&&typeof art==='string'&&art){const source=art.startsWith('sony-')?'sony':'manual',id=source+':'+crypto.createHash('sha256').update(art).digest('hex');if(entry.hidden.includes(id))savedHiddenBase.set(g,{gameId:g.game.id,file:art});}if(entry&&p.revision>=g.prefsRevision){g.images.forEach(x=>{x.hidden=entry.hidden.includes(x.id);x.pinned=!x.hidden&&entry.pinned.includes(x.id);});remapping.push(...['steamgriddb','igdb'].filter(provider=>{const match=g.providers[provider].match,desired=entry.matches[provider];return(desired!==null&&desired!==match?.id)||(desired===null&&match?.method==='manual');}));if(remapping.includes('igdb'))g.metadata=null;g.selectedIds=g.selectedIds.filter(id=>!entry.hidden.includes(id)&&!remapping.includes(g.images.find(x=>x.id===id)?.source));g.revision=crypto.createHash('sha256').update(JSON.stringify([g.revision,g.selectedIds,g.images.map(x=>[x.id,x.hidden])])).digest('hex').slice(0,24);}}catch{}}
  // Re-select from the full catalog, not stale selectedIds. Public endpoints
  // only receive files whose bounded raster bytes were verified on this mount.
  const selected=projectSelection(g,config.artDir,remapping);if(JSON.stringify(selected)!==JSON.stringify(g.selectedIds)){g.selectedIds=selected;g.revision=crypto.createHash('sha256').update(JSON.stringify([g.revision,selected])).digest('hex').slice(0,24);}
  return g;
 }catch{return null;}
}
// Custom uploads are a separate overlay, never provider pins or reader-owned files.
// Keeping them outside images preserves the existing pin/hide preference contract.
function readGallery(config,presence,now=Date.now()){
 const provider=readProviderGallery(config,presence,now);
 if(presence?.state!=='active'||!presence.game||!config.controlDir)return provider;
 try{
  const uploads=readUploads(config.controlDir,presence.game.id);
  if(!uploads.images.length)return provider;
  const prefs=readPreferences(config.controlDir);
  const g=provider||{version:1,game:{id:presence.game.id,title:presence.game.title},revision:'0'.repeat(24),updatedAt:now,prefsRevision:prefs.revision,rotation:prefs.rotation,providers:{steamgriddb:{status:'unconfigured',match:null,candidates:[],retryAt:null},igdb:{status:'unconfigured',match:null,candidates:[],retryAt:null}},images:[],selectedIds:[],metadata:null};
  const images=uploads.images.map(x=>({id:x.id,file:'custom-'+x.id.slice(7)+({'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp'}[x.type]),kind:x.kind,category:'artwork',source:'upload'}));
  customSelections.set(g,images);
  g.revision=crypto.createHash('sha256').update(JSON.stringify([g.revision,uploads.revision,images])).digest('hex').slice(0,24);
  return g;
 }catch{return provider;}
}
function allowBaseArt(gallery,game){if(!gallery)return true;const hidden=savedHiddenBase.get(gallery);return !(hidden&&hidden.gameId===game?.id&&hidden.file===game?.art)&&!gallery.images.some(x=>x.hidden&&x.file===game?.art);}
function displayGallery(gallery,selection,basePath=''){
 if(!selection?.game)return {version:1,active:false,metadata:null,fallbackAllowed:true,gameId:null,revision:null,rotation:{enabled:false,intervalSeconds:30,shuffle:false},images:[]};
 const matching=gallery?.game?.id===selection.game.id?gallery:null;gallery=matching;
 const images=gallery?gallery.selectedIds.map(id=>gallery.images.find(x=>x.id===id)).filter(x=>x&&!x.hidden&&x.file).map(x=>({id:x.id,url:basePath+'/ps5/art/'+encodeURIComponent(x.file),kind:x.kind,category:x.category,source:x.source})):[];
 for(const x of customSelections.get(gallery)||[])images.push({id:x.id,url:basePath+'/ps5/art/'+x.file,kind:x.kind,category:x.category,source:x.source});
 return {version:1,active:true,metadata:gallery?.metadata||null,fallbackAllowed:allowBaseArt(gallery,selection.game),gameId:selection.game.id,revision:gallery?.revision||null,rotation:gallery?.rotation||{enabled:false,intervalSeconds:30,shuffle:false},images};
}
module.exports={readGallery,displayGallery,allowBaseArt};
