/* WRbeta v4.3.0 角色進板畫面（「進板畫面」＝首頁的四個角色入口：裁判／教練／新聞／社群）
 * 美術：Figma仔 handoff-v1（/workspace/wr-role-entry/handoff-v1，White 2026-12-10 看過同意）；樣式 src/entry.css、背景 src/bg-metal.js（逐字沿用）。
 * - 首頁四顆軟 Q 鈕 → App.entry.open(角色)：一張蓋在 App 上的全頁（z-index 同舊教練版 150），左上「首頁」回首頁、右上「回選手」回選手分頁；
 *   Android 返回＝回首頁（沿用 v2.9.5 教練版：只 App.back.push／drop，不另外 pushState）。
 * - 取代 v2.9.4 的教練版（兩個空白分頁）；App.coach 保留成 App.entry 的別名（open/close/home/on），舊呼叫點不用改。
 * - White 指定（2026-12-10，經 Figma仔轉達）：裁判頁分類＝ISSF 規則、各國賽事、社群（交付包原本寫「新聞」→ 一律「各國賽事」；「分類待確認」標籤拿掉）；教練頁保留社群入口（handoff-v1 更新版：White 確認拿掉「可選」字樣）。
 * - 內容還沒做：磚、清單、chips、底部列其他格按了一律提示「施工中」（不跳到其他頁，保守做法）；清單是交付包的範例資料，標「範例資料」。
 * - 狀態（White 指定先做基本版）：清單區有 ok／loading／empty／error 四種（App.entry.state(s)）；目前沒有真資料來源，預設 ok＝範例資料。
 * - 背景：打開時 WRBgMetal.mount、關掉時 destroy（不在背後耗電）；?nogl=1、減少動態、低階機 0.7 倍、切到背景暫停都由 bg-metal.js 處理。
 * - v4.3.0（White 2026-12-10 19:16 指定）：四頁的顏色跟著 WRbeta 佈景主題換（body.lt-*），深色不再跟系統「深色」走、簡約亮色永遠是亮色；液態金屬的 palette 見 PALETTES（Figma仔 theme-drafts 的推色結果，tools/theme_entry/ 產生）；
 *   開著時換主題 → MutationObserver 偵測 body class → bg.setPalette＋theme-color 跟著換；樣式見 entry.css 檔尾各 body.lt-<id> #wrEntry。
 * - v4.4.0（White 2026-12-11 定，Figma仔 forum-handoff-v1）：社群頁＝討論區大卡＋國內／國際賽事（只放賽程佈告）＋賽事爭議（官方公告，不能回覆按讚）；
 *   裁判／教練頁加同樣的國內／國際賽程佈告（原本的分類不動）；新聞頁國際／國內卡改上下疊（B3，樣式在 forum.css）。
 *   頁面內容放在 .wr-view（display:contents）裡：換頁（社群 ⇄ 討論區）只換 .wr-view，液態金屬背景不重建。討論區本身在 app-forum.js。
 *   賽程：讀 App 根目錄的 schedule.json（每天由例行工作更新，只放查得到出處的賽事，沒有就顯示空狀態）。
 *   host 上加 data-wr-theme＝目前主題 id，讓 forum.css 的 [data-wr-theme=light|luxury] 推色規則生效。
 * - v4.5.0（White 2026-12-11 12:07 開工）：裁判／新聞／社群三頁＋討論區列表的底部分頁列改成跟分析頁「拍下一張寶寶」同一套（dock.js WRDockMake）：
 *   閒置收成會眨眼的小圓、點或滑出來、可拖到任一邊、設定可關自動收起；分頁列放在 .wr-view 外面（#entryDock，換頁只換按鈕，不重建 dock）。教練頁整頁不動（仍用頁內分頁列）。
 *   國內賽事卡一律 wr-tile--accent、國際賽事卡一律 wr-tile--dark（Figma仔 sched-drafts HANDOFF）；裁判頁「各國賽事」＝上下切半卡（國內／國際）；
 *   社群討論區大卡＝wr-tile--glass＋左邊 3px accent 細邊；賽程清單＝整塊 accent／dark 面板、按月分組、進行中／已結束標籤；新聞「接下來的賽事」接 schedule.json。
 * - 視差（滑鼠／陀螺儀／閒置自動擺動，30fps 上限）與按下回饋改寫自交付包 entry.js，只在畫面打開時跑。 */
