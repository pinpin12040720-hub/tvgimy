# -*- coding: utf-8 -*-
"""劇迷 TV launch scenarios on the real TV, timed from the app's own logs (TV clock):
  cold    app closed, service running → launch (TV REST, like the home-screen tile)
  nosvc   service not running either (TV just woke up) → launch
  resume  watching, Home, launch again → same page comes back, no relaunch
  exit    Return on the site's home page closes the app; launching again works
Each launch must reach the site with tvgimy loaded and still be attached 20 s later.
  python launch_suite.py [rounds=2] [scenarios=cold,resume,exit]"""
import json, re, subprocess, sys, time
import tvlocal as T

sys.stdout.reconfigure(encoding="utf-8")
ROUNDS = int(sys.argv[1]) if len(sys.argv) > 1 else 2
SCEN = sys.argv[2].split(",") if len(sys.argv) > 2 else ["cold", "resume", "exit"]
res = []


def ts(s):  # 'HH:MM:SS.mmm' → seconds
    h, m, x = s.split(":"); return int(h) * 3600 + int(m) * 60 + float(x)


def svclog():
    return (T.svc("/log") or {}).get("log") or []


def since(mark):
    """log lines after the line `mark` (the service keeps a rolling window, so no indexes)"""
    lg = svclog()
    return lg[lg.index(mark) + 1:] if mark in lg else lg


def last():
    lg = svclog(); return lg[-1] if lg else ""


def post_launch():
    # what the tile does (TV app manager launch); HA's rest_command does the same POST
    t = time.time()
    r = subprocess.run(T.HASSH + [f"curl -sk -m 20 -o /dev/null -w '%{{http_code}}' -X POST https://{T.TV}:8002/api/v2/applications/{T.APP}"],
                       capture_output=True, text=True, timeout=60).stdout
    return r, round(time.time() - t, 1)


def page_ok():
    try:
        c = T.CDP(timeout=5)
        try: return c.eval("({u:location.href,mod:!!window.__tvgimy,vis:document.visibilityState,f:document.hasFocus()})")
        finally: c.close()
    except Exception as e:
        return {"err": type(e).__name__}


def measure(mark):
    """timeline of the launch that started after log line count `mark`"""
    for _ in range(40):
        time.sleep(1)
        lg = since(mark)
        if any("open https" in l for l in lg) or any("failed" in l for l in lg): break
    lg = since(mark)
    ui = next((l for l in lg if " ui: " in l), None)
    t_ui = ts(ui.split(" ui: ")[1].split(" ")[0]) if ui else None
    att = next((l for l in lg if " attached " in l), None)
    opn = next((l for l in lg if "open https" in l), None)
    d = {"page→attached": round(ts(att.split(" ")[0]) - t_ui, 1) if (ui and att) else None,
         "page→site": round(ts(opn.split(" ")[0]) - t_ui, 1) if (ui and opn) else None,
         "steps": [re.sub(r"^\S+ ", "", l)[:70] for l in lg if not re.search(r"onStart|onRequest|sdb connected|sdb banner", l)]}
    return d


def check(name, ok, d):
    res.append((name, ok)); print(("PASS " if ok else "FAIL ") + name, json.dumps(d, ensure_ascii=False)[:900], flush=True)


def stable(name, d, secs=20):
    time.sleep(secs)
    s = T.svc() or {}; p = page_ok()
    ok = s.get("attached") and isinstance(p, dict) and p.get("mod") and p.get("u", "").startswith("https://")
    d.update({"attached_after": s.get("attached"), "page": p})
    check(name, ok, d)


for rnd in range(ROUNDS):
    for sc in SCEN:
        if sc == "cold":
            T.close(); time.sleep(4)
            mark = last(); code, secs = post_launch()
            d = measure(mark); d["post"] = [code, secs]
            stable(f"cold#{rnd}", d)
        elif sc == "nosvc":
            # take the whole package down (UI + service) the way a TV standby does: through sdb kill
            # is not reachable from here, so this scenario is only run after a real standby/wake
            pass
        elif sc == "resume":
            if not (T.svc() or {}).get("attached"):
                T.close(); time.sleep(3); mark = last(); post_launch(); measure(mark); time.sleep(5)
            c = T.CDP(); c.eval("location.href='https://gimytv.biz/video/106739-11.html'"); c.close(); time.sleep(10)
            u0 = page_ok().get("u"); mark = last()
            T.key("KEY_HOME"); time.sleep(4)
            hidden = page_ok()
            code, secs = post_launch(); time.sleep(3)
            p = page_ok(); lg = since(mark)
            check(f"resume#{rnd}", p.get("u") == u0 and p.get("f") and not any(" ui: " in l for l in lg),
                  {"u0": u0, "after_home": hidden, "after": p, "post": [code, secs], "new_log": lg[-4:]})
        elif sc == "exit":
            if not (T.svc() or {}).get("attached"):
                T.close(); time.sleep(3); mark = last(); post_launch(); measure(mark); time.sleep(5)
            # browse a little (home → show page → home), then keep pressing Return like a viewer leaving
            c = T.CDP(); c.eval("location.href='https://gimytv.biz/video/106739-11.html'"); c.close(); time.sleep(9)
            c = T.CDP(); c.eval("location.href='https://gimytv.biz/'"); c.close(); time.sleep(9)
            mark = last(); path = []
            for i in range(10):
                T.key("KEY_RETURN", num_repeats=2, delay_secs=0.6); time.sleep(2.5)  # play pages ask for a 2nd Return
                s = T.svc() or {}
                if not s.get("attached"): path.append("(closed)"); break
                p = page_ok(); path.append(p.get("u", "?")[-40:])
            lg = since(mark)
            check(f"returns_end_in_exit#{rnd}", path and path[-1] == "(closed)" and not any(" ui: " in l or "open https" in l for l in lg),
                  {"path": path, "log": [re.sub(r"^\S+ ", "", l)[:60] for l in lg][-5:]})
            mark = last(); code, secs = post_launch()
            d = measure(mark); d["post"] = [code, secs]
            stable(f"relaunch_after_exit#{rnd}", d)

fails = [n for n, ok in res if not ok]
print("RESULT", "ALL PASS" if not fails else "FAIL: " + ", ".join(fails))
