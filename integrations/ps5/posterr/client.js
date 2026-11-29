'use strict';

// Serialized verbatim into the existing root HTML, once. Independent of slide
// count and slide duration; never writes Posterr's sleeping or cold-start state.
function selectionClient(endpoint, revision, pollMs) {
  if (window.posterrPS5SelectionInstalled) return;
  window.posterrPS5SelectionInstalled = true;
  let busy = false, reloading = false;
  function isSleeping() {
    if (window.sleeping === true || window.sleeping === 'true') return true;
    const overlay = document.getElementById('myNav');
    if (!overlay) return false;
    const style = window.getComputedStyle(overlay);
    return style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.width) > 0;
  }
  async function refresh() {
    if (busy || reloading || document.hidden) return;
    busy = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {cache:'no-store', credentials:'same-origin', mode:'same-origin', signal:controller.signal});
      if (!response.ok) return;
      const result = await response.json();
      if (!result || typeof result.revision !== 'string' || !/^(?:normal|ps5:[a-f0-9]{24})$/.test(result.revision)) return;
      // Keep the old revision during sleep, so waking up triggers the pending
      // transition. A network failure never reloads or reveals a stale game.
      if (result.revision !== revision && !isSleeping()) {
        reloading = true;
        window.location.reload();
      }
    } catch (_) { /* Existing conncheck owns lost-connection behavior. */ }
    finally { window.clearTimeout(timeout); busy = false; }
  }
  window.setInterval(refresh, pollMs);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}
module.exports = {selectionClient};
