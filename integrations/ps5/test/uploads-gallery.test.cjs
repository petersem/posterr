'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {readGallery,displayGallery}=require('../posterr/gallery');
const {addUpload,removeUpload}=require('../posterr/uploads-store');
const {defaultPreferences,defaultGamePreferences}=require('../posterr/gallery-schema');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1kAAAAASUVORK5CYII=','base64');
const jpg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=','base64');
function setup(t){const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ps5-upload-gallery-')));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return {d,c:{controlDir:d,artDir:d,stateFile:path.join(d,'state.json')},presence:{state:'active',game:{id:'GAME_A',title:'Game A'}}};}
test('uploads survive reload and appear only for selected matching active game',t=>{
 const {d,c,presence}=setup(t);const a=addUpload(d,{gameId:'GAME_A',revision:0,bytes:jpg});
 const first=readGallery(c,presence),out=displayGallery(first,{game:presence.game});
 assert.equal(out.images.length,1);assert.equal(out.images[0].source,'upload');
 assert.match(out.images[0].url,/^\/ps5\/art\/custom-[a-f0-9]{64}\.jpg$/);
 assert.equal(out.rotation.enabled,true);
 assert.equal(displayGallery(first,{game:null}).images.length,0);
 assert.equal(displayGallery(first,{game:{id:'GAME_B'}}).images.length,0);
 assert.equal(readGallery(c,{state:'idle'}),null);
 assert.equal(readGallery(c,{state:'active',game:{id:'GAME_B',title:'B'}}),null);
 assert.equal(displayGallery(readGallery(c,presence),{game:presence.game}).images[0].id,a.images[0].id);
});
test('multiple custom images append without displacing pinned artwork; remove one only',t=>{
 const {d,c,presence}=setup(t);fs.writeFileSync(path.join(d,'provider.jpg'),jpg);
 const p=defaultPreferences();p.games.GAME_A=defaultGamePreferences();p.games.GAME_A.pinned=['steamgriddb:grid:1'];fs.writeFileSync(path.join(d,'preferences.json'),JSON.stringify(p));
 const g={version:1,game:{id:'GAME_A',title:'Game A'},revision:'a'.repeat(24),updatedAt:Date.now(),prefsRevision:0,rotation:p.rotation,providers:Object.fromEntries(['steamgriddb','igdb'].map(k=>[k,{status:'unconfigured',match:null,candidates:[],retryAt:null}])),images:[{id:'steamgriddb:grid:1',file:'provider.jpg',width:1,height:1,kind:'square',category:'poster',source:'steamgriddb',sourceUrl:null,author:null,pinned:true,hidden:false}],selectedIds:['steamgriddb:grid:1']};fs.writeFileSync(path.join(d,'gallery.json'),JSON.stringify(g));
 const a=addUpload(d,{gameId:'GAME_A',revision:0,bytes:jpg}),b=addUpload(d,{gameId:'GAME_A',revision:a.revision,bytes:jpg});
 let out=displayGallery(readGallery(c,presence),{game:presence.game});
 assert.equal(out.images.length,3);assert.equal(out.images[0].id,'steamgriddb:grid:1');
 removeUpload(d,{gameId:'GAME_A',revision:b.revision,id:a.images[0].id});
 out=displayGallery(readGallery(c,presence),{game:presence.game});assert.equal(out.images.length,2);assert.equal(out.images[0].id,'steamgriddb:grid:1');assert.equal(out.images[1].id,b.images[1].id);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d,'preferences.json'))),p);
});
