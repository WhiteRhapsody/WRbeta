/* WRbeta v3.0 beta 小白單（SIUS 成績單）畫面：取代主選單的「鬼影」（White 2026-11-27 指定；設計稿 v296_design/v3）。
 * 核心：sius.js（WRSius，存檔／節奏）＋ v3.0 beta 引擎 sius-v3.js（WRSiusV3：M6b 為主、全部規則開；M6b 紅燈或沒讀到的發才用現有引擎補）。
 * 【White 指定 2026-11-27】
 *   - 每 10 發一張卡：左上角「試射／正射」、右下角小計（試射寫「小計 by WR」）；試射 11 發＝10＋1 兩張。
 *   - 每一格都顯示（名字、時間、發序、環數、X、Y、依 X/Y 算的方向箭頭），沒拍到寫「未拍到」；每一格都能改。
 *   - 橫式（左右滑＋進度條）／直式（往下捲），卡片大小一樣；方向欄 8 方向（預設、不記憶）／12 點鐘。
 *   - 分析頁的分析功能這裡也有；這個畫面沒有「校正」。
 *   - 三隻寶寶（拍照／相簿／檔案）讀進來一律當小白單；兩排純按鈕（舊入口＋實驗引擎入口）拿掉，取消鍵 siusStop 保留。
 *   - 只有確認通過的列是綠燈。紅燈須人工確認，略過存檔的列標為未確認，不計入統計。
 *   - 絕對不杜撰數字：沒讀到的欄位留空標「未拍到」，等使用者照單子補。 */
