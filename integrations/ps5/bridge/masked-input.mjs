// No input characters, length markers or clipboard data are written to stdout.
// Requires a genuine TTY; redirected input is rejected for real enrollment.
export function readMasked({input=process.stdin,output=process.stdout,timeoutMs=120000}={}){
 if(!input.isTTY||typeof input.setRawMode!=='function')return Promise.reject(new Error('Interactive terminal required'));
 return new Promise((resolve,reject)=>{
  let value='',done=false,invalid=false;const wasRaw=!!input.isRaw;
  const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);input.off('data',onData);input.off('error',onError);try{input.setRawMode(wasRaw);}catch{}input.pause();output.write('\n');if(error){value='';reject(new Error('Secure entry cancelled'));}else{const answer=value;value='';resolve(answer);}};
  const onError=()=>finish(true);
  const onData=chunk=>{for(const c of String(chunk)){
   if(c==='\u0003'||c==='\u0004'){finish(true);return;}
   if(c==='\r'||c==='\n'){finish(invalid);return;}
   if(invalid)continue;
   if(c==='\u007f'||c==='\b'){value=value.slice(0,-1);continue;}
   if(!/^[A-Za-z0-9_-]$/.test(c)||value.length>=64){invalid=true;value='';continue;}
   value+=c;
  }};
  const timer=setTimeout(()=>finish(true),timeoutMs);input.setRawMode(true);input.setEncoding('utf8');input.on('data',onData);input.on('error',onError);input.resume();
 });
}
