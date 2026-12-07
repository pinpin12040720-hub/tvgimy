// 劇迷 TV background service (Tizen web service, Node 16, no dependencies).
// Same idea as TizenBrew, but standalone: relaunch our own app in debug mode through the TV's sdbd
// (developer mode, host IP 127.0.0.1), attach to its DevTools port and run the tvgimy loader in every
// http(s) frame, then open the site. index.html asks for this through http://127.0.0.1:8125.
'use strict';
var http = require('http'), https = require('https'), net = require('net'), crypto = require('crypto'), urlm = require('url'), fs = require('fs');
var APP = 'TvGimyLnch.GimyTV', PKG = 'TvGimyLnch', PORT = 8125, START = 'https://gimytv.biz/';
var LOADER = '%LOADER%', VERSION = '%VERSION%';
// this app's webview denies storage to third-party frames; players that read localStorage (gimyai's
// DPlayer on v.attzy.com) die without it, so give them an in-memory stand-in before their scripts run
var STORAGE_SHIM = "(function(){['localStorage','sessionStorage'].forEach(function(n){try{window[n].length;return}catch(e){}var m={},S={getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null}};Object.defineProperty(S,'length',{get:function(){return Object.keys(m).length}});try{Object.defineProperty(window,n,{configurable:true,get:function(){return S}})}catch(e){}})})()";
// Tizen's wrt-service is Node 4.4: no Buffer.from/alloc, no BigInt
function bfrom(x) { return new Buffer(x); }
function balloc(n) { var b = new Buffer(n); b.fill(0); return b; }
var st = { connecting: false, attached: false, since: 0, port: 0, log: [], started: Date.now() };
// the log also goes to a file, so the reason of a service death can be read after its restart (/prevlog)
var LOGDIRS = ['/home/owner/share/tmp/sdk_tools', '/home/owner/share', '/tmp'], LOGF = null, PREV = '';
LOGDIRS.some(function (d) {
  var f = d + '/tvgimy-svc.log';
  try { PREV = fs.readFileSync(f, 'utf8'); } catch (e) {}
  try { fs.writeFileSync(f, ''); LOGF = f; return true; } catch (e) { return false; }
});
function log(m) {
  var l = new Date().toISOString().slice(11, 23) + ' ' + m;
  st.log.push(l); if (st.log.length > 120) st.log.shift();
  if (LOGF) try { fs.appendFileSync(LOGF, l + '\n'); } catch (e) {}
}
setInterval(function () { if (LOGF) try { fs.writeFileSync(LOGF + '.beat', new Date().toISOString()); } catch (e) {} }, 1000);
var PREVBEAT = ''; try { PREVBEAT = fs.readFileSync((LOGF || '/tmp/x') + '.beat', 'utf8'); } catch (e) {}

function get(url, cb) { // JSON over http, cb(err, obj)
  http.get(url, function (r) { var b = ''; r.on('data', function (c) { b += c; }); r.on('end', function () { try { cb(null, JSON.parse(b)); } catch (e) { cb(e); } }); }).on('error', cb).setTimeout(4000, function () { this.destroy(new Error('timeout')); });
}
function canDebug(cb, n) {
  n = n || 0;
  get('http://127.0.0.1:8001/api/v2/', function (e, j) {
    if (e || !j || !j.device) { // the TV's own API sometimes misses a request right after an app switch
      if (n < 4) return setTimeout(function () { canDebug(cb, n + 1); }, 800);
      log('TV API ' + (e && e.message)); return cb(false, null);
    }
    var d = j.device; cb((d.developerIP === '127.0.0.1' || d.developerIP === '1.0.0.127') && d.developerMode === '1', d.ip);
  });
}

