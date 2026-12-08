# -*- coding: utf-8 -*-
"""Live test on the real TV: real remote keys through Home Assistant (remote.send_command),
state read through the TV's CDP debug port (tests/tvlocal.py: SSH tunnel via win7, Python CDP client).
  python tv_live.py <cdp_port|app> [play_url]
Needs: ssh -L 18123:192.168.50.248:80 win7 (for tools/ha.py)."""
import json, os, subprocess, sys, time
import tvlocal as T

sys.stdout.reconfigure(encoding="utf-8")
# port: the page's DevTools port, or "app" = 劇迷 TV (asks its service); CDP goes straight to the TV
# through an SSH tunnel via win7 (nothing runs on Home Assistant except the remote-key service)
PORT = sys.argv[1]
PLAY = sys.argv[2] if len(sys.argv) > 2 else "https://gimytv.biz/video/106739-11.html"
res = {}
_c = [None]


def cdp():
    for i in range(3):
        try:
            if _c[0] is None:
                _c[0] = T.CDP(None if PORT == "app" else int(PORT), timeout=20)
            return _c[0]
        except Exception:
            _c[0] = None; time.sleep(2)
    return T.CDP(None if PORT == "app" else int(PORT), timeout=20)


def key(k, **kw):
    T.key(k, **kw)


def chdown():
    # HA's Samsung remote never delivers KEY_CHDOWN to the page (the real remote does: keyCode 428)
    js("(function(){var t=window.__tvgimy;t.onKey('keydown',428,false);t.onKey('keyup',428,false);return 1})()")


def js(expr):
    for i in range(2):
        try:
            return cdp().eval(expr)
        except Exception as e:
            err = e; _c[0] = None; time.sleep(1)
    return {"raw": repr(err)[:200]}


def _all(expr):
    for i in range(2):
        try:
            return cdp().eval_all(expr)
        except Exception:
            _c[0] = None; time.sleep(1)
    return []


def vgeo():
    """largest on-screen video across all frames: visible fraction of the 1920x1080 screen"""
    e = ("(function(){var v=[].slice.call(document.querySelectorAll('video')).sort(function(a,b){return b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight})[0];"
         "if(!v)return null;var r=v.getBoundingClientRect(),W=innerWidth,H=innerHeight;var w=Math.max(0,Math.min(r.right,W)-Math.max(r.left,0)),h=Math.max(0,Math.min(r.bottom,H)-Math.max(r.top,0));"
         "return {l:r.left,t:r.top,w:w,h:h,W:W,H:H}})()")
    best = None
    for o, g in _all(e):
        if isinstance(g, dict) and "w" in g and (not best or g["w"] * g["h"] > best["w"] * best["h"]):
            best = g
    return best


def jsall(expr):
    return [f"{o} {json.dumps(v, ensure_ascii=False)}" for o, v in _all(expr) if v not in (0, None, False)]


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

SHOTDIR = os.environ.get("TVSHOT", "")


def shot(name):
    """screenshot of the TV page (CDP) → SHOTDIR/name.jpg (the video plane may come out black)"""
    if not SHOTDIR: return
    try: cdp().shot(os.path.join(SHOTDIR, name + ".jpg"))
    except Exception: _c[0] = None


VSET = "(function(){var v=document.querySelector('video');if(!v||!(v.duration>300))return 0;var x=%s;v.currentTime=x;var p=v.play();if(p&&p.catch)p.catch(function(){});return 1})()"
# the viewer's own rate/mode (localStorage is per site): read them before anything below changes them
from urllib.parse import urlparse
USER = js("({rate:localStorage.getItem('tvgimy.rate'),mode:localStorage.getItem('tvgimy.mode')})") if js("location.host") == urlparse(PLAY).netloc else None
# clean start: no leftover fullscreen / cursor / pending fullscreen from a previous run
js("(function(){var t=window.__tvgimy;if(!t)return 0;localStorage.setItem('tvgimy.fsNext','0');if(t.state.fs)t.setFs(false);if(t.state.mode!=='focus')t.setMode('focus');return 1})()")
print("start", js(ST))
js(f"location.href='{PLAY}'")
time.sleep(15)
# clean start on THIS site (localStorage is per site); keep the viewer's own rate/mode to restore later
if USER is None:
    USER = js("({rate:localStorage.getItem('tvgimy.rate'),mode:localStorage.getItem('tvgimy.mode')})")
