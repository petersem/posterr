'use strict';
const {safeArtName} = require('./files');
const {metadataHTML}=require('./metadata');
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Separate renderer: no call through MediaCard.Render, no invented session clock,
// runtime, progress bar, end time or audio source. Required upstream IDs remain.
function createCard(game, basePath = '', {rotate = false, hideSettingsLinks = false, metadata = null} = {}) {
  // Posterr rotates the document, not the physical viewport. Swap viewport axes
  // so the card keeps the same logical portrait layout in either framebuffer.
  const rotated = rotate === true || rotate === 'true';
  const h = rotated ? 'vw' : 'vh', w = rotated ? 'vh' : 'vw';
  const showSettings = hideSettingsLinks !== true && hideSettingsLinks !== 'true';
  // Keep the PS5 label independent of the movie and TV card layout.
  const headingContents = '<span class="ps5-plaque"><span class="ps5-plaque-text">Now Playing</span></span>';
  const heading = showSettings
    ? `<a class="ps5-heading" href="${esc(basePath + '/settings')}" aria-label="Now Playing on PS5. Open Posterr settings">${headingContents}</a>`
    : `<p class="ps5-heading">${headingContents}</p>`;
  const title = esc(game.title);
  const art = safeArtName(game.art) ? basePath + '/ps5/art/' + encodeURIComponent(game.art) : '';
  const rendered = `<div class="carousel-item active w-100 h-100 posterr-ps5-card" id="1" data-ps5-card="true" data-ps5-game="${esc(game.id)}">
<audio id="audio1" preload="none"></audio>
<style>
.posterr-ps5-card{--ps5-gold:#fef0ad;--ps5-ink:#000;--ps5-paper:#e5e1da;background:var(--ps5-ink);color:var(--ps5-paper)}
.posterr-ps5-card .ps5-layout{box-sizing:border-box;height:100${h}!important;display:grid;grid-template-rows:max(8${h},calc((100${h} - 150${w}) / 2)) minmax(0,1fr) max(8${h},calc((100${h} - 150${w}) / 2));gap:0;padding:0;text-align:center;background:var(--ps5-ink);font-family:Arial,sans-serif}
.posterr-ps5-card .ps5-heading{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.6vmin;min-width:0;color:#fef0ad;margin:0;text-decoration:none}
.posterr-ps5-card .ps5-plaque{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:96.04%;height:74.48%;flex:0 0 auto;padding:0 1.8vmin;border:clamp(1.5px,.278vmin,8px) solid #fef0ad;background:#000;color:#fef0ad;font-family:'Posterr Oswald','Arial Narrow',Arial,sans-serif;font-weight:700;font-size:clamp(24px,8.8889vmin,280px);line-height:1;letter-spacing:.463vmin;text-transform:uppercase;white-space:nowrap;text-shadow:none;box-shadow:none}
.posterr-ps5-card .ps5-plaque-text{display:block;flex:0 0 auto;white-space:nowrap;transform:scaleX(.81)}
.posterr-ps5-card .ps5-platform{font:700 clamp(12px,2.2vmin,32px)/1 'Posterr Oswald','Arial Narrow',Arial,sans-serif;letter-spacing:.18em}
.posterr-ps5-card a.ps5-heading:focus-visible{outline:3px solid #fef0ad;outline-offset:4px}
.posterr-ps5-card a.ps5-heading:hover{color:#fef0ad}
.posterr-ps5-card .ps5-frame{box-sizing:border-box;position:relative;width:100%;height:100%;margin:0 auto;background:#141414;border:0;overflow:hidden;display:flex;align-items:center;justify-content:center}
.posterr-ps5-card .ps5-art{width:100%;height:100%;object-fit:contain;display:block;position:absolute;inset:0;background:#141414}
.posterr-ps5-card[hidden]{display:none!important}
.posterr-ps5-card .ps5-gallery-layer{position:absolute;inset:0;background:#141414;opacity:0;transition:opacity .6s ease;overflow:hidden}
.posterr-ps5-card .ps5-gallery-visible{opacity:1}
.posterr-ps5-card .ps5-gallery-background{position:absolute;inset:-5%;width:110%;height:110%;object-fit:cover;filter:blur(18px) brightness(.3);display:none}
.posterr-ps5-card .ps5-gallery-landscape .ps5-gallery-background{display:block}
.posterr-ps5-card .ps5-gallery-foreground{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.posterr-ps5-card .ps5-gallery-source{position:absolute;bottom:0;left:0;right:0;padding:.5em;background:rgba(0,0,0,.78);color:#f1ead8;font:12px/1.3 Arial,sans-serif;pointer-events:none}
@media(prefers-reduced-motion:reduce){.posterr-ps5-card .ps5-gallery-layer{transition:none}}
.posterr-ps5-card .ps5-fallback{font:400 clamp(26px,7${h},100px)/1 Georgia,serif;color:var(--ps5-gold)}
.posterr-ps5-card .ps5-footer{box-sizing:border-box;min-height:0;padding:1.2vmin 4vmin;display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;gap:.35vmin;font-family:'open_sansregular',Arial,sans-serif;font-size:clamp(10px,1.4vmin,42px);line-height:1.25;color:#c5c1ba}
.posterr-ps5-card .ps5-title{display:none!important}
.posterr-ps5-card .ps5-metadata{min-height:0;display:flex;flex-direction:column;gap:.35vmin}
.posterr-ps5-card .ps5-metadata:empty{display:none}
.posterr-ps5-card .ps5-description{font-style:italic;color:#d8ab69;margin:0;border-top:1px solid #534222;border-bottom:1px solid #534222;padding:.3vmin 0;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.posterr-ps5-card .ps5-facts{order:3;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;line-height:1.25;font-size:.95em;overflow-wrap:anywhere}
.posterr-ps5-card .ps5-dot{color:#9b7950;padding:0 .55vmin}
.posterr-ps5-card .ps5-credits{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5vmin 1.4vmin}
.posterr-ps5-card .ps5-critic{display:inline-flex;align-items:center;gap:.6vmin;color:#e4b169}
.posterr-ps5-card .ps5-critic strong{font-size:1.5em;font-weight:600}
.posterr-ps5-card .ps5-critic small{font-size:.8em;max-width:8em;text-align:left;line-height:1.15}
.posterr-ps5-card .ps5-company{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;max-width:20vmin;gap:.2vmin;font-size:.85em;line-height:1.15;overflow-wrap:anywhere}
.posterr-ps5-card .ps5-company-name{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;max-width:100%}
.posterr-ps5-card .ps5-company-more{font-size:.75em;color:#9b7950}
.posterr-ps5-card .ps5-company img{display:block;max-width:9em;width:auto;height:1.4em;object-fit:contain}
.posterr-ps5-card .ps5-company small{color:#9b7950;font-size:.8em}
.posterr-ps5-card .ps5-brand{flex-shrink:0;font-size:.85em;color:#d8ab69;line-height:1.15;margin:0}
.posterr-ps5-card .ps5-compat{display:none!important}
</style>
<div class="myDiv ps5-layout">
${heading}
<div id="poster1" class="ps5-frame"><span class="ps5-fallback" aria-hidden="true">PS5</span>${art ? `<img class="ps5-art" src="${esc(art)}" alt="${title}" decoding="async" onerror="this.remove()">` : ''}<span class="ps5-compat" id="poster1AR">1.47</span></div>
<div id="bottomBanner1" class="ps5-footer"><h1 class="ps5-title" hidden>${title}</h1><div class="ps5-metadata">${metadataHTML(metadata,basePath)}</div><marquee id="marquee1" class="ps5-compat"><span id="tagLine1"></span></marquee></div>
</div></div>`;
  return {ID:1, DBID:game.id, mediaType:'game', active:'active', title:game.title, cardType:['PS5','Now Playing'], theme:'', posterURL:art, posterAR:'1.47', rendered};
}
module.exports = {createCard, esc};
