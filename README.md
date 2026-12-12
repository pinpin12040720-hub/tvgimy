# tvgimy — 三星電視用的劇迷瀏覽模組（TizenBrew）

在 Samsung QA65Q70T（Tizen 5.5）上透過 TizenBrew 注入到 gimytv.biz／gimyai.tw 的腳本：擋廣告＋遙控器好操作＋一鍵全螢幕。
單檔 `dist/tvgimy.js`（ES5，無 build），`package.json` 是 TizenBrew 模組描述（packageType `mods`、`evaluateScriptOnDocumentStart: true`）。

## 遙控器（只用實體鍵；紅綠黃藍鍵若有也能用）
| 鍵 | 一般頁 | 全螢幕 |
|---|---|---|
| 方向鍵 | 焦點模式：在連結/按鈕間跳（黃框）；游標模式：平滑移動（按住加速） | ◀▶ 倒退/快轉 10 秒 |
| OK（短按） | 開啟焦點項／游標點擊 | 播放/暫停 |
| OK（長按 0.65 秒） | 選單：兩站首頁、最近、輸入網址、上一頁、重整、模式、過濾開關、診斷 | — |
| 頻道 ▲ | 切換 游標 ↔ 焦點 | — |
| 頻道 ▼ | 進入全螢幕 | 離開全螢幕 |
| 返回 | 游標模式→回焦點；否則上一頁 | 離開全螢幕 |
| 播放/暫停 鍵 | 播放/暫停 | 同左 |
- 影片開始播放時**自動全螢幕**（CSS 偽全螢幕，不靠 Fullscreen API；跨網域 iframe 播放器以 postMessage 逐層撐滿）

## 擋什麼
- `window.open`（含從 iframe 拿乾淨 open 的繞法）、未掛載的 `<a target=_blank>.click()` 彈窗
- 點擊時在最前面攔截：同站連結由模組自己導航（劫持腳本跑不到），外站連結一律擋
- 已知廣告網域的 script/iframe（動態插入＋解析插入）、gimyai 的 `bottomst.js`
- 全螢幕遮罩（fixed/absolute、z≥1000、蓋 ≥45% 畫面、不含影片）
- 選單可關閉過濾（相容模式），診斷紀錄看被擋了什麼

## 測試（電腦模擬，**不是電視實測**）
`python -I tests/e2e.py <site> <outdir> [--dns <server>]`：Playwright Chromium、Tizen UA、1920×1080，腳本以 add_init_script 注入（等同 TizenBrew 的 addScriptToEvaluateOnNewDocument）。15 項：載入、焦點移動、OK 開詳情、OK 開播放頁、影片出現、播放、偽全螢幕覆蓋率、全螢幕快轉、OK 暫停、返回離開、游標平滑度、window.open 被擋、無外站跳轉。

2026-11-29 結果：
| 站 | 無 DNS 過濾 | AdGuard 94.140.14.14 | Control D 76.76.2.2 |
|---|---|---|---|
| gimytv.biz | 15/15 | 15/15 | 14/15：**影片不播**（Control D 擋片源 `v.fengbao14.com`） |
| gimyai.tw | 15/15 | 15/15 | 15/15 |
- 游標：按住 1 秒移動約 600 px、每幀最多 20–21 px、60 幀內 63 幀在動
- 即使不開 DNS 過濾，`zr.mucuslotos.com`（gimytv 遮罩載入器）與 `union.maccms.la` 也被模組擋下

## 未在電視上驗證（NOT VERIFIED）
- Chromium 69 實際相容性（已用 acorn 檢查 ES2017 語法）
- TizenBrew 是否把腳本注入到跨網域 iframe（gimyai 的播放器在 v.attzy.com）
- 頻道▲▼／播放鍵是否經 TizenBrew `keys` 註冊後送進網頁
- TV 上按住方向鍵的 keydown 重複頻率與 keyup 行為（模組另有 400 ms 無重複即停的保險）

## 發佈
TizenBrew 只從 jsDelivr（`gh/<user>/<repo>` 或 `npm/<pkg>`）載模組 → 需要公開 repo，待使用者同意。

