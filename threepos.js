/* WRbeta v4.1.0：50 米步槍三姿（跪、臥、立）的結構與保守燈號（純邏輯，瀏覽器與 Node 都能用；window.WR3P）
 * 規則（ISSF 7.7.1、6.11.9.2；整理見 /workspace/wr50m/spec.md §5）：
 *   - 順序固定：跪姿 → 臥姿 → 立姿，各 20 發正式發（共 60 發）；每換一個姿勢可以再打試射（P）。
 *   - 資格賽整環計分；每 10 發小計、每個姿勢 Total、最後 TOTAL（內十數另計）。
 *   - 小白單上每個姿勢的正式發、試射都從 1 重新編號；時間是「分:秒」，過整點會從 59 跳回 00（不能拿時間排先後）。
 *
 * 【研發模組接口】（WR研發仔仔之後交付，交付前 app 一律走保守路線）
 *   WR3P.register('sius', impl)   三姿小白單辨識。impl 至少要有：
 *       id（字串）、version（字串）
 *       run(files, opt) → Promise<model>   讀照片（opt 同 WRSiusV3.run：cancelled、onProgress…），回傳小白單 model（格式同 sius.js：
 *           { v:2, targetId:'r50', shots:[{ n, pn, sighter, blk, pos:'kneeling'|'prone'|'standing', dec, inner, x, y, t, … }], subs:[], total, event, date, … }）
 *           n＝整張單的流水號（試射、正式發各自從 1 連號，跨姿勢不可重複；app 用 'Q'/'M'+n 記使用者改過的地方）；pn＝單上印的號碼（每個姿勢從 1 重新編）。
 *           pos＝這發屬於哪個姿勢（照單上的段落標題 Kneeling／Prone／Standing 切）；blk＝試射第幾段（0 起算，每個姿勢一段）。
 *           subs＝單上印的每 10 發小計 [{dec, inner}]（依正式發順序，共 6 組）；total＝單上印的 TOTAL {dec, inner}；dec 在整環單填整數。
 *       （可選）lights(model, ck) → ck    自己的燈號；不管它回什麼，最後都會再過 WR3P.lights（沒開放綠燈就不會有綠）。
 *       （可選）allowGreen: true          組長審過、考卷考過才可以打開；預設沒有＝全部最多黃燈。
 *   WR3P.register('holes', impl)  50 米紙靶找彈孔。impl：
 *       detect(g, w, h, Tg, target, sens, chroma) → { holes:[{ x, y, conf }] }   參數同 BMVision.detectHoles（灰階、寬、高、灰階→mm 轉換、靶種、靈敏度、彩度）
 *       （可選）allowGreen: true          同上；沒有＝每個彈孔 conf 壓到 HOLE_CONF_MAX（< 0.5＝畫面上「不確定」黃色虛線，要使用者確認）
 *   兩個模組都沒交付時：小白單照現有引擎讀、但每一發最多黃燈；照片找彈孔照現有引擎找、每個彈孔都標不確定。 */
