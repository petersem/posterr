'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readBounded}=require('./files');
const {validatePreferences,defaultPreferences,defaultGamePreferences,MAX_PREFERENCES_BYTES,providers,providerId,rotation}=require('./gallery-schema');
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
class ControlError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
function directory(dir){if(typeof dir!=='string'||!path.isAbsolute(dir)||path.resolve(dir)!==dir||fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory())throw new ControlError('preferences_unavailable',503);return dir;}
function readPreferences(dir){
 const file=path.join(directory(dir),'preferences.json');
 if(!fs.existsSync(file)){try{fs.lstatSync(file);throw new Error();}catch(e){if(e.code==='ENOENT')return defaultPreferences();throw new ControlError('preferences_unavailable',503);}}
 try{const p=validatePreferences(JSON.parse(readBounded(file,MAX_PREFERENCES_BYTES).toString('utf8')));if(!p)throw new Error();return p;}catch{throw new ControlError('preferences_unavailable',503);}
}
function mutate(preferences,request,gallery,now=Date.now()){
 if(!request||typeof request!=='object'||Array.isArray(request)||!Number.isSafeInteger(request.revision)||request.revision!==preferences.revision)throw new ControlError('revision_conflict',409);
 if(!gallery||request.gameId!==gallery.game.id)throw new ControlError('game_changed',409);
 const p=JSON.parse(JSON.stringify(preferences)),id=request.gameId;
 if(!Object.hasOwn(p.games,id)&&Object.keys(p.games).length>=64)throw new ControlError('game_limit');
 const g=Object.hasOwn(p.games,id)?p.games[id]:defaultGamePreferences();Object.defineProperty(p.games,id,{value:g,writable:true,enumerable:true,configurable:true});
 if(request.action==='pin'||request.action==='hide'){
  if(!exact(request,['revision','gameId','action','id','value'])||typeof request.value!=='boolean'||(!gallery.images.some(x=>x.id===request.id)&&![...g.pinned,...g.hidden].includes(request.id)))throw new ControlError('invalid_preference');
  const target=request.action==='pin'?'pinned':'hidden',other=target==='pinned'?'hidden':'pinned';
  g[target]=g[target].filter(x=>x!==request.id);if(request.value){g[other]=g[other].filter(x=>x!==request.id);g[target].push(request.id);}
 }else if(request.action==='rotation'){
  if(!exact(request,['revision','gameId','action','rotation'])||!rotation(request.rotation))throw new ControlError('invalid_preference');p.rotation=request.rotation;
 }else if(request.action==='match'){
  if(!exact(request,['revision','gameId','action','provider','id'])||!providers.includes(request.provider)||!(request.id===null||providerId(request.id)))throw new ControlError('invalid_preference');
  const options=gallery.providers[request.provider];if(request.id!==null&&options.match?.id!==request.id&&!options.candidates.some(c=>c.id===request.id))throw new ControlError('unknown_match');g.matches[request.provider]=request.id;g.refreshRequestedAt=now;
 }else if(request.action==='search'){
  if(!exact(request,['revision','gameId','action','provider','query'])||!providers.includes(request.provider)||typeof request.query!=='string'||!request.query.trim()||request.query.trim().length>160||/[\u0000-\u001f\u007f]/.test(request.query))throw new ControlError('invalid_preference');
  const old=g.search?.[request.provider];if(old&&now-old.requestedAt<30000)throw new ControlError('search_cooldown',429);g.search[request.provider]={query:request.query.trim(),requestedAt:now};
 }else throw new ControlError('invalid_preference');
 p.revision++;const checked=validatePreferences(p);if(!checked)throw new ControlError('preference_limit');return checked;
}
// The controller is the sole writer. Synchronous CAS + atomic rename serializes
// requests within Posterr; the reader mounts this directory read-only.
function updatePreferences(dir,request,gallery,now=Date.now()){
 dir=directory(dir);const before=fs.statSync(dir),p=mutate(readPreferences(dir),request,gallery,now),file=path.join(dir,'preferences.json');
 const bytes=Buffer.from(JSON.stringify(p)+'\n');if(bytes.length>MAX_PREFERENCES_BYTES)throw new ControlError('preference_limit');
 const temp=path.join(dir,'.preferences-'+crypto.randomBytes(12).toString('hex')+'.tmp');let fd;
 try{fd=fs.openSync(temp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o644);fs.fchmodSync(fd,0o644);fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  const current=fs.statSync(directory(dir));if(current.dev!==before.dev||current.ino!==before.ino)throw new Error();
  try{if(!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)throw new Error();}catch(e){if(e.code!=='ENOENT')throw e;}
  fs.renameSync(temp,file);return p;
 }catch{throw new ControlError('preferences_unavailable',503);}finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(temp);}catch{}}
}
module.exports={ControlError,readPreferences,mutate,updatePreferences};
