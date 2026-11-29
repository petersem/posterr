'use strict';
const {readUpload}=require('./uploads-store');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {readBounded, safeArtName, readArt} = require('./files');
const {createCard} = require('./renderer');
const {selectionClient} = require('./client');
const {galleryClient} = require('./gallery-client');
const {metadataClient}=require('./metadata');
const {readGallery,displayGallery,allowBaseArt} = require('./gallery');
const {createController,originConfig} = require('./controller');
const PINNED_VERSION = '1.21.18';
const MAX_AGE_MS = 45000;
// Bump only for an injected-client release, never for gallery/metadata updates.
const PS5_CLIENT_RELEASE = 'ps5-continuity-0.3.2';
const INSTALLED = Symbol.for('posterrPS5Adapter.v1');
const HASHES = Object.freeze({
  'classes/core/globalPage.js':'569ffab357edebfd6ba41ba64ebacd04c40c2ec225e2340a6462ef44b62c5c42',
  'classes/cards/MediaCard.js':'aabf4e9af530f0aa83e50d571863af21a67633bc8e7dbe0a09ced49d970411d2',
  'index.js':'8406b8bf75410504d1f2c74f3ac2d7fe027f56d1f0e0804a4936b3a414ffaea3',
  'myviews/posters/posters.ejs':'b704fc1d2d5070a718fc1be4282642ae8fd75d20587d0aff85292c7645a940c5'
});
const exactKeys = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));

function normalizeBase(value) {
  if (value === '' || value === '/') return '';
  if (typeof value !== 'string' || !/^(?:\/[A-Za-z0-9_-]+)+$/.test(value) || value.length > 200) throw new Error('Unsupported Posterr base path');
  return value;
}
function validateConfig(config) {
  if (!config || config.enabled !== true) return {enabled:false};
  if (!['plex','ps5'].includes(config.priority ?? 'plex')) throw new Error('Priority must be plex or ps5');
  for (const key of ['stateFile','artDir']) if (typeof config[key] !== 'string' || !path.isAbsolute(config[key])) throw new Error('Absolute state and art paths are required');
  if (config.controlDir && (!path.isAbsolute(config.controlDir) || !config.controlOrigin)) throw new Error('Explicit control directory and origin required');
  const controlOrigin = config.controlDir ? originConfig(config.controlOrigin) : null;
  return Object.freeze({enabled:true, controlDir:config.controlDir ? path.resolve(config.controlDir) : null, controlOrigin, galleryFile:config.galleryFile ? path.resolve(config.galleryFile) : path.join(path.dirname(config.stateFile),'gallery.json'), stateFile:path.resolve(config.stateFile), artDir:path.resolve(config.artDir), priority:config.priority ?? 'plex', basePath:normalizeBase(config.basePath ?? ''), pollMs:3000});
}
function configFromEnv(env = process.env, argv = process.argv) {
  if (env.PS5_POSTERR_ENABLED !== '1') return {enabled:false};
  // Mirror only the pinned Posterr CLI: [port, basePath].
  const args = argv.slice(2);
  return validateConfig({enabled:true, stateFile:env.PS5_STATE_FILE, artDir:env.PS5_ART_DIR, priority:env.PS5_DISPLAY_PRIORITY ?? 'plex', controlDir:env.PS5_CONTROL_DIR, controlOrigin:env.PS5_CONTROL_ORIGIN, basePath:args.length === 2 ? args[1] : env.BASEPATH || ''});
}
function readState(config, now = Date.now()) {
  if (!config.enabled) return null;
  try {
    const value = JSON.parse(readBounded(config.stateFile, 16384).toString('utf8'));
    if (!exactKeys(value, ['version','sampledAt','state','game']) || value.version !== 1 || !Number.isSafeInteger(value.sampledAt) || value.sampledAt > now || now-value.sampledAt > MAX_AGE_MS || !['active','idle','unavailable','pending'].includes(value.state)) return null;
    if (value.state !== 'active') return value.game === null ? {state:value.state, game:null} : null;
    const game = value.game;
    if (!exactKeys(game, ['id','title','platform','art']) || typeof game.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(game.id) || typeof game.title !== 'string' || !game.title.trim() || game.title.length > 160 || /[\u0000-\u001f\u007f]/.test(game.title) || game.platform !== 'PS5' || !(game.art === null || safeArtName(game.art))) return null;
    return {state:'active', game:{id:game.id, title:game.title.trim(), platform:'PS5', art:game.art}};
  } catch (_) { return null; }
}
function choose(page, config, state) {
  if (!config.enabled || !page || !Array.isArray(page.cards) || state?.state !== 'active') return {revision:'normal', game:null};
  const playing = page.cards.some(card => ['Now Screening','Playing'].includes(Array.isArray(card?.cardType) ? card.cardType[0] : card?.cardType));
  if (config.priority !== 'ps5' && playing) return {revision:'normal', game:null};
  const game = state.game;
  const revision = 'ps5:' + crypto.createHash('sha256').update(JSON.stringify([PS5_CLIENT_RELEASE, game.id, game.title, game.platform, game.art])).digest('hex').slice(0,24);
  return {revision, game};
}
function transformResponse(body, config, state, gallery = null) {
  if (!body || typeof body !== 'object') return body;
  const selection = choose(body.globalPage, config, state);
  if (!selection.game) return body;
  // This is the user's selected label, not newly detected launcher/subgame data.
  // readGallery clears metadata while a changed mapping awaits acknowledgement.
  const match = gallery?.providers?.igdb?.match;
  const manualTitle = gallery?.game?.id === selection.game.id && match?.method === 'manual' && Number.isSafeInteger(match.id) && match.id > 0 && gallery.metadata?.source === 'igdb' && gallery.metadata.gameId === match.id && typeof match.name === 'string' && match.name.trim() && match.name.length <= 160 && !/[\u0000-\u001f\u007f]/.test(match.name);
  let game = manualTitle ? {...selection.game, title:match.name.trim()} : selection.game;
  if (!allowBaseArt(gallery,selection.game)) game = {...game,art:null};
  return {...body, globalPage:{...body.globalPage, cards:[createCard(game, config.basePath, {rotate:body.globalPage.rotate, hideSettingsLinks:body.globalPage.hideSettingsLinks,metadata:gallery?.metadata||null})]}};
}
function verifyUpstream(root) {
  if (!path.isAbsolute(root)) throw new Error('Absolute application root required');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (manifest.version !== PINNED_VERSION) throw new Error('PS5 adapter requires pinned Posterr 1.21.18');
  for (const [file, expected] of Object.entries(HASHES)) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
    if (actual !== expected) throw new Error('Pinned Posterr source changed; adapter review required');
  }
  return true;
}
function sameOrigin(req, res) {
  res.removeHeader?.('Access-Control-Allow-Origin');
  res.removeHeader?.('Access-Control-Allow-Credentials');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const headers = req.headers || {}, origin = headers.origin;
  if (headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== 'http://' + headers.host && origin !== 'https://' + headers.host)) {
    res.status(403).end();
    return false;
  }
  return true;
}
function appendClient(html, config, revision) {
  if (typeof html !== 'string' || !html.includes('id="myCarousel"') || !html.includes('</body>') || html.includes('id="posterr-ps5-selection"')) return html;
  const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
  const script = '<script id="posterr-ps5-selection">(' + selectionClient.toString() + ')(' + json(config.basePath + '/ps5/status') + ',' + json(revision) + ',' + config.pollMs + ');</script>';
  const galleryScript = '<script id="posterr-ps5-gallery">(' + galleryClient.toString() + ')(' + json(config.basePath + '/ps5/gallery') + ',' + json(config.basePath) + ',('+metadataClient.toString()+'));</script>';
  return html.replace('</body>', script + galleryScript + '</body>');
}

