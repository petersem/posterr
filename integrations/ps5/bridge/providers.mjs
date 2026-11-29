import {ProviderError,cleanText} from './provider-network.mjs';
const validId=x=>Number.isSafeInteger(x)&&x>0&&x<=9999999999999;
const basic=x=>validId(x?.id)&&cleanText(x.name)?{id:x.id,name:cleanText(x.name)}:null;
const imageId=s=>typeof s==='string'&&/^[A-Za-z0-9_]{1,80}$/.test(s);
export class SteamGridDB{
 constructor({http,secrets}){this.http=http;this.secrets=secrets;}
 async request(route,query=''){const {key}=await this.secrets.load('steamgriddb');const r=await this.http.json('steamgriddb','https://www.steamgriddb.com/api/v2/'+route+query,{headers:{Authorization:'Bearer '+key}});if(r?.success!==true||r.data===undefined)throw new ProviderError('invalid_response');return r.data;}
 async search(title){if(!cleanText(title))throw new ProviderError('invalid_query');const rows=await this.request('search/autocomplete/'+encodeURIComponent(title));if(!Array.isArray(rows))throw new ProviderError('invalid_response');return rows.slice(0,30).map(basic).filter(Boolean).slice(0,10);}
 async game(id){if(!validId(id))throw new ProviderError('invalid_query');const v=basic(await this.request('games/id/'+id));if(!v||v.id!==id)throw new ProviderError('invalid_response');return v;}
 async assets(id){
  if(!validId(id))throw new ProviderError('invalid_query');
  const out=[];for(const [endpoint,category,singular]of [['grids','poster','grid'],['heroes','artwork','hero']]){
   const rows=await this.request(endpoint+'/game/'+id,'?types=static&nsfw=false&humor=false&epilepsy=false&limit=30&page=0'+(endpoint==='grids'?'&dimensions=600x900,660x930,512x512,1024x1024':''));
   if(!Array.isArray(rows))throw new ProviderError('invalid_response');
   for(const a of rows.slice(0,60)){
    // Missing safety flags are not assumed false: no download until schema is known.
    if(!validId(a?.id)||a.nsfw!==false||a.humor!==false||a.epilepsy!==false||a.animated===true||a.type==='animated'||!['image/png','image/jpeg','image/webp'].includes(a.mime)||!Number.isInteger(a.width)||!Number.isInteger(a.height)||a.width<400||a.height<400||a.width>2560||a.height>2560||a.width*a.height>4000000)continue;
    let u;try{u=new URL(a.url);}catch{continue;}if(u.protocol!=='https:'||u.hostname!=='cdn2.steamgriddb.com'||u.username||u.password||u.port||u.search||u.hash||!/^\/(?:grid|hero)\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/.test(u.pathname))continue;
    out.push({id:'steamgriddb:'+singular+':'+a.id,url:u.href,width:a.width,height:a.height,category,source:'steamgriddb',sourceUrl:'https://www.steamgriddb.com/'+singular+'/'+a.id,author:cleanText(a.author?.name,200),score:Number.isFinite(a.score)?Math.max(-1000,Math.min(100000,a.score)):0});
   }
  }return out.sort((a,b)=>b.score-a.score).slice(0,20);
 }
}
export class IGDB{
 constructor({http,secrets,now=Date.now}){this.http=http;this.secrets=secrets;this.now=now;this.token=null;this.tokenExpiry=0;}
 close(){this.token=null;this.tokenExpiry=0;}
 async query(body){
  const credentials=await this.secrets.load('igdb');
  if(!this.token||this.now()>=this.tokenExpiry-60000){
   const r=await this.http.json('twitch','https://id.twitch.tv/oauth2/token',{headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:credentials.clientId,client_secret:credentials.clientSecret,grant_type:'client_credentials'}).toString()});
   if(typeof r.access_token!=='string'||!/^[A-Za-z0-9_-]{16,4096}$/.test(r.access_token)||!Number.isFinite(r.expires_in)||r.expires_in<=60)throw new ProviderError('invalid_response');
   this.token=r.access_token;this.tokenExpiry=this.now()+Math.min(r.expires_in,86400)*1000;
  }
  try{return await this.http.json('igdb','https://api.igdb.com/v4/games',{headers:{'Client-ID':credentials.clientId,Authorization:'Bearer '+this.token,'Content-Type':'text/plain'},body});}
  catch(e){if(e.code==='unauthorized')this.close();throw e;}
 }
 async search(title){
  if(!cleanText(title))throw new ProviderError('invalid_query');
  const rows=await this.query('search '+JSON.stringify(title)+'; fields id,name,platforms.name; limit 10;');
  if(!Array.isArray(rows))throw new ProviderError('invalid_response');
  return rows.map(x=>({...basic(x),ps5:Array.isArray(x.platforms)&&x.platforms.some(p=>p?.name==='PlayStation 5')})).filter(x=>validId(x.id)&&x.name&&x.ps5).map(({id,name})=>({id,name}));
 }
 async game(id){
  if(!validId(id))throw new ProviderError('invalid_query');
  const rows=await this.query('where id = '+id+'; fields id,name,slug,summary,first_release_date,release_dates.y,release_dates.date,release_dates.platform.name,genres.name,game_modes.name,aggregated_rating,aggregated_rating_count,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,involved_companies.company.logo.image_id,involved_companies.company.logo.animated,platforms.name,cover.image_id,cover.width,cover.height,screenshots.image_id,screenshots.width,screenshots.height,artworks.image_id,artworks.width,artworks.height; limit 1;');
  const x=Array.isArray(rows)&&rows.length===1?rows[0]:null,b=basic(x);
  if(!b||b.id!==id||!Array.isArray(x.platforms)||!x.platforms.some(p=>p?.name==='PlayStation 5'))throw new ProviderError('invalid_response');
  return {...b,metadata:igdbMetadata(x),slug:typeof x.slug==='string'&&/^[a-z0-9-]{1,200}$/.test(x.slug)?x.slug:null,cover:x.cover,screenshots:x.screenshots,artworks:x.artworks};
 }
 async assets(id,game=null){
  const g=game||await this.game(id),out=[];
  for(const [category,list]of [['screenshot',g.screenshots],['artwork',g.artworks],['cover',g.cover?[g.cover]:[]]]){
   if(!Array.isArray(list))continue;
   for(const a of list.slice(0,20)){
    if(!imageId(a?.image_id)||!Number.isInteger(a.width)||!Number.isInteger(a.height)||a.width<400||a.height<400||a.width>16384||a.height>16384)continue;
    const scale=Math.min(1,1920/Math.max(a.width,a.height));
    out.push({id:'igdb:'+category+':'+a.image_id,url:'https://images.igdb.com/igdb/image/upload/t_1080p/'+a.image_id+'.jpg',width:Math.max(1,Math.round(a.width*scale)),height:Math.max(1,Math.round(a.height*scale)),category,source:'igdb',sourceUrl:g.slug?'https://www.igdb.com/games/'+g.slug:null,author:null,score:0});
   }
  }return out.slice(0,20);
 }
}

