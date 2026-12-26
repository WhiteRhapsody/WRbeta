/* WRbeta v3.7.x 小白單「側邊索引」（window.WRSiusIndex；Node 也能 require）。【White 2026-12-07 22:10–22:13「給我通通做出來」；
 *   White 多次指定：左邊發序欄當整張單的骨架，用來算總發數、對齊每一發，而且做在鷹眼上】
 * 做法（全程純 JS，不用 OCR 模型）：
 *   1. 幾何：借用碳引擎的幾何段 WRCarbonGeom.processPhoto（只有影像運算，沒有神經網路）找出每張照片的每一列、列的種類
 *      （表頭 header／Qualification／Match／射擊列／Subtota／Total）和六個欄位位置。
 *   2. 讀發序：每一列射擊列只切左邊發序欄，用 10 個數字樣板（7 張練習單上自動標出來的字形平均）比對，讀出 1～2 位數。
 *      分數欄最右邊有沒有 P（試射記號）也用一個 P 樣板比對。
 *   3. 每張照片：先排除別張單的列（照片上方是上一張單的尾巴、下方是下一張單的開頭），再用 Match 標題、Subtota、P 記號
 *      把射擊列分成試射／正式；每一段用「讀到的發序 − 列序」投票鎖定起始發序（Subtota 一定在 10 的倍數後面）。
 *   4. 全部照片合起來：key＝區段＋發序（試射 Q、正式 M），同一發在幾張照片出現都算同一列。中間有缺號就補一列「推定」。
 *   5. 每一列給把握度：conf 'ok'＝至少一張照片真的讀到這個發序，或那段照片投票一致度高；'weak'＝推定或投票不一致。
 *      整張單有 flags（例如找不到任何發序、區段判斷不了），index.sure＝false 時呼叫端不可刪列（索引沒有的列只降黃）；每一列可不可以綠看 gate()（列 conf 不是 ok 就降黃）。
 * 用法：WRSiusIndex.build(files, opt) → Promise<index>；WRSiusIndex.fromGeom(photoRes) → index（同步，測試用）；
 *   WRSiusIndex.has(index, sighter, pn) → 該列或 null。給燈號用的規則見 gate()。 */
