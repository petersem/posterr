'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const u=require('../posterr/uploads-store');
function root(t){const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ps5-uploads-')));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function crc(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function chunk(k,b){const x=Buffer.alloc(b.length+12);x.writeUInt32BE(b.length);x.write(k,4);b.copy(x,8);x.writeUInt32BE(crc(x.subarray(4,-4)),x.length-4);return x;}
function png(w=2,h=3,animated=false){const ih=Buffer.alloc(13);ih.writeUInt32BE(w);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),...(animated?[chunk('acTL',Buffer.alloc(8))]:[]),chunk('IDAT',zlib.deflateSync(Buffer.alloc((w*4+1)*h))),chunk('IEND',Buffer.alloc(0))]);}
const jpeg=()=>Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=','base64');
function webp(){const b=Buffer.alloc(26);b.write('RIFF');b.writeUInt32LE(18,4);b.write('WEBP',8);b.write('VP8L',12);b.writeUInt32LE(6,16);b[20]=47;return b;}
const add=(d,game,revision,bytes=png())=>u.addUpload(d,{gameId:game,revision,bytes});
test('multiple uploads persist per game and removal preserves others',t=>{
 const d=root(t);assert.deepEqual(u.readUploads(d,'GAME_A'),{revision:0,images:[]});
 const a=add(d,'GAME_A',0),b=add(d,'GAME_A',1),c=add(d,'GAME_B',2);
 assert.equal(b.images.length,2);assert.equal(c.images.length,1);
 assert.deepEqual(u.readUpload(d,'GAME_A',a.images[0].id).bytes,png());
 assert.equal(u.readUpload(d,'GAME_B',a.images[0].id),null);
 const removed=u.removeUpload(d,{gameId:'GAME_A',revision:3,id:a.images[0].id});
 assert.equal(removed.images.length,1);assert.equal(u.readUpload(d,'GAME_A',a.images[0].id),null);
 assert.ok(u.readUpload(d,'GAME_B',c.images[0].id));
 delete require.cache[require.resolve('../posterr/uploads-store')];
 assert.deepEqual(require('../posterr/uploads-store').readUploads(d,'GAME_A'),removed);
 assert.equal(fs.readdirSync(path.join(d,'uploads')).length,2);
});
test('CAS rejects stale upload/removal and cross-game removal',t=>{
 const d=root(t),a=add(d,'GAME',0);assert.throws(()=>add(d,'GAME',0),e=>e.status===409);
 assert.throws(()=>u.removeUpload(d,{gameId:'OTHER',revision:1,id:a.images[0].id}),e=>e.status===404);
 assert.equal(u.readUploads(d,'GAME').images.length,1);
});
test('JPG PNG WebP accepted with dimensions, executable/malformed/animation rejected',t=>{
 const d=root(t);for(const [i,bytes]of [png(),jpeg(),webp()].entries())assert.equal(add(d,'GAME',i,bytes).images.length,i+1);
 for(const b of [Buffer.from('<svg onload=evil()>'),Buffer.concat([png(),Buffer.from('trailing')]),png(2,3,true),png().subarray(0,-1)])assert.throws(()=>add(d,'GAME',3,b),e=>e.status===400);
 assert.throws(()=>add(d,'GAME',3,Buffer.alloc(u.MAX_FILE+1)),e=>e.status===413);
});
test('per-game image limit and physical orphan quota enforced',t=>{
 const d=root(t);for(let i=0;i<20;i++)add(d,'GAME',i);assert.throws(()=>add(d,'GAME',20),e=>e.code==='upload_limit');
 const q=root(t);fs.mkdirSync(path.join(q,'uploads'));
 for(let i=0;i<20;i++){const f=path.join(q,'uploads',i.toString(16).padStart(64,'0')+'.png');fs.writeFileSync(f,'x');fs.truncateSync(f,u.MAX_FILE);}
 assert.throws(()=>add(q,'GAME',0),e=>e.code==='upload_limit');
});
test('path traversal, corrupt manifests and symlink directories rejected',t=>{
 const d=root(t);for(const g of ['../x','__proto__','constructor','a/b'])assert.throws(()=>add(d,g,0),e=>e.code==='invalid_game');
 fs.writeFileSync(path.join(d,'uploads.json'),'{');assert.throws(()=>u.readUploads(d,'GAME'),e=>e.status===503);
 const q=root(t),outside=root(t);fs.symlinkSync(outside,path.join(q,'uploads'));assert.throws(()=>add(q,'GAME',0),e=>e.status===503);
});
test('manifest and image symlinks/hardlinks never read or deleted',t=>{
 const d=root(t),a=add(d,'GAME',0),file=path.join(d,'uploads',a.images[0].id.slice(7)+'.png'),other=path.join(d,'external.png');fs.writeFileSync(other,png());fs.unlinkSync(file);fs.linkSync(other,file);
 assert.equal(u.readUpload(d,'GAME',a.images[0].id),null);
 assert.throws(()=>u.removeUpload(d,{gameId:'GAME',revision:1,id:a.images[0].id}),e=>e.status===503);assert.ok(fs.existsSync(other));
 fs.unlinkSync(file);fs.symlinkSync(other,file);assert.equal(u.readUpload(d,'GAME',a.images[0].id),null);
 const q=root(t);fs.symlinkSync(path.join(q,'missing'),path.join(q,'uploads.json'));assert.throws(()=>u.readUploads(q,'GAME'),e=>e.status===503);
});
test('strict manifest and metadata replacement fail closed',t=>{
 const d=root(t),a=add(d,'GAME',0),file=path.join(d,'uploads',a.images[0].id.slice(7)+'.png');
 fs.writeFileSync(file,png(3,2));assert.equal(u.readUpload(d,'GAME',a.images[0].id),null);
 const f=path.join(d,'uploads.json'),m=JSON.parse(fs.readFileSync(f));m.games.GAME[0].filename='../x';fs.writeFileSync(f,JSON.stringify(m));assert.throws(()=>u.readUploads(d,'GAME'),e=>e.status===503);
});

test('uncertain post-rename fsync never deletes a committed image',t=>{
 const d=root(t),sync=fs.fsyncSync;let calls=0;
 fs.fsyncSync=fd=>{if(++calls===4)throw new Error('simulated directory fsync failure');return sync(fd);};
 try{assert.throws(()=>add(d,'GAME',0),e=>e.code==='uploads_unavailable');}finally{fs.fsyncSync=sync;}
 const state=u.readUploads(d,'GAME');assert.equal(state.revision,1);assert.equal(state.images.length,1);assert.ok(u.readUpload(d,'GAME',state.images[0].id));
});
