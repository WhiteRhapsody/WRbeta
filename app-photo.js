/* WRbeta 照片判讀共用流程（Pro 分析／對照／Lite 都用這裡）
 * 2026-11-19 模組分割（純搬移）：原本在 app.js 同一個函式裡；其他模組的共用名稱掛在 window.WRApp（App.名稱），載入順序見 index.html。
 */
(function (App) {
  'use strict';
  // 其他模組（先載入）的共用名稱
  var C = App.C, T = App.T, toast = App.toast;
  // 給其他模組用（函式）
  App.visRun = visRun; App.pickIsImage = pickIsImage; App.pickError = pickError; App.projCircle = projCircle; App.projLine = projLine;
  // ---------- v1.7.1 照片判讀共用流程（Pro 分析／對照／Lite 都用這裡） ----------
  // 1) 全圖縮到 2000px 校正；2) 靶紙在照片裡偏小（手機原圖、站遠拍）→ 以黑區為中心從「原圖」裁切放大再校正一次；
  //    全圖找不到黑區時，放寬面積門檻找候選黑區、逐一裁切重試；3) 校正好後用另一種靶種也試一次，
  //    明顯比較吻合（環線內點多很多、黑區內白環也對得上）＝照片的靶種和目前選的不一樣（例：選步槍卻拍手槍靶紙→幾乎找不到彈孔）。
  // P.g／P.chroma／P.gw／P.gh＝目前用的灰階；P.k＝縮放、P.ox／P.oy＝裁切原點（原圖像素）。P.T 一律是「原圖像素 → mm」。
  var VIS_MAX = 2000;
  function visRender(img, sx, sy, sw, sh) {
    var V = window.BMVision, k = Math.min(1, VIS_MAX / Math.max(sw, sh)), cw = Math.max(1, Math.round(sw * k)), ch = Math.max(1, Math.round(sh * k));
    var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    var ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    var d = ctx.getImageData(0, 0, cw, ch).data; cv.width = cv.height = 1; // 早點放掉畫布記憶體（手機）
    var g = V.grayFromRGBA(d, cw, ch), mn = 255, mx = 0;
    for (var i = 0; i < g.length; i += 97) { if (g[i] < mn) mn = g[i]; if (g[i] > mx) mx = g[i]; }
    if (mx - mn < 4) throw new Error(wrT('app.couldnt_read_the_photo_it'));
    return { g: g, chroma: V.chromaFromRGBA(d, cw, ch), w: cw, h: ch, k: cw / sw, ox: sx, oy: sy };
  }
  function visUse(P, Z) { P.g = Z.g; P.chroma = Z.chroma; P.gw = Z.w; P.gh = Z.h; P.k = Z.k; P.ox = Z.ox; P.oy = Z.oy; P.zoomed = Z.ox !== 0 || Z.oy !== 0 || Z.w !== Math.round(P.w * Z.k); }
  function visFull(P) { if (!P.full) P.full = visRender(P.img, 0, 0, P.w, P.h); return P.full; }
  function visToImg(T, Z) { return C.mapT(T, Z.k, -Z.k * Z.ox, -Z.k * Z.oy); } // 灰階座標的 T → 原圖座標的 T
  function visToG(P) { return C.mapT(P.T, 1 / P.k, P.ox || 0, P.oy || 0); }      // 原圖座標的 T → 目前灰階座標
  function visInl(r) { return r && r.ok ? (r.proj && r.proj.inliers || 0) : 0; }
  function visRings(r) { return r && r.ok && r.rings ? r.rings.length : 0; }
  function visZoom(P, F, cx, cy, R) { // 以全圖灰階上的黑區（中心、半徑）從原圖裁切；回傳 null＝不值得放大
    var half = R / F.k * 3.4, sx = Math.max(0, Math.round(cx / F.k - half)), sy = Math.max(0, Math.round(cy / F.k - half));
    var ex = Math.min(P.w, Math.round(cx / F.k + half)), ey = Math.min(P.h, Math.round(cy / F.k + half)), sw = ex - sx, sh = ey - sy;
    if (sw < 50 || sh < 50) return null;
    if (Math.min(1, VIS_MAX / Math.max(sw, sh)) < F.k * 1.25) return null; // 解析度提升不到 25%：不用放大
    return visRender(P.img, sx, sy, sw, sh);
  }
  // 審查 C4（防呆）：放大裁切圖要包得住整張靶紙（四個紙角 ±cardSize/2）；紙角在原圖裡、卻落在裁切圖外 → 不採用提早結果，
  // 改走原本「先校正全圖」的流程（轉正、試射判斷要看到紙邊）。紙角本來就在原圖外的不算（全圖也看不到）。
  function visCovers(P, Z, T, t) {
    var Ti = C.invertAffine(T), hc = t.cardSize / 2, ok = true;
    [[-hc, -hc], [hc, -hc], [hc, hc], [-hc, hc]].forEach(function (m) {
      var g = C.applyAffine(Ti, m[0], m[1]); if (!isFinite(g.x) || !isFinite(g.y)) { ok = false; return; }
      var ix = g.x / Z.k + Z.ox, iy = g.y / Z.k + Z.oy, inImg = ix >= 0 && iy >= 0 && ix <= P.w && iy <= P.h;
      if (inImg && !(g.x >= 0 && g.y >= 0 && g.x <= Z.w - 1 && g.y <= Z.h - 1)) ok = false;
    });
    return ok;
  }
  function visCalibOne(P, t) { // 回傳 { res, Z }（Z＝校正成功時用的灰階；失敗時是全圖）
    var V = window.BMVision, F = visFull(P);
    // v3.4.0 加速：先只找黑區（便宜），值得放大就直接在放大圖上校正；放大圖校正成功（有透視擬合）就不再校正全圖
    var bb = V.findBlackBlob(F.g, F.w, F.h), Zf = bb && visZoom(P, F, bb.cx, bb.cy, bb.R);
    if (Zf) { var rf = V.calibrate(Zf.g, Zf.w, Zf.h, t); if (rf.ok && rf.proj && rf.proj.used && visCovers(P, Zf, rf.T, t)) return { res: rf, Z: Zf }; }
    var res = V.calibrate(F.g, F.w, F.h, t), best = { res: res, Z: F };
    if (res.ok) {
      var Ti = C.invertAffine(res.T), c0 = C.applyAffine(Ti, 0, 0), R = res.pxPerMm * t.blackDiam / 2;
      var Z = visZoom(P, F, c0.x, c0.y, R);
      if (Z) { var r2 = V.calibrate(Z.g, Z.w, Z.h, t); if (r2.ok && visInl(r2) >= 0.8 * visInl(res)) best = { res: r2, Z: Z }; }
      return best;
    }
    var cands = V.findBlackBlobs(F.g, F.w, F.h, 0.0006).slice(0, 3);
    for (var i = 0; i < cands.length; i++) {
      var Zc = visZoom(P, F, cands[i].cx, cands[i].cy, cands[i].R) || null; if (!Zc) continue;
      var rc = V.calibrate(Zc.g, Zc.w, Zc.h, t);
      if (rc.ok && rc.proj && rc.proj.used) return { res: rc, Z: Zc };
    }
    return best;
  }
  // 自動校正：回傳 { res, Z, tid（實際採用的靶種）, mismatch（照片看起來是哪一種靶；null＝和選的一樣） }
  function visAutoCalib(P, tid) {
    var t = T[tid], a = visCalibOne(P, t), out = { res: a.res, Z: a.Z, tid: tid, mismatch: null, alt: null };
    Object.keys(T).forEach(function (oid) {
      if (oid === tid || out.mismatch) return;
      if (t.noAutoMatch || T[oid].noAutoMatch) return; // v4.1.0：50 米靶還沒有照片驗證過，不跟 10 米靶互相自動判換（選了哪種就用哪種）
      var o = T[oid], V = window.BMVision, b;
      if (a.res.ok) { var ro = V.calibrate(a.Z.g, a.Z.w, a.Z.h, o); b = { res: ro, Z: a.Z }; if (!ro.ok || visInl(ro) < 1.8 * visInl(a.res)) b = null; }
      if (!a.res.ok || b) { var full = visCalibOne(P, o); if (full.res.ok) b = full; } // 換靶種要重新決定裁切範圍
      if (!b || !b.res.ok) return;
      var ia = visInl(a.res), ib = visInl(b.res);
      if (ib >= 150 && (!a.res.ok || (ib > 1.8 * ia && visRings(b.res) >= Math.max(2, visRings(a.res) + 2)))) { out.mismatch = oid; out.alt = b; }
    });
    return out;
  }
  // 讀進來的照片跑一次「校正＋找彈孔」（mode＝auto 時自動校正；manual 時用使用者點的 P.T）
  // 回傳 { det, mismatch }；失敗時 P.T＝null、P.info.reason 有原因
  function visRun(P, tid, sens, useAlt) {
    var V = window.BMVision, t = T[tid], mism = null;
    if (P.mode === 'auto') {
      // v3.4.0 審查（雙子 1／Carbon C1、C15）：cal＝這次真正採用的校正結果。換靶種時是 P._cal.alt（不是 P._cal 本身），
      // 轉正結果快取在 cal.up，並一律寫到 P.up；後面判斷試射只讀 P.up，不再透過 r／P._cal 的別名去猜。
      var base = P._cal && P._cal.tid === tid ? P._cal : (P._cal = visAutoCalib(P, tid)), cal = base; mism = base.mismatch;
      if (useAlt && base.mismatch && base.alt) { t = T[base.mismatch]; cal = base.alt; }
      else base.alt = null; // 不換靶種就不用留另一種的裁切圖
      P.info = cal.res; P.rotDeg = 0; P.up = null; visUse(P, cal.Z);
      if (cal.res.ok) {
        // v3.4.0 自動轉正：靶紙直邊（小角度）＋印刷位置（90° 倍數）；認不出來就維持原本「照片上＝靶紙上」
        // v3.4.0 研發（rd/v340-orient）：先用版面轉正（全圖：紙邊＋環號＋四角印刷），把握度低就退回原本的 autoUpright（放大裁切）
        if (!cal.up) { if (V.uprightAuto && !window.WR_NO_AUTOROT) { var Fu = visFull(P), TFu = C.mapT(visToImg(cal.res.T, cal.Z), 1 / Fu.k, 0, 0);
            cal.up = V.uprightAuto({ g: cal.Z.g, w: cal.Z.w, h: cal.Z.h, T: cal.res.T }, { g: Fu.g, w: Fu.w, h: Fu.h, T: TFu, chroma: Fu.chroma }, t, cal.res.paper, cal.res.black); }
          else cal.up = V.autoUpright && !window.WR_NO_AUTOROT ? V.autoUpright(cal.Z.g, cal.Z.w, cal.Z.h, cal.res.T, t, cal.res.paper, cal.res.black) : { ok: false }; }
        // 審查 C6：使用者按過「轉正」的角度（P.manRot，度）疊在自動轉正上面，重跑時不再被洗掉
        var up = P.up = cal.up, man = P.manRot || 0, th = (up.ok ? up.th : 0) + man * Math.PI / 180, rot = up.ok || man !== 0;
        var Tz = rot ? V.rotateAffine(cal.res.T, th) : cal.res.T;
        P.T = visToImg(Tz, cal.Z); P.T.rms = cal.res.rmsMm; P.autoRot = up.ok ? up.deg : 0; P.rotDeg = Math.round((P.autoRot + man) * 10) / 10;
        // 找彈孔仍在「沒轉」的座標做（結果跟以前一模一樣），找到後再把座標轉過去
        P.detT = rot ? visToImg(cal.res.T, cal.Z) : null; P.detTh = rot ? th : 0;
      } else P.T = null;
      if (P.zoomed) P.full = null; // 放大裁切成功：全圖灰階先丟掉（手機記憶體），需要時再算
    } else { P.detT = null; P.up = null; if (!P.g || P.zoomed) visUse(P, visFull(P)); } // 手動校正：用全圖
    var det = null;
    if (P.T) {
      P.Tinv = C.invertAffine(P.T);
      var Tg = P.detT ? C.mapT(P.detT, 1 / P.k, P.ox || 0, P.oy || 0) : visToG(P);
      det = holeFinder(t)(P.g, P.gw, P.gh, Tg, t, sens, P.chroma, P.mode === 'auto' ? P.info : null); // v4.1.0：第 8 個參數＝校正結果（給 50m 模組判燈號；手動校正＝null）
      if (t.conservative && window.WR3P) det = WR3P.conservativeHoles(det); // v4.1.0：50 米找彈孔一律保守（每個彈孔都標不確定，錯綠＝0）
      if (P.detT && det && det.holes) { var c = Math.cos(P.detTh), sn = Math.sin(P.detTh); // 跟 rotateAffine 同方向
        det.holes.forEach(function (q) { var x = q.x, y = q.y; q.x = c * x - sn * y; q.y = sn * x + c * y; }); }
      // v3.4.0 F／G：彈孔旁的 X（這發不算）、左上角塗黑（試射）。只在自動校正、10m 手槍靶做（版面量過的）
      P.sgMark = null;
      if (P.mode === 'auto' && P.info && P.info.ok && det && det.holes && !window.WR_NO_MARKS) {
        var Tu = visToG(P), pa = P.info.paper, bl = P.info.black;
        if (V.xMarks && t.id === 'ap10') V.xMarks(P.g, P.gw, P.gh, Tu, t, det.holes, pa, bl).forEach(function (m, i) { if (m.x) det.holes[i].xMark = true; });
        if (V.sighterMark && P.up && P.up.sure) P.sgMark = V.sighterMark(P.g, P.gw, P.gh, Tu, t, pa, bl); // 方向確定才知道哪個是左上角
      }
    }
    P.mismatch = mism;
    return { det: det, mismatch: mism, tid: useAlt && mism ? mism : tid };
  }
  /* v4.1.0 研發模組接口：50 米紙靶找彈孔。WR研發仔仔交付後用 WR3P.register('holes', { detect: function (g, w, h, Tg, target, sens, chroma) {…} }) 接進來
   * （參數、回傳同 BMVision.detectHoles）；還沒交付就用現有引擎（環徑照 50 米靶算），結果一樣經 WR3P.conservativeHoles 壓成不確定。 */
  function holeFinder(t) {
    var V = window.BMVision, m = t && t.threePos && window.WR3P && WR3P.get('holes');
    return m && typeof m.detect === 'function' ? function (g, w, h, Tg, tt, sens, chroma, cal) { return m.detect(g, w, h, Tg, tt, sens, chroma, cal); } : V.detectHoles;
  }
  App.holeFinder = holeFinder;
  function pickIsImage(f) { return /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name || ''); }
  function pickError(f) {
    if (App.pickIsHeic(f)) alert(wrT('app.this_photo_is_in_heic'));
    else if (!pickIsImage(f)) toast(wrT('app.is_not_a_photo', [f.name || wrT('app.this_file')]));
    else toast(wrT('app.couldnt_read_this_photo', [f.name || '']));
  }

  // 照片上的疊圖：校正可能是透視投影（直接用 SVG matrix 畫不出來），所以把 mm 座標的圓／線逐點換到照片像素再畫
  function projCircle(Ti, r, cx, cy, n) {
    cx = cx || 0; cy = cy || 0; n = n || 120; var d = '';
    for (var i = 0; i <= n; i++) { var an = 2 * Math.PI * i / n, p = C.applyAffine(Ti, cx + r * Math.cos(an), cy + r * Math.sin(an)); d += (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }
    return d + 'Z';
  }
  function projLine(Ti, x1, y1, x2, y2) { var p = C.applyAffine(Ti, x1, y1), q = C.applyAffine(Ti, x2, y2); return 'M' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + 'L' + q.x.toFixed(1) + ' ' + q.y.toFixed(1); }
})(window.WRApp = window.WRApp || {});
