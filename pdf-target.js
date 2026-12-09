/* WRbeta v3.2.1 1:1 靶紙 PDF（WRPdfTarget）：小白單分析頁「匯出 1:1 靶紙 PDF」。White 2026-11-29 定案。
 * 版面：A4 直式；每 10 發一張靶紙（試射、正式分開；不足 10 發也印一張）；頁首／頁尾／主題沿用 pdf-report.js 的樣式（轉成圖當底）。
 * 靶紙本體（環線、環號、彈孔、分數、序號、方框、WR 標誌、10 cm 比例尺）全部是 PDF 向量：字用輪廓（pdf-glyphs.js，不用內嵌字型），
 * 只有紙面顆粒是一張 20 mm 的小圖（300 dpi JPEG）以平鋪圖樣鋪滿，所有頁共用，所以每頁不到 1 MB。
 * 尺寸照 ISSF（手槍 170 mm 卡、1 環 155.5、黑區 59.5；步槍 ISSF 10 m 空氣步槍靶、小數計分），不照掃描；顏色／線寬／字形取自 2026-11-29 的靶紙掃描（見 RESULTS.md）。
 * 序號：7 位數，紀錄「上傳成功」之後才由 Firestore 計數器一次發給這筆紀錄的每張靶紙，存在 rec.tsn（位置鍵 S1、M1…）；沒有就印「未編號」。 */
