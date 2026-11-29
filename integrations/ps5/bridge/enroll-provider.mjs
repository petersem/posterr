// User-operated native SSH only. Both Mac ssh and NAS docker commands must use exec.
import {readConnectionInput,ConnectionInputError} from './secure-paste.mjs';
import {ProviderSecrets,providerApproval} from './provider-secrets.mjs';
import {ProviderHTTP} from './provider-network.mjs';
import {SteamGridDB,IGDB} from './providers.mjs';
const args=process.argv.slice(2),dummy=args[0]==='--dummy';if(dummy)args.shift();const provider=args[0];
if(args.length!==1||!['steamgriddb','igdb'].includes(provider)||!process.stdin.isTTY){process.stderr.write('Choose steamgriddb or igdb in an interactive native SSH terminal.\n');process.exit(2);}
const approved=providerApproval();
if(!dummy&&(process.env.PS5_ART_ENROLL_APPROVED!=='yes'||approved[provider]!==true||process.env.PS5_PRIVATE_DIR!=='/data/private'||(provider==='steamgriddb'&&process.env.PS5_SGDB_TERMS_REVIEWED!=='yes'))){process.stderr.write('Explicit provider connection, storage and terms approval required.\n');process.exit(2);}
// Disable echo before even displaying an entry prompt.
process.stdin.setRawMode(true);
const deadline=Date.now()+900000;
function normalize(raw){let s=raw.trim();if((s.startsWith('"')&&s.endsWith('"'))||(s.startsWith("'")&&s.endsWith("'")))s=s.slice(1,-1);if(!/^[A-Za-z0-9_-]{16,256}$/.test(s))throw new ConnectionInputError('invalid_format');return s;}
async function field(label){process.stdout.write(label+': ');return readConnectionInput({timeoutMs:Math.max(1,deadline-Date.now()),normalize});}
let values,client,phase='input';
try{
 process.stdout.write(dummy?'Dummy provider input test. Use only '+('A'.repeat(32))+' for each field. No network or storage.\n':'Private artwork provider connection. Input stays hidden; 15-minute total window. Never put credentials in chat.\n');
 values=provider==='steamgriddb'?{key:await field('SteamGridDB API key')}:{clientId:await field('Twitch client ID'),clientSecret:await field('Twitch client secret')};
 if(dummy){const ok=Object.values(values).every(v=>v==='A'.repeat(32));process.stdout.write(ok?'DUMMY_PROVIDER_PASS\n':'DUMMY_PROVIDER_FAIL\n');if(!ok)process.exitCode=1;}
 else{
  phase='provider_validation';const http=new ProviderHTTP(),temporary={load:async p=>{if(p!==provider)throw Error();return values;}};
  if(provider==='steamgriddb'){client=new SteamGridDB({http,secrets:temporary});await client.search('Portal');}
  else{client=new IGDB({http,secrets:temporary});const rows=await client.query('fields id; limit 1;');if(!Array.isArray(rows))throw Error();}
  phase='private_save';await new ProviderSecrets('/data/private',{approved}).save(provider,values);
  process.stdout.write('Connected. Artwork provider credentials saved privately. No credential details are displayed.\n');
 }
}catch{process.stderr.write('Artwork connection did not complete. Stage: '+phase+'. No credential details are displayed.\n');process.exitCode=1;}
finally{values=null;client?.close?.();process.stdin.pause();}
