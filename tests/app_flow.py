# -*- coding: utf-8 -*-
"""劇迷 TV launch timeline: launch the app (like picking its tile) and record what the TV reports
(app running/visible — polled by a curl loop on the HA box, the TV only answers that for allowed
devices), what our service reports (connecting/attached/port) and what the page shows (url, tvgimy,
video). Prints the timeline and the time to each milestone.
  python app_flow.py [--no-launch] [--secs 60]"""
import json, subprocess, sys, threading, time
import tvlocal as T

PAGE = ("(function(){var t=window.__tvgimy,v=document.querySelector('video');return {u:location.href.slice(0,50),"
        "rs:document.readyState,mod:!!t,vs:t&&t.vs&&(function(x){return x&&{t:Math.round(x.t),d:Math.round(x.d),p:x.p}})(t.vs())}})()")
LOOP = ("while true; do a=$(curl -s -m 2 http://%s:8001/api/v2/applications/%s); s=$(curl -s -m 1 http://%s:8125/log); "
        "echo \"A $a S $s\"; sleep 0.25; done") % (T.TV, T.APP, T.TV)


class Watch:
    """TV-side state stream from the HA box"""
    def __init__(self):
        self.app = {}; self.svc = {}; self.n = 0; self.svclog = []
        self.p = subprocess.Popen(T.HASSH + [LOOP], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace")
        threading.Thread(target=self._rd, daemon=True).start()

    def _rd(self):
        for line in self.p.stdout:
            try:
                a, s = line[2:].split(" S ", 1)
                self.app = json.loads(a) if a.strip() else {}
                self.svc = json.loads(s) if s.strip() else {}
                for l in self.svc.get("log") or []:
                    if l not in self.svclog:
                        self.svclog.append(l); print("   svc|", l, flush=True)
                self.n += 1
            except Exception:
                pass

    def stop(self):
        self.p.kill()


def run(do_launch=True, secs=60, quiet=False, watch=None, until_module=True, action=None):
    w = watch or Watch()
    while w.n == 0: time.sleep(0.2)
    t0 = time.time(); last = None; ms = {}; cdp = None; port = None; tl = []
    if action: action()
    elif do_launch: T.launch()
    if not quiet: print("go", round(time.time() - t0, 1), flush=True)
    while time.time() - t0 < secs:
        a, s = w.app, w.svc
        row = {"run": a.get("running"), "vis": a.get("visible"), "svc": bool(s), "conn": s.get("connecting"), "att": s.get("attached"), "port": s.get("port")}
        if s.get("attached") and s.get("port"):
            if port != s["port"]:
                if cdp: cdp.close()
                cdp = None; port = s["port"]
            try:
                cdp = cdp or T.CDP(port, timeout=4)
                row["page"] = cdp.eval(PAGE)
            except Exception as e:
                row["page"] = "cdp " + type(e).__name__; cdp = None
        el = round(time.time() - t0, 1)
        key = json.dumps(row, ensure_ascii=False, sort_keys=True)
        if key != last:
            tl.append((el, row))
            if not quiet: print(f"{el:5.1f}s", key, flush=True)
            last = key
        pg = row.get("page") if isinstance(row.get("page"), dict) else {}
        for name, ok in (("svc_up", row["svc"]), ("visible", row["vis"]), ("attached", row["att"]),
                         ("site", (pg.get("u") or "").startswith("http")), ("module", pg.get("mod")),
                         ("video", (pg.get("vs") or {}).get("d"))):
            if ok and name not in ms: ms[name] = el
        if until_module and "module" in ms and time.time() - t0 > ms["module"] + 4: break
        time.sleep(0.3)
    if cdp: cdp.close()
    if not watch: w.stop()
    print("MILESTONES", json.dumps(ms), flush=True)
    return ms, tl


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    secs = int(sys.argv[sys.argv.index("--secs") + 1]) if "--secs" in sys.argv else 60
    run("--no-launch" not in sys.argv, secs)
