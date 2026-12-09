/* WRbeta 共用底座：資料（sessions／cur／prefs 與儲存）、靶面繪製、數據面板、共用小工具（ask／toast／showTab／attachZoom）
 * 2026-11-19 模組分割（純搬移）：原本在 app.js 同一個函式裡；其他模組的共用名稱掛在 window.WRApp（App.名稱），載入順序見 index.html。
 */
(function (App) {
  'use strict';
  // 給其他模組用（函式）
  App.saveSessions = saveSessions; App.savePrefs = savePrefs; App.isAna = isAna; App.isShared = isShared; App.newSession = newSession; App.newAnalysis = newAnalysis;
  App.fmtTW = fmtTW; App.anaShots = anaShots; App.uncCount = uncCount; App.uncHTML = uncHTML; App.hasUnc = hasUnc; App.shotShortOf = shotShortOf; App.isSighter = isSighter; App.persist = persist; App.tgt = tgt; App.el = el; App.drawTarget = drawTarget;
  App.labelSize = labelSize; App.drawShot = drawShot; App.previewMark = previewMark; App.stat = stat; App.offsetText = offsetText;
  App.renderStats = renderStats; App.shotTable = shotTable; App.attachZoom = attachZoom; App.ask = ask; App.toast = toast; App.toastAct = toastAct;
  App.showTab = showTab;
  // 給其他模組用（變數：一律讀寫同一份）
  Object.defineProperty(App, 'C', { get: function () { return C; }, set: function (v) { C = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'T', { get: function () { return T; }, set: function (v) { T = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'NS', { get: function () { return NS; }, set: function (v) { NS = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'LS_SESS', { get: function () { return LS_SESS; }, set: function (v) { LS_SESS = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'LS_CUR', { get: function () { return LS_CUR; }, set: function (v) { LS_CUR = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, '$', { get: function () { return $; }, set: function (v) { $ = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'f1', { get: function () { return f1; }, set: function (v) { f1 = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'f2', { get: function () { return f2; }, set: function (v) { f2 = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'storageOK', { get: function () { return storageOK; }, set: function (v) { storageOK = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'store', { get: function () { return store; }, set: function (v) { store = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'prefs', { get: function () { return prefs; }, set: function (v) { prefs = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'FRESH', { get: function () { return FRESH; }, set: function (v) { FRESH = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'SCHEMA_V', { get: function () { return SCHEMA_V; }, set: function (v) { SCHEMA_V = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'sessions', { get: function () { return sessions; }, set: function (v) { sessions = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'cur', { get: function () { return cur; }, set: function (v) { cur = v; }, enumerable: true, configurable: true });
  Object.defineProperty(App, 'curTab', { get: function () { return curTab; }, set: function (v) { curTab = v; }, enumerable: true, configurable: true });
  var C = window.BMCore, T = C.TARGETS, NS = 'http://www.w3.org/2000/svg';
  var LS_SESS = 'bm_sessions_v1', LS_CUR = 'bm_current_v1', LS_PREF = 'bm_prefs_v1';
  var $ = function (id) { return document.getElementById(id); };
  var f1 = function (v) { return (Math.round(v * 10) / 10).toFixed(1); };
  var f2 = function (v) { return (Math.round(v * 100) / 100).toFixed(2); };

  // ---------- 資料 ----------
  // 安全儲存：預覽畫面／沙盒 iframe 可能禁止 localStorage，失敗時改用記憶體
  var memStore = {}, storageOK = (function () {
    try { var k = '__bm_t'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k); return true; } catch (e) { return false; }
  })();
  var store = {
    get: function (k) { if (storageOK) { try { return window.localStorage.getItem(k); } catch (e) {} } return Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null; },
    set: function (k, v) { memStore[k] = String(v); if (storageOK) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } } return false; }
  };
  // v3.0 beta【White 2026-11-27 指定拿掉鬼影】舊的鬼影紀錄（mode:'ghost'）一律當一般預報紀錄（多輪照留）；暫定做法，見 PROGRESS.md v3.0 beta
  function unGhost(s) { if (s && s.mode === 'ghost') { delete s.mode; delete s.ghost; } return s; }
  App.unGhost = unGhost;
  function loadSessions() { try { return (JSON.parse(store.get(LS_SESS)) || []).map(unGhost); } catch (e) { return []; } }
  function saveSessions(list) { var ok = store.set(LS_SESS, JSON.stringify(list)); if (!ok && storageOK) toast(wrT('app.save_failed_out_of_storage')); cloudDirty(); }
  // 雲端同步（備註4）：本機 localStorage 永遠是主要資料；登入後才在背景上傳／下載（見 cloud.js）
  function cloudDirty() { try { if (window.WRCloud && window.WRCloud.markDirty) window.WRCloud.markDirty(); } catch (e) {} }
  var prefs = (function () { try { return JSON.parse(store.get(LS_PREF)) || {}; } catch (e) { return {}; } })();
  // v1.8.0：第一次打開（還沒有任何設定）＝新使用者 → 預設主題「簡約亮色」；舊使用者照樣用上次的主題（prefs.liteTheme）
  var FRESH = !prefs || !Object.keys(prefs).length;
  function savePrefs() { store.set(LS_PREF, JSON.stringify(prefs)); }
  // v3.8.0（White 2026-12-09）拿掉 Pro／Lite：舊的 Lite 使用者自動改成 Pro。只改 ui 這一欄；主題（prefs.liteTheme，兩邊本來就共用）、紀錄、其他設定都不動
  if (prefs && prefs.ui && prefs.ui !== 'pro') { prefs.ui = 'pro'; savePrefs(); }
  // v3.5.0 純點模式設定（分析頁管理選單「彈著顯示」）：mode＝num（數字，原本）／dot（只顯示點）；size＝A／B／C（預設 B）
  function dotPref() { return { mode: prefs.dotMode === 'dot' ? 'dot' : 'num', size: /^[ABC]$/.test(prefs.dotSize || '') ? prefs.dotSize : 'B' }; }
  App.dotPref = dotPref;
  /* 資料格式（v2）：sessions 陣列同時放兩種紀錄
   *   預報：{ v:2, kind:'forecast', id:'s…', created ISO(UTC), name, note, targetId, preds:[{x,y,t}], actuals:[{x,y,src,conf}], calib }
   *   分析：{ v:2, kind:'analysis', id:'a…', created, tz:'Asia/Taipei', name, note, targetId,
   *           sheets:[{ id, created, shots:[{x,y,src:'auto'|'manual',conf}], calib:{mode,rms,rotDeg,at}, photo:{w,h,name}, sighter?:true, locked?:true }] }
   *           （v2.9.2：sighter＝試射、locked＝鎖定（當頁），沒有就不留欄位）
   *   座標一律 mm、靶心為原點、x 右 y 上。舊資料沒有 kind/v 視為預報。日後上傳功能直接用這個格式。 */
  var SCHEMA_V = 2;
  function isAna(s) { return s && s.kind === 'analysis'; }
  function newSession(targetId) {
    var now = new Date();
    return { v: SCHEMA_V, kind: 'forecast', id: 's' + now.getTime(), created: now.toISOString(), name: '', targetId: targetId || prefs.targetId || 'ap10', note: '', preds: [], actuals: [], calib: null };
  }
  function newAnalysis(targetId) {
    var now = new Date();
    return { v: SCHEMA_V, kind: 'analysis', id: 'a' + now.getTime() + Math.floor(Math.random() * 1000), created: now.toISOString(), tz: 'Asia/Taipei', name: '', note: '', targetId: targetId || prefs.targetId || 'ap10', sheets: [] };
  }
  function fmtTW(iso) {
    try { return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return new Date(iso).toLocaleString(); }
  }
  // v2.9.0（§7 第 6、11 項）好友分享、保存在自己這邊的紀錄（sharedFrom＝分享 id；v2.5–v2.8「另存成我的」留下的 copiedFrom 也算）：唯讀、一律絕對鎖定
  function isShared(s) { return !!(s && (s.sharedFrom || s.copiedFrom)); }
  // v2.9.2（§7 第 10 項，White 2026-11-24）設為「試射」的靶紙（sheet.sighter＝true）不算進總結：總分、平均、群、60發預估都排除。
  //   all＝true 時連試射一起回傳（只用在「這筆有沒有彈孔」這類判斷）。舊紀錄沒有 sighter 欄位＝全部都算（向下相容）。
  function isSighter(sh) { return !!(sh && sh.sighter); }
  function anaShots(s, all) { var o = []; (s.sheets || []).forEach(function (sh) { if (all || !isSighter(sh)) o = o.concat(all ? (sh.shots || []) : (sh.shots || []).filter(function (q) { return !(q && q.unc); })); }); return o; } // v3.4.7：未確認（unc）不算統計
  // v3.4.7 第 26 項：小白單「無視錯誤存檔」留下的未確認發數（靶紙上的＋沒座標的＋缺發）；舊紀錄＝0
  //   shotShort.short 存檔時已併入 uncMiss，這裡不再加一次。unknown 沒有 n，只靠旗標顯示「發數未確認」。
  function shotShortOf(s) {
    if (window.WRSius && WRSius.shotShortOf) return WRSius.shotShortOf(s);
    if (!s) return null;
    var ss = s.shotShort || (s.sius && s.sius.shotShort) || null;
    if (!ss) return null;
    if (ss.unknown) return ss;
    if (+ss.short > 0) return ss;
    return null;
  }
  function uncCount(s) {
    if (!s) return 0; var n = 0;
    (s.sheets || []).forEach(function (sh) { (sh.shots || []).forEach(function (q) { if (q && q.unc) n++; }); });
    var si = s.sius || {}; (si.noxy || []).forEach(function (z) { if (z && z.unc) n++; });
    (s.uncNoxy || []).forEach(function (z) { if (z) n++; }); // v3.4.7：紀錄碼還原的未確認發（不寫在 sius，免得分析頁多出小白單專用按鈕）
    return n + (+si.uncMiss || 0) + (+s.uncMiss || 0);
  }
  function hasUnc(s) { var ss = shotShortOf(s); return uncCount(s) > 0 || !!(ss && ss.unknown); }
  function uncHTML(s) {
    var n = uncCount(s), ss = shotShortOf(s), unk = !!(ss && ss.unknown);
    if (!n && !unk) return '';
    var tx = n ? wrT('app.unc_n', [n]) : wrT('app.unc_unknown');
    if (n && unk) tx = wrT('app.unc_n', [n]) + ' · ' + wrT('app.unc_unknown');
    return '<span class="wr-unc" title="' + App.esc(wrT('app.unc_tip')) + '">' + App.esc(tx) + '</span>';
  }
  var sessions = loadSessions();
  var cur = null;
  (function initCur() {
    var id = store.get(LS_CUR);
    cur = sessions.filter(function (s) { return s.id === id && !isAna(s) && !isShared(s); })[0];
    if (!cur) { cur = newSession(); sessions.unshift(cur); }
  })();
  function persist(noTouch) {
    var i = sessions.findIndex(function (s) { return s.id === cur.id; });
    if (i < 0) sessions.unshift(cur); else sessions[i] = cur;
    if (!noTouch) cur.updated = new Date().toISOString();
    saveSessions(sessions); store.set(LS_CUR, cur.id);
  }
  function tgt() { return T[cur.targetId]; }

  // ---------- 靶面繪製 ----------
  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  /* v3.5.0 正式靶面掃描色（White 2026-12-05 核准）：分析頁、預報、對照的靶紙改用 1:1 靶紙 PDF 的掃描色（src/pdf-target.js 的 LOOK）：
   * 紙 #FFDAB1、黑區 #000000、黑區外環線環號 #000000、黑區內環線環號 #F7DDC1（奶油色，不是白）、線寬 0.18mm。
   * 賽博龐克、電子世界保留 themes.css 的 .tg-* 覆寫（照舊畫原色＋原線寬）；精簡版（Lite）這次不動（不傳 opt.scan）。首頁裝飾靶不在這裡。 */
  var SCAN = { paper: '#FFDAB1', black: '#000000', ink: '#000000', cream: '#F7DDC1', line: 0.18 };
  var OLD = { paper: '#f4f1e8', black: '#141414', ink: '#141414', cream: '#fff', line: 0 };
  /* v3.5.0 外圈淡出（White 2026-12-05 14:58 接受，規格 wr-theme-fade/spec.md；形狀沿用瞄準鏡 A 版）：只做瞄準鏡、鋼琴烤漆與霧面、精密精品。
   * 圓角方框距離場：內框半寬 70.75mm 圓角 18mm（約 2 環外側開始）、外框半寬 85mm 圓角 22mm（10m 手槍卡 170mm；步槍卡等比例縮）；smootherstep。
   * 顏色先轉冷暗再收透明（各主題色階如下）。紙烘成一張 RGBA 圖；環線環號用同一張 alpha 當 mask 一起淡；黑區與 4 環以內不受影響。
   * 彈著、離群框、群中心、散布圈畫在 #lines／#marks（遮罩外），不淡。 */
  var FADE = {
    scope: [[0, [255, 218, 177], 255], [0.18, [88, 96, 100], 255], [0.42, [32, 40, 44], 255], [0.68, [10, 18, 22], 255], [0.86, [4, 8, 10], 140], [1, [0, 0, 0], 0]],
    piano: [[0, [255, 218, 177], 255], [0.18, [92, 92, 94], 255], [0.42, [36, 36, 37], 255], [0.68, [13, 13, 13], 255], [0.86, [6, 6, 6], 140], [1, [5, 5, 5], 0]],
    luxury: [[0, [255, 218, 177], 255], [0.18, [86, 92, 114], 255], [0.42, [32, 38, 60], 255], [0.68, [15, 19, 35], 255], [0.86, [11, 14, 26], 140], [1, [10, 13, 24], 0]]
  };
  var fadeCache = {};
  function bodyTheme() { var m = /(?:^|\s)lt-(\w+)/.exec(document.body ? document.body.className : ''); return m ? m[1] : ''; }
  function fadeTheme() { var th = bodyTheme(); return FADE[th] ? th : ''; }
  function sdfBox(x, y, h, r) { var qx = Math.abs(x) - h + r, qy = Math.abs(y) - h + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; }
  function fadeImgs(th) {
    if (fadeCache[th]) return fadeCache[th];
    var N = 720, cv = document.createElement('canvas'), mk = document.createElement('canvas'); cv.width = cv.height = mk.width = mk.height = N;
    var cx = cv.getContext('2d'), mx = mk.getContext('2d'); if (!cx || !mx) return null;
    var im = cx.createImageData(N, N), mi = mx.createImageData(N, N), st = FADE[th], c = (N - 1) / 2, half = N / 2;
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) {
      var x = (i - c) / half * 85, y = (j - c) / half * 85, si = sdfBox(x, y, 70.75, 18), so = sdfBox(x, y, 85, 22), d = si - so;
      var u = si <= 0 ? 0 : so >= 0 ? 1 : si / (Math.abs(d) < 1e-6 ? 1e-6 : d); u = Math.min(1, Math.max(0, u)); u = u * u * u * (u * (u * 6 - 15) + 10);
      var k = 0; while (k < st.length - 2 && u >= st[k + 1][0]) k++;
      var a0 = st[k], a1 = st[k + 1], f = a1[0] > a0[0] ? Math.min(1, Math.max(0, (u - a0[0]) / (a1[0] - a0[0]))) : 0, o = (j * N + i) * 4;
      for (var q = 0; q < 3; q++) im.data[o + q] = Math.round(a0[1][q] + (a1[1][q] - a0[1][q]) * f);
      var al = Math.round(a0[2] + (a1[2] - a0[2]) * f); im.data[o + 3] = al;
      mi.data[o] = mi.data[o + 1] = mi.data[o + 2] = 255; mi.data[o + 3] = al;
    }
    cx.putImageData(im, 0, 0); mx.putImageData(mi, 0, 0);
    return (fadeCache[th] = { paper: cv.toDataURL('image/png'), mask: mk.toDataURL('image/png') });
  }
  var fadeUid = 0;
  function drawTarget(svg, t, zoom, opt) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var E = t.cardSize / zoom;
    svg.setAttribute('viewBox', (-E / 2) + ' ' + (-E / 2) + ' ' + E + ' ' + E);
    svg.dataset.extent = E;
    var th = bodyTheme(), scan = !!(opt && opt.scan) && th !== 'cyberpunk' && th !== 'tron', K = scan ? SCAN : OLD;
    var fth = scan ? fadeTheme() : '', F = fth && window.document && fadeImgs(fth);
    svg.classList.toggle('tg-scan', scan); svg.classList.toggle('tg-fade', !!F);
    var g = el('g', { id: 'tg' }, svg), cs = t.cardSize, rg = g;
    if (F) { // 淡出：紙＝烘好的圖；環線環號放進同一個 alpha 遮罩
      var mid = 'tgFade' + (++fadeUid), defs = el('defs', {}, g), mm = el('mask', { id: mid, maskUnits: 'userSpaceOnUse', x: -cs / 2, y: -cs / 2, width: cs, height: cs }, defs);
      el('image', { href: F.mask, x: -cs / 2, y: -cs / 2, width: cs, height: cs, preserveAspectRatio: 'none' }, mm);
      el('image', { href: F.paper, x: -cs / 2, y: -cs / 2, width: cs, height: cs, preserveAspectRatio: 'none', 'class': 'tg-paper tg-fadeimg' }, g);
      rg = el('g', { mask: 'url(#' + mid + ')', 'class': 'tg-fadeg' }, g);
    } else el('rect', { x: -cs / 2, y: -cs / 2, width: cs, height: cs, fill: K.paper, 'class': 'tg-paper' }, g);
    el('circle', { cx: 0, cy: 0, r: t.blackDiam / 2, fill: K.black, 'class': 'tg-black' }, g);
    var lw = scan ? K.line : t.ringLine;
    for (var n = 1; n <= 10; n++) {
      var d = t.ringDiam[n];
      var inBlack = d <= t.blackDiam + 1e-9;
      if (n === 10 && t.tenIsDot) { el('circle', { cx: 0, cy: 0, r: d / 2, fill: K.cream, 'class': 'tg-ten' }, g); continue; }
      if (Math.abs(d - t.blackDiam) < 1e-9) continue; // 黑區外緣即該環線
      el('circle', { cx: 0, cy: 0, r: d / 2, fill: 'none', stroke: inBlack ? K.cream : K.ink, 'stroke-width': lw, 'class': 'tg-ring ' + (inBlack ? 'tg-ring-in' : 'tg-ring-out'), 'data-b': n >= 10 ? 't' : n === 9 ? 'h' : inBlack ? 'i' : 'o' }, inBlack ? g : rg);
    }
    if (t.innerTen.mode === 'ring') el('circle', { cx: 0, cy: 0, r: t.innerTen.diam / 2, fill: 'none', stroke: K.cream, 'stroke-width': lw, 'class': 'tg-ring tg-ring-in tg-x', 'data-b': 't' }, g);
    // 環數數字（印在每一環計分區中間，上下左右）
    var fs = t.numH || (t.id === 'ap10' ? 2.0 : 1.5); // v4.1.0：50 米靶環號字高 t.numH（3.3mm）
    t.printedNumbers.forEach(function (n) {
      var rm = (t.ringDiam[n] + t.ringDiam[n + 1]) / 4;
      var inBlack = t.ringDiam[n] <= t.blackDiam + 1e-9;
      [[0, -rm], [0, rm], [-rm, 0], [rm, 0]].forEach(function (p) {
        var tx = el('text', { x: p[0], y: p[1], 'font-size': fs, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: inBlack ? K.cream : K.ink, 'font-family': 'Arial,sans-serif', 'class': 'tg-num ' + (inBlack ? 'tg-num-in' : 'tg-num-out') }, inBlack ? g : rg);
        tx.textContent = n;
      });
    });
    el('g', { id: 'lines' }, svg);
    el('g', { id: 'marks' }, svg);
    el('g', { id: 'preview' }, svg);
    if (window.WRFx) try { WRFx.decorate(svg, t); } catch (e) {} // v1.6.0 主題靶面裝飾（只在賽博龐克／電子世界）
  }
  function labelSize(svg) { return Math.max(1.6, (+svg.dataset.extent) * 0.028); }
  function drawShot(g, svg, p, num, cls, pellet) {
    var gg = el('g', {}, g);
    el('circle', { cx: p.x, cy: -p.y, r: pellet / 2, 'class': cls, 'stroke-width': Math.max(0.12, (+svg.dataset.extent) * 0.003) }, gg);
    var fs = labelSize(svg);
    var tx = el('text', { x: p.x, y: -p.y, 'font-size': fs, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff', stroke: cls === 'pred-c' ? '#0b3d80' : '#7a0d0d', 'stroke-width': fs * 0.18, 'paint-order': 'stroke', 'font-weight': 'bold', 'font-family': 'Arial,sans-serif' }, gg);
    tx.textContent = num;
  }
  function svgPoint(svg, clientX, clientY) {
    var ctm = svg && svg.getScreenCTM && svg.getScreenCTM();
    if (!ctm) return null; // 尚未畫上螢幕時忽略，不要記一發幽靈彈著
    var pt = svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    var q = pt.matrixTransform(ctm.inverse());
    return { x: q.x, y: -q.y };
  }

  // 點擊／拖曳記錄（按下顯示預覽，移動微調，放開記錄）
  function attachTapper(svg, onPreview, onCommit, getLift) {
    var active = null;
    function pos(ev) {
      var lift = getLift && getLift() ? 60 : 0; // 螢幕上移 60px
      return svgPoint(svg, ev.clientX, ev.clientY - lift);
    }
    svg.addEventListener('pointerdown', function (ev) {
      if (!ev.isPrimary) return;
      var p = pos(ev); if (!p) return;
      ev.preventDefault(); active = ev.pointerId; try { svg.setPointerCapture(ev.pointerId); } catch (e) {}
      onPreview(p);
    });
    svg.addEventListener('pointermove', function (ev) { if (ev.pointerId === active) { var p = pos(ev); if (!p) return; ev.preventDefault(); onPreview(p); } });
    svg.addEventListener('pointerup', function (ev) { if (ev.pointerId === active) { var p = pos(ev); active = null; onPreview(null); if (p) onCommit(p); } });
    svg.addEventListener('pointercancel', function () { active = null; onPreview(null); });
  }
  function previewMark(svg, p, cls, t) {
    if (!svg) return; // v3.4.4：雙子意見，svg 本身是空的也不要往下走
    var g = svg.querySelector('#preview'); if (!g) return; // v3.4.4：沒有 #preview（小白單卡會拿掉 id）就跳過，不要讀 firstChild
    while (g.firstChild) g.removeChild(g.firstChild);
    if (!p) return;
    var E = +svg.dataset.extent;
    if (document.body.classList.contains('lite')) { // 精簡版（Lite）這次不動：維持原本的橘色
      el('line', { x1: p.x - E, y1: -p.y, x2: p.x + E, y2: -p.y, stroke: '#f5a623', 'stroke-width': E * 0.002 }, g);
      el('line', { x1: p.x, y1: -p.y - E, x2: p.x, y2: -p.y + E, stroke: '#f5a623', 'stroke-width': E * 0.002 }, g);
      el('circle', { cx: p.x, cy: -p.y, r: t.pellet / 2, fill: 'rgba(245,166,35,.45)', stroke: '#f5a623', 'stroke-width': E * 0.003 }, g);
      return;
    }
    // v3.5.0 十字線配色：顏色讀主題的 --xh-*（themes.css 的 svg .xh-pv），先畫深色描邊再畫十字色；線寬 1.5px、孔邊 2px（不隨縮放變粗細）
    var pv = el('g', { 'class': 'xh-pv' }, g), ns = { 'vector-effect': 'non-scaling-stroke' };
    [['xh-ph', 'xh-poh'], ['xh-pl', 'xh-po']].forEach(function (c) {
      el('line', Object.assign({ x1: p.x - E, y1: -p.y, x2: p.x + E, y2: -p.y, 'class': c[0] }, ns), pv);
      el('line', Object.assign({ x1: p.x, y1: -p.y - E, x2: p.x, y2: -p.y + E, 'class': c[0] }, ns), pv);
      el('circle', Object.assign({ cx: p.x, cy: -p.y, r: t.pellet / 2, 'class': c[1] }, ns), pv);
    });
  }

  // ---------- 數據面板 ----------
  function stat(k, v, s, wide, id, cls) { return '<div class="stat' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '') + '"' + (id ? ' data-mod="' + id + '" data-mod-name="' + App.esc(String(k)) + '"' : '') + '><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>'; }
  function offsetText(x, y) {
    var h = Math.abs(x) < 0.005 ? '' : (x > 0 ? wrT('core.right_2') : wrT('core.left_2')) + f2(Math.abs(x)) + 'mm';
    var v = Math.abs(y) < 0.005 ? '' : (y > 0 ? wrT('core.up') : wrT('core.down')) + f2(Math.abs(y)) + 'mm';
    return [h, v].filter(Boolean).join(wrT('app.x_2')) || '0';
  }
  /* v3.4.2（White 2026-12-03，Figma仔 F1／B 版）分析頁數據卡改成「整行資料列」：圖示＋標題＋小字在左、數值在右；
   * 平均偏移＝整寬卡＋十字示意圖（示意，不是實際比例）；各環發數＝一排數字。opts.rows＝true 才用（預報／實際／小白單頁面照舊）。
   * 顏色一律走主題變數（--w-*，見 themes.css 結尾的 v3.4.2 區塊），不寫死。 */
  function offsetCross(st) {
    var r = st.meanR || 0, m = Math.min(1, r / 10) * 30, dx = r > 1e-9 ? st.meanX / r * m : 0, dy = r > 1e-9 ? st.meanY / r * m : 0; // 只示意方向與大小趨勢（10mm 以上畫滿），不是實際比例
    return '<div class="sx-cross-w"><div class="sx-cross" role="img" aria-label="' + App.esc(wrT('app.offset_diagram_aria')) + '"><i class="sx-ring"></i><i class="sx-dot" style="left:calc(50% + ' + dx.toFixed(1) + 'px - 5px);top:calc(50% - ' + dy.toFixed(1) + 'px - 5px)"></i></div><small>' + App.esc(wrT('app.offset_diagram_note')) + '</small></div>';
  }
  function renderStatRows(box, t, st, opts) {
    var h = '', counts = st.counts || {}, series = st.series || [];
    var ring = function (n, c, top) { return '<div class="' + (c ? (top ? 'top' : '') : 'z') + '"><em>' + (n === 'below7' ? wrT('app.ring_below7') : wrT('app.ring_n', [n])) + '</em><b>' + (c || 0) + '</b></div>'; }; // 0 發＝灰；10、9 環有發數＝強調色；counts／series 缺欄位當空物件／空陣列
    h += stat(wrT('app.total'), st.total, wrT('app.decimal', [f1(st.totalDec)]), true, 'total', 'srow key');
    h += stat(wrT('app.shots'), st.n, opts.nSub || '', true, 'n', 'srow');
    h += stat(wrT('app.average'), f2(st.avg), wrT('app.decimal', [f2(st.avgDec)]), true, 'avg', 'srow');
    h += stat(wrT('app.60_shot_projection'), st.proj60, wrT('app.decimal', [f1(st.proj60Dec)]), true, 'p60', 'srow dim');
    h += stat(wrT('app.s', [t.innerTen.label]), st.inner, t.id === 'ar10' ? wrT('app.white_10_dot_completely_shot') : wrT('app.touches_the_5_0mm_inner'), true, 'inner', 'srow');
    h += stat(wrT('app.group_size'), f2(st.groupSize) + '<small>mm</small>', st.groupPair ? wrT('app.shots_and_center_to_center', [st.groupPair[0] + 1, st.groupPair[1] + 1]) : '', true, 'group', 'srow');
    h += '<div class="stat wide ssec sx-offset" data-mod="offset" data-mod-name="' + App.esc(wrT('app.mean_offset')) + '"><div class="k">' + wrT('app.mean_offset') + '</div><div class="v">' + wrT.dir(st.direction) + '</div><div class="s">' +
      wrT('app.mean_distance_from_center_mm', [offsetText(st.meanX, st.meanY), f2(st.meanR)]) + '</div>' + offsetCross(st) + '</div>';
    h += '<div class="stat wide ssec sx-rings" data-mod="rings" data-mod-name="' + App.esc(wrT('app.shots_per_ring')) + '"><div class="k">' + wrT('app.shots_per_ring') + '</div><div class="sx-rr">' +
      ring(10, counts[10], true) + ring(9, counts[9], true) + ring(8, counts[8]) + ring(7, counts[7]) + ring('below7', counts.below7) + '</div></div>';
    if (series.length) h += stat(wrT('app.subtotal_per_10_shots'), series.map(function (s) { return s.total; }).join(' / '), series.map(function (s) { return wrT('app.shots_2', [s.from, s.to, s.total, f1(s.totalDec)]); }).join('<br>'), true, 'series', 'ssec');
    box.innerHTML = h;
  }
  function renderStats(box, t, st, opts) {
    if (!st.n) { box.innerHTML = wrT('app.no_data_yet', [stat(wrT('app.60_shot_projection'), '—', '', false, 'p60')]); return; }
    if (opts && opts.rows) { renderStatRows(box, t, st, opts); return; }
    var h = '';
    h += stat(wrT('app.shots'), st.n, '', false, 'n');
    h += stat(wrT('app.total'), st.total, wrT('app.decimal', [f1(st.totalDec)]), false, 'total');
    h += stat(wrT('app.average'), f2(st.avg), wrT('app.decimal', [f2(st.avgDec)]), false, 'avg');
    h += stat(wrT('app.60_shot_projection'), st.proj60, wrT('app.decimal', [f1(st.proj60Dec)]), false, 'p60');
    h += stat(wrT('app.s', [t.innerTen.label]), st.inner, t.id === 'ar10' ? wrT('app.white_10_dot_completely_shot') : wrT('app.touches_the_5_0mm_inner'), false, 'inner');
    h += stat(wrT('app.mean_offset'), wrT.dir(st.direction), wrT('app.mean_distance_from_center_mm', [offsetText(st.meanX, st.meanY), f2(st.meanR)]), false, 'offset');
    h += stat(wrT('app.group_size'), f2(st.groupSize) + 'mm', st.groupPair ? wrT('app.shots_and_center_to_center', [st.groupPair[0] + 1, st.groupPair[1] + 1]) : '', false, 'group');
    h += stat(wrT('app.shots_per_ring'), wrT('app.10_9', [st.counts[10], st.counts[9]]), wrT('app.8_7_below_7', [st.counts[8], st.counts[7], st.counts.below7]), true, 'rings');
    if (st.series.length) h += stat(wrT('app.subtotal_per_10_shots'), st.series.map(function (s) { return s.total; }).join(' / '), st.series.map(function (s) { return wrT('app.shots_2', [s.from, s.to, s.total, f1(s.totalDec)]); }).join('<br>'), true, 'series');
    box.innerHTML = h;
  }
  function shotTable(shots) {
    if (!shots.length) return '';
    var h = wrT('app.ring_decimal_inner_10_x');
    shots.forEach(function (q, i) { h += '<tr><td>' + (i + 1) + '</td><td>' + q.ring + '</td><td>' + f1(q.dec) + '</td><td>' + (q.inner ? '✓' : '') + '</td><td>' + f2(q.x) + '</td><td>' + f2(q.y) + '</td><td>' + f2(q.d) + '</td></tr>'; });
    return h + '</table>';
  }

  // --- 觸控：單指＝點選（按住可拖曳，放開才記錄）；雙指＝縮放／平移；滾輪縮放（電腦） ---
  function attachZoom(svg, S) {
    var ptrs = {}, tapId = null, tapOk = false, pinch = null;
    function count() { return Object.keys(ptrs).length; }
    function raw(ev, lift) {
      var ctm = svg && svg.getScreenCTM && svg.getScreenCTM();
      if (!ctm) return null;
      var pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY - (lift || 0); var q = pt.matrixTransform(ctm.inverse());
      return { x: q.x, y: q.y };
    }
    function pinchStart() {
      var ids = Object.keys(ptrs), a = ptrs[ids[0]], b = ptrs[ids[1]], v = S.view();
      pinch = { d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, v: { cx: v.cx, cy: v.cy, E: v.E } };
    }
    function pinchMove() {
      var ids = Object.keys(ptrs); if (ids.length < 2 || !pinch) return;
      var a = ptrs[ids[0]], b = ptrs[ids[1]], r = svg.getBoundingClientRect(), v = S.view();
      var d = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, v0 = pinch.v;
      var px = v0.cx - v0.E / 2 + (pinch.mx - r.left) * v0.E / r.width, py = v0.cy - v0.E / 2 + (pinch.my - r.top) * v0.E / r.height;
      v.E = v0.E * pinch.d / d; S.clamp(); var E = v.E;
      v.cx = px + E / 2 - (mx - r.left) * E / r.width; v.cy = py + E / 2 - (my - r.top) * E / r.height;
      S.clamp(); (S.apply || App.liteApplyView)();
    }
    svg.addEventListener('pointerdown', function (ev) {
      if (!S.active()) return;
      ev.preventDefault(); try { svg.setPointerCapture(ev.pointerId); } catch (e) {}
      ptrs[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      var n = count();
      if (n === 1) { var p0 = raw(ev, S.lift()); if (!p0) { delete ptrs[ev.pointerId]; return; } tapId = ev.pointerId; tapOk = true; S.down(p0); }
      else { if (tapOk) { tapOk = false; S.cancel(); } if (n === 2) pinchStart(); }
    });
    svg.addEventListener('pointermove', function (ev) {
      if (!ptrs[ev.pointerId]) return; ev.preventDefault();
      ptrs[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      if (pinch) pinchMove(); else if (tapOk && ev.pointerId === tapId) { var pm = raw(ev, S.lift()); if (pm) S.move(pm); }
    });
    function end(ev, cancel) {
      if (!ptrs[ev.pointerId]) return;
      var p = (!cancel && tapOk && ev.pointerId === tapId && !pinch) ? raw(ev, S.lift()) : null, commit = !!(p);
      delete ptrs[ev.pointerId];
      if (ev.pointerId === tapId) { tapOk = false; tapId = null; if (!commit) S.cancel(); }
      if (count() < 2 && pinch) { pinch = null; (S.render || App.renderLite)(); }
      if (!count()) pinch = null;
      if (commit) S.up(p);
    }
    svg.addEventListener('pointerup', function (ev) { end(ev, false); });
    svg.addEventListener('pointercancel', function (ev) { end(ev, true); });
    svg.addEventListener('wheel', function (ev) {
      if (!S.active()) return;
      ev.preventDefault(); var r = svg.getBoundingClientRect(), v = S.view();
      var px = v.cx - v.E / 2 + (ev.clientX - r.left) * v.E / r.width, py = v.cy - v.E / 2 + (ev.clientY - r.top) * v.E / r.height;
      v.E *= ev.deltaY > 0 ? 1.15 : 1 / 1.15; S.clamp();
      v.cx = px + v.E / 2 - (ev.clientX - r.left) * v.E / r.width; v.cy = py + v.E / 2 - (ev.clientY - r.top) * v.E / r.height;
      S.clamp(); (S.render || App.renderLite)();
    }, { passive: false });
  }

  // ---------- 共用 ----------
  function ask(msg, onYes, onNo, o) { // o（v1.8.0）：{ yes:'按鈕文字', danger:true＝紅色按鈕 }
    o = o || {};
    var bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = wrT('app.cancel_ok', [o.danger ? ' danger' : '']);
    bg.querySelector('p').textContent = msg;
    if (o.yes) bg.querySelector('.yes').textContent = o.yes;
    bg.querySelector('.no').onclick = function () { bg.remove(); if (onNo) onNo(); };
    bg.querySelector('.yes').onclick = function () { bg.remove(); onYes(); };
    document.body.appendChild(bg);
  }
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.classList.remove('act'); t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || (String(msg).length > 24 ? 2800 : 1800)); }
  // v1.7.1：帶一顆按鈕的提示（例：「復原」）；6 秒後消失
  function toastAct(msg, label, fn) {
    toast(msg, 6000); var t = $('toast'), b = document.createElement('button'); b.type = 'button'; b.className = 'toast-act'; b.textContent = label;
    b.onclick = function (e) { e.stopPropagation(); t.classList.remove('show', 'act'); clearTimeout(toast._t); fn(); };
    t.appendChild(document.createTextNode(' ')); t.appendChild(b); t.classList.add('act');
  }
  // showTab：v1.5.0 起「預報」與「對照」合併成「預報·對照」（Pro 在預報下面直接接對照）；showTab('compare') 仍可用＝回到預報·對照並捲到對照區
  var curTab = 'predict'; // 啟動時先畫預報（Lite 用），Pro 初始化完成後切到「分析」（v1.8.0）
  function showTab(name) {
    var toCmp = name === 'compare'; if (toCmp) name = 'predict';
    if (name === 'ghost') name = 'sius'; // v3.0 beta：鬼影拿掉，舊書籤／返回鍵歷史改到取代它的小白單
    if (!$('tab-' + name)) name = 'predict';
    var prevTab = curTab; curTab = name;
    if (prevTab !== name && App.onTab) try { App.onTab(name, prevTab); } catch (e) {} // v2.5.0 上一頁（app-back.js）記住分頁
    var navName = App.navOf ? App.navOf(name) : name; // v3.8.0：小白單不在功能列，在小白單時功能列亮「分析」（入口在分析頁）
    document.querySelectorAll('#wrNav button[data-tab]').forEach(function (b) { var on = b.dataset.tab === navName; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    document.querySelectorAll('.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + name); });
    if (name === 'records') App.renderRecords();
    if (name === 'precords' && App.prec) App.prec.render(); // v3.8.0 個人紀錄
    if (App.matchTab) try { App.matchTab(name); } catch (e) {} // v3.8.0 比賽模擬：進來就畫、離開就放掉螢幕鎖
    if (name === 'analysis') App.renderAnalysis();
    if (name === 'about' && App.stSub && App.stSub.cur === 'acct') { try { App.renderAcct(); } catch (e) {} }
    try { App.syncTargetSel(); } catch (e) {}
    document.body.classList.toggle('on-predict', name === 'predict');
    document.body.classList.toggle('on-sius', name === 'sius');
    document.body.classList.toggle('on-analysis', name === 'analysis');
    document.body.classList.toggle('on-match', name === 'match');
    if (name === 'sius' && App.renderSius) App.renderSius();
    if (window.WRDock) { if (name === 'analysis') WRDock.shown(); else WRDock.left(); }
    if (window.WRDockXB) { if (name === 'sius') WRDockXB.shown(); else WRDockXB.left(); }
    if (name === 'predict') App.liteLayout();
    if (App.nav) App.nav.sync(name);
    if (toCmp) { var hc = $('cmpHead'); if (hc && hc.scrollIntoView) hc.scrollIntoView({ block: 'start' }); }
  }
  // v2.6.1 紀錄碼介面權限：站長、或站長開給個人／群組（WRMember.applyRc 切換 body.rc-ok）
  App.rcOk = function () { return document.body.classList.contains('rc-ok'); };
})(window.WRApp = window.WRApp || {});
