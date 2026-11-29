const clean=(v,max=160)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,max).trim():'';
export function normalize(raw){
 const p=raw?.basicPresence;
 if(!p||typeof p!=='object'||Array.isArray(p))return {state:'unavailable',game:null};
 if(String(p.onlineStatus||p.primaryPlatformInfo?.onlineStatus||'').toLowerCase()==='offline')return {state:'idle',game:null};
 if(!Array.isArray(p.gameTitleInfoList))return {state:'unavailable',game:null};
 const primary=clean(p.primaryPlatformInfo?.platform||p.platform,12).toUpperCase();
 const rows=p.gameTitleInfoList.filter(t=>t&&typeof t==='object'&&!Array.isArray(t)).filter(t=>clean(t.launchPlatform,12).toUpperCase()==='PS5'||(!t.launchPlatform&&primary==='PS5'));
 const games=new Map();
 for(const t of rows){const id=clean(t.npTitleId,80),title=clean(t.titleName);if(/^[A-Za-z0-9_-]{1,80}$/.test(id)&&title)games.set(id,{id,title,platform:'PS5',icon:clean(t.npTitleIconUrl||t.conceptIconUrl,2048)});}
 if(games.size>1)return {state:'unavailable',game:null};
 return games.size?{state:'active',game:[...games.values()][0]}:{state:'idle',game:null};
}
export class PresenceState{
 constructor(){this.reset();}
 reset(){this.pending=null;this.samples=0;this.current={state:'unavailable',game:null};}
 update(raw){
  const next=normalize(raw);
  if(next.state!=='active'){this.reset();this.current=next;return this.current;}
  if(this.pending===next.game.id)this.samples++;else{this.pending=next.game.id;this.samples=1;}
  // A different title is cleared while it is confirmed, rather than displaying the old game.
  this.current=this.samples>=2?next:{state:'pending',game:null};return this.current;
 }
 fail(){this.reset();return this.current;}
}
