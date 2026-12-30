/* WRbeta v3.0 beta 小白單辨識流程（window.WRSiusV3；Node 也能 require）。【White 2026-11-27 00:41 指定】
 *   主引擎＝M6b（sius-x-*.js，反重 Carbon 的 m6b，核對規則全開）；M6b 留下紅燈或沒讀到的列，才用現有引擎（sius.js／sius-ocr.js）補。
 *   燈號：綠＝讀對的把握很高；黃＝不擋存檔（照樣算分，畫面標一個可以點的小記號）；紅＝一定要改完才能存。
 *   規則（check 之後只會把綠降成黃，不會把黃／紅升成綠）：
 *     全部組合（v2.9.6 1245 發／手槍 1126 驗證過）：同一時間出現兩次、試射只讀到 1 次、小計對不上時讀到最少次的 2 發、X／Y 票數 <2、
 *       X／Y 有不同讀值、小計內十數對不上時該組 10 環；
 *     新規則 signFlip：兩個讀法只差正負號（例如 −4.44／4.44）就不給綠；
 *     v3.0.1：備援補上的列（fb）分數對得上也可以亮綠燈（White 2026-11-27 指定；fbCap 關掉）。
 *     v3.0.1：手槍資格賽（單子印整數）一律拿「X/Y 算出的分數無條件捨去」跟單上整數比（8.0–8.9＝8），決賽／步槍維持小數。
 *   每一步的耗時（毫秒）都記在 timing，畫面與回報都用得到。 */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  function C0() { return root.BMCore || (isNode ? require('./core.js') : null); }
  function X() { return root.WRSiusXCore || (isNode ? require('./sius-x-core.js') : null); }
  function S0() { return root.WRSius || (isNode ? require('./sius.js') : null); }
  function AR() { return root.WRSiusArrow || (isNode ? (function () { try { return require('./sius-arrow.js'); } catch (e) { return null; } })() : null); }
  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  var RULES = { consist: 1, lenient: 1, dupTime: 1, sighterReads: 2, subGuard: 'two', fieldW: 2, fields: ['x', 'y'], xyUnanimous: 1, innerGuard: 0, signFlip: 1, arrow: 1, pp: 1, arrowWeak: 'diag', dupAbs: 1, ppShift: 1, ringFix: 1, lt2: 1 }; // v3.6.0（節點 3）：lt2＝新紅綠燈（鷹眼＝原引擎、槳＝Paddle 整張；White 2026-12-06 定案）。v3.6.0：老眼（WRSiusOCR）拿掉，fbCap／fbSpec／fbMore／prefetch／fbLate 一起拿掉
  /* ===== rd/sius-v346 準度旗標（v3.4.7 起 X0_PERROW、SUB_PICK、FILL_MISSING、X0_ROWS_ONLY 預設開。網址 ?rd=none 全關做對照；window.WR_RD_FLAGS={X0_PERROW:0} 可個別關） =====
   *   X0_PERROW：x0 不再整批覆蓋快路線，逐列挑（時間段順序 → 缺欄補）
   *   SUB_PICK：兩套讀法（原引擎／Paddle）分數不一致、組內只有這一發分數不一致時，用單上讀到的小計二選一，選中且原本只因 ocrDiff 黃 → 綠
   *   FILL_MISSING：Paddle、ringFix 都做完後，x0 本來就空著的欄位才從快路線補（須同時開 X0_PERROW）
   *   X0_ROWS_ONLY：x0 不再全頁重讀，只重讀快路線有疑問的列（＋上下各一列緩衝）；掉發保護與小計建議值也只在此旗標開時才跑 */
  var RD_FLAGS = { X0_PERROW: 1, SUB_PICK: 1, FILL_MISSING: 1, X0_ROWS_ONLY: 1 };
  (function () {
    try {
      var qs = (root.location && root.location.search) || '', m = /[?&]rd=([^&]*)/.exec(qs);
      if (m) decodeURIComponent(m[1]).split(',').forEach(function (k) { k = k.trim().toUpperCase(); if (k === 'NONE') { for (var kn in RD_FLAGS) RD_FLAGS[kn] = 0; } else if (k && RD_FLAGS.hasOwnProperty(k)) RD_FLAGS[k] = 1; });
      var w = root.WR_RD_FLAGS || {}; for (var k2 in w) if (RD_FLAGS.hasOwnProperty(k2)) RD_FLAGS[k2] = w[k2] ? 1 : 0;
    } catch (e) {}
  })();
  /* ===== rd/sius-v346：逐發紀錄＋每段計時（只記錄，不改辨識結果；紀錄只放 window.__rdLog，不寫進 model／紀錄檔） ===== */
  function rdL() { var L = root.__rdLog; if (!L) L = root.__rdLog = { runs: [] }; if (!L.cur) L.cur = { snaps: [], spans: [], info: {} }; return L; }
  function rdNow() { return Math.round(now()); }
  function rdSpan(name, a, b, info) { try { rdL().cur.spans.push({ name: name, t0: Math.round(a), t1: Math.round(b), ms: Math.round(b - a), info: info || null }); } catch (e) {} }
  function rdTrack(name, p, info) { // 非同步：記下開始與結束（平行跑的也各自記）
    try { var a = now(); p.then(function (r) { rdSpan(name, a, now(), info); return r; }, function () { rdSpan(name + ':err', a, now(), info); }); } catch (e) {}
    return p;
  }
  function rdInfo(k, v) { try { rdL().cur.info[k] = v; } catch (e) {} }
  function rdKey(q) { return (q.sighter ? 'Q' : 'M') + (q.pn != null ? q.pn : q.n); }
  function rdShot(q) {
    var o = q.ocr || {};
    return { k: rdKey(q), n: q.n, pn: q.pn != null ? q.pn : q.n, s: q.sighter ? 1 : 0, d: q.dec == null ? null : q.dec, in: q.inner ? 1 : 0, t: q.t || '',
      x: q.x == null ? null : q.x, y: q.y == null ? null : q.y,
      decSub: q.decSub ? 1 : 0, decCalc: q.decCalc ? 1 : 0, xyFix: o.xyFix ? 1 : 0, tFix: o.tFix ? 1 : 0, decXY: o.decXY ? 1 : 0,
      ppDiff: o.ppDiff ? o.ppDiff.slice() : null, ppT: o.ppT ? 1 : 0, ringFix: o.ringFix ? 1 : 0,
      pp: o.pp ? { d: o.pp.d, in: o.pp.inner ? 1 : 0, x: o.pp.x, y: o.pp.y, t: o.pp.t || '' } : null };
  }
  function rdSub(s) { return s ? { dec: s.dec, inner: s.inner, fromFb: s.fromFb ? 1 : 0 } : null; }
  function rdSnap(stage, model) {
    try {
      if (!model || !model.shots) return;
      var sn = { stage: stage, t: rdNow(), shots: model.shots.map(rdShot), subs: (model.subs || []).map(rdSub), total: rdSub(model.total), totalFromFb: model.totalFromFb ? 1 : 0 };
      rdL().cur.snaps.push(sn);
    } catch (e) {}
  }
  function rdSnapPasses(stage, passes, mopt, ppPasses) { // 另外合併一份（只讀 passes），不碰正式模型
    try {
      if (passes && passes.length) rdSnap(stage, X().merge(passes, { targetId: mopt && mopt.targetId }));
    } catch (e) {}
  }
  function rdLights(model, ck) {
    try {
      var c = rdL().cur; if (!ck || !ck.rows || !model) return;
      var rows = [];
      ck.rows.forEach(function (r) { var q = model.shots[r.i]; if (!q) return; var o = q.ocr || {};
        // rd/sius-v346：逐發紀錄用——這一發的每一種讀法來自哪張照片、哪一種長條（img／pi／kind）與原始文字，用來對回長條圖上的行框
        var srcs = (o.rd || []).map(function (d) { return { img: d.img, pi: d.pi, kind: d.kind, raw: d.raw != null ? String(d.raw) : '' }; });
        rows.push({ k: rdKey(q), st: r.status || '', orange: r.orange ? 1 : 0, why: (r.why || []).slice(), cons: (r.cons || []).slice ? (r.cons || []).slice() : null, src: srcs, decSub: q.decSub ? 1 : 0, subPick: o.subPick ? o.subPick : null, x0Pick: o.x0Pick || null, fillMissing: o.fillMissing || null }); });
      try { var XE = root.WRSiusX; c.rowLines = XE && XE.rowLines ? XE.rowLines() : null; } catch (e) { c.rowLines = null; }
      c.lights = { t: rdNow(), rows: rows,
        series: (ck.series || []).map(function (sr) { return { k: sr.k, status: sr.status, n: sr.n, printed: rdSub(sr.printed), sum: sr.sumPrinted ? { dec: sr.sumPrinted.dec, inner: sr.sumPrinted.inner } : null, inferred: rdSub(sr.inferred), inferredUsed: sr.inferredUsed ? 1 : 0, infBad: sr.infBad ? 1 : 0, rows: sr.rows.slice(), keys: sr.rows.map(function (ix) { var q = model.shots[ix]; return q ? rdKey(q) : null; }) }; }),
        total: ck.total ? { status: ck.total.status, printed: rdSub(ck.total.printed), sum: ck.total.sumPrinted ? { dec: ck.total.sumPrinted.dec, inner: ck.total.sumPrinted.inner } : null } : null };
    } catch (e) {}
  }
  function key(q) { return (q.sighter ? 'Q' : 'M') + q.n; }
  function down(r, why) { if (r._ed) return; r.why = r.why || []; if (r.status === 'ok') r.status = 'near'; else if (r.status !== 'near') return; if (r.why.indexOf(why) < 0) r.why.push(why); } // v3.2.0：每個原因都記（以前只記第一個）
  var CONS_OK = /^(fieldW:[xy]+|xyAlt|sign:[xy]|sReads|arrowFix|ppConf)$/; // v3.2.0 ppConf＝原引擎照片之間讀得不一樣，但 Paddle 讀到的跟目前值一樣 // v3.1.2：只代表「OCR 沒把握」的黃燈原因（arrow＝箭頭跟座標對不上，不在內）
  var TIME_W = /^(dupT|tFix|notime)$/; // v3.1.3：只跟時間有關的黃燈原因
  function flip(a, b) { return a != null && b != null && a !== 0 && Math.abs(a + b) < 1e-9; }
  // check 之後的規則（只降綠）
  function rules(model, ck, opt) {
    opt = opt || RULES; var rows = ck.rows, shots = model.shots;
    rows.forEach(function (r) { if (shots[r.i] && shots[r.i].ed) r._ed = 1; });
    // v3.2.0：Paddle 也讀到同一個值（o.ppOk）的欄位，原引擎照片之間的衝突不算（rv1127_230254 試#3、#40、#45 誤報）
    rows.forEach(function (r) { var o = shots[r.i] && shots[r.i].ocr; if (!o || !o.ppOk || r._ed || !r.conflict || !r.conflict.length) return;
      var n0 = r.conflict.length; r.conflict = r.conflict.filter(function (c) { return !o.ppOk[c]; });
      if (r.conflict.length < n0 && r.status === 'near') (r.why = r.why || []).push('ppConf'); }); // 使用者親手改過（或確認過）的發：規則不再降成黃燈
    if (opt.dupTime) { var m = {}; rows.forEach(function (r) { var t = shots[r.i].t; if (t) (m[t] = m[t] || []).push(r); }); Object.keys(m).forEach(function (t) { if (m[t].length > 1) m[t].forEach(function (r) { down(r, 'dupT'); }); }); }
    if (opt.sighterReads) rows.forEach(function (r) { var q = shots[r.i]; if (q.sighter && q.ocr && q.ocr.reads < opt.sighterReads) down(r, 'sReads'); });
    if (opt.fieldW) rows.forEach(function (r) { var q = shots[r.i], w = q.ocr && q.ocr.w; if (!w) return; var f = opt.fields.filter(function (k) { return w[k] < opt.fieldW; }); if (f.length) down(r, 'fieldW:' + f.join('')); });
    // v3.2.0（White 2026-11-28）：拿掉「小計對得上，抽查讀到最少次的 2 發」（sub）。改成：單子印的小計跟這組加總真的對不上 → 這組每一發都黃（subBad）
    if (opt.subGuard) ck.series.forEach(function (s) {
      if (s.status !== 'bad' || !s.printed) return;
      s.rows.forEach(function (i) { var r = rows.filter(function (x) { return x.i === i; })[0]; if (r && r.status !== 'bad') down(r, 'subBad'); });
    });
    // v3.2.0：原引擎整行抄別行（兩發 X、Y 一模一樣）→ 兩發都黃（dupRow）；混合引擎能用 Paddle 換掉的在 hybrid() 已經換掉
    if (opt.dupRow !== 0) { var dm = {}; rows.forEach(function (r) { var q = shots[r.i]; if (!q || q.x == null || q.y == null || !isFinite(q.x) || !isFinite(q.y)) return; var k = opt.dupAbs ? Math.abs(q.x).toFixed(2) + '|' + Math.abs(q.y).toFixed(2) : q.x.toFixed(2) + '|' + q.y.toFixed(2); if (opt.dupAbs && Math.abs(q.x) < 0.3 && Math.abs(q.y) < 0.3) return; (dm[k] = dm[k] || []).push(r); }); // rd/sius-100 dupAbs：只差正負號也算抄到同一行（b 類：整行抄別行、負號沒抄到）
      Object.keys(dm).forEach(function (k) { if (dm[k].length > 1) dm[k].forEach(function (r) { down(r, 'dupRow'); }); }); }
    if (opt.xyUnanimous) rows.forEach(function (r) { var a = shots[r.i].ocr && shots[r.i].ocr.alt; if (a && ((a.x && a.x.length > 1) || (a.y && a.y.length > 1))) down(r, 'xyAlt'); });
    if (opt.innerGuard) (model.subs || []).forEach(function (sb, j) {
      if (!sb) return;
      var grp = rows.filter(function (r) { var q = shots[r.i]; return !q.sighter && q.n > j * 10 && q.n <= j * 10 + 10; });
      if (grp.filter(function (r) { return shots[r.i].inner; }).length !== sb.inner) grp.filter(function (r) { return shots[r.i].dec >= 10; }).forEach(function (r) { down(r, 'inner'); });
    });
    if (opt.signFlip) rows.forEach(function (r) {
      var q = shots[r.i], o = q.ocr; if (!o || o.xyPick) return;
      ['x', 'y'].forEach(function (f) {
        var vals = [].concat(o.alt && o.alt[f] || []); (o.rd || []).forEach(function (d) { if (d[f] != null) vals.push(d[f]); });
        if (vals.some(function (v) { return flip(v, q[f]); })) down(r, 'sign:' + f);
      });
    });
    // v3.0.3：方向箭頭。箭頭跟 X/Y 對不上、又沒辦法從備選讀法挑出唯一對得上的 → 黃燈（絕不給綠）；
    //   用箭頭＋單上分數改過的值不是 OCR 原本讀到的（例如 Y 的 1 改成 7、補負號）→ 也是黃燈請核對
    if (opt.arrow) rows.forEach(function (r) { var o = shots[r.i].ocr; if (!o) return; if (o.arrowBad) down(r, 'arrow'); else if (o.arrowFix && o.arrowFix.edits) down(r, 'arrowFix'); });
    // v3.0.3：特殊列（示範發「!」不計分、Miss 脫靶）→ 黃燈，畫面說明
    rows.forEach(function (r) { var o = shots[r.i].ocr; if (o && (o.demo || o.miss)) { if (r.status === 'bad' && shots[r.i].x == null && o.miss) r.status = 'near'; down(r, o.demo ? 'demo' : 'miss'); } });
    // v3.0.3：練習單（全試射）中間沒讀到的列 → 黃燈「沒讀到」，不擋存檔（存檔時空列略過）
    if (model.practice) rows.forEach(function (r) { var q = shots[r.i]; if (r.status === 'bad' && r.missing && q.x == null && q.dec == null) { r.status = 'near'; (r.why = r.why || []).push('practiceGap'); } });
    rows.forEach(function (r) { var o = shots[r.i].ocr; if (o && o.tailKeep) down(r, 'tailKeep'); }); // v3.2.2：最底只有 col＋Paddle 確認而保留的發 → 黃燈請核對
    // v3.1.0 紅黃燈新規則（White 2026-11-27）：紅燈＝這發沒有分數（整行沒讀到、分數讀不到也算不出來）；有分數的發最多黃燈、不擋存檔
    // v3.2.0：很多發「分數跟座標差 ≥0.2」＝多半是靶種選錯（例：步槍單用手槍靶面算）→ 這些發維持紅燈（tgMis），不放寬成黃燈
    var nMisR = rows.filter(function (r) { var q = shots[r.i]; return r.status === 'bad' && q && q.dec != null && q.x != null && q.y != null && r.diff != null && r.diff >= 0.2; }).length;
    var tgMis = nMisR > Math.max(2, Math.floor(rows.length * 0.08)); ck.tgMis = tgMis ? nMisR : 0;
    if (opt.lenient) rows.forEach(function (r) {
      var q = shots[r.i], o = q.ocr || {};
      if (o.tFix) down(r, 'tFix');
      if (o.xyFix) { if (r.status === 'ok') r.status = 'near'; r.orange = false; (r.why = r.why || []).push('xyFix'); }
      if (o.decXY) { if (r.status === 'ok') r.status = 'near'; r.orange = false; (r.why = r.why || []).push('decXY'); }
      if (q.decSub) { r.status = 'near'; (r.why = r.why || []).push('decSub'); }
      if (q.decCalc) down(r, 'decCalc'); // v3.5.0（組長 2026-12-05）：座標推出來的分數最多黃燈、絕不亮綠（以前小計對得上就放綠）；升綠的幾道關卡也都排除 decCalc（本檔 172、281 行）
      if (r.status !== 'bad' || q.dec == null || !isFinite(q.dec)) return;
      var Rd = o.rd || [], weak = Rd.length === 1 && (Rd[0].kind === 'col' || (Rd[0].rawW != null ? Rd[0].rawW : Rd[0].w) < 1);
      if (weak && !q.decSub && !q.ed) return; // 只有一次很弱的讀法：分數本身沒把握 → 維持紅燈
      var noxy = q.x == null || q.y == null || !isFinite(q.x) || !isFinite(q.y);
      if (tgMis && !noxy && r.diff != null && r.diff >= 0.2 && !q.ed) { (r.why = r.why || []).push('tgMis'); return; }
      // v3.2.2：每個符合的原因都記（以前三選一只記第一個）；時間類（notime）照 v3.1.3 只進時間記號、不影響燈號
      r.status = 'near'; r.soft = 1; r.why = r.why || []; var sw0 = [];
      if (noxy) sw0.push('noxy'); if (!noxy && r.diff != null && r.diff >= 0.2) sw0.push('scoreWins'); if ((r.miss || []).indexOf('t') >= 0) sw0.push('notime'); if (!sw0.length) sw0.push('soft');
      sw0.forEach(function (c) { if (r.why.indexOf(c) < 0) r.why.push(c); });
      if (!noxy && r.diff != null && r.diff >= 0.2) r.orange = true;
    });
    // v3.1.2（White 2026-11-27 20:22）最後一道一致性檢查：只因 OCR 把握不足而黃（票數不一、X/Y 備選、正負號備選、箭頭、試射讀次少、soft），
    //   但分數＝座標重算（diff 0、內十相符）、時間在（同段前後接得上、不重複、不缺）、沒衝突欄位 → 降回綠燈，原本的原因留在 r.cons。
    //   （v3.1.3 起時間條件拿掉、併進下面的時間記號那段）時間不接續／重複／缺時間、分數座標不符、缺座標、單軸推估、補回的時間（tFix）、依分數改座標（xyFix）、小計反推／算出的分數、小計對不上（sub）都維持原燈號。
    // v3.1.3（White 2026-11-27 20:46 hotfix）：時間的問題（接不上 tWarn、重複 dupT、缺時間、補回的時間 tFix、時間讀法不一）一律不影響燈號，
    //   只在時間欄打記號（r.tMark＝時間原因代碼，存檔／上傳照樣帶）。燈號只看分數、座標、正負號、箭頭、小計等其他條件。
    if (opt.tMark !== 0 || opt.consist) {
      var tcnt = {}, tsec = function (q) { var v = q && q.t ? X().secOf(q.t) : null; return v == null ? null : Math.round(v * 100); };
      shots.forEach(function (q) { var k = tsec(q); if (k != null) tcnt[k] = (tcnt[k] || 0) + 1; });
      rows.forEach(function (r) {
        var q = shots[r.i]; if (!q) return; var o = q.ocr || {}, tm = [];
        if (r.tWarn) tm.push('tWarn'); if ((r.miss || []).indexOf('t') >= 0 || !q.t || tsec(q) == null) tm.push('miss:t');
        if ((r.conflict || []).indexOf('t') >= 0) tm.push('conflict:t'); if (tsec(q) != null && tcnt[tsec(q)] > 1) tm.push('dupT'); if (o.tFix) tm.push('tFix');
        (r.why || []).forEach(function (c) { if (c === 'notime') c = 'miss:t'; if (TIME_W.test(c) || c === 'miss:t') { if (tm.indexOf(c) < 0) tm.push(c); } });
        if (opt.tMark === 0) tm = []; // 關掉時間記號＝時間照舊影響燈號
        r.tMark = tm.length ? tm : null;
        r.why = (r.why || []).filter(function (c) { return !tm.length || !TIME_W.test(c); });
        if (r.status === 'ok' || !tm.length && !(opt.consist && r.why.length)) return;
        // 剩下的（非時間）原因：沒有＝只因時間而亮；只剩「OCR 沒把握」那幾種＝要通過一致性檢查（v3.1.2）
        if (r.status !== 'near' || r.orange || r.missing) return;
        if (r.soft && !tm.length) return; // soft＝原本紅燈被放寬成黃：只有跟時間有關才可能降綠（其餘照 v3.1.2 不降）
        var w = r.why;
        if (w.length && !(opt.consist && w.every(function (c) { return CONS_OK.test(c) || c === 'soft'; }))) return;
        if ((r.conflict || []).some(function (c) { return c !== 't' || !tm.length; }) || (r.miss || []).some(function (c) { return c !== 't' || !tm.length; }) || r.innerOk === false || r.tWarn && !tm.length) return;
        if (q.dec == null || !isFinite(q.dec) || q.x == null || q.y == null || !isFinite(q.x) || !isFinite(q.y)) return;
        if (!r.calc || r.diff !== 0 || q.decCalc || q.decSub || o.xyFix || o.decXY || o.scoreWins || o.demo || o.miss || o.arrowBad || o.tailKeep) return; // v3.2.2 tailKeep 不升綠（Gemini 審查）
        if (ck.series.some(function (sr) { return sr.status !== 'ok' && sr.status !== 'nosub' && sr.rows.indexOf(r.i) >= 0; })) return;
        var A0 = AR(); if (A0 && o.arw && A0.sure(o.arw) && !A0.compat(q.x, q.y, o.arw.dir)) return; // 箭頭有把握卻跟 X/Y 不同方向
        // （v3.2.0 起 down() 每個原因都記；這裡照舊自己重查正負號備選，連 o.alt／o.rd 裡的讀法一起看）：換號分數不變，要方向箭頭確定且同方向才算對得上
        var sg = !o.xyPick && ['x', 'y'].some(function (f) { var vals = [].concat(o.alt && o.alt[f] || []); (o.rd || []).forEach(function (d) { if (d[f] != null) vals.push(d[f]); }); return vals.some(function (v) { return flip(v, q[f]); }); });
        if ((sg || w.some(function (c) { return /^sign:/.test(c); })) && !(A0 && o.arw && A0.sure(o.arw) && A0.compat(q.x, q.y, o.arw.dir))) return;
        var cw = w.filter(function (c) { return c !== 'soft'; }); r.status = 'ok'; r.soft = 0; if (cw.length) r.cons = cw; r.why = [];
      });
    }
    // v3.1.4 混合引擎：原引擎跟 Paddle 讀到的值不一樣 → 一定黃燈（就算上面一致性檢查已經降回綠）；時間用了 Paddle 的 → 時間記號 ppT（不影響燈號）
    if (opt.pp !== 0) rows.forEach(function (r) {
      var q = shots[r.i], o = q && q.ocr; if (!o || r._ed) return;
      if (o.ppT && opt.tMark !== 0) { r.tMark = (r.tMark || []).concat(r.tMark && r.tMark.indexOf('ppT') >= 0 ? [] : ['ppT']); }
      if (!o.ppDiff || !o.ppDiff.length) return;
      // v3.2.0（White 2026-11-28）：一邊沒讀到、另一邊讀到而且分數座標對得上（ppFill）；小數不一樣、用 Paddle 的而且對得上（ppDec）；
      //   分數不一樣但 Paddle 的分數跟座標對不上、原引擎的對得上（ppD）→ 不因為兩套不一樣而亮黃，只打小記號（r.ppMark）
      if (o.ppGreen && o.ppGreen.length) {
        r.ppMark = o.ppGreen.slice();
        // 補進來的欄位只有 Paddle 一次讀法 → 原本會因為「這一欄讀法太少」（fieldW）亮黃；需求 2b：一邊沒讀到、另一邊讀到又對得上＝綠＋◆
        var fk = o.ppFillK || []; if (r.status === 'near' && fk.length && !r.orange && !r.missing && (r.why || []).length && r.why.every(function (c) { var m = /^fieldW:([dxy]+)$/.exec(c); return !!m && m[1].split('').every(function (f) { return fk.indexOf(f) >= 0; }); })) { r.status = 'ok'; r.why = []; }
        return;
      }
      var code = 'ocrDiff:' + o.ppDiff.join(''); r.why = (r.why || []).filter(function (c) { return !/^ocrDiff:/.test(c); }); r.why.unshift(code);
      if (r.status === 'ok') { r.status = 'near'; r.cons = null; }
      else if (r.status === 'bad' && o.ppAlt && o.ppAlt.ok && q.dec != null && isFinite(q.dec) && q.x != null && q.y != null) { r.status = 'near'; r.soft = 1; } // 只有「用了 Paddle 的值之後分數、座標重算對得上」的紅才降黃（Gemini 審查：不可一律降）
    });
    // rd/sius-100 錯誤綠燈護欄（只會讓綠變黃，不改任何值）：
    //   （White 12-02 決定拿掉 ppSign：Paddle 補的正數不再一律標黃）
    //   arrowWeak：方向箭頭只認出 1 次（不夠有把握，平常不拿來改值），但跟 X/Y 的方向不合 → 黃燈請核對（不改值）。
    if (opt.arrowWeak) rows.forEach(function (r) {
      var q = shots[r.i], o = q && q.ocr, A1 = AR(); if (!o || !A1 || r._ed || q.ed || r.status !== 'ok' || !o.arw || !o.arw.dir || A1.sure(o.arw)) return;
      if (q.x == null || q.y == null || A1.compat(q.x, q.y, o.arw.dir)) return;
      // 24 張實測：只認出 1 次的箭頭常把「接近直／橫」的方向認錯，所以只看斜的箭頭（↗↖↙↘），而且 X、Y 都離軸 ≥3 mm（象限很清楚）、象限跟箭頭不同
      var QD = { '↗': [1, 1], '↖': [-1, 1], '↙': [-1, -1], '↘': [1, -1] }[o.arw.dir];
      if (opt.arrowWeak === 'diag' && !(QD && Math.abs(q.x) >= 3 && Math.abs(q.y) >= 3 && (Math.sign(q.x) !== QD[0] || Math.sign(q.y) !== QD[1]))) return;
      down(r, 'arrowWeak');
    });
    rows.forEach(function (r) { var q = shots[r.i]; if (q && q.ocr && q.ocr.ringFix && !r._ed && !q.ed && r.status === 'ok') down(r, 'ringFix'); });
    // v3.4.5（White 2026-12-05 02:48 開工；照白幻統整）：錯綠關卡＋黃燈有根據地升綠。只動燈號，不改任何讀值。
    //   降綠（碰到任一道就不准亮綠）：
    //   (a) nbTime：同一段相鄰兩發時間一模一樣（7 張 12/04＋舊 76 發正解裡沒有真的同秒）→ 兩發都黃；相鄰兩發時間差 < gapMin 秒（正解最小間隔 24 秒）→ 這兩發和前一發黃（列錯位，LIN #10 抄到 #11、#11/#12 只差 0.04 秒）
    //   (b) grpHole：同一組 10 發裡有整列空白或缺欄位（分數／時間／X／Y）→ 整組的綠燈降黃（LIN #57 空白 → #58、#59 錯綠）
    //   (c) 小計對不上：原本的 subBad（v3.2.0）
    //   (d) nSeq：段內發序號不連續或重複 → 這幾發黃
    //   (e) xyRing：X/Y 算出的環數（含內十）跟讀到的分數不一致 → 黃
    //   (f) ppArrow：原引擎跟 Paddle 的 X 或 Y 不一樣，而方向箭頭跟目前的 X/Y 不合 → 黃（LIN #34）
    if (opt.gate345 !== 0) {
      var S2 = X(), A2 = AR(), fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
      var tsec = function (q) { var v = q && q.t ? S2.secOf(q.t) : null; return v == null ? null : v; };
      var gap = function (a, b) { if (a == null || b == null) return null; var d = b - a; if (d < -3000) d += 3600; return d; };
      var gmin = opt.gapMin != null ? opt.gapMin : 5;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i], q = shots[r.i]; if (!q) continue;
        // (d) 發序
        var pv = null, nx = null;
        for (var j = i - 1; j >= 0; j--) { if (!!rows[j].sighter === !!r.sighter) { pv = rows[j]; break; } }
        for (var k2 = i + 1; k2 < rows.length; k2++) { if (!!rows[k2].sighter === !!r.sighter) { nx = rows[k2]; break; } }
        if (q.n != null) {
          if (pv && shots[pv.i].n != null && q.n !== shots[pv.i].n + 1) { down(r, 'nSeq'); down(pv, 'nSeq'); }
          if (!pv && q.n !== 1 && !model.practice) down(r, 'nSeq');
        }
        // (a) 相鄰時間
        var t0 = tsec(q), t1 = pv ? tsec(shots[pv.i]) : null, g1 = gap(t1, t0);
        if (pv && g1 != null) {
          if (Math.abs(g1) < 0.005) { down(r, 'nbTime'); down(pv, 'nbTime'); }
          else if (g1 > 0 && g1 < gmin && !(r.sighter && q.n === 1)) { down(r, 'nbGap'); down(pv, 'nbGap'); var pv2 = null, pi = rows.indexOf(pv); for (var j2 = pi - 1; j2 >= 0; j2--) { if (!!rows[j2].sighter === !!r.sighter) { pv2 = rows[j2]; break; } } if (pv2) down(pv2, 'nbGap'); }
        }
      }
      // v3.4.5：全單只缺 1 個小計、總分與其餘小計都讀到 → 用總分−其餘小計反推那個小計（sius-x-check 的 inferred），拿來當這組的小計核對：
      //   這組 10 發加總＝反推值 → 視為「小計對得上」（grpHole 不整組降黃）；對不上 → 整組黃（infBad）。RULES.subInfer=0 關閉。
      if (opt.subInfer !== 0) (ck.series || []).forEach(function (sr) {
        if (sr.status !== 'nosub' || !sr.inferred || sr.n !== 10) return;
        var same = Math.round(sr.sumPrinted.dec * 10) === Math.round(sr.inferred.dec * 10);
        sr.inferredUsed = 1;
        if (same) { sr.printed = { dec: sr.inferred.dec, inner: sr.inferred.inner, inferred: 1 }; sr.status = 'ok'; }
        else { sr.status = 'bad'; sr.infBad = 1; sr.rows.forEach(function (ix) { var r = rows.filter(function (x) { return x.i === ix; })[0]; if (r && r.status !== 'bad') down(r, 'infBad'); }); }
      });
      // (b) 同組有空白或缺欄位
      var holeOf = function (r) { var q = shots[r.i]; return !q || !fin(q.dec) || !fin(q.x) || !fin(q.y) || r.status === 'bad' || r.missing; }; // 缺時間不算（v3.1.3：時間問題不影響燈號）
      //   小計讀到而且對得上的組不用（小計已經證明這組的分數沒有錯位）
      (ck.series || []).forEach(function (sr) {
        if (sr.status === 'ok' && sr.printed) return;
        var rs = sr.rows.map(function (ix) { return rows.filter(function (x) { return x.i === ix; })[0]; }).filter(Boolean);
        if (rs.some(holeOf)) rs.forEach(function (r) { down(r, 'grpHole'); });
      });
      var sgRows = rows.filter(function (r) { return r.sighter; });
      if (sgRows.some(holeOf)) sgRows.forEach(function (r) { down(r, 'grpHole'); });
      // (e)(f) 座標 vs 環數、Paddle 不一致＋箭頭不合
      rows.forEach(function (r) {
        var q = shots[r.i], o = q && q.ocr; if (!q || r._ed || q.ed) return;
        if (fin(q.dec) && fin(q.x) && fin(q.y) && r.calc && (r.diff !== 0 || r.innerOk === false)) down(r, 'xyRing');
        if (o && o.pp && A2 && o.arw && o.arw.dir && fin(q.x) && fin(q.y)) {
          var pd = ['x', 'y'].some(function (f) { return fin(o.pp[f]) && Math.abs(o.pp[f] - q[f]) > 0.005; });
          if (pd && !A2.compat(q.x, q.y, o.arw.dir)) down(r, 'ppArrow');
        }
      });
      // 黃燈升綠：只看正式賽；這一組小計讀到且對得上、組內沒有空白／缺欄、發序連續、這一發 X/Y 算出的環數＝分數（含內十）、
      //   原引擎與 Paddle 的 X/Y 沒有不一致、方向箭頭（有讀到）跟 X/Y 合、不是推出來的值。原因只剩「OCR 沒把握／正負號備選／兩套不一致／箭頭」這幾類才升。
      if (opt.up345 !== 0 && opt.consist) {
        var UP_OK = /^(ocrDiff:[dxy]+|fieldW:[dxy]+|sign:[xy]|arrow|arrowWeak|xyAlt|ppConf|sReads)$/;
        (ck.series || []).forEach(function (sr) {
          if (sr.status !== 'ok' || !sr.printed) return;
          var rs = sr.rows.map(function (ix) { return rows.filter(function (x) { return x.i === ix; })[0]; }).filter(Boolean);
          if (rs.length !== 10 || rs.some(holeOf)) return;
          var seqOk = rs.every(function (r, ix) { return ix === 0 || (shots[r.i].n === shots[rs[ix - 1].i].n + 1); }); if (!seqOk) return;
          rs.forEach(function (r) {
            var q = shots[r.i], o = q.ocr || {}; if (r.status !== 'near' || r._ed || q.ed || r.orange || r.missing) return;
            var w = (r.why || []).filter(function (c) { return !TIME_W.test(c); });
            if (!w.length || !w.every(function (c) { return UP_OK.test(c); })) return;
            if (!r.calc || r.diff !== 0 || r.innerOk === false || q.decCalc || q.decSub || o.xyFix || o.decXY || o.scoreWins || o.demo || o.miss || o.tailKeep || o.ringFix) return;
            if ((r.conflict || []).some(function (c) { return c !== 't'; }) || (r.miss || []).some(function (c) { return c !== 't'; })) return;
            if ((o.ppDiff && o.ppDiff.length && !(o.ppGreen && o.ppGreen.length)) || (r.ppMark && r.ppMark.length)) return; // 兩套辨識不一樣（而且不是可以不亮黃的那種）→ 不升綠
            if (A2 && o.arw && o.arw.dir && !A2.compat(q.x, q.y, o.arw.dir)) return;
            // 正負號備選：另一個讀法只差正負號，而箭頭沒辦法確定 → 不升
            var sg = ['x', 'y'].some(function (f) { var vals = [].concat(o.alt && o.alt[f] || []); (o.rd || []).forEach(function (d) { if (d[f] != null) vals.push(d[f]); }); return vals.some(function (v) { return flip(v, q[f]); }); });
            if (sg && !(A2 && o.arw && o.arw.dir && A2.compat(q.x, q.y, o.arw.dir))) return;
            r.status = 'ok'; r.soft = 0; r.cons = (r.cons || []).concat(['up345'].concat(w)); r.why = [];
          });
        });
      }
    }
    if (RD_FLAGS.SUB_PICK) { try { subPickApply(model, ck); } catch (e) { model.subPickErr = String(e && e.message || e).slice(0, 80); } }
    // v3.0.2（White 2026-11-27）：逐發編輯按「保存」＝當綠燈
    rows.forEach(function (r) { if (shots[r.i] && shots[r.i].okd) { r.status = 'ok'; r.orange = false; r.why = []; r.cons = null; } });
    // rd/sius-v346b：掉發保護補回來的發（ocr.rowsBack）＝補讀後仍找不到、從快路線抄回來的 → 紅燈（White 11/27 14:25）
    rows.forEach(function (r) { var q = shots[r.i]; if (q && q.ocr && q.ocr.rowsBack && !r._ed) { r.status = 'bad'; r.orange = false; r.why = (r.why || []).concat(['rowsBack']); } });
    if (RD_FLAGS.X0_ROWS_ONLY) try { subSuggest(model, ck); } catch (e) { model.subSuggestErr = String(e && e.message || e).slice(0, 80); }
    if (RULES.lt2 && model.lt2) try { lights2(model, ck); } catch (e) { model.lt2Err = String(e && e.message || e).slice(0, 80); }
    // 未確認燈號下限（防止存檔重開洗綠；無 lv 舊紀錄不逆向補 unc）
    var recLv = +(model.lv || 0);
    rows.forEach(function (r) {
      var q = shots[r.i]; if (!q || q.okd || q.man) return;
      var w0 = q.why0 ? String(q.why0).split('|').filter(Boolean) : [];
      if (q.unc) {
        r.status = 'bad'; r.orange = false; r.lt = r.lt || 'lt:unc';
        var rw = (r.why || []).slice();
        w0.forEach(function (c) { if (rw.indexOf(c) < 0) rw.push(c); });
        if (rw.indexOf('unc') < 0) rw.push('unc');
        r.why = rw;
        return;
      }
      if (recLv >= 1 && q.lt0 === 'y' && (r.status === 'ok' || r.status === 'near')) {
        r.status = 'near'; r.orange = false;
        var yw = (r.why || []).slice();
        w0.forEach(function (c) { if (yw.indexOf(c) < 0) yw.push(c); });
        if (!yw.length) yw.push('reopenY');
        r.why = yw;
      }
    });
    ck.bad = rows.filter(function (r) { return r.status === 'bad'; }).length + ck.series.filter(function (x) { return x.status === 'bad' && !x.ltBad; }).length + (ck.total && ck.total.status === 'bad' && !ck.total.ltBad ? 1 : 0);
    ck.near = rows.filter(function (r) { return r.status === 'near'; }).length;
    rdLights(model, ck);
    return ck;
  }
  /* v3.0.1：整張是整數單（手槍資格賽）？大多數有分數的發是整數讀法（decInt），或重開的手槍紀錄（ap10）分數全是整數。
   * 是的話，分數空白或整數的發都標 decInt，核對時用整數環（floor）比；只在比對時用，不改存檔格式。 */
  function intSheet(model) {
    var n = 0, ni = 0, allInt = true;
    (model.shots || []).forEach(function (q) { if (q.dec == null || !isFinite(q.dec) || q.decCalc || q.decSub) return; n++; if (q.decInt) ni++; if (Math.abs(q.dec - Math.round(q.dec)) > 1e-9) allInt = false; });
    return n > 0 && allInt && (ni * 2 > n || (ni === 0 && model.targetId === 'ap10'));
  }
  function stampInt(model) {
    // v3.2.0（換槍種不殘留）：上一次蓋上去的 decInt（decIntS）先拿掉再重算，換回步槍時不會因為自己蓋的章一直被當成整數單
    model.shots.forEach(function (q) { if (q.decIntS) { delete q.decInt; delete q.decIntS; } });
    var on = intSheet(model); model.intSheet = on;
    if (on) model.shots.forEach(function (q) { if ((q.dec == null || !isFinite(q.dec) || Math.abs(q.dec - Math.round(q.dec)) < 1e-9) && !q.decInt) { q.decInt = true; q.decIntS = 1; } });
    return on;
  }
  /* v3.0.2（White 2026-11-27）：X／Y 有兩種以上讀法 → 用單上分數反推：只有一組 (X, Y) 算出來跟單上分數一樣 → 採用、不打燈；
   * 全部都一樣 → 維持現行（黃燈請核對）；全部都不一樣 → 照舊提示。使用者改過的發不動。 */
  function xyPick(model) {
    var C = C0(); if (!C || !C.TARGETS) return;
    var T = C.TARGETS[model.targetId] || C.TARGETS.ar10;
    model.shots.forEach(function (q) {
      var o = q.ocr; if (!o || !o.alt || q.ed || q.dec == null || o.xyPick) return;
      var xs = (o.alt.x && o.alt.x.length ? o.alt.x : [q.x]).filter(function (v) { return v != null; });
      var ys = (o.alt.y && o.alt.y.length ? o.alt.y : [q.y]).filter(function (v) { return v != null; });
      if (xs.length < 2 && ys.length < 2) return;
      var hit = [], n = 0;
      var A = AR(), ad = A && A.sure(o.arw) ? o.arw.dir : null; // v3.0.3：箭頭有把握時，只挑跟箭頭合的組合
      var fits = function (x, y) { var sc = C.scoreShot(T, x, y); var v = q.decInt ? sc.ring : sc.dec; return Math.round(v * 10) === Math.round(q.dec * 10); }, nNo = 0;
      xs.forEach(function (x) { ys.forEach(function (y) { n++; if (fits(x, y)) { nNo++; if (!ad || A.compat(x, y, ad)) hit.push({ x: x, y: y }); } }); });
      if (hit.length !== 1 || n < 2) return;
      // 只靠箭頭才挑得出來時，再看 1↔7 互換：換了也跟箭頭、分數都合 → 箭頭分不出來，不挑（維持黃燈）
      if (ad && nNo > 1) { var h = hit[0], amb = false;
        swap17(h.x).forEach(function (x2) { if (fits(x2, h.y) && A.compat(x2, h.y, ad)) amb = true; });
        swap17(h.y).forEach(function (y2) { if (fits(h.x, y2) && A.compat(h.x, y2, ad)) amb = true; });
        if (amb) return; }
      q.x = hit[0].x; q.y = hit[0].y; o.xyPick = 1;
      o.alt = { x: [q.x], y: [q.y], dec: o.alt.dec };
      o.conflict = (o.conflict || []).filter(function (c) { return c !== 'x' && c !== 'y'; });
      if (o.w) { o.w.x = Math.max(o.w.x || 0, 2); o.w.y = Math.max(o.w.y || 0, 2); }
    });
  }
  /* v3.0.3：方向箭頭核對（White 2026-11-27 12:51「開工」）。各讀法認出的箭頭投票有把握（WRSiusArrow.sure）時：
   *   X/Y 跟箭頭合 → 不動；不合 → 從「OCR 讀到的其他 X/Y」＋「補負號／1↔7 互換」裡找跟箭頭合、而且算出的分數跟單上一樣的組合，
   *   改最少的那組只有一組才採用（改過的不是 OCR 原本讀到的 → 黃燈）；找不到或不只一組 → 不改、黃燈。使用者改過的發不動。 */
  function swap17(v) { var out = [], s = Math.abs(v).toFixed(2), sg = v < 0 ? -1 : 1; for (var i = 0; i < s.length; i++) { var c = s[i]; if (c === '1' || c === '7') out.push(sg * +(s.slice(0, i) + (c === '1' ? '7' : '1') + s.slice(i + 1))); } return out; }
  function arrowFix(model) {
    var A = AR(), C = C0(); if (!A || !C || !C.TARGETS) return;
    var T = C.TARGETS[model.targetId] || C.TARGETS.ar10;
    model.shots.forEach(function (q) {
      var o = q.ocr; if (!o || q.ed || o.arrowDone || !A.sure(o.arw) || q.x == null || q.y == null) return;
      o.arrowDone = 1; var dir = o.arw.dir;
      if (A.compat(q.x, q.y, dir)) return;
      if (q.dec == null) { o.arrowBad = { dir: dir, n: 0 }; return; } // 沒有分數可驗證 → 不改值，只標黃
      var cand = function (v, alts) { var m = {}; var add = function (x, e) { if (x == null || !isFinite(x)) return; var k = x.toFixed(2); if (m[k] == null || m[k].e > e) m[k] = { v: x, e: e }; };
        add(v, 0); (alts || []).forEach(function (a) { add(a, 0); }); Object.keys(m).forEach(function (k) { var b = m[k]; if (b.e) return; add(-b.v, 1); swap17(b.v).forEach(function (s2) { add(s2, 1); add(-s2, 2); }); });
        return Object.keys(m).map(function (k) { return m[k]; }); };
      var okSc = function (x, y) { var sc = C.scoreShot(T, x, y), v = q.decInt ? sc.ring : sc.dec; return Math.round(v * 10) === Math.round(q.dec * 10); };
      var xs = cand(q.x, o.alt && o.alt.x), ys = cand(q.y, o.alt && o.alt.y), hits = [], minE = 9;
      xs.forEach(function (X) { ys.forEach(function (Y) {
        if (!A.compat(X.v, Y.v, dir)) return;
        if (q.dec != null) { var sc = C.scoreShot(T, X.v, Y.v), v = q.decInt ? sc.ring : sc.dec; if (Math.round(v * 10) !== Math.round(q.dec * 10)) return; }
        var e = X.e + Y.e; if (e < minE) { minE = e; hits = []; } if (e === minE) hits.push({ x: X.v, y: Y.v, e: e });
      }); });
      if (hits.length === 1 && minE <= 1) { var hh = hits[0], amb = false; // 1↔7 互換後也跟箭頭＋分數合 → 分不出來，不改
        swap17(hh.x).forEach(function (x2) { if (A.compat(x2, hh.y, dir) && okSc(x2, hh.y)) amb = true; });
        swap17(hh.y).forEach(function (y2) { if (A.compat(hh.x, y2, dir) && okSc(hh.x, y2)) amb = true; });
        if (amb && minE === 0) { o.arrowBad = { dir: dir, n: 2 }; return; } // 只對「挑 OCR 原本讀法」的情況（改 1 處的已經是最少改動） // 只接受改 1 處（補/拿掉負號，或一個 1↔7）；要改 2 處多半是箭頭認錯 → 不改、黃燈
        o.arrowFix = { from: { x: q.x, y: q.y }, edits: minE, dir: dir };
        q.x = hits[0].x; q.y = hits[0].y;
        o.alt = { x: [q.x], y: [q.y], dec: o.alt && o.alt.dec }; o.xyPick = 1;
        o.conflict = (o.conflict || []).filter(function (c) { return c !== 'x' && c !== 'y'; });
      } else o.arrowBad = { dir: dir, n: hits.length };
    });
  }
  /* v3.0.3（第 6 項）：每發時間只印 mm:ss.cc；小時用表頭「dd.MM.yyyy HH:mm」補（表頭時間＝開始時間）。
   *   照射擊順序往後展開：分秒比前一發少超過 30 分鐘＝跨整點 → 小時 +1（讀錯造成的小倒退不算）。結果放 q.hh（0–23）、q.ta（當天第幾秒，排序用）。 */
  function hours(model) {
    var d = model && model.date && String(model.date).match(/(\d{1,2})\.(\d{1,2})\.(20\d\d)\s+(\d{1,2}):(\d{2})/), sec = X().secOf;
    var shots = (model && model.shots) || [];
    shots.forEach(function (q) { delete q.hh; delete q.ta; });
    if (!d) return;
    var H = +d[4], hm = +d[5], prev = null, first = true, day = 0;
    if (!(H >= 0 && H < 24 && hm < 60)) return;
    var S = shots.map(function (q) { return q && q.t ? sec(q.t) : null; });
    var nextS = function (i) { for (var j = i + 1; j < S.length; j++) if (S[j] != null) return S[j]; return null; };
    var next3 = function (i) { var o = []; for (var j = i + 1; j < S.length && o.length < 4; j++) if (S[j] != null) o.push(S[j]); return o; };
    var follows = function (i, s) { var o = next3(i); if (!o.length) return null; var k = o.filter(function (v) { return v >= s - 60 && v <= s + 1800; }).length; return o.length >= 4 ? k >= 3 : k * 2 > o.length; }; // 後面 4 發至少 3 發接在這發後面（不到 4 發就要過半）
    var inc = function () { H++; if (H >= 24) { H = 0; day++; } };
    var put = function (q, s) { q.hh = H; q.ta = day * 86400 + H * 3600 + s; };
    shots.forEach(function (q, i) {
      var s = S[i]; if (s == null) return;
      if (first) { if (s < hm * 60 - 300) inc(); else if (s - hm * 60 > 3000) H = (H + 23) % 24; first = false; } // 表頭 09:58、第一發 00:31 → 下一個小時；表頭 13:00、第一發 59:58 → 前一個小時
      else if (prev != null && s < prev - 1800) {
        var fw = follows(i, s); // 後面幾發大多也接在這發後面（也跨了整點）才算真的跨小時；一兩發倒退很多＝時間讀錯，不動小時
        if (fw === false) { put(q, s); return; }
        if (fw === null && !(prev >= 3000 && s <= 900)) { put(q, s); return; } // 最後一發：前一發在 50 分後、這發在 15 分前才算跨小時，不然當讀錯
        inc();
      } else if (prev != null && s > prev + 1800) { // 往前跳很多：後面幾發大多接在後面＝真的停很久；否則＝讀錯，不當基準
        if (!follows(i, s)) { put(q, s); return; }
      }
      put(q, s); prev = s;
    });
  }
  /* ===== v3.1.0（White 2026-11-27 18:38「開工」）：照單子推回來（引擎第 5、6 項＋紅黃燈新規則）=====
   *   tFix：時間只漏讀分鐘十位數（17:33.72 讀成 7:33.72）→ 用同段前後兩發的時間夾，剛好一個十位數夾得進去才補（q.ocr.tFix）。
   *   decCalc：分數沒讀到、X/Y 都有 → 用座標算分數（畫面加底線；手槍整數單用整數環）。
   *   decSub：正式一組 10 發只缺 1 發分數（連座標也沒有）、單上有小計 → 小計減其他 9 發＝這發（含內十數；畫面加底線）。
   *   xyFix：分數跟座標對不上 → 以單上分數為準：只改一個常見誤讀的數字（1↔7、3↔8、5↔6、6↔8、0↔8、8↔9、1↔4）或正負號，
   *          剛好一組讓算出來的分數（＋內十）跟單上一樣、也跟箭頭合（箭頭有把握時）才改；黃燈「已依分數修正座標」。找不到就不改座標，黃燈。
   *   使用者改過的發（q.ed）一律不動。全部只做一次（q.ocr.rp*），重複核對不會越改越多。 */
  var CONF = { '1': '74', '7': '1', '3': '8', '8': '3609', '5': '6', '6': '580', '0': '86', '9': '8', '4': '1' };
  function digitEdits(v) { // 回傳 [{ v, t }]：t＝誤讀常見程度（1＝1↔7 互換、正負號；2＝其他像的數字；3＝十位數漏讀／多讀）
    var out = [], s = Math.abs(v).toFixed(2), sg = v < 0 ? -1 : 1;
    out.push({ v: -v, t: 1 });
    for (var i = 0; i < s.length; i++) { var c = s[i], alt = CONF[c]; if (!alt) continue; for (var j = 0; j < alt.length; j++) { var nv = +(s.slice(0, i) + alt[j] + s.slice(i + 1)); if (isFinite(nv)) out.push({ v: sg * nv, t: (c === '1' && alt[j] === '7') || (c === '7' && alt[j] === '1') ? 1 : 2 }); } }
    if (s.length === 4) [1, 7].forEach(function (d) { out.push({ v: sg * +(String(d) + s), t: 3 }); }); // 十位數漏讀（17.30 → 7.30）
    if (s.length === 5 && s[0] === '1') out.push({ v: sg * +s.slice(1), t: 3 }); // 多讀一個 1
    return out;
  }
  function tFix(model) {
    var P = X(), sec = P.secOf, shots = model.shots;
    shots.forEach(function (q, i) {
      if (q.ed || !q.t || !q.ocr || q.ocr.rpT || !/^\d{2}:\d{2}\.\d{2}$/.test(q.t)) return; q.ocr.rpT = 1;
      var s = sec(q.t); if (s == null) return;
      var nb = function (d) { for (var j = i + d; j >= 0 && j < shots.length; j += d) { var o = shots[j]; if (!!o.sighter === !!q.sighter && o.t && sec(o.t) != null) return sec(o.t); } return null; };
      var a = nb(-1), b = nb(1); if (a == null || b == null) return;
      var span = P.gapSec(a, b); if (span == null || span > 900) return; // 前後兩發本身要接得上（15 分鐘內）
      var inside = function (v) { var g1 = P.gapSec(a, v), g2 = P.gapSec(v, b); return g1 != null && g2 != null && Math.abs(g1 + g2 - span) < 0.02; };
      if (inside(s)) return;
      var mm = Math.floor(s / 60), rest = s - mm * 60; if (mm >= 10) return; // 只處理分鐘只有一位數（十位數可能漏讀）
      var raw = (q.ocr.rd || []).map(function (d) { return d.raw || ''; }).join('\n'), ss = q.t.slice(3);
      if (!new RegExp('(^|[^\\d])' + mm + '\\s*[:;.]?\\s*' + ss.slice(0, 2) + '\\s*[.,]\\s*' + ss.slice(3, 5)).test(raw)) return; // OCR 原文真的是一位數分鐘
      var hit = [];
      for (var tn = 1; tn <= 5; tn++) { var v = (tn * 10 + mm) * 60 + rest; if (inside(v)) hit.push(tn * 10 + mm); }
      if (hit.length !== 1) return;
      q.ocr.tFix = { from: q.t }; q.t = (hit[0] < 10 ? '0' : '') + hit[0] + q.t.slice(2);
      q.ocr.conflict = (q.ocr.conflict || []).filter(function (c) { return c !== 't'; });
    });
  }
  function fits(T, q, x, y, inner) { var C = C0(), sc = C.scoreShot(T, x, y), v = q.decInt ? sc.ring : sc.dec; if (Math.round(v * 10) !== Math.round(q.dec * 10)) return false; return !(inner && q.dec >= 10 && !!q.inner !== sc.inner); }
  function decFill(model) {
    var C = C0(), T = C.TARGETS[model.targetId] || C.TARGETS.ar10, shots = model.shots, pis = !!model.intSheet;
    shots.forEach(function (q) { // decCalc：分數空白、座標完整
      if (q.ed || q.unc || (q.dec != null && !q.decCalc) || q.x == null || q.y == null || !isFinite(q.x) || !isFinite(q.y)) return;
      var sc = C.scoreShot(T, q.x, q.y); q.dec = pis ? sc.ring : sc.dec; q.inner = sc.inner; q.decCalc = 1; // v3.2.2：算出來的分數只看「整張是不是整數單」（不看讀法留下的 decInt）；整數章蓋 decIntS（stampInt 換槍種時會先拿掉），換成步槍不殘留整數比對
      if (pis) { if (!q.decInt) { q.decInt = true; q.decIntS = 1; } } else { delete q.decInt; delete q.decIntS; }
    });
    // v3.5.0（組長 2026-12-05 17:44；第 26 項 White 定的「小計建議只顯示」）：拿掉 decSub——以前「正式一組只缺 1 發分數、單上有小計」會用小計減其他 9 發把 q.dec 寫回去，
    //   沒分數的發就不是紅燈了。現在沒分數就維持空白（紅燈、擋存檔、硬存算未確認）；小計反推只剩 subSuggest（ocr.subSuggest，只顯示）。
    //   decCalc（座標推分數）保留，但最多黃燈（見 rules() 的 decCalc 那行）。
  }
  function solidF(o, k, v) { // 這一欄有把握：票數 ≥2、沒有衝突；有備選讀法時，跟目前值一樣的讀法要 ≥2 次而且至少是其他讀法的 2 倍
    var w = o.w || {}, wk = k === 'dec' ? 'd' : k; if ((w[wk] || 0) < 2 || (o.conflict || []).indexOf(k) >= 0) return false;
    if (!(o.alt && o.alt[k] && o.alt[k].length > 1)) return true;
    var rk = k === 'dec' ? 'd' : k, a = 0, b = 0; (o.rd || []).forEach(function (d) { if (d[rk] == null) return; if (v != null && Math.abs(d[rk] - v) < 0.005) a++; else b++; });
    return a >= 2 && a >= 2 * b;
  }
  function ringMargin(T, x, y, dec, decInt) { // 落點往內、往外各移 0.25 mm 分數都不變（不是壓線）；靠近中心時往內最多移到中心（審查建議：拿掉 r<0.3 一律算安全）
    var C = C0(), r = Math.sqrt(x * x + y * y), ok = true;
    [-0.25, 0.25].forEach(function (e) { var r2 = Math.max(0, r + e), px = r > 1e-9 ? x * r2 / r : r2, py = r > 1e-9 ? y * r2 / r : 0, sc = C.scoreShot(T, px, py), v = decInt ? sc.ring : sc.dec; if (Math.round(v * 10) !== Math.round(dec * 10)) ok = false; });
    [-0.01, 0.01].forEach(function (e) { var r2 = Math.max(0, r + e), px = r > 1e-9 ? x * r2 / r : r2, py = r > 1e-9 ? y * r2 / r : 0; if (!!C.scoreShot(T, px, py).inner !== !!C.scoreShot(T, x, y).inner) ok = false; }); // 內十線：座標印到 0.01 mm，±0.1 mm 內不能跨過內十線（Carbon 審查）
    return ok ? 1 : 0; }
  function misread(a, b, decInt) { // 單上分數 a、座標算的 b：差 1 環（只限整數計分；Carbon 審查）或只差一個常見誤讀的數字
    if (a == null || b == null) return false; if (decInt && Math.abs(a - b) <= 1.0001) return true;
    var sa = String(a), sb = String(b); if (sa.length !== sb.length) return false; var d = 0, okc = true;
    for (var i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) { d++; if (!CONF[sa[i]] || CONF[sa[i]].indexOf(sb[i]) < 0) okc = false; }
    return d === 1 && okc;
  }
  function decByXY(T, q, o, sc0, rc) {
    if (q.decSub || q.decCalc || !o) return false;
    if (!solidF(o, 'x', q.x) || !solidF(o, 'y', q.y)) return false;
    var rd = (o.rd || []).filter(function (d) { return d.d != null; }), dWeak = !solidF(o, 'dec', q.dec) || rd.length < 2 || (o.alt && o.alt.dec && o.alt.dec.indexOf(rc) >= 0);
    if (!dWeak) return false;
    if (!ringMargin(T, q.x, q.y, rc, q.decInt)) return false;
    var A = AR(); if (A && A.sure(o.arw) && !A.compat(q.x, q.y, o.arw.dir)) return false;
    return misread(q.dec, rc, q.decInt);
  }
  function xyRepair(model) {
    var C = C0(), A = AR(), T = C.TARGETS[model.targetId] || C.TARGETS.ar10;
    // 很多發都對不上＝多半是靶種選錯（例：步槍單用手槍靶面算），不是個別讀錯 → 不用座標改分數（decXY），照舊標出來
    var nHas = 0, nMis = 0; model.shots.forEach(function (q) { if (q.dec == null || q.x == null || q.y == null || q.decCalc) return; nHas++; if (!fits(T, q, q.x, q.y, false)) nMis++; });
    var xyOk = nMis <= Math.max(2, Math.floor(nHas * 0.08));
    // v3.2.0（Carbon 審查）：換靶種 → 上一個靶種做的座標／分數修正還原、重新判斷（不殘留 rpXY／scoreWins／xyFix／decXY）
    model.shots.forEach(function (q) {
      var o = q.ocr; if (!o || q.ed || !o.rpTg || o.rpTg === model.targetId) return;
      if (o.xyFix && o.xyFix.from) { q.x = o.xyFix.from.x; q.y = o.xyFix.from.y; o.xyFix = null; }
      if (o.decXY) { q.dec = o.decXY.from; q.inner = !!o.decXY.inner; o.decXY = null; }
      if (!o.ppDone || o.pp == null) o.rpXY = 0; o.scoreWins = 0; o.rpTg = null;
    });
    model.shots.forEach(function (q) {
      var o = q.ocr; if (!o || q.ed || o.rpXY || q.dec == null || q.decCalc || q.x == null || q.y == null) return; o.rpXY = 1; o.rpTg = model.targetId;
      if (fits(T, q, q.x, q.y, false)) return;
      if (!xyOk) { o.scoreWins = 1; return; } // 很多發對不上（靶種多半選錯）→ 座標也不改（Carbon 審查）
      // v3.2.0（White 2026-11-28；11/13 試#11 正解 9P、-3.82／8.63，單上讀成 8）：分數跟座標對不上時不再一律以分數為準，用環距判斷哪一欄比較可信：
      //   座標兩軸都有 ≥2 次讀法支持、沒有備選／衝突，落點離環線 ≥0.25 mm（不是壓線），分數卻只有一種弱讀法或有備選，
      //   而且「單上分數 → 座標算出的環」是常見誤讀（8↔9、3↔8…或差 1 環）→ 座標比較可信：分數改成座標算的（黃燈 decXY，原本的分數留在 o.decXY.from）
      //   （先試「座標只錯一個常見數字」的修法；修不出唯一一組才考慮分數讀錯，所以 rv1127 試#64 的 Y 17.42→7.42 照舊修座標）
      var sc0 = C.scoreShot(T, q.x, q.y), rc = q.decInt ? sc0.ring : sc0.dec;
      var ad = A && A.sure(o.arw) ? o.arw.dir : null, hit = {}, add = function (x, y) { if (Math.abs(x) > 80 || Math.abs(y) > 80) return; if (!fits(T, q, x, y, true)) return; if (ad && !A.compat(x, y, ad)) return; hit[x.toFixed(2) + ',' + y.toFixed(2)] = { x: x, y: y }; };
      var xs = [q.x].concat(o.alt && o.alt.x || []), ys = [q.y].concat(o.alt && o.alt.y || []);
      xs.forEach(function (x) { ys.forEach(function (y) { if (x !== q.x || y !== q.y) add(x, y); }); }); // OCR 其他讀法
      var ex = digitEdits(q.x), ey = digitEdits(q.y);
      for (var tier = 1; tier <= 3 && !Object.keys(hit).length; tier++) { // 從最常見的誤讀開始找；同一層有兩種以上改法＝分不出來
        ex.forEach(function (e) { if (e.t === tier) add(e.v, q.y); }); ey.forEach(function (e) { if (e.t === tier) add(q.x, e.v); });
      }
      var ks = Object.keys(hit); if (ks.length !== 1) { if (xyOk && decByXY(T, q, o, sc0, rc)) { o.decXY = { from: q.dec, inner: !!q.inner }; q.dec = rc; q.inner = !!sc0.inner; return; } o.scoreWins = 1; return; }
      var h = hit[ks[0]]; o.xyFix = { from: { x: q.x, y: q.y } }; q.x = h.x; q.y = h.y; o.xyPick = 1;
      o.alt = { x: [q.x], y: [q.y], dec: o.alt && o.alt.dec }; o.conflict = (o.conflict || []).filter(function (c) { return c !== 'x' && c !== 'y'; });
    });
  }
  // 只有一軸座標：依分數的環（半徑範圍）＋箭頭方向推另一軸 → 只拿來在靶面畫虛線「推估」孔，不當讀到的值、不進分析
  function guessXY(model, q) {
    var C = C0(), A = AR(), T = C.TARGETS[model.targetId] || C.TARGETS.ar10; if (!C || q.dec == null || (q.x == null) === (q.y == null)) return null;
    var dir = q.ocr && A && A.sure(q.ocr.arw) ? q.ocr.arw.dir : null; if (!dir) return null;
    var k = A.DIRS.indexOf(dir), sx = [1, 1, 0, -1, -1, -1, 0, 1][k], sy = [0, 1, 1, 1, 0, -1, -1, -1][k];
    var lo = null, hi = null; for (var d = 0; d <= T.cardSize / 2; d += 0.05) { var sc = C.scoreShot(T, d, 0), v = q.decInt ? sc.ring : sc.dec; if (Math.round(v * 10) === Math.round(q.dec * 10)) { if (lo == null) lo = d; hi = d; } }
    if (lo == null) return null; var r = (lo + hi) / 2, a = q.x != null ? q.x : q.y, s2 = r * r - a * a; if (s2 < 0) return null;
    var b = Math.sqrt(s2), sg = q.x != null ? sy : sx; if (!sg) return null;
    return q.x != null ? { x: q.x, y: sg * b, est: 'y' } : { x: sg * b, y: q.y, est: 'x' };
  }
  /* rd/sius-v346e 整張正式發數檢查（保險；不猜少的是哪幾發、不補格子、不改任何發的燈號）：
   * 正式段至少讀到 1 發才檢查（含掉發保護留下的空白紅燈格，因為已有發序）。整張都是試射／沒有正式段 → 不檢查（練習單不誤報）。試射段不計入。
   * expect＝max(讀到的印出小計組數×10, 表頭項目對照的標準發數)。對照表只列確定的：10m 空氣手槍／10m 空氣步槍＝60（看項目名稱，不看表頭數字；名稱對不上或沒讀到就不用表頭）。
   * 短練習豁免：有讀到總分列，且小計組數×10＝正式發數 → 當成完整短練習（例如按 Match 只打 20／30 發），不拿表頭的 60 來比，不設欄位。
   * 保底：正式段至少 1 發，且算不出應有發數（表頭項目對照表不認、印出小計 0 組）→ 就算總分列有讀到，也設 shotShort＝{expect:null, got, short:null, src:'none', unknown:true}（不猜發數、不猜槍種）。短練習豁免仍優先（有總分且小計組數×10＝got 才豁免；小計 0 組時 0≠got，不會誤豁免）。其他算得出 expect 的情況不設 unknown。
   * 只有 got<expect（或 unknown）才設 model.shotShort；src＝'subtotal'／'header'／'both'／'none'。不猜位置、不補格子、不改燈。畫面紅字與未確認由改版做。 */
  var SHOT_COUNT_EVENT = [ // 只列確定的項目；不確定的不列、不杜撰
    { re: /a[il1]r[\s\-]*p[il1e]st[o0][l1]/i, n: 60 }, // 10m Air Pistol
    { re: /a[il1]r[\s\-]*r[il1]f[l1]e/i, n: 60 }        // 10m Air Rifle
  ];
  function headerShotExpect(model) {
    var ev = String((model && model.event) || '');
    if (!ev) return 0;
    for (var i = 0; i < SHOT_COUNT_EVENT.length; i++) if (SHOT_COUNT_EVENT[i].re.test(ev)) return SHOT_COUNT_EVENT[i].n;
    return 0;
  }
  function shotCountCheck(model) {
    if (model && model.shotShort) delete model.shotShort;
    var rec = { skip: null, nSub: 0, header: 0, expect: 0, got: 0, short: 0, src: null, event: model && model.event || '' };
    if (!model) { try { rdInfo('shotCount', rec); } catch (e) {} return; }
    rec.nSub = (model.subs || []).filter(function (s) { return s && s.dec != null && !s.inferred; }).length;
    rec.got = (model.shots || []).filter(function (q) { return !q.sighter; }).length;
    rec.header = headerShotExpect(model);
    if (model.practice || !rec.got) { rec.skip = model.practice ? 'practice' : 'noMatch'; try { rdInfo('shotCount', rec); } catch (e) {} return; }
    var fromSub = rec.nSub * 10, fromHdr = rec.header, hasTot = !!(model.total && model.total.dec != null);
    if (hasTot && fromSub > 0 && fromSub === rec.got) { rec.skip = 'shortPractice'; try { rdInfo('shotCount', rec); } catch (e) {} return; }
    rec.expect = fromSub > fromHdr ? fromSub : fromHdr;
    rec.src = (fromSub && fromHdr && fromSub === fromHdr) ? 'both' : (fromHdr > fromSub ? 'header' : (fromSub ? 'subtotal' : null));
    if (!rec.expect) {
      rec.skip = 'unknown'; rec.src = 'none'; rec.expect = null; rec.short = null;
      model.shotShort = { expect: null, got: rec.got, short: null, src: 'none', unknown: true };
      try { rdInfo('shotCount', rec); } catch (e) {}
      return;
    }
    rec.short = rec.expect - rec.got;
    if (rec.short > 0) model.shotShort = { expect: rec.expect, got: rec.got, short: rec.short, src: rec.src };
    else rec.short = 0;
    try { rdInfo('shotCount', rec); } catch (e) {}
  }

  /* ===== v3.6.0 節點 3：新紅綠燈（White 2026-12-06 04:52–04:55 定案；規格＝研發草稿 light_logic_v1 v1＋第八節 V-all＋整數單例外）=====
   * 鷹眼＝原引擎（快路線＋x0，不含 Paddle）自己核對後的值；槳＝Paddle 整張讀（每張都跑）合併後的值；最終值＝目前模型（鷹眼＋槳選值）。
   *   紅：最終值整發沒讀到／缺號，或分數、X、Y 任一欄空白（只有「沒讀到」才紅）。
   *   槳沒載入（沒有整張讀法）→ 整張不給綠，至少黃（Y0）。
   *   綠：兩個都讀到、分數／內十／時間／X／Y 全一樣、最終值也一樣（G）。
   *     V-a 只差時間 → 打時鐘記號照樣綠；V-b 只有一個讀到、分數和座標用 ISSF 公式對得上 → 綠（用那個引擎的值）；
   *     V-c 只差小數 → 用槳的值綠。例外：整數手槍單（intSheet）槳讀出小數分數 → 黃（不給 V-c）。
   *   其他都黃：兩個不一樣（Y2）、只有一個讀到但對不上（Y1）、兩個一樣但最終值不同（Y3）。
   *   整張核對只會多黃：某組小計對不上 → 那組綠改黃（S1）；總分對不上 → 整張綠改黃（S2）。小計／總分不再當擋存檔的紅燈。
   *   使用者改過（ed）或按過保存（okd）的發照舊（不由這裡決定）。 */
  function ltKey(q) { return (q.sighter ? 1 : 0) + ':' + (q.pn != null ? q.pn : q.n); }
  // 只在最終值為正（>0）且同列其他讀法讀到負號（-v）時標 sf=1（防漏負號）；已選到負號時不誤降黃
  function ltHasSignFlip(q) {
    var o = q && q.ocr; if (!o || o.xyPick) return false;
    return ['x', 'y'].some(function (f) {
      if (!(q[f] > 0)) return false;
      var vals = [].concat(o.alt && o.alt[f] || []);
      (o.rd || []).forEach(function (d) { if (d && d[f] != null) vals.push(d[f]); });
      return vals.some(function (v) { return v < 0 && flip(v, q[f]); });
    });
  }
  function ltSnap(q) { return q ? { d: q.dec == null ? null : q.dec, in: !!q.inner, t: q.t || '', x: q.x == null ? null : q.x, y: q.y == null ? null : q.y } : null; }
  function ltMap(shots, ck) {
    var sfByI = {};
    if (ck && ck.rows) ck.rows.forEach(function (r) {
      if (!r || !r.why) return;
      var q = shots && shots[r.i]; if (!q) return;
      if ((r.why.indexOf('sign:x') >= 0 && q.x > 0) || (r.why.indexOf('sign:y') >= 0 && q.y > 0)) sfByI[r.i] = 1;
    });
    var o = {};
    (shots || []).forEach(function (q, idx) {
      var k = ltKey(q), a = ltSnap(q); a.s = q.sighter ? 1 : 0;
      if (sfByI[idx] || ltHasSignFlip(q)) a.sf = 1;
      if (!o[k]) o[k] = a; else (o[k].dup = o[k].dup || []).push(a);
    });
    return o;
  }
  // 找同一發：先用時間（每發時間不同，三份模型的發序可能錯位），時間對不到才用發序，而且那一列時間要是空的或相同
  function ltFind(M, k, f, sg) { if (!M) return null; var hit = null, kk; if (f.t) { for (kk in M) { [M[kk]].concat(M[kk].dup || []).forEach(function (a) { if (!hit && a.t === f.t && a.s === sg) hit = a; }); if (hit) return hit; } } var a0 = M[k]; if (a0 && (!a0.t || !f.t || a0.t === f.t)) return a0; return null; }
  function ltBlank(a) { return !a || (a.d == null && a.x == null && a.y == null); }
  function ltInc(a) { return !a || a.d == null || a.x == null || a.y == null; }
  function ltSame(a, b) { return a.d === b.d && a.in === b.in && a.t === b.t && a.x === b.x && a.y === b.y; }
  function ltFit(a, tid) { // 印出的整數環＝座標用 ISSF 公式算的環；10 環時內十也要一致（觸及即算，沒有另外的門檻）
    if (ltInc(a)) return false; var C = C0(), T = C && C.TARGETS[tid || 'ap10']; if (!T) return false;
    var s = C.scoreShot(T, a.x, a.y); return s.ring === Math.floor(a.d) && (a.d < 10 || !!a.in === !!s.inner); }
  function ltIS(a, b) { if (a == null || b == null) return a === b; return (a < 0) === (b < 0) && Math.floor(Math.abs(a)) === Math.floor(Math.abs(b)); }
  function ltOnlyDec(h, p) { // 只差小數（時間差另外打記號，不算）：內十同、分數整數同、X／Y 正負號和整數同
    if (h.in !== p.in || (h.d == null) !== (p.d == null) || (h.x == null) !== (p.x == null) || (h.y == null) !== (p.y == null)) return false;
    if (h.d != null && Math.floor(h.d) !== Math.floor(p.d)) return false;
    if (h.x !== p.x && !ltIS(h.x, p.x)) return false; if (h.y !== p.y && !ltIS(h.y, p.y)) return false;
    return (h.d != null && Math.abs(h.d - p.d) > 1e-9) || h.x !== p.x || h.y !== p.y; }
  function ltSet(q, a) { q.dec = a.d; q.inner = !!a.in; q.x = a.x; q.y = a.y; if (a.t) q.t = a.t; }
  function lights2(model, ck) {
    var L = model.lt2, shots = model.shots, rows = ck.rows; if (!L) return;
    var cnt = { g: 0, y: 0, r: 0 };
    rows.forEach(function (r) {
      var q = shots[r.i]; if (!q || q.ed || q.okd || r._ed) return;
      var f = ltSnap(q), k = ltKey(q), sg = q.sighter ? 1 : 0, h = ltFind(L.H, k, f, sg), p = L.P ? ltFind(L.P, k, f, sg) : null, st, why, use = null;
      if (ltBlank(f) || r.missing && ltInc(f)) { st = 'bad'; why = 'lt:R1'; }
      else if (ltInc(f) || q.decCalc) { st = 'bad'; why = 'lt:R2'; } // 分數是座標推的（decCalc）＝單上分數沒讀到 → 算沒讀到
      else if (!L.pp) { st = 'near'; why = 'lt:Y0'; }
      else if (ltBlank(h) || ltBlank(p)) { var src = !ltBlank(h) ? h : p; if (src && !src.dup && !src.sf && ltFit(src, model.targetId) && ltSame({ d: f.d, in: f.in, t: '', x: f.x, y: f.y }, { d: src.d, in: src.in, t: '', x: src.x, y: src.y })) { st = 'ok'; why = 'lt:Gb'; } else { st = 'near'; why = 'lt:Y1'; } } // V-b：最終值要等於那個引擎讀到的值（不拿它去改值，避免錯位蓋到別發）
      else if (!ltSame(h, p)) {
        var tOnly = h.t !== p.t, h2 = { d: h.d, in: h.in, t: '', x: h.x, y: h.y }, p2 = { d: p.d, in: p.in, t: '', x: p.x, y: p.y };
        if (ltSame(h2, p2)) {
          if (h.dup || p.dup) { st = 'near'; why = 'lt:Ydup'; }
          else if (h.sf || p.sf) { st = 'near'; why = 'lt:Ysign'; }
          else if (!ltFit(h, model.targetId)) { st = 'near'; why = 'lt:Yfit'; }
          else { st = ltSame(f, { d: h.d, in: h.in, t: f.t, x: h.x, y: h.y }) ? 'ok' : 'near'; why = st === 'ok' ? 'lt:Ga' : 'lt:Y3'; }
        } else if (ltOnlyDec(h2, p2)) {
          if (model.intSheet && p.d != null && Math.abs(p.d - Math.round(p.d)) > 1e-9) { st = 'near'; why = 'lt:Yint'; }
          else if (ltInc(p) || h.dup || p.dup || h.sf || p.sf || !ltFit(p, model.targetId)) { st = 'near'; why = 'lt:Y2'; }
          else { st = 'ok'; why = 'lt:Gc'; use = { d: p.d, in: p.in, t: f.t || p.t, x: p.x, y: p.y }; }
        } else { st = 'near'; why = 'lt:Y2'; }
        if (tOnly && st === 'ok') { r.tMark = (Array.isArray(r.tMark) ? r.tMark : []).filter(function (c) { return c !== 'ppT'; }).concat(['ppT']); } // V-a：時間不同只打時鐘記號
      } else if (h.dup || p.dup) { st = 'near'; why = 'lt:Ydup'; }
      else if (h.sf || p.sf) { st = 'near'; why = 'lt:Ysign'; }
      else if (!ltFit(h, model.targetId)) { st = 'near'; why = 'lt:Yfit'; }
      else if (!ltSame(f, h)) { st = 'near'; why = 'lt:Y3'; }
      else { st = 'ok'; why = 'lt:G'; }
      if (use && !ltInc(use)) ltSet(q, use);
      r.status = st; r.orange = false; r.lt = why; r.why = st === 'ok' ? [] : (r.why || []).filter(function (w) { return w !== why; }).concat([why]); if (st === 'ok') { r.cons = null; r.soft = 0; }
    });
    // S1／S2：只會把綠改黃；小計／總分不再算擋存檔
    (ck.series || []).forEach(function (s) { if (s.status === 'bad') { if (s.printed) (s.rows || []).forEach(function (i) { var r = rows.filter(function (x) { return x.i === i; })[0]; if (r && r.status === 'ok' && !r._ed && !(shots[r.i] || {}).okd) { r.status = 'near'; r.why = ['lt:S1']; } }); s.soft = 1; s.ltBad = 1; } }); // 狀態留 bad＋soft＝畫面顯示黃色警告（跟 v3.4.7 一樣），不擋存檔
    if (ck.total && ck.total.status === 'bad') { rows.forEach(function (r) { if (r.status === 'ok' && !r._ed && !(shots[r.i] || {}).okd) { r.status = 'near'; r.why = ['lt:S2']; } }); ck.total.soft = 1; ck.total.ltBad = 1; }
    rows.forEach(function (r) { cnt[r.status === 'ok' ? 'g' : r.status === 'near' ? 'y' : 'r']++; }); model.lt2.cnt = cnt;
  }
  function check(model, opt) {
    var rdT = now(); rdSnap('preCheck', model);
    var rdR = checkBody(model, opt);
    try { shotCountCheck(model); } catch (e) { model.shotCountErr = String(e && e.message || e).slice(0, 80); }
    rdSpan('sync:' + (rdL().cur.syncTag || 'check'), rdT, now());
    return rdR;
  }
  function checkBody(model, opt) { stampInt(model); arrowFix(model); xyPick(model); tFix(model); decFill(model); xyRepair(model); decFill(model); hours(model); var ck = X().check(model); return rules(model, ck, opt); }
  // 紅燈（要改完才能存）：紅燈的列、對不上的小計／總分
  function blocking(ck) { return ck ? ck.bad : 0; }
  // v3.6.0：原本叫 needFallback（決定要不要叫老眼）；老眼拿掉後只用來決定要不要走 x0 重讀
  function needReread(model, ck) { return ck.rows.some(function (r) { return r.status === 'bad' || r.missing || (r.soft && ((r.miss || []).indexOf('xy') >= 0 || (r.miss || []).indexOf('dec') >= 0)); }); }
  /* v3.1.4 混合引擎（White 2026-11-27 21:09「hotfix it」）：PaddleOCR（sius-pp.js，整行讀）當第二雙眼睛。
   *   逐發比對原引擎跟 Paddle 的分數（含內十）、X、Y：一致＝不動（原本的規則照舊決定燈號）；不一致＝這發黃燈（原因 ocrDiff:d／x／y），
   *   畫面顯示「用哪個值」：分數＝座標重算的組合優先（對得上的才採用）→ 箭頭方向對得上 → Paddle 的值（整行讀，比較不會整列抄到別列）。
   *   Paddle 常漏 Y（也會漏 X）的負號：原引擎是負、Paddle 是正 → 多一個「Paddle 數字＋原引擎負號」的選項。
   *   Paddle 沒讀到這一發（或某一欄）＝沒有證據，照原引擎；原引擎沒讀到的欄位 → 用 Paddle 補（黃燈）。使用者改過的發不動。 */
  var PPF = ['d', 'x', 'y'], PPSELF = 1;
  function ti(v) { return v < 0 ? Math.ceil(v) : Math.floor(v); } // ES5（沒有 Math.trunc）
  function ppKey(q) { return q.pn != null ? q.pn : q.n; }
  function near1(a, b) { var s1 = Math.abs(a).toFixed(2), s2 = Math.abs(b).toFixed(2); if (s1 === s2) return true; if (s1.length !== s2.length) return false; var d = 0; for (var i = 0; i < s1.length; i++) if (s1[i] !== s2[i]) d++; return d <= 1; }
  // v3.2.0：Paddle（另一套辨識）讀到的值跟最後用的值一樣、分數座標也對得上 → 原引擎兩張照片之間的不一致（conflict／備選讀法）算解決了
  function ppConfirm(q, o, P, T, E, fo) {
    if (!P || q.dec == null || q.x == null || q.y == null) return;
    // Carbon 審查：只有「原引擎本來就讀到、而且跟 Paddle 一樣」的欄位才算互相印證（Paddle 補進來／改過的值不能自己印證自己）；Paddle 自己幾張照片之間也不一致的欄位不算
    var selfC = function (k) { return !!(fo && (((fo.conflict || []).indexOf(k) >= 0) || (fo.alt && fo.alt[k] && fo.alt[k].length > 1))); };
    var eqE = function (k) { var ek = k === 'dec' ? 'd' : k; if (!E || E[ek] == null) return false; return k === 'dec' ? Math.round(E.d * 10) === Math.round(q.dec * 10) : Math.abs(E[k] - q[k]) < 0.005; };
    if (T && !fits(T, q, q.x, q.y, true)) return; // 分數跟座標對不上就不算解決（審查建議）
    var ok = { dec: P.d != null && Math.round(P.d * 10) === Math.round(q.dec * 10) && (q.dec < 10 || !!P.inner === !!q.inner), x: P.x != null && Math.abs(P.x - q.x) < 0.005, y: P.y != null && Math.abs(P.y - q.y) < 0.005 };
    var hit = 0; o.ppOk = {}; ['dec', 'x', 'y'].forEach(function (k) {
      if (!ok[k] || !eqE(k) || (selfC(k) && PPSELF)) return; o.ppOk[k] = 1;
      if ((o.conflict || []).indexOf(k) >= 0) { o.conflict = o.conflict.filter(function (c) { return c !== k; }); hit = 1; }
      if (o.alt && o.alt[k] && o.alt[k].length > 1) { o.alt[k] = [q[k]]; hit = 1; }
      var wk = k === 'dec' ? 'd' : k; if (o.w && (o.w[wk] || 0) < 2) { o.w[wk] = 2; hit = 1; }
    });
    if (hit) o.ppConf = 1;
  }
  function hybrid(model, ppPasses) {
    if (!ppPasses || !ppPasses.length || !model || !model.shots) return null;
    var pm; try { pm = X().merge(ppPasses, { targetId: model.targetId }); } catch (e) { return null; }
    var C = C0(), T = C.TARGETS[model.targetId] || C.TARGETS.ar10, A = AR(), sec = X().secOf, used = {}, st = { n: 0, same: 0, diff: 0, miss: 0, fill: 0 };
    stampInt(model);
    var only = null; ppPasses.forEach(function (p) { if (p.ppOnlyT) { only = only || {}; p.ppOnlyT.forEach(function (t) { only[t] = 1; }); } }); // rd/sius-row-wr：單行確認只比那幾發（其他行是快路線原文、不算第二雙眼睛）
    var skipQ = function (q) { return only && !(q.t && only[q.t]); };
    var multi = model.shots.some(function (q) { return q.blk; }) || pm.shots.some(function (f) { return f.blk; }), byT = {};
    model.shots.forEach(function (q) { if (q.t) (byT[q.t] = byT[q.t] || []).push(q); });
    // 第一輪：配對（試射／正式＋印的發號；序號重編時時間要接近）
    var match = [], orphan = []; // ES5：用 shots 的索引記配到哪一列（不用 Map）
    var idxOf = function (q) { return model.shots.indexOf(q); };
    model.shots.forEach(function (q) {
      if (q.n == null || q.ed || (q.ocr && q.ocr.ppDone) || skipQ(q)) return;
      var best = -1, bd = 1e9;
      pm.shots.forEach(function (f, j) {
        if (used[j] || (!model.practice && !!f.sighter !== !!q.sighter) || ppKey(f) !== ppKey(q) || (f.dec == null && f.x == null && f.y == null)) return; // Paddle 整行沒讀到的空列不算
        var a = sec(q.t), b = sec(f.t), d = a == null || b == null ? 0 : Math.min(Math.abs(a - b), 3600 - Math.abs(a - b));
        if (multi && a != null && b != null && d > 90) return;
        if (multi && (a == null || b == null) && (f.blk || 0) !== (q.blk || 0)) return;
        if (d < bd) { bd = d; best = j; }
      });
      if (best < 0) return;
      var f = pm.shots[best];
      // Paddle 這一列其實是原引擎另一發的那一行（時間一模一樣、X 或 Y 也一樣）→ 對錯列了：不拿來比這一發，留給真正那一發
      var own = f.t && byT[f.t] ? byT[f.t].filter(function (q2) { return q2 !== q && ((q2.x != null && f.x != null && Math.abs(Math.abs(q2.x) - Math.abs(f.x)) < 0.005) || (q2.y != null && f.y != null && Math.abs(Math.abs(q2.y) - Math.abs(f.y)) < 0.005)); }) : [];
      var own1 = own.filter(function (q2) { return model.practice || !!q2.sighter === !!f.sighter; });
      if (own.length && f.t !== q.t) { if (own1.length === 1) orphan.push({ q: own1[0], j: best }); (q.ocr = q.ocr || {}).ppMis = 1; return; }
      used[best] = 1; match[idxOf(q)] = f;
    });
    orphan.forEach(function (z) { if (!match[idxOf(z.q)] && !used[z.j] && !z.q.ed) { used[z.j] = 1; match[idxOf(z.q)] = pm.shots[z.j]; } });
    // rd/left-index：槳尾段只讀到「發序＋X/Y」的行（沒時間，merge 不收）→ 用發序欄當鍵，補給鷹眼同一發號、還沒配到、而且缺 X 或 Y 的正式發（分數、時間照鷹眼；X/Y 要過分數＝座標檢查才會被選）
    if (RULES.ppTailXY !== 0) { var txy = {}, dupT = {}; ppPasses.forEach(function (p) { (p.tailXY || []).forEach(function (z) { if (txy[z[0]] && (txy[z[0]].x !== z[1] || txy[z[0]].y !== z[2])) dupT[z[0]] = 1; txy[z[0]] = { n: z[0], x: z[1], y: z[2], dec: null, t: null, sighter: false }; }); });
      model.shots.forEach(function (q, i) { var z = txy[q.n]; if (!z || dupT[q.n] || match[i] || q.sighter || q.ed || (q.x != null && q.y != null)) return;
        if (model.shots.some(function (q2) { return q2 !== q && q2.n === q.n && !q2.sighter; })) return; match[i] = z; }); }
    // rd/sius-100 ppShift：先記下原引擎（還沒被 Paddle 改過）每一發的 X、Y，給「抄到隔壁格」檢查用
    var E0 = model.shots.map(function (q) { return { x: q.x != null && isFinite(q.x) ? q.x : null, y: q.y != null && isFinite(q.y) ? q.y : null, s: !!q.sighter }; });
    var Pm = model.shots.map(function (q, i) { var f = match[i]; return f ? { x: f.x != null && isFinite(f.x) ? f.x : null, y: f.y != null && isFinite(f.y) ? f.y : null } : null; });
    // 某一邊這一發的某個座標值＝另一邊（或自己）隔壁發的 X／Y、或這一發另一軸的值，而且跟對方這一發不一樣 → 那一邊這一發多半是一行裡少讀／多讀一格、數字往旁邊挪了（cell shift）
    var nbVals = function (arr, i, self) { var out = []; [i - 1, i + 1].forEach(function (j) { var z = arr[j]; if (!z || j < 0 || j >= arr.length || (E0[j] && E0[j].s) !== (E0[i] && E0[i].s)) return; if (z.x != null) out.push(z.x); if (z.y != null) out.push(z.y); }); return out; };
    var shifted = function (mine, i, otherArr, other) { if (!mine) return false; return ['x', 'y'].some(function (k) { var v = mine[k]; if (v == null || Math.abs(v) < 0.3) return false; if (other && other[k] != null && Math.abs(other[k] - v) < 0.005) return false;
      var cand = nbVals(otherArr, i).concat(nbVals(otherArr === E0 ? Pm : E0, i)); var ok2 = k === 'x' ? 'y' : 'x', oa = other && other[ok2] != null ? other[ok2] : null;
      // 這一發另一軸：比絕對值（漏負號後 7.87 跟 −7.87 也是抄到隔壁格；bN8 #14）
      return cand.some(function (c) { return Math.abs(c - v) < 0.005; }) || (oa != null && Math.abs(Math.abs(oa) - Math.abs(v)) < 0.005); }); };
    // 第二輪：逐發比對
    model.shots.forEach(function (q) {
      if (q.n == null || skipQ(q)) return; var o = q.ocr = q.ocr || {}; if (o.ppDone) return; o.ppDone = 1; st.n++;
      var f = match[idxOf(q)];
      if (!f) { o.pp = null; st.miss++; return; }
      var P = { d: f.dec != null && isFinite(f.dec) ? f.dec : null, inner: !!f.inner, x: f.x != null && isFinite(f.x) ? f.x : null, y: f.y != null && isFinite(f.y) ? f.y : null, t: f.t || null };
      var E = { d: q.dec != null && isFinite(q.dec) ? q.dec : null, inner: !!q.inner, x: q.x != null && isFinite(q.x) ? q.x : null, y: q.y != null && isFinite(q.y) ? q.y : null, t: q.t || null };
      o.pp = P; if (q.ed) return;
      // Paddle 幾張照片（或同一張幾種讀法）讀到的所有值（f.ocr.alt）裡只要有一個跟原引擎一樣 → 算一樣（兩套各自讀到同一個值＝互相印證；不讓 Paddle 某一張讀歪、或多出來的假行把對的值改掉）
      var pa = f.ocr && f.ocr.alt || {}, inAlt = function (k, v) { var l = pa[k === 'd' ? 'dec' : k]; return !!(l && l.some(function (z) { return z != null && Math.abs(z - v) < 0.005; })); };
      // v3.2.0（White 2026-11-28）：任何一欄不一樣都算不一致（以前 Paddle 其他讀法裡有原引擎的值就算一樣 → rv1127_230254 正式 #9、#10 假綠燈）
      var same = function (k) { if (k === 'd') return E.d != null && P.d != null && Math.round(E.d * 10) === Math.round(P.d * 10) && (E.d < 10 || E.inner === P.inner); return E[k] != null && P[k] != null && Math.abs(E[k] - P[k]) < 0.005; };
      var diff = PPF.filter(function (k) { return P[k] != null && !same(k); });
      if (!diff.length) { st.same++; if (P.d != null && P.x != null && P.y != null) o.ppSame = 1; else o.ppPart = 1; ppConfirm(q, o, P, T, E, f.ocr); return; } // Paddle 只讀到一部分＝不算「兩套一樣」，燈號照原引擎自己的核對
      // 每個不一樣的欄位列出選項，挑分數＝座標重算的組合
      var opts = {}; PPF.forEach(function (k) {
        if (diff.indexOf(k) < 0) { opts[k] = [{ v: E[k] != null ? E[k] : P[k], inner: E[k] != null ? E.inner : P.inner, src: E[k] != null ? 'e' : 'p' }]; return; }
        var l = []; if (E[k] != null) l.push({ v: E[k], inner: E.inner, src: 'e' }); l.push({ v: P[k], inner: P.inner, src: 'p' });
        // 正負號：兩邊數字差不多（最多差一個字）、只有一邊看到負號 → 「看到的負號」比「沒看到」可靠（兩套都會漏負號），數字用 Paddle 的
        if (k !== 'd' && E[k] != null && (E[k] < 0) !== (P[k] < 0) && near1(E[k], P[k])) { l = l.filter(function (z) { return Math.abs(z.v + Math.abs(P[k])) > 0.005; }); l.push({ v: -Math.abs(P[k]), src: 'pn' }); }
        opts[k] = l;
      });
      var ad = A && A.sure(o.arw) ? o.arw.dir : null, top = null, ii = idxOf(q);
      var shP = RULES.ppShift ? shifted(Pm[ii], ii, E0, E0[ii]) : false, shE = RULES.ppShift ? shifted(E0[ii], ii, Pm, Pm[ii]) : false;
      if (shP || shE) o.ppShift = shP && shE ? 'both' : shP ? 'p' : 'e';
      opts.d.forEach(function (od) { opts.x.forEach(function (ox) { opts.y.forEach(function (oy) {
        var qq = { dec: od.v, inner: od.inner, decInt: q.decInt }, ok = od.v != null && ox.v != null && oy.v != null && fits(T, qq, ox.v, oy.v, true);
        var arr = ad && ox.v != null && oy.v != null && A.compat(ox.v, oy.v, ad) ? 1 : 0, np = [od, ox, oy].filter(function (z) { return z.src !== 'e'; }).length, sg = [ox, oy].filter(function (z) { return z.src === 'pn'; }).length;
        var ea = [['d', od], ['x', ox], ['y', oy]].filter(function (z) { return z[1].src === 'e' && z[1].v != null && inAlt(z[0], z[1].v); }).length; // v3.2.0：原引擎的值也出現在 Paddle 的其他讀法裡＝兩套互相印證，挑值時優先（燈號仍算不一致）
        var sc = (ok ? 100 : 0) + arr * 10 + sg * 3 + np * 2 + ea * 5;
        // rd/sius-100 ppShift：哪一邊抄到隔壁格就不用那一邊的值；兩邊互相像隔壁（整行錯開一列）→ 用原引擎的（原引擎整行一起讀、每段先拉直；Paddle 是一格一格的框再依高度排成行，斜的照片容易排到隔壁行）
        if (shP) sc -= np * 40; else if (shE) sc += np * 40;
        if (!top || sc > top.sc) top = { sc: sc, d: od, x: ox, y: oy, ok: ok };
      }); }); });
      if (!top) return;
      st.diff++; o.ppDiff = diff.slice(); o.ppAlt = { e: E, p: P, ok: top.ok };
      if (E.d == null || E.x == null || E.y == null) st.fill++;
      var whole = top.d.src !== 'e' && top.x.src !== 'e' && top.y.src !== 'e';
      q.dec = top.d.v; if (top.d.src !== 'e') { q.inner = !!top.d.inner; q.decCalc = 0; q.decSub = 0; if (q.ocr) q.ocr.missing = false; }
      q.x = top.x.v; q.y = top.y.v;
      if (P.t && (!E.t || whole) && P.t !== E.t) { o.ppT = { from: E.t || null }; q.t = P.t; }
      if (top.x.src !== 'e' || top.y.src !== 'e') { o.xyPick = 1; o.rpXY = 1; o.conflict = (o.conflict || []).filter(function (c) { return c !== 'x' && c !== 'y'; }); o.alt = null; } // 已經用 Paddle 決定過 X/Y，原引擎不再拿備選讀法改回去
      if (top.d.src !== 'e') o.conflict = (o.conflict || []).filter(function (c) { return c !== 'dec'; });
      if (whole) o.conflict = (o.conflict || []).filter(function (c) { return c !== 't'; });
      // v3.2.0：哪些不一樣可以不亮黃（見 rules 的 ppGreen）
      var gr = [], fk = [], allG = top.ok && diff.every(function (k) {
        var ch = top[k], ev = E[k], pv = P[k];
        if (ev == null && ch.src === 'p' && q.x != null && q.y != null && ringMargin(T, q.x, q.y, q.dec, q.decInt)) { if (gr.indexOf('ppFill') < 0) gr.push('ppFill'); fk.push(k); return true; }
        if (k !== 'd' && ev != null && pv != null && ch.src === 'p' && (ev < 0) === (pv < 0) && ti(ev) === ti(pv) && !solidF(o, k, ev) && ringMargin(T, q.x, q.y, q.dec, q.decInt)) { if (gr.indexOf('ppDec') < 0) gr.push('ppDec'); return true; }
        // ppD：兩套 X、Y 完全一樣（或原引擎沒讀到 X、Y、用 Paddle 補的而且落點離環線 ≥0.25 mm，不是壓線），原引擎分數＝座標算的、Paddle 分數對不上座標 → 用原引擎的分數不亮黃（審查建議收緊）
        if (k === 'd' && ch.src === 'e' && ((diff.indexOf('x') < 0 && diff.indexOf('y') < 0 && E.x != null && E.y != null) || (E.x == null && E.y == null)) && pv != null && q.x != null && q.y != null && ringMargin(T, q.x, q.y, q.dec, q.decInt) && q.y != null && !fits(T, { dec: pv, inner: P.inner, decInt: q.decInt }, q.x, q.y, true)) { if (gr.indexOf('ppD') < 0) gr.push('ppD'); return true; }
        return false;
      });
      o.ppGreen = allG ? gr : null; o.ppFillK = allG ? fk : null;
      ppConfirm(q, o, P, T, E, f.ocr);
    });
    // 時間再對一次：Paddle 某一行的 X/Y 跟這一發最後的 X/Y 兩個都一模一樣 → 那一行的時間就是這一發的（合併時時間可能被隔壁行拉走）。
    // 所有這樣的行時間都一樣、跟前後發接得上、也不是別發的時間，才換成 Paddle 的，並打時間記號 ppT（時間只打記號、不影響燈號）
    var tl = []; ppPasses.forEach(function (p) { (p.ppLines || p.lines || []).forEach(function (l) { var m = /(\d{2}:[0-5]\d\.\d{2})\D{0,4}?(-?\d{1,2}\.\d{2})\s*\/\s*(-?\d{1,2}\.\d{2})/.exec(String(l)); if (m) tl.push({ t: m[1], x: Math.abs(+m[2]), y: Math.abs(+m[3]) }); }); });
    var allT = {}; model.shots.forEach(function (q) { if (q.t) allT[q.t] = (allT[q.t] || 0) + 1; });
    model.shots.forEach(function (q, i) {
      var o = q.ocr; if (!o || !o.pp || q.ed || q.x == null || q.y == null) return;
      var ts = {}; tl.forEach(function (z) { if (Math.abs(z.x - Math.abs(q.x)) < 0.005 && Math.abs(z.y - Math.abs(q.y)) < 0.005) ts[z.t] = 1; });
      var k = Object.keys(ts); if (k.length !== 1 || k[0] === q.t || allT[k[0]]) return;
      var s0 = sec(k[0]), prv = null, nxt = null, j;
      for (j = i - 1; j >= 0; j--) { var a = model.shots[j]; if (!!a.sighter !== !!q.sighter) break; if (a.t && sec(a.t) != null) { prv = sec(a.t); break; } }
      for (j = i + 1; j < model.shots.length; j++) { var b = model.shots[j]; if (!!b.sighter !== !!q.sighter) break; if (b.t && sec(b.t) != null) { nxt = sec(b.t); break; } }
      if (s0 == null || (prv != null && s0 < prv) || (nxt != null && s0 > nxt)) return;
      if (q.t) allT[q.t]--; allT[k[0]] = 1; o.ppT = o.ppT || { from: q.t || null }; q.t = k[0];
      o.conflict = (o.conflict || []).filter(function (c) { return c !== 't'; });
    });
    model.pp = st; return st;
  }
  // 讀法 → 模型：M6b 合併；有備援讀法就補紅列
  /* rd/sius-100 ringFix：分數只有 Paddle 讀到（原引擎這發沒讀到分數）、X／Y 都有，X／Y 算出來的分數離環線夠遠（±0.25 mm 不變）卻跟讀到的不一樣
   * → 分數改成 X／Y 算的（Paddle 常把 9 讀成 2 之類），但一定黃燈（ringFix）請核對，不會因此變綠。 */
  function ringFix(model) {
    var C = C0(); if (!C || !C.TARGETS) return; var T = C.TARGETS[model.targetId] || C.TARGETS.ar10;
    model.shots.forEach(function (q) {
      var o = q.ocr; if (!o || q.ed || q.dec == null || q.x == null || q.y == null || !o.pp || !o.ppAlt || !o.ppAlt.e || o.ppAlt.e.d != null || o.pp.d !== q.dec) return;
      var sc = C.scoreShot(T, q.x, q.y), v = q.decInt ? sc.ring : sc.dec; if (v == null || Math.round(v * 10) === Math.round(q.dec * 10)) return;
      if (!ringMargin(T, q.x, q.y, v, q.decInt)) return;
      o.ringFix = { from: q.dec }; q.dec = v; q.inner = !!sc.inner;
    });
  }
  /* rd/sius-v346 X0_PERROW：x0 模型 m（基準）與快路線模型 mf 逐列挑。
   *   1) 時間段：同一段內，兩邊時間一致的列當錨；兩錨之間的「時間不一致段」列舉每一列選快／選 x0 的組合，
   *      算相鄰時間「嚴格遞增且 ≥5 秒」的個數（違反 −1）。最佳組合唯一決定某一列 → 用那一邊：
   *      快路線那列的完整度 ≥ x0 → 整列換快路線；否則只換時間（不把 x0 有的欄位弄丟）。
   *   2) 缺欄補：x0 缺 X 或 Y、快路線有 → 補快路線的（分數、時間不補）。
   *   時間只在引擎內部挑列，不因此加燈。 */
  /* rd/sius-v346b：掉發保護。mf＝快路線合併結果。mf 有、m 沒有的發（同段同發序）→ 照發序插回 m，燈號一定紅（rowsBack）。
   * rd/sius-v346d（寧可空著不填錯）：以前只檢查「跟前後發比時間倒退」，而且不通過就整發不補（那發憑空消失）。現在：
   *   快路線那一發要「完整＋自洽＋不撞別發」才抄：分數、時間、X、Y 都有；分數／內十＝座標重算（fits）；時間跟同段前後最近有時間的發比嚴格遞增（不倒退、不相同）；
   *   時間、座標都不跟 m 裡任何一發（含另一段）相同。任何一項不過 → 不抄內容，只放一個空位（ocr.rowsBlank，分數、時間、X、Y、內十全空，build 結尾會再清一次），仍照發序擺回並紅燈。
   * 回傳補回的發 key 清單；m.rdRowsBackInfo[key]＝'copy' 或 'blank:原因'。 */
  function rdRestoreMissing(m, mf) {
    var secOf = X().secOf, back = [];
    if (!m || !m.shots || !mf || !mf.shots) return back;
    var keyOf = function (q) { return (q.sighter ? 'Q' : 'M') + (q.pn != null ? q.pn : q.n); };
    var tsec = function (q) { var v = q && q.t ? secOf(q.t) : null; return v == null || !isFinite(v) ? null : v; };
    var gap = function (a, b) { if (a == null || b == null) return null; var d = b - a; if (d < -3000) d += 3600; return d; };
    var fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
    var C = C0(), T = C && C.TARGETS ? (C.TARGETS[m.targetId] || C.TARGETS.ar10) : null;
    var pis = m.shots.some(function (q) { return q.decInt; }) || mf.shots.some(function (q) { return q.decInt; });
    var info = {};
    [1, 0].forEach(function (sg) {
      var F = (mf.shots || []).filter(function (q) { return (q.sighter ? 1 : 0) === sg && q.n != null; });
      F.sort(function (a, b) { return (a.pn != null ? a.pn : a.n) - (b.pn != null ? b.pn : b.n); });
      var have = {}; (m.shots || []).forEach(function (q) { if ((q.sighter ? 1 : 0) === sg) have[keyOf(q)] = 1; });
      F.forEach(function (f, fi) {
        var k = keyOf(f); if (have[k]) return;
        var cur = {}; (m.shots || []).forEach(function (q) { cur[keyOf(q)] = q; });
        // 前後最近的、目前結果也有的發（同一段）；插入位置用它們（有沒有時間都算），時間檢查用「有時間」的最近發
        var prev = null, next = null, prevT = null, nextT = null, j;
        for (j = fi - 1; j >= 0; j--) if (have[keyOf(F[j])]) { if (!prev) prev = F[j]; if (tsec(cur[keyOf(F[j])]) != null) { prevT = cur[keyOf(F[j])]; break; } }
        for (j = fi + 1; j < F.length; j++) if (have[keyOf(F[j])]) { if (!next) next = F[j]; if (tsec(cur[keyOf(F[j])]) != null) { nextT = cur[keyOf(F[j])]; break; } }
        var tf = tsec(f), why = [];
        if (!fin(f.dec)) why.push('noDec'); if (tf == null) why.push('noT'); if (!fin(f.x) || !fin(f.y)) why.push('noXY');
        if (!why.length) {
          if (T) { try { if (!fits(T, { dec: f.dec, inner: f.inner, decInt: pis || !!f.decInt }, f.x, f.y, true)) why.push('scoreXY'); } catch (e) { why.push('scoreXY'); } }
          if (prevT) { var g1 = gap(tsec(prevT), tf); if (g1 != null && g1 <= 0) why.push('timeBack'); }
          if (nextT) { var g2 = gap(tf, tsec(nextT)); if (g2 != null && g2 <= 0) why.push('timeBack'); }
          (m.shots || []).forEach(function (q) {
            if (q.ocr && q.ocr.rowsBlank) return;
            var tq = tsec(q); if (tq != null && Math.abs(tq - tf) < 0.005 && why.indexOf('dupT') < 0) why.push('dupT');
            if (fin(q.x) && fin(q.y) && Math.abs(q.x - f.x) < 0.005 && Math.abs(q.y - f.y) < 0.005 && why.indexOf('dupXY') < 0) why.push('dupXY');
          });
        }
        var c;
        if (!why.length) {
          c = {}; for (var kk in f) c[kk] = f[kk];
          c.ocr = {}; if (f.ocr) { for (var k2 in f.ocr) c.ocr[k2] = f.ocr[k2]; }
          c.ocr.rowsBack = 1; info[k] = 'copy';
        } else {
          c = { n: f.n, pn: f.pn, sighter: !!f.sighter, dec: null, inner: false, t: '', x: null, y: null, ocr: { reads: 0, missing: true, conflict: [], rowsBack: 1, rowsBlank: 1, rowsWhy: why.slice() } };
          if (f.blk != null) c.blk = f.blk; if (f.pn == null) delete c.pn;
          info[k] = 'blank:' + why.join('+');
        }
        // 插入位置：放在 next 之前；沒有 next 就放在 prev 之後；都沒有就放最後
        var idx = m.shots.length;
        if (next) { for (j = 0; j < m.shots.length; j++) if (keyOf(m.shots[j]) === keyOf(next) && (m.shots[j].sighter ? 1 : 0) === sg) { idx = j; break; } }
        else if (prev) { for (j = 0; j < m.shots.length; j++) if (keyOf(m.shots[j]) === keyOf(prev) && (m.shots[j].sighter ? 1 : 0) === sg) { idx = j + 1; break; } }
        m.shots.splice(idx, 0, c); have[k] = 1; back.push(k);
      });
    });
    if (back.length) m.rdRowsBackInfo = info;
    return back;
  }
  /* rd/sius-v346c 缺發建議值（只在 X0_ROWS_ONLY 開時）：掉發保護補回來的那一發（ocr.rowsBack，燈號維持紅），用同組「整數小計」（如 97-5：97＝10 發整數環合計、5＝內十發數）反推建議值：
   * 建議分數＝小計分數－同組其他 9 發分數；建議內十＝小計內十數－其他 9 發內十數。只放在那一發 ocr.subSuggest＝{dec, inner}（列物件 r.subSuggest 同值），不改燈號、不改任何分數／座標。
   * 不給：小計沒讀到、是推算的、不是整數小計；同組不滿 10 發；補回不只一發；其他 9 發不是全綠（只因這組小計對不上而黃〔subBad〕、或只因這組有空位而黃〔grpHole；空位就是補回的那一發，空位的 rowsBlank 掉發保護留空時整組會因此黃〕的算綠，因為補回那發的分數若錯，小計一定對不上，整組會被拖黃）或分數不是整數；推出分數不在 0～10；內十數差不是 0／1；內十但分數不是 10。 */
  function subSuggest(model, ck) {
    var shots = model.shots, rows = ck.rows;
    rows.forEach(function (r) { var o = shots[r.i].ocr; if (o && o.subSuggest) { delete o.subSuggest; delete r.subSuggest; } });
    (ck.series || []).forEach(function (sr) {
      var pr = sr.printed, rs = sr.rows.map(function (ix) { return rows.filter(function (x) { return x.i === ix; })[0]; });
      if (!pr || pr.inferred || sr.rows.length !== 10 || rs.some(function (r) { return !r; })) return;
      if (!(pr.int || (model.intSheet && typeof pr.dec === 'number' && Math.abs(pr.dec - Math.round(pr.dec)) < 1e-9))) return; // rd/sius-v346d：讀小計時的 int 旗標在對齊投票後就丟了（只剩 dec／inner），所以改成「讀到 int」或「整張整數單且小計是整數」
      var rb = rs.filter(function (r) { return shots[r.i].ocr && shots[r.i].ocr.rowsBack; }); if (rb.length !== 1) return;
      var rest = rs.filter(function (r) { return r !== rb[0]; });
      if (rest.some(function (r) { var d = shots[r.i].dec; return !(r.status === 'ok' || (r.status === 'near' && (r.why || []).length && (r.why || []).every(function (c) { return c === 'subBad' || c === 'grpHole'; }))) || typeof d !== 'number' || d !== Math.round(d); })) return;
      var v = pr.dec - rest.reduce(function (a, r) { return a + shots[r.i].dec; }, 0), vi = pr.inner - rest.filter(function (r) { return shots[r.i].inner; }).length;
      if (v < 0 || v > 10 || (vi !== 0 && vi !== 1) || (vi === 1 && v !== 10)) return;
      rb[0].subSuggest = shots[rb[0].i].ocr.subSuggest = { dec: v, inner: vi === 1 };
    });
  }
  function x0PerRow(m, mf) {
    var secOf = X().secOf, fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
    var tsec = function (q) { var v = q && q.t ? secOf(q.t) : null; return v == null ? null : v; };
    var gap = function (a, b) { if (a == null || b == null) return null; var d = b - a; if (d < -3000) d += 3600; return d; };
    var keyOf = function (q) { return (q.sighter ? 'Q' : 'M') + (q.pn != null ? q.pn : q.n); };
    var comp = function (q) { if (!q) return 0; return (fin(q.dec) ? 1 : 0) + (fin(q.x) ? 1 : 0) + (fin(q.y) ? 1 : 0) + (q.t ? 1 : 0); };
    var FX = {}; (mf.shots || []).forEach(function (q) { FX[keyOf(q)] = q; });
    var log = [];
    [1, 0].forEach(function (sg) {
      var ks = [], seen = {};
      (m.shots || []).concat(mf.shots || []).forEach(function (q) { if ((q.sighter ? 1 : 0) !== sg || q.n == null) return; var k = keyOf(q); if (!seen[k]) { seen[k] = 1; ks.push(k); } });
      var num = function (k) { return +k.slice(1); };
      ks.sort(function (a, b) { return num(a) - num(b); });
      var XM = {}; (m.shots || []).forEach(function (q) { XM[keyOf(q)] = q; });
      var TF = ks.map(function (k) { return tsec(FX[k]); }), TX = ks.map(function (k) { return tsec(XM[k]); });
      var agree = []; ks.forEach(function (k, i) { if (TF[i] != null && TX[i] != null && Math.abs(TF[i] - TX[i]) < 0.005) agree.push(i); });
      var choice = ks.map(function () { return null; });
      for (var a = 0; a <= agree.length; a++) {
        var lo = a > 0 ? agree[a - 1] : -1, hi = a < agree.length ? agree[a] : ks.length;
        var seg = []; for (var i = lo + 1; i < hi; i++) seg.push(i);
        if (!seg.length) continue;
        var anyDiff = seg.some(function (i) { return !(TF[i] != null && TX[i] != null && Math.abs(TF[i] - TX[i]) < 0.005) && (TF[i] != null || TX[i] != null); });
        if (!anyDiff || seg.length > 12) continue;
        var best = null, tops = [], total = 1 << seg.length;
        for (var mask = 0; mask < total; mask++) {
          var seq = []; if (lo >= 0) seq.push(TF[lo]);
          for (var j = 0; j < seg.length; j++) seq.push((mask >> j) & 1 ? TF[seg[j]] : TX[seg[j]]);
          if (hi < ks.length) seq.push(TF[hi]);
          var v = 0;
          for (var p = 0; p < seq.length - 1; p++) { var g = gap(seq[p], seq[p + 1]); if (g == null) continue; v += g >= 5 ? 1 : -1; }
          if (best == null || v > best) { best = v; tops = [mask]; } else if (v === best) tops.push(mask);
        }
        for (var j2 = 0; j2 < seg.length; j2++) {
          var vals = {}; tops.forEach(function (mk) { vals[(mk >> j2) & 1 ? 'F' : 'X'] = 1; });
          var vk = Object.keys(vals);
          if (vk.length === 1 && !((TF[seg[j2]] != null && TX[seg[j2]] != null && Math.abs(TF[seg[j2]] - TX[seg[j2]]) < 0.005))) choice[seg[j2]] = vk[0];
        }
      }
      ks.forEach(function (k, i) {
        var q = XM[k], f = FX[k]; if (!q || !f) return;
        var why = [];
        if (choice[i] === 'F') {
          if (comp(f) >= comp(q)) {
            ['dec', 'inner', 't', 'x', 'y'].forEach(function (fld) { q[fld] = f[fld]; });
            q.ocr = q.ocr || {}; if (f.ocr) { q.ocr.arw = f.ocr.arw || q.ocr.arw; }
            why.push('timeSeg:整列F');
          } else if (f.t && f.t !== q.t) { q.t = f.t; why.push('timeSeg:只換時間F'); }
        }
        // 缺欄補：離線模擬會弄壞 LIAO 正式 27、60（Paddle 後來補對的），先不做，等改版的逐發 CSV 模擬結果再決定。
        if (why.length) { q.ocr = q.ocr || {}; q.ocr.x0Pick = why.join(','); log.push({ k: k, why: why.join(',') }); }
      });
    });
    try { rdL().cur.x0PerRow = log; } catch (e) {}
    m.x0PerRow = log;
  }
  /* rd/sius-v346 SUB_PICK：兩套讀法（原引擎 E／Paddle P）分數不一致時，用單上讀到的小計二選一。
   *   條件：正式賽某一組；小計是單上讀到的（不是推算 inferred、不是備援補上 fromFb）；
   *        組內兩套讀法分數不一致的發「剛好 1 發」；把這一發換成 E 或 P 的分數後，剛好只有一個候選讓這組加總＝小計。
   *   → 採用那個候選的分數；若燈號是黃、而且黃燈原因只有 ocrDiff（其他原因不動）→ 綠，標 subPick。 */
  function subPickApply(model, ck) {
    var shots = model.shots, rows = ck.rows, log = [];
    var fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
    var tenths = function (v) { return Math.round(v * 10); };
    (ck.series || []).forEach(function (sr) {
      var pr = sr.printed; if (!pr || pr.inferred || pr.fromFb || sr.inferredUsed) return;
      var rs = (sr.rows || []).map(function (ix) { return rows.filter(function (x) { return x.i === ix; })[0]; }).filter(Boolean);
      if (rs.length !== 10) return;
      var dis = [];
      rs.forEach(function (r) {
        var q = shots[r.i], o = q && q.ocr, alt = o && o.ppAlt; if (!alt || !alt.e || !alt.p || q.ed || r._ed) return;
        if (!fin(alt.e.d) || !fin(alt.p.d)) return;
        if (tenths(alt.e.d) !== tenths(alt.p.d) || (alt.e.d >= 10 && !!alt.e.inner !== !!alt.p.inner)) dis.push(r);
      });
      if (dis.length !== 1) return;
      var r = dis[0], q = shots[r.i], alt = q.ocr.ppAlt;
      var sumOther = 0, miss = 0;
      rs.forEach(function (r2) { if (r2 === r) return; var q2 = shots[r2.i]; if (!fin(q2.dec)) miss = 1; else sumOther += tenths(q2.dec); });
      if (miss) return;
      var P = tenths(pr.dec);
      var okE = sumOther + tenths(alt.e.d) === P, okP = sumOther + tenths(alt.p.d) === P;
      if (okE === okP) return; // 兩個都吻合或都不吻合 → 照樣黃燈
      var pick = okE ? alt.e : alt.p;
      var w0 = (r.why || []).filter(function (c) { return !TIME_W.test(c); });
      var onlyOcr0 = w0.length > 0 && w0.every(function (c) { return /^ocrDiff:[dxy]*$/.test(c); });
      if (!(r.status === 'near' && !r.orange && onlyOcr0)) return; // 只有「黃燈且原因只有 ocrDiff」才二選一；其他黃燈原因照樣交給 White
      var before = { d: q.dec, in: q.inner ? 1 : 0 };
      q.dec = pick.d; q.inner = !!pick.inner;
      q.ocr.subPick = { src: okE ? 'e' : 'p', before: before, sub: pr.dec };
      var w = (r.why || []).filter(function (c) { return !TIME_W.test(c); });
      var onlyOcr = w.length > 0 && w.every(function (c) { return /^ocrDiff:[dxy]*$/.test(c); });
      if (r.status === 'near' && !r.orange && onlyOcr) { r.status = 'ok'; r.why = []; r.cons = (r.cons || []).concat(['subPick']); }
      log.push({ k: rdKey(q), src: okE ? 'e' : 'p', before: before, after: { d: q.dec, in: q.inner ? 1 : 0 }, green: r.status === 'ok' ? 1 : 0 });
    });
    try { rdL().cur.subPick = log; } catch (e) {}
  }
  function fillMissing(m, mf, x0b) {
    var fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
    var FX = {}; (mf.shots || []).forEach(function (q) { FX[rdKey(q)] = q; });
    var log = [];
    (m.shots || []).forEach(function (q) {
      var k = rdKey(q), f = FX[k], x = x0b[k]; if (!f || !x) return;
      var done = [];
      if (!fin(q.dec) && !fin(x.dec) && fin(f.dec)) { q.dec = f.dec; q.inner = !!f.inner; done.push('dec'); }
      if (!q.t && !x.t && f.t) { q.t = f.t; done.push('t'); }
      if (!fin(q.x) && !fin(x.x) && fin(f.x)) { q.x = f.x; done.push('x'); }
      if (!fin(q.y) && !fin(x.y) && fin(f.y)) { q.y = f.y; done.push('y'); }
      if (done.length) { q.ocr = q.ocr || {}; q.ocr.fillMissing = done.join('+'); log.push({ k: k, fields: done.join('+') }); }
    });
    try { rdL().cur.fillMissing = log; } catch (e) {}
    m.fillMissing = log;
  }
  /* rd/sius-v346 X0_ROWS_ONLY（v3.4.7 起預設開）：x0 不再全頁重讀，只重讀快路線有疑問的列（＋上下各一列緩衝）。
   * 疑問列：缺欄（dec/t/x/y）、時間順序不通（倒退或 <5 秒）、小計對不上那組的所有列、這一發幾種讀法之間不一致、
   *         快路線核對非綠（紅／缺列），以及「正式發數不是 10 的倍數或跟小計組數不合」的發。
   * 疑問列（含緩衝）超過一半、或有疑問的發在長條圖上裁不到行 → 退回全頁 x0。 */
  function rdSuspect(m, ck) {
    var fin = function (v) { return v != null && typeof v === 'number' && isFinite(v); };
    var secOf = X().secOf;
    var tsec = function (q) { var v = q && q.t ? secOf(q.t) : null; return v == null ? null : v; };
    var shots = m.shots || [], rows = ck.rows || [], sus = {}, why = {};
    var mark = function (i, w) { sus[i] = 1; (why[i] = why[i] || []).push(w); };
    shots.forEach(function (q, i) {
      if (!fin(q.dec) || !q.t || !fin(q.x) || !fin(q.y)) mark(i, '缺欄');
      var o = q.ocr || {}; if (o.conflict && o.conflict.length) mark(i, '讀法不一致:' + o.conflict.join(''));
      if (o.missing) mark(i, '缺列');
    });
    rows.forEach(function (r) { if (r.status === 'bad' || r.missing || r.orange) mark(r.i, '核對:' + (r.status || '')); });
    [1, 0].forEach(function (sg) {
      var idx = []; shots.forEach(function (q, i) { if ((q.sighter ? 1 : 0) === sg) idx.push(i); });
      idx.sort(function (a, b) { return (shots[a].pn != null ? shots[a].pn : shots[a].n) - (shots[b].pn != null ? shots[b].pn : shots[b].n); });
      for (var j = 1; j < idx.length; j++) {
        var ta = tsec(shots[idx[j - 1]]), tb = tsec(shots[idx[j]]); if (ta == null || tb == null) continue;
        var g = tb - ta; if (g < -3000) g += 3600;
        if (g < 5) { mark(idx[j - 1], '時間'); mark(idx[j], '時間'); }
      }
    });
    (ck.series || []).forEach(function (sr) {
      if (sr.status === 'bad' || (sr.n != null && sr.n !== 10)) (sr.rows || []).forEach(function (i) { mark(i, '小計'); });
    });
    // 緩衝：同段上下各一列
    var buf = {};
    Object.keys(sus).forEach(function (k) {
      var i = +k, q = shots[i];
      shots.forEach(function (z, j) { if (!!z.sighter !== !!q.sighter) return; var a = q.pn != null ? q.pn : q.n, b = z.pn != null ? z.pn : z.n; if (Math.abs(a - b) === 1) buf[j] = 1; });
    });
    var all = {}; Object.keys(sus).forEach(function (k) { all[k] = 1; }); Object.keys(buf).forEach(function (k) { all[k] = 1; });
    var total = shots.length, nAll = Object.keys(all).length;
    return { sus: sus, all: all, why: why, total: total, nAll: nAll, tooMany: total > 0 && nAll > total / 2 };
  }
  function ROWSX(img, li) { try { var L = root.WRSiusX && root.WRSiusX.rowLines ? root.WRSiusX.rowLines() : null; var e = L && L[img] && L[img][li]; return e ? String(e.text || '') : ''; } catch (e) { return ''; } }
  function rdRowCrops(all, m, sel) {
    var XE = root.WRSiusX, crops = [], got = {}, miss = [];
    var RX = /(\d{2}:[0-5]\d\.\d{2})/;
    (m.shots || []).forEach(function (q, i) {
      if (!sel[i]) return;
      var keys = [], ts = {};
      if (q.t) ts[q.t] = 1;
      ((q.ocr && q.ocr.rd) || []).forEach(function (d) { var mm = RX.exec(String(d.raw || '')); if (mm) ts[mm[1]] = 1; });
      var tk = Object.keys(ts), n = 0;
      (all || []).forEach(function (p) {
        if (p.kind !== 'strips' || !p.lines) return;
        p.lines.forEach(function (l, li) {
          var hit = tk.some(function (t) { return String(l).indexOf(t) >= 0; });
          if (!hit) { var rd = ((q.ocr && q.ocr.rd) || []).some(function (d) { return d.kind === 'strips' && d.img === p.img && String(d.raw || '').trim() && String(d.raw).trim() === String(l).trim(); }); hit = rd; }
          if (!hit) return;
          var G = XE && XE.rowCrop ? XE.rowCrop(p.img, li, 0.3) : null; if (!G) return;
          var ck2 = p.img + ':' + li; if (keys.indexOf(ck2) >= 0) return; keys.push(ck2);
          crops.push({ img: p.img, li: li, G: G, key: i }); n++;
        });
      });
      if (n) got[i] = n; else miss.push(i);
    });
    return { crops: crops, got: got, miss: miss };
  }
  function build(passes, _oldFb, mopt, ppPasses) { // v3.6.0：第二個參數原本是老眼的讀法（fbPasses），老眼拿掉後不再使用（舊存檔帶的也忽略）
    var mo = {}, k0; for (k0 in (mopt || {})) mo[k0] = mopt[k0];
    var ppAll = (ppPasses || []).filter(function (p) { return p && p.ppAll; }); ppPasses = (ppPasses || []).filter(function (p) { return !(p && p.ppAll); }); // v3.6.0 節點 3：槳整張讀法只拿來亮燈，不進選值（最終值維持鷹眼＋槳原本的選法）
    // v3.2.2：先把 Paddle 讀到的整行（分數＋X＋Y 都有）給對齊那一步參考：照片最底只有 col 讀到的發，Paddle 也讀到一樣的值 → 不當假格子清掉
    var ppFull = (ppPasses || []).filter(function (p) { return !p.row; }); if (ppFull.length && RULES.pp) { try { mo.ppRows = X().merge(ppFull, { targetId: mo.targetId }).shots.filter(function (f) { return f.dec != null && f.x != null && f.y != null && f.n != null; }).map(function (f) { return { sec: f.sighter ? 'Q' : 'M', n: f.n, d: f.dec, x: f.x, y: f.y }; }); mo.ppKept = []; } catch (e) { mo.ppRows = null; } }
    var rdB0 = now();
    var fastPasses = (passes || []).filter(function (p) { return p && p.rdFast; });
    if (fastPasses.length) passes = (passes || []).filter(function (p) { return !(p && p.rdFast); }); // 快路線讀法不直接混進合併，只拿來逐列挑
    var t0 = now(), m = X().merge(passes, mo), t1 = now(); rdSnap('main', m);
    var rdX0Base = null, rdFastM = null;
    if (RD_FLAGS.X0_PERROW && fastPasses.length) {
      try {
        rdFastM = X().merge(fastPasses, mo);
        rdX0Base = {}; (m.shots || []).forEach(function (q) { rdX0Base[rdKey(q)] = { dec: q.dec, t: q.t, x: q.x, y: q.y }; }); // x0 那列（逐列挑之前）
        if (RD_FLAGS.X0_PERROW) x0PerRow(m, rdFastM);
      } catch (e) { m.x0PerRowErr = String(e && e.message || e).slice(0, 80); }
    }
    /* rd/sius-v346b 掉發保護（只在 X0_ROWS_ONLY 開時）：快路線有、目前結果卻沒有的發（同一段、同一發序），照快路線那一發補回來（發序對位，不用時間）。
     * 補回來的發標 ocr.rowsBack，燈號在 check 之後改成紅燈（補讀後仍找不到＝紅燈）。補了以後若順序不通（時間倒退）就撤回，不補。 */
    if (RD_FLAGS.X0_ROWS_ONLY && fastPasses.length) {
      try {
        var rdFM = rdFastM || X().merge(fastPasses, mo);
        var back = rdRestoreMissing(m, rdFM);
        if (back.length) { m.rdRowsBack = back; try { rdInfo('rowsBack', back); } catch (e2) {} }
      } catch (e) { m.rdRowsBackErr = String(e && e.message || e).slice(0, 80); }
    }
    if (mo.ppKept && mo.ppKept.length) m.shots.forEach(function (q) { if (mo.ppKept.indexOf((q.sighter ? 'Q' : 'M') + q.n) >= 0) (q.ocr = q.ocr || {}).tailKeep = 1; });
    var t2 = now(); if (ppPasses && ppPasses.length && RULES.pp) { try { hybrid(m, ppPasses); } catch (e) { m.pp = { err: String(e && e.message || e) }; } } // v3.1.4 混合引擎
    rdSnap('pp', m);
    if (RULES.ringFix) try { ringFix(m); } catch (e) {}
    rdSnap('ringFix', m);
    // rd/sius-v346 FILL_MISSING：Paddle、ringFix 都做完之後，目前值還空著、而且 x0 那列本來就空著的欄位（dec/t/x/y），才從快路線補；已有值的欄位不碰。
    if (RD_FLAGS.FILL_MISSING && RD_FLAGS.X0_PERROW && rdFastM && rdX0Base) { /* 只在 X0_PERROW 也開時生效（單開會把 x0 讀錯的分數配上快路線座標，例 LIN 11） */ try { fillMissing(m, rdFastM, rdX0Base); } catch (e) { m.fillMissingErr = String(e && e.message || e).slice(0, 80); } }
    // rd/sius-v346d：掉發保護留的空位，Paddle 之後若又被填了值，這裡清回空（分數、時間、X、Y、內十都不填）
    (m.shots || []).forEach(function (q) { if (q.ocr && q.ocr.rowsBlank) { q.dec = null; q.inner = false; q.t = ''; q.x = null; q.y = null; delete q.decCalc; delete q.decSub; q.ocr = { reads: 0, missing: true, conflict: [], rowsBack: 1, rowsBlank: 1, rowsWhy: q.ocr.rowsWhy }; } });
    try { var rdC = rdL().cur; rdC.info.nPpPasses = (ppPasses || []).length; rdC.info.nPasses = (passes || []).length; rdC.builds = (rdC.builds || 0) + 1; rdSpan('sync:build', rdB0, now()); } catch (e) {}
    if (RULES.lt2 && !mo.noLt) { // 鷹眼單獨（不含 Paddle）自己核對後的值；槳整張合併的值
      try { var hm = build(passes, null, (function () { var o = {}, kk; for (kk in mo) o[kk] = mo[kk]; o.noLt = 1; delete o.ppRows; delete o.ppKept; return o; })(), []); var hck = check(hm); var P = null; if (ppAll.length) { try { var pm = X().merge(ppAll, { targetId: m.targetId }); var pck = check(pm); P = ltMap(pm.shots, pck); } catch (e) { P = null; } /* 跟研發重放一樣：槳整張合併後也走一次核對（同鷹眼） */ }
        m.lt2 = { pp: !!P, H: ltMap(hm.shots, hck), P: P, nPpAll: ppAll.length };
      } catch (e) { m.lt2 = null; m.lt2Err = String(e && e.message || e).slice(0, 80); }
    }
    m.v3 = { merge: Math.round(t1 - t0), pp: Math.round(now() - t2) };
    return m;
  }
  /* 整套流程（瀏覽器）：M6b 讀照片 → 合併核對 → 有紅／沒讀到 → 現有引擎讀同一批照片 → 補列。
   * opt：{ onProgress(p, phase), cancelled(), imgBase, targetId, log(step, ms) }。回傳 { passes, fbPasses, timing } */
  /* v3.1.0（White 2026-11-27 指定）：多張照片（同一張拍好幾次、或整張＋分段）→ 一張一張讀：
   *   第 1 張完整讀；讀完全部綠燈（沒有黃／紅、小計都對）→ 後面的照片直接跳過（省時間）；
   *   不然第 2 張起只用快速讀法（一種切法），再把「還沒綠的發」那幾行放大補讀，讀法全部一起投票。
   *   opt.prior：之前已經讀好的讀法（同一張單又加照片）→ 新照片都走快速＋補讀。 */
  function focusOf(passes, mopt) {
    var m = X().merge(passes, mopt), ck = check(m), f = {}, n = 0;
    ck.rows.forEach(function (r) { if (r.status !== 'ok') { var q = m.shots[r.i], k = q.pn != null ? q.pn : q.n; if (k != null) { f[k] = 1; n++; } } });
    var allOk = !n && !ck.bad && !ck.series.some(function (x) { return x.status === 'bad'; }) && ck.rows.length > 0 && !!(m.total || m.practice); // 要讀到總分（或是練習單）才算整張讀完：分段拍的後半張不能跳過
    var miss = ck.rows.filter(function (r) { return r.missing; }).length;
    // 還有整行沒讀到（例如這張只拍到前半段）或沒綠的太多 → 下一張照片要完整讀，不能只補讀
    var light = !miss && n <= Math.max(6, ck.rows.length * 0.3);
    return { focus: f, n: n, allOk: allOk, light: light, m: m, ck: ck };
  }
  function run(files, opt) {
    opt = opt || {};
    var XE = root.WRSiusX, t0 = now(), T = { m6b: null, merge: 0, check: 0, total: 0, skipped: 0 };
    var prog = opt.onProgress || function () {}, nf = files.length, prior = opt.prior || [], all = [], info = null;
    var lg = function (k, v) { T[k] = v; if (opt.log) try { opt.log(k, v); } catch (e) {} };
    var mopt = { targetId: opt.targetId }, base = opt.imgBase || 0, sumT = null;
    var addT = function (t) { if (!t) return; if (!sumT) { sumT = JSON.parse(JSON.stringify(t)); return; } for (var k in t) if (typeof t[k] === 'number') sumT[k] = (sumT[k] || 0) + t[k]; };

    var PPm = root.WRSiusPP, ppLoadP = null, ppCropsP = null, tp = now();
    try { var Lc = rdL(); if (Lc.cur && (Lc.cur.spans.length || Lc.cur.snaps.length || (Lc.cur.xyRing && Lc.cur.xyRing.length))) Lc.runs.push(Lc.cur); Lc.cur = { snaps: [], spans: [], info: {}, t0: Math.round(t0) }; } catch (e) {}
    // rd/sius-race-wr R3：第二套辨識（Paddle 整張）跟快路線同時開跑（8 核以上），快路線全綠就丟掉不用；有非綠燈時不必再從頭等 Paddle。RULES.ppSpec=0 關閉。
    var hc = (root.navigator && navigator.hardwareConcurrency) || 4;
    var specP = RULES.ppSpec === 1 && RULES.ppVerify !== 0 && PPm && PPm.run && RULES.pp && opt.pp !== 0 && nf && !prior.length && hc >= (RULES.ppSpecCores || 8) ? PPm.run(files, { imgBase: base, cancelled: opt.cancelled }).then(null, function (e) { return { err: String(e && e.message || e).slice(0, 60), cancel: e && e.cancel }; }) : null;
    if (specP) { T.ppSpec = 1; rdTrack('ppSpec', specP); }
    // v3.6.0 節點 3：槳每張整張都讀一次（亮燈用；跟鷹眼同時開跑）。載入或讀取失敗＝槳沒載入 → 整張不給綠
    var ppAllP = null;
    var startAll = function () { if (ppAllP || !(RULES.lt2 && PPm && PPm.run && RULES.pp && opt.pp !== 0 && nf)) return ppAllP; /* 偵測圖縮小（跟第二雙眼睛一樣）；x0／整張重讀直接沿用這一次，不再讀第二趟 */
      var ppSt = typeof opt.onPPState === 'function' ? function (k, p) { try { opt.onPPState(k, p); } catch (e) {} } : function () {}; // v3.7.1：三引擎進度（槳自己的進度條）
      ppSt('run', 0);
      ppAllP = rdTrack('ppAll', PPm.run(files, { imgBase: base, cancelled: opt.cancelled, onProgress: function (p) { ppSt('run', p); }, det: RULES.ppVerifyDet === 0 ? null : { detMax: 1920, detPx: 1100000, detMin: 512 } }).then(function (r) {
        if (r && r.timing && !T.pp) lg('pp', r.timing);
        ppSt(r && r.passes ? 'done' : 'fail', 1);
        return r;
      }, function (e) {
        var msg = String(e && e.message || e).slice(0, 80);
        ppSt(e && e.cancel ? 'cancel' : 'fail', 0);
        if (!(e && e.cancel)) lg('ppErr', msg);
        return { err: msg, cancel: e && e.cancel };
      })); return ppAllP; };
    startAll(); // 規則：槳每張都要讀（綠燈要兩套都對；槳沒讀＝整張黃），不因鷹眼全綠而跳過
    // 僅在未啟用 ppAll 全頁並發時才走單獨 ppLoad／單行覆核，省去無謂的重複載入與空批次開銷
    if (!ppAllP && PPm && RULES.pp && opt.pp !== 0 && nf) {
      ppLoadP = rdTrack('ppLoad', (PPm.loadRec ? PPm.loadRec() : PPm.load()).then(function (s) { return s; }, function (e) {
        if (e && e.cancel) return { cancel: true };
        lg('ppErr', String(e && e.message || e).slice(0, 80));
        return { err: 1 };
      }));
    }
    var onSuspectCrops = ppAllP ? null : function (crops) {
      if (!ppLoadP || !PPm.runCrops) return null;
      ppCropsP = ppLoadP.then(function (st) {
        if (!st || st.err || st.cancel) return st;
        return PPm.runCrops(crops || [], { cancelled: opt.cancelled }).then(function (r) { lg('pp', r.timing); return r; }, function (e) {
          if (e && e.cancel) return { cancel: true };
          lg('ppErr', String(e && e.message || e).slice(0, 80));
          return { err: 1 };
        });
      });
      return ppCropsP;
    };
    function withPP(res) {
      var waitP = ppCropsP || (ppLoadP ? ppLoadP.then(function (st) {
        if (!st || st.err || st.cancel) return st;
        lg('pp', { load: st.ms || 0, rec: 0, total: st.ms || 0 });
        return { passes: [] };
      }) : null);
      if (!waitP) return res;
      if (opt.cancelled && opt.cancelled()) { try { PPm.stop(); } catch (e) {} return res; }
      return waitP.then(function (pr) {
        if (!pr || pr.err || pr.cancel || !pr.passes) { lg('total', Math.round(now() - t0)); return res; }
        if (pr.passes.length) res.ppPasses = pr.passes;
        T.ppDrop = 0; T.ppWait = Math.round(now() - tp); lg('total', Math.round(now() - t0));
        return res;
      });
    }

    var onPPErr = function (e) { if (e && !e.cancel) lg('ppErr', String(e && e.message || e).slice(0, 80)); };
    // 主流程：若無 prior，整批照片一次送進 XE.run 讓所有 Worker 跨照片配平單波次平行辨識；有 prior 才逐張補讀
    var mainP;
    if (!prior.length) {
      mainP = rdTrack('main', XE.run(files, { imgBase: base, targetId: opt.targetId, cancelled: opt.cancelled, noPP: opt.pp === 0 || !RULES.pp, onPPErr: onPPErr, onSuspectCrops: onSuspectCrops, onProgress: function (p, ph) { prog(p * 0.9, ph); } })).then(function (r) {
        all = all.concat(r.passes || []); addT(r.timing); info = r.info || null;
      });
    } else {
      var one = function (i) {
        if (i >= nf || (opt.cancelled && opt.cancelled())) return Promise.resolve();
        var have = prior.concat(all), light = false, fo = null;
        if (have.length) { try { fo = focusOf(have, mopt); } catch (e) { fo = null; } if (fo && fo.allOk) { T.skipped = nf - i; return Promise.resolve(); } light = !!(fo && fo.light); }
        var lo = i / nf, hi = (i + 1) / nf;
        return XE.run([files[i]], { imgBase: base + i, targetId: opt.targetId, cancelled: opt.cancelled, noPP: opt.pp === 0 || !RULES.pp, onPPErr: onPPErr, light: light, focus: light && fo ? fo.focus : null, basePasses: have, onSuspectCrops: onSuspectCrops, onProgress: function (p, ph) { prog((lo + (hi - lo) * p) * 0.9, ph); } }).then(function (r) {
          all = all.concat(r.passes || []); addT(r.timing); if (!info) info = r.info; else if (r.info && r.info.images) info.images = (info.images || []).concat(r.info.images);
          return one(i + 1);
        });
      };
      mainP = one(0);
    }

    // rd/sius-race-wr R2：快路線讀完還有不是綠燈的發（某欄只讀到一次、讀法不一致…）→ 用 Paddle 整張（偵測＋辨識，原解析度）再讀一次當第二雙眼睛，
    //   交給原本的 hybrid() 比對（跟 v3.4.2 同一套規則）；全綠就不跑，維持快。RULES.ppVerify=0 關閉。
    var noRow = 0;
    var verifyPP = function (resP, ck0) {
      var need = RULES.ppVerify !== 0 && PPm && PPm.run && RULES.pp && opt.pp !== 0 && ck0 && ck0.rows && ck0.rows.some(function (r) { return r.status !== 'ok'; });
      if (!need || (opt.cancelled && opt.cancelled())) return resP;
      var tv = now(); rdInfo('ppVerify', 1);
      return Promise.resolve(resP).then(function (res) {
        var rot = {}; ((info && info.images) || []).forEach(function (im) { if (im && im.rot != null) rot[im.img] = im.rot; }); // 原引擎已經轉正過：Paddle 不必再判斷方向（省下翻轉試讀）
        // 只重讀「有非綠燈那幾發」的照片：用那幾發的時間字串找是哪幾張照片讀到的（找不到就整批）
        var want = {}, mm = null; try { mm = X().merge(prior.concat(all), mopt); } catch (e) { mm = null; }
        if (mm && RULES.ppVerifyImg !== 0) ck0.rows.forEach(function (r) { var q = r.status !== 'ok' && mm.shots[r.i]; if (!q || !q.t) { if (r.status !== 'ok') want.all = 1; return; } var hit = 0;
          all.forEach(function (p) { if ((p.lines || []).some(function (l) { return String(l).indexOf(q.t) >= 0; })) { want[p.img] = 1; hit = 1; } }); if (!hit) want.all = 1; });
        else want.all = 1;
        var idxs = []; for (var fi = 0; fi < nf; fi++) if (want.all || want[base + fi]) idxs.push(fi);
        T.ppVerifyImgs = idxs.length;
        var DL = RULES.ppVerifyDet === 0 ? null : { detMax: 1920, detPx: 1100000, detMin: 512 }; // 第二雙眼睛的偵測圖縮小（辨識仍用原解析度切框）：R3 合成集＋76 發量過不變差
        var fin = function (pr) { rdSpan('ppVerify', tv, now(), { imgs: T.ppVerifyImgs, row: T.ppRow || 0, rowFail: T.ppRowFail || 0 }); T.ppVerify = Math.round(now() - tv); T.ppVerifyT = pr && pr.timing; if (pr && pr.passes && pr.passes.length) res.ppPasses = (res.ppPasses || []).concat(pr.passes); lg('total', Math.round(now() - t0)); return res; };
        var bad = function (e) { if (e && e.cancel) throw e; T.ppVerifyErr = String(e && e.message || e).slice(0, 60); return res; };
        var fullPath = function () {
        var spX = specP || ppAllP; // 槳整張已經在讀（亮燈用）→ 沿用同一次結果
        if (spX) return spX.then(function (pr) {
          if (pr && pr.cancel) throw pr;
          if (pr && pr.passes && !pr.err) return pr;
          if (spX === ppAllP && pr && pr.err) throw new Error(pr.err);
          return PPm.run(files, { imgBase: base, cancelled: opt.cancelled, rot: Object.keys(rot).length === nf ? rot : null, det: DL });
        }).then(function (pr) { T.ppVerifyImgs = nf; return pr; }).then(fin, bad);
        // rd/sius-race-wr R3：照片都轉正過、每發可疑的都找得到在哪張照片哪一行 → 只讀那幾行附近的橫條（一行一行裁切＋第二套辨識確認）；
        //   橫條讀回來沒看到那一發（或前後發）的時間＝位置估錯 → 那張改讀整張（安全網）。RULES.ppBand=0 關閉。
        var bands = null, chkT = {};
        if (!want.all && RULES.ppBand === 1 && Object.keys(rot).length === nf) {
          bands = {}; ck0.rows.forEach(function (r) { var q = r.status !== 'ok' && mm.shots[r.i]; if (!q || !q.t || !bands) return; var got = 0;
            all.forEach(function (p) { if (p.kind !== 'strips' || !p.lines || !p.lines.length) return; var L = p.lines.length, k = -1; p.lines.forEach(function (l, j) { if (k < 0 && String(l).indexOf(q.t) >= 0) k = j; }); if (k < 0) return;
              var f = (k + 0.5) / L, h = RULES.ppBandH || 0.1; (bands[p.img] = bands[p.img] || []).push([Math.max(0, f - h), Math.min(1, f + h)]); got = 1;
              var ts = chkT[p.img] = chkT[p.img] || []; ts.push([q.t].concat([mm.shots[r.i - 1], mm.shots[r.i + 1]].filter(function (z) { return z && z.t; }).map(function (z) { return z.t; }))); });
            if (!got) bands = null; });
          if (bands) for (var bk in bands) { var bl = bands[bk].sort(function (a, b) { return a[0] - b[0]; }), mg = []; bl.forEach(function (b) { var l = mg[mg.length - 1]; if (l && b[0] <= l[1]) l[1] = Math.max(l[1], b[1]); else mg.push(b.slice()); }); bands[bk] = mg; }
        }
        var runSet = function (ix, bd) { return Promise.all(ix.map(function (fi) { var rr = {}; if (rot[base + fi] != null) rr[base + fi] = rot[base + fi]; var ob = null; if (bd && bd[base + fi]) { ob = {}; ob[base + fi] = bd[base + fi]; }
          return PPm.run([files[fi]], { imgBase: base + fi, cancelled: opt.cancelled, rot: rot[base + fi] != null ? rr : null, bands: ob, det: DL }); })).then(function (prs) {
          var pr = { passes: [], timing: {} }; prs.forEach(function (x) { if (x && x.passes) pr.passes = pr.passes.concat(x.passes); if (x && x.timing) for (var k in x.timing) pr.timing[k] = (pr.timing[k] || 0) + x.timing[k]; }); pr.passes.sort(function (a, b) { return a.img - b.img; }); return pr; }); };
        if (bands) return runSet(idxs, bands).then(function (pr) {
          // 自我檢查：每個可疑發所在的橫條要讀到它（或前後發）的時間
          var redo = []; pr.passes = pr.passes.filter(function (p) { var need = chkT[p.img] || [], txt = (p.lines || []).join('\n');
            var ok = need.every(function (ts) { return ts.some(function (t) { return txt.indexOf(t) >= 0; }); }); if (!ok) redo.push(p.img - base); return ok; });
          T.ppBand = idxs.length - redo.length; T.ppBandRedo = redo.length;
          if (!redo.length) return pr;
          return runSet(redo, null).then(function (p2) { pr.passes = pr.passes.concat(p2.passes).sort(function (a, b) { return a.img - b.img; }); return pr; });
        }).then(fin, bad);
        if (idxs.length === nf) return PPm.run(files, { imgBase: base, cancelled: opt.cancelled, rot: Object.keys(rot).length === nf ? rot : null, det: DL }).then(fin, bad);
        return runSet(idxs, null).then(fin, bad);
        };
        // rd/sius-row-wr：先試「只讀切準的那一行」——每個非綠燈發，在快路線長條圖上照 Tesseract 行框裁出那一行，交給 Paddle 辨識（不做整張偵測）；
        //   讀回來那一行要有時間和 X/Y，才算數；任何一發裁不到或讀不出 → 整張重讀（安全網照舊）。RULES.ppRow=0 關閉。
        var XEm = root.WRSiusX;
        if (!specP && !ppAllP && RULES.ppRow !== 0 && !noRow && XEm && XEm.rowCrop && PPm.runCrops) {
          var sus = ck0.rows.filter(function (r) { return r.status !== 'ok'; }).map(function (r) { return mm && mm.shots[r.i]; }), crops = [], okRow = sus.length > 0, need = {};
          sus.forEach(function (q, qi) { if (!okRow) return; if (!q || !q.t) { okRow = false; return; } var got = 0;
            all.forEach(function (p) { if (p.kind !== 'strips' || !p.lines) return; p.lines.forEach(function (l, li) { if (String(l).indexOf(q.t) < 0) return; var G = XEm.rowCrop(p.img, li, RULES.ppRowPad != null ? RULES.ppRowPad : 0.12); if (!G) return; crops.push({ img: p.img, li: li, G: G, k: crops.length, qi: qi }); got = 1; }); });
            if (!got) okRow = false; need[qi] = q.t; });
          if (okRow) {
            T.ppRowCrops = crops.length;
            return PPm.runCrops(crops, { perCrop: true, cancelled: opt.cancelled }).then(function (r) {
              var RX = /\d{2}:[0-5]\d\.\d{2}/, RXY = /-?\d{1,2}\.\d{2}\s*\/\s*-?\d{1,2}\.\d{2}/, okQ = {}, byImg = {};
              (r.cropLines || []).forEach(function (cl) { var c = crops[cl.k]; if (!c || !RX.test(cl.line) || !RXY.test(cl.line)) return; okQ[c.qi] = 1; (byImg[c.img] = byImg[c.img] || []).push({ li: c.li, line: cl.line, raw: cl.raw }); });

              var bad1 = Object.keys(need).filter(function (qi) { return !okQ[qi]; });
              if (bad1.length) { T.ppRowFail = bad1.length; return fullPath(); }
              var ts = Object.keys(need).map(function (k) { return need[k]; }), passes = [];
              all.forEach(function (p) { var rs = p.kind === 'strips' && byImg[p.img]; if (!rs) return; var L = p.lines.slice(); rs.forEach(function (z) { L[z.li] = z.line; });
                passes.push({ img: p.img, kind: 'pp', row: 1, lines: L, ppLines: rs.map(function (z) { return z.line; }), ppRaw: rs.map(function (z) { return z.raw; }), ppOnlyT: ts }); });
              T.ppRow = passes.length; return fin({ passes: passes, timing: r.timing });
            }, function (e) { if (e && e.cancel) throw e; T.ppRowErr = String(e && e.message || e).slice(0, 60); return fullPath(); });
          }
        }
        return fullPath();
      });
    };
    var outP = mainP.then(function () {
      lg('m6b', sumT);
      var ta = now(), m = X().merge(prior.concat(all), mopt), tb = now(), ck = check(m), tc = now();
      lg('merge', Math.round(tb - ta)); lg('check', Math.round(tc - tb));
      rdSnap('fast', m);
      if (!needReread(m, ck) || (opt.cancelled && opt.cancelled())) { rdInfo('route', 'fast'); lg('total', Math.round(now() - t0)); return verifyPP(withPP({ passes: all, fbPasses: [], timing: T, info: info }), ck); }
      // rd/sius-row-wr R2：快路線讀不順＝難讀的照片（模糊、小字、歪斜…）→ 改用 v3.4.2 原版 M6b 讀法（WRSiusX0，行高 56px＋第二遍）重讀整批，
      //   之後走 Paddle 整張確認（v3.6.0 起不再叫老眼）（單行確認關掉：行位置是快路線的）。好讀的照片不受影響、照樣快。RULES.x0=0 關閉。
      var X0 = root.WRSiusX0;
      if (RULES.x0 !== 0 && X0 && X0.run && !prior.length && !T.x0) {
        T.x0 = 1; var tx0 = now(); prog(0.5, 'x0');
        // R2：Paddle 整張跟 M6b 同時開跑，需要才用；RULES.x0Par=0 改成依序（v3.6.0：老眼拿掉）
        if (RULES.x0Par !== 0 && !specP && !ppAllP && PPm && PPm.run && RULES.pp && opt.pp !== 0) { specP = rdTrack('ppSpec', PPm.run(files, { imgBase: base, cancelled: opt.cancelled, det: RULES.ppVerifyDet === 0 ? null : { detMax: 1920, detPx: 1100000, detMin: 512 } }).then(null, function (e) { return { err: String(e && e.message || e).slice(0, 60), cancel: e && e.cancel }; }), { par: 'x0' }); }
        rdInfo('x0', 1);
        var x0Call, x0RowsInfo = null;
        if (RD_FLAGS.X0_ROWS_ONLY && X0.runCrops) {
          try {
            var SP = rdSuspect(m, ck), RC = rdRowCrops(all, m, SP.all);
            x0RowsInfo = { nSus: Object.keys(SP.sus).length, nAll: SP.nAll, total: SP.total, tooMany: SP.tooMany ? 1 : 0, miss: RC.miss.length, crops: RC.crops.length };
            if (!SP.tooMany && !RC.miss.length && RC.crops.length) {
              var fastAll = all;
              x0Call = X0.runCrops(RC.crops, { cancelled: opt.cancelled, zoom: 2 }).then(function (rr) {
                var rep = {};
                (rr.crops || []).forEach(function (c) {
                  var ls = (c.lines || []).map(function (l) { return String(l); }).filter(function (l) { return l.trim(); });
                  var best = null; ls.forEach(function (l) { if (!best || (/\d{2}:[0-5]\d\.\d{2}/.test(l) && !/\d{2}:[0-5]\d\.\d{2}/.test(best)) || (l.length > best.length && /\d{2}:[0-5]\d\.\d{2}/.test(l) === /\d{2}:[0-5]\d\.\d{2}/.test(best))) best = l; });
                  if (best) rep[c.img + ':' + c.li] = best;
                });
                var np = fastAll.map(function (p) { var c = {}, kk; for (kk in p) c[kk] = p[kk]; if (p.lines) c.lines = p.lines.slice(); return c; });
                var nRep = 0;
                /* rd/sius-v346b：不再用「時間一樣」把重讀的列換到其他讀法（strips2／col／strips08／rr2x）。
                 * 舊寫法的時間正規式沒有括號，mm[1] 永遠是 undefined，repT 只有一個 undefined 鍵＝最後一張重讀小圖的文字，
                 * 結果其他讀法裡「每一行有時間的行」都被換成同一行 → 單 B 正式第 60 發被併進第 9 發、整發不見。
                 * 現在只換快路線 strips 裡被裁的那一行（用圖＋行號對位，也就是行的位置），其他讀法保持原樣。 */
                np.forEach(function (p) {
                  if (!p.lines || p.kind !== 'strips') return;
                  p.lines.forEach(function (l, li) { var v = rep[p.img + ':' + li]; if (v != null) { p.lines[li] = v; nRep++; } });
                });
x0RowsInfo.replaced = nRep; x0RowsInfo.mode = 'rows';
                return { passes: np, timing: rr.timing, info: null, rowsOnly: 1 };
              });
            } else x0RowsInfo.mode = 'full';
          } catch (e) { x0RowsInfo = { err: String(e && e.message || e).slice(0, 80), mode: 'full' }; }
        }
        if (!x0Call) {
          var rot0 = {};
          ((info && info.images) || []).forEach(function (im) {
            if (!im || im.rot == null) return;
            var tx0 = (all || []).filter(function (p) { return p && p.img === im.img; }).map(function (p) { return (p.lines || []).join('\n'); }).join('\n');
            if (XE && XE.oScore ? XE.oScore(tx0) >= 4 : /\d{2}:\d{2}\.\d{2}/.test(tx0)) rot0[im.img] = im.rot;
          });
          x0Call = X0.run(files, { imgBase: base, targetId: opt.targetId, rot: Object.keys(rot0).length ? rot0 : null, cancelled: opt.cancelled, onProgress: function (p) { prog(0.5 + p * 0.4, 'x0'); } });
        }
        try { rdInfo('x0Rows', x0RowsInfo); } catch (e) {}
        return rdTrack('x0', x0Call).then(function (r0) {
          T.x0Ms = Math.round(now() - tx0); try { T.x0T = r0 && r0.timing ? JSON.parse(JSON.stringify(r0.timing)) : null; rdInfo('x0T', T.x0T); } catch (e) {}
          // rd/sius-v346 X0_PERROW：保留快路線的讀法（標記 rdFast），build 時逐列挑；旗標關＝照舊整批換成 x0
          var fastKeep = (RD_FLAGS.X0_PERROW || r0.rowsOnly) ? (all || []).map(function (p) { var c = {}, kk; for (kk in p) c[kk] = p[kk]; c.rdFast = 1; return c; }) : [];
          all = r0.passes || []; if (r0.info) info = r0.info; noRow = 1;
          if (fastKeep.length) all = all.concat(fastKeep);
          var m0 = X().merge(all.filter(function (p) { return !(p && p.rdFast); }), mopt), c0 = check(m0); rdSnap('x0', m0); // 快路線副本不混進 x0 的核對
          if (!needReread(m0, c0) || (opt.cancelled && opt.cancelled())) { rdInfo('route', 'x0-noFb'); lg('total', Math.round(now() - t0)); return verifyPP(withPP({ passes: all, fbPasses: [], timing: T, info: info }), c0); }
          return endGo(c0); // v3.6.0：原本這裡叫老眼（fbGo）；現在 x0 讀完還有問題也直接交給 Paddle 確認
        });
      }
      return endGo(ck);
    });
    var clearTmp = function () { try { if (XE && XE.clearGrayCache) XE.clearGrayCache(); } catch (e) {} };
    return outP.then(function (res) {
      if (!ppAllP) { clearTmp(); return res; }
      var tw = now(); return ppAllP.then(function (pr) {
      T.ppAllWait = Math.round(now() - tw);
      if (pr && pr.passes && pr.passes.length && !pr.err) { res.ppPasses = (res.ppPasses || []).concat(pr.passes.map(function (p) { var c = {}, kk; for (kk in p) c[kk] = p[kk]; c.ppAll = 1; return c; })); T.ppAll = pr.passes.length; }
      else { T.ppAllErr = pr && pr.err ? pr.err : 'none'; if (pr && pr.cancel && opt.cancelled && opt.cancelled()) throw pr; }
      clearTmp(); lg('total', Math.round(now() - t0)); return res; }, function (e) { clearTmp(); throw e; }); }, function (e) { clearTmp(); throw e; });
    function endGo(ck0) { // v3.6.0：取代 fbGo（老眼備援）。跟原本「老眼沒讀到東西」時相同：用目前全部讀法重新核對，再交給 Paddle 確認
      lg('total', Math.round(now() - t0)); rdInfo('route', 'noFb');
      var ck2 = null; try { ck2 = check(X().merge(prior.concat(all), mopt)); } catch (e) { ck2 = ck0; }
      return verifyPP(withPP({ passes: all, fbPasses: [], timing: T, info: info }), ck2);
    }
  }
  function stop() { try { if (root.WRSiusX) root.WRSiusX.stop(); } catch (e) {} try { if (root.WRSiusX0) root.WRSiusX0.stop(); } catch (e) {} try { if (root.WRSiusPP) root.WRSiusPP.stop(); } catch (e) {} }
  // v4.8.1 Keep intermediate confidence for the existing reread scheduler,
  // but never publish an amber row or lose a saved review reason on reopen.
  function finalCheck(m, ck) {
    var extra = 0;
    ck.rows.forEach(function (r) {
      var q = m.shots[r.i];
      if (q && !q.okd && +m.lv >= 1 && (q.lt0 === 'y' || q.lt0 === 'r')) {
        r.why = r.why || [];
        String(q.why0 || '').split('|').forEach(function (v) {
          if (v && r.why.indexOf(v) < 0) r.why.push(v);
        });
      }
      if (r.status === 'ok' && q && (q.okd || !(q.unc || q.ed || r.lt === 'lt:Gb' || (+m.lv >= 1 && (q.lt0 === 'y' || q.lt0 === 'r')) ||
          q.decCalc || q.decSub || q.rowsBack || (q.ocr && q.ocr.rowsBack)))) return;
      if (r.status !== 'bad') extra++;
      r.status = 'bad'; r.orange = false;
    });
    ck.bad = (ck.bad || 0) + extra;
    delete ck.near;
    return ck;
  }
  function checked(m,opt) { return finalCheck(m,check(m,opt)); }
  function ruled(m,ck,opt) { return finalCheck(m,rules(m,ck,opt)); }
  var api = { rdFlags: function () { var o = {}, k; for (k in RD_FLAGS) o[k] = RD_FLAGS[k]; return o; }, RULES: RULES, hybrid: hybrid, tFix: tFix, decFill: decFill, xyRepair: xyRepair, guessXY: guessXY, digitEdits: digitEdits, intSheet: intSheet, rules: ruled, check: checked, arrowFix: arrowFix, hours: hours, swap17: swap17, blocking: blocking, needReread: needReread, build: build, run: run, stop: stop, key: key,
    problems: function (m, ck) { return X().problems(m, ck || checked(m)); } };
  if (isNode) module.exports = api; else root.WRSiusV3 = api;
})(typeof window !== 'undefined' ? window : this);
