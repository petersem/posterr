// Launch only under exec in a trusted HTTPS DSM container terminal, after approval.
import {config} from './config.mjs';import {CredentialStore} from './credentials.mjs';import {SonySession,guardSony} from './sony.mjs';import {readConnectionInput} from './secure-paste.mjs';import {terminalEnrollment} from './terminal-enrollment.mjs';
if(process.env.PS5_ONGOING_ACCESS_APPROVED!=='yes'||process.env.PS5_ENROLL_APPROVED!=='yes'){process.stderr.write('Explicit enrollment and ongoing access approval required.\n');process.exit(2);}
if(!process.stdin.isTTY){process.stderr.write('Use the secure interactive container terminal.\n');process.exit(2);}
const c=config(),store=new CredentialStore(c.privateDir),session=new SonySession(store);guardSony();
process.stdout.write('Posterr PS5 connection: 15-minute secure window\nThis saves a broad-access Sony refresh token in the private service volume.\nOnly the current PS5 title is polled. Do not paste the token into chat.\nPaste the 64-character npsso value or Sony JSON, then press Enter.\nInput stays hidden through connection. Press Ctrl+C to cancel.\n\nSony connection value: ');
const result=await terminalEnrollment({store,session,readInput:()=>readConnectionInput()});
if(result.connected)process.stdout.write('Connected. Refresh token saved privately. No credential details are displayed.\nClose this terminal. The poster reader will connect on its next retry.\n');
else{process.stderr.write('Connection did not complete. Stage: '+result.stage+(result.inputCode?' ('+result.inputCode+')':'')+'. No credential details are displayed.\n');process.exitCode=1;}
