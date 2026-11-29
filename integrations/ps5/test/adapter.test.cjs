'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const zlib = require('node:zlib');
const adapter = require('../posterr/adapter');
const {readBounded, safeArtName, rasterType, readArt} = require('../posterr/files');
const {createCard} = require('../posterr/renderer');
const {selectionClient} = require('../posterr/client');
const {bootstrap} = require('../posterr/register');
const NOW = 1800000000000;
const {copyPinned} = require('./support/pinned-upstream.cjs');
const fixtureRoot = path.resolve(__dirname, '../../..');
const game = {id:'PPSA32904_00', title:'Madden NFL 27', platform:'PS5', art:null};
const active = (overrides = {}) => ({version:1, sampledAt:NOW, state:'active', game:{...game}, ...overrides});
function temp(t) { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'posterr-ps5-adapter-'))); t.after(() => fs.rmSync(dir, {recursive:true, force:true})); return dir; }
function setup(t, extra = {}) {
  const dir = temp(t), artDir = path.join(dir, 'art'); fs.mkdirSync(artDir);
  const config = adapter.validateConfig({enabled:true, stateFile:path.join(dir, 'state.json'), artDir, ...extra});
  fs.writeFileSync(config.stateFile, JSON.stringify(active()));
  return {dir, config, write:value => fs.writeFileSync(config.stateFile, typeof value === 'string' ? value : JSON.stringify(value))};
}
function pinned(t) { const root = path.join(temp(t), 'app'); copyPinned(root); fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({version:'1.21.18'})); return root; }
function frozenBody(cards = [{ID:1,cardType:['On-demand',''],rendered:'normal'}]) {
  cards.forEach(Object.freeze); Object.freeze(cards);
  return Object.freeze({globalPage:Object.freeze({cards, slideDuration:9000, marker:'preserve'}), baseUrl:'', exampleMetadata:Object.freeze({revision:7})});
}
function crc(bytes) { let value=0xffffffff; for(const byte of bytes){ value^=byte; for(let i=0;i<8;i++) value=(value>>>1)^((value&1)?0xedb88320:0); } return (value^0xffffffff)>>>0; }
function chunk(kind, bytes) { const out=Buffer.alloc(bytes.length+12); out.writeUInt32BE(bytes.length); out.write(kind,4); bytes.copy(out,8); out.writeUInt32BE(crc(out.subarray(4,8+bytes.length)),8+bytes.length); return out; }
function png(w=1,h=1) { const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=6; return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.from([0,100,100,100,255]))),chunk('IEND',Buffer.alloc(0))]); }
// Real one-pixel JPEG, used only as a local raster fixture.
const jpeg = () => Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=', 'base64');
function webp() { const body=Buffer.from([0x2f,0,0,0,0,0]); const out=Buffer.alloc(20+body.length);out.write('RIFF');out.writeUInt32LE(out.length-8,4);out.write('WEBP',8);out.write('VP8L',12);out.writeUInt32LE(body.length,16);body.copy(out,20);return out; }
function fakeExpress() {
  const application={get(route,...handlers){if(!handlers.length)return this.settings?.[route];this.routes.set(route,handlers);return this;}};
  return {application, create(){return Object.assign(Object.create(application),{routes:new Map(),settings:{views:'myviews'}});}};
}
async function request(app, route, opts={}) {
  const req={headers:{host:'cinema.local',...opts.headers},params:opts.params||{}};
  const res={headers:{'access-control-allow-origin':'*'},statusCode:200,body:undefined,
    setHeader(key,value){this.headers[key.toLowerCase()]=value;},removeHeader(key){delete this.headers[key.toLowerCase()];},
    status(code){this.statusCode=code;return this;},end(){return this;},send(body){this.body=body;return this;},json(body){return this.send(body);},
    render(view,options){this.rendered={view,options};return this.send('<html><body><div id="myCarousel"></div><div id="myNav"></div></body></html>');}};
  const handlers=app.routes.get(route);assert.ok(handlers,route+' registered');
  async function run(i){if(i===handlers.length)return;return handlers[i](req,res,err=>{if(err)throw err;return run(i+1);});}
  await run(0);return res;
}
function installed(t, config) {
  const express=fakeExpress(), root=pinned(t);
  const existingGet=express.application.get;
  // Simulate the earlier customization wrapping responses and adding metadata.
  express.application.get=function(route,...handlers){if(route.endsWith('/getcards')&&handlers.length)handlers.unshift((req,res,next)=>{const send=res.send;res.send=function(body){return send.call(this,{...body,existingFilterRevision:42});};return next();});return existingGet.call(this,route,...handlers);};
  adapter.install({express,config,root,now:()=>NOW});
  const app=express.create();
  let page={slideDuration:10000,cards:[{ID:1,cardType:['On-demand',''],rendered:'normal'}]};
  app.get(config.basePath+'/',(req,res)=>res.render('index',{globals:page}));
  app.get(config.basePath+'/getcards',(req,res)=>res.send({globalPage:page,baseUrl:config.basePath}));
  app.get(config.basePath+'/conncheck',(req,res)=>res.send({status:'fixed-cold-start',sleep:'true'}));
  app.get(config.basePath+'/on-demand/filters',(req,res)=>res.json({untouched:true}));
  return {app,express,page,setPage:value=>{page=value;}};
}

