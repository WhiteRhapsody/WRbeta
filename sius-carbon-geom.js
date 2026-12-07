/* 碳引擎（Carbon Engine）第 1 段：獨立傳統幾何校正、前景紙帶分離、彎曲中心線展開、六欄位切分與跨照視覺對齊
 * 完全不依賴 Tesseract 或 PaddleOCR，瀏覽器與 Node 皆可執行（window.WRCarbonGeom / module.exports）。
 */
(function (root) {
  'use strict';

  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function median(arr) {
    if (!arr || !arr.length) return 0;
    var a = Float64Array.from(arr);
    a.sort();
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : 0.5 * (a[m - 1] + a[m]);
  }

  function percentile(u8, step, q) {
    var hist = new Uint32Array(256), tot = 0;
    for (var i = 0; i < u8.length; i += step) { hist[u8[i]]++; tot++; }
    if (!tot) return 128;
    var target = tot * q, acc = 0;
    for (var v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
    return 255;
  }

  // k 次順時針 90 度旋轉（k=0:0°, k=1:90°CW, k=2:180°, k=3:270°CW）
  function rot90(G, k) {
    k = ((k % 4) + 4) % 4;
    if (k === 0) return G;
    var w = G.w, h = G.h, g = G.g;
    var W = (k % 2 === 1) ? h : w;
    var H = (k % 2 === 1) ? w : h;
    var o = new Uint8Array(W * H);
    var x, y, r;
    if (k === 1) {
      for (y = 0; y < h; y++) { r = y * w; for (x = 0; x < w; x++) o[x * W + (h - 1 - y)] = g[r + x]; }
    } else if (k === 2) {
      for (y = 0; y < h; y++) { r = y * w; var ro = (h - 1 - y) * W; for (x = 0; x < w; x++) o[ro + (w - 1 - x)] = g[r + x]; }
    } else {
      for (y = 0; y < h; y++) { r = y * w; for (x = 0; x < w; x++) o[(w - 1 - x) * W + y] = g[r + x]; }
    }
    return { g: o, w: W, h: H };
  }

  // 面積平均／快速降取樣至長邊約 maxSide（大倍率時自動跨步取樣以消除百萬像素純 JS 雙層迴圈瓶頸）
  function resizeMaxSide(G, maxSide) {
    var m = Math.max(G.w, G.h);
    if (m <= maxSide) return { G: G, scale: 1 };
    var s = maxSide / m;
    var W = Math.max(16, Math.round(G.w * s));
    var H = Math.max(16, Math.round(G.h * s));
    var o = new Uint8Array(W * H), g = G.g, gw = G.w, gh = G.h;
    var invS = 1.0 / s;
    var step = invS >= 2.6 ? 2 : 1;
    for (var y = 0; y < H; y++) {
      var y0 = (y * invS) | 0, y1 = Math.min(gh - 1, ((y + 1) * invS) | 0);
      for (var x = 0; x < W; x++) {
        var x0 = (x * invS) | 0, x1 = Math.min(gw - 1, ((x + 1) * invS) | 0);
        var sum = 0, cnt = 0;
        for (var yy = y0; yy <= y1; yy += step) {
          var row = yy * gw;
          for (var xx = x0; xx <= x1; xx += step) { sum += g[row + xx]; cnt++; }
        }
        o[y * W + x] = (sum / Math.max(1, cnt) + 0.5) | 0;
      }
    }
    return { G: { g: o, w: W, h: H }, scale: s };
  }

  // 積分圖盒狀均值模糊
  function boxMean(u8, w, h, r) {
    var W1 = w + 1, II = new Float64Array(W1 * (h + 1));
    var x, y;
    for (y = 0; y < h; y++) {
      var rowSum = 0, ro = (y + 1) * W1, rp = y * W1, gr = y * w;
      for (x = 0; x < w; x++) {
        rowSum += u8[gr + x];
        II[ro + x + 1] = II[rp + x + 1] + rowSum;
      }
    }
    var out = new Uint8Array(w * h);
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), dy = y1 - y0;
      var i0 = y0 * W1, i1 = y1 * W1, orow = y * w;
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        var sum = II[i1 + x1] - II[i0 + x1] - II[i1 + x0] + II[i0 + x0];
        out[orow + x] = (sum / (dy * (x1 - x0)) + 0.5) | 0;
      }
    }
    return out;
  }

  // 局部照明正規化、墨跡強度與水平筆畫邊緣（抑制橫向紙摺痕與機台橫縫）
  function computeInkFeatures(G) {
    var w = G.w, h = G.h, g = G.g, n = w * h;
    var r = Math.max(7, Math.round(Math.min(w, h) / 42));
    var bg = boxMean(g, w, h, r);
    var p85 = percentile(bg, 7, 0.85);
    var minPaper = Math.max(68, Math.round(p85 * 0.38));

    var ink = new Uint8Array(n);
    var flat = new Uint8Array(n);
    var hEdge = new Uint8Array(n);
    var i, x, y;
    var dEdge = Math.max(3, Math.round(r * 0.55));
    for (y = 0; y < h; y++) {
      var ro = y * w;
      for (x = 0; x < w; x++) {
        var i2 = ro + x;
        var b = bg[i2], v = g[i2];
        var fl = b > 20 ? clamp(Math.round((v / (b + 6)) * 238), 0, 255) : 255;
        flat[i2] = fl;
        // 左右兩側皆須在紙張亮度門檻之上，徹底排除「深色桌面 ↔ 白紙邊緣」的單側階梯假墨跡！
        var bL = bg[ro + Math.max(0, x - dEdge)];
        var bR = bg[ro + Math.min(w - 1, x + dEdge)];
        if (b >= minPaper && bL >= minPaper * 0.88 && bR >= minPaper * 0.88 && v < b) {
          var rel = (b - v) / Math.max(64, b);
          if (rel > 0.12) {
            ink[i2] = clamp(Math.round((rel - 0.12) * 520), 0, 255);
          }
        }
      }
    }
    for (y = 0; y < h; y++) {
      var ro = y * w;
      for (x = 1; x < w - 1; x++) {
        var ik = ink[ro + x];
        if (!ik) continue;
        var dx = Math.abs(flat[ro + x + 1] - flat[ro + x - 1]);
        // 橫向摺痕只有垂直漸層、幾乎無水平邊緣；真實文字筆畫同時具備墨跡深度與水平梯度
        if (dx > 14) {
          var v2 = (ik * Math.min(128, dx)) >> 6;
          hEdge[ro + x] = v2 > 255 ? 255 : v2;
        }
      }
    }
    return { G: G, w: w, h: h, bg: bg, flat: flat, ink: ink, hEdge: hEdge, minPaper: minPaper, p85: p85 };
  }

  // 步驟 1A：比較 {0°,180°} 與 {90°,270°}
  // 雙重幾何判準（完全獨立於影像外框長寬比、不怕等寬字元直欄混淆）：
  //   1) 獨立字元連通塊長寬比：SIUS 字元在 0°/180° 必為「瘦高型」（bh / bw ≈ 1.6~2.3），在 90°/270° 則變成「扁寬型」（bh / bw ≈ 0.45~0.65）；
  //   2) 斜切文字列峰谷對比：0°/180° 沿列方向投影具有密集且谷底歸零的橫列週期峰。
  function axisOrientationFeatures(G) {
    var S = resizeMaxSide(G, 840).G;
    var F = computeInkFeatures(S);
    var w = F.w, h = F.h, ink = F.ink;
    var vis = new Uint8Array(w * h);
    var stack = new Int32Array(w * h);
    var tallCnt = 0, wideCnt = 0;
    // 聚焦畫面中央 76% 區域統計字元形狀，減少遠景四周天花板燈管／機台邊框干擾
    var xLo = Math.round(w * 0.12), xHi = Math.round(w * 0.88);
    var yLo = Math.round(h * 0.08), yHi = Math.round(h * 0.92);

    for (var y = yLo; y < yHi; y++) {
      var ro = y * w;
      for (var x = xLo; x < xHi; x++) {
        var idx = ro + x;
        if (vis[idx] || ink[idx] < 55) continue;
        var sp = 0;
        stack[sp++] = idx;
        vis[idx] = 1;
        var x0 = x, x1 = x, y0 = y, y1 = y, area = 0;
        while (sp > 0) {
          var cur = stack[--sp];
          var cy = (cur / w) | 0, cx = cur - cy * w;
          area++;
          if (cx < x0) x0 = cx; if (cx > x1) x1 = cx;
          if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
          if (cx > 1 && !vis[cur - 1] && ink[cur - 1] >= 45) { vis[cur - 1] = 1; stack[sp++] = cur - 1; }
          if (cx < w - 2 && !vis[cur + 1] && ink[cur + 1] >= 45) { vis[cur + 1] = 1; stack[sp++] = cur + 1; }
          if (cy > 1 && !vis[cur - w] && ink[cur - w] >= 45) { vis[cur - w] = 1; stack[sp++] = cur - w; }
          if (cy < h - 2 && !vis[cur + w] && ink[cur + w] >= 45) { vis[cur + w] = 1; stack[sp++] = cur + w; }
        }
        var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        var mxSide = Math.max(bw, bh), mnSide = Math.min(bw, bh);
        if (area >= 5 && area <= 420 && mnSide >= 2 && mxSide >= 4 && mxSide <= 42) {
          if (bh >= bw * 1.28) tallCnt++;
          else if (bw >= bh * 1.28) wideCnt++;
        }
      }
    }

    // 輔助：掃描 ±14° 計算高通文字列峰數與峰谷差
    var cx0 = w * 0.5, pad = Math.ceil(w * 0.28) + 4, Hlen = h + pad * 2;
    var proj = new Float64Array(Hlen);
    var bestPeaks = 0, bestDeg = 0;
    for (var deg = -14; deg <= 14.01; deg += 2.0) {
      var t = Math.tan(deg * Math.PI / 180);
      proj.fill(0);
      for (var y2 = 4; y2 < h - 4; y2 += 2) {
        var ro2 = y2 * w;
        for (var x2 = 4; x2 < w - 4; x2 += 2) {
          var ik = ink[ro2 + x2];
          if (ik >= 45) {
            var yy = (y2 - (x2 - cx0) * t + pad + 0.5) | 0;
            if (yy >= 0 && yy < Hlen) proj[yy] += ik;
          }
        }
      }
      var mxP = 0;
      for (var k = 0; k < Hlen; k++) if (proj[k] > mxP) mxP = proj[k];
      if (mxP < 100) continue;
      var thrP = mxP * 0.22, pks = 0, inPk = false;
      for (k = 1; k < Hlen - 1; k++) {
        if (!inPk && proj[k] >= thrP) { pks++; inPk = true; }
        else if (inPk && proj[k] < thrP * 0.45) { inPk = false; }
      }
      if (pks > bestPeaks) { bestPeaks = pks; bestDeg = deg; }
    }

    var glyphRatio = (tallCnt + 4) / (wideCnt + 4);
    var score = glyphRatio * 10.0 + bestPeaks * 0.15;
    return { score: score, tallCnt: tallCnt, wideCnt: wideCnt, bestPeaks: bestPeaks, bestDeg: bestDeg };
  }

  // 步驟 2：前景主紙帶動態規劃追蹤（排除鄰靶紙捲、桌面雜物，並延伸至上下陰影區）
  function trackPrimaryRibbon(F) {
    var w = F.w, h = F.h, he = F.hEdge, bg = F.bg;
    var nBands = 16;
    var bandCands = [];
    var ker = Math.max(4, Math.round(w * 0.022)); // 足以跨過單行內部欄位空白、但不跨過鄰靶紙捲大間隙

    for (var b = 0; b < nBands; b++) {
      var ya = Math.round(h * Math.max(0, (b - 0.35) / nBands));
      var yb = Math.round(h * Math.min(1, (b + 1.35) / nBands));
      var bh = Math.max(1, yb - ya);
      var col = new Float64Array(w);
      var paperCol = new Float64Array(w);
      for (var y = ya; y < yb; y++) {
        var ro = y * w;
        for (var x = 0; x < w; x++) {
          col[x] += he[ro + x];
          paperCol[x] += bg[ro + x];
        }
      }
      for (x = 0; x < w; x++) paperCol[x] /= bh;

      // 平滑水平文字能量
      var sm = new Float64Array(w), s = 0, mx = 0;
      for (x = 0; x < w + ker; x++) {
        if (x < w) s += col[x];
        if (x - 2 * ker - 1 >= 0) s -= col[x - 2 * ker - 1];
        if (x - ker >= 0 && x - ker < w) {
          sm[x - ker] = s / (2 * ker + 1);
          if (sm[x - ker] > mx) mx = sm[x - ker];
        }
      }

      // 計算垂直方向一致的紙張重疊階梯邊（例如前一張小白單疊在另一張小白單上方時產生的連續垂直陰影邊）
      var paperStep = new Float64Array(w);
      for (x = 4; x < w - 4; x++) {
        paperStep[x] = Math.abs(paperCol[x + 3] - paperCol[x - 3]);
      }

      var cands = [];
      if (mx > 8 * bh * 0.05) {
        var thr = mx * 0.09;
        var gapAllow = Math.max(5, Math.round(w * 0.042));
        var st = -1, last = -1, runs = [];
        for (x = 0; x < w; x++) {
          if (sm[x] >= thr && paperCol[x] >= F.p85 * 0.55) {
            if (st < 0) st = x;
            else if (x - last > gapAllow) { runs.push([st, last]); st = x; }
            last = x;
          }
        }
        if (st >= 0) runs.push([st, last]);

        // 僅在「非紙張暗區斷開」或「明顯紙邊垂直階梯（paperStep > 18 且文字能量低谷）」時切開，絕不在同一張白紙的欄間空白誤切！
        for (var ri = 0; ri < runs.length; ri++) {
          var xa0 = runs[ri][0], xb0 = runs[ri][1], rw0 = xb0 - xa0 + 1;
          var subRuns = [[xa0, xb0]];
          if (rw0 > w * 0.36) {
            var bestCut = -1, bestSep = 0;
            var mrg = Math.round(rw0 * 0.20);
            for (var cx2 = xa0 + mrg; cx2 <= xb0 - mrg; cx2++) {
              var isNonPaper = paperCol[cx2] < F.p85 * 0.62 ? 40 : 0;
              var isOverlapEdge = (paperStep[cx2] > 18 && sm[cx2] < mx * 0.35) ? paperStep[cx2] : 0;
              var sep = isNonPaper + isOverlapEdge;
              if (sep > bestSep) { bestSep = sep; bestCut = cx2; }
            }
            if (bestCut > 0 && bestSep >= 18) {
              subRuns = [[xa0, bestCut - 2], [bestCut + 2, xb0]];
            }
          }
          for (var si = 0; si < subRuns.length; si++) {
            var sa = subRuns[si][0], sb = subRuns[si][1], srw = sb - sa + 1;
            if (srw < w * 0.09 || srw > w * 0.96) continue;
            var energy = 0, pMean = 0;
            for (var xx = sa; xx <= sb; xx++) { energy += col[xx]; pMean += paperCol[xx]; }
            pMean /= srw;
            if (energy < 80 || pMean < F.p85 * 0.58) continue;

            var rProj = new Float64Array(bh);
            for (var yy = 0; yy < bh; yy++) {
              var rSum = 0, rOff = (ya + yy) * w;
              for (var xx2 = sa; xx2 <= sb; xx2 += 2) rSum += he[rOff + xx2];
              rProj[yy] = rSum;
            }
            var osc = 0;
            for (var yy2 = 1; yy2 < bh - 1; yy2++) {
              var dv = rProj[yy2] - 0.5 * (rProj[yy2 - 1] + rProj[yy2 + 1]);
              osc += Math.abs(dv);
            }
            var midX = 0.5 * (sa + sb) / w;
            var centerWeight = 1.0 - 0.72 * Math.pow(Math.abs(midX - 0.5) / 0.5, 2.0);
            var score = (energy * 0.35 + osc * 1.25) * Math.max(0.20, centerWeight);
            cands.push({ xa: sa, xb: sb, w: srw, score: score, b: b, ya: ya, yb: yb });
          }
        }
      }
      bandCands.push(cands);
    }

    // 動態規劃串連跨水平帶的一致主紙帶
    var activeBands = [];
    for (var b2 = 0; b2 < nBands; b2++) {
      if (bandCands[b2].length) activeBands.push({ b: b2, cands: bandCands[b2] });
    }
    if (!activeBands.length) {
      return { found: false, xL: new Float64Array(h).fill(0), xR: new Float64Array(h).fill(w - 1), box: [0, 0, w - 1, h - 1] };
    }

    var dp = activeBands.map(function (ab) { return ab.cands.map(function (c) { return { cost: -c.score, prev: -1, len: 1 }; }); });
    for (var i = 1; i < activeBands.length; i++) {
      var curB = activeBands[i].b, curC = activeBands[i].cands;
      for (var ci = 0; ci < curC.length; ci++) {
        var c = curC[ci], bestV = -c.score, bestP = -1, bestJ = -1;
        // 允許跳過中間最多 3 個空白帶（如大段空白紙）
        for (var pi = Math.max(0, i - 4); pi < i; pi++) {
          var prvB = activeBands[pi].b, db = curB - prvB;
          if (db > 4) continue;
          var prvC = activeBands[pi].cands;
          for (var cj = 0; cj < prvC.length; cj++) {
            var p = prvC[cj];
            var dL = Math.abs(c.xa - p.xa) / w, dR = Math.abs(c.xb - p.xb) / w;
            var dW = Math.abs(c.w - p.w) / Math.max(c.w, p.w);
            if (dW > 0.48 || dL > 0.25 * db || dR > 0.25 * db) continue;
            var pen = (dL + dR) * 18000 + dW * 12000 + (db - 1) * 1500;
            var candV = dp[pi][cj].cost - c.score + pen;
            if (candV < bestV) { bestV = candV; bestP = pi; bestJ = cj; }
          }
        }
        dp[i][ci] = { cost: bestV, prevI: bestP, prevJ: bestJ };
      }
    }

    var bestEndI = 0, bestEndJ = 0, bestCost = 1e18;
    for (i = 0; i < activeBands.length; i++) {
      for (var j = 0; j < dp[i].length; j++) {
        if (dp[i][j].cost < bestCost) { bestCost = dp[i][j].cost; bestEndI = i; bestEndJ = j; }
      }
    }

    var chain = [];
    var ci2 = bestEndI, cj2 = bestEndJ;
    while (ci2 >= 0 && cj2 >= 0) {
      chain.push(activeBands[ci2].cands[cj2]);
      var st2 = dp[ci2][cj2];
      if (st2.prevI == null || st2.prevI < 0) break;
      var ni = st2.prevI, nj = st2.prevJ;
      ci2 = ni; cj2 = nj;
    }
    chain.reverse();

    // 以穩健線性回歸擬合主文字走廊 [xL(y), xR(y)]，抵抗單一帶只有短行（如開頭表頭／結尾 Total）或單帶手寫註記造成的邊界偏移
    var medW = median(chain.map(function (c) { return c.w; }));
    var fullChain = chain.filter(function (c) { return c.w >= medW * 0.78 && c.w <= medW * 1.22; });
    if (fullChain.length < 2) fullChain = chain;

    function fitLineY(pts) {
      if (pts.length === 1) return { a: pts[0][1], b: 0 };
      var my = 0, mx2 = 0;
      for (var k = 0; k < pts.length; k++) { my += pts[k][0]; mx2 += pts[k][1]; }
      my /= pts.length; mx2 /= pts.length;
      var sxx = 0, sxy = 0;
      for (k = 0; k < pts.length; k++) {
        var dy = pts[k][0] - my;
        sxx += dy * dy; sxy += dy * (pts[k][1] - mx2);
      }
      var slope = sxx > 1e-3 ? clamp(sxy / sxx, -0.35, 0.35) : 0;
      // 再取中位數截距防離群
      var ints = pts.map(function (p) { return p[1] - slope * p[0]; });
      return { a: median(ints), b: slope };
    }

    var lFit = fitLineY(fullChain.map(function (c) { return [0.5 * (c.ya + c.yb), c.xa]; }));
    var rFit = fitLineY(fullChain.map(function (c) { return [0.5 * (c.ya + c.yb), c.xb]; }));

    var xL = new Float64Array(h), xR = new Float64Array(h);
    var minX = w - 1, maxX = 0;
    for (var y3 = 0; y3 < h; y3++) {
      var estW = Math.max(24, (rFit.a + rFit.b * y3) - (lFit.a + lFit.b * y3));
      var padX = Math.round(estW * 0.10);
      var lx = clamp(Math.round(lFit.a + lFit.b * y3 - padX), 0, w - 2);
      var rx = clamp(Math.round(rFit.a + rFit.b * y3 + padX), lx + 16, w - 1);
      xL[y3] = lx; xR[y3] = rx;
      if (lx < minX) minX = lx;
      if (rx > maxX) maxX = rx;
    }

    return {
      found: true,
      xL: xL,
      xR: xR,
      lFit: lFit,
      rFit: rFit,
      medW: medW,
      box: [minX, 0, maxX, h - 1]
    };
  }

  // 自相關估計局部列距（pitch）
  function estimatePitch(prof, lo, hi) {
    var n = prof.length;
    if (n < hi * 2) hi = Math.max(lo + 1, (n >> 1) - 1);
    if (hi <= lo) return Math.max(8, lo);
    var mean = 0;
    for (var i = 0; i < n; i++) mean += prof[i];
    mean /= n;
    var z = new Float64Array(n);
    for (i = 0; i < n; i++) z[i] = prof[i] - mean;

    var ac = new Float64Array(hi + 1);
    var bestD = 0, bestV = -1e18;
    for (var d = lo; d <= hi; d++) {
      var s = 0;
      for (i = 0; i + d < n; i++) s += z[i] * z[i + d];
      s /= (n - d);
      ac[d] = s;
      if (s > bestV) { bestV = s; bestD = d; }
    }
    if (!(bestV > 0)) return 0;
    var half = Math.round(bestD * 0.5);
    if (half >= lo && ac[half] > bestV * 0.75) bestD = half;
    var third = Math.round(bestD / 3);
    if (third >= lo && ac[third] > bestV * 0.75) bestD = third;
    return bestD;
  }

  // 步驟 3：追蹤每一行的彎曲中心線 y_r(x) = a + b*(x-xc) + c*(x-xc)^2
  function traceCurvedRows(F, ribbon) {
    var w = F.w, h = F.h, he = F.hEdge, ink = F.ink;
    var K = 8; // 將紙帶寬度切成 8 個垂直分片
    var sliceProf = [];
    for (var k = 0; k < K; k++) sliceProf.push(new Float64Array(h));

    for (var y = 0; y < h; y++) {
      var lx = ribbon.xL[y], rx = ribbon.xR[y], rw = rx - lx;
      if (rw < 16) continue;
      var ro = y * w;
      for (k = 0; k < K; k++) {
        var xa = Math.round(lx + (rw * k) / K);
        var xb = Math.round(lx + (rw * (k + 1)) / K);
        var sum = 0;
        for (var x = xa; x < xb; x++) sum += he[ro + x];
        sliceProf[k][y] = sum / Math.max(1, xb - xa);
      }
    }

    // 分上、中、下三段估計局部斜率 dy/dx（避開上下 12px 照片裁切邊界）與局部列距 pitch
    var marginY = 12;
    var zones = [
      [marginY, Math.round(h * 0.42)],
      [Math.round(h * 0.25), Math.round(h * 0.75)],
      [Math.round(h * 0.58), h - marginY]
    ];
    var zoneSlopes = [], zonePitches = [], zoneEnergies = [];
    var loP = Math.max(10, Math.round(h / 76)), hiP = Math.max(loP + 6, Math.round(h / 12));

    for (var zi = 0; zi < 3; zi++) {
      var ya = zones[zi][0], yb = zones[zi][1], zh = Math.max(16, yb - ya);
      var zSum = 0;
      for (var yy0 = ya; yy0 < yb; yy0++) {
        for (k = 0; k < K; k++) zSum += sliceProf[k][yy0];
      }
      zoneEnergies.push(zSum);

      // 以相鄰分片 (k, k+1) 互相關估計局部斜率：相鄰分片間距僅 1/8 紙寬，最大位移僅 ±6px（< 0.4 列距），數學上完全消除跨列對角線混疊！
      var maxStepShift = Math.max(4, Math.round(ribbon.medW * 0.34 / K));
      var bestStep = 0, bestCorr = -1;
      for (var dsh = -maxStepShift; dsh <= maxStepShift; dsh += 0.5) {
        var corr = 0;
        for (k = 0; k < K - 1; k++) {
          for (var yy1 = ya; yy1 < yb; yy1++) {
            var syNext = yy1 + dsh;
            var syI = Math.floor(syNext), fy = syNext - syI;
            if (syI >= marginY && syI + 1 < h - marginY) {
              var vNext = sliceProf[k + 1][syI] * (1 - fy) + sliceProf[k + 1][syI + 1] * fy;
              corr += sliceProf[k][yy1] * vNext;
            }
          }
        }
        // 微幅偏好較小斜率以防空白區漂移
        corr *= (1.0 - 0.005 * Math.abs(dsh));
        if (corr > bestCorr) { bestCorr = corr; bestStep = dsh; }
      }
      var bestS = bestStep * K;
      var bestAligned = new Float64Array(zh);
      for (var yy = 0; yy < zh; yy++) {
        var v = 0;
        for (k = 0; k < K; k++) {
          var sy = Math.round(ya + yy + bestS * ((k + 0.5) / K - 0.5));
          if (sy >= marginY && sy < h - marginY) v += sliceProf[k][sy];
        }
        bestAligned[yy] = v;
      }
      zoneSlopes.push(bestS);
      zonePitches.push(estimatePitch(bestAligned, loP, hiP));
    }

    var maxZE = Math.max(zoneEnergies[0], zoneEnergies[1], zoneEnergies[2], 1);
    var validPitches = [];
    var validSlopes = [];
    for (zi = 0; zi < 3; zi++) {
      if (zoneEnergies[zi] >= maxZE * 0.28 && zonePitches[zi] > 0) {
        validPitches.push(zonePitches[zi]);
        validSlopes.push(zoneSlopes[zi]);
      }
    }
    var globalPitch = validPitches.length ? median(validPitches) : Math.round(h / 42);
    var medSlope = validSlopes.length ? median(validSlopes) : zoneSlopes[1];
    for (zi = 0; zi < 3; zi++) {
      if (zoneEnergies[zi] < maxZE * 0.28 || zonePitches[zi] <= 0 ||
          zonePitches[zi] < globalPitch * 0.68 || zonePitches[zi] > globalPitch * 1.45) {
        zonePitches[zi] = globalPitch;
      }
      if (zoneEnergies[zi] < maxZE * 0.28 || Math.abs(zoneSlopes[zi] - medSlope) > globalPitch * 0.85) {
        zoneSlopes[zi] = medSlope;
      }
    }

    function localSlopeShift(yv) {
      var t = yv / Math.max(1, h - 1);
      if (t <= 0.5) { var a = t * 2; return zoneSlopes[0] * (1 - a) + zoneSlopes[1] * a; }
      var b = (t - 0.5) * 2; return zoneSlopes[1] * (1 - b) + zoneSlopes[2] * b;
    }
    function localPitchAt(yv) {
      var t = yv / Math.max(1, h - 1);
      if (t <= 0.5) { var a = t * 2; return zonePitches[0] * (1 - a) + zonePitches[1] * a; }
      var b = (t - 0.5) * 2; return zonePitches[1] * (1 - b) + zonePitches[2] * b;
    }

    // 合成斜率補償後的全高文字列能量曲線 R(y)，同時兼顧全寬列與靠左短標題（Match / Subtota）
    var R = new Float64Array(h);
    for (y = 0; y < h; y++) {
      var sh2 = localSlopeShift(y), sumR = 0, sumLeft = 0;
      for (k = 0; k < K; k++) {
        var sy2 = Math.round(y + sh2 * ((k + 0.5) / K - 0.5));
        if (sy2 >= 0 && sy2 < h) {
          var sv = sliceProf[k][sy2];
          sumR += sv;
          if (k < 3) sumLeft += sv;
        }
      }
      R[y] = Math.max(sumR / K, 0.52 * (sumLeft / 3));
    }

    // 窄核平滑 R(y) 以保留相鄰列谷底
    var smR = new Float64Array(h);
    var kr = Math.max(1, Math.round(globalPitch * 0.16));
    for (y = 0; y < h; y++) {
      var ws = 0, wt = 0;
      for (var d2 = -kr; d2 <= kr; d2++) {
        var yy3 = y + d2;
        if (yy3 >= 0 && yy3 < h) {
          var wgt = kr + 1 - Math.abs(d2);
          ws += R[yy3] * wgt; wt += wgt;
        }
      }
      smR[y] = ws / wt;
    }

    var posVals = [];
    for (y = 0; y < h; y++) if (smR[y] > 1.5) posVals.push(smR[y]);
    var medPeak = posVals.length ? median(posVals) : 10;
    var minPeakThr = Math.max(2.2, medPeak * 0.16); // 足夠低以捕捉只有 5 個字的 "Match" 列

    // 找局部峰值並以最小列距抑制重複峰
    var rawPeaks = [];
    for (y = 1; y < h - 1; y++) {
      if (smR[y] >= minPeakThr && smR[y] >= smR[y - 1] && smR[y] >= smR[y + 1]) {
        if (smR[y] === smR[y - 1] && y > 1 && smR[y - 1] >= smR[y - 2]) continue;
        rawPeaks.push({ y: y, v: smR[y] });
      }
    }

    // 貪婪非極大值抑制（NMS）：距離 < 0.64 * localPitch 的雙峰保留較強者
    rawPeaks.sort(function (a, b) { return b.v - a.v; });
    var kept = [];
    for (var pi = 0; pi < rawPeaks.length; pi++) {
      var cand = rawPeaks[pi], pLoc = localPitchAt(cand.y);
      var clash = false;
      for (var ki = 0; ki < kept.length; ki++) {
        if (Math.abs(cand.y - kept[ki].y) < pLoc * 0.64) { clash = true; break; }
      }
      if (!clash) kept.push(cand);
    }
    kept.sort(function (a, b) { return a.y - b.y; });

    // 檢查是否有因局部反光變淡而低於門檻的漏列（間距 ≈ 2 * pitch 時，若中點確有局部小峰則補回；若為 Subtota 後的 1.6x 空白則不誤補）
    var filled = [];
    for (var ri2 = 0; ri2 < kept.length; ri2++) {
      filled.push(kept[ri2]);
      if (ri2 + 1 < kept.length) {
        var yA = kept[ri2].y, yB = kept[ri2 + 1].y, gap = yB - yA;
        var pMid = localPitchAt(0.5 * (yA + yB));
        if (gap > pMid * 1.78 && gap < pMid * 2.45) {
          var midLo = Math.round(yA + pMid * 0.72), midHi = Math.round(yB - pMid * 0.72);
          var bestMidY = -1, bestMidV = 0;
          for (var ym = midLo; ym <= midHi; ym++) {
            if (smR[ym] > bestMidV) { bestMidV = smR[ym]; bestMidY = ym; }
          }
          var valleyV = 0.5 * (smR[Math.round(yA + pMid * 0.48)] + smR[Math.round(yB - pMid * 0.48)]);
          if (bestMidY > 0 && bestMidV > Math.max(1.6, minPeakThr * 0.55) && bestMidV > valleyV * 1.45) {
            filled.push({ y: bestMidY, v: bestMidV });
          }
        }
      }
    }
    filled.sort(function (a, b) { return a.y - b.y; });

    // 對每一行在 K=8 個分片找垂直質心，擬合二次曲線 y_r(x) = a + b*u + c*u^2，其中 u = (x - xc)/rw ∈ [-0.5, 0.5]
    var rows = filled.map(function (pk, idx) {
      var yc = pk.y, pLoc = localPitchAt(yc), sh0 = localSlopeShift(yc);
      var rad = Math.max(3, Math.round(pLoc * 0.40));
      var us = [], ys = [], ws2 = [];
      for (k = 0; k < K; k++) {
        var u = (k + 0.5) / K - 0.5;
        var yEst = yc + sh0 * u;
        var y0 = Math.max(0, Math.round(yEst - rad)), y1 = Math.min(h - 1, Math.round(yEst + rad));
        var sw = 0, syw = 0;
        for (var yy4 = y0; yy4 <= y1; yy4++) {
          var wgt = sliceProf[k][yy4];
          sw += wgt; syw += yy4 * wgt;
        }
        if (sw > minPeakThr * 0.45) {
          us.push(u);
          ys.push(syw / sw - yc);
          ws2.push(sw);
        }
      }
      var da = 0, b = sh0, c = 0;
      if (us.length >= 4) {
        // 帶正則化的加權最小平方二次擬合（防單側雜訊過度彎曲）
        var s00 = 0, s01 = 0, s02 = 0, s11 = 0.02, s12 = 0, s22 = 0.15;
        var t0 = 0, t1 = sh0 * 0.02, t2 = 0;
        for (var q = 0; q < us.length; q++) {
          var wq = ws2[q] / (medPeak + 1), uq = us[q], uq2 = uq * uq, yq = ys[q];
          s00 += wq; s01 += wq * uq; s02 += wq * uq2;
          s11 += wq * uq2; s12 += wq * uq * uq2; s22 += wq * uq2 * uq2;
          t0 += wq * yq; t1 += wq * uq * yq; t2 += wq * uq2 * yq;
        }
        // 解 3x3 對稱方程組
        var M = [
          [s00, s01, s02, t0],
          [s01, s11, s12, t1],
          [s02, s12, s22, t2]
        ];
        for (var colI = 0; colI < 3; colI++) {
          var piv = colI;
          for (var rI = colI + 1; rI < 3; rI++) if (Math.abs(M[rI][colI]) > Math.abs(M[piv][colI])) piv = rI;
          if (Math.abs(M[piv][colI]) < 1e-9) break;
          var tmp = M[colI]; M[colI] = M[piv]; M[piv] = tmp;
          for (var r2 = 0; r2 < 3; r2++) {
            if (r2 === colI) continue;
            var f = M[r2][colI] / M[colI][colI];
            for (var cI = colI; cI < 4; cI++) M[r2][cI] -= f * M[colI][cI];
          }
        }
        if (Math.abs(M[0][0]) > 1e-9 && Math.abs(M[1][1]) > 1e-9 && Math.abs(M[2][2]) > 1e-9) {
          da = clamp(M[0][3] / M[0][0], -pLoc * 0.28, pLoc * 0.28);
          // 單行斜率不可偏離局部背景斜率 sh0 超過 ±0.28*pLoc（防止 Subtota 右半空白區誤吸下一列的 X/Y 座標而斜跨兩列！）
          b = clamp(M[1][3] / M[1][1], sh0 - pLoc * 0.28, sh0 + pLoc * 0.28);
          c = clamp(M[2][3] / M[2][2], -pLoc * 0.85, pLoc * 0.85);
        }
      } else if (us.length >= 2) {
        var su = 0, sy3 = 0, sw3 = 0;
        for (var q2 = 0; q2 < us.length; q2++) { su += us[q2] * ws2[q2]; sy3 += ys[q2] * ws2[q2]; sw3 += ws2[q2]; }
        da = clamp(sy3 / sw3 - sh0 * (su / sw3), -pLoc * 0.25, pLoc * 0.25);
      }
      return {
        rowIdx: idx,
        yCenter: yc + da,
        pitch: pLoc,
        b: b,
        c: c,
        nSlices: us.length,
        strength: pk.v
      };
    });

    // 以視窗 9 中位數強制平滑整張紙帶的列斜率 b 與曲率 c（物理紙張彎曲必連續，杜絕單列跳動）
    var bSm = rows.map(function (r, i) {
      var vals = [];
      for (var j = Math.max(0, i - 4); j <= Math.min(rows.length - 1, i + 4); j++) {
        if (rows[j].nSlices >= 6) vals.push(rows[j].b);
      }
      return vals.length ? median(vals) : r.b;
    });
    var cSm = rows.map(function (r, i) {
      var vals = [];
      for (var j = Math.max(0, i - 4); j <= Math.min(rows.length - 1, i + 4); j++) {
        if (rows[j].nSlices >= 6) vals.push(rows[j].c);
      }
      return vals.length ? median(vals) : r.c;
    });
    for (var ri3 = 0; ri3 < rows.length; ri3++) {
      rows[ri3].b = bSm[ri3];
      rows[ri3].c = cSm[ri3];
    }
    return { rows: rows, globalPitch: globalPitch };
  }

  // 雙線性取樣單點
  function sampleBilinear(u8, w, h, px, py) {
    if (px < 0) px = 0; else if (px > w - 1.001) px = w - 1.001;
    if (py < 0) py = 0; else if (py > h - 1.001) py = h - 1.001;
    var x0 = px | 0, y0 = py | 0;
    var fx = px - x0, fy = py - y0;
    var r0 = y0 * w + x0, r1 = r0 + w;
    return (u8[r0] * (1 - fx) + u8[r0 + 1] * fx) * (1 - fy) + (u8[r1] * (1 - fx) + u8[r1 + 1] * fx) * fy;
  }

  // 將單行沿彎曲中心線展開為 H_st × W_st 灰階條
  function unwarpRowStrip(srcU8, srcW, srcH, coordScale, row, xLeft, xRight, W_st, H_st) {
    var out = new Uint8Array(W_st * H_st);
    var lx = xLeft, rx = xRight, rw = rx - lx;
    var vSpan = row.pitch * 1.38;
    for (var v = 0; v < H_st; v++) {
      var dv = ((v + 0.5) / H_st - 0.5) * vSpan;
      var ro = v * W_st;
      for (var u = 0; u < W_st; u++) {
        var frac = (u + 0.5) / W_st;
        var uRel = frac - 0.5;
        var wx = lx + frac * rw;
        var wy = row.yCenter + row.b * uRel + row.c * uRel * uRel + dv;
        out[ro + u] = (sampleBilinear(srcU8, srcW, srcH, wx / coordScale, wy / coordScale) + 0.5) | 0;
      }
    }
    return out;
  }

  // 步驟 1B：無 OCR 判斷 0°（正立）vs 180°（倒置）
  function trimSpanOutliers(col, u0, u1, maxInternalGap) {
    if (u0 < 0 || u1 <= u0) return [u0, u1];
    // 尋找主印刷區（最長的高密度區段），剃除左右超過 maxInternalGap 空白的孤立手寫字（如右側手寫「正」「関5,試」）
    var runs = [], rs = -1, last = -1;
    for (var x = u0; x <= u1; x++) {
      if (col[x] > 35) {
        if (rs < 0) rs = x;
        else if (x - last > maxInternalGap) { runs.push([rs, last]); rs = x; }
        last = x;
      }
    }
    if (rs >= 0) runs.push([rs, last]);
    if (runs.length <= 1) return [u0, u1];
    var best = runs[0];
    for (var i = 1; i < runs.length; i++) {
      if ((runs[i][1] - runs[i][0]) > (best[1] - best[0])) best = runs[i];
    }
    return best;
  }

  function isUpsideDown(highG, workScale, F, ribbon, traced) {
    var rows = traced.rows;
    if (rows.length < 3) return { upsideDown: false, score: 0 };
    var W0 = 320, H0 = 28;
    var shortLeft = 0, shortRight = 0;
    var leftInnerInk = 0, rightInnerInk = 0, fullCnt = 0;
    var topDots = 0, botDots = 0;

    // 第一階段：在走廊內量測每一列的主印刷區左右世界座標（自動剔除頁邊孤立手寫字）
    var spans = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var yc = clamp(Math.round(r.yCenter), 0, F.h - 1);
      var lx = ribbon.xL[yc], rx = ribbon.xR[yc];
      var st = unwarpRowStrip(F.ink, F.w, F.h, 1.0, r, lx, rx, W0, 24);
      var col = new Float64Array(W0);
      for (var y = 4; y < 20; y++) {
        var ro = y * W0;
        for (var x = 0; x < W0; x++) if (st[ro + x] > 28) col[x] += st[ro + x];
      }
      var u0 = -1, u1 = -1;
      for (x = 0; x < W0; x++) if (col[x] > 42) { u0 = x; break; }
      for (x = W0 - 1; x >= 0; x--) if (col[x] > 42) { u1 = x; break; }
      if (u0 >= 0 && u1 > u0 + 8) {
        // 單行內字欄最大間隔約 3.2 字元（≈ 10% 行寬）；若出現 > 12% 走廊寬的全白斷層，保留最長主印刷段
        var tr = trimSpanOutliers(col, u0, u1, Math.max(12, Math.round(W0 * 0.115)));
        var wx0 = lx + (tr[0] / W0) * (rx - lx);
        var wx1 = lx + ((tr[1] + 1) / W0) * (rx - lx);
        if (wx1 - wx0 > 12) spans.push({ row: r, wx0: wx0, wx1: wx1, w: wx1 - wx0 });
      }
    }
    if (spans.length < 3) return { upsideDown: false, score: 0 };

    var sortedW = spans.map(function (s) { return s.w; }).sort(function (a, b) { return a - b; });
    var refW = sortedW[Math.floor(sortedW.length * 0.72)];
    var fullSpans = spans.filter(function (s) { return s.w >= refW * 0.82 && s.w <= refW * 1.16; });
    if (fullSpans.length < 2) fullSpans = spans;
    var blockL = median(fullSpans.map(function (s) { return s.wx0; }));
    var blockR = median(fullSpans.map(function (s) { return s.wx1; }));
    var blockW = Math.max(24, blockR - blockL);

    for (i = 0; i < spans.length; i++) {
      var sp = spans[i];
      var relL = (sp.wx0 - blockL) / blockW;
      var relR = (sp.wx1 - blockL) / blockW;
      var relW = sp.w / blockW;

      // 票源 1：短行（Subtota / Match / Qualification / Total）：0° 時左起對齊文字塊左緣；180° 時右起對齊文字塊右緣
      if (relW >= 0.08 && relW <= 0.58) {
        if (relL >= -0.15 && relL <= 0.15 && relR < 0.65) shortLeft++;
        else if (relR >= 0.85 && relR <= 1.15 && relL > 0.35) shortRight++;
      }

      if (relW >= 0.80 && relW <= 1.16) {
        fullCnt++;
        // 直接從高解析度灰階圖緊貼 [sp.wx0, sp.wx1] 取樣 320×28（約 9px/字元，不受寬紙帶壓縮影響）
        var hSt = unwarpRowStrip(highG.g, highG.w, highG.h, workScale, sp.row, sp.wx0, sp.wx1, W0, H0);
        var rBg = percentile(hSt, 4, 0.82);
        var ikSt = new Uint8Array(W0 * H0);
        var ikCol = new Float64Array(W0);
        for (var yy = 0; yy < H0; yy++) {
          var rOff = yy * W0;
          for (var xx0 = 0; xx0 < W0; xx0++) {
            var nv = rBg > 30 ? clamp(Math.round((hSt[rOff + xx0] / rBg) * 240), 0, 255) : hSt[rOff + xx0];
            var kv = nv < 205 ? (205 - nv) : 0;
            ikSt[rOff + xx0] = kv;
            if (yy >= 5 && yy < H0 - 5) ikCol[xx0] += kv;
          }
        }

        // 票源 2（手槍與步槍通用）：左端發序 n 僅 1~2 位數，其後 [0.06..0.115] 必為「n 與 arrow 間空白」；
        // 右端 Y 必有兩位小數（0.07 ~ -12.77，共 4~6 字元），故右端往內 [0.885..0.94] 必落在 Y 數字筆畫上！
        var lIn = 0, rIn = 0;
        var a0 = Math.round(W0 * 0.060), a1 = Math.round(W0 * 0.115);
        var b0 = Math.round(W0 * 0.885), b1 = Math.round(W0 * 0.940);
        for (var xx = a0; xx < a1; xx++) lIn += ikCol[xx];
        for (xx = b0; xx < b1; xx++) rIn += ikCol[xx];
        leftInnerInk += lIn;
        rightInnerInk += rIn;

        // 票源 3：高解析基線小數點 '.'（步槍／手槍每行皆有 3~4 顆小數點）：0° 在下半部 (y=16..23)，180° 在上半部 (y=4..11)
        for (var xc = 16; xc < W0 - 12; xc++) {
          var topInk = 0, midInk = 0, botInk = 0;
          for (var yt = 5; yt <= 11; yt++) topInk += ikSt[yt * W0 + xc];
          for (var ym = 12; ym <= 15; ym++) midInk += ikSt[ym * W0 + xc];
          for (var yb = 16; yb <= 22; yb++) botInk += ikSt[yb * W0 + xc];
          var sideB = ikSt[19 * W0 + Math.max(0, xc - 5)] + ikSt[19 * W0 + Math.min(W0 - 1, xc + 5)];
          var sideT = ikSt[8 * W0 + Math.max(0, xc - 5)] + ikSt[8 * W0 + Math.min(W0 - 1, xc + 5)];
          if (botInk > 160 && topInk < 22 && midInk < 45 && sideB < botInk * 0.35) botDots++;
          if (topInk > 160 && botInk < 22 && midInk < 45 && sideT < topInk * 0.35) topDots++;
        }
      }
    }

    var vote1 = (shortLeft + shortRight > 0)
      ? ((shortLeft - shortRight) / (shortLeft + shortRight + 1)) * 4.2
      : 0;
    var vote2 = (fullCnt > 0 && (leftInnerInk + rightInnerInk) > 0)
      ? ((rightInnerInk - leftInnerInk) / (leftInnerInk + rightInnerInk)) * 3.2
      : 0;
    var vote3 = (botDots + topDots >= 5)
      ? ((botDots - topDots) / (botDots + topDots)) * 5.5
      : 0;
    var uprightScore = vote1 + vote2 + vote3;
    return {
      upsideDown: uprightScore < -0.35,
      uprightScore: Math.round(uprightScore * 100) / 100,
      votes: { shortLine: Math.round(vote1 * 100) / 100, colAsym: Math.round(vote2 * 100) / 100, baselineDot: Math.round(vote3 * 100) / 100 }
    };
  }

  // 步驟 4：精準擬合文字區塊左右邊界（消除遠近透視梯形縮放）、展開 32×384 單行、分類列型態並切出 6 個欄位
  function rectifyAndSegmentRows(highG, workScale, F, ribbon, traced) {
    var rows = traced.rows;
    if (!rows.length) return { rows: [], textMargins: null };

    var W_probe = 320, H_probe = 24;
    var paperThrProbe = F.p85 * 0.60;
    var probeSpans = rows.map(function (r) {
      var yc = clamp(Math.round(r.yCenter), 0, F.h - 1);
      var lx = ribbon.xL[yc], rx = ribbon.xR[yc];
      var st = unwarpRowStrip(F.hEdge, F.w, F.h, 1.0, r, lx, rx, W_probe, H_probe);
      var bgSt = unwarpRowStrip(F.bg, F.w, F.h, 1.0, r, lx, rx, W_probe, H_probe);
      var col = new Float64Array(W_probe);
      for (var x = 4; x < W_probe - 4; x++) {
        // 排除紙張邊緣外側的深色桌面（避免木桌邊界拉寬 medShotW）
        var bMid = bgSt[12 * W_probe + x], bL2 = bgSt[12 * W_probe + x - 4], bR2 = bgSt[12 * W_probe + x + 4];
        if (bMid < paperThrProbe || bL2 < paperThrProbe || bR2 < paperThrProbe) continue;
        for (var y = 6; y < H_probe - 6; y++) col[x] += st[y * W_probe + x];
      }
      // 3 點平滑防孤立雜點
      var sm = new Float64Array(W_probe), mx = 0;
      for (x = 1; x < W_probe - 1; x++) {
        sm[x] = (col[x - 1] + col[x] * 2 + col[x + 1]) * 0.25;
        if (sm[x] > mx) mx = sm[x];
      }
      var thr = Math.max(35, mx * 0.08);
      var u0 = -1, u1 = -1;
      for (x = 0; x < W_probe; x++) if (sm[x] >= thr) { u0 = x; break; }
      for (x = W_probe - 1; x >= 0; x--) if (sm[x] >= thr) { u1 = x; break; }
      var wx0 = u0 >= 0 ? lx + (u0 / W_probe) * (rx - lx) : -1;
      var wx1 = u1 >= 0 ? lx + ((u1 + 1) / W_probe) * (rx - lx) : -1;
      return { u0: u0, u1: u1, wx0: wx0, wx1: wx1, spanW: wx1 - wx0, mx: mx };
    });

    var validWidths = probeSpans.filter(function (p) { return p.spanW > ribbon.medW * 0.45; }).map(function (p) { return p.spanW; });
    if (!validWidths.length) return { rows: [], textMargins: null };
    validWidths.sort(function (a, b) { return a - b; });
    var refSpanW = validWidths[Math.floor(validWidths.length * 0.75)];

    // 用所有完整寬度射擊列（spanW ∈ [0.80, 1.14] * refSpanW）直接擬合左右邊界 lLine(y), rLine(y)
    var fullPtsL = [], fullPtsR = [], fullPtsW = [], leftHdrPts = [];
    for (var i = 0; i < rows.length; i++) {
      var ps = probeSpans[i];
      if (ps.spanW >= refSpanW * 0.80 && ps.spanW <= refSpanW * 1.14) {
        fullPtsL.push([rows[i].yCenter, ps.wx0]);
        fullPtsR.push([rows[i].yCenter, ps.wx1]);
        fullPtsW.push([rows[i].yCenter, ps.spanW]);
      } else if (ps.spanW >= refSpanW * 0.10 && ps.spanW <= refSpanW * 0.62 && ps.wx0 >= 0) {
        leftHdrPts.push([rows[i].yCenter, ps.wx0]);
      }
    }
    if (!fullPtsR.length) return { rows: [], textMargins: null };

    function fitRobustLinear(pts) {
      if (pts.length === 1) return { a: pts[0][1], b: 0 };
      var slopes = [];
      var step = Math.max(1, Math.floor(pts.length / 24));
      for (var a = 0; a < pts.length; a += step) {
        for (var b = a + 1; b < pts.length; b += step) {
          var dy = pts[b][0] - pts[a][0];
          if (Math.abs(dy) > F.h * 0.08) {
            slopes.push((pts[b][1] - pts[a][1]) / dy);
          }
        }
      }
      var sl = slopes.length ? clamp(median(slopes), -0.35, 0.35) : 0;
      var ints = pts.map(function (p) { return p[1] - sl * p[0]; });
      return { a: median(ints), b: sl };
    }

    var rLine = fitRobustLinear(fullPtsR);
    var medShotW = median(fullPtsW.map(function (p) { return p[1]; }));
    var medPitch = traced.globalPitch || 16;

    // 物理等比例定律：單行水平字寬與局部垂直列距成正比（消除因 1 位數 vs 2 位數發序造成的左界假斜率漂移！）
    var W_st = 384, H_st = 32;
    var outRows = [];

    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      var estR = rLine.a + rLine.b * r.yCenter;
      var pitchScale = clamp(r.pitch / medPitch, 0.78, 1.25);
      var estShotW = Math.max(24, medShotW * pitchScale);
      // 正規化座標系：uNorm=0 對應 Subtota/Match 左緣（estR - 1.065*estShotW），uNorm=1 對應射擊列 Y 右緣（estR）
      // 兩側各多留 0.045 * estShotW 安全邊距（xStripL .. xStripR 共寬 1.155 * estShotW）
      var xCol0 = estR - 1.065 * estShotW;
      var xStripL = xCol0 - 0.045 * estShotW;
      var xStripR = estR + 0.050 * estShotW;

      var grayStrip = unwarpRowStrip(highG.g, highG.w, highG.h, workScale, r, xStripL, xStripR, W_st, H_st);

      // 單行條內局部對比正規化與墨跡提取（先檢查列向紙底亮度，排除條左／條右混入的深色桌面背景！）
      var rowBg = percentile(grayStrip, 3, 0.82);
      var colBg = new Float64Array(W_st);
      for (var xc0 = 0; xc0 < W_st; xc0++) {
        var cs0 = 0;
        for (var yc0 = 2; yc0 < H_st - 2; yc0 += 2) cs0 += grayStrip[yc0 * W_st + xc0];
        colBg[xc0] = cs0 / ((H_st - 4) >> 1);
      }
      var onPaper = new Uint8Array(W_st);
      for (xc0 = 0; xc0 < W_st; xc0++) {
        var xl = colBg[Math.max(0, xc0 - 6)], xr = colBg[Math.min(W_st - 1, xc0 + 6)];
        if (colBg[xc0] >= rowBg * 0.52 && xl >= rowBg * 0.52 && xr >= rowBg * 0.52) onPaper[xc0] = 1;
      }

      var inkCol = new Float64Array(W_st);
      var edgeCol = new Float64Array(W_st);
      var normStrip = new Uint8Array(W_st * H_st);
      for (var y2 = 0; y2 < H_st; y2++) {
        var ro2 = y2 * W_st;
        var wyInk = (y2 >= 6 && y2 <= H_st - 7) ? 1.0 : 0.15;
        var inCore = (y2 >= 9 && y2 <= H_st - 10);
        for (var x2 = 0; x2 < W_st; x2++) {
          var gv = grayStrip[ro2 + x2];
          var nv = rowBg > 30 ? clamp(Math.round((gv / rowBg) * 240), 0, 255) : gv;
          normStrip[ro2 + x2] = nv;
          if (!onPaper[x2]) continue;
          var ik = Math.max(0, 215 - nv);
          if (ik > 18) inkCol[x2] += ik * wyInk;
          if (inCore && x2 > 0 && x2 < W_st - 1 && onPaper[x2 - 1]) {
            var dx = Math.abs(nv - normStrip[ro2 + x2 - 1]);
            if (ik > 20 && dx > 16) edgeCol[x2] += Math.min(120, dx);
          }
        }
      }

      // 換算至正規化行寬座標 u ∈ [0, 1]（對應 xCol0 .. estR）：
      // xStripL = xCol0 - 0.045*W, xStripR = estR + 0.050*W => 總寬 1.160*estShotW
      // xCol0 位於 xpx0 ≈ 0.039 * W_st (px 15)，estR 位於 xpx1 ≈ 0.957 * W_st (px 367)
      var pxCol0 = Math.round(W_st * (0.045 / 1.160));
      var pxCol1 = Math.round(W_st * (1.110 / 1.160));
      var colSpanPx = pxCol1 - pxCol0;

      function zoneEnergy(uA, uB) {
        var xa = clamp(Math.round(pxCol0 + uA * colSpanPx), 0, W_st - 1);
        var xb = clamp(Math.round(pxCol0 + uB * colSpanPx), xa + 1, W_st);
        var s = 0;
        for (var xx = xa; xx < xb; xx++) s += edgeCol[xx];
        return s / (xb - xa);
      }

      var zHdrL = zoneEnergy(-0.02, 0.18);
      var zMidL = zoneEnergy(0.22, 0.48);
      var zTime = zoneEnergy(0.38, 0.62);
      var zCoordX = zoneEnergy(0.62, 0.82);
      var zCoordY = zoneEnergy(0.82, 1.02);
      var maxZ = Math.max(zHdrL, zMidL, zTime, zCoordX, zCoordY);

      // 找有效墨跡的最左與最右像素
      var firstPx = -1, lastPx = -1;
      var actThr = Math.max(28, maxZ * 0.16);
      for (x2 = 2; x2 < W_st - 2; x2++) {
        if ((edgeCol[x2 - 1] + edgeCol[x2] * 2 + edgeCol[x2 + 1]) * 0.25 >= actThr) { firstPx = x2; break; }
      }
      for (x2 = W_st - 3; x2 >= 2; x2--) {
        if ((edgeCol[x2 - 1] + edgeCol[x2] * 2 + edgeCol[x2 + 1]) * 0.25 >= actThr) { lastPx = x2; break; }
      }

      var uFirst = firstPx >= 0 ? (firstPx - pxCol0) / colSpanPx : 9;
      var uLast = lastPx >= 0 ? (lastPx - pxCol0) / colSpanPx : -9;
      var uSpan = uLast - uFirst;
      var edgeClipped = (r.yCenter < r.pitch * 0.68) || (r.yCenter > F.h - 1 - r.pitch * 0.68);

      // 初判列種類（以相對跨度 uSpan 區分 5 字 Match 與 13 字 Subtota/Qualification）
      var kind = 'noise';
      if (maxZ >= 16 && lastPx > firstPx + 6) {
        if (uLast >= 0.85 && zTime > maxZ * 0.20 && zCoordX > maxZ * 0.16 && zCoordY > maxZ * 0.16 && uFirst <= 0.24) {
          kind = 'shot';
        } else if (uFirst <= 0.15 && uSpan >= 0.08 && uSpan <= 0.27 && zHdrL > 18 && zCoordX < maxZ * 0.12 && zCoordY < maxZ * 0.12) {
          kind = 'match_cand';
        } else if (uFirst <= 0.15 && uSpan > 0.27 && uLast <= 0.66 && zCoordY < maxZ * 0.12) {
          kind = 'left_short'; // Qualification / Subtota / Total / Target / Date / Air Pistol
        } else if (uFirst <= 0.16 && uLast > 0.66) {
          kind = 'wide_text'; // 選手姓名列或邊緣殘缺列
        }
      }

      // 產生 96 維 L2 正規化視覺指紋（供跨照無 OCR 視覺相關性對齊）
      var sig = new Float32Array(96);
      var sigNorm = 0;
      var sigX0 = clamp(Math.round(pxCol0 + 0.14 * colSpanPx), 0, W_st - 25);
      var sigX1 = clamp(Math.round(pxCol0 + 1.01 * colSpanPx), sigX0 + 24, W_st);
      var sigW = sigX1 - sigX0;
      for (var by = 0; by < 4; by++) {
        var syA = 5 + by * 5, syB = syA + 5;
        for (var bx = 0; bx < 24; bx++) {
          var sxA = sigX0 + Math.floor((bx * sigW) / 24);
          var sxB = sigX0 + Math.floor(((bx + 1) * sigW) / 24);
          var cellSum = 0, cellCnt = 0;
          for (var yy = syA; yy < syB; yy++) {
            var rOff = yy * W_st;
            for (var xx = sxA; xx < Math.max(sxA + 1, sxB); xx++) {
              cellSum += 240 - normStrip[rOff + xx];
              cellCnt++;
            }
          }
          var val = cellSum / Math.max(1, cellCnt);
          sig[by * 24 + bx] = val;
        }
      }
      var sigMean = 0;
      for (var si = 0; si < 96; si++) sigMean += sig[si];
      sigMean /= 96;
      for (si = 0; si < 96; si++) { sig[si] -= sigMean; sigNorm += sig[si] * sig[si]; }
      sigNorm = Math.sqrt(sigNorm) + 1e-6;
      for (si = 0; si < 96; si++) sig[si] = Math.round((sig[si] / sigNorm) * 1000) / 1000;

      outRows.push({
        rowIdx: i,
        yCenter: r.yCenter,
        pitch: r.pitch,
        curveB: r.b,
        curveC: r.c,
        xStripL: xStripL,
        xStripR: xStripR,
        pxCol0: pxCol0,
        pxCol1: pxCol1,
        uFirst: Math.round(uFirst * 1000) / 1000,
        uLast: Math.round(uLast * 1000) / 1000,
        zones: { hdrL: Math.round(zHdrL), midL: Math.round(zMidL), time: Math.round(zTime), x: Math.round(zCoordX), y: Math.round(zCoordY) },
        rawKind: kind,
        kind: kind,
        edgeClipped: edgeClipped,
        inkCol: inkCol,
        edgeCol: edgeCol,
        normStrip: normStrip,
        sig: sig
      });
    }

      // 連續紙捲跨單隔離：若同一張照片拍到上一段尾巴（幾發射擊＋Total／大空白）與下一段開頭（Target / 日期 / 項目 / Qualification 表頭群＋射擊列），
      // 依「大空白斷層（>= 3.2 * pitch）＋連續 >= 2 列短表頭」切開不同單號區段，只保留該照片內射擊列最多的主目標區段！
    var sessions = [];
    var curStart = 0;
    for (i = 1; i < outRows.length; i++) {
      var gapP = (outRows[i].yCenter - outRows[i - 1].yCenter) / Math.max(8, outRows[i - 1].pitch);
      var prevHadShot = false;
      for (var psI = curStart; psI < i; psI++) {
        if (outRows[psI].rawKind === 'shot') { prevHadShot = true; break; }
      }
      if (prevHadShot && gapP >= 3.2 && (outRows[i].rawKind === 'left_short' || outRows[i].rawKind === 'match_cand' || outRows[i].rawKind === 'noise')) {
        // 檢查斷層下方是否為連續 >= 2 列非射擊短表頭（如 Target 58/2 + 日期 + Air Rifle + Qualification，或照片底端下一單 Target 表頭）
        var hdrRun = 0;
        for (var hsI = i; hsI < Math.min(outRows.length, i + 5); hsI++) {
          if (hsI > i && (outRows[hsI].yCenter - outRows[hsI - 1].yCenter) > outRows[hsI - 1].pitch * 3.0) break;
          if (outRows[hsI].rawKind === 'left_short' || outRows[hsI].rawKind === 'match_cand' || (outRows[hsI].rawKind === 'noise' && outRows[hsI].uLast <= 0.50 && outRows[hsI].uFirst <= 0.16)) {
            hdrRun++;
          } else if (outRows[hsI].rawKind === 'shot') {
            break;
          }
        }
        if (hdrRun >= 2 || gapP >= 8.5) {
          sessions.push([curStart, i - 1]);
          curStart = i;
        }
      }
    }
    sessions.push([curStart, outRows.length - 1]);
    if (sessions.length > 1) {
      var bestSess = sessions[0], bestShotCnt = -1;
      for (var ssi = 0; ssi < sessions.length; ssi++) {
        var scnt = 0;
        for (var rri = sessions[ssi][0]; rri <= sessions[ssi][1]; rri++) {
          if (outRows[rri].rawKind === 'shot') scnt++;
        }
        if (scnt > bestShotCnt) { bestShotCnt = scnt; bestSess = sessions[ssi]; }
      }
      for (i = 0; i < outRows.length; i++) {
        if (i < bestSess[0] || i > bestSess[1]) {
          outRows[i].rawKind = 'other_session';
          outRows[i].kind = 'noise';
        }
      }
    }

    // 結合主目標區段上下文精修列種類（區分 Header / Qualification / Sighter Shot / Match / Subtotal / Total）
    var firstShotIdx = -1, lastShotIdx = -1;
    for (i = 0; i < outRows.length; i++) {
      if (outRows[i].rawKind === 'shot') {
        if (firstShotIdx < 0) firstShotIdx = i;
        lastShotIdx = i;
      }
    }

    // 區分 7 字標籤 "Subtota"（u ∈ [0.145, 0.205] 有字母 "ta" 筆畫）與 5 字標籤 "Total"/"TOTAL"（該區段為空白）
    function isSubtotalLabel(ro) {
      var p0s = ro.pxCol0, sps = ro.pxCol1 - p0s;
      var xa1 = clamp(Math.round(p0s + 0.04 * sps), 0, W_st - 2);
      var xb1 = clamp(Math.round(p0s + 0.13 * sps), xa1 + 1, W_st - 1);
      var xa2 = clamp(Math.round(p0s + 0.15 * sps), 0, W_st - 2);
      var xb2 = clamp(Math.round(p0s + 0.21 * sps), xa2 + 1, W_st - 1);
      var eHead = 0, eTail = 0;
      for (var xk = xa1; xk < xb1; xk++) eHead += ro.inkCol[xk];
      for (xk = xa2; xk < xb2; xk++) eTail += ro.inkCol[xk];
      eHead /= Math.max(1, xb1 - xa1);
      eTail /= Math.max(1, xb2 - xa2);
      return eHead > 18 && eTail >= eHead * 0.25;
    }

    // 找 Match 列：位於射擊列之間（或緊接第一發正式賽前）的 match_cand（5 字寬 "Match"）
    var matchRowIdx = -1;
    for (i = 0; i < outRows.length; i++) {
      if (outRows[i].rawKind === 'match_cand') {
        var hasShotBelow = false;
        for (var j = i + 1; j < Math.min(outRows.length, i + 4); j++) {
          if (outRows[j].rawKind === 'shot') { hasShotBelow = true; break; }
        }
        if (hasShotBelow && i >= Math.max(0, firstShotIdx - 1)) {
          matchRowIdx = i;
          break;
        }
      }
    }

    for (i = 0; i < outRows.length; i++) {
      var rowObj = outRows[i];
      if (rowObj.rawKind === 'other_session') { rowObj.kind = 'noise'; continue; }
      if (firstShotIdx >= 0 && i < firstShotIdx) {
        if (i === firstShotIdx - 1 && (rowObj.rawKind === 'left_short' || rowObj.rawKind === 'match_cand')) {
          if (i === matchRowIdx) {
            rowObj.kind = 'match';
          } else {
            var nextSub10 = (firstShotIdx <= 1) && (firstShotIdx + 10 < outRows.length) &&
              (outRows[firstShotIdx + 10].rawKind === 'left_short') && isSubtotalLabel(rowObj);
            rowObj.kind = nextSub10 ? 'subtotal' : 'qual';
          }
        } else {
          rowObj.kind = 'header';
        }
        continue;
      }
      if (i === matchRowIdx) { rowObj.kind = 'match'; continue; }
      if (rowObj.rawKind === 'shot') { rowObj.kind = 'shot'; continue; }
      if (lastShotIdx >= 0 && i > lastShotIdx) {
        // Subtota 必緊貼最後一發射擊下方（<= 2.2 * pitch）且具備 7 字 "Subtota" 標籤特徵；
        // 純試射單結尾隔 4~5 列空白印出的 "Total 0.0-0*" / "TOTAL 0.0-0*" 必歸為 total，絕不誤判為 subtotal！
        var distAfter = i - lastShotIdx;
        var dyAfter = (rowObj.yCenter - outRows[lastShotIdx].yCenter) / Math.max(8, outRows[lastShotIdx].pitch);
        if (rowObj.rawKind === 'left_short' && distAfter === 1 && dyAfter <= 2.25 && isSubtotalLabel(rowObj)) {
          rowObj.kind = 'subtotal';
        } else if (rowObj.rawKind === 'left_short' && distAfter <= 3 && dyAfter <= 7.5) {
          rowObj.kind = 'total';
        } else {
          rowObj.kind = 'noise';
        }
        continue;
      }
      // 位於射擊列區段中間的短行：在 Match 之後（或無 Match 且為 Subtota 標籤）即為 Subtota
      if (rowObj.rawKind === 'left_short' || rowObj.rawKind === 'match_cand') {
        if (matchRowIdx >= 0 && i < matchRowIdx) rowObj.kind = 'header';
        else if (rowObj.rawKind === 'left_short' && isSubtotalLabel(rowObj)) rowObj.kind = 'subtotal';
        else rowObj.kind = 'header';
      } else if (rowObj.rawKind === 'wide_text' && !rowObj.edgeClipped && rowObj.uLast >= 0.80 && rowObj.zones.time > 18) {
        rowObj.kind = 'shot';
      } else {
        rowObj.kind = 'noise';
      }
    }

    // 步驟 5：對每一列 shot 動態鎖定 5 個欄間空白谷底（區分試射列 P 右移 1 格 vs 正式賽列，確保負號格 100% 完整保留）
    var sighterShots = [], matchShots = [];
    var hasSub = outRows.some(function (x) { return x.kind === 'subtotal'; });
    for (i = 0; i < outRows.length; i++) {
      if (outRows[i].kind !== 'shot') continue;
      if (matchRowIdx >= 0) {
        if (i < matchRowIdx) { outRows[i].secHint = 'Q'; sighterShots.push(outRows[i]); }
        else { outRows[i].secHint = 'M'; matchShots.push(outRows[i]); }
      } else {
        // 若無 Match 標題，但有 Subtota 標題，則整張必屬於正式賽 M
        outRows[i].secHint = hasSub ? 'M' : 'U';
        matchShots.push(outRows[i]);
      }
    }

    function segmentGroupValleys(shotList) {
      if (!shotList.length) return;
      var p0 = shotList[0].pxCol0, span = shotList[0].pxCol1 - p0;

      for (var k = 0; k < shotList.length; k++) {
        // 以滑動視窗（前後各 6 列射擊列）統計局部欄投影，自動適應長紙帶微幅透視變形
        var locCol = new Float64Array(W_st);
        var kA = Math.max(0, k - 6), kB = Math.min(shotList.length - 1, k + 6), nLoc = kB - kA + 1;
        for (var j = kA; j <= kB; j++) {
          var ic = shotList[j].inkCol;
          for (var x = 0; x < W_st; x++) locCol[x] += ic[x];
        }
        for (x = 0; x < W_st; x++) locCol[x] /= nLoc;

        var sr = shotList[k], ri = sr.inkCol, ns0 = sr.normStrip;
        // 計算單列核心與基線小數點區 (y=8..25) 每欄峰值對比，保護 2px 負號 '-' 且防止切在基線小數點 '.' 上
        var rowPeak = new Float64Array(W_st);
        if (ns0) {
          for (var xp = 0; xp < W_st; xp++) {
            var pk = 0;
            for (var yp = 8; yp <= 25; yp++) {
              var dv = 216 - ns0[yp * W_st + xp];
              if (dv > pk) pk = dv;
            }
            rowPeak[xp] = pk > 16 ? pk : 0;
          }
        }

        // 以平滑視窗搜尋真正的「欄間連續空白谷底」；對 X/Y 前緣採用窄窗 + 單列峰值負號保護 (coordGap)
        var valleyCostAt = function (xx) {
          var gSum = 0, rSum2 = 0;
          for (var d3 = -3; d3 <= 3; d3++) {
            var w3 = 4 - Math.abs(d3);
            gSum += locCol[xx + d3] * w3;
            rSum2 += ri[xx + d3] * w3;
          }
          return (0.72 * gSum + 0.28 * rSum2) / 16.0 + 3.5 * rowPeak[xx];
        };

        var coordGapCostAt = function (xx2, xa, xb) {
          var gS = (locCol[xx2 - 1] + locCol[xx2] * 2 + locCol[xx2 + 1]) * 0.25;
          var rS = (ri[xx2 - 1] + ri[xx2] * 2 + ri[xx2 + 1]) * 0.25;
          var pS = Math.max(rowPeak[xx2 - 1], rowPeak[xx2], rowPeak[xx2 + 1]);
          return 0.45 * gS + 0.55 * rS + 14.0 * pS + ((xx2 - xa) / Math.max(1, xb - xa)) * 14.0;
        };

        var findV = function (uLo, uHi, biasMode) {
          var xa = clamp(Math.round(p0 + uLo * span), 4, W_st - 5);
          var xb = clamp(Math.round(p0 + uHi * span), xa + 2, W_st - 4);
          var bestX = Math.round(0.5 * (xa + xb)), bestVal = 1e18;
          if (biasMode === 'coordGap') {
            for (var xx2 = xa; xx2 <= xb; xx2++) {
              var v2c = coordGapCostAt(xx2, xa, xb);
              if (v2c < bestVal) { bestVal = v2c; bestX = xx2; }
            }
            return bestX;
          }
          if (biasMode === 'slashGap') {
            // 先在左 60% 視窗鎖定多列共同的 '/' 斜線峰值（避開右 40% 雙位數負 Y 首字元），強制越過斜線右緣 (inGap) 後再計分並累積 crossedInk
            var pkEnd = xa + Math.round((xb - xa) * 0.60);
            var xSlPk = xa, slPkVal = -1;
            for (var xk = xa; xk <= pkEnd; xk++) {
              if (locCol[xk] > slPkVal) { slPkVal = locCol[xk]; xSlPk = xk; }
            }
            var inGap = false, crossedInk = 0;
            var startX = Math.min(xb - 1, xSlPk + 2);
            bestX = startX;
            for (var xx3 = startX; xx3 <= xb; xx3++) {
              if (!inGap && locCol[xx3] < slPkVal * 0.42) inGap = true;
              var gS3 = (locCol[xx3 - 1] + locCol[xx3] * 2 + locCol[xx3 + 1]) * 0.25;
              var rS3 = (ri[xx3 - 1] + ri[xx3] * 2 + ri[xx3 + 1]) * 0.25;
              var pS3 = rowPeak[xx3] + 0.28 * (rowPeak[xx3 - 1] + rowPeak[xx3 + 1]);
              var slashCorePen = inGap ? 0 : 2800.0;
              var v3c = slashCorePen + 0.45 * gS3 + 0.50 * rS3 + 11.5 * pS3 + 8.0 * crossedInk + ((xx3 - startX) / Math.max(1, xb - startX)) * 36.0;
              if (v3c < bestVal) { bestVal = v3c; bestX = xx3; }
              if (inGap) crossedInk += rowPeak[xx3];
            }
            return bestX;
          }
          for (var xx = xa; xx <= xb; xx++) {
            var v = valleyCostAt(xx);
            if (biasMode === 'left') v += ((xx - xa) / Math.max(1, xb - xa)) * 3.0;
            else if (biasMode === 'right') v += ((xb - xx) / Math.max(1, xb - xa)) * 4.5;
            if (v < bestVal) { bestVal = v; bestX = xx; }
          }
          return bestX;
        };

        // 自錨定 6 欄位切分（無須事先猜測手槍／步槍或試射 P／正式賽）：
        // 1) 先聯合錨定 8 字元連續無空白時間區塊 MM:SS.CC 的左右谷底 (v3, v4)（涵蓋偏左照如 S3/p2 至步槍試射右移照）
        var v3A = clamp(Math.round(p0 + 0.292 * span), 92, W_st - 90);
        var v3B = clamp(Math.round(p0 + 0.468 * span), v3A + 4, W_st - 80);
        var v4A = clamp(Math.round(p0 + 0.528 * span), v3A + 68, W_st - 45);
        var v4B = clamp(Math.round(p0 + 0.715 * span), v4A + 4, W_st - 35);
        var minTW = Math.round(0.214 * span), maxTW = Math.round(0.268 * span);

        var timeInkPfx = new Float64Array(W_st + 1);
        for (var tx = 0; tx < W_st; tx++) {
          timeInkPfx[tx + 1] = timeInkPfx[tx] + (0.75 * locCol[tx] + 0.25 * ri[tx]);
        }
        var vCostArr = new Float64Array(W_st);
        var cCostArr = new Float64Array(W_st);
        for (var vx = 4; vx < W_st - 4; vx++) {
          vCostArr[vx] = valleyCostAt(vx);
          cCostArr[vx] = (0.45 * (locCol[vx - 1] + locCol[vx] * 2 + locCol[vx + 1]) * 0.25) +
                         (0.55 * (ri[vx - 1] + ri[vx] * 2 + ri[vx + 1]) * 0.25) +
                         14.0 * Math.max(rowPeak[vx - 1], rowPeak[vx], rowPeak[vx + 1]);
        }

        var bestV3 = Math.round(0.5 * (v3A + v3B)), bestV4 = Math.round(0.5 * (v4A + v4B)), bestTimeObj = -1e18;
        for (var c3 = v3A; c3 <= v3B; c3++) {
          var cost3 = vCostArr[c3];
          var c4Min = Math.max(v4A, c3 + minTW);
          var c4Max = Math.min(v4B, c3 + maxTW);
          var span4 = Math.max(1, v4B - c4Min);
          for (var c4 = c4Min; c4 <= c4Max; c4++) {
            var cost4 = cCostArr[c4] + ((c4 - c4Min) / span4) * 14.0;
            var innerMean = (timeInkPfx[c4 - 2] - timeInkPfx[c3 + 3]) / Math.max(1, (c4 - 2) - (c3 + 3));
            var after4 = (timeInkPfx[Math.min(W_st, c4 + 6)] - timeInkPfx[c4]) / 6.0;
            var obj = innerMean * 0.85 - cost3 * 1.35 - cost4 * 1.15 - after4 * 0.55;
            if (obj > bestTimeObj) { bestTimeObj = obj; bestV3 = c3; bestV4 = c4; }
          }
        }
        var v3 = bestV3, v4 = bestV4;

        // 2) 由 v3 向左聯合錨定獨立方向箭頭區塊 [v1, v2]
        var minScW = Math.round(0.105 * span), maxScW = Math.round(0.238 * span);
        var minArW = Math.round(0.056 * span), maxArW = Math.round(0.098 * span);
        var v2Min = clamp(v3 - maxScW, 70, v3 - 34);
        var v2Max = clamp(v3 - minScW, v2Min + 2, v3 - 30);
        var bestV1 = clamp(Math.round(p0 + 0.14 * span), 42, v2Min - 16);
        var bestV2 = clamp(Math.round(p0 + 0.22 * span), bestV1 + 18, v3 - 30);
        var bestArrObj = -1e18;
        for (var c2 = v2Min; c2 <= v2Max; c2++) {
          var cost2 = vCostArr[c2];
          var c1Min = Math.max(42, c2 - maxArW);
          var c1Max = Math.min(c2 - minArW, c2 - 18);
          for (var c1 = c1Min; c1 <= c1Max; c1++) {
            var cost1 = vCostArr[c1];
            var arrMean = (timeInkPfx[c2 - 3] - timeInkPfx[c1 + 3]) / Math.max(1, (c2 - 3) - (c1 + 3));
            var nLeft0 = Math.max(18, c1 - 34);
            var nMean = (timeInkPfx[Math.max(nLeft0 + 1, c1 - 3)] - timeInkPfx[nLeft0]) / Math.max(1, (c1 - 3) - nLeft0);
            var nBonus = Math.min(18.0, nMean * 0.45);
            var aObj = arrMean * 0.70 + nBonus - cost1 * 1.45 - cost2 * 1.45;
            if (aObj > bestArrObj) { bestArrObj = aObj; bestV1 = c1; bestV2 = c2; }
          }
        }
        var v1 = bestV1, v2 = bestV2;

        // 3) 以 v4 相對手槍正式賽基準帶 [0.575, 0.605] 的雙向偏移同步平移 slashGap 視窗（支援偏左照 S3/p2 與偏右步槍試射照）
        var u4Norm = (v4 - p0) / span;
        var uShift5 = u4Norm < 0.575 ? clamp(u4Norm - 0.575, -0.048, 0) : (u4Norm > 0.605 ? clamp(u4Norm - 0.605, 0, 0.055) : 0);
        var v5 = findV(0.782 + uShift5, 0.852 + uShift5, 'slashGap');
        var xL0 = clamp(Math.max(Math.round(p0 + 0.005 * span), v1 - 52), 0, v1 - 8);
        var xR0 = clamp(Math.round(p0 + 1.02 * span), v5 + 8, W_st - 1);

        sr.fieldsMeta = {
          stripW: W_st,
          stripH: H_st,
          n: [xL0, v1],
          arrow: [v1, v2],
          score: [v2, v3],
          time: [v3, v4],
          x: [v4, v5],
          y: [v5, xR0]
        };
      }
    }

    segmentGroupValleys(sighterShots);
    segmentGroupValleys(matchShots);

    // 以切好的 5 大內容欄位（arrow, score, time, x, y）為錨點重新取樣 112 維欄位對齊視覺指紋，徹底消除跨照水平微移！
    function sampleFieldGrid(strip, xa, xb, ny, nx, dst, off) {
      var fw = Math.max(1, xb - xa);
      for (var by2 = 0; by2 < ny; by2++) {
        var ya2 = 6 + Math.floor((by2 * 20) / ny);
        var yb2 = 6 + Math.floor(((by2 + 1) * 20) / ny);
        for (var bx2 = 0; bx2 < nx; bx2++) {
          var sxA2 = xa + Math.floor((bx2 * fw) / nx);
          var sxB2 = xa + Math.floor(((bx2 + 1) * fw) / nx);
          var s2 = 0, c2 = 0;
          for (var yy5 = ya2; yy5 < Math.max(ya2 + 1, yb2); yy5++) {
            var ro5 = yy5 * W_st;
            for (var xx5 = sxA2; xx5 < Math.max(sxA2 + 1, sxB2); xx5++) {
              s2 += Math.max(0, 232 - strip[ro5 + xx5]);
              c2++;
            }
          }
          dst[off++] = s2 / Math.max(1, c2);
        }
      }
      return off;
    }

    var allPhotoShots = outRows.filter(function (r) { return r.kind === 'shot' && r.fieldsMeta; });
    for (i = 0; i < allPhotoShots.length; i++) {
      var sr2 = allPhotoShots[i], fm = sr2.fieldsMeta, ns = sr2.normStrip;
      var fsig = new Float32Array(112), pos2 = 0;
      pos2 = sampleFieldGrid(ns, fm.arrow[0], fm.arrow[1], 4, 4, fsig, pos2); // 16
      pos2 = sampleFieldGrid(ns, fm.score[0], fm.score[1], 3, 6, fsig, pos2); // 18
      pos2 = sampleFieldGrid(ns, fm.time[0], fm.time[1], 3, 10, fsig, pos2);  // 30
      pos2 = sampleFieldGrid(ns, fm.x[0], fm.x[1], 3, 8, fsig, pos2);         // 24
      pos2 = sampleFieldGrid(ns, fm.y[0], fm.y[1], 3, 8, fsig, pos2);         // 24
      sr2.sig = fsig;
    }

    if (allPhotoShots.length >= 4) {
      var D = 112, meanSig = new Float64Array(D);
      for (i = 0; i < allPhotoShots.length; i++) {
        for (var d0 = 0; d0 < D; d0++) meanSig[d0] += allPhotoShots[i].sig[d0];
      }
      for (d0 = 0; d0 < D; d0++) meanSig[d0] /= allPhotoShots.length;
      for (i = 0; i < allPhotoShots.length; i++) {
        var sg = allPhotoShots[i].sig, nrm = 0;
        for (d0 = 0; d0 < D; d0++) { sg[d0] -= 0.90 * meanSig[d0]; nrm += sg[d0] * sg[d0]; }
        nrm = Math.sqrt(nrm) + 1e-6;
        for (d0 = 0; d0 < D; d0++) sg[d0] = Math.round((sg[d0] / nrm) * 1000) / 1000;
      }
    }

    // 釋放暫存大陣列，僅在需要除錯視覺化時保留 normStrip
    return {
      rows: outRows,
      matchRowIdx: matchRowIdx,
      firstShotIdx: firstShotIdx,
      lastShotIdx: lastShotIdx
    };
  }

  // 單張照片完整第 1 段幾何流程
  function processPhoto(gray, idx, opt) {
    opt = opt || {};
    var t0 = now();

    // 1. 判斷主軸：{0°,180°} vs {90°,270°}（在 640px 縮圖上旋轉一次即可同時算兩向統計，省去大圖白轉）
    var s0 = axisOrientationFeatures(gray);
    var s1 = { score: (s0.wideCnt + 4) / (s0.tallCnt + 4) * 10.0, tallCnt: s0.wideCnt, wideCnt: s0.tallCnt, bestPeaks: 0 };
    if (Math.abs(s0.tallCnt - s0.wideCnt) < Math.max(12, (s0.tallCnt + s0.wideCnt) * 0.22)) {
      s1 = axisOrientationFeatures(rot90(resizeMaxSide(gray, 840).G, 1));
    }
    var baseRotK = s1.score > s0.score ? 1 : 0;
    var orientedHigh = baseRotK ? rot90(gray, 1) : gray;

    // 2. 縮小至工作解析度（長邊 840px）提取墨跡特徵、追蹤主紙帶與彎曲文字列
    var workObj = resizeMaxSide(orientedHigh, 840);
    var F = computeInkFeatures(workObj.G);
    var ribbon = trackPrimaryRibbon(F);
    var traced = traceCurvedRows(F, ribbon);

    // 3. 無 OCR 判斷正立 (0°) vs 倒置 (180°)
    var flipCheck = isUpsideDown(orientedHigh, workObj.scale, F, ribbon, traced);
    var finalRotK = baseRotK;
    if (flipCheck.upsideDown) {
      finalRotK = (baseRotK + 2) % 4;
      orientedHigh = rot90(orientedHigh, 2);
      workObj = resizeMaxSide(orientedHigh, 840);
      F = computeInkFeatures(workObj.G);
      ribbon = trackPrimaryRibbon(F);
      traced = traceCurvedRows(F, ribbon);
    }

    // 4. 展開每一行、分類結構列、切出 6 個等寬欄位並擷取跨照視覺指紋
    var rect = rectifyAndSegmentRows(orientedHigh, workObj.scale, F, ribbon, traced);
    var elapsed = now() - t0;

    var cleanRows = rect.rows.map(function (r) {
      var o = {
        rowIdx: r.rowIdx,
        kind: r.kind,
        secHint: r.secHint || null,
        edgeClipped: r.edgeClipped,
        yCenterWork: Math.round(r.yCenter * 10) / 10,
        pitchWork: Math.round(r.pitch * 10) / 10,
        curveB: Math.round(r.curveB * 100) / 100,
        curveC: Math.round(r.curveC * 100) / 100,
        xStripLWork: Math.round(r.xStripL * 10) / 10,
        xStripRWork: Math.round(r.xStripR * 10) / 10,
        uFirst: r.uFirst,
        uLast: r.uLast,
        fieldsMeta: r.fieldsMeta || null,
        sig: Array.from(r.sig)
      };
      if (opt.keepStrips) o.normStrip = r.normStrip;
      return o;
    });

    return {
      photoIndex: idx,
      rawW: gray.w,
      rawH: gray.h,
      orientedW: orientedHigh.w,
      orientedH: orientedHigh.h,
      workW: F.w,
      workH: F.h,
      workScale: workObj.scale,
      rotK: finalRotK,
      rotDeg: finalRotK * 90,
      axisScores: { k0: Math.round(s0.score * 1000) / 1000, k1: Math.round(s1.score * 1000) / 1000 },
      flipInfo: flipCheck,
      ribbonFound: ribbon.found,
      ribbonBoxWork: ribbon.box,
      globalPitchWork: Math.round(traced.globalPitch * 100) / 100,
      rows: cleanRows,
      ms: elapsed
    };
  }

  // 跨照無 OCR 視覺指紋＋結構錨點（Match / Subtota / Total）全域序列對齊
  function sigCos(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    var s = 0;
    for (var i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
  }

  function filterStructuralRows(photo) {
    // 只保留有意義的結構列（qual, match, shot, subtotal, total），並剃除照片最上下邊緣被切半的殘缺列（除非只有單張照片）
    return (photo.rows || []).filter(function (r) {
      return r.kind === 'shot' || r.kind === 'subtotal' || r.kind === 'match' || r.kind === 'qual' || r.kind === 'total';
    });
  }

  function measureSeriesLen(seq) {
    // 自動從照片內相鄰錨點（match/subtotal -> subtotal）量測每組發數（通常為 10，不寫死常數）
    var lens = [], cnt = 0, armed = false;
    for (var i = 0; i < seq.length; i++) {
      var k = seq[i].kind;
      if (k === 'match') { armed = true; cnt = 0; }
      else if (k === 'subtotal') {
        if (armed && cnt >= 5 && cnt <= 20) lens.push(cnt);
        armed = true; cnt = 0;
      } else if (k === 'shot') {
        cnt++;
      }
    }
    return lens.length ? Math.round(median(lens)) : 0;
  }

  function seamSeriesValid(seqA, seqB, off, seriesLen) {
    if (!seriesLen) return true;
    // 組合接縫後的序列並檢查所有被 match/subtotal 包夾的完整組別發數是否等於 seriesLen
    var comb = seqA.slice(0, off).concat(seqB);
    var cnt = 0, armed = false;
    for (var i = 0; i < comb.length; i++) {
      var k = comb[i].kind;
      if (k === 'match') { armed = true; cnt = 0; }
      else if (k === 'subtotal') {
        if (armed && Math.abs(cnt - seriesLen) > 1) return false;
        armed = true; cnt = 0;
      } else if (k === 'shot') {
        cnt++;
      }
    }
    return true;
  }

  function findBestOverlap(seqA, seqB) {
    // 尋找 seqA 與 seqB 的最佳重疊偏移：seqA[offset + k] 對應 seqB[k]
    var nA = seqA.length, nB = seqB.length;
    if (!nA || !nB) return { offset: nA, overlap: 0, sim: 0 };

    var sLenA = measureSeriesLen(seqA), sLenB = measureSeriesLen(seqB);
    var seriesLen = sLenA || sLenB || 0;

    var bestOff = nA, bestScore = -1e9, bestSim = 0, bestOv = 0;

    // 搜尋範圍：允許重疊 1..min(nA,nB) 列，以及剛好無重疊相接 (off = nA)
    for (var off = Math.max(0, nA - nB - 4); off <= nA; off++) {
      if (!seamSeriesValid(seqA, seqB, off, seriesLen)) continue;
      var ov = Math.min(nA - off, nB);
      if (ov === 0) {
        // 剛好頭尾無重疊相接且通過小計組長檢查：給基礎保底分（若有真實視覺重疊則視覺高分會勝出）
        if (seriesLen > 0 && 0.05 > bestScore) {
          bestScore = 0.05; bestOff = nA; bestOv = 0; bestSim = 0;
        }
        continue;
      }
      var simSum = 0, simCnt = 0, mismatch = 0, anchorHit = 0;
      for (var k = 0; k < ov; k++) {
        var rA = seqA[off + k], rB = seqB[k];
        var edge = (off + k === 0 || off + k === nA - 1 || k === 0 || k === nB - 1) && (rA.edgeClipped || rB.edgeClipped);
        if (rA.kind !== rB.kind) {
          if (edge) continue;
          mismatch++;
        } else if (rA.kind === 'subtotal' || rA.kind === 'match') {
          anchorHit++;
        } else if (rA.kind === 'shot') {
          simSum += sigCos(rA.sig, rB.sig);
          simCnt++;
        }
      }
      if (mismatch > 0) continue;
      var meanSim = simCnt > 0 ? simSum / simCnt : 0.20;
      var minReqSim = seriesLen > 0 ? 0.05 : 0.32;
      if (ov === 1 && seriesLen === 0) continue;
      // 以平均餘弦相似度為主（避免長段隨機雜訊 0.09*12 壓過短重疊真實高相似 0.45*3）
      var totalScore = meanSim + 0.012 * Math.min(ov, 15) + anchorHit * 0.06;
      if (meanSim >= minReqSim && totalScore > bestScore) {
        bestScore = totalScore;
        bestOff = off;
        bestSim = meanSim;
        bestOv = ov;
      }
    }

    return { offset: bestOff, overlap: bestOv, sim: Math.round(bestSim * 1000) / 1000 };
  }

  function alignSheet(photoResults) {
    if (!photoResults || !photoResults.length) return { shots: [], summary: {} };

    // 自動推斷照片上下順序（有 qual/match 在前、有 total 在後；保留完整結構列不預先誤刪底端合法射擊列）
    var items = photoResults.map(function (p) {
      var seq = filterStructuralRows(p);
      var hasQual = seq.some(function (r) { return r.kind === 'qual'; });
      var hasMatch = seq.some(function (r) { return r.kind === 'match'; });
      var hasTotal = seq.some(function (r) { return r.kind === 'total'; });
      var rank = (hasQual ? -20 : 0) + (hasMatch ? -10 : 0) + (hasTotal ? 20 : 0) + p.photoIndex * 0.1;
      return { photo: p, seq: seq, rank: rank };
    });
    items.sort(function (a, b) { return a.rank - b.rank; });

    var merged = items[0].seq.map(function (r) {
      return { kind: r.kind, sources: [{ photoIndex: items[0].photo.photoIndex, rowIdx: r.rowIdx, edgeClipped: r.edgeClipped }], sig: r.sig, edgeClipped: r.edgeClipped };
    });

    var overlaps = [];
    for (var pi = 1; pi < items.length; pi++) {
      var nxt = items[pi].seq;
      var ov = findBestOverlap(merged, nxt);
      overlaps.push({ fromPhoto: items[pi - 1].photo.photoIndex, toPhoto: items[pi].photo.photoIndex, offset: ov.offset, overlap: ov.overlap, sim: ov.sim });
      for (var k = 0; k < nxt.length; k++) {
        var pos = ov.offset + k;
        var nr = nxt[k];
        if (pos < merged.length) {
          merged[pos].sources.push({ photoIndex: items[pi].photo.photoIndex, rowIdx: nr.rowIdx, edgeClipped: nr.edgeClipped });
          if (merged[pos].edgeClipped && !nr.edgeClipped) {
            merged[pos].kind = nr.kind;
            merged[pos].sig = nr.sig;
            merged[pos].edgeClipped = false;
          }
        } else {
          merged.push({ kind: nr.kind, sources: [{ photoIndex: items[pi].photo.photoIndex, rowIdx: nr.rowIdx, edgeClipped: nr.edgeClipped }], sig: nr.sig, edgeClipped: nr.edgeClipped });
        }
      }
    }

    // 根據 Match 錨點（與 Subtota 位置輔助）分配 (s: 1=試射 | 0=正式, n: 發序)
    var matchIdx = -1;
    for (var m = 0; m < merged.length; m++) {
      if (merged[m].kind === 'match') { matchIdx = m; break; }
    }
    if (matchIdx < 0) {
      // 若漏拍 Match 標題列，第一個 Subtota 往前推 10 列 shot 即為正式賽第 1 發
      var firstSub = -1;
      for (m = 0; m < merged.length; m++) if (merged[m].kind === 'subtotal') { firstSub = m; break; }
      if (firstSub >= 0) {
        var cntBack = 0;
        for (m = firstSub - 1; m >= 0; m--) {
          if (merged[m].kind === 'shot') {
            cntBack++;
            if (cntBack === 10) { matchIdx = m - 0.5; break; }
          }
        }
      }
    }

    var shots = [], sIdx = 0, mIdx = 0, nSub = 0, nTot = 0;
    for (var idx = 0; idx < merged.length; idx++) {
      var item = merged[idx];
      if (item.kind === 'subtotal') { nSub++; continue; }
      if (item.kind === 'total') { nTot++; continue; }
      if (item.kind !== 'shot') continue;
      var isSighter = matchIdx >= 0 ? (idx < matchIdx) : false;
      var shotNo = isSighter ? (++sIdx) : (++mIdx);
      shots.push({
        n: shotNo,
        pn: shotNo,
        s: isSighter ? 1 : 0,
        d: null,
        in: 0,
        t: '',
        x: null,
        y: null,
        status: '',
        sources: item.sources
      });
    }

    return {
      shots: shots,
      summary: {
        nSighter: sIdx,
        nMatch: mIdx,
        nTotalShots: shots.length,
        nSubtotals: nSub,
        nTotals: nTot,
        overlaps: overlaps
      }
    };
  }

  var api = {
    rot90: rot90,
    resizeMaxSide: resizeMaxSide,
    computeInkFeatures: computeInkFeatures,
    axisOrientationFeatures: axisOrientationFeatures,
    trackPrimaryRibbon: trackPrimaryRibbon,
    traceCurvedRows: traceCurvedRows,
    processPhoto: processPhoto,
    alignSheet: alignSheet
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WRCarbonGeom = api;
})(typeof window !== 'undefined' ? window : this);