// ---- sdb (adb protocol) shell
function pkt(cmd, a0, a1, data) {
  var c = bfrom(cmd).readUInt32LE(0), d = data ? bfrom(data + '\0') : balloc(0), sum = 0, i;
  for (i = 0; i < d.length; i++) sum = (sum + d[i]) >>> 0;
  var b = balloc(24 + d.length);
  b.writeUInt32LE(c, 0); b.writeUInt32LE(a0, 4); b.writeUInt32LE(a1, 8); b.writeUInt32LE(d.length, 12); b.writeUInt32LE(sum, 16); b.writeUInt32LE((0xFFFFFFFF - c) >>> 0, 20);
  d.copy(b, 24); return b;
}
function shell(cmd, onText, done, ms) {
  var s = net.connect(26101, '127.0.0.1'), buf = balloc(0), text = '', fin = false;
  function end(why) { if (fin) return; fin = true; try { s.end(); } catch (e) {} done(text, why); }
  s.on('connect', function () { log('sdb connected'); s.write(pkt('CNXN', 0x01000000, 4096, 'host::')); });
  s.on('data', function (chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 24) {
      var len = buf.readUInt32LE(12); if (buf.length < 24 + len) break;
      var c = buf.toString('ascii', 0, 4), a0 = buf.readUInt32LE(4), data = buf.slice(24, 24 + len);
      buf = buf.slice(24 + len);
      if (c === 'CNXN') { log('sdb banner ' + data.toString().replace(/\u0000/g, '')); s.write(pkt('OPEN', 7, 0, 'shell:' + cmd)); }
      else if (c === 'WRTE') { text += data.toString(); s.write(pkt('OKAY', 7, a0)); if (onText(text)) end('matched'); }
      else if (c === 'CLSE') end('closed');
    }
  });
  s.on('error', function (e) { log('sdb ' + e.message); end('error'); });
  s.on('close', function () { end('socket closed'); });
  setTimeout(function () { end('timeout'); }, ms || 20000);
}

// ---- minimal WebSocket client (DevTools)
function wsConnect(url, onOpen, onMsg, onClose) {
  var u = urlm.parse(url), key = crypto.randomBytes(16).toString('base64');
  var req = http.request({ host: u.hostname, port: u.port, path: u.path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } });
  req.on('error', function (e) { log('ws ' + e.message); onClose(); });
  req.on('upgrade', function (res, sock, head) {
    var buf = head && head.length ? head : balloc(0), frags = [], closed = false;
    function send(str) {
      var p = bfrom(str), mask = crypto.randomBytes(4), h, i;
      if (p.length < 126) h = bfrom([0x81, 0x80 | p.length]);
      else if (p.length < 65536) { h = balloc(4); h[0] = 0x81; h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
      else { h = balloc(10); h[0] = 0x81; h[1] = 0x80 | 127; h.writeUInt32BE(0, 2); h.writeUInt32BE(p.length, 6); }
      for (i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
      sock.write(Buffer.concat([h, mask, p]));
    }
    function parse() {
      while (buf.length >= 2) {
        var b0 = buf[0], b1 = buf[1], len = b1 & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(2) * 4294967296 + buf.readUInt32BE(6); off = 10; }
        var mk = null; if (b1 & 128) { if (buf.length < off + 4) return; mk = buf.slice(off, off + 4); off += 4; }
        if (buf.length < off + len) return;
        var p = bfrom(buf.slice(off, off + len)); buf = buf.slice(off + len);
        if (mk) for (var i = 0; i < p.length; i++) p[i] ^= mk[i & 3];
        var op = b0 & 15;
        if (op === 8) { sock.end(); return; }
        if (op === 9) { var pong = bfrom([0x8A, 0x80, 0, 0, 0, 0]); sock.write(pong); continue; }
        if (op === 0 || op === 1 || op === 2) { frags.push(p); if (b0 & 128) { var m = Buffer.concat(frags).toString(); frags = []; try { onMsg(JSON.parse(m)); } catch (e) { log('msg ' + e.message); } } }
      }
    }
    sock.on('data', function (d) { buf = Buffer.concat([buf, d]); parse(); });
    sock.on('close', function () { if (!closed) { closed = true; onClose(); } });
    sock.on('error', function () {});
    onOpen(send); parse();
  });
  req.end();
}

function attach(host, port, tries) {
  get('http://' + host + ':' + port + '/json', function (e, list) {
    var pg = !e && list && (list.filter(function (t) { return t.type === 'page'; })[0] || list[0]);
    if (!pg) { if (tries > 0) return setTimeout(function () { attach(host, port, tries - 1); }, 150); log('no devtools page'); st.connecting = false; return; }
    var id = 0, send = null, navigated = false;
    function call(m, p) { send(JSON.stringify({ id: ++id, method: m, params: p || {} })); }
    wsConnect(pg.webSocketDebuggerUrl, function (s) {
      send = s; st.attached = true; st.connecting = false; st.since = Date.now();
      log('attached ' + host + ':' + port);
      call('Runtime.enable'); call('Page.enable');
      call('Page.addScriptToEvaluateOnNewDocument', { source: STORAGE_SHIM }); // before any page script
    }, function (msg) {
      if (msg.method === 'Runtime.executionContextCreated') {
        var c = msg.params.context, o = c.origin || '';
        if (/^https?:/.test(o)) call('Runtime.evaluate', { expression: LOADER, contextId: c.id });
        else if (/^file:/.test(o) && (!c.auxData || c.auxData.isDefault)) {
          if (!navigated) {
            // replace: our launcher page must not stay in the history (Return would land on it)
            navigated = true; log('open ' + START);
            call('Runtime.evaluate', { expression: 'window.__tvgimyAttached=1;location.replace(' + JSON.stringify(START) + ')', contextId: c.id });
          } else { log('back to the launcher page: close'); closeApp(); }
        }
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        var a0 = msg.params.args && msg.params.args[0];
        if (a0 && a0.value === '__tvgimy_exit__') { log('exit from the page (Return on the first page)'); closeApp(); }
      }
    }, function () { log('detached'); st.attached = false; st.connecting = false; });
  });
}