(function (App) {
  'use strict';
  var D = document, W = window;
  /*GEN:PALETTES*/var PALETTES={"sport":{"dark":1,"meta":"#082256","pal":{"uF0":[1.06,0.2157,0.0],"uF1":[1.0,0.3664,0.1087],"uH1":[1.6,1.1484,0.8745],"uC1":[6.4,5.7963,5.3636],"uC2":[3.2,2.5111,2.06],"uC3":[2.8,1.4902,0.779],"uRim":[1.6,1.0281,0.688],"uEdge":[0.19,0.0553,0.0086],"uFloor":[0.29,0.0987,0.0216],"uBnc":[0.95,0.3542,0.0794],"uPl0":[0.0318,0.1316,0.3359],"uPl1":[0.0257,0.1066,0.2719],"uPlr":[0.02,0.0151,0.0128],"uShT":[0.2,0.22,0.24]}},"hud":{"dark":1,"meta":"#0b1119","pal":{"uF0":[0.0,1.0563,1.06],"uF1":[0.1087,0.9206,1.0],"uH1":[0.8745,1.4712,1.6],"uC1":[5.3636,6.1746,6.4],"uC2":[2.06,2.9769,3.2],"uC3":[0.779,2.4931,2.8],"uRim":[0.688,1.4423,1.6],"uEdge":[0.0086,0.1796,0.19],"uFloor":[0.0216,0.2666,0.29],"uBnc":[0.0794,0.8494,0.95],"uPl0":[0.0427,0.0671,0.0975],"uPl1":[0.0214,0.0336,0.0488],"uPlr":[0.0128,0.0191,0.02],"uShT":[0.2,0.22,0.24]}},"light":{"dark":0,"meta":"#f3ece0","pal":{"uF0":[1.06,0.08,0.012],"uF1":[1.0,0.38,0.14],"uH1":[1.6,1.25,0.9],"uC1":[6.4,6.0,5.4],"uC2":[3.2,2.7,2.1],"uC3":[2.8,1.7,0.85],"uRim":[1.6,1.15,0.72],"uEdge":[0.19,0.05,0.015],"uFloor":[0.29,0.102,0.031],"uBnc":[0.95,0.4,0.11],"uPl0":[0.97,0.952,0.923],"uPl1":[0.929,0.899,0.855],"uPlr":[0.014,0.012,0.01],"uShT":[0.24,0.31,0.38]}},"glass":{"dark":1,"meta":"#2e2969","pal":{"uF0":[1.06,0.3044,0.5969],"uF1":[1.0,0.38,0.5668],"uH1":[1.6,1.0953,1.2028],"uC1":[6.4,5.679,5.8037],"uC2":[3.2,2.4069,2.5614],"uC3":[2.8,1.3941,1.7296],"uRim":[1.6,0.9656,1.1036],"uEdge":[0.19,0.0638,0.1058],"uFloor":[0.29,0.1033,0.1599],"uBnc":[0.95,0.3444,0.5109],"uPl0":[0.1805,0.159,0.4126],"uPl1":[0.1584,0.1395,0.362],"uPlr":[0.02,0.015,0.0163],"uShT":[0.2,0.22,0.24]}},"cyberpunk":{"dark":1,"meta":"#110e1c","pal":{"uF0":[1.06,0.0589,0.6353],"uF1":[1.0,0.1785,0.5811],"uH1":[1.6,0.9313,1.2],"uC1":[6.4,5.4447,5.7903],"uC2":[3.2,2.1492,2.5523],"uC3":[2.6336,2.8,1.069],"uRim":[1.5084,1.6,0.8188],"uEdge":[0.19,0.0228,0.1101],"uFloor":[0.29,0.0426,0.1643],"uBnc":[0.95,0.1476,0.5196],"uPl0":[0.0671,0.0559,0.1118],"uPl1":[0.0391,0.0325,0.0651],"uPlr":[0.02,0.0133,0.0164],"uShT":[0.2,0.22,0.24]}},"tron":{"dark":1,"meta":"#081114","pal":{"uF0":[0.1864,0.9508,1.06],"uF1":[0.2831,0.849,1.0],"uH1":[1.0165,1.4255,1.6],"uC1":[5.5664,6.1174,6.4],"uC2":[2.283,2.9091,3.2],"uC3":[2.8,1.8312,0.8318],"uRim":[1.6,1.1816,0.7118],"uEdge":[0.0441,0.1639,0.19],"uFloor":[0.0741,0.2449,0.29],"uBnc":[0.2498,0.784,0.95],"uPl0":[0.0308,0.0674,0.0792],"uPl1":[0.0112,0.0245,0.0288],"uPlr":[0.0142,0.0186,0.02],"uShT":[0.2,0.22,0.24]}},"piano":{"dark":1,"meta":"#0c0d10","pal":{"uF0":[1.0161,1.0338,1.06],"uF1":[0.964,0.9754,1.0],"uH1":[1.5707,1.5774,1.6],"uC1":[6.3581,6.3661,6.4],"uC2":[3.1539,3.1637,3.2],"uC3":[2.7183,2.7392,2.8],"uRim":[1.5631,1.5718,1.6],"uEdge":[0.1827,0.1852,0.19],"uFloor":[0.2791,0.2826,0.29],"uBnc":[0.9148,0.9251,0.95],"uPl0":[0.0459,0.0511,0.0641],"uPl1":[0.0167,0.0186,0.0233],"uPlr":[0.0197,0.0198,0.02],"uShT":[0.2,0.22,0.24]}},"racing":{"dark":1,"meta":"#260f0c","pal":{"uF0":[1.06,0.0131,0.0],"uF1":[1.0,0.1436,0.0506],"uH1":[1.6,0.9712,0.8272],"uC1":[6.4,5.5459,5.296],"uC2":[3.2,2.234,1.9856],"uC3":[2.8,0.9933,0.6472],"uRim":[1.6,0.8052,0.6285],"uEdge":[0.19,0.0126,0.0],"uFloor":[0.29,0.0315,0.0041],"uBnc":[0.95,0.1381,0.0227],"uPl0":[0.1497,0.059,0.0454],"uPl1":[0.096,0.0379,0.0291],"uPlr":[0.02,0.0133,0.0123],"uShT":[0.2,0.22,0.24]}},"appliance":{"dark":1,"meta":"#272c34","pal":{"uF0":[0.3264,0.8586,1.06],"uF1":[0.398,0.7831,1.0],"uH1":[1.11,1.3802,1.6],"uC1":[5.7,6.058,6.4],"uC2":[2.43,2.8406,3.2],"uC3":[2.8,2.1985,1.1832],"uRim":[1.6,1.3439,0.8704],"uEdge":[0.0675,0.1497,0.19],"uFloor":[0.1087,0.225,0.29],"uBnc":[0.362,0.7226,0.95],"uPl0":[0.1549,0.1731,0.205],"uPl1":[0.1247,0.1394,0.1651],"uPlr":[0.0165,0.0186,0.02],"uShT":[0.2,0.22,0.24]}},"luxury":{"dark":1,"meta":"#0e1221","pal":{"uF0":[1.06,0.7205,0.3264],"uF1":[1.0,0.773,0.398],"uH1":[1.6,1.4585,1.11],"uC1":[6.4,6.2259,5.7],"uC2":[3.2,2.9917,2.43],"uC3":[2.8,2.371,1.435],"uRim":[1.6,1.4194,0.984],"uEdge":[0.19,0.1399,0.0675],"uFloor":[0.29,0.2213,0.1087],"uBnc":[0.95,0.7439,0.362],"uPl0":[0.0539,0.0701,0.1294],"uPl1":[0.0333,0.0433,0.08],"uPlr":[0.02,0.0188,0.0164],"uShT":[0.2,0.22,0.24]}},"scope":{"dark":1,"meta":"#0a1212","pal":{"uF0":[0.1869,1.696,1.5522],"uF1":[0.3616,1.6,1.5881],"uH1":[1.261,2.0155,2.08],"uC1":[4.992,6.2328,6.4],"uC2":[1.856,3.0697,3.2],"uC3":[1.045,2.7068,2.8],"uRim":[0.8,1.5406,1.6],"uEdge":[0.0325,0.19,0.1835],"uFloor":[0.0569,0.29,0.2873],"uBnc":[0.194,0.9373,0.95],"uPl0":[0.0383,0.071,0.0717],"uPl1":[0.0139,0.0258,0.0261],"uPlr":[0.0169,0.0199,0.02],"uShT":[0.2,0.22,0.24]}}};/*END:PALETTES*/
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var T = function (k, a) { return W.wrT ? W.wrT(k, a) : k; };
  var ICONS = {
    home: '<path d="M3.5 11.2 12 4l8.5 7.2"/><path d="M6 9.8V20h4.5v-5.4h3V20H18V9.8"/>',
    back: '<path d="M9 6.5 3.5 12 9 17.5"/><path d="M3.5 12h8.5"/><circle cx="17.6" cy="8.4" r="2.6"/><path d="M13.6 19c.4-2.6 2-4.2 4-4.2s3.6 1.6 4 4.2"/>',
    rulebook: '<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5"/><path d="M9 8.2h5.5M9 11h3.5"/>',
    news: '<rect x="3.5" y="5" width="13.5" height="14.5" rx="1.8"/><path d="M17 9h3.2v8.3a2.2 2.2 0 0 1-2.2 2.2h-1"/><path d="M6.6 9h7.3M6.6 12.4h7.3M6.6 15.8h4.6"/>',
    users: '<circle cx="9" cy="8.8" r="3.2"/><path d="M3 19.5c0-3.3 2.7-5.6 6-5.6s6 2.3 6 5.6"/><circle cx="17.2" cy="9.8" r="2.5"/><path d="M16 14.4c2.9-.2 5.1 1.7 5.1 4.7"/>',
    scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M7.5 9.5h9M7.5 12h9M7.5 14.5h5.5"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.6"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/>',
    flag: '<path d="M5.5 21V4"/><path d="M5.5 4.5h11.2l-2.2 4 2.2 4H5.5"/>',
    calendar: '<rect x="3.8" y="5.2" width="16.4" height="15" rx="2.4"/><path d="M3.8 9.8h16.4M8.3 3.2v3.6M15.7 3.2v3.6"/><path d="M7.8 13.4h2.4M13.8 13.4h2.4M7.8 16.6h2.4"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r="1.1"/><circle cx="4.8" cy="12" r="1.1"/><circle cx="4.8" cy="17.5" r="1.1"/>',
    trophy: '<path d="M7.5 4h9v5.2a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6H4.5v1.3a3 3 0 0 0 3 3M16.5 6h3v1.3a3 3 0 0 1-3 3"/><path d="M12 13.7V17M8.5 20.2h7l-.8-3.2H9.3z"/>',
    dispute: '<path d="M4 5.5h16v10.2H11l-4.5 3.8v-3.8H4z"/><path d="M12 8.2v3.4M12 13.6v.2"/>',
    shield: '<path d="M12 3.5 5 6.2v5.3c0 4.2 2.8 7.4 7 9 4.2-1.6 7-4.8 7-9V6.2z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.4"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/><path d="M12 14.6v2.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    chats: '<path d="M3.8 5h11v8H9l-3.6 3v-3H3.8z"/><path d="M14.8 9h5.4v8h-1.6v3l-3.6-3h-4.8v-4"/>',
    chevron: '<path d="M9 5.5 15.5 12 9 18.5"/>',
    left: '<path d="M15 5.5 8.5 12 15 18.5"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
    check: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    doc: '<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M14 3.5v4h4M9.3 12h5.4M9.3 15.5h5.4"/>',
    gyro: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M3.5 9.5c-1 1.6-1 3.4 0 5M20.5 9.5c1 1.6 1 3.4 0 5"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6v5.2M12 15.9v.2"/>',
    ext: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    empty: '<rect x="4" y="5" width="16" height="14" rx="2.4"/><path d="M4 13h4.5l1.5 2h4l1.5-2H20"/>'
  };
  var DECO = '<svg class="t-deco" viewBox="0 0 200 200" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor"><circle cx="100" cy="100" r="96" stroke-width="2"/><circle cx="100" cy="100" r="74" stroke-width="2"/><circle cx="100" cy="100" r="52" stroke-width="2"/><circle cx="100" cy="100" r="30" stroke-width="2"/><circle cx="100" cy="100" r="10" fill="currentColor" stroke="none"/><path d="M100 0v40M100 160v40M0 100h40M160 100h40" stroke-width="2"/></g></svg>';
  function svg(n, cls) { return '<svg class="' + (cls || 'wr-ic') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + ICONS[n] + '</svg>'; }

  // 四頁資料（文字都是 i18n key）。tile：[kind, icon, 名稱, 說明, 選項]；row：[icon, 標題, 說明, 結尾標籤]；event：[標題, 說明, chips]
  // v4.5.0：dock＝底部分頁列改用 dock.js（可收邊）；教練頁沒有 dock（整頁不動）。split＝裁判頁國內／國際切半卡；wide＝滿寬一般卡；next＝新聞頁接 schedule.json
  var PAGES = {
    judge: { sub: 'entry.judge_sub', bul: 1, dock: 1,
      hero: ['dark', 'rulebook', 'entry.j_rules', 'entry.j_rules_d'],
      split: 1, wide: ['accent', 'users', 'entry.social', 'entry.social_d', { act: 'go:social' }],
      wide2: ['glass', 'clock', 'entry.j_live', 'entry.j_live_d', { wip: 1 }], // v4.6.0 NAV_TREE：進行中規則（內容 White 還沒定，先開空區塊、標施工中）
      sec: 'entry.j_recent', rows: [['doc', 'entry.j_r1', 'entry.j_r1_m']],
      tabs: [['rulebook', 'entry.tab_rules'], ['news', 'entry.j_events', 'sched:dom'], ['users', 'entry.social', 'go:social']] },
    coach: { sub: 'entry.coach_sub', bul: 1, oldBul: 1,
      hero: ['accent', 'scan', 'entry.c_scan', 'entry.c_scan_d', { act: 'go:cplayers:sius' }], // v4.6.0：掃描小白單／分析都先到「我的選手」挑選手
      pair: [['dark', 'target', 'entry.c_ana', 'entry.c_ana_d', { act: 'go:cplayers:analysis' }], ['glass', 'users', 'entry.social', 'entry.social_d', { act: 'go:social' }]],
      sec: 'entry.c_recent', rows: [['scan', 'entry.c_r1', 'entry.c_r1_m', 'ok'], ['scan', 'entry.c_r2', 'entry.c_r2_m', 'wait']],
      tabs: [['scan', 'entry.tab_sius', 'go:cplayers:sius'], ['target', 'entry.c_ana', 'go:cplayers:analysis'], ['users', 'entry.social', 'go:social']] },
    news: { sub: 'entry.news_sub', dock: 1, next: 1,
      pair: [['dark', 'globe', 'entry.n_intl', 'entry.n_intl_d', { act: 'sched:intl' }], ['accent', 'flag', 'entry.n_dom', 'entry.n_dom_d', { act: 'sched:dom' }]],
      pair2: [['dark', 'news', 'entry.n_nintl', 'entry.n_nintl_d', { act: 'go:nintl' }], ['accent', 'news', 'entry.n_ndom', 'entry.n_ndom_d', { act: 'go:ndom' }]], // v4.6.0 國際新聞／國內新聞・消息
      sec: 'entry.n_next',
      tabs: [['calendar', 'entry.n_sched'], ['list', 'entry.n_draw'], ['trophy', 'entry.n_result']] },
    // v4.4.0 社群頁（A_social_v2）：討論區大卡、國內／國際賽事（只看時程）、賽事爭議公告
    social: { sub: 'entry.social_sub', tab4: 1, disputes: 1, dock: 1,
      hero: ['glass', 'chats', 'entry.s_forum', 'entry.s_forum_d', { act: 'forum', cls: 'fm-forum' }],
      pair: [['accent', 'flag', 'entry.s_dom', 'entry.s_sched_d', { act: 'sched:dom' }], ['dark', 'globe', 'entry.s_intl', 'entry.s_sched_d', { act: 'sched:intl' }]],
      sec: 'entry.s_disputes',
      tabs: [['chats', 'entry.s_forum', 'forum'], ['flag', 'entry.s_dom', 'sched:dom'], ['globe', 'entry.s_intl', 'sched:intl'], ['dispute', 'entry.s_dispute', 'disputes']] }
  };
  // 討論區列表頁的分頁列（同社群頁，第一格＝討論區本身）
  var FORUM_TABS = [['chats', 'entry.s_forum', 'ftop'], ['flag', 'entry.s_dom', 'sched:dom'], ['globe', 'entry.s_intl', 'sched:intl'], ['dispute', 'entry.s_dispute', 'disputes']];
  var ROLES = ['judge', 'coach', 'news', 'social'];
  var CHIPS = [['calendar', 'entry.n_sched'], ['list', 'entry.n_draw'], ['trophy', 'entry.n_result']];

  var host = null, role = null, state = 'ok', bg = null, raf = 0, toastT = 0, metaPrev = null, offs = [];
  var reduce = function () { return !!(W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  // 目前的 WRbeta 佈景主題（body.lt-<id>）；沒有或不認得＝簡約亮色（跟 CSS 預設值一致）。明暗只看主題，不看系統深色。
  var themeId = function () { var c = D.body.classList; for (var i = 0; i < c.length; i++) { if (c[i].indexOf('lt-') === 0 && PALETTES[c[i].slice(3)]) return c[i].slice(3); } return 'light'; };
  // v4.5.0（White 要的，v4.3.0 留下的）：瞄準鏡的金屬感再淡一點——高光／反射（uH1、uC1–uC3、uRim）×0.75、底下反光（uBnc）×0.8；GEN 區段（gen_theme.py 產生）不動，在這裡疊
  var TUNE = { scope: { uH1: .75, uC1: .75, uC2: .75, uC3: .75, uRim: .75, uBnc: .8 } };
  var pal = function () {
    var id = themeId(), P = PALETTES[id], t = TUNE[id]; if (!t) return P;
    var q = {}; Object.keys(P.pal).forEach(function (k) { q[k] = t[k] ? P.pal[k].map(function (v) { return Math.round(v * t[k] * 1e4) / 1e4; }) : P.pal[k]; });
    return { dark: P.dark, meta: P.meta, pal: q };
  };
  var themeSeen = null, metaSet = null;
  function setMeta() {
    var mc = D.querySelector('meta[name=theme-color]'); if (!mc) return;
    if (metaPrev == null) metaPrev = mc.getAttribute('content');
    else if (metaSet != null && mc.getAttribute('content') !== metaSet) metaPrev = mc.getAttribute('content'); // 換主題時 App 自己改過 theme-color：關掉時要還原成新主題的
    metaSet = pal().meta; mc.setAttribute('content', metaSet);
  }
  function onTheme() {
    if (!host || host.hidden) return;
    var id = themeId(); if (id === themeSeen) return;
    themeSeen = id; host.setAttribute('data-wr-theme', id); setMeta();
    if (bg && bg.setPalette) { try { bg.setPalette(pal().pal); } catch (e) {} }
  }

  function tile(t, wide, cls) {
    var o = t[4] || {}, nm = T(t[2]);
    return '<button type="button" class="wr-tile wr-tile--' + t[0] + ' wr-press' + (wide ? ' wr-tile--wide wr-tile--hero' : '') + (cls ? ' ' + cls : '') + (o.cls ? ' ' + o.cls : '') + '"' + (o.act ? ' data-act="' + o.act + '"' : ' data-wip="' + esc(nm) + '"') + '>' + DECO +
      '<span class="t-ic">' + svg(t[1], wide ? 'wr-ic wr-ic--lg' : 'wr-ic') + '</span><span class="t-go">' + svg('chevron', 'wr-ic wr-ic--sm') + '</span>' +
      (o.wip ? '<span class="t-tag t-tag--in"><span class="wr-badge">' + esc(T('coach.wip')) + '</span></span>' : '') +
      '<span class="t-name' + (o.fit ? ' t-name--fit' : '') + '">' + esc(nm) + '</span><span class="t-desc">' + esc(T(t[3])) + '</span>' + '</button>';
  }
  // v4.5.0 裁判頁「各國賽事」：同一張卡上下切半（上＝國內 accent、下＝國際 dark），各開國內／國際公布欄（HANDOFF 第 5 點、split.css）
  function splitHTML() {
    return '<div class="sp-card" role="group" aria-label="' + esc(T('entry.j_events')) + '">' + ['dom', 'intl'].map(function (k) {
      return '<button type="button" class="sp-half wr-tile--' + (k === 'dom' ? 'accent' : 'dark') + ' wr-press" data-act="sched:' + k + '"><span class="t-ic">' + svg(k === 'dom' ? 'flag' : 'globe') + '</span>' +
        '<span class="sp-tx"><span class="t-name">' + esc(T('entry.s_' + k)) + '</span><span class="t-desc">' + esc(T('entry.sp_' + k + '_d')) + '</span></span><span class="t-go">' + svg('chevron', 'wr-ic wr-ic--sm') + '</span></button>';
    }).join('') + '</div>';
  }
  function badge(k) {
    if (k === 'ok') return '<span class="wr-badge wr-badge--ok">' + svg('check', 'wr-ic wr-ic--sm') + esc(T('entry.checked')) + '</span>';
    if (k === 'wait') return '<span class="wr-badge wr-badge--wait">' + svg('clock', 'wr-ic wr-ic--sm') + esc(T('entry.pending')) + '</span>';
    if (k === 'hot') return '<span class="wr-badge wr-badge--hot">' + esc(T('entry.hot')) + '</span>';
    if (k === 'soft') return '<span class="wr-badge wr-badge--soft">' + esc(T('entry.discuss')) + '</span>';
    return svg('chevron', 'wr-ic wr-ic--sm');
  }
  function listHTML(P) {
    if (P.disputes) return disputesHTML();
    if (P.next) return nextHTML();
    if (state === 'loading') return '<ul class="wr-list" aria-busy="true"><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li></ul><p class="wr-sr" role="status">' + esc(T('entry.loading')) + '</p>';
    if (state === 'empty') return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + svg('empty') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.empty')) + '</span><span class="r-meta">' + esc(T('entry.empty_d')) + '</span></span></div>';
    if (state === 'error') return '<div class="wr-state wr-state--error" role="alert"><span class="r-ic">' + svg('alert') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.error')) + '</span><span class="r-meta">' + esc(T('entry.error_d')) + '</span></span><button type="button" class="wr-chip wr-chip--primary wr-press" id="entryRetry">' + esc(T('entry.retry')) + '</button></div>';
    if (P.events) return '<ul class="wr-list">' + P.events.map(function (e) {
      return '<li><div class="wr-event"><div class="e-top"><span class="r-ic">' + svg('calendar') + '</span><span class="r-body"><span class="r-title">' + esc(T(e[0])) + '</span><span class="r-meta">' + esc(T(e[1])) + '</span></span></div><div class="e-chips">' +
        CHIPS.slice(0, e[2]).map(function (c, i) { var nm = T(c[1]); return '<button type="button" class="wr-chip wr-press' + (i === 0 ? ' wr-chip--primary' : '') + '" data-wip="' + esc(nm) + '">' + svg(c[0], 'wr-ic wr-ic--sm') + esc(nm) + '</button>'; }).join('') + '</div></div></li>';
    }).join('') + '</ul>';
    return '<ul class="wr-list">' + P.rows.map(function (r) {
      return '<li><button type="button" class="wr-row wr-press" data-wip="' + esc(T(r[1])) + '"><span class="r-ic">' + svg(r[0]) + '</span><span class="r-body"><span class="r-title">' + esc(T(r[1])) + '</span><span class="r-meta">' + esc(T(r[2])) + '</span></span><span class="r-end">' + badge(r[3]) + '</span></button></li>';
    }).join('') + '</ul>';
  }
  // v4.6.0 頁首：‹ 上一頁＋首頁（左）、回選手（右）。上一頁＝App.back.back()（Android 返回鍵／手勢同一套：回到剛剛來的那一頁）
  function topbarHTML() {
    return '<div class="wr-topbar wr-in" style="--i:0"><span class="wr-tb-l"><button type="button" class="wr-iconbtn wr-press" id="entryBack" aria-label="' + esc(T('entry.back')) + '">' + svg('left') + '</button>' +
      '<button type="button" class="wr-iconbtn wr-press" id="entryHome" aria-label="' + esc(T('home.go_home')) + '">' + svg('home') + '</button></span>' +
      '<button type="button" class="wr-pill wr-press" id="entryPlayer">' + svg('back', 'wr-ic wr-ic--sm') + esc(T('coach.to_player')) + '</button></div>';
  }
  // v4.6.0 子頁（NAV_TREE）：sched＝國內／國際賽事（原本是底部清單，改成頁面才能「上一頁」回來源頁）；ndom／nintl／art／cplayers／cplayer 在 app-pages.js
  function subHTML(k, p) {
    var body = '', title = '', sub = '';
    if (k === 'sched') { title = T('entry.s_' + p); body = schedPageInner(p); }
    else if (W.WREntryPages) { var r = W.WREntryPages.html(k, p, api) || {}; title = r.title || ''; sub = r.sub || ''; body = r.body || ''; }
    return '<div class="wr-view"><div class="wr-screen wr-subpg" data-sub="' + esc(k) + '">' + topbarHTML() +
      '<div class="wr-head wr-head--sub"><h1 class="wr-title wr-title--sub">' + esc(title) + '</h1>' + (sub ? '<p class="wr-sub">' + esc(sub) + '</p>' : '') + '</div>' +
      '<div class="wr-subbody">' + body + '</div></div></div>';
  }
  function isSub(k) { return k === 'sched' || !!(W.WREntryPages && W.WREntryPages.has(k)); }
  function viewHTML(k, p) {
    if (k === 'forum') return '<div class="wr-view">' + (W.WRForum ? W.WRForum.html(api) : '') + '</div>';
    if (isSub(k)) return subHTML(k, p);
    var P = PAGES[k];
    var tiles = (P.hero ? tile(P.hero, true) : '') + (P.split ? splitHTML() : '') + (P.wide ? tile(P.wide, false, 'wr-tile--wide') : '') + (P.wide2 ? tile(P.wide2, false, 'wr-tile--wide') : '') + (P.pair ? '<div class="wr-pair">' + P.pair.map(function (t) { return tile(t, false); }).join('') + '</div>' : '') +
      (P.pair2 ? '<div class="wr-pair">' + P.pair2.map(function (t) { return tile(t, false); }).join('') + '</div>' : '');
    var tabs = P.tabs.map(function (t, i) { var nm = T(t[1]); return '<button type="button" class="wr-tab wr-press' + (i === 0 ? ' is-active" aria-current="page"' : '"') + (t[2] ? ' data-act="' + t[2] + '"' : ' data-wip="' + esc(nm) + '"') + '>' + svg(t[0]) + '<span>' + esc(nm) + '</span></button>'; }).join('');
    var real = !!(P.disputes || P.next); // 爭議公告、新聞頁接下來的賽事是真資料：不標「範例資料」
    return '<div class="wr-view"><div class="wr-screen">' +
      topbarHTML() +
      '<div class="wr-head wr-in" style="--i:1"><h1 class="wr-title">' + esc(T('home.' + k)) + '</h1><p class="wr-sub">' + esc(T(P.sub)) + '</p></div>' +
      '<div class="wr-tiles wr-in" style="--i:2">' + tiles + '</div>' +
      (P.bul ? bulHTML() : '') +
      '<section class="wr-section wr-in" style="--i:4' + (P.bul ? ';margin-top:20px' : '') + '"' + (P.disputes ? ' id="entryDisputes"' : P.next ? ' id="entryNext"' : '') + '><div class="wr-sec-head"><h2 class="wr-sec-title">' + esc(T(P.sec)) + '</h2>' +
      (real ? '<span class="wr-sec-act"></span>' : '<span class="wr-badge">' + esc(T('entry.sample')) + '</span>') + '</div><div class="wr-sec-body">' + listHTML(P) + '</div></section>' +
      '</div>' +
      (P.dock ? '' : '<nav class="wr-tabbar' + (P.tab4 ? ' fm-tab4' : '') + ' wr-in" aria-label="' + esc(T('entry.tabs_aria')) + '">' + tabs + '</nav>') + '</div>'; // v4.5.0：有 dock 的頁面分頁列在 #entryDock
  }
  function html(k) {
    return '<div class="wr-bg"></div><div class="wr-frost"></div><div class="wr-grain"></div>' + viewHTML(k, param) +
      '<button type="button" class="wr-gyro">' + svg('gyro', 'wr-ic wr-ic--sm') + esc(T('entry.gyro')) + '</button>' +
      '<div class="wr-toast" role="status" aria-live="polite"></div>';
  }

  // ---------- v4.4.0 賽程佈告（schedule.json）----------
  // 格式：{ updated: 'YYYY-MM-DD', dom: [ev], intl: [ev] }；ev＝{ title, start:'YYYY-MM-DD', end, place, url, src }。
  // v4.5.0（White 2026-12-11）：已結束的也顯示——未結束的在上（開始日新的在前）、已結束的在下（最近結束的在前）；已結束灰色標籤＋整列略淡，進行中加標籤。
  //   教練頁整頁不動（oldBul：照舊只列還沒結束的、依開始日期排）；新聞頁「接下來的賽事」只列還沒結束的、最近的在前。
  var sched = { st: 'idle', data: null, scope: 'dom', p: null };
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function schedLoad(force) {
    if (sched.p && !force) return sched.p;
    sched.st = 'loading';
    sched.p = fetch('schedule.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) { sched.data = j && typeof j === 'object' ? j : {}; sched.st = 'ok'; }, function () { sched.st = 'error'; sched.p = null; })
      .then(function () { return Promise.all([newsLoad().catch(function () {}), zhLoad()]); })
      .then(function () { paintBul(); });
    return sched.p;
  }
  // v4.6.0 國內賽事細節（news.json 的 ev：賽事名稱 → news/ev_*.json）與國際中文翻譯（intl_zh.json，只在中文版讀）
  var extra = { news: null, np: null, zh: null, zp: null };
  function newsLoad() {
    if (!extra.np) extra.np = fetch('news.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) { extra.news = j && typeof j === 'object' ? j : {}; return extra.news; }, function (e) { extra.np = null; throw e; });
    return extra.np;
  }
  function zhOn() { return !(W.wrT && W.wrT.lang && W.wrT.lang() !== 'zh-TW'); }
  function zhLoad() {
    if (!zhOn()) return Promise.resolve(null);
    if (!extra.zp) extra.zp = fetch('intl_zh.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) { extra.zh = j && typeof j === 'object' ? j : {}; return extra.zh; }, function () { extra.zp = null; return null; });
    return extra.zp;
  }
  function zhT(kind, en) { var z = zhOn() && extra.zh && extra.zh[kind]; return z && typeof z[en] === 'string' && z[en] ? z[en] : en; } // 沒有翻譯就顯示原文
  function evTitle(e, scope) { return scope === 'intl' ? zhT('t', e.title) : e.title; }
  function evBase(e) {
    var ev = extra.news && extra.news.ev; if (!ev) return '';
    if (ev[e.title]) return e.title;
    var b = String(e.title || '').replace(/－[^－]+$/, ''); return ev[b] ? b : '';
  }
  function schedValid(scope) {
    return (sched.data && Array.isArray(sched.data[scope]) ? sched.data[scope] : []).filter(function (e) { return e && typeof e.title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.start || ''); });
  }
  function endOf(e) { return /^\d{4}-\d{2}-\d{2}$/.test(e.end || '') && e.end >= e.start ? e.end : e.start; }
  function cmp(x, y) { return x < y ? -1 : x > y ? 1 : 0; }
  // mode：'old'＝v4.4.0 舊排法（教練頁）；'next'＝只列未結束、開始日早的在前；其他＝v4.5.0 全部（未結束在上、已結束在下）
  function schedList(scope, mode) {
    var a = schedValid(scope), t = today();
    if (mode === 'old' || mode === 'next') return a.filter(function (e) { return endOf(e) >= t; }).sort(function (x, y) { return cmp(x.start, y.start); });
    var up = a.filter(function (e) { return endOf(e) >= t; }).sort(function (x, y) { return cmp(y.start, x.start); });
    var past = a.filter(function (e) { return endOf(e) < t; }).sort(function (x, y) { return cmp(endOf(y), endOf(x)) || cmp(y.start, x.start); });
    return up.concat(past);
  }
  function stateOf(e) { var t = today(); return endOf(e) < t ? 'past' : e.start <= t ? 'live' : 'soon'; }
  function md(d) { var p = String(d || '').split('-'); return p.length === 3 ? (+p[1]) + '/' + (+p[2]) : ''; }
  function evMeta(e, scope) { return md(e.start) + (endOf(e) !== e.start ? '–' + md(endOf(e)) : '') + (e.place ? T('entry.dot') + (scope === 'intl' ? zhT('p', e.place) : e.place) : ''); }
  function evTag(st) { return st === 'live' ? '<span class="b-tag b-tag--live">' + esc(T('entry.st_live')) + '</span>' : st === 'past' ? '<span class="b-tag b-tag--past">' + esc(T('entry.st_past')) + '</span>' : ''; }
  function evUrl(e) { return /^https:\/\//.test(e.url || '') ? e.url : ''; }
  function schedState() {
    if (sched.st === 'loading' || sched.st === 'idle') return '<li class="fm-bul-st" role="status">' + esc(T('entry.loading')) + '</li>';
    if (sched.st === 'error') return '<li class="fm-bul-st" role="alert">' + esc(T('entry.sched_err')) + ' <button type="button" class="wr-chip wr-press" data-act="sched-retry">' + esc(T('entry.retry')) + '</button></li>';
    return '';
  }
  // 公布欄（裁判／教練頁）：最多 max 列
  function schedRows(scope, max, mode) {
    var w = schedState(); if (w) return w;
    var a = schedList(scope, mode); if (max) a = a.slice(0, max);
    if (!a.length) return '<li class="fm-bul-st" role="status">' + esc(T('entry.sched_empty')) + '</li>';
    return a.map(function (e) {
      var p = e.start.split('-'), st = mode === 'old' ? 'soon' : stateOf(e);
      var inner = '<span class="b-d"><i>' + esc(T('entry.month_n', [p[1]])) + '</i><b>' + esc(p[2]) + '</b></span><span class="b-body"><span class="b-t">' + esc(evTitle(e, scope)) + '</span><span class="b-m">' + esc(evMeta(e, scope)) + '</span></span>' + (mode === 'old' ? '' : evTag(st));
      var url = evUrl(e), cls = 'b-row' + (st === 'past' ? ' is-past' : ''), base = scope === 'dom' ? evBase(e) : '';
      if (base) return '<li><button type="button" class="' + cls + ' wr-press" data-act="ev:' + esc(base) + '">' + inner + '</button></li>'; // v4.6.0 國內：點開＝App 裡讀好的內容
      return '<li>' + (url ? '<a class="' + cls + (mode === 'old' ? '' : ' wr-press') + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : '<div class="' + cls + '">' + inner + '</div>') + '</li>';
    }).join('');
  }
  // 清單面板（openSched）：整份、按月分組，每列：日期塊＋標題＋日期地點＋狀態標籤＋外連鈕（sched.css .fm-sl）
  function panelRows(scope) {
    var w = schedState(); if (w) return w;
    var a = schedList(scope); if (!a.length) return '<li class="fm-bul-st" role="status">' + esc(T('entry.sched_empty')) + '</li>';
    var lastM = '', out = '';
    a.forEach(function (e) {
      var p = e.start.split('-'), m = p[0] + '-' + p[1], st = stateOf(e), url = evUrl(e);
      if (m !== lastM) { lastM = m; out += '<li class="b-mon">' + esc(T('entry.ym', [p[0], +p[1]])) + '</li>'; }
      var base = scope === 'dom' ? evBase(e) : '';
      var inner = '<span class="b-d"><i>' + esc(T('entry.month_n', [+p[1]])) + '</i><b>' + esc(+p[2]) + '</b></span><span class="b-body"><span class="b-t">' + esc(evTitle(e, scope)) + '</span><span class="b-m">' + esc(evMeta(e, scope)) + '</span></span>' +
        '<span class="b-end">' + evTag(st) + (base ? '<span class="b-go">' + svg('chevron') + '</span>' : url ? '<span class="b-go">' + svg('ext') + '</span>' : '') + '</span>';
      if (base) { out += '<li><button type="button" class="b-row wr-press' + (st === 'past' ? ' is-past' : '') + '" data-act="ev:' + esc(base) + '">' + inner + '</button></li>'; return; }
      out += '<li>' + (url ? '<a class="b-row wr-press' + (st === 'past' ? ' is-past' : '') + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : '<div class="b-row' + (st === 'past' ? ' is-past' : '') + '">' + inner + '</div>') + '</li>';
    });
    return out;
  }
  // 新聞頁「接下來的賽事」（v4.5.0 接 schedule.json）：國內＋國際未結束的，最近的在前，最多 5 筆
  function nextHTML() {
    var w = schedState(); if (w) return '<ul class="wr-list">' + w + '</ul>';
    var a = schedList('dom', 'next').map(function (e) { return [e, 'dom']; }).concat(schedList('intl', 'next').map(function (e) { return [e, 'intl']; }))
      .sort(function (x, y) { return cmp(x[0].start, y[0].start); }).slice(0, 5);
    if (!a.length) return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + svg('empty') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.sched_empty')) + '</span></span></div>';
    return '<ul class="wr-list">' + a.map(function (x) {
      var e = x[0], st = stateOf(e), url = evUrl(e), base = x[1] === 'dom' ? evBase(e) : '';
      var inner = '<span class="r-ic">' + svg(x[1] === 'dom' ? 'flag' : 'globe') + '</span><span class="r-body"><span class="r-title">' + esc(evTitle(e, x[1])) + '</span><span class="r-meta">' + esc(evMeta(e, x[1])) + '</span></span>' +
        '<span class="r-end"><span class="wr-badge' + (st === 'live' ? ' wr-badge--hot' : '') + '">' + esc(st === 'live' ? T('entry.st_live') : T('entry.tag_' + x[1])) + '</span>' + (base ? svg('chevron', 'wr-ic wr-ic--sm') : url ? svg('ext', 'wr-ic wr-ic--sm') : '') + '</span>';
      if (base) return '<li><button type="button" class="wr-row wr-press" data-act="ev:' + esc(base) + '">' + inner + '</button></li>';
      return '<li>' + (url ? '<a class="wr-row wr-press" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : '<div class="wr-row">' + inner + '</div>') + '</li>';
    }).join('') + '</ul>';
  }
  function schedFoot() {
    var u = sched.data && sched.data.updated;
    return svg('lock') + esc(T('entry.sched_foot')) + (u ? esc(T('entry.sched_updated', [u])) : '');
  }
  function bulHTML() {
    return '<section class="fm-bul wr-in" style="--i:3" aria-label="' + esc(T('entry.bul')) + '"><div class="b-head"><div class="b-ttl">' + svg('calendar') + esc(T('entry.bul')) + '</div>' +
      '<div class="fm-toggle" role="tablist">' + ['dom', 'intl'].map(function (k) { return '<span role="tab" tabindex="0" data-act="bul:' + k + '" aria-selected="' + (sched.scope === k) + '" class="' + (sched.scope === k ? 'on' : '') + '">' + esc(T('entry.bul_' + k)) + '</span>'; }).join('') + '</div></div>' +
      '<ul class="fm-bul-ul">' + schedRows(sched.scope, 5, PAGES[role] && PAGES[role].oldBul ? 'old' : '') + '</ul><div class="b-foot">' + schedFoot() + '</div></section>';
  }
  function paintBul() {
    if (!host || host.hidden) return;
    var b = host.querySelector('.fm-bul'); if (b) b.outerHTML = bulHTML().replace(' wr-in"', '"');
    var sh = host.querySelector('.wr-sched-pg .fm-sl ul'); if (sh) sh.innerHTML = panelRows(sh.dataset.scope);
    var nx = host.querySelector('#entryNext .wr-sec-body'); if (nx) nx.innerHTML = nextHTML();
    var sf = host.querySelector('.wr-sched-pg .b-foot'); if (sf) sf.innerHTML = schedFoot();
  }
  // 點「國內賽事／國際賽事」：底部清單列出全部時程（不能互動；v4.5.0 整塊 accent／dark 面板、可切換國內／國際）
  // v4.6.0（NAV_TREE）：國內／國際賽事改成「頁面」（共用頁：從哪進、上一頁就回哪）；以前是底部清單
  function openSched(scope) { go('sched', scope === 'intl' ? 'intl' : 'dom'); }
  function schedPageInner(scope) {
    return '<section class="wr-sched-pg" aria-label="' + esc(T('entry.s_' + scope)) + '">' +
      '<div class="fm-toggle fm-toggle--sheet" role="tablist">' + ['dom', 'intl'].map(function (k) { return '<span role="tab" tabindex="0" data-act="ss:' + k + '" aria-selected="' + (scope === k) + '" class="wr-press' + (scope === k ? ' on' : '') + '">' + esc(T('entry.s_' + k)) + '</span>'; }).join('') + '</div>' +
      '<div class="fm-sl wr-tile--' + (scope === 'dom' ? 'accent' : 'dark') + '"><div class="b-in"><ul data-scope="' + scope + '">' + panelRows(scope) + '</ul><div class="b-foot">' + schedFoot() + '</div></div></div></section>';
  }
  var sheetEl = null;
  function closeSheet() { if (sheetEl) { sheetEl.remove(); sheetEl = null; if (dock && host && !host.hidden && dockRole(role)) try { dock.arm(); } catch (e) {} } if (App.back) App.back.drop('entry-sheet'); }
  function openSheet(inner, onClose) { // 給 app-forum.js 用的共用底部清單
    closeSheet();
    var el = D.createElement('div'); el.className = 'fm-sheet-wrap';
    el.innerHTML = '<div class="fm-scrim" data-act="sheet-x"></div>' + inner;
    host.appendChild(el); sheetEl = el; el._onClose = onClose;
    if (App.back) App.back.push('entry-sheet', closeSheet);
    return el;
  }

  // ---------- v4.4.0 賽事爭議公告（Firestore disputes，公開讀；只有管理員發） ----------
  var disp = { st: 'idle', items: [] };
  function cloudPub() { var C = W.WRCloud; return C && C.fbPub ? C.fbPub() : null; }
  function dispLoad() {
    var c = cloudPub();
    if (!c) { disp.st = W.WRCloud && W.WRCloud.enabled ? 'wait' : 'off'; return; }
    disp.st = 'loading';
    var F = c.F;
    F.getDocs(F.query(F.collection(c.db, 'disputes'), F.orderBy('date', 'desc'), F.limit(20))).then(function (qs) {
      disp.items = qs.docs.map(function (d) { var x = d.data(); x.id = d.id; return x; }); disp.st = 'ok';
    }, function () { disp.st = 'error'; }).then(paintDisp);
  }
  function disputesHTML() {
    if (disp.st === 'idle') dispLoad();
    if (disp.st === 'loading' || disp.st === 'idle' || disp.st === 'wait') return '<ul class="wr-list" aria-busy="true"><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li></ul><p class="wr-sr" role="status">' + esc(T('entry.loading')) + '</p>';
    if (disp.st === 'error' || disp.st === 'off') return '<div class="wr-state wr-state--error" role="alert"><span class="r-ic">' + svg('alert') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.error')) + '</span><span class="r-meta">' + esc(T('entry.error_d')) + '</span></span><button type="button" class="wr-chip wr-chip--primary wr-press" data-act="disp-retry">' + esc(T('entry.retry')) + '</button></div>';
    if (!disp.items.length) return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + svg('empty') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.disp_empty')) + '</span><span class="r-meta">' + esc(T('entry.disp_empty_d')) + '</span></span></div>';
    return '<ul class="fm-anns">' + disp.items.map(function (x) {
      return '<li class="fm-ann"><div class="a-top"><span class="a-off">' + svg('shield') + esc(T('entry.disp_official')) + '</span><span class="a-date">' + esc(x.date || '') + '</span></div><h3>' + esc(x.title) + '</h3>' +
        '<div class="a-res"><b>' + esc(T('entry.disp_result')) + '</b><u>' + esc(x.result) + '</u></div><div class="a-why">' + esc(x.reason) + '</div>' +
        '<div class="a-foot">' + svg('lock') + esc(T('entry.disp_foot')) + '</div>' +
        (isAdm() ? '<div class="a-adm"><button type="button" class="wr-chip wr-press" data-act="disp-del" data-id="' + esc(x.id) + '">' + esc(T('entry.disp_del')) + '</button></div>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function isAdm() { return !!(W.WRMember && W.WRMember.admin); }
  function paintDisp() {
    if (!host || host.hidden || role !== 'social') return;
    var b = host.querySelector('#entryDisputes .wr-sec-body'); if (b) b.innerHTML = disputesHTML();
    var a = host.querySelector('#entryDisputes .wr-sec-act'); if (a) a.innerHTML = isAdm() ? '<button type="button" class="wr-chip wr-chip--primary wr-press" data-act="disp-new">' + svg('plus', 'wr-ic wr-ic--sm') + esc(T('entry.disp_new')) + '</button>' : '';
  }
  function dispForm() {
    var c = cloudPub(); if (!c || !isAdm()) return;
    var el = openSheet('<section class="fm-sheet fm-sheet--form" role="dialog" aria-modal="true" aria-labelledby="dpH"><div class="grab"></div><h2 id="dpH">' + esc(T('entry.disp_new')) + '</h2>' +
      '<label class="fm-lab"><span>' + esc(T('entry.disp_f_title')) + '</span></label><input class="fm-input fm-in" id="dpTitle" maxlength="60">' +
      '<label class="fm-lab"><span>' + esc(T('entry.disp_result')) + '</span></label><input class="fm-input fm-in" id="dpRes" maxlength="30" placeholder="' + esc(T('entry.disp_f_res_ph')) + '">' +
      '<label class="fm-lab"><span>' + esc(T('entry.disp_f_date')) + '</span></label><input class="fm-input fm-in" id="dpDate" type="date" value="' + today() + '">' +
      '<label class="fm-lab"><span>' + esc(T('entry.disp_f_reason')) + '</span></label><textarea class="fm-input fm-in fm-ta" id="dpWhy" maxlength="1000" rows="4"></textarea>' +
      '<div class="g-btns"><button type="button" class="wr-btn wr-press" data-act="sheet-x">' + esc(T('entry.cancel')) + '</button><button type="button" class="wr-btn wr-btn--primary wr-press" id="dpGo">' + esc(T('entry.disp_post')) + '</button></div></section>');
    el.querySelector('#dpGo').onclick = function () {
      var g = function (id) { return el.querySelector(id).value.trim(); }, d = { title: g('#dpTitle'), result: g('#dpRes'), reason: g('#dpWhy'), date: g('#dpDate') };
      if (!d.title || !d.result || !d.reason || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) { toast(T('entry.disp_f_need')); return; }
      var F = c.F, b = this; b.disabled = true;
      F.addDoc(F.collection(c.db, 'disputes'), { title: d.title, result: d.result, reason: d.reason, date: d.date, created: F.serverTimestamp(), updated: F.serverTimestamp() })
        .then(function () { closeSheet(); toast(T('entry.disp_posted')); dispLoad(); }, function (e) { b.disabled = false; toast(T('entry.failed', [String(e && (e.code || e.message) || e)])); });
    };
  }
  function dispDel(id) {
    var c = cloudPub(); if (!c || !isAdm() || !W.confirm(T('entry.disp_del_q'))) return;
    c.F.deleteDoc(c.F.doc(c.db, 'disputes', id)).then(function () { toast(T('entry.disp_deleted')); dispLoad(); }, function (e) { toast(T('entry.failed', [String(e && (e.code || e.message) || e)])); });
  }

  // ---------- 提示 ----------
  function toast(msg) {
    var t = host && host.querySelector('.wr-toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show'); clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  // ---------- 視差（改寫自交付包 entry.js；只在打開時跑） ----------
  var px = { tx: .22, ty: .08, cx: .22, cy: .08, mode: 'auto', last: 0, t0: 0, lastF: 0 };
  function on(el, n, f, o) { el.addEventListener(n, f, o); offs.push(function () { el.removeEventListener(n, f, o); }); }
  function setTarget(x, y, m) { px.tx = Math.max(-.5, Math.min(.5, x)); px.ty = Math.max(-.5, Math.min(.5, y)); px.mode = m; px.last = performance.now(); }
  function writePx() { host.style.setProperty('--px', px.cx.toFixed(4)); host.style.setProperty('--py', px.cy.toFixed(4)); }
  function loop(now) {
    raf = 0; if (!host || host.hidden) return;
    if (!D.hidden && now - px.lastF >= 1000 / 30 - 2) {
      px.lastF = now; var t = (now - px.t0) / 1000;
      if (px.mode !== 'auto' && px.mode !== 'frozen' && now - px.last > 4000) px.mode = 'auto';
      if (px.mode === 'auto') { px.tx = .42 * Math.sin(t * 2 * Math.PI / 7.5); px.ty = .22 * Math.sin(t * 2 * Math.PI / 9.5 + .8); }
      px.cx += (px.tx - px.cx) * .14; px.cy += (px.ty - px.cy) * .14; writePx();
    }
    raf = requestAnimationFrame(loop);
  }
  function startFx() {
    px.cx = px.tx = .22; px.cy = px.ty = .08; px.mode = 'auto'; px.t0 = performance.now(); writePx();
    var red = reduce();
    on(W, 'pointermove', function (e) { if (e.pointerType === 'touch') return; setTarget(e.clientX / innerWidth - .5, e.clientY / innerHeight - .5, 'pointer'); });
    var gy = host.querySelector('.wr-gyro');
    var onOrient = function (e) { if (e.gamma == null) return; setTarget(e.gamma / 45, (e.beta - 45) / 60, 'gyro'); };
    var enableGyro = function () { on(W, 'deviceorientation', onOrient); gy.classList.remove('show'); };
    if (W.DeviceOrientationEvent && !red) {
      var isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (isIOS && typeof DeviceOrientationEvent.requestPermission === 'function') {
        gy.classList.add('show');
        gy.onclick = function () { DeviceOrientationEvent.requestPermission().then(function (r) { if (r === 'granted') enableGyro(); else gy.classList.remove('show'); }).catch(function () { gy.classList.remove('show'); }); };
      } else if (W.matchMedia && W.matchMedia('(pointer:coarse)').matches) enableGyro();
    }
    // 按下回饋：手指按住時 .is-pressed（iOS 上 :active 不穩）
    on(host, 'pointerdown', function (e) { var el = e.target.closest && e.target.closest('.wr-press'); if (el) el.classList.add('is-pressed'); });
    var unpress = function () { [].forEach.call(host.querySelectorAll('.is-pressed'), function (e) { e.classList.remove('is-pressed'); }); };
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { on(D, n, unpress); }); on(W, 'blur', unpress);
    if (W.WRBgMetal) { try { bg = W.WRBgMetal.mount(host.querySelector('.wr-bg'), { parallaxEl: host, palette: pal().pal }); } catch (e) { bg = null; } }
    if (W.MutationObserver) { var mo = new MutationObserver(onTheme); mo.observe(D.body, { attributes: true, attributeFilter: ['class'] }); offs.push(function () { mo.disconnect(); }); }
    if (!red) raf = requestAnimationFrame(loop);
  }
  function stopFx() {
    if (raf) cancelAnimationFrame(raf); raf = 0;
    offs.forEach(function (f) { f(); }); offs = [];
    if (bg) { try { bg.destroy(); } catch (e) {} bg = null; }
    clearTimeout(toastT);
  }

  // ---------- 打開／關閉 ----------
  function bind() {
    if (role === 'forum') { if (W.WRForum) W.WRForum.bind(api); return; }
    D.getElementById('entryHome').onclick = goHome;
    D.getElementById('entryPlayer').onclick = close;
    D.getElementById('entryBack').onclick = function () { if (App.back && App.back.back()) return; goBack(); };
    host.querySelector('.wr-screen').addEventListener('click', onWip);
    if (isSub(role)) { if (role === 'sched') schedLoad(); else if (W.WREntryPages) W.WREntryPages.bind(role, param, api); return; }
    var vt = host.querySelector('.wr-view .wr-tabbar'); // 教練頁（沒有 dock）：頁內分頁列
    if (vt) vt.addEventListener('click', function (e) {
      var b = e.target.closest('.wr-tab'); if (!b) return;
      if (b.dataset.act && !b.classList.contains('is-active')) { act(b.dataset.act); return; }
      if (b.classList.contains('is-active')) { host.querySelector('.wr-screen').scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      toast(T('entry.wip_toast', [b.dataset.wip]));
    });
    if (PAGES[role] && (PAGES[role].bul || PAGES[role].next)) schedLoad();
    if (role === 'social') paintDisp();
  }
  // ---------- v4.5.0 底部分頁列＝dock（同分析頁「拍下一張寶寶」的 dock.js WRDockMake） ----------
  // #entryDock（.dk-it 裡是 .wr-tabbar）＋#entryEye（會眨眼的小圓）只建一次，放在 .wr-view 外面；換頁只換分頁按鈕，不重建 dock（dock.js 綁在 document 上的事件不會越積越多）。
  var dock = null, dockEl = null, eyeEl = null;
  function dockRole(k) { return k === 'forum' || !!(PAGES[k] && PAGES[k].dock); }
  function dockLines() { // 可用範圍：頁首（首頁鈕列）下面到畫面底；不看 App 本身的標題列／功能列（被進板畫面蓋住）
    var top = 56, tb = host && host.querySelector('.wr-view .wr-topbar'); if (tb) top = Math.max(top, tb.getBoundingClientRect().bottom);
    return { top: top, bot: W.innerHeight || D.documentElement.clientHeight || 800 };
  }
  function dockTabsHTML(k) {
    var tabs = k === 'forum' ? FORUM_TABS : PAGES[k].tabs, on = k === 'social' ? -1 : 0; // 社群頁是總入口：4 個分頁都是「去別處」，沒有哪顆代表社群頁本身，所以不標亮（標亮的那顆按了只會捲回頂端）
    return tabs.map(function (t, i) { var nm = T(t[1]); return '<button type="button" class="wr-tab wr-press' + (i === on ? ' is-active" aria-current="page"' : '"') + (t[2] ? ' data-act="' + t[2] + '"' : ' data-wip="' + esc(nm) + '"') + '>' + svg(t[0]) + '<span>' + esc(nm) + '</span></button>'; }).join('');
  }
  function dockAttach() {
    if (!dockEl) {
      dockEl = D.createElement('div'); dockEl.className = 'wr-edock'; dockEl.id = 'entryDock'; dockEl.dataset.edge = 'home';
      dockEl.innerHTML = '<button type="button" class="dk-home" aria-label="' + esc(T('entry.dock_home')) + '" title="' + esc(T('entry.dock_home')) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10v9h11v-9"/></svg></button>' +
        '<div class="dk-it wr-edock-it"><nav class="wr-tabbar" aria-label="' + esc(T('entry.tabs_aria')) + '"></nav></div>';
      eyeEl = D.createElement('button'); eyeEl.type = 'button'; eyeEl.className = 'dk-eye wr-eeye'; eyeEl.id = 'entryEye'; eyeEl.dataset.edge = 'left'; eyeEl.hidden = true;
      eyeEl.setAttribute('aria-label', T('entry.dock_show')); eyeEl.innerHTML = '<span class="dk-face"><i class="dk-e"></i><i class="dk-e"></i></span>';
      dockEl.querySelector('.wr-tabbar').addEventListener('click', onDockTab);
    }
    host.appendChild(dockEl); host.appendChild(eyeEl);
    if (!dock && W.WRDockMake) {
      try {
        dock = W.WRDockMake({ key: 'wr_dock_entry_v1', idle: 1800, dock: dockEl, eye: eyeEl, home: dockEl.querySelector('.dk-home'), lines: dockLines, homeMsg: function () { return T('entry.dock_home_msg'); } });
        if (dock) { dock.init({ enabled: !(App.prefs && App.prefs.dockAutoHide === false), active: function () { return !!host && !host.hidden && dockRole(role) && !host.classList.contains('fm-is-open') && !sheetEl; }, toast: toast }); W.WRDockEntry = dock; }
      } catch (e) { dock = null; }
    }
  }
  function dockSet(k) {
    if (!dockEl) return;
    var on = dockRole(k); host.dataset.dock = on ? 'on' : 'off';
    var nav = dockEl.querySelector('.wr-tabbar'); nav.className = 'wr-tabbar' + ((k === 'forum' ? FORUM_TABS : (PAGES[k] || {}).tabs || []).length === 4 ? ' fm-tab4' : '');
    nav.innerHTML = on ? dockTabsHTML(k) : '';
    if (dock) { if (on) { try { dock.shown(); } catch (e) {} } else { try { dock.left(); } catch (e) {} } }
  }
  function onDockTab(e) {
    var b = e.target.closest('.wr-tab'); if (!b) return;
    if (b.classList.contains('is-active')) { var sc = host.querySelector(role === 'forum' ? '#fmScreen' : '.wr-view .wr-screen'); if (sc) sc.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
    var a = b.dataset.act;
    if (a === 'disputes' && role === 'forum') { goBack(); setTimeout(function () { var s = host && host.querySelector('#entryDisputes'); if (s) s.scrollIntoView({ block: 'start' }); }, 60); return; }
    if (a) { act(a); return; }
    toast(T('entry.wip_toast', [b.dataset.wip]));
  }
  function act(a) {
    if (a === 'forum') { go('forum'); return; }
    if (a.indexOf('go:') === 0) { var g = a.slice(3), gi = g.indexOf(':'); if (gi > 0) go(g.slice(0, gi), g.slice(gi + 1)); else go(g); return; }
    if (a.indexOf('ev:') === 0) { go('art', { t: 'ev', name: a.slice(3) }); return; }
    if (a.indexOf('sched:') === 0) { openSched(a.slice(6)); return; }
    if (a.indexOf('bul:') === 0) { sched.scope = a.slice(4); paintBul(); return; }
    if (a.indexOf('ss:') === 0) { if (role === 'sched') { param = a.slice(3) === 'intl' ? 'intl' : 'dom'; render(null); } return; } // 同一頁切國內／國際：不算換頁（上一頁照樣回來源頁）
    if (a === 'sched-retry') { schedLoad(true); paintBul(); return; }
    if (a === 'disputes') { var s = host.querySelector('#entryDisputes'); if (s) s.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'start' }); return; }
    if (a === 'disp-retry') { dispLoad(); paintDisp(); return; }
    if (a === 'disp-new') { dispForm(); return; }
    if (W.WREntryPages) W.WREntryPages.act(a, api);
  }
  function onWip(e) {
    if (e.target.closest('#entryRetry')) { setState('ok'); return; }
    var d = e.target.closest('[data-act]'); if (d) { if (d.dataset.act === 'disp-del') dispDel(d.dataset.id); else act(d.dataset.act); return; }
    var b = e.target.closest('[data-wip]'); if (b) toast(T('entry.wip_toast', [b.dataset.wip]));
  }
  function setState(s) {
    state = ['ok', 'loading', 'empty', 'error'].indexOf(s) >= 0 ? s : 'ok';
    if (!host || host.hidden || !role) return;
    host.querySelector('.wr-sec-body').innerHTML = listHTML(PAGES[role]);
  }
  function open(k, p) {
    if (PAGES[k] == null && k !== 'forum' && !isSub(k)) k = 'coach';
    if (host && !host.hidden) stopFx();
    if (!host) {
      host = D.createElement('div'); host.id = 'wrEntry'; host.className = 'wr-entry'; host.setAttribute('role', 'region'); D.body.appendChild(host);
      host.addEventListener('click', function (e) {
        var x = e.target.closest('[data-act="sheet-x"]'); if (x && sheetEl && sheetEl.contains(x)) { var f = sheetEl._onClose; closeSheet(); if (f) f(); return; }
        var y = e.target.closest('[data-act]'); if (y && sheetEl && sheetEl.contains(y) && /^(ss:|sched-retry$)/.test(y.dataset.act)) act(y.dataset.act); // 賽程清單裡的國內／國際切換、重試
      });
    }
    role = k; param = p == null ? null : p; state = 'ok'; closeSheet();
    host.dataset.page = k; host.setAttribute('aria-label', T(k === 'forum' ? 'entry.s_forum' : 'home.' + k));
    themeSeen = themeId(); host.setAttribute('data-wr-theme', themeSeen);
    host.innerHTML = html(k); host.hidden = false; D.body.classList.add('entry-open'); dockAttach(); bind(); dockSet(k);
    slide(fromRestore ? 'b' : 'f');
    setMeta();
    startFx();
    if (App.back) App.back.push('entry', goHome); // 返回＝回首頁（同 v2.9.5 教練版）
    if (App.coachCtx && !fromRestore) App.coachCtx.end(); // 從首頁重新進來：結束「幫選手記錄」
  }
  // v4.4.0 在進板畫面裡換頁（社群 ⇄ 討論區）：只換 .wr-view，背景與視差不重來；Android 返回＝回上一頁
  // v4.6.0（NAV_TREE 規則 1）：trail 記 {k, p}（頁面＋參數），上一頁＝回到剛剛來的那一頁（共用頁從哪進就回哪）；
  //   App 內 ‹、Android 返回鍵、返回手勢都走 App.back（app-back.js 的 history 防護紀錄），所以一按不會跳出 App。
  var trail = [], param = null, fromRestore = false;
  function same(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }
  function label(k) { return k === 'forum' ? T('entry.s_forum') : k === 'sched' ? T('entry.s_' + param) : PAGES[k] ? T('home.' + k) : (W.WREntryPages && W.WREntryPages.label(k, param)) || ''; }
  function render(dir) {
    host.dataset.page = role; host.setAttribute('aria-label', label(role));
    var v = host.querySelector('.wr-view'); if (v) v.remove();
    var gy = host.querySelector('.wr-gyro'); gy.insertAdjacentHTML('beforebegin', viewHTML(role, param));
    bind(); dockSet(role); if (dir) slide(dir);
  }
  function go(k, p, fromBack) {
    if (typeof p === 'boolean') { fromBack = p; p = null; }
    if (!host || host.hidden) { open(k, p); return; }
    if (k === role && same(p, param)) return;
    if (!fromBack && role) trail.push({ k: role, p: param });
    if (W.WRForum && role === 'forum') W.WRForum.leave();
    closeSheet();
    role = k; param = p == null ? null : p;
    render(fromBack ? 'b' : 'f');
    if (App.back) { if (trail.length) App.back.push('entry-page', goBack); else App.back.drop('entry-page'); }
  }
  function goBack() { var t = trail.pop(); if (!t) { goHome(); return; } go(t.k, t.p, true); }
  // v4.6.0 頁面切換：不用淡入淡出，約 0.15 秒滑動（往下一層從右滑入、上一頁從左滑回）；系統「減少動態效果」或主題動畫關閉＝直接切換
  function motionOff() { return reduce() || !!(App.prefs && App.prefs.fxAnim === false); }
  function slide(dir) {
    if (!host) return;
    host.classList.remove('wr-sl-f', 'wr-sl-b');
    if (motionOff()) return;
    void host.offsetWidth; host.classList.add(dir === 'b' ? 'wr-sl-b' : 'wr-sl-f');
    clearTimeout(slide.t); slide.t = setTimeout(function () { if (host) host.classList.remove('wr-sl-f', 'wr-sl-b'); }, 260);
  }
  // 教練幫選手記錄：離開進板畫面去分析／小白單前存下目前位置，回來（上一頁）時原樣還原
  function snapshot() { return { k: role, p: param, trail: trail.slice() }; }
  function restore(snap) {
    if (!snap) return;
    var root = snap.trail.length ? snap.trail[0].k : snap.k;
    fromRestore = true;
    try { open(root, snap.trail.length ? snap.trail[0].p : snap.p); } finally { fromRestore = false; }
    if (!snap.trail.length) return;
    trail = snap.trail.slice();
    role = snap.k; param = snap.p; render('b');
    if (App.back) App.back.push('entry-page', goBack);
  }
  function close() {
    if (!host || host.hidden) return;
    if (W.WRForum && role === 'forum') W.WRForum.leave();
    closeSheet(); trail = []; param = null;
    if (dock) try { dock.left(); } catch (e) {}
    stopFx(); host.hidden = true; host.innerHTML = ''; role = null; D.body.classList.remove('entry-open');
    var mc = D.querySelector('meta[name=theme-color]'); if (mc && metaPrev != null) mc.setAttribute('content', metaPrev); metaPrev = null; metaSet = null; themeSeen = null;
    if (App.back) { App.back.drop('entry-page'); App.back.drop('entry'); }
  }
  function goHome() { close(); if (App.home && !App.home.on) App.home.show(); }
  // 給 app-forum.js 的介面
  var api = {
    get host() { return host; }, svg: svg, esc: esc, toast: function (m) { toast(m); }, home: goHome, close: close, go: go, back: goBack,
    openSheet: openSheet, closeSheet: closeSheet, sched: function (scope) { openSched(scope); }, reduce: reduce, motionOff: motionOff,
    T: T, news: newsLoad, zh: zhLoad, zhT: zhT, get role() { return role; }, get param() { return param; }, set param(v) { param = v; }, render: function () { render(null); },
    snapshot: snapshot, restore: restore, schedFind: function (name) { return (sched.data && sched.data.dom || []).filter(function (e) { return e.title === name || String(e.title).replace(/－[^－]+$/, '') === name; }); }, schedLoad: schedLoad, evMeta: evMeta
  };
  // 雲端 SDK 載入／登入狀態改變 → 爭議公告重讀；會員狀態改變（管理員）→ 重畫按鈕
  if (W.WRCloud && W.WRCloud.on) W.WRCloud.on(function () { if (disp.st === 'wait' || disp.st === 'off') { disp.st = 'idle'; paintDisp(); } });
  D.addEventListener('wr-member', function () { paintDisp(); }, true);
  App.entry = {
    open: open, close: close, home: goHome, state: setState, ROLES: ROLES, go: go, api: api, back: goBack, get trail() { return trail.slice(); }, get param() { return param; }, _sched: sched, _disp: function () { return disp; }, reloadDisputes: function () { disp.st = 'idle'; paintDisp(); },
    get dock() { return dock; },
    get on() { return !!host && !host.hidden; }, get role() { return host && !host.hidden ? role : null; }, get bg() { return bg; },
    freeze: function (x, y) { px.mode = 'frozen'; px.tx = px.cx = x; px.ty = px.cy = y; if (host) writePx(); if (bg) bg.redraw(); } // 截圖用：固定視差
  };
  // v2.9.4 教練版的別名（首頁、返回鍵與舊測試都用 App.coach）
  App.coach = { open: function () { open('coach'); }, close: close, home: goHome, get on() { return App.entry.role === 'coach'; } };
})(window.WRApp = window.WRApp || {});
