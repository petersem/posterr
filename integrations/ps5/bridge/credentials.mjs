import path from 'node:path';
import {readBounded,atomicWrite} from './files.mjs';
export class CredentialStore{
 constructor(dir,{approved=process.env.PS5_ONGOING_ACCESS_APPROVED==='yes',now=Date.now}={}){if(!approved)throw new Error('Ongoing access approval required');if(!path.isAbsolute(dir))throw new Error('Private directory must be absolute');this.dir=dir;this.now=now;}
 async load(){try{const value=JSON.parse(await readBounded(path.join(this.dir,'authorization.json'),16384,{privateFile:true}));if(typeof value.refreshToken!=='string'||value.refreshToken.length<10||value.refreshToken.length>8192||!Number.isFinite(value.expiresAt)||value.expiresAt<=this.now())throw new Error('Authorization expired');return value;}catch{throw new Error('Reconnection required');}}
 async save(auth){
  const ttl=Number(auth?.refreshTokenExpiresIn),token=auth?.refreshToken;
  if(typeof token!=='string'||token.length<10||token.length>8192||!Number.isFinite(ttl)||ttl<=0||ttl>400*86400)throw new Error('Invalid authorization');
  await atomicWrite(this.dir,'authorization.json',JSON.stringify({version:1,refreshToken:token,expiresAt:this.now()+ttl*1000})+'\n',{privateFile:true});
 }
}
