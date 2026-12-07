// lab: start 劇迷 TV's service from TizenBrew's (long-lived) service, so the UI is not its caller
(function () {
  var http = require('http'), out = [];
  function log(m) { out.push(new Date().toISOString() + ' ' + m); }
  try {
    tizen.application.launchAppControl(new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'), 'TvGimyLnch.Svc',
      function () { log('svc launched'); }, function (e) { log('err ' + e.message); });
  } catch (e) { log('exc ' + e.message); }
  var s = http.createServer(function (q, r) { r.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); r.end(out.join('\n')); });
  s.on('error', function (e) { log('http ' + e.message); }); s.listen(8110);
  setTimeout(function () { try { s.close(); } catch (e) {} }, 300000);
})();