test('adapter is disabled by default and does not inspect upstream or require express',()=>{
  assert.deepEqual(adapter.configFromEnv({}),{enabled:false});
  assert.deepEqual(adapter.install({config:{enabled:false},root:'/does-not-exist'}),{enabled:false});
  assert.deepEqual(bootstrap({},['node','/usr/src/app/index.js']),{enabled:false});
  assert.deepEqual(bootstrap({PS5_POSTERR_ENABLED:'1'},['node','healthcheck.js']),{enabled:false});
});
test('configuration accepts only explicit priority and safe absolute paths/base paths', t=>{
  const {config}=setup(t);
  assert.equal(config.priority,'plex');
  assert.throws(()=>adapter.validateConfig({...config,priority:'latest'}));
  assert.throws(()=>adapter.validateConfig({...config,stateFile:'state.json'}));
  for(const base of ['https://evil.test','//evil.test','/../x','/x?y','/x"','/foo/'])assert.throws(()=>adapter.validateConfig({...config,basePath:base}));
  const env={PS5_POSTERR_ENABLED:'1',PS5_STATE_FILE:config.stateFile,PS5_ART_DIR:config.artDir,BASEPATH:'/cinema'};
  assert.equal(adapter.configFromEnv(env,['node','index.js']).basePath,'/cinema');
  assert.equal(adapter.configFromEnv(env,['node','index.js','3000','/other']).basePath,'/other');
  assert.equal(adapter.normalizeBase('/'),'');
});
test('valid state is selected only during the bounded fresh interval', t=>{
  const {config}=setup(t);
  assert.equal(adapter.readState(config,NOW).game.title,'Madden NFL 27');
  assert.equal(adapter.readState(config,NOW+45000).state,'active');
  assert.equal(adapter.readState(config,NOW+45001),null);
  assert.equal(adapter.readState(config,NOW-1),null);
});
test('idle, pending and unavailable states always fall back to exact original response', t=>{
  const {config,write}=setup(t);const body=frozenBody();
  for(const state of ['idle','pending','unavailable']){write(active({state,game:null}));assert.equal(adapter.transformResponse(body,config,adapter.readState(config,NOW)),body);}
});
test('state rejects malformed, extra fields, unsanitized, future, oversized and absent files', t=>{
  const {config,write}=setup(t);
  const values=['{',null,[],{},active({version:2}),active({sampledAt:'1800000000000'}),active({sampledAt:NOW+1}),active({state:'idle'}),active({credentials:'secret'}),active({game:{...game,title:''}}),active({game:{...game,title:'a'.repeat(161)}}),active({game:{...game,title:'bad\nname'}}),active({game:{...game,platform:'PS4'}}),active({game:{...game,art:'../secret.png'}}),active({game:{...game,url:'https://evil.test'}}),'x'.repeat(17000)];
  for(const value of values){write(typeof value==='string'?value:JSON.stringify(value));assert.equal(adapter.readState(config,NOW),null,JSON.stringify(value).slice(0,150));}
  fs.unlinkSync(config.stateFile);assert.equal(adapter.readState(config,NOW),null);
});
test('state and art symlinks, including directory symlinks, are rejected', t=>{
  const {config,dir}=setup(t); const realState=path.join(dir,'real.json');fs.renameSync(config.stateFile,realState);fs.symlinkSync(realState,config.stateFile);assert.equal(adapter.readState(config,NOW),null);
  fs.writeFileSync(path.join(dir,'outside.png'),png());fs.symlinkSync(path.join(dir,'outside.png'),path.join(config.artDir,'link.png'));assert.equal(readArt(config.artDir,'link.png'),null);
  const linked=path.join(dir,'linked');fs.symlinkSync(config.artDir,linked);fs.writeFileSync(path.join(config.artDir,'normal.png'),png());assert.equal(readArt(linked,'normal.png'),null);
});
test('active PS5 card is a response-only copy, not a mutation of cards or globalPage', t=>{
  const {config}=setup(t);const body=frozenBody();const result=adapter.transformResponse(body,config,adapter.readState(config,NOW));
  assert.notEqual(result,body);assert.notEqual(result.globalPage,body.globalPage);assert.notEqual(result.globalPage.cards,body.globalPage.cards);
  assert.equal(body.globalPage.cards[0].rendered,'normal');assert.equal(result.globalPage.cards.length,1);assert.equal(result.globalPage.cards[0].title,game.title);assert.equal(result.globalPage.slideDuration,9000);assert.equal(result.exampleMetadata,body.exampleMetadata);
});
test('existing permitted Plex and other Playing cards win by default, regardless of carousel size', t=>{
  const {config}=setup(t);const state=adapter.readState(config,NOW);
  for(const type of ['Now Screening','Playing']){
    const body=frozenBody([...Array.from({length:150},(_,i)=>({ID:i+1,cardType:['On-demand','']})),{ID:151,cardType:[type,''],playerDevice:'Example TV'}]);
    assert.equal(adapter.transformResponse(body,config,state),body);assert.equal(adapter.choose(body.globalPage,config,state).revision,'normal');
  }
  const body=frozenBody([{cardType:['Now Screening','']}]);
  assert.notEqual(adapter.transformResponse(body,{...config,priority:'ps5'},state),body);
});
test('empty normal card set can show PS5, invalid page and failure states cannot', t=>{
  const {config}=setup(t);const state=adapter.readState(config,NOW);
  assert.ok(adapter.choose({cards:[]},config,state).game);
  for(const page of [null,{}, {cards:null}])assert.equal(adapter.choose(page,config,state).revision,'normal');
  for(const body of [null,undefined,'<html>',{},frozenBody()])assert.equal(adapter.transformResponse(body,config,null),body);
});
test('selection revision ignores heartbeat timestamps but changes on game, art and priority transitions', t=>{
  const {config}=setup(t);const page={cards:[]};const state=adapter.readState(config,NOW);const a=adapter.choose(page,config,state).revision;
  assert.match(a,/^ps5:[a-f0-9]{24}$/);assert.equal(adapter.choose(page,config,{...state,sampledAt:NOW+1}).revision,a);
  assert.notEqual(adapter.choose(page,config,{...state,game:{...game,title:'Other'}}).revision,a);
  assert.notEqual(adapter.choose(page,config,{...state,game:{...game,art:'poster.png'}}).revision,a);
});
test('renderer escapes title, uses same-origin art, and never fabricates timing or progress',()=>{
  const card=createCard({...game,title:'<img src=x onerror="evil()"> & \' </script>',art:'sony-abc.png'},'/cinema');
  assert.ok(card.rendered.includes('&lt;img src=x onerror=&quot;evil()&quot;&gt; &amp; &#39; &lt;/script&gt;'));
  assert.ok(!card.rendered.includes('<img src=x'));assert.ok(card.rendered.includes('src="/cinema/ps5/art/sony-abc.png"'));
  assert.ok(card.rendered.includes('object-fit:contain'));assert.ok(card.rendered.includes('onerror="this.remove()"'));assert.ok(!card.rendered.includes('progress-bar'));assert.ok(!card.rendered.includes('End:'));assert.ok(!card.rendered.includes('Started'));assert.ok(!card.rendered.includes('<source'));
  for(const id of ['1','audio1','poster1','poster1AR','bottomBanner1','marquee1','tagLine1'])assert.ok(card.rendered.includes('id="'+id+'"'),id);
  assert.ok(!createCard({...game,art:'https://evil.test/a.png'}).rendered.includes('src='));
});
test('art rejects traversal, URL, extension confusion, control characters and oversized names', t=>{
  const {config}=setup(t);
  for(const name of ['../x.png','..\\x.png','a/../x.png','%2e%2e.png','https://evil/x.png','x.svg','a.png?x=1','.hidden.png','x\0.png','x'.repeat(100)+'.png']){assert.equal(safeArtName(name),false,name);assert.equal(readArt(config.artDir,name),null);}
  assert.equal(safeArtName('sony-'+ 'a'.repeat(64)+'.jpg'),true);
});
test('art accepts valid PNG/JPEG/WebP and rejects bad framing, dimensions, CRC and MIME mismatch',t=>{
  const {config}=setup(t);
  assert.equal(rasterType(png()),'image/png');assert.equal(rasterType(jpeg()),'image/jpeg');assert.equal(rasterType(webp()),'image/webp');
  for(const bytes of [Buffer.from('<svg xmlns="x"></svg>'),Buffer.concat([png(),Buffer.from('<script>')]),png(8193,1),png(8192,8192),png().subarray(0,-1),jpeg().subarray(0,-1),Buffer.alloc(6*1024*1024)])assert.equal(rasterType(bytes),null);
  const corrupt=Buffer.from(png());corrupt[20]^=1;assert.equal(rasterType(corrupt),null);
  const hugeWebp=webp();hugeWebp.writeUInt32LE(0xffffffff,16);assert.equal(rasterType(hugeWebp),null);
  fs.writeFileSync(path.join(config.artDir,'valid.png'),png());assert.equal(readArt(config.artDir,'valid.png').type,'image/png');
  fs.writeFileSync(path.join(config.artDir,'mismatch.jpg'),png());assert.equal(readArt(config.artDir,'mismatch.jpg'),null);
  fs.mkdirSync(path.join(config.artDir,'directory.png'));assert.equal(readArt(config.artDir,'directory.png'),null);
});
test('bounded reads reject empty, oversized or relative files',t=>{
  const dir=temp(t), file=path.join(dir,'small');fs.writeFileSync(file,'123');assert.equal(readBounded(file,3).toString(),'123');assert.throws(()=>readBounded(file,2));assert.throws(()=>readBounded('relative',3));fs.writeFileSync(file,'');assert.throws(()=>readBounded(file,3));
});
test('root gets one guarded script and getcards preserves previous wrappers and settings',async t=>{
  const {config}=setup(t);const {app,page}=installed(t,config);
  const html=await request(app,'/');assert.equal((html.body.match(/id="posterr-ps5-selection"/g)||[]).length,1);
  assert.equal(adapter.appendClient(html.body,config,'normal'),html.body);
  assert.equal(app.get('views'),'myviews');
  const response=await request(app,'/getcards');assert.equal(response.body.existingFilterRevision,42);assert.equal(response.body.globalPage.cards[0].mediaType,'game');assert.equal(page.cards[0].rendered,'normal');
  const status=await request(app,'/ps5/status');assert.deepEqual(Object.keys(status.body),['revision','presence']);assert.equal(status.body.presence,'active');assert.match(status.body.revision,/^ps5:/);assert.equal(status.headers['cache-control'],'no-store');assert.equal(status.headers['access-control-allow-origin'],undefined);
});
test('status observes new card arrays on the same page even without getcards during 150 normal slides',async t=>{
  const {config,write}=setup(t);const {app,page}=installed(t,config);
  write(active({state:'idle',game:null}));await request(app,'/');assert.equal((await request(app,'/ps5/status')).body.revision,'normal');
  page.cards=Array.from({length:150},()=>({cardType:['On-demand','']}));write(active());assert.match((await request(app,'/ps5/status')).body.revision,/^ps5:/);
  page.cards=[{cardType:['Now Screening',''],playerDevice:'Example TV'}];assert.equal((await request(app,'/ps5/status')).body.revision,'normal');
  page.cards=[];write(active({sampledAt:NOW-45001}));assert.equal((await request(app,'/ps5/status')).body.revision,'normal');
});
test('base-path routes and image URLs are correct; other endpoints and sleep untouched',async t=>{
  const {config}=setup(t,{basePath:'/cinema'});const {app}=installed(t,config);
  const html=await request(app,'/cinema/');assert.ok(html.body.includes('"/cinema/ps5/status"'));
  assert.deepEqual((await request(app,'/cinema/conncheck')).body,{status:'fixed-cold-start',sleep:'true'});
  assert.deepEqual((await request(app,'/cinema/on-demand/filters')).body,{untouched:true});
  assert.equal(app.routes.has('/ps5/status'),false);
});
test('raster route returns only validated bytes and blocks cross-origin reads',async t=>{
  const {config}=setup(t);const {app}=installed(t,config);const bytes=png();fs.writeFileSync(path.join(config.artDir,'test.png'),bytes);
  const art=await request(app,'/ps5/art/:name',{params:{name:'test.png'}});assert.equal(art.statusCode,200);assert.deepEqual(art.body,bytes);assert.equal(art.headers['content-type'],'image/png');assert.equal(art.headers['x-content-type-options'],'nosniff');
  assert.equal((await request(app,'/ps5/art/:name',{params:{name:'../state.json'}})).statusCode,404);
  for(const headers of [{'sec-fetch-site':'cross-site'},{origin:'https://evil.test'}]){
    assert.equal((await request(app,'/ps5/status',{headers})).statusCode,403);assert.equal((await request(app,'/ps5/art/:name',{headers,params:{name:'test.png'}})).statusCode,403);
  }
});
test('installation enforces source hashes and version; duplicate installation is harmless',t=>{
  const {config}=setup(t);const root=pinned(t), express=fakeExpress();assert.equal(adapter.verifyUpstream(root),true);
  const first=adapter.install({express,config,root});const get=express.application.get;assert.equal(adapter.install({express,config,root}),first);assert.equal(express.application.get,get);
  fs.appendFileSync(path.join(root,'index.js'),'\n// changed');assert.throws(()=>adapter.verifyUpstream(root),/source changed/);
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version:'1.21.19'}));assert.throws(()=>adapter.verifyUpstream(root),/1.21.18/);
});
test('pinned source contract: stable page reference, response route and DOM interfaces',()=>{
  const source=fs.readFileSync(path.join(fixtureRoot,'index.js'),'utf8');const page=fs.readFileSync(path.join(fixtureRoot,'classes/core/globalPage.js'),'utf8');const template=fs.readFileSync(path.join(fixtureRoot,'myviews/posters/posters.ejs'),'utf8');
  assert.equal((source.match(/globalPage\s*=/g)||[]).length,1,'Adapter relies on one shared globalPage instance');
  assert.match(source,/app\.get\(BASEURL \+ "\/getcards", \(req, res\) => \{\s*res\.send\(\{ globalPage: globalPage, baseUrl: BASEURL \}\)/);
  assert.ok(source.includes('res.render("index", { globals: globalPage'));
  assert.ok(page.includes('this.cards = []'));assert.ok(template.includes('var sleeping = false'));
  for(const id of ['audio','poster','marquee','tagLine'])assert.ok(template.includes(id));
  for(const [file,hash] of Object.entries(adapter.HASHES))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(fixtureRoot,file))).digest('hex'),hash,file);
});

