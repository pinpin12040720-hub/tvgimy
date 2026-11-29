# -*- coding: utf-8 -*-
"""Live test on the real TV: real remote keys through Home Assistant (remote.send_command),
state read through the TV's CDP debug port (node /root/tvdbg/cdp.js on the HA box).
  python tv_live.py <cdp_port> [play_url]
Needs: ssh -L 18123:192.168.50.248:80 win7 (for tools/ha.py)."""
import json, os, subprocess, sys, time

sys.stdout.reconfigure(encoding="utf-8")
PORT = sys.argv[1]
PLAY = sys.argv[2] if len(sys.argv) > 2 else "https://gimytv.biz/video/106739-11.html"
HA = os.path.join(os.path.dirname(__file__), "..", "..", "tools", "ha.py")
REMOTE = "remote.samsung_q70_series_65_qa65q70tawxzw"
env = dict(os.environ, MSYS_NO_PATHCONV="1")
res = {}


def key(k, **kw):
    body = {"entity_id": REMOTE, "command": k}
    body.update(kw)
    subprocess.run([sys.executable, HA, "post", "/api/services/remote/send_command", json.dumps(body)], env=env, capture_output=True, timeout=60)


def chdown():
    # HA's Samsung remote never delivers KEY_CHDOWN to the page (the real remote does: keyCode 428)
    js("(function(){var t=window.__tvgimy;t.onKey('keydown',428,false);t.onKey('keyup',428,false);return 1})()")


def js(expr):
    q = expr.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$").replace("`", "\\`")
    r = subprocess.run(["ssh", "-J", "win7", "-p", "22222", "root@192.168.50.248", f'cd /root/tvdbg && node cdp.js {PORT} "{q}"'],
                       capture_output=True, timeout=60, encoding="utf-8", errors="replace")
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"raw": (r.stdout + r.stderr)[-300:]}


def vgeo():
    """largest on-screen video across all frames: visible fraction of the 1920x1080 screen"""
    e = ("(function(){var v=[].slice.call(document.querySelectorAll('video')).sort(function(a,b){return b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight})[0];"
         "if(!v)return null;var r=v.getBoundingClientRect(),W=innerWidth,H=innerHeight;var w=Math.max(0,Math.min(r.right,W)-Math.max(r.left,0)),h=Math.max(0,Math.min(r.bottom,H)-Math.max(r.top,0));"
         "return {l:r.left,t:r.top,w:w,h:h,W:W,H:H}})()")
    q = e.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$").replace("`", "\\`")
    r = subprocess.run(["ssh", "-J", "win7", "-p", "22222", "root@192.168.50.248", f'cd /root/tvdbg && node ctxs.js {PORT} "{q}"'],
                       capture_output=True, timeout=60, encoding="utf-8", errors="replace")
    best = None
    for line in r.stdout.splitlines():
        try:
            g = json.loads(line[line.index("{"):])
        except Exception:
            continue
        if g and (not best or g["w"] * g["h"] > best["w"] * best["h"]):
            best = g
    return best