## 0.2.0（2026-11-29，依電視實測回饋）
- **仿 Chrome 瀏覽器列**：長按 OK 叫出。第一排分頁（OK 切換、× 關閉、＋ 新分頁），第二排 ← → ⟳ ⌂、網址列（OK 編輯，非網址字串改用 Google 搜尋）、☆ 我的最愛、⋮ 設定選單；第三排是書籤列（兩站加我的最愛）。返回鍵關閉。
- **分頁**：電視上同一時間只有一個頁面在跑，切換分頁等於重新開那個分頁存的網址。
- **倍速**：⋮ → 播放倍速（0.75–3x），換集時自動套用。
- **全螢幕**：預設**不再**自動進入（⋮ 選單可開）；全螢幕時 ▲▼ 叫出游標，可點播放器自己的按鈕；返回鍵先收游標、再按一次離開全螢幕。
- 換站時（例如 gimyai → gimytv）模組把分頁、我的最愛、設定放在網址 hash 帶過去，各站的 localStorage 不互通。
- TizenBrew 以 `evaluateScriptOnDocumentStart: false` 載入（設 true 時 TizenBrew 點了沒反應）；測試加 `--late` 模擬這種注入時機。
- 測試：gimytv / gimyai × (AdGuard 晚注入、無 DNS 晚注入、AdGuard 早注入) 26 項全過。

## 0.2.2 — 載入器（免重開機更新）
- TizenBrew 把模組主檔快取在背景服務記憶體，電視一般關機（待機）不會清掉。所以主檔改為 `dist/loader.js`：每次開頁從 `raw.githubusercontent.com/.../main/dist/tvgimy.js` 抓最新版（瀏覽器快取 5 分鐘）。頂層同步抓，子框架先用 localStorage 舊版、背景更新。
- **電視上請用模組名稱 `gh/pinpin12040720-hub/tvgimy@main`**（新名稱會讓 TizenBrew 兩層快取都重抓），舊的 `tvgimy` 刪掉。
- 長按 OK 改用按鍵事件本身的時間判斷，主執行緒忙時也不會誤判成短按；網頁失去焦點時自動搶回。
- 測試 `--loader`（用本地版本模擬 raw 回應）／`--loader --remote`（真的從 GitHub 抓）。

## 0.2.3–0.2.6（2026-11-29 電視實機調整）
- **全螢幕叫不出游標的根因**：電視上的播放器自己呼叫原生 Fullscreen API，原生全螢幕只畫播放器那一層，游標/瀏覽器列全被蓋掉。現在攔截 requestFullscreen/webkitEnterFullscreen，一律轉成模組的 CSS 全螢幕（0.2.3）。
- 輕點方向鍵游標先動 14px（以前按放太快完全不動）；模組不再跑進 TizenBrew 自己的 file:// 選單（0.2.4）。
- 播放器指令直接發給所有子孫 frame（window.frames 可跨網域），不靠一層層轉送（0.2.5）。
- gimyai 播放器 iframe 的初始 about:blank window 會被沿用，舊載入器的 window 旗標讓真正頁面被跳過 → 模組主動把快取程式注入沒載到的同網域子 frame；載入器旗標改為每份 document（0.2.6；新載入器要等 TizenBrew 服務重啟才生效，模組端的補救立即有效）。載入器加每分鐘換的網址參數（電視不理快取控制）。
- **實機測試** `tests/tv_live.py <CDP埠> [播放頁]`：HA `remote.send_command` 送真遙控鍵＋電視 CDP 讀狀態。gimytv / gimyai 全過。HA 的 Samsung 整合送不到 KEY_CHDOWN（真遙控器可以，keyCode 428），腳本改用 CDP 觸發；HA 也不能長按，長按 OK 用 CDP Input.dispatchKeyEvent 實測通過。
- 電視 CDP：TizenBrew 以偵錯模式啟動 app，偵錯埠（每次啟動不同，30000–65535）在區網開放，從 HA 跑 `nmap` 找 `/json`。