(function (root) {
  'use strict';
  var VERSION = 'ix-1';
  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  function GEOM() { return root.WRCarbonGeom || (typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./sius-carbon-geom.js') : null); }
  // 樣板（×0.01）：TD[0..9] 數字、TP 試射 P；8×12 格，墨量去均值後單位長度。來源：7 張練習單（不含考卷 6 張）
  var TD = [[-14,-11,0,9,6,2,-9,-14,-14,-4,8,3,-2,8,0,-13,-10,6,7,-10,-12,4,8,-8,-4,12,2,-13,-14,-2,12,0,5,15,-3,-14,-14,-8,10,7,7,14,-5,-14,-14,-9,11,9,8,12,-7,-14,-14,-9,11,9,8,13,-5,-14,-14,-7,13,8,2,17,1,-14,-14,0,16,5,-6,14,9,-10,-11,8,17,-3,-11,9,18,3,0,15,9,-11,-13,-3,12,12,11,10,-3,-14],[-7,-7,-2,9,21,7,-6,-7,-7,-6,4,19,27,9,-6,-7,-7,-7,-4,4,22,9,-6,-7,-7,-7,-7,-3,19,10,-6,-7,-7,-7,-7,-3,21,11,-6,-7,-7,-7,-7,-3,22,12,-6,-7,-7,-7,-7,-3,21,11,-6,-7,-7,-7,-7,-3,22,12,-5,-7,-7,-7,-7,-3,22,12,-5,-7,-7,-7,-7,-3,22,12,-6,-7,-7,-7,-7,-3,22,12,-5,-7,-7,-7,-7,-3,17,8,-6,-7],[-9,1,14,13,12,9,-2,-10,-5,7,5,-4,-2,10,8,-6,-1,5,-5,-10,-8,6,12,-3,-5,-2,-8,-10,-5,11,15,-3,-10,-10,-10,-10,4,18,9,-8,-10,-10,-10,-7,15,16,-2,-10,-10,-10,-8,5,13,-1,-10,-10,-10,-8,2,14,1,-10,-10,-10,-10,-1,14,9,-10,-10,-10,-10,-6,11,18,0,-10,-10,-10,-10,2,24,22,5,-2,-3,-5,-8,4,24,25,18,10,7,4,-4],[-10,-2,13,12,11,3,-9,-11,-8,6,5,-3,1,5,-2,-11,-6,-2,-8,-11,-7,4,5,-11,-10,-10,-11,-11,-4,7,5,-10,-11,-11,-9,-5,9,14,-3,-11,-11,-10,0,9,24,19,-1,-10,-11,-10,-6,-3,12,24,14,-6,-11,-11,-11,-11,-5,9,18,4,-11,-11,-11,-11,-10,0,15,9,-5,-2,-8,-11,-8,5,19,8,3,13,2,-6,3,19,21,3,-6,9,14,9,16,18,7,-9],[-11,-11,-11,-11,-6,8,0,-9,-11,-11,-11,-10,5,18,2,-9,-11,-11,-11,-7,13,21,4,-9,-11,-11,-10,3,12,18,5,-8,-11,-11,-2,7,1,13,5,-8,-11,-8,7,1,-7,12,5,-8,-11,1,4,-6,-8,12,7,-7,-6,8,2,-8,-5,15,11,-6,4,18,16,13,15,24,20,4,-3,4,5,2,8,21,18,1,-11,-10,-10,-10,-5,15,9,-6,-11,-11,-11,-11,-6,11,4,-8],[0,12,10,10,10,7,-2,-11,7,15,4,-2,-3,-4,-8,-12,8,12,-5,-12,-12,-12,-12,-12,9,12,-5,-11,-12,-12,-12,-12,10,17,4,-2,-2,-8,-11,-12,9,23,16,8,11,6,-6,-12,-5,-1,-6,-10,-4,12,10,-7,-12,-12,-12,-12,-10,5,17,0,-10,-10,-12,-12,-12,2,18,5,-2,0,-8,-12,-8,9,21,2,2,11,4,-4,4,20,14,-8,-7,9,13,8,13,12,-4,-11],[-14,-12,-1,7,9,7,-3,-13,-14,-2,6,1,-6,0,1,-8,-7,7,1,-11,-14,-12,-9,-11,2,8,-5,-14,-14,-14,-14,-14,6,10,-1,-3,-4,-10,-14,-14,9,21,16,9,8,8,-3,-13,10,24,11,-6,-7,7,11,-4,9,14,-3,-13,-14,-6,10,3,9,11,-6,-14,-14,-8,11,7,8,15,-3,-13,-13,-4,16,6,0,17,11,-5,-5,13,16,-3,-10,5,14,10,11,14,4,-11],[3,15,18,20,19,22,24,10,-6,-4,-2,0,0,10,17,6,-8,-8,-8,-6,-2,9,10,-6,-8,-8,-8,-6,5,16,4,-8,-8,-8,-8,-5,12,17,-2,-8,-8,-8,-8,-2,19,13,-7,-8,-8,-8,-7,2,20,3,-8,-8,-8,-8,-5,8,17,-6,-8,-8,-8,-8,-4,13,13,-8,-8,-8,-8,-7,1,18,6,-8,-8,-8,-8,-6,8,22,-3,-8,-8,-8,-8,-7,7,20,-6,-8,-8,-8],[-15,-6,5,6,6,4,-6,-14,-9,6,3,-7,-7,1,3,-9,-5,6,-5,-16,-15,-8,4,-5,-4,8,-3,-15,-15,-2,11,-4,-10,7,8,-5,-2,12,7,-10,-16,0,19,17,18,18,1,-14,-7,13,12,-3,-2,11,9,-8,5,13,-5,-16,-15,-4,11,3,12,4,-14,-16,-16,-13,4,9,11,5,-12,-16,-16,-12,7,14,10,17,1,-10,-11,3,18,7,-4,12,12,8,8,13,10,-6],[-13,-3,10,9,8,8,-4,-13,-6,11,8,-6,-4,6,7,-9,2,8,-6,-14,-13,-4,9,0,5,5,-9,-14,-14,-6,9,3,6,10,-6,-13,-14,-3,16,6,1,17,6,-8,-9,11,22,6,-10,5,12,6,8,18,22,7,-14,-12,-8,-6,-5,2,16,7,-14,-14,-14,-14,-14,-2,16,5,-12,-11,-13,-14,-10,6,17,-1,-4,6,-3,-10,1,17,9,-10,-11,4,12,9,14,10,-6,-14]];
  var TP = [-2,12,14,11,10,8,-2,-10,2,13,1,-7,-5,2,7,-4,2,11,-4,-11,-11,-4,11,3,3,12,-4,-11,-11,-3,14,5,5,18,3,-7,-5,8,17,1,6,24,19,11,13,16,5,-8,6,22,8,-3,-3,-5,-9,-11,5,18,0,-11,-11,-11,-11,-11,5,17,-1,-11,-11,-11,-11,-11,5,17,-1,-11,-11,-11,-11,-11,5,17,0,-11,-11,-11,-11,-11,2,12,-2,-11,-11,-11,-11,-11];
  var GW = 8, GH = 12, TPL = null;
  function tpl() { if (!TPL) TPL = { d: TD.map(function (t) { return t.map(function (v) { return v / 100; }); }), p: TP.map(function (v) { return v / 100; }) }; return TPL; }
  // 小圖（strip 384×32 的一段）→ 字形清單：8 連通元件、只留中帶、斷筆合併、正規化成 8×12
  function glyphs(S, SW, xa, xb, H) {
    xa = Math.max(0, xa | 0); xb = Math.min(SW, xb | 0); var w = xb - xa, h = H, n = w * h, i, x, y;
    if (w < 4) return [];
    var c = new Uint8Array(n); for (y = 0; y < h; y++) for (x = 0; x < w; x++) c[y * w + x] = S[y * SW + xa + x];
    var srt = Array.prototype.slice.call(c).sort(function (p, q) { return p - q; }), bg = srt[Math.floor(n * 0.9)] || 240, dk = srt[Math.floor(n * 0.01)];
    var thr = Math.min(bg * 0.80, (bg + dk) / 2), ink = new Uint8Array(n), lab = new Int32Array(n), id = 0, comps = [];
    for (i = 0; i < n; i++) ink[i] = c[i] < thr ? 1 : 0;
    for (i = 0; i < n; i++) {
      if (!ink[i] || lab[i]) continue; id++; var st = [i]; lab[i] = id; var k = { x0: w, x1: -1, y0: h, y1: -1, c: 0 };
      while (st.length) {
        var p = st.pop(), px = p % w, py = (p - px) / w; k.c++; if (px < k.x0) k.x0 = px; if (px > k.x1) k.x1 = px; if (py < k.y0) k.y0 = py; if (py > k.y1) k.y1 = py;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var qx = px + dx, qy = py + dy; if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue; var q = qy * w + qx; if (ink[q] && !lab[q]) { lab[q] = id; st.push(q); } }
      }
      comps.push(k);
    }
    var mid = comps.filter(function (k) { var cy = (k.y0 + k.y1) / 2; return cy >= 8 && cy <= h - 8 && k.c >= 3 && !(k.y1 - k.y0 < 4 && (k.y0 < 5 || k.y1 > h - 6)); });
    if (!mid.length) return [];
    var Hm = 0; mid.forEach(function (k) { Hm = Math.max(Hm, k.y1 - k.y0 + 1); });
    var parts = mid.filter(function (k) { return k.y1 - k.y0 + 1 >= Hm * 0.35 || k.c >= 8; }).sort(function (a, b) { return a.x0 - b.x0; }), gl = [];
    parts.forEach(function (k) {
      var L = gl[gl.length - 1];
      if (L && k.x0 <= L.x1 + 1 && (Math.max(L.x1, k.x1) - Math.min(L.x0, k.x0) + 1) <= Hm * 0.9) { L.x0 = Math.min(L.x0, k.x0); L.x1 = Math.max(L.x1, k.x1); L.y0 = Math.min(L.y0, k.y0); L.y1 = Math.max(L.y1, k.y1); L.c += k.c; }
      else gl.push({ x0: k.x0, x1: k.x1, y0: k.y0, y1: k.y1, c: k.c });
    });
    var out = [];
    gl.forEach(function (g) {
      var gh = g.y1 - g.y0 + 1, gw = g.x1 - g.x0 + 1; if (gh < Hm * 0.6 || g.c < 6) return;
      var v = new Float32Array(GW * GH), bw = Math.max(gw, gh * 0.62), bx = g.x0 - (bw - gw) / 2, a, b;
      for (b = 0; b < GH; b++) for (a = 0; a < GW; a++) {
        var sx0 = bx + a * bw / GW, sx1 = bx + (a + 1) * bw / GW, sy0 = g.y0 + b * gh / GH, sy1 = g.y0 + (b + 1) * gh / GH, s = 0, cn = 0;
        for (y = Math.floor(sy0); y < Math.ceil(sy1); y++) for (x = Math.floor(sx0); x < Math.ceil(sx1); x++) { if (x >= g.x0 && x <= g.x1 && y >= 0 && y < h && lab[y * w + x]) s += Math.max(0, bg - c[y * w + x]) / bg; cn++; }
        v[b * GW + a] = cn ? s / cn : 0;
      }
      var m = 0, nn = 0; for (i = 0; i < v.length; i++) m += v[i]; m /= v.length;
      for (i = 0; i < v.length; i++) { v[i] -= m; nn += v[i] * v[i]; } nn = Math.sqrt(nn) || 1; for (i = 0; i < v.length; i++) v[i] /= nn;
      out.push({ x0: g.x0, x1: g.x1, v: v, ar: gw / gh, w: w });
    });
    return out;
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function readN(r) { // → { n, ok }（ok＝把握高）
    var fm = r.fieldsMeta; if (!fm || !r.normStrip) return null;
    var g = glyphs(r.normStrip, fm.stripW || 384, fm.n[0] - 6, fm.n[1] + 4, fm.stripH || 32);
    if (!g.length || g.length > 2) return null;
    var T = tpl().d, s = '', lo = 9, lm = 9;
    g.forEach(function (q) {
      var b = -1, bs = -9, s2 = -9;
      for (var d = 0; d < 10; d++) { var v = dot(T[d], q.v); if (d === 1 && q.ar > 0.5) v -= 0.3; if (d !== 1 && q.ar < 0.3) v -= 0.3; if (v > bs) { s2 = bs; bs = v; b = d; } else if (v > s2) s2 = v; }
      s += b; lo = Math.min(lo, bs); lm = Math.min(lm, bs - s2);
    });
    var n = +s; if (!(n >= 1 && n <= 99) || s.charAt(0) === '0') return null;
    return { n: n, ok: lo > 0.6 && lm > 0.05, s: lo };
  }
  function pScore(r) { // 分數欄最右邊（不貼邊）那幾個字形跟 P 樣板的最大相關
    var fm = r.fieldsMeta; if (!fm || !r.normStrip) return null;
    var SW = fm.stripW || 384, xa = fm.score[0] - 2, xb = Math.min(SW, fm.score[1] + 8), w = xb - xa;
    var g = glyphs(r.normStrip, SW, xa, xb, fm.stripH || 32).filter(function (q) { return q.x1 < w - 3; }), b = -1, T = tpl().p;
    g.forEach(function (q) { var v = dot(T, q.v); if (v > b) b = v; });
    return b;
  }
  // 一段射擊列的起始發序投票：votes＝{off,w}；回傳最多票的 off 和一致度
  function vote(list) {
    var m = {}, tot = 0, best = null, bw = -1;
    list.forEach(function (v) { m[v.off] = (m[v.off] || 0) + v.w; tot += v.w; if (m[v.off] > bw) { bw = m[v.off]; best = v.off; } });
    return best == null ? null : { off: +best, agree: tot ? bw / tot : 0, w: bw };
  }
  // ---------- 一張照片：排除別張單的列 → 分區段 → 鎖定發序 ----------
  // 低解析度（App 解碼上限 4.8MP）時，幾何偶爾把射擊列中間的 Subtota 列判成 header。
  // 孤立的 header（前後緊鄰都是射擊列、上下間距都約一列）實際是 Subtota 列（標籤沒認出），當 subtotal 看（ixFix='hdr'），不切塊。
  function fixLoneHeaders(rows) {
    var out = rows.slice();
    for (var i = 1; i < out.length - 1; i++) {
      var r = out[i], a = out[i - 1], b = out[i + 1];
      if (r.kind !== 'header' || a.kind !== 'shot' || b.kind !== 'shot') continue;
      var pt = r.pitchWork || a.pitchWork || 1;
      var d1 = (r.yCenterWork - a.yCenterWork) / pt, d2 = (b.yCenterWork - r.yCenterWork) / pt;
      if (!(d1 > 0.6 && d1 < 1.6 && d2 > 0.6 && d2 < 1.6)) continue;
      var c = {}; for (var k in r) c[k] = r[k]; c.kind = 'subtotal'; c.ixFix = 'hdr'; out[i] = c;
    }
    return out;
  }
  function photoBlocks(p) { // 以表頭（header）切塊；hdr＝這塊前面有表頭
    var rows = fixLoneHeaders(p.rows || []), blocks = [], cur = { hdr: false, rows: [] }, inH = false;
    rows.forEach(function (r, ri) {
      if (r.kind === 'header') { if (!inH) { blocks.push(cur); cur = { hdr: true, rows: [], hdrY: r.yCenterWork }; } inH = true; return; }
      inH = false; cur.rows.push({ r: r, ri: ri });
    });
    blocks.push(cur);
    blocks.forEach(function (b) { b.nShot = b.rows.filter(function (x) { return x.r.kind === 'shot'; }).length; });
    return blocks;
  }
  function partSplit(shots, pre, subs) { // 一段裡試射／正式的分界 k（shots[0..k) 試射）。subs＝每條 Subtota 前面有幾發
    if (pre === 'match') return { k: 0 };
    var n = shots.length, best = n, bc = 1e9, cs = [];
    for (var k = 0; k <= n; k++) {
      var c = 0, i;
      for (i = 0; i < n; i++) { var ps = shots[i].pS; if (ps == null) continue; if (i < k && ps < 0.45) c += 0.3; else if (i >= k && ps >= 0.6) c += 0.3; }
      // 結構：試射中間不會有 Subtota；正式每 10 發一定有 Subtota（連續超過 10 發沒有 Subtota 就不是正式）
      var subIn = subs.filter(function (a) { return a > 0 && a < k; }).length; c += 5 * subIn;
      if (k < n) { var cuts = [k].concat(subs.filter(function (a) { return a > k; })).concat([n]), run = 0; for (i = 1; i < cuts.length; i++) run = Math.max(run, cuts[i] - cuts[i - 1]); if (run > 10) c += 5 + (run - 10); }
      var reset = k > 0 && k < n && shots[k].rd && shots[k].rd.ok && shots[k].rd.n === 1 && shots[k - 1].rd && shots[k - 1].rd.n > 1;
      var subAfter = subs.some(function (a) { return a > k; });
      if (reset) c -= 3; else if (k > 0 && k < n && !subAfter) c += 6; // 沒有發序重來、也沒有 Subtota 佐證，不在段中間切
      if (pre === 'qual' && k === 0) c += 2;
      cs[k] = c;
      if (c < bc || (c === bc && k > best)) { bc = c; best = k; }
    }
    // 整段同一區段而且沒有 Subtota、不超過 10 發、前面沒標題 → 區段要靠別張照片決定
    var amb = !pre && !subs.length && n <= 10 && (best === 0 || best === n) && Math.abs(cs[0] - cs[n]) < 2;
    return { k: best, amb: amb };
  }
  function lockPart(shots, sec, pre, subs) { // subs：這段裡每條 Subtota 前面有幾發（只對正式段）
    var votes = [];
    if (pre && shots.length) votes.push({ off: 1, w: 2 });
    shots.forEach(function (s, i) { if (s.rd) votes.push({ off: s.rd.n - i, w: s.rd.ok ? 1 : 0.3 }); });
    if (sec === 'M' && subs.length) votes.forEach(function (v) { if (!subs.every(function (a) { return ((v.off - 1 + a) % 10 + 10) % 10 === 0; })) v.w *= 0.15; });
    votes = votes.filter(function (v) { return v.off >= 1 && v.off <= 99; });
    var g = vote(votes); if (!g) return { off: null, agree: 0 };
    // 局部漂移（幾何漏一列或多一列）：前後各 3 列內至少 2 個高把握讀值都指向另一個 off，就局部改用
    shots.forEach(function (s, i) {
      var loc = []; for (var j = Math.max(0, i - 3); j <= Math.min(shots.length - 1, i + 3); j++) { var t = shots[j]; if (t.rd && t.rd.ok) loc.push({ off: t.rd.n - j, w: 1 }); }
      var lv = vote(loc); s.off = g.off; s.drift = false;
      if (lv && lv.off !== g.off && lv.w >= 2 && lv.agree >= 0.66) { s.off = lv.off; s.drift = true; }
      s.n = i + s.off;
    });
    return g;
  }
  function photoIndex(p, blk, flags) {
    var items = [], pre = null, subCnt = 0;
    blk.rows.forEach(function (x) {
      var r = x.r;
      if (r.kind === 'qual') { items.push({ mk: 'qual' }); return; }
      if (r.kind === 'match') { items.push({ mk: 'match' }); return; }
      if (r.kind === 'subtotal') { items.push({ mk: 'sub' }); return; }
      if (r.kind === 'total') { items.push({ mk: 'total' }); return; }
      if (r.kind !== 'shot') return;
      items.push({ r: r, ri: x.ri, y: r.yCenterWork, rd: readN(r), pS: pScore(r), edge: !!r.edgeClipped });
    });
    // 切段：遇到 qual／match 開新段；total 之後的射擊列是下一張單的，不收
    var parts = [], cur = { pre: null, shots: [], subs: [] }, ended = false;
    items.forEach(function (it) {
      if (ended) { if (it.r) it.foreign = true; return; }
      if (it.mk === 'total') { ended = true; return; }
      if (it.mk === 'qual' || it.mk === 'match') { if (cur.shots.length || cur.pre) parts.push(cur); cur = { pre: it.mk, shots: [], subs: [] }; return; }
      if (it.mk === 'sub') { cur.subs.push(cur.shots.length); if (cur.shots.length) cur.shots[cur.shots.length - 1].subAfter = true; return; }
      it.subBefore = cur.subs.length > 0; cur.shots.push(it);
    });
    if (cur.shots.length || cur.pre) parts.push(cur);
    var out = [];
    parts.forEach(function (pt) {
      if (!pt.shots.length) return;
      var sp = partSplit(pt.shots, pt.pre, pt.subs), k = sp.k;
      var sS = pt.shots.slice(0, k), sM = pt.shots.slice(k);
      var subsM = pt.subs.map(function (a) { return a - k; }).filter(function (a) { return a > 0; });
      [['Q', sS, pt.pre === 'qual' ? 'qual' : null], ['M', sM, pt.pre === 'match' ? 'match' : null]].forEach(function (z) {
        if (!z[1].length) return;
        var g = lockPart(z[1], z[0], z[2], z[0] === 'M' ? subsM : []);
        if (g.off == null) { flags.push('noSeq:p' + p.photoIndex); z[1].forEach(function (s) { s.n = null; }); return; }
        var pv = z[1].filter(function (s) { return s.pS != null; }), pAvg = pv.length ? pv.reduce(function (a, s) { return a + (s.pS >= 0.6 ? 1 : 0); }, 0) / pv.length : null;
        z[1].forEach(function (s) { s.sec = z[0]; s.agree = g.agree; });
        out.push({ amb: sp.amb, sec: z[0], pre: z[2], n0: z[1][0].n, n1: z[1][z[1].length - 1].n, cnt: z[1].length, agree: Math.round(g.agree * 100) / 100, pRate: pAvg == null ? null : Math.round(pAvg * 100) / 100, shots: z[1] });
      });
    });
    return out;
  }
  // ---------- 全部照片 → 一份索引 ----------
  function fromGeom(photoRes, opt) {
    opt = opt || {}; var t0 = now(), flags = [];
    var PB = (photoRes || []).map(function (p) { return { p: p, blocks: photoBlocks(p) }; });
    // 本張單的開頭＝表頭後面射擊列最多的那一塊（同數取前面的照片）
    var start = null;
    PB.forEach(function (x, pi) { x.blocks.forEach(function (b, bi) { if (b.hdr && b.nShot > 0 && (!start || b.nShot > start.n)) start = { pi: pi, bi: bi, n: b.nShot }; }); });
    var parts = [], foreign = 0;
    PB.forEach(function (x, pi) {
      x.blocks.forEach(function (b, bi) {
        var mine;
        if (!start) mine = true;
        else if (pi === start.pi) mine = bi === start.bi;           // 開頭那張：表頭前＝上一張單的尾巴，下一個表頭後＝下一張單
        else mine = bi === 0;                                       // 其他照片：第一個表頭之後是下一張單
        if (!mine) { foreign += b.nShot; if (b.hdr && b.nShot >= 3 && pi !== start.pi) flags.push('otherHdr:p' + x.p.photoIndex); return; }
        photoIndex(x.p, b, flags).forEach(function (pt) { pt.photo = x.p.photoIndex; parts.push(pt); });
      });
    });
    // 區段不確定的段（≤10 發、沒標題、沒 Subtota）：看哪個區段跟別張照片確定的列重疊多
    var sure = {}; parts.forEach(function (pt) { if (!pt.amb) pt.shots.forEach(function (s) { if (s.n != null) sure[pt.sec + s.n] = 1; }); });
    parts.forEach(function (pt) {
      if (!pt.amb) return;
      var oth = pt.sec === 'Q' ? 'M' : 'Q', a = 0, b = 0;
      pt.shots.forEach(function (s) { if (s.n == null) return; if (sure[pt.sec + s.n]) a++; if (sure[oth + s.n]) b++; });
      if (b > a) { pt.sec = oth; pt.shots.forEach(function (s) { s.sec = oth; }); }
      if (a === b) { pt.ambLeft = true; flags.push('secUnsure:p' + pt.photo); }
    });
    // 合併：key＝Q/M＋發序
    var map = {};
    parts.forEach(function (pt) {
      pt.shots.forEach(function (s) {
        if (s.n == null) return;
        var k = pt.sec + s.n, e = map[k] || (map[k] = { s: pt.sec === 'Q' ? 1 : 0, n: s.n, src: [], readOk: 0, dupIn: 0, hasPre: false });
        if (pt.pre) e.hasPre = true;
        if (e.src.some(function (z) { return z.photo === pt.photo; })) e.dupIn = 1;
        e.src.push({ amb: !!pt.ambLeft, photo: pt.photo, ri: s.ri, y: s.y, read: s.rd ? s.rd.n : null, agree: pt.agree, drift: s.drift, edge: s.edge });
        if (s.rd && s.rd.ok && s.rd.n === s.n) e.readOk++;
      });
    });
    var rows = [], cnt = { Q: 0, M: 0 }, BIG_GAP = 5;
    ['Q', 'M'].forEach(function (sec) {
      var present = Object.keys(map).filter(function (k) { return k.charAt(0) === sec; }).map(function (k) { return map[k].n; }).sort(function (a, b) { return a - b; });
      if (!present.length) return;
      var bigGapAfter = false, secMax = 0, prevN = 0;
      for (var pi2 = 0; pi2 < present.length; pi2++) {
        var curN = present[pi2];
        var gapLen = curN - prevN - 1;
        if (gapLen >= BIG_GAP) {
          // 大斷層（例如拆頁下半截無表頭漂移成 69–80）：不憑空補出數十個假 gap 列
          flags.push('bigGap:' + sec + ':' + (prevN + 1) + '-' + (curN - 1));
          // 序列開頭的大缺口＝只拍到後半截（例如只上傳 11–20），不是前面已有列之後的漂移段
          if (prevN > 0) bigGapAfter = true;
        } else if (gapLen > 0) {
          for (var gn = prevN + 1; gn < curN; gn++) {
            rows.push({ s: sec === 'Q' ? 1 : 0, n: gn, conf: 'weak', why: 'gap', src: [] });
            flags.push('gap:' + sec + gn);
            if (!bigGapAfter) secMax = Math.max(secMax, gn);
          }
        }
        var e = map[sec + curN];
        var drifted = bigGapAfter && !e.hasPre;
        var good = !drifted && e.src.some(function (z) { return !z.amb; }) && (e.readOk > 0 || e.src.some(function (z) { return z.agree >= 0.6 && !z.drift && !z.edge; }));
        var why = drifted ? 'gapDrift' : e.dupIn ? 'dupInPhoto' : good ? '' : 'lowAgree';
        rows.push({ s: e.s, n: curN, conf: good && !e.dupIn ? 'ok' : 'weak', why: why, src: e.src, readOk: e.readOk });
        if (!drifted) secMax = Math.max(secMax, curN);
        prevN = curN;
      }
      cnt[sec] = secMax || present.length;
    });
    // 尾端把握度：最後一列只有推定／弱 → 那幾列 weak（已在上面）；整張單沒讀到任何發序或有大斷層 → 不可用
    var nOk = rows.filter(function (r) { return r.conf === 'ok'; }).length;
    var sure = rows.length > 0 && nOk >= rows.length * 0.9 && !flags.some(function (f) { return /^(?:noSeq|bigGap)/.test(f); });
    if (!rows.length) flags.push('empty');
    return {
      v: VERSION, sure: sure, nSighter: cnt.Q, nMatch: cnt.M, rows: rows, flags: flags, foreignShots: foreign,
      parts: parts.map(function (pt) { return { amb: pt.amb ? (pt.ambLeft ? 'left' : 'solved') : 0, photo: pt.photo, sec: pt.sec, pre: pt.pre, n0: pt.n0, n1: pt.n1, cnt: pt.cnt, agree: pt.agree, pRate: pt.pRate }; }),
      ms: Math.round(now() - t0)
    };
  }
  function has(ix, sighter, pn) {
    if (!ix || !ix.rows) return null; var s = sighter ? 1 : 0, n = +pn;
    if (!ix._k) { ix._k = {}; ix.rows.forEach(function (r) { ix._k[r.s + ':' + r.n] = r; }); }
    return ix._k[s + ':' + n] || null;
  }
  /* 給燈號用（在 mergeEngineLights 之前呼叫）：回傳 'out'＝索引沒有這一列（任何引擎都不能綠）、'weak'＝有但把握不夠（最多黃）、
   *   'ok'＝可以照三引擎規則、null＝索引不能用（照原本流程，不擋）。 */
  function gate(ix, sighter, pn) {
    if (!ix || !ix.rows || !ix.rows.length) return null;
    var r = has(ix, sighter, pn);
    if (!r) return 'out';
    if (r.conf !== 'ok') return 'weak';   // 逐列判斷；整張 sure 只決定能不能刪掉索引沒有的列
    return 'ok';
  }
  function decode(f, maxPx) {
    var C = root.WRSiusCarbon; if (C && C.decodeToGray) return C.decodeToGray(f, maxPx);
    return Promise.reject(new Error('ix-nodecode'));
  }
  // build(files)：解碼 → 幾何（保留每列小條）→ 索引；小條用完就丟。opt.keepGeom＝把幾何結果（不含小條）留在 index.geom
  function build(files, opt) {
    opt = opt || {}; var t0 = now(), G = GEOM();
    if (!G || !G.processPhoto) return Promise.reject(new Error('ix-nogeom'));
    return Promise.all((files || []).map(function (f) { return f && f.g ? Promise.resolve(f) : decode(f, opt.maxPx); })).then(function (grays) {
      var t1 = now();
      var pr = grays.map(function (g, i) { var o = G.processPhoto(g, i, { keepStrips: true }); return o; });
      var t2 = now(), ix = fromGeom(pr, opt);
      pr.forEach(function (p) { (p.rows || []).forEach(function (r) { delete r.normStrip; }); });
      ix.timing = { decodeMs: Math.round(t1 - t0), geomMs: Math.round(t2 - t1), readMs: ix.ms, totalMs: Math.round(now() - t0) };
      return ix;
    });
  }
  // 被索引確定排除的列：留下區段、發序、三個引擎各自讀到的值（給畫面「已排除 N 列」點開看）
  function snapVal(a) {
    if (!a) return null;
    if (a.d == null && a.x == null && a.y == null && !a.t) return null;
    return { d: a.d == null ? null : a.d, in: !!a.in, t: a.t || '', x: a.x == null ? null : a.x, y: a.y == null ? null : a.y };
  }
  function packDropped(q, h, p, c) {
    var src = function (e) { return e && e.a ? snapVal(e.a) : snapVal(e); };
    return {
      s: q && (q.sighter || q.s === 1) ? 1 : 0,
      pn: q && (q.pn != null ? q.pn : q.n),
      hawk: src(h), pp: src(p), cb: src(c)
    };
  }
  function fmtDroppedVal(a) {
    if (!a || (a.d == null && a.x == null && a.y == null && !a.t)) return '';
    var d = a.d, ds;
    if (d == null) ds = '—';
    else if (Math.abs(d - Math.round(d)) < 1e-9) ds = String(Math.round(d));
    else ds = (Math.round(d * 10) / 10).toFixed(1);
    var xy = (a.x == null && a.y == null) ? '' : (' ' + (a.x == null ? '—' : a.x) + '/' + (a.y == null ? '—' : a.y));
    return ds + (a.in ? '*' : '') + (a.t ? ' ' + a.t : '') + xy;
  }
  var api = { VERSION: VERSION, build: build, fromGeom: fromGeom, has: has, gate: gate, packDropped: packDropped, fmtDroppedVal: fmtDroppedVal, _readN: readN, _pScore: pScore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WRSiusIndex = api;
})(typeof window !== 'undefined' ? window : this);
