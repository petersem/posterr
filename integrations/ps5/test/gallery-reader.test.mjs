import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import zlib from 'node:zlib';import crypto from 'node:crypto';import {createRequire} from 'node:module';
import {ProviderHTTP,ProviderError,exactMatch,normalizedTitle} from '../bridge/provider-network.mjs';
import {SteamGridDB,IGDB,igdbMetadata} from '../bridge/providers.mjs';import {ProviderSecrets} from '../bridge/provider-secrets.mjs';
import {GalleryCache,imageURL,rasterInfo} from '../bridge/gallery-cache.mjs';import {GalleryService} from '../bridge/gallery.mjs';
const S=createRequire(import.meta.url)('../posterr/gallery-schema.js');
const temp=async t=>{const d=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ps5-gallery-fixture-')));t.after(()=>fs.rm(d,{recursive:true,force:true}));return d;};
const crc=b=>{let n=0xffffffff;for(const x of b){n^=x;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;};
const chunk=(type,data)=>{const t=Buffer.from(type),b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);t.copy(b,4);data.copy(b,8);b.writeUInt32BE(crc(Buffer.concat([t,data])),8+data.length);return b;};
function png(w=600,h=900,animated=false){const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),...(animated?[chunk('acTL',Buffer.alloc(8))]:[]),chunk('IDAT',zlib.deflateSync(Buffer.alloc((w*4+1)*h))),chunk('IEND',Buffer.alloc(0))]);}
const key='FAKE_'+ 'A'.repeat(32),secret='FAKE_'+ 'B'.repeat(32),clientId='FAKE_'+ 'C'.repeat(32);
const creds={load:async p=>p==='steamgriddb'?{key}:{clientId,clientSecret:secret}};
const art={id:10,url:'https://cdn2.steamgriddb.com/grid/abc.png',width:600,height:900,mime:'image/png',nsfw:false,humor:false,epilepsy:false,score:12,author:{name:'Fixture Artist'}};
test('matching keeps sequel/year/edition tokens and rejects ambiguous candidates',()=>{assert.equal(normalizedTitle('Game™ 27'), 'game 27');assert.equal(exactMatch('Game 27',[{id:1,name:'Game 26'}]),null);assert.equal(exactMatch('Game II',[{id:1,name:'Game 2'}]),null);assert.equal(exactMatch('Game',[{id:1,name:'Game Deluxe'}]),null);assert.equal(exactMatch('Game',[{id:1,name:'Game'},{id:2,name:'Game'}]),null);assert.equal(exactMatch('Game 27',[{id:1,name:'Game 27'}]).id,1);});
test('shared schema rejects prototype names, conflicting pins, unknown controls and oversized catalogs',()=>{for(const x of ['__proto__','constructor','prototype'])assert.equal(S.gameId(x),false);const p=S.defaultPreferences();p.games.GAME=S.defaultGamePreferences();assert.ok(S.validatePreferences(p));p.games.GAME.pinned=['steamgriddb:grid:10'];p.games.GAME.hidden=['steamgriddb:grid:10'];assert.equal(S.validatePreferences(p),null);p.games.GAME.hidden=[];p.secret='never';assert.equal(S.validatePreferences(p),null);});
test('provider HTTP blocks unrelated paths and destinations before transport',async()=>{let n=0;const h=new ProviderHTTP({transport:async()=>{n++;},sleep:async()=>{}});for(const [p,u]of [['steamgriddb','https://evil.test/api/v2/search/autocomplete/Game'],['steamgriddb','https://www.steamgriddb.com/api/v2/grids/10'],['igdb','https://api.igdb.com/v4/users'],['twitch','https://id.twitch.tv/oauth2/token?client_secret=x']])await assert.rejects(h.json(p,u));assert.equal(n,0);});
test('provider HTTP bounds JSON and honors rate limit without exposing response bodies',async()=>{let now=1000,n=0;const h=new ProviderHTTP({now:()=>now,sleep:async()=>{},transport:async()=>{n++;return new Response('FAKE_SECRET',{status:429,headers:{'retry-after':'60'}});}});await assert.rejects(h.json('steamgriddb','https://www.steamgriddb.com/api/v2/search/autocomplete/Game'),e=>e.code==='rate_limited'&&!e.message.includes('SECRET'));await assert.rejects(h.json('steamgriddb','https://www.steamgriddb.com/api/v2/search/autocomplete/Game'));assert.equal(n,1);now+=60001;await assert.rejects(h.json('steamgriddb','https://www.steamgriddb.com/api/v2/search/autocomplete/Game'));assert.equal(n,2);const huge=new ProviderHTTP({transport:async()=>new Response('x'.repeat(1048577),{headers:{'content-type':'application/json'}})});await assert.rejects(huge.json('steamgriddb','https://www.steamgriddb.com/api/v2/search/autocomplete/Game'));});
test('SGDB uses GET-only authenticated API; filters unsafe/missing flags and animated metadata',async()=>{const requests=[];const h=new ProviderHTTP({sleep:async()=>{},transport:async(u,o)=>{requests.push({u,o});return Response.json({success:true,data:[art,{...art,id:11,nsfw:true},{...art,id:12,humor:true},{...art,id:13,epilepsy:true},{...art,id:14,animated:true},{...art,id:15,epilepsy:undefined},{...art,id:16,url:'https://evil.test/x.png'},{...art,id:17,width:2561},{...art,id:18,width:2100,height:2000}]});}});const p=new SteamGridDB({http:h,secrets:creds});const a=await p.assets(1);assert.deepEqual(a.map(x=>x.id),['steamgriddb:grid:10','steamgriddb:hero:10']);assert.equal(a[0].author,'Fixture Artist');for(const {u,o}of requests){assert.equal(o.method,'GET');assert.equal(o.headers.Authorization,'Bearer '+key);assert.equal(o.redirect,'error');assert.ok(u.includes('types=static'));if(u.includes('/grids/'))assert.equal(new URL(u).searchParams.get('dimensions'),'600x900,660x930,512x512,1024x1024');assert.equal(o.body,undefined);}});
test('IGDB sends secret only to token POST body, filters non-PS5 and builds fixed image URLs',async()=>{const req=[];let tokenCalls=0;const h=new ProviderHTTP({sleep:async()=>{},transport:async(u,o)=>{req.push({u,o});if(u.includes('id.twitch.tv')){tokenCalls++;return Response.json({access_token:'FAKE_'+'T'.repeat(32),expires_in:3600});}if(o.body.startsWith('search'))return Response.json([{id:1,name:'Fixture Game',platforms:[{name:'PlayStation 5'}]},{id:2,name:'Wrong Platform',platforms:[{name:'PlayStation 4'}]}]);return Response.json([{id:1,name:'Fixture Game',slug:'fixture-game',platforms:[{name:'PlayStation 5'}],screenshots:[{image_id:'fixture_image',width:1920,height:1080}]}]);}});const p=new IGDB({http:h,secrets:creds});assert.deepEqual(await p.search('Fixture Game'),[{id:1,name:'Fixture Game'}]);const a=await p.assets(1);assert.equal(tokenCalls,1);assert.equal(a[0].url,'https://images.igdb.com/igdb/image/upload/t_1080p/fixture_image.jpg');for(const {u,o}of req){assert.equal(u.includes(secret),false);if(u.includes('id.twitch.tv')){assert.equal(o.method,'POST');assert.ok(o.body.includes(secret));}else{assert.equal(o.body.includes(secret),false);assert.equal(o.headers['Client-ID'],clientId);}}p.close();assert.equal(p.token,null);});
test('IGDB query safely quotes titles and rejects wrong platform game match',async()=>{let body;const p=new IGDB({http:{json:async(kind,u,o)=>{if(kind==='twitch')return {access_token:'T'.repeat(32),expires_in:3600};body=o.body;return [{id:1,name:'Game',platforms:[{name:'PlayStation 4'}]}];}},secrets:creds});await p.search('Game"; fields secret; "');assert.ok(body.includes(JSON.stringify('Game"; fields secret; "')));await assert.rejects(p.game(1));});
test('private provider store is approval gated and owner-only; no secret in state directory',async t=>{const d=await temp(t);await fs.chmod(d,0o700);const denied=new ProviderSecrets(d);await assert.rejects(denied.save('steamgriddb',{key}));const s=new ProviderSecrets(d,{approved:{steamgriddb:true,igdb:true}});await s.save('steamgriddb',{key});assert.deepEqual(await s.load('steamgriddb'),{key});assert.equal((await fs.stat(path.join(d,'steamgriddb.json'))).mode&0o777,0o600);await fs.chmod(path.join(d,'steamgriddb.json'),0o644);await assert.rejects(s.load('steamgriddb'));});
test('image cache rejects SSRF, malformed/animated rasters and tiny images; sends no auth',async t=>{const d=await temp(t);let n=0;const c=new GalleryCache({dir:d,transport:async(u,o)=>{n++;assert.equal(o.headers.Authorization,undefined);assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');return new Response(png(),{headers:{'content-type':'image/png'}});}});for(const u of ['http://cdn2.steamgriddb.com/grid/x.png','https://127.0.0.1/grid/x.png','https://cdn2.steamgriddb.com.evil.test/grid/x.png','https://cdn2.steamgriddb.com/grid/x.svg','https://cdn2.steamgriddb.com/grid/x.png?token=x'])assert.equal(await c.get(u),null);assert.equal(n,0);const v=await c.get(art.url);assert.equal(v.width,600);assert.equal(v.kind,'portrait');assert.equal((await c.get(art.url)).file,v.file);assert.equal(n,1);assert.equal(rasterInfo(png(600,900,true)),null);const tiny=new GalleryCache({dir:d,transport:async()=>new Response(png(1,1),{headers:{'content-type':'image/png'}})});assert.equal(await tiny.get('https://cdn2.steamgriddb.com/grid/tiny.png'),null);});
test('cache pruning never deletes manually chosen or Sony artwork',async t=>{const d=await temp(t),c=new GalleryCache({dir:d,maxBytes:5*1024*1024});await fs.writeFile(path.join(d,'manual.png'),'retain');await fs.writeFile(path.join(d,'sony-'+ 'a'.repeat(64)+'.png'),'retain');await fs.writeFile(path.join(d,'gallery-'+ 'b'.repeat(64)+'.png'),Buffer.alloc(6*1024*1024));await c.prune();assert.equal(await fs.readFile(path.join(d,'manual.png'),'utf8'),'retain');assert.equal((await fs.readdir(d)).filter(x=>x.startsWith('gallery-')).length,0);});
const game={id:'PPSA_FIXTURE',title:'Fixture Game'},asset=(id,source='steamgriddb')=>({id:source==='steamgriddb'?'steamgriddb:grid:'+id:'igdb:screenshot:shot'+id,url:'https://cdn2.steamgriddb.com/grid/a'+id+'.png',width:600,height:900,category:source==='steamgriddb'?'poster':'screenshot',source,sourceUrl:source==='steamgriddb'?'https://www.steamgriddb.com/grid/'+id:'https://www.igdb.com/games/fixture-game',author:null,score:1});
async function fixture(t,{provider={},approved={steamgriddb:true,igdb:false},termsReviewed=true}={}){
 const root=await temp(t),stateDir=path.join(root,'state'),controlDir=path.join(root,'control');await fs.mkdir(stateDir);await fs.mkdir(controlDir);let now=100000,calls=0;
 const p={search:async()=>{calls++;return [{id:1,name:game.title}];},game:async id=>({id,name:game.title}),assets:async()=>[asset(10),asset(11)],...provider};
 const cache={existing:async file=>file?.startsWith('gallery-')?{file,width:600,height:900,kind:'portrait',contentHash:file}:null,get:async url=>({file:'gallery-'+crypto.createHash('sha256').update(url).digest('hex')+'.png',width:600,height:900,kind:'portrait'}),prune:async()=>{}};
 const svc=new GalleryService({stateDir,controlDir,cache,providers:{steamgriddb:p},approved,termsReviewed,now:()=>now});t.after(()=>svc.close());
 const read=async()=>JSON.parse(await fs.readFile(path.join(stateDir,'gallery.json'),'utf8'));
 const prefs=S.defaultPreferences();prefs.games[game.id]=S.defaultGamePreferences();
 const save=async()=>{prefs.revision++;await fs.writeFile(path.join(controlDir,'preferences.json'),JSON.stringify(prefs));};
 const tick=async()=>{await svc.observe(game,null);await svc.job;return read();};
 return {svc,read,prefs,save,tick,stateDir,controlDir,advance:n=>now+=n,calls:()=>calls};
}
test('gallery preserves presence contract, acknowledges prefs, pins/hides and stable visual revisions',async t=>{const f=await fixture(t);let g=await f.tick();assert.ok(S.validateGallery(g));assert.deepEqual(g.selectedIds,['steamgriddb:grid:10','steamgriddb:grid:11']);const rev=g.revision;f.advance(3600001);g=await f.tick();assert.equal(g.revision,rev);f.prefs.games[game.id].pinned=['steamgriddb:grid:11'];f.prefs.games[game.id].hidden=['steamgriddb:grid:10'];await f.save();g=await f.tick();assert.deepEqual(g.selectedIds,['steamgriddb:grid:11']);assert.equal(g.prefsRevision,1);assert.ok(!JSON.stringify(g).includes(key));assert.equal((await fs.readdir(f.stateDir)).includes('state.json'),false);});
test('malformed preferences retain last valid hide choices',async t=>{const f=await fixture(t);await f.tick();f.prefs.games[game.id].hidden=['steamgriddb:grid:10'];await f.save();await f.tick();await fs.writeFile(path.join(f.controlDir,'preferences.json'),'{broken');f.advance(3600001);const g=await f.tick();assert.equal(g.images.find(x=>x.id==='steamgriddb:grid:10').hidden,true);});
test('unapproved and unreviewed providers never call transport',async t=>{for(const options of [{approved:{steamgriddb:false,igdb:false}},{termsReviewed:false}]){const f=await fixture(t,options);const g=await f.tick();assert.equal(f.calls(),0);assert.equal(g.images.length,0);assert.ok(['disabled','terms_required'].includes(g.providers.steamgriddb.status));}});
test('ambiguous title never downloads first match',async t=>{let assets=0;const f=await fixture(t,{provider:{search:async()=>[{id:1,name:game.title},{id:2,name:game.title}],assets:async()=>{assets++;return [];}}});const g=await f.tick();assert.equal(g.providers.steamgriddb.status,'ambiguous');assert.equal(g.providers.steamgriddb.match,null);assert.equal(assets,0);});
test('manual mapping must be from current candidates and search does not blindly remap',async t=>{let got=[];const f=await fixture(t,{provider:{search:async()=>[{id:1,name:game.title},{id:2,name:'Other Game'}],game:async id=>{got.push(id);return {id,name:id===1?game.title:'Other Game'};}}});await f.tick();f.prefs.games[game.id].matches.steamgriddb=999;await f.save();f.advance(16000);let g=await f.tick();assert.equal(g.providers.steamgriddb.status,'ambiguous');assert.equal(got.includes(999),false);f.prefs.games[game.id].matches.steamgriddb=2;await f.save();f.advance(16000);g=await f.tick();assert.equal(g.providers.steamgriddb.match.id,2);assert.equal(g.providers.steamgriddb.match.method,'manual');});
test('idle or game switch cannot resurrect a slow gallery job',async t=>{let release;const wait=new Promise(r=>release=r);const f=await fixture(t,{provider:{assets:async()=>{await wait;return [asset(10)];}}});await f.svc.observe(game,null);const job=f.svc.job;await f.svc.observe(null,null);assert.equal(await f.read(),null);release();await job;assert.equal(await f.read(),null);});
test('gallery work is asynchronous, bounded, and provider errors keep fallback behavior',async t=>{let release;const wait=new Promise(r=>release=r);const f=await fixture(t,{provider:{search:async()=>{await wait;throw new ProviderError('unavailable');}}});await f.svc.observe(game,null);assert.ok(f.svc.job);release();await f.svc.job;const g=await f.read();assert.equal(g.providers.steamgriddb.status,'unavailable');assert.deepEqual(g.selectedIds,[]);});
test('manual mappings and hide preferences survive service restart',async t=>{const f=await fixture(t);await f.tick();f.prefs.games[game.id].matches.steamgriddb=1;f.prefs.games[game.id].hidden=['steamgriddb:grid:10'];await f.save();f.advance(16000);await f.tick();await f.svc.close();const second=new GalleryService({stateDir:f.stateDir,controlDir:f.controlDir,cache:f.svc.cache,providers:f.svc.providers,approved:{steamgriddb:true},termsReviewed:true,now:()=>200000});await second.observe(game,null);await second.job;const g=await f.read();assert.equal(g.providers.steamgriddb.match.method,'manual');assert.equal(g.images.find(x=>x.id==='steamgriddb:grid:10').hidden,true);await second.close();});

test('static validation rejects WebP animation flags and chunks before dimensions',()=>{
 const riff=chunks=>{const b=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBP'),...chunks]);b.writeUInt32LE(b.length-8,4);return b;};
 const part=(name,data)=>{const b=Buffer.alloc(8+data.length+(data.length&1));b.write(name);b.writeUInt32LE(data.length,4);data.copy(b,8);return b;};
 const vp8l=part('VP8L',Buffer.from([47,0,0,0,0])),vp8x=Buffer.alloc(10);vp8x[0]=2;
 assert.equal(rasterInfo(riff([part('VP8X',vp8x),vp8l])),null);
 assert.equal(rasterInfo(riff([part('ANIM',Buffer.alloc(6)),vp8l])),null);
 assert.ok(rasterInfo(riff([vp8l])));
});
test('cache existing never reads traversal or unsafe names',async t=>{const d=await temp(t);let c=new GalleryCache({dir:d});for(const name of ['../private.json','/tmp/a.png','a/../b.png',null,'x.svg'])assert.equal(await c.existing(name),null);});
test('clearing a wrong manual match drops old provider art even when lookup fails',async t=>{
 let failing=false;const f=await fixture(t,{provider:{search:async()=>{if(failing)throw new ProviderError('unavailable');return [{id:1,name:game.title},{id:2,name:'Other Game'}];},game:async id=>({id,name:id===1?game.title:'Other Game'})}});
 await f.tick();f.prefs.games[game.id].matches.steamgriddb=2;await f.save();f.advance(16000);assert.equal((await f.tick()).providers.steamgriddb.match.id,2);
 failing=true;f.prefs.games[game.id].matches.steamgriddb=null;await f.save();f.advance(16000);let g=await f.tick();assert.deepEqual(g.selectedIds,[]);assert.equal(g.providers.steamgriddb.match,null);
 f.advance(61000);g=await f.tick();assert.deepEqual(g.selectedIds,[]);assert.equal(g.images.filter(x=>x.source==='steamgriddb').length,0);
});
test('newly configured provider is retried within bounded interval without restart',async t=>{
 let configured=false,count=0;const f=await fixture(t,{provider:{search:async()=>{count++;if(!configured)throw Error('Provider connection required');return [{id:1,name:game.title}];}}});
 assert.equal((await f.tick()).providers.steamgriddb.status,'unconfigured');configured=true;f.advance(60001);assert.equal((await f.tick()).providers.steamgriddb.status,'ready');assert.equal(count,2);
});
test('rapid A to B to A game changes preserve per-game fetch cooldown',async t=>{
 let count=0;const f=await fixture(t,{provider:{search:async title=>{count++;return [{id:title==='Other Game'?2:1,name:title}];},game:async id=>({id,name:id===2?'Other Game':game.title})}});
 await f.tick();f.advance(1000);await f.svc.observe({id:'PPSA_OTHER',title:'Other Game'},null);await f.svc.job;f.advance(1000);await f.tick();assert.equal(count,2);
});
test('IGDB unloaded metadata preserves image aspect ratio',async()=>{
 const p=new IGDB({http:{},secrets:creds});const a=await p.assets(1,{slug:'fixture',screenshots:[{image_id:'wide',width:3840,height:2160}]});assert.equal(a[0].width/a[0].height,3840/2160);
});

test('gallery cache bounds decoded display pixels and dimensions',async t=>{
 const dir=await temp(t);
 for(const [w,h]of [[2561,400],[2100,2000]]){
  const c=new GalleryCache({dir,transport:async()=>new Response(png(w,h),{headers:{'content-type':'image/png'}})});
  assert.equal(await c.get(`https://cdn2.steamgriddb.com/grid/oversized_${w}.png`),null);
 }
 const c=new GalleryCache({dir,transport:async()=>new Response(png(1920,1080),{headers:{'content-type':'image/png'}})});
 assert.equal((await c.get('https://cdn2.steamgriddb.com/grid/fullhd.png')).width,1920);
});
test('identical cached content occupies only one rotation slot, preferring pins',async t=>{
 const f=await fixture(t);f.svc.cache.existing=async file=>({file,width:600,height:900,kind:'portrait',contentHash:'same-fixture-content'});
 let g=await f.tick();assert.equal(g.selectedIds.length,1);assert.equal(g.images.length,2);
 f.prefs.games[game.id].pinned=['steamgriddb:grid:11'];await f.save();g=await f.tick();assert.deepEqual(g.selectedIds,['steamgriddb:grid:11']);
});

test('IGDB metadata uses PS5 release and critic-only fields, bounds companies and ignores user rating',()=>{
 const m=igdbMetadata({id:1,slug:'fixture',first_release_date:Date.UTC(2020,0,1)/1000,release_dates:[{y:2024,platform:{name:'PlayStation 5'}},{y:2021,platform:{name:'PC'}}],genres:[{name:'Sports'},{name:'Sports'}],game_modes:[{name:'Single player'}],rating:99,total_rating:90,aggregated_rating:82.5,aggregated_rating_count:12,involved_companies:[{developer:true,company:{name:'Studio',logo:{image_id:'logo'}}},{publisher:true,company:{name:'Studio'}}]});
 assert.deepEqual(m.release,{year:2024,basis:'ps5'});assert.deepEqual(m.criticScore,{value:82.5,count:12});assert.deepEqual(m.genres,['Sports']);assert.equal(m.companies.length,1);assert.equal(m.companies[0].publisher,true);assert.ok(m.companies[0].logoUrl.endsWith('/t_logo_med/logo.png'));
 assert.equal(igdbMetadata({id:1,rating:99,total_rating:99}).criticScore,null);assert.equal(igdbMetadata({id:1,aggregated_rating:101}).criticScore,null);assert.equal(igdbMetadata({id:1,aggregated_rating:80,aggregated_rating_count:0}).criticScore,null);
 assert.deepEqual(igdbMetadata({id:1,first_release_date:Date.UTC(2020,0,1)/1000}).release,{year:2020,basis:'original'});
});
test('logo cache accepts small static PNG only through exact logo URL without auth',async t=>{
 const dir=await temp(t);let n=0;const c=new GalleryCache({dir,transport:async(u,o)=>{n++;assert.equal(o.headers.Authorization,undefined);assert.equal(o.redirect,'error');return new Response(png(284,160),{headers:{'content-type':'image/png'}});}});
 for(const url of ['https://evil.test/logo.png','https://images.igdb.com/igdb/image/upload/t_logo_med/a.png?x=y','https://images.igdb.com/igdb/image/upload/t_1080p/a.png'])assert.equal(await c.logo(url),null);assert.equal(n,0);
 const url='https://images.igdb.com/igdb/image/upload/t_logo_med/a.png',v=await c.logo(url);assert.equal(v.width,284);assert.match(v.file,/^igdb-logo-/);assert.deepEqual(await c.logo(url),v);assert.equal(n,1);
 for(const bytes of [png(513,160),png(284,160,true)]){const bad=new GalleryCache({dir,transport:async()=>new Response(bytes,{headers:{'content-type':'image/png'}})});assert.equal(await bad.logo('https://images.igdb.com/igdb/image/upload/t_logo_med/b.png'),null);}
});
test('metadata is current-match bound, survives cache reuse and clears before slow remapping',async t=>{
 const f=await fixture(t,{approved:{steamgriddb:false,igdb:true}});let release;let block=false;
 f.svc.providers.igdb={search:async()=>[{id:1,name:game.title},{id:2,name:'Other'}],game:async id=>{if(block)await new Promise(r=>release=r);return {id,name:game.title,metadata:igdbMetadata({id,aggregated_rating:81,genres:[{name:'Sports'}]})};},assets:async()=>[]};
 let g=await f.tick();assert.equal(g.metadata.criticScore.value,81);assert.ok(S.validateGallery(g));const invalid=structuredClone(g);invalid.metadata.gameId=2;assert.equal(S.validateGallery(invalid),null);invalid.metadata=structuredClone(g.metadata);invalid.metadata.companies=[{name:'bad',developer:true,publisher:false,logo:{file:'../secret.png',width:1,height:1}}];assert.equal(S.validateGallery(invalid),null);
 f.prefs.rotation.shuffle=true;await f.save();g=await f.tick();assert.equal(g.metadata.gameId,1);
 f.prefs.games[game.id].matches.igdb=2;await f.save();f.advance(16000);block=true;await f.svc.observe(game,null);const job=f.svc.job;assert.equal((await f.read()).metadata,null);while(!release)await new Promise(r=>setTimeout(r,1));
 f.prefs.games[game.id].matches.igdb=null;await f.save();await f.svc.observe(game,null);release();await job;assert.equal((await f.read()).metadata,null);
});

test('company logos are bounded cache members, not permanent files or rotation images',async t=>{
 const dir=await temp(t),c=new GalleryCache({dir,maxBytes:5*1024*1024});const file='igdb-logo-'+ 'd'.repeat(64)+'.png';await fs.writeFile(path.join(dir,file),Buffer.alloc(6*1024*1024));await c.prune();await assert.rejects(fs.stat(path.join(dir,file)));
 const f=await fixture(t,{approved:{steamgriddb:false,igdb:true}});f.svc.cache.logo=async()=>({file,width:284,height:160});let retained=[];f.svc.cache.prune=async list=>retained=list;
 f.svc.providers.igdb={search:async()=>[{id:1,name:game.title}],game:async()=>({id:1,name:game.title,metadata:igdbMetadata({id:1,involved_companies:[{developer:true,company:{name:'Studio',logo:{image_id:'logo'}}}]})}),assets:async()=>[]};
 const g=await f.tick();assert.equal(g.metadata.companies[0].logo.file,file);assert.ok(S.validateGallery(g));assert.deepEqual(retained,[file]);assert.deepEqual(g.selectedIds,[]);assert.equal(JSON.stringify(g).includes('logoUrl'),false);
});

test('SGDB mapping changes cancel in-flight old art without clearing unrelated source',async t=>{
 const f=await fixture(t);await f.tick();let release;f.svc.providers.steamgriddb.assets=async()=>{await new Promise(r=>release=r);return [asset(10)];};
 f.advance(3600001);await f.svc.observe(game,null);const job=f.svc.job;while(!release)await new Promise(r=>setTimeout(r,1));
 f.prefs.games[game.id].matches.steamgriddb=1;await f.save();await f.svc.observe(game,null);let g=await f.read();assert.deepEqual(g.selectedIds,[]);assert.equal(g.providers.steamgriddb.match,null);release();await job;g=await f.read();assert.deepEqual(g.selectedIds,[]);
});
test('slow image batches publish gathered art within budget and retry remaining later',async t=>{
 const f=await fixture(t,{provider:{assets:async()=>[asset(10),asset(11),asset(12)]}});let n=0;const original=f.svc.cache.get;f.svc.cache.get=async url=>{n++;f.advance(46000);return original(url);};
 let g=await f.tick();assert.equal(n,1);assert.equal(g.selectedIds.length,1);assert.ok(f.svc.pending.has(game.id));f.advance(60001);f.svc.cache.get=original;g=await f.tick();assert.equal(g.selectedIds.length,3);
});

test('shared Call of Duty launcher requires explicit mapping for both providers, even cached exact match',async t=>{
 for(const source of ['steamgriddb','igdb'])for(const title of ['Call of Duty®','Call of Duty HQ']){
  const f=await fixture(t,{approved:{steamgriddb:source==='steamgriddb',igdb:source==='igdb'}});let games=0;
  f.svc.providers[source]={search:async()=>[{id:1,name:title}],game:async()=>{games++;return {id:1,name:title};},assets:async()=>[]};
  f.svc.matches[game.id]={[source]:{id:1,name:title,method:'automatic'}};
  await f.svc.observe({...game,title},null);await f.svc.job;let g=await f.read();assert.equal(g.providers[source].status,'ambiguous');assert.equal(g.providers[source].match,null);assert.equal(g.providers[source].candidates[0].id,1);assert.equal(games,0);
  f.prefs.games[game.id].matches[source]=1;await f.save();f.advance(16000);await f.svc.observe({...game,title},null);await f.svc.job;g=await f.read();assert.equal(g.providers[source].match.method,'manual');assert.equal(games,1);
 }
});

test('provider Retry-After honors two hours in seconds and HTTP date, suspending absurd waits',async()=>{
 for(const header of ['7200',new Date(Date.UTC(2026,0,1)+7200000).toUTCString()]){
  let now=Date.UTC(2026,0,1),calls=0;const h=new ProviderHTTP({now:()=>now,sleep:async()=>{},transport:async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':header}});}}),url='https://www.steamgriddb.com/api/v2/search/autocomplete/Game';
  await assert.rejects(h.json('steamgriddb',url),e=>e.retryAt===now+7200000);now+=3600001;await assert.rejects(h.json('steamgriddb',url));assert.equal(calls,1);now+=3600000;await assert.rejects(h.json('steamgriddb',url));assert.equal(calls,2);
 }
 const h=new ProviderHTTP({now:()=>1000,transport:async()=>new Response('',{status:429,headers:{'Retry-After':'9999999999999999999999999'}})});
 await assert.rejects(h.json('steamgriddb','https://www.steamgriddb.com/api/v2/search/autocomplete/Game'),e=>e.retryAt===8640000000000000);
});
test('fresh reader fetches new IGDB description immediately despite persisted gallery metadata',async t=>{
 const f=await fixture(t,{approved:{steamgriddb:false,igdb:true}});let calls=0,description=false;
 const provider={search:async()=>[{id:1,name:game.title}],game:async()=>{calls++;const metadata=igdbMetadata({id:1,summary:description?'Fresh verified description':undefined});if(!description)delete metadata.summary;return {id:1,name:game.title,metadata};},assets:async()=>[]};
 f.svc.providers.igdb=provider;await f.tick();assert.equal((await f.read()).metadata.summary,undefined);description=true;calls=0;
 const restarted=new GalleryService({stateDir:f.stateDir,controlDir:f.controlDir,cache:f.svc.cache,providers:{igdb:provider},approved:{igdb:true},termsReviewed:true,now:()=>100001});
 await restarted.observe(game,null);await restarted.job;assert.equal(calls,1);assert.equal((await f.read()).metadata.summary,'Fresh verified description');await restarted.close();
});

async function sourcePolicyFixture(t){
 const f=await fixture(t,{approved:{steamgriddb:true,igdb:true},provider:{assets:async()=>[asset(10)]}});
 f.svc.providers.igdb={search:async()=>[{id:1,name:game.title}],game:async()=>({id:1,name:game.title}),assets:async()=>[asset(20,'igdb'),asset(21,'igdb')]};
 return f;
}
test('exclusive SGDB wins even one image over IGDB pins; hiding all switches and keeps dormant pins',async t=>{
 const f=await sourcePolicyFixture(t),gp=f.prefs.games[game.id];gp.pinned=['igdb:screenshot:shot21'];await f.save();let g=await f.tick();assert.deepEqual(g.selectedIds,['steamgriddb:grid:10']);
 gp.hidden=['steamgriddb:grid:10'];await f.save();g=await f.tick();assert.deepEqual(g.selectedIds,['igdb:screenshot:shot21','igdb:screenshot:shot20']);
 gp.hidden=[];await f.save();g=await f.tick();assert.deepEqual(g.selectedIds,['steamgriddb:grid:10']);assert.deepEqual(f.prefs.games[game.id].pinned,['igdb:screenshot:shot21']);
});
test('transient SGDB failure retains usable cached exclusive source; missing cache falls through',async t=>{
 const f=await sourcePolicyFixture(t);let g=await f.tick();const sgdb=g.images.find(x=>x.source==='steamgriddb').file;
 f.svc.providers.steamgriddb.search=async()=>{throw new ProviderError('unavailable');};f.advance(3600001);g=await f.tick();assert.equal(g.providers.steamgriddb.status,'unavailable');assert.deepEqual(g.selectedIds,['steamgriddb:grid:10']);
 const existing=f.svc.cache.existing;f.svc.cache.existing=file=>file===sgdb?null:existing(file);f.advance(61000);g=await f.tick();assert.deepEqual(g.selectedIds,['igdb:screenshot:shot20','igdb:screenshot:shot21']);
});
test('base Sony and manual art never override provider; hidden fallback remains excluded when pools empty',async t=>{
 for(const source of ['sony','manual']){
  const f=await sourcePolicyFixture(t),file=source+'-'+ 'a'.repeat(64)+'.png',id=source+':'+crypto.createHash('sha256').update(file).digest('hex'),existing=f.svc.cache.existing;
  f.svc.cache.existing=x=>x===file?{file,width:600,height:900,kind:'portrait'}:existing(x);
  const tick=async()=>{await f.svc.observe(game,file);await f.svc.job;return f.read();};
  const gp=f.prefs.games[game.id];gp.pinned=[id];await f.save();assert.deepEqual((await tick()).selectedIds,['steamgriddb:grid:10']);
  gp.hidden=['steamgriddb:grid:10','igdb:screenshot:shot20','igdb:screenshot:shot21'];await f.save();assert.deepEqual((await tick()).selectedIds,[id]);
  gp.pinned=[];gp.hidden.push(id);await f.save();assert.deepEqual((await tick()).selectedIds,[]);
 }
});
test('remapped SGDB cannot keep stale exclusive art when lookup fails; IGDB is eligible',async t=>{
 const f=await sourcePolicyFixture(t);await f.tick();f.prefs.games[game.id].matches.steamgriddb=1;await f.save();f.advance(16000);
 f.svc.providers.steamgriddb.search=async()=>{throw new ProviderError('unavailable');};const g=await f.tick();assert.equal(g.providers.steamgriddb.match,null);assert.deepEqual(g.selectedIds,['igdb:screenshot:shot20','igdb:screenshot:shot21']);
});
