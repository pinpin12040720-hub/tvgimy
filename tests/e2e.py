"""End-to-end check of dist/tvgimy.js on the real sites, in desktop Chromium posing as the TV.

NOT a TV test: Playwright Chromium is much newer than Tizen 5.5's Chromium 69, and keys are emulated.
usage: python -I tests/e2e.py <site-url> <outdir> [--dns 76.76.2.2]
"""
import json, os, sys, time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOD = open(os.path.join(ROOT, "dist", "loader.js" if "--loader" in sys.argv else "tvgimy.js"), encoding="utf-8").read()
UA = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36 (KHTML, like Gecko) 69.0.3497.106.1/5.5 TV Safari/537.36"
site, out = sys.argv[1], sys.argv[2]
LATE = "--late" in sys.argv  # TizenBrew evaluateScriptOnDocumentStart=false: Runtime.evaluate per context, after creation
dns_srv = sys.argv[sys.argv.index("--dns") + 1] if "--dns" in sys.argv else None
os.makedirs(out, exist_ok=True)
base = ".".join(urlparse(site).hostname.split(".")[-2:])
res = {"site": site, "dns": dns_srv, "checks": {}, "navs": [], "popups": [], "foreign_main_navs": []}
cache = {}


def dns_blocked(h):
    if not dns_srv or not h:
        return False
    if h not in cache:
        import dns.resolver
        r = dns.resolver.Resolver(configure=False); r.nameservers, r.lifetime = [dns_srv], 4
        try:
            ans = [a.to_text() for a in r.resolve(h, "A")]
            cache[h] = (not ans) or all(a in ("0.0.0.0", "127.0.0.1") for a in ans)
        except dns.resolver.NoAnswer:
            cache[h] = False
        except Exception:
            cache[h] = True
    return cache[h]


def check(name, ok, detail=""):
    res["checks"][name] = {"ok": bool(ok), "detail": detail}
    print(("PASS " if ok else "FAIL ") + name + ("  " + str(detail) if detail else ""), flush=True)


def tvkey(page, code, typ="both"):
    js = "([c,t])=>{function f(type){const e=new KeyboardEvent(type,{bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{get:()=>c});Object.defineProperty(e,'which',{get:()=>c});window.dispatchEvent(e)} if(t!=='up')f('keydown'); if(t!=='down')f('keyup');}"
    page.evaluate(js, [code, typ])


def vstate(page):
    best = None
    for fr in page.frames:
        try:
            r = fr.evaluate("()=>{const v=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];return v?{t:v.currentTime,p:v.paused,rs:v.readyState,src:(v.currentSrc||'').slice(0,60)}:null}")
            if r and (best is None or r["rs"] > best["rs"] or r["t"] > best["t"]):
                best = dict(r, frame=fr.url[:60])
        except Exception:
            pass
    return best


def long_enter(page):
    page.keyboard.down("Enter"); time.sleep(0.9); page.keyboard.up("Enter"); time.sleep(0.3)


def bar_open(page):
    page.evaluate("()=>{window.__kc=[];window.addEventListener('keydown',e=>window.__kc.push(e.keyCode+(e.repeat?'r':'')),true)}")
    long_enter(page)
    st = page.evaluate("()=>{const c=document.getElementById('tvgimy-chrome');return {d:c?getComputedStyle(c).display:null,bar:window.__tvgimy&&window.__tvgimy.state.bar,menu:window.__tvgimy&&window.__tvgimy.state.menu,ae:document.activeElement&&document.activeElement.tagName,hf:document.hasFocus(),v:window.__tvgimy&&window.__tvgimy.version,ld:!!window.__tvgimyLoader}}")
    if st["d"] != "block":
        print("DEBUG bar_open", st, page.url, page.evaluate("()=>window.__tvgimy.keyDbg()"), flush=True)
        page.evaluate("()=>window.__tvgimy.onKey('keydown',13,false)"); time.sleep(0.9)
        print("DEBUG direct", page.evaluate("()=>({bar:window.__tvgimy.state.bar,el:!!document.getElementById('tvgimy-chrome'),ui:!!document.getElementById('tvgimy-ui'),uis:document.querySelectorAll('#tvgimy-ui').length})"), flush=True)
    return st["d"] == "block"


def bar_keys(page, *keys):
    for k in keys:
        page.keyboard.press(k); time.sleep(0.08)


def open_menu(page):
    bar_open(page); bar_keys(page, "ArrowRight", "ArrowRight"); short_enter(page); time.sleep(0.4)  # ⋮


def menu_pick(page, prefix):
    labels = page.evaluate("()=>window.__tvgimy.menuLabels()")
    idx = next((i for i, l in enumerate(labels) if l.strip().lstrip("●▶★☆　 ").startswith(prefix) or l.startswith(prefix)), None)
    if idx is None:
        return False
    for _ in range(idx):
        page.keyboard.press("ArrowDown"); time.sleep(0.05)
    short_enter(page); time.sleep(0.5)
    return True


def short_enter(page):
    page.keyboard.down("Enter"); time.sleep(0.12); page.keyboard.up("Enter")


def wait_nav(page, pred, timeout=20):
    try:
        page.wait_for_url(lambda u: pred(u), timeout=timeout * 1000, wait_until="commit")
        try: page.wait_for_function("()=>window.__tvgimy && document.getElementById('tvgimy-ui')", timeout=20000)
        except Exception: pass
        return True
    except Exception:
        return False