function clientHarness(options={}) {
  let callback, reloads=0, calls=0, resolver;const listeners={};
  const window={sleeping:options.sleeping||false,location:{reload(){reloads++;}},setInterval(fn,ms){callback=fn;assert.equal(ms,3000);},setTimeout(){return 1;},clearTimeout(){},getComputedStyle(){return {display:'block',visibility:'visible',width:options.overlayWidth||'0px'};}};
  const document={hidden:false,getElementById(){return {};},addEventListener(name,fn){listeners[name]=fn;}};
  let result={revision:options.revision||'normal'},reject=false;
  const context=vm.createContext({window,document,AbortController,fetch:async(url,init)=>{calls++;assert.equal(url,'/cinema/ps5/status');assert.equal(init.mode,'same-origin');if(options.pending)await new Promise(r=>{resolver=r;});if(reject)throw new Error('offline');return {ok:true,json:async()=>result};}});
  vm.runInContext('('+selectionClient.toString()+')('+JSON.stringify('/cinema/ps5/status')+','+JSON.stringify(options.initial||'normal')+',3000)',context);
  return {window,document,context,listeners,poll:()=>callback(),flush:()=>new Promise(r=>setImmediate(r)),setResult:value=>{result=value;},setFailure:value=>{reject=value;},resolve:()=>resolver?.(),get reloads(){return reloads;},get calls(){return calls;}};
}
test('client reloads once only on a valid selection change; not on same status/failure',async()=>{
  const h=clientHarness();await h.flush();assert.equal(h.reloads,0);await h.poll();assert.equal(h.reloads,0);
  h.setFailure(true);await h.poll();assert.equal(h.reloads,0);h.setFailure(false);
  h.setResult({revision:'<script>'});await h.poll();assert.equal(h.reloads,0);
  h.setResult({revision:'ps5:'+'a'.repeat(24)});await h.poll();assert.equal(h.reloads,1);await h.poll();assert.equal(h.reloads,1);
});
test('client respects sleep overlay, then applies pending transition after waking',async()=>{
  const h=clientHarness({sleeping:true,revision:'ps5:'+'a'.repeat(24)});await h.flush();assert.equal(h.reloads,0);
  h.window.sleeping=false;await h.poll();assert.equal(h.reloads,1);
  const overlay=clientHarness({overlayWidth:'1080px',revision:'ps5:'+'b'.repeat(24)});await overlay.flush();assert.equal(overlay.reloads,0);
});
test('client falls back from a game to normal, has no duplicate timers, and skips hidden/busy requests',async()=>{
  const h=clientHarness({initial:'ps5:'+'a'.repeat(24)});await h.flush();assert.equal(h.reloads,1);
  const hidden=clientHarness();await hidden.flush();const old=hidden.calls;hidden.document.hidden=true;await hidden.poll();assert.equal(hidden.calls,old);
  hidden.document.hidden=false;hidden.listeners.visibilitychange();await hidden.flush();assert.equal(hidden.calls,old+1);
  vm.runInContext('('+selectionClient.toString()+')("/cinema/ps5/status","normal",3000)',hidden.context);assert.equal(hidden.calls,old+1);
  const busy=clientHarness({pending:true});await busy.poll();assert.equal(busy.calls,1);busy.resolve();await busy.flush();
});
test('client code never manipulates cold start, overlay visibility, sleep state or filter APIs',()=>{
  const source=selectionClient.toString().replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/[^\n]*/g,'');assert.ok(!source.includes('cold_start_time'));assert.ok(!source.includes('conncheck'));assert.ok(!source.includes('on-demand'));assert.ok(!/sleeping\s*=(?!=)/.test(source));assert.ok(!source.includes('.style.'));
});