print("user prefs", USER, flush=True)
js("(function(){var t=window.__tvgimy;localStorage.setItem('tvgimy.fsNext','0');localStorage.setItem('tvgimy.rate','1');if(t.state.fs)t.setFs(false);if(t.state.mode!=='focus')t.setMode('focus');return 1})()")
jsall("(function(){var v=document.querySelector('video');if(!v)return 0;v.playbackRate=1;return 1})()")
time.sleep(1)
s = js(ST)
check("play_page_loaded", s.get("mod") and ("/video/" in s.get("url", "") or "/play/" in s.get("url", "")), s)
jsall(SPY)
check("no_auto_fullscreen", s.get("mod") and not s.get("fs") and not s.get("native"), s)

chdown(); time.sleep(2.5)
s = js(ST)
check("chdown_fullscreen", s.get("fs") and not s.get("native"), s)
g = vgeo()
shot("01_fullscreen_osd")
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
check("return_shows_osd_keeps_cursor", s.get("mode") == "cursor" and s.get("fs") and s.get("osd") and s.get("cur") == "none", s)
key("KEY_RETURN"); time.sleep(1.2)
s = js(ST)
check("return_hides_osd_cursor_back", s.get("mode") == "cursor" and s.get("fs") and not s.get("osd") and s.get("cur") == "block", s)
for _ in range(4):
    key("KEY_RETURN"); time.sleep(0.6)
time.sleep(1)
s = js(ST)
check("many_returns_stay_fs", s.get("fs") and s.get("mode") == "cursor" and ("/video/" in s.get("url", "") or "/play/" in s.get("url", "")), s)
if s.get("osd"):
    key("KEY_RETURN"); time.sleep(1.2)
key("KEY_CHUP"); time.sleep(1.5)  # cursor off
s = js(ST)
check("chup_turns_cursor_off", s.get("mode") == "focus" and s.get("fs"), s)

if s.get("fs"):
    if s.get("osd"):
        key("KEY_RETURN"); time.sleep(1.2)
    s = js(ST)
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
    # 倍速 picker: down to 0.5x, then back to 1x
    key("KEY_RIGHT"); key("KEY_RIGHT"); key("KEY_ENTER"); time.sleep(1.5)
    s = js(ST)
    check("rate_picker_opens", s.get("osd") and s.get("row") == "rate", s)
    for _ in range(6):
        key("KEY_LEFT")
    key("KEY_ENTER"); time.sleep(2.5)
    s = js(ST)
    check("rate_slow_down_0_5", (s.get("vs") or {}).get("r") == 0.5 and s.get("row") == "btn", s)
    key("KEY_ENTER"); time.sleep(1.2)
    key("KEY_RIGHT"); key("KEY_RIGHT"); key("KEY_ENTER"); time.sleep(2.5)
    s = js(ST)
    check("rate_back_to_1", (s.get("vs") or {}).get("r") == 1, s)
chdown(); time.sleep(2)  # 頻道▼ leaves fullscreen
s = js(ST)
check("chdown_exits_fs", not s.get("fs") and not s.get("native") and ("/video/" in s.get("url", "") or "/play/" in s.get("url", "")), s)
u0 = s.get("url")
key("KEY_RETURN"); time.sleep(2)
s = js(ST)
check("single_return_stays_on_play_page", s.get("url") == u0, s)

# player's own fullscreen request (what aliplayer does on the TV) → pseudo fullscreen, UI stays visible
r = js("(function(){var f=[].filter.call(document.querySelectorAll('iframe'),function(f){try{return f.contentDocument.querySelector('video')}catch(e){return false}})[0];if(!f)return 'cross-origin';var v=f.contentDocument.querySelector('video');(v.parentElement||v).requestFullscreen();return 'called'})()")
time.sleep(2.5)
s = js(ST)
if r == "called":
    check("player_native_fs_becomes_pseudo", s.get("fs") and not s.get("native"), s)
else:
    print("SKIP player_native_fs_becomes_pseudo (player frame is cross-origin; covered by e2e)", flush=True)
    chdown(); time.sleep(2)

# 下一集 from the control bar: next page comes back in fullscreen and fills the screen
s = js(ST)
nxt = js("window.__tvgimy.epLink(1)")
if s.get("fs") and isinstance(nxt, str):
    if not s.get("osd"):
        key("KEY_DOWN"); time.sleep(1.2)
    else:
        key("KEY_DOWN"); time.sleep(1.2)
    s = js(ST)
    if s.get("row") != "btn":
        key("KEY_DOWN"); time.sleep(1.2)
    for _ in range(4):
        key("KEY_RIGHT")
    key("KEY_ENTER"); time.sleep(25)
    s = js(ST)
    g = vgeo()
    check("next_episode_fs_fills", s.get("url", "").split("#")[0] == nxt.split("#")[0] and s.get("fs") and g and g["w"] * g["h"] >= 0.9 * 1920 * 1080, {"next": nxt, "s": s, "g": g})
else:
    print("SKIP next_episode (no link)", nxt, flush=True)