def focus_first(page, pattern):
    return page.evaluate("""(p)=>{const re=new RegExp(p);const a=[...document.querySelectorAll('a[href]')].find(x=>re.test(x.getAttribute('href'))&&x.getBoundingClientRect().width>20);
      if(!a) return null; a.scrollIntoView({block:'center'}); window.__tvgimy.moveFocus('D'); // init ring
      // walk focus to this element via the module's own setFocus path
      return a.href;}""", pattern)


with sync_playwright() as p:
    b = p.chromium.launch(headless=True, args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(user_agent=UA, viewport={"width": 1920, "height": 1080}, locale="zh-TW")
    ctx.add_init_script("Object.defineProperty(navigator,'webdriver',{get:()=>undefined});Object.defineProperty(navigator,'platform',{get:()=>'Linux armv7l'})")
    if not LATE:
        ctx.add_init_script(MOD)  # == TizenBrew Page.addScriptToEvaluateOnNewDocument
    if dns_srv:
        def route(r):
            h = urlparse(r.request.url).hostname
            return r.abort("namenotresolved") if dns_blocked(h) else r.continue_()
        ctx.route("**/*", route)
    if "--loader" in sys.argv and "--remote" not in sys.argv:  # serve the local build at the loader's URL
        LOCAL = open(os.path.join(ROOT, "dist", "tvgimy.js"), encoding="utf-8").read()
        ctx.route("https://raw.githubusercontent.com/pinpin12040720-hub/tvgimy/**", lambda r: r.fulfill(status=200, body=LOCAL, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "text/plain; charset=utf-8"}))
    T0 = time.time()
    def on_popup(pg):
        try: op = pg.opener().url if pg.opener() else None
        except Exception: op = None
        res["popups"].append({"t": round(time.time() - T0, 1), "url": pg.url, "opener": op})
        try: pg.wait_for_load_state("commit", timeout=5000); res["popups"][-1]["final"] = pg.url
        except Exception: pass
    page = ctx.new_page()
    if LATE:
        def late(fr):
            try: fr.evaluate(MOD)
            except Exception: pass
        page.on("domcontentloaded", lambda _: late(page.main_frame))
        page.on("frameattached", lambda fr: fr.wait_for_load_state("domcontentloaded") or late(fr))
        page.on("framenavigated", lambda fr: None if fr == page.main_frame else late(fr))
    ctx.on("page", on_popup)  # after our own tab, so only real popups count

    def on_nav(fr):
        if fr == page.main_frame:
            res["navs"].append(fr.url)
            h = urlparse(fr.url).hostname or ""
            if fr.url.startswith("http") and not h.endswith(base) and not h.endswith(("gimytv.biz", "gimyai.tw")):
                res["foreign_main_navs"].append(fr.url)
    page.on("framenavigated", on_nav)

    # 1. home + module loaded
    page.goto(site, wait_until="domcontentloaded", timeout=60000); time.sleep(5)
    info = page.evaluate("()=>window.__tvgimy?{v:window.__tvgimy.version,top:window.__tvgimy.isTop,ui:!!document.getElementById('tvgimy-ui')}:null")
    check("module_loaded_top", info and info["top"] and info["ui"], info)
    page.screenshot(path=f"{out}/1_home.png")

    # 1b. Return on the first page (劇迷 TV opens the site with location.replace) → app exit signal, stays put
    cons = []
    page.on("console", lambda m: cons.append(m.text))
    # (this tab has about:blank behind the site; history.length never shrinks, so on the TV "nothing
    # behind" looks like history.back() doing nothing — emulate exactly that)
    page.evaluate("history.back=function(){}"); u0 = page.url
    page.keyboard.press("Escape"); page.wait_for_timeout(1500)  # (time.sleep would hold back console events)
    check("return_on_first_page_exits", "__tvgimy_exit__" in cons and page.url == u0, {"cons": [c for c in cons if "tvgimy" in c][-3:], "url": page.url})
    page.evaluate("(delete history.back, 1)")

    # 2. focus mode navigation with arrows
    for k in ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowDown"]:
        page.keyboard.press(k); time.sleep(0.25)
    f = page.evaluate("()=>{const e=window.__tvgimy.getFocus();const r=document.getElementById('tvgimy-ring');return e?{tag:e.tagName,href:e.href||'',ring:r.style.display}:null}")
    check("focus_moves_with_arrows", f and f["ring"] == "block", f)
    page.screenshot(path=f"{out}/2_focus.png")

    # 3. Enter on a detail card -> same-site detail page, no foreign nav
    detail_re = r"/(voddetail|detail)/\d+"
    CARD = int(sys.argv[sys.argv.index("--card") + 1]) if "--card" in sys.argv else 0  # skip cards whose video source is down
    href = page.evaluate("""([p,n])=>{const re=new RegExp(p);const a=[...document.querySelectorAll('a[href]')].filter(x=>re.test(x.getAttribute('href'))&&x.getBoundingClientRect().width>40)[n];
        if(!a) return null; a.scrollIntoView({block:'center'}); return a.href}""", [detail_re, CARD])
    # bring module focus onto it with arrows from nearest: simplest is to call moveFocus until focus==a (bounded)
    ok = False
    if href:
        page.evaluate("(h)=>{const a=[...document.querySelectorAll('a[href]')].find(x=>x.href===h); window.__tvgimy._t=a;}", href)
        for _ in range(40):
            if page.evaluate("()=>window.__tvgimy.getFocus()===window.__tvgimy._t"):
                ok = True; break
            # steer toward target
            d = page.evaluate("""()=>{const f=window.__tvgimy.getFocus(),t=window.__tvgimy._t;if(!f)return 'ArrowDown';const a=f.getBoundingClientRect(),b=t.getBoundingClientRect();
                const dy=(b.top+b.bottom)/2-(a.top+a.bottom)/2, dx=(b.left+b.right)/2-(a.left+a.right)/2;
                if(Math.abs(dy)>a.height/2) return dy>0?'ArrowDown':'ArrowUp'; return dx>0?'ArrowRight':'ArrowLeft'}""")
            page.keyboard.press(d); time.sleep(0.15)
    check("focus_reaches_card", ok, href)
    n0 = len(res["navs"])
    short_enter(page)
    went = wait_nav(page, lambda u: "detail" in u)
    time.sleep(3)
    check("enter_opens_detail", went, page.url)
    page.screenshot(path=f"{out}/3_detail.png")

    # 4. detail -> play page (Enter on first episode link)
    play_re = r"/(video|play)/\d+-\d+"
    href = page.evaluate("""(p)=>{const re=new RegExp(p);const a=[...document.querySelectorAll('a[href]')].find(x=>re.test(x.getAttribute('href'))&&x.getBoundingClientRect().width>20);
        if(!a) return null; a.scrollIntoView({block:'center'}); window.__tvgimy._t=a; return a.href}""", play_re)
    ok = False
    if href:
        for _ in range(60):
            if page.evaluate("()=>window.__tvgimy.getFocus()===window.__tvgimy._t"):
                ok = True; break
            d = page.evaluate("""()=>{const f=window.__tvgimy.getFocus(),t=window.__tvgimy._t;if(!f)return 'ArrowDown';const a=f.getBoundingClientRect(),b=t.getBoundingClientRect();
                const dy=(b.top+b.bottom)/2-(a.top+a.bottom)/2, dx=(b.left+b.right)/2-(a.left+a.right)/2;
                if(Math.abs(dy)>a.height/2) return dy>0?'ArrowDown':'ArrowUp'; return dx>0?'ArrowRight':'ArrowLeft'}""")
            page.keyboard.press(d); time.sleep(0.15)
    check("focus_reaches_episode", ok, href)
    short_enter(page)
    went = wait_nav(page, lambda u: "/video/" in u or "/play/" in u)
    check("enter_opens_play", went, page.url)

    # 5. video appears (any frame), play, auto/pseudo fullscreen
    vid = None
    for _ in range(50):
        for fr in page.frames:
            try:
                if fr.evaluate("()=>!!document.querySelector('video')"):
                    vid = fr; break
            except Exception:
                pass
        if vid: break
        time.sleep(0.5)
    check("video_present", vid is not None, vid.url if vid else "")
    page.screenshot(path=f"{out}/4_play.png")
    if vid:
        for _ in range(30):
            try:
                if vid.evaluate("()=>document.querySelector('video').readyState>=2"): break
            except Exception: pass
            time.sleep(0.5)
        tvkey(page, 415)  # MediaPlay
        s0 = vstate(page); time.sleep(8); s1 = vstate(page)
        check("video_plays", s1 and s0 and s1["t"] > s0["t"] + 1, f"{s0} -> {s1}")
        fs = page.evaluate("()=>document.documentElement.classList.contains('tvgimy-fs')")
        check("no_auto_fullscreen", not fs)
        # the player asks for native fullscreen (TV aliplayer does) → must become our pseudo fullscreen
        for fr in page.frames:
            try: fr.evaluate("()=>{const v=document.querySelector('video');if(v&&v.clientWidth>0){(v.parentElement||v).requestFullscreen();}}")
            except Exception: pass
        time.sleep(1)
        st = page.evaluate("()=>({fs:window.__tvgimy.state.fs,native:!!(document.fullscreenElement||document.webkitFullscreenElement)})")
        check("native_fs_becomes_pseudo", st["fs"] and not st["native"], st)
        page.keyboard.press("PageUp"); time.sleep(0.4)  # ChannelUp in fullscreen → cursor visible
        st = page.evaluate("()=>{const c=document.getElementById('tvgimy-cursor');const r=c.getBoundingClientRect();const e=document.elementFromPoint(r.left+3,r.top+3);return {m:window.__tvgimy.state.mode,d:getComputedStyle(c).display}}")
        check("fs_chup_cursor", st["m"] == "cursor" and st["d"] == "block", st)
        y0 = page.evaluate("()=>window.__tvgimy.cursor.y")
        for _ in range(3): page.keyboard.press("ArrowUp")
        time.sleep(0.3)
        y1 = page.evaluate("()=>window.__tvgimy.cursor.y")
        check("fs_cursor_moves_right_after_entering", y1 < y0 - 10, {"y0": y0, "y1": y1, "osd": page.evaluate("()=>window.__tvgimy.osd.on")})
        page.keyboard.press("PageUp"); time.sleep(0.3)
        page.keyboard.press("PageDown"); time.sleep(0.5)  # leave fullscreen again; flow below re-enters
        fs = page.evaluate("()=>document.documentElement.classList.contains('tvgimy-fs')")
        # speed via menu: long OK → 播放倍速 → 1.5x
        open_menu(page)
        ok = menu_pick(page, "播放倍速") and menu_pick(page, "1.5x")
        time.sleep(1)
        rate = None
        for fr in page.frames:
            try:
                r = fr.evaluate("()=>{const v=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];return v&&v.clientWidth>0?v.playbackRate:null}")
                if r: rate = r
            except Exception: pass
        check("speed_1_5x", ok and rate == 1.5, f"picked={ok} rate={rate}")
        if not fs:
            page.keyboard.press("PageDown"); time.sleep(1)  # == ChannelDown
        # aliplayer on the TV centres its video with translate(-50%,-50%); our fill must neutralise it
        for fr in page.frames:
            try:
                fr.evaluate("()=>{if(!document.querySelector('video'))return;const s=document.createElement('style');s.textContent='video{transform:translate(-50%,-50%)}';document.head.appendChild(s)}")
            except Exception:
                pass
        time.sleep(0.5)
        # geometry of the largest video in top-page coordinates
        geo = None
        for fr in page.frames:
            try:
                r = fr.evaluate("()=>{const v=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];if(!v)return null;const r=v.getBoundingClientRect();const W=innerWidth,H=innerHeight;const vw=Math.max(0,Math.min(r.right,W)-Math.max(r.left,0)),vh=Math.max(0,Math.min(r.bottom,H)-Math.max(r.top,0));return {w:vw,h:vh,l:r.left,t:r.top}}")
                if r and (not geo or r["w"] * r["h"] > geo["w"] * geo["h"]):
                    geo = r
            except Exception:
                pass
        fs = page.evaluate("()=>document.documentElement.classList.contains('tvgimy-fs')")
        cover = (geo["w"] * geo["h"]) / (1920 * 1080) if geo else 0
        check("pseudo_fullscreen", fs and cover > 0.9, f"fs={fs} video={geo} cover={cover:.2f}")
        page.screenshot(path=f"{out}/5_fullscreen.png")
        tA = vid.evaluate("()=>document.querySelector('video').currentTime")
        page.keyboard.press("ArrowRight"); time.sleep(1.5)
        tB = vid.evaluate("()=>document.querySelector('video').currentTime")
        check("fs_right_seeks", tB > tA + 8, f"{tA:.1f}->{tB:.1f}")
        O = "()=>{const t=window.__tvgimy,o=document.getElementById('tvgimy-osd');return {on:t.osd.on,row:t.osd.row,idx:t.osd.idx,disp:getComputedStyle(o).display,time:o.querySelector('.tg-o-time').textContent,vs:t.vs(),m:t.state.mode,fs:t.state.fs,c:getComputedStyle(document.getElementById('tvgimy-cursor')).display,btns:[...o.querySelectorAll('.tg-o-b')].map(x=>x.textContent)}}"
        st = page.evaluate(O)
        check("osd_shows_progress", st["on"] and st["disp"] == "block" and st["vs"]["d"] > 0 and "/" in st["time"], st)
        page.screenshot(path=f"{out}/5a_osd.png")
        short_enter(page); time.sleep(1)
        paused = vid.evaluate("()=>document.querySelector('video').paused")
        check("fs_enter_pauses", paused)
        page.keyboard.press("ArrowDown"); time.sleep(0.4)
        st = page.evaluate(O)
        check("osd_button_row", st["on"] and st["row"] == "btn" and st["idx"] == 1 and st["vs"]["p"], st)
        # 倍速 opens a picker: ◀ down to 0.5x, OK
        page.keyboard.press("ArrowRight"); page.keyboard.press("ArrowRight"); time.sleep(0.2); short_enter(page); time.sleep(0.4)
        st = page.evaluate(O)
        check("osd_rate_picker_opens", st["row"] == "rate" and "0.5x" in st["btns"], st)
        for _ in range(10): page.keyboard.press("ArrowLeft")
        short_enter(page); time.sleep(1)
        rate = vid.evaluate("()=>document.querySelector('video').playbackRate")
        st = page.evaluate(O)
        check("osd_rate_slow_down", rate == 0.5 and st["row"] == "btn", {"rate": rate, "row": st["row"]})
        page.evaluate("()=>localStorage.setItem('tvgimy.rate','1')"); vid.evaluate("()=>{const v=document.querySelector('video');v.playbackRate=1}")
        # 游標 button: cursor stays on; Return only toggles the bar (never leaves fullscreen or cursor mode)
        for _ in range(3): page.keyboard.press("ArrowRight")
        time.sleep(0.2); short_enter(page); time.sleep(0.6)
        st = page.evaluate(O)
        check("fs_cursor_button", st["m"] == "cursor" and st["fs"] and st["c"] == "block" and not st["on"], st)
        page.screenshot(path=f"{out}/5b_fs_cursor.png")
        page.keyboard.press("Escape"); time.sleep(0.5)
        st = page.evaluate(O)
        check("return_shows_osd_keeps_cursor", st["m"] == "cursor" and st["fs"] and st["on"] and st["c"] == "none", st)
        page.keyboard.press("Escape"); time.sleep(0.4)
        st = page.evaluate(O)
        check("return_hides_osd_cursor_back", st["m"] == "cursor" and st["fs"] and not st["on"] and st["c"] == "block", st)
        for _ in range(5): page.keyboard.press("Escape"); time.sleep(0.3)
        st = page.evaluate(O)
        check("many_returns_stay_fullscreen", st["fs"] and st["m"] == "cursor" and ("/video/" in page.url or "/play/" in page.url), {"st": st, "url": page.url})
        page.keyboard.press("PageUp"); time.sleep(0.3)  # 頻道▲ turns the cursor off
        print("INFO next_episode", page.evaluate("()=>window.__tvgimy.epLink(1)"), flush=True)
        page.keyboard.press("PageDown"); time.sleep(1)  # 頻道▼ leaves fullscreen
        fs = page.evaluate("()=>document.documentElement.classList.contains('tvgimy-fs')")
        check("chdown_exits_fullscreen", not fs)
        u0 = page.url
        page.keyboard.press("Escape"); time.sleep(1)
        check("single_return_stays_on_play_page", page.url == u0, page.url)
        # 下一集 from the fullscreen control bar: next page opens and comes back in fullscreen
        nxt = page.evaluate("()=>window.__tvgimy.epLink(1)")
        if nxt:
            page.keyboard.press("PageDown"); time.sleep(1)
            page.keyboard.press("ArrowDown"); time.sleep(0.2)
            for _ in range(4): page.keyboard.press("ArrowRight")
            time.sleep(0.2); short_enter(page)
            went = wait_nav(page, lambda u: u.split("#")[0] == nxt.split("#")[0], 25)
            refs = False
            for _ in range(30):
                time.sleep(1)
                try:
                    if page.evaluate("()=>window.__tvgimy&&window.__tvgimy.state.fs"): refs = True; break
                except Exception: pass
            check("next_episode_keeps_fs", went and refs, f"went={went} fs={refs} url={page.url}")
            time.sleep(3)
            geo2 = None
            for fr in page.frames:
                try:
                    r = fr.evaluate("()=>{const v=document.querySelector('video');if(!v)return null;const r=v.getBoundingClientRect();return {w:Math.min(r.right,innerWidth)-Math.max(r.left,0),h:Math.min(r.bottom,innerHeight)-Math.max(r.top,0)}}")
                    if r and (not geo2 or r["w"] * r["h"] > geo2["w"] * geo2["h"]): geo2 = r
                except Exception: pass
            check("next_episode_fills_screen", geo2 and geo2["w"] * geo2["h"] > 0.9 * 1920 * 1080, geo2)
            if not res["checks"]["next_episode_fills_screen"]["ok"]:
                for fr in page.frames:
                    try:
                        print("DIAG", fr.url[:70], fr.evaluate("()=>({fs:document.documentElement.className,v:[...document.querySelectorAll('video')].map(v=>{const r=v.getBoundingClientRect();return [r.left,r.top,r.width,r.height,v.hasAttribute('data-tvgimy-fs'),getComputedStyle(v).position]}),f:[...document.querySelectorAll('iframe')].map(f=>{const r=f.getBoundingClientRect();return [f.src.slice(0,50),r.left,r.top,r.width,r.height,f.hasAttribute('data-tvgimy-fs')]}),fill:(document.getElementById('tvgimy-fill')||{}).textContent?1:0,mod:!!window.__tvgimy})"), flush=True)
                    except Exception as e: print("DIAG err", fr.url[:60], e)
            try: page.evaluate("()=>window.__tvgimy.setFs(false)")
            except Exception: pass
        # watch history: leave a page at 5:00, come back → resumes there; shows in 繼續觀看
        def vframe():
            for fr in page.frames:
                try:
                    if fr.evaluate("()=>{const v=document.querySelector('video');return !!v&&v.clientWidth>200&&v.duration>300}"): return fr
                except Exception: pass
            return None
        tvkey(page, 415); vf = None
        for _ in range(30):
            vf = vframe()
            if vf: break
            time.sleep(1)
        if vf:
            vf.evaluate("()=>{const v=document.querySelector('video');v.currentTime=300;v.play()}"); time.sleep(3)
            hu = page.url.split("#")[0]
            page.reload(wait_until="domcontentloaded"); time.sleep(3)
            tvkey(page, 415); t2 = 0
            for _ in range(25):
                time.sleep(0.5)
                vf = vframe()
                try: t2 = vf.evaluate("()=>document.querySelector('video').currentTime") if vf else 0
                except Exception: t2 = 0
                if t2 > 280: break
            page.screenshot(path=f"{out}/6a_resume_toast.png")
            hist = page.evaluate("()=>window.__tvgimy.hist()")
            check("resume_from_history", t2 > 280, {"t": t2, "hist": hist[:2]})
            check("history_recorded", any(h["u"] == hu and h["p"] >= 290 for h in hist), hist[:2])
            bar_open(page); time.sleep(0.5); page.screenshot(path=f"{out}/6c_bar_continue.png"); page.keyboard.press("Escape"); time.sleep(0.4)
            open_menu(page)
            labels = page.evaluate("()=>window.__tvgimy.menuLabels()")
            ok = menu_pick(page, "繼續觀看"); time.sleep(0.3)
            lab2 = page.evaluate("()=>window.__tvgimy.menuLabels()")
            page.screenshot(path=f"{out}/6b_continue_menu.png")
            check("continue_watching_menu", ok and any(x.startswith("▶ ") and ("5:0" in x or "4:5" in x) for x in lab2), lab2[:3])
            page.keyboard.press("Escape"); time.sleep(0.2); page.keyboard.press("Escape"); time.sleep(0.3)
            # end of episode: countdown → 返回 cancels; second time it rolls on to the next episode
            nx = page.evaluate("()=>window.__tvgimy.epLink(1)")
            if nx:
                END = "()=>{const v=document.querySelector('video');v.currentTime=v.duration-2;v.play()}"
                vf = vframe(); (vframe() or vf).evaluate("()=>{const v=document.querySelector('video');v.currentTime=v.duration/2;v.play()}"); time.sleep(16)  # countdown needs >=15 s of real playback on the page
                cd = False
                for _ in range(20):  # HLS near the end often stalls in headless Chromium: retry
                    try: (vframe() or vf).evaluate(END)
                    except Exception: pass
                    time.sleep(1.5)
                    if page.evaluate("()=>window.__tvgimy.nextCd()"): cd = True; break
                if not cd: print("DIAG cd1", page.evaluate("()=>({vs:window.__tvgimy.vs(),log:JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-5)})"), vstate(page), flush=True)
                page.screenshot(path=f"{out}/6_next_countdown.png")
                check("end_shows_next_countdown", cd)
                u0 = page.url
                page.keyboard.press("Escape"); time.sleep(5)
                check("return_cancels_countdown", not page.evaluate("()=>window.__tvgimy.nextCd()") and page.url == u0, page.url)
                # fresh page, end again; OK = play the next one now
                page.reload(wait_until="domcontentloaded"); time.sleep(3); tvkey(page, 415)
                for _ in range(20):
                    vf = vframe()
                    if vf: break
                    time.sleep(1)
                (vframe() or vf).evaluate("()=>{const v=document.querySelector('video');v.currentTime=v.duration/2;v.play()}"); time.sleep(16)  # countdown needs >=15 s of real playback on the page
                cd = False
                for _ in range(20):
                    time.sleep(1.5)
                    try: vf = vframe(); vf and vf.evaluate(END)
                    except Exception: pass
                    if page.evaluate("()=>!!window.__tvgimy&&window.__tvgimy.nextCd()"): cd = True; break
                short_enter(page)
                went = wait_nav(page, lambda u: u.split("#")[0] == nx.split("#")[0], 20)
                check("countdown_plays_next", cd and went, {"cd": cd, "url": page.url})
                if not went:
                    print("DIAG cd", page.evaluate("()=>({cd:window.__tvgimy.nextCd(),vs:window.__tvgimy.vs(),log:JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-8)})"), vstate(page), flush=True)
                time.sleep(4)
                hs = page.evaluate("()=>window.__tvgimy.hist()")
                check("finished_episode_marked_done", any(h["u"] == u0.split("#")[0] and h["done"] and h.get("nx") for h in hs), hs[:2])
                # 0.3.0: one show's binge keeps the other shows; per-site stores merge; old near-end entries count as watched
                r = page.evaluate("""()=>{const T=window.__tvgimy._x,now=Date.now();
                  const a=[];for(let i=1;i<=20;i++)a.push({u:'https://x.biz/video/1-'+i+'.html',t:'A '+i,p:600,d:2800,at:now-i*1000});
                  a.push({u:'https://x.biz/video/2-5.html',t:'B 5',p:600,d:2800,at:now-99999});
                  const pr=T.histPrune(a.slice());
                  const m=T.merge.hist([{u:'https://x.biz/video/3-1.html',p:50,d:2800,at:now}],[{u:'https://y.tw/play/4-1-1.html',p:70,d:2800,at:now-5}]);
                  return {b:pr.some(h=>h.u.indexOf('/2-5')>0),a:pr.filter(h=>h.u.indexOf('/1-')>0).length,m:m.length}}""")
                check("hist_keeps_other_shows", r["b"] and r["a"] == 3, r)
                check("hist_merges_across_sites", r["m"] == 2, r)
                r = page.evaluate("""()=>{const k='tvgimy.hist',old=localStorage.getItem(k);
                  localStorage.setItem(k,JSON.stringify([{u:'https://x.biz/video/9-38.html',t:'C 38',p:2630,d:2804,at:Date.now(),done:false}]));
                  const h=window.__tvgimy._x.histShows()[0];localStorage.setItem(k,old);return h}""")
                check("old_near_end_counts_as_watched", r and r["done"] and r["nx"] == "https://x.biz/video/9-39.html", r)
                # intro skip: mark 1:30 for this show, reopen, play from the start → jumps to 1:30
                try: page.evaluate("()=>window.__tvgimy.setFs(false)")
                except Exception: pass
                def reopen_at(t, always=False):
                    page.evaluate("()=>addEventListener('beforeunload',()=>{const u=location.href.split('#')[0],a=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]');localStorage.setItem('tvgimy.hist',JSON.stringify(a.filter(h=>h.u!==u)))})")
                    page.reload(wait_until="domcontentloaded"); time.sleep(3); tvkey(page, 415)
                    for _ in range(20):
                        if vframe(): break
                        time.sleep(1)
                    time.sleep(1)
                    # only pull it back if the site's player restored a later spot (the module may already have skipped)
                    try: vframe().evaluate("([t,a])=>{const v=document.querySelector('video');if(a||v.currentTime>30&&v.currentTime<80||v.currentTime>100)v.currentTime=t;v.play()}", [t, always])
                    except Exception as e: print("DIAG reopen", e)
                def vt():
                    try: return vframe().evaluate("()=>document.querySelector('video').currentTime")
                    except Exception: return -1
                page.evaluate("()=>{window.__tvgimy.skipSet({i:90,is:0,o:null});localStorage.setItem('tvgimy.autoskip','true')}")
                reopen_at(2); t3 = -1
                for _ in range(20):
                    time.sleep(0.5); t3 = vt()
                    if t3 >= 85: break
                page.screenshot(path=f"{out}/7a_intro_skipped.png")
                check("intro_auto_skipped", t3 >= 85 and page.evaluate("()=>window.__tvgimy.introDone()"), {"t": t3, "log": page.evaluate("()=>JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-4).map(e=>e.type+' '+e.detail)")})
                if t3 < 85: print("DIAG intro", page.evaluate("()=>({skip:window.__tvgimy.skip(),done:window.__tvgimy.introDone(),vs:window.__tvgimy.vs(),as:localStorage.getItem('tvgimy.autoskip'),u:location.href,log:JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-14).map(e=>e.type+' '+e.detail)})"), flush=True)
                page.evaluate("()=>localStorage.setItem('tvgimy.autoskip','false')")
                reopen_at(2, True); pill = False
                for _ in range(16):
                    time.sleep(0.5)
                    if page.evaluate("()=>!!document.getElementById('tvgimy-skip')"): pill = True; break
                page.screenshot(path=f"{out}/7b_skip_pill.png")
                short_enter(page); t4 = -1
                for _ in range(12):
                    time.sleep(0.5); t4 = vt()
                    if t4 >= 85: break
                check("skip_intro_button_ok", pill and t4 >= 85, {"pill": pill, "t": t4})
                if not pill: print("DIAG pill", page.evaluate("()=>({skip:window.__tvgimy.skip(),done:window.__tvgimy.introDone(),vs:window.__tvgimy.vs(),as:localStorage.getItem('tvgimy.autoskip'),log:JSON.parse(localStorage.getItem('tvgimy.log')||'[]').slice(-8).map(e=>e.type+' '+e.detail)})"), flush=True)
                # learn the intro from ▶▶ presses in fullscreen
                page.evaluate("()=>{window.__tvgimy.skipSet({i:null,is:null,o:null});localStorage.setItem('tvgimy.autoskip','true')}")
                reopen_at(3, True); time.sleep(2)
                page.evaluate("()=>window.__tvgimy.setFs(true)"); time.sleep(1)
                for _ in range(5): page.keyboard.press("ArrowRight"); time.sleep(0.25)
                time.sleep(6)
                sk = page.evaluate("()=>window.__tvgimy.skip()")
                page.screenshot(path=f"{out}/7c_intro_learned.png")
                check("intro_learned_from_seeks", sk and 35 <= (sk.get("i") or 0) <= 75 and sk.get("is") == 0, sk)
                # 下一集 in the credits → remembers the outro, episode counts as watched
                u5 = page.url.split("#")[0]
                try: vframe().evaluate("()=>{const v=document.querySelector('video');v.currentTime=v.duration-150;v.play()}")
                except Exception: pass
                time.sleep(3)
                nx2 = page.evaluate("()=>window.__tvgimy.epLink(1)")
                if nx2:
                    page.evaluate("()=>window.__tvgimy.goEp(1)")
                    wait_nav(page, lambda u: u.split("#")[0] == nx2.split("#")[0], 20); time.sleep(2)
                    r = page.evaluate("(u)=>{const s=JSON.parse(localStorage.getItem('tvgimy.skip')||'{}'),h=JSON.parse(localStorage.getItem('tvgimy.hist')||'[]').find(x=>x.u===u);return {skip:s,h:h}}", u5)
                    ok = any(abs((v.get("o") or 0) - 150) < 15 for v in r["skip"].values()) and r["h"] and r["h"]["done"]
                    check("outro_learned_from_next", ok, r)
                page.evaluate("()=>{localStorage.removeItem('tvgimy.skip');localStorage.removeItem('tvgimy.autoskip');window.__tvgimy.setFs(false)}")
                try: page.evaluate("()=>window.__tvgimy.setFs(false)")
                except Exception: pass
        else:
            check("resume_from_history", False, "no video")
        # favorites: add this play page, then it shows in the list
        play_url = page.url
        opened = bar_open(page)
        page.screenshot(path=f"{out}/6_chrome_bar.png")
        check("chrome_bar_opens", opened)
        bar_keys(page, "ArrowRight"); short_enter(page); time.sleep(0.3)  # ☆
        favs = page.evaluate("()=>JSON.parse(localStorage.getItem('tvgimy.fav')||'[]')")
        page.keyboard.press("Escape"); time.sleep(0.3)
        check("fav_added", any(f["u"] == play_url for f in favs), [f["u"][-40:] for f in favs])
        # tabs: new tab → home; switch back to tab 1 → play page
        bar_open(page); bar_keys(page, "ArrowUp", *["ArrowRight"] * 10); short_enter(page)  # ＋
        went = wait_nav(page, lambda u: urlparse(u).path in ("", "/") and base in u)
        time.sleep(2)
        tabs = page.evaluate("()=>JSON.parse(localStorage.getItem('tvgimy.tabs')||'[]')")
        check("new_tab_opens", went and len(tabs) == 2, [t["u"][-40:] for t in tabs])
        bar_open(page); page.screenshot(path=f"{out}/7_two_tabs.png")
        bar_keys(page, "ArrowUp", *["ArrowLeft"] * 10); short_enter(page)  # first tab
        back = wait_nav(page, lambda u: u == play_url)
        time.sleep(2)
        check("switch_tab_restores", back, page.url)
        # address bar: type a URL and go
        bar_open(page); short_enter(page); time.sleep(0.3)  # omnibox
        page.keyboard.type(site.replace("https://", "")); page.keyboard.press("Enter")
        went = wait_nav(page, lambda u: urlparse(u).path in ("", "/") and base in u)
        check("omnibox_navigates", went, page.url)
        page.go_back(); wait_nav(page, lambda u: u == play_url); time.sleep(2)
        # cross-site: bookmark chip to the other site keeps favorites + tabs
        other = "gimyai.tw" if base == "gimytv.biz" else "gimytv.biz"
        bar_open(page); bar_keys(page, "ArrowDown", *["ArrowLeft"] * 10, *(["ArrowRight"] if other == "gimyai.tw" else [])); short_enter(page)
        went = wait_nav(page, lambda u: other in u); time.sleep(1.5)
        st = page.evaluate("()=>({fav:JSON.parse(localStorage.getItem('tvgimy.fav')||'[]').map(f=>f.u),tabs:JSON.parse(localStorage.getItem('tvgimy.tabs')||'[]').length,url:location.href})")
        check("cross_site_keeps_state", went and play_url in st["fav"] and st["tabs"] >= 2 and "tvgimy=" not in st["url"], st)
        page.go_back(); wait_nav(page, lambda u: base in u); time.sleep(2)

    # 6. cursor mode smoothness (held key with TV-like repeats every 50 ms)
    page.keyboard.press("PageUp"); time.sleep(0.4)  # == ChannelUp
    page.evaluate("""()=>{window.__samp=[];const c=document.getElementById('tvgimy-cursor');function s(){window.__samp.push(c.style.transform);if(window.__samp.length<400)requestAnimationFrame(s)}requestAnimationFrame(s)}""")
    x0 = page.evaluate("()=>window.__tvgimy.cursor.x")
    page.keyboard.down("ArrowRight")
    t = time.time()
    while time.time() - t < 1.6:
        page.keyboard.down("ArrowRight"); time.sleep(0.05)
    page.keyboard.up("ArrowRight"); time.sleep(0.3)
    x1 = page.evaluate("()=>window.__tvgimy.cursor.x")
    samp = page.evaluate("()=>window.__samp")
    xs = []
    for s in samp:
        try: xs.append(float(s.split("(")[1].split("px")[0]))
        except Exception: pass
    moving = [b - a for a, b in zip(xs, xs[1:]) if b != a]
    maxstep = max(moving) if moving else 0
    check("cursor_smooth", (x1 - x0) > 300 and len(moving) >= 30 and maxstep < 40,
          f"moved={x1-x0:.0f}px frames_moving={len(moving)} max_step={maxstep:.1f}px")
    time.sleep(0.5)
    xa = page.evaluate("()=>window.__tvgimy.cursor.x")
    page.keyboard.press("ArrowLeft"); time.sleep(0.4)
    xb = page.evaluate("()=>window.__tvgimy.cursor.x")
    check("cursor_fine_tap", 3 <= xa - xb <= 10, f"tap moved {xa - xb:.1f}px")
    page.goto(site, wait_until="domcontentloaded"); wait_nav(page, lambda u: True); time.sleep(1.5)
    st = page.evaluate("()=>({m:window.__tvgimy.state.mode,c:getComputedStyle(document.getElementById('tvgimy-cursor')).display})")
    check("cursor_mode_survives_navigation", st["m"] == "cursor" and st["c"] == "block", st)
    page.keyboard.press("PageUp"); time.sleep(0.3)

    # 7. guard: window.open blocked, no popups / foreign navigations during the whole run
    r = page.evaluate("()=>{const w=window.open('https://example.com/');return !!w && w.document===null}")
    time.sleep(1)
    check("window_open_blocked", r and not res["popups"], res["popups"])
    check("no_foreign_main_nav", not res["foreign_main_navs"], res["foreign_main_navs"])
    res["module_log"] = page.evaluate("()=>JSON.parse(localStorage.getItem('tvgimy.log')||'[]')")
    b.close()

json.dump(res, open(f"{out}/result.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
fails = [k for k, v in res["checks"].items() if not v["ok"]]
print("RESULT", "ALL PASS" if not fails else "FAIL: " + ", ".join(fails))
