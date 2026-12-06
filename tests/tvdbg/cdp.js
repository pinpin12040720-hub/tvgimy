// node cdp.js <port> "<expr>"  — evaluate in the TV page's top document, print JSON value (Node 22+, global WebSocket)
const port = process.argv[2], expr = process.argv[3];
(async () => {
  const list = await (await fetch(`http://192.168.50.25:${port}/json`)).json();
  const pg = list.find((t) => t.type === 'page') || list[0];
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) { const r = d.result && d.result.result; console.log(JSON.stringify(r && 'value' in r ? r.value : (d.result && d.result.exceptionDetails ? { error: d.result.exceptionDetails.text + ' ' + (r && r.description) } : d))); process.exit(0); } };
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
  setTimeout(() => { console.log('{"error":"timeout"}'); process.exit(1); }, 25000);
})().catch((e) => { console.log(JSON.stringify({ error: String(e) })); process.exit(1); });