test('startup preload supports stock Posterr and fails closed without disrupting normal Posterr',()=>{
  const source=fs.readFileSync(path.resolve(__dirname,'../posterr/register.js'),'utf8');let installed=0,warnings=0;
  const stub={configFromEnv:()=>({enabled:true}),verifyUpstream:()=>true,install:()=>{installed++;return{enabled:true};}};
  const fakeRequire=name=>{if(name==='./adapter')return stub;if(name==='resolved-express')return{};throw Error('Unexpected module');};fakeRequire.resolve=()=> 'resolved-express';
  const context=vm.createContext({require:fakeRequire,module:{exports:{}},process:{env:{},argv:['node','index.js']},console:{log(){},warn(){warnings++;}}});vm.runInContext(source,context);
  const boot=context.module.exports.bootstrap,env={PS5_POSTERR_ENABLED:'1'},argv=['node','/usr/src/app/index.js'];
  assert.equal(boot({},argv).enabled,false);assert.equal(installed,0);assert.equal(warnings,0);
  assert.equal(boot(env,argv).enabled,true);assert.equal(installed,1);
  stub.verifyUpstream=()=>{throw Error('Changed version');};assert.equal(boot(env,argv).enabled,false);assert.equal(installed,1);
});

test('status exposes only sanitized presence and revision, including idle and stale states',async t=>{
  const {config,write}=setup(t);const {app}=installed(t,config);await request(app,'/');
  for(const state of ['idle','pending','unavailable']){
    write(active({state,game:null}));assert.deepEqual((await request(app,'/ps5/status')).body,{revision:'normal',presence:state});
  }
  write(active());const status=(await request(app,'/ps5/status')).body;assert.equal(status.presence,'active');assert.equal(Object.hasOwn(status,'game'),false);assert.ok(!JSON.stringify(status).includes(game.title));
  for(const value of [active({sampledAt:NOW-45001}),'malformed']){write(value);assert.deepEqual((await request(app,'/ps5/status')).body,{revision:'normal',presence:'unavailable'});}
});