## 0.2.7（2026-11-29）
- **全螢幕只剩 1/4 修好**：aliplayer 在電視上用 `left:50%;top:50%;transform:translate(-50%,-50%)` 置中 video，我們的 fill 規則把 left/top 改成 0 卻沒清 transform，畫面往左上偏半格，只剩右下 1/4。fill 規則補 `transform:none!important` 等。e2e 會先注入同樣的 transform，並改量「畫面內可見面積」。
- **全螢幕控制列（OSD）**：底部有標題、進度條、時間，以及按鈕「◀◀10／播放暫停／10▶▶／倍速／上一集／下一集／游標／離開全螢幕」。
  - 控制列隱藏時：◀▶ 快退/快轉（按住加速 10→30→60 秒），OK 播放/暫停，▲▼ 叫出按鈕列，返回 離開全螢幕。
  - 進度條列：◀▶ 跳轉，▼ 到按鈕列。
  - 按鈕列：◀▶ 選擇，OK 執行，▲ 回進度條，返回或 ▼ 收起。
  - 播放中，按鈕列 8 秒、進度條 5 秒自動收起；暫停時常駐。
  - 頻道▲ 仍是游標。
  - 播放狀態由各 frame 的 video 事件（timeupdate/pause/…）postMessage 給頂層。
- **下一集**：找本頁「同網址、最後一段數字 ±1」的連結（gimytv `/video/x-12.html`、gimyai `/play/x-2-1.html` 都適用）。跳過去後，播放開始時自動回到全螢幕。
- **模組清單版本號不用冷開機也能更新**：TizenBrew 服務在 `ws://127.0.0.1:8081`（只綁本機）。從電視頁面（CDP evaluate）送 `{type:4,payload:true}`（GetModules + 重抓），它會重新從 jsDelivr 讀 package.json。記得先 purge jsDelivr。主檔快取（debugger.js 以 fullName 為 key）仍要服務重啟才會清，但 loader 每頁自己抓 raw，不受影響。
- gimyai 開播放頁不會自動播放（是網站行為），按 OK 開始。

## 0.2.8（2026-11-29，依電視實測回饋）
- 全螢幕裡按 返回 只會叫出或收起控制列，永遠不會離開全螢幕。要離開全螢幕，按 頻道▼ 或控制列上的「離開全螢幕」。
- 不在全螢幕時，播放頁要在 2.5 秒內連按兩次 返回 才會回上一頁。
- 倍速選單：控制列的「倍速」會展開 0.5／0.75／1／1.25／1.5／1.75／2／3x。
- 換集保持全螢幕：換頁前記下 `fsNext`，新頁一找到播放器就進全螢幕並自動播放。
  - gimyai 換集時，先避開 `/static/loader/` 的佔位 iframe，再每 2 秒補一次填滿。
- 游標：
  - 點一下移 6px。
  - 按住時前 0.35 秒很慢，約 2 秒才到最快。
  - 游標模式換頁會保留，只有 頻道▲ 會關閉。
  - 全螢幕閒置 3 秒自動隱藏。

## 0.2.9（2026-11-30）— 參考 Netflix／YouTube
- **接續播放**：
  - 每個播放頁每 5 秒記一次進度，暫停、換頁、播完時也會記，存在 `tvgimy.hist`，最多 20 筆，跨站一起帶。
  - 下次打開同一集會自動跳回上次的位置，並顯示「接續上次進度 m:ss」。
  - 少於 30 秒或離片尾 90 秒內不接續，片尾 90 秒內算「看完」。
- **繼續觀看**：
  - 選單有「繼續觀看」，書籤列最前面也有 ▶ 項目。
  - 同一部劇只列最新的一集，顯示進度與百分比。
  - 看完的那一部，按下去直接開下一集。
  - 選單裡按 ◀ 可刪除。
