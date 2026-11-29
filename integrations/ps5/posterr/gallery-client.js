'use strict';
// Art-only updates. Presence, Plex priority, sleep and page navigation remain
// exclusively controlled by Posterr and the existing selection client.
function galleryClient(endpoint,basePath,applyMetadata){
 if(document.getElementById('posterr-ps5-gallery-running'))return;
 const marker=document.createElement('meta');marker.id='posterr-ps5-gallery-running';document.head.append(marker);
 let retainedLayers=[],lastCard=null,acceptedGame=null,restoring=false,current=null,catalog=[],rotation={enabled:false,intervalSeconds:30,shuffle:false},lastSwap=0,busy=false,loading=false,generation=0,bag=[],fallbackAllowed=true;const failedImages=new Map(),metadataSeen=new WeakMap();
 const reduce=window.matchMedia('(prefers-reduced-motion: reduce)'),prefix=basePath+'/ps5/art/';
 const key=x=>JSON.stringify([x.id,x.url,x.kind,x.source,x.category]);
 function sleeping(){if(window.sleeping===true||window.sleeping==='true')return true;const o=document.getElementById('myNav');if(!o)return false;const s=window.getComputedStyle(o);return s.display!=='none'&&s.visibility!=='hidden'&&parseFloat(s.width)>0;}
 function card(){const outer=document.querySelector('[data-ps5-card="true"]');return outer?.querySelector('[data-ps5-card="true"]')||outer;}
 function valid(x){return x&&(x.revision===null||/^[a-f0-9]{24}$/.test(x.revision))&&x.version===1&&typeof x.active==='boolean'&&typeof x.fallbackAllowed==='boolean'&&Array.isArray(x.images)&&x.images.length<=30&&x.rotation&&typeof x.rotation.enabled==='boolean'&&typeof x.rotation.shuffle==='boolean'&&Number.isInteger(x.rotation.intervalSeconds)&&x.rotation.intervalSeconds>=15&&x.rotation.intervalSeconds<=300&&x.images.every(i=>i&&typeof i.id==='string'&&i.id.length<120&&typeof i.url==='string'&&i.url.startsWith(prefix)&&/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/.test(i.url.slice(prefix.length))&&!i.url.includes('..')&&['portrait','landscape','square'].includes(i.kind)&&['cover','poster','screenshot','artwork'].includes(i.category)&&['sony','manual','steamgriddb','igdb','upload'].includes(i.source));}
 function base(c){const image=c?.querySelector('.ps5-art');if(image)image.style.visibility=fallbackAllowed?'':'hidden';}
 function reset(c){generation++;loading=false;restoring=false;current=null;bag=[];retainedLayers.forEach(n=>n.remove());retainedLayers=[];c?.querySelectorAll('.ps5-gallery-layer,.ps5-gallery-source').forEach(n=>n.remove());base(c);}
 function bound(c){return c&&c===lastCard&&acceptedGame!==null&&c.getAttribute('data-ps5-game')===acceptedGame;}
 function syncCard(){const c=card(),game=c?.getAttribute('data-ps5-game');c?.querySelectorAll('.ps5-gallery-source').forEach(n=>n.remove());
  if(c!==lastCard){
   if(c&&acceptedGame!==null&&game===acceptedGame){
    const layers=retainedLayers,frame=c.querySelector(".ps5-frame");
    generation++;loading=false;restoring=true;lastCard=c;base(c);
    // Move the decoded visible layer before paint; never replay its fade on a same-game rebuild.
    if(layers?.length&&frame&&current){layers.forEach(layer=>frame.append(layer));restoring=false;}
   }
   else{reset(lastCard);lastCard=c;acceptedGame=null;catalog=[];rotation={enabled:false,intervalSeconds:30,shuffle:false};fallbackAllowed=true;failedImages.clear();base(c);}
  }else if(acceptedGame!==null&&game!==acceptedGame){reset(c);acceptedGame=null;catalog=[];rotation={enabled:false,intervalSeconds:30,shuffle:false};fallbackAllowed=true;failedImages.clear();base(c);}
  if(bound(c)&&current){const frame=c.querySelector('.ps5-frame');if(frame){const attached=Array.from(frame.querySelectorAll('.ps5-gallery-layer'));if(retainedLayers.some(n=>!attached.includes(n))){generation++;loading=false;retainedLayers.forEach(n=>frame.append(n));restoring=false;}else if(!attached.length){current=null;restoring=true;}}}
  return c;
 }
 function failed(){const c=syncCard();catalog=[];reset(c);}
 function show(item,preserveClock=false){const c=syncCard(),frame=c?.querySelector('.ps5-frame');if(!bound(c)||!item||!frame||loading||document.hidden||sleeping())return;loading=true;const ticket=++generation;
  const layer=document.createElement('div');layer.className='ps5-gallery-layer';if(item.kind==='landscape')layer.classList.add('ps5-gallery-landscape');if(reduce.matches)layer.style.transition='none';
  const background=document.createElement('img');background.className='ps5-gallery-background';background.alt='';background.setAttribute('aria-hidden','true');background.src=item.url;
  const foreground=document.createElement('img');foreground.className='ps5-gallery-foreground';foreground.alt=c.querySelector('.ps5-title')?.textContent+' · '+item.category;foreground.decoding='async';layer.append(background,foreground);
  foreground.onload=()=>{if(ticket!==generation||card()!==c||!bound(c))return;if(sleeping()||document.hidden){loading=false;return;}const previous=Array.from(frame.querySelectorAll('.ps5-gallery-layer'));frame.append(layer);retainedLayers=previous.concat(layer);window.requestAnimationFrame(()=>layer.classList.add('ps5-gallery-visible'));window.setTimeout(()=>{previous.forEach(n=>n.remove());retainedLayers=retainedLayers.filter(n=>!previous.includes(n));},reduce.matches?0:700);
   frame.querySelectorAll('.ps5-gallery-source').forEach(n=>n.remove());current=key(item);if(!preserveClock)lastSwap=Date.now();restoring=false;loading=false;
  };
  foreground.onerror=()=>{if(ticket===generation&&card()===c&&bound(c)){loading=false;failedImages.set(key(item),Date.now()+60000);catalog=catalog.filter(x=>key(x)!==key(item));bag=bag.filter(k=>k!==key(item));if(!catalog.length)reset(c);}};foreground.src=item.url;
 }
 function next(){const choices=catalog.filter(x=>key(x)!==current);if(!choices.length)return catalog[0];if(!rotation.shuffle){const i=catalog.findIndex(x=>key(x)===current);return catalog[(i+1)%catalog.length];}bag=bag.filter(k=>choices.some(x=>key(x)===k));if(!bag.length){bag=choices.map(key);for(let i=bag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]];}}const k=bag.pop();return choices.find(x=>key(x)===k)||choices[0];}
 async function refresh(){if(busy||document.hidden)return;busy=true;const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),8000);
  try{let r;try{r=await fetch(endpoint,{cache:'no-store',mode:'same-origin',credentials:'same-origin',signal:abort.signal});}catch{syncCard();return;}if(!r.ok){syncCard();return;}const data=await r.json();if(!valid(data)){failed();return;}const c=syncCard();if(!c)return;
   if(!data.active||data.gameId!==c.getAttribute('data-ps5-game')){failed();return;}acceptedGame=data.gameId;if(typeof applyMetadata==='function'&&metadataSeen.get(c)!==JSON.stringify(data.metadata)){applyMetadata(c,data.metadata||null,basePath);metadataSeen.set(c,JSON.stringify(data.metadata));fitFooter(c);}if(data.revision!==null||fallbackAllowed)fallbackAllowed=data.fallbackAllowed;base(c);rotation=data.rotation;for(const [k,until]of failedImages)if(until<=Date.now())failedImages.delete(k);data.images=data.images.filter(x=>!failedImages.has(key(x)));const changed=JSON.stringify(catalog)!==JSON.stringify(data.images);
   if(changed){generation++;loading=false;catalog=data.images;bag=[];if(!catalog.some(x=>key(x)===current))reset(c);}
   if(!catalog.length)reset(c);else if(!current)show(catalog[0]);else if(restoring){const due=rotation.enabled&&catalog.length>1&&Date.now()-lastSwap>=rotation.intervalSeconds*1000;show(due?next():catalog.find(x=>key(x)===current)||catalog[0],!due);}
  }catch{failed();}finally{clearTimeout(timeout);busy=false;}
 }
 function fitFooter(c){const foot=c?.querySelector('.ps5-footer');if(!foot)return;foot.style.fontSize='';let size=parseFloat(window.getComputedStyle(foot).fontSize);for(let i=0;i<12&&size>9&&foot.scrollHeight>foot.clientHeight+1;i++){size=Math.max(9,size*.9);foot.style.fontSize=size+'px';}}
 function tick(){const c=syncCard();if(!bound(c)||document.hidden||sleeping())return;const due=rotation.enabled&&catalog.length>1&&Date.now()-lastSwap>=rotation.intervalSeconds*1000;if(due)show(next());else if(restoring&&catalog.length)show(catalog.find(x=>key(x)===current)||catalog[0],true);}
 const holder=document.querySelector('.cardHolder');if(holder&&typeof MutationObserver==='function')new MutationObserver(tick).observe(holder,{childList:true,subtree:true});
 if(document.fonts)document.fonts.ready.then(()=>fitFooter(card()));
 setInterval(refresh,5000);setInterval(tick,1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});refresh();
}
module.exports={galleryClient};
