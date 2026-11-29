import {PresenceState} from './presence.mjs';
export class Runner{
 constructor({session,artwork,publish,clock={setTimeout,clearTimeout},pollMs=15000}){this.session=session;this.artwork=artwork;this.publish=publish;this.clock=clock;this.pollMs=Math.max(15000,pollMs);this.tracker=new PresenceState();this.epoch=0;this.running=false;this.timer=null;this.failures=0;this.lastArt=null;this.writes=Promise.resolve();this.inflight=null;}
 async write(status,art,epoch,sampledAt=Date.now()){const job=this.writes.then(()=>{if(epoch===this.epoch)return this.publish(status,art,sampledAt);});this.writes=job.catch(()=>{});return job;}
 async start(){if(this.running)return;this.running=true;const epoch=++this.epoch;await this.write(this.tracker.fail(),null,epoch);if(this.running&&this.epoch===epoch)void this.tick(epoch);}
 async tick(epoch){if(this.inflight)return this.inflight;const work=this.poll(epoch);this.inflight=work;try{return await work;}finally{if(this.inflight===work)this.inflight=null;}}
 async poll(epoch){
  if(!this.running||epoch!==this.epoch)return;
  try{const raw=await this.session.presence();if(!this.running||epoch!==this.epoch)return;const status=this.tracker.update(raw),sampledAt=Date.now();this.failures=0;
   // Publish the presence immediately. Slow/missing art cannot keep an old game visible.
   if(status.state!=='active'||this.lastArt?.id!==status.game.id)this.lastArt=null;
   await this.write(status,this.lastArt?.art||null,epoch,sampledAt);
   if(status.state==='active'){const art=await this.artwork.resolve(status.game);if(!this.running||epoch!==this.epoch)return;if(art!==(this.lastArt?.art||null)){this.lastArt=art?{id:status.game.id,art}:null;await this.write(status,art,epoch,sampledAt);}}
  }catch{if(this.running&&epoch===this.epoch){this.failures++;this.lastArt=null;await this.write(this.tracker.fail(),null,epoch).catch(()=>{});}}
  finally{if(this.running&&epoch===this.epoch)this.timer=this.clock.setTimeout(()=>this.tick(epoch),Math.min(120000,this.pollMs*2**Math.min(this.failures,3)));}
 }
 async stop(){this.running=false;this.epoch++;if(this.timer)this.clock.clearTimeout(this.timer);this.timer=null;this.tracker.reset();this.lastArt=null;this.session.beginClose?.();await this.write({state:'unavailable',game:null},null,this.epoch).catch(()=>{});await this.inflight?.catch(()=>{});this.session.close();}
}