(function (root) {
  'use strict';
  var POS = ['kneeling', 'prone', 'standing'], PER_POS = 20, PER_SERIES = 10;
  var HOLE_CONF_MAX = 0.45; // < 0.5 ＝ app 的「不確定」（isUnsure）
  var REG = {};
  function core() { return root.BMCore || (typeof require === 'function' ? require('./core.js') : null); }
  function isThreePos(t) { if (typeof t === 'string') { var C = core(); t = C && C.TARGETS[t]; } return !!(t && t.threePos); }
  function register(kind, impl) { if (kind !== 'sius' && kind !== 'holes') throw new Error('WR3P.register: kind must be sius or holes'); REG[kind] = impl || null; return impl; }
  function get(kind) { return REG[kind] || null; }
  function allowGreen(kind) { var m = REG[kind]; return !!(m && m.allowGreen === true); }

  /* 正式發照順序分到三個姿勢。shots＝[{x,y,…}]（只放正式發、照射擊順序）；有 pos 欄位就照它（研發模組照段落標題切的），
   * 沒有就照順序：第 1–20 發跪姿、21–40 臥姿、41–60 立姿（第 61 發以後算 extra，不算進任何姿勢）。
   * 回傳 { positions:[{ key, n, total, inner, totalDec, series:[{ from, to, n, total, inner }], full }], n, total, inner, extra } */
  function split(t, shots) {
    var C = core(); if (typeof t === 'string') t = C.TARGETS[t];
    var byPos = [[], [], []], extra = 0, cnt = [0, 0, 0];
    (shots || []).forEach(function (q, i) {
      if (!q || q.unc || q.x == null || q.y == null) return;
      var k = q.pos ? POS.indexOf(q.pos) : -1;
      if (k < 0) k = Math.floor(i / PER_POS);
      if (k > 2) { extra++; return; }
      byPos[k].push(q); cnt[k]++;
    });
    var out = { positions: [], n: 0, total: 0, inner: 0, totalDec: 0, extra: extra };
    byPos.forEach(function (list, k) {
      var p = { key: POS[k], n: 0, total: 0, inner: 0, totalDec: 0, series: [], full: false };
      list.forEach(function (q, j) {
        var s = C.scoreShot(t, q.x, q.y), si = Math.floor(j / PER_SERIES);
        if (!p.series[si]) p.series[si] = { from: si * PER_SERIES + 1, to: si * PER_SERIES, n: 0, total: 0, inner: 0 };
        var S = p.series[si]; S.n++; S.to = S.from + S.n - 1; S.total += s.ring; if (s.inner) S.inner++;
        p.n++; p.total += s.ring; p.totalDec += Math.round(s.dec * 10); if (s.inner) p.inner++;
      });
      p.totalDec = p.totalDec / 10; p.full = p.n >= PER_POS;
      out.positions.push(p); out.n += p.n; out.total += p.total; out.inner += p.inner; out.totalDec += p.totalDec;
    });
    out.totalDec = Math.round(out.totalDec * 10) / 10;
    return out;
  }
  // 小白單 model 的正式發 → split（有 pos 照 pos，沒有照順序）
  function splitModel(model) {
    var C = core(), t = C.TARGETS[(model && model.targetId) || 'r50'] || C.TARGETS.r50;
    var ms = ((model && model.shots) || []).filter(function (q) { return q && !q.sighter; });
    return split(t, ms);
  }
  /* 保守燈號（錯綠＝0）：三姿靶的每一列，只要研發模組沒開 allowGreen，綠燈（ok）一律降成黃燈（near、why 加 'r50y'）。
   * ck＝app-sius 的核對結果（rows[].status：ok／near／bad）。紅燈不動（沒分數的發照樣要補）。使用者逐發按過「保存」（q.okd）的是人確認過的，維持綠。回傳同一個 ck。 */
  function lights(model, ck) {
    if (!ck || !ck.rows || !model || !isThreePos(model.targetId)) return ck;
    var rec = get('sius');
    if (rec && typeof rec.lights === 'function') { try { ck = rec.lights(model, ck) || ck; } catch (e) {} }
    if (allowGreen('sius')) return ck;
    var n = 0;
    var shots = model.shots || [];
    ck.rows.forEach(function (r) {
      if (r.status !== 'ok') return;
      var q = shots[r.i]; if (q && q.okd) return; // 使用者自己逐發按過「保存」（照單子核對過）＝人確認的綠，照舊
      r.status = 'near'; r.why = (r.why || []).filter(function (w) { return w !== 'r50y'; }).concat(['r50y']); r.r50y = 1; r.triConf = null; n++;
    });
    (ck.series || []).forEach(function (s) { if (s.status === 'ok') { s.status = 'near'; s.r50y = 1; } });
    if (ck.total && ck.total.status === 'ok') { ck.total.status = 'near'; ck.total.r50y = 1; }
    ck.near = ck.rows.filter(function (r) { return r.status === 'near'; }).length;
    ck.r50y = n;
    return ck;
  }
  // 照片找彈孔的保守處理：沒開 allowGreen 時，每個彈孔 conf 壓到 HOLE_CONF_MAX（畫面上＝不確定，要使用者確認或拖一下）
  function conservativeHoles(det) {
    if (!det || !det.holes || allowGreen('holes')) return det;
    det.holes.forEach(function (q) { q.conf = Math.min(q.conf == null ? HOLE_CONF_MAX : q.conf, HOLE_CONF_MAX); q.r50y = 1; });
    det.r50y = true;
    return det;
  }
  /* 小白單表頭文字像不像三姿單：Standard Rifle 3*20、3x20、3 Positions、Kneeling／Prone／Standing、50m Rifle。
   * 只拿來讓「這是什麼靶？」對話框把 50 米標「看起來像」，不會自動換靶種（還沒有足夠的單子驗證）。 */
  function looksThreePos(text) {
    var s = String(text || '');
    return /3\s*[x×*]\s*20|rifle\s*3\s*\W?\s*20\b|3\s*-?\s*pos|three\s*pos|kneel|standard\s*rifle|50\s*m\s*rifle|smallbore/i.test(s); // 引擎整理過的項目字會把 * 拿掉（「Rifle 3 20」）
  }
  function posName(key, T) { T = T || root.wrT || function (k) { return k; }; return T('tp.' + key); }
  /* 三姿摘要（小白單頁、分析頁共用）：每個姿勢一列（10 發小計／Total），最後 TOTAL。esc／T＝跳脫與翻譯函式 */
  function summaryHTML(res, esc, T, opt) {
    T = T || root.wrT || function (k) { return k; };
    opt = opt || {};
    var h = '<div class="ana-card tp-sum" role="group" aria-label="' + esc(T('tp.title')) + '"><div class="ana-ct tp-h"><b>' + esc(T('tp.title')) + '</b><small>' + esc(T('tp.rule')) + '</small></div><div class="tp-rows">';
    res.positions.forEach(function (p) {
      var ser = p.series.map(function (s) { return '<span class="tp-s"><small>' + esc(T('tp.series', [s.from, s.to])) + '</small><b>' + s.total + '</b><i>' + s.inner + '*</i></span>'; }).join('');
      h += '<div class="tp-row' + (p.n ? '' : ' none') + '"><span class="tp-p"><b>' + esc(posName(p.key, T)) + '</b><small>' + esc(T('tp.n_of', [p.n, PER_POS])) + '</small></span>' +
        '<span class="tp-ss">' + (ser || '<span class="tp-s none"><small>—</small></span>') + '</span>' +
        '<span class="tp-t"><small>Total</small><b>' + p.total + '</b><i>' + p.inner + '*</i></span></div>';
    });
    h += '</div><div class="tp-all"><small>TOTAL</small><b>' + res.total + '</b><i>' + res.inner + '*</i><span>' + esc(T('tp.n_of', [res.n, PER_POS * 3])) + '</span></div>';
    if (res.extra) h += '<p class="tp-note">' + esc(T('tp.extra', [res.extra])) + '</p>';
    if (opt.note) h += '<p class="tp-note">' + esc(opt.note) + '</p>';
    return h + '</div>';
  }
  var api = { POS: POS, PER_POS: PER_POS, PER_SERIES: PER_SERIES, HOLE_CONF_MAX: HOLE_CONF_MAX, isThreePos: isThreePos, register: register, get: get, allowGreen: allowGreen,
    split: split, splitModel: splitModel, lights: lights, conservativeHoles: conservativeHoles, looksThreePos: looksThreePos, posName: posName, summaryHTML: summaryHTML };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WR3P = api;
})(typeof window !== 'undefined' ? window : this);
