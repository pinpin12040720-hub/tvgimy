// lab: serve 劇迷 TV's service log files on :8111 (read from TizenBrew's service)
(function () {
  var http = require('http'), fs = require('fs');
  var F = ['/home/owner/share/tmp/sdk_tools/tvgimy-svc.log', '/home/owner/share/tmp/sdk_tools/tvgimy-svc.log.beat'];
  var s = http.createServer(function (q, r) {
    r.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    r.end(F.map(function (f) { try { return '== ' + f + ' ' + fs.statSync(f).mtime.toISOString() + '\n' + fs.readFileSync(f, 'utf8'); } catch (e) { return '== ' + f + ' ' + e.message; } }).join('\n'));
  });
  s.on('error', function () {}); s.listen(8111);
  setTimeout(function () { try { s.close(); } catch (e) {} }, 1800000);
})();