- **片尾自動下一集**：剩 10 秒（或 `ended`）時右下角出現倒數，OK 立即播放，返回 取消。
  - 返回 取消時會暫停在片尾，網站自己的自動下一集也不會跳。
  - 這一頁實際播放滿 15 秒後才會倒數；已看完的集數再打開會從頭播（網站播放器自己記住片尾位置時，不會一開就跳下一集）。
  - 有些播放器播完會自己從頭重播，或 HLS 不送 `ended`，所以用時間判斷。
  - 播放器從頭重播時不會把「看完」覆蓋掉。
- **收藏**：全螢幕控制列多一個「☆ 收藏」按鈕，放在「離開全螢幕」前面。原本的長按 OK 書籤列 ★、選單「我的最愛」都不變。

## 0.3.0–0.3.2（2026-12-06）
- **繼續觀看多部劇並存**：觀看紀錄改成每部劇保留最新 3 集、最多 40 部（原本是總共 20 集，連看一部劇會把別部擠掉）；兩站各自的紀錄在跨站時合併。
- **看完的判定**：進入片尾（這部劇的片尾標記，沒有就用長度 7%、介於 90～240 秒）就算看完，繼續觀看直接接下一集。
- **跳過片頭／片尾**（按劇記住；gimy 沒有片頭標記資料，所以用學的）：
  - 每部劇第一次用 ▶▶ 快轉跳過片頭（從前 5 分鐘內開始、停在 7 分鐘內），就記住片頭時間；之後每集自動跳過（◀ 可倒回）。
  - 在片尾按「下一集」會記住片尾從哪開始，之後到那裡就出現下一集倒數。
  - 全螢幕控制列「⏭ 片頭到這／片尾從這」可手動標；選單「跳過片頭／片尾」可改成按鈕模式（出現「跳過片頭（OK）」）或清除。
- 首頁（沒有上一頁）按返回會離開 App。

## 0.3.4–0.3.5（2026-12-07）
- **返回離開**：`history.length` 不會變小，所以改成「先 `history.back()`，0.8 秒內這頁沒開始離開就表示前面沒東西了 → 離開 App」。TizenBrew 用 `tizen` 關；劇迷 TV 的網站頁面沒有 `tizen`，改送 console 訊號 `__tvgimy_exit__` 由 App 服務關閉。
- **CSS `inset` 相容**：電視的 Chromium 69 不認得 `inset`（87 才有）。gimyai 2026-11 換成 `v.attzy.com/pe` 外殼後，播放器 iframe 用 `position:absolute; inset:0` 排版 → 在電視上變 0×0，影片在看不見的 frame 裡播、控制列抓不到進度。模組在不支援的瀏覽器上把頁面 CSS 原文裡的 `inset` 轉成 top/right/bottom/left 補回去（TizenBrew 一樣受惠）。

## 0.3.7（2026-12-12）
- **拿掉片頭／片尾**：兩個網站都沒有片頭標記，手動標記或從快轉學習都不好用 → 整個關掉（不跳過、不學習、全螢幕控制列和選單都不再有「片頭到這／片尾從這」）。以前存的標記保留但不使用；下一集倒數固定是最後 10 秒。程式裡 `SKIP_MARKS = false`，要恢復改成 true。
- **全螢幕不再誤叫上方列表**：在全螢幕播放器裡按 OK 是操作下方控制列，按久一點（或畫面忙、放開鍵的事件晚到）會被當成長按而叫出上方列表 → 全螢幕時長按 OK 不再開列表（要開按紅色鍵，或先離開全螢幕）。非全螢幕時長按 OK 照舊。

## 0.3.6（2026-12-08）
- **自動跳片頭被網站拉回**：gimyai 的播放器會在我們跳到片頭結束後約 2 秒，才還原它自己記的進度（例如 0:36），又把畫面拉回片頭裡。現在跳過後 12 秒內如果被拉回片頭範圍、而且這期間沒按過遙控器，就再跳一次（最多兩次）；按 ◀ 倒回不受影響。
- 實機（劇迷 TV 2.1.7）：gimyai tv_live 全過、launch_suite 全過（點圖示→開站約 2.1 秒；服務沒在跑時約 5 秒）。

