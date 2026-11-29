'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {rasterType}=require('./files');
const {gameId}=require('./gallery-schema');
const MAX_FILE=5*1024*1024,MAX_TOTAL=100*1024*1024,MAX_MANIFEST=512*1024,MAX_GAMES=64,MAX_IMAGES=20;
const ID=/^upload:[a-f0-9]{64}$/, FILE=/^[a-f0-9]{64}\.(?:jpg|png|webp)$/;
const TYPES={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
class UploadError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
const fail=(code='uploads_unavailable',status=503)=>{throw new UploadError(code,status);};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function root(dir){
 if(typeof dir!=='string'||!path.isAbsolute(dir)||path.resolve(dir)!==dir||fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory())fail();
 return dir;
}
function directory(dir,create=false){
 root(dir);const d=path.join(dir,'uploads');
 try{const s=fs.lstatSync(d);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(d)!==d)fail();}
 catch(e){if(e.code!=='ENOENT')throw e;if(!create)return null;fs.mkdirSync(d,{mode:0o755});}
 return d;
}
function readFile(file,max){
 const before=fs.lstatSync(file);if(!before.isFile()||before.nlink!==1)fail();if(fs.realpathSync(file)!==file)fail();
 if(!before.isFile()||before.nlink!==1||before.size<1||before.size>max)fail();
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1||s.dev!==before.dev||s.ino!==before.ino||s.size!==before.size)fail();
  const data=Buffer.alloc(s.size+1);let n=0;while(n<data.length){const x=fs.readSync(fd,data,n,data.length-n,null);if(!x)break;n+=x;}
  const after=fs.fstatSync(fd);if(n!==s.size||s.mtimeMs!==after.mtimeMs||s.ctimeMs!==after.ctimeMs||s.nlink!==after.nlink||fs.realpathSync(file)!==file)fail();
  return data.subarray(0,n);
 }finally{fs.closeSync(fd);}
}
function imageInfo(bytes){
 let type;try{type=rasterType(bytes);}catch{fail('invalid_image',400);}if(!type)fail('invalid_image',400);
 let width,height;
 if(type==='image/png'){
  width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);
  for(let p=8;p+12<=bytes.length;){const n=bytes.readUInt32BE(p),kind=bytes.toString('ascii',p+4,p+8);if(['acTL','fcTL','fdAT'].includes(kind))fail('animated_image',400);p+=n+12;}
 }else if(type==='image/jpeg'){
  let p=2;while(p<bytes.length){if(bytes[p++]!==255)break;while(bytes[p]===255)p++;const marker=bytes[p++];if(marker===217)break;const length=bytes.readUInt16BE(p);if([192,193,194].includes(marker)){height=bytes.readUInt16BE(p+3);width=bytes.readUInt16BE(p+5);break;}p+=length;}
 }else{
  for(let p=12;p+8<=bytes.length;){const kind=bytes.toString('ascii',p,p+4),n=bytes.readUInt32LE(p+4),b=p+8;
   if(kind==='VP8X'){width=bytes.readUIntLE(b+4,3)+1;height=bytes.readUIntLE(b+7,3)+1;break;}
   if(kind==='VP8 '){width=bytes.readUInt16LE(b+6)&16383;height=bytes.readUInt16LE(b+8)&16383;break;}
   if(kind==='VP8L'){const bits=bytes.readUInt32LE(b+1);width=(bits&16383)+1;height=((bits>>>14)&16383)+1;break;}
   p=b+n+(n&1);
  }
 }
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||width*height>25000000)fail('invalid_image',400);
 return {width,height,kind:width===height?'square':width>height?'landscape':'portrait',type,bytes:bytes.length};
}
function manifest(dir){
 root(dir);directory(dir);const f=path.join(dir,'uploads.json');let bytes;
 try{bytes=readFile(f,MAX_MANIFEST);}catch(e){if(e.code==='ENOENT')return {version:1,revision:0,games:{}};throw e;}
 const m=JSON.parse(bytes.toString('utf8'));
 if(!exact(m,['version','revision','games'])||m.version!==1||!Number.isSafeInteger(m.revision)||m.revision<0||!m.games||typeof m.games!=='object'||Array.isArray(m.games)||Object.keys(m.games).length>MAX_GAMES)fail();
 let total=0;const ids=new Set();
 for(const [game,images]of Object.entries(m.games)){
  if(!gameId(game)||!Array.isArray(images)||images.length>MAX_IMAGES)fail();
  for(const x of images){
   if(!exact(x,['id','width','height','kind','type','bytes'])||!ID.test(x.id)||ids.has(x.id)||!Object.hasOwn(TYPES,x.type)||!Number.isInteger(x.bytes)||x.bytes<20||x.bytes>MAX_FILE||!Number.isInteger(x.width)||!Number.isInteger(x.height)||x.width<1||x.height<1||x.width>8192||x.height>8192||x.width*x.height>25000000||x.kind!==(x.width===x.height?'square':x.width>x.height?'landscape':'portrait'))fail();
   ids.add(x.id);total+=x.bytes;
  }
 }
 if(total>MAX_TOTAL)fail();return m;
}
function protect(action){try{return action();}catch(e){if(e instanceof UploadError)throw e;throw new UploadError('uploads_unavailable',503);}}
function view(m,game){return {revision:m.revision,images:JSON.parse(JSON.stringify(Object.hasOwn(m.games,game)?m.games[game]:[]))};}
function validateGame(game){if(!gameId(game))fail('invalid_game',400);}
function readUploads(dir,game){return protect(()=>{validateGame(game);return view(manifest(dir),game);});}
function fileName(x){return x.id.slice(7)+'.'+TYPES[x.type];}
function sameDirectory(d,s){const a=fs.lstatSync(d);if(fs.realpathSync(d)!==d||!a.isDirectory()||a.dev!==s.dev||a.ino!==s.ino)fail();}
function syncDirectory(d){const fd=fs.openSync(d,fs.constants.O_RDONLY);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function atomicManifest(dir,m){
 const data=Buffer.from(JSON.stringify(m)+'\n');if(data.length>MAX_MANIFEST)fail('upload_limit',413);
 const before=fs.lstatSync(root(dir)),file=path.join(dir,'uploads.json'),tmp=path.join(dir,'.uploads-'+crypto.randomBytes(16).toString('hex')+'.tmp');
 let fd;
 try{
  fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o644);
  fs.writeFileSync(fd,data);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;sameDirectory(dir,before);
  try{const s=fs.lstatSync(file);if(!s.isFile()||s.nlink!==1||fs.realpathSync(file)!==file)fail();}catch(e){if(e.code!=='ENOENT')throw e;}
  fs.renameSync(tmp,file);syncDirectory(dir);
 }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch{}}
}
function usage(d){
 let total=0,count=0;for(const name of fs.readdirSync(d)){
  if(!FILE.test(name))fail();const file=path.join(d,name),s=fs.lstatSync(file);
  if(!s.isFile()||s.nlink!==1||s.size<1||s.size>MAX_FILE||fs.realpathSync(file)!==file)fail();
  total+=s.size;if(++count>MAX_GAMES*MAX_IMAGES||total>MAX_TOTAL)fail('upload_limit',413);
 }return {total,count};
}
function cas(m,revision){if(!Number.isSafeInteger(revision)||revision!==m.revision)fail('revision_conflict',409);if(m.revision===Number.MAX_SAFE_INTEGER)fail();}
function addUpload(dir,request){return protect(()=>{
 if(!exact(request,['gameId','revision','bytes']))fail('invalid_upload',400);
 validateGame(request.gameId);if(!Buffer.isBuffer(request.bytes)||request.bytes.length>MAX_FILE)fail('image_too_large',413);
 const info=imageInfo(request.bytes),m=manifest(dir);cas(m,request.revision);
 let images=Object.hasOwn(m.games,request.gameId)?m.games[request.gameId]:null;
 if(!images){if(Object.keys(m.games).length>=MAX_GAMES)fail('upload_limit',413);images=[];Object.defineProperty(m.games,request.gameId,{value:images,enumerable:true,writable:true});}
 if(images.length>=MAX_IMAGES)fail('upload_limit',413);
 const d=directory(dir,true),before=fs.lstatSync(d),used=usage(d);if(used.total+info.bytes>MAX_TOTAL||used.count>=MAX_GAMES*MAX_IMAGES)fail('upload_limit',413);
 const x={id:'upload:'+crypto.randomBytes(32).toString('hex'),...info},file=path.join(d,fileName(x));let fd;
 try{
  fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o644);fs.writeFileSync(fd,request.bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  sameDirectory(d,before);syncDirectory(d);images.push(x);m.revision++;atomicManifest(dir,m);
  return view(m,request.gameId);
 }finally{if(fd!==undefined)fs.closeSync(fd);/* Failed writes may leave quota-counted orphans; never unlink a possibly committed image. */}
});}
function removeUpload(dir,request){return protect(()=>{
 if(!exact(request,['gameId','revision','id']))fail('invalid_upload',400);validateGame(request.gameId);if(!ID.test(request.id))fail('invalid_upload',400);
 const m=manifest(dir);cas(m,request.revision);const images=Object.hasOwn(m.games,request.gameId)?m.games[request.gameId]:[],index=images.findIndex(x=>x.id===request.id);
 if(index<0)fail('upload_not_found',404);const x=images[index],d=directory(dir);if(!d)fail();
 const file=path.join(d,fileName(x));let original=null;
 try{original=fs.lstatSync(file);if(!original.isFile()||original.nlink!==1||fs.realpathSync(file)!==file)fail();}catch(e){if(e.code!=='ENOENT')throw e;}
 images.splice(index,1);if(!images.length)delete m.games[request.gameId];m.revision++;atomicManifest(dir,m);
 // Manifest removal is authoritative. Unlink only this regular file; a crash
 // may leave a quota-counted orphan, never remove another game's artwork.
 if(original){try{const s=fs.lstatSync(file);if(s.dev===original.dev&&s.ino===original.ino&&s.nlink===1&&!s.isSymbolicLink())fs.unlinkSync(file);}catch{}}
 return view(m,request.gameId);
});}
function readUpload(dir,game,id){
 try{validateGame(game);if(!ID.test(id))return null;const m=manifest(dir),x=(Object.hasOwn(m.games,game)?m.games[game]:[]).find(x=>x.id===id);if(!x)return null;
  const d=directory(dir);if(!d)return null;const bytes=readFile(path.join(d,fileName(x)),MAX_FILE),info=imageInfo(bytes);
  if(Object.keys(info).some(k=>info[k]!==x[k]))return null;return {bytes,type:x.type};
 }catch{return null;}
}
module.exports={UploadError,readUploads,addUpload,removeUpload,readUpload,imageInfo,MAX_FILE,MAX_TOTAL,MAX_IMAGES};
