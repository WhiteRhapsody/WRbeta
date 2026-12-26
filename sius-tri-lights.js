/* v3.7.1 三引擎各自燈號＋合併（White 2026-12-07 22:10 定案）。
 * 這份只有資料與規則，不碰畫面、不讀照片。瀏覽器掛在 window.WRSiusTriLights；
 * Node 可用 require('./sius-tri-lights.js')（研發仔仔拿同一份在其他考卷上算錯綠）。
 *
 * 各自綠燈：鷹眼／槳＝分數、X、Y 都有，且分數和座標用 ISSF 公式對得上（v3.6.1 V-b）；
 *           碳引擎＝它自己的 status==='ok'（缺分數或座標時不當綠）。
 * 合併規則寫在 mergeEngineLights：兩個以上亮綠且讀值一樣（分數、X、Y、內十；區段＋發序由呼叫端對齊）才綠；
 *   時間不同只打時鐘記號（跟現行 V-a 一樣）。3 綠相同＝100%，2 綠相同＝66%。
 *   只有一個綠＝黃（33%）。只有一個引擎讀到的列一律不綠。兩個綠但值不同＝黃。沒有綠＝有黃就黃、都紅才紅。
 */
(function (root) {
  'use strict';
  var ENG = ['hawk', 'pp', 'cb'];
  var EPS = 0.005;

  function eqNum(a, b) {
    if (a == null && b == null) return true;
    if (a == null || b == null) return false;
    return Math.abs(Number(a) - Number(b)) < EPS;
  }
  function snap(a) {
    if (!a) return null;
    return { d: a.d == null ? null : a.d, in: !!a.in, t: a.t || '', x: a.x == null ? null : a.x, y: a.y == null ? null : a.y };
  }
  function isRead(a) { return !!(a && (a.d != null || a.x != null || a.y != null)); }
  function isComplete(a) { return !!(a && a.d != null && a.x != null && a.y != null); }
  function sameVal(a, b) { // 分數、內十、X、Y（容差 0.005）；時間不列入，與 White 22:10「時間不同照現行時鐘標記」一致。
    // 研發仔仔 93 發模擬的 same() 另把時間也算進去；時間不同時模擬不會當成兩綠同值，app 仍可綠並打時鐘記號。
    if (!a || !b) return false;
    return eqNum(a.d, b.d) && !!a.in === !!b.in && eqNum(a.x, b.x) && eqNum(a.y, b.y);
  }
  function sameTime(a, b) { return String((a && a.t) || '') === String((b && b.t) || ''); }

  // fit(a) 回傳 true＝分數與座標用 ISSF 公式對得上。沒有 fit 或欄位不齊＝不能綠；單引擎內部正負號分歧（a.sf）最多黃。
  function soloSrcLt(a, dup, fit) {
    if (dup || !isRead(a)) return 'r';
    if (!isComplete(a)) return 'r';
    if (a.sf) return 'y';
    return typeof fit === 'function' && fit(a) ? 'g' : 'y';
  }
  // 漏負號不對稱防護：共識值為正（>=0.01）而第三引擎在相同絕對值上讀到負號（<=-0.01）時才判鏡像反號；
  // 兩綠已一致讀到負號、僅第三引擎漏掉負號時不誤殺。
  function isMirrorSign(a, ref) {
    if (!isComplete(a) || !isComplete(ref)) return false;
    if (Math.abs(Number(a.d) - Number(ref.d)) > 0.05) return false;
    if (Math.abs(Math.abs(Number(a.x)) - Math.abs(Number(ref.x))) > 0.02) return false;
    if (Math.abs(Math.abs(Number(a.y)) - Math.abs(Number(ref.y))) > 0.02) return false;
    return (Number(ref.x) >= 0.01 && Number(a.x) <= -0.01) ||
      (Number(ref.y) >= 0.01 && Number(a.y) <= -0.01);
  }
  function carbonLt(c) {
    if (!c) return 'r';
    var lt = c.status === 'ok' ? 'g' : c.status === 'near' ? 'y' : 'r';
    if (!isComplete(c) && lt === 'g') lt = 'r';
    return lt;
  }
  function pickFill(map) {
    var order = ['cb', 'hawk', 'pp'], i, a;
    for (i = 0; i < order.length; i++) {
      a = map[order[i]] && map[order[i]].a;
      if (isComplete(a)) return snap(a);
    }
    for (i = 0; i < order.length; i++) {
      a = map[order[i]] && map[order[i]].a;
      if (isRead(a)) return snap(a);
    }
    return null;
  }
  function normSrc(s) {
    s = s || {};
    return { a: s.a ? snap(s.a) : null, lt: s.dup ? 'r' : (s.lt || 'r'), dup: !!s.dup };
  }

  /* 可整段替換的合併規則。h／p／c 各為 { a, lt, dup }，lt 已是該引擎自己的燈（'g'／'y'／'r'）。
   * 回傳：
   *   status  'ok' 綠／'near' 黃／'bad' 紅
   *   use     建議寫入該發的值（{d,in,t,x,y} 或 null）
   *   conf    100｜66｜33｜null（只有綠，或單一綠的黃，才有百分比）
   *   tMark   合意的綠燈之間時間不同 → 要打現行時鐘記號
   *   nRead   有讀到的引擎數（重複發序的那一側不算）
   *   nGreen  亮綠的引擎數
   *   nAgree  讀值相同的最大綠燈圈
   *   why     G100／G66／Y33／Ymis／Yfill／R
   *   src     三個引擎正規化後的來源（研發對答案用）
   */
  function mergeEngineLights(h, p, c) {
    var map = { hawk: normSrc(h), pp: normSrc(p), cb: normSrc(c) };
    var nRead = 0, greens = [];
    ENG.forEach(function (k) {
      var s = map[k];
      if (isRead(s.a) && !s.dup) nRead++;
      if (s.lt === 'g' && isComplete(s.a) && !s.dup) greens.push({ k: k, a: s.a });
    });
    function noGreen(extra) {
      var allR = ENG.every(function (k) { return map[k].lt === 'r'; });
      var out = {
        status: allR ? 'bad' : 'near',
        use: pickFill(map),
        conf: null,
        tMark: false,
        nRead: nRead,
        nGreen: greens.length,
        nAgree: 0,
        why: allR ? 'R' : 'Yfill',
        src: map
      };
      if (extra) { var k; for (k in extra) out[k] = extra[k]; }
      return out;
    }
    if (nRead <= 1) {
      if (greens.length === 1) {
        return { status: 'near', use: snap(greens[0].a), conf: 33, tMark: false, nRead: nRead, nGreen: 1, nAgree: 1, why: 'Y33', src: map };
      }
      return noGreen();
    }
    var best = [];
    greens.forEach(function (g) {
      var grp = greens.filter(function (o) { return sameVal(g.a, o.a); });
      if (grp.length > best.length) best = grp;
    });
    if (best.length >= 2) {
      // 合意圈裡若有碳，用碳的數值（與研發仔仔 merge_new 一致；容差內可能仍有 0.00x 差）
      var pick = best[0], bi;
      for (bi = 0; bi < best.length; bi++) if (best[bi].k === 'cb') { pick = best[bi]; break; }
      var use = snap(pick.a), tCount = {}, tBest = use.t || '', tN = 0;
      best.forEach(function (g) {
        var t = String(g.a.t || '');
        tCount[t] = (tCount[t] || 0) + 1;
        if (tCount[t] > tN) { tN = tCount[t]; tBest = t; }
      });
      use.t = tBest;
      var tDiff = best.some(function (g) { return String(g.a.t || '') !== tBest; });
      if (best.length === 2) {
        var inBest = {};
        best.forEach(function (g) { inBest[g.k] = 1; });
        var signClash = ENG.some(function (k) {
          if (inBest[k]) return false;
          var o = map[k];
          return o && !o.dup && isMirrorSign(o.a, use);
        });
        if (signClash) {
          return {
            status: 'near',
            use: use,
            conf: null,
            tMark: tDiff,
            nRead: nRead,
            nGreen: greens.length,
            nAgree: best.length,
            why: 'Ysign',
            src: map
          };
        }
      }
      return {
        status: 'ok',
        use: use,
        conf: best.length >= 3 ? 100 : 66,
        tMark: tDiff,
        nRead: nRead,
        nGreen: greens.length,
        nAgree: best.length,
        why: best.length >= 3 ? 'G100' : 'G66',
        src: map
      };
    }
    if (greens.length >= 2) {
      // 多綠但沒有兩來源同值：黃。取值順序與研發模擬相同：有碳用碳，否則用槳。
      var misUse = null;
      greens.forEach(function (g) { if (g.k === 'cb') misUse = g.a; });
      if (!misUse) greens.forEach(function (g) { if (g.k === 'pp') misUse = g.a; });
      if (!misUse) misUse = greens[0].a;
      return noGreen({ why: 'Ymis', nGreen: greens.length, nAgree: best.length, use: snap(misUse) });
    }
    if (greens.length === 1) {
      return { status: 'near', use: snap(greens[0].a), conf: 33, tMark: false, nRead: nRead, nGreen: 1, nAgree: 1, why: 'Y33', src: map };
    }
    return noGreen();
  }

  var API = {
    ENG: ENG,
    EPS: EPS,
    snap: snap,
    isRead: isRead,
    isComplete: isComplete,
    sameVal: sameVal,
    sameTime: sameTime,
    soloSrcLt: soloSrcLt,
    isMirrorSign: isMirrorSign,
    carbonLt: carbonLt,
    mergeEngineLights: mergeEngineLights
  };
  if (typeof module === 'object' && module.exports) module.exports = API;
  root.WRSiusTriLights = API;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
