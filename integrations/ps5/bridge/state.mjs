import {atomicWrite} from './files.mjs';
export async function publish(dir,status,art=null,now=Date.now()){
 const active=status?.state==='active'&&status.game;
 const result={version:1,sampledAt:now,state:active?'active':['idle','pending'].includes(status?.state)?status.state:'unavailable',game:active?{id:status.game.id,title:status.game.title,platform:'PS5',art}:null};
 await atomicWrite(dir,'state.json',JSON.stringify(result)+'\n');return result;
}
