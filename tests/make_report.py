# -*- coding: utf-8 -*-
"""Build the illustrated test report (HTML → PDF with Playwright's Chromium).
  python make_report.py <e2e_tv_dir> <e2e_ai_dir> <live_tv.log> <live_ai.log> <out.pdf>"""
import base64, html, json, re, sys
from playwright.sync_api import sync_playwright

E2E_TV, E2E_AI, LIVE_TV, LIVE_AI, OUT = sys.argv[1:6]

ZH = {
    "play_page_loaded": "播放頁載入、模組啟動", "no_auto_fullscreen": "不會自己跳全螢幕",
    "chdown_fullscreen": "頻道▼ 進全螢幕", "video_fills_screen": "影片填滿 1920×1080",
    "osd_on_enter_fs": "進全螢幕顯示控制列", "chup_cursor_in_fs": "全螢幕 頻道▲ 開游標",
    "cursor_moves_in_fs": "全螢幕游標可移動", "return_shows_osd_keeps_cursor": "返回 叫出控制列、游標保留",
    "return_hides_osd_cursor_back": "再按返回 收起、游標回來", "many_returns_stay_fs": "連按返回不會跳出全螢幕",
    "chup_turns_cursor_off": "頻道▲ 關游標", "right_seeks_shows_bar": "▶ 快轉並顯示進度條",
    "down_button_row": "▼ 到按鈕列", "ok_button_toggles": "OK 播放/暫停", "ok_button_toggles_back": "再按 OK 切回",
    "rate_picker_opens": "倍速選單展開", "rate_slow_down_0_5": "減速到 0.5x", "rate_back_to_1": "回到 1x",
    "chdown_exits_fs": "頻道▼ 離開全螢幕", "single_return_stays_on_play_page": "單按返回不離開播放頁",
    "player_native_fs_becomes_pseudo": "播放器原生全螢幕轉成我們的全螢幕", "next_episode_fs_fills": "下一集：保持全螢幕且滿版",
    "history_saved": "記錄觀看進度", "reload_resumes_and_keeps_fs": "重開同一集：接續進度＋全螢幕",
    "bar_continue_watching_chip": "書籤列出現「繼續觀看」", "end_shows_next_countdown": "片尾出現下一集倒數",
    "return_cancels_countdown": "返回 取消倒數", "countdown_ok_plays_next_fs": "OK 立即播下一集（全螢幕、滿版）",
    "finished_marked_done_next_link": "看完的集數標記「看完 → 下一集」",
    "resume_from_history": "重開同一集自動接續", "history_recorded": "記錄觀看進度", "continue_watching_menu": "選單「繼續觀看」",
    "countdown_plays_next": "倒數後播下一集", "finished_episode_marked_done": "看完標記＋下一集連結",
    "osd_rate_slow_down": "控制列減速到 0.5x", "cursor_fine_tap": "游標點一下微調 3–10px", "cursor_smooth": "游標按住平順加速",
    "next_episode_keeps_fs": "下一集保持全螢幕", "next_episode_fills_screen": "下一集滿版", "pseudo_fullscreen": "全螢幕覆蓋 >90%",
    "fav_added": "加入我的最愛", "cross_site_keeps_state": "跨站保留最愛/分頁",
}
NEW = {"history_saved", "reload_resumes_and_keeps_fs", "bar_continue_watching_chip", "end_shows_next_countdown",
       "return_cancels_countdown", "countdown_ok_plays_next_fs", "finished_marked_done_next_link", "resume_from_history",
       "history_recorded", "continue_watching_menu", "countdown_plays_next", "finished_episode_marked_done"}


def live(path):
    rows = []
    for line in open(path, encoding="utf-8", errors="replace"):
        m = re.match(r"^(PASS|FAIL) (\S+)", line)
        if m: rows.append((m.group(2), m.group(1) == "PASS"))
    return rows


def e2e(d):
    r = json.load(open(d + "/result.json", encoding="utf-8"))
    return [(k, v["ok"]) for k, v in r["checks"].items()]


def img(path, x, y, w, h, width):
    """crop (x,y,w,h) of a 1920x1080 screenshot, shown `width` px wide"""
    b = base64.b64encode(open(path, "rb").read()).decode()
    s = width / w
    return (f'<div class="crop" style="width:{width}px;height:{h*s:.0f}px;background-image:url(data:image/png;base64,{b});'
            f'background-size:{1920*s:.0f}px {1080*s:.0f}px;background-position:-{x*s:.0f}px -{y*s:.0f}px"></div>')


def table(rows):
    out = ['<table><tr><th>#</th><th>項目</th><th>代號</th><th>結果</th></tr>']
    for i, (k, ok) in enumerate(rows, 1):
        out.append(f'<tr class="{"new" if k in NEW else ""}"><td>{i}</td><td>{html.escape(ZH.get(k, ""))}</td><td><code>{k}</code></td>'
                   f'<td class="{"ok" if ok else "ng"}">{"通過" if ok else "失敗"}</td></tr>')
    out.append("</table>")
    return "".join(out)