test('renderer uses logical viewport axes and preserves independent settings navigation', t=>{
  const {config}=setup(t,{basePath:'/cinema'});const state=adapter.readState(config,NOW);
  const page={cards:[],rotate:'true',hideSettingsLinks:'false'};
  const result=adapter.transformResponse({globalPage:page},config,state).globalPage.cards[0];
  assert.match(result.rendered,/height:100vw!important/);
  assert.ok(result.rendered.includes('grid-template-rows:max(8vw,calc((100vw - 150vh) / 2))'));
  assert.match(result.rendered,/gap:0;padding:0/);
  assert.match(result.rendered, /class="ps5-title" hidden/);
  assert.match(result.rendered,/href="\/cinema\/settings"/);
  assert.ok(!result.rendered.includes('class="poster"'));
  assert.ok(!result.rendered.includes('bannerBigText'));
  assert.match(createCard(game,'',{rotate:false}).rendered,/height:100vh!important/);
  assert.match(createCard(game,'',{rotate:'false'}).rendered,/gap:0;padding:0/);
  assert.match(createCard(game,'',{rotate:'true;evil()'}).rendered,/height:100vh!important/);
  for(const hidden of [true,'true']){
    const rendered=createCard(game,'/cinema',{rotate:true,hideSettingsLinks:hidden}).rendered;
    assert.ok(!rendered.includes('/settings'));assert.match(rendered,/<p class="ps5-heading"><span class="ps5-plaque">/);
  }
});