(function (App) {
  'use strict';
  var S = window.WRSius; if (!S || !document.getElementById('tab-sius')) return;
  var D = document, $ = App.$, esc = App.esc, toast = App.toast, ask = App.ask, store = App.store, C = App.C;
  function T(id) { return App.T[id] || App.T.ar10; }
  function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  // v4.1.0：還沒用實物驗證過的單子（10 米手槍、50 米步槍三姿）＝ unverified；整環計分看靶種的 intScore 旗標
  function unvOf(g) { return g === 'ap10' || g === 'r50'; }
  function TP() { return window.WR3P || null; }
  function isTP(g) { return !!(TP() && TP().isThreePos(g)); }
  // v3.0.1：手槍資格賽（整數單）→ X/Y 重算一律無條件捨去成整數（8.0–8.9＝8）、加總也是每發捨去後再加；決賽／步槍維持小數
  function intS(pis) { var m = st && st.model; if (m && isTP(m.targetId)) return true; return m && m.intSheet != null ? !!m.intSheet : !!pis; } // v4.1.0：三姿資格賽一律整環
  function useInt(q, pis) { return !!(q && q.decInt) || intS(pis); }
  function fS(v, pis) { return intS(pis) ? String(Math.round(v)) : f1(v); }
  function calcTx(q, c) { return q && q.decInt ? String(c.ring) : f1(c.dec); }
  function f2(v) { return (Math.round(v * 100) / 100).toFixed(2); }
  function V3() { return window.WRSiusV3 || null; }
  function XC() { return window.WRSiusXCore || null; }
  function CHK0(m) { return m && m.mk ? S.check(m) : V3() && XC() ? V3().check(m) : S.check(m); }
  function CHK(m) { return uiLights(m, CHK0(m)); }
  function PROB(m, ck) {
    var items = m && m.mk ? S.problems(m, ck) : V3() && XC() ? V3().problems(m, ck) : S.problems(m, ck);
    return (items || []).map(function (p) { return Object.assign({},p,{lv:'bad'}); });
  }
  // v4.8.1 最終狀態以人工核對與驗證結果為準。缺少橋接時不可沿用舊判讀。
  function bridgeReady() {
    var mod = window.WRSiusMakoto;
    return !!mod && typeof mod.apply === 'function' && typeof mod.valid === 'function';
  }
  function mkUnavailable(ck) {
    (ck.rows || []).forEach(function (r) {
      if (!r) return;
      r.status = 'bad';
      r.lt = 'lt:mkUnavailable'; r.why = ['mkUnavailable']; r.orange = false; r.triConf = null;
    });
    ck.mkUnavailable = 1;
  }
  function uiLights(m, ck) {
    if (!ck || !ck.rows || !m) return ck;
    if (m.mk) {
      // 雙子 PR #54 第 1 則：Makoto 紀錄但橋接模組缺失時，不可沿用 S.check 的舊燈號；一律降成需核對（紅燈），不亮綠。
      if (bridgeReady()) window.WRSiusMakoto.apply(m, ck);
      else mkUnavailable(ck);
    } else {
    var acc = m.shots.some(function (q) { return q && q.subAcc; });
    if (acc) {
      try {
        var m2 = {}, k; for (k in m) m2[k] = m[k];
        m2.shots = m.shots.map(function (q) { var o = {}, f; for (f in q) o[f] = q[f]; if (q.subAcc) { o.dec = null; o.inner = false; o.okd = 0; o.ed = 0; } return o; });
        var ck2 = CHK0(m2);
        ck.rows.forEach(function (r, ix) { var q = m.shots[r.i], r2 = ck2.rows[ix]; if (!q || q.subAcc || !r2 || r2.i !== r.i) return; ['status', 'why', 'orange', 'soft', 'cons', 'conflict', 'miss', 'diff', 'innerOk', 'tMark', 'ppMark'].forEach(function (f) { r[f] = r2[f]; }); r.subAccHold = 1; });
        (ck.series || []).forEach(function (sr, j) { var s2 = ck2.series && ck2.series[j]; if (!s2 || !sr.rows.some(function (i) { return m.shots[i] && m.shots[i].subAcc; })) return; if (s2.status !== 'ok') { sr.status = s2.status === 'nosub' ? 'nosub' : 'bad'; sr.subAccHold = 1; } });
      } catch (e) {}
    }
    ck.rows.forEach(function (r) { // v3.7.1（22:10）：套用三引擎合併結果；先把 lights2 可能改過的值寫回去。小計／總分（S1／S2）仍可把綠降紅。
      var q = m.shots[r.i]; if (!q || q.ed) return;
      if (q.triUse) putSnap(q, q.triUse);
      r.engLt = q.engLt || null; r.triConf = q.triConf || null; r.triWhy = q.triWhy || null;
      if (q.triG) {
        var dem = (r.why || []).filter(function (w) {
          return w === 'lt:S1' || w === 'lt:S2' || w === 'lt:Yint' || w === 'lt:Ysign' || w === 'lt:Ydup';
        });
        if (dem.length) {
          r.status = 'bad'; r.lt = dem[0]; r.why = [q.triWhy || 'G66'].concat(dem); r.triConf = null;
          r.missing = false; r.miss = []; r.conflict = []; r.orange = false; r.cons = null; return;
        }
        r.status = 'ok'; r.lt = 'lt:' + (q.triWhy || 'G66'); r.why = ['lt:' + (q.triWhy || 'G66')];
        if (q.triTMark) { r.tMark = ['ppT']; r.why.push('ppT'); } else r.tMark = null;
        r.ppMark = null; r.cons = null; r.missing = false; r.miss = []; r.conflict = []; r.orange = false; return;
      }
      if (q.triY || (q.triR && /^Y/.test(q.triWhy || ''))) {
        r.why = (r.why || []).filter(function (w) { return !/^lt:R/.test(w); });
        r.why.push(q.triWhy || 'Yfill'); r.status = 'bad'; r.lt = 'lt:' + (q.triWhy || 'Yfill');
        r.missing = false; r.miss = []; r.orange = false; return;
      }
      if (q.triR) { r.status = 'bad'; r.lt = 'lt:R'; r.why = ['lt:R']; r.missing = !(q && q.dec != null && isFinite(q.dec)); r.orange = false; r.triConf = null; return; }
      // v4.7.6 U1（預設關門）：三引擎合併已執行但該未編輯列沒有任何 tri 標記時，禁止沿用舊單引擎 ok 亮綠
      if (m.cbInfo && m.cbInfo.on && !q.okd && r.status === 'ok') {
        r.status = 'bad'; r.lt = 'lt:YnoTri'; r.triConf = null;
        r.why = (r.why || []).filter(function (w) { return w !== 'lt:YnoTri'; }).concat(['lt:YnoTri']);
      }
    });
    // v4.7.6 U2（表級重複發號終檢）＋ U3（最終 ISSF 物理自洽終檢）：未編輯／未確認列若撞號或分數座標對不上，絕不可亮綠
    }
    // Keep the original duplicate number and independent consistency vetoes.
    var nCnt = {};
    m.shots.forEach(function (q) {
      if (!q || q.n == null) return;
      var kn = (q.sighter ? 'Q' : 'M') + q.n;
      nCnt[kn] = (nCnt[kn] || 0) + 1;
    });
    var hasBMCore = !!(m.targetId && window.BMCore && window.BMCore.TARGETS && window.BMCore.TARGETS[m.targetId]);
    ck.rows.forEach(function (r) {
      var q = m.shots[r.i];
      if (!q || q.ed || q.okd || r.status !== 'ok') return;
      var kn = q.n != null ? (q.sighter ? 'Q' : 'M') + q.n : null;
      if (kn && nCnt[kn] > 1) {
        r.status = 'bad'; r.lt = 'lt:YdupN'; r.triConf = null;
        r.why = (r.why || []).filter(function (w) { return w !== 'lt:YdupN'; }).concat(['lt:YdupN']);
        return;
      }
      if (hasBMCore && (!soloFit({ d: q.dec, in: !!q.inner, x: q.x, y: q.y }, m.targetId) ||
          (m.mk && (r.diff > 0 || r.innerOk === false)))) {
        r.status = 'bad'; r.lt = 'lt:Yfit'; r.triConf = null;
        r.why = (r.why || []).filter(function (w) { return w !== 'lt:Yfit'; }).concat(['lt:Yfit']);
      }
    });
    if (isTP(m.targetId)) ck = TP().lights(m, ck);
    var red = 0;
    ck.rows.forEach(function (r) {
      var q = m.shots[r.i];
      if (r.orange) { r.orange = false; r.scoreFix = 1; if (!q || !q.okd) r.status = 'bad'; }
      if (r.missing && q && q.dec != null && isFinite(q.dec)) r.missing = false;
      // A cached legacy decision, an edit awaiting confirmation or an
      // unavailable consistency check is never sufficient for auto-accept.
      if (!q || (!q.okd && (!hasBMCore || q.ed || q.unc || (!q.triG && r.lt === 'lt:Gb') || (+m.lv >= 1 && (q.lt0 === 'y' || q.lt0 === 'r')) ||
          q.decCalc || q.decSub || q.rowsBack || (q.ocr && q.ocr.rowsBack)))) r.status = 'bad';
      if (r.status === 'ok') return;
      r.status = 'bad'; r.triConf = null; r.soft = 0; red++;
      if (!m.mk && q && q.dec != null) {
        var tags = r.why || (r.why = []);
        var whyRed = !hasXY(q) ? 'noxy' : (r.diff >= 0.2 || r.scoreFix) ? 'scoreWins' : 'weakRead';
        if (tags.indexOf('tgMis') < 0 && tags.indexOf(whyRed) < 0 && (whyRed !== 'weakRead' || !tags.length)) tags.push(whyRed);
      }
      if (q && q.unc && !q.okd) r.lt = r.lt || 'lt:unc';
    });
    var shortS = 0;
    (ck.series || []).forEach(function (sr) {
      sr.soft = 0;
      if (sr.status !== 'bad') return;
      if (sr.printed && !m.practice && sr.n < 10) { sr.short = 10 - sr.n; shortS++; return; } // 缺發：維持紅燈
    });
    if (ck.total && ck.total.status === 'bad') ck.total.soft = 0;
    ck.engBad = ck.bad; ck.bad = red + shortS; ck.redRows = red; ck.shortSeries = shortS;
    delete ck.near;
    return ck;
  }
  function stopAll() { if (st && st.mkJob && st.abort) st.abort(); if (V3()) try { V3().stop(); } catch (e) {} if (CB()) try { CB().stop(true); } catch (e) {} }
  /* v3.7.1（White 2026-12-07 22:10 定案）：鷹眼、槳、碳各自出燈、平行跑。合併規則在 WRSiusTriLights.mergeEngineLights（可整段替換）。
   *   兩個以上亮綠且讀值一樣（分數、X、Y、內十；區段＋發序對齊）才綠，可標 66%（3 中 2）或 100%（3 綠）；時間不同只打現行時鐘記號。
   *   舊版單一路徑、讀值不一致及未讀取的列均需確認，保留原有原因碼。
   *   列對齊：區段＋印的發序；同一發不重複輸出，某引擎同一發序出現兩次則該引擎這發不算。 */
  function CB() { return window.WRSiusCarbon || null; }
  function cbDirs() { var b = window.location.href; return { ortDir: new URL('vendor/ppocr/', b).href, modelDir: new URL('vendor/carbon/', b).href }; }
  // 離線辨識必要資源清單與前置完整性核對（sw.js 僅攔截 GET，故統一用 GET 檢查並即刻取消串流；不連雲端）
  function requiredAssets(opt) {
    opt = opt || {};
    var list = [
      'vendor/tesseract/tesseract.min.js',
      'vendor/tesseract/worker.min.js',
      'vendor/tesseract/eng.traineddata.gz'
    ];
    var usePP = opt.pp != null ? !!opt.pp : !!(window.WRSiusPP && (!window.WRSiusPP.supported || window.WRSiusPP.supported()));
    var useCB = opt.cb != null ? !!opt.cb : !!CB();
    if (usePP) {
      list.push(
        'vendor/ppocr/ort.wasm.min.js',
        'vendor/ppocr/ort-wasm-simd-threaded.wasm',
        'vendor/ppocr/PP-OCRv6_det_tiny.onnx',
        'vendor/ppocr/PP-OCRv6_rec_tiny.onnx',
        'vendor/ppocr/ppocrv6_tiny_keys.txt'
      );
    }
    if (useCB) {
      if (!usePP) list.push('vendor/ppocr/ort.wasm.min.js', 'vendor/ppocr/ort-wasm-simd-threaded.wasm');
      list.push(
        'vendor/carbon/carbon_parseq.onnx',
        'vendor/carbon/carbon_crnn.onnx',
        'vendor/carbon/carbon_slot.onnx'
      );
    }
    return list;
  }
  function checkAssets(opt) {
    opt = opt || {};
    var fetcher = opt.fetch || (typeof window.fetch === 'function' ? window.fetch.bind(window) : null);
    var baseHref = opt.baseHref || (window.location && window.location.href) || 'http://localhost/';
    var list = opt.assets || requiredAssets(opt);
    if (!fetcher) return Promise.resolve({ ok: true, missing: [], checked: [] });
    return Promise.all(list.map(function (rel) {
      var url = new URL(rel, baseHref).href;
      return Promise.resolve().then(function () {
        return fetcher(url, { method: 'GET' });
      }).then(function (r) {
        try { if (r && r.body && typeof r.body.cancel === 'function') Promise.resolve(r.body.cancel()).catch(function () {}); } catch (e) {}
        if (!r || !r.ok) return rel;
        var ct = (r.headers && typeof r.headers.get === 'function' ? (r.headers.get('content-type') || '') : '').toLowerCase();
        var cl = r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : null;
        if (cl === '0') return rel;
        if (/\.(?:onnx|wasm|gz)$/i.test(rel) && ct.indexOf('text/html') >= 0) return rel;
        return null;
      }, function () { return rel; });
    })).then(function (res) {
      var miss = res.filter(Boolean);
      return { ok: miss.length === 0, missing: miss, checked: list.slice() };
    });
  }
  var CB_WAIT = 60000; // 鷹眼＋槳讀完後，最多再等碳引擎 60 秒（逾時＝碳引擎失敗，其他引擎照常）
  var CB_RUN = 0; // v3.7.1：每次讀取一個編號；逾時回呼編號對不上就不 stop，避免誤停新的一輪
  function cbKey(sighter, pn) { return (sighter ? 'Q' : 'M') + pn; }
  function Tri() { return window.WRSiusTriLights; }
  function cbValSnap(a) {
    if (!a) return '—';
    var ds = a.d == null ? '—' : (Math.round(a.d * 10) / 10).toFixed(1);
    return ds + (a.in ? '*' : '') + (a.t ? ' ' + a.t : '') + ' ' + (a.x == null ? '—' : (Math.round(a.x * 100) / 100).toFixed(2)) + '/' + (a.y == null ? '—' : (Math.round(a.y * 100) / 100).toFixed(2));
  }
  function soloFit(a, tid) { // 交給 WRSiusTriLights.soloSrcLt 的 ISSF 對得上判斷（V-b）
    if (!a || a.d == null || a.x == null || a.y == null) return false;
    var C = window.BMCore, T = C && C.TARGETS[tid || 'ap10']; if (!T) return false;
    var s = C.scoreShot(T, a.x, a.y); return s.ring === Math.floor(a.d) && (a.d < 10 || !!a.in === !!s.inner);
  }
  function fromLt2(M, k) {
    if (!M || !M[k]) return { a: null, dup: false };
    var a = M[k];
    var out = { d: a.d, in: !!a.in, t: a.t || '', x: a.x, y: a.y };
    if (a.sf) out.sf = 1;
    return { a: out, dup: !!(a.dup && a.dup.length) };
  }
  function fromCbShot(c) {
    var T = Tri();
    if (!c) return { a: null, dup: false, lt: 'r' };
    return { a: { d: c.d, in: !!c.in, t: c.t || '', x: c.x, y: c.y }, dup: false, lt: T.carbonLt(c) };
  }
  function putSnap(q, a) {
    if (!a) return;
    q.dec = a.d; q.inner = !!a.in; if (a.t) q.t = a.t; q.x = a.x; q.y = a.y;
    if (q.ocr) { q.ocr.conflict = []; q.ocr.missing = false; }
  }
  function lt2Key(sighter, pn) { return (sighter ? 1 : 0) + ':' + pn; }
  function applyTri(q, mrg) {
    q.engLt = { hawk: mrg.src.hawk.lt, pp: mrg.src.pp.lt, cb: mrg.src.cb.lt };
    q.engVal = { hawk: mrg.src.hawk.a, pp: mrg.src.pp.a, cb: mrg.src.cb.a };
    q.triWhy = mrg.why; q.triConf = mrg.conf; q.triTMark = !!mrg.tMark; q.triUse = mrg.use || null;
    q.triG = mrg.status === 'ok' ? 1 : 0; q.triY = 0; q.triR = q.triG ? 0 : 1;
  }
  // 把三個引擎的獨立燈號對齊後，交給 mergeEngineLights（規則只寫在那一個函式）
  function cbMerge(m, cb) {
    var T = Tri();
    var info = { on: 1, g: 0, y: 0, r: 0, conf100: 0, conf66: 0, conf33: 0, mis: 0, add: 0, skipDup: 0, pnGuard: 0, hawkG: 0, ppG: 0, cbG: 0 };
    m.cbInfo = info;
    var tid = m.targetId;
    var H = m.lt2 && m.lt2.H, P = m.lt2 && m.lt2.P;
    var nUsed = { Q: {}, M: {} }, tUsed = {}, byPn = {}, byN = {}, dupRow = {}, dupN = {};
    m.shots.forEach(function (q, i) {
      var pn = q.pn != null ? q.pn : q.n;
      if (pn != null) {
        var k = cbKey(q.sighter, pn);
        (byPn[k] = byPn[k] || []).push(i);
        if (byPn[k].length > 1) dupRow[k] = 1;
      }
      if (q.n != null) {
        var kn = cbKey(q.sighter, q.n);
        (byN[kn] = byN[kn] || []).push(i);
        if (byN[kn].length > 1) dupN[kn] = 1;
        nUsed[q.sighter ? 'Q' : 'M'][q.n] = 1;
      }
      if (q.t) tUsed[q.t] = 1;
    });
    var cbm = {}, dupC = {};
    (cb && cb.shots || []).forEach(function (c) {
      var pn = c.pn != null ? c.pn : c.n; if (pn == null) return;
      var k = cbKey(c.s, pn); if (cbm[k]) dupC[k] = 1; cbm[k] = c;
    });
    var keys = {};
    Object.keys(byPn).forEach(function (x) { keys[x] = 1; });
    Object.keys(cbm).forEach(function (x) { keys[x] = 1; });
    [H, P].forEach(function (M) {
      if (!M) return;
      Object.keys(M).forEach(function (lk) {
        var p = lk.split(':'); keys[cbKey(+p[0], p[1])] = 1;
      });
    });
    // rd/side-index（White 多次指定：側邊索引決定總發數、對齊每一發）：索引上的列都要出現；索引沒有的列任何引擎都不能綠
    var IXa = window.WRSiusIndex, ix = IXa && m.sideIndex && m.sideIndex.rows && m.sideIndex.rows.length ? m.sideIndex : null, drop = {};
    if (ix) { info.ix = { sure: !!ix.sure, nS: ix.nSighter, nM: ix.nMatch, out: 0, weak: 0, drop: 0, addY: 0, addR: 0 }; ix.rows.forEach(function (r) { if (r.why === 'gap' || r.why === 'gapDrift') return; keys[cbKey(r.s, r.n)] = 1; }); }

    function evalKey(k) {
      var sighter = k.charAt(0) === 'Q', pn = k.slice(1), lk = lt2Key(sighter, pn);
      var h = fromLt2(H, lk), p = fromLt2(P, lk), c = cbm[k] ? fromCbShot(cbm[k]) : { a: null, dup: !!dupC[k], lt: 'r' };
      if (dupC[k]) c.dup = true;
      h.lt = T.soloSrcLt(h.a, h.dup, function (a) { return soloFit(a, tid); });
      p.lt = T.soloSrcLt(p.a, p.dup, function (a) { return soloFit(a, tid); });
      if (c.dup) c.lt = 'r';
      if (h.lt === 'g') info.hawkG++; if (p.lt === 'g') info.ppG++; if (c.lt === 'g') info.cbG++;
      var gk = ix ? IXa.gate(ix, sighter, pn) : null; // 'out'＝索引沒有、'weak'＝索引把握不夠、'ok'
      if (gk === 'out') [h, p, c].forEach(function (e) { if (e.lt === 'g') e.lt = 'y'; }); // 在 mergeEngineLights 之前就不能綠
      var mrg = T.mergeEngineLights(h, p, c);
      if (gk === 'out' && mrg.why !== 'R') { mrg.why = 'Yix0'; mrg.conf = null; info.ix.out++; }
      if (gk === 'weak' && mrg.status === 'ok') { mrg.status = 'bad'; mrg.why = 'Yix'; mrg.conf = null; info.ix.weak++; }
      if (mrg.status === 'ok') info.g++;
      else info.r++;
      if (mrg.conf === 100) info.conf100++; else if (mrg.conf === 66) info.conf66++; else if (mrg.conf === 33) info.conf33++;
      if (mrg.why === 'Ymis') info.mis++;
      return { sighter: sighter, pn: pn, h: h, p: p, c: c, gk: gk, mrg: mrg };
    }

    var evalMap = {};
    Object.keys(keys).forEach(function (k) { evalMap[k] = evalKey(k); });

    function demoteMrg(baseMrg, why) {
      var emptySrc = { hawk: { a: null, lt: 'r', dup: false }, pp: { a: null, lt: 'r', dup: false }, cb: { a: null, lt: 'r', dup: false } };
      return {
        status: 'bad',
        use: null,
        conf: null,
        tMark: false,
        why: why,
        src: baseMrg ? baseMrg.src : emptySrc
      };
    }

    // v4.7.6 M1/M2/M3：遍歷 m.shots 每一列，確保全列顯式定燈、絕不因 dupRow 留空放行舊綠
    m.shots.forEach(function (q, i) {
      var pn = q.pn != null ? q.pn : q.n;
      var k = pn != null ? cbKey(q.sighter, pn) : null;
      var kn = q.n != null ? cbKey(q.sighter, q.n) : null;
      var ev = k ? evalMap[k] : null;
      var mrg = ev ? ev.mrg : null;

      // M2：無鍵、同 pn 重複、或同 (sighter, n) 重複 → 一律降非綠且不覆寫原列
      if (!k || dupRow[k] || (kn && dupN[kn])) {
        if (dupRow[k] || (kn && dupN[kn])) info.skipDup++;
        applyTri(q, demoteMrg(mrg, !k ? 'YnoKey' : dupRow[k] ? 'YdupPn' : 'YdupN'));
        return;
      }

      // M3：pn !== n 錯位防護
      if (q.pn != null && q.n != null && Number(q.pn) !== Number(q.n)) {
        if (!q.sighter) {
          info.pnGuard++;
          applyTri(q, demoteMrg(mrg, 'YpnMismatch'));
          return;
        }
        // 試射：若同區已有他列的 n === Number(q.pn)（跨佔），必為錯位 → 降黃且不覆寫
        var clashK = cbKey(true, Number(q.pn));
        if (byN[clashK] && byN[clashK].length > 0) {
          info.pnGuard++;
          applyTri(q, demoteMrg(mrg, 'YpnClash'));
          return;
        }
        // 試射單段跳號：禁止盲覆寫，須原列讀值已與共識值一致才可放行綠燈
        var curSnap = { d: q.dec == null ? null : q.dec, in: !!q.inner, t: q.t || '', x: q.x == null ? null : q.x, y: q.y == null ? null : q.y };
        var anchored = !!(mrg && mrg.status === 'ok' && mrg.use && T.sameVal(curSnap, mrg.use) && (!curSnap.t || !mrg.use.t || curSnap.t === mrg.use.t));
        if (!anchored) {
          info.pnGuard++;
          applyTri(q, demoteMrg(mrg, 'YpnShift'));
          return;
        }
        applyTri(q, mrg);
        return;
      }

      if (ev.gk === 'out' && ix.sure && !q.ed) { drop[i] = IXa.packDropped(q, ev.h, ev.p, ev.c); info.ix.drop++; return; } // 索引確定沒有這一列：不列出（記在 m.ixDropped，含各引擎讀值）
      if (mrg.status === 'ok' && mrg.use) putSnap(q, mrg.use);
      else if (mrg.status === 'bad' && mrg.why === 'Y33' && mrg.use) putSnap(q, mrg.use);
      else if (mrg.status === 'bad' && mrg.why !== 'R' && mrg.use && (q.dec == null || q.x == null || q.y == null)) putSnap(q, mrg.use);
      applyTri(q, mrg);
    });

    // 補列：只補 m.shots 尚未出現的鍵，且檢查不與既有 (sighter, n) 撞號
    var adds = [];
    Object.keys(keys).forEach(function (k) {
      if (byPn[k] && byPn[k].length) return;
      var ev = evalMap[k], sighter = ev.sighter, pn = ev.pn, gk = ev.gk, mrg = ev.mrg;
      if (gk === 'out') return;
      var ixRow = ix ? IXa.has(ix, sighter, pn) : null;
      var ixHasImg = !!(ixRow && ixRow.why !== 'gap' && ixRow.why !== 'gapDrift' && (!ixRow.src || ixRow.src.length > 0));
      var byIx = !!gk && ixHasImg && !(mrg.status === 'ok' && mrg.use);
      if (!byIx && (mrg.status !== 'ok' || !mrg.use)) return;
      var src = cbm[k] || {};
      var sec = sighter ? 'Q' : 'M', n = src.n != null ? src.n : +pn;
      var knAdd = cbKey(sighter, n);
      if (dupRow[k] || byN[knAdd] || nUsed[sec][n] || (mrg.use && mrg.use.t && tUsed[mrg.use.t])) {
        if (!gk || dupRow[k] || byN[knAdd]) { info.skipDup++; return; }
        if (mrg.status === 'ok') { mrg.status = 'bad'; mrg.why = 'Yix'; mrg.conf = null; } info.ix.dupAdd = (info.ix.dupAdd || 0) + 1; byIx = true;
      }
      nUsed[sec][n] = 1; byN[knAdd] = [-1]; if (mrg.use && mrg.use.t) tUsed[mrg.use.t] = 1;
      var q2 = { n: n, sighter: sighter, dec: null, inner: false, t: '', x: null, y: null, ocr: { reads: 0, conflict: [], missing: false }, cbAdd: 1 };
      if (String(pn) !== String(n)) q2.pn = isNaN(+pn) ? pn : +pn;
      if (mrg.use) putSnap(q2, mrg.use); else q2.ocr.missing = true;
      q2.ixAdd = byIx ? 1 : 0; if (byIx) info.ix[mrg.use && mrg.status === 'ok' ? 'addY' : 'addR']++;
      applyTri(q2, mrg);
      adds.push(q2); info.add++;
    });

    if (ix) { m.ixDropped = m.shots.map(function (q, i) { return drop[i]; }).filter(Boolean); m.shots = m.shots.filter(function (q, i) { return !drop[i]; }); }
    if (adds.length) {
      m.shots = m.shots.concat(adds);
      var sg = m.shots.filter(function (q) { return q.sighter; }), mt = m.shots.filter(function (q) { return !q.sighter; });
      var sortByN = function (a, b) { return (a.n == null ? 1e9 : a.n) - (b.n == null ? 1e9 : b.n); };
      m.shots = sg.sort(sortByN).concat(mt.sort(sortByN));
    }
    return m;
  }
  // 三引擎進度（鷹眼、槳、碳）：p 0–1，s：wait／run／done／fail
  var ENG = ['hawk', 'pp', 'cb'], ENG_T = { hawk: 'sius.eng_hawk', pp: 'sius.eng_pp', cb: 'sius.eng_cb' };
  function engReset(my) { my.eng = { hawk: { p: 0, s: 'run' }, pp: { p: 0, s: 'wait' }, cb: { p: 0, s: CB() ? 'wait' : 'fail' } }; }
  function engSet(my, k, p, s) {
    if (!my || !my.eng || !my.eng[k]) return; var e = my.eng[k];
    if (e.s === 'done' || e.s === 'fail') { if (s !== 'done' && s !== 'fail') return; }
    if (p != null && isFinite(p)) e.p = Math.max(e.p, Math.min(1, p)); if (s) e.s = s; if (s === 'done') e.p = 1;
    if (st === my) engDraw();
  }
  function engDraw() {
    if (!built || !st || !st.eng) return; var box = $('siusEng'); if (!box) return;
    var sum = 0;
    ENG.forEach(function (k) {
      var e = st.eng[k], row = box.querySelector('[data-k="' + k + '"]'); if (!row) return;
      var p = e.s === 'fail' ? 1 : e.p; sum += p;
      row.className = 'sius-er ' + e.s;
      row.querySelector('i').style.width = Math.round((e.s === 'fail' ? 0 : e.p) * 100) + '%';
      row.querySelector('em').textContent = e.s === 'done' ? wrT('sius.eng_done') : e.s === 'fail' ? wrT('sius.eng_fail') : e.s === 'wait' ? wrT('sius.eng_wait') : Math.round(e.p * 100) + '%';
    });
    var all = sum / ENG.length;
    $('siusPbar').style.width = Math.round(all * 100) + '%';
    $('siusPtx').textContent = wrT('sius.ocr_all', [Math.round(all * 100), st.files.length]);
  }
  var NA = function () { return '<span class="na">' + esc(wrT('sius.not_shot')) + '</span>'; };
  var PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/></svg>';
  var HAT = '<svg viewBox="0 0 22 27" aria-hidden="true"><path class="pp" d="M2 1.5h18v22.5l-3-1.8-3 1.8-3-1.8-3 1.8-3-1.8-3 1.8z"/><path class="ln" d="M5.5 6h11"/><path class="ln2" d="M5.5 10h11M5.5 13.5h11M5.5 17h7"/></svg>';
  App.siusHat = HAT;

  /* ---------- 入口：分析頁拍照按鈕列的「小白單」 → 小白單畫面（不清掉正在看的那張） ---------- */
  var btn = $('anaSiusBtn');
  if (btn) btn.onclick = function () { if (App.anaPopClose) App.anaPopClose(); App.showTab('sius'); };

  // st：{ model, ck, sel, recId, files:[File], urls:[], passes:[], fbPasses:[], tgUser, edits:{}, subEd:{}, totEd, metaEd:{}, log:[], busy, cancel, gunAsked, timing, cur, scope }
  var root = $('siusRoot'), built = false, st = null;
  var view = (function () { try { return store.get('wr_sius_view') === 'v' ? 'v' : 'h'; } catch (e) { return 'h'; } })(); // 橫式／直式：記住
  var dir8 = true; // 方向欄：8 方向（預設）／12 點鐘；不記憶（White 指定）
  var isImg = function (f) { return /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name || ''); };
  var heic = function (f) { return App.pickIsHeic ? App.pickIsHeic(f) : /heic|heif/i.test((f.type || '') + (f.name || '')); };
  function onFiles() {
    var fs = Array.prototype.slice.call(this.files || []); this.value = '';
    var ok = fs.filter(function (f) { return isImg(f) && !heic(f); }), bad = fs.filter(function (f) { return ok.indexOf(f) < 0; });
    if (bad.length) { if (bad.some(heic)) alert(wrT('app.this_photo_is_in_heic')); else App.toast(wrT('app.is_not_a_photo', [bad[0].name || wrT('app.this_file')])); }
    if (!ok.length) return;
    if (!st) fresh();
    // 已經有一張讀好的小白單（或打開的是舊紀錄）→ 三隻寶寶＝開一張新的；還在同一張（沒存）時用「再加一張」
    if (st.model && (st.recId || !st.files.length || st.saved)) fresh();
    App.showTab('sius'); queueFiles(ok);
  }
  /* v3.1.0（White 2026-11-27 指定）：拍完→確定後先不讀，照片排在上面（可以再拍／再加、點 × 拿掉），按「開始分析」才一起讀。
   *   同一張單多拍幾次或整張＋分段拍都可以，越多張越準；最少 1 張。 */
  function queueFiles(fs) {
    build(); if (!st) fresh();
    if (st.busy || st.recId) return;
    fs.forEach(function (f) { st.files.push(f); try { st.urls.push(URL.createObjectURL(f)); } catch (e) { st.urls.push(''); } });
    if (tpRec()) {
    if (window.WRSiusX && WRSiusX.prewarmFiles) try { WRSiusX.prewarmFiles(fs); } catch (e) {}
    if (window.WRSiusPP && WRSiusPP.warm) try { WRSiusPP.warm(); } catch (e) {}
    if (CB() && CB().warm) try { CB().warm(cbDirs()); } catch (e) {} // v3.7.1：碳引擎模型（約 15 MB）也先載
    }
    st.sel = null; xbHoldOn(); render();
    toast(wrT('sius.queued', [st.files.length - (st.nDone || 0)]), 2600);
  }
  function startAnalysis() { if (!st || st.busy) return; var n0 = st.nDone || 0; if (st.files.length <= n0) { toast(wrT('sius.need_photo'), 2400); return; } xbGo(); addFiles(null); }
  function dropPhoto(i) { if (!st || st.busy || i < (st.nDone || 0)) return; try { URL.revokeObjectURL(st.urls[i]); } catch (e) {} st.files.splice(i, 1); st.urls.splice(i, 1); render(); }
  function fresh() {
    if (st && st.busy) { st.cancel = true; stopAll(); }
    freeUrls();
    st = { model: null, ck: null, sel: null, recId: null, files: [], urls: [], passes: [], fbPasses: [], ppPasses: [], tgUser: null, edits: {}, subEd: {}, totEd: null, metaEd: {}, log: [], busy: false, cancel: false, gunAsked: false, timing: null, cur: 0, scope: 'all', t0: Date.now(), nDone: 0, carbon: null, eng: null };
    var a = $('siusAsk'); if (a) a.remove();
    xbHoldOn();
  }

  /* ---------- 畫面骨架（第一次進小白單畫面時建立） ---------- */
  function build() {
    if (built) return; built = true;
    root.innerHTML =
      '<div class="x-head"><div class="x-title"><svg class="nv-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h11v17l-2.2-1.4-2.2 1.4-2.2-1.4-2.2 1.4-2.2-1.4z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/></svg><span><b>' + esc(wrT('sius.title_short')) + '</b><small>' + esc(wrT('sius.v3_sub')) + '</small></span></div>' +
        '<span class="x-hbtn"><button type="button" class="wr-pill sius-trash" id="siusClear" hidden aria-label="' + esc(wrT('sius.clear')) + '" title="' + esc(wrT('sius.clear')) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l1 12.2h9L17.5 7M10.3 10.5v5.6M13.7 10.5v5.6"/></svg></button>' +
        '<button type="button" class="wr-pill" id="siusNew" hidden>' + esc(wrT('sius.new')) + '</button></span></div>' +
      '<div class="sius-photos" id="siusPhotos" hidden></div>' +
      '<div class="sius-prog" id="siusProg" hidden role="status" aria-live="polite"><div class="sius-pbar"><i id="siusPbar"></i></div><span id="siusPtx"></span><button type="button" class="wr-pill" id="siusStop">' + esc(wrT('sius.ocr_cancel')) + '</button>' +
        '<div class="sius-eng" id="siusEng">' + ENG.map(function (k) { return '<div class="sius-er wait" data-k="' + k + '"><b>' + esc(wrT(ENG_T[k])) + '</b><span class="sius-eb"><i></i></span><em></em></div>'; }).join('') + '</div></div>' +
      '<div class="sius-gun" id="siusGun" hidden>' +
        '<div class="sius-tg wr-seg" id="siusTg" role="radiogroup" aria-label="' + esc(wrT('sius.target_type')) + '"><button type="button" role="radio" data-v="ar10">' + esc(wrT('core.10m_air_rifle')) + '</button><button type="button" role="radio" data-v="ap10">' + esc(wrT('core.10m_air_pistol')) + '</button><button type="button" role="radio" data-v="r50">' + esc(wrT('core.50m_rifle_3p')) + '</button></div>' +
        '<p class="sius-gnote" id="siusGnote"></p><p class="sius-warn" id="siusWarn" role="alert" hidden>' + esc(wrT('sius.gun_pistol_warn')) + '</p>' +
      '</div>' +
      '<div id="siusBody"></div>' +
      '<div class="sius-scrim" id="siusScrim" hidden></div><div class="sius-edit" id="siusEdit" hidden></div>' +
      '<div class="sius-bar" hidden><button type="button" class="sius-nav" id="siusPrev" aria-label="' + esc(wrT('sius.prev_problem')) + '">‹</button><span class="sius-cnt" id="siusCnt" aria-live="polite"></span><button type="button" class="sius-nav" id="siusNext" aria-label="' + esc(wrT('sius.next_problem')) + '">›</button><button type="button" class="sius-save" id="siusSave">' + esc(wrT('sius.save')) + '</button>' +
        '<button type="button" class="sius-fixred" id="siusFixRed" hidden>' + esc(wrT('sius.fix_red')) + '</button><button type="button" class="sius-ignred" id="siusIgnRed" hidden>' + esc(wrT('sius.ignore_save')) + '</button></div>';
    ['siusCam', 'siusPick', 'siusFile'].forEach(function (id) { var i = $(id); if (i) i.onchange = onFiles; });
    $('siusStop').onclick = function () { if (!st || !st.busy) return; st.cancel = true; if (st.abort) st.abort(); stopAll(); };
    $('siusClear').onclick = function () { if (!st || st.busy) return; ask(wrT('sius.clear_q'), function () { fresh(); render(); }); }; // v3.0.2：垃圾桶＝清除這次資料（先確認）
    $('siusScrim').onclick = function () { if (!st) return; st.sel = null; render(); }; // v3.0.2：點外面收回
    $('siusNew').onclick = function () { if (st && st.model && !st.recId && !st.saved) ask(wrT('sius.new_q'), function () { fresh(); render(); }); else { fresh(); render(); } };
    $('siusTg').querySelectorAll('button').forEach(function (b) { b.onclick = function () { if (st.busy || mkSwitch(b.dataset.v)) return; st.tgUser = b.dataset.v; if (st.model) { st.model.targetId = b.dataset.v; st.model.gun.unverified = unvOf(b.dataset.v); } recheck(); }; });
    $('siusPrev').onclick = function () { step(-1); }; $('siusNext').onclick = function () { step(1); };
    $('siusSave').onclick = function () { save(); };
    $('siusFixRed').onclick = function () { openRed(); };
    $('siusIgnRed').onclick = function () { ignoreSave(); };
  }
  function defTg() { var a = App.acur; return a && (a.targetId === 'ap10' || a.targetId === 'ar10' || a.targetId === 'r50') ? a.targetId : 'ar10'; }
  function freeUrls() { if (st && st.urls) st.urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} }); }
  // open(rec)：rec＝分析頁的小白單紀錄（重新核對／修改）；沒給＝開一張新的。都會切到小白單畫面
  function open(rec) {
    build(); fresh();
    if (rec) {
      st.model = S.fromRecord(rec);
      // 雙子 PR #54 第 5 則：還原失敗（無效模型）就不當成已開啟的紀錄。
      var bridge = window.WRSiusMakoto;
      if (bridge && typeof bridge.restore === 'function') {
        if (!bridge.restore(st.model, rec)) st.model = null;
      } else if (st.model && ((rec.sius && rec.sius.rep && rec.sius.rep.eng === 'Makoto.1') ||
          (st.model.shots || []).some(function (q) { return q && /^mk1:/.test(q.why0 || ''); }))) {
        // Without restore, never reconstruct this record through a legacy reader.
        st.model = null; toast(wrT('sius.mk_unavailable'), 3600);
      }
      if (st.model) { st.recId = rec.id; st.tgUser = rec.targetId; }
      var si = rec.sius || {}; if (st.model && si.athlete) st.model.athlete = si.athlete; if (st.model && si.lane) st.model.lane = si.lane; if (st.model && si.rep) st.rep0 = si.rep;
    }
    if (App.curTab !== 'sius') App.showTab('sius'); else recheck();
    window.scrollTo(0, 0);
  }
  function close() { if (st && st.busy) { st.cancel = true; stopAll(); } if (App.curTab === 'sius') App.showTab('analysis'); }
  function recheck() { if (!st) fresh(); var rdR0 = (window.performance && performance.now) ? performance.now() : Date.now(); st.ck = st.model ? CHK(st.model) : null; try { if (window.__rdLog && window.__rdLog.cur) { var rdC = window.__rdLog.cur; (rdC.spans = rdC.spans || []).push({ name: 'appRecheck', t0: Math.round(rdR0), t1: Math.round(performance.now()), ms: Math.round(performance.now() - rdR0) }); rdC.recheckEnd = Math.round(performance.now()); } } catch (e) {} render(); }
  App.renderSius = function () { build(); if (st && tpRec() && window.WRSiusX && WRSiusX.warm) try { WRSiusX.warm(); } catch (e) {} if (!st) fresh(); recheck(); };

  /* ---------- 照片 → v3.0 beta 引擎（M6b＋補漏）→ 合併 ---------- */
  function addFiles(fs) {
    build(); if (!st) fresh();
    if (st.busy || st.recId) return;
    if (fs) fs.forEach(function (f) { st.files.push(f); try { st.urls.push(URL.createObjectURL(f)); } catch (e) { st.urls.push(''); } });
    var base = st.nDone || 0; fs = st.files.slice(base); if (!fs.length) return;
    st.busy = true; st.cancel = false; st.sel = null;
    var is3p = isTP(st.tgUser || defTg());
    $('siusEng').hidden = !is3p;
    if (is3p) engReset(st); else st.eng = null;
    render();
    if (is3p) prog(0.02, 'load');
    var my = st, opt = {
      imgBase: base, targetId: st.tgUser || undefined, prior: st.passes.slice(),
      cancelled: function () { return my.cancel || st !== my; },
      onProgress: function (p, ph) { if (st === my) prog(p, ph); },
      onPPState: function (k, p) { engSet(my, 'pp', p, k === 'run' ? 'run' : k === 'done' ? 'done' : k === 'fail' ? 'fail' : null); }
    };
    var R3 = tpRec(); if (R3) { run3P(R3, my, opt); return; } // v4.1.0：三姿單＋研發模組已交付 → 交給三姿辨識（不跑 10 米三引擎）
    if (!is3p) { runMakoto(my); return; }
    // Retain the legacy reader for three-position installs without the plug-in.
    var eng = V3() && window.WRSiusX ? V3() : null; // v3.6.0：老眼（WRSiusOCR）拿掉，沒有主引擎就不能讀
    if (!eng) { done(new Error('OCR')); return; }
    var fin = false; my.abort = function () { done({ cancel: true }); };
    // 前置離線資源完整性核對：必要模型或執行檔缺失時直接阻擋，不放行進空白／殘缺編輯頁
    checkAssets().then(function (ar) {
      if (fin || st !== my || my.cancel) return;
      if (!ar.ok) {
        var names = ar.missing.map(function (p) { return p.split('/').pop(); }).join(', ');
        var err = new Error(wrT('sius.missing_assets', [names]));
        err.missingAssets = ar.missing;
        done(err);
        return;
      }
      runThreeEngines();
    }, function (e) { if (st === my) done(e); });
    function runThreeEngines() {
    // rd/side-index：鷹眼第一步先排側邊索引（整張單的全部照片；主執行緒、不用模型），讀完跟三引擎一起等
    var ixT0 = Date.now(), ixP = !window.WRSiusIndex ? Promise.resolve(null) : window.WRSiusIndex.build(my.files.slice(), {}).then(function (ix) { ix.wallMs = Date.now() - ixT0; return ix; }, function (e) { return { rows: [], flags: ['err:' + String(e && e.message || e).slice(0, 60)] }; });
    opt.sideIndex = ixP;
    var p = eng.run(fs, opt);
    // v3.7.1：碳引擎同時讀（整張單的全部照片；加照片時重讀全部）。失敗或逾時＝這次沒有碳引擎的結果，其他引擎照常
    var cbT0 = Date.now(), cbErr = null, cbRun = ++CB_RUN; my.cbRun = cbRun;
    var cbP = !CB() ? Promise.resolve(null) : (function () {
      engSet(my, 'cb', 0.01, 'run');
      var o = cbDirs(); o.cancelled = opt.cancelled; o.onProgress = function (q) { if (my.cbRun === cbRun) engSet(my, 'cb', q, 'run'); };
      return CB().run(my.files.slice(), o).then(function (r) { if (my.cbRun === cbRun) engSet(my, 'cb', 1, 'done'); return r; }, function (e) { cbErr = String(e && e.message || e).slice(0, 80); if (my.cbRun === cbRun) engSet(my, 'cb', 0, 'fail'); return null; });
    })();
    var bothP = Promise.all([p, ixP]).then(function (pr) { my.sideIndex = pr[1] && pr[1].rows && pr[1].rows.length ? pr[1] : null; my.ixErr = pr[1] && !my.sideIndex ? (pr[1].flags || []).join(',') : null; return pr[0]; }).then(function (res) {
      engSet(my, 'hawk', 1, 'done'); engSet(my, 'pp', 1, res && res.ppPasses && res.ppPasses.length ? 'done' : 'fail');
      var to = null;
      return Promise.race([cbP, new Promise(function (r) { to = setTimeout(function () { if (CB_RUN !== cbRun || my.cbRun !== cbRun) { r(null); return; } if (!cbErr) cbErr = 'timeout'; engSet(my, 'cb', 0, 'fail'); try { if (CB()) CB().stop(true); } catch (e) {} r(null); }, CB_WAIT); })]).then(function (cb) {
        clearTimeout(to); return { res: res, cb: (CB_RUN !== cbRun || (my.eng && my.eng.cb.s === 'fail')) ? null : cb };
      });
    });
    bothP.then(function (both) {
      var res = both.res;
      if (st !== my || fin) return; fin = true; my.abort = null;
      my.carbon = both.cb || null; my.cbMs = both.cb ? Date.now() - cbT0 : null; my.cbErr = both.cb ? null : cbErr;
      if (my.cancel) { done({ cancel: true }); return; }
      var nP0 = my.passes.length, nF0 = my.fbPasses.length, nQ0 = (my.ppPasses || []).length;
      my.passes = my.passes.concat(res.passes || []); my.fbPasses = my.fbPasses.concat(res.fbPasses || []); my.ppPasses = (my.ppPasses || []).concat(res.ppPasses || []); // v3.1.4 混合引擎
      my.busy = false; my.nDone = my.files.length; my.skipped = res.timing && res.timing.skipped || 0; // 完成後保留熱啟動 worker 池，僅取消／錯誤時才 stopAll()
      var tb = Date.now(), rdP0 = (window.performance && performance.now) ? performance.now() : Date.now(); try { if (window.__rdLog && window.__rdLog.cur) window.__rdLog.cur.syncTag = 'engineCheck'; } catch (e) {}
      var m = buildModel(my.passes, my.fbPasses, my.ppPasses);
      my.timing = res.timing ? JSON.parse(JSON.stringify(res.timing)) : null; if (my.timing) my.timing.build = Date.now() - tb; else my.timing = { total: Date.now() - my.t0 };
      my.timing.n = my.files.length; my.timing.cb = my.carbon ? { ms: my.cbMs, eng: my.carbon.timing && my.carbon.timing.totalMs || null, v: my.carbon.version || '' } : { err: my.cbErr || 'none' }; if (m.cbInfo) my.timing.cbMerge = m.cbInfo;
      try { if (window.__rdLog && window.__rdLog.cur) { var rdC = window.__rdLog.cur; (rdC.spans = rdC.spans || []).push({ name: 'appBuild', t0: Math.round(rdP0), t1: Math.round(performance.now()), ms: Math.round(performance.now() - rdP0) }); rdC.runEnd = Math.round(performance.now()); if (res.timing) rdC.engineTiming = JSON.parse(JSON.stringify(res.timing)); else rdC.engineTiming = rdC.engineTiming || {}; if (my.timing && my.timing.cb) rdC.engineTiming.cb = my.timing.cb; } } catch (e) {}
      if (!m.shots.length) { my.passes.splice(nP0); my.fbPasses.splice(nF0); if (my.ppPasses) my.ppPasses.splice(nQ0); my.files.splice(base); my.urls.splice(base).forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} }); my.nDone = base; my.model = my.model && my.model.shots.length ? my.model : null; recheck(); toast(wrT('sius.ocr_none'), 4200); return; }
      my.model = m; my.sel = null; my.cur = 0; recheck();
      toast(my.ck.bad ? wrT('sius.read_ok', [my.ck.nSighter, my.ck.nMatch, PROB(m, my.ck).length]) : wrT('sius.read_ok_all', [my.ck.nSighter, my.ck.nMatch]), 3600);
      if (!my.tgUser && !my.gunAsked && !(m.gun && m.gun.sure)) askGun(); else gunFlow();
    }, function (e) { if (st !== my) return; done(e); });
    } // end runThreeEngines
    function done(e) {
      if (fin) return; fin = true; my.abort = null;
      my.busy = false; stopAll(); // v3.1.0：取消／失敗時照片留著（還沒讀），可以再按「開始分析」
      if (st === my) render();
      if (e && e.cancel || my.cancel) toast(wrT('sius.cancelled'), 2400);
      else toast(wrT('sius.ocr_fail', [String(e && e.message || e).slice(0, 80)]), 5200);
    }
  }
  /* v4.1.0 研發模組接口：三姿小白單辨識（WR3P.register('sius', impl)；impl.run(files, opt) → Promise<model>，格式見 threepos.js 開頭）。
   * 使用者選了 50 米步槍三姿（或分析頁目前就是 50 米）才走這條；讀完照樣套使用者改過的地方、照樣過 uiLights → WR3P.lights（未確認為紅燈）。 */
  /* Makoto.1 只讀一張實體成績單的 10m 印刷列。三姿及舊紀錄維持原路。 */
  function mkNotice(m) {
    var codes = m.mk.warnings || [], rows = [];
    if (codes.indexOf('headerUnavailable') >= 0) rows.push(wrT('sius.mk_header_unavailable'));
    if (m.mk.retake.length) rows.push(wrT('sius.mk_retake', [m.mk.retake.join(LSEP())]));
    if (codes.indexOf('duplicatePhotos') >= 0) rows.push(wrT('sius.mk_repeat'));
    if (codes.indexOf('checkTotals') >= 0 || codes.indexOf('unpairedControls') >= 0) rows.push(wrT('sius.mk_totals'));
    if (codes.indexOf('retake') >= 0 && !m.mk.retake.length) rows.push(wrT('sius.mk_quality'));
    return rows.length ? '<div class="sius-xmiss" role="note"><small>' + esc(rows.join(' ')) + '</small></div>' : '';
  }
  function mkLabel(v) { return Object.is(v, -0) ? '-0.00' : f2(v); }
  // The row preview is transient. No bitmap or URL is added to the record.
  function mkShowSource(q) {
    var btn = $('siusMkCrop'), region = q.mk && q.mk.region;
    if (!btn || !region || !st || !st.urls[region.photo]) return;
    var canvas = btn.querySelector('canvas'), img = new Image(), owner = st;
    var url = owner.urls[region.photo], box = region.bbox;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return;
    var x = Math.max(0, Math.floor(box[0])), y = Math.max(0, Math.floor(box[1]));
    var w = Math.min(region.width, Math.ceil(box[2])) - x, h = Math.min(region.height, Math.ceil(box[3])) - y;
    if (w <= 0 || h <= 0) return;
    img.onload = function () {
      if (st !== owner || !btn.isConnected || owner.urls[region.photo] !== url ||
          img.naturalWidth !== region.width || img.naturalHeight !== region.height) return;
      var top = Math.max(0, Math.floor(y-h*.18)), btm = Math.min(region.height, Math.ceil(y+h*1.18));
      var scale = Math.min(1,1800/w,360/(btm-top));
      canvas.width = Math.max(1,Math.round(w*scale));
      canvas.height = Math.max(1,Math.round((btm-top)*scale));
      var ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img,x,top,w,btm-top,0,0,canvas.width,canvas.height);
      btn.hidden = false;
      btn.onclick = function () {
        var zoom = btn.classList.toggle('zoom');
        btn.setAttribute('aria-pressed',String(zoom));
        void btn.scrollWidth;
        btn.scrollLeft = zoom ? Math.max(0,(btn.scrollWidth-btn.clientWidth)/2) : 0;
      };
    };
    img.src = url;
  }
  function mkCleanNumber(value, places) {
    var s = String(value).trim().replace(/,/g,'.').replace(/[−–—]/g,'-');
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(s) || s.indexOf('.')>=0 && s.split('.')[1].length>places) return null;
    return num(s);
  }
  function mkRedScore(value, integer) {
    var s = String(value).trim(), inner = /\*$/.test(s);
    var d = mkCleanNumber(s.replace(/\*$/,'').trim(),1);
    if (d == null || d<0 || d>10.9 || integer && !Number.isInteger(d)) return null;
    return {dec:d,inner:inner};
  }
  function runMakoto(my) {
    var job, headerJob, previous = { model:my.model, ck:my.ck, nDone:my.nDone, timing:my.timing, cur:my.cur };
    var begin = performance.now(), fileCount = my.files.length;
    function current() { return st === my && my.mkJob === job && !my.cancel; }
    function progress(e) {
      if (!current()) return;
      var done = Math.max(0, Math.min(fileCount, e.done || 0));
      $('siusPbar').style.width = (e.phase === 'check' ? 96 : Math.round(90 * done / fileCount)) + '%';
      $('siusPtx').textContent = e.phase === 'check' ? wrT('sius.mk_check') : wrT('sius.mk_progress', [done, fileCount]);
    }
    function release() {
      my.mkJob = null; my.eng = null; my.abort = null; my.busy = false;
    }
    function failed(e) {
      if (st !== my || my.mkJob !== job) return;
      var cancelled = e && e.code === 'cancelled' || my.cancel;
      release();
      Object.assign(my, previous); render();
      if (cancelled) { toast(wrT('sius.cancelled'), 2400); return; }
      var code = e && e.code;
      var msg = code === 'input' && Number.isInteger(e.photo) ? wrT('sius.mk_bad_input', [e.photo+1]) :
        code === 'unreadable' ? wrT('sius.ocr_none') :
        code === 'editing' ? wrT('sius.mk_keep_edits') :
        code === 'capability' ? wrT('sius.mk_unsupported') :
        code === 'integrity' || code === 'assets' ? wrT('sius.mk_missing_assets') : wrT('sius.mk_failed');
      toast(msg, 5400);
    }
    my.eng = null; my.mkJob = job;
    $('siusEng').hidden = true; progress({done:0});
    if (!window.WRMakoto || !bridgeReady()) { failed({code:'assets'}); return; }
    try {
      job = window.WRMakoto.start(my.files, { progress:progress });
      my.mkJob = job;
      my.abort = function () { if (headerJob) headerJob.cancel(); job.cancel(); failed({code:'cancelled'}); };
    } catch (err) { failed(err); return; }
    job.done.then(async function (result) {
      if (!current()) return;
      var m, hdr;
      try {
        if (result.rows.length && result.paperBands) {
          $('siusPtx').textContent = wrT('sius.mk_heading');
          try {
            headerJob = window.WRSiusHeader.start(result.paperBands);
            hdr = await headerJob.done;
          } catch (e) { hdr = { warnings:['unavailable'] }; }
          delete result.paperBands; // Never persist normalized crops.
        }
        if (!current()) return;
        m = window.WRSiusMakoto.fromResult(result, my.tgUser, hdr);
        var beforeEdits = jclone(m);
        window.WRSiusMakoto.preserve(previous.model, applyEd(m));
        my.ck = CHK(m); my.model = m; my.nDone = fileCount; my.cur = 0;
        my.timing = { total:Math.round(performance.now() - begin), n:fileCount };
        my.busy = false; render(); my.mkRaw = beforeEdits;
      } catch (err) { failed(err); return; }
      release();
      var n = PROB(m, my.ck).length;
      toast(n || result.review_required ? wrT('sius.mk_checked', [my.ck.nSighter, my.ck.nMatch]) :
        wrT('sius.read_ok_all', [my.ck.nSighter, my.ck.nMatch]), 3600);
      if (!my.tgUser && !my.gunAsked && !m.gun.sure) askGun(); else gunFlow();
    }, failed);
  }
  // The three-position ticket must be read by its own reader. Never just
  // relabel the 10m rows after the identification dialogue.
  function mkSwitch(g) {
    if (g !== 'r50' || !st || !st.model || !st.model.mk) return false;
    if (st.recId || !st.files.length || Object.keys(st.edits).length ||
        Object.keys(st.subEd).length || st.totEd || Object.keys(st.metaEd).length) {
      toast(wrT('sius.mk_new_session'), 4000); return true;
    }
    var prior = st.tgUser; st.tgUser = g;
    var engine = tpRec();
    if (!engine) { st.tgUser = prior; toast(wrT('sius.mk_missing_assets'), 4000); return true; }
    st.nDone = 0; st.sel = null; st.timing = null; st.model = null; st.ck = null;
    addFiles(null); return true;
  }

  function tpRec() { var g = st.tgUser || defTg(); return isTP(g) && TP().get('sius') && typeof TP().get('sius').run === 'function' ? TP().get('sius') : null; }
  function run3P(R3, my, opt) {
    var fin = false; my.abort = function () { end({ cancel: true }); };
    function end(e) { if (fin) return; fin = true; my.abort = null; my.busy = false; if (st === my) render(); if (e && e.cancel || my.cancel) toast(wrT('sius.cancelled'), 2400); else toast(wrT('sius.ocr_fail', [String(e && e.message || e).slice(0, 80)]), 5200); }
    var p; try { p = Promise.resolve(R3.run(my.files.slice(), opt)); } catch (e) { p = Promise.reject(e); }
    p.then(function (m) {
      if (st !== my || fin) return;
      if (my.cancel) { end({ cancel: true }); return; }
      if (!m || !m.shots || !m.shots.length) { end(new Error(wrT('sius.ocr_none'))); return; }
      fin = true; my.abort = null; my.busy = false; my.nDone = my.files.length;
      m.targetId = 'r50'; m.gun = Object.assign({ id: 'r50', auto: true, sure: true }, m.gun || {}, { unverified: true }); m.eng3p = { id: R3.id || '', v: R3.version || '' };
      my.model = applyEd(m); my.tgUser = my.tgUser || 'r50'; my.sel = null; my.cur = 0; recheck();
      toast(wrT('sius.read_ok', [my.ck.nSighter, my.ck.nMatch, PROB(my.model, my.ck).length]), 3600);
      gunFlow('r50');
    }, function (e) { if (st === my) end(e); });
  }
  function prog(p, phase) { // v3.7.1：這是鷹眼（v3 主流程）的進度；整體進度＝三個引擎的平均（engDraw）
    if (!built || !st) return;
    if (st.eng) { engSet(st, 'hawk', Math.min(0.99, p / 0.9), 'run'); return; }
    $('siusPbar').style.width = Math.round(p * 100) + '%';
    $('siusPtx').textContent = phase === 'load' ? wrT('sius.ocr_load') : phase === 'pp' ? wrT('sius.ocr_pp') : wrT('sius.ocr_read', [Math.round(p * 100), st.files.length]);
  }
  function keyOf(q) { return (q.sighter ? 'Q' : 'M') + q.n; }
  // 讀法合併成模型（v3.0 beta：M6b 為主＋現有引擎補紅燈／沒讀到的發），再套上使用者已經改過的地方（加照片重新合併時不會把手改的蓋掉）
  function buildModel(passes, fbPasses, ppPasses) {
    var m = V3() && XC() ? V3().build(passes, fbPasses || [], { targetId: st.tgUser || undefined }, ppPasses || st.ppPasses || []) : S.merge(passes, { targetId: st.tgUser || undefined });
    tpGuess(m);
    if (!st.tgUser && !m.gun.id) { m.targetId = defTg(); m.gun.unverified = unvOf(m.targetId); }
    if (st.sideIndex) m.sideIndex = st.sideIndex;
    if (st.carbon || m.sideIndex) cbMerge(m, st.carbon); // v3.7.1：三引擎各自燈號後交給 mergeEngineLights（先拼，再套使用者改過的地方）
    return applyEd(m);
  }
  function applyEd(m) { // 套上使用者已經改過的地方（v4.1.0 從 buildModel 拆出來，三姿辨識模組也用）
    m.shots = m.shots.filter(function (q) {
      var e = st.edits[keyOf(q)]; if (!e) return true; if (e.del) return false;
      for (var f in e) { q[f] = e[f]; if (q.ocr) { q.ocr.conflict = (q.ocr.conflict || []).filter(function (c) { return c !== f; }); q.ocr.missing = false; } }
      return true;
    });
    for (var k in st.subEd) { while (m.subs.length <= +k) m.subs.push(null); m.subs[+k] = { dec: st.subEd[k].dec, inner: st.subEd[k].inner }; }
    if (st.totEd) m.total = { dec: st.totEd.dec, inner: st.totEd.inner };
    for (var f2k in st.metaEd) m[f2k] = st.metaEd[f2k];
    return m;
  }
  // 測試期回報：記下每一次修改（從什麼改成什麼）
  function logEd(what, from, to) { if (!st) return; if (st.log.length < 400) st.log.push({ k: what, from: from == null ? null : from, to: to == null ? null : to, at: Date.now() - st.t0 }); }
  function edit(q, f, v) {
    logEd((q.n != null ? keyOf(q) : '?') + '.' + f, q[f], v);
    if (q.mk) { q.man = 0; var mkKey = keyOf(q); (st.edits[mkKey] = st.edits[mkKey] || {}).man = 0; }
    q[f] = v; q.ed = 1; q.okd = 0; // v3.0.2：改了值就要再按一次「保存」才算綠燈
    if (f === 'dec' || f === 'inner') { q.decCalc = 0; q.decSub = 0; q.subAcc = 0; if (q.n != null) { var kd = keyOf(q); (st.edits[kd] = st.edits[kd] || {}).decCalc = 0; st.edits[kd].decSub = 0; st.edits[kd].subAcc = 0; } } // v3.4.7：自己改了分數＝不再是「照收建議值」 // v3.1.0：自己填的分數不再加底線
    if (q.ocr) { q.ocr.conflict = (q.ocr.conflict || []).filter(function (c) { return c !== f && !(f === 'inner' && c === 'dec'); }); q.ocr.missing = false; }
    if (q.n != null) { var k = keyOf(q); (st.edits[k] = st.edits[k] || {})[f] = v; st.edits[k].ed = 1; st.edits[k].okd = 0; }
  }

  /* ---------- 看不出是什麼靶：寶寶對話框 v1（White 2026-11-27 指定；概念圖 v296_bubble/bubble_v1.html） ----------
   * 寶寶嵌在泡泡左下角（黑眼睛、不加白色反光）、會眨眼、頭上跳紅色問號、眼睛往右上方的選項看；顏色跟目前主題。
   * 選項：10米空氣手槍／10米空氣步槍／50米步槍（50米灰色、標「施工中」、不能選）；從格式猜到的（整數＝手槍、小數＝步槍）排第一個並標「看起來像」。
   * 槍的線稿＝白幻仔自繪（照 ISSF 比賽槍型的外形特徵描，非描摹任何受版權保護的圖片）。 */
  var IGUN = {
    ap10: '<svg viewBox="0 0 100 58" aria-hidden="true"><path d="M27 13 H95 V19.5 H27 Z"/><path d="M90 13 V8.5 H93.5 V13"/><path d="M27 13 V8 H37 V13 M30.5 8 V10.5 H33.5 V8"/><path d="M46 19.5 H87 Q90.5 19.5 90.5 23.5 Q90.5 27.5 87 27.5 H46"/><path d="M82.5 19.5 V27.5"/><path d="M60 21.5 V25.5 M64 21.5 V25.5"/><path d="M27 19.5 V27 Q27 30 30 30 H46 V19.5"/><path d="M46 30 Q46 39 40 39.5 H35.5"/><path d="M40.5 30 Q41.5 33.5 39 36"/><path d="M27 21 C21 21 17.5 24.5 18 30 L15.5 49 Q15 54 19.5 54 H39 Q41.5 54 40.5 51 L37.5 49 C35.5 47 36 44.5 37 42.5 C35.6 41 35.6 39 36 37.5 L35.5 30"/><path d="M18.3 28 Q11 28.5 10.5 34 Q10.5 38 16.8 38.5"/><path d="M21.5 33 L19.8 47 M25 33 L23.5 47 M28.5 33 L27.2 47" stroke-width=".9" opacity=".55"/></svg>',
    ar10: '<svg viewBox="0 0 160 46" aria-hidden="true"><path d="M92 13.5 H146 V16.5 H92"/><path d="M145 11 H155 Q157 11 157 13 V17 Q157 19 155 19 H145 Z"/><path d="M151 11 V19" stroke-width=".9" opacity=".55"/><path d="M88 17 H137 Q141 17 141 21 Q141 25 137 25 H88"/><path d="M132 17 V25"/><path d="M58 11 H92 V19 H58 Z"/><path d="M60 11 V7 H72 V11"/><path d="M57 4 V10 M57 7 H60"/><circle cx="55.5" cy="7" r="3"/><path d="M66 19 V26 H90 V19"/><path d="M70 22.5 H86" stroke-width=".9" opacity=".55"/><path d="M58 19 L55 36 Q54.5 39 57.5 39 H63 L64.5 26 H66"/><path d="M66 26 Q72 26 72 31 Q72 34 67 34 H64"/><path d="M67.5 26 Q68.5 29 66.5 31"/><path d="M58 13 H20"/><path d="M25 13 V9 Q25 6.5 28 6.5 H44 Q48 6.5 49.5 9.5 L51 13"/><path d="M33 9.5 V13 M41 9.5 V13" stroke-width=".9" opacity=".55"/><path d="M55.5 21 H34 Q28 21 25 26 L20 33"/><path d="M17 4 Q12.5 4 12.5 9 V31 Q12.5 36 16 37.5"/><path d="M17 4 H20 V37 H16"/><path d="M20 17 H22 M20 26 H23"/></svg>',
    r50: '<svg viewBox="0 0 170 50" aria-hidden="true"><path d="M100 12 L156 13 V16.5 L100 17.5"/><path d="M155 10 H165 Q167 10 167 12 V17 Q167 19 165 19 H155 Z"/><path d="M161 10 V19" stroke-width=".9" opacity=".55"/><path d="M64 10.5 H100 V18 H64 Z"/><path d="M84 18 L87 23.5"/><circle cx="88" cy="24.5" r="1.8"/><path d="M66 10.5 V6 H78 V10.5"/><path d="M63 3 V9 M63 6 H66"/><circle cx="61.5" cy="6" r="3"/><path d="M72 18 V28 Q72 31 75 31 H118 Q122 31 122 27 V18 H100"/><path d="M80 31 V33 H116 V31"/><path d="M106 33 V39 H111 V33"/><path d="M64 18 L60 37 Q59.5 40 62.5 40 H67 L69 31 H72"/><path d="M60 22 Q54 21 51 25"/><ellipse cx="56" cy="17" rx="4.5" ry="2.6"/><path d="M70 31 Q72 35 68 37"/><path d="M64 12 H20 V27 H51"/><path d="M24 12 V8.5 Q24 6 27 6 H46 Q50 6 52 9 L54 12"/><path d="M20 27 L35 27"/><path d="M16 3 Q12 3 12 7 V31 Q12 38 18 42 Q24 45 28 44"/><path d="M16 3 H19 V33 Q19 37 23 39.5 L28 42"/><path d="M28 44 V42"/><path d="M19 13 H20 M19 24 H20"/></svg>'
  };
  function askGun() {
    var m = st.model; if (!m) return;
    st.gunAsked = true;
    var old = $('siusAsk'); if (old) old.remove();
    var guess = m.gun.guess === 'ap10' || m.gun.guess === 'ar10' ? m.gun.guess : null;
    var ord = ['ap10', 'ar10']; // 順序固定照 White 的寫法（手槍、步槍、50 米）；猜得到的那個標「比較像」
    var opts = ord.map(function (id) { return { id: id, name: wrT(id === 'ap10' ? 'sius.gun_ap10' : 'sius.gun_ar10'), like: id === guess }; }).concat([{ id: 'r50', name: wrT('sius.gun_r50'), like: m.gun.guess === 'r50' }]); // v4.1.0：50 米步槍三姿開放（White 2026-12-10 04:18）
    var bg = D.createElement('div'); bg.className = 'sius-ask'; bg.id = 'siusAsk'; bg.setAttribute('role', 'dialog'); bg.setAttribute('aria-modal', 'true'); bg.setAttribute('aria-labelledby', 'siusAskQ');
    bg.innerHTML = '<div class="sius-ask-in"><div class="sius-bub"><p id="siusAskQ">' + esc(wrT('sius.gun_ask')) + '</p>' +
      '<div class="sius-ask-row"><b>' + esc(wrT('sius.gun_is')) + '</b><span>' + esc(wrT('sius.gun_tap')) + '</span></div><div class="sius-gopts">' +
      opts.map(function (o) { return '<button type="button" class="sius-gopt' + (o.like ? ' like' : '') + (o.wip ? ' wip' : '') + '" data-g="' + o.id + '"' + (o.wip ? ' aria-disabled="true"' : '') + '>' + (o.like ? '<em>' + esc(wrT('sius.gun_like')) + '</em>' : '') + (o.wip ? '<em>' + esc(wrT('coach.wip')) + '</em>' : '') + IGUN[o.id] + '<b>' + esc(o.name) + '<i>' + esc(wrT('sius.gun_qm')) + '</i></b></button>'; }).join('') +
      '</div><div class="sius-foot">' + esc(wrT('sius.gun_foot')) + '</div>' +
      '<div class="sius-baby" aria-hidden="true"><span class="sius-q">?</span><div class="eyes"><i></i><i></i></div><span class="blush l"></span><span class="blush r"></span></div></div></div>';
    D.body.appendChild(bg);
    bg.addEventListener('click', function (e) { if (e.target === bg) { /* 一定要選一個：點外面不關 */ var b = bg.querySelector('.sius-bub'); if (b && b.animate && D.body.classList.contains('fx-anim')) b.animate([{ translate: '0 0' }, { translate: '-6px 0' }, { translate: '6px 0' }, { translate: '0 0' }], { duration: 260 }); } });
    bg.querySelectorAll('.sius-gopt').forEach(function (b) {
      b.onclick = function () {
        var g = b.dataset.g;
        bg.remove(); pickGun(g);
      };
    });
    var f = bg.querySelector('.sius-gopt:not(.wip)'); if (f) try { f.focus({ preventScroll: true }); } catch (e) {}
  }
  // 使用者選了槍種：照那個靶面重新合併（手槍只採用整數讀法）、重新核對，右上角靶種跟著換
  function pickGun(g) {
    if (mkSwitch(g)) return;
    st.tgUser = g;
    if (st.passes.length) st.model = buildModel(st.passes, st.fbPasses); else if (st.model) { st.model.targetId = g; st.model.gun.unverified = unvOf(g); }
    st.sel = null; recheck();
    toast(wrT('sius.gun_picked', [T(g).name]), 2600);
    gunFlow(g);
  }
  // 槍種：單子上讀到的跟分析頁目前的不一樣 → 右上角靶種跟著換（分析頁已有資料就先問）
  function gunFlow(force) {
    var m = st.model; if (!m || (!force && (st.tgUser || st.gunAsked))) return;
    var g = force || m.gun.id, a = App.acur; if (!g || !a) return;
    st.gunAsked = true;
    if (a.targetId === g) return;
    var nm = function (id) { return T(id).name; };
    var doSwitch = function () {
      if (a.sheets.length) { if (App.anaStartNew) App.anaStartNew(g, wrT('sius.gun_switched', [nm(g)])); }
      else if (!(App.isLocked && App.isLocked()) && App.anaChangeTarget) { App.anaChangeTarget(g); toast(wrT('sius.gun_switched', [nm(g)]), 3200); }
      if (App.syncTargetSel) App.syncTargetSel();
      if (App.curTab !== 'sius') App.showTab('sius'); else render();
    };
    if (a.sheets.length) ask(wrT('sius.gun_switch_q', [nm(g), nm(a.targetId)]), doSwitch, function () { st.tgUser = a.targetId; if (force && st.passes.length) st.model = m = buildModel(st.passes, st.fbPasses); m.targetId = a.targetId; m.gun.unverified = unvOf(a.targetId); recheck(); toast(wrT('sius.gun_kept', [nm(a.targetId)]), 3600); });
    else doSwitch();
  }

  /* ---------- 畫面 ---------- */
  var ARW = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'];
  function g8(x, y) { var a = Math.atan2(y, x) * 180 / Math.PI; return ((Math.round(a / 45) % 8) + 8) % 8; } // 8 方向：沒有「置中」（跟小白單印的一樣）
  function dirCell(t, q) {
    if (q.x == null || q.y == null) return '–';
    if (dir8) return '<span class="a8" aria-label="' + esc(DW8(g8(q.x, q.y))) + '">' + ARW[g8(q.x, q.y)] + '</span>';
    var d = C.shotDir({ x: q.x, y: q.y }, C.ringWidth(t) * 0.1);
    return '<span class="ck">' + (d.centered ? esc(wrT('mods.centered_short')) : '<svg viewBox="-10 -10 20 20" aria-hidden="true"><g transform="rotate(' + (-d.angle).toFixed(1) + ')"><path d="M-6.5 0H5.5M1.8 -3.8L5.8 0L1.8 3.8" class="ar-ln"/></g></svg>' + esc(wrT('mods.clock', [d.clock]))) + '</span>';
  }
  function subTx(o) { return o ? (st && st.model && isTP(st.model.targetId) ? String(Math.round(o.dec)) : f1(o.dec)) + '-' + o.inner + '*' : '—'; } // v4.1.0：三姿單印整數（552-15*）
  // 每 10 發一張卡：試射依序每 10 發一張（11 發＝10＋1），正射照每組（ck.series）
  function cardList() {
    var ck = st.ck, out = [], sg = ck.rows.filter(function (r) { return r.sighter; }), bl = [], cur = null;
    // v3.0.3：試射依組（序號跳回 1＝新的一組）分開，每組再每 10 發一張
    sg.forEach(function (r) { var b = st.model.shots[r.i].blk || 0; if (!cur || cur.b !== b) { cur = { b: b, rows: [] }; bl.push(cur); } cur.rows.push(r); });
    var multi = bl.length > 1;
    bl.forEach(function (B, bi) { for (var i = 0; i < B.rows.length; i += 10) out.push({ sighter: true, grp: multi ? i / 10 + 1 : out.length + 1, blk: multi ? bi + 1 : 0, rows: B.rows.slice(i, i + 10) }); });
    ck.series.forEach(function (s) { out.push({ sighter: false, grp: s.k + 1, s: s, rows: s.rows.map(function (i) { return ck.rows[i]; }).filter(Boolean) }); });
    var t = T(st.model.targetId);
    if (t.threePos && TP()) { // v4.1.0：三姿單照單子的順序排：跪姿試射 → 跪姿正射 → 臥姿試射 → …（穩定排序，同姿勢內順序不變）
      var pk = function (c) { var p = c.rows.map(function (r) { return st.model.shots[r.i]; }).filter(function (q) { return q && q.pos; })[0], k = p ? TP().POS.indexOf(p.pos) : -1;
        return k >= 0 ? k : c.sighter ? (c.blk ? c.blk - 1 : 0) : Math.floor((c.grp - 1) / 2); };
      out = out.map(function (c, i) { return { c: c, k: pk(c), i: i }; }).sort(function (a, b) { return a.k - b.k || (a.c.sighter === b.c.sighter ? a.i - b.i : a.c.sighter ? -1 : 1); }).map(function (o) { return o.c; });
    }
    return out;
  }
  // v4.1.0：三姿單的卡片標題前面加姿勢（研發模組給了 pos 就照它；沒有就照正射組數：第 1–2 組跪、3–4 臥、5–6 立；試射照第幾段）
  function cardPos(c, qs, t) {
    if (!t.threePos || !TP()) return '';
    var p = (qs.filter(function (q) { return q && q.pos; })[0] || {}).pos, k = p ? TP().POS.indexOf(p) : -1;
    if (k < 0) k = c.sighter ? (c.blk ? c.blk - 1 : -1) : Math.floor((c.grp - 1) / 2);
    return k >= 0 && k <= 2 ? TP().posName(TP().POS[k]) + '・' : '';
  }
  /* v4.1.0：表頭像三姿單（Standard Rifle 3*20 等）→「這是什麼靶？」把 50 米標「看起來像」，而且不要自動當成 10 米步槍。
   * 只改 app 這層的槍種猜測（引擎讀法不動）；使用者自己選過靶種（st.tgUser）就不管。 */
  function tpGuess(m) {
    if (!m || !m.gun || st.tgUser || !TP()) return;
    if (m.targetId === 'r50' && m.gun.id === 'r50') return; // 研發模組讀的三姿單
    if (!TP().looksThreePos(m.event || '') && !TP().looksThreePos(m.eventRaw || '')) return;
    m.gun.id = null; m.gun.auto = false; m.gun.sure = false; m.gun.guess = 'r50'; m.gun.tp = true;
  }
  function pnOf(q) { return q && q.pn != null ? q.pn : q && q.n; } // v3.0.3：畫面顯示單上印的序號（試射分好幾組時每組從 1 開始）
  function hasXY(q) { return q && q.x != null && q.y != null && isFinite(q.x) && isFinite(q.y); }
  function cardHTML(c, k, N, t) {
    var m = st.model, qs = c.rows.map(function (r) { return m.shots[r.i]; }), ok = qs.filter(hasXY);
    var wr = 0, wrIn = 0; var pis = !!t.intScore; ok.forEach(function (q) { var sc = C.scoreShot(t, q.x, q.y); wr += useInt(q, pis) ? sc.ring : sc.dec; if (sc.inner) wrIn++; }); wr = Math.round(wr * 10) / 10;
    var miss = qs.length - ok.length + (c.s && c.s.rows.length < 10 && !c.sighter ? 10 - c.s.rows.length : 0);
    var nos = qs.map(function (q) { return pnOf(q); }).filter(function (n) { return n != null; }), a = nos[0], b = nos[nos.length - 1];
    var h = '<div class="x-card' + (c.sighter ? ' sg' : '') + (k === st.cur ? ' cur' : '') + '" data-card="' + k + '" role="group" aria-label="' + esc(wrT('sius.card_no', [k + 1, N])) + '">';
    h += '<div class="x-ch"><span>' + esc(wrT('sius.card_no', [k + 1, N])) + '</span>・<span>' + esc(cardPos(c, qs, t) + (c.sighter ? (c.blk ? wrT('sius.card_sgb', [c.blk, c.grp]) : wrT('sius.card_sg', [c.grp])) : wrT('sius.card_mt', [c.grp]))) + '</span><span class="no">' + (a == null ? '' : esc(a === b ? wrT('sius.shot_a', [a]) : wrT('sius.shots_ab', [a, b]))) + '</span></div>';
    h += '<div class="x-tg"><svg class="target x-svg" data-xh="off" data-card="' + k + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + esc(wrT('sius.target_aria')) + '"></svg>';
    h += '<div class="x-cat ' + (c.sighter ? 'sg' : 'mt') + '"><b>' + (c.sighter ? 'Sighting' : 'Match') + '</b>' + esc(c.sighter ? wrT('sius.cat_sg') : wrT('sius.cat_mt')) + '</div>';
    if (c.sighter) h += '<div class="x-sub"><small>' + esc(wrT('sius.sub_wr')) + '</small><b class="wr">' + fS(wr, pis) + '</b><i>' + wrIn + '*</i><span class="chk">' + esc(wrT('sius.sub_wr_n', [ok.length])) + '</span></div>';
    else {
      var s = c.s, pr = s.printed, same = pr && Math.abs(pr.dec - wr) < 0.05;
      // v3.2.0（White 2026-11-28）：每張靶紙都要有小計 → 單子沒印（或沒拍到）這組小計時，WR 依 X/Y 自己算（跟試射一樣標「by WR」），不顯示「未拍到」
      if (!pr) h += '<button type="button" class="sius-gh sub x-sub' + (st.sel && st.sel.type === 'sub' && st.sel.k === s.k ? ' sel' : '') + '" data-sub="' + s.k + '"><small>' + esc(wrT('sius.sub_wr')) + '</small><b class="wr">' + fS(wr, pis) + '</b><i>' + wrIn + '*</i><span class="chk">' + esc(wrT('sius.sub_wr_n', [ok.length])) + '</span></button>'; // 還是可以點開手動補上印出來的小計（Carbon 審查）
      else h += '<button type="button" class="sius-gh sub x-sub' + (s.status === 'bad' ? ' bad' : s.status === 'ok' && same ? ' ok' : '') + (st.sel && st.sel.type === 'sub' && st.sel.k === s.k ? ' sel' : '') + '" data-sub="' + s.k + '"><small>' + esc(wrT('sius.sub_printed')) + '</small><b>' + fS(pr.dec, pis) + '</b><i>' + pr.inner + '*</i>' +
        '<span class="chk' + (same && s.status !== 'bad' ? '' : ' w') + '">' + esc(s.status === 'bad' ? wrT('sius.sub_bad', [fS(s.sumPrinted.dec, pis), fS(pr.dec, pis)]) : same ? wrT('sius.sub_match') : wrT('sius.sub_diff', [ok.length, fS(wr, pis), fS(pr.dec - wr, pis)])) + '</span>' + (s.innerWarn ? '<span class="x-iw">' + esc(wrT('sius.inner_warn', [s.sumPrinted.inner, pr.inner])) + '</span>' : '') + '</button>';
    }
    if (miss > 0) h += '<div class="x-miss">' + esc(wrT('sius.miss_n', [miss])) + '</div>';
    h += '</div>';
    h += '<div class="x-t sius-list" role="list"><div class="x-th" aria-hidden="true"><span></span><span>' + esc(wrT('sius.col_seq')) + '</span><span>' + esc(wrT('sius.col_time')) + '</span><span>' + esc(wrT('sius.col_score')) + '</span><span>X</span><span>Y</span><span>' + esc(wrT('sius.col_dir')) + '</span><span></span></div>';
    c.rows.forEach(function (r) { h += rowHTML(r, t); });
    h += '</div>';
    var stt = ok.length ? C.analyzeShots(t, ok.map(function (q) { return { x: q.x, y: q.y }; })) : null;
    h += '<div class="x-cf"><span>' + esc(wrT('sius.cf_avg')) + ' <b>' + (stt && stt.n ? f2(stt.avgDec) : '–') + '</b></span><span>' + esc(wrT('sius.cf_grp')) + ' <b>' + (stt && stt.n > 1 ? f1(stt.groupSize) + 'mm' : '–') + '</b></span><span>' + esc(wrT('sius.cf_in')) + ' <b>' + wrIn + '</b></span><span>' + esc(wrT('sius.cf_10')) + ' <b>' + ok.filter(function (q) { return C.scoreShot(t, q.x, q.y).ring >= 10; }).length + '</b></span></div>';
    return h + '</div>';
  }
  // v3.1.3（White 2026-11-27 20:46）：時間的問題不亮燈，只在時間旁打一個小時鐘記號（顏色跟主題；點那一發，編輯框會寫時間記號的原因）
  var TMK = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.3"/><path d="M8 4.6V8l2.4 1.6"/></svg>';
  function SSEP() { return wrT.isEn && wrT.isEn() ? '; ' : '；'; }
  function LSEP() { return wrT.isEn && wrT.isEn() ? ', ' : '、'; } // 英文介面不用中文頓號（審查建議）
  function tMarkTx(r) { return (r.tMark || []).map(function (c) { return wrT({ tWarn: 'sius.tmk_twarn', 'miss:t': 'sius.tmk_miss', 'conflict:t': 'sius.tmk_cfl', dupT: 'sius.tmk_dup', tFix: 'sius.tmk_fix', notime: 'sius.tmk_miss', ppT: 'sius.tmk_pp' }[c] || 'sius.tmk_twarn'); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(LSEP()); }
  // v3.2.0：另一套辨識（Paddle）補上／決定的值 → 綠燈旁的小記號（不影響燈號）
  function ppMarkTx(r) { return (r.ppMark || []).map(function (c) { return wrT({ ppFill: 'sius.ppm_fill', ppDec: 'sius.ppm_dec', ppD: 'sius.ppm_d' }[c] || 'sius.ppm_fill'); }).join(LSEP()); }
  function ppMarkHTML(r) { var tx = wrT('sius.ppm', [ppMarkTx(r)]); return '<i class="x-ppm" role="img" title="' + esc(tx) + '" aria-label="' + esc(tx) + '">◆</i>'; }
  function cbMarkHTML(r) { var tx = wrT('sius.cbm', [r.cbMis]); return '<i class="x-cbm" role="img" title="' + esc(tx) + '" aria-label="' + esc(tx) + '">≠</i>'; } // v3.7.1：兩個引擎都綠但讀值不同（採用碳引擎）
  function manHTML() { var tx = wrT('sius.man_tag'); return '<i class="x-man" role="img" title="' + esc(tx) + '" aria-label="' + esc(tx) + '">' + esc(wrT('sius.man_short')) + '</i>'; } // v3.4.7：手動修正過的紅燈
  function tMarkHTML(r) { var tx = wrT('sius.tmk', [tMarkTx(r)]); return '<i class="x-tmk" role="img" title="' + esc(tx) + '" aria-label="' + esc(tx) + '">' + TMK + '</i>'; }
  function rowHTML(r, t) {
    var q = st.model.shots[r.i], sel = st.sel && st.sel.type === 'row' && st.sel.i === r.i ? ' sel' : '';
    var cf = function (f) { return r.conflict && r.conflict.indexOf(f) >= 0 ? ' cf' : ''; };
    var v = function (f, txt) { return q[f] == null || q[f] === '' ? NA() : '<span class="e">' + txt + '</span>'; };
    var lt = r.status === 'ok' ? '<i class="g"></i>' + (q.man ? manHTML() : r.ppMark && r.ppMark.length ? ppMarkHTML(r) : '') : '<i class="r"></i>';
    var conf = r.triConf === 100 || r.triConf === 66 || r.triConf === 33 ? r.triConf : null;
    var confHTML = conf != null ? '<small class="sius-conf c' + conf + '" title="' + esc(wrT('sius.conf_aria', [String(conf)])) + '">' + conf + '%</small>' : '';
    var lbl = wrT('sius.row_aria', [pnOf(q) == null ? '—' : pnOf(q), q.dec == null ? '—' : f1(q.dec), (r.status === 'ok' ? wrT('sius.st_ok') : wrT('sius.st_bad'))]) + (conf != null ? ' ' + wrT('sius.conf_aria', [String(conf)]) : '');
    return '<div class="sius-row x-r ' + r.status + sel + (r.sighter ? ' sg' : '') + (r.missing ? ' miss' : '') + '" data-row="' + r.i + '" data-why="' + esc(whyCodes(r, q)) + '" role="listitem" tabindex="0" aria-label="' + esc(lbl) + '">' +
      '<span class="lt">' + lt + '</span><span class="n" data-f="n">' + (pnOf(q) == null ? '–' : pnOf(q)) + confHTML + '</span>' +
      '<span class="tm' + (r.tMark ? ' tmk' : cf('t')) + '" data-f="t">' + v('t', esc(q.t)) + (r.tMark ? tMarkHTML(r) : '') + '</span>' +
      '<span class="sc' + cf('dec') + (q.decCalc || q.decSub ? ' calc' : '') + '" data-f="dec"' + (q.decCalc || q.decSub ? ' title="' + esc(wrT(q.decSub ? 'sius.why3_decsub' : 'sius.why3_deccalc')) + '"' : '') + '>' + v('dec', (q.dec == null ? '' : q.decCalc || q.decSub ? '<u>' + f1(q.dec) + '</u>' : q.mk && q.decInt ? String(q.dec) : f1(q.dec)) + (q.inner ? '*' : '') + (r.orange && r.calc ? '<small class="x-oc">' + esc(calcTx(q, r.calc)) + '</small>' : '') + (q.dec != null && !hasXY(q) ? '<small class="x-nxy">' + esc(wrT('sius.noxy_tag')) + '</small>' : '')) + '</span>' +
      '<span class="xy' + cf('x') + '" data-f="x">' + v('x', q.x == null ? '' : q.mk ? mkLabel(q.x) : f2(q.x)) + '</span><span class="xy' + cf('y') + '" data-f="y">' + v('y', q.y == null ? '' : q.mk ? mkLabel(q.y) : f2(q.y)) + '</span>' +
      '<span class="ar">' + dirCell(t, q) + '</span><span class="pe">' + PEN + '</span></div>';
  }
  function drawCard(svg, c, t) {
    var m = st.model, qs = c.rows.map(function (r) { return { q: m.shots[r.i], r: r }; }).filter(function (o) { return hasXY(o.q); }), mx = 0;
    qs.forEach(function (o) { mx = Math.max(mx, Math.abs(o.q.x), Math.abs(o.q.y)); });
    var E = Math.min(t.cardSize, Math.max(t.ringDiam[8] * 1.15, 2 * mx + t.pellet * 2 + 2)); // 依彈著範圍放大（靶面照 ISSF 尺寸，由 App.drawTarget 畫）
    App.drawTarget(svg, t, t.cardSize / E);
    var g = svg.querySelector('#marks'); if (!g) return;
    svg.querySelectorAll('[id]').forEach(function (e) { e.removeAttribute('id'); }); // 一個畫面好幾張靶：不留重複的 id
    var sw = E * 0.004, fs = Math.max(1.2, E * 0.032);
    if (qs.length > 1) { // 平均彈著點（綠十字）
      var cx = 0, cy = 0; qs.forEach(function (o) { cx += o.q.x; cy += o.q.y; }); cx /= qs.length; cy /= qs.length; var L = E * 0.035;
      App.el('path', { d: 'M' + (cx - L) + ' ' + (-cy) + 'H' + (cx + L) + 'M' + cx + ' ' + (-cy - L) + 'V' + (-cy + L), stroke: '#2bd16a', 'stroke-width': E * 0.009, 'stroke-linecap': 'round', fill: 'none' }, g);
    }
    qs.forEach(function (o) {
      var q = o.q, r = o.r, isSel = st.sel && st.sel.type === 'row' && st.sel.i === r.i, gg = App.el('g', { 'class': 'sius-hole' + (r.status === 'bad' ? ' bad' : '') + (r.sighter ? ' sg' : '') }, g);
      App.el('circle', { cx: q.x, cy: -q.y, r: t.pellet / 2, fill: r.sighter ? 'rgba(120,120,120,.55)' : 'rgba(31,111,235,.6)', stroke: r.status === 'bad' ? '#e5192b' : r.sighter ? '#6b6b66' : '#1f6feb', 'stroke-width': r.status !== 'ok' || isSel ? sw * 3 : sw, 'stroke-dasharray': r.sighter ? (E * 0.012) + ' ' + (E * 0.008) : '' }, gg);
      var tx = App.el('text', { x: q.x, y: -q.y, 'font-size': fs, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff', stroke: '#0b1a2e', 'stroke-width': fs * 0.18, 'paint-order': 'stroke', 'font-weight': 'bold', 'font-family': 'Arial,sans-serif' }, gg);
      tx.textContent = pnOf(q) == null ? '' : pnOf(q);
      if (isSel) App.el('circle', { cx: q.x, cy: -q.y, r: t.pellet / 2 + E * 0.02, fill: 'none', stroke: '#ffb300', 'stroke-width': sw * 3, 'class': 'sius-selring' }, g);
    });
    // v3.1.0：只有一軸座標的發 → 依分數的環＋箭頭方向推另一軸，畫虛線「推估」孔（不是讀到的值、不算進分析）
    c.rows.forEach(function (r) {
      var q = m.shots[r.i]; if (!q || hasXY(q) || q.dec == null || !V3() || !V3().guessXY) return;
      var e = null; try { e = V3().guessXY(m, q); } catch (er) { e = null; } if (!e) return;
      var gg = App.el('g', { 'class': 'sius-hole est' }, g);
      App.el('circle', { cx: e.x, cy: -e.y, r: t.pellet / 2, fill: 'none', stroke: '#ffb300', 'stroke-width': sw * 2.5, 'stroke-dasharray': (E * 0.012) + ' ' + (E * 0.008) }, gg);
      var tx2 = App.el('text', { x: e.x, y: -e.y + t.pellet / 2 + fs * 0.75, 'font-size': fs * 0.8, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#7a4a00', stroke: '#fff', 'stroke-width': fs * 0.16, 'paint-order': 'stroke', 'font-weight': 'bold', 'font-family': 'Arial,sans-serif' }, gg);
      tx2.textContent = wrT('sius.est_tag', [pnOf(q) == null ? '' : pnOf(q)]);
    });
  }
  /* ---------- v3.1.0 站長工具（只有站長帳號看得到；WRSiusOwner）：保存解析檔（xx）、另存新檔（oo）、照片上傳 Drive ---------- */
  function OWN() { var o = window.WRSiusOwner; return o && o.isOwner() ? o : null; }
  function ownHTML() {
    var O = OWN(); if (!O || st.recId) return '';
    O.preload();
    var m = st.model, h = '<div class="sius-own" id="siusOwn" role="group" aria-label="' + esc(wrT('sius.own_title')) + '"><div class="sius-own-h"><b>' + esc(wrT('sius.own_title')) + '</b><small>' + esc(wrT('sius.own_only')) + '</small></div><div class="sius-own-b">';
    var bz = st.busy ? ' disabled' : ''; // v3.2.2：分析中（第二輪補拍也是）站長按鈕全部停用，避免存到／傳到分析到一半的資料
    if (m) h += '<button type="button" class="wr-pill" id="siusOwnRaw"' + bz + '>' + esc(wrT('sius.own_raw')) + '</button><button type="button" class="wr-pill" id="siusOwnAs"' + bz + '>' + esc(wrT('sius.own_as')) + '</button>';
    if (m) h += '<button type="button" class="wr-pill" id="siusOwnKeep"' + (st.keeping || st.busy ? ' disabled' : '') + '>' + esc(wrT(st.scanId ? 'sius.own_keep_upd' : 'sius.own_keep')) + '</button>'; // v3.1.2 原樣存檔
    if (m) h += '<button type="button" class="wr-pill" id="siusOwnRv"' + (st.rvBusy || st.busy ? ' disabled' : '') + '>' + esc(wrT('sius.own_rv', [st.files.length])) + '</button>'; // v3.1.2 上傳檢視資料
    if (st.files.length) h += '<button type="button" class="wr-pill" id="siusOwnUp"' + (st.upBusy || st.busy ? ' disabled' : '') + '>' + esc(wrT('sius.own_up', [st.files.length])) + '</button>';
    if (!st.busy) h += '<button type="button" class="wr-pill" id="siusOwnList">' + esc(wrT('sius.own_list')) + '</button>';
    return h + '</div><small class="sius-own-st" id="siusOwnSt" aria-live="polite">' + esc(ownSt()) + '</small></div>';
  }
  function ownSt() { var O = OWN(); if (!O) return ''; if (st.ownMsg) return st.ownMsg; return !O.hasClient() ? wrT('sius.own_drive_pending') : O.connected() ? wrT('sius.own_drive_on', [O.ROOT_DIR + '/' + O.dirName()]) : wrT('sius.own_drive_off', [O.ROOT_DIR + '/' + O.dirName()]); }
  function ownMsg(t) { if (!st) return; st.ownMsg = t; var e = $('siusOwnSt'); if (e) e.textContent = t || ownSt(); }
  function rawModel() { // 引擎直接讀出來的結果（不套使用者改過的地方）
    if (st.mkRaw) { var original = jclone(st.mkRaw); return { m:original, ck:CHK(original) }; }
    if (!st.passes.length) return { m: st.model, ck: st.ck };
    var m0 = V3() && XC() ? V3().build(st.passes, st.fbPasses || [], { targetId: st.model ? st.model.targetId : st.tgUser || undefined }, st.ppPasses || []) : S.merge(st.passes, { targetId: st.tgUser || undefined });
    if (st.model && !m0.gun.id) m0.targetId = st.model.targetId;
    return { m: m0, ck: CHK(m0) };
  }
  function ownSave(kind) {
    var O = OWN(); if (!O || !st.model || st.busy) return;
    var def = (kind === 'raw' ? 'xx' : 'oo') + O.stamp();
    O.askName(wrT(kind === 'raw' ? 'sius.own_raw_q' : 'sius.own_as_q'), def, function (nm) {
      if (!st || st.busy || !st.model) return; // v3.2.2：問檔名期間開始分析 → 不存（Gemini 審查）
      var name = O.safeName(nm, def), r = kind === 'raw' ? rawModel() : { m: st.model, ck: st.ck };
      var txt = O.serialize(r.m, r.ck, kind === 'raw' ? 'raw' : 'edited', { app: App.APP_LABEL || '', photos: st.files.length });
      O.download(name, txt); toast(wrT('sius.own_saved', [name]), 3200);
      if (O.connected()) O.uploadText(name, txt).then(function (dir) { ownMsg(wrT('sius.own_up_file_ok', [name, dir])); }, function (e) { ownMsg(wrT('sius.own_up_fail', [String(e && e.message || e).slice(0, 60)])); });
    });
  }
  function strHash(t) { var h = 5381; t = String(t || ''); for (var i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36) + ':' + t.length; }
  function filesFp(fs) { return fs.map(function (f) { return [f.name || '', f.size || 0, f.lastModified || 0].join('/'); }).join('|'); }
  function ownUpload() {
    var O = OWN(); if (!O || !st.files.length || st.busy) return;
    if (!O.hasClient()) { toast(wrT('sius.own_drive_pending'), 4200); return; }
    if (st.upBusy) return;
    var files = st.files.slice(), b = $('siusOwnUp'); if (b) b.disabled = true;
    ownMsg(wrT('sius.own_connecting'));
    var my = st, fp = filesFp(files), rs = my.upFail && my.upFail.fp === fp ? my.upFail : null; // v3.2.0：上次沒傳完、照片也沒換 → 同一批續傳（已上去的跳過）
    my.upBusy = true;
    O.token(true).then(function () { return O.uploadPhotos(files, function (i, n) { if (st === my) ownMsg(wrT('sius.own_uploading', [i + 1, n])); }, rs ? { base: rs.base, date: rs.date } : null); }).then(function (r) {
      my.upFail = null; my.upBusy = false; var tx = wrT('sius.own_up_ok', [r.n, r.dir]) + (r.skipped ? wrT('sius.own_resumed', [r.skipped]) : '');
      toast(tx, 3600); if (st !== my) return; ownMsg(tx); if ($('siusOwnUp')) $('siusOwnUp').disabled = false;
    }, function (e) { my.upBusy = false; if (e && e.base) my.upFail = { base: e.base, date: e.date, fp: fp }; var msg = wrT('sius.own_up_fail', [String(e && e.message || e).slice(0, 60)]); if (st !== my) { toast(msg, 3600); return; } ownMsg(msg); if ($('siusOwnUp')) $('siusOwnUp').disabled = false; });
  }

  function bindIxDrop() {
    var b = $('siusIxDrop'); if (!b) return;
    b.onclick = function () { st.ixDropOpen = !st.ixDropOpen; render(); };
  }
  function bindOwn() {
    if (!$('siusOwn')) return;
    if ($('siusOwnRaw')) $('siusOwnRaw').onclick = function () { ownSave('raw'); };
    if ($('siusOwnAs')) $('siusOwnAs').onclick = function () { ownSave('as'); };
    if ($('siusOwnUp')) $('siusOwnUp').onclick = ownUpload;
    if ($('siusOwnKeep')) $('siusOwnKeep').onclick = ownKeep;
    if ($('siusOwnRv')) $('siusOwnRv').onclick = ownReview;
    if ($('siusOwnList')) $('siusOwnList').onclick = ownList;
  }
  /* ---------- v3.1.2（White 2026-11-27 20:12「把312推上去」）站長工具：原樣存檔／原樣檔清單／上傳檢視資料 ----------
   * 原樣存檔：這次掃描照原樣存在這台裝置（模型＋讀法＋手改紀錄＋照片），紅燈也可以存；之後「回小白單」繼續改、或「送分析」（有紅燈還是要先改好）。 */
  function jclone(o) { try { return JSON.parse(JSON.stringify(o == null ? null : o)); } catch (e) { return null; } }
  function scanLabel(m) { return [m.event || '', m.athlete || '', m.date || ''].filter(Boolean).join('・') || wrT('sius.title_short'); }
  function ownKeep() {
    var O = OWN(); if (!O || !st || !st.model || st.busy || st.keeping) return;
    var my = st, id = my.scanId || ('s' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), lt = lights(my.ck);
    var d = { id: id, v: 1, app: App.APP_LABEL || '', name: scanLabel(my.model), targetId: my.model.targetId, lights: lt,
      model: jclone(my.model), passes: jclone(my.passes) || [], fbPasses: jclone(my.fbPasses) || [], ppPasses: jclone(my.ppPasses) || [], edits: jclone(my.edits) || {}, subEd: jclone(my.subEd) || {}, totEd: jclone(my.totEd), metaEd: jclone(my.metaEd) || {},
      tgUser: my.tgUser || null, timing: jclone(my.timing), log: jclone(my.log) || [], skipped: my.skipped || 0,
      photos: my.files.slice(0, my.nDone || my.files.length).map(function (f, i) { return { name: f.name || ('photo' + (i + 1) + '.jpg'), type: f.type || 'image/jpeg', blob: f }; }) };
    if (!d.model) { toast(wrT('sius.own_keep_fail', ['model']), 3600); return; }
    my.keeping = true; var kb = $('siusOwnKeep'); if (kb) kb.disabled = true;
    ownMsg(wrT('sius.own_keeping'));
    var fin = function () { my.keeping = false; var b = $('siusOwnKeep'); if (b && st === my) b.disabled = false; };
    O.scanPut(d).then(function () {
      my.scanId = id; fin(); toast(wrT('sius.own_kept', [lt.g, lt.r, d.photos.length]), 3200);
      if (st !== my) return;
      ownMsg(wrT('sius.own_kept', [lt.g, lt.r, d.photos.length]));
      var b = $('siusOwnKeep'); if (b) b.textContent = wrT('sius.own_keep_upd');
    }, function (e) { fin(); if (st === my) ownMsg(wrT('sius.own_keep_fail', [String(e && e.message || e).slice(0, 60)])); else toast(wrT('sius.own_keep_fail', [String(e && e.message || e).slice(0, 60)]), 3600); });
  }
  var openSeq = 0;
  function openScan(id, toAna) {
    var O = OWN(); if (!O || (st && st.busy)) return;
    var seq = ++openSeq;
    O.scanGet(id).then(function (d) {
      if (seq !== openSeq || (st && st.busy)) return;
      if (!d || !d.model) { toast(wrT('sius.own_scan_gone'), 3000); return; }
      build(); fresh();
      st.model = d.model; st.passes = d.passes || []; st.fbPasses = d.fbPasses || []; st.ppPasses = d.ppPasses || []; st.edits = d.edits || {}; st.subEd = d.subEd || {}; st.totEd = d.totEd || null; st.metaEd = d.metaEd || {};
      st.tgUser = d.tgUser || null; st.gunAsked = true; st.timing = d.timing || null; st.log = d.log || []; st.skipped = d.skipped || 0; st.scanId = d.id;
      st.files = (d.photos || []).filter(function (p) { return p && typeof Blob !== 'undefined' && p.blob instanceof Blob && p.blob.size > 0; }).map(function (p) { try { return new File([p.blob], p.name, { type: p.type }); } catch (e) { var b = p.blob; try { b.name = p.name; } catch (e2) {} return b; } });
      st.urls = st.files.map(function (f) { try { return URL.createObjectURL(f); } catch (e) { return ''; } }); st.nDone = st.files.length;
      st.ck = CHK(st.model);
      if (App.curTab !== 'sius') App.showTab('sius');
      // A direct hand-off closes the scan immediately. Do not queue thumbnail
      // decodes whose object URLs would be revoked before the next frame.
      if (toAna && !st.ck.bad && st.model.shots.every(hasXY)) { save(); return; }
      render(); window.scrollTo(0, 0);
      if (toAna) save(); else toast(wrT('sius.own_reopened', [lights(st.ck).r]), 3000);
    }, function (e) { toast(wrT('sius.own_keep_fail', [String(e && e.message || e).slice(0, 60)]), 3600); });
  }
  function ownList() {
    var O = OWN(); if (!O) return;
    O.scanList().then(function (a) {
      var old = $('siusScans'); if (old) old.remove();
      var bg = D.createElement('div'); bg.className = 'modal-bg sius-own-bg'; bg.id = 'siusScans';
      var fmt = function (t) { var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n; }; return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
      var PG = 12, shown = 0; // v3.2.0：清單只讀小的摘要；一次先畫 PG 筆，其餘按「顯示更多」
      var liOf = function (d) { var l = d.lights || {}; return '<li data-id="' + esc(d.id) + '"><b>' + esc(d.name || '') + '</b><small>' + esc(fmt(d.updated) + '・' + wrT('sius.own_scan_meta', [l.g || 0, (+l.y || 0) + (+l.r || 0), d.nPhotos != null ? d.nPhotos : (d.photos || []).length]) + (d.sent ? '・' + wrT('sius.own_scan_sent') : '')) + '</small><div class="sius-scan-b"><button type="button" class="wr-pill" data-act="open">' + esc(wrT('sius.own_scan_open')) + '</button><button type="button" class="wr-pill" data-act="ana">' + esc(wrT('sius.own_scan_ana')) + '</button><button type="button" class="wr-pill sius-scan-del" data-act="del">' + esc(wrT('sius.own_scan_del')) + '</button></div></li>'; };
      var more = function () {
        var ul = bg.querySelector('ul'), mb = bg.querySelector('.sius-scan-more'); if (mb) mb.remove();
        ul.insertAdjacentHTML('beforeend', a.slice(shown, shown + PG).map(liOf).join('')); shown = Math.min(a.length, shown + PG);
        if (shown < a.length) ul.insertAdjacentHTML('beforeend', '<li class="sius-scan-more"><button type="button" class="wr-pill" data-more="1">' + esc(wrT('sius.own_list_more', [a.length - shown])) + '</button></li>');
      };
      bg.innerHTML = '<div class="modal sius-own-modal sius-scans" role="dialog" aria-modal="true"><p></p><small class="sius-own-tip"></small><ul class="sius-scan-l"></ul><div class="row"><button type="button" class="no"></button></div></div>';
      bg.querySelector('p').textContent = wrT('sius.own_list_h'); bg.querySelector('.sius-own-tip').textContent = wrT('sius.own_list_tip', [O.MAX_SCANS]);
      if (a.length) more(); else bg.querySelector('ul').innerHTML = '<li class="empty">' + esc(wrT('sius.own_list_empty')) + '</li>';
      bg.querySelector('.no').textContent = wrT('h.close') || wrT('h.cancel');
      bg.querySelector('.no').onclick = function () { bg.remove(); };
      bg.addEventListener('click', function (e) {
        if (e.target === bg) { bg.remove(); return; }
        if (e.target.closest && e.target.closest('[data-more]')) { more(); return; }
        var b = e.target.closest && e.target.closest('[data-act]'); if (!b) return;
        var row = b.closest('li'), id = row && row.dataset.id; if (!id) return;
        if (b.dataset.act === 'del') {
          if (row.dataset.del) return;
          ask(wrT('sius.own_scan_del_q'), function () {
            if (row.dataset.del || !row.parentNode) return; row.dataset.del = '1';
            O.scanDel(id).then(function () {
              row.remove(); if (st && st.scanId === id) { st.scanId = null; var kb = $('siusOwnKeep'); if (kb) kb.textContent = wrT('sius.own_keep'); }
              a = a.filter(function (o) { return o.id !== id; }); shown = Math.max(0, shown - 1); var mb0 = bg.querySelector('.sius-scan-more button'); if (mb0) mb0.textContent = wrT('sius.own_list_more', [a.length - shown]); if (!bg.querySelector('li[data-id]') && shown < a.length) more(); var ul = bg.querySelector('ul'); if (ul && !ul.querySelector('li[data-id]') && !a.length) ul.innerHTML = '<li class="empty">' + esc(wrT('sius.own_list_empty')) + '</li>';
            }, function (e) { toast(wrT('sius.own_keep_fail', [String(e && e.message || e).slice(0, 60)]), 3600); });
          });
          return;
        }
        if (st && st.busy) return;
        var go = function () { bg.remove(); openScan(id, b.dataset.act === 'ana'); };
        if (st && st.model && !st.recId && !st.saved && (st.scanId !== id || st.log.length)) ask(wrT('sius.new_q'), go); else go();
      });
      D.body.appendChild(bg);
    }, function (e) { toast(wrT('sius.own_keep_fail', [String(e && e.message || e).slice(0, 60)]), 3600); });
  }
  // 上傳檢視資料：每發列表（JSON＋CSV）＋掃描用照片 → Drive 小白單/MMDD代號/，檔名前綴 rvMMDD_HHMMSS
  var LT = { ok: 'G', bad: 'R' };
  function reviewPack(O, base) {
    var m = st.model, ck = st.ck, raw = null, rmap = {};
    try { raw = rawModel(); raw.m.shots.forEach(function (q) { if (q.n != null) rmap[keyOf(q)] = q; }); } catch (e) { raw = null; }
    var t = T(m.targetId), est = function (q) { if (hasXY(q) || q.dec == null || !V3() || !V3().guessXY) return null; try { return V3().guessXY(m, q); } catch (e) { return null; } };
    var rows = m.shots.map(function (q, i) {
      var r = ck.rows[i] || {}, o = q.ocr || {}, rq = q.n != null ? rmap[keyOf(q)] : null, e = est(q), fl = [], pp = o.pp || null;
      if (q.decCalc) fl.push('decCalc'); if (q.decSub) fl.push('decSub'); if (o.xyFix) fl.push('xyFix'); if (o.tFix) fl.push('tFix'); if (o.arrowFix) fl.push('arrowFix'); if (q.ed) fl.push('edited'); if (r.missing) fl.push('missing'); if (q.dec != null && !hasXY(q)) fl.push('noxy'); if (o.ppSame) fl.push('ppSame'); if (o.ppDiff) fl.push('ppDiff'); if (o.ppDone && !pp) fl.push('ppNone');
      return { i: i + 1, sec: q.sighter ? 'P' : 'M', blk: q.blk || 0, n: pnOf(q) == null ? '' : pnOf(q), s: q.sighter ? 1 : 0, d: q.dec == null ? '' : q.dec, in: q.inner ? 1 : 0, t: q.t || '', x: q.x == null ? '' : q.x, y: q.y == null ? '' : q.y,
        st: LT[r.status] || '', why: r.status === 'ok' ? '' : why(r, q), why_codes: whyCodes(r, q), flags: fl.join('|'), saved_st: q.lt0 || '', saved_why: q.why0 || '',
        est_x: e ? Math.round(e.x * 100) / 100 : '', est_y: e ? Math.round(e.y * 100) / 100 : '',
        raw_d: rq && rq.dec != null ? rq.dec : '', raw_t: rq ? rq.t || '' : '', raw_x: rq && rq.x != null ? rq.x : '', raw_y: rq && rq.y != null ? rq.y : '',
        pp_d: pp && pp.d != null ? pp.d : '', pp_in: pp ? (pp.inner ? 1 : 0) : '', pp_t: pp ? pp.t || '' : '', pp_x: pp && pp.x != null ? pp.x : '', pp_y: pp && pp.y != null ? pp.y : '' }; // v3.1.4：新辨識（Paddle）讀到的值
    });
    var cols = ['i', 'sec', 'blk', 'n', 's', 'd', 'in', 't', 'x', 'y', 'st', 'why', 'why_codes', 'flags', 'saved_st', 'saved_why', 'est_x', 'est_y', 'raw_d', 'raw_t', 'raw_x', 'raw_y', 'pp_d', 'pp_in', 'pp_t', 'pp_x', 'pp_y'];
    var photos = O.photoNames(base, st.files).map(function (nm, i) { return { i: i + 1, file: nm, read: i < (st.nDone || 0) - (st.skipped || 0) }; });
    var lt = lights(ck), j = { format: 'wrbeta-review', v: 1, base: base, created: new Date().toISOString(), app: App.APP_LABEL || '', engine: V3() && XC() ? 'v3' : 'main', targetId: m.targetId, target: t && t.name || '',
      event: m.event || '', date: m.date || '', lane: m.lane || '', practice: !!m.practice, intSheet: !!m.intSheet, lights: { green: lt.g, red: lt.r },
      subs: (m.subs || []).map(function (s) { return s ? { score: s.dec, inner: s.inner } : null; }), total: m.total ? { score: m.total.dec, inner: m.total.inner } : null,
      photos: photos, skipped: st.skipped || 0, columns: cols, shots: rows, edits: (st.log || []).slice(0, 400) };
    return { json: JSON.stringify(j, null, 1), csv: O.toCsv(cols, rows) };
  }
  function ownReview() {
    var O = OWN(); if (!O || !st || !st.model || st.busy || st.rvBusy) return;
    if (!O.hasClient()) { toast(wrT('sius.own_drive_pending'), 4200); return; }
    var my = st, files = st.files.slice(), pack, base0 = 'rv' + O.stamp();
    try { pack = reviewPack(O, base0); } catch (e) { ownMsg(wrT('sius.own_up_fail', [String(e && e.message || e).slice(0, 60)])); return; }
    // v3.2.0：上次沒傳完、照片跟列表內容都沒變（指紋一樣）→ 同一個前綴續傳（已上去的跳過）；有變就用新前綴整批重傳
    var fp = filesFp(files) + '|' + strHash(pack.csv.replace(/rv\d{4}_\d{6}/g, '')) + '|' + strHash(pack.json.replace(/rv\d{4}_\d{6}/g, '').replace(/"created": "[^"]*"/, '')), rf = my.rvFail && my.rvFail.fp === fp ? my.rvFail : null, base = rf ? rf.base : base0;
    if (rf) pack = reviewPack(O, base);
    var b = $('siusOwnRv'); if (b) b.disabled = true; my.rvBusy = true;
    var fin = function () { my.rvBusy = false; if (st === my && $('siusOwnRv')) $('siusOwnRv').disabled = false; };
    ownMsg(wrT('sius.own_connecting'));
    O.token(true).then(function () { return O.uploadReview(base, pack, files, function (i, n) { if (st === my) ownMsg(wrT('sius.own_uploading', [i + 1, n])); }, rf ? { resume: true, date: rf.date } : null); }).then(function (r) {
      my.rvFail = null; fin(); var tx = wrT('sius.own_rv_ok', [r.base, r.dir]) + (r.skipped ? wrT('sius.own_resumed', [r.skipped]) : '');
      if (st === my) ownMsg(tx); toast(tx, 4200);
    }, function (e) { if (e && e.base) my.rvFail = { base: e.base, date: e.date, fp: fp }; fin(); var t = wrT('sius.own_up_fail', [String(e && e.message || e).slice(0, 60)]); if (st === my) ownMsg(t); else toast(t, 3600); });
  }
  function metaVal(f) { var m = st.model; return m ? (m[f] || '') : ''; }
  function metaHTML(t) {
    var m = st.model, ck = st.ck, tt = ck.total, pis = !!t.intScore, nOk = 0, wr = 0, miss = 0;
    m.shots.forEach(function (q) { if (q.sighter) return; if (hasXY(q)) { nOk++; var sc = C.scoreShot(t, q.x, q.y); wr += useInt(q, pis) ? sc.ring : sc.dec; } else miss++; });
    wr = Math.round(wr * 10) / 10;
    var fld = function (f, lab, val, wide) { return '<button type="button" class="x-f' + (wide ? ' wide' : '') + '" data-meta="' + f + '"><small>' + esc(lab) + '</small><b>' + (val ? esc(val) : NA()) + '</b><span class="pen">' + PEN + '</span></button>'; };
    var h = '<div class="x-meta">' + fld('athlete', wrT('sius.f_athlete'), metaVal('athlete')) + fld('event', wrT('sius.f_event'), metaVal('event')) + fld('date', wrT('sius.f_date'), metaVal('date')) + fld('lane', wrT('sius.f_lane'), metaVal('lane'));
    var same = tt.printed && Math.abs(tt.printed.dec - wr) < 0.05;
    h += '<button type="button" class="x-f wide sius-gh tot' + (tt.status === 'bad' ? ' bad' : tt.status === 'ok' ? ' ok' : '') + (st.sel && st.sel.type === 'total' ? ' sel' : '') + '" data-total="1"><small>' + esc(wrT('sius.f_total')) + '</small><b>' + (tt.printed ? esc(subTx(tt.printed)) : NA()) + '　<span class="' + (same ? 'ok' : 'w') + '">' + esc(wrT('sius.f_total_wr', [nOk, fS(wr, pis)])) + (miss ? esc(wrT('sius.f_total_miss', [miss])) : '') + '</span></b><span class="pen">' + PEN + '</span></button></div>';
    return h;
  }

  function ixDropVal(a) {
    var tx = window.WRSiusIndex && WRSiusIndex.fmtDroppedVal(a);
    return tx || wrT('sius.ixdrop_none');
  }
  function ixDropHTML(m) {
    var rows = m && m.ixDropped || []; if (!rows.length) return '';
    var open = !!st.ixDropOpen;
    var list = rows.map(function (r) {
      var sec = wrT(r.s ? 'sius.lg_sighter' : 'sius.lg_match');
      return '<li><b>' + esc(sec) + ' #' + esc(String(r.pn)) + '</b>' +
        '<span>' + esc(wrT('sius.eng_hawk')) + ' ' + esc(ixDropVal(r.hawk)) + '</span>' +
        '<span>' + esc(wrT('sius.eng_pp')) + ' ' + esc(ixDropVal(r.pp)) + '</span>' +
        '<span>' + esc(wrT('sius.eng_cb')) + ' ' + esc(ixDropVal(r.cb)) + '</span></li>';
    }).join('');
    return '<div class="sius-ixdrop">' +
      '<button type="button" class="sius-ixdrop-btn" id="siusIxDrop" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="siusIxDropList">' + esc(wrT('sius.ixdrop', [rows.length])) + '</button>' +
      '<div class="sius-ixdrop-list" id="siusIxDropList"' + (open ? '' : ' hidden') + ' role="region" aria-label="' + esc(wrT('sius.ixdrop_h')) + '"><p>' + esc(wrT('sius.ixdrop_h')) + '</p><ul>' + list + '</ul></div></div>';
  }
  function render() {
    if (!built || !st) return;
    var m = st.model, ck = st.ck;
    D.body.classList.toggle('sius-has', !!m); D.body.classList.toggle('sius-busy', !!st.busy);
    $('siusNew').hidden = !m || st.busy; $('siusClear').hidden = !(m || st.files.length) || st.busy;
    var ph = $('siusPhotos'), hp = st.files.length && !st.recId;
    ph.hidden = !hp;
    var nD = st.nDone || 0, nP = st.files.length - nD; // v3.1.0：nP＝排好還沒讀的照片
    ph.classList.toggle('pend', nP > 0 && !st.busy);
    if (hp) ph.innerHTML = '<div class="sius-pr"><span class="sius-pn">' + esc(wrT('sius.photos_n', [st.files.length])) + '</span>' + st.urls.map(function (u, i) { return u ? '<span class="sius-th' + (i >= nD ? ' new' : '') + '"><img src="' + esc(u) + '" alt="' + (i + 1) + '">' + (i >= nD && !st.busy ? '<button type="button" class="sius-thx" data-drop="' + i + '" aria-label="' + esc(wrT('sius.drop_photo', [i + 1])) + '">×</button>' : '') + '</span>' : ''; }).join('') + (st.busy ? '' : '<label class="sius-add">' + esc(wrT('sius.add_more')) + '<input type="file" id="siusAdd" accept="image/*" multiple hidden></label>') + '</div>' +
      (nP > 0 && !st.busy ? '<p class="sius-mhint">' + esc(wrT('sius.multi_hint')) + '</p><button type="button" class="sius-go" id="siusGo">' + esc(wrT(m ? 'sius.go_more' : 'sius.go', [nP])) + '</button>' : (st.skipped && !st.busy ? '<p class="sius-mhint">' + esc(wrT('sius.skipped_n', [st.skipped])) + '</p>' : ''));
    var add = ph.querySelector('.sius-add input'); if (add) add.onchange = function () { var fs = Array.prototype.slice.call(this.files || []); this.value = ''; fs = fs.filter(function (f) { return isImg(f) && !heic(f); }); if (fs.length) queueFiles(fs); };
    ph.querySelectorAll('[data-drop]').forEach(function (b) { b.onclick = function () { dropPhoto(+b.dataset.drop); }; });
    if ($('siusGo')) $('siusGo').onclick = startAnalysis;
    $('siusProg').hidden = !st.busy;
    var tg = m ? m.targetId : (st.tgUser || defTg()), t = T(tg);
    $('siusTg').querySelectorAll('button').forEach(function (b) { var o = b.dataset.v === tg; b.classList.toggle('on', o); b.setAttribute('aria-checked', o ? 'true' : 'false'); b.disabled = st.busy; });
    $('siusGun').hidden = !m && !(st.files.length && !st.busy);
    var gn = '';
    if (m && !st.recId) gn = m.gun.id && !st.tgUser ? wrT('sius.gun_auto', [m.event || T(m.gun.id).name]) : !m.gun.id ? wrT('sius.gun_none') : '';
    $('siusGnote').textContent = gn; $('siusGnote').hidden = !gn;
    $('siusWarn').hidden = !(m && unvOf(tg)); $('siusWarn').textContent = wrT(tg === 'r50' ? 'sius.r50_warn' : 'sius.gun_pistol_warn');
    var h = '', cards = m ? cardList() : [], N = cards.length;
    if (!m && st.files.length) h = ownHTML(); // 照片排好了：上面就是「開始分析」
    else if (!m) h = st.busy ? '' : '<div class="x-empty"><span class="wrx-hat lg" aria-hidden="true">' + HAT + '</span><b>' + esc(wrT('sius.empty_h')) + '</b><p>' + esc(wrT('sius.empty_p')) + '</p><p class="s">' + esc(wrT('sius.tips')) + '</p></div>' + ownHTML(); // v3.1.2：空白時站長也能打開原樣檔
    else {
      if (st.cur >= N) st.cur = Math.max(0, N - 1);
      var ss = S.shotShortOf ? S.shotShortOf(m) : (m.shotShort || null);
      if (ss && S.shotShortHTML) h += S.shotShortHTML(ss, esc); // v3.4.7：頂端紅字「少讀 n 發，請核對」或「無法確認發數，請核對」
      if (m.mk) h += mkNotice(m);
      h += metaHTML(t);
      if (t.threePos && TP()) h += TP().summaryHTML(TP().splitModel(m), esc, wrT, { note: wrT('tp.sius_note') }); // v4.1.0 三姿摘要（跪／臥／立 Total、TOTAL）
      var nS = cards.filter(function (c) { return c.sighter; }).length;
      var sumOk = !ck.bad && !ss;
      h += '<div class="sius-sum' + (ck.bad || ss ? ' bad' : '') + '">' + wrT('sius.summary', [ck.nSighter, ck.nMatch, ck.bad ? '<b class="sius-bad">' + esc(wrT('sius.n_red', [ck.bad])) + '</b>' : (sumOk ? '<b class="sius-ok">' + esc(wrT('sius.all_ok')) + '</b>' : '')]) + '</div>';
      h += ixDropHTML(m);
      h += ownHTML();
      if (m.practice) h += '<div class="sius-xmiss sius-prac" role="note"><b>' + esc(wrT('sius.practice_h')) + '</b><small>' + esc(wrT('sius.practice_p')) + (m.notShot && m.notShot.length ? ' ' + m.notShot.map(function (o) { return wrT(cards.some(function (c) { return c.blk; }) ? 'sius.not_shot_blk' : 'sius.not_shot_lead', [o.blk + 1, o.to]); }).join(' ') : '') + '</small></div>';
      if (m.countHint && !m.practice) h += '<div class="sius-xmiss" role="note"><small>' + esc(wrT('sius.count_hint', [m.countHint.header, m.countHint.got])) + '</small></div>';
      if (ck.subMissing && ck.subMissing.length && st.files.length >= 2) h += '<div class="sius-xmiss" role="note"><b>' + esc(ck.subMissing.map(function (n) { return wrT('sius.sub_missing', [n]); }).join(' / ')) + '</b><small>' + esc(wrT('sius.sub_missing_hint')) + '</small></div>';
      h += '<div class="x-tools"><div class="wr-seg mini" id="siusView" role="radiogroup" aria-label="' + esc(wrT('sius.view_aria')) + '"><button type="button" role="radio" data-v="h" class="' + (view === 'h' ? 'on' : '') + '" aria-checked="' + (view === 'h') + '">' + esc(wrT('sius.view_h')) + '</button><button type="button" role="radio" data-v="v" class="' + (view === 'v' ? 'on' : '') + '" aria-checked="' + (view === 'v') + '">' + esc(wrT('sius.view_v')) + '</button></div>' +
        '<span class="x-dirl">' + esc(wrT('sius.dir_lbl')) + '</span><div class="wr-seg mini" id="siusDir" role="radiogroup" aria-label="' + esc(wrT('sius.dir_lbl')) + '"><button type="button" role="radio" data-v="8" class="' + (dir8 ? 'on' : '') + '" aria-checked="' + dir8 + '">' + esc(wrT('sius.dir_8')) + '</button><button type="button" role="radio" data-v="12" class="' + (dir8 ? '' : 'on') + '" aria-checked="' + !dir8 + '">' + esc(wrT('sius.dir_12')) + '</button></div></div>';
      if (view === 'h') h += '<div class="x-prog" id="siusPg"><div class="bar">' + cards.map(function (c, i) { return '<i data-go="' + i + '" class="' + (i === st.cur ? 'on' : i < st.cur ? 'done' : c.sighter ? 'sg' : '') + (c.rows.some(function (r) { return r.status === 'bad'; }) ? ' bad' : '') + '"></i>'; }).join('') + '</div><b>' + (st.cur + 1) + ' / ' + N + '</b></div>';
      else h += '<div class="x-dh">' + esc(wrT('sius.all_cards', [N])) + '<small>' + esc(wrT('sius.v_sub', [nS, N - nS])) + '</small></div>';
      h += '<div class="x-rail" id="siusRail">' + cards.map(function (c, k) { return cardHTML(c, k, N, t); }).join('') + '</div>';
      h += view === 'h' ? '<div class="x-sw">' + esc(wrT('sius.swipe')) + '<span>' + esc(wrT('sius.tap_edit')) + '</span></div>' : '<div class="x-note">' + esc(wrT('sius.v_note')) + '</div>';
      // 分析頁的分析（統計＋分析模塊）：全部正射／這一張
      h += '<div class="card x-ana"><div class="x-anah"><b id="siusStatsTitle"></b><div class="wr-seg mini" id="siusScope" role="radiogroup"><button type="button" role="radio" data-v="all" class="' + (st.scope === 'all' ? 'on' : '') + '">' + esc(wrT('sius.scope_all')) + '</button><button type="button" role="radio" data-v="card" class="' + (st.scope === 'card' ? 'on' : '') + '">' + esc(wrT('sius.scope_card')) + '</button></div></div><div class="stats" id="siusStats"></div></div><div id="siusMods" class="ana-mods"></div>';
      h += '<div class="card ana-prec-card x-prec"><button type="button" id="siusPrecAdd" class="wr-pill pri"><span class="pr-tx">' + esc(wrT('prec.add')) + '</span></button></div>'; // v3.8.0 新增至個人紀錄
      if (st.timing) h += '<p class="sius-time" id="siusTime">' + esc(m.mk ? wrT('sius.mk_time', [st.timing.n, (st.timing.total / 1000).toFixed(1)]) : timingTx(st.timing)) + '</p>';
      h += '<p class="sius-foot">' + esc(wrT('sius.foot')) + '</p>';
    }
    root.classList.toggle('v', view === 'v'); root.classList.toggle('h', view !== 'v');
    $('siusBody').innerHTML = h; bindOwn(); bindIxDrop();
    if (m) {
      var rail = $('siusRail');
      rail.querySelectorAll('svg.x-svg').forEach(function (svg) { var k = +svg.dataset.card; drawCard(svg, cards[k], t); });
      bindBody(cards, t);
      if (view === 'h') { var cc = rail.children[st.cur]; if (cc) rail.scrollLeft = cc.offsetLeft - (rail.clientWidth - cc.offsetWidth) / 2; }
      renderAna(cards, t);
      var pb = $('siusPrecAdd'); if (pb && App.prec) { pb.onclick = function () { App.prec.add(window.WRPrec.fromSius(siusSummary())); }; App.prec.sync(); }
    }
    var pr = m ? PROB(m, ck) : [];
    var ssBar = m && S.shotShortOf ? S.shotShortOf(m) : null;
    $('siusCnt').textContent = !m ? '' : ck.bad ? wrT('sius.red_n', [ck.bad]) : ssBar && S.shotShortText ? S.shotShortText(ssBar) : pr.length ? wrT('sius.problems_n', [pr.length]) : wrT('sius.problems_0');
    $('siusPrev').disabled = $('siusNext').disabled = !pr.length || st.busy;
    var sv = $('siusSave'); sv.disabled = !m || st.busy || !ck.nMatch && !ck.nSighter; sv.classList.toggle('blocked', !!(m && ck.bad)); sv.setAttribute('aria-disabled', m && ck.bad ? 'true' : 'false');
    root.querySelector('.sius-bar').hidden = !m;
    // v3.4.7 第 26 項：有紅燈 → 這排換成「手動修正紅燈」＋「無視錯誤存檔」；沒紅燈 → 照舊
    var isRed = !!(m && ck.bad), bar = root.querySelector('.sius-bar'); bar.classList.toggle('red', isRed);
    ['siusPrev', 'siusCnt', 'siusNext', 'siusSave'].forEach(function (id) { $(id).hidden = isRed; });
    $('siusFixRed').hidden = $('siusIgnRed').hidden = !isRed; $('siusFixRed').disabled = $('siusIgnRed').disabled = !m || st.busy;
    renderEdit();
  }
  /* v3.8.0 個人紀錄用：這張小白單的正式發（不含試射、要有座標）成績；分數用跟上面「總分」同一套（C.scoreShot） */
  function siusSummary() {
    var m = st && st.model; if (!m || st.busy) return null;
    // 雙子 PR #54 第 2 則：Makoto 紀錄缺整組核對資料（st.ck 或 rows）時不產生摘要，避免把未核對的列算進總分。
    if (!Array.isArray(m.shots)) return null;
    if (!st.ck || !Array.isArray(st.ck.rows)) return null;
    var t = T(m.targetId), n = 0, tot = 0, dec = 0, sig = [];
    m.shots.forEach(function (q, i) { if (!q) return; if (q.sighter || !hasXY(q) || q.unc || !st.ck.rows[i] || st.ck.rows[i].status !== 'ok') return; var sc = C.scoreShot(t, +q.x, +q.y); n++; tot += sc.ring; dec += sc.dec; if (sig.length < 6) sig.push(Math.round(+q.x * 100) + ',' + Math.round(+q.y * 100)); });
    if (!n) return null;
    dec = Math.round(dec * 10) / 10;
    return { id: st.recId || '', sig: (m.date || '') + '|' + sig.join(';'), targetId: t.id, n: n, total: tot, totalDec: dec, avgDec: dec / n, date: m.date || new Date(), name: m.event || '' };
  }
  App.siusSummary = siusSummary;
  function timingTx(tm) {
    var s = function (v) { return v == null ? '—' : (v / 1000).toFixed(1); }, x = tm.m6b || {};
    return wrT('sius.timing', [s(x.total), s(tm.fallback), s(tm.total), tm.n || 1]) + (x.total ? wrT('sius.timing_parts', [s(x.decode), s(x.orient), s(x.segment), s(x.ocr)]) : '');
  }
  function setCur(k, scroll) {
    if (k === st.cur) return; st.cur = k;
    var bar = $('siusPg'); if (bar) { bar.querySelectorAll('i').forEach(function (i, j) { i.classList.toggle('on', j === k); i.classList.toggle('done', j < k); }); bar.querySelector('b').textContent = (k + 1) + ' / ' + bar.querySelectorAll('i').length; }
    $('siusRail').querySelectorAll('.x-card').forEach(function (c, j) { c.classList.toggle('cur', j === k); });
    if (scroll) { var rail = $('siusRail'), cc = rail.children[k]; if (cc) try { rail.scrollTo({ left: cc.offsetLeft - (rail.clientWidth - cc.offsetWidth) / 2, behavior: D.body.classList.contains('fx-anim') ? 'smooth' : 'auto' }); } catch (e) { rail.scrollLeft = cc.offsetLeft; } }
    if (st.scope === 'card') renderAna(cardList(), T(st.model.targetId));
  }
  function bindBody(cards, t) {
    var body = $('siusBody');
    body.querySelectorAll('#siusView button').forEach(function (b) { b.onclick = function () { view = b.dataset.v; try { store.set('wr_sius_view', view); } catch (e) {} render(); }; });
    body.querySelectorAll('#siusDir button').forEach(function (b) { b.onclick = function () { dir8 = b.dataset.v === '8'; render(); }; });
    body.querySelectorAll('#siusScope button').forEach(function (b) { b.onclick = function () { st.scope = b.dataset.v; render(); }; });
    body.querySelectorAll('#siusPg i[data-go]').forEach(function (i) { i.onclick = function () { setCur(+i.dataset.go, true); }; });
    body.querySelectorAll('[data-row]').forEach(function (b) {
      var go = function (e) { var c = b.closest('.x-card'); if (c && view === 'h') setCur(+c.dataset.card, true); var fe = e && e.target.closest && e.target.closest('[data-f]'); pick({ type: 'row', i: +b.dataset.row, f: fe ? fe.dataset.f : null }); };
      b.onclick = function (e) { go(e); };
      b.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } };
    });
    body.querySelectorAll('[data-sub]').forEach(function (b) { b.onclick = function () { pick({ type: 'sub', k: +b.dataset.sub }); }; });
    body.querySelectorAll('[data-total]').forEach(function (b) { b.onclick = function () { pick({ type: 'total' }); }; });
    body.querySelectorAll('[data-meta]').forEach(function (b) { b.onclick = function () { pick({ type: 'meta', f: b.dataset.meta }); }; });
    var rail = $('siusRail'), tm = null;
    if (view === 'h') rail.onscroll = function () { clearTimeout(tm); tm = setTimeout(function () { var mid = rail.scrollLeft + rail.clientWidth / 2, best = 0, bd = 1e9; [].forEach.call(rail.children, function (c, j) { var d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < bd) { bd = d; best = j; } }); setCur(best, false); }, 90); };
    else rail.onscroll = null;
  }
  // 分析頁的分析功能（統計＋分析模塊）：全部正射或目前這一張；方向模塊跟著 8 方向／12 點鐘切換
  function DW8(i) { return [wrT('sius.dir8_0'), wrT('sius.dir8_1'), wrT('sius.dir8_2'), wrT('sius.dir8_3'), wrT('sius.dir8_4'), wrT('sius.dir8_5'), wrT('sius.dir8_6'), wrT('sius.dir8_7')][i] || ''; }
  function renderAna(cards, t) {
    var box = $('siusStats'), mods = $('siusMods'); if (!box || !mods) return;
    var m = st.model, pick2 = st.scope === 'card' && cards[st.cur] ? [cards[st.cur]] : cards.filter(function (c) { return !c.sighter; });
    if (!pick2.length && cards.length) pick2 = [cards[st.cur] || cards[0]];
    var set = [];
    pick2.forEach(function (c) { c.rows.forEach(function (r) { var q = m.shots[r.i]; if (!hasXY(q) || q.unc || r.status !== 'ok') return; set.push({ q: { x: +q.x, y: +q.y, t: q.t || '', n: q.n }, color: c.sighter ? '#8a8a8a' : '#1f6feb', sheet: '', i: q.n == null ? set.length + 1 : q.n }); }); });
    var stt = C.analyzeShots(t, set.map(function (x) { return x.q; }));
    var one = st.scope === 'card';
    $('siusStatsTitle').textContent = one ? wrT('sius.stats_card', [st.cur + 1]) : wrT('sius.stats_all', [set.length]);
    try { App.renderStats(box, t, stt); } catch (e) { box.innerHTML = ''; }
    var h = ''; try { h = App.anaExtraHTML ? App.anaExtraHTML(t, stt, set, true, true) : ''; } catch (e) { h = ''; }
    mods.innerHTML = h;
    mods.querySelectorAll('[data-mod="sius"]').forEach(function (e) { e.remove(); }); // 小白單核對卡是給分析頁看的（這裡上面就是）
    var dm = mods.querySelector('[data-mod="dir"]');
    if (dm) {
      var ct = dm.querySelector('.ana-ct'); if (ct) ct.insertAdjacentHTML('beforeend', '<span class="wrx-dirtag">' + esc(dir8 ? wrT('sius.dir_8') : wrT('sius.dir_12')) + '</span>');
      if (dir8) {
        dm.querySelectorAll('.mod-chip').forEach(function (ch, k) {
          var x = stt.shots[k]; if (!x) return; var i8 = g8(x.x, x.y), svg = ch.querySelector('svg.mod-arr');
          if (svg) svg.innerHTML = '<g transform="rotate(' + (-i8 * 45) + ')"><path d="M-6.5 0H5.5M1.8 -3.8L5.8 0L1.8 3.8" class="ar-ln"/></g>';
          var dc = ch.querySelector('.dc'); if (dc) dc.textContent = DW8(i8);
        });
        var nt = dm.querySelector('.mod-note'); if (nt) nt.textContent = wrT('sius.dir8_note');
      }
    }
    try { if (App.mods && App.mods.after) App.mods.after(mods); } catch (e) {}
  }

  /* ---------- 單手修正 ---------- */
  function pick(sel) {
    st.sel = sel; render();
    var b = $('siusBody'), el = sel.type === 'row' ? b.querySelector('[data-row="' + sel.i + '"]') : sel.type === 'sub' ? b.querySelector('[data-sub="' + sel.k + '"]') : sel.type === 'meta' ? b.querySelector('[data-meta="' + sel.f + '"]') : b.querySelector('[data-total]');
    if (sel.type === 'row' && el && view === 'h') { var c = el.closest('.x-card'); if (c) setCur(+c.dataset.card, true); }
    if (sel.type === 'sub' && el && view === 'h') { var c2 = el.closest('.x-card'); if (c2) setCur(+c2.dataset.card, true); }
    if (el && el.scrollIntoView) try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
    // v3.0.1（White 2026-11-27）：打開編輯面板不自動 focus（不跳鍵盤），使用者點欄位才叫鍵盤；上一個／下一個也一樣
  }
  function step(d) {
    if (!st || !st.model) return;
    var pr = PROB(st.model, st.ck); if (!pr.length) return;
    var key = function (p) { return p.type + ':' + (p.i != null ? p.i : p.k != null ? p.k : ''); }, cur = st.sel ? key(st.sel) : null, idx = -1;
    pr.forEach(function (p, j) { if (key(p) === cur) idx = j; });
    var nx = idx < 0 ? (d > 0 ? 0 : pr.length - 1) : (idx + d + pr.length) % pr.length;
    pick(pr[nx]);
  }
  function fld(id, label, val, mode, bad) { return '<label class="sius-f' + (bad ? ' bad' : '') + '"><span>' + esc(label) + '</span><input id="' + id + '" value="' + esc(val == null ? '' : val) + '" inputmode="' + (mode || 'decimal') + '" autocomplete="off" spellcheck="false"' + (val == null || val === '' ? ' placeholder="' + esc(wrT('sius.not_shot')) + '"' : '') + '></label>'; }
  function tgl(id, label, onv) { return '<button type="button" class="sius-tglb' + (onv ? ' on' : '') + '" id="' + id + '" role="switch" aria-checked="' + (onv ? 'true' : 'false') + '">' + esc(label) + '</button>'; }
  function num(v) { v = String(v).replace(/,/g, '.').replace(/[−–—]/g, '-').replace(/\s+/g, '').trim(); return v === '' || isNaN(+v) ? null : +v; }
  // 時間輸入：「1234.56」「12:34.56」「12.34.56」都接受 → mm:ss.ss；看不懂就照原樣（會標黃）
  function normT(v) { v = String(v).trim(); var m = v.replace(/[^\d]/g, ''); if (/^\d{6}$/.test(m)) return m.slice(0, 2) + ':' + m.slice(2, 4) + '.' + m.slice(4); if (/^\d{5}$/.test(m)) return '0' + m.slice(0, 1) + ':' + m.slice(1, 3) + '.' + m.slice(3); return v; }
  var WHY3 = { tgMis: 'sius.why3_tgmis', dupT: 'sius.why3_dupt', sReads: 'sius.why3_sreads', fieldW: 'sius.why3_fieldw', sub: 'sius.why3_sub', xyAlt: 'sius.why3_xyalt', inner: 'sius.why3_inner', 'sign:x': 'sius.why3_sign', 'sign:y': 'sius.why3_sign', fb: 'sius.why3_fb', arrow: 'sius.why3_arrow', arrowFix: 'sius.why3_arrowfix', demo: 'sius.why3_demo', miss: 'sius.why3_miss', practiceGap: 'sius.why3_pgap', tFix: 'sius.why3_tfix', xyFix: 'sius.why3_xyfix', decSub: 'sius.why3_decsub', decCalc: 'sius.why3_deccalc', noxy: 'sius.why_noxy', subBad: 'sius.why3_subbad', dupRow: 'sius.why3_duprow', decXY: 'sius.why3_decxy', ppConf: 'sius.why3_ppconf', scoreWins: 'sius.why3_scorewins', weakRead: 'sius.why3_weakread', tailKeep: 'sius.why3_tailkeep', notime: 'sius.why3_notime', soft: 'sius.why3_soft' };
  function whyArg(w, q) { // v3.0.3：箭頭改值要列出原本讀到的
    if (w === 'arrowFix') { var o = q && q.ocr && q.ocr.arrowFix, f = o && o.from || {}; return [f.x == null ? '–' : f2(f.x), f.y == null ? '–' : f2(f.y), q.x == null ? '–' : f2(q.x), q.y == null ? '–' : f2(q.y)]; }
    if (w === 'xyFix') { var xf = q && q.ocr && q.ocr.xyFix, fr = xf && xf.from || {}; return [fr.x == null ? '–' : f2(fr.x), fr.y == null ? '–' : f2(fr.y), q.x == null ? '–' : f2(q.x), q.y == null ? '–' : f2(q.y)]; }
    if (w === 'tFix') { var tf = q && q.ocr && q.ocr.tFix; return [tf && tf.from || '–', q.t || '–']; }
    if (w === 'decXY') { var dx = q && q.ocr && q.ocr.decXY; return [dx ? (q.decInt ? String(dx.from) : f1(dx.from)) + (dx.inner ? '*' : '') : '–', q.dec == null ? '–' : (q.decInt ? String(q.dec) : f1(q.dec)) + (q.inner ? '*' : '')]; }
    if (w === 'arrow') { var a = q && q.ocr && q.ocr.arw; var ix = a && a.dir ? ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'].indexOf(a.dir) : -1; return [ix >= 0 ? a.dir + ' ' + DW8(ix) : '?']; }
    return [w.slice(5).toUpperCase()];
  }
  // v3.1.4 混合引擎：兩套辨識讀到的不一樣 → 列出每一欄兩邊的值和目前用哪個（放在原因最前面）
  function ppTx(q) {
    var o = q && q.ocr, a = o && o.ppAlt; if (!a || !o.ppDiff) return '';
    var fv = function (k, z) { if (!z || z[k] == null) return '–'; return k === 'd' ? (q.decInt ? String(z.d) : f1(z.d)) + (z.inner && z.d >= 10 ? '*' : '') : f2(z[k]); };
    var cur = { d: q.dec, inner: q.inner, x: q.x, y: q.y };
    return wrT('sius.why3_ocrdiff', [o.ppDiff.map(function (k) { return wrT('sius.ocrdiff_item', [k === 'd' ? wrT('sius.cf_d') : k.toUpperCase(), fv(k, a.e), fv(k, a.p)]) + wrT('sius.ocrdiff_use', [fv(k, cur)]); }).join('；')]);
  }
  function why(r, q) {
    var od = (r.why || []).some(function (w) { return /^ocrDiff:/.test(w); });
    if (od && r.status !== 'ok') {
      var r2 = {}; for (var k in r) r2[k] = r[k]; r2.why = r.why.filter(function (w) { return !/^ocrDiff:/.test(w); });
      var more = r2.why.length || (r.conflict && r.conflict.length) || r.orange || (r.diff != null && r.diff >= 0.1) || r.innerOk === false || r.missing || (r.miss && r.miss.some(function (c) { return c !== 't'; }));
      var pt = ppTx(q); return pt ? pt + (more ? SSEP() + why0(r2, q) : '') : why0(r2, q);
    }
    return why0(r, q);
  }
  function why0(r, q) {
    // 雙子 PR #54 第 3 則：缺模組時明示暫時無法核對，不套用舊引擎原因文字。
    if (q && q.mk) return window.WRSiusMakoto && typeof window.WRSiusMakoto.why === 'function' ? window.WRSiusMakoto.why(r, q, wrT) : wrT('sius.mk_unavailable');
    if (r.status === 'ok' && q && q.man) return wrT('sius.why_man');
    if (r.status === 'ok' && (r.triWhy === 'G100' || (r.why || []).indexOf('lt:G100') >= 0)) return wrT('sius.why_g100');
    if (r.status === 'ok' && (r.triWhy === 'G66' || (r.why || []).indexOf('lt:G66') >= 0)) return wrT('sius.why_g66');
    if (r.triWhy === 'Yix0') return wrT('sius.why_ixout');
    if (r.triWhy === 'Yix') return wrT('sius.why_ixweak');
    if (r.triWhy === 'Y33' || (r.why || []).indexOf('Y33') >= 0) return wrT('sius.why_y33');
    if (r.triWhy === 'Ymis' || (r.why || []).indexOf('Ymis') >= 0) return wrT('sius.why_ymis');
    if (r.status === 'bad' && ((r.why || []).indexOf('Yfill') >= 0 || (r.why || []).indexOf('cbY') >= 0)) return wrT('sius.why_cby');
    if (r.status === 'ok') return r.ppMark && r.ppMark.length ? wrT('sius.why_ppmark', [ppMarkTx(r)]) : r.cons && r.cons.length ? wrT('sius.why_cons') : wrT('sius.why_ok');
    var ltw = (r.why || []).filter(function (w) { return /^lt:/.test(w); })[0]; // v3.6.0 節點 3：新燈號的原因（紅＝沒讀到；黃＝沒核對成功／兩邊不一樣）
    if (ltw && r.status !== 'ok') { var lk = { 'lt:R1': 'sius.why_missing', 'lt:R2': 'sius.lt_r2', 'lt:Y0': 'sius.lt_y0', 'lt:Y1': 'sius.lt_y1', 'lt:Y2': 'sius.lt_y2', 'lt:Y3': 'sius.lt_y3', 'lt:Yint': 'sius.lt_yint', 'lt:S1': 'sius.lt_s1', 'lt:S2': 'sius.lt_s2' }[ltw]; if (lk) return wrT(lk); }
    if (r.missing && r.status === 'bad') return wrT('sius.why_missing');
    if (r.miss && r.miss.indexOf('xy') >= 0) return wrT('sius.why_noxy');
    if (r.miss && r.miss.indexOf('dec') >= 0) return wrT('sius.why_nodec');
    if ((r.why || []).indexOf('tgMis') >= 0) return wrT('sius.why3_tgmis') + ' ' + wrT('sius.why_diff', [q.decInt ? String(q.dec) : f1(q.dec), calcTx(q, r.calc), q.decInt ? String(Math.round(r.diff)) : f1(r.diff)]); // v3.2.0 靶種可能選錯（審查建議：不要被下一行截走）
    if (r.diff >= 0.2) return wrT('sius.why_diff', [q.decInt ? String(q.dec) : f1(q.dec), calcTx(q, r.calc), q.decInt ? String(Math.round(r.diff)) : f1(r.diff)]);
    if (r.diff === 0.1) return wrT('sius.why_near', [f1(q.dec), calcTx(q, r.calc)]);
    if (r.innerOk === false) return wrT('sius.why_inner');
    var cfN = (r.conflict || []).filter(function (c) { return c !== 't'; }); // v3.2.0：黃燈說明不再寫「時間」（時間只打記號）
    if (cfN.length) return wrT('sius.why_conflict', [cfN.map(function (c) { return { x: wrT('sius.cf_x'), y: wrT('sius.cf_y'), dec: wrT('sius.cf_dec'), t: wrT('sius.cf_t') }[c] || c; }).join(LSEP())]);
    if (r.arrowWarn && !(r.why && r.why.length)) return wrT('sius.why3_arrow', whyArg('arrow', q));
    if (r.why && r.why.length) return r.why.map(function (w) { return wrT(WHY3[w] || WHY3[String(w).split(':')[0]] || 'sius.why_check', whyArg(w, q)); }).join(SSEP()); // 未知原因不寫成時間（Carbon 審查）
    return wrT('sius.why_check'); // v3.2.0：不再用「時間接不上」當預設說明
  }
  function SAVEB() { return '<button type="button" class="sius-done" id="siusEDone">' + esc(wrT('sius.save_one')) + '</button>'; }
  var META = { athlete: 'sius.f_athlete', event: 'sius.f_event', date: 'sius.f_date', lane: 'sius.f_lane' };
  function renderEdit() {
    var box = $('siusEdit'), m = st && st.model, sel = st && st.sel;
    var scr0 = $('siusScrim'); if (scr0) scr0.hidden = true; document.body.classList.remove('sius-ed');
    if (!m || !sel || st.busy) { box.hidden = true; box.innerHTML = ''; D.body.classList.remove('sius-editing'); return; }
    var h = '';
    if (sel.type === 'row') {
      var r = st.ck.rows[sel.i], q = m.shots[sel.i]; if (!r) { st.sel = null; box.hidden = true; return; }
      h += '<div class="sius-eh"><b>' + esc(r.sighter ? (st.model.shots.some(function (x) { return x.sighter && x.blk; }) ? wrT('sius.edit_sighter_b', [(st.model.shots[r.i].blk || 0) + 1, pnOf(st.model.shots[r.i])]) : wrT('sius.edit_sighter', [st.ck.rows.filter(function (x) { return x.sighter && x.i <= r.i; }).length])) : wrT('sius.edit_shot', [r.no])) + '</b><small class="' + (r.orange ? 'or' : r.status) + '">' + esc(why(r, q)) + '</small>' + whyLine(r, q) + '</div>';
      if (q.mk && q.mk.region && st.urls[q.mk.region.photo]) {
        h += '<button id="siusMkCrop" type="button" hidden aria-pressed="false" aria-label="' + esc(wrT('sius.mk_crop')) + '"><canvas aria-hidden="true"></canvas></button>';
      }
      var bad = function (f) { return (r.conflict || []).indexOf(f) >= 0 || (f === 'x' || f === 'y') && (r.miss || []).indexOf('xy') >= 0 && q[f] == null || f === 'dec' && q.dec == null; };
      h += '<div class="sius-fs">' + fld('siusFDec', wrT('sius.col_score'), q.dec == null ? '' : f1(q.dec), 'decimal', bad('dec')) + fld('siusFT', wrT('sius.col_time'), q.t, 'decimal', bad('t')) + fld('siusFX', 'X (mm)', q.x == null ? '' : q.mk ? mkLabel(q.x) : f2(q.x), 'text', bad('x')) + fld('siusFY', 'Y (mm)', q.y == null ? '' : q.mk ? mkLabel(q.y) : f2(q.y), 'text', bad('y')) + '</div>';
      if (q.mk) {
        var srcBox = q.mk.region, starName = q.inner == null ? wrT('sius.mk_star_unknown') : wrT('sius.mk_star');
        h += '<div class="sius-mk-more">' + tgl('siusMkStar', starName, !!q.inner) +
          (q.inner == null ? '<button type="button" id="siusMkNoStar">' + esc(wrT('sius.mk_no_star')) + '</button>' : '') +
          (srcBox && st.files.length ? '<small>' + esc(wrT('sius.mk_photo_source', [srcBox.photo + 1, srcBox.row + 1])) + '</small>' : '') + '</div>';
      }
      var alt = q.ocr && q.ocr.alt, ah = '';
      if (alt) ['dec', 'x', 'y'].forEach(function (f) { (alt[f] || []).forEach(function (v) { if (v == null || v === q[f]) return; ah += '<button type="button" class="sius-alt" data-f="' + f + '" data-v="' + v + '">' + esc((f === 'dec' ? wrT('sius.cf_dec') : f.toUpperCase()) + ' ' + (f === 'dec' ? f1(v) : f2(v))) + '</button>'; }); });
      if (ah) h += '<div class="sius-alts"><small>' + esc(wrT('sius.alt_label')) + '</small>' + ah + '</div>';
      // v3.0.2 B 版（White 2026-11-27）：拿掉內十、刪除這發、上一個、下一個；只留「改成重算的 N」＋「保存」（保存＝當綠燈）
      h += '<div class="sius-ea">' + (r.calc && r.status !== 'ok' && (r.diff == null || r.diff > 0 || r.innerOk === false) ? '<button type="button" class="sius-use" id="siusUse">' + esc(wrT('sius.use_calc', [calcTx(q, r.calc) + (r.calc.inner ? '*' : '')])) + '</button>' : '<span></span>') + SAVEB() + '</div>';
    } else if (sel.type === 'meta') {
      h += '<div class="sius-eh"><b>' + esc(wrT(META[sel.f] || 'sius.f_event')) + '</b><small class="ok">' + esc(wrT('sius.meta_hint')) + '</small></div>';
      h += '<div class="sius-fs one">' + fld('siusFMeta', wrT(META[sel.f] || 'sius.f_event'), metaVal(sel.f), 'text') + '</div><div class="sius-ea"><span></span>' + SAVEB() + '</div>';
    } else {
      var s = sel.type === 'sub' ? st.ck.series[sel.k] : st.ck.total; if (!s) { st.sel = null; box.hidden = true; return; }
      var pr = s.printed || { dec: null, inner: null };
      h += '<div class="sius-eh"><b>' + esc(sel.type === 'sub' ? wrT('sius.series_head', [s.k + 1, s.from, s.to]) : wrT('sius.total_head')) + '</b><small class="' + (s.status === 'ok' ? 'ok' : 'bad') + '">' + esc(s.status === 'ok' ? wrT('sius.why_sub_ok') : wrT('sius.why_sub', [subTx(s.printed), subTx(s.sumPrinted), subTx(s.calc)])) + '</small></div>';
      h += '<div class="sius-fs two">' + fld('siusFSD', wrT('sius.sub_score'), pr.dec == null ? '' : f1(pr.dec)) + fld('siusFSI', wrT('sius.sub_inner'), pr.inner == null ? '' : pr.inner, 'numeric') + '</div>';
      h += '<div class="sius-ea"><button type="button" class="sius-use" id="siusUseSum">' + esc(wrT('sius.use_sum', [subTx(s.sumPrinted)])) + '</button>' + SAVEB() + '</div>';
    }
    box.className = 'sius-edit compact b'; box.innerHTML = '<i class="grab" aria-hidden="true"></i>' + h; box.hidden = false; D.body.classList.add('sius-editing');
    var scr = $('siusScrim'); if (scr) scr.hidden = false; document.body.classList.add('sius-ed'); // 編輯時寶寶先退到後面
    var re = function () { var keep = st.sel; st.ck = CHK(m); st.sel = keep; render(); };
    var bind = function (id, fn) { $(id).onchange = function (ev) { fn(this.value); if (!(ev && ev.noRender)) re(); }; $(id).onkeydown = function (e) { if (e.key === 'Enter') this.blur(); }; };
    if (sel.type === 'row') {
      var q2 = m.shots[sel.i];
      if (q2.mk) { box.classList.add('mk-edit'); mkShowSource(q2); }
      if ($('siusMkNoStar')) $('siusMkNoStar').onclick = function () { edit(q2,'inner',false); re(); };
      if ($('siusMkStar')) $('siusMkStar').onclick = function () { edit(q2, 'inner', !q2.inner); re(); };
      bind('siusFDec', function (v) { edit(q2, 'dec', q2.mk ? mkCleanNumber(v,1) : num(v)); }); bind('siusFT', function (v) { edit(q2, 't', normT(v)); });
      bind('siusFX', function (v) { edit(q2, 'x', q2.mk ? mkCleanNumber(v,2) : num(v)); }); bind('siusFY', function (v) { edit(q2, 'y', q2.mk ? mkCleanNumber(v,2) : num(v)); });
      box.querySelectorAll('.sius-alt').forEach(function (b) { b.onclick = function () { edit(q2, b.dataset.f, +b.dataset.v); re(); }; });
      if ($('siusUse')) $('siusUse').onclick = function () { var c = st.ck.rows[sel.i].calc; edit(q2, 'dec', q2.decInt ? c.ring : c.dec); edit(q2, 'inner', c.inner); re(); };
    } else if (sel.type === 'meta') {
      bind('siusFMeta', function (v) { v = String(v).trim().slice(0, 60); logEd('meta.' + sel.f, m[sel.f] || '', v); m[sel.f] = v; st.metaEd[sel.f] = v; });
    } else {
      var tgtObj = function () { if (sel.type === 'sub') { while (m.subs.length <= sel.k) m.subs.push(null); if (!m.subs[sel.k]) m.subs[sel.k] = { dec: 0, inner: 0 }; return m.subs[sel.k]; } if (!m.total) m.total = { dec: 0, inner: 0 }; return m.total; };
      var keepEd = function (o, f, from) { logEd((sel.type === 'sub' ? 'S' + (sel.k + 1) : 'T') + '.' + f, from, o[f]); if (sel.type === 'sub') st.subEd[sel.k] = { dec: o.dec, inner: o.inner }; else st.totEd = { dec: o.dec, inner: o.inner }; };
      $('siusFSD').onchange = function (ev) { var o = tgtObj(), a = o.dec; o.dec = num(this.value) || 0; keepEd(o, 'dec', a); if (!(ev && ev.noRender)) re(); };
      $('siusFSI').onchange = function (ev) { var o = tgtObj(), a = o.inner; o.inner = Math.round(num(this.value) || 0); keepEd(o, 'inner', a); if (!(ev && ev.noRender)) re(); };
      $('siusUseSum').onclick = function () { var s2 = sel.type === 'sub' ? st.ck.series[sel.k] : st.ck.total, o = tgtObj(), a = o.dec; o.dec = s2.sumPrinted.dec; o.inner = s2.sumPrinted.inner; keepEd(o, 'dec', a); re(); };
    }
    // 保存：先把輸入框裡還沒送出的值套上（按下去的那一刻輸入框才失焦，不能等 change），再收起；逐發＝當綠燈（okd）
    var saved = false, doSave = function (e) {
      if (sel.type === 'row' && m.mk && !bridgeReady()) { toast(wrT('sius.mk_unavailable'), 3000); return; }
      if (saved) return; saved = true; if (e && e.preventDefault) e.preventDefault();
      box.querySelectorAll('input').forEach(function (inp) { if (inp.value !== inp.defaultValue && inp.onchange) { var f0 = inp.onchange; inp.onchange = null; try { f0.call(inp, { noRender: 1 }); } catch (er) {} } });
      if (sel.type === 'row') { var q3 = m.shots[sel.i]; if (q3) {
        // 雙子 PR #54 第 4 則：缺驗證能力時保留輸入、停止確認，不得寫入 okd；不可只在模組存在時才檢查。
        if (q3.mk && !(window.WRSiusMakoto && typeof window.WRSiusMakoto.valid === 'function')) { toast(wrT('sius.mk_unavailable'), 3000); saved = false; return; }
        if (m.mk && !window.WRSiusMakoto.valid(q3)) { toast(wrT('sius.mk_confirm'), 3000); saved = false; return; }
        logEd((q3.n != null ? keyOf(q3) : '?') + '.ok', st.ck.rows[sel.i] ? st.ck.rows[sel.i].status : '', 'ok'); var wasR = st.ck.rows[sel.i] && st.ck.rows[sel.i].status === 'bad'; if (wasR && (q3.dec == null || !isFinite(q3.dec))) { toast(wrT('sius.red_need_score'), 2600); saved = false; return; } q3.ed = 1; q3.okd = 1; q3.unc = 0; delete q3.decCalc; if (wasR) q3.man = 1; if (q3.n != null) { var k3 = keyOf(q3); (st.edits[k3] = st.edits[k3] || {}).ed = 1; st.edits[k3].okd = 1; if (wasR) st.edits[k3].man = 1; } } } // v3.4.7：紅燈要有分數才能存成綠燈，存了標「手動」並單向解除 unc
      st.sel = null; st.ck = CHK(m); render();
    };
    $('siusEDone').onpointerdown = doSave; $('siusEDone').onclick = doSave;
  }

  /* ---------- 存成一般紀錄（分析頁）：紅燈要先改好或標未確認 ---------- */
  // v3.1.2：每發亮燈原因代碼（存檔、原樣檔、上傳檢視資料都用這個）。綠燈經一致性檢查降回來的寫 cons:原本原因
  function whyCodes(r, q) {
    if (!r) return ''; var w = (r.why || []).slice();
    (r.conflict || []).forEach(function (c) { w.push('conflict:' + c); });
    (r.miss || []).forEach(function (c) { w.push('miss:' + c); });
    (r.tMark || []).forEach(function (c) { w.push(c); }); // v3.1.3：時間記號的原因
    (r.ppMark || []).forEach(function (c) { w.push(c); }); // v3.2.0：Paddle 補上／決定的記號
    if (r.tWarn) w.push('tWarn'); if (r.missing) w.push('missing'); if (r.innerOk === false) w.push('inner'); if (r.diff != null && r.diff > 0) w.push('diff:' + r.diff);
    if (r.orange) w.push('orange'); if (q && q.okd) w.push('userOk'); if (q && q.man) w.push('man'); if (q && q.subAcc) w.push('subAcc'); if (r.wasRed) w.push('redSoft'); if (r.subAccHold) w.push('subAccHold');
    if (r.cons && r.cons.length) w.push('cons:' + r.cons.join('+'));
    var seen = {}; return w.filter(function (c) { if (seen[c]) return false; seen[c] = 1; return true; }).join('|');
  }
  function whyLine(r, q) { // v3.1.2：編輯框裡列出原因代碼；重開的紀錄另外列存檔當時的燈號／原因
    var c = whyCodes(r, q), h = (r.tMark ? '<small class="sius-wc sius-tmk-n">' + esc(wrT('sius.tmk', [tMarkTx(r)])) + '</small>' : '') + (c ? '<small class="sius-wc">' + esc(wrT('sius.why_codes', [c])) + '</small>' : '');
    if (q && (q.lt0 || q.why0)) h += '<small class="sius-wc">' + esc(wrT('sius.why_saved', [{ g: wrT('sius.st_ok'), y: wrT('sius.st_bad'), r: wrT('sius.st_bad') }[q.lt0] || '—', q.why0 || '—'])) + '</small>';
    return h;
  }
  function ltOf(r) { return r && r.status === 'ok' ? 'g' : 'r'; }
  function lights(ck) {
    var g = ck.rows.filter(function (r) { return r.status === 'ok'; }).length;
    return { g: g, y: 0, r: ck.rows.length - g }; // keep existing persisted rep schema
  }
  function snapShots(m, ck) { return m.shots.map(function (q, i) { var r = ck.rows[i] || {}; return { n: q.n == null ? null : q.n, s: q.sighter ? 1 : 0, d: q.dec == null ? null : q.dec, in: q.inner ? 1 : 0, t: q.t || '', x: q.x == null ? null : q.x, y: q.y == null ? null : q.y, st: r.status || '', w: whyCodes(r, q), fb: q.fb ? 1 : 0, ed: q.ed ? 1 : 0 }; }); }
  /* ---------- v3.4.7 第 26 項（White 2026-12-05 11:59 提出、12:04 回答）：紅燈兩顆按鈕 ----------
   * 「手動修正紅燈」：所有紅燈一次列在表單裡（可捲動），每發寫第幾發、助手判斷、建議修法，可改分數、時間、X、Y；存回＝綠燈＋「手動」。
   * 「無視錯誤存檔」：先確認「還有 N 發紅燈」，存檔後那些發標「未確認」，歷史／統計／匯出都看得到、不算進統計。 */
  function sugOf(q) { var g = q && q.ocr && q.ocr.subSuggest; return g && g.dec != null && isFinite(g.dec) ? { dec: +g.dec, inner: !!g.inner } : null; }
  function sugTx(g) { return String(Math.round(g.dec)) + (g.inner ? '*' : ''); }
  function redJudge(r, q) {
    if (q.mk || q.dec != null) return why(r, q);
    var a = r.missing ? wrT('sius.rj_missing') : !hasXY(q) ? wrT('sius.rj_nodecxy') : wrT('sius.rj_nodec');
    var rd = wrT('sius.rj_read', [q.t || '—', q.x == null || !isFinite(q.x) ? '—' : f2(q.x), q.y == null || !isFinite(q.y) ? '—' : f2(q.y)]);
    return a + SSEP() + rd;
  }
  function redFix(r, q) {
    if (q.mk) return wrT('sius.red_check_source');
    var g = sugOf(q);
    if (r.calc && hasXY(q)) return wrT('sius.rs_calc', [calcTx(q, r.calc) + (r.calc.inner ? '*' : '')]);
    if (g) return wrT('sius.rs_sub');
    return wrT('sius.rs_photo');
  }
  function redItems() {
    var ck = st.ck, m = st.model, out = [];
    ck.rows.forEach(function (r) { if (r.status === 'bad') out.push({ type: 'row', r: r, q: m.shots[r.i] }); });
    (ck.series || []).forEach(function (sr) { if (sr.short && sr.status === 'bad') out.push({ type: 'short', s: sr }); });
    return out;
  }
  function closeRed() { var b = $('siusRedBg'); if (b) b.remove(); }
  function openRed(errs, drafts) {
    if (!st || !st.model || st.busy) return; closeRed(); st.sel = null; renderEdit();
    var it = redItems(); if (!it.length) return;
    var nR = it.filter(function (x) { return x.type === 'row'; }).length;
    var h = '<div class="modal sius-redf" role="dialog" aria-modal="true" aria-labelledby="siusRedH"><div class="sius-rh"><b id="siusRedH">' + esc(wrT('sius.red_form_h', [st.ck.bad])) + '</b><small>' + esc(wrT('sius.red_form_p')) + '</small></div><div class="sius-rl" id="siusRedList">';
    it.forEach(function (x, j) {
      if (x.type === 'short') {
        var s0 = x.s; h += '<div class="sius-ri short"><div class="sius-rit"><i class="r"></i><b>' + esc(wrT('sius.red_short_h', [s0.k + 1, s0.from, s0.from + 9])) + '</b></div><p class="sius-rj">' + esc(wrT('sius.red_short_p', [s0.n, s0.short])) + '</p><p class="sius-rs">' + esc(wrT('sius.red_short_fix')) + '</p></div>';
        return;
      }
      var r = x.r, q = x.q, g = q.mk ? null : sugOf(q), er = errs && errs[r.i];
      var head = r.sighter ? wrT('sius.red_sg', [pnOf(q) == null ? '—' : pnOf(q)]) : wrT('sius.red_mt', [r.no == null ? (pnOf(q) == null ? '—' : pnOf(q)) : r.no]);
      h += '<div class="sius-ri' + (er ? ' err' : '') + '" data-ri="' + r.i + '"><div class="sius-rit"><i class="r"></i><b>' + esc(head) + '</b><span class="sius-rk">' + esc(r.sighter ? wrT('sius.red_kind_sg') : wrT('sius.red_kind_mt')) + '</span></div>' +
        '<p class="sius-rj"><span>' + esc(wrT('sius.red_judge')) + '</span>' + esc(redJudge(r, q)) + '</p><p class="sius-rs"><span>' + esc(wrT('sius.red_fix_lbl')) + '</span>' + esc(redFix(r, q)) + '</p>' +
        '<div class="sius-fs sius-rfs">' + fld('siusRD' + j, wrT('sius.col_score'), q.dec == null ? '' : f1(q.dec) + (q.inner ? '*' : ''), 'text', true) + fld('siusRT' + j, wrT('sius.col_time'), q.t, 'decimal') + fld('siusRX' + j, 'X (mm)', q.x == null ? '' : q.mk ? mkLabel(q.x) : f2(q.x), 'text') + fld('siusRY' + j, 'Y (mm)', q.y == null ? '' : q.mk ? mkLabel(q.y) : f2(q.y), 'text') + '</div>' +
        (g ? '<button type="button" class="sius-rsug" data-sug="' + j + '" data-v="' + esc(sugTx(g)) + '">' + esc(wrT(g.inner ? 'sius.sug_inner' : 'sius.sug_ring', [String(Math.round(g.dec))])) + '</button>' : '') +
        (!q.mk && r.calc && hasXY(q) ? '<button type="button" class="sius-rsug calc" data-sug="' + j + '" data-v="' + esc(calcTx(q, r.calc) + (r.calc.inner ? '*' : '')) + '">' + esc(wrT('sius.use_calc', [calcTx(q, r.calc) + (r.calc.inner ? '*' : '')])) + '</button>' : '') +
        ((q.mk || q.dec != null) ? '<label class="sius-confirm-row"><input type="checkbox" id="siusReviewed' + j + '">' + esc(wrT('sius.red_reviewed')) + '</label>' : '') +
        (er ? '<p class="sius-rerr" role="alert">' + esc(wrT(q.mk ? 'sius.mk_confirm' : 'sius.red_need_score')) + '</p>' : '') + '</div>';
    });
    h += '</div><div class="row sius-rft"><button type="button" class="no">' + esc(wrT('sius.red_cancel')) + '</button><button type="button" class="primary yes"' + (nR ? '' : ' disabled') + '>' + esc(wrT('sius.red_apply')) + '</button></div></div>';
    var bg = D.createElement('div'); bg.className = 'modal-bg sius-redbg'; bg.id = 'siusRedBg'; bg.innerHTML = h; D.body.appendChild(bg);
    // Rebuilding after a partial confirmation reindexes the form. Keep
    // unsubmitted edits by row, never by the old visual position.
    if (drafts) it.forEach(function (x, j) {
      var values = x.type === 'row' && drafts[x.r.i];
      if (!values) return;
      ['D','T','X','Y'].forEach(function (k) { $('siusR' + k + j).value = values[k]; });
    });
    bg.querySelector('.no').onclick = closeRed;
    bg.querySelectorAll('[data-sug]').forEach(function (b) { b.onclick = function () { var inp = $('siusRD' + b.dataset.sug); if (inp) inp.value = b.dataset.v; }; });
    bg.querySelector('.yes').onclick = function () { applyRed(it); };
  }
  // 分數輸入：「10.4」「10*」「9」；* ＝內十
  function parseScore(v) { v = String(v == null ? '' : v).trim(); var star = /\*\s*$/.test(v); var n = num(v.replace(/\*/g, '')); return n == null ? null : { dec: n, inner: star }; }
  function applyRed(it) {
    var m = st.model, errs = {}, drafts = Object.create(null), nOk = 0;
    if (m.mk && !bridgeReady()) { toast(wrT('sius.mk_unavailable'), 3000); return; }
    it.forEach(function (x, j) {
      if (x.type !== 'row') return;
      var q = x.q, r = x.r, sc = parseScore(($('siusRD' + j) || {}).value);
      var values = drafts[r.i] = {};
      ['D','T','X','Y'].forEach(function (k) { values[k] = $('siusR' + k + j).value; });
      if ((q.mk || q.dec != null) && !($('siusReviewed' + j) || {}).checked) return;
      if (q.mk) sc = mkRedScore(($('siusRD' + j) || {}).value, q.decInt);
      if (!sc) { errs[r.i] = 1; return; } // 沒填分數＝還是紅燈（建議值不會自己填進去）
      var tv = normT(($('siusRT' + j) || {}).value || ''), xv = num(($('siusRX' + j) || {}).value || ''), yv = num(($('siusRY' + j) || {}).value || '');
      if (q.mk) {
        xv = mkCleanNumber(($('siusRX' + j) || {}).value, 2);
        yv = mkCleanNumber(($('siusRY' + j) || {}).value, 2);
      }
      if (q.mk && !window.WRSiusMakoto.valid(Object.assign({},q,{dec:sc.dec,inner:sc.inner,x:xv,y:yv}))) { errs[r.i] = 1; return; }
      if (q.dec !== sc.dec) edit(q, 'dec', sc.dec);
      if ((q.mk && q.inner == null) || !!q.inner !== sc.inner) edit(q, 'inner', sc.inner);
      if ((q.t || '') !== tv) edit(q, 't', tv);
      if (q.mk ? !Object.is(q.x, xv) : q.x !== xv) edit(q, 'x', xv);
      if (q.mk ? !Object.is(q.y, yv) : q.y !== yv) edit(q, 'y', yv);
      var g = sugOf(q), acc = !!(g && sc.dec === g.dec && sc.inner === g.inner) ? 1 : 0; // 原封照收小計反推的建議值 → 不回頭用小計核對同組
      q.ed = 1; q.okd = 1; q.man = 1; q.unc = 0; delete q.decCalc; q.subAcc = acc;
      logEd((q.n != null ? keyOf(q) : '?') + '.man', 'bad', acc ? 'subAcc' : 'ok');
      if (q.n != null) { var k = keyOf(q), e = st.edits[k] = st.edits[k] || {}; e.ed = 1; e.okd = 1; e.man = 1; e.subAcc = acc; }
      nOk++;
    });
    if (!nOk && !Object.keys(errs).length) { toast(wrT('sius.red_select'), 3000); return; }
    st.ck = CHK(m); render();
    if (Object.keys(errs).length || st.ck.bad) { openRed(errs, drafts); if (nOk) toast(wrT('sius.red_fixed_part', [nOk, st.ck.bad]), 3000); return; }
    closeRed(); toast(wrT('sius.red_fixed', [nOk]), 2600);
  }
  function ignoreSave() {
    if (!st || !st.model || st.busy) return; var n = st.ck.bad;
    if (!n) { save(); return; }
    ask(wrT('sius.ignore_q', [n]), function () { closeRed(); save({ ignoreRed: true }); }, null, { yes: wrT('sius.ignore_yes'), danger: true });
  }
  function save(opt) {
    var m = st && st.model; if (!m || st.busy) return;
    if (m.mk) {
      st.ck = CHK(m);
      if (st.ck.mkUnavailable) { render(); toast(wrT('sius.mk_unavailable'), 3000); return; }
    }
    var ign = !!(opt && opt.ignoreRed);
    if (st.ck.bad && !ign) { toast(wrT('sius.red_block', [st.ck.bad]), 3600); openRed(); return; }
    var owner = st;
    var go = function () {
      if (st !== owner || owner.busy || owner.model !== m) return;
      if (m.mk) {
        st.ck = CHK(m);
        if (st.ck.mkUnavailable || (st.ck.bad && !ign)) { render(); return; }
      }
      var rec, a = App.acur;
      if (st.recId) {
        rec = App.sessions.filter(function (x) { return x.id === st.recId; })[0]; if (!rec) return;
        if (App.isLocked && rec === a && App.isLocked()) { App.lockToast(); return; }
        if (rec.locked || (rec.sheets || []).some(function (x) { return x.locked; })) { toast(wrT('app.sh_has_locked'), 3600); return; }
      } else if (a && !a.sheets.length && !(App.isLocked && App.isLocked()) && !(App.isShared && App.isShared(a))) rec = a; // 分析頁是空的：直接放進目前這筆
      else rec = App.newAnalysis(m.targetId);
      if (!m.name && !rec.name) m.name = S.recName(m, wrT('sius.name_prefix'));
      var ck = st.ck, prevRep = rec.sius && rec.sius.rep;
      m.shots.forEach(function (q, i) { var r = ck.rows[i]; q.lt = r ? ltOf(r) : null; q.why = r ? whyCodes(r, q) : ''; var keepUnc = !!(q.unc && !q.okd && !q.man); q.unc = (keepUnc || (ign && r && r.status === 'bad')) ? 1 : 0; }); // v3.1.2：每發燈號＋原因寫進存檔；v3.4.7：unc 只能由逐筆人工確認（okd/man）單向解除
      S.toRecord(m, rec); rec.updated = new Date().toISOString();
      var nMiss = +((rec.sius && rec.sius.uncMiss) || 0); // toRecord 已把 shotShort.short 算進 uncMiss
      // A missing number can be reported by both the document and its group.
      var groupMiss = (ck.series || []).reduce(function (n, sr) { return n + (ign && sr.short || 0); }, 0);
      nMiss = m.mk ? Math.max(nMiss,groupMiss) : nMiss + groupMiss;
      if (nMiss) rec.sius.uncMiss = nMiss; else delete rec.sius.uncMiss;
      // 試射超過 10 發：每 10 發一張（11 發＝10＋1，White 指定）
      var out = [];
      rec.sheets.forEach(function (sh) {
        if (!sh.sighter || (sh.shots.length <= 10 && !sh.shots.some(function (q) { return q.b; }))) { out.push(sh); return; }
        // v3.0.3：試射有好幾組時先依組分開，每組再每 10 發一張
        var gs = [], gc = null; sh.shots.forEach(function (q) { var b = q.b || 0; if (!gc || gc.b !== b) { gc = { b: b, a: [] }; gs.push(gc); } gc.a.push(q); });
        var ci = 0; gs.forEach(function (G) { for (var i = 0; i < G.a.length; i += 10) { var c = JSON.parse(JSON.stringify(sh)); c.id = sh.id + (ci ? '_' + ci : ''); ci++; c.shots = G.a.slice(i, i + 10); out.push(c); } });
      });
      rec.sheets = out;
      if (m.athlete) rec.sius.athlete = m.athlete; if (m.lane) rec.sius.lane = m.lane;
      // 測試期回報用（只存在這筆紀錄裡；有同意＋登入才會在存檔時送出，見 report.js）
      var rep = { v: 1, app: App.APP_LABEL || '', eng: m.mk ? 'Makoto.1' : V3() && XC() ? 'v3' : 'main', lights: lights(ck), timing: st.timing || (prevRep && prevRep.timing) || null, log: (prevRep && prevRep.log || []).concat(st.log).slice(-200) };
      rep.wrong = (function () { var k = {}; rep.log.forEach(function (e) { var id = String(e.k).split('.')[0]; if (/^[QM]\d+$/.test(id)) k[id] = 1; }); return Object.keys(k).length; })();
      rec.sius.rep = rep;
      if (App.sessions.indexOf(rec) < 0) App.sessions.unshift(rec);
      App.saveSessions(App.sessions);
      App.acur = rec; App.anaPhotos = {}; App.anaSel = 'all'; try { store.set(App.LS_ACUR, rec.id); } catch (e) {}
      // 第一次存小白單時問一次要不要參加測試期回報（之後在 設定 › 測試期回報 改）
      try { if (App.siusReport) { var _snap = snapShots(m, ck), _nf = st.files.length; App.siusReport.askOnce(function () { App.siusReport.auto(rec, { shots: _snap, files: _nf }).then(function () { if (App.curTab === 'analysis' && App.acur === rec) App.siusReport.card(); }); }); } } catch (e) {}
      st.saved = true; st.log = [];
      if (st.scanId && OWN()) try { OWN().scanMark(st.scanId, { sent: Date.now() }).catch(function () {}); } catch (e) {} // v3.1.2：原樣檔標「已送分析」
      App.showTab('analysis'); if (App.fillAnaCalRing) App.fillAnaCalRing(); App.renderAnalysis(); if (App.syncTargetSel) App.syncTargetSel(); window.scrollTo(0, 0);
      var nU = m.shots.filter(function (q) { return !!q.unc; }).length + nMiss;
      var unk = !!(rec.sius && rec.sius.shotShort && rec.sius.shotShort.unknown);
      toast(nU ? wrT('sius.saved_unc', [ck.nSighter, ck.nMatch, nU]) : unk ? wrT('sius.saved_unc_unknown', [ck.nSighter, ck.nMatch]) : wrT('sius.saved', [ck.nSighter, ck.nMatch]), 3600);
      freeUrls(); st.urls = []; fresh();
    };
    var noxy = m.shots.filter(function (q) { return !hasXY(q); }).length;
    if (noxy) ask(wrT('sius.save_noxy_q', [noxy]), go); else go();
  }
  // 測試用：addPasses 直接餵 OCR 文字（e2e 也會走真的照片 OCR）；addPasses(ps, fb) 第二個＝補漏引擎的讀法
  App.sius = { why0: why0, open: open, close: close, get state() { return st; }, addFiles: function (fs) { addFiles(fs); },
    addPasses: function (ps, fb, pp) { build(); if (!st) fresh(); st.passes = st.passes.concat(ps); st.fbPasses = st.fbPasses.concat(fb || []); st.ppPasses = (st.ppPasses || []).concat(pp || []); st.model = buildModel(st.passes, st.fbPasses); st.sel = null; recheck(); if (!st.tgUser && !st.gunAsked && !(st.model.gun && st.model.gun.sure)) askGun(); else gunFlow(); },
    pickGun: function (g) { var b = $('siusAsk'); if (b) b.remove(); pickGun(g); }, save: save, recheck: recheck, pick: pick, openRed: openRed, applyRedForm: function () { var b = $('siusRedBg'); if (b) b.querySelector('.yes').click(); }, ignoreSave: ignoreSave, uiLights: uiLights, cbMerge: cbMerge, checkAssets: checkAssets, requiredAssets: requiredAssets, step: step, render: render,
    get view() { return view; }, get dir8() { return dir8; }, cards: function () { return st && st.model ? cardList() : []; },
    keepScan: ownKeep, openScan: openScan, scanList: ownList, reviewPack: function (base) { var O = window.WRSiusOwner; return O && st && st.model ? reviewPack(O, base || 'rvtest') : null; } };

  /* ---------- 小白單三寶寶：自動收邊（跟分析頁寶寶同一套 dock.js；FIG-19 收合動畫）；v4.5.0 抽成獨立模組 xbabies.js（window.WRThreeBabies），行為不變 ---------- */
  var XB = window.WRThreeBabies ? window.WRThreeBabies.make({
    busy: function () { return !!(st && (st.sel || st.busy)) || !!$('siusAsk'); },
    active: function () { return App.curTab === 'sius'; },
    enabled: function () { return !(App.prefs && App.prefs.dockAutoHide === false); },
    toast: toast }) : null;
  function xbHoldOn() { if (XB) XB.holdOn(); } // 排了照片還沒分析／清空 → 保持展開
  function xbGo() { if (XB) XB.go(); } // 按「開始分析」才縮
  /* ---------- 分析頁：小白單核對卡＋射擊節奏卡（App.siusCards 由 app-analysis.js 的 anaExtraHTML 呼叫） ---------- */
  App.siusCards = function (t, set, single, sh, part) { // part：'rhythm'＝只回射擊節奏卡、'check'＝只回核對卡、其他＝兩張都回（v3.4.2：分析頁把節奏卡排到每10發小計正下方）
    var M = App.mods, acur = App.acur, h = '', card = function (title, body, cls, id) { return '<div class="ana-card ' + (cls || '') + '" data-mod="' + id + '" data-mod-name="' + esc(M.plain(title)) + '"><div class="ana-ct">' + M.plain(title) + '</div>' + body + '</div>'; };
    if (acur && acur.sius && !single && part !== 'rhythm') {
      var m = S.fromRecord(acur); if (window.WRSiusMakoto) m = window.WRSiusMakoto.restore(m, acur);
      if (m) {
      var ck = S.check(m), b = '';
      if (acur.sius.unverified || unvOf(acur.targetId)) b += '<p class="sius-samplenote">' + esc(wrT(acur.targetId === 'r50' ? 'sius.r50_warn' : 'sius.card_unverified')) + '</p>';
      b += '<p>' + wrT('sius.card_total', [subTx(ck.total.printed), subTx(ck.total.calc), ck.total.printed && Math.round(ck.total.printed.dec * 10) === Math.round(ck.total.calc.dec * 10) ? '<b class="sius-ok">✓</b>' : '<b class="sius-bad">' + esc(wrT('sius.card_diff')) + '</b>']) + '</p>';
      b += '<table class="sius-ctab"><tr><th>' + esc(wrT('sius.card_series')) + '</th><th>' + esc(wrT('sius.card_printed')) + '</th><th>' + esc(wrT('sius.card_calc')) + '</th></tr>';
      ck.series.forEach(function (s) { var same = s.printed && Math.round(s.printed.dec * 10) === Math.round(s.calc.dec * 10); b += '<tr' + (same ? '' : ' class="bad"') + '><td>' + (s.k + 1) + '</td><td>' + subTx(s.printed) + '</td><td>' + subTx(s.calc) + '</td></tr>'; });
      b += '</table><p class="sius-cnote">' + esc(wrT('sius.card_note', [ck.nSighter])) + '</p><button type="button" class="wr-pill" data-sius-edit="1">' + esc(wrT('sius.card_edit')) + '</button>';
      h += card(wrT('sius.card_title'), b, 'sius-card-ana', 'sius');
      }
    }
    var tl = set.filter(function (x) { return x.q && x.q.t; });
    if (tl.length >= 3 && part !== 'check') {
      var rh = S.rhythm(set.map(function (x) { return x.q; }));
      if (rh.n >= 2) {
        var rb = '<p>' + wrT('sius.rh_avg', [Math.round(rh.avg), Math.round(rh.median), S.fmtSec(rh.span)]) + '</p>';
        if (rh.firstHalf != null && rh.secondHalf != null) rb += '<p>' + wrT('sius.rh_half', [Math.round(rh.firstHalf), Math.round(rh.secondHalf), '<b class="sius-rh ' + rh.dir + '">' + esc(rh.dir === 'faster' ? wrT('sius.rh_faster', [Math.abs(Math.round(rh.change * 100))]) : rh.dir === 'slower' ? wrT('sius.rh_slower', [Math.abs(Math.round(rh.change * 100))]) : wrT('sius.rh_steady')) + '</b>']) + '</p>';
        var li = rh.longest.idx, lq = li >= 0 ? set[li] : null;
        if (lq) rb += '<p>' + wrT('sius.rh_longest', [String(lq.q && lq.q.n != null ? lq.q.n : li + 1), S.fmtSec(rh.longest.sec)]) + '</p>';
        if (!single && rh.per10.length >= 2) rb += '<div class="sius-chl">' + esc(wrT('sius.rh_chart10')) + '</div>' + App.lineChart(rh.per10.map(function (x) { return Math.round(x.avg); }), rh.per10.map(function (x) { return x.from + '–' + x.to; }), { title: wrT('sius.rh_chart10') });
        else { var gv = rh.gaps.slice(1).map(function (g) { return g == null ? 0 : Math.round(g); }); if (gv.length >= 2) rb += '<div class="sius-chl">' + esc(wrT('sius.rh_chart_shot')) + '</div>' + App.lineChart(gv, gv.map(function (_, i) { return String(i + 2); }), { title: wrT('sius.rh_chart_shot') }); }
        rb += '<p class="sius-cnote">' + esc(wrT('sius.rh_note')) + '</p>';
        h += card(wrT('sius.rh_title'), rb, 'sius-rh-card', 'rhythm');
      }
    }
    return h;
  };
  D.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-sius-edit]'); if (!b) return;
    var a = App.acur; if (!a || !a.sius) return;
    if (App.lockedBlock && App.lockedBlock()) return;
    open(a);
  });
})(window.WRApp = window.WRApp || {});