def tally(rows):
    p = sum(1 for _, ok in rows if ok)
    return f"{p} / {len(rows)}"


lt, la, et, ea = live(LIVE_TV), live(LIVE_AI), e2e(E2E_TV), e2e(E2E_AI)
T, A = E2E_TV, E2E_AI
doc = f"""<!doctype html><html><head><meta charset="utf-8"><style>
@page {{ size: A4; margin: 14mm 13mm; }}
body {{ font-family: "Microsoft JhengHei", "Noto Sans TC", sans-serif; color:#1b1b1b; font-size:12.5px; line-height:1.6; }}
h1 {{ font-size:24px; margin:0 0 2px; }} h2 {{ font-size:17px; border-left:5px solid #e50914; padding-left:8px; margin:22px 0 8px; page-break-after:avoid; }}
h3 {{ font-size:14px; margin:14px 0 6px; }}
.sub {{ color:#666; margin-bottom:12px; }}
.kpi {{ display:flex; gap:10px; margin:10px 0; }} .kpi div {{ flex:1; border:1px solid #ddd; border-radius:8px; padding:8px 10px; }}
.kpi b {{ display:block; font-size:20px; color:#0a7d32; }}
table {{ border-collapse:collapse; width:100%; font-size:11.5px; margin:6px 0 10px; page-break-inside:auto; }}
th, td {{ border:1px solid #ddd; padding:3px 6px; text-align:left; }} th {{ background:#f3f3f3; }}
tr {{ page-break-inside:avoid; }} tr.new td {{ background:#fff7e6; }}
td.ok {{ color:#0a7d32; font-weight:bold; }} td.ng {{ color:#c00; font-weight:bold; }}
code {{ font-size:10.5px; color:#555; }}
.crop {{ border:1px solid #ccc; border-radius:6px; background-repeat:no-repeat; margin:4px 0 2px; }}
.cap {{ color:#555; font-size:11.5px; margin-bottom:12px; }}
.fig {{ page-break-inside:avoid; }}
.note {{ background:#f6f8fa; border:1px solid #e1e4e8; border-radius:6px; padding:8px 10px; font-size:11.5px; }}
ul {{ margin:4px 0 8px 18px; padding:0; }}
</style></head><body>
<h1>tvgimy 0.2.9 測試報告</h1>
<div class="sub">Samsung QA65Q70（TizenBrew 模組）・gimytv.biz／gimyai.tw・2026-11-30</div>
<div class="kpi">
 <div>電視實機 gimytv<b>{tally(lt)}</b></div><div>電視實機 gimyai<b>{tally(la)}</b></div>
 <div>電腦 e2e gimytv<b>{tally(et)}</b></div><div>電腦 e2e gimyai<b>{tally(ea)}</b></div>
</div>
<div class="note">「電視實機」由 Home Assistant 送真遙控鍵，再經電視 CDP 讀頁面狀態判定。「電腦 e2e」用 Playwright 開真網站，畫面 1920×1080，模擬電視按鍵。表格中黃底列是 0.2.9 新功能。</div>

<h2>這版做了什麼（參考 Netflix／YouTube）</h2>
<table><tr><th>功能</th><th>Netflix／YouTube 的做法</th><th>tvgimy 0.2.9</th></tr>
<tr><td>接續播放</td><td>打開看過的集數，直接從上次的位置繼續</td><td>每 5 秒記一次，暫停、換頁、播完也會記。重開同一集自動跳回，右上角顯示「▶ 接續上次進度」5 秒，◀ 可快退回頭。</td></tr>
<tr><td>繼續觀看</td><td>首頁一排，每部劇一格，附進度條</td><td>選單有「繼續觀看」，書籤列最前面有 ▶ 項目。同一部劇只列最新一集，顯示進度與百分比；看完的那部直接開下一集。</td></tr>
<tr><td>片尾下一集</td><td>右下角倒數卡片，可立即播或取消</td><td>剩 10 秒時出現倒數：OK 立即播放，返回 取消並暫停在片尾，網站也不會自己跳集。已看完的集數再打開會從頭播。播放器重播或 HLS 不送 ended 也照樣有效；片頭廣告不會誤觸發。</td></tr>
<tr><td>收藏</td><td>播放畫面上的「加入片單」</td><td>全螢幕控制列多一個「☆ 收藏」。原本的書籤列 ★ 與選單「我的最愛」保留。</td></tr>
<tr><td>標題</td><td>劇名＋集數</td><td>「兩京十五日線上看1」改顯示成「兩京十五日 第1集」。</td></tr>
</table>
<h3>0.2.8（上一輪，依你的 5 點回饋）</h3>
<ul><li>全螢幕裡 返回 只開關控制列，永遠不會跳出全螢幕；要離開全螢幕按 頻道▼。</li>
<li>倍速選單 0.5～3x。</li><li>換集保持全螢幕。</li>
<li>游標點一下 6px 可微調，按住約 2 秒才到最快；游標模式換頁保留。</li></ul>

<h2>畫面（電腦模擬，與電視同一份程式）</h2>
<div class="note">電視的 TizenBrew 偵錯埠不支援截圖：CDP 的 Page.captureScreenshot 逾時，所以以下是電腦 e2e 的 1920×1080 截圖，只裁出 tvgimy 自己的 UI。影片畫面上的廣告是片源影片本身的內容。</div>
<div class="fig">{img(T+'/5a_osd.png', 0, 850, 1920, 200, 690)}<div class="cap">全螢幕控制列：標題、進度條、時間，按鈕依序是 ◀◀10／暫停／10▶▶／倍速／上一集／下一集／游標／☆收藏／離開全螢幕。</div></div>
<div class="fig">{img(T+'/6a_resume_toast.png', 1340, 20, 560, 90, 480)}<div class="cap">重開看過的集數：自動接續並提示 5 秒。</div></div>
<div class="fig">{img(A+'/6b_continue_menu.png', 570, 450, 790, 180, 560)}<div class="cap">選單「繼續觀看」（gimyai）：一部劇一列，附進度與百分比。◀ 刪除。</div></div>
<div class="fig">{img(T+'/6c_bar_continue.png', 0, 0, 1920, 200, 690)}<div class="cap">長按 OK 的瀏覽器列：書籤列最前面是 ▶ 繼續觀看。</div></div>
<div class="fig">{img(T+'/6_next_countdown.png', 1540, 815, 340, 160, 340)}<div class="cap">片尾倒數卡片（右下角）：OK 立即播放、返回 取消。</div></div>

<h2>電視實機：gimytv（{tally(lt)}）</h2>{table(lt)}
<h2>電視實機：gimyai（{tally(la)}）</h2>{table(la)}
<h2>電腦 e2e：gimytv（{tally(et)}）</h2>{table(et)}
<h2>電腦 e2e：gimyai（{tally(ea)}）</h2>{table(ea)}

<h2>這輪測出並修好的問題</h2>
<ul>
<li><b>片尾判斷</b>：gimytv 的播放器播完會自動從頭重播，HLS 也常常不送 <code>ended</code>。改用「剩 10 秒」判斷，並防止重播把「看完」覆蓋回 0:05。</li>
<li><b>廣告誤觸發倒數</b>：下一集的片頭廣告播完時，送出了 ended。改成只有影片長度超過 2 分鐘才算片尾。</li>
<li><b>取消後又跳出倒數</b>：按返回取消後，還在片尾那幾秒內，倒數又出現一次。現在取消之後，要等影片回到片尾 30 秒以前，才會再觸發。</li>
<li><b>倒數 8 秒太短</b>：實機經網路送遙控鍵約 1～2 秒延遲，改成剩 10 秒開始倒數。</li>
<li><b>取消後網站仍自己跳集</b>（gimyai 實機測出）：網站播完會自己換下一集。改成按返回取消時直接暫停在片尾。</li>
<li><b>按下一集卻跳了兩集</b>（gimytv 實機測出）：第 12 集之前看完過，網站播放器自己記住片尾位置，一打開就停在片尾，倒數又觸發。改成像 YouTube：看完的集數重開從頭播，而且這一頁實際播滿 15 秒才會倒數。</li>
<li><b>測試殘留狀態</b>：localStorage 是各網站分開存的，上一輪的游標模式、1.5x 留在 gimyai，汙染了測試。實機測試改成進到該網站後才重設，並在結束後還原你自己的倍速與游標設定。</li>
</ul>
<h2>已知限制</h2>
<ul>
<li>電視無法截圖，畫面圖是電腦模擬。</li>
<li>上一輪在 gimyai 量到的畫面寬度 1416，這輪 4 次實機都沒再出現（量到的都是 1920×1080），判定是上一輪殘留狀態造成，先結案。</li>
<li>HA 送不出 KEY_CHDOWN，所以測試裡 頻道▼ 用 CDP 觸發；你手上的實體遙控器按 頻道▼ 正常。</li>
<li>觀看紀錄存在電視瀏覽器的 localStorage，最多 20 筆，跨 gimytv／gimyai 會一起帶。清掉 TizenBrew 資料就會一起清掉。</li>
</ul>
</body></html>"""
open(OUT.replace(".pdf", ".html"), "w", encoding="utf-8").write(doc)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    pg.set_content(doc, wait_until="load")
    pg.pdf(path=OUT, format="A4", print_background=True, margin={"top": "14mm", "bottom": "14mm", "left": "13mm", "right": "13mm"})
    b.close()
print("ok", OUT)
