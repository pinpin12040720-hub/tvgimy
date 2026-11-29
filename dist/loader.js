/*
 * tvgimy loader — the only file TizenBrew caches (it keeps a module's main file in memory until its
 * service restarts, which a normal TV power-off never does). This loader fetches the real module
 * from GitHub raw (browser HTTP cache, max-age 300 s), so a push reaches the TV within ~5 minutes
 * without rebooting.
 *  - top page: synchronous fetch (must run before the site's scripts), last good copy as fallback
 *  - frames:   last good copy first (never block the page), refreshed in the background
 * ES5 on purpose.
 */
(function () {
  // per document, not per window: an iframe's initial about:blank window is reused for its first
  // same-origin navigation, so a window flag would skip the real page
  if (document.__tvgimyLoader) return;
  document.__tvgimyLoader = true;
  window.__tvgimyLoader = true;
  // per-minute query: the TV's browser cache ignores cache-control overrides, so bust it ourselves
  var SRC = 'https://raw.githubusercontent.com/pinpin12040720-hub/tvgimy/main/dist/tvgimy.js?m=' + Math.floor(Date.now() / 60000);
  var isTop = false; try { isTop = window.top === window; } catch (e) {}
  function ok(t) { return t && t.indexOf('__tvgimy') > 0; }
  function save(t) { try { localStorage.setItem('tvgimy.code', t); } catch (e) {} }
  function cached() { try { return localStorage.getItem('tvgimy.code'); } catch (e) { return null; } }
  function run(t) { try { (0, eval)(t + '\n//# sourceURL=tvgimy.js'); } catch (e) { try { console.log('[tvgimy] loader eval error ' + e.message); } catch (x) {} } }
  function fetchSync() {
    try { var x = new XMLHttpRequest(); x.open('GET', SRC, false); x.send(null); if (x.status === 200 && ok(x.responseText)) { save(x.responseText); return x.responseText; } } catch (e) {}
    return null;
  }
  var code = isTop ? null : cached();
  if (ok(code)) {
    run(code);
    try { var a = new XMLHttpRequest(); a.open('GET', SRC, true); a.onload = function () { if (a.status === 200 && ok(a.responseText)) save(a.responseText); }; a.send(null); } catch (e) {}
    return;
  }
  code = fetchSync() || cached();
  if (ok(code)) run(code); else { try { console.log('[tvgimy] loader: no code'); } catch (e) {} }
})();
