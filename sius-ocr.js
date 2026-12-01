/* WRbeta v2.9.3 小白單（SIUS）照片辨識：PROGRESS.md §7 備註8。
 * 照片 → sius-img.js 前處理（找文字欄、去陰影、每段校正傾斜）→ Tesseract（自帶在 vendor/tesseract/，不連外部 CDN）→ 每種讀法一份文字 → sius.js merge() 投票＋核對。
 * 每張照片先做 2 種讀法（分段校正、整欄）；合併後還有沒讀到或對不上的，再自動補 1 種（縮小 0.8 倍分段）。
 * 只在使用者按「小白單」時才載入 OCR 引擎（第一次約 7 MB，之後 service worker 快取）；用完就關掉 worker 釋放記憶體。 */
(function (root) {
  'use strict';
  var I = root.WRSiusImg, VENDOR = 'vendor/tesseract/', worker = null, loading = null;
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = function () { rej(new Error('load ' + src)); }; document.head.appendChild(s); }); }
  function base() { return new URL(VENDOR, root.location.href).href; }
  var gen = 0; // stop() 一次＝換一代：還在載入中的 worker 載好後發現已經換代，就直接關掉（不留在背景吃記憶體）
  function quiet(p) { if (p && p.catch) p.catch(function () {}); }
  /* rd/sius-100：備援從 1 個 worker 改成 worker 池（CFG.workers 個，預設依核心數／記憶體），每一段誰空了誰讀；
   * 每種讀法的文字仍照原本的段落順序接回 → 讀出來的結果跟單一 worker 一模一樣，只是同時讀。 */
  var CFG = { workers: 0 };
  function nPool() {
    if (CFG.workers) return CFG.workers;
    var ua = (root.navigator && navigator.userAgent) || '', ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && root.navigator && navigator.maxTouchPoints > 1);
    if (ios) return 1; // iPhone／iPad 記憶體吃緊：跟以前一樣 1 個
    var hc = (root.navigator && navigator.hardwareConcurrency) || 4, dm = root.navigator && navigator.deviceMemory;
    if (dm && dm <= 3) return 1;
    return hc >= 8 ? 3 : hc >= 4 ? 2 : 1;
  }
  var pool = [], pending = [], libP = null;
  function lib() { if (root.Tesseract) return Promise.resolve(); if (!libP) libP = loadScript(VENDOR + 'tesseract.min.js').catch(function (e) { libP = null; throw e; }); return libP; }
  function makeWorker(my, onLog) {
    var b = base();
    // 雙子 PR #11：建好／失敗時各自從 pending 拿掉（不在 getPool 整批清空，避免同時呼叫時多開 worker）
    var unpend = function () { var ix = pending.indexOf(p); if (ix >= 0) pending.splice(ix, 1); };
    var p = root.Tesseract.createWorker('eng', 1, { workerPath: b + 'worker.min.js', corePath: b, langPath: b, gzip: true, workerBlobURL: false, cacheMethod: 'write', logger: function (m) { if (onLog) try { onLog(m); } catch (e) {} } }).then(function (w) {
      unpend();
      if (my !== gen) { try { quiet(w.terminate()); } catch (e) {} throw { cancel: true }; }
      return w.setParameters({ tessedit_pageseg_mode: '6' }).then(function () {
        if (my !== gen) { try { quiet(w.terminate()); } catch (e) {} throw { cancel: true }; }
        pool.push(w); return w;
      });
    }, function (e) { unpend(); throw e; });
    pending.push(p); quiet(p); return p;
  }
  function getPool(n, onLog) {
    var my = gen;
    return lib().then(function () {
      if (my !== gen) throw { cancel: true };
      for (var i = pool.length + pending.length; i < n; i++) makeWorker(my, i ? null : onLog);
      return Promise.all(pending.slice()).then(function () { if (my !== gen) throw { cancel: true }; return pool.slice(0, n); });
    });
  }
  function getWorker(onLog) { return getPool(1, onLog).then(function (ws) { return ws[0]; }); }
  // 停止：關掉 worker（terminate 回傳的 promise 失敗也吞掉；重複呼叫沒關係）
  /* v3.0 beta：取消不再噴「Cannot read properties of null (reading 'postMessage')」。
   * 原因：tesseract.js 的 recognize() 先非同步載入圖片、之後才送工作給 worker；在這段空檔 terminate()，它送工作時 worker 已經是 null，
   * 錯誤在 tesseract 內部變成沒人接的 rejection。做法：worker 有工作在跑時先不關，等這份工作結束（成功或失敗）再關；新的工作也不再派給要關的 worker。 */
  function track(w, img, blocks) {
    if (w._kill) return Promise.reject(CANCEL);
    w._n = (w._n || 0) + 1;
    var done = function () { w._n--; if (!w._n && w._kill === 1) { w._kill = 2; try { quiet(w.terminate()); } catch (e) {} } };
    var p; try { p = blocks ? w.recognize(img, {}, { text: true, blocks: true }) : w.recognize(img); } catch (e) { done(); return Promise.reject(e); } // 同步丟錯也要歸還計數（審查時抓到）
    p.then(done, done); return p;
  }
  function kill(w) { if (!w || w._kill) return; w._kill = 1; if (!w._n) { w._kill = 2; try { quiet(w.terminate()); } catch (e) {} } }
  function stop() { gen++; var ws = pool; pool = []; pending = []; ws.forEach(kill); }
  // 檔案 → 原始解析度灰階（照 EXIF 方向轉正；超過 2400 萬像素先縮小，避免手機記憶體不夠）
  function fileToGray(file) {
    var MAXPX = 24e6;
    var draw = function (src, w, h) {
      var k = Math.min(1, Math.sqrt(MAXPX / (w * h))), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
      var c = document.createElement('canvas'); c.width = W; c.height = H; var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, W, H);
      var G = I.toGray(x.getImageData(0, 0, W, H)); c.width = c.height = 1; return G;
    };
    if (root.createImageBitmap) return root.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) { var G = draw(bm, bm.width, bm.height); if (bm.close) bm.close(); return G; }).catch(function () { return viaImg(); });
    return viaImg();
    function viaImg() { return new Promise(function (res, rej) { var u = URL.createObjectURL(file), im = new Image(); im.onload = function () { try { res(draw(im, im.naturalWidth, im.naturalHeight)); } catch (e) { rej(e); } URL.revokeObjectURL(u); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('image')); }; im.src = u; }); }
  }
  function grayCanvas(G) { var c = document.createElement('canvas'); c.width = G.w; c.height = G.h; var x = c.getContext('2d'), id = x.createImageData(G.w, G.h); I.toRGBA(G, id.data); x.putImageData(id, 0, 0); return c; }
  // v3.0.3：分段讀法（strips*）多要 Tesseract 字框，認每一發的方向箭頭（sius-arrow.js）
  // rd/sius-100：jobs＝[{ kind, parts }]，所有段落排成一個佇列，worker 池誰空了誰拿；結果照 jobs／段落原順序接回 → 回傳 [{ text, arrows }]
  function readJobs(ws, jobs, tick, opt) {
    var A = root.WRSiusArrow, my = gen, q = [], qi = 0;
    var out = jobs.map(function (j) { return { wa: !!(A && A.CFG.on && /^strips/.test(j.kind || '')), txt: new Array(j.parts.length), arr: new Array(j.parts.length) }; });
    jobs.forEach(function (j, ji) { j.parts.forEach(function (g, gi) { q.push([ji, gi, g.w * g.h]); }); });
    // 大的先讀（整欄 col 一段就要好幾秒，放最後會拖尾）；結果照原順序接回，所以讀的順序不影響結果
    q.sort(function (a, b) { return b[2] - a[2] || a[0] - b[0] || a[1] - b[1]; });
    function lane(w) {
      if (my !== gen || (opt.cancelled && opt.cancelled())) return Promise.reject(CANCEL);
      if (qi >= q.length) return Promise.resolve();
      var it = q[qi++], O = out[it[0]], G = jobs[it[0]].parts[it[1]], c = grayCanvas(G), t0j = root.performance ? performance.now() : 0;
      return track(w, c, O.wa).then(function (r) {
        if (root.__wrTL) root.__wrTL.push({ e: 'fb', k: jobs[it[0]].kind, img: jobs[it[0]].img, gi: it[1], w: G.w, h: G.h, wk: ws.indexOf(w), t0: Math.round(t0j), t1: Math.round(performance.now()) });
        var tx = r.data.text || ''; O.txt[it[1]] = tx;
        if (O.wa) { var la = null; try { la = A.extract(G, r.data); } catch (e) { la = null; } O.arr[it[1]] = la; }
        c.width = c.height = 1; tick(); return lane(w);
      }, function (e) { c.width = c.height = 1; throw my !== gen ? CANCEL : e; });
    }
    return Promise.all(ws.map(lane)).then(function () {
      return out.map(function (O) {
        var arr = []; if (O.wa) O.txt.forEach(function (tx, gi) { var nl = tx.split('\n').length, la = O.arr[gi]; for (var k = 0; k < nl; k++) arr.push(la && la[k] || null); });
        return { text: O.txt.join('\n'), arrows: O.wa ? arr : null };
      });
    });
  }
  function pass(img, kind, t) { var ps = { img: img, kind: kind, lines: t.text.split('\n') }; if (t.arrows) ps.lineArrows = t.arrows; return ps; }
  var CANCEL = { cancel: true };
  /* files：File[]；opt：{ onProgress(p 0–1, phase), more(passes)→true 要補第 3 種讀法, cancelled()→true 就停, imgBase（照片編號從幾開始）, workers }
   * rd/sius-100：worker 池（解碼／切段跟 worker 載入同時做）；讀法順序跟以前一樣（照片 1 的各種讀法、照片 2 …，補讀的 0.8 倍分段最後）。
   * 回傳 { passes:[{ img, kind, lines }], n }；取消時 reject { cancel:true } */
  function run(files, opt) {
    opt = opt || {}; var prog = opt.onProgress || function () {}, grays = [], nf = files.length, base0 = opt.imgBase || 0, my = gen;
    var partDone = 0, partTotal = 1, phaseLo = 0.08, phaseHi = 0.99;
    var tick = function () { partDone++; prog(Math.min(0.99, phaseLo + (phaseHi - phaseLo) * partDone / Math.max(1, partTotal)), 'read'); };
    prog(0.02, 'load');
    var poolP = getPool(opt.workers || nPool(), function (m) { if (m && m.status && /load|init/i.test(m.status)) prog(0.02 + 0.06 * (m.progress || 0), 'load'); }); quiet(poolP);
    var jobs = [], k = 0;
    function prep() {
      if (k >= nf) return Promise.resolve();
      if (my !== gen || (opt.cancelled && opt.cancelled())) return Promise.reject(CANCEL);
      var idx = k++;
      var tq = root.performance ? performance.now() : 0;
      return fileToGray(files[idx]).then(function (G) { grays[idx] = G; var tq2 = root.performance ? performance.now() : 0; var PL = I.plan(G); if (root.__wrTL) root.__wrTL.push({ e: 'main', k: 'fbDecode' + idx, t0: Math.round(tq), t1: Math.round(tq2) }, { e: 'main', k: 'fbPlan' + idx, t0: Math.round(tq2), t1: Math.round(performance.now()) }); PL.passes.forEach(function (p) { jobs.push({ img: base0 + idx, kind: p.kind, parts: p.parts }); }); }).then(prep);
    }
    return Promise.all([poolP, prep()]).then(function (r) {
      var ws = r[0]; partTotal = 0; jobs.forEach(function (j) { partTotal += j.parts.length; }); phaseHi = 0.6;
      return readJobs(ws, jobs, tick, opt).then(function (ts) {
        var passes = ts.map(function (t, ji) { return pass(jobs[ji].img, jobs[ji].kind, t); }); jobs = null;
        if (!opt.more || !opt.more(passes)) return passes;
        if (opt.noMore) return passes; // rd/sius-100：回放 24 張實測，備援的 0.8 倍補讀沒有多讀對任何一發（拿掉：答對 1685→1686、錯誤綠 6→6），省下約 1/3 的備援時間
        prog(0.6, 'more');
        var more = grays.map(function (G, idx) { return { img: base0 + idx, kind: 'strips08', parts: I.plan(G, { mult: 0.8 }).passes[0].parts }; });
        grays = []; partDone = 0; partTotal = 0; more.forEach(function (j) { partTotal += j.parts.length; }); phaseLo = 0.6; phaseHi = 0.99;
        return readJobs(ws, more, tick, opt).then(function (t2) { t2.forEach(function (t, ji) { passes.push(pass(more[ji].img, 'strips08', t)); }); return passes; });
      });
    }).then(function (passes) { grays = null; prog(1, 'done'); return { passes: passes, n: nf }; }, function (e) { grays = null; throw e; });
  }
  root.WRSiusOCR = { run: run, stop: stop, getWorker: getWorker, fileToGray: fileToGray, VENDOR: VENDOR, CFG: CFG, nPool: nPool };
})(typeof window !== 'undefined' ? window : this);
