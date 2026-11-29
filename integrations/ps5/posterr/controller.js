'use strict';
const crypto=require('node:crypto');
const {readUploads,addUpload,removeUpload,readUpload,UploadError}=require('./uploads-store');
const {readPreferences,updatePreferences,ControlError}=require('./preferences-store');
const {controllerMarkup,controllerClient}=require('./controller-client');
// Pinned settings accordion: place PS5 alongside the existing top-level panels.
// Fall back to the previous standalone insertion for nonstandard test/templates.
function injectController(body){
 const anchor=/<div class="panel panel-default">\s*<div class="panel-heading" role="tab" id="headingSeven">/;
 const panel='<div class="panel panel-default" id="posterr-ps5-panel"><div class="panel-heading" role="tab" id="headingPS5"><h4 class="panel-title"><a class="collapsed" data-toggle="collapse" data-parent="#accordion" href="#collapsePS5" aria-expanded="false" aria-controls="collapsePS5">PS5 GAMES <i class="accordion_icon fal fa-plus"></i></a></h4></div><div id="collapsePS5" class="panel-collapse collapse" role="tabpanel" aria-labelledby="headingPS5"><div class="panel-body">'+controllerMarkup()+'</div></div></div>';
 return anchor.test(body)?body.replace(anchor,match=>panel+'<hr>'+match):body.replace(/<form\b/i,controllerMarkup()+'<form');
}
const TTL=15*60*1000,MAX_GRANTS=128;
function originConfig(value){try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.origin!==value||u.username||u.password)throw 0;return u.origin;}catch{throw new Error('PS5 control origin must be an exact HTTP(S) origin');}}
function createController({config,now=Date.now,validationResult,snapshot}){
 const grants=new Map(),origin=originConfig(config.controlOrigin),host=new URL(origin).host;
 function clean(){for(const [key,value]of grants)if(value.expiresAt<=now())grants.delete(key);}
 function headers(res){for(const k of ['Access-Control-Allow-Origin','Access-Control-Allow-Credentials'])res.removeHeader?.(k);res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cross-Origin-Resource-Policy','same-origin');}
 function acceptable(req,write=false){const h=req.headers||{};return h.host===host&&h['sec-fetch-site']!=='cross-site'&&(!h.origin||h.origin===origin)&&(!write||h.origin===origin);}
 function issue(){clean();if(grants.size>=MAX_GRANTS)grants.delete(grants.keys().next().value);const token=crypto.randomBytes(32).toString('hex'),csrf=crypto.randomBytes(32).toString('hex'),expiresAt=now()+TTL;grants.set(token,{csrf,expiresAt});return {token,csrf,expiresAt};}
 function grant(req,write){clean();if(!acceptable(req,write))return null;const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers?.authorization||'')?.[1],value=grants.get(token);if(!value)return null;if(write&&req.headers['x-ps5-csrf']!==value.csrf)return null;return value;}
 function login(req,res,next){
  const render=res.render,send=res.send;let issued=null;
  res.render=function(view,options,...rest){
   // Only installed on pinned POST /logon, whose request-local validator has
   // finished before its success render. Global user.valid alone is never auth.
   if(view==='settings'&&options?.user?.valid===true&&typeof req.body?.password==='string'&&req.body.password.length>0&&acceptable(req,true)){
    try{if(validationResult(req).array().length===0)issued=issue();}catch{issued=null;}
   }
   return render.call(this,view,options,...rest);
  };
  res.send=function(body){if(issued&&typeof body==='string'&&/<form\b/i.test(body)&&body.includes('</body>')){
   headers(this);const json=v=>JSON.stringify(v).replace(/</g,'\\u003c');
   body=injectController(body);
   body=body.replace('</body>','<script>('+controllerClient.toString()+')('+json(config.basePath+'/ps5/control')+','+json(issued)+');</script></body>');issued=null;
  }return send.call(this,body);};next();
 }
 function data(req,res){headers(res);if(!grant(req,false))return res.status(401).json({error:'login_required'});try{const view=snapshot();const game=view.game||view.gallery?.game||null;res.json({...view,game,uploads:game?readUploads(config.controlDir,game.id):null,preferences:readPreferences(config.controlDir)});}catch{res.status(503).json({error:'preferences_unavailable'});}}
 function write(req,res){headers(res);if(!grant(req,true))return res.status(403).json({error:'authorization_required'});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||!req.body||typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({error:'invalid_request'});
  try{if(Buffer.byteLength(JSON.stringify(req.body))>4096)throw new ControlError('invalid_request');const view=snapshot();const p=updatePreferences(config.controlDir,req.body,view.gallery,now());res.json({revision:p.revision});}catch(e){res.status(e instanceof ControlError?e.status:503).json({error:e instanceof ControlError?e.code:'preferences_unavailable'});}
 }
 function uploadAuthorize(req,res,next){headers(res);if(!grant(req,true))return res.status(403).json({error:'authorization_required'});next();}
 function uploadWrite(req,res){headers(res);if(!grant(req,true))return res.status(403).json({error:'authorization_required'});
  const q=req.body;
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||!q||typeof q!=='object'||Array.isArray(q))return res.status(400).json({error:'invalid_request'});
  try{const view=snapshot(),game=view.game||view.gallery?.game;if(view.presence!=='active'||!game||q.gameId!==game.id)return res.status(409).json({error:'game_changed'});
   const exact=keys=>Object.keys(q).length===keys.length&&keys.every(k=>Object.hasOwn(q,k));let result;
   if(q.action==='add'&&exact(['action','gameId','revision','base64'])){
    if(typeof q.base64!=='string'||q.base64.length>6990508||!q.base64.length||q.base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(q.base64))return res.status(400).json({error:'invalid_image'});
    const bytes=Buffer.from(q.base64,'base64');if(bytes.length>5*1024*1024||bytes.toString('base64')!==q.base64)return res.status(400).json({error:'invalid_image'});
    result=addUpload(config.controlDir,{gameId:game.id,revision:q.revision,bytes});
   }else if(q.action==='remove'&&exact(['action','gameId','revision','id']))result=removeUpload(config.controlDir,{gameId:game.id,revision:q.revision,id:q.id});
   else return res.status(400).json({error:'invalid_request'});
   res.json(result);
  }catch(e){res.status(e instanceof UploadError?e.status:503).json({error:e instanceof UploadError?e.code:'uploads_unavailable'});}
 }
 function uploadPreview(req,res){headers(res);if(!grant(req,false))return res.status(401).json({error:'login_required'});
  const art=readUpload(config.controlDir,req.params?.gameId,req.params?.id);if(!art)return res.status(404).end();
  res.setHeader('Content-Type',art.type);res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.send(art.bytes);
 }
 return {login,data,write,uploadAuthorize,uploadWrite,uploadPreview};
}
module.exports={createController,injectController,originConfig,TTL,MAX_GRANTS};
