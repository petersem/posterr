import path from 'node:path';
import {readBounded,atomicWrite} from './files.mjs';
const fields={steamgriddb:['key'],igdb:['clientId','clientSecret']};
const valid=(p,v)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields[p]?.length&&fields[p].every(k=>typeof v[k]==='string'&&/^[A-Za-z0-9_-]{16,256}$/.test(v[k]));
export class ProviderSecrets{
 constructor(dir,{approved={steamgriddb:false,igdb:false}}={}){if(!path.isAbsolute(dir))throw Error('Private directory required');this.dir=dir;this.approved=approved;}
 async load(provider){if(!fields[provider]||this.approved[provider]!==true)throw Error('Provider access not approved');try{const v=JSON.parse(await readBounded(path.join(this.dir,provider+'.json'),4096,{privateFile:true}));if(v.version!==1||Object.keys(v).length!==2||!valid(provider,v.credentials))throw Error();return v.credentials;}catch{throw Error('Provider connection required');}}
 async save(provider,credentials){if(!fields[provider]||this.approved[provider]!==true||!valid(provider,credentials))throw Error('Provider connection not accepted');await atomicWrite(this.dir,provider+'.json',JSON.stringify({version:1,credentials})+'\n',{privateFile:true});}
}
export function providerApproval(env=process.env){return {steamgriddb:env.PS5_SGDB_ACCESS_APPROVED==='yes',igdb:env.PS5_IGDB_ACCESS_APPROVED==='yes'};}