## 劇迷 TV（獨立 App，app/）
電視主畫面有自己的 icon，不用再開 TizenBrew。原理同 TizenBrew：App 自帶背景服務（Tizen wrt-service，Node 4），用電視本機 sdbd（127.0.0.1:26101，需開發者模式、主機 IP 127.0.0.1）`0 debug` 把自己以偵錯模式重開，再經 DevTools 在每個 http(s) frame 執行 `dist/loader.js`，然後開 gimytv。
- 建置：`python app/build.py`（需 node、tizen.js、`~/kenneth/tizen-cert` 作者憑證；`app/make_cert.js` 產生憑證——tizen.js 1.0.1 的 create-tizen-cert 會把 CA 私鑰包進 p12，簽出來電視會說 Signed with wrong key）。
- 安裝到電視（電視只接受本機 sdb）：TizenBrew 開著時，在它的頁面送 `ws://127.0.0.1:8081` `{type:6, payload:{fullName:'gh/pinpin12040720-hub/tvgimy@<commit>', serviceFile:'app/install-svc.js'}}`，安裝腳本在 TizenBrew 的服務裡跑，結果看 `http://<電視>:8099`。`uninstall-svc.js` 移除。
- **更新**（2.1.0 起免 TizenBrew）：`curl http://<電視>:8125/update?ref=<commit>` → 服務從 GitHub raw（備援 jsDelivr）抓 `app/TvGimyLnch.wgt` 經 sdb 自己裝。服務日誌：`/log`（記憶體）、`/prevlog`（上次執行的檔案日誌，`/home/owner/share/tmp/sdk_tools/tvgimy-svc.log`）。
- **啟動流程與時間**（2.1.7 實測）：點圖示 → 啟動頁（0.2 秒）→ 問服務 → 自己 exit（0.15 秒）→ 服務 `0 debug` 重開（約 1～2 秒）→ 接上 DevTools → `location.replace` 開站。**點圖示到開站約 2～3 秒**；電視剛從待機醒來時服務要先冷啟動，約 10 秒（畫面會寫「背景服務啟動中」）。按 Home 再點圖示會回到原本那頁，不重開。
- **踩過的坑**（2.0.x 不順的原因）：
  - `sdb 0 kill <pkg>` 會連同一個 package 的背景服務一起殺掉 → 電視醒來後第一次開 App，服務把自己殺了，畫面直接回主畫面。現在只用電視 REST `DELETE /api/v2/applications/<id>` 關 UI，且只在 UI 1.5 秒還沒自己退出時才關。
  - 電視 REST 會排隊：用 REST 開 App（`POST :8002`）會卡住佇列數秒，排在後面的 DELETE 晚到時會把剛開好的偵錯實例關掉。所以 DELETE 一定在 `0 debug` 之前、等它回來。
  - REST 的 `running` 對偵錯實例、正在退出的 UI 都不準；判斷 UI 還在不在改用 `tizen.application.getAppsContext`。
  - 電視 API（`/api/v2/`）在切換 App 時會慢十幾秒，開發者模式檢查改成快取（存檔）。
  - 啟動頁用 `location.href` 開站會留在瀏覽紀錄，返回一路按回去會回到啟動頁、又把 App 重開一次；改 `location.replace`，偵錯實例裡又出現啟動頁就直接關 App。
- **測試**：`tests/launch_suite.py`（冷啟動、按 Home 再開、返回離開再開，計時取自電視端日誌）、`tests/tv_live.py app [播放頁]`（真遙控鍵全套，CDP 經 win7 SSH 通道直連電視，HA 上不用裝東西）、`tests/app_flow.py`（啟動時間軸）、`tests/perf_probe.py`（掉幀與按鍵反應）。共用 `tests/tvlocal.py`；偵錯埠掃描 `tests/tvdbg/scan.ps1`（win7 PowerShell 2.0）。
- 注意：App 的 localStorage 和 TizenBrew 分開（觀看紀錄、收藏各自一份）；三星不讓 App 連其他套件開在 localhost 的服務，TizenBrew 的 app-control 也只讀第一個參數，所以不走「叫 TizenBrew 開模組」這條路。
