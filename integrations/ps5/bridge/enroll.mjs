// Run only after separate per-action approval for ongoing Sony access and storage.
// Prefer an SSH tunnel when this runs on the NAS. Never bind to a LAN address.
import http from 'node:http';
import crypto from 'node:crypto';
import {config} from './config.mjs';
import {CredentialStore} from './credentials.mjs';
import {SonySession,guardSony} from './sony.mjs';
if(process.env.PS5_ENROLL_APPROVED!=='yes'||process.env.PS5_ONGOING_ACCESS_APPROVED!=='yes'){process.stderr.write('Explicit enrollment and ongoing access approval required.\n');process.exit(2);}
const c=config(),store=new CredentialStore(c.privateDir),session=new SonySession(store);guardSony();
const csrf=crypto.randomBytes(24).toString('hex');let origin='',busy=false,finished=false;
const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect PS5 to Posterr</title><link rel="stylesheet" href="style.css"><main><p class="eyebrow">POSTERR · PLAYSTATION 5</p><h1>Connect your PS5</h1><p>This saves a broad-access Sony refresh token in the private service volume so the poster can update automatically. The reader only asks Sony for your current game. The token is not limited to game status.</p><p>Private-volume administrators could read the stored token. It is never placed in Posterr settings, logs or the poster page. Signing out of PlayStation sessions may invalidate this connection.</p><ol><li><a href="https://www.playstation.com/" target="_blank" rel="noopener noreferrer">Sign in to PlayStation</a>.</li><li><a href="https://ca.account.sony.com/api/v1/ssocookie" target="_blank" rel="noopener noreferrer">Open Sony’s token page</a> and copy only the npsso value. Close that page afterward.</li><li>Paste below. Do not send it in chat.</li></ol><form><label for="token">Sony connection value</label><input id="token" type="password" autocomplete="off" spellcheck="false" minlength="64" maxlength="64" required><button>Connect and save for automatic updates</button></form><p id="result" role="status"></p></main><script src="app.js"></script></html>`;
const script=`const form=document.querySelector('form'),input=document.querySelector('input'),button=document.querySelector('button'),result=document.querySelector('#result');form.addEventListener('submit',async e=>{e.preventDefault();let value=input.value;input.value='';button.disabled=true;result.textContent='Connecting to Sony…';try{const response=await fetch('connect',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':'${csrf}'},body:JSON.stringify({npsso:value})});value='';if(!response.ok)throw Error();result.textContent='Connected. You can close this tab. Automatic status updates can now be enabled.';form.hidden=true;}catch{value='';result.textContent='Connection did not complete. No credential details are shown. You can retry within this setup session.';button.disabled=false;}});`;
const style=':root{color-scheme:dark;font:17px/1.6 system-ui;background:#11100e;color:#f5eddd}main{max-width:660px;margin:7vh auto;padding:30px}h1{font:42px Georgia;margin:12px 0}.eyebrow,a{color:#d8b97a}.eyebrow{font-size:12px;letter-spacing:.16em}label,input,button{display:block;width:100%;box-sizing:border-box}input{padding:14px;margin:8px 0 20px;background:#201d18;border:1px solid #726047;border-radius:6px}button{padding:14px;background:#d8b97a;color:#17130d;border:0;border-radius:6px;font:inherit;font-weight:600}#result{min-height:2em}';
function send(res,status,type,body){res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});res.end(body);}
const json=(res,n,v)=>send(res,n,'application/json',JSON.stringify(v));
const server=http.createServer(async(req,res)=>{
 if(req.headers.host!==new URL(origin).host||req.headers['sec-fetch-site']==='cross-site')return json(res,403,{ok:false});
 if(req.method==='GET'&&req.url==='/')return send(res,200,'text/html; charset=utf-8',page);
 if(req.method==='GET'&&req.url==='/app.js')return send(res,200,'text/javascript; charset=utf-8',script);
 if(req.method==='GET'&&req.url==='/style.css')return send(res,200,'text/css; charset=utf-8',style);
 if(req.method!=='POST'||req.url!=='/connect')return json(res,404,{ok:false});
 if(req.headers.origin!==origin||req.headers['x-csrf-token']!==csrf||req.headers['content-type']!=='application/json')return json(res,403,{ok:false});
 if(busy||finished)return json(res,409,{ok:false});busy=true;let raw='',data;
 try{for await(const c of req){raw+=c;if(raw.length>1024)throw Error();}data=JSON.parse(raw);raw='';if(!data||typeof data!=='object'||Array.isArray(data))throw Error();await session.enroll(data.npsso);data.npsso='';finished=true;session.close();json(res,200,{ok:true});setTimeout(()=>server.close(()=>process.exit(0)),1000);}
 catch{json(res,400,{ok:false});}finally{raw='';if(data&&typeof data==='object')data.npsso='';data=null;busy=false;}
});
const port=Number(process.env.PS5_ENROLL_PORT||0);if(!Number.isInteger(port)||port<0||port>65535||port>0&&port<1024)throw new Error('Invalid local port');
server.requestTimeout=15000;server.headersTimeout=10000;server.maxConnections=8;
server.listen(port,'127.0.0.1',()=>{origin='http://127.0.0.1:'+server.address().port;process.stdout.write('Local setup form: '+origin+'\n');});
function stop(){session.close();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1000).unref();}setTimeout(stop,20*60*1000).unref();process.on('SIGINT',stop);process.on('SIGTERM',stop);
