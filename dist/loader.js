/*
 * tvgimy loader — the only file TizenBrew caches (it keeps a module's main file in memory until its
 * service restarts, which a normal TV power-off never does). This loader fetches the real module
 * from GitHub raw on every page/frame (browser HTTP cache, max-age 300 s), so a push reaches the TV
 * within ~5 minutes without rebooting. Falls back to the last good copy in localStorage when offline.
 * ES5, synchronous on purpose: the module must run before the site's own scripts.
 */
(function () {
  if (window.__tvgimyLoader) return;
  window.__tvgimyLoader = true;
  var SRC = 'https://raw.githubusercontent.com/pinpin12040720-hub/tvgimy/main/dist/tvgimy.js';
  var code = null;
  try {
    var x = new XMLHttpRequest();
    x.open('GET', SRC, false);
    x.send(null);
    if (x.status === 200 && x.responseText.indexOf('__tvgimy') > 0) code = x.responseText;
  } catch (e) {}
  try {
    if (code) localStorage.setItem('tvgimy.code', code);
    else code = localStorage.getItem('tvgimy.code');
  } catch (e) {}
  if (!code) { try { console.log('[tvgimy] loader: no code'); } catch (e) {} return; }
  try { (0, eval)(code + '\n//# sourceURL=tvgimy.js'); } catch (e) { try { console.log('[tvgimy] loader eval error ' + e.message); } catch (x2) {} }
})();
