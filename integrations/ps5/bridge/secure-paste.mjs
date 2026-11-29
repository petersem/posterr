// No-echo connection input. Must run under exec; raw mode lasts until process exit.
const TOKEN=/^[A-Za-z0-9_-]{64}$/;
export class ConnectionInputError extends Error{constructor(code){super('Connection input was not accepted');this.code=code;}}
export function normalizeConnectionInput(raw){
 const s=raw.trim();if(!s)throw new ConnectionInputError('empty');if(TOKEN.test(s))return s;
 if(s.length===66&&((s[0]==='"'&&s.at(-1)==='"')||(s[0]==="'"&&s.at(-1)==="'"))&&TOKEN.test(s.slice(1,-1)))return s.slice(1,-1);
 if(s.startsWith('{')){let v;try{v=JSON.parse(s);}catch{}if(v&&!Array.isArray(v)&&Object.keys(v).length===1&&typeof v.npsso==='string'&&TOKEN.test(v.npsso))return v.npsso;}
 throw new ConnectionInputError('invalid_format');
}
export function readConnectionInput({input=process.stdin,output=process.stdout,timeoutMs=900000,normalize=normalizeConnectionInput}={}){
 if(!input.isTTY||typeof input.setRawMode!=='function')return Promise.reject(new ConnectionInputError('tty_required'));
 return new Promise((resolve,reject)=>{
  let raw='',marker='',inPaste=false,invalid=null,done=false;const markers=['\x1b[200~','\x1b[201~'];const cpr=/^\x1b\[[1-9]\d{0,3};[1-9]\d{0,3}R$/;const cprPrefix=m=>m==='\x1b'||m==='\x1b['||/^\x1b\[[1-9]\d{0,3}(?:;[1-9]\d{0,3}|;)?$/.test(m);
  const finish=(code=null)=>{if(done)return;done=true;clearTimeout(timer);input.off('data',onData);input.off('error',onError);input.pause();output.write('\x1b[?2004l\n');let value;if(!code){try{value=normalize(raw);}catch(e){code=e.code||'invalid_format';}}raw='';marker='';invalid=null;inPaste=false;if(code)reject(new ConnectionInputError(code));else resolve(value);};
  const append=c=>{if(raw.length>=2048){invalid='too_long';raw='';}else if(!invalid)raw+=c;};
  const onError=()=>finish('terminal_error');
  const onData=chunk=>{let submitted=false;for(const c of String(chunk)){
   if(c==='\x03'||c==='\x04'){finish('cancelled');return;}
   if(marker||c==='\x1b'){marker+=c;if(markers.includes(marker)){if(marker===markers[0]&&!inPaste)inPaste=true;else if(marker===markers[1]&&inPaste)inPaste=false;else invalid='unsupported_control';marker='';continue;}if(cpr.test(marker)){if(raw.trim()||inPaste)invalid='unsupported_control';marker='';continue;}if(markers.some(x=>x.startsWith(marker))||cprPrefix(marker))continue;invalid='unsupported_control';marker='';if(c==='\r'||c==='\n')submitted=true;continue;}
   if((c==='\r'||c==='\n')&&!inPaste){submitted=true;continue;}
   if((c==='\x7f'||c==='\b')&&!inPaste){if(!invalid)raw=raw.slice(0,-1);continue;}
   if(c==='\x15'&&!inPaste){raw='';invalid=null;continue;}
   if(c<' '&&!['\r','\n','\t'].includes(c)){invalid='unsupported_control';continue;}append(c);
  }if(submitted&&!inPaste&&!marker)finish(invalid);};
  const timer=setTimeout(()=>finish('timeout'),timeoutMs);input.setRawMode(true);input.setEncoding('utf8');input.on('data',onData);input.on('error',onError);output.write('\x1b[?2004h');input.resume();
 });
}