# ---- 0.2.9: watch history / resume / continue watching / end-of-episode countdown
s = js(ST)
if not s.get("fs"):
    chdown(); time.sleep(3)
for _ in range(8):
    if jsall(VSET % "300"): break
    key("KEY_PLAY"); time.sleep(2)
time.sleep(7)
hu = js("location.href.split('#')[0]")
js("(window.__tvgimy.histSave(true),1)")
h = js("window.__tvgimy.hist()[0]")
check("history_saved", isinstance(h, dict) and h.get("u") == hu and h.get("p", 0) >= 295, h)
js("location.reload()"); time.sleep(22)
s = js(ST)
t2 = (s.get("vs") or {}).get("t", 0)
check("reload_resumes_and_keeps_fs", t2 >= 290 and s.get("fs"), {"t": t2, "fs": s.get("fs"), "log": s.get("log")})
shot("03_resumed")
key("KEY_RED"); time.sleep(2)
chips = js("[].slice.call(document.querySelectorAll('#tvgimy-chrome .tg-chip')).map(function(e){return e.textContent})")
check("bar_continue_watching_chip", isinstance(chips, list) and any(c.startswith("▶ ") for c in chips), chips)
shot("04_bar_continue")
key("KEY_RETURN"); time.sleep(1.5)
nx = js("window.__tvgimy.epLink(1)")
if isinstance(nx, str):
    jsall(VSET % "v.duration-14"); time.sleep(5)  # countdown starts at 10 s left; Return must land before the end
    u0 = js("location.href")
    cd = js("window.__tvgimy.nextCd()")
    if cd is True: key("KEY_RETURN")
    check("end_shows_next_countdown", cd is True, cd)
    time.sleep(9)  # past the end: neither our countdown nor the site's own auto-next may move on
    check("return_cancels_countdown", js("window.__tvgimy.nextCd()") is False and js("location.href") == u0 and js("window.__tvgimy.state.fs"), js(ST))
    jsall(VSET % "v.duration/2"); time.sleep(3)
    nx = js("window.__tvgimy.epLink(1)"); u0 = js("location.href")
    jsall(VSET % "v.duration-6"); time.sleep(4)
    cd = js("window.__tvgimy.nextCd()")
    shot("05_next_countdown")  # slow (~4 s): the countdown may already have rolled on, same result
    key("KEY_ENTER"); time.sleep(25)
    s = js(ST); g = vgeo()
    check("countdown_ok_plays_next_fs", cd is True and s.get("url", "").split("#")[0] == nx.split("#")[0] and s.get("fs") and g and g["w"] * g["h"] >= 0.9 * 1920 * 1080, {"cd": cd, "s": s, "g": g})
    shot("06_next_episode_fs")
    hs = js("window.__tvgimy.hist()")
    check("finished_marked_done_next_link", isinstance(hs, list) and any(x.get("u") == u0.split("#")[0] and x.get("done") and x.get("nx") for x in hs), hs[:2] if isinstance(hs, list) else hs)
else:
    print("SKIP countdown (no next link)", nx, flush=True)
# 0.3.0: every show stays in 繼續觀看; skip intro (auto / button with the real OK key / learned from real ▶ presses)
# another show watched yesterday + a long binge of this one: the other show must stay
js("(function(){var a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]'),now=Date.now(),u=location.href.split('#')[0];a.push({u:location.origin+'/video/1-1.html',t:'測試劇 第1集',p:600,d:2800,at:now-86400000});for(var i=0;i<25;i++)a.push({u:u.replace(/(\d+)(\.html)$/,function(m,n,e){return (+n+100+i)+e}),t:'binge '+i,p:600,d:2800,at:now-3600000+i});localStorage.setItem('tvgimy.hist',JSON.stringify(a));window.__tvgimy.histSave(true);return 1})()")
time.sleep(1)
shows = js("window.__tvgimy._x.histShows().map(function(h){return h.t})")
mine = js("(function(){var m=location.pathname.match(/(\d+)/)[1];return window.__tvgimy.hist().filter(function(h){return h.u.indexOf('/'+m+'-')>0}).length})()")
check("continue_watching_keeps_shows", isinstance(shows, list) and "測試劇 第1集" in shows and isinstance(mine, int) and mine <= 3, {"shows": shows, "this_show_entries": mine})
js("(function(){var a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]');localStorage.setItem('tvgimy.hist',JSON.stringify(a.filter(function(h){return h.u.indexOf('/video/1-1.html')<0&&h.t.indexOf('binge')!==0})));return 1})()")
if not js("window.__tvgimy.state.fs"): chdown(); time.sleep(2)
STRIP = "(function(){addEventListener('beforeunload',function(){var u=location.href.split('#')[0],a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]');localStorage.setItem('tvgimy.hist',JSON.stringify(a.filter(function(h){return h.u!==u})))});return 1})()"
js("(function(){window.__tvgimy.skipSet({i:90,is:0,o:null});localStorage.setItem('tvgimy.autoskip','true');return 1})()")
js(STRIP); js("location.reload()"); time.sleep(9)
# the site's own player may restore a spot past the intro (gimyai: paused there): start from 0:03
s = js(ST)
early = js("(function(){var a=JSON.parse(localStorage.getItem('tvgimy.log')||'[]'),i=a.length-1;while(i>=0&&!(a[i].type==='loaded'&&/ top$/.test(a[i].detail)))i--;return a.slice(i).some(function(e){return e.type==='skipintro'})})()")
if early is not True and ((s.get("vs") or {}).get("t", 0) > 60 or (s.get("vs") or {}).get("p")):
    jsall(VSET % "3")  # (if it already skipped while the site restored its spot, pulling back would undo that)