def jsall(expr):
    q = expr.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\$").replace("`", "\`")
    r = subprocess.run(["ssh", "-J", "win7", "-p", "22222", "root@192.168.50.248", f'cd /root/tvdbg && node ctxs.js {PORT} "{q}"'],
                       capture_output=True, timeout=60, encoding="utf-8", errors="replace")
    return [l for l in r.stdout.splitlines() if not l.rstrip().endswith(" 0") and "null" not in l[-6:]]


# diagnostics: who pauses the video (records pause() callers and media events in every frame)
SPY = ("(function(){var v=document.querySelector('video');if(!v)return 0;window.__pv=[];if(!window.__pp){window.__pp=1;var op=HTMLMediaElement.prototype.pause;"
       "HTMLMediaElement.prototype.pause=function(){window.__pv.push('PAUSE()@'+Date.now()%100000+' '+(new Error().stack||'').split('\\n').slice(2,7).join('|').replace(/https:[^ )]*\//g,''));return op.apply(this,arguments)};"
       "['pause','play','seeking','seeked','waiting','playing'].forEach(function(n){v.addEventListener(n,function(){window.__pv.push(n+'@'+Date.now()%100000)})})}return 1})()")
SPYGET = "(function(){var v=document.querySelector('video');if(!v)return 0;return [v.paused,(window.__pv||[]).slice(-14)]})()"


def check(name, ok, detail=""):
    res[name] = bool(ok)
    print(("PASS " if ok else "FAIL ") + name + "  " + json.dumps(detail, ensure_ascii=False)[:300], flush=True)


ST = ("(function(){var t=window.__tvgimy;if(!t)return {mod:false,url:location.href};var c=document.getElementById('tvgimy-cursor');"
      "var vids=[].slice.call(document.querySelectorAll('iframe')).length;"
      "return {mod:true,v:t.version,url:location.href,mode:t.state.mode,fs:t.state.fs,bar:!!t.state.bar,"
      "native:!!(document.fullscreenElement||document.webkitFullscreenElement),cur:c&&getComputedStyle(c).display,cx:t.cursor.x,cy:t.cursor.y,"
      "ui:!!document.getElementById('tvgimy-ui'),osd:t.osd&&t.osd.on,row:t.osd&&t.osd.row,idx:t.osd&&t.osd.idx,vs:t.vs&&t.vs(),log:(JSON.parse(localStorage.getItem('tvgimy.log')||'[]')).slice(-4).map(function(e){return e.type+' '+e.detail})}})()")

print("start", js(ST))
js(f"location.href='{PLAY}'")
time.sleep(15)
s = js(ST)
check("play_page_loaded", s.get("mod") and ("/video/" in s.get("url", "") or "/play/" in s.get("url", "")), s)
jsall(SPY)
check("no_auto_fullscreen", s.get("mod") and not s.get("fs") and not s.get("native"), s)

chdown(); time.sleep(2.5)
s = js(ST)
check("chdown_fullscreen", s.get("fs") and not s.get("native"), s)
g = vgeo()
check("video_fills_screen", g and g["w"] * g["h"] >= 0.9 * 1920 * 1080, g)
check("osd_on_enter_fs", s.get("osd") and (s.get("vs") or {}).get("d", 0) > 0, s)

key("KEY_CHUP"); time.sleep(2.5)
s = js(ST)
check("chup_cursor_in_fs", s.get("fs") and s.get("mode") == "cursor" and s.get("cur") == "block" and not s.get("native"), s)

y0 = s.get("cy", 0)
key("KEY_UP", num_repeats=6, delay_secs=0.05); time.sleep(2)
s = js(ST)
check("cursor_moves_in_fs", s.get("cy", 0) < y0 - 20, {"y0": y0, "y1": s.get("cy")})

key("KEY_RETURN"); time.sleep(1.2)
s = js(ST)
check("return_leaves_cursor_keeps_fs", s.get("mode") == "focus" and s.get("fs") and s.get("osd"), s)
if s.get("osd"):
    key("KEY_RETURN"); time.sleep(1.2)
s = js(ST)
check("return_hides_osd", s.get("fs") and not s.get("osd"), s)

if s.get("fs"):
    t0 = (s.get("vs") or {}).get("t", 0)
    key("KEY_RIGHT"); time.sleep(1.5)
    s = js(ST)
    check("right_seeks_shows_bar", s.get("osd") and s.get("row") == "bar" and (s.get("vs") or {}).get("t", 0) > t0 + 8, {"t0": t0, "s": s})
    key("KEY_DOWN"); time.sleep(1.2)
    s = js(ST)
    check("down_button_row", s.get("osd") and s.get("row") == "btn" and s.get("idx") == 1, s)
    p0 = (s.get("vs") or {}).get("p")  # gimyai does not autoplay: the video may start paused
    key("KEY_ENTER"); time.sleep(2)
    s = js(ST)
    check("ok_button_toggles", (s.get("vs") or {}).get("p") is (not p0) and s.get("osd"), {"p0": p0, "s": s})
    if not res["ok_button_toggles"]:
        print("DIAG", jsall(SPYGET), flush=True)
    key("KEY_ENTER"); time.sleep(2)
    s = js(ST)
    check("ok_button_toggles_back", (s.get("vs") or {}).get("p") is p0, {"p0": p0, "s": s})
    if s.get("osd"):
        key("KEY_RETURN"); time.sleep(1.2)
    key("KEY_RETURN"); time.sleep(2)
s = js(ST)
check("return_exits_fs", not s.get("fs") and not s.get("native") and ("/video/" in s.get("url", "") or "/play/" in s.get("url", "")), s)

# player's own fullscreen request (what aliplayer does on the TV) → pseudo fullscreen, UI stays visible
r = js("(function(){var f=[].filter.call(document.querySelectorAll('iframe'),function(f){try{return f.contentDocument.querySelector('video')}catch(e){return false}})[0];if(!f)return 'cross-origin';var v=f.contentDocument.querySelector('video');(v.parentElement||v).requestFullscreen();return 'called'})()")
time.sleep(2.5)
s = js(ST)
if r == "called":
    check("player_native_fs_becomes_pseudo", s.get("fs") and not s.get("native"), s)
else:
    print("SKIP player_native_fs_becomes_pseudo (player frame is cross-origin; covered by e2e)", flush=True)
    chdown(); time.sleep(2)
key("KEY_CHUP"); time.sleep(2.5)
s = js(ST)
check("chup_cursor_after_player_fs", s.get("mode") == "cursor" and s.get("cur") == "block" and not s.get("native"), s)
key("KEY_RETURN"); time.sleep(1.5)
s = js(ST)
if s.get("fs"):
    js("window.__tvgimy.setFs(false)")

# long press OK → Chrome-like bar (if the TV integration supports holding)
key("KEY_ENTER", hold_secs=1.3); time.sleep(2.5)
s = js(ST)
print("INFO long_press_bar", s.get("bar"), flush=True)
if s.get("bar"):
    key("KEY_RETURN"); time.sleep(1.5)

fails = [k for k, v in res.items() if not v]
print("RESULT", "ALL PASS" if not fails else "FAIL: " + ", ".join(fails))
