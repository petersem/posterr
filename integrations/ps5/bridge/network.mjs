// A fail-closed outbound allowlist. No redirects, other accounts, libraries or trophies.
export class SonyError extends Error{constructor(code){super('Sony request unavailable');this.code=code;}}
export function createSonyFetch(transport=globalThis.fetch){return async function(input,options={}){
 const u=new URL(String(input)),method=(options.method||'GET').toUpperCase();
 const authorize=u.hostname==='ca.account.sony.com'&&u.pathname==='/api/authz/v3/oauth/authorize'&&method==='GET';
 const token=u.hostname==='ca.account.sony.com'&&u.pathname==='/api/authz/v3/oauth/token'&&method==='POST';
 const presence=u.hostname==='m.np.playstation.com'&&u.pathname==='/api/userProfile/v1/internal/users/me/basicPresences'&&method==='GET';
 if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||!(authorize||token||presence)||(token&&u.search)||(presence&&u.search!==''&&u.search!=='?type=primary'))throw new SonyError('blocked');
 try{const response=await transport(u.href,{...options,signal:AbortSignal.timeout(8000),redirect:authorize?'manual':'error'});
  if(authorize&&response.status>=300&&response.status<400)return response;
  if(!response.ok)throw new SonyError(response.status===401||response.status===403?'reauthorize':response.status===429?'rate_limit':'unavailable');
  // Limit JSON responses before parsing, including chunked ones.
  const chunks=[];let size=0;for await(const part of response.body){size+=part.length;if(size>262144)throw new SonyError('oversize');chunks.push(part);}
  return new Response(Buffer.concat(chunks),{status:response.status,headers:response.headers});
 }catch(e){if(e instanceof SonyError)throw e;throw new SonyError('unavailable');}
};}
