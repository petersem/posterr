import {createSonyFetch} from './network.mjs';
import {exchangeNpssoForAccessCode,exchangeAccessCodeForAuthTokens,exchangeRefreshTokenForAuthTokens,getBasicPresence} from 'psn-api';
let installed=false;
export function guardSony(){if(!installed){globalThis.fetch=createSonyFetch(globalThis.fetch);installed=true;}}
export class SonySession{
 constructor(store,{api={exchangeNpssoForAccessCode,exchangeAccessCodeForAuthTokens,exchangeRefreshTokenForAuthTokens,getBasicPresence},now=Date.now}={}){this.store=store;this.api=api;this.now=now;this.access=null;this.expiresAt=0;this.closing=false;}
 async accept(auth){if(typeof auth?.accessToken!=='string'||!auth.accessToken||!Number.isFinite(Number(auth.expiresIn))||Number(auth.expiresIn)<=120)throw new Error('Authorization unavailable');await this.store.save(auth);if(this.closing)return;this.access=auth.accessToken;this.expiresAt=this.now()+Math.min(Number(auth.expiresIn),86400)*1000;}
 async enroll(npsso){if(typeof npsso!=='string'||!/^[A-Za-z0-9_-]{64}$/.test(npsso))throw new Error('Invalid connection value');let code,auth;try{code=await this.api.exchangeNpssoForAccessCode(npsso);auth=await this.api.exchangeAccessCodeForAuthTokens(code);await this.accept(auth);}finally{npsso=null;code=null;auth=null;}}
 async refresh(){let saved,auth;try{saved=await this.store.load();auth=await this.api.exchangeRefreshTokenForAuthTokens(saved.refreshToken);await this.accept(auth);}finally{saved=null;auth=null;}}
 async presence(){if(this.closing)throw new Error('Session closing');if(!this.access||this.now()>=this.expiresAt-60000)await this.refresh();if(this.closing)throw new Error('Session closing');return this.api.getBasicPresence({accessToken:this.access},'me');}
 beginClose(){this.closing=true;}
 close(){this.closing=true;this.access=null;this.expiresAt=0;}
}