function tvApp(method, cb, ms) { // the TV's own REST for our UI app: {running, visible} / close it
  var done = false; function fin(j) { if (!done) { done = true; cb(j); } }
  var q = http.request({ host: '127.0.0.1', port: 8001, path: '/api/v2/applications/' + APP, method: method }, function (r) {
    var b = ''; r.on('data', function (c) { b += c; }); r.on('end', function () { try { fin(JSON.parse(b)); } catch (e) { fin(b ? { raw: b.slice(0, 80) } : null); } });
  });
  q.on('error', function (e) { log('tvApp ' + e.message); fin(null); });
  q.setTimeout(ms || 4000, function () { q.abort(); fin(null); });
  q.end();
}

// developer mode is checked once (and refreshed after each launch): the TV's API answers slowly right
// after an app switch, which is exactly when a launch request comes in
var dev = null, DEVF = LOGF ? LOGF.replace(/[^\/]+$/, 'tvgimy-dev.json') : null;
try { dev = JSON.parse(fs.readFileSync(DEVF, 'utf8')); } catch (e) {}
function devCheck(cb) {
  canDebug(function (ok, ip) {
    if (ip) { dev = { ok: ok, ip: ip }; try { fs.writeFileSync(DEVF, JSON.stringify(dev)); } catch (e) {} }
    if (cb) cb(ok, ip);
  });
}
setTimeout(devCheck, 500);

function uiRunning(cb) { // our UI (normal or debug instance) still has a process?
  try {
    tizen.application.getAppsContext(function (ctx) { cb(ctx.some(function (a) { return a.appId === APP; })); }, function () { cb(null); });
  } catch (e) { cb(null); }
}

function closeApp() { tvApp('DELETE', function (j) { log('closed: ' + JSON.stringify(j)); }, 8000); }

function relaunchInDebug(cb) {
  function go(ok, ip) {
    log('launch request: devmode ' + ok + ' ip ' + ip + (dev ? '' : ' (checked now)'));
    if (!ok) { log('developer mode / host IP 127.0.0.1 not set'); return cb(false); }
    st.connecting = true; st.since = Date.now();
    // "0 debug" hangs while our UI still runs. The UI exits by itself (~0.3 s); only a stuck one is
    // closed through the TV's REST, and strictly before "0 debug": the TV queues REST calls (a launch
    // through its REST blocks the queue for seconds), and a late DELETE would close the debug instance.
    // Never "0 kill <pkg>": that also kills this service (same package).
    function closeUi(next) {
      var t0 = Date.now();
      tvApp('DELETE', function (j) { log('close UI (REST): ' + JSON.stringify(j) + ' in ' + (Date.now() - t0) + ' ms'); next(j); }, 12000);
    }
    function waitClosed(ms, next) {
      var t0 = Date.now();
      (function poll() {
        uiRunning(function (running) {
          if (running !== false && Date.now() - t0 < ms) return setTimeout(poll, 100);
          log('UI ' + (running ? 'still running' : running === null ? '?' : 'closed') + ' after ' + (Date.now() - t0) + ' ms'); next(running);
        });
      })();
    }
    function closeThen(next) {
      waitClosed(1500, function (running) {
        if (running === false) return next();
        closeUi(function (j) {
          // a timed-out DELETE may still run later: wait until it has taken effect
          waitClosed(j === null ? 15000 : 4000, function () { setTimeout(next, j === null ? 1500 : 0); });
        });
      });
    }
    function debugLaunch(retry) {
      log('sdb debug ' + APP);
      try { shell('0 debug ' + APP, function (t) { return /port:\s*\d+/.test(t); }, function (t, why) {
        var m = t.match(/port:\s*(\d+)/);
        if (!m) {
          log('debug launch failed (' + why + '): ' + t.replace(/\s+/g, ' ').slice(0, 200));
          if (!retry) return closeThen(function () { debugLaunch(true); });
          st.connecting = false; return;
        }
        st.port = +m[1]; log('debug port ' + st.port);
        attach(ip || '127.0.0.1', st.port, 60);
        setTimeout(devCheck, 15000);
      }, retry ? 15000 : 8000); } catch (e) { log('sdb exception ' + (e && e.stack || e)); st.connecting = false; }
    }
    closeThen(function () { debugLaunch(false); });
    cb(true);
  }
  if (dev && dev.ok) go(true, dev.ip); else devCheck(go);
}