// Game-level IGDB external-critic aggregate, not user/combined score or a PS5-only score.
export function igdbMetadata(x){
 const year=n=>Number.isInteger(n)&&n>=1970&&n<=2200?n:null;
 const timestamp=n=>Number.isFinite(n)&&n>0?year(new Date(n*1000).getUTCFullYear()):null;
 const years=(Array.isArray(x.release_dates)?x.release_dates:[]).filter(r=>r?.platform?.name==='PlayStation 5').map(r=>year(r.y)||timestamp(r.date)).filter(Boolean);
 const release=years.length?{year:Math.min(...years),basis:'ps5'}:timestamp(x.first_release_date)?{year:timestamp(x.first_release_date),basis:'original'}:null;
 const names=rows=>[...new Set((Array.isArray(rows)?rows:[]).map(v=>cleanText(v?.name,80)).filter(Boolean))].slice(0,8);
 const companies=[];
 for(const row of (Array.isArray(x.involved_companies)?x.involved_companies:[]).slice(0,40)){
  const name=cleanText(row?.company?.name,160);if(!name||!(row.developer===true||row.publisher===true))continue;
  const existing=companies.find(c=>c.name===name);if(existing){existing.developer ||= row.developer===true;existing.publisher ||= row.publisher===true;continue;}
  if(companies.length>=8)continue;
  const id=row.company.logo?.image_id;
  companies.push({name,developer:row.developer===true,publisher:row.publisher===true,logo:null,logoUrl:imageId(id)&&row.company.logo?.animated!==true?'https://images.igdb.com/igdb/image/upload/t_logo_med/'+id+'.png':null});
 }
 return {source:'igdb',gameId:x.id,summary:typeof x.summary==='string'?cleanText(x.summary.replace(/\s+/g,' ').trim().slice(0,600),600):null,sourceUrl:typeof x.slug==='string'&&/^[a-z0-9-]{1,200}$/.test(x.slug)?'https://www.igdb.com/games/'+x.slug:null,release,genres:names(x.genres),modes:names(x.game_modes),criticScore:Number.isFinite(x.aggregated_rating)&&x.aggregated_rating>=0&&x.aggregated_rating<=100&&x.aggregated_rating_count!==0?{value:x.aggregated_rating,count:Number.isSafeInteger(x.aggregated_rating_count)&&x.aggregated_rating_count>0&&x.aggregated_rating_count<=1000000?x.aggregated_rating_count:null}:null,companies};
}
