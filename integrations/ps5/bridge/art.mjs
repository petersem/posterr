import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {safeName,readBounded,atomicWrite,rasterType} from './files.mjs';
import {createRequire} from 'node:module';
const {readArt}=createRequire(import.meta.url)('../posterr/files.js');
const MAX=5*1024*1024;
const HOSTS=new Set(['image.api.playstation.com','image.api.np.km.playstation.net']);
export function iconURL(value){try{const u=new URL(value);return u.protocol==='https:'&&HOSTS.has(u.hostname)&&!u.port&&!u.username&&!u.password&&!u.hash&&!u.search&&u.pathname.length<2000?u:null;}catch{return null;}}
export class Artwork{
 constructor({dir,mapFile,transport=globalThis.fetch,now=Date.now}){this.dir=dir;this.mapFile=mapFile;this.transport=transport;this.now=now;this.attempts=new Map();}
 async selected(id){
  try{const map=JSON.parse(await readBounded(this.mapFile));const file=map?.[id];if(!safeName(file))return null;return readArt(this.dir,file)?file:null;}catch{return null;}
 }
 async resolve(game){
  const selected=await this.selected(game.id);if(selected)return selected;
  const url=iconURL(game.icon);if(!url)return null;
  const key=crypto.createHash('sha256').update(url.href).digest('hex');
  for(const ext of ['png','jpg','webp']){const name='sony-'+key+'.'+ext;try{if(rasterType(await readBounded(path.join(this.dir,name),MAX))===ext)return name;}catch{}}
  if(this.now()-(this.attempts.get(key)??-Infinity)<3600000)return null;
  this.attempts.set(key,this.now());if(this.attempts.size>128)this.attempts.delete(this.attempts.keys().next().value);
  try{
   const response=await this.transport(url.href,{method:'GET',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',headers:{Accept:'image/png,image/jpeg,image/webp'},signal:AbortSignal.timeout(8000)});
   if(!response.ok||!/^image\/(png|jpeg|webp)(?:;|$)/i.test(response.headers.get('content-type')||'')||Number(response.headers.get('content-length')||0)>MAX)throw new Error('Invalid image');
   let size=0;const chunks=[];for await(const part of response.body){size+=part.length;if(size>MAX)throw new Error('Image too large');chunks.push(part);}
   const b=Buffer.concat(chunks),type=rasterType(b);if(!type)throw new Error('Invalid image');
   const name='sony-'+key+'.'+type;await atomicWrite(this.dir,name,b);await this.prune(name);return name;
  }catch{return null;}
 }
 async prune(keep){
  try{const entries=(await fs.readdir(this.dir)).filter(n=>/^sony-[a-f0-9]{64}\.(png|jpg|webp)$/.test(n));if(entries.length<=64)return;
   const stats=await Promise.all(entries.map(async n=>({n,t:(await fs.lstat(path.join(this.dir,n))).mtimeMs})));stats.sort((a,b)=>b.t-a.t);for(const {n}of stats.slice(64))if(n!==keep)await fs.unlink(path.join(this.dir,n));
  }catch{}
 }
}