// ---- self update: fetch a signed wgt (GitHub raw / jsDelivr at a commit) and install it through sdbd
function download(url, file, cb, hops) {
  (url.indexOf('https:') === 0 ? https : http).get(url, function (r) {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && (hops || 0) < 5) { r.resume(); return download(urlm.resolve(url, r.headers.location), file, cb, (hops || 0) + 1); }
    if (r.statusCode !== 200) { r.resume(); return cb(new Error('HTTP ' + r.statusCode)); }
    var chunks = []; r.on('data', function (c) { chunks.push(c); });
    r.on('end', function () { try { fs.writeFileSync(file, Buffer.concat(chunks)); cb(null, fs.statSync(file).size); } catch (e) { cb(e); } });
  }).on('error', cb);
}
function selfUpdate(ref, cb) {
  var dir = '/home/owner/share/tmp/sdk_tools', file = dir + '/tvgimy-app.wgt', path = 'app/TvGimyLnch.wgt';
  try { fs.mkdirSync(dir); } catch (e) {}
  var urls = ['https://raw.githubusercontent.com/pinpin12040720-hub/tvgimy/' + ref + '/' + path, 'https://cdn.jsdelivr.net/gh/pinpin12040720-hub/tvgimy@' + ref + '/' + path];
  (function next(i) {
    if (i >= urls.length) return cb(false);
    log('update: get ' + urls[i]);
    download(urls[i], file, function (e, n) {
      if (e) { log('update: ' + e.message); return next(i + 1); }
      log('update: ' + n + ' bytes, installing (this service restarts)'); cb(true);
      shell('0 vd_appinstall ' + PKG + ' ' + file, function (t) { return /spend time|fail|error/i.test(t); }, function (t, why) { log('update: install (' + why + ') ' + t.replace(/\s+/g, ' ').slice(-200)); });
    });
  })(0);
}

http.createServer(function (q, r) {
  r.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  var p = urlm.parse(q.url, true);
  if (p.pathname === '/launch') {
    if (st.connecting && Date.now() - st.since < 30000) return r.end(JSON.stringify({ ok: true, busy: true }));
    if (p.query.start && /^https:\/\//.test(p.query.start)) START = p.query.start;
    if (p.query.ui) log('ui: ' + String(p.query.ui).slice(0, 600));
    relaunchInDebug(function (ok) { r.end(JSON.stringify({ ok: ok })); });
  } else if (p.pathname === '/prevlog') {
    r.end(JSON.stringify({ file: LOGF, lastBeat: PREVBEAT, log: PREV.split('\n') }));
  } else if (p.pathname === '/update') {
    if (!/^[0-9a-f]{7,40}$|^main$/.test(p.query.ref || '')) return r.end(JSON.stringify({ ok: false, error: 'ref' }));
    selfUpdate(p.query.ref, function (ok) { r.end(JSON.stringify({ ok: ok })); });
  } else r.end(JSON.stringify({ v: VERSION, up: Date.now() - st.started, ago: Date.now() - st.since, connecting: st.connecting && Date.now() - st.since < 30000, attached: st.attached, port: st.port, log: p.pathname === '/log' ? st.log : undefined }));
}).on('error', function (e) { log('http ' + e.message); }).listen(PORT, '0.0.0.0');
process.on('uncaughtException', function (e) { log('uncaught ' + (e && e.stack || e)); });
['SIGTERM', 'SIGINT', 'SIGHUP'].forEach(function (sig) { try { process.on(sig, function () { log('signal ' + sig); process.exit(0); }); } catch (e) {} });
process.on('exit', function (c) { log('process exit ' + c); });
log('service up ' + VERSION + ' node ' + process.version + ' log ' + LOGF + (PREVBEAT ? ' (previous run last alive ' + PREVBEAT + ')' : ''));

module.exports.onStart = function () { log('onStart'); };
module.exports.onRequest = function () { log('onRequest'); };
module.exports.onExit = function () { log('onExit'); };
module.exports._attach = attach; module.exports._st = st;
