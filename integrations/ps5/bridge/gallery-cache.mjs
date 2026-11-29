import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {readBounded,atomicWrite,rasterType,safeName} from './files.mjs';
const MAX=5*1024*1024;
export function imageURL(value){
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash)return null;
 const sg=u.hostname==='cdn2.steamgriddb.com'&&/^\/(?:grid|hero)\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/.test(u.pathname);
 const ig=u.hostname==='images.igdb.com'&&/^\/igdb\/image\/upload\/t_1080p\/[A-Za-z0-9_]{1,80}\.jpg$/.test(u.pathname);
 return sg||ig?u:null;}catch{return null;}
}
export function rasterInfo(b){
 const type=rasterType(b);if(!type)return null;let width,height;
 if(type==='png'){
  for(let p=8;p+12<=b.length;){const n=b.readUInt32BE(p),kind=b.toString('ascii',p+4,p+8);if(kind==='acTL'||kind==='fcTL'||kind==='fdAT')return null;p+=n+12;}
  width=b.readUInt32BE(16);height=b.readUInt32BE(20);
 }else if(type==='jpg'){
  let p=2;while(p<b.length){if(b[p++]!==255)return null;while(b[p]===255)p++;const marker=b[p++];if(marker===217)break;const len=b.readUInt16BE(p);if([192,193,194].includes(marker)){height=b.readUInt16BE(p+3);width=b.readUInt16BE(p+5);break;}p+=len;}
 }else{
  for(let p=12;p+8<=b.length;){const kind=b.toString('ascii',p,p+4),len=b.readUInt32LE(p+4),start=p+8;
   if(kind==='VP8X'){width=b.readUIntLE(start+4,3)+1;height=b.readUIntLE(start+7,3)+1;break;}
   if(kind==='VP8 '){width=b.readUInt16LE(start+6)&0x3fff;height=b.readUInt16LE(start+8)&0x3fff;break;}
   if(kind==='VP8L'){const bits=b.readUInt32LE(start+1);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;break;}p+=8+len+(len&1);
  }
 }
 return width&&height?{type,width,height,kind:width/height<.8?'portrait':width/height>1.2?'landscape':'square'}:null;
}
export class GalleryCache{
 constructor({dir,transport=globalThis.fetch,maxBytes=250*1024*1024}={}){this.dir=dir;this.transport=transport;this.maxBytes=Math.max(MAX,Math.min(maxBytes,500*1024*1024));}
 async existing(file){if(!safeName(file))return null;try{const b=await readBounded(path.join(this.dir,file),MAX),info=rasterInfo(b);return info?{file,...info,contentHash:crypto.createHash('sha256').update(b).digest('hex')}:null;}catch{return null;}}
 async get(url){
  const u=imageURL(url);if(!u)return null;const hash=crypto.createHash('sha256').update(u.href).digest('hex');
  for(const ext of ['png','jpg','webp']){const found=await this.existing('gallery-'+hash+'.'+ext);if(found&&found.width>=400&&found.height>=400&&found.width<=2560&&found.height<=2560&&found.width*found.height<=4000000)return found;}
  try{
   const r=await this.transport(u.href,{method:'GET',headers:{Accept:'image/png,image/jpeg,image/webp'},redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
   if(!r.ok||!/^image\/(png|jpeg|webp)(?:;|$)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length')||0)>MAX)return null;
   const chunks=[];let size=0;for await(const c of r.body){size+=c.length;if(size>MAX)return null;chunks.push(c);}
   const bytes=Buffer.concat(chunks),info=rasterInfo(bytes);if(!info||info.width<400||info.height<400||info.width>2560||info.height>2560||info.width*info.height>4000000)return null;
   const file='gallery-'+hash+'.'+info.type;await atomicWrite(this.dir,file,bytes);return {file,...info,contentHash:crypto.createHash('sha256').update(bytes).digest('hex')};
  }catch{return null;}
 }
 async logo(url){
  if(typeof url!=='string'||!/^https:\/\/images\.igdb\.com\/igdb\/image\/upload\/t_logo_med\/[A-Za-z0-9_]{1,80}\.png$/.test(url))return null;
  const file='igdb-logo-'+crypto.createHash('sha256').update(url).digest('hex')+'.png';
  const valid=i=>i&&i.type==='png'&&i.width>=1&&i.height>=1&&i.width<=512&&i.height<=512&&i.width*i.height<=262144;
  try{const b=await readBounded(path.join(this.dir,file),1048576),i=rasterInfo(b);if(valid(i))return {file,width:i.width,height:i.height};}catch{}
  try{
   const r=await this.transport(url,{method:'GET',headers:{Accept:'image/png'},redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
   if(!r.ok||!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length')||0)>1048576)return null;
   const chunks=[];let size=0;for await(const c of r.body){size+=c.length;if(size>1048576)return null;chunks.push(c);}
   const bytes=Buffer.concat(chunks),info=rasterInfo(bytes);if(!valid(info))return null;
   await atomicWrite(this.dir,file,bytes);return {file,width:info.width,height:info.height};
  }catch{return null;}
 }
 async prune(keep=[]){
  const retained=new Set(keep);let items=[];
  try{for(const file of await fs.readdir(this.dir)){
   if(!/^(?:gallery|igdb-logo)-[a-f0-9]{64}\.(?:png|jpg|webp)$/.test(file))continue;
   const s=await fs.lstat(path.join(this.dir,file));if(s.isFile()&&!s.isSymbolicLink())items.push({file,size:s.size,time:s.mtimeMs});
  }
  let total=items.reduce((n,x)=>n+x.size,0);items.sort((a,b)=>a.time-b.time);
  for(const x of items){if(total<=this.maxBytes)break;if(retained.has(x.file))continue;await fs.unlink(path.join(this.dir,x.file));total-=x.size;}
  }catch{}
 }
}
