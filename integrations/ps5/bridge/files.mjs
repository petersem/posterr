import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const validatedRaster=createRequire(import.meta.url)('../posterr/files.js').rasterType;
export const safeName=v=>typeof v==='string'&&v.length<=100&&/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:png|jpg|jpeg|webp)$/i.test(v)&&!v.includes('..');
export async function readBounded(file,max=16384,{privateFile=false}={}){
 if(!path.isAbsolute(file)||(await fs.realpath(file))!==path.resolve(file))throw new Error('Unsafe file path');
 if(privateFile){const parent=await fs.lstat(path.dirname(file));if(!parent.isDirectory()||(parent.mode&0o077)!==0||parent.uid!==process.getuid?.())throw new Error('Unsafe private directory');}
 const h=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const stat=await h.stat();if(!stat.isFile()||stat.size>max||(privateFile&&((stat.mode&0o077)!==0||stat.uid!==process.getuid?.())))throw new Error('Unsafe file');
  const buffer=Buffer.alloc(max+1);let offset=0;while(offset<buffer.length){const {bytesRead}=await h.read(buffer,offset,buffer.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}if(offset>max)throw new Error('File too large');return buffer.subarray(0,offset);
 }finally{await h.close();}
}
export async function atomicWrite(dir,name,data,{privateFile=false}={}){
 if(path.basename(name)!==name||name==='.'||name==='..')throw new Error('Invalid filename');
 await fs.mkdir(dir,{recursive:true,mode:privateFile?0o700:0o755});
 const st=await fs.lstat(dir);if((await fs.realpath(dir))!==path.resolve(dir)||!st.isDirectory()||st.isSymbolicLink()||(privateFile&&((st.mode&0o077)!==0||st.uid!==process.getuid?.())))throw new Error('Unsafe directory');
 const temp=path.join(dir,'.'+name+'.'+crypto.randomBytes(12).toString('hex')+'.tmp');
 try{const h=await fs.open(temp,'wx',privateFile?0o600:0o644);try{await h.writeFile(data);await h.sync();}finally{await h.close();}await fs.rename(temp,path.join(dir,name));}
 finally{await fs.unlink(temp).catch(()=>{});}
}
export function rasterType(buffer){return {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[validatedRaster(buffer)]||null;}
