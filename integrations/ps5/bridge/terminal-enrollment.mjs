// Return only fixed stage names and whitelisted input errors. Never log raw errors.
const INPUT_CODES=new Set(['empty','invalid_format','unsupported_control','too_long','cancelled','timeout','tty_required','terminal_error']);
export async function terminalEnrollment({store,session,readInput}){
 let phase='input',value='';const api=session.api;
 session.api={...api,exchangeNpssoForAccessCode:(...args)=>{phase='sony_authorize';return api.exchangeNpssoForAccessCode(...args);},exchangeAccessCodeForAuthTokens:(...args)=>{phase='sony_exchange';return api.exchangeAccessCodeForAuthTokens(...args);}};
 const save=store.save.bind(store);store.save=(...args)=>{phase='private_save';return save(...args);};
 try{value=await readInput();phase='input_validation';await session.enroll(value);value='';return {connected:true,stage:'connected',inputCode:null};}
 catch(error){return {connected:false,stage:phase,inputCode:phase==='input'&&INPUT_CODES.has(error?.code)?error.code:null};}
 finally{value='';session.close();}
}