test('PS5 heading matches the deployed Posterr plaque and keeps PS5 semantics',()=>{
 const html=createCard(game,'/cinema',{rotate:true}).rendered;
 for(const rule of ["font-family:'Posterr Oswald','Arial Narrow',Arial,sans-serif",'font-weight:700','font-size:clamp(24px,8.8889vmin,280px)','letter-spacing:.463vmin','border:clamp(1.5px,.278vmin,8px) solid #fef0ad','background:#000;color:#fef0ad','text-transform:uppercase','transform:scaleX(.81)'])assert.ok(html.includes(rule),rule);
 assert.match(html,/<span class="ps5-plaque-text">Now Playing<\/span>/);
 assert.doesNotMatch(html,/<span class="ps5-platform">/);
 assert.match(html,/aria-label="Now Playing on PS5\. Open Posterr settings"/);
 assert.match(html,/href="\/cinema\/settings"/);
 assert.ok(!html.includes('bannerBigText'));assert.ok(!html.includes('pb-plaque-text'));
});

test('movie-style layout preserves the verified plaque markup and card semantics',()=>{
 for(const rotate of [true,false])for(const hideSettingsLinks of [true,false]){
  const card=createCard({...game,art:"fixture.jpg"},"/display",{rotate,hideSettingsLinks});
  assert.match(card.rendered,/Now Playing/);
  assert.match(card.rendered,/width:96\.04%/);
  assert.equal(card.title,game.title);
  assert.equal(card.mediaType,"game");
  assert.equal(card.posterURL,"/display/ps5/art/fixture.jpg");
  assert.equal(card.rendered.includes("href=\"/display/settings\""),!hideSettingsLinks);
 }
});


