// node ctxs.js <port> "<expr>"  — evaluate in every frame context; one line per context: id origin name json
const port = process.argv[2], expr = process.argv[3];
(async () => {
  const list = await (await fetch(`http://192.168.50.25:${port}/json`)).json();
  const pg = list.find((t) => t.type === 'page') || list[0];
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  let id = 0; const pend = {}; const ctx = [];
  const call = (method, params) => new Promise((r) => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params: params || {} })); });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Runtime.executionContextCreated') ctx.push(d.params.context); if (pend[d.id]) pend[d.id](d); };
  ws.onopen = async () => {
    await call('Runtime.enable');
    await new Promise((s) => setTimeout(s, 1500));
    for (const c of ctx) {
      const r = await call('Runtime.evaluate', { contextId: c.id, returnByValue: true, expression: expr });
      const v = r.result && r.result.result ? r.result.result.value : r;
      console.log(c.id, c.origin || '(none)', c.name || '', JSON.stringify(v));
    }
    process.exit(0);
  };
  setTimeout(() => { console.log('timeout'); process.exit(1); }, 25000);
})();
