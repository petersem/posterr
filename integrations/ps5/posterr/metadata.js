'use strict';
const S=require('./gallery-schema');
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function metadataHTML(value,basePath=''){
 if(!value||!S.metadata(value))return '';
 const m=value,facts=[];if(m.release)facts.push(escape(m.release.year)+' · '+(m.release.basis==='ps5'?'PS5 release':'Original release'));
 if(m.genres.length)facts.push(m.genres.slice(0,2).map(escape).join(' · ')+(m.genres.length>2?' · +'+(m.genres.length-2)+' genres':''));if(m.modes.length)facts.push(m.modes.slice(0,2).map(escape).join(' · ')+(m.modes.length>2?' · +'+(m.modes.length-2)+' modes':''));
 const description=m.summary?'<p class="ps5-description">'+escape(m.summary)+'</p>':'';
 const score=m.criticScore?'<span class="ps5-critic"><strong>'+Math.round(m.criticScore.value)+'/100</strong><small>IGDB critics'+(m.criticScore.count?' · '+m.criticScore.count+' reviews':'')+'</small></span>':'';
 const chosen=[...new Set([m.companies.find(c=>c.developer),m.companies.find(c=>c.publisher)].filter(Boolean))];
 const companies=chosen.map(c=>'<span class="ps5-company">'+(c.logo?'<img src="'+escape(basePath+'/ps5/art/'+c.logo.file)+'" alt="" decoding="async" onerror="this.remove()">':'')+'<span class="ps5-company-name" title="'+escape(c.name)+'">'+escape(c.name)+'</span><small>'+(c.developer&&c.publisher?'Developer · Publisher':c.developer?'Developer':'Publisher')+'</small></span>').join('')+(m.companies.length>chosen.length?'<span class="ps5-company-more" title="'+escape(m.companies.map(c=>c.name).join(' · '))+'">+'+(m.companies.length-chosen.length)+' studios</span>':'');
 return (facts.length?'<div class="ps5-facts">'+facts.map(x=>'<span>'+x+'</span>').join('<span class="ps5-dot" aria-hidden="true">·</span>')+'</div>':'')+((score||companies)?'<div class="ps5-credits">'+score+companies+'</div>':'')+description;
}
// Serialized into the display client. No HTML insertion or remote logos.
function metadataClient(card,value,basePath){
 const box=card.querySelector('.ps5-metadata');if(!box)return;
 const text=(s,max)=>typeof s==='string'&&s.length>0&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
 const valid=m=>m&&(!Object.hasOwn(m,'summary')||m.summary===null||text(m.summary,600))&&m.source==='igdb'&&Number.isSafeInteger(m.gameId)&&m.gameId>0&&(m.release===null||(Number.isInteger(m.release?.year)&&m.release.year>=1970&&m.release.year<=2200&&['ps5','original'].includes(m.release.basis)))&&['genres','modes'].every(k=>Array.isArray(m[k])&&m[k].length<=8&&m[k].every(s=>text(s,80)))&&(m.criticScore===null||(typeof m.criticScore?.value==='number'&&Number.isFinite(m.criticScore.value)&&m.criticScore.value>=0&&m.criticScore.value<=100&&(m.criticScore.count===null||Number.isSafeInteger(m.criticScore.count)&&m.criticScore.count>0)))&&Array.isArray(m.companies)&&m.companies.length<=8&&m.companies.every(c=>text(c.name,160)&&typeof c.developer==='boolean'&&typeof c.publisher==='boolean'&&(c.developer||c.publisher)&&(c.logo===null||/^igdb-logo-[a-f0-9]{64}\.png$/.test(c.logo?.file)));
 box.replaceChildren();if(!valid(value))return;
 const m=value,el=(tag,cls,label)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(label!==undefined)n.textContent=label;return n;};
 const facts=[];if(m.release)facts.push(m.release.year+' · '+(m.release.basis==='ps5'?'PS5 release':'Original release'));if(m.genres.length)facts.push(m.genres.slice(0,2).join(' · ')+(m.genres.length>2?' · +'+(m.genres.length-2)+' genres':''));if(m.modes.length)facts.push(m.modes.slice(0,2).join(' · ')+(m.modes.length>2?' · +'+(m.modes.length-2)+' modes':''));
 if(facts.length){const row=el('div','ps5-facts');facts.forEach((label,i)=>{if(i){const dot=el('span','ps5-dot','·');dot.setAttribute('aria-hidden','true');row.append(dot);}row.append(el('span','',label));});box.append(row);}
 const credits=el('div','ps5-credits');if(m.criticScore){const score=el('span','ps5-critic');score.append(el('strong','',Math.round(m.criticScore.value)+'/100'),el('small','','IGDB critics'+(m.criticScore.count?' · '+m.criticScore.count+' reviews':'')));credits.append(score);}
 const chosen=[...new Set([m.companies.find(c=>c.developer),m.companies.find(c=>c.publisher)].filter(Boolean))];
 for(const c of chosen){const company=el('span','ps5-company');if(c.logo){const logo=el('img');logo.src=basePath+'/ps5/art/'+c.logo.file;logo.alt='';logo.decoding='async';logo.addEventListener('error',()=>logo.remove());company.append(logo);}const name=el('span','ps5-company-name',c.name);name.title=c.name;company.append(name,el('small','',c.developer&&c.publisher?'Developer · Publisher':c.developer?'Developer':'Publisher'));credits.append(company);}
 if(m.companies.length>chosen.length){const more=el('span','ps5-company-more','+'+(m.companies.length-chosen.length)+' studios');more.title=m.companies.map(c=>c.name).join(' · ');credits.append(more);}
 if(credits.children.length)box.append(credits);
 if(m.summary)box.append(el('p','ps5-description',m.summary));
}
module.exports={metadataHTML,metadataClient};