test('stable client release updates an old PS5 page exactly once without touching normal or artwork revisions',async t=>{
  const {config}=setup(t),page={cards:[]},state=adapter.readState(config,NOW),g=state.game;
  const oldRevision='ps5:'+crypto.createHash('sha256').update(JSON.stringify([g.id,g.title,g.platform,g.art])).digest('hex').slice(0,24);
  const current=adapter.choose(page,config,state).revision;
  assert.equal(adapter.PS5_CLIENT_RELEASE,'ps5-continuity-0.3.2');assert.notEqual(current,oldRevision);
  assert.equal(adapter.choose(page,config,state).revision,current);
  const oldPage=clientHarness({initial:oldRevision,revision:current});await oldPage.flush();assert.equal(oldPage.reloads,1);await oldPage.poll();assert.equal(oldPage.reloads,1);
  const newPage=clientHarness({initial:current,revision:current});await newPage.flush();await newPage.poll();assert.equal(newPage.reloads,0);
  // Gallery selection, rotation and metadata are not part of this identity.
  for(const changed of [{...page,gallery:{revision:'b'.repeat(24),selectedIds:['new-art']},metadata:{criticScore:88},rotation:{intervalSeconds:60}},{...page,rotate:'true'}])assert.equal(adapter.choose(changed,config,state).revision,current);
  for(const [p,c,s] of [[page,config,{state:'idle',game:null}],[page,{...config,enabled:false},state],[{cards:[{cardType:['Now Screening']}]},config,state],[{cards:[{cardType:['Playing']}]},config,state]])assert.equal(adapter.choose(p,c,s).revision,'normal');
  const normal=clientHarness({initial:'normal',revision:'normal'});await normal.flush();await normal.poll();assert.equal(normal.reloads,0);
});
