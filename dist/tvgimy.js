/*
 * tvgimy — TizenBrew site-modification module for Samsung TV (Tizen 5.5 / Chromium 69)
 * Runs at document start in every frame (evaluateScriptOnDocumentStart).
 *  - guard:   blocks window.open, foreign navigations from clicks, known ad scripts/iframes, full-screen ad overlays
 *  - remote:  focus mode (spatial navigation) + smooth cursor mode (rAF), physical keys only
 *  - player:  pseudo-fullscreen (CSS, no Fullscreen API), auto on play, seek / play-pause from remote
 * Written in ES5 on purpose (no build step, Chromium 69 safe).
 */
(function () {
  'use strict';
  if (window.__tvgimy) return;
  if (!/^https?:$/.test(location.protocol)) return; // not TizenBrew's own UI / local pages
  var VERSION = '0.3.6';
  // 劇迷 TV app: its webview denies storage to third-party frames (gimyai's player on v.attzy.com reads
  // localStorage and dies without it) — give such frames an in-memory stand-in
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { window[name].length; return; } catch (e) {}
    var m = {}, S = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; },
      clear: function () { m = {}; }, key: function (i) { return Object.keys(m)[i] || null; }
    };
    Object.defineProperty(S, 'length', { get: function () { return Object.keys(m).length; } });
    try { Object.defineProperty(window, name, { configurable: true, get: function () { return S; } }); } catch (e) {}
  });
  var IS_TOP = (function () { try { return window.top === window; } catch (e) { return false; } })();

  // ---------------------------------------------------------------- config
  var HOME_SITES = [
    { name: 'Gimy 劇迷 (gimytv.biz)', url: 'https://gimytv.biz/' },
    { name: 'Gimy AI (gimyai.tw)', url: 'https://gimyai.tw/' }
  ];
  // hosts never allowed to load as script/iframe, and never navigated to
  var BLOCK_HOSTS = [
    'mucuslotos.com', 'oceanicdreamcove.com', 'egotisticexcavateplywood.com', 'gmamwoopqacq.in',
    'psychelobi.cyou', 'vinnyvower.cfd', 'graduateomegaremover.com', 'displayendpointstarring.com',
    'idealistic-revenue.com', 'kykay.com', 'tripih.com', 'liasingskidi.rest', 'styledlankier.cyou',
    'gemmierwasty.cyou', 'whorishcropped.rest', 'schavstandan.click', 'ficusdunkardflumps.cyou',
    'invl.me', 'union.maccms.la'
  ];
  // first-party ad loaders (path match)
  var BLOCK_PATHS = [/\/bottomst\.js/i];
  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, RETURN: 10009, ESC: 27, BACKSPACE: 8, IME_DONE: 65376, IME_CANCEL: 65385,
    PLAYPAUSE: 10252, PLAY: 415, PAUSE: 19, FF: 417, RW: 412, CHUP: 427, CHDOWN: 428,
    RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
    // desktop test aliases
    PAGEUP: 33, PAGEDOWN: 34, F1: 112, F2: 113, F3: 114, F4: 115
  };
  var LONG_PRESS_MS = 650;

  // ---------------------------------------------------------------- state / log
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('tvgimy.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('tvgimy.' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var state = {
    filter: store.get('filter', true),
    mode: 'focus',          // 'focus' | 'cursor'
    fs: false,
    menu: false,
    events: []
  };
  function log(type, detail) {
    var e = { t: new Date().toTimeString().slice(0, 8), type: type, detail: String(detail || '').slice(0, 160) };
    state.events.push(e);
    if (state.events.length > 60) state.events.shift();
    if (IS_TOP) { try { var all = store.get('log', []); all.push(e); store.set('log', all.slice(-60)); } catch (x) {} }
    else { try { window.top.postMessage({ __tvgimy: 'log', e: e }, '*'); } catch (x) {} }
  }

  function hostOf(url) {
    try { var a = document.createElement('a'); a.href = url; return (a.hostname || '').toLowerCase(); } catch (e) { return ''; }
  }
  function baseDomain(h) {
    var p = (h || '').split('.');
    return p.length <= 2 ? h : p.slice(-2).join('.');
  }
  function isBlockedHost(h) {
    if (!h) return false;
    for (var i = 0; i < BLOCK_HOSTS.length; i++) {
      var b = BLOCK_HOSTS[i];
      if (h === b || h.slice(-(b.length + 1)) === '.' + b) return true;
    }
    return false;
  }
  function isBlockedUrl(url) {
    if (!url) return false;
    if (isBlockedHost(hostOf(url))) return true;
    for (var i = 0; i < BLOCK_PATHS.length; i++) if (BLOCK_PATHS[i].test(url)) return true;
    return false;
  }
  function sameSite(url) {
    var h = hostOf(url);
    if (!h) return true;
    return baseDomain(h) === baseDomain(location.hostname.toLowerCase());
  }

  // ================================================================ GUARD (all frames, document start)
  // Native (Fullscreen API) fullscreen shows only the player element, hiding our cursor/bar/hints.
  // Turn every native request into our CSS pseudo-fullscreen in the top page.
  function blockNativeFullscreen() {
    function ask(want) { try { window.top.postMessage({ __tvgimy: want ? 'wantFs' : 'exitFs' }, '*'); } catch (e) {} }
    function fake() { ask(true); return Promise.resolve(); }
    function fakeExit() { ask(false); return Promise.resolve(); }
    ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen'].forEach(function (n) { try { if (Element.prototype[n]) Element.prototype[n] = fake; } catch (e) {} });
    ['webkitEnterFullscreen', 'webkitEnterFullScreen'].forEach(function (n) { try { if (HTMLVideoElement.prototype[n]) HTMLVideoElement.prototype[n] = fake; } catch (e) {} });
    // if a site got into native fullscreen before we patched (late injection), back out of it
    function check() {
      var fe = document.fullscreenElement || document.webkitFullscreenElement || document.webkitCurrentFullScreenElement;
      if (!fe) return;
      try { (document.webkitExitFullscreen || document.exitFullscreen || document.webkitCancelFullScreen).call(document); } catch (e) {}
      log('native-fs-exit', fe.tagName);
      ask(true);
    }
    document.addEventListener('webkitfullscreenchange', check, true);
    document.addEventListener('fullscreenchange', check, true);
    check();
    // exit requests while we are not natively fullscreen = the player's own "exit fullscreen" button
    ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen'].forEach(function (n) {
      try {
        var orig = Document.prototype[n] || document[n];
        if (!orig) return;
        var wrapped = function () { if (document.fullscreenElement || document.webkitFullscreenElement) return orig.apply(this, arguments); return fakeExit(); };
        if (Document.prototype[n]) Document.prototype[n] = wrapped; else document[n] = wrapped;
      } catch (e) {}
    });
  }
  function installGuard() {
    blockNativeFullscreen();
    // 1. window.open → blocked (also on windows reached through iframes: pristine-open bypass)
    function fakeWin() { return { closed: false, close: function () {}, focus: function () {}, blur: function () {}, document: null, location: { href: '' }, postMessage: function () {} }; }
    function patchOpen(w) {
      try {
        if (!w || w.__tvgimyOpen) return;
        var real = w.open;
        w.open = function (url) {
          if (!state.filter) return real.apply(w, arguments);
          log('popup-blocked', url); toast('已擋彈窗');
          return fakeWin();
        };
        w.__tvgimyOpen = true;
      } catch (e) {}
    }
    patchOpen(window);
    try {
      var cwDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true, enumerable: cwDesc.enumerable,
        get: function () { var w = cwDesc.get.call(this); patchOpen(w); return w; }
      });
    } catch (e) {}
    // detached / programmatic <a target=_blank> clicks (pop-under trick) never reach window listeners
    function anchorAllowed(a) {
      if (!state.filter) return true;
      var href = a.href || '', tgt = (a.getAttribute('target') || '').toLowerCase();
      var attached = document.documentElement.contains(a);
      if (!sameSite(href) || isBlockedUrl(href) || (!attached && tgt === '_blank')) { log('anchor-blocked', href); toast('已擋跳轉 ' + hostOf(href)); return false; }
      return true;
    }
    var realAClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (anchorAllowed(this)) return realAClick.apply(this, arguments); };
    var realDispatch = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function (ev) {
      if (ev && ev.type === 'click' && this instanceof HTMLAnchorElement && !document.documentElement.contains(this) && !anchorAllowed(this)) return false;
      return realDispatch.apply(this, arguments);
    };

    // 2. script / iframe insertion of blocked hosts
    function badNode(n) {
      if (!state.filter || !n || n.nodeType !== 1) return false;
      var tag = n.tagName;
      if (tag === 'SCRIPT' || tag === 'IFRAME') {
        var src = n.src || n.getAttribute('src') || '';
        if (src && isBlockedUrl(src)) return src;
      }
      return false;
    }
    ['appendChild', 'insertBefore'].forEach(function (fn) {
      var orig = Node.prototype[fn];
      Node.prototype[fn] = function (n) {
        var bad = badNode(n);
        if (bad) { log('insert-blocked', bad); return n; }
        return orig.apply(this, arguments);
      };
    });
    // parser-inserted scripts (yett technique)
    try {
      new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            var bad = badNode(n);
            if (bad) {
              if (n.tagName === 'SCRIPT') { n.type = 'javascript/blocked'; n.addEventListener('beforescriptexecute', function (e) { e.preventDefault(); }); }
              if (n.parentNode) n.parentNode.removeChild(n);
              log('parse-blocked', bad);
            }
          }
        }
      }).observe(document.documentElement || document, { childList: true, subtree: true });
    } catch (e) {}

    // 3. click capture: own navigation for anchors, block foreign targets
    window.addEventListener('click', function (ev) {
      if (!state.filter) return;
      if (ev.target && ev.target.closest && ev.target.closest('#tvgimy-ui')) return;
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.href;
      if (!href || /^javascript:/i.test(href) || href.charAt(href.length - 1) === '#' && a.getAttribute('href') === '#') return;
      if (/^(mailto|tel|intent|market):/i.test(href)) { ev.preventDefault(); ev.stopImmediatePropagation(); log('scheme-blocked', href); return; }
      if (!sameSite(href) || isBlockedUrl(href)) {
        ev.preventDefault(); ev.stopImmediatePropagation();
        log('nav-blocked', href); toast('已擋跳轉 ' + hostOf(href));
        return;
      }
      // same-site link: navigate ourselves so hijack listeners never run
      ev.preventDefault(); ev.stopImmediatePropagation();
      var target = (a.getAttribute('target') || '').toLowerCase();
      log('nav', href);
      if (IS_TOP || target === '_top' || target === '_blank' || target === '_parent') {
        try { window.top.location.href = href; } catch (e) { location.href = href; }
      } else location.href = href;
    }, true);

    // 4. overlays
    var scanTimer = null;
    function scheduleScan() { if (scanTimer) return; scanTimer = setTimeout(function () { scanTimer = null; scanOverlays(); }, 250); }
    function scanOverlays() {
      if (!state.filter || !document.body) return;
      var vw = window.innerWidth, vh = window.innerHeight;
      var nodes = document.querySelectorAll('body > *, body > * > *, iframe');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (el.id === 'tvgimy-ui' || el.__tvgimyOk || el.getAttribute('data-tvgimy-fs') !== null || (el.id && el.id.indexOf('tvgimy') === 0) || (el.closest && el.closest('#tvgimy-ui'))) continue;
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') continue;
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
        var z = parseInt(cs.zIndex, 10) || 0;
        if (z < 1000) continue;
        var r = el.getBoundingClientRect();
        var area = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
        if (area < vw * vh * 0.45) continue;
        if (el.querySelector && el.querySelector('video')) continue;
        if (el.tagName === 'IFRAME' && sameSite(el.src || location.href) && !el.getAttribute('srcdoc')) continue;
        el.style.setProperty('display', 'none', 'important');
        log('overlay-hidden', el.tagName + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') + ' z=' + z);
        toast('已移除遮罩');
      }
      // ads often lock scrolling
      if (document.body.style.overflow === 'hidden' && !state.fs) document.body.style.overflow = '';
      if (document.documentElement.style.overflow === 'hidden' && !state.fs) document.documentElement.style.overflow = '';
    }
    function startObserver() {
      try { new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] }); } catch (e) {}
      scheduleScan();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startObserver); else startObserver();
    window.__tvgimyScan = scanOverlays;
  }

  // ================================================================ PLAYER helpers (all frames)
  function largestVideo(doc) {
    var vids = (doc || document).querySelectorAll('video'), best = null, bestA = 0;
    for (var i = 0; i < vids.length; i++) {
      var r = vids[i].getBoundingClientRect(), a = r.width * r.height;
      if (a > bestA) { bestA = a; best = vids[i]; }
    }
    return bestA >= 1 ? best : null;
  }
  function videoCmd(cmd, v) {
    var vid = largestVideo();
    if (!vid) return false;
    try {
      if (cmd === 'toggle') { if (vid.paused) playWhenReady(vid); else vid.pause(); }
      else if (cmd === 'play') playWhenReady(vid);
      else if (cmd === 'pause') vid.pause();
      else if (cmd === 'seekTo') { vid.currentTime = Math.max(0, Math.min((vid.duration || 1e9) - 5, v)); }
      else if (cmd === 'seek') { vid.currentTime = Math.max(0, Math.min((vid.duration || 1e9) - 1, vid.currentTime + v)); }
      else if (cmd === 'fill') { fillFrame(vid, v); }
      else if (cmd === 'rate') { vid.playbackRate = v; vid.defaultPlaybackRate = v; }
    } catch (e) { log('video-error', e.message); }
    return true;
  }
  function playWhenReady(vid) {
    var p = vid.play(); if (p && p.catch) p.catch(function () {});
    if (vid.readyState < 3) {
      var once = function () { vid.removeEventListener('canplay', once); if (vid.paused) { var q = vid.play(); if (q && q.catch) q.catch(function () {}); } };
      vid.addEventListener('canplay', once);
    }
  }
  // every frame reports its main video's playback state to top (drives the fullscreen control bar)
  function installVideoReport() {
    var last = 0;
    function rep(ev) {
      var v = ev.target;
      if (!v || v.tagName !== 'VIDEO') return;
      var r = v.getBoundingClientRect();
      if (r.width * r.height < 200 * 100) return; // hidden ad/preload players
      var now = Date.now();
      if (ev.type === 'timeupdate' && now - last < 450) return;
      last = now;
      var s = { t: v.currentTime || 0, d: isFinite(v.duration) ? v.duration : 0, p: !!v.paused, r: v.playbackRate || 1, at: now, e: !!v.ended };
      if (IS_TOP) onVstat(s); else { try { window.top.postMessage({ __tvgimy: 'vstat', s: s }, '*'); } catch (e) {} }
    }
    ['timeupdate', 'play', 'playing', 'pause', 'ratechange', 'seeked', 'loadedmetadata', 'durationchange', 'ended'].forEach(function (n) { window.addEventListener(n, rep, true); });
  }
  // inside an iframe player: make its video fill the frame when top is in pseudo-fullscreen
  function fillFrame(vid, on) {
    var id = 'tvgimy-fill';
    var st = document.getElementById(id);
    if (on) {
      if (!st) { st = document.createElement('style'); st.id = id; (document.head || document.documentElement).appendChild(st); }
      vid.setAttribute('data-tvgimy-fs', '');
      st.textContent = 'video[data-tvgimy-fs]{position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;z-index:2147483600!important;background:#000!important;object-fit:contain!important;transform:none!important;margin:0!important;max-width:none!important;max-height:none!important}';
    } else if (st) { st.textContent = ''; vid.removeAttribute('data-tvgimy-fs'); }
  }
  // frame without its own video: stretch the biggest child iframe (nested players); with video: stretch the video
  function fillInner(on) {
    var vid = largestVideo();
    if (vid) { fillFrame(vid, on); return; }
    var id = 'tvgimy-fill', st = document.getElementById(id);
    var best = bigFrame(document);
    if (on && best) {
      if (!st) { st = document.createElement('style'); st.id = id; (document.head || document.documentElement).appendChild(st); }
      var old = document.querySelectorAll('iframe[data-tvgimy-fs]');
      for (var o = 0; o < old.length; o++) if (old[o] !== best) old[o].removeAttribute('data-tvgimy-fs');
      best.setAttribute('data-tvgimy-fs', '');
      st.textContent = 'iframe[data-tvgimy-fs]{position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;z-index:2147483600!important;border:0!important;background:#000!important;transform:none!important;margin:0!important;max-width:none!important;max-height:none!important}';
    } else if (!on && st) { st.textContent = ''; var m = document.querySelectorAll('[data-tvgimy-fs]'); for (var j = 0; j < m.length; j++) m[j].removeAttribute('data-tvgimy-fs'); }
  }
  // post to every descendant window (window.frames works across origins), so a frame without the
  // module in the middle of the chain cannot swallow the command; receivers dedupe by id
  function postToFrames(msg) {
    var n = 0;
    (function walk(w, depth) {
      if (depth > 6) return;
      var len = 0; try { len = w.frames.length; } catch (e) { return; }
      for (var i = 0; i < len; i++) {
        var f = null; try { f = w.frames[i]; } catch (e) {}
        if (!f) continue;
        try { f.postMessage(msg, '*'); n++; } catch (e) {}
        walk(f, depth + 1);
      }
    })(window, 0);
    return n;
  }

  // ================================================================ FRAME side (non-top)
  var seenCmd = {};
  function installFrame() {
    try { window.top.postMessage({ __tvgimy: 'askFs' }, '*'); } catch (e) {}
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || d.__tvgimy !== 'cmd') return;
      if (d.id) { if (seenCmd[d.id]) return; seenCmd[d.id] = 1; }
      if (d.cmd === 'fill') { fillInner(d.v); postToFrames(d); return; }
      if (videoCmd(d.cmd, d.v) === false) postToFrames(d); // relay deeper
    });
    // remote keys pressed while focus is inside a frame → forward to top
    window.addEventListener('keydown', function (ev) { forwardKey('keydown', ev); }, true);
    window.addEventListener('keyup', function (ev) { forwardKey('keyup', ev); }, true);
    function forwardKey(type, ev) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      var at = 0; try { at = Date.now() - (performance.now() - ev.timeStamp); } catch (e) {}
      try { window.top.postMessage({ __tvgimy: 'key', type: type, keyCode: ev.keyCode, repeat: ev.repeat, at: at }, '*'); } catch (e) {}
    }
    // tell top when playback starts (auto fullscreen)
    window.addEventListener('playing', function (ev) {
      if (ev.target && ev.target.tagName === 'VIDEO') { log('playing', location.hostname); try { window.top.postMessage({ __tvgimy: 'playing' }, '*'); } catch (e) {} }
    }, true);
    // click at point requested by top cursor
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || (d.__tvgimy !== 'clickAt' && d.__tvgimy !== 'moveAt')) return;
      pointAt(d.__tvgimy === 'clickAt', document.elementFromPoint(d.x, d.y), d.x, d.y);
    });
  }

  // deliver a hover/click at (x,y) of this document; descend into iframes
  function pointAt(click, el, x, y) {
    if (!el) return;
    if (el.tagName === 'IFRAME') {
      var r = el.getBoundingClientRect();
      try { el.contentWindow.postMessage({ __tvgimy: click ? 'clickAt' : 'moveAt', x: x - r.left, y: y - r.top }, '*'); } catch (e) {}
      return;
    }
    if (click) simulateClick(el, x, y); else hover(el, x, y);
  }
  function hover(el, x, y) {
    var opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    try { el.dispatchEvent(new MouseEvent('mouseover', opts)); el.dispatchEvent(new MouseEvent('mousemove', opts)); } catch (e) {}
  }
  function simulateClick(el, x, y) {
    var opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
    hover(el, x, y);
    try {
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
      el.dispatchEvent(new MouseEvent('click', opts));
    } catch (e) { try { el.click(); } catch (x) {} }
  }

  // ================================================================ TOP UI
  var ui = {};
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  var CSS = [
    '#tvgimy-ui{position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;font-family:sans-serif}',
    '#tvgimy-ring{position:fixed;pointer-events:none;border:4px solid #ffcc00;border-radius:8px;box-shadow:0 0 0 3px rgba(0,0,0,.6);transition:left .08s,top .08s,width .08s,height .08s;display:none;z-index:2147483646}',
    '#tvgimy-cursor{position:fixed;left:0;top:0;width:34px;height:34px;margin:-4px 0 0 -4px;pointer-events:none;display:none;will-change:transform;z-index:2147483647}',
    '#tvgimy-cursor svg{width:34px;height:34px;filter:drop-shadow(0 0 3px #000)}',
    '#tvgimy-cursor.click svg{transform:scale(.8)}',
    '#tvgimy-toast{position:fixed;right:40px;top:30px;background:rgba(20,20,20,.88);color:#fff;font-size:26px;padding:12px 22px;border-radius:10px;display:none;max-width:900px}',
    '#tvgimy-menu{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:760px;max-height:900px;overflow:hidden;background:#141414;color:#eee;border:2px solid #444;border-radius:16px;padding:20px 0;display:none;font-size:30px}',
    '#tvgimy-menu h2{margin:0 0 12px;padding:0 32px;font-size:28px;color:#ffcc00;font-weight:normal}',
    '#tvgimy-menu .it{padding:14px 32px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#tvgimy-items{max-height:800px;overflow:hidden}',
    '#tvgimy-chrome{position:fixed;left:0;top:0;width:100%;background:#202124;color:#e8eaed;font:24px/1.2 sans-serif;display:none;z-index:2147483645;box-shadow:0 3px 10px rgba(0,0,0,.7)}',
    '#tvgimy-chrome .tg-row{display:flex;align-items:center;padding:8px 14px;white-space:nowrap;overflow:hidden}',
    '#tvgimy-chrome .tg-row>*{margin-right:8px;flex-shrink:0}',
    '#tvgimy-chrome .tg-tabs{padding-bottom:0}',
    '#tvgimy-chrome .tg-tab{background:#2b2c2f;border-radius:12px 12px 0 0;padding:12px 18px;width:260px;overflow:hidden;text-overflow:ellipsis;color:#bdc1c6;flex-shrink:1}',
    '#tvgimy-chrome .tg-tab.cur{background:#35363a;color:#fff}',
    '#tvgimy-chrome .tg-x{padding:12px 6px;color:#9aa0a6;margin-left:-6px}',
    '#tvgimy-chrome .tg-bar{background:#35363a}',
    '#tvgimy-chrome .tg-btn{width:58px;height:58px;line-height:58px;text-align:center;border-radius:50%;font-size:30px}',
    '#tvgimy-chrome .tg-omni{flex:1 1 auto;flex-shrink:1;min-width:200px;background:#202124;border-radius:29px;padding:14px 26px;overflow:hidden;text-overflow:ellipsis}',
    '#tvgimy-chrome .tg-omni input{width:100%;background:transparent;border:0;color:#fff;font-size:24px;outline:0;padding:0}',
    '#tvgimy-chrome .tg-bm{background:#35363a;border-top:1px solid #4a4d51;padding:6px 14px}',
    '#tvgimy-chrome .tg-chip{padding:8px 16px;border-radius:18px;max-width:300px;overflow:hidden;text-overflow:ellipsis;color:#d0d3d7}',
    '#tvgimy-chrome .tg-chip.tg-cw{max-width:460px;color:#fff;box-shadow:inset 3px 0 0 #e50914}',
    '#tvgimy-chrome .tg-hint{color:#9aa0a6;font-size:20px;margin-left:auto}',
    '#tvgimy-chrome .tg-on{box-shadow:inset 0 0 0 4px #8ab4f8;background:#4a4d51!important;color:#fff}',
    '#tvgimy-menu .it.on{background:#ffcc00;color:#000}',
    '#tvgimy-menu input{width:100%;font-size:28px;padding:8px;box-sizing:border-box}',
    '#tvgimy-diag{white-space:pre-wrap;font-size:20px;line-height:1.35;padding:0 32px;max-height:620px;overflow:hidden;color:#bbb}',
    '#tvgimy-hint{position:fixed;left:40px;bottom:30px;background:rgba(20,20,20,.8);color:#ddd;font-size:22px;padding:10px 18px;border-radius:10px;display:none}',
    '#tvgimy-osd{position:fixed;left:0;right:0;bottom:0;padding:90px 70px 46px;background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.88));color:#fff;font:26px/1.2 sans-serif;display:none;z-index:2147483646}',
    '#tvgimy-osd .tg-o-title{font-size:30px;margin-bottom:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px #000}',
    '#tvgimy-osd .tg-o-prog{position:relative;height:8px;background:rgba(255,255,255,.3);border-radius:4px;margin-bottom:22px}',
    '#tvgimy-osd .tg-o-fill{position:absolute;left:0;top:0;bottom:0;background:#ff3b30;border-radius:4px}',
    '#tvgimy-osd .tg-o-knob{position:absolute;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#ff3b30;display:none}',
    '#tvgimy-osd.tg-row-bar .tg-o-prog{height:12px;box-shadow:0 0 0 3px rgba(255,255,255,.55)}',
    '#tvgimy-osd.tg-row-bar .tg-o-knob{display:block}',
    '#tvgimy-osd .tg-o-row{white-space:nowrap}',
    '#tvgimy-osd .tg-o-time{display:inline-block;min-width:260px;margin-right:24px;font-size:28px;vertical-align:middle}',
    '#tvgimy-osd .tg-o-b{display:inline-block;vertical-align:middle;padding:12px 24px;margin-right:12px;border-radius:12px;background:rgba(255,255,255,.14)}',
    '#tvgimy-osd.tg-row-btn .tg-o-b.on,#tvgimy-osd.tg-row-rate .tg-o-b.on{background:#fff;color:#000}',
    '#tvgimy-osd .tg-o-b.cur{box-shadow:inset 0 0 0 2px #ff3b30}',
    '#tvgimy-osd .tg-o-help{float:right;color:#bbb;font-size:20px;margin-top:14px}',
    'html.tvgimy-fs,html.tvgimy-fs body{overflow:hidden!important}',
    'html.tvgimy-fs [data-tvgimy-fs]{position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;z-index:2147483600!important;background:#000!important;transform:none!important}',
    'html.tvgimy-fs [data-tvgimy-fs] video{width:100%!important;height:100%!important;object-fit:contain!important}'
  ].join('\n');

  function buildUI() {
    if (document.getElementById('tvgimy-ui') || !document.body) return;
    var st = el('style', { id: 'tvgimy-style' }); st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
    var root = el('div', { id: 'tvgimy-ui' });
    ui.ring = el('div', { id: 'tvgimy-ring' });
    ui.cursor = el('div', { id: 'tvgimy-cursor' });
    ui.cursor.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 2l16 9.5-7 1.6-3.8 6.6z" fill="#fff" stroke="#000" stroke-width="1.4"/></svg>';
    ui.toast = el('div', { id: 'tvgimy-toast' });
    ui.menu = el('div', { id: 'tvgimy-menu' });
    ui.hint = el('div', { id: 'tvgimy-hint' });
    ui.osd = el('div', { id: 'tvgimy-osd' });
    ui.osd.innerHTML = '<div class="tg-o-title"></div><div class="tg-o-prog"><div class="tg-o-fill"></div><div class="tg-o-knob"></div></div><div class="tg-o-row"><span class="tg-o-time"></span><span class="tg-o-btns"></span><span class="tg-o-help"></span></div>';
    root.appendChild(ui.ring); root.appendChild(ui.cursor); root.appendChild(ui.toast); root.appendChild(ui.menu); root.appendChild(ui.hint); root.appendChild(ui.osd);
    document.body.appendChild(root);
    root.__tvgimyOk = true;
    showHint('長按 OK 瀏覽器列（分頁／網址／我的最愛）　頻道▲ 游標　頻道▼ 全螢幕', 4000);
  }

  var toastTimer = null;
  function toast(msg, ms) {
    if (!IS_TOP) { try { window.top.postMessage({ __tvgimy: 'toast', msg: msg }, '*'); } catch (e) {} return; }
    if (!ui.toast) return;
    ui.toast.textContent = msg; ui.toast.style.display = 'block';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { ui.toast.style.display = 'none'; }, ms || 1800);
  }
  var hintTimer = null;
  function showHint(msg, ms) {
    if (!ui.hint) return;
    ui.hint.textContent = msg; ui.hint.style.display = 'block';
    clearTimeout(hintTimer); hintTimer = setTimeout(function () { ui.hint.style.display = 'none'; }, ms || 2500);
  }

  // ---------------------------------------------------------------- focus mode (spatial navigation)
  var focusEl = null;
  var FOCUSABLE = 'a[href],button,input,select,textarea,[role="button"],[onclick],[tabindex]:not([tabindex="-1"]),video,iframe,summary,label[for]';
  function visibleRect(e) {
    var r = e.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return null;
    if (r.bottom < -2000 || r.top > window.innerHeight + 4000) return null;
    var cs = window.getComputedStyle(e);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) return null;
    return r;
  }
  function candidates() {
    var list = document.querySelectorAll(FOCUSABLE), out = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.closest('#tvgimy-ui')) continue;
      // skip children of a focusable anchor (use the anchor)
      var p = e.parentElement && e.parentElement.closest ? e.parentElement.closest('a[href]') : null;
      if (p && p !== e) continue;
      var r = visibleRect(e);
      if (r) out.push({ e: e, r: r });
    }
    return out;
  }
  function centerOf(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function moveFocus(dir) {
    var list = candidates();
    if (!list.length) return;
    if (!focusEl || !document.contains(focusEl) || !visibleRect(focusEl)) {
      // pick the first element inside the viewport
      var best = null, bd = 1e12;
      for (var i = 0; i < list.length; i++) {
        var r0 = list[i].r; if (r0.top < 0 || r0.top > window.innerHeight) continue;
        var d0 = r0.top * 4 + r0.left;
        if (d0 < bd) { bd = d0; best = list[i].e; }
      }
      setFocus(best || list[0].e); return;
    }
    var cur = focusEl.getBoundingClientRect(), c = centerOf(cur), bestE = null, bestS = 1e12;
    for (var j = 0; j < list.length; j++) {
      var e = list[j].e; if (e === focusEl) continue;
      var r = list[j].r, k = centerOf(r), dx = k.x - c.x, dy = k.y - c.y, main, cross;
      if (dir === 'L') { if (r.right > cur.left + 4 && k.x >= c.x) continue; main = cur.left - r.right; cross = dy; }
      else if (dir === 'R') { if (r.left < cur.right - 4 && k.x <= c.x) continue; main = r.left - cur.right; cross = dy; }
      else if (dir === 'U') { if (r.bottom > cur.top + 4 && k.y >= c.y) continue; main = cur.top - r.bottom; cross = dx; }
      else { if (r.top < cur.bottom - 4 && k.y <= c.y) continue; main = r.top - cur.bottom; cross = dx; }
      main = Math.max(0, main);
      var overlap = (dir === 'L' || dir === 'R') ? (Math.min(r.bottom, cur.bottom) - Math.max(r.top, cur.top)) : (Math.min(r.right, cur.right) - Math.max(r.left, cur.left));
      var s = main + Math.abs(cross) * (overlap > 0 ? 0.3 : 2.5);
      if (s < bestS) { bestS = s; bestE = e; }
    }
    if (bestE) setFocus(bestE);
    else if (dir === 'U' || dir === 'D') window.scrollBy(0, dir === 'U' ? -window.innerHeight * 0.6 : window.innerHeight * 0.6);
  }
  function setFocus(e) {
    focusEl = e;
    if (!e) { ui.ring.style.display = 'none'; return; }
    var r = e.getBoundingClientRect();
    if (r.top < 80 || r.bottom > window.innerHeight - 80) {
      try { e.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (x) { e.scrollIntoView(); }
    }
    drawRing();
  }
  function drawRing() {
    if (!focusEl || state.mode !== 'focus' || state.fs || state.menu || state.bar) { if (ui.ring) ui.ring.style.display = 'none'; return; }
    var r = focusEl.getBoundingClientRect();
    var s = ui.ring.style;
    s.display = 'block'; s.left = (r.left - 6) + 'px'; s.top = (r.top - 6) + 'px'; s.width = (r.width + 4) + 'px'; s.height = (r.height + 4) + 'px';
  }
  window.addEventListener('scroll', function () { if (ui.ring) drawRing(); }, true);
  window.addEventListener('resize', function () { if (ui.ring) drawRing(); });

  function activate(e, x, y) {
    if (!e) return;
    if (e.tagName === 'IFRAME') {
      var r = e.getBoundingClientRect();
      var fx = (x === undefined ? r.width / 2 : x - r.left), fy = (y === undefined ? r.height / 2 : y - r.top);
      try { e.contentWindow.postMessage({ __tvgimy: 'clickAt', x: fx, y: fy }, '*'); } catch (err) {}
      return;
    }
    if (e.tagName === 'VIDEO') { videoCmd('toggle'); return; }
    if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT') { try { e.focus(); } catch (err) {} return; }
    var rr = e.getBoundingClientRect();
    simulateClick(e, x === undefined ? rr.left + rr.width / 2 : x, y === undefined ? rr.top + rr.height / 2 : y);
  }

  // ---------------------------------------------------------------- cursor mode (smooth, rAF)
  var cur = { x: 960, y: 540, vx: 0, vy: 0, dirs: {}, since: 0, raf: 0, lastKey: 0 };
  function cursorShow(on) {
    ui.cursor.style.display = on ? 'block' : 'none';
    if (on) { cursorPaint(); }
  }
  function cursorPaint() { ui.cursor.style.transform = 'translate3d(' + Math.round(cur.x) + 'px,' + Math.round(cur.y) + 'px,0)'; }
  var curHideT = null;
  function armCursorHide() {
    clearTimeout(curHideT);
    curHideT = setTimeout(function () { if (state.fs && state.mode === 'cursor' && !osd.on && Date.now() - cur.lastKey > 2900) ui.cursor.style.display = 'none'; }, 3000);
  }
  function cursorDir(d, on) {
    if (on) {
      if (ui.cursor.style.display === 'none' && state.mode === 'cursor') cursorShow(true);
      if (!cur.dirs[d]) {
        cur.dirs[d] = Date.now();
        // a quick tap (keyup before the next frame) must still move: nudge 14 px right away
        var n = 6;
        if (d === 'L') cur.x -= n; else if (d === 'R') cur.x += n; else if (d === 'U') cur.y -= n; else cur.y += n;
        cur.x = Math.max(0, Math.min(window.innerWidth - 4, cur.x)); cur.y = Math.max(0, Math.min(window.innerHeight - 4, cur.y));
        cursorPaint();
      }
      cur.lastKey = Date.now();
    }
    else delete cur.dirs[d];
    if (!cur.raf && Object.keys(cur.dirs).length) { cur.lastT = 0; cur.raf = requestAnimationFrame(cursorTick); }
  }
  function cursorTick(t) {
    cur.raf = 0;
    var now = Date.now();
    // safety: if no keydown repeat for 400ms the key was released without keyup
    if (now - cur.lastKey > 650) cur.dirs = {};
    var keys = Object.keys(cur.dirs);
    if (!keys.length) { cursorHover(); armCursorHide(); return; }
    var dt = cur.lastT ? Math.min(50, t - cur.lastT) : 16; cur.lastT = t;
    var held = now - Math.min.apply(null, keys.map(function (k) { return cur.dirs[k]; }));
    // px per second: slow for fine aiming (100 px/s for 0.35 s), then ease up to 1200 px/s by ~2 s
    var f = Math.max(0, Math.min(1, (held - 350) / 1650)), speed = 100 + (1200 - 100) * f * f;
    var step = speed * dt / 1000, vw = window.innerWidth, vh = window.innerHeight;
    if (cur.dirs.L) cur.x -= step;
    if (cur.dirs.R) cur.x += step;
    if (cur.dirs.U) cur.y -= step;
    if (cur.dirs.D) cur.y += step;
    // edge scroll
    if (cur.y < 40 && cur.dirs.U) window.scrollBy(0, -step * 1.5);
    if (cur.y > vh - 40 && cur.dirs.D) window.scrollBy(0, step * 1.5);
    cur.x = Math.max(0, Math.min(vw - 4, cur.x)); cur.y = Math.max(0, Math.min(vh - 4, cur.y));
    cursorPaint();
    cur.raf = requestAnimationFrame(cursorTick);
  }
  function cursorHover() {
    ui.cursor.style.display = 'none';
    var e = document.elementFromPoint(cur.x + 2, cur.y + 2);
    ui.cursor.style.display = 'block';
    pointAt(false, e, cur.x + 2, cur.y + 2);
  }
  function cursorClick() {
    ui.cursor.className = 'click'; setTimeout(function () { ui.cursor.className = ''; }, 120);
    ui.cursor.style.display = 'none';
    var e = document.elementFromPoint(cur.x + 2, cur.y + 2);
    ui.cursor.style.display = 'block';
    if (!e) return;
    var target = e.closest ? (e.closest(FOCUSABLE) || e) : e;
    activate(target, cur.x + 2, cur.y + 2);
  }
  function setMode(m) {
    state.mode = m; store.set('mode', m);
    if (m === 'cursor' && osd.on) hideOsd(); // the bar would swallow the arrows; Return brings it back
    cursorShow(m === 'cursor');
    drawRing();
    toast(m === 'cursor' ? '游標模式（方向鍵移動、OK 點擊）' : '焦點模式（方向鍵跳選項）');
  }

  // ---------------------------------------------------------------- pseudo fullscreen
  var fsEl = null, fillIv = null;
  function findPlayer() {
    var sels = ['#zanpiancms_player', '#player-frame', '.MacPlayer', '#playleft', '.player-box', '.player'];
    var v = largestVideo();
    if (v) {
      // fullscreen the player container that holds the video (keeps site controls) — fallback to the video itself
      for (var i = 0; i < sels.length; i++) { var c = document.querySelector(sels[i]); if (c && c.contains(v)) return c; }
      return v;
    }
    for (var j = 0; j < sels.length; j++) { var c2 = document.querySelector(sels[j]); if (c2 && visibleRect(c2)) return c2; }
    return bigFrame(document, 200 * 120);
  }
  // largest real iframe; skips the site's "loading" placeholder frame (gimyai /static/loader/), which is
  // the biggest thing on a freshly opened episode until the actual player frame shows up
  function bigFrame(root, minArea) {
    var fr = root.querySelectorAll('iframe'), best = null, ba = 0;
    for (var k = 0; k < fr.length; k++) {
      if (/\/static\/loader\//.test(fr[k].src || '')) continue;
      var r = fr[k].getBoundingClientRect(), a = r.width * r.height;
      if (a > ba) { ba = a; best = fr[k]; }
    }
    return ba > (minArea || 1) ? best : null;
  }
  // container in fullscreen: its biggest iframe fills it (re-checked while fullscreen: players load late)
  function markInner() {
    if (!fsEl || fsEl.tagName === 'IFRAME') return;
    var inner = bigFrame(fsEl);
    var old = fsEl.querySelectorAll('iframe[data-tvgimy-fs]');
    for (var i = 0; i < old.length; i++) if (old[i] !== inner) old[i].removeAttribute('data-tvgimy-fs');
    if (inner && !inner.hasAttribute('data-tvgimy-fs')) inner.setAttribute('data-tvgimy-fs', '');
  }
  function setFs(on) {
    if (on === state.fs) return;
    if (on) {
      fsEl = findPlayer();
      if (!fsEl) { toast('找不到播放器'); return; }
      fsEl.setAttribute('data-tvgimy-fs', '');
      markInner(); // inner iframe (if any) fills the container
      document.documentElement.classList.add('tvgimy-fs');
      postToFrames({ __tvgimy: 'cmd', cmd: 'fill', v: true, id: 'f' + Date.now() });
      // frames that load later (slow players, nested iframes) still have to fill: keep re-sending
      clearInterval(fillIv); fillIv = setInterval(function () { if (state.fs) markInner(); if (state.fs) postToFrames({ __tvgimy: 'cmd', cmd: 'fill', v: true, id: 'r' + Date.now() }); else clearInterval(fillIv); }, 2000);
      state.fs = true;
      osd.idx = 1; showOsd('bar');
    } else {
      document.documentElement.classList.remove('tvgimy-fs');
      var marked = document.querySelectorAll('[data-tvgimy-fs]');
      for (var i = 0; i < marked.length; i++) marked[i].removeAttribute('data-tvgimy-fs');
      postToFrames({ __tvgimy: 'cmd', cmd: 'fill', v: false, id: 'f' + Date.now() });
      state.fs = false;
      hideOsd();
      if (focusEl) setFocus(focusEl);
    }
    drawRing();
    log('fullscreen', on ? 'on' : 'off');
  }
  var cmdSeq = 0;
  function video(cmd, v) { if (!videoCmd(cmd, v)) postToFrames({ __tvgimy: 'cmd', cmd: cmd, v: v, id: Date.now() + '-' + (++cmdSeq) }); }

  // ---------------------------------------------------------------- fullscreen control bar (OSD)
  var vs = { t: 0, d: 0, p: true, r: 1, at: 0 };
  var osd = { on: false, row: 'bar', idx: 1, timer: null, seekN: 0, seekAt: 0 };
  var OSD_BTNS = [
    { id: 'rw', label: function () { return '◀◀ 10'; }, run: function () { seekBy(-10); } },
    { id: 'pp', label: function () { return vs.p ? '▶ 播放' : '❚❚ 暫停'; }, run: function () { togglePlay(); } },
    { id: 'ff', label: function () { return '10 ▶▶'; }, run: function () { seekBy(10); } },
    { id: 'rate', label: function () { return '倍速 ' + (vs.r || 1) + 'x'; }, run: function () { osd.row = 'rate'; osd.ri = Math.max(0, RATES.indexOf(store.get('rate', 1))); } },
    { id: 'prev', label: function () { return '|◀ 上一集'; }, run: function () { goEp(-1); } },
    { id: 'next', label: function () { return '下一集 ▶|'; }, run: function () { goEp(1); } },
    { id: 'cur', label: function () { return state.mode === 'cursor' ? '關閉游標' : '游標'; }, run: function () { var m = state.mode === 'cursor' ? 'focus' : 'cursor'; hideOsd(); setMode(m); } },
    { id: 'mark', label: function () { return curT() < (vs.d || 0) / 2 ? '⏭ 片頭到這' : '⏭ 片尾從這'; }, run: function () { markHere(); } },
    { id: 'fav', label: function () { return favIndex(location.href) >= 0 ? '★ 已收藏' : '☆ 收藏'; }, run: function () { toggleFav(); } },
    { id: 'exit', label: function () { return '離開全螢幕'; }, run: function () { setFs(false); } }
  ];
  function fmtT(x) {
    x = Math.max(0, Math.floor(x || 0));
    var h = Math.floor(x / 3600), m = Math.floor(x % 3600 / 60), sec = x % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  // ---- watch history: remember where each play page was left, resume there next time
  // kept per show: the latest 3 episodes of each of the last 40 shows (a binge of one show no longer
  // pushes the other shows out of 繼續觀看)
  var HIST_SHOWS = 40, HIST_PER_SHOW = 3, histSaved = 0, resumed = false;
  function pageUrl() { return location.href.split('#')[0]; }
  // 「兩京十五日線上看2 - Gimy」→「兩京十五日 第2集」、「謊言2026 第02集 線上看」→「謊言2026 第02集」
  function pageTitle() {
    var t = (document.title || '').replace(/\s*[|｜-]\s*Gimy.*$/i, '');
    var m = t.match(/^(.*?)\s*線上看\s*(\d+)?/);
    if (m) t = m[1] + (m[2] ? ' 第' + parseInt(m[2], 10) + '集' : '');
    return t.replace(/\s+/g, ' ').trim();
  }
  // one row per show (Netflix-style): /video/106954-2.html and /play/926119-1-2.html → the show id
  function seriesKey(u) { var m = String(u).match(/^https?:\/\/([^\/]+)\/(?:video|play|vod)\/(\d+)/); return m ? m[1] + ':' + m[2] : u; }
  function histShows() {
    var seen = {};
    return store.get('hist', []).filter(function (h) { var k = seriesKey(h.u); if (seen[k]) return false; seen[k] = 1; return true; })
      .map(function (h) { // saved before 0.3.0 (watched to the end song but not marked): count it now
        if (h.done || !isDone(h.p, h.d, seriesKey(h.u))) return h;
        var m = h.u.match(/^(.*?)(\d+)(\.html?)$/), c = {}, f; for (f in h) c[f] = h[f];
        c.done = true; c.nx = m ? m[1] + (parseInt(m[2], 10) + 1) + m[3] : null; return c;
      });
  }
  function histPrune(a) {
    var del = store.get('histDel', {}), per = {}, shows = 0;
    a.sort(function (x, y) { return y.at - x.at; });
    return a.filter(function (h) {
      var k = seriesKey(h.u);
      if (del[k] && del[k] >= h.at) return false;
      if (!per[k]) { if (shows >= HIST_SHOWS) return false; shows++; per[k] = 0; }
      return ++per[k] <= HIST_PER_SHOW;
    });
  }
  // ---- intro / outro per show (Netflix 「跳過片頭」): {i: intro end (s), is: intro start, o: outro length before the end (s)}
  function skipGet(k) { return store.get('skip', {})[k || seriesKey(pageUrl())] || null; }
  function skipSet(patch, k) {
    var all = store.get('skip', {}); k = k || seriesKey(pageUrl());
    var m = all[k] || {}; for (var f in patch) { if (patch[f] === null) delete m[f]; else m[f] = patch[f]; }
    m.at = Date.now(); all[k] = m; store.set('skip', all);
  }
  // seconds before the end where the episode counts as watched: the show's outro mark, else the credits
  // guess (7 % of the length, 90–240 s: people stop at the end song, the site may cut it short)
  function outroLen(d, k) { var m = skipGet(k); return m && m.o ? m.o : Math.max(90, Math.min(240, d * 0.07)); }
  function isDone(t, d, k) { return d > 0 && t >= d - outroLen(d, k); }
  function histGo(h) { nav(h.done && h.nx ? h.nx : h.u); }
  function histGet(u) { var a = store.get('hist', []); for (var i = 0; i < a.length; i++) if (a[i].u === u) return a[i]; return null; }
  function histSave(force, force2) {
    if (!vs.d || vs.d < 120) return; // ads, previews
    var now = Date.now();
    if (!force && now - histSaved < 5000) return;
    var t = curT(); if (t < 5) return; // never overwrite progress with a fresh 0:00 load
    histSaved = now;
    var u = pageUrl(), old = histGet(u);
    if (old && old.done && !force2 && t < 90 && now - old.at < 180000) return; // the player looped back after the end
    var a = store.get('hist', []).filter(function (x) { return x.u !== u; });
    var done = !!force2 || isDone(t, vs.d) || !!(old && old.done && t >= old.p - 30); // force2: 下一集 pressed = watched
    a.unshift({ u: u, t: pageTitle(), p: Math.floor(t), d: Math.floor(vs.d), at: now, done: done, nx: done ? epLink(1) : null });
    store.set('hist', histPrune(a));
  }
  function maybeResume(s) {
    if (resumed || !s.d || s.d < 120) return;
    resumed = true;
    var h = histGet(pageUrl());
    if (!h || h.done || h.p < 30 || isDone(h.p, s.d) || s.t > h.p - 10) return;
    video('seekTo', h.p);
    vs.t = h.p; vs.at = Date.now(); introDone = true;
    toast('▶ 接續上次進度 ' + fmtT(h.p) + '　（◀ 可快退回頭）', 5000);
    log('resume', h.p + '/' + s.d);
  }
  function histLabel(h) {
    var s2 = h.t || h.u.replace(/^https?:\/\//, ''); if (s2.length > 30) s2 = s2.slice(0, 30) + '…';
    return s2 + '　' + (h.done ? (h.nx ? '看完 → 下一集' : '看完') : fmtT(h.p) + ' / ' + fmtT(h.d) + '（' + Math.round(h.p / h.d * 100) + '%）');
  }
  function histChip(h) { var s2 = h.t || ''; if (s2.length > 14) s2 = s2.slice(0, 14) + '…'; return s2 + ' · ' + (h.done ? '下一集' : fmtT(h.p)); }
  // end of an episode: Netflix-style countdown to the next one (OK = now, 返回 = cancel)
  var nextCd = null, cdDismissed = false;
  function startNextCd() {
    if (nextCd || cdDismissed || !epLink(1)) return;
    var n = 10, box = document.createElement('div');
    box.id = 'tvgimy-next';
    box.style.cssText = 'position:fixed;right:60px;bottom:120px;z-index:2147483647;background:rgba(20,20,20,.92);color:#fff;font:28px/1.5 sans-serif;padding:22px 30px;border-radius:10px;border:2px solid #e50914;box-shadow:0 6px 30px rgba(0,0,0,.6)';
    document.body.appendChild(box);
    nextCd = { box: box };
    (function tick() {
      if (!nextCd) return;
      if (n <= 0) { stopNextCd(); goEp(1); return; }
      box.innerHTML = '<b>下一集</b> ' + n + ' 秒後開始<br><span style="font-size:22px;color:#bbb">OK 立即播放　返回 取消</span>';
      n--; nextCd.t = setTimeout(tick, 1000);
    })();
    log('nextcd', '');
  }
  function stopNextCd() { if (!nextCd) return; clearTimeout(nextCd.t); try { nextCd.box.parentNode.removeChild(nextCd.box); } catch (e) {} nextCd = null; }
  // finished episode opened again (the site's player may restore its own position at the very end):
  // start over, like YouTube; and only count the end after this page really played for a while
  var playMs = 0, lastPlayAt = 0, restartDone = false;
  function onVstat(s) {
    maybeResume(s);
    var now = Date.now();
    if (!s.p && vs && !vs.p && lastPlayAt) playMs += Math.min(2000, now - lastPlayAt);
    lastPlayAt = s.p ? 0 : now;
    vs = s;
    if (!restartDone && s.d > 120 && playMs < 15000) {
      var hd = histGet(pageUrl());
      if (hd && hd.done && isDone(s.t, s.d)) { restartDone = true; video('seekTo', 0); toast('這集已看完，從頭播放', 3000); log('restart', ''); return; }
    }
    histSave(s.p || s.e);
    introCheck(s);
    // players often loop or never fire 'ended' (HLS): treat the last seconds as the end
    // countdown over the last 10 s (or from the show's outro mark), so it reaches 0 together with the
    // site's own auto-next (if any)
    var mk = skipGet(), cdAt = mk && mk.o ? mk.o : 10;
    if (s.d > 120 && playMs >= 15000 && (s.e || (!s.p && s.t >= s.d - cdAt))) startNextCd(); // short = pre-roll ad
    // cancelled: stop just before the end, otherwise the site's own auto-next would still jump
    if (cdDismissed && !s.p && s.d > 120 && s.t >= s.d - 1.2 - 0.6 * (s.r || 1)) video('pause');
    else if (cdDismissed && s.d && s.t < s.d - cdAt - 20) cdDismissed = false; // rewound / looped: the next end counts again
    if (osd.on) paintOsd();
    if (s.p && osd.on) armOsd(); // paused: keep it up
  }
  // intro: auto-skip once per page (or a 「跳過片頭」 pill that takes OK, if auto is off)
  var introDone = false, skipPill = null, skipAt = 0, reskips = 0, keyAt = 0;
  function introCheck(s) {
    var m = skipGet();
    // the site's own player may restore its saved spot a moment after we skipped (gimyai: ~2 s later) and
    // pull playback back into the intro: skip again, unless the viewer pressed a key since (◀ to rewind)
    if (introDone && skipAt && m && m.i && Date.now() - skipAt < 12000 && keyAt < skipAt && reskips < 2 && s.d >= 120 &&
        s.t >= (m.is || 0) && s.t < m.i - 3) { reskips++; log('skipintro-again', Math.round(s.t)); skipIntro(); return; }
    if (!m || !m.i || introDone || s.d < 120) { if (skipPill && (!m || s.t >= (m && m.i || 0))) hidePill(); return; }
    var is = m.is || 0;
    if (s.t < is || s.t >= m.i - 3) { if (skipPill) hidePill(); if (s.t >= m.i - 3 && playMs > 5000) { introDone = true; log('intro-past', Math.round(s.t)); } return; } // watched past it
    if (s.p) return;
    if (store.get('autoskip', true)) { skipIntro(); return; }
    if (!skipPill) {
      skipPill = document.createElement('div'); skipPill.id = 'tvgimy-skip';
      skipPill.style.cssText = 'position:fixed;right:60px;bottom:120px;z-index:2147483647;background:rgba(20,20,20,.9);color:#fff;font:28px/1.4 sans-serif;padding:16px 28px;border-radius:8px;border:2px solid #fff';
      skipPill.textContent = '⏭ 跳過片頭（OK）';
      document.body.appendChild(skipPill);
    }
  }
  function hidePill() { if (skipPill) { try { skipPill.parentNode.removeChild(skipPill); } catch (e) {} skipPill = null; } }
  function skipIntro() {
    var m = skipGet(); if (!m || !m.i) return;
    introDone = true; skipAt = Date.now(); hidePill(); stopNextCd();
    video('seekTo', m.i); vs.t = m.i; vs.at = Date.now();
    toast('⏭ 已跳過片頭 → ' + fmtT(m.i) + '　（◀ 可倒回）', 3500); log('skipintro', m.i);
  }
  // learn the intro from the remote: forward seeks that start in the first 5 minutes and settle by 7 min
  var learn = null;
  function learnSeek(from, to) {
    if (!vs.d || vs.d < 600 || skipGet() && skipGet().i) { learn = null; return; }
    if (!learn) { if (from > 300) return; learn = { from: from }; }
    learn.to = to; clearTimeout(learn.tm);
    learn.tm = setTimeout(function () {
      var L = learn; learn = null;
      if (!L || L.to - L.from < 20 || L.to > 420 || L.to < 30) return;
      skipSet({ i: Math.round(L.to), is: L.from < 30 ? 0 : Math.round(L.from) });
      introDone = true;
      toast('已記住本劇片頭到 ' + fmtT(L.to) + '，下一集起自動跳過（選單可改）', 5000); log('learnintro', L.from + '→' + L.to);
    }, 4000);
  }
  // 下一集 pressed in the credits: remember where this show's outro starts
  function learnOutro() {
    if (!vs.d || vs.d < 600) return;
    var t = curT(), rem = vs.d - t, m = skipGet();
    if (m && m.o) return;
    if (rem >= 30 && rem <= 300 && t > vs.d * 0.8) { skipSet({ o: Math.round(rem) }); log('learnoutro', Math.round(rem)); }
  }
  function markHere() {
    var t = curT(), d = vs.d;
    if (!d) { toast('影片還沒開始'); return; }
    if (t < d / 2) { skipSet({ i: Math.round(t), is: null }); introDone = true; toast('本劇片頭設為到 ' + fmtT(t) + '，之後自動跳過', 4000); }
    else { skipSet({ o: Math.round(d - t) }); toast('本劇片尾設為從剩 ' + fmtT(d - t) + ' 開始（到這裡就倒數下一集）', 4000); }
  }
  function skipDesc(m) {
    if (!m) return '未設定';
    return [m.i ? '片頭 ' + fmtT(m.is || 0) + '–' + fmtT(m.i) : '', m.o ? '片尾 剩 ' + fmtT(m.o) : ''].filter(Boolean).join('　') || '未設定';
  }
  function curT() { return vs.p ? vs.t : vs.t + (Date.now() - vs.at) / 1000 * (vs.r || 1); }
  function paintOsd() {
    if (!ui.osd) return;
    var t = Math.min(curT(), vs.d || 1e9), pct = vs.d ? Math.max(0, Math.min(100, t / vs.d * 100)) : 0;
    ui.osd.className = 'tg-row-' + osd.row;
    ui.osd.querySelector('.tg-o-title').textContent = pageTitle();
    ui.osd.querySelector('.tg-o-fill').style.width = pct + '%';
    ui.osd.querySelector('.tg-o-knob').style.left = pct + '%';
    ui.osd.querySelector('.tg-o-time').textContent = fmtT(t) + ' / ' + (vs.d ? fmtT(vs.d) : '--:--');
    var h = '', i;
    if (osd.row === 'rate') {
      var rc = store.get('rate', 1);
      h = '<span class="tg-o-time" style="min-width:0">倍速</span>';
      for (i = 0; i < RATES.length; i++) h += '<span class="tg-o-b' + (i === osd.ri ? ' on' : '') + (RATES[i] === rc ? ' cur' : '') + '">' + RATES[i] + 'x</span>';
    } else {
      for (i = 0; i < OSD_BTNS.length; i++) h += '<span class="tg-o-b' + (i === osd.idx ? ' on' : '') + '">' + OSD_BTNS[i].label() + '</span>';
    }
    ui.osd.querySelector('.tg-o-btns').innerHTML = h;
    ui.osd.querySelector('.tg-o-help').textContent = osd.row === 'bar' ? '◀ ▶ 快退/快轉　▼ 按鈕　返回 收起　頻道▼ 離開全螢幕'
      : osd.row === 'rate' ? '◀ ▶ 選倍速　OK 確定　返回 取消' : '◀ ▶ 選擇　OK 執行　▲ 進度條　返回 收起';
  }
  var osdTick = null;
  function showOsd(row) {
    if (!ui.osd || !state.fs) return;
    if (row) osd.row = row;
    osd.on = true; state.osd = true;
    ui.osd.style.display = 'block'; ui.hint.style.display = 'none';
    if (state.mode === 'cursor') ui.cursor.style.display = 'none';
    paintOsd(); armOsd();
    if (!osdTick) osdTick = setInterval(function () { if (osd.on) paintOsd(); }, 500);
  }
  function armOsd() {
    clearTimeout(osd.timer);
    osd.timer = setTimeout(function () { if (!vs.p) hideOsd(); else armOsd(); }, osd.row === 'bar' ? 5000 : 8000);
  }
  function hideOsd() {
    osd.on = false; state.osd = false; clearTimeout(osd.timer);
    if (osdTick) { clearInterval(osdTick); osdTick = null; }
    if (ui.osd) ui.osd.style.display = 'none';
    if (state.mode === 'cursor') cursorShow(true);
  }
  function togglePlay() {
    video('toggle');
    vs.t = curT(); vs.at = Date.now(); vs.p = !vs.p; // optimistic, corrected by the next report
    showOsd();
  }
  function seekBy(a, b) { stopNextCd(); return seekBy__(a, b); }
  function seekBy__(sec, repeat) {
    var now = Date.now();
    osd.seekN = (repeat || now - osd.seekAt < 700) ? osd.seekN + 1 : 0; osd.seekAt = now;
    var step = osd.seekN > 12 ? 60 : osd.seekN > 4 ? 30 : 10;
    var dv = sec < 0 ? -step : step;
    video('seek', dv);
    var t0 = curT(), t = t0 + dv; if (dv > 0) learnSeek(t0, t); else learn = null; vs.t = Math.max(0, vs.d ? Math.min(vs.d - 1, t) : t); vs.at = now;
    showOsd(osd.on ? osd.row : 'bar');
  }
  // episode links: same URL with the last number ±1 (…/105741-12.html → …-13.html)
  function epLink(delta) {
    var m = location.pathname.match(/^(.*?)(\d+)(\.html?|\/)?$/);
    if (!m) return null;
    var want = m[1] + (parseInt(m[2], 10) + delta) + (m[3] || '');
    var as = document.querySelectorAll('a[href]');
    for (var i = 0; i < as.length; i++) { try { if (as[i].host === location.host && as[i].pathname === want) return as[i].href; } catch (e) {} }
    return null;
  }
  function goEp(delta) {
    var u = epLink(delta);
    if (!u) { toast(delta > 0 ? '沒有下一集' : '沒有上一集'); return; }
    toast(delta > 0 ? '下一集…' : '上一集…');
    if (delta > 0) { learnOutro(); histSave(true, true); }
    store.set('fsNext', Date.now());
    nav(u);
  }
  // fullscreen keys (focus mode); returns true when handled
  function osdKey(k, repeat) {
    var d = k === KEY.LEFT ? 'L' : k === KEY.RIGHT ? 'R' : k === KEY.UP ? 'U' : k === KEY.DOWN ? 'D' : null;
    if (!d) return false;
    if (!osd.on) {
      if (d === 'L' || d === 'R') seekBy(d === 'L' ? -1 : 1, repeat);
      else if (!repeat) { osd.idx = 1; showOsd('btn'); }
      return true;
    }
    if (osd.row === 'rate') {
      if (d === 'L') osd.ri = Math.max(0, osd.ri - 1);
      else if (d === 'R') osd.ri = Math.min(RATES.length - 1, osd.ri + 1);
      else if (!repeat) osd.row = 'btn';
      showOsd();
      return true;
    }
    if (osd.row === 'bar') {
      if (d === 'L' || d === 'R') seekBy(d === 'L' ? -1 : 1, repeat);
      else if (d === 'D' && !repeat) { osd.idx = 1; showOsd('btn'); }
      else showOsd();
      return true;
    }
    if (d === 'L') osd.idx = Math.max(0, osd.idx - 1);
    else if (d === 'R') osd.idx = Math.min(OSD_BTNS.length - 1, osd.idx + 1);
    else if (d === 'U' && !repeat) { showOsd('bar'); return true; }
    else if (d === 'D' && !repeat) { hideOsd(); return true; }
    showOsd();
    return true;
  }
  function osdEnter() {
    if (osd.on && osd.row === 'rate') { setRate(RATES[osd.ri]); vs.r = RATES[osd.ri]; osd.row = 'btn'; showOsd(); return; }
    if (osd.on && osd.row === 'btn') { var b = OSD_BTNS[osd.idx]; b.run(); if (state.fs && b.id !== 'cur') showOsd(); return; }
    togglePlay();
  }

  // ---------------------------------------------------------------- menu
  var menuItems = [], menuIdx = 0, menuView = 'main';
  function openMenu(view) {
    state.menu = true; menuView = view || 'main'; menuIdx = 0;
    renderMenu(); ui.menu.style.display = 'block'; drawRing();
  }
  function closeMenu() { state.menu = false; ui.menu.style.display = 'none'; drawRing(); }
  function renderMenu() {
    ui.menu.innerHTML = '';
    if (menuView === 'diag') {
      var h = el('h2', {}, '診斷紀錄（返回鍵關閉）'); ui.menu.appendChild(h);
      var d = el('div', { id: 'tvgimy-diag' });
      var lines = store.get('log', []).slice(-28).reverse().map(function (e) { return e.t + '  ' + e.type + '  ' + e.detail; });
      d.textContent = 'tvgimy ' + VERSION + '  ' + location.href + '\n\n' + (lines.join('\n') || '（無）');
      ui.menu.appendChild(d); menuItems = []; return;
    }
    if (menuView === 'url') {
      ui.menu.appendChild(el('h2', {}, '輸入網址後按 OK'));
      var wrap = el('div', { 'class': 'it' });
      var inp = el('input', { type: 'url', id: 'tvgimy-url', value: 'https://' });
      wrap.appendChild(inp); ui.menu.appendChild(wrap);
      menuItems = [{ label: '前往', act: function () { var v = inp.value.trim(); if (!/^https?:\/\//i.test(v)) v = 'https://' + v; if (/^https?:\/\/[^\s]+$/i.test(v)) { pushRecent(v); nav(v); } } }];
      var go = el('div', { 'class': 'it on' }, '前往'); ui.menu.appendChild(go);
      setTimeout(function () { try { inp.focus(); } catch (e) {} }, 50);
      return;
    }
    if (menuView === 'tabs') {
      var tabs = getTabs(), cur = store.get('tab', 0);
      ui.menu.appendChild(el('h2', {}, '分頁（OK 切換　◀ 關閉　返回 上一層）'));
      menuItems = tabs.map(function (t, i) { return { label: (i === cur ? '▶ ' : '　') + short(t), act: function () { switchTab(i); }, del: function () { closeTab(i); } }; });
      menuItems.push({ label: '＋ 新分頁', act: function () { newTab(siteHome()); } });
      paintItems(); return;
    }
    if (menuView === 'fav') {
      var favs = store.get('fav', []);
      ui.menu.appendChild(el('h2', {}, '我的最愛（OK 開啟　◀ 刪除　返回 上一層）'));
      menuItems = favs.map(function (f, i) { return { label: '★ ' + short(f), act: function () { closeMenu(); nav(f.u); }, del: function () { var a = store.get('fav', []); a.splice(i, 1); store.set('fav', a); toast('已從我的最愛移除'); } }; });
      if (!menuItems.length) menuItems.push({ label: '（還沒有，選單裡按「加入我的最愛」）', act: function () { openMenu('main'); } });
      paintItems(); return;
    }
    if (menuView === 'hist') {
      var hs = store.get('hist', []);
      ui.menu.appendChild(el('h2', {}, '繼續觀看（OK 開啟　◀ 刪除　返回 上一層）'));
      hs = histShows();
      menuItems = hs.map(function (h) { return { label: '▶ ' + histLabel(h), act: function () { closeMenu(); histGo(h); }, del: function () { var k = seriesKey(h.u), dl = store.get('histDel', {}); dl[k] = Date.now(); store.set('histDel', dl); store.set('hist', store.get('hist', []).filter(function (x) { return seriesKey(x.u) !== k; })); toast('已從觀看紀錄移除'); } }; });
      if (!menuItems.length) menuItems.push({ label: '（還沒有觀看紀錄）', act: function () { openMenu('main'); } });
      paintItems(); return;
    }
    if (menuView === 'skip') {
      var sm = skipGet();
      ui.menu.appendChild(el('h2', {}, '跳過片頭／片尾（本劇）：' + skipDesc(sm)));
      menuItems = [
        { label: '片頭／片尾：' + (store.get('autoskip', true) ? '自動跳過' : '顯示「跳過片頭」按鈕（OK 跳）'), act: function () { store.set('autoskip', !store.get('autoskip', true)); renderMenu(); } },
        { label: '把目前位置設為' + (curT() < (vs.d || 0) / 2 ? '片頭結束' : '片尾開始'), act: function () { markHere(); renderMenu(); } },
        { label: '清除片頭', act: function () { skipSet({ i: null, is: null }); toast('已清除本劇片頭'); renderMenu(); } },
        { label: '清除片尾', act: function () { skipSet({ o: null }); toast('已清除本劇片尾'); renderMenu(); } }
      ];
      paintItems(); return;
    }
    if (menuView === 'speed') {
      ui.menu.appendChild(el('h2', {}, '播放倍速'));
      var now = store.get('rate', 1);
      menuItems = RATES.map(function (r) { return { label: (r === now ? '● ' : '　') + r + 'x', act: function () { setRate(r); closeMenu(); } }; });
      paintItems(); return;
    }
    ui.menu.appendChild(el('h2', {}, 'tvgimy 選單'));
    menuItems = [];
    var isFav = favIndex(location.href) >= 0;
    menuItems.push({ label: '繼續觀看（' + histShows().length + '）…', act: function () { openMenu('hist'); } });
    menuItems.push({ label: '分頁（' + getTabs().length + '）…', act: function () { openMenu('tabs'); } });
    menuItems.push({ label: '我的最愛（' + store.get('fav', []).length + '）…', act: function () { openMenu('fav'); } });
    menuItems.push({ label: isFav ? '☆ 從我的最愛移除這頁' : '★ 加入我的最愛', act: function () { toggleFav(); renderMenu(); } });
    menuItems.push({ label: '播放倍速：' + store.get('rate', 1) + 'x …', act: function () { openMenu('speed'); } });
    if (onPlayPage()) menuItems.push({ label: '跳過片頭／片尾：' + skipDesc(skipGet()) + ' …', act: function () { openMenu('skip'); } });
    menuItems.push({ label: '＋ 新分頁', act: function () { newTab(siteHome()); } });
    HOME_SITES.forEach(function (s) { menuItems.push({ label: '前往 ' + s.name, act: function () { nav(s.url); } }); });
    store.get('recent', []).slice(0, 3).forEach(function (u) { menuItems.push({ label: '最近：' + u.replace(/^https?:\/\//, '').slice(0, 40), act: function () { nav(u); } }); });
    menuItems.push({ label: '輸入網址…', act: function () { openMenu('url'); } });
    menuItems.push({ label: '上一頁', act: function () { closeMenu(); history.back(); } });
    menuItems.push({ label: '重新整理', act: function () { location.reload(); } });
    menuItems.push({ label: (state.mode === 'cursor' ? '切到焦點模式' : '切到游標模式') + '（頻道▲）', act: function () { closeMenu(); setMode(state.mode === 'cursor' ? 'focus' : 'cursor'); } });
    menuItems.push({ label: '全螢幕（頻道▼）', act: function () { closeMenu(); setFs(true); } });
    menuItems.push({ label: '播放時自動全螢幕：' + (store.get('autofs', false) ? '開' : '關'), act: function () { store.set('autofs', !store.get('autofs', false)); renderMenu(); } });
    menuItems.push({ label: '廣告過濾：' + (state.filter ? '開（按 OK 關閉並重載）' : '關（按 OK 開啟並重載）'), act: function () { state.filter = !state.filter; store.set('filter', state.filter); location.reload(); } });
    menuItems.push({ label: '診斷紀錄', act: function () { openMenu('diag'); } });
    menuItems.push({ label: '關閉選單', act: closeMenu });
    paintItems();
  }
  function paintItems() {
    if (menuIdx >= menuItems.length) menuIdx = Math.max(0, menuItems.length - 1);
    var box = el('div', { id: 'tvgimy-items' });
    menuItems.forEach(function (it, i) { box.appendChild(el('div', { 'class': 'it' + (i === menuIdx ? ' on' : '') }, it.label)); });
    ui.menu.appendChild(box); scrollMenu();
  }
  function scrollMenu() { var on = ui.menu.querySelector('.it.on'); if (on && on.scrollIntoView) { try { on.scrollIntoView({ block: 'nearest' }); } catch (e) {} } }
  function short(t) { var s = (t.t || '').trim() || t.u.replace(/^https?:\/\//, ''); return s.length > 34 ? s.slice(0, 34) + '…' : s; }
  // ---- favorites
  function favIndex(u) { var a = store.get('fav', []); for (var i = 0; i < a.length; i++) if (a[i].u === u) return i; return -1; }
  function toggleFav() {
    var a = store.get('fav', []), i = favIndex(location.href);
    if (i >= 0) { a.splice(i, 1); toast('已從我的最愛移除'); }
    else { a.unshift({ u: location.href, t: document.title }); toast('已加入我的最愛'); }
    store.set('fav', a.slice(0, 50));
  }
  // ---- tabs (one page alive at a time: switching re-opens the saved URL)
  function getTabs() { var t = store.get('tabs', []); if (!t.length) { t = [{ u: location.href, t: document.title }]; store.set('tabs', t); store.set('tab', 0); } return t; }
  function syncTab() { var t = getTabs(), i = Math.min(store.get('tab', 0), t.length - 1); t[i] = { u: location.href, t: document.title }; store.set('tabs', t); store.set('tab', i); }
  function switchTab(i) { syncTab(); var t = getTabs(); if (!t[i]) return; store.set('tab', i); closeMenu(); if (t[i].u !== location.href) nav(t[i].u); }
  function siteHome() { for (var i = 0; i < HOME_SITES.length; i++) if (HOME_SITES[i].url.indexOf(location.host) >= 0) return HOME_SITES[i].url; return HOME_SITES[0].url; }
  function newTab(u) { syncTab(); var t = getTabs(); if (t.length >= 12) { toast('分頁最多 12 個'); return; } t.push({ u: u, t: '' }); store.set('tabs', t); store.set('tab', t.length - 1); closeMenu(); nav(u); }
  function closeTab(i) {
    var t = getTabs(), cur = store.get('tab', 0);
    if (t.length <= 1) { toast('只剩一個分頁'); return; }
    t.splice(i, 1); store.set('tabs', t);
    if (i === cur) { var n = Math.min(i, t.length - 1); store.set('tab', n); closeMenu(); nav(t[n].u); return; }
    if (i < cur) store.set('tab', cur - 1);
    toast('已關閉分頁');
  }
  // ---- playback speed
  var RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];
  function setRate(r) { store.set('rate', r); video('rate', r); toast('倍速 ' + r + 'x'); }
  function reapplyRate() { var r = store.get('rate', 1); if (r !== 1) video('rate', r); }
  function menuKey(k) {
    if (menuView === 'url') {
      if (k === KEY.ENTER) { menuItems[0].act(); return true; }
      if (k === KEY.RETURN || k === KEY.ESC) { openMenu('main'); return true; }
      return false; // let typing through
    }
    if (k === KEY.UP) menuIdx = (menuIdx + menuItems.length - 1) % Math.max(1, menuItems.length);
    else if (k === KEY.DOWN) menuIdx = (menuIdx + 1) % Math.max(1, menuItems.length);
    else if (k === KEY.ENTER) { if (menuItems[menuIdx]) menuItems[menuIdx].act(); return true; }
    else if (k === KEY.LEFT) { var it = menuItems[menuIdx]; if (it && it.del) { it.del(); if (state.menu) renderMenu(); } return true; }
    else if (k === KEY.RETURN || k === KEY.ESC || k === KEY.BACKSPACE) { if (menuView !== 'main') openMenu('main'); else closeMenu(); return true; }
    else return true;
    var its = ui.menu.querySelectorAll('.it');
    for (var i = 0; i < its.length; i++) its[i].className = 'it' + (i === menuIdx ? ' on' : '');
    scrollMenu();
    return true;
  }
  // ---- cross-site navigation: localStorage is per site, so carry shared state in the URL hash
  var SHARED = ['tabs', 'tab', 'fav', 'rate', 'autofs', 'recent', 'filter', 'mode', 'fsNext', 'hist', 'histDel', 'skip', 'autoskip'];
  // per-site stores drift apart (TizenBrew opens one site, the other is reached later): merge these
  // instead of overwriting, so shows watched on either site all stay in 繼續觀看
  var MERGE = {
    hist: function (mine, inc) { var by = {}; (mine || []).concat(inc || []).forEach(function (h) { if (h && h.u && (!by[h.u] || by[h.u].at < h.at)) by[h.u] = h; }); return histPrune(Object.keys(by).map(function (u) { return by[u]; })); },
    histDel: function (mine, inc) { var o = {}, k; mine = mine || {}; inc = inc || {}; for (k in mine) o[k] = mine[k]; for (k in inc) o[k] = Math.max(o[k] || 0, inc[k]); return o; },
    skip: function (mine, inc) { var o = {}, k; mine = mine || {}; inc = inc || {}; for (k in mine) o[k] = mine[k]; for (k in inc) if (!o[k] || (inc[k].at || 0) > (o[k].at || 0)) o[k] = inc[k]; return o; }
  };
  function nav(u) {
    try {
      var a = document.createElement('a'); a.href = u;
      if (a.origin !== location.origin) {
        var pl = { h: a.hash };
        SHARED.forEach(function (k) { pl[k] = store.get(k, null); });
        a.hash = 'tvgimy=' + encodeURIComponent(JSON.stringify(pl));
        u = a.href;
      }
    } catch (e) {}
    location.href = u;
  }
  function pushRecent(u) { var r = store.get('recent', []).filter(function (x) { return x !== u; }); r.unshift(u); store.set('recent', r.slice(0, 8)); }

  // ---------------------------------------------------------------- Chrome-like browser bar
  // row 0: tabs (+ close ×, ＋)   row 1: ← → ⟳ ⌂ [address] ☆ ⋮   row 2: bookmarks (我的最愛)
  var bar = { rows: [], r: 1, c: 4, editing: false };
  function openBar() {
    if (!ui.chrome) { ui.chrome = el('div', { id: 'tvgimy-chrome' }); document.getElementById('tvgimy-ui').appendChild(ui.chrome); }
    syncTab(); state.bar = true; bar.editing = false; bar.r = 1; bar.c = 4;
    renderBar(); ui.chrome.style.display = 'block'; drawRing();
  }
  function closeBar() { state.bar = false; bar.editing = false; if (ui.chrome) ui.chrome.style.display = 'none'; try { window.focus(); } catch (e) {} drawRing(); }
  function cell(row, cls, text, act, title) { var d = el('div', { 'class': cls }, text); if (title) d.title = title; row.el.appendChild(d); row.cells.push({ el: d, act: act }); return d; }
  function renderBar() {
    var c = ui.chrome; c.innerHTML = ''; bar.rows = [];
    // tabs
    var tabs = getTabs(), cur = store.get('tab', 0);
    var r0 = { el: el('div', { 'class': 'tg-row tg-tabs' }), cells: [] };
    tabs.forEach(function (t, i) {
      cell(r0, 'tg-tab' + (i === cur ? ' cur' : ''), (i === cur ? (document.title || short(t)) : short(t)), function () { if (i === cur) closeBar(); else switchTab(i); });
      cell(r0, 'tg-x', '×', function () { closeTab(i); if (state.bar) { renderBar(); } });
    });
    cell(r0, 'tg-btn', '＋', function () { newTab(siteHome()); });
    // toolbar
    var r1 = { el: el('div', { 'class': 'tg-row tg-bar' }), cells: [] };
    cell(r1, 'tg-btn', '←', function () { closeBar(); history.back(); });
    cell(r1, 'tg-btn', '→', function () { closeBar(); history.forward(); });
    cell(r1, 'tg-btn', '⟳', function () { location.reload(); });
    cell(r1, 'tg-btn', '⌂', function () { closeBar(); nav(siteHome()); });
    var omni = cell(r1, 'tg-omni', location.href.replace(/^https:\/\//, ''), function () { editOmni(); });
    bar.omni = omni;
    var fav = favIndex(location.href) >= 0;
    cell(r1, 'tg-btn', fav ? '★' : '☆', function () { toggleFav(); renderBar(); });
    cell(r1, 'tg-btn', '⋮', function () { closeBar(); openMenu('main'); });
    // bookmarks bar
    var r2 = { el: el('div', { 'class': 'tg-row tg-bm' }), cells: [] };
    HOME_SITES.forEach(function (s2) { cell(r2, 'tg-chip', '◆ ' + s2.name, function () { closeBar(); nav(s2.url); }); });
    histShows().filter(function (h) { return !h.done || h.nx; }).slice(0, 6).forEach(function (h) { cell(r2, 'tg-chip tg-cw', '▶ ' + histChip(h), function () { closeBar(); histGo(h); }); });
    store.get('fav', []).slice(0, 12).forEach(function (f) { cell(r2, 'tg-chip', '★ ' + short(f), function () { closeBar(); nav(f.u); }); });
    r2.el.appendChild(el('div', { 'class': 'tg-hint' }, '返回 關閉　長按 OK 也能叫出'));
    [r0, r1, r2].forEach(function (r) { c.appendChild(r.el); bar.rows.push(r); });
    bar.r = Math.min(bar.r, bar.rows.length - 1);
    bar.c = Math.min(bar.c, bar.rows[bar.r].cells.length - 1);
    paintBar();
  }
  function paintBar() {
    bar.rows.forEach(function (r, ri) { r.cells.forEach(function (x, ci) { x.el.classList[(ri === bar.r && ci === bar.c) ? 'add' : 'remove']('tg-on'); }); });
    var on = bar.rows[bar.r] && bar.rows[bar.r].cells[bar.c];
    if (on && on.el.scrollIntoView) { try { on.el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {} }
  }
  function editOmni() {
    bar.editing = true;
    var inp = el('input', { type: 'url', id: 'tvgimy-omni' }); inp.value = location.href;
    bar.omni.innerHTML = ''; bar.omni.appendChild(inp);
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 30);
  }
  function goOmni() {
    var inp = document.getElementById('tvgimy-omni'); if (!inp) return;
    var v = inp.value.trim(); if (!v) return;
    if (!/^https?:\/\//i.test(v)) v = /\s/.test(v) || v.indexOf('.') < 0 ? 'https://www.google.com/search?q=' + encodeURIComponent(v) : 'https://' + v;
    pushRecent(v); closeBar(); nav(v);
  }
  function barKey(k) {
    if (bar.editing) {
      if (k === KEY.ENTER || k === KEY.IME_DONE) { goOmni(); return true; }
      if (k === KEY.RETURN || k === KEY.ESC || k === KEY.IME_CANCEL) { bar.editing = false; renderBar(); return true; }
      return false; // typing
    }
    var rows = bar.rows;
    if (k === KEY.LEFT) bar.c = Math.max(0, bar.c - 1);
    else if (k === KEY.RIGHT) bar.c = Math.min(rows[bar.r].cells.length - 1, bar.c + 1);
    else if (k === KEY.UP || k === KEY.DOWN) {
      var nr = bar.r + (k === KEY.UP ? -1 : 1);
      if (nr < 0 || nr >= rows.length) return true;
      var from = rows[bar.r].cells[bar.c].el.getBoundingClientRect(), cx = from.left + from.width / 2, best = 0, bd = 1e9;
      rows[nr].cells.forEach(function (x, i) { var q = x.el.getBoundingClientRect(), dd = Math.abs(q.left + q.width / 2 - cx); if (dd < bd) { bd = dd; best = i; } });
      bar.r = nr; bar.c = best;
    }
    else if (k === KEY.ENTER) { var x = rows[bar.r].cells[bar.c]; if (x) x.act(); return true; }
    else if (k === KEY.RETURN || k === KEY.ESC || k === KEY.BACKSPACE) { closeBar(); return true; }
    else return true;
    paintBar(); return true;
  }

  // ---------------------------------------------------------------- key handling (top)
  var enterDown = 0, enterDownTs = 0, enterLong = false, enterTimer = null;
  function isTyping() { var a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) && !(a.closest && a.closest('#tvgimy-ui') && menuView !== 'url'); }

  var keyTrace = [];
  // wall-clock time the key event really happened (works for forwarded frame events too)
  function evAt(ev) {
    if (!ev) return 0;
    if (ev.at) return ev.at;
    try { if (ev.timeStamp && window.performance) return Date.now() - (performance.now() - ev.timeStamp); } catch (e) {}
    return 0;
  }
  function onKey(type, k, repeat, ev) {
    keyTrace.push(type.charAt(3) + k + (repeat ? 'r' : '') + (ev ? '' : 'f')); if (keyTrace.length > 30) keyTrace.shift();
    if (type === 'keydown') keyAt = Date.now();
    var handled = true;
    if (type === 'keyup') {
      if (k === KEY.LEFT) cursorDir('L', false); else if (k === KEY.RIGHT) cursorDir('R', false);
      else if (k === KEY.UP) cursorDir('U', false); else if (k === KEY.DOWN) cursorDir('D', false);
      if (k === KEY.ENTER && enterDown) {
        clearTimeout(enterTimer); enterDown = 0;
        // main thread may have been busy: judge by the events' own timestamps too
        var upAt = evAt(ev), held = (enterDownTs && upAt) ? upAt - enterDownTs : 0;
        if (!enterLong && !state.menu && !state.bar) { if (held >= LONG_PRESS_MS) openBar(); else shortEnter(); }
        enterLong = false;
        return true;
      }
      return state.mode === 'cursor' && k >= 37 && k <= 40;
    }
    // keydown
    if (nextCd && (k === KEY.ENTER || k === KEY.RETURN || k === KEY.ESC)) {
      stopNextCd();
      if (k === KEY.ENTER) goEp(1); else { cdDismissed = true; video('pause'); toast('已取消自動下一集（已暫停）', 2500); }
      return true;
    }
    if (skipPill && k === KEY.ENTER && !repeat) { skipIntro(); return true; }
    // OK still held from the long press that opened the bar/menu: swallow repeats
    if ((state.bar || state.menu) && k === KEY.ENTER && (repeat || enterDown)) return true;
    if (state.bar) return barKey(k);
    if (state.menu) return menuKey(k);
    if (isTyping()) {
      if (k === KEY.RETURN || k === KEY.ESC) { document.activeElement.blur(); return true; }
      return false;
    }
    switch (k) {
      case KEY.ENTER:
        if (repeat || enterDown) return true;
        enterDown = Date.now(); enterDownTs = evAt(ev); enterLong = false;
        enterTimer = setTimeout(function () { enterLong = true; openBar(); }, LONG_PRESS_MS);
        return true;
      case KEY.CHUP: case KEY.GREEN: case KEY.F2: case KEY.PAGEUP:
        if (!repeat) setMode(state.mode === 'cursor' ? 'focus' : 'cursor'); return true;
      case KEY.CHDOWN: case KEY.YELLOW: case KEY.F3: case KEY.PAGEDOWN:
        if (!repeat) setFs(!state.fs); return true;
      case KEY.RED: case KEY.F1: if (!repeat) openBar(); return true;
      case KEY.BLUE: case KEY.F4: if (!repeat) openMenu('diag'); return true;
      case KEY.PLAYPAUSE: if (state.fs) togglePlay(); else video('toggle'); return true;
      case KEY.PLAY: video('play'); vs.p = false; vs.at = Date.now(); showOsd(); return true;
      case KEY.PAUSE: video('pause'); vs.t = curT(); vs.p = true; showOsd(); return true;
      case KEY.FF: if (state.fs) seekBy(1, repeat); else { video('seek', 30); toast('快轉 30 秒'); } return true;
      case KEY.RW: if (state.fs) seekBy(-1, repeat); else { video('seek', -10); toast('倒退 10 秒'); } return true;
      case KEY.RETURN: case KEY.ESC:
        if (repeat) return true;
        if (state.fs) {
          if (!osd.on) { osd.idx = 1; showOsd('btn'); }
          else if (osd.row === 'rate') { osd.row = 'btn'; showOsd(); }
          else hideOsd();
          return true;
        }
        if (onPlayPage() && Date.now() - backArm > 2500) { backArm = Date.now(); toast('再按一次返回 回上一頁'); return true; }
        backArm = 0;
        goBackOrExit();
        return true;
    }
    if (k >= 37 && k <= 40) {
      var d = k === KEY.LEFT ? 'L' : k === KEY.RIGHT ? 'R' : k === KEY.UP ? 'U' : 'D';
      if (state.fs && (state.mode !== 'cursor' || osd.on)) return osdKey(k, repeat);
      if (state.mode === 'cursor') { cursorDir(d, true); return true; }
      moveFocus(d); return true;
    }
    handled = false;
    return handled;
  }
  var backArm = 0;
  // Return on the first page closes the app. history.length never shrinks, so try going back and see
  // whether this page starts to leave; if not, there is nothing behind it.
  function goBackOrExit() {
    var leaving = false, u = location.href;
    function mark() { leaving = true; }
    ['beforeunload', 'pagehide', 'popstate', 'hashchange'].forEach(function (n) { window.addEventListener(n, mark, { once: true }); });
    if (history.length > 1) history.back();
    setTimeout(function () { if (!leaving && location.href === u) appExit(); }, history.length > 1 ? 800 : 0);
  }
  function appExit() {
    log('exit', location.href);
    try { if (window.tizen && tizen.application) { tizen.application.getCurrentApplication().exit(); return; } } catch (e) {}
    try { console.info('__tvgimy_exit__'); } catch (e) {} // 劇迷 TV: its service closes the app
  }
  function onPlayPage() { return vs.d > 0 || /\/(video|play)\//.test(location.pathname); }
  function shortEnter() {
    if (state.mode === 'cursor' && !(state.fs && osd.on)) { cursorClick(); return; }
    if (state.fs) { osdEnter(); return; }
    if (!focusEl) { moveFocus('D'); return; }
    activate(focusEl);
  }

  function installTop() {
    window.addEventListener('keydown', function (ev) {
      if (onKey('keydown', ev.keyCode, ev.repeat, ev)) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    }, true);
    window.addEventListener('keyup', function (ev) {
      if (onKey('keyup', ev.keyCode, false, ev)) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    }, true);
    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || !d.__tvgimy) return;
      if (d.__tvgimy === 'key') { window.focus(); onKey(d.type, d.keyCode, d.repeat, d.at ? { at: d.at } : null); }
      else if (d.__tvgimy === 'toast') toast(d.msg);
      else if (d.__tvgimy === 'log') { var all = store.get('log', []); all.push(d.e); store.set('log', all.slice(-60)); }
      else if (d.__tvgimy === 'vstat') onVstat(d.s);
      else if (d.__tvgimy === 'askFs') { if (state.fs) postToFrames({ __tvgimy: 'cmd', cmd: 'fill', v: true, id: 'a' + Date.now() }); }
      else if (d.__tvgimy === 'playing') { log('playing-recv', ''); reapplyRate(); autoFs(); }
      else if (d.__tvgimy === 'wantFs') { if (!state.fs) setFs(true); }
      else if (d.__tvgimy === 'exitFs') { if (state.fs) setFs(false); }
    });
    window.addEventListener('playing', function (ev) { if (ev.target && ev.target.tagName === 'VIDEO') { reapplyRate(); autoFs(); } }, true);
    window.addEventListener('load', function () { try { syncTab(); } catch (e) {} });
    window.addEventListener('beforeunload', function () { if (state.fs) store.set('fsNext', Date.now()); histSave(true); });
    function ready() {
      buildUI();
      // keep focus in top document so remote keys reach us
      setInterval(function () {
        if (state.menu || (state.bar && bar.editing)) return;
        var a = document.activeElement;
        try {
          if (a && a.tagName === 'IFRAME') { a.blur(); window.focus(); }
          else if (!document.hasFocus()) { window.focus(); if (document.body) { document.body.tabIndex = -1; document.body.focus(); } }
        } catch (e) {}
      }, 500);
      pushRecent(location.href.split('#')[0]);
      syncTab();
      if (store.get('mode', 'focus') === 'cursor') { state.mode = 'cursor'; cursorShow(true); drawRing(); }
      if (Date.now() - store.get('fsNext', 0) < 120000) { store.set('fsNext', 0); restoreFs(); }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
  }
  var autoFsDone = false;
  function autoFs() { if (!store.get('autofs', false) || autoFsDone || state.fs) return; autoFsDone = true; setTimeout(function () { setFs(true); }, 300); }
  // previous page was in fullscreen (下一集/上一集, or the site's own auto-next): go fullscreen as soon
  // as a player shows up, then keep nudging it to play (gimyai does not autoplay)
  function restoreFs() {
    var n = 0, plays = 0;
    var iv = setInterval(function () {
      n++;
      if (!state.fs) { var pl = findPlayer(); if (pl && visibleRect(pl)) setFs(true); }
      if (state.fs && n % 5 === 0 && (vs.p || !vs.d) && plays < 8) { plays++; video('play'); }
      if (n > 100 || (state.fs && vs.d && !vs.p)) clearInterval(iv);
    }, 300);
  }

  // Same-origin child frames that missed injection (e.g. TizenBrew's loader skipped them because the
  // frame's initial about:blank window was reused): run the cached module inside them ourselves.
  function adoptChildFrames() {
    function code() { try { return localStorage.getItem('tvgimy.code'); } catch (e) { return null; } }
    function scan() {
      var fr = document.getElementsByTagName('iframe');
      for (var i = 0; i < fr.length; i++) {
        var w = null; try { w = fr[i].contentWindow; } catch (e) {}
        if (!w) continue;
        try {
          if (w.__tvgimy || !/^https?:$/.test(w.location.protocol) || !w.document || !w.document.documentElement) continue;
          var c = code(); if (!c) return;
          w.eval(c);
          log('adopted-frame', w.location.host + w.location.pathname);
        } catch (e) { /* cross-origin: that frame's own injection handles it */ }
      }
    }
    setInterval(scan, 1500);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  }

  // ---------------------------------------------------------------- boot
  window.__tvgimy = { version: VERSION, state: state, setMode: setMode, setFs: setFs, moveFocus: moveFocus, getFocus: function () { return focusEl; }, cursor: cur, onKey: onKey, menuLabels: function () { return menuItems.map(function (m) { return m.label; }); }, menuView: function () { return menuView; }, bar: bar, openBar: openBar, keyDbg: function () { return { enterDown: enterDown, enterLong: enterLong, keys: keyTrace.slice() }; }, log: function () { return state.events.slice(); }, isTop: IS_TOP, osd: osd, vs: function () { return vs; }, epLink: epLink, nextCd: function () { return !!nextCd; }, hist: function () { return store.get('hist', []); }, histSave: histSave, skip: function () { return skipGet(); }, skipSet: skipSet, introDone: function () { return introDone; }, goEp: goEp, goBackOrExit: goBackOrExit, _x: { histPrune: histPrune, histShows: histShows, merge: MERGE, isDone: isDone } };
  if (IS_TOP) {
    try {
      var hm = location.hash.match(/^#tvgimy=(.*)$/);
      if (hm) {
        var pl = JSON.parse(decodeURIComponent(hm[1]));
        SHARED.forEach(function (k) { if (pl[k] === null || pl[k] === undefined) return; if (k === 'hist') return; store.set(k, MERGE[k] ? MERGE[k](store.get(k, null), pl[k]) : pl[k]); });
        if (pl.hist) store.set('hist', MERGE.hist(store.get('hist', []), pl.hist)); // after histDel
        state.filter = store.get('filter', true);
        history.replaceState(history.state, '', location.pathname + location.search + (pl.h || ''));
      }
    } catch (e) { log('import-error', e.message); }
  }
  // The TV's Chromium 69 drops the CSS `inset` shorthand (Chromium 87+). Players built with
  // `position:absolute; inset:0` (v.attzy.com/pe since 2026-11) then collapse to 0×0: the video plays
  // in an invisible frame. Re-declare every `inset` from the page's own CSS text as top/right/bottom/left.
  function insetCompat() {
    try { if (window.CSS && CSS.supports && CSS.supports('inset', '0')) return; } catch (e) {}
    var done = [], n = 0;
    function conv(text) {
      var out = '';
      text.replace(/([^{}]+)\{([^{}]*)\}/g, function (m, sel, body) {
        var mm = /(?:^|;|\s)inset\s*:\s*([^;!]+)(!important)?/i.exec(body);
        if (!mm || /^\s*@/.test(sel)) return m;
        var v = mm[1].trim().split(/\s+/), imp = mm[2] ? ' !important' : '';
        var t = v[0], r = v[1] || t, b = v[2] || t, l = v[3] || r;
        out += sel + '{top:' + t + imp + ';right:' + r + imp + ';bottom:' + b + imp + ';left:' + l + imp + '}\n';
        return m;
      });
      return out;
    }
    function add(css, from) {
      if (!css) return;
      var st = document.createElement('style'); st.setAttribute('data-tvgimy', 'inset'); st.textContent = css;
      (document.head || document.documentElement).appendChild(st); n++;
      log('inset-compat', location.hostname + ' ' + from);
    }
    function scan() {
      [].forEach.call(document.querySelectorAll('style:not([data-tvgimy]),link[rel~="stylesheet"]'), function (el) {
        if (done.indexOf(el) >= 0) return; done.push(el);
        if (el.tagName === 'STYLE') { if (/inset\s*:/i.test(el.textContent)) add(conv(el.textContent), 'style'); return; }
        try {
          var u = new URL(el.href, location.href); if (u.origin !== location.origin) return;
          var x = new XMLHttpRequest(); x.open('GET', u.href, true);
          x.onload = function () { if (/inset\s*:/i.test(x.responseText)) add(conv(x.responseText), u.pathname); }; x.send();
        } catch (e) {}
      });
    }
    scan();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
    var pend = 0;
    try {
      var mo = new MutationObserver(function () { if (!pend && n < 20) pend = setTimeout(function () { pend = 0; scan(); }, 250); });
      mo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () { mo.disconnect(); scan(); }, 30000); // players build their DOM right away
    } catch (e) {}
  }
  insetCompat();
  installGuard();
  adoptChildFrames();
  installVideoReport();
  if (IS_TOP) installTop(); else installFrame();
  log('loaded', VERSION + ' ' + location.hostname + (IS_TOP ? ' top' : ' frame'));
})();