(function (App) {
  'use strict';
  var D = document, MM = 72 / 25.4, G = window.WRPdfGlyphs, C = window.BMCore;
  var CARD_TOP = 36, PER = 10, SN_CAP = 30;
  // 掃描校正值（RESULTS.md，2026-11-29 14:30 的 600 dpi PNG 掃描，白基準＝左下角白紙）：paperMean＝紙面顆粒的平均（R 超出可印範圍，取 253 讓雜訊有空間）；
  // 黑區＝#000000（卡片黑區只有白紙的 4–5%，比印表機最黑還深，印不出來）；黑區內的環線／環號是奶油色 cream，不是紙色
  var LOOK = { paper: '#FFDAB1', paperMean: [253, 218, 177], paperSd: [2.0, 3.9, 5.7], black: '#000000', cream: '#F7DDC1', ink: '#000000', serialInk: '#59504E', ringLine: 0.18, numH: 2.07, edge: '#B9A27C', hole: '#1e6fd9', holeSg: '#6a6a6a', tagMt: '#1e5fc0', tagSg: '#4a4a4a', grid: '#1a1a18' };
  function n3(v) { return (Math.round(v * 1000) / 1000).toString(); }
  function rgb(h) { return [1, 3, 5].map(function (k) { return n3(parseInt(h.substr(k, 2), 16) / 255); }).join(' '); }
  function esc(x) { return window.WRPdfReport.esc(x); }

  /* ---------- 卡片切分：每張 ≤10 發，試射在前、正式在後；位置鍵 S1…、M1… ---------- */
  function cards(rec, withSighter) {
    var out = [], cnt = { S: 0, M: 0 }, shot = { S: 0, M: 0 };
    var list = (rec.sheets || []).filter(function (s) { return s && s.shots && s.shots.length; });
    var order = list.filter(function (s) { return !!s.sighter; }).concat(list.filter(function (s) { return !s.sighter; }));
    order.forEach(function (sh) {
      var k = sh.sighter ? 'S' : 'M', pts = sh.shots.filter(function (q) { return q && isFinite(+q.x) && isFinite(+q.y); });
      for (var i = 0; i < pts.length; i += PER) {
        var part = pts.slice(i, i + PER); cnt[k]++;
        out.push({ kind: k, sighter: k === 'S', no: cnt[k], key: k + cnt[k], from: shot[k] + 1, to: shot[k] + part.length, shots: part.map(function (q) { return { x: +q.x, y: +q.y }; }) });
        shot[k] += part.length;
      }
    });
    return withSighter === false ? out.filter(function (c) { return !c.sighter; }) : out;
  }
  function stats(t, shots) {
    var rifle = t.id === 'ar10', sc = shots.map(function (q) { return C.scoreShot(t, q.x, q.y); }), n = sc.length, dist = {}, tot = 0, inner = 0;
    sc.forEach(function (s) { var v = rifle ? s.dec : s.ring; tot += v; if (s.inner) inner++; var k = rifle ? Math.floor(s.dec + 1e-9) : s.ring; dist[k] = (dist[k] || 0) + 1; });
    tot = rifle ? Math.round(tot * 10) / 10 : tot;
    var est = n ? Math.round(tot / n * 60 * 10 + 1e-7) / 10 : 0;
    return { sc: sc, vals: sc.map(function (s) { return rifle ? s.dec.toFixed(1) : String(s.ring); }), n: n, total: tot, totalTxt: rifle ? tot.toFixed(1) : String(tot), inner: inner, est: est.toFixed(1),
      dist: Object.keys(dist).map(Number).sort(function (a, b) { return b - a; }).map(function (r) { return [r, dist[r]]; }) };
  }
  function snText(n) { return ('0000000' + n).slice(-7); }

  /* ---------- 向量畫布（座標：靶紙左上角為原點，mm，y 向下） ---------- */
  function Pg(PT_H) { this.ops = []; this.ox = 0; this.oy = 0; this.H = PT_H; this.used = {}; this.alpha = false; }
  var P = Pg.prototype;
  P.X = function (x) { return n3((this.ox + x) * MM); };
  P.Y = function (y) { return n3(this.H - (this.oy + y) * MM); };
  P.add = function (s) { this.ops.push(s); };
  P.fill = function (h) { this.add(rgb(h) + ' rg'); };
  P.stroke = function (h) { this.add(rgb(h) + ' RG'); };
  P.lw = function (w) { this.add(n3(w * MM) + ' w'); };
  P.rect = function (x, y, w, h, op) { this.add(this.X(x) + ' ' + this.Y(y + h) + ' ' + n3(w * MM) + ' ' + n3(h * MM) + ' re ' + op); };
  P.line = function (x1, y1, x2, y2) { this.add(this.X(x1) + ' ' + this.Y(y1) + ' m ' + this.X(x2) + ' ' + this.Y(y2) + ' l S'); };
  P.circle = function (cx, cy, r, op) {
    var k = 0.5522847498 * r, X = this, p = function (x, y) { return X.X(x) + ' ' + X.Y(y); };
    this.add(p(cx + r, cy) + ' m ' + p(cx + r, cy + k) + ' ' + p(cx + k, cy + r) + ' ' + p(cx, cy + r) + ' c ' + p(cx - k, cy + r) + ' ' + p(cx - r, cy + k) + ' ' + p(cx - r, cy) + ' c ' +
      p(cx - r, cy - k) + ' ' + p(cx - k, cy - r) + ' ' + p(cx, cy - r) + ' c ' + p(cx + k, cy - r) + ' ' + p(cx + r, cy - k) + ' ' + p(cx + r, cy) + ' c h ' + op);
  };
  var FALL = { N: 'C', NB: 'CB', M: 'C' };
  function glyph(fk, ch) {
    var f = G.f[fk]; if (f && f[ch]) return { fk: fk, ch: ch, adv: f[ch][0] };
    if (FALL[fk]) { var g2 = G.f[FALL[fk]]; if (g2 && g2[ch]) return { fk: FALL[fk], ch: ch, adv: g2[ch][0] }; }
    return null;
  }
  function sp(fk) { return (G.meta.space[fk.charAt(0) === 'C' ? 'C' : fk.charAt(0) === 'M' ? 'M' : 'N']) || 260; }
  P.width = function (s, fk, fs, xs) {
    var w = 0; for (var i = 0; i < s.length; i++) { var ch = s.charAt(i); if (ch === ' ') { w += sp(fk); continue; } var g = glyph(fk, ch); w += g ? g.adv : 600; }
    return w / 1000 * fs * (xs || 1);
  };
  // 畫一串字：x 為對齊點，y 為基線；opt: { align:'l'|'r'|'c', xs:橫向縮放, halo:{c,w} 描邊色與寬(mm) }
  P.text = function (s, fk, fs, x, y, color, opt) {
    opt = opt || {}; var xs = opt.xs || 1, w = this.width(s, fk, fs, xs), x0 = opt.align === 'r' ? x - w : opt.align === 'c' ? x - w / 2 : x;
    var self = this, cx = x0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i); if (ch === ' ') { cx += sp(fk) / 1000 * fs * xs; continue; }
      var g = glyph(fk, ch); if (!g) { cx += 0.6 * fs * xs; continue; }
      var sx = n3(fs / 1000 * xs * MM), sy = n3(fs / 1000 * MM), pos = this.X(cx) + ' ' + this.Y(y);
      if (opt.halo) { var key = 'S' + g.fk + '_' + ch.charCodeAt(0); this.used[key] = [g.fk, ch, 1]; this.add('q ' + rgb(opt.halo.c) + ' RG ' + n3(opt.halo.w / fs * 1000) + ' w ' + sx + ' 0 0 ' + sy + ' ' + pos + ' cm /' + 'g' + key + ' Do Q'); }
      var k2 = 'F' + g.fk + '_' + ch.charCodeAt(0); this.used[k2] = [g.fk, ch, 0];
      this.add('q ' + rgb(color) + ' rg ' + sx + ' 0 0 ' + sy + ' ' + pos + ' cm /g' + k2 + ' Do Q');
      cx += g.adv / 1000 * fs * xs;
    }
    return w;
  };
  function dh(fk) { return G.meta['dh' + fk] || 725; }
  function fsDigit(fk, h) { return h / (dh(fk) / 1000); }

  /* ---------- 一張靶紙（卡片左上角 = (0,0)） ---------- */
  function drawCard(pg, t, c, st, S, snTxt) {
    var cs = t.cardSize, mid = cs / 2, rifle = t.id === 'ar10', lw = LOOK.ringLine, i, n;
    // 1 紙面（底色＋顆粒圖樣）與外框
    pg.fill(LOOK.paper); pg.rect(0, 0, cs, cs, 'f'); pg.add('/Pattern cs /Pt scn'); pg.rect(0, 0, cs, cs, 'f');
    pg.stroke(LOOK.edge); pg.lw(0.15); pg.rect(0, 0, cs, cs, 'S');
    // 2 黑區、環線、內十、環號
    pg.fill(LOOK.black); pg.circle(mid, mid, t.blackDiam / 2, 'f'); pg.lw(lw);
    for (n = 1; n <= 10; n++) {
      var d = t.ringDiam[n]; if (Math.abs(d - t.blackDiam) < 1e-9) continue;
      if (rifle && n === 10) { pg.fill(LOOK.cream); pg.circle(mid, mid, d / 2, 'f'); continue; } // 10 環白點
      pg.stroke(d < t.blackDiam ? LOOK.cream : LOOK.ink); pg.circle(mid, mid, d / 2, 'S');
    }
    if (!rifle && t.innerTen.mode === 'ring') { pg.stroke(LOOK.cream); pg.circle(mid, mid, t.innerTen.diam / 2, 'S'); }
    if (!rifle) t.printedNumbers.forEach(function (k) {
      var rm = (t.ringDiam[k] + t.ringDiam[k + 1]) / 4, inb = t.ringDiam[k] <= t.blackDiam + 1e-9, fs = fsDigit('T', LOOK.numH), col = inb ? LOOK.cream : LOOK.ink, s = String(k);
      [[0, -rm], [0, rm], [-rm, 0], [rm, 0]].forEach(function (p) { pg.text(s, 'T', fs, mid + p[0], mid + p[1] + LOOK.numH / 2, col, { align: 'c' }); });
    });
    // 3 序號（左上）、每發分數、右上 6 格方框、右上標籤、WR 標誌、統計
    var yo = cs - 170, sfs = 4.9 / (G.meta.dhM / 1000), sxs = 3.8 / (0.6 * sfs);
    if (snTxt) pg.text(snTxt, 'M', sfs, 6.5, 8.1 + 4.9, LOOK.serialInk, { xs: sxs });
    else if (/[^\x00-\x7f]/.test(S.unnum)) pg.text(S.unnum, 'C', 5.4, 6.5, 8.1 + 4.9, LOOK.serialInk); // 中文「未編號」：字高約 4.9 mm
    else pg.text(S.unnum, 'M', sfs, 6.5, 8.1 + 4.9, LOOK.serialInk, { xs: sxs });
    var cw = rifle ? 7.2 : 7.2, rows = rifle ? [4, 3, 3] : [5, 5], k = 0, fsS = rifle ? 2.6 : 2.9;
    rows.forEach(function (cnt, r) { for (var j = 0; j < cnt && k < st.vals.length; j++, k++) pg.text(st.vals[k], 'NB', fsS, 6.5 + j * cw, 16.9 + r * 3.1, LOOK.ink); });
    pg.stroke(LOOK.ink); pg.lw(0.18); pg.rect(cs - 4.1 - 8.2 + 0.09, 7.7 + 0.09, 8.2 - 0.18, 29.5 - 0.18, 'S');
    [4.5, 9.0, 13.5, 18.0, 22.5, 23.5].forEach(function (o) { pg.line(cs - 4.1 - 8.2 + 0.09, 7.7 + o, cs - 4.1 - 0.09, 7.7 + o); });
    var tag = c.sighter ? S.tagSg : S.tagMt, tw = pg.text(tag, c.sighter ? 'NB' : 'NB', 4.2, cs - 4.1, 5.4, c.sighter ? LOOK.tagSg : LOOK.tagMt, { align: 'r' });
    pg.text(S.range(c), 'N', 2.35, cs - 4.1 - tw - 1.6, 5.4, LOOK.ink, { align: 'r' });
    // WR 標誌（左下；位置照量測：左 4.9–14.9、圓標直徑 9）
    pg.stroke(LOOK.ink); pg.lw(0.5); pg.circle(9.9, 156.5 + yo, 4.3, 'S'); pg.lw(0.2); pg.circle(9.9, 156.5 + yo, 3.4, 'S');
    pg.text('WR', 'NB', 3.7, 9.9, 156.5 + yo + 1.3, LOOK.ink, { align: 'c' });
    pg.text('W.Rhap', 'NB', 2.75, 9.9, 164.5 + yo, LOOK.ink, { align: 'c' });
    // 統計（左下，WR 標誌右邊）
    var x = rifle ? 22 : 27, fsT = rifle ? 2.2 : 2.35, bl = cs - 1.9, l1 = bl - (rifle ? 5.2 : 2.6);
    c.dist = st.dist;
    var cx1 = x; st.dist.forEach(function (e) { cx1 += pg.text(e[0] + ' x ' + e[1], 'NB', rifle ? 2.3 : 2.6, cx1, l1, LOOK.ink) + (rifle ? 1.6 : 2.2); });
    var tot = S.total(st);
    if (rifle) { pg.text(tot, 'N', fsT, x, bl - 2.6, LOOK.ink); } else pg.text(tot, 'N', fsT, cx1 + 1.0, l1, LOOK.ink);
    pg.text(S.est(st), 'N', fsT, x, bl, LOOK.ink);
    // 4 彈孔（4.5 mm，半透明＋外框）與編號
    var col = c.sighter ? LOOK.holeSg : LOOK.hole; pg.alpha = true;
    c.shots.forEach(function (q) { pg.add('q /GS1 gs'); pg.fill(col); pg.stroke(col); pg.lw(0.2); pg.circle(mid + q.x, mid - q.y, t.pellet / 2, 'B'); pg.add('Q'); });
    c.shots.forEach(function (q, i2) { pg.text(String(i2 + 1), 'NB', fsDigit('NB', 2.0), mid + q.x, mid - q.y + 1.0, '#FFFFFF', { align: 'c', halo: { c: '#0b1a2e', w: 0.38 } }); });
  }
  function drawScale(pg, S) {
    var x0 = 55, y = CARD_TOP + 170 + 8; pg.ox = 0; pg.oy = 0; pg.stroke(LOOK.grid); pg.lw(0.3); pg.line(x0, y, x0 + 100, y);
    for (var i = 0; i <= 10; i++) { pg.lw(0.25); pg.line(x0 + i * 10, y - 0.6, x0 + i * 10, y + (i % 5 ? 2.2 : 3.4)); }
    pg.text('0', 'N', 2.7, x0, y + 7, LOOK.grid, { align: 'c' }); pg.text('10 cm', 'N', 2.7, x0 + 100, y + 7, LOOK.grid, { align: 'c' });
  }

  /* ---------- 紙面顆粒小圖（20 mm＠300 dpi，JPEG；高斯平滑的相關雜訊，σ 取自掃描） ---------- */
  var tileP = null, TILE_MM = 20, TILE_PX = 240; // 16 的倍數（JPEG 區塊對齊；≈305 dpi）。Gemini 審查建議
  function tile() {
    if (tileP) return tileP;
    tileP = new Promise(function (ok, bad) {
      var N = TILE_PX, cv = D.createElement('canvas'); cv.width = cv.height = N; var cx = cv.getContext('2d'), im = cx.createImageData(N, N), seed = 20261129;
      function rnd() { seed = (seed + 0x6D2B79F5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
      function gauss() { return Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2831853 * rnd()); }
      var f = [[], [], []], c;
      for (c = 0; c < 3; c++) for (var i = 0; i < N * N; i++) f[c].push(gauss());
      // 通道相關（掃描量到 R–G 0.64、G–B 0.82、R–B 0.40）：Cholesky
      var L = [[1, 0, 0], [0.64, Math.sqrt(1 - 0.64 * 0.64), 0], [0.4, 0, 0]]; L[2][1] = (0.82 - 0.4 * 0.64) / L[1][1]; L[2][2] = Math.sqrt(1 - 0.16 - L[2][1] * L[2][1]);
      var g = [], r = 3, w = [], sg = 0.9, sw = 0; for (i = -r; i <= r; i++) { w.push(Math.exp(-i * i / (2 * sg * sg))); sw += w[w.length - 1]; } w = w.map(function (v) { return v / sw; });
      function blur(a) { var t1 = new Float32Array(N * N), t2 = new Float32Array(N * N), y, x, k; for (y = 0; y < N; y++) for (x = 0; x < N; x++) { var s = 0; for (k = -r; k <= r; k++) s += a[y * N + (x + k + N) % N] * w[k + r]; t1[y * N + x] = s; } for (y = 0; y < N; y++) for (x = 0; x < N; x++) { var s2 = 0; for (k = -r; k <= r; k++) s2 += t1[((y + k + N) % N) * N + x] * w[k + r]; t2[y * N + x] = s2; } return t2; }
      var z = f.map(blur); z = z.map(function (a) { var m = 0, v = 0, i2; for (i2 = 0; i2 < a.length; i2++) m += a[i2]; m /= a.length; for (i2 = 0; i2 < a.length; i2++) v += (a[i2] - m) * (a[i2] - m); v = Math.sqrt(v / a.length); for (i2 = 0; i2 < a.length; i2++) a[i2] = (a[i2] - m) / v; return a; });
      for (i = 0; i < N * N; i++) for (c = 0; c < 3; c++) { var nz = L[c][0] * z[0][i] + L[c][1] * z[1][i] + L[c][2] * z[2][i]; im.data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(LOOK.paperMean[c] + LOOK.paperSd[c] * nz))); im.data[i * 4 + 3] = 255; }
      cx.putImageData(im, 0, 0);
      cv.toBlob(function (b) { if (!b) return bad(new Error('tile')); b.arrayBuffer().then(function (ab) { ok({ jpg: new Uint8Array(ab), px: N }); }, bad); }, 'image/jpeg', 0.9);
    });
    tileP.catch(function () { tileP = null; }); // 失敗不快取，下次匯出重做
    return tileP;
  }

  /* ---------- 寫 PDF ---------- */
  var enc = new TextEncoder();
  function buildPdf(pages, tl, meta) {
    var I = window.WRPdf._int, PT_W = I.PT_W, PT_H = I.PT_H, n2 = I.n2, parts = [], len = 0, offs = [];
    function put(x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; }
    function obj(id, body) { offs[id] = len; put(id + ' 0 obj\n'); if (Array.isArray(body)) body.forEach(put); else put(body); put('\nendobj\n'); }
    function stream(id, dict, data) { var b = typeof data === 'string' ? enc.encode(data) : data; obj(id, ['<< ' + dict + ' /Length ' + b.length + ' >>\nstream\n', b, '\nendstream']); }
    put('%PDF-1.6\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    // 共用字形：每個用到的字一個 Form XObject（路徑；顏色由呼叫端設定）
    var gid = {}, nid = 11, used = {};
    pages.forEach(function (p) { for (var k in p.pg.used) used[k] = p.pg.used[k]; });
    Object.keys(used).forEach(function (k) { gid[k] = nid++; });
    var FIRST = nid, N = pages.length;
    obj(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true /PrintScaling /None >> >>'); // 1:1：Acrobat 列印預設「符合頁面」→ 這裡要求「無縮放」
    obj(2, '<< /Type /Pages /Count ' + N + ' /Kids [' + pages.map(function (_, i) { return (FIRST + i * 3) + ' 0 R'; }).join(' ') + '] >>');
    obj(3, '<< /Type /Font /Subtype /Type0 /BaseFont /WRbetaText /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 6 0 R >>');
    obj(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /WRbetaText /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 5 0 R /DW 1000 /CIDToGIDMap /Identity >>');
    obj(5, '<< /Type /FontDescriptor /FontName /WRbetaText /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>');
    stream(6, '', I.toUnicodeCMap());
    var dt = new Date(), z = function (n) { return ('0' + n).slice(-2); }, pdfDate = 'D:' + dt.getUTCFullYear() + z(dt.getUTCMonth() + 1) + z(dt.getUTCDate()) + z(dt.getUTCHours()) + z(dt.getUTCMinutes()) + z(dt.getUTCSeconds()) + 'Z';
    obj(7, '<< /Title ' + I.utf16hex(meta.title) + ' /Producer ' + I.utf16hex('WRbeta ' + meta.label) + ' /Creator ' + I.utf16hex('WRbeta') + ' /CreationDate (' + pdfDate + ') >>');
    obj(8, '<< /Type /ExtGState /ca 0.55 /CA 1 >>');
    stream(9, '/Type /XObject /Subtype /Image /Width ' + tl.px + ' /Height ' + tl.px + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', tl.jpg);
    var T = n2(TILE_MM * MM);
    stream(10, '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ' + T + ' ' + T + '] /XStep ' + T + ' /YStep ' + T + ' /Resources << /XObject << /Tl 9 0 R >> >>', 'q ' + T + ' 0 0 ' + T + ' 0 0 cm /Tl Do Q');
    Object.keys(used).forEach(function (k) {
      var u = used[k], ops = G.f[u[0]][u[1]][1];
      stream(gid[k], '/Type /XObject /Subtype /Form /FormType 1 /BBox [-400 -500 1700 1400] /Resources << >>', u[2] ? '1 j 1 J ' + ops + ' S' : ops + ' f');
    });
    pages.forEach(function (p, i) {
      var id = FIRST + i * 3, names = Object.keys(p.pg.used).map(function (k) { return '/g' + k + ' ' + gid[k] + ' 0 R'; }).join(' ');
      obj(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + n2(PT_W) + ' ' + n2(PT_H) + '] /Resources << /XObject << /Im0 ' + (id + 2) + ' 0 R ' + names + ' >> /Pattern << /Pt 10 0 R >> /ExtGState << /GS1 8 0 R >> /Font << /F1 3 0 R >> >> /Group << /Type /Group /S /Transparency /CS /DeviceRGB >> /Contents ' + (id + 1) + ' 0 R >>');
      stream(id + 1, '', 'q ' + n2(PT_W) + ' 0 0 ' + n2(PT_H) + ' 0 0 cm /Im0 Do Q\nq\n' + p.pg.ops.join('\n') + '\nQ\n' + I.textLayer(p.runs));
      stream(id + 2, '/Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', p.jpg);
    });
    var total = FIRST + N * 3, xref = len, xr = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
    for (var i = 1; i < total; i++) xr += ('000000000' + offs[i]).slice(-10) + ' 00000 n \n';
    put(xr + 'trailer\n<< /Size ' + total + ' /Root 1 0 R /Info 7 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* ---------- 頁面（頁首／頁尾沿用報告樣式；靶紙位置留白，由向量疊上去） ---------- */
  var CSS = '.p1scw{position:absolute;left:0;right:0;top:' + (CARD_TOP + 170 + 8 + 11) + 'mm;text-align:center;font-size:7.6pt;color:var(--sub)}' +
    '.p1rem{position:absolute;left:14mm;right:14mm;top:' + (CARD_TOP + 170 + 8 + 19) + 'mm;text-align:center;font-size:7.4pt;line-height:1.5;color:var(--sub)}';
  function strings(lang) {
    return wrT.withLang(lang, function () {
      return { report: wrT('tgt.report'), sub2: wrT('tgt.sub2'), gen: wrT('tgt.gen'), tz: wrT('tgt.tz'), unnum: wrT('tgt.unnum'), tagSg: wrT('tgt.sighter_tag'), tagMt: wrT('tgt.match_tag'), scale: wrT('tgt.scale'), remind: wrT('tgt.remind'),
        titlePg: function (tag) { return wrT('tgt.title_pg', [tag]); }, page: function (a, b) { return wrT('tgt.page', [a, b]); },
        range: function (c) { return wrT('tgt.card_range', [c.no, c.from, c.to]); },
        total: function (st) { return wrT('tgt.total', [st.totalTxt, st.inner, st.n]); }, est: function (st) { return wrT('tgt.est', [st.totalTxt, st.n, st.est]); } };
    });
  }
  function pageHtml(S, name, gen, label, c, i, N) {
    var RP = window.WRPdfReport, nm = esc(name), tag = c.sighter ? S.tagSg : S.tagMt;
    return '<div class="page"><div class="hd"><svg class="logo" viewBox="0 0 108 108">' + RP.icon + '</svg><div class="brand">WRbeta</div><div class="sub">' + esc(S.report) + '</div><div class="ver"><b>' + esc(label) + '</b><br>' + esc(S.sub2) + '</div></div><div class="accent"></div>' +
      '<div class="ttl"><h1>' + nm + '</h1><div class="pg">' + esc(S.titlePg(tag)) + '</div></div>' +
      '<div class="p1scw">' + esc(S.scale) + '</div><div class="p1rem">' + esc(S.remind) + '</div>' +
      '<div class="ft"><span><b>' + nm + '</b></span><span>' + esc(S.gen) + ' <b>' + esc(gen) + '</b>（' + esc(S.tz) + '）・WRbeta ' + esc(label) + '</span><span><b>' + esc(S.page(i, N)) + '</b></span></div></div>';
  }
  function serialMap(rec) { return rec.tsn || {}; }
  /* generate(src, opt, onStep)：src＝{ rec }；opt＝{ lang, sighter:true|false, serials:{S1:12,…} } */
  function generate(src, opt, onStep) {
    var I = window.WRPdf._int, rec = src.rec, lang = opt.lang === 'en' ? 'en' : 'zh-TW', T = C.TARGETS[rec.targetId] || C.TARGETS.ap10, cs = cards(rec, opt.sighter !== false), sn = opt.serials || serialMap(rec);
    if (!cs.length) return Promise.reject(new Error('no shots'));
    var S = strings(lang), gen = I.fmtGen(new Date()), RP = window.WRPdfReport, label = App.APP_LABEL;
    var rep = { pages: wrT.withLang(lang, function () { return cs.map(function (c, i) { return pageHtml(S, rec.name || 'WRbeta', gen, label, c, i + 1, cs.length); }); }), cls: 'wrp th-light', lang: lang === 'en' ? 'en' : 'zh-Hant-TW', css: RP.css + '\n' + CSS };
    var L, out = [], tl;
    return tile().then(function (t) { tl = t; return I.layout(rep); }).then(function (l) {
      L = l; var i = 0;
      function next() {
        if (i >= L.pages.length) return Promise.resolve();
        var pg = L.pages[i], runs = I.textRuns(pg), c = cs[i]; if (onStep) onStep(i + 1, L.pages.length);
        return I.raster(pg, rep).then(function (r) {
          var v = new Pg(I.PT_H), st = stats(T, c.shots), snTxt = sn[c.key] ? snText(sn[c.key]) : '';
          wrT.withLang(lang, function () {
            v.ox = (210 - T.cardSize) / 2; v.oy = CARD_TOP + (170 - T.cardSize) / 2; drawCard(v, T, c, st, S, snTxt); drawScale(v, S);
          });
          r.runs = runs; r.pg = v; out.push(r); i++; return new Promise(function (ok) { setTimeout(ok, 0); }).then(next);
        });
      }
      return next();
    }).then(function () {
      L.frame.remove();
      return { blob: buildPdf(out, tl, { title: (rec.name || 'WRbeta') + ' 1:1', label: label }), pages: out.length, cards: cs };
    }, function (e) { if (L) L.frame.remove(); throw e; });
  }

  /* ---------- 序號：紀錄上傳成功之後，一次發給這筆紀錄所有還沒編號的靶紙 ---------- */
  var inflight = {};
  function ensureSerials(live) {
    if (!live) return Promise.resolve({});
    if (live.id && inflight[live.id]) return inflight[live.id]; // 同一筆紀錄同時只發一次（取消後重開面板再按匯出）
    var pr = ensureSerials1(live); if (live.id) { inflight[live.id] = pr; var fin = function () { delete inflight[live.id]; }; pr.then(fin, fin); } return pr;
  }
  function ensureSerials1(live) {
    var keys = cards(live, true).map(function (c) { return c.key; }), have = live.tsn || {}, miss = keys.filter(function (k) { return !have[k]; });
    if (!miss.length) return Promise.resolve(have);
    var CL = window.WRCloud, S = CL && CL.serial;
    if (!S || !S.ready(live) || miss.length > SN_CAP) return Promise.resolve(have);
    return S.issue(miss.length).then(function (start) {
      var m = Object.assign({}, live.tsn || {}); miss.forEach(function (k, i) { m[k] = start + i; });
      live.tsn = m; live.updated = new Date().toISOString(); if (App.saveSessions && App.sessions) App.saveSessions(App.sessions);
      try { App.toast(wrT('tgt.sn_issued', [miss.length])); } catch (e) {}
      try { if (CL.syncNow) CL.syncNow(); } catch (e) {} // 不等 4 秒的排程，馬上把號碼上傳（降低兩台裝置各發一次的機會）
      return m;
    }, function () { return have; }); // 離線／規則擋下／交易失敗：照樣出圖，印「未編號」
  }

  /* ---------- 選項面板（沿用 pdf-export 的 .pdfx-* 樣式；只有主題、語言、含試射） ---------- */
  var sheet = null, cur = null, LIGHT = ['light'];
  function close() { if (!sheet) return; sheet.remove(); sheet = null; cur = null; D.body.classList.remove('pdfx-open'); if (App.back) App.back.drop('pdf'); }
  function fname(name) { return window.WRPdf.fileName(name).replace(/\.pdf$/, '_1to1.pdf'); }
  function save(blob, name) { var a = D.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; a.rel = 'noopener'; D.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 60000); }
  function share(blob, name) { try { var f = new File([blob], name, { type: 'application/pdf' }); if (navigator.canShare && navigator.canShare({ files: [f] })) { navigator.share({ files: [f], title: name }).catch(function () {}); return; } } catch (e) {} save(blob, name); }
  // src＝{ rec（含試射的複本）, live（App.sessions 裡真正的那筆，發序號寫在它身上）}
  function open(src) {
    if (!src || !src.rec || !cards(src.rec, true).length) { App.toast(wrT('pdf.no_shots')); return false; }
    var Tc = C.TARGETS[src.rec.targetId]; if (Tc && Tc.cardSize > 170) { App.toast(wrT('pdf.tgt_r50_na')); return false; } // v4.1.0：靶紙 PDF 版面照 170mm 靶紙排（A4），50 米靶紙 250mm 放不下，這版先不出
    if (window.WRPdf && window.WRPdf.close) window.WRPdf.close(); close();
    var rec = src.rec, Tt = C.TARGETS[rec.targetId] || C.TARGETS.ap10, RP = window.WRPdfReport;
    cur = { src: src, theme: 'light', lang: wrT.lang() === 'en' ? 'en' : 'zh-TW', sighter: true, busy: false, blob: null };
    var chk = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    var th = RP.THEMES.filter(function (k) { return LIGHT.indexOf(k) >= 0; }).map(function (k) { return '<button type="button" class="pdfx-th on" data-th="' + k + '" aria-pressed="true"><i class="sw sw-' + k + '"></i><span>' + esc(wrT('pdf.th_light')) + '</span><b>' + esc(wrT('pdf.default')) + '</b></button>'; }).join('');
    sheet = D.createElement('div'); sheet.id = 'pdfSheet'; sheet.className = 'pdfx-bg'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', wrT('tgt.title'));
    sheet.innerHTML = '<div class="pdfx-card"><div class="pdfx-grab" aria-hidden="true"></div>' +
      '<h2 class="pdfx-h"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4"/></svg>' + esc(wrT('tgt.title')) + '</h2>' +
      '<div class="pdfx-rec">' + esc(rec.name) + '・' + esc(Tt.name) + '</div>' +
      '<div class="pdfx-scroll"><div class="pdfx-box"><label class="pdfx-row"><input type="checkbox" id="tgSg" checked><span class="pdfx-ck">' + chk + '</span><span class="t">' + esc(wrT('tgt.sighter')) + '<small>' + esc(wrT('tgt.sighter_sub')) + '</small></span></label></div>' +
      '<div class="pdfx-lbl">' + esc(wrT('pdf.theme')) + '</div><div class="pdfx-themes" role="group" aria-label="' + esc(wrT('pdf.theme')) + '">' + th + '</div>' +
      '<div class="pdfx-lbl">' + esc(wrT('pdf.lang')) + '</div><div class="pdfx-seg" role="radiogroup" aria-label="' + esc(wrT('pdf.lang')) + '"><button type="button" role="radio" data-lang="zh-TW" lang="zh-Hant-TW">繁體中文</button><button type="button" role="radio" data-lang="en" lang="en">English</button></div>' +
      '<div class="pdfx-hint">' + esc(wrT('tgt.sn_hint')) + '</div></div>' +
      '<div class="pdfx-foot"><span id="pdfCount"></span><span id="pdfName"></span></div><div class="pdfx-status" id="pdfStatus" role="status" aria-live="polite"></div>' +
      '<div class="pdfx-done" id="pdfDone" hidden><button type="button" id="pdfShare" class="pdfx-btn2">' + esc(wrT('pdf.share')) + '</button><button type="button" id="pdfSave" class="pdfx-btn2">' + esc(wrT('pdf.save_again')) + '</button></div>' +
      '<button type="button" id="pdfGo" class="pdfx-go"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span>' + esc(wrT('pdf.go')) + '</span></button>' +
      '<button type="button" id="pdfCancel" class="pdfx-cancel" data-close>' + esc(wrT('pdf.cancel')) + '</button></div>';
    D.body.appendChild(sheet); D.body.classList.add('pdfx-open');
    var q = function (s) { return sheet.querySelector(s); };
    function sync() {
      var all = cards(rec, true), sg = all.filter(function (c) { return c.sighter; }).length, mt = all.length - sg;
      q('#pdfCount').innerHTML = wrT('tgt.count', [cur.sighter ? all.length : mt, cur.sighter ? sg : 0, mt]); q('#pdfGo').disabled = !!cur.busy || !(cur.sighter ? all.length : mt); // 取消「含試射」後 0 頁 → 不能按（不白燒序號） q('#pdfName').textContent = wrT('pdf.filename', [fname(rec.name)]);
      sheet.querySelectorAll('.pdfx-seg button').forEach(function (b) { var on = b.dataset.lang === cur.lang; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    }
    function changed() { cur.blob = null; q('#pdfDone').hidden = true; q('#pdfStatus').textContent = ''; sync(); }
    q('#tgSg').onchange = function () { cur.sighter = this.checked; changed(); };
    sheet.querySelectorAll('.pdfx-seg button').forEach(function (b) { b.onclick = function () { cur.lang = b.dataset.lang; changed(); }; });
    q('#pdfCancel').onclick = close;
    sheet.addEventListener('click', function (e) { if (e.target === sheet && !cur.busy) close(); });
    q('#pdfGo').onclick = function () {
      if (!cur || cur.busy) return; var c = cur, go = q('#pdfGo'), st = q('#pdfStatus'); c.busy = true; go.disabled = true; sheet.classList.add('busy'); st.textContent = wrT('pdf.making');
      ensureSerials(src.live).then(function (sn) {
        return generate(src, { lang: c.lang, sighter: c.sighter, serials: sn }, function (i, n) { if (cur === c) st.textContent = wrT('pdf.making_n', [i, n]); });
      }).then(function (r) {
        App.pdfTgtLast = { size: r.blob.size, pages: r.pages };
        if (cur !== c) return; c.blob = r.blob; c.busy = false; go.disabled = false; sheet.classList.remove('busy');
        st.textContent = wrT('pdf.done', [r.pages, Math.max(1, Math.round(r.blob.size / 1024))]); q('#pdfDone').hidden = false; save(r.blob, fname(rec.name));
      }, function (e) { if (cur !== c) return; c.busy = false; go.disabled = false; sheet.classList.remove('busy'); st.textContent = wrT('pdf.failed'); try { console.warn('pdf-target', e); } catch (x) {} });
    };
    q('#pdfSave').onclick = function () { if (cur && cur.blob) save(cur.blob, fname(rec.name)); };
    q('#pdfShare').onclick = function () { if (cur && cur.blob) share(cur.blob, fname(rec.name)); };
    if (!(navigator.canShare && window.File)) q('#pdfShare').hidden = true;
    sync(); if (App.back) App.back.push('pdf', close);
    return true;
  }
  var tb = D.getElementById('anaTgtBtn'); if (tb) tb.onclick = function () { open(App.pdfTgtSource()); };
  window.WRPdfTarget = { open: open, close: close, generate: generate, cards: cards, stats: stats, ensureSerials: ensureSerials, snText: snText, LOOK: LOOK, SN_CAP: SN_CAP, CARD_TOP: CARD_TOP, TILE_MM: TILE_MM };
  App.tgtOpen = open;
})(window.WRApp = window.WRApp || {});
