const routes={
 steamgriddb:u=>u.hostname==='www.steamgriddb.com'&&/^\/api\/v2\/(?:search\/autocomplete\/[^/]{1,800}|games\/id\/[1-9][0-9]{0,12}|(?:grids|heroes)\/game\/[1-9][0-9]{0,12})$/.test(u.pathname),
 twitch:u=>u.hostname==='id.twitch.tv'&&u.pathname==='/oauth2/token'&&!u.search,
 igdb:u=>u.hostname==='api.igdb.com'&&['/v4/games'].includes(u.pathname)&&!u.search
};
export class ProviderError extends Error{constructor(code='unavailable',retryAt=null){super('Artwork provider unavailable');this.code=code;this.retryAt=retryAt;}}
export class ProviderHTTP{
 constructor({transport=globalThis.fetch,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){this.transport=transport;this.now=now;this.sleep=sleep;this.retry=new Map();this.last=new Map();this.failures=new Map();}
 async json(provider,url,{headers={},body}={}){
  let u;try{u=new URL(url);}catch{throw new ProviderError('blocked');}
  const method=provider==='steamgriddb'?'GET':'POST';
  if(!routes[provider]?.(u)||u.protocol!=='https:'||u.username||u.password||u.port||u.hash||(provider==='steamgriddb'&&body!==undefined))throw new ProviderError('blocked');
  if(provider==='steamgriddb'&&[...u.searchParams.keys()].some(k=>!['types','nsfw','humor','epilepsy','dimensions','styles','limit','page','mimes'].includes(k)))throw new ProviderError('blocked');
  const due=this.retry.get(provider)||0;if(due>this.now())throw new ProviderError('rate_limited',due);
  const wait=1000-(this.now()-(this.last.get(provider)??-Infinity));if(wait>0)await this.sleep(wait);
  this.last.set(provider,this.now());
  try{
   const r=await this.transport(u.href,{method,headers:{Accept:'application/json',...headers},...(body===undefined?{}:{body}),redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
   if(r.status===429){
    const raw=(r.headers.get('retry-after')||'').trim(),numeric=/^[0-9]+$/.test(raw),seconds=numeric?Number(raw):null,date=numeric?NaN:Date.parse(raw);
    const delay=numeric?seconds*1000:Number.isFinite(date)?date-this.now():60000;
    // Valid long waits are not truncated to ordinary exponential-backoff limits.
    // Absurd (>30 day/overflow) waits fail closed for this process until operator review/restart.
    const until=!Number.isFinite(delay)||delay>30*86400000?8640000000000000:this.now()+Math.max(1000,delay);
    this.retry.set(provider,until);throw new ProviderError('rate_limited',until);
   }
   if(!r.ok)throw new ProviderError([401,403].includes(r.status)?'unauthorized':'unavailable');
   if(!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length')||0)>1048576)throw new ProviderError('invalid_response');
   const chunks=[];let length=0;for await(const c of r.body){length+=c.length;if(length>1048576)throw new ProviderError('invalid_response');chunks.push(c);}
   const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));this.failures.set(provider,0);return value;
  }catch(e){
   if(e instanceof ProviderError&&['rate_limited','blocked'].includes(e.code))throw e;
   const n=Math.min((this.failures.get(provider)||0)+1,6);this.failures.set(provider,n);this.retry.set(provider,this.now()+Math.min(3600000,30000*2**(n-1)));
   throw new ProviderError(e instanceof ProviderError?e.code:'unavailable',this.retry.get(provider));
  }
 }
}
export function cleanText(value,max=160){return typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():null;}
export function normalizedTitle(value){const s=cleanText(value);return s?s.replace(/[™®©]/g,'').normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/[^\p{L}\p{N}]+/gu,' ').trim():null;}
export function exactMatch(title,candidates){const n=normalizedTitle(title),matches=candidates.filter(c=>normalizedTitle(c.name)===n);return matches.length===1?matches[0]:null;}
