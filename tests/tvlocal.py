# -*- coding: utf-8 -*-
"""TV access from this PC without installing anything on Home Assistant:
SSH tunnels through win7 straight to the TV (REST 8001, 劇迷 TV service 8125, DevTools debug port),
a small CDP client (default context / every frame / screenshot), and HA REST for real remote keys.
  python tvlocal.py state|log|eval <js>|all <js>|shot <file>|key KEY_X|launch|close|on|off"""
import atexit, base64, json, os, socket, subprocess, sys, time, urllib.request

import websocket

TV = "192.168.50.25"
APP = "TvGimyLnch.GimyTV"
HAPY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "tools", "ha.py")
REMOTE = "remote.samsung_q70_series_65_qa65q70tawxzw"
MEDIA = "media_player.samsung_q70_series_65_qa65q70tawxzw"
_tunnels = {}  # remote port -> (local port, proc)
_env = dict(os.environ, MSYS_NO_PATHCONV="1")


def _free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def _up(lp):
    try:
        socket.create_connection(("127.0.0.1", lp), 0.5).close(); return True
    except OSError:
        return False


def tunnel(rport, host=TV):
    """local port forwarding to host:rport through win7 (kept for the life of this process)"""
    k = (host, rport)
    if k in _tunnels and _tunnels[k][1].poll() is None:
        return _tunnels[k][0]
    lp = _free_port()
    p = subprocess.Popen(["ssh", "-N", "-o", "ExitOnForwardFailure=yes", "-L", f"{lp}:{host}:{rport}", "win7"],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _tunnels[k] = (lp, p)
    for _ in range(60):
        if _up(lp): break
        time.sleep(0.25)
    time.sleep(1.5)  # ssh listens before its session is up; the first connections would just drop
    return lp


@atexit.register
def _close():
    for lp, p in _tunnels.values():
        try: p.terminate()
        except Exception: pass


def http(path, port=8001, method="GET", timeout=4, tries=2):
    lp = tunnel(port)
    for i in range(tries):
        r = _http1(lp, path, method, timeout)
        if r is not None: return r
    return None


def _http1(lp, path, method, timeout):
    try:
        r = urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{lp}{path}", method=method), timeout=timeout)
        b = r.read().decode("utf-8", "replace")
        try: return json.loads(b)
        except Exception: return b
    except Exception as e:
        return None


def svc(path="/state"):
    return http(path, 8125)


HASSH = ["ssh", "-J", "win7", "-p", "22222", "root@192.168.50.248"]


def ha_curl(url, method="GET", timeout=5):
    """the TV only answers /api/v2/applications for devices it has allowed (HA is, win7 is not)"""
    r = subprocess.run(HASSH + [f"curl -s -m {timeout} -X {method} '{url}'"], capture_output=True, timeout=40, encoding="utf-8", errors="replace")
    try: return json.loads(r.stdout)
    except Exception: return r.stdout.strip() or None


def app_state(app=APP):
    return ha_curl(f"http://{TV}:8001/api/v2/applications/{app}")


def ha(path, body):
    r = subprocess.run([sys.executable, HAPY, "post", path, json.dumps(body)], env=_env, capture_output=True, timeout=60, encoding="utf-8", errors="replace")
    return r.stdout.strip()


def key(k, **kw):
    b = {"entity_id": REMOTE, "command": k}; b.update(kw)
    return ha("/api/services/remote/send_command", b)


def launch(app=APP):
    return ha("/api/services/rest_command/tv_app", {"app": app})


def close(app=APP):
    return ha_curl(f"http://{TV}:8001/api/v2/applications/{app}", "DELETE")


# ---- CDP
class CDP:
    def __init__(self, port=None, timeout=8):
        port = port or (svc() or {}).get("port")
        if not port: raise RuntimeError("no debug port")
        self.port = port
        lp = tunnel(port)
        lst = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{lp}/json", timeout=timeout).read())
        pg = [t for t in lst if t.get("type") == "page"][0]
        ws = pg["webSocketDebuggerUrl"]
        ws = "ws://127.0.0.1:%d/%s" % (lp, ws.split("/", 3)[3])
        self.ws = websocket.create_connection(ws, timeout=timeout, suppress_origin=True)
        self.id = 0; self.events = []

    def call(self, method, params=None, timeout=15):
        self.id += 1; mid = self.id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        end = time.time() + timeout
        while time.time() < end:
            m = json.loads(self.ws.recv())
            if m.get("id") == mid: return m
            self.events.append(m)
        raise TimeoutError(method)

    def eval(self, expr, ctx=None):
        p = {"expression": expr, "returnByValue": True, "awaitPromise": True}
        if ctx: p["contextId"] = ctx
        r = self.call("Runtime.evaluate", p)
        res = r.get("result", {}).get("result", {})
        if "exceptionDetails" in r.get("result", {}):
            return {"error": r["result"]["exceptionDetails"].get("exception", {}).get("description", "exception")[:200]}
        return res.get("value")

    def contexts(self):
        self.events = []
        self.call("Runtime.enable")
        t = time.time() + 1.0
        self.ws.settimeout(0.3)
        while time.time() < t:
            try: self.events.append(json.loads(self.ws.recv()))
            except Exception: pass
        self.ws.settimeout(8)
        cs = {}
        for e in self.events:
            if e.get("method") == "Runtime.executionContextCreated":
                c = e["params"]["context"]; cs[c["id"]] = c
            elif e.get("method") == "Runtime.executionContextDestroyed":
                cs.pop(e["params"]["executionContextId"], None)
        self.call("Runtime.disable")
        return list(cs.values())

    def eval_all(self, expr):
        out = []
        for c in self.contexts():
            if not (c.get("origin") or "").startswith("http"): continue
            try: v = self.eval(expr, c["id"])
            except Exception as e: v = {"error": str(e)}
            out.append((c.get("origin"), v))
        return out

    def shot(self, path):
        r = self.call("Page.captureScreenshot", {"format": "jpeg", "quality": 60}, timeout=30)
        open(path, "wb").write(base64.b64decode(r["result"]["data"]))

    def close(self):
        try: self.ws.close()
        except Exception: pass


def cdp_once(fn, *a):
    c = CDP()
    try: return fn(c, *a)
    finally: c.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd = sys.argv[1]
    if cmd == "state": print(json.dumps({"app": app_state(), "svc": svc()}, ensure_ascii=False))
    elif cmd == "log": print("\n".join((svc("/log") or {}).get("log") or []))
    elif cmd == "eval": print(json.dumps(cdp_once(lambda c: c.eval(sys.argv[2])), ensure_ascii=False))
    elif cmd == "all": [print(o, json.dumps(v, ensure_ascii=False)) for o, v in cdp_once(lambda c: c.eval_all(sys.argv[2]))]
    elif cmd == "shot": cdp_once(lambda c: c.shot(sys.argv[2])); print("ok")
    elif cmd == "key": print(key(sys.argv[2]))
    elif cmd == "launch": print(launch(sys.argv[2] if len(sys.argv) > 2 else APP))
    elif cmd == "close": print(close(sys.argv[2] if len(sys.argv) > 2 else APP))
    elif cmd == "on": print(ha("/api/services/media_player/turn_on", {"entity_id": MEDIA}))
    elif cmd == "off": print(ha("/api/services/media_player/turn_off", {"entity_id": MEDIA}))


def tb_service(tb_port, commit, file, name="tvgimy-lab"):
    """run <repo>@<commit>/<file> as a TizenBrew service (TizenBrew UI must be open, tb_port = its DevTools port)"""
    full = f"gh/pinpin12040720-hub/tvgimy@{commit}"
    js = ("new Promise(function(ok){var w=new WebSocket('ws://127.0.0.1:8081');var got=[];"
          "w.onopen=function(){w.send(JSON.stringify({type:6,payload:{fullName:%s,name:%s,serviceFile:%s}}));"
          "setTimeout(function(){w.send(JSON.stringify({type:7}))},3000)};"
          "w.onmessage=function(e){got.push(String(e.data).slice(0,300))};"
          "setTimeout(function(){w.close();ok(got)},6000)})") % (json.dumps(full), json.dumps(name), json.dumps(file))
    c = CDP(tb_port)
    try: return c.eval(js)
    finally: c.close()
