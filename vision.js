/* 靶面-預報系統：照片自動校正與彈孔偵測（純 JS，無外部函式庫）
 * 1) 找黑色瞄準區（最大、最圓、不碰邊的暗色區塊）→ 沿射線找邊緣 → 擬合橢圓 → 仿射換算 px↔mm
 * 2) 把照片重新取樣成「以 mm 為單位」的正面靶圖 → 依黑區／白區背景找出亮（黑區內）或暗（白區）的異常
 *    → 形態學去掉環線與數字 → 連通區塊 → 依面積估計重疊發數並以 k-means 分開
 */
if (typeof wrT === 'undefined' && typeof require === 'function') { try { require('./i18n/i18n.js'); } catch (e) {} } // v2.2.0：在 Node（測試）也有 wrT（預設繁體中文）
(function (root) {
  'use strict';

  function grayFromRGBA(data, w, h) {
    var g = new Float32Array(w * h);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
    return g;
  }
  // 黃色度（米色紙偏黃，白色/灰色底板不黃）：(R+G)/2 − B
  function chromaFromRGBA(data, w, h) {
    var c = new Float32Array(w * h);
    for (var i = 0, j = 0; i < c.length; i++, j += 4) c[i] = (data[j] + data[j + 1]) / 2 - data[j + 2];
    return c;
  }
  function downsample(g, w, h, f) {
    var W = Math.floor(w / f), H = Math.floor(h / f), o = new Float32Array(W * H), n = f * f;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var s = 0; for (var dy = 0; dy < f; dy++) { var row = (y * f + dy) * w + x * f; for (var dx = 0; dx < f; dx++) s += g[row + dx]; }
      o[y * W + x] = s / n;
    }
    return { g: o, w: W, h: H };
  }
  function boxBlur(g, w, h, r) {
    var t = new Float32Array(w * h), o = new Float32Array(w * h), d = 2 * r + 1;
    for (var y = 0; y < h; y++) { var s = 0, row = y * w;
      for (var x = -r; x <= r; x++) s += g[row + Math.min(w - 1, Math.max(0, x))];
      for (x = 0; x < w; x++) { t[row + x] = s / d; s += g[row + Math.min(w - 1, x + r + 1)] - g[row + Math.max(0, x - r)]; } }
    for (var x2 = 0; x2 < w; x2++) { var s2 = 0;
      for (var y2 = -r; y2 <= r; y2++) s2 += t[Math.min(h - 1, Math.max(0, y2)) * w + x2];
      for (y2 = 0; y2 < h; y2++) { o[y2 * w + x2] = s2 / d; s2 += t[Math.min(h - 1, y2 + r + 1) * w + x2] - t[Math.max(0, y2 - r) * w + x2]; } }
    return o;
  }
  function otsu(g) {
    var hist = new Float64Array(256), n = g.length;
    for (var i = 0; i < n; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
    var sB = 0, wB = 0, best = 0, thr = 128;
    for (i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; var wF = n - wB; if (!wF) break;
      sB += i * hist[i]; var mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = i; } }
    return thr + 0.5;
  }
  function labelComponents(mask, w, h) { // 4-連通
    var lab = new Int32Array(w * h), comps = [], stack = new Int32Array(w * h), id = 0;
    for (var p0 = 0; p0 < w * h; p0++) {
      if (!mask[p0] || lab[p0]) continue;
      id++; var c = { id: id, area: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, minx: w, maxx: 0, miny: h, maxy: 0, border: false, pix: null };
      var sp = 0; stack[sp++] = p0; lab[p0] = id;
      while (sp) {
        var p = stack[--sp], x = p % w, y = (p - x) / w;
        c.area++; c.sx += x; c.sy += y; c.sxx += x * x; c.syy += y * y; c.sxy += x * y;
        if (x < c.minx) c.minx = x; if (x > c.maxx) c.maxx = x; if (y < c.miny) c.miny = y; if (y > c.maxy) c.maxy = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) c.border = true;
        if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      comps.push(c);
    }
    return { lab: lab, comps: comps };
  }
  function ellipseFromMoments(n, sx, sy, sxx, syy, sxy) {
    var mx = sx / n, my = sy / n, cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
    var tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    var l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
    return { cx: mx, cy: my, a: 2 * Math.sqrt(l1), b: 2 * Math.sqrt(l2) };
  }
  function bilinear(g, w, h, x, y) {
    if (!(x >= 0 && y >= 0 && x <= w - 1.001 && y <= h - 1.001)) return -1; // 審查 C8：寫成正向判斷，NaN（透視分母 0）也當畫面外
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  }
  // v3.4.0：大陣列改用 quickselect（O(n)，結果跟排序後取 a[n>>1] 完全一樣）；以前每次都排序整個陣列，佔彈孔偵測 7 成時間
  function median(arr) {
    var n = arr.length; if (!n) return NaN;
    if (n < 64) { var a0 = Array.prototype.slice.call(arr).sort(function (p, q) { return p - q; }); return a0[n >> 1]; }
    var a = new Float64Array(arr); // 雙子 3：直接複製（值一樣）
    return selectK(a, n >> 1);
  }
  function selectK(a, k) { // 原地 quickselect：回傳第 k 小（0 起算）
    var lo = 0, hi = a.length - 1, t;
    while (hi > lo) {
      var mid = (lo + hi) >> 1; // 三數取中當樞紐
      if (a[mid] < a[lo]) { t = a[mid]; a[mid] = a[lo]; a[lo] = t; }
      if (a[hi] < a[lo]) { t = a[hi]; a[hi] = a[lo]; a[lo] = t; }
      if (a[hi] < a[mid]) { t = a[hi]; a[hi] = a[mid]; a[mid] = t; }
      var pv = a[mid], i = lo, j = hi;
      while (i <= j) { while (a[i] < pv) i++; while (a[j] > pv) j--; if (i <= j) { t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
      if (k <= j) hi = j; else if (k >= i) lo = i; else return a[k];
    }
    return a[k];
  }

  // ---- 1. 找黑色瞄準區 ----
  // 光線不均（一側陰影、檯燈）時，整張用同一個門檻會把暗側的紙也當成黑區：
  // 先估計「紙的亮度」分布（大範圍最大值濾波＋平滑），再把每個像素除以它
  function flattenLight(g, w, h, r) {
    var t = new Float32Array(w * h), o = new Float32Array(w * h), x, y, k, m;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) { m = 0; for (k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k += 2) if (g[y * w + k] > m) m = g[y * w + k]; t[y * w + x] = m; }
    for (x = 0; x < w; x++) for (y = 0; y < h; y++) { m = 0; for (k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k += 2) if (t[k * w + x] > m) m = t[k * w + x]; o[y * w + x] = m; }
    var bg = boxBlur(o, w, h, r), out = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) out[i] = Math.min(255, 200 * g[i] / Math.max(8, bg[i]));
    return out;
  }
  function findBlackBlob(g, w, h) {
    var f = Math.max(1, Math.ceil(Math.max(w, h) / 500));
    var s = downsample(g, w, h, f), sg = boxBlur(s.g, s.w, s.h, 1);
    return findBlackBlobIn(sg, s.w, s.h, f) || findBlackBlobIn(flattenLight(sg, s.w, s.h, Math.round(Math.max(s.w, s.h) / 10)), s.w, s.h, f) ||
      blobLowThr(sg, s.w, s.h, f);
  }
  // v4.1.0 研發（50m）：前兩種都找不到才跑（10m 原本找得到的照片結果不變）。陰影斜切過黑區時，陰影裡的紙會低於 otsu 門檻、
  // 和黑區連成一塊（不圓）。改用比 otsu 低的門檻（黑區本身遠比陰影裡的紙暗）再找一次。
  function blobLowThr(sg, W, H, f) {
    var thr = otsu(sg), r = null;
    [0.6, 0.45, 0.3].some(function (k) { r = findBlackBlobIn(sg, W, H, f, null, null, thr * k); return !!r; });
    return r;
  }
  // v1.7.1：列出所有候選黑區（面積門檻可調，給「靶紙在照片裡很小」時放大重試用），依分數由高到低
  function findBlackBlobs(g, w, h, minFrac) {
    var f = Math.max(1, Math.ceil(Math.max(w, h) / 500));
    var s = downsample(g, w, h, f), sg = boxBlur(s.g, s.w, s.h, 1), all = [];
    findBlackBlobIn(sg, s.w, s.h, f, minFrac, all);
    findBlackBlobIn(flattenLight(sg, s.w, s.h, Math.round(Math.max(s.w, s.h) / 10)), s.w, s.h, f, minFrac, all);
    all.sort(function (a, b) { return b.score - a.score; });
    var out = []; all.forEach(function (c) { if (!out.some(function (o) { return Math.hypot(o.cx - c.cx, o.cy - c.cy) < 0.5 * Math.min(o.R, c.R) && Math.max(o.R, c.R) < 1.4 * Math.min(o.R, c.R); })) out.push(c); });
    return out;
  }
  function findBlackBlobIn(sg, W, H, f, minFrac, list, thrFix) {
    var thr = thrFix || otsu(sg), mask = new Uint8Array(W * H);
    for (var i = 0; i < mask.length; i++) mask[i] = sg[i] < thr ? 1 : 0;
    var L = labelComponents(mask, W, H), best = null, mf = minFrac || 0.004;
    L.comps.forEach(function (c) {
      if (c.border || c.area < W * H * mf) return;
      // 填補內部（彈孔、白色環線造成的洞）
      var bw = c.maxx - c.minx + 3, bh = c.maxy - c.miny + 3, out = new Uint8Array(bw * bh), st = [], ox = c.minx - 1, oy = c.miny - 1;
      var inC = function (x, y) { var X = x + ox, Y = y + oy; return X >= 0 && Y >= 0 && X < W && Y < H && L.lab[Y * W + X] === c.id; };
      st.push(0); out[0] = 1;
      while (st.length) { var p = st.pop(), x = p % bw, y = (p - x) / bw;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var X = x + d[0], Y = y + d[1]; if (X < 0 || Y < 0 || X >= bw || Y >= bh) return; var q = Y * bw + X; if (!out[q] && !inC(X, Y)) { out[q] = 1; st.push(q); } }); }
      var n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      for (var yy = 0; yy < bh; yy++) for (var xx = 0; xx < bw; xx++) if (!out[yy * bw + xx]) { var X = xx + ox, Y = yy + oy; n++; sx += X; sy += Y; sxx += X * X; syy += Y * Y; sxy += X * Y; }
      var e = ellipseFromMoments(n, sx, sy, sxx, syy, sxy);
      var round = n / (Math.PI * e.a * e.b), axis = e.b / e.a;
      if (round < 0.85 || round > 1.12 || axis < 0.6) return;
      var dc = Math.hypot(e.cx - W / 2, e.cy - H / 2) / Math.hypot(W / 2, H / 2);
      var score = n * Math.pow(Math.min(round, 1 / round), 4) * (1 - 0.5 * dc);
      var cand = { score: score, cx: (e.cx + 0.5) * f - 0.5, cy: (e.cy + 0.5) * f - 0.5, R: Math.sqrt(e.a * e.b) * f, round: round };
      if (list) list.push(cand);
      if (!best || score > best.score) best = cand;
    });
    return best;
  }

  // 一般圓錐曲線擬合 A x² + B xy + C y² + D x + E y = 1（座標先平移到 (ox,oy)）
  function fitConic(pts, ox, oy) {
    var M = [], i, j, k;
    for (i = 0; i < 5; i++) { M.push([0, 0, 0, 0, 0, 0]); }
    pts.forEach(function (p) { var x = p[0] - ox, y = p[1] - oy, v = [x * x, x * y, y * y, x, y];
      for (i = 0; i < 5; i++) { for (j = 0; j < 5; j++) M[i][j] += v[i] * v[j]; M[i][5] += v[i]; } });
    for (i = 0; i < 5; i++) { var piv = i; for (k = i + 1; k < 5; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      var t = M[i]; M[i] = M[piv]; M[piv] = t; if (Math.abs(M[i][i]) < 1e-18) return null;
      for (k = 0; k < 5; k++) if (k !== i) { var fct = M[k][i] / M[i][i]; for (j = i; j < 6; j++) M[k][j] -= fct * M[i][j]; } }
    var A = M[0][5] / M[0][0], B = M[1][5] / M[1][1], Cc = M[2][5] / M[2][2], D = M[3][5] / M[3][3], E = M[4][5] / M[4][4];
    var det = 4 * A * Cc - B * B; if (det <= 0) return null; // 不是橢圓
    var x0 = (B * E - 2 * Cc * D) / det, y0 = (B * D - 2 * A * E) / det;
    var kk = 1 + A * x0 * x0 + B * x0 * y0 + Cc * y0 * y0;
    if (kk <= 0) return null;
    return { cx: x0 + ox, cy: y0 + oy, N: [[A / kk, B / 2 / kk], [B / 2 / kk, Cc / kk]] }; // (p-c)ᵀN(p-c)=1
  }
  function symSqrt(N, inv) { // 2x2 對稱正定矩陣的平方根（或其反矩陣）
    var a = N[0][0], b = N[0][1], d = N[1][1], tr = a + d, disc = Math.sqrt(Math.max(0, (a - d) * (a - d) / 4 + b * b));
    var l1 = tr / 2 + disc, l2 = tr / 2 - disc; if (l2 <= 0) return null;
    var vx, vy; if (Math.abs(b) > 1e-15) { vx = l1 - d; vy = b; } else if (a >= d) { vx = 1; vy = 0; } else { vx = 0; vy = 1; }
    var nn = Math.hypot(vx, vy); vx /= nn; vy /= nn;
    var s1 = inv ? 1 / Math.sqrt(l1) : Math.sqrt(l1), s2 = inv ? 1 / Math.sqrt(l2) : Math.sqrt(l2);
    // V diag V^T，第二特徵向量 (-vy, vx)
    return [[s1 * vx * vx + s2 * vy * vy, (s1 - s2) * vx * vy], [(s1 - s2) * vx * vy, s1 * vy * vy + s2 * vx * vx]];
  }
  function ellipseRho(E, x, y) { var dx = x - E.cx, dy = y - E.cy; return Math.sqrt(E.N[0][0] * dx * dx + 2 * E.N[0][1] * dx * dy + E.N[1][1] * dy * dy); }

  // 由橢圓求 px→mm 仿射（假設照片「上」= 靶紙「上」，不另外旋轉）
  function affineFromEllipse(E, Rmm) {
    var S = symSqrt(E.N, false); if (!S) return null; // mm(x,−y) = R·S·(p−c)
    var a = Rmm * S[0][0], b = Rmm * S[0][1], d = -Rmm * S[1][0], e = -Rmm * S[1][1];
    return { a: a, b: b, c: -(a * E.cx + b * E.cy), d: d, e: e, f: -(d * E.cx + e * E.cy) };
  }

  function calibrate(g, w, h, target) {
    var blob = findBlackBlob(g, w, h);
    if (!blob) return { ok: false, reason: wrT('vision.black_aiming_mark_not_found') };
    var R0 = blob.R, cx = blob.cx, cy = blob.cy;
    // 黑／白參考亮度
    var ins = [], outs = [];
    for (var k = 0; k < 360; k += 3) { var an = k * Math.PI / 180, co = Math.cos(an), si = Math.sin(an);
      for (var r = 0.45; r <= 0.85; r += 0.1) { var v = bilinear(g, w, h, cx + co * R0 * r, cy + si * R0 * r); if (v >= 0) ins.push(v); }
      for (r = 1.12; r <= 1.35; r += 0.06) { v = bilinear(g, w, h, cx + co * R0 * r, cy + si * R0 * r); if (v >= 0) outs.push(v); } }
    var black = median(ins), paper = median(outs), thr = (black + paper) / 2;
    if (!(paper - black > 15)) return { ok: false, reason: wrT('vision.contrast_too_low') };
    var pts = [], NR = 240, step = 0.5;
    // v4.1.0 研發（50m）：黑區邊緣往內「要連續暗」的長度原本固定 0.06×黑區半徑。50m 靶黑區外緣（56.2）往內 3.0mm 就有白色 4 環線，
    // 0.06×56.2＝3.37mm 會跨過那條白線 → 每條半徑都不算數（「黑區邊緣點太少」）。改成不超過「到最近一條黑區內環線距離」的 0.8 倍。
    // 10m 兩種靶這個上限都比 0.06 大（手槍 0.215、步槍 0.13），所以結果不變。
    var Rb0 = target.blackDiam / 2, gapIn = Infinity;
    for (var rn = 1; rn <= 10; rn++) { var rr0 = target.ringDiam[rn] / 2; if (rr0 < Rb0 - 0.3 && Rb0 - rr0 < gapIn) gapIn = Rb0 - rr0; }
    var darkK = Math.min(0.06, isFinite(gapIn) ? 0.8 * gapIn / Rb0 : 0.06);
    for (k = 0; k < NR; k++) {
      var ang = 2 * Math.PI * k / NR, c2 = Math.cos(ang), s2 = Math.sin(ang), prof = [];
      var r0 = 0.8 * R0, r1 = 1.25 * R0;
      for (var rr = r0; rr <= r1; rr += step) prof.push(bilinear(g, w, h, cx + c2 * rr, cy + s2 * rr));
      // 從外往內找「亮→暗」交界：外側要連續亮一段、內側要連續暗一段（排除細環線與黑區內彈孔）
      var need = Math.max(3, Math.round(0.04 * R0 / step)), needDark = Math.max(3, Math.round(darkK * R0 / step)), found = -1;
      for (var i = prof.length - need - 1; i > needDark; i--) {
        if (prof[i] < 0) { found = -2; break; }
        if (prof[i] < thr && prof[i + 1] >= thr) {
          var okRun = true, j;
          for (j = 1; j <= need; j++) if (prof[i + j] < thr) { okRun = false; break; }
          if (okRun) for (j = 0; j < needDark; j++) if (prof[i - j] >= thr) { okRun = false; break; }
          if (okRun) { found = i; break; }
        }
      }
      if (found < 0) continue;
      var t = (thr - prof[found]) / (prof[found + 1] - prof[found]), rEdge = r0 + (found + t) * step;
      pts.push([cx + c2 * rEdge, cy + s2 * rEdge]);
    }
    if (pts.length < 40) return { ok: false, reason: wrT('vision.too_few_points_on_the') };
    var E = null, used = pts;
    for (var it = 0; it < 4; it++) {
      E = fitConic(used, cx, cy); if (!E) return { ok: false, reason: wrT('vision.ellipse_fit_failed') };
      var res = pts.map(function (p) { return Math.abs(ellipseRho(E, p[0], p[1]) - 1); });
      var md = median(res), lim = Math.max(3 * md, 0.004);
      used = pts.filter(function (p, q) { return res[q] <= lim; });
      if (used.length < 30) break;
    }
    var Rmm = target.blackDiam / 2;
    var T = affineFromEllipse(E, Rmm); if (!T) return { ok: false, reason: wrT('vision.affine_transform_failed') };
    // 照片旋轉角無法只從圓形判斷：假設照片「上」= 靶紙「上」，使用者可用旋轉微調修正
    var rot = { ok: false };
    var ss = 0; used.forEach(function (p) { var e = (ellipseRho(E, p[0], p[1]) - 1) * Rmm; ss += e * e; });
    // 用黑區內的白色環線修正靶心（透視時，越小的圓其中心越接近真正靶心；以 r² 外插到 r=0）
    var ref = refineCenterWithRings(g, w, h, T, target, E);
    if (ref) { E = { cx: ref.cx, cy: ref.cy, N: E.N }; T = affineFromEllipse(E, Rmm); }
    var S = symSqrt(E.N, true), axes = [Math.hypot(S[0][0], S[1][0]), Math.hypot(S[0][1], S[1][1])];
    var rms = Math.sqrt(ss / used.length);
    // 手持拍照有透視：只靠黑區邊緣（小圓）的仿射，外圈環會差到好幾 mm。用所有看得到的環線擬合透視投影。
    var proj = refineProjective(g, w, h, T, target, E.cx, E.cy, Math.sqrt(axes[0] * axes[1]));
    if (proj.ok) { T = proj.T; rms = proj.rmsMm; }
    return { ok: true, T: T, ellipse: E, rmsMm: rms, edgePts: used.length, totalPts: pts.length, proj: proj.info,
      pxPerMm: Math.sqrt(axes[0] * axes[1]) / Rmm, black: black, paper: paper, rotation: rot, rings: ref ? ref.rings : [] };
  }
  // ---- 1b. 透視校正：沿每一圈環線取點，擬合 px→mm 的 homography（8 參數），讓每點換算後半徑 = 規格環徑 ----
  // 米色區＝黑色細線（找最暗），黑區內＝白色細線（找最亮），黑區邊緣＝亮暗交界（找梯度）。
  // ISSF 環徑量到環線外緣，所以線中心對應 R − 線寬/2。由內而外、由寬到窄搜尋，避免一開始外圈偏太多抓錯線。
  function ringLineSamples(g, w, h, T, target, half, maxN, NR) {
    var Ti = invertAffine(T), out = [], lw = target.ringLine || 0.15, Rb = target.blackDiam / 2, wR = (target.ringDiam[1] - target.ringDiam[10]) / 18;
    half = Math.min(half, 0.42 * wR);
    var stp = Math.max(0.02, Math.min(0.06, wR / 160)), P = [0, 0];
    for (var n = 1; n <= maxN; n++) {
      var D = target.ringDiam[n]; if (!D || D < 4 || (n === 10 && target.tenIsDot)) continue;
      var R = D / 2, kind = Math.abs(D - target.blackDiam) < 0.3 ? 'edge' : (D < target.blackDiam ? 'bright' : 'dark');
      var Rt = kind === 'edge' ? R : R - lw / 2;
      if (kind !== 'edge' && Math.abs(R - Rb) < half + 0.4) continue; // 太靠近黑區邊緣的線不用
      for (var k = 0; k < NR; k++) {
        var an = 2 * Math.PI * (k + 0.5 * (n % 2)) / NR, co = Math.cos(an), si = Math.sin(an), prof = [], bad = false;
        for (var rr = R - half; rr <= R + half + 1e-9; rr += stp) {
          applyT(Ti, co * rr, si * rr, P); var v = bilinear(g, w, h, P[0], P[1]); if (v < 0) { bad = true; break; } prof.push(v);
        }
        if (bad || prof.length < 7) continue;
        var m = prof.length, sm = new Float32Array(m), i;
        for (i = 0; i < m; i++) sm[i] = (prof[Math.max(0, i - 1)] + prof[i] + prof[Math.min(m - 1, i + 1)]) / 3;
        var bi = -1, pos;
        if (kind === 'edge') {
          var bg = 0; for (i = 1; i < m - 1; i++) { var gr = sm[i + 1] - sm[i - 1]; if (gr > bg) { bg = gr; bi = i; } }
          if (bi < 2 || bi > m - 3 || bg < 30) continue;
          var g0 = sm[bi] - sm[bi - 2], g2 = sm[bi + 2] - sm[bi], dn = g0 - 2 * bg + g2; pos = bi + (dn ? 0.5 * (g0 - g2) / dn : 0);
        } else {
          var sgn = kind === 'dark' ? -1 : 1, best = -Infinity; for (i = 1; i < m - 1; i++) if (sgn * sm[i] > best) { best = sgn * sm[i]; bi = i; }
          if (bi < 2 || bi > m - 3) continue;
          var base = median(sm), amp = sgn * (sm[bi] - base); if (amp < 18) continue;
          // 線要細（半高寬 < 0.7mm），彈孔、數字、鉛筆圈都比較粗或不連續
          var hv = base + sgn * amp / 2, i0 = bi, i1 = bi;
          while (i0 > 0 && sgn * (sm[i0 - 1] - hv) > 0) i0--; while (i1 < m - 1 && sgn * (sm[i1 + 1] - hv) > 0) i1++;
          if ((i1 - i0 + 1) * stp > 0.7 || i0 === 0 || i1 === m - 1) continue;
          var y0 = sm[bi - 1], y1 = sm[bi], y2 = sm[bi + 1], dd = y0 - 2 * y1 + y2; pos = bi + (dd ? 0.5 * (y0 - y2) / dd : 0);
        }
        var rr2 = R - half + pos * stp; applyT(Ti, co * rr2, si * rr2, P);
        out.push([P[0], P[1], Rt]);
      }
    }
    return out;
  }
  function solveN(A, b) { // 小型線性方程（部分主元高斯消去）
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); }), i, j, k;
    for (i = 0; i < n; i++) { var p = i; for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      var t = M[i]; M[i] = M[p]; M[p] = t; if (Math.abs(M[i][i]) < 1e-14) return null;
      for (k = i + 1; k < n; k++) { var f = M[k][i] / M[i][i]; for (j = i; j <= n; j++) M[k][j] -= f * M[i][j]; } }
    var x = new Array(n); for (i = n - 1; i >= 0; i--) { var s2 = M[i][n]; for (j = i + 1; j < n; j++) s2 -= M[i][j] * x[j]; x[i] = s2 / M[i][i]; }
    return x;
  }
  // 參數 p（正規化像素座標 → mm）的半徑殘差
  function projResid(p, X, Y, Rt, i) { var w = p[6] * X[i] + p[7] * Y[i] + 1, u = (p[0] * X[i] + p[1] * Y[i] + p[2]) / w, v = (p[3] * X[i] + p[4] * Y[i] + p[5]) / w; return Math.hypot(u, v) - Rt[i]; }
  function fitProjective(pts, p0, cx, cy, S, iters) {
    var N = pts.length, X = new Float64Array(N), Y = new Float64Array(N), Rt = new Float64Array(N), i, j, k;
    for (i = 0; i < N; i++) { X[i] = (pts[i][0] - cx) / S; Y[i] = (pts[i][1] - cy) / S; Rt[i] = pts[i][2]; }
    var p = p0.slice(), lam = 1e-3, wts = new Float64Array(N), cost = function (q) { var c = 0; for (var t = 0; t < N; t++) { var r = projResid(q, X, Y, Rt, t); c += wts[t] * r * r; } return c; };
    for (var it = 0; it < iters; it++) {
      // IRLS：Huber 權重（0.15mm），離群點（抓到數字、彈孔、鉛筆）影響很小
      var res = []; for (i = 0; i < N; i++) res.push(Math.abs(projResid(p, X, Y, Rt, i)));
      var sc = Math.max(0.15, 1.4826 * median(res));
      for (i = 0; i < N; i++) wts[i] = res[i] > 4 * sc ? 0 : (res[i] <= sc ? 1 : sc / res[i]);
      var A = [], b = []; for (j = 0; j < 8; j++) { A.push([0, 0, 0, 0, 0, 0, 0, 0]); b.push(0); }
      for (i = 0; i < N; i++) { if (!wts[i]) continue;
        var x = X[i], y = Y[i], w = p[6] * x + p[7] * y + 1, u = (p[0] * x + p[1] * y + p[2]) / w, v = (p[3] * x + p[4] * y + p[5]) / w, r = Math.hypot(u, v) || 1e-9;
        var J = [u * x / (r * w), u * y / (r * w), u / (r * w), v * x / (r * w), v * y / (r * w), v / (r * w), -r * x / w, -r * y / w], e = r - Rt[i], wt = wts[i];
        for (j = 0; j < 8; j++) { b[j] -= wt * J[j] * e; for (k = j; k < 8; k++) A[j][k] += wt * J[j] * J[k]; } }
      for (j = 0; j < 8; j++) for (k = 0; k < j; k++) A[j][k] = A[k][j];
      var c0 = cost(p), improved = false;
      for (var tries = 0; tries < 6 && !improved; tries++) {
        var Al = A.map(function (r, q) { var rr = r.slice(); rr[q] += lam * (A[q][q] + 1e-9); return rr; }), d = solveN(Al, b);
        if (!d) { lam *= 10; continue; }
        var pn = p.map(function (v, q) { return v + d[q]; });
        if (cost(pn) <= c0) { p = pn; lam = Math.max(1e-6, lam / 3); improved = true; } else lam *= 10;
      }
      if (!improved) break;
    }
    var rs = []; for (i = 0; i < N; i++) rs.push(projResid(p, X, Y, Rt, i));
    return { p: p, res: rs };
  }
  // 正規化參數 p → 原始像素的 T，並去掉 mm 平面的旋轉自由度（只看半徑無法決定旋轉），維持「照片上＝靶紙上」
  function projToT(p, cx, cy, S, refT) {
    // 正規化：x' = (x−cx)/S → 代回
    var a = p[0] / S, b = p[1] / S, d = p[3] / S, e = p[4] / S, g = p[6] / S, h = p[7] / S;
    var c = p[2] - a * cx - b * cy, f = p[5] - d * cx - e * cy, z = 1 - g * cx - h * cy;
    var T = { a: a / z, b: b / z, c: c / z, d: d / z, e: e / z, f: f / z, g: g / z, h: h / z };
    // 旋轉：讓靶心附近的線性部分和原本仿射（同樣慣例）方向一致
    var Ti = invertAffine(T), o = applyT(Ti, 0, 0, []), eps = 1;
    var J0 = applyT(T, o[0] + eps, o[1], []), J1 = applyT(T, o[0], o[1] + eps, []);
    var ang = Math.atan2(J0[1], J0[0]) - Math.atan2(refT.d, refT.a);
    var ang2 = Math.atan2(J1[1], J1[0]) - Math.atan2(refT.e, refT.b);
    var dth = Math.atan2(Math.sin(ang) + Math.sin(ang2), Math.cos(ang) + Math.cos(ang2));
    return rotateAffine(T, -dth);
  }
  function refineProjective(g, w, h, T0, target, cx, cy, Spx) {
    var info = { used: false }, Rb = target.blackDiam / 2, S = Spx || 100;
    // 初值：仿射 T0 換到正規化座標
    var p = [T0.a * S, T0.b * S, T0.a * cx + T0.b * cy + T0.c, T0.d * S, T0.e * S, T0.d * cx + T0.e * cy + T0.f, 0, 0];
    var T = T0, nMax = 0, stages = [[2.6, 'inner'], [2.2, 'all'], [1.0, 'all'], [0.6, 'all']], pts = null, fit = null;
    // 內圈：黑區內的白線＋黑區邊緣＋黑區外兩圈
    var nInner = 1; for (var n = 1; n <= 10; n++) if (target.ringDiam[n] && target.ringDiam[n] / 2 > Rb + 0.5) nInner = n; // 黑區外最內圈的環號
    for (var st = 0; st < stages.length; st++) {
      var half = stages[st][0];
      pts = ringLineSamples(g, w, h, T, target, half, 10, 120);
      if (stages[st][1] === 'inner') { var lim = target.ringDiam[Math.max(1, nInner - 1)] / 2 + 1; pts = pts.filter(function (q) { return q[2] <= lim; }); }
      if (pts.length < 60) { info.reason = 'ring points ' + pts.length; return { ok: false, info: info }; }
      fit = fitProjective(pts, p, cx, cy, S, 8);
      p = fit.p; T = projToT(p, cx, cy, S, T0);
      // 更新正規化參數（旋轉後）
      var a = T.a, b = T.b, c = T.c, d = T.d, e = T.e, f = T.f, gg = T.g || 0, hh = T.h || 0, z = gg * cx + hh * cy + 1;
      p = [a * S / z, b * S / z, (a * cx + b * cy + c) / z, d * S / z, e * S / z, (d * cx + e * cy + f) / z, gg * S / z, hh * S / z];
    }
    var ar = fit.res.map(Math.abs), inl = ar.filter(function (r) { return r < 0.5; });
    var rms = Math.sqrt(inl.reduce(function (s2, r) { return s2 + r * r; }, 0) / Math.max(1, inl.length));
    // 和原本的仿射比較（同一批點）
    var aff = pts.map(function (q) { var m = applyT(T0, q[0], q[1], []); return Math.abs(Math.hypot(m[0], m[1]) - q[2]); });
    var affIn = aff.filter(function (r) { return r < 0.5; }), affMed = median(aff);
    // 覆蓋：至少要有 4 個象限的點、內點比例夠高
    var quad = [0, 0, 0, 0]; pts.forEach(function (q, i) { if (ar[i] < 0.5) { var m = applyT(T, q[0], q[1], []); quad[(m[0] >= 0 ? 0 : 1) + (m[1] >= 0 ? 0 : 2)]++; } });
    // 透視程度合理（分母在靶紙範圍內變化 < 40%）
    var wv = [], R1 = target.ringDiam[1] / 2, Tin = invertAffine(T);
    [[R1, 0], [-R1, 0], [0, R1], [0, -R1]].forEach(function (q) { var P = applyT(Tin, q[0], q[1], []); wv.push((T.g || 0) * P[0] + (T.h || 0) * P[1] + 1); });
    var wr = Math.max.apply(null, wv) / Math.min.apply(null, wv);
    info = { used: false, pts: pts.length, inliers: inl.length, rmsMm: rms, affMedMm: affMed, affInliers: affIn.length, quad: quad, wRatio: wr };
    if (inl.length < 150 || inl.length < 0.45 * pts.length || Math.min.apply(null, quad) < 15 || !(wr < 1.4) || !(rms < 0.35)) { info.reason = 'reject'; return { ok: false, info: info }; }
    info.used = true;
    return { ok: true, T: T, rmsMm: rms, info: info };
  }
  function refineCenterWithRings(g, w, h, T, target, Eblack) {
    var Ti = invertAffine(T), wR = (target.ringDiam[1] - target.ringDiam[10]) / 18, Rb = target.blackDiam / 2;
    var ringsD = [];
    for (var n = 1; n <= 10; n++) { var d = target.ringDiam[n]; if (d < target.blackDiam - 1 && d > 3) ringsD.push(d); }
    if (target.innerTen && target.innerTen.mode === 'ring' && target.innerTen.diam > 3) ringsD.push(target.innerTen.diam);
    var pts = { cx: [], cy: [], r2: [], wt: [] }, rings = [];
    // 黑區邊緣本身也是一個點
    pts.cx.push(Eblack.cx); pts.cy.push(Eblack.cy); pts.r2.push(Rb * Rb); pts.wt.push(1);
    var NR = 180, contrast = null;
    ringsD.forEach(function (D) {
      var R = D / 2, half = Math.min(0.35 * wR, 0.3 * R), stp = 0.04, found = [];
      for (var k = 0; k < NR; k++) {
        var an = 2 * Math.PI * k / NR, co = Math.cos(an), si = Math.sin(an), prof = [], bestV = -1, bestI = -1;
        for (var rr = R - half; rr <= R + half + 1e-9; rr += stp) {
          var x = co * rr, y = si * rr, P0 = applyT(Ti, x, y), v = bilinear(g, w, h, P0[0], P0[1]);
          prof.push(v); if (v > bestV) { bestV = v; bestI = prof.length - 1; }
        }
        if (bestV < 0 || prof.some(function (v) { return v < 0; })) continue;
        var base = median(prof), dark = Math.min.apply(null, prof);
        if (bestV - base < 25) continue;
        // 白線要細：亮度超過一半的寬度 < 0.6mm（彈孔很寬會被排除）
        var halfV = (bestV + base) / 2, i0 = bestI, i1 = bestI;
        while (i0 > 0 && prof[i0 - 1] > halfV) i0--; while (i1 < prof.length - 1 && prof[i1 + 1] > halfV) i1++;
        if ((i1 - i0 + 1) * stp > 0.6 || i0 === 0 || i1 === prof.length - 1) continue;
        // 亮度加權取次像素位置
        var sw = 0, sr = 0; for (var q = i0; q <= i1; q++) { var wt = prof[q] - halfV; sw += wt; sr += wt * q; }
        var rr2 = R - half + (sr / sw) * stp, xx = co * rr2, yy = si * rr2;
        found.push(applyT(Ti, xx, yy, []));
      }
      if (found.length < NR * 0.35) { rings.push({ d: D, n: found.length, used: false }); return; }
      var E = null, used = found;
      for (var it = 0; it < 4; it++) {
        E = fitConic(used, Eblack.cx, Eblack.cy); if (!E) break;
        var res = found.map(function (p) { return Math.abs(ellipseRho(E, p[0], p[1]) - 1); });
        var md = median(res), lim = Math.max(3 * md, 0.004);
        used = found.filter(function (p, q) { return res[q] <= lim; });
      }
      if (!E || used.length < NR * 0.3) { rings.push({ d: D, n: found.length, used: false }); return; }
      // 擬合出來的大小要和規格相符（±3%）
      var Sq = symSqrt(E.N, true), rpx = Math.sqrt(Math.hypot(Sq[0][0], Sq[1][0]) * Math.hypot(Sq[0][1], Sq[1][1]));
      var SqB = symSqrt(Eblack.N, true), rbpx = Math.sqrt(Math.hypot(SqB[0][0], SqB[1][0]) * Math.hypot(SqB[0][1], SqB[1][1]));
      var ratio = (rpx / rbpx) / (R / Rb);
      if (Math.abs(ratio - 1) > 0.03) { rings.push({ d: D, n: used.length, used: false, ratio: ratio }); return; }
      pts.cx.push(E.cx); pts.cy.push(E.cy); pts.r2.push(R * R); pts.wt.push(used.length / NR);
      rings.push({ d: D, n: used.length, used: true, ratio: ratio, cx: E.cx, cy: E.cy });
    });
    if (pts.cx.length < 2) return null;
    // 加權線性回歸：中心 = c0 + k·r²，取 r=0 的 c0
    function extrap(vals) {
      var sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (var i = 0; i < vals.length; i++) { var wt = pts.wt[i], x = pts.r2[i]; sw += wt; sx += wt * x; sy += wt * vals[i]; sxx += wt * x * x; sxy += wt * x * vals[i]; }
      var den = sw * sxx - sx * sx; if (Math.abs(den) < 1e-9) return sy / sw;
      var k = (sw * sxy - sx * sy) / den; return (sy - k * sx) / sw;
    }
    var cx = extrap(pts.cx), cy = extrap(pts.cy);
    // 安全檢查：修正量不應超過 2mm
    var shift = Math.hypot(T.a * (cx - Eblack.cx) + T.b * (cy - Eblack.cy), T.d * (cx - Eblack.cx) + T.e * (cy - Eblack.cy));
    if (shift > 2) return null;
    return { cx: cx, cy: cy, rings: rings, shiftMm: shift };
  }
  function rotateAffine(T, th) { // 先 T，再把 mm 座標旋轉 th（逆時針為正）；透視投影的分母不變
    var c = Math.cos(th), s = Math.sin(th);
    var R = { a: c * T.a - s * T.d, b: c * T.b - s * T.e, c: c * T.c - s * T.f, d: s * T.a + c * T.d, e: s * T.b + c * T.e, f: s * T.c + c * T.f };
    if (T.g || T.h) { R.g = T.g || 0; R.h = T.h || 0; }
    return R;
  }
  // 用靶紙的直邊估計照片旋轉角（只能判斷 ±45° 以內）
  function estimateRotation(g, w, h, T, target) {
    var Ti = invertAffine(T), s = 2, half = target.cardSize * 0.75, n = Math.round(2 * half * s), G = new Float32Array(n * n), ok = new Uint8Array(n * n);
    for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) {
      var x = (i + 0.5) / s - half, y = half - (j + 0.5) / s, P1 = applyT(Ti, x, y), v = bilinear(g, w, h, P1[0], P1[1]);
      if (v >= 0) { G[j * n + i] = v; ok[j * n + i] = 1; } }
    var NB = 180, hist = new Float64Array(NB), R1 = target.ringDiam[1] / 2 + 3, tot = 0, ms = [], as = [];
    for (j = 1; j < n - 1; j++) for (i = 1; i < n - 1; i++) {
      var q = j * n + i; if (!ok[q - n - 1] || !ok[q + n + 1] || !ok[q - n + 1] || !ok[q + n - 1]) continue;
      var x2 = (i + 0.5) / s - half, y2 = half - (j + 0.5) / s; if (Math.hypot(x2, y2) < R1) continue;
      var gx = (G[q - n + 1] + 2 * G[q + 1] + G[q + n + 1]) - (G[q - n - 1] + 2 * G[q - 1] + G[q + n - 1]);
      var gy = (G[q - n - 1] + 2 * G[q - n] + G[q - n + 1]) - (G[q + n - 1] + 2 * G[q + n] + G[q + n + 1]); // y 向上
      var m = gx * gx + gy * gy; if (m < 1600) continue;
      var a = Math.atan2(gy, gx) * 180 / Math.PI; a = ((a % 90) + 135) % 90 - 45; // [-45,45)
      ms.push(m); as.push(a);
    }
    if (ms.length < 50) return { ok: false };
    // 只用最強的邊（靶紙與背景的交界），避開雜訊與 JPEG 方塊紋
    var sorted = ms.slice().sort(function (p, q2) { return p - q2; }), p99 = sorted[Math.floor(sorted.length * 0.995)], mthr = 0.15 * p99;
    for (i = 0; i < ms.length; i++) if (ms[i] >= mthr) { var bin = Math.floor((as[i] + 45) / 90 * NB) % NB; hist[bin] += 1; tot += 1; }
    if (!tot) return { ok: false };
    var sm = new Float64Array(NB); for (i = 0; i < NB; i++) for (var k = -2; k <= 2; k++) sm[i] += hist[(i + k + NB) % NB] * (3 - Math.abs(k));
    var bi = 0; for (i = 1; i < NB; i++) if (sm[i] > sm[bi]) bi = i;
    var mean = 0; for (i = 0; i < NB; i++) mean += sm[i]; mean /= NB;
    var y0 = sm[(bi + NB - 1) % NB], y1 = sm[bi], y2b = sm[(bi + 1) % NB], off = (y0 - y2b) / (2 * (y0 - 2 * y1 + y2b) || 1);
    var deg = ((bi + 0.5 + off) / NB) * 90 - 45, prom = y1 / mean;
    return { ok: prom > 3, deg: deg, prominence: prom };
  }

  // v3.4.0 自動轉正：(1) 靶紙直邊估小角度（±45°，estimateRotation）；(2) 90° 的倍數用「印刷墨跡模板」比對：
  //   模板＝9 張正放實拍（Krüger 10m 手槍靶）在第 1 環外（r>80mm、±86mm、2mm 一格）的平均墨跡比例（靶號、計分格、標誌、廠牌字）。
  //   四個方向各算照片墨跡和模板的相關係數，最高的夠高、又明顯勝過第二名才轉 90° 倍數；不明顯就只做小角度。
  var UP_TMPL = '0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000003332400010043434584759500000000000000000000000000000000000000000411150001009383g979a8a400000000000000000000000000000000000632370001009697c798a5b20000000000000000000000000000000520160001003120102120100000000000000000000000000004212410000000000000000000000000000000000000000423151000000000000000000000000000000000000320041000000000000000000000000000000000044336200000000000000000000000000000032003200100000000000000000000000004522520010000000000000000000000032003200000000000000000000000023115200000000000000000000004643420010000000000000000012001200000000000000000001001200000000000000001422220000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000020000000001000000000100000000010000000000000001000000010000000100000001000002000001000001000001000000000000000001000000000001000000000000000002000000010000000100000001000000000000000100000000020000000001000000000100000000000000000000000000000000000000000000100000000000000000000001000000000000001200000000000000000400000000000000000300000000000000000002000000000000000000000400000000000000000000050000000000000000000000140000000000000000000000001300000000000000000000000000050010000000000001000000000000240002430000000000000000000000003500013000000000000000010000000000250000000000000000000010110000000000150000000000000000000011110200000000000014105443400000000000000011121110000000000015105bb96400000000000000000001000000000000000015103ail80000000000000000000001001000000000000004017008iojk1000000000000000000000000100000000000000002f11800diqjh30000000000000000000000000000000000000000000004g006004jieb20000000001000000000000000000000000000000000000000004c006102djh600000000000000000000000000000000000000000000000000000000000000480061019ab6000000000000000000000000000000000000000000000000000000000000000000000000001000810000000000000000000000000000000000000000000000000000000000000000000000000000000000007334323332223222323344444455555555565556777799899897787988abbbabcbccba8999888cbbbaa971', UP_CELLS = null;
  function upCells() {
    // 審查 C16：UP_TMPL 是照這組格子常數依序產生的（研發工具 v340_work/tmpl.js：H＝86mm、S＝2mm 一格、N＝86 格、只取 r＞80mm，
    // 由上而下、由左而右；每格暗點比例 ×35 取整後寫成 36 進位一個字）。常數改了字串就錯位 → 長度對不上或有壞字就整個不用（只做小角度轉正）
    if (UP_CELLS) return UP_CELLS; var out = [], q = 0, H = 86, S = 2, N = 86, bad = false;
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) { var x = -H + (i + 0.5) * S, y = H - (j + 0.5) * S;
      if (Math.hypot(x, y) > 80) { var v = parseInt(UP_TMPL.charAt(q++), 36); if (!(v >= 0 && v <= 35)) bad = true; out.push([x, y, v / 35]); } }
    if (bad || q !== UP_TMPL.length) { if (typeof console !== 'undefined') console.warn('UP_TMPL length/content mismatch (' + q + '/' + UP_TMPL.length + '), 90-degree auto-upright disabled'); out = []; }
    return (UP_CELLS = out);
  }
  function upCor(g, w, h, T, cells, thr, P) {
    var Ti = invertAffine(T), cor = [];
    for (var k = 0; k < 4; k++) {
      var c = [1, 0, -1, 0][k], s2 = [0, 1, 0, -1][k], n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (var t = 0; t < cells.length; t++) {
        var cx = cells[t][0], cy = cells[t][1], dk = 0, m = 0;
        for (var b = 0; b < 4; b++) for (var a = 0; a < 4; a++) {
          var x = cx - 1 + (a + 0.5) / 2, y = cy - 1 + (b + 0.5) / 2; applyT(Ti, c * x - s2 * y, s2 * x + c * y, P);
          var v = bilinear(g, w, h, P[0], P[1]); if (v < 0) continue; m++; if (v < thr) dk++; }
        if (m < 8) continue; var A = dk / m, B = cells[t][2]; n++; sa += A; sb += B; saa += A * A; sbb += B * B; sab += A * B;
      }
      if (!(n > 300)) { cor.push(0); continue; } // v3.4.1（雙子）：樣本不夠（含 n=0）直接回 0，不去算 0/0；結果跟以前一樣
      var va = saa - sa * sa / n, vb = sbb - sb * sb / n; cor.push(va > 0 && vb > 0 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : 0);
    }
    return cor;
  }
  function autoUpright(g, w, h, T, target, paper, black) {
    if (target.id !== 'ap10' || !(paper - black > 15)) return { ok: false, th: 0, deg: 0, k90: 0 }; // 版面只量過 10m 手槍靶
    var fine = estimateRotation(g, w, h, T, target), thF = fine.ok ? -fine.deg * Math.PI / 180 : 0;
    var thr = paper - 0.35 * (paper - black), cells = upCells(), P = [0, 0];
    // 小角度估錯（手指、桌緣的直線）時 90° 比對會變弱：「用估的小角度」和「不轉」各比一次，取相關最高的
    var cands = fine.ok && Math.abs(fine.deg) > 0.3 ? [thF, 0] : [thF], best = null;
    for (var ci = 0; ci < cands.length; ci++) { var cr = upCor(g, w, h, rotateAffine(T, cands[ci]), cells, thr, P);
      var mx = Math.max.apply(null, cr); if (!best || mx > best.mx) best = { mx: mx, cor: cr, th0: cands[ci] }; }
    var cor = best.cor, th0 = best.th0, k;
    if (th0 === 0 && thF !== 0) fine = { ok: false };
    var bk = 0; for (k = 1; k < 4; k++) if (cor[k] > cor[bk]) bk = k;
    var sec = Math.max.apply(null, cor.filter(function (v, i) { return i !== bk; }));
    var sure = cor[bk] > 0.45 && cor[bk] - sec > 0.25, kk = sure ? bk : 0;
    var th = th0 + UP_SIGN * kk * Math.PI / 2, deg = Math.round(th * 180 / Math.PI * 10) / 10;
    deg = ((deg + 540) % 360) - 180;
    return { ok: fine.ok || kk !== 0, th: th, deg: deg, k90: kk, fineDeg: fine.ok ? fine.deg : 0, cor: cor, sure: sure };
  }
  var UP_SIGN = -1; // 實測方向（p13：靶紙順時針轉 90° 的照片）

  // ===== v3.4.0 研發（rd/v340-orient，WR研發仔仔 2026-12-02）：版面轉正 layoutUpright／uprightAuto =====
  // 演算法來自 Opus R2 的 orient.js（沙箱 /workspace/opus_engine/opus/orient.js），在這裡讀懂後重寫成本檔的寫法；門檻數字照原作（由來寫在旁邊），
  // 改寫後在 94 張（81 張測試組＋X 資料庫 13 張）逐張對過 Opus 原版：角度、把握度相同（見 docs/RD_v340_orient.md）。
  //  1. 細角度（模 90°）：A 紙邊＝360 條射線從第 1 環外往外，找「米黃紙 → 不黃的底板」轉折點，角度掃描找 4 邊尖峰＋每邊最小平方修正；
  //                       B 環號＝米色區各環帶的暗度剖面（數字在 0/90/180/270° 四個方向）取四次諧波相位。兩者一致就加權平均。
  //  2. 90° 倍數：用細角度轉好、2px/mm 的正面小圖算「印刷黑」積分圖，比四個方向的版面：左下標誌（實心圓）、左上靶號、右上方框、右下該空白，
  //               再加黑區相對紙中心的偏移當平手時的決勝票。
  //  把握度 conf：90° 判斷的分差（0.5 分＝1）×細角度可信度；找不到可信的標誌＝0.15／0.05（不硬猜）。
  var LU_S = 2, LU_HALF = 130, LU_N = 2 * LU_HALF * LU_S;   // 正面小圖 2px/mm、±130mm（最小要看的是 6mm 靶號、10mm 標誌）
  var LU_NRAY = 360, LU_RSTEP = 0.25, LU_RMAX = 150;        // 射線：每 1°、步長 0.25mm、走到半徑 150mm（紙角約 145mm）
  var LU_PERSIST = 6;                                        // 底板要連續 6mm（> 彈徑 4.5mm，紙上的彈孔不會被當成紙邊）
  var LU_NH = 720, LU_HB = 150;                              // 環號剖面 0.5°／格；紙邊直方圖 1mm／格、±150mm
  var LU_BLK = 16, LU_NB = Math.ceil(LU_N / LU_BLK);         // 局部紙色 16 格（8mm）一塊
  var LU_Q = Math.PI / 2, LU_DEG = 180 / Math.PI;
  // 10m 手槍靶版面（正放、黑區中心為原點、mm、y 向上；White 實量 ±5mm，框都放大 1–4mm）
  var LU_LAYOUT = { ap10: {
    paperCenter: [2.5, 5], paperW: 195, paperH: 200,
    logo: { c: [-70, -83], inner: 4.5, outer: 8.5, search: 6 },   // 左下實心標誌直徑 10mm；外框當周圍背景
    number: { box: [-86, -54, 59, 71], search: 4 },                // 左上靶號
    boxes: { box: [58, 74, 48, 87] },                              // 右上方框欄（細線、墨少）
    blank: { box: [80, 95, -78, -56] },                            // 右下品牌字（幾乎沒墨）；轉錯 90° 會落在標誌上
    w: { logo: 3.0, number: 1.0, boxes: 0.3, blank: -1.5, offset: 0.03 } // 標誌唯一實心大墨塊 → 3；方框轉 180/270° 會落在標誌／靶號上 → 只給 0.3
  } };
  // 低把握度退回：conf < 0.3 就不用版面轉正，退回 autoUpright（PR #14 原本的作法）。
  // 0.3 不是用照片調的：原作把 90° 分差換算的 kConf < 0.3 定義為「corners-ambiguous」；找不到標誌時原作固定給 0.15／0.05。
  // 所以 0.3 剛好把「沒找到標誌」和「標誌找到但四個方向分不太開」都退回去。
  var LU_CONF_MIN = 0.3;
  var luMem = null;
  function luAlloc() { // 大陣列只配一次（手機記憶體）
    if (luMem) return luMem;
    var N = LU_N, N1 = N + 1, NB2 = LU_NB * LU_NB, ang = function (n, mul) { var c = new Float64Array(n), s = new Float64Array(n); for (var a = 0; a < n; a++) { c[a] = Math.cos(mul * a * 2 * Math.PI / n); s[a] = Math.sin(mul * a * 2 * Math.PI / n); } return [c, s]; };
    var r1 = ang(LU_NRAY, 1), h1 = ang(LU_NH, 1), h4 = ang(LU_NH, 4);
    luMem = { G: new Float32Array(N * N), C: new Float32Array(N * N), V: new Uint8Array(N * N), II: new Int32Array(N1 * N1), IV: new Int32Array(N1 * N1),
      px: new Float64Array(LU_NRAY), py: new Float64Array(LU_NRAY), rcos: r1[0], rsin: r1[1], hcos: h1[0], hsin: h1[1], h4c: h4[0], h4s: h4[1],
      bG: new Float32Array(NB2), bC: new Float32Array(NB2), rayG: null, rayC: null };
    return luMem;
  }
  function luClamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function luModQ(a) { return a - LU_Q * Math.round(a / LU_Q); }            // 模 90°，落在 ±45°
  function luModPi(a) { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; }
  // mm (X,Y) → 像素 → 雙線性；o[0]＝灰階、o[1]＝黃色度；出界回傳 false（規則同 bilinear）
  function luSamp(M, X, Y, g, ch, w, h, o) {
    var d = M[6] * X + M[7] * Y + M[8]; if (d <= 1e-9) return false;
    var x = (M[0] * X + M[1] * Y + M[2]) / d, y = (M[3] * X + M[4] * Y + M[5]) / d;
    if (!(x >= 0 && y >= 0 && x <= w - 1.001 && y <= h - 1.001)) return false;
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, q = y0 * w + x0, f11 = fx * fy, f01 = fx - f11, f10 = fy - f11, f00 = 1 - fx - fy + f11;
    o[0] = g[q] * f00 + g[q + 1] * f01 + g[q + w] * f10 + g[q + w + 1] * f11;
    o[1] = ch ? ch[q] * f00 + ch[q + 1] * f01 + ch[q + w] * f10 + ch[q + w + 1] * f11 : 0;
    return true;
  }
  function luHistMed(hist, n) { var acc = 0; for (var b = 0; b < 256; b++) { acc += hist[b]; if (acc >= n / 2) return b; } return 255; }
  // A. 紙邊點：每條射線第一個「黃色度 < 紙的一半、灰度 > 0.35×紙」並且之後 6mm 有 8 成都是這樣的位置（次格內插）
  function luEdgePts(m, r0, nStep, paperG, paperC) {
    var mid = 0.5 * paperC, gMin = 0.35 * paperG, t0 = Math.round(1.5 / LU_RSTEP), P = Math.round(LU_PERSIST / LU_RSTEP), n = 0;
    for (var a = 0; a < LU_NRAY; a++) {
      var base = a * nStep, onPaper = false;
      for (var t = t0; t < nStep; t++) {
        var G = m.rayG[base + t]; if (G < 0) break;          // 先碰到照片邊：這條不用
        var C = m.rayC[base + t], bg = C < mid && G > gMin;
        if (!bg) { if (C >= mid) onPaper = true; continue; }
        if (!onPaper) continue;
        var nv = 0, nb = 0;
        for (var u = t; u < t + P && u < nStep; u++) { var G2 = m.rayG[base + u]; if (G2 < 0) break; nv++; if (m.rayC[base + u] < mid && G2 > gMin) nb++; }
        if (nv < 8 || nb < 0.8 * nv) continue;
        var Cp = m.rayC[base + t - 1], fr = Cp > C ? luClamp((Cp - mid) / (Cp - C)) : 0.5, r = r0 + (t - 1 + fr) * LU_RSTEP;
        m.px[n] = r * m.rcos[a]; m.py[n] = r * m.rsin[a]; n++; break;
      }
    }
    return n;
  }
  // 紙邊點在角度 th 的座標系裡，分成左右（看 x）、上下（看 y）兩個 1mm 直方圖
  function luSideHist(m, n, c, s, hx, hy) {
    hx.fill(0); hy.fill(0);
    for (var k = 0; k < n; k++) { var p = c * m.px[k] + s * m.py[k], q = -s * m.px[k] + c * m.py[k];
      if (Math.abs(p) >= Math.abs(q)) hx[Math.round(p) + LU_HB]++; else hy[Math.round(q) + LU_HB]++; }
  }
  function luPeak3(hh, lo, hi) { var best = 0, bin = -1; for (var b = lo + 1; b < hi - 1; b++) { var v = hh[b - 1] + hh[b] + hh[b + 1]; if (v > best) { best = v; bin = b; } } return { v: best, bin: bin }; }
  function luPaperAngle(m, n) {
    if (n < 20) return { th: 0, rel: 0, inl: 0, sides: 0, pts: n };
    var NHB = 2 * LU_HB + 1, hx = new Int32Array(NHB), hy = new Int32Array(NHB), best = -1, bestTh = 0, st, k;
    var four = function () { return [luPeak3(hx, 0, LU_HB), luPeak3(hx, LU_HB + 1, NHB), luPeak3(hy, 0, LU_HB), luPeak3(hy, LU_HB + 1, NHB)]; };
    for (st = 0; st < 360; st++) { // −45°…+45°，0.25° 一步；4 邊尖峰（3 格和）加總最大的角度
      var th = (-45 + st * 0.25) / LU_DEG; luSideHist(m, n, Math.cos(th), Math.sin(th), hx, hy);
      var f = four(), sc = f[0].v + f[1].v + f[2].v + f[3].v; if (sc > best) { best = sc; bestTh = th; } }
    var c0 = Math.cos(bestTh), s0 = Math.sin(bestTh); luSideHist(m, n, c0, s0, hx, hy);
    var pk = four().map(function (p) { return p.v >= 3 ? p.bin - LU_HB : NaN; });
    var L = []; for (k = 0; k < 4; k++) L.push({ n: 0, a: 0, c: 0, aa: 0, ac: 0 });
    for (k = 0; k < n; k++) { // 每邊取尖峰 ±2mm 的點：co（離中心）＝α＋β·al（沿邊）
      var p = c0 * m.px[k] + s0 * m.py[k], q = -s0 * m.px[k] + c0 * m.py[k], sd, co, al;
      if (Math.abs(p) >= Math.abs(q)) { sd = p < 0 ? 0 : 1; co = p; al = q; } else { sd = q < 0 ? 2 : 3; co = q; al = p; }
      if (!(Math.abs(co - pk[sd]) <= 2)) continue;
      var e = L[sd]; e.n++; e.a += al; e.c += co; e.aa += al * al; e.ac += al * co;
    }
    var inl = 0, sides = 0, wsum = 0, csum = 0;
    for (k = 0; k < 4; k++) { var E = L[k]; inl += E.n; if (E.n < 8) continue;
      var den = E.n * E.aa - E.a * E.a; if (den < 100 * E.n * E.n) continue;    // 點沿邊分布 < 10mm：斜率不可信
      var corr = (k < 2 ? -1 : 1) * Math.atan((E.n * E.ac - E.a * E.c) / den);
      if (Math.abs(corr) > 1 / LU_DEG) continue;                                 // 修正 > 1°＝被雜訊帶走
      sides++; wsum += E.n; csum += E.n * corr; }
    var nrm = bestTh + (wsum > 0 ? csum / wsum : 0);
    var rel = sides === 0 ? 0 : luClamp((inl - 30) / 90) * (sides >= 3 ? 1 : sides === 2 ? 0.7 : 0.3); // 內點 30→0、120→1
    return { th: luModQ(-nrm), rel: rel, inl: inl, sides: sides, pts: n };
  }
  // B. 環號：米色區每個環帶中央 60% 的角度剖面，比 ±10° 移動平均暗 3% 以上的量加總，取四次諧波
  function luRingAngle(m, M, g, w, h, radii, blackR) {
    var NH = LU_NH, D = new Float64Array(NH), prof = new Float32Array(NH), bg = new Float32Array(NH), o = [0, 0], bands = 0, okA = 0, totA = 0, a, j;
    for (var k = 0; k + 1 < radii.length; k++) {
      var ro = radii[k], ri = radii[k + 1]; if (ri < blackR - 0.05) break;     // 黑區內是白字，對比相反：不用
      var mid = (ro + ri) / 2, hw = 0.3 * (ro - ri);
      for (a = 0; a < NH; a++) { var sum = 0, cnt = 0;
        for (j = -2; j <= 2; j++) { var r = mid + j * hw / 2; if (luSamp(M, r * m.hcos[a], r * m.hsin[a], g, null, w, h, o)) { sum += o[0]; cnt++; } }
        prof[a] = cnt === 5 ? sum / 5 : -1; totA++; if (cnt === 5) okA++; }
      var W2 = 20, s = 0, c = 0, d, v;
      for (d = -W2; d <= W2; d++) { v = prof[(d + NH) % NH]; if (v >= 0) { s += v; c++; } }
      for (a = 0; a < NH; a++) { bg[a] = c > 0 ? s / c : -1;
        v = prof[(a - W2 + NH) % NH]; if (v >= 0) { s -= v; c--; }
        v = prof[(a + W2 + 1) % NH]; if (v >= 0) { s += v; c++; } }
      for (a = 0; a < NH; a++) { var P = prof[a], B = bg[a]; if (P < 0 || B <= 1) continue; var dd = (B - P) / B - 0.03; if (dd > 0) D[a] += dd; }
      bands++;
    }
    var zc = 0, zs = 0, tot = 0;
    for (a = 0; a < NH; a++) { zc += D[a] * m.h4c[a]; zs += D[a] * m.h4s[a]; tot += D[a]; }
    if (bands === 0 || tot < 1 || totA === 0) return { th: 0, rel: 0, R4: 0, tot: tot, bands: bands }; // 24 個數字正常 5–15
    var R4 = Math.sqrt(zc * zc + zs * zs) / tot, alpha = Math.atan2(zs, zc) / 4;
    return { th: luModQ(-alpha), rel: luClamp((R4 - 0.2) / 0.4) * (okA / totA), R4: R4, tot: tot, bands: bands };
  }
  function luFine(E, H) { // 兩法正常誤差各約 ±1°：3° 內視為一致、依可信度加權
    var rE = E ? E.rel : 0, rH = H.rel;
    if (rE >= 0.3 && rH >= 0.3) { var dif = luModQ(E.th - H.th);
      if (Math.abs(dif) <= 3 / LU_DEG) return { th: luModQ(H.th + dif * rE / (rE + rH)), rel: Math.max(rE, rH), m: 'edge+ring' };
      return rE >= rH ? { th: E.th, rel: rE * 0.8, m: 'edge(ring-disagree)' } : { th: H.th, rel: rH * 0.8, m: 'ring(edge-disagree)' }; }
    if (rE >= 0.3) return { th: E.th, rel: rE, m: 'edge' };
    if (rH >= 0.3) return { th: H.th, rel: rH, m: 'ring' };
    if (rE > 0 || rH > 0) return rE >= rH ? { th: E.th, rel: rE, m: 'edge-weak' } : { th: H.th, rel: rH, m: 'ring-weak' };
    return { th: 0, rel: 0, m: 'no-fine' };
  }
  // 紙的左右下上（thF 框，mm）：每邊中位數 ±3mm 內的平均
  function luBounds(m, n, thF) {
    var c = Math.cos(thF), s = Math.sin(thF), side = [[], [], [], []], out = [-Infinity, Infinity, -Infinity, Infinity], found = 0;
    for (var k = 0; k < n; k++) { var u = c * m.px[k] - s * m.py[k], v = s * m.px[k] + c * m.py[k];
      if (Math.abs(u) >= Math.abs(v)) side[u < 0 ? 0 : 1].push(u); else side[v < 0 ? 2 : 3].push(v); }
    for (var d = 0; d < 4; d++) { var arr = Float64Array.from(side[d]), N = arr.length; if (N < 8) continue; arr.sort();
      var med = arr[N >> 1], sum = 0, cnt = 0; for (var i = 0; i < N; i++) if (Math.abs(arr[i] - med) <= 3) { sum += arr[i]; cnt++; }
      if (cnt >= 8) { out[d] = sum / cnt; found++; } }
    return { L: out[0], R: out[1], B: out[2], T: out[3], found: found };
  }
  // 正面小圖（thF 框）→ 局部紙色（8mm 區塊，墨蓋住的區塊用鄰居補）→ 印刷黑權重 → 積分圖 II（權重×255）、IV（有效格）
  function luInk(m, Pm, g, ch, w, h, paperG, paperC, useC, bnd) {
    var N = LU_N, N1 = N + 1, NB = LU_NB, st = 1 / LU_S, u0 = -LU_HALF + 0.5 * st, xm = w - 1.001, ym = h - 1.001, nV = 0, i, j, k, b;
    for (j = 0, k = 0; j < N; j++) { // 逐列增量：(u,v,1) → 像素齊次
      var v = LU_HALF - (j + 0.5) * st, nx = Pm[0] * u0 + Pm[1] * v + Pm[2], ny = Pm[3] * u0 + Pm[4] * v + Pm[5], nw = Pm[6] * u0 + Pm[7] * v + Pm[8];
      for (i = 0; i < N; i++, k++, nx += Pm[0] * st, ny += Pm[3] * st, nw += Pm[6] * st) {
        m.V[k] = 0; if (nw <= 1e-9) continue;
        var x = nx / nw, y = ny / nw; if (!(x >= 0 && y >= 0 && x <= xm && y <= ym)) continue;
        var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, q = y0 * w + x0, f11 = fx * fy, f01 = fx - f11, f10 = fy - f11, f00 = 1 - fx - fy + f11;
        m.G[k] = g[q] * f00 + g[q + 1] * f01 + g[q + w] * f10 + g[q + w + 1] * f11;
        m.C[k] = ch ? ch[q] * f00 + ch[q + 1] * f01 + ch[q + w] * f10 + ch[q + w + 1] * f11 : 0;
        m.V[k] = 1; nV++;
      }
    }
    var NB2 = NB * NB, sG = new Float64Array(NB2), sC = new Float64Array(NB2), cnt = new Int32Array(NB2), all = new Int32Array(NB2), ok = new Uint8Array(NB2);
    var gT = 0.5 * paperG, cT = 0.6 * paperC; // 紙樣：灰度 ≥ 0.5×紙（排除印刷黑）且黃色度 ≥ 0.6×紙（排除底板）
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) { k = j * N + i; if (!m.V[k]) continue; b = ((j / LU_BLK) | 0) * NB + ((i / LU_BLK) | 0); all[b]++;
      if (m.G[k] < gT || (useC && m.C[k] < cT)) continue; sG[b] += m.G[k]; sC[b] += m.C[k]; cnt[b]++; }
    for (b = 0; b < NB2; b++) { ok[b] = cnt[b] >= 20 && cnt[b] >= 0.3 * all[b] ? 1 : 0; m.bG[b] = ok[b] ? sG[b] / cnt[b] : 0; m.bC[b] = ok[b] ? sC[b] / cnt[b] : 0; }
    for (var by = 0; by < NB; by++) for (var bx = 0; bx < NB; bx++) { b = by * NB + bx; if (ok[b]) continue;
      var tg = 0, tc = 0, nn = 0;
      for (var yy = by - 1; yy <= by + 1; yy++) for (var xx = bx - 1; xx <= bx + 1; xx++) { if (yy < 0 || xx < 0 || yy >= NB || xx >= NB) continue; var q2 = yy * NB + xx; if (ok[q2]) { tg += m.bG[q2]; tc += m.bC[q2]; nn++; } }
      m.bG[b] = nn ? tg / nn : 0; m.bC[b] = nn ? tc / nn : 0; }
    // 暗度 d＝1−G/紙：印刷黑 0.65–0.8、鉛筆 0.25–0.45 → 0.40 起算、0.60 滿分；黃的暗（污漬、陰影）不算墨；紙邊外 1mm 起不算（灰底板會冒充墨）
    var bL = bnd ? bnd.L + 1 : -Infinity, bR = bnd ? bnd.R - 1 : Infinity, bB = bnd ? bnd.B + 1 : -Infinity, bT = bnd ? bnd.T - 1 : Infinity;
    for (j = 0; j < N; j++) {
      var vv = LU_HALF - (j + 0.5) / LU_S, rowOut = vv < bB || vv > bT, rw = 0, rv = 0, bj = ((j / LU_BLK) | 0) * NB;
      for (i = 0; i < N; i++) { k = j * N + i; var val = m.V[k], w8 = 0;
        if (val && !rowOut) { b = bj + ((i / LU_BLK) | 0); var Pg = m.bG[b];
          if (Pg > 0) { var uu = -LU_HALF + (i + 0.5) / LU_S;
            if (uu >= bL && uu <= bR) { var dk = 1 - m.G[k] / Pg;
              if (dk > 0.40) { var ink = dk >= 0.60 ? 1 : (dk - 0.40) / 0.20; if (useC && m.bC[b] > 1) ink *= luClamp((0.95 - m.C[k] / m.bC[b]) / 0.30); w8 = (ink * 255 + 0.5) | 0; } } } }
        rw += w8; rv += val; m.II[(j + 1) * N1 + i + 1] = m.II[j * N1 + i + 1] + rw; m.IV[(j + 1) * N1 + i + 1] = m.IV[j * N1 + i + 1] + rv; }
    }
    return nV;
  }
  // 正放框 [x0,x1]×[y0,y1] 在「再轉 k×90°」的 thF 框裡的墨量 s、有效格 n、框面積 A（格；超出小圖算無效）
  function luBox(m, x0, x1, y0, y1, k) {
    var u0, u1, v0, v1, N = LU_N, N1 = N + 1;
    if (k === 0) { u0 = x0; u1 = x1; v0 = y0; v1 = y1; } else if (k === 1) { u0 = y0; u1 = y1; v0 = -x1; v1 = -x0; }
    else if (k === 2) { u0 = -x1; u1 = -x0; v0 = -y1; v1 = -y0; } else { u0 = -y1; u1 = -y0; v0 = x0; v1 = x1; }
    var i0 = Math.round((u0 + LU_HALF) * LU_S), i1 = Math.round((u1 + LU_HALF) * LU_S), j0 = Math.round((LU_HALF - v1) * LU_S), j1 = Math.round((LU_HALF - v0) * LU_S);
    var A = (i1 - i0) * (j1 - j0); i0 = Math.max(0, i0); j0 = Math.max(0, j0); i1 = Math.min(N, i1); j1 = Math.min(N, j1);
    if (i1 <= i0 || j1 <= j0) return { s: 0, n: 0, A: A };
    var a = j0 * N1 + i0, bb = j0 * N1 + i1, c = j1 * N1 + i0, d = j1 * N1 + i1;
    return { s: (m.II[d] - m.II[bb] - m.II[c] + m.II[a]) / 255, n: m.IV[d] - m.IV[bb] - m.IV[c] + m.IV[a], A: A };
  }
  function luDens(r) { return r.A > 0 && r.n >= 0.5 * r.A ? r.s / r.n : NaN; } // 有效格不到一半：不判斷
  function luScoreK(m, L, k, vote) {
    var Lg = L.logo, lg = NaN, nm = NaN, dx, dy, r;
    for (dy = -Lg.search; dy <= Lg.search; dy++) for (dx = -Lg.search; dx <= Lg.search; dx++) { // 標誌：內框密度 − 外環密度，取搜尋範圍最大
      var x = Lg.c[0] + dx, y = Lg.c[1] + dy, a = luBox(m, x - Lg.inner, x + Lg.inner, y - Lg.inner, y + Lg.inner, k);
      if (a.A <= 0 || a.n < 0.5 * a.A) continue;
      var o = luBox(m, x - Lg.outer, x + Lg.outer, y - Lg.outer, y + Lg.outer, k);
      if (o.n < 0.5 * o.A || o.n - a.n <= 0) continue;
      var vl = a.s / a.n - (o.s - a.s) / (o.n - a.n); if (!(vl <= lg)) lg = vl; }
    var nb = L.number.box, sr = L.number.search;
    for (dy = -sr; dy <= sr; dy++) for (dx = -sr; dx <= sr; dx++) { var dn = luDens(luBox(m, nb[0] + dx, nb[1] + dx, nb[2] + dy, nb[3] + dy, k)); if (dn === dn && !(dn <= nm)) nm = dn; }
    r = L.boxes.box; var bx = luDens(luBox(m, r[0], r[1], r[2], r[3], k));
    r = L.blank.box; var bl = luDens(luBox(m, r[0], r[1], r[2], r[3], k));
    var W = L.w, s = vote;
    if (lg === lg) s += W.logo * lg; if (nm === nm) s += W.number * nm; if (bx === bx) s += W.boxes * bx; if (bl === bl) s += W.blank * bl;
    return { s: s, logo: lg, number: nm, boxes: bx, blank: bl, vote: vote };
  }
  function luOffsetVotes(L, b) { // 黑區相對紙中心的偏移：四邊都找到且紙尺寸合理（±25mm）才投；每 mm 0.03 分，只在平手時決勝
    if (!b || b.found < 4) return null;
    var pw = b.R - b.L, ph = b.T - b.B;
    if (!(Math.abs(pw - L.paperW) < 25 && Math.abs(ph - L.paperH) < 25) && !(Math.abs(pw - L.paperH) < 25 && Math.abs(ph - L.paperW) < 25)) return null;
    var cx = (b.L + b.R) / 2, cy = (b.B + b.T) / 2, px = L.paperCenter[0], py = L.paperCenter[1], ex = [px, py, -px, -py], ey = [py, -px, -py, px];
    return ex.map(function (e, k) { return -L.w.offset * Math.sqrt((cx - e) * (cx - e) + (cy - ey[k]) * (cy - ey[k])); });
  }
  // g／chroma：全圖縮圖（不要用放大裁切，紙邊和角落印刷會被切掉）；T：該灰階像素 → mm（未轉正）
  function layoutUpright(g, w, h, T, target, chroma) {
    var fail = function (why) { return { ok: false, th: 0, deg: 0, conf: 0, method: why }; };
    if (!T || !g || !target) return fail('no-T');
    var Ti = invertAffine(T); if (!Ti || !isFinite(Ti.a)) return fail('no-T');
    var M = [Ti.a, Ti.b, Ti.c, Ti.d, Ti.e, Ti.f, Ti.g || 0, Ti.h || 0, 1];
    var radii = Object.keys(target.ringDiam || {}).map(function (k) { return +target.ringDiam[k] / 2; }).filter(function (r) { return r > 0; }).sort(function (a, b) { return b - a; });
    if (radii.length < 2) return fail('no-rings');
    var m = luAlloc(), R1 = radii[0], blackR = (+target.blackDiam || 0) / 2, r0 = R1 + 1.5, nStep = Math.floor((LU_RMAX - r0) / LU_RSTEP) + 1;
    if (nStep < 40) return fail('ring-too-large');
    if (!m.rayG || m.rayG.length < LU_NRAY * nStep) { m.rayG = new Float32Array(LU_NRAY * nStep); m.rayC = new Float32Array(LU_NRAY * nStep); }
    var o = [0, 0], a, t, hG = new Int32Array(256), hC = new Int32Array(256), cnt = 0, tA = Math.min(nStep, Math.round(8.5 / LU_RSTEP) + 1);
    for (a = 0; a < LU_NRAY; a++) for (t = 0; t < nStep; t++) { var r = r0 + t * LU_RSTEP, q = a * nStep + t;
      if (luSamp(M, r * m.rcos[a], r * m.rsin[a], g, chroma, w, h, o)) { m.rayG[q] = o[0]; m.rayC[q] = o[1];
        if (t < tA) { var gi = o[0] | 0, ci = (o[1] + 64) | 0; hG[gi > 255 ? 255 : gi]++; hC[ci < 0 ? 0 : ci > 255 ? 255 : ci]++; cnt++; } } // 第 1 環外 1.5–10mm 必定是紙
      else m.rayG[q] = -1; }
    if (cnt < 200) return fail('paper-not-visible');
    var paperG = Math.max(1, luHistMed(hG, cnt)), paperC = luHistMed(hC, cnt) - 64, useC = !!chroma && paperC >= 15; // 米黃紙黃色度 40–70；< 15＝白紙／色偏
    var nPts = useC ? luEdgePts(m, r0, nStep, paperG, paperC) : 0, E = useC ? luPaperAngle(m, nPts) : null;
    var H = luRingAngle(m, M, g, w, h, radii, blackR), F = luFine(E, H), thF = F.th;
    // 可靠紙邊＝紙邊法有被採用的資格（E 存在且 E.rel ≥ 0.3）。0.3 是 luFine／紙邊框本來就用的門檻：
    //   rel = clamp((內點−30)/90) ×（3 邊以上 1、2 邊 0.7、1 邊 0.3）；內點 30→0、120→1。
    // 抓不到可靠紙邊時，細角度只剩環號，米色桌面等情況下可能偏 1–2°；若離最近的 90° 倍數 ≤ 2.5°，對齊到那個倍數，不硬轉細角度。
    // 2.5° 落在「環號單獨估的誤差（約 ±1–2°）」和「紙本身歪了 5–6°」之間，不是用照片調的。抓得到可靠紙邊時不對齊（維持原行為）。
    var LU_SNAP_DEG = 2.5, edgeOk = !!(E && E.rel >= 0.3), snapped = false, fineDegRaw = thF * LU_DEG;
    if (!edgeOk && Math.abs(luModQ(thF)) <= LU_SNAP_DEG / LU_DEG) { thF = 0; snapped = true; F.m += '+snap'; }
    var c = Math.cos(thF), s = Math.sin(thF), Pm = [M[0] * c - M[1] * s, M[0] * s + M[1] * c, M[2], M[3] * c - M[4] * s, M[3] * s + M[4] * c, M[5], M[6] * c - M[7] * s, M[6] * s + M[7] * c, M[8]];
    var bnd = E && E.rel >= 0.3 && Math.abs(luModQ(thF - E.th)) < 2 / LU_DEG ? luBounds(m, nPts, thF) : null;
    var nValid = luInk(m, Pm, g, chroma, w, h, paperG, paperC, useC, bnd);
    var L = LU_LAYOUT[target.id], k90 = 0, kConf = 0, km, scores = null, k;
    if (!L) km = 'fallback-no-layout';
    else if (nValid < 0.05 * LU_N * LU_N) km = 'fallback-no-image';
    else {
      var votes = luOffsetVotes(L, bnd), kb = 0, s2 = -Infinity, miss = 0; scores = [];
      for (k = 0; k < 4; k++) scores.push(luScoreK(m, L, k, votes ? votes[k] : 0));
      for (k = 1; k < 4; k++) if (scores[k].s > scores[kb].s) kb = k;
      for (k = 0; k < 4; k++) { if (k !== kb && scores[k].s > s2) s2 = scores[k].s; if (scores[k].logo !== scores[k].logo) miss++; }
      if (miss >= 3 || !(scores[kb].logo >= 0.10)) km = 'fallback-no-corners'; // 實心標誌對比約 0.3–0.5；< 0.10＝沒找到可信標誌，不硬猜
      else { k90 = kb; kConf = luClamp((scores[kb].s - s2) / 0.5); km = kConf < 0.3 ? 'corners-ambiguous' : 'corners';
        if (miss > 0) { km += '-partial'; kConf *= 0.6; } } // 有方向的標誌位置在照片外
    }
    var conf = km.indexOf('fallback') === 0 ? (F.rel >= 0.3 ? 0.15 : 0.05) : kConf * (F.rel >= 0.3 ? 1 : 0.5);
    if (km.indexOf('fallback') === 0) k90 = 0;
    var th = luModPi(thF + k90 * LU_Q);
    return { ok: true, th: th, deg: th * LU_DEG, conf: conf, k90: k90, fineDeg: thF * LU_DEG, fineRel: F.rel, method: F.m + '|' + km, scores: scores, edgeOk: edgeOk, snapped: snapped, fineDegRaw: fineDegRaw };
  }
  // app 用：先試版面轉正（全圖），把握度 ≥ LU_CONF_MIN 才採用；否則退回 autoUpright（PR #14 原作法，用放大裁切）。
  // 回傳跟 autoUpright 同樣的欄位（ok, th, deg, k90, fineDeg, sure）＋ src（'layout'／'legacy'）、layout（版面轉正的結果，方便除錯）
  function uprightAuto(Z, F, target, paper, black) {
    var lay = F && F.g ? layoutUpright(F.g, F.w, F.h, F.T, target, F.chroma) : null;
    if (lay && lay.ok && lay.conf >= LU_CONF_MIN) {
      var deg = Math.round(lay.th * LU_DEG * 10) / 10; deg = ((deg + 540) % 360) - 180;
      return { ok: true, th: lay.th, deg: deg, k90: lay.k90, fineDeg: lay.fineDeg, sure: true, src: 'layout', conf: lay.conf, layout: { conf: lay.conf, method: lay.method, edgeOk: lay.edgeOk, snapped: lay.snapped, fineDegRaw: lay.fineDegRaw } };
    }
    var up = autoUpright(Z.g, Z.w, Z.h, Z.T, target, paper, black);
    up.src = 'legacy'; up.layout = lay ? { conf: lay.conf, method: lay.method } : null; return up;
  }

  // v3.4.0（White 12-02 指定 G）：靶紙左上尖角有任何塗黑（隨手斜線即可）＝試射。T 要先轉正（autoUpright）。
  // 先沿靶紙上緣、左緣找紙邊（紙比背景亮；找不到就用版面上的位置），在「紙內」的尖角三角形（兩邊各約 14mm）裡數
  // 比附近紙面暗 ≥ 0.25×(紙−黑) 的點（紙外的桌面通常只暗 0.15–0.2）；避開左上印的靶號（x −85.5…−52、y 72…81.5mm）。鉛筆斜線在相機裡常常只比紙暗一點，所以門檻放低、看比例。
  function sighterMark(g, w, h, T, target, paper, black) {
    if (target.id !== 'ap10') return { ok: false };
    var Ti = invertAffine(T), P = [0, 0], C = paper - black;
    function val(x, y) { applyT(Ti, x, y, P); return bilinear(g, w, h, P[0], P[1]); }
    function local(x0, x1, y0, y1) { var a = []; for (var y = y0; y <= y1; y += 0.5) for (var x = x0; x <= x1; x += 0.5) { var v = val(x, y); if (v >= 0) a.push(v); } return a.length > 10 ? median(a) : paper; }
    var pl = local(-50, -30, 74, 82); // 靶號右邊的空白紙
    function edge(fx, fy, from, to) { // 由紙內往外走，連續 1mm 比紙暗 0.1C 以上＝紙邊
      var run = 0; for (var t = from; t <= to; t += 0.25) { var v = val(fx(t), fy(t)); if (v < 0) return null; if (v < pl - 0.1 * C) { if (++run >= 4) return t - 0.75; } else run = 0; } return null; }
    var ys = [], xs = [];
    [-60, -52, -44, -36].forEach(function (x) { var e = edge(function () { return x; }, function (t) { return t; }, 80, 95); if (e != null) ys.push(e); });
    [30, 40, 50, 60].forEach(function (y) { var e = edge(function (t) { return -t; }, function () { return y; }, 80, 95); if (e != null) xs.push(-e); });
    if (ys.length < 2 || xs.length < 2) return { ok: false, frac: 0, sighter: false, reason: 'edge' }; // 找不到紙邊（紙角出了畫面等）＝不判斷，交給使用者
    var yTop = median(ys), xL = -median(xs.map(function (v) { return -v; }));
    var n = 0, dk = 0;
    for (var y = yTop - 0.75; y > yTop - 15; y -= 0.25) for (var x = xL + 0.75; x < xL + 15; x += 0.25) {
      if ((x - xL) + (yTop - y) > 15) continue;
      if (x > -85.5 && x < -52 && y > 72 && y < 81.5) continue;
      var v = val(x, y); if (v < 0) continue; n++; if (v < pl - SG_DK * C) dk++; }
    var frac = n > 200 ? dk / n : 0;
    return { ok: n > 200, frac: frac, sighter: frac > SG_FRAC, corner: [xL, yTop], paperLocal: pl };
  }
  var SG_DK = 0.25, SG_FRAC = 0.2; // 13 張實拍（瀏覽器）：塗黑那張 0.41，其他 ≤0.01

  // v3.4.0（White 12-02 指定 F）：彈孔旁白紙上手寫的 X＝這發不算。只看白紙區（黑區的淡鉛筆抓不到，White 接受）。
  // 每個彈孔外圍（孔緣外 0.6–6mm）的白紙上，數「比附近紙面暗 ≥ 0.12×(紙−黑)」的點（mm²）；避開印刷的環線（±0.45mm）、
  // 環數數字（橫軸／直軸 ±3.2mm 內）、黑區、其他彈孔、第 1 環外。夠多＝有筆跡＝X。holes 的座標要跟 T 同一個座標系（y 向上）。
  function xMarks(g, w, h, T, target, holes, paper, black) {
    var Ti = invertAffine(T), P = [0, 0], C = paper - black, pel = target.pellet, Rb = target.blackDiam / 2, R1 = target.ringDiam[1] / 2;
    var radii = []; Object.keys(target.ringDiam).forEach(function (k) { radii.push(target.ringDiam[k] / 2 - (target.ringLine || 0.15) / 2); });
    var st = 0.2, A = st * st, r0 = pel / 2 + 0.6, r1 = pel / 2 + 6;
    // 雙子 2：迴圈裡改比平方距離（門檻先平方），只有要對環線時才開根號；C16：拿掉沒用到的 pts
    var r02 = r0 * r0, r12 = r1 * r1, rLo = Rb + 0.5, rHi = R1 - 0.3, rLo2 = rLo * rLo, rHi2 = rHi * rHi, oth = pel / 2 + 0.6, oth2 = oth * oth;
    return holes.map(function (q, qi) {
      var vals = [];
      for (var y = q.y - r1; y <= q.y + r1; y += st) for (var x = q.x - r1; x <= q.x + r1; x += st) {
        var dx = x - q.x, dy = y - q.y, d2 = dx * dx + dy * dy; if (d2 < r02 || d2 > r12) continue;
        var rr2 = x * x + y * y; if (rr2 < rLo2 || rr2 > rHi2) continue;
        if (Math.abs(x) < 3.2 || Math.abs(y) < 3.2) continue;
        var rr = Math.sqrt(rr2), nearRing = false; for (var k = 0; k < radii.length; k++) if (Math.abs(rr - radii[k]) < 0.45) { nearRing = true; break; } if (nearRing) continue;
        var other = false; for (var o = 0; o < holes.length; o++) { if (o === qi) continue; var ox = x - holes[o].x, oy = y - holes[o].y; if (ox * ox + oy * oy < oth2) { other = true; break; } } if (other) continue;
        applyT(Ti, x, y, P); var v = bilinear(g, w, h, P[0], P[1]); if (v < 0) continue; vals.push(v);
      }
      if (vals.length < 60) return { x: false, area: 0, n: vals.length };
      var pl = median(vals), dk = 0; for (var i = 0; i < vals.length; i++) if (vals[i] < pl - 0.12 * C) dk++;
      var area = dk * A; return { x: area >= X_AREA, area: Math.round(area * 100) / 100, n: vals.length };
    });
  }
  var X_AREA = 0.8; // 實拍：有 X 的 0.92（114063 第 1 環）–4.56mm²；沒有 X 的最高 0.6

  // ---- 2. 彈孔偵測 ----
  function minmaxFilter(src, w, h, r, isMax) { // 方形視窗，分離式；v3.4.0 改用累計個數（跟視窗大小無關，結果跟逐格掃一樣）
    var t = new Uint8Array(w * h), o = new Uint8Array(w * h), cs = new Int32Array(Math.max(w, h) + 1), x, y, lo, hi, cnt, base;
    for (y = 0; y < h; y++) { base = y * w; cs[0] = 0;
      for (x = 0; x < w; x++) cs[x + 1] = cs[x] + (src[base + x] ? 1 : 0);
      for (x = 0; x < w; x++) { lo = x - r < 0 ? 0 : x - r; hi = x + r > w - 1 ? w - 1 : x + r; cnt = cs[hi + 1] - cs[lo];
        t[base + x] = isMax ? (cnt > 0 ? 1 : 0) : (cnt === hi - lo + 1 ? 1 : 0); } }
    for (x = 0; x < w; x++) { cs[0] = 0;
      for (y = 0; y < h; y++) cs[y + 1] = cs[y] + t[y * w + x];
      for (y = 0; y < h; y++) { lo = y - r < 0 ? 0 : y - r; hi = y + r > h - 1 ? h - 1 : y + r; cnt = cs[hi + 1] - cs[lo];
        o[y * w + x] = isMax ? (cnt > 0 ? 1 : 0) : (cnt === hi - lo + 1 ? 1 : 0); } }
    return o;
  }
  function robustPlane(xs, ys, vs) { // 反覆剔除離群的平面擬合 v = p0 + p1 x + p2 y（v3.4.0：同樣的加總順序改成純迴圈，結果一樣、快很多）
    var N = vs.length, idx = new Int32Array(N), ni = N, i, res = new Float64Array(N);
    for (i = 0; i < N; i++) idx[i] = i;
    var P = [median(vs), 0, 0];
    for (var it = 0; it < 4; it++) {
      // 雙子 4：矩陣對稱（s10＝s01、s20＝s02、s21＝s12，加總順序一樣、值逐位元相同），少算重複的三項
      var s00 = 0, s01 = 0, s02 = 0, s11 = 0, s12 = 0, s22 = 0, b0 = 0, b1 = 0, b2 = 0;
      for (var t = 0; t < ni; t++) { i = idx[t]; var X = xs[i], Y = ys[i], V = vs[i];
        s00 += 1; s01 += X; s02 += Y; s11 += X * X; s12 += X * Y; s22 += Y * Y; b0 += V; b1 += X * V; b2 += Y * V; }
      var sol = solve3([[s00, s01, s02], [s01, s11, s12], [s02, s12, s22]], [b0, b1, b2]); if (!sol) break; P = sol;
      for (i = 0; i < N; i++) { var e = vs[i] - (P[0] + P[1] * xs[i] + P[2] * ys[i]); res[i] = e; }
      var ab = new Float64Array(N); for (i = 0; i < N; i++) ab[i] = Math.abs(res[i]);
      var mad = median(ab) * 1.4826 + 1;
      ni = 0; for (i = 0; i < N; i++) if (Math.abs(res[i]) < 2.5 * mad) idx[ni++] = i;
      if (ni < 10) break;
    }
    return P;
  }
  function solve3(A, b) {
    var M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < 3; c++) { var p = c; for (var r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null; var t = M[c]; M[c] = M[p]; M[p] = t;
      for (r = 0; r < 3; r++) if (r !== c) { var f = M[r][c] / M[c][c]; for (var k = c; k < 4; k++) M[r][k] -= f * M[c][k]; } }
    return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
  }
  function kmeans(px, py, k) {
    var n = px.length, cx = [px[0]], cy = [py[0]], i, j;
    // 最遠點初始化
    var c0x = 0, c0y = 0; for (i = 0; i < n; i++) { c0x += px[i]; c0y += py[i]; } c0x /= n; c0y /= n;
    var far = 0, fd = -1; for (i = 0; i < n; i++) { var d0 = Math.hypot(px[i] - c0x, py[i] - c0y); if (d0 > fd) { fd = d0; far = i; } }
    cx = [px[far]]; cy = [py[far]];
    while (cx.length < k) { var bi = 0, bd = -1; for (i = 0; i < n; i++) { var m = Infinity; for (j = 0; j < cx.length; j++) m = Math.min(m, Math.hypot(px[i] - cx[j], py[i] - cy[j])); if (m > bd) { bd = m; bi = i; } } cx.push(px[bi]); cy.push(py[bi]); }
    var asg = new Int32Array(n);
    for (var it = 0; it < 20; it++) {
      for (i = 0; i < n; i++) { var best = 0, bdd = Infinity; for (j = 0; j < k; j++) { var dd = (px[i] - cx[j]) * (px[i] - cx[j]) + (py[i] - cy[j]) * (py[i] - cy[j]); if (dd < bdd) { bdd = dd; best = j; } } asg[i] = best; }
      var sx = new Float64Array(k), sy = new Float64Array(k), sn = new Float64Array(k);
      for (i = 0; i < n; i++) { sx[asg[i]] += px[i]; sy[asg[i]] += py[i]; sn[asg[i]]++; }
      for (j = 0; j < k; j++) if (sn[j]) { cx[j] = sx[j] / sn[j]; cy[j] = sy[j] / sn[j]; }
    }
    var out = []; for (j = 0; j < k; j++) out.push([cx[j], cy[j]]); return out;
  }

  function fitBlackEdgeMm(G, valid, n, s, Rmax, Rb, thr) {
    var pts = [], step = 1 / s, need = Math.max(2, Math.round(0.5 * s));
    for (var k = 0; k < 180; k++) {
      var an = k * Math.PI / 90, co = Math.cos(an), si = Math.sin(an), prof = [];
      for (var r = Rb - 2.5; r <= Rb + 2.5; r += step) {
        var i = Math.floor((co * r + Rmax) * s), j = Math.floor((Rmax - si * r) * s), q = j * n + i;
        prof.push(i >= 0 && j >= 0 && i < n && j < n && valid[q] ? G[q] : -1);
      }
      for (var t = prof.length - need - 1; t > need; t--) {
        if (prof[t] < 0) break;
        if (prof[t] < thr && prof[t + 1] >= thr) {
          var ok = true, u; for (u = 1; u <= need; u++) if (prof[t + u] < thr) ok = false;
          for (u = 0; u < need; u++) if (prof[t - u] >= thr || prof[t - u] < 0) ok = false;
          if (ok) { var f = (thr - prof[t]) / (prof[t + 1] - prof[t] || 1), rr = Rb - 2.5 + (t + f) * step; pts.push([co * rr, si * rr]); break; }
        }
      }
    }
    var res = { ox: 0, oy: 0, R: Rb, n: pts.length };
    if (pts.length < 40) return res;
    var use = pts;
    for (var it = 0; it < 3; it++) {
      // Kasa 圓擬合：x²+y² + D x + E y + F = 0
      var S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      use.forEach(function (p) { var v = [p[0], p[1], 1], z = -(p[0] * p[0] + p[1] * p[1]); for (var a = 0; a < 3; a++) { for (var c = 0; c < 3; c++) S[a][c] += v[a] * v[c]; b[a] += v[a] * z; } });
      var sol = solve3(S, b); if (!sol) break;
      var ox = -sol[0] / 2, oy = -sol[1] / 2, R = Math.sqrt(Math.max(0, ox * ox + oy * oy - sol[2]));
      if (!(Math.abs(R - Rb) < 1.5 && Math.hypot(ox, oy) < 2)) break;
      res = { ox: ox, oy: oy, R: R, n: use.length };
      var d = pts.map(function (p) { return Math.abs(Math.hypot(p[0] - ox, p[1] - oy) - R); }), md = median(d);
      use = pts.filter(function (p, i) { return d[i] <= Math.max(3 * md, 0.1); });
      if (use.length < 30) break;
    }
    return res;
  }

  // sens: 1 = 標準；<1 較靈敏；>1 較保守
  // ===== v3.4.0 研發（rd/v340-orient，WR研發仔仔 2026-12-02）：重疊／破邊孔要算幾發（splitOverlap） =====
  // 作法來自 Opus（沙箱 vision_opus_r5.js 的 evalK），在這裡重寫。
  // 舊作法（PR #14 以前）：k＝1…kMax 全試，分數＝不吻合率＋0.04k 取最小 → 破邊的單發有時被切成 2 發（81 張的 114064）。
  // 新作法：只試 round(面積比)±1 發；k 個圓要同時符合
  //   (a) 任兩個圓心距 ≥ KM_MERGE×彈徑（太近＝其實是同一發的破邊）
  //   (b) k > 1 時，每個圓「只被自己蓋到」的區塊面積 ≥ KM_OWN×單發面積（每一發都要有自己的一塊）
  //   由少到多，多一發要讓不吻合率再降 ≥ KM_GAIN 才採用；範圍內都不合格就往下試到 1 發。
  // 【暫定參數，待更多重疊孔照片驗證】KM_MERGE 0.55／KM_OWN 0.3／KM_GAIN 0.06
  //   Opus 原值 MERGE 0.4；白幻仔 2026-12-02 掃 24 組，只有 MERGE 0.55（OWN 0.3 或 0.5、GAIN 0.06）同時讓 114064＝14 發、X 資料庫 114050＝9 發。
  //   窗口很窄：114064 的假孔對圓心距 0.53×彈徑、114050 的真孔對 0.59×；目前只有這兩張照片分得出來，有過擬合風險。
  var KM_MERGE = 0.55, KM_OWN = 0.3, KM_GAIN = 0.06;
  // pxs／pys：區塊的格點；lab／id：標記圖與區塊編號；n：圖寬；bx＝[x0,y0,x1,y1] 比對範圍（區塊外框外擴 rS）；dMin＝KM_MERGE×彈徑（格）
  function splitOverlap(pxs, pys, lab, id, area, n, bx, rS, aS, guess, dMin) {
    var rS2 = rS * rS, ownMin = KM_OWN * aS;
    function tryK(k) {
      var cs = kmeans(pxs, pys, k), bad = 0, own = new Float64Array(k), ok = true, a, b, xx, yy, q;
      for (a = 0; a < k && ok; a++) for (b = a + 1; b < k; b++) if (Math.hypot(cs[a][0] - cs[b][0], cs[a][1] - cs[b][1]) < dMin) { ok = false; break; }
      for (yy = bx[1]; yy <= bx[3]; yy++) for (xx = bx[0]; xx <= bx[2]; xx++) {
        var inBlob = xx >= 0 && yy >= 0 && xx < n && yy < n && lab[yy * n + xx] === id, cov = 0, who = -1;
        for (q = 0; q < k; q++) { var dx = xx - cs[q][0], dy = yy - cs[q][1]; if (dx * dx + dy * dy <= rS2) { cov++; who = q; } }
        if (inBlob !== (cov > 0)) bad++; else if (inBlob && cov === 1) own[who]++;
      }
      if (k > 1) for (a = 0; a < k; a++) if (own[a] < ownMin) ok = false;
      return { k: k, cs: cs, mis: bad / area, ok: ok };
    }
    var kc = Math.round(guess), lo = Math.max(1, kc - 1), hi = Math.min(30, Math.max(2, kc + 1)), best = null, k, ev;
    for (k = lo; k <= hi; k++) { ev = tryK(k); if (ev.ok && (!best || best.mis - ev.mis >= KM_GAIN)) best = ev; }
    for (k = lo - 1; !best && k >= 1; k--) { ev = tryK(k); if (ev.ok || k === 1) best = ev; }
    return best;
  }
  function detectHoles(g, w, h, T, target, sens, chroma) {
    sens = sens || 1;
    var Ti = invertAffine(T), PP = [0, 0], pellet = target.pellet, Rb = target.blackDiam / 2, R1 = target.ringDiam[1] / 2;
    var s = Math.max(4, Math.min(16, 27 / pellet * (target.id === 'ar10' ? 2 : 1))); // px/mm（手槍 6、步槍 12）
    var Rmax = R1 + pellet + 2, n = Math.ceil(2 * Rmax * s), G = new Float32Array(n * n), valid = new Uint8Array(n * n), rr = new Float32Array(n * n);
    var X = new Float32Array(n * n), Y = new Float32Array(n * n), CH = chroma ? new Float32Array(n * n) : null;
    for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) {
      var x = (i + 0.5) / s - Rmax, y = Rmax - (j + 0.5) / s, q = j * n + i;
      X[q] = x; Y[q] = y; rr[q] = Math.sqrt(x * x + y * y); // v3.4.0：sqrt 比 hypot 快（存成 Float32，結果一樣）
      if (rr[q] > Rmax) continue; // 圓外不用取樣（本來就不算）
      // applyT＋bilinear 直接展開（灰階和黃色度共用同一組權重；算式跟原本一樣）
      var wd = (Ti.g ? Ti.g * x : 0) + (Ti.h ? Ti.h * y : 0) + 1, px = (Ti.a * x + Ti.b * y + Ti.c) / wd, py = (Ti.d * x + Ti.e * y + Ti.f) / wd;
      if (!(px >= 0 && py >= 0 && px <= w - 1.001 && py <= h - 1.001)) continue; // 審查 C8：NaN／分母 0 也跳過（以前會變成 valid＝1 的 NaN）
      var x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, k0 = y0 * w + x0;
      G[q] = (g[k0] * (1 - fx) + g[k0 + 1] * fx) * (1 - fy) + (g[k0 + w] * (1 - fx) + g[k0 + w + 1] * fx) * fy; valid[q] = 1;
      if (CH) CH[q] = (chroma[k0] * (1 - fx) + chroma[k0 + 1] * fx) * (1 - fy) + (chroma[k0 + w] * (1 - fx) + chroma[k0 + w + 1] * fx) * fy;
    }
    // 背景平面（黑區、白紙各一）
    var bx = [], by = [], bv = [], wx = [], wy = [], wv = [];
    for (q = 0; q < n * n; q += 3) { if (!valid[q]) continue;
      if (rr[q] < Rb - 1) { bx.push(X[q]); by.push(Y[q]); bv.push(G[q]); }
      else if (rr[q] > Rb + 1 && rr[q] < R1 - 0.5) { wx.push(X[q]); wy.push(Y[q]); wv.push(G[q]); } }
    if (bv.length < 50 || wv.length < 50) return { ok: false, reason: wrT('vision.target_area_incomplete'), holes: [] };
    var PB = robustPlane(bx, by, bv), PW = robustPlane(wx, wy, wv), C = PW[0] - PB[0];
    if (C < 15) return { ok: false, reason: wrT('vision.contrast_too_low'), holes: [] };
    // 在換算後的 mm 座標中重新量黑區邊緣（靶心以環線修正後，黑區圓心可能偏一點點）
    var EB = fitBlackEdgeMm(G, valid, n, s, Rmax, Rb, (PB[0] + PW[0]) / 2);
    var rb = new Float32Array(n * n); for (q = 0; q < n * n; q++) { var ddx = X[q] - EB.ox, ddy = Y[q] - EB.oy; rb[q] = Math.sqrt(ddx * ddx + ddy * ddy) - (EB.R - Rb); }
    // 白紙（米色紙也一樣）上的彈孔：可能比紙暗（陰影、深色底板）也可能比紙亮（白色底板）
    var pres = []; for (q = 0; q < wv.length; q++) pres.push(Math.abs(wv[q] - (PW[0] + PW[1] * wx[q] + PW[2] * wy[q])));
    var pmad = median(pres) * 1.4826;
    // 米色紙：白色底板透出的彈孔亮度和紙差不多，但「不黃」→ 用黃色度找
    var PC = null, tChroma = 0;
    if (CH) {
      var cv = [], cx2 = [], cy2 = []; for (q = 0; q < n * n; q += 3) if (valid[q] && rr[q] > Rb + 1 && rr[q] < R1 - 0.5) { cv.push(CH[q]); cx2.push(X[q]); cy2.push(Y[q]); }
      PC = robustPlane(cx2, cy2, cv);
      var cres = cv.map(function (v, i) { return Math.abs(v - (PC[0] + PC[1] * cx2[i] + PC[2] * cy2[i])); });
      var cmad = median(cres) * 1.4826;
      if (PC[0] > 10) tChroma = Math.max(0.4 * PC[0], 4 * cmad) * sens; else PC = null; // 紙要夠黃才用
    }
    var tIn = 0.33 * sens, tDark = Math.max(0.14, 4 * pmad / C) * sens, tBright = Math.max(0.08, 4 * pmad / C) * sens, band = 0.35, mask = new Uint8Array(n * n);
    for (q = 0; q < n * n; q++) { if (!valid[q]) continue; var r = rb[q];
      if (r < Rb - band) { if ((G[q] - (PB[0] + PB[1] * X[q] + PB[2] * Y[q])) / C > tIn) mask[q] = 1; }
      else if (r > Rb + band) { var dv = (G[q] - (PW[0] + PW[1] * X[q] + PW[2] * Y[q])) / C; if (dv < -tDark || dv > tBright) mask[q] = 1;
        else if (PC && (PC[0] + PC[1] * X[q] + PC[2] * Y[q]) - CH[q] > tChroma && G[q] > PB[0] + 0.5 * C) mask[q] = 1; } }
    // 開運算去掉環線／數字（< 約 1mm 的細節），再閉運算把跨黑白交界的彈孔接起來
    var ro = Math.max(1, Math.round(0.5 * s)), rc = Math.max(1, Math.round(0.45 * s));
    var m2 = minmaxFilter(minmaxFilter(mask, n, n, ro, false), n, n, ro, true);
    m2 = minmaxFilter(minmaxFilter(m2, n, n, rc, true), n, n, rc, false);
    if (root.__bmDebug) root.__bmDebug.det = { CH: CH, PC: PC, tChroma: tChroma, pmad: pmad, tBright: tBright, tDark: tDark, G: G, valid: valid, mask: mask, m2: m2, n: n, s: s, Rmax: Rmax, PW: PW, PB: PB, C: C };
    var L = labelComponents(m2, n, n), a1 = Math.PI * pellet * pellet / 4 * s * s;
    // 延伸到第 1 環外很遠的區塊＝紙張邊緣外（白色底板、桌面），不是彈孔（第 1 環最外的有效彈孔也只到 R1 + 彈徑）
    var offPaper = {}, rOff = R1 + pellet + 0.5;
    for (q = 0; q < n * n; q++) if (L.lab[q] && (rr[q] > rOff || (!valid[q] && m2[q]))) offPaper[L.lab[q]] = 1;
    var comps = L.comps.filter(function (c) { return c.area >= 0.35 * a1 * sens && !c.border && !offPaper[c.id]; });
    // 單發面積：用接近單發大小的區塊中位數，否則用理論值
    var singles = comps.filter(function (c) { return c.area > 0.55 * a1 && c.area < 1.45 * a1; }).map(function (c) { return c.area; });
    var aS = singles.length >= 3 ? median(singles) : a1;
    var holes = [];
    var rS = Math.sqrt(aS / Math.PI);
    comps.forEach(function (c) {
      var e = ellipseFromMoments(c.area, c.sx, c.sy, c.sxx, c.syy, c.sxy), conf;
      var guess = c.area / aS;
      if (guess < 1.35 && e.b / e.a > 0.7) { // 單發
        conf = Math.max(0.1, Math.min(1, 1 - Math.abs(1 - guess) * 0.8)) * Math.min(1, (e.b / e.a) / 0.75);
        holes.push({ x: (e.cx + 0.5) / s - Rmax, y: Rmax - (e.cy + 0.5) / s, conf: conf, group: 1 });
        return;
      }
      // 重疊：試不同發數 k，用「k 個彈孔圓的聯集」和區塊形狀比對，選最吻合的 k
      var pxs = [], pys = [], x0 = c.minx - Math.ceil(rS), y0 = c.miny - Math.ceil(rS), x1 = c.maxx + Math.ceil(rS), y1 = c.maxy + Math.ceil(rS);
      for (var yy = c.miny; yy <= c.maxy; yy++) for (var xx = c.minx; xx <= c.maxx; xx++) if (L.lab[yy * n + xx] === c.id) { pxs.push(xx); pys.push(yy); }
      var best = splitOverlap(pxs, pys, L.lab, c.id, c.area, n, [x0, y0, x1, y1], rS, aS, guess, KM_MERGE * pellet * s); // v3.4.0 研發：見 splitOverlap
      conf = Math.max(0.1, Math.min(0.9, 1 - best.mis * 1.5) - 0.05 * best.k);
      best.cs.forEach(function (p) { holes.push({ x: (p[0] + 0.5) / s - Rmax, y: Rmax - (p[1] + 0.5) / s, conf: conf, group: best.k }); });
    });
    // 黑區邊緣「缺口」：彈孔大部分在黑區外（米色紙上幾乎看不出來），只咬掉黑區邊緣一小塊
    var bandIn = Rb - pellet / 2 - 0.15, bm = new Uint8Array(n * n);
    for (q = 0; q < n * n; q++) if (mask[q] && rb[q] > bandIn && rb[q] < Rb - band) bm[q] = 1;
    var LB = labelComponents(bm, n, n), minA = 0.6 * s * s; // ≥ 0.6mm²
    LB.comps.forEach(function (c) {
      if (c.area < minA) return;
      var rmin = Infinity, rmaxC = -Infinity, sa = 0, ca = 0;
      for (var yy = c.miny; yy <= c.maxy; yy++) for (var xx = c.minx; xx <= c.maxx; xx++) { var q3 = yy * n + xx; if (LB.lab[q3] !== c.id) continue;
        if (rb[q3] < rmin) rmin = rb[q3]; if (rb[q3] > rmaxC) rmaxC = rb[q3]; var an = Math.atan2(Y[q3] - EB.oy, X[q3] - EB.ox); sa += Math.sin(an); ca += Math.cos(an); }
      var ang = Math.atan2(sa, ca), depth = Rb - rmin;
      // 缺口的弧長要像一個彈孔（弦長 ≈ 2·√(2.25² − (2.25−深度)²)）
      var chordMax = 2 * Math.sqrt(Math.max(0, pellet * pellet / 4 - Math.pow(pellet / 2 - depth, 2))) + 1.0;
      var span = (c.area / s / s) / Math.max(0.2, depth) * 1.5;
      // 必須連到黑區邊緣（排除印在邊緣附近的白色環數數字）
      if (depth < 0.4 || span > chordMax * 2.2 || rmaxC < Rb - band - 2 / s) return;
      var rc2 = rmin + pellet / 2 + (EB.R - Rb), hx = EB.ox + rc2 * Math.cos(ang), hy = EB.oy + rc2 * Math.sin(ang);
      if (holes.some(function (p) { return Math.hypot(p.x - hx, p.y - hy) < pellet * 0.8; })) return;
      holes.push({ x: hx, y: hy, conf: 0.45, group: 1, edgeNotch: true });
    });
    holes = holes.filter(function (p) { return Math.hypot(p.x, p.y) <= R1 + pellet / 2; });
    return { ok: true, holes: holes, contrast: C, pxPerMm: s, singleArea: aS / s / s };
  }
  // 換算 T：{a..f} 為仿射；多了 g,h 時是透視投影（homography）：
  //   X = (a x + b y + c) / (g x + h y + 1)，Y = (d x + e y + f) / (g x + h y + 1)
  function invertAffine(T) {
    var a = T.a, b = T.b, c = T.c, d = T.d, e = T.e, f = T.f, g = T.g || 0, h = T.h || 0;
    var A = e - f * h, B = -(b - c * h), Cc = b * f - c * e, D = -(d - f * g), E = a - c * g, F = -(a * f - c * d), G = d * h - e * g, H = -(a * h - b * g), I = a * e - b * d;
    if (!I) return null;
    var R = { a: A / I, b: B / I, c: Cc / I, d: D / I, e: E / I, f: F / I };
    if (g || h) { R.g = G / I; R.h = H / I; }
    return R;
  }
  function applyT(T, x, y, out) {
    var w = (T.g ? T.g * x : 0) + (T.h ? T.h * y : 0) + 1;
    out = out || [0, 0]; out[0] = (T.a * x + T.b * y + T.c) / w; out[1] = (T.d * x + T.e * y + T.f) / w; return out;
  }

  var api = { xMarks: xMarks, sighterMark: sighterMark, autoUpright: autoUpright, layoutUpright: layoutUpright, uprightAuto: uprightAuto, estimateRotation: estimateRotation, applyT: applyT, invertAffine: invertAffine, refineProjective: refineProjective, chromaFromRGBA: chromaFromRGBA, rotateAffine: rotateAffine, grayFromRGBA: grayFromRGBA, calibrate: calibrate, detectHoles: detectHoles, findBlackBlob: findBlackBlob, findBlackBlobs: findBlackBlobs, fitConic: fitConic, affineFromEllipse: affineFromEllipse };
  api._internal = { median: median, selectK: selectK, minmaxFilter: minmaxFilter, robustPlane: robustPlane, upCells: upCells, upCor: upCor }; // 審查 C12：只給單元測試用（test/v340_synth.test.js），app 不呼叫
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BMVision = api;
})(typeof window !== 'undefined' ? window : this);
