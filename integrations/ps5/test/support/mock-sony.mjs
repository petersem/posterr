// Complete network replacement. No original transport is retained or called.
globalThis.fetch=async(input,options={})=>{
 const u=new URL(String(input));
 if(u.hostname==='ca.account.sony.com'&&u.pathname==='/api/authz/v3/oauth/authorize')return new Response('',{status:302,headers:{location:'com.scee.psxandroid.scecompcall://redirect/?code=SYNTHETIC_CODE'}});
 if(u.hostname==='ca.account.sony.com'&&u.pathname==='/api/authz/v3/oauth/token'){await new Promise(r=>setTimeout(r,100));return Response.json({access_token:'SYNTHETIC_ACCESS',expires_in:3600,refresh_token:'SYNTHETIC_REFRESH_ONLY',refresh_token_expires_in:86400});}
 if(u.hostname==='m.np.playstation.com'&&u.pathname==='/api/userProfile/v1/internal/users/me/basicPresences')return Response.json({basicPresence:{onlineStatus:'offline'}});
 throw new Error('Test transport blocks all other network calls');
};
