// Harmless terminal validation only. No Sony imports, network or credential store.
import {readConnectionInput} from './secure-paste.mjs';
if(!process.stdin.isTTY){process.stderr.write('Interactive terminal required.\n');process.exit(2);}
process.stdout.write('Harmless PS5 paste test. Use only the known dummy value or JSON.\nInput stays hidden.\nDummy input: ');
try{const value=await readConnectionInput({timeoutMs:300000});if(value==='A'.repeat(64))process.stdout.write('DUMMY_PASTE_PASS raw='+process.stdin.isRaw+'\n');else{process.stdout.write('DUMMY_PASTE_FAIL\n');process.exitCode=1;}}
catch{process.stderr.write('DUMMY_PASTE_FAIL\n');process.exitCode=1;}
