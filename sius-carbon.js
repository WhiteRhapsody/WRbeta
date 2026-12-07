/* 碳引擎（Carbon Engine）主入口（window.WRSiusCarbon）— 第 2 段：幾何展開 + 雙軌非 CTC/CTC 辨識 + 現行燈號
 * v3.7.1：取自反重 Carbon 本機分支 ag/carbon-engine 10a5330（碳引擎 v2，2.0.0-carbon）。App 版只加兩處：
 *   (1) opt.onProgress(p, phase) 進度回報（不改辨識邏輯）；(2) 載入時不自動預熱（App 在排入照片時才叫 warm，免得每次開 App 都下載 15 MB 模型）。 */
(function (root) {
  'use strict';
  var VERSION = '2.0.0-carbon';
  var _topRunGen = 0;
  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }

  function decodeToGray(file, maxPx) {
    var cap = maxPx || 4800000;
    function draw(bm, w, h) {
      var k = Math.min(1, Math.sqrt(cap / Math.max(1, w * h)));
      var W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
      var cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : document.createElement('canvas');
      cv.width = W; cv.height = H;
      var cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(bm, 0, 0, W, H);
      var id = cx.getImageData(0, 0, W, H), d = id.data, n = W * H, g = new Uint8Array(n);
      for (var i = 0, j = 0; i < n; i++, j += 4) {
        g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      }
      cv.width = cv.height = 1;
      return { g: g, w: W, h: H, origW: w, origH: h, scale: k };
    }
    if (typeof root.createImageBitmap === 'function') {
      return root.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) {
        try { return draw(bm, bm.width, bm.height); }
        finally { if (bm && bm.close) bm.close(); }
      });
    }
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        try { res(draw(im, im.naturalWidth, im.naturalHeight)); }
        catch (e) { rej(e); }
        finally { URL.revokeObjectURL(u); }
      };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('decode-failed')); };
      im.src = u;
    });
  }

  function makeCancelErr() { var e = new Error('carbon-cancelled'); e.cancel = true; return e; }

  function warm(opt) {
    var R = root.WRCarbonRec;
    if (R && R.ensureSessions) return R.ensureSessions(opt).catch(function () { return null; });
    return Promise.resolve(null);
  }

  function stop(forceTerminate) {
    _topRunGen++;
    var R = root.WRCarbonRec;
    if (R && R.stop) R.stop(forceTerminate);
  }

  function dispose() {
    _topRunGen++;
    var R = root.WRCarbonRec;
    if (R && R.disposeSessions) R.disposeSessions();
  }

  function run(files, opt) {
    opt = opt || {};
    var myGen = ++_topRunGen;
    var t0 = now(), G = root.WRCarbonGeom, R = root.WRCarbonRec;
    var pg = typeof opt.onProgress === 'function' ? function (p, ph) { try { opt.onProgress(p, ph); } catch (e) {} } : function () {};
    pg(0.02, 'load');
    var decodeT0 = now();
    var isAborted = function () {
      return myGen !== _topRunGen || (opt.signal && opt.signal.aborted) || (typeof opt.cancelled === 'function' && opt.cancelled());
    };
    if (isAborted()) return Promise.reject(makeCancelErr());

    // 預熱 ORT Session 與影像解碼＋幾何展開完全並行
    var sessP = (R && R.ensureSessions) ? R.ensureSessions(opt) : Promise.resolve(null);

    return Promise.all([
      Promise.all((files || []).map(function (f) { return decodeToGray(f, opt.maxPx); })).then(function (grays) {
        if (isAborted()) { grays.length = 0; throw makeCancelErr(); }
        var dMs = now() - decodeT0;
        var gT0 = now();
        var pRes = grays.map(function (gr, idx) {
          if (isAborted()) throw makeCancelErr();
          var out = G.processPhoto(gr, idx, { keepStrips: !!(R && R.recognizeSheet) });
          gr.g = null; // 立即釋放大張灰階像素緩衝，降低手機記憶體峰值
          return out;
        });
        grays.length = 0;
        pg(0.3, 'geom');
        return { photoRes: pRes, decodeMs: dMs, geomMs: now() - gT0 };
      }),
      sessP
    ]).then(function (pair) {
      var photoRes = pair[0].photoRes;
      var decodeMs = pair[0].decodeMs;
      var geomMs = pair[0].geomMs;
      if (isAborted()) {
        photoRes.forEach(function (p) { (p.rows || []).forEach(function (r) { delete r.normStrip; }); });
        throw makeCancelErr();
      }

      if (!R || !R.recognizeSheet) {
        var mergeRes = G.alignSheet(photoRes, opt);
        return {
          version: VERSION,
          shots: mergeRes.shots || [],
          alignSummary: mergeRes.summary || {},
          timing: { decodeMs: Math.round(decodeMs), geomMs: Math.round(geomMs), totalMs: Math.round(now() - t0) }
        };
      }

      var recOpt = {};
      Object.keys(opt).forEach(function (k) { recOpt[k] = opt[k]; });
      recOpt.cancelled = isAborted;

      return R.recognizeSheet(photoRes, recOpt).then(function (recOut) {
        var shots = recOut.shots || [];
        var nSighter = shots.filter(function (q) { return q.s === 1; }).length;
        var nMatch = shots.filter(function (q) { return q.s === 0; }).length;
        var nValidSubs = (recOut.subs || []).filter(function (x) { return x != null; }).length;

        return {
          version: VERSION,
          targetId: recOut.targetId,
          intSheet: recOut.intSheet,
          shots: shots,
          subs: recOut.subs || [],
          total: recOut.total || null,
          photos: photoRes.map(function (p) {
            return {
              photoIndex: p.photoIndex,
              rotDeg: p.rotDeg,
              nShotRows: (p.rows || []).filter(function (r) { return r.kind === 'shot'; }).length,
              nNonShotRows: (p.rows || []).filter(function (r) { return r.kind !== 'shot' && r.kind !== 'noise'; }).length,
              ms: Math.round(p.ms || 0)
            };
          }),
          alignSummary: {
            nSighter: nSighter,
            nMatch: nMatch,
            nTotalShots: shots.length,
            nSubtotalsRead: nValidSubs,
            hasTotalRead: recOut.total != null ? 1 : 0,
            nonShotCounts: recOut.nonShotCounts || {},
            photoRanges: recOut.photoRanges || []
          },
          timing: {
            mode: recOut.recTiming ? recOut.recTiming.mode : '',
            totalWorkers: recOut.recTiming ? recOut.recTiming.totalWorkers : 0,
            decodeMs: Math.round(decodeMs),
            geomMs: Math.round(geomMs),
            ortLoadMs: recOut.recTiming ? recOut.recTiming.ortLoadMs : 0,
            nnInferMs: recOut.recTiming ? recOut.recTiming.nnInferMs : 0,
            nParseqCrops: recOut.recTiming ? recOut.recTiming.nParseqCrops : 0,
            nCrnnCrops: recOut.recTiming ? recOut.recTiming.nCrnnCrops : 0,
            totalMs: Math.round(now() - t0)
          }
        };
      });
    });
  }

  // 瀏覽器載入時非同步背景預熱 Worker 池（與現行 PWA 引擎 warm() 機制相同）
  if (typeof window !== 'undefined' && !root.__CARBON_NO_PREWARM && root.WR_CARBON_AUTOWARM) { // v3.7.1：App 預設不自動預熱
    setTimeout(function () { warm(); }, 0);
  }

  var api = { VERSION: VERSION, run: run, warm: warm, stop: stop, dispose: dispose, decodeToGray: decodeToGray };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WRSiusCarbon = api;
})(typeof window !== 'undefined' ? window : this);