time.sleep(6)
s = js(ST)
lg = js("JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-12).map(function(e){return e.type+' '+e.detail})")
check("intro_auto_skipped", (s.get("vs") or {}).get("t", 0) >= 85 and isinstance(lg, list) and "skipintro 90" in lg, {"vs": s.get("vs"), "log": lg})
js("(function(){localStorage.setItem('tvgimy.autoskip','false');return 1})()")
# an episode never played here: the site's own player would otherwise restore a spot past the intro
fresh = js("window.__tvgimy.epLink(1)")
js("(function(u){var a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]');localStorage.setItem('tvgimy.hist',JSON.stringify(a.filter(function(h){return h.u!==u})));return 1})(%s)" % json.dumps(fresh.split("#")[0]))
js("location.href=%s" % json.dumps(fresh)); pill = False; moved = False
for _ in range(30):
    time.sleep(1)
    pill = js("!!document.getElementById('tvgimy-skip')")
    if pill is True: break
    v = (js(ST) or {}).get("vs") or {}
    if not moved and v.get("d", 0) > 300 and (v.get("t", 0) > 60 or v.get("p")):
        jsall(VSET % "3"); moved = True  # the site restored a later spot / waits for play
key("KEY_ENTER"); time.sleep(4)
s = js(ST)
check("skip_intro_button_real_ok", pill is True and (s.get("vs") or {}).get("t", 0) >= 85, {"pill": pill, "url": fresh, "vs": s.get("vs")})
js("(function(){window.__tvgimy.skipSet({i:null,is:null,o:null});localStorage.setItem('tvgimy.autoskip','true');return 1})()")
js(STRIP); js("location.reload()"); time.sleep(20)
if not js("window.__tvgimy.state.fs"): js("window.__tvgimy.setFs(true)"); time.sleep(1)
jsall(VSET % "3"); time.sleep(3)
js("(function(){var t=window.__tvgimy;if(t.osd.on)t.onKey('keydown',10009,false);return 1})()"); time.sleep(1)
for _ in range(5): key("KEY_RIGHT")
time.sleep(6)
sk = js("window.__tvgimy.skip()")
check("intro_learned_from_real_keys", isinstance(sk, dict) and 30 <= (sk.get("i") or 0) <= 90, {"skip": sk, "log": js(ST).get("log")})
# leave no test traces: this show's marks, the setting, the test show's history
js("(function(){var k=location.host+':'+(location.pathname.match(/(\d+)/)||[])[1];var a=JSON.parse(localStorage.getItem('tvgimy.skip')||'{}');delete a[k];localStorage.setItem('tvgimy.skip',JSON.stringify(a));localStorage.removeItem('tvgimy.autoskip');return k})()")
js("(function(){var t=window.__tvgimy;if(t.state.fs)t.setFs(false);if(t.state.mode!=='focus')t.setMode('focus');return 1})()")
TESTSHOW = js("(function(){var m=location.pathname.match(/(\d+)/);return location.host+':'+(m&&m[1])})()")
js("(function(id){var a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]');localStorage.setItem('tvgimy.hist',JSON.stringify(a.filter(function(h){var m=h.u.match(/^https?:\/\/([^\/]+)\/(?:video|play|vod)\/(\d+)/);return !m||m[1]+':'+m[2]!==id})));return 1})(%s)" % json.dumps(TESTSHOW))
if isinstance(USER, dict):  # give the viewer back their own speed / cursor preference
    js("(function(u){if(u.rate!==null)localStorage.setItem('tvgimy.rate',u.rate);if(u.mode!==null)localStorage.setItem('tvgimy.mode',u.mode);return 1})(%s)" % json.dumps(USER))

fails = [k for k, v in res.items() if not v]
print("RESULT", "ALL PASS" if not fails else "FAIL: " + ", ".join(fails))