function install({express, config, root = '/usr/src/app', now = Date.now, validationResult} = {}) {
  config = validateConfig(config);
  if (!config.enabled) return {enabled:false};
  verifyUpstream(root);
  if (!express || !express.application || typeof express.application.get !== 'function') throw new Error('Express application unavailable');
  if (express.application[INSTALLED]) return express.application[INSTALLED];
  const originalGet = express.application.get, originalPost = express.application.post, originalUse = express.application.use;
  if (config.controlDir && typeof originalPost !== 'function') throw new Error('Express POST registration unavailable');
  if (config.controlDir && !validationResult) validationResult = require(require.resolve('express-validator',{paths:[root]})).validationResult;
  const apps = new WeakMap();
  function appState(app) { let value = apps.get(app); if (!value) { value = {page:null, routes:false, controller:null}; apps.set(app, value); } return value; }
  // Insert this narrow guard before Posterr's global cors() middleware. It
  // changes only the new control path, never the legacy controller endpoints.
  if(config.controlDir) {
    if(typeof originalUse!=='function'||typeof express.json!=='function')throw new Error('Express middleware unavailable');
    express.application.use=function(...args){
      const state=appState(this);
      if(!state.controlGuard){state.controlGuard=true;originalUse.call(this,config.basePath+'/ps5/control',(req,res,next)=>{
        const set=res.setHeader;res.setHeader=function(key,value){if(/^access-control-/i.test(key))return this;return set.call(this,key,value);};
        res.removeHeader?.('Access-Control-Allow-Origin');res.removeHeader?.('Access-Control-Allow-Credentials');
        res.setHeader('Cache-Control','no-store');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
        if(req.method==='OPTIONS')return res.status(403).end();
        if(req.method==='POST'&&(req.url||'').split('?')[0]==='/uploads'){
          if(!state.controller)return res.status(403).json({error:'authorization_required'});
          return state.controller.uploadAuthorize(req,res,()=>express.json({limit:7*1024*1024,strict:true})(req,res,error=>error?res.status(error.type==='entity.too.large'?413:400).json({error:'invalid_request'}):next()));
        }next();
      });
      originalUse.call(this,config.basePath+'/ps5/control',express.json({limit:4096,strict:true}));
      originalUse.call(this,config.basePath+'/ps5/control',(error,req,res,next)=>{res.status(error?.type==='entity.too.large'?413:400).json({error:'invalid_request'});});
      }
      return originalUse.apply(this,args);
    };
  }
  express.application.get = function(route, ...handlers) {
    if (!handlers.length || typeof route !== 'string') return originalGet.call(this, route, ...handlers);
    const state = appState(this);
    if (route === config.basePath + '/') {
      handlers.unshift((req, res, next) => {
        const render = res.render, send = res.send;
        let rootRender = false;
        res.render = function(view, options, callback) {
          if (view === 'index' && options?.globals && Array.isArray(options.globals.cards)) { state.page = options.globals; rootRender = true; }
          return render.call(this, view, options, callback);
        };
        res.send = function(body) {
          if (rootRender) body = appendClient(body, config, choose(state.page, config, readState(config, now())).revision);
          return send.call(this, body);
        };
        next();
      });
    }
    if (route === config.basePath + '/getcards') {
      if (!state.routes) {
        state.routes = true;
        originalGet.call(this, config.basePath + '/ps5/status', (req, res) => {
          if (!sameOrigin(req, res)) return;
          const presence = readState(config, now());
          res.json({revision:choose(state.page, config, presence).revision, presence:presence?.state || 'unavailable'});
        });
        originalGet.call(this, config.basePath + '/ps5/gallery', (req, res) => {
          if (!sameOrigin(req, res)) return;
          const presence=readState(config,now()), selection=choose(state.page,config,presence);
          res.json(displayGallery(readGallery(config,presence,now()),selection,config.basePath));
        });
        originalGet.call(this, config.basePath + '/ps5/art/:name', (req, res) => {
          if (!sameOrigin(req, res)) return;
          const name=req.params?.name,custom=/^custom-([a-f0-9]{64})\.(png|jpg|webp)$/.exec(name||'');
          let art;
          if(custom){const presence=readState(config,now()),selection=choose(state.page,config,presence);art=config.controlDir&&selection.game?readUpload(config.controlDir,selection.game.id,'upload:'+custom[1]):null;if(art&&({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[art.type]!==custom[2]))art=null;}
          else art=readArt(config.artDir,name);
          if (!art) return res.status(404).end();
          res.setHeader('Content-Type', art.type);
          res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
          res.send(art.bytes);
        });
      }
      handlers.unshift((req, res, next) => {
        const send = res.send;
        res.send = function(body) {
          if (body?.globalPage && Array.isArray(body.globalPage.cards)) state.page = body.globalPage;
          const presence=readState(config,now());
          return send.call(this, transformResponse(body, config, presence, readGallery(config,presence,now())));
        };
        next();
      });
    }
    return originalGet.call(this, route, ...handlers);
  };
  if (config.controlDir) express.application.post = function(route,...handlers) {
    if(route===config.basePath+'/logon' && handlers.length) {
      const state=appState(this);
      if(!state.controller) {
        state.controller=createController({config,now,validationResult,snapshot:()=>{
          const presence=readState(config,now());
          return {game:presence?.state==='active'?presence.game:null,presence:presence?.state||'unavailable',displaySelected:!!choose(state.page,config,presence).game,gallery:readGallery(config,presence,now())};
        }});
        originalGet.call(this,config.basePath+'/ps5/control',state.controller.data);
        originalPost.call(this,config.basePath+'/ps5/control',state.controller.write);
        originalPost.call(this,config.basePath+'/ps5/control/uploads',state.controller.uploadWrite);
        originalGet.call(this,config.basePath+'/ps5/control/uploads/:gameId/:id',state.controller.uploadPreview);
      }
      handlers.unshift(state.controller.login);
    }
    return originalPost.call(this,route,...handlers);
  };
  const result = {enabled:true};
  Object.defineProperty(express.application, INSTALLED, {value:result});
  return result;
}
module.exports = {PINNED_VERSION, MAX_AGE_MS, PS5_CLIENT_RELEASE, HASHES, normalizeBase, validateConfig, configFromEnv, readState, choose, transformResponse, verifyUpstream, appendClient, install};
