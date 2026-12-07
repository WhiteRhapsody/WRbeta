/* 碳引擎（Carbon Engine）第 2 段：雙軌神經網路讀字辨識、序號＋小計跨照拼接、ISSF 幾何自檢與現行燈號模組
 * - 主線（Mainline）：PARSeq-Tiny（Apache-2.0，非 CTC 注意力解碼）
 * - 後備（Backup）：Mindee docTR CRNN-MobileNetV3-Small（Apache-2.0）
 * - 欄位輔助分類器：Carbon-SlotNet（8 向箭頭 + 負號 '-' + 內十 '*' + 試射 'P'）
 * - 執行環境：唯讀共用 ../vendor/ppocr/ort.wasm.min.js 與 ort-wasm-simd-threaded.wasm
 */
(function (root) {
  'use strict';

  var PARSEQ_CHARSET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
  var DOCTR_VOCAB = PARSEQ_CHARSET + 'àâéèêëîïôùûüçÀÂÉÈÊËÎÏÔÙÛÜÇ°£€¥¢฿';
  var PARSEQ_EOS = 0;
  var DOCTR_BLANK = 126;
  var ARROW_DIRS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'];

  // ISSF 2026 靶面幾何常數（用於自我抓錯與 V-b 核對，獨立實作於 carbon 內）
  var ISSF_TARGETS = {
    ap10: { pellet: 4.5, r10: 11.5, r1: 155.5, innerMode: 'ring', innerDiam: 5.0 },
    ar10: { pellet: 4.5, r10: 0.5, r1: 45.5, innerMode: 'dotShotOut', innerDiam: 0.5 }
  };

  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function scoreISSF(targetId, x, y) {
    var T = ISSF_TARGETS[targetId] || ISSF_TARGETS.ap10;
    var rPel = T.pellet * 0.5;
    var d = Math.sqrt(x * x + y * y);
    var w = (T.r1 - T.r10) / 18.0;
    var ring = 0;
    for (var k = 10; k >= 1; k--) {
      var rk = T.r10 * 0.5 + (10 - k) * w;
      if (d <= rk + rPel + 1e-9) { ring = k; break; }
    }
    var dec = 0;
    if (ring > 0) {
      var R10 = T.r10 * 0.5 + rPel;
      var raw = 10.0 + (R10 - d) / w;
      dec = Math.floor(raw * 10.0 + 1e-7) / 10.0;
      if (dec > 10.9) dec = 10.9;
      if (dec < ring) dec = ring;
    }
    var inner = T.innerMode === 'ring'
      ? (d <= T.innerDiam * 0.5 + rPel + 1e-9)
      : (d + T.innerDiam * 0.5 <= rPel + 1e-9);
    // 檢查落點是否壓在環線或內十線 ±0.06mm 極窄臨界帶
    var nearBoundary = false;
    for (var e = -1; e <= 1; e += 2) {
      var d2 = Math.max(0, d + e * 0.06);
      var r2 = 0;
      for (var k2 = 10; k2 >= 1; k2--) {
        if (d2 <= T.r10 * 0.5 + (10 - k2) * w + rPel + 1e-9) { r2 = k2; break; }
      }
      var in2 = T.innerMode === 'ring'
        ? (d2 <= T.innerDiam * 0.5 + rPel + 1e-9)
        : (d2 + T.innerDiam * 0.5 <= rPel + 1e-9);
      if (r2 !== ring || (ring === 10 && in2 !== inner)) nearBoundary = true;
    }
    return { d: d, ring: ring, dec: Math.round(dec * 10) / 10, inner: inner, nearBoundary: nearBoundary };
  }

  // 8 方向箭頭與 (X, Y) 相容性檢查（扇區門檻 11.2°，留 ±0.6° 容差，離心 < 0.45mm 免檢）
  function dirOfXY(x, y) {
    var a = Math.atan2(y, x) * 180 / Math.PI;
    if (a < 0) a += 360;
    var ax = Math.round(a / 90) % 4;
    var dev = Math.abs(a - Math.round(a / 90) * 90);
    if (dev < 11.2) return ARROW_DIRS[ax * 2];
    return ARROW_DIRS[(Math.floor(a / 90) % 4) * 2 + 1];
  }

  function arrowCompat(x, y, dir) {
    if (!dir || x == null || y == null || !isFinite(x) || !isFinite(y)) return true;
    var r = Math.sqrt(x * x + y * y);
    if (r < 0.45) return true;
    if (dirOfXY(x, y) === dir) return true;
    var ang = Math.atan2(y, x);
    for (var s = -1; s <= 1; s += 2) {
      var a2 = ang + s * (0.65 * Math.PI / 180);
      if (dirOfXY(r * Math.cos(a2), r * Math.sin(a2)) === dir) return true;
    }
    return false;
  }

  // ---------- ONNX Runtime Web 多工 Worker 池（支援 2~6 Workers 動態伸縮、預熱、取消中斷與安全回收） ----------
  var _sessionsP = null;
  var _activePool = null;
  var _inFlightJobs = 0;
  var _runGen = 0;

  function isCancelledErr(e) { return !!(e && (e.cancel || e.name === 'AbortError' || e.message === 'carbon-cancelled')); }
  function makeCancelErr() { var e = new Error('carbon-cancelled'); e.cancel = true; return e; }

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = res;
      s.onerror = function () { rej(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function buildWorkerSource() {
    return [
      "'use strict';",
      "var PARSEQ_CHARSET = " + JSON.stringify(PARSEQ_CHARSET) + ";",
      "var DOCTR_VOCAB = " + JSON.stringify(DOCTR_VOCAB) + ";",
      "var ARROW_DIRS = " + JSON.stringify(ARROW_DIRS) + ";",
      "var PARSEQ_EOS = 0, DOCTR_BLANK = 126;",
      softmaxRow.toString(),
      decodeParseqBatch.toString(),
      decodeCrnnBatch.toString(),
      "var sessMap = {};",
      "function runU8_128(session, u8, N, BS) {",
      "  if (!N) return Promise.resolve([]);",
      "  var results = [], idx = 0, stride = 32 * 128;",
      "  var fbuf = new Float32Array(BS * stride);",
      "  function next() {",
      "    if (idx >= N) return Promise.resolve(results);",
      "    var end = Math.min(N, idx + BS), curB = end - idx, len = curB * stride;",
      "    var view = curB === BS ? fbuf : new Float32Array(len);",
      "    var srcOff = idx * stride;",
      "    for (var i = 0; i < len; i++) view[i] = u8[srcOff + i] * (1.0 / 255.0);",
      "    var feeds = {};",
      "    feeds[session.inputNames[0]] = new self.ort.Tensor('float32', view, [curB, 1, 32, 128]);",
      "    return session.run(feeds).then(function (outMap) {",
      "      var tOut = outMap[session.outputNames[0]], dims = tOut.dims;",
      "      var dec = dims[2] === 95 ? decodeParseqBatch(tOut.data, dims[0], dims[1], dims[2]) : decodeCrnnBatch(tOut.data, dims[0], dims[1], dims[2]);",
      "      for (var j = 0; j < dec.length; j++) results.push(dec[j]);",
      "      idx = end;",
      "      return next();",
      "    });",
      "  }",
      "  return next();",
      "}",
      "function runU8_Slot64(session, u8, N, BS) {",
      "  if (!N) return Promise.resolve([]);",
      "  var results = [], idx = 0, stride = 32 * 64;",
      "  var fbuf = new Float32Array(BS * stride);",
      "  function next() {",
      "    if (idx >= N) return Promise.resolve(results);",
      "    var end = Math.min(N, idx + BS), curB = end - idx, len = curB * stride;",
      "    var view = curB === BS ? fbuf : new Float32Array(len);",
      "    var srcOff = idx * stride;",
      "    for (var i = 0; i < len; i++) view[i] = u8[srcOff + i] * (1.0 / 255.0);",
      "    var feeds = {};",
      "    feeds[session.inputNames[0]] = new self.ort.Tensor('float32', view, [curB, 1, 32, 64]);",
      "    return session.run(feeds).then(function (outMap) {",
      "      var dArr = outMap.arrow.data, dMin = outMap.minus.data, dStr = outMap.star.data, dP = outMap.p.data;",
      "      for (var b = 0; b < curB; b++) {",
      "        var smA = softmaxRow(dArr, b * 9, 9), smM = softmaxRow(dMin, b * 2, 2), smS = softmaxRow(dStr, b * 2, 2), smP = softmaxRow(dP, b * 2, 2);",
      "        var vx = 0, vy = 0;",
      "        for (var ak = 0; ak < 8; ak++) { var ang = ak * (Math.PI / 4); vx += smA.probs[ak] * Math.cos(ang); vy += smA.probs[ak] * Math.sin(ang); }",
      "        results.push({ arrowDir: smA.idx < 8 ? ARROW_DIRS[smA.idx] : null, arrowProb: smA.idx < 8 ? smA.prob : 0, arrowVx: vx, arrowVy: vy, minusProb: smM.probs[1], starProb: smS.probs[1], pProb: smP.probs[1] });",
      "      }",
      "      idx = end;",
      "      return next();",
      "    });",
      "  }",
      "  return next();",
      "}",
      "self.onmessage = function (ev) {",
      "  var d = ev.data || {}, id = d.id;",
      "  if (d.cmd === 'init') {",
      "    try {",
      "      if (!self.ort) importScripts(d.ortDir + 'ort.wasm.min.js');",
      "      self.ort.env.wasm.wasmPaths = d.ortDir;",
      "      self.ort.env.wasm.numThreads = 1;",
      "      self.ort.env.wasm.proxy = false;",
      "      self.ort.env.logLevel = 'error';",
      "      var so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };",
      "      var ps = d.models.map(function (m) {",
      "        return self.ort.InferenceSession.create(m.url, so).then(function (s) { sessMap[m.key] = s; });",
      "      });",
      "      Promise.all(ps).then(function () { self.postMessage({ id: id, ok: true }); }, function (e) { self.postMessage({ id: id, ok: false, err: String(e && e.message || e) }); });",
      "    } catch (e) { self.postMessage({ id: id, ok: false, err: String(e && e.message || e) }); }",
      "  } else if (d.cmd === 'runParseq') {",
      "    var u8p = d.nText ? new Uint8Array(d.buf128) : null;",
      "    runU8_128(sessMap.parseq, u8p, d.nText || 0, 16).then(function (r1) { self.postMessage({ id: id, ok: true, parseqOut: r1 }); }, function (e) { self.postMessage({ id: id, ok: false, err: String(e && e.message || e) }); });",
      "  } else if (d.cmd === 'runCrnnSlot') {",
      "    var u8c = d.nText ? new Uint8Array(d.buf128) : null;",
      "    var u8s = d.nSlot ? new Uint8Array(d.buf64) : null;",
      "    runU8_128(sessMap.crnn, u8c, d.nText || 0, 64).then(function (r2) {",
      "      return runU8_Slot64(sessMap.slot, u8s, d.nSlot || 0, 64).then(function (r3) { self.postMessage({ id: id, ok: true, crnnOut: r2, slotOut: r3 }); });",
      "    }).catch(function (e) { self.postMessage({ id: id, ok: false, err: String(e && e.message || e) }); });",
      "  }",
      "};"
    ].join('\n');
  }

  function spawnOrtWorker(blobUrl, ortDir, models) {
    return new Promise(function (res, rej) {
      var w = new Worker(blobUrl);
      var seq = 1, pending = {}, closed = false;
      w.onmessage = function (ev) {
        var d = ev.data || {}, cb = pending[d.id];
        if (!cb) return;
        delete pending[d.id];
        if (d.ok) cb.res(d);
        else cb.rej(new Error(d.err || 'worker-err'));
      };
      w.onerror = function (ev) {
        var err = new Error('worker-onerror: ' + (ev && ev.message || 'unknown'));
        Object.keys(pending).forEach(function (k) { var cb = pending[k]; delete pending[k]; cb.rej(err); });
        rej(err);
      };
      function call(msg, transfer) {
        if (closed) return Promise.reject(makeCancelErr());
        return new Promise(function (r2, j2) {
          var id = seq++;
          pending[id] = { res: r2, rej: j2 };
          msg.id = id;
          w.postMessage(msg, transfer || []);
        });
      }
      function terminate() {
        if (closed) return;
        closed = true;
        var err = makeCancelErr();
        Object.keys(pending).forEach(function (k) { var cb = pending[k]; delete pending[k]; cb.rej(err); });
        try { w.terminate(); } catch (_) {}
      }
      call({ cmd: 'init', ortDir: ortDir, models: models }).then(function () {
        res({ worker: w, call: call, terminate: terminate });
      }, function (e) {
        terminate();
        rej(e);
      });
    });
  }

  function disposeSessions() {
    var pool = _activePool;
    _activePool = null;
    _sessionsP = null;
    if (pool) {
      (pool.allWorkers || []).forEach(function (w) { try { w.terminate(); } catch (_) {} });
      if (pool.mode === 'main') {
        ['parseq', 'crnn', 'slot'].forEach(function (k) {
          if (pool[k] && pool[k].release) { try { pool[k].release(); } catch (_) {} }
        });
      }
    }
  }

  function stopInference(forceTerminate) {
    _runGen++;
    // 若取消時仍有推論執行中，立即終止繁忙 Worker 以零延遲回收 CPU 與 WASM 記憶體
    if (forceTerminate || _inFlightJobs > 0) {
      disposeSessions();
    }
  }

  function computeWorkerPlan(opt) {
    opt = opt || {};
    var devMem = (root.navigator && root.navigator.deviceMemory) || 0;
    var isLow = !!(opt.lowMemory || (opt.maxWorkers && opt.maxWorkers <= 2) || (devMem > 0 && devMem <= 3));
    var hw = (root.navigator && navigator.hardwareConcurrency) || 4;
    // 8 核環境預設開 6 Workers (5 PARSeq + 1 CRNN/Slot)：省去 2 份 WASM 冷啟動編譯並留 2 核給主執行緒幾何展開零爭搶
    var autoW = hw >= 8 ? 6 : clamp(hw, 2, 6);
    var totalW = opt.maxWorkers ? clamp(Math.floor(opt.maxWorkers), 2, 8) : (isLow ? 2 : autoW);
    var nCrnnW = (totalW >= 4 && totalW <= 5) ? 2 : 1;
    var nParseqW = Math.max(1, totalW - nCrnnW);
    return { totalW: nParseqW + nCrnnW, nParseqW: nParseqW, nCrnnW: nCrnnW };
  }

  function ensureMainSessions(ortDir, modelDir) {
    return (root.ort ? Promise.resolve() : loadScript(ortDir + 'ort.wasm.min.js')).then(function () {
      var ort = root.ort;
      if (!ort || !ort.InferenceSession) throw new Error('ort-unavailable');
      ort.env.wasm.wasmPaths = ortDir;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.logLevel = 'error';
      var so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      return Promise.all([
        ort.InferenceSession.create(modelDir + 'carbon_parseq.onnx', so),
        ort.InferenceSession.create(modelDir + 'carbon_crnn.onnx', so),
        ort.InferenceSession.create(modelDir + 'carbon_slot.onnx', so)
      ]).then(function (arr) {
        var pool = { mode: 'main', totalWorkers: 0, ort: ort, parseq: arr[0], crnn: arr[1], slot: arr[2] };
        _activePool = pool;
        return pool;
      });
    });
  }

  function ensureSessions(opt) {
    opt = opt || {};
    var plan = computeWorkerPlan(opt);
    if (_sessionsP && _activePool && !opt.forceMainThread) {
      // 若外部明確指定不同的 maxWorkers / lowMemory（如第 4 段切換至 2-Worker 低記憶體模式），先乾淨回收舊池再重建
      if ((opt.maxWorkers || opt.lowMemory) && _activePool.totalWorkers !== plan.totalW) {
        disposeSessions();
      }
    }
    if (_sessionsP) return _sessionsP;

    var ortDir = opt.ortDir || new URL('../vendor/ppocr/', root.location.href).href;
    var modelDir = opt.modelDir || new URL('./models/', root.location.href).href;

    if (typeof Worker === 'function' && typeof Blob === 'function' && root.URL && URL.createObjectURL && !opt.forceMainThread) {
      var blobUrl = URL.createObjectURL(new Blob([buildWorkerSource()], { type: 'text/javascript' }));
      var wPromises = [];
      for (var wi = 0; wi < plan.nParseqW; wi++) {
        wPromises.push(spawnOrtWorker(blobUrl, ortDir, [{ key: 'parseq', url: modelDir + 'carbon_parseq.onnx' }]));
      }
      for (var ci = 0; ci < plan.nCrnnW; ci++) {
        wPromises.push(spawnOrtWorker(blobUrl, ortDir, [
          { key: 'crnn', url: modelDir + 'carbon_crnn.onnx' },
          { key: 'slot', url: modelDir + 'carbon_slot.onnx' }
        ]));
      }
      _sessionsP = Promise.all(wPromises).then(function (ws) {
        URL.revokeObjectURL(blobUrl);
        var pool = {
          mode: 'workers:' + ws.length,
          totalWorkers: ws.length,
          wParseqList: ws.slice(0, plan.nParseqW),
          wCrnnList: ws.slice(plan.nParseqW),
          allWorkers: ws
        };
        _activePool = pool;
        return pool;
      }).catch(function () {
        URL.revokeObjectURL(blobUrl);
        return ensureMainSessions(ortDir, modelDir);
      }).catch(function (e) {
        _sessionsP = null;
        throw e;
      });
      return _sessionsP;
    }

    _sessionsP = ensureMainSessions(ortDir, modelDir).catch(function (e) {
      _sessionsP = null;
      throw e;
    });
    return _sessionsP;
  }

  // ---------- 與 Python 訓練 100% 對齊之欄位裁切與前處理 ----------
  function placeCrop32x128(strip, xa, xb, dstFloat, batchIdx) {
    var W = 384, H = 32;
    xa = clamp(Math.round(xa), 0, W - 2);
    xb = clamp(Math.round(xb), xa + 2, W);
    var cw = xb - xa;
    var baseOff = batchIdx * 32 * 128;
    var fillVal = 240.0 / 255.0;
    for (var i = 0; i < 32 * 128; i++) dstFloat[baseOff + i] = fillVal;

    if (cw <= 116) {
      var xOff = 6;
      for (var y = 0; y < H; y++) {
        var isBorder = (y < 2 || y >= 30);
        var srcRow = y * W + xa;
        var dstRow = baseOff + y * 128 + xOff;
        for (var x = 0; x < cw; x++) {
          var v = strip[srcRow + x];
          if (isBorder && v < 215) v = 215;
          dstFloat[dstRow + x] = v / 255.0;
        }
      }
    } else {
      var outW = 116;
      for (var y2 = 0; y2 < H; y2++) {
        var isB2 = (y2 < 2 || y2 >= 30);
        var sR0 = y2 * W;
        var dR0 = baseOff + y2 * 128 + 6;
        for (var dx = 0; dx < outW; dx++) {
          var sx = xa + (dx + 0.5) * (cw / outW) - 0.5;
          var sx0 = clamp(Math.floor(sx), xa, xb - 1);
          var sx1 = Math.min(xb - 1, sx0 + 1);
          var fx = Math.max(0, sx - sx0);
          var v2 = strip[sR0 + sx0] * (1 - fx) + strip[sR0 + sx1] * fx;
          if (isB2 && v2 < 215) v2 = 215;
          dstFloat[dR0 + dx] = v2 / 255.0;
        }
      }
    }
  }

  function placeCrop32x64(strip, xa, xb, dstFloat, batchIdx) {
    var W = 384, H = 32;
    xa = clamp(Math.round(xa), 0, W - 2);
    xb = clamp(Math.round(xb), xa + 2, W);
    var cw = xb - xa;
    var baseOff = batchIdx * 32 * 64;
    var fillVal = 240.0 / 255.0;
    for (var i = 0; i < 32 * 64; i++) dstFloat[baseOff + i] = fillVal;

    if (cw <= 56) {
      var xOff = (64 - cw) >> 1;
      for (var y = 0; y < H; y++) {
        var isBorder = (y < 2 || y >= 30);
        var srcRow = y * W + xa;
        var dstRow = baseOff + y * 64 + xOff;
        for (var x = 0; x < cw; x++) {
          var v = strip[srcRow + x];
          if (isBorder && v < 215) v = 215;
          dstFloat[dstRow + x] = v / 255.0;
        }
      }
    } else {
      var outW = 56;
      for (var y2 = 0; y2 < H; y2++) {
        var isB2 = (y2 < 2 || y2 >= 30);
        var sR0 = y2 * W;
        var dR0 = baseOff + y2 * 64 + 4;
        for (var dx = 0; dx < outW; dx++) {
          var sx = xa + (dx + 0.5) * (cw / outW) - 0.5;
          var sx0 = clamp(Math.floor(sx), xa, xb - 1);
          var sx1 = Math.min(xb - 1, sx0 + 1);
          var fx = Math.max(0, sx - sx0);
          var v2 = strip[sR0 + sx0] * (1 - fx) + strip[sR0 + sx1] * fx;
          if (isB2 && v2 < 215) v2 = 215;
          dstFloat[dR0 + dx] = v2 / 255.0;
        }
      }
    }
  }

  function findSubValBounds(strip) {
    var W = 384;
    var core = new Float64Array(W);
    for (var y = 8; y < 24; y++) {
      var ro = y * W;
      for (var x = 0; x < W; x++) core[x] += Math.max(0, 215 - strip[ro + x]);
    }
    var bestX = 92, bestV = 1e18;
    for (var cx = 70; cx < 110; cx++) {
      var v = 0;
      for (var d = -3; d <= 3; d++) v += core[cx + d];
      if (v < bestV) { bestV = v; bestX = cx; }
    }
    return [bestX, 236];
  }

  // ---------- Softmax 與序列解碼 ----------
  function softmaxRow(logits, offset, len) {
    var mx = -1e18;
    for (var i = 0; i < len; i++) {
      var v = logits[offset + i];
      if (v > mx) mx = v;
    }
    var sum = 0;
    var probs = new Float32Array(len);
    for (i = 0; i < len; i++) {
      var e = Math.exp(logits[offset + i] - mx);
      probs[i] = e;
      sum += e;
    }
    var bestI = 0, bestP = 0, secP = 0;
    for (i = 0; i < len; i++) {
      var p = probs[i] / sum;
      probs[i] = p;
      if (p > bestP) { secP = bestP; bestP = p; bestI = i; }
      else if (p > secP) { secP = p; }
    }
    return { idx: bestI, prob: bestP, margin: bestP - secP, probs: probs };
  }

  function decodeParseqBatch(data, B, maxLen, V) {
    var out = [];
    for (var b = 0; b < B; b++) {
      var chars = '', minP = 1.0, minM = 1.0, nCh = 0;
      for (var t = 0; t < maxLen; t++) {
        var sm = softmaxRow(data, (b * maxLen + t) * V, V);
        if (sm.idx === PARSEQ_EOS || sm.idx >= 95) break;
        chars += PARSEQ_CHARSET.charAt(sm.idx - 1);
        if (sm.prob < minP) minP = sm.prob;
        if (sm.margin < minM) minM = sm.margin;
        nCh++;
      }
      out.push({ text: chars, conf: nCh ? minP : 0, margin: nCh ? minM : 0 });
    }
    return out;
  }

  function decodeCrnnBatch(data, B, T, V) {
    var out = [];
    for (var b = 0; b < B; b++) {
      var chars = '', minP = 1.0, minM = 1.0, nCh = 0, prev = -1;
      for (var t = 0; t < T; t++) {
        var sm = softmaxRow(data, (b * T + t) * V, V);
        if (sm.idx !== DOCTR_BLANK && sm.idx !== prev) {
          chars += DOCTR_VOCAB.charAt(sm.idx);
          if (sm.prob < minP) minP = sm.prob;
          if (sm.margin < minM) minM = sm.margin;
          nCh++;
        }
        prev = sm.idx;
      }
      out.push({ text: chars, conf: nCh ? minP : 0, margin: nCh ? minM : 0 });
    }
    return out;
  }

  function runBatched128(ort, session, items, chunkSize) {
    var N = items.length;
    if (!N) return Promise.resolve([]);
    var BS = chunkSize || 24;
    var results = [];
    var idx = 0;
    function nextChunk() {
      if (idx >= N) return Promise.resolve(results);
      var end = Math.min(N, idx + BS), curB = end - idx;
      var buf = new Float32Array(curB * 32 * 128);
      for (var i = 0; i < curB; i++) {
        var it = items[idx + i];
        placeCrop32x128(it.strip, it.xa, it.xb, buf, i);
      }
      var feeds = {};
      feeds[session.inputNames[0]] = new ort.Tensor('float32', buf, [curB, 1, 32, 128]);
      return session.run(feeds).then(function (outMap) {
        var tOut = outMap[session.outputNames[0]];
        var dims = tOut.dims; // [curB, L, V]
        var decoded = dims[2] === 95
          ? decodeParseqBatch(tOut.data, dims[0], dims[1], dims[2])
          : decodeCrnnBatch(tOut.data, dims[0], dims[1], dims[2]);
        for (var j = 0; j < decoded.length; j++) results.push(decoded[j]);
        idx = end;
        return nextChunk();
      });
    }
    return nextChunk();
  }

  function runBatchedSlot64(ort, session, items, chunkSize) {
    var N = items.length;
    if (!N) return Promise.resolve([]);
    var BS = chunkSize || 64;
    var results = [];
    var idx = 0;
    function nextChunk() {
      if (idx >= N) return Promise.resolve(results);
      var end = Math.min(N, idx + BS), curB = end - idx;
      var buf = new Float32Array(curB * 32 * 64);
      for (var i = 0; i < curB; i++) {
        var it = items[idx + i];
        placeCrop32x64(it.strip, it.xa, it.xb, buf, i);
      }
      var feeds = {};
      feeds[session.inputNames[0]] = new ort.Tensor('float32', buf, [curB, 1, 32, 64]);
      return session.run(feeds).then(function (outMap) {
        var dArr = outMap.arrow.data;
        var dMin = outMap.minus.data;
        var dStr = outMap.star.data;
        var dP = outMap.p.data;
        for (var b = 0; b < curB; b++) {
          var smA = softmaxRow(dArr, b * 9, 9);
          var smM = softmaxRow(dMin, b * 2, 2);
          var smS = softmaxRow(dStr, b * 2, 2);
          var smP = softmaxRow(dP, b * 2, 2);
          var vx = 0, vy = 0;
          for (var ak = 0; ak < 8; ak++) {
            var ang = ak * (Math.PI / 4);
            vx += smA.probs[ak] * Math.cos(ang);
            vy += smA.probs[ak] * Math.sin(ang);
          }
          results.push({
            arrowDir: smA.idx < 8 ? ARROW_DIRS[smA.idx] : null,
            arrowProb: smA.idx < 8 ? smA.prob : 0,
            arrowVx: vx,
            arrowVy: vy,
            minusProb: smM.probs[1],
            starProb: smS.probs[1],
            pProb: smP.probs[1]
          });
        }
        idx = end;
        return nextChunk();
      });
    }
    return nextChunk();
  }

  // ---------- 嚴格欄位語法解析（絕不杜撰數字） ----------
  function parseN(raw) {
    var s = String(raw || '').trim();
    var m = /^(\d{1,2})$/.exec(s);
    if (!m) return null;
    var v = +m[1];
    return (v >= 1 && v <= 99) ? v : null;
  }

  function parseScore(raw) {
    var s = String(raw || '').replace(/\s+/g, '').replace(/,/g, '.');
    if (!s) return null;
    // CRNN (docTR vocab) 常將上標內十 '*' 解碼為 '°'
    var m = /^(10(?:\.\d)?|[0-9](?:\.\d)?)([*+°'"])?([Pp])?$/.exec(s);
    if (!m) return null;
    var d = +m[1];
    if (!isFinite(d) || d < 0 || d > 10.9) return null;
    var hasDec = m[1].indexOf('.') >= 0;
    var star = !!m[2];
    var weakStar = !!(m[2] && m[2] !== '*' && m[2] !== '°');
    if (star && d < 10) return null; // SIUS 只有 10 環以上才可能印內十 '*'
    return {
      d: d,
      in: star ? 1 : 0,
      P: !!m[3],
      decInt: !hasDec,
      weakStar: weakStar
    };
  }

  function parseTime(raw) {
    var s = String(raw || '').replace(/\s+/g, '');
    var m = /^([0-5]\d)[:.;]([0-5]\d)[.,](\d{2})$/.exec(s);
    if (!m) return null;
    return {
      t: m[1] + ':' + m[2] + '.' + m[3],
      repairedSep: s.charAt(2) !== ':' || s.charAt(5) !== '.'
    };
  }

  function parseCoord(raw, isX) {
    var s = String(raw || '').replace(/\s+/g, '');
    if (!s) return null;
    var hadSlash = false, slashWarn = false;
    if (isX) {
      if (s.slice(-1) === '/') {
        hadSlash = true;
        s = s.slice(0, -1);
      } else if (/^-?\d{1,2}\.\d{2}[71]$/.test(s)) {
        // 斜線 '/' 偶爾在單一模型被誤讀成尾碼 7 或 1：記錄警告供自檢攔截假綠燈
        slashWarn = true;
        s = s.slice(0, -1);
      }
    } else if (/^[\/|\\]-?\d{1,2}[.,]\d{2}$/.test(s)) {
      // Y 欄左緣緊貼 '/' 斜線右緣時，偶有斜線尖端帶入首字元（'/' 或 '|'）
      s = s.slice(1);
    }
    var m = /^([\-~]?)(-?)(\d{1,2})[.,](\d{2})$/.exec(s);
    if (!m) return null;
    var neg = (m[1] !== '' || m[2] !== '');
    var weakNeg = (m[1] === '~');
    var mag = +(m[3] + '.' + m[4]);
    if (!isFinite(mag) || mag > 85) return null;
    var val = neg ? -mag : mag;
    if (Math.abs(val) < 1e-9) val = 0;
    return {
      val: val,
      neg: neg,
      hadSlash: hadSlash,
      weak: slashWarn || weakNeg || s.indexOf(',') >= 0
    };
  }

  function parseSubOrTot(raw, isTotal) {
    var s = String(raw || '').replace(/\s+/g, '').replace(/,/g, '.');
    var hadStar = s.slice(-1) === '*' || s.slice(-1) === '°';
    var m = isTotal ? /^(\d{1,3}(?:\.\d)?)-(\d{1,2})[*°]?$/.exec(s) : /^(\d{2,3}(?:\.\d)?)-(\d{1,2})[*°]?$/.exec(s);
    if (!m) return null;
    var dec = +m[1], inn = +m[2];
    if (!isFinite(dec) || !isFinite(inn)) return null;
    if (!isTotal && dec < 25) return null; // 10 發小計不可能為 10.2（防止 "105.2" 漏讀 '5' 誤蓋正確值）
    // 10 發小計 (Subtota) 內十數物理上限為 10；若尾端 '*' 被誤讀為 '8'（如 94-3* -> 94-38），修正或拒絕不合理值
    var maxInn = isTotal ? 60 : 10;
    if (inn > maxInn) {
      if (!hadStar && (inn % 10) === 8 && Math.floor(inn / 10) <= maxInn) {
        inn = Math.floor(inn / 10);
      } else {
        return null;
      }
    }
    return { dec: dec, inner: inn, isDec: m[1].indexOf('.') >= 0, hadStar: hadStar };
  }

  // ---------- 單張內序號鎖定與跨照「序號＋小計＋10發間距」拼接 ----------
  function modeOffset(votes) {
    if (!votes.length) return null;
    var map = {}, bestK = null, bestW = -1;
    for (var i = 0; i < votes.length; i++) {
      var k = votes[i].off, w = votes[i].w;
      map[k] = (map[k] || 0) + w;
      if (map[k] > bestW) { bestW = map[k]; bestK = k; }
    }
    return { startN: +bestK, weight: bestW };
  }

  function alignPhotosWithOCR(photoResults, opt) {
    opt = opt || {};
    // 1. 整理每張照片內的非射擊列與射擊列，先鎖定各照片內部「試射 Q vs 正式 M」分界與組內連續發序
    var parsedPhotos = photoResults.map(function (p) {
      var rows = p.rows || [];
      var matchHeaderIdx = -1;
      var firstSubRowOrder = -1;
      var shotItems = [];
      var nonShotItems = [];

      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (r.kind === 'match' && matchHeaderIdx < 0) matchHeaderIdx = i;
        if (r.kind === 'subtotal' && firstSubRowOrder < 0) firstSubRowOrder = i;
        if (r.kind === 'shot') {
          shotItems.push({ rowIdx: i, row: r });
        } else if (r.kind !== 'noise') {
          nonShotItems.push({ rowIdx: i, row: r });
        }
      }

      // 判定每列射擊屬於試射 (s=1) 或正式 (s=0)：
      //   優先用 Match 標題列位置；若照片為 p1 但漏抓 Match 標題（如 S6/p1），結合「分數帶 P / SlotNet pProb」與「第一條 Subtota 往前推 10 發」！
      var splitShotIdx = 0; // shotItems[0 .. splitShotIdx-1] 為試射，[splitShotIdx ..] 為正式
      if (matchHeaderIdx >= 0) {
        for (var si = 0; si < shotItems.length; si++) {
          if (shotItems[si].rowIdx < matchHeaderIdx) splitShotIdx = si + 1;
        }
      } else {
        // 檢查開頭連續幾列帶有試射 'P' 標記（支援第 1 階段僅有 CRNN + SlotNet 之快速預對齊）
        var pVotes = shotItems.map(function (it) {
          var r = it.row, rec = r.rec || {};
          var hasM = rec.scoreM !== undefined;
          var mP = rec.scoreM && rec.scoreM.P ? 1 : 0;
          var bP = rec.scoreB && rec.scoreB.P ? 1 : 0;
          var sP = rec.slotScore && rec.slotScore.pProb > 0.55 ? 1 : 0;
          if (hasM) return (mP + bP + sP) >= 2 ? 1 : 0;
          return ((bP && sP) || (rec.slotScore && rec.slotScore.pProb > 0.78)) ? 1 : 0;
        });
        // 若第一條 Subtota 之前超過 10 發，且前段有明顯 P 標記，則第一條 Subtota 往前推 10 發即為正式賽第 1 發！
        if (firstSubRowOrder >= 0) {
          var shotsBeforeFirstSub = 0;
          for (si = 0; si < shotItems.length; si++) {
            if (shotItems[si].rowIdx < firstSubRowOrder) shotsBeforeFirstSub++;
          }
          var pCountEarly = 0;
          for (si = 0; si < Math.max(0, shotsBeforeFirstSub - 10); si++) pCountEarly += pVotes[si];
          if (shotsBeforeFirstSub > 10 && pCountEarly >= Math.max(2, (shotsBeforeFirstSub - 10) * 0.4)) {
            splitShotIdx = shotsBeforeFirstSub - 10;
          }
        } else {
          // 完全無 Subtota 的純試射／上段照片：依 P 連續區段判定
          var totP = 0;
          for (si = 0; si < pVotes.length; si++) totP += pVotes[si];
          if (totP >= Math.max(2, pVotes.length * 0.6)) splitShotIdx = pVotes.length;
        }
      }

      var qShots = shotItems.slice(0, splitShotIdx);
      var mShots = shotItems.slice(splitShotIdx);

      // 試射段內部發序鎖定：n_k = startQ + k
      var qVotes = [];
      for (var k = 0; k < qShots.length; k++) {
        var rq = qShots[k].row.rec || {};
        if (rq.nM != null && rq.nB != null && rq.nM === rq.nB) {
          qVotes.push({ off: rq.nM - k, w: 3.0 });
        } else {
          if (rq.nM != null) qVotes.push({ off: rq.nM - k, w: 1.2 });
          if (rq.nB != null) qVotes.push({ off: rq.nB - k, w: 1.0 });
        }
      }
      var qMode = modeOffset(qVotes);
      var startQ = qMode ? Math.max(1, qMode.startN) : 1;
      for (k = 0; k < qShots.length; k++) qShots[k].lockedN = startQ + k;

      // 正式賽段內部發序與「相鄰兩條小計間剛好 10 發」鎖定
      // 記錄每條 Subtota 出現在第幾發正式賽之後（localAfterCount, 1-based）
      var mSubs = [];
      for (var ni = 0; ni < nonShotItems.length; ni++) {
        var nr = nonShotItems[ni];
        if (nr.row.kind === 'subtotal' && (matchHeaderIdx < 0 || nr.rowIdx > matchHeaderIdx)) {
          var afterCnt = 0;
          for (var mk = 0; mk < mShots.length; mk++) {
            if (mShots[mk].rowIdx < nr.rowIdx) afterCnt++;
          }
          if (afterCnt > 0) mSubs.push({ afterCnt: afterCnt, row: nr.row, val: nr.row.rec && nr.row.rec.subVal || null });
        }
      }

      // 檢查相鄰兩條小計之間是否剛好 10 發（診斷單張切列完整性）
      var subIntervalsOk = true;
      for (var sj = 1; sj < mSubs.length; sj++) {
        if (mSubs[sj].afterCnt - mSubs[sj - 1].afterCnt !== 10) subIntervalsOk = false;
      }

      // 利用 Subtota 的模 10 約束：(startM - 1 + afterCnt) % 10 === 0
      var mod10Constraint = null;
      if (mSubs.length > 0 && subIntervalsOk) {
        mod10Constraint = ((1 - (mSubs[0].afterCnt % 10)) % 10 + 10) % 10;
      }

      var mVotes = [];
      if (matchHeaderIdx >= 0) {
        // 照片內有明確 Match 標題列 → 給輕量平手破除錨點（不壓過 WRP 非 1 起始發序之多列 OCR 實讀票數）
        mVotes.push({ off: 1, w: 2.2 });
      }
      for (k = 0; k < mShots.length; k++) {
        var rm = mShots[k].row.rec || {};
        var addVote = function (nVal, wgt) {
          var candStart = nVal - k;
          if (candStart < 1 || candStart > 99) return;
          if (mod10Constraint !== null && (candStart % 10) !== mod10Constraint) wgt *= 0.15;
          mVotes.push({ off: candStart, w: wgt });
        };
        if (rm.nM != null && rm.nB != null && rm.nM === rm.nB) {
          addVote(rm.nM, 3.0);
        } else {
          if (rm.nM != null) addVote(rm.nM, 1.3);
          if (rm.nB != null) addVote(rm.nB, 1.0);
        }
      }
      var mMode = modeOffset(mVotes);
      var startM = mMode ? clamp(mMode.startN, 1, 99) : 1;
      for (k = 0; k < mShots.length; k++) mShots[k].lockedN = startM + k;
      for (sj = 0; sj < mSubs.length; sj++) {
        var endShotN = startM - 1 + mSubs[sj].afterCnt;
        mSubs[sj].seriesIdx = Math.round(endShotN / 10) - 1;
      }

      var totals = nonShotItems
        .filter(function (x) { return x.row.kind === 'total'; })
        .map(function (x) { return { row: x.row, val: x.row.rec && x.row.rec.subVal || null }; });

      return {
        photoIndex: p.photoIndex,
        qShots: qShots,
        mShots: mShots,
        mSubs: mSubs,
        totals: totals,
        nonShotItems: nonShotItems,
        startQ: startQ,
        startM: startM,
        subIntervalsOk: subIntervalsOk
      };
    });

    // 2. 跨照小計數值交叉核對：若某張中間照片（無 Match 標題）的 startM 因模糊差了 ±10，用重疊區小計數值 (例如 95-4*) 校正！
    var knownSubs = {}; // seriesIdx -> dec
    parsedPhotos.forEach(function (pp) {
      if (pp.qShots.length > 0 || pp.totals.length > 0) {
        pp.mSubs.forEach(function (sb) {
          if (sb.seriesIdx >= 0 && sb.seriesIdx < 10 && sb.val && sb.val.dec != null) {
            knownSubs[sb.seriesIdx] = sb.val.dec;
          }
        });
      }
    });
    parsedPhotos.forEach(function (pp) {
      if (pp.qShots.length === 0 && pp.totals.length === 0 && pp.mSubs.length > 0) {
        var bestShift = 0, bestHits = -1;
        [-20, -10, 0, 10, 20].forEach(function (shift) {
          var sM = pp.startM + shift;
          if (sM < 1 || sM + pp.mShots.length - 1 > 65) return;
          var hits = 0;
          pp.mSubs.forEach(function (sb) {
            var sIdx = Math.round((sM - 1 + sb.afterCnt) / 10) - 1;
            if (sb.val && knownSubs[sIdx] != null && Math.abs(knownSubs[sIdx] - sb.val.dec) < 1e-6) hits += 2;
          });
          if (shift === 0) hits += 1; // 平手時維持原發序投票結果
          if (hits > bestHits) { bestHits = hits; bestShift = shift; }
        });
        if (bestShift !== 0) {
          pp.startM += bestShift;
          pp.mShots.forEach(function (it, k) { it.lockedN = pp.startM + k; });
          pp.mSubs.forEach(function (sb) { sb.seriesIdx = Math.round((pp.startM - 1 + sb.afterCnt) / 10) - 1; });
        }
      }
    });

    // 3. 彙整全單小計槽位 (0..5) 與總分槽位，並合併每個 (s, n) 的跨照實例
    var slotMap = {}; // key = s + ':' + n
    var seriesSubs = {}; // seriesIdx -> [val, ...]
    var sheetTotals = [];
    var nonShotCounts = { header: 0, qual: 0, match: 0, subtotalInstances: 0, totalInstances: 0 };

    parsedPhotos.forEach(function (pp) {
      pp.nonShotItems.forEach(function (ni) {
        var kd = ni.row.kind;
        if (kd === 'header') nonShotCounts.header++;
        else if (kd === 'qual') nonShotCounts.qual++;
        else if (kd === 'match') nonShotCounts.match++;
        else if (kd === 'subtotal') nonShotCounts.subtotalInstances++;
        else if (kd === 'total') nonShotCounts.totalInstances++;
      });

      pp.mSubs.forEach(function (sb) {
        if (sb.seriesIdx >= 0 && sb.seriesIdx < 12 && sb.val) {
          (seriesSubs[sb.seriesIdx] = seriesSubs[sb.seriesIdx] || []).push(sb.val);
        }
      });
      pp.totals.forEach(function (tt) {
        if (tt.val) sheetTotals.push(tt.val);
      });

      var addShotInst = function (sFlag, nVal, rObj) {
        var key = sFlag + ':' + nVal;
        if (!slotMap[key]) slotMap[key] = { s: sFlag, n: nVal, insts: [] };
        slotMap[key].insts.push({ photoIndex: pp.photoIndex, row: rObj });
      };
      pp.qShots.forEach(function (it) { addShotInst(1, it.lockedN, it.row); });
      pp.mShots.forEach(function (it) { addShotInst(0, it.lockedN, it.row); });
    });

    function voteSubVal(arr) {
      if (!arr || !arr.length) return null;
      var cnt = {}, best = arr[0], bestN = 0;
      arr.forEach(function (v) {
        var k = v.dec + '|' + v.inner;
        cnt[k] = (cnt[k] || 0) + 1;
        if (cnt[k] > bestN) { bestN = cnt[k]; best = v; }
      });
      return best;
    }

    var mergedSubs = [];
    var maxSeriesIdx = -1;
    Object.keys(seriesSubs).forEach(function (k) { if (+k > maxSeriesIdx) maxSeriesIdx = +k; });
    for (var si2 = 0; si2 <= maxSeriesIdx; si2++) {
      mergedSubs.push(voteSubVal(seriesSubs[si2] || null));
    }
    var mergedTotal = voteSubVal(sheetTotals);

    return {
      slotMap: slotMap,
      mergedSubs: mergedSubs,
      mergedTotal: mergedTotal,
      nonShotCounts: nonShotCounts,
      photoRanges: parsedPhotos.map(function (pp) {
        return {
          photoIndex: pp.photoIndex,
          qRange: pp.qShots.length ? [pp.qShots[0].lockedN, pp.qShots[pp.qShots.length - 1].lockedN] : null,
          mRange: pp.mShots.length ? [pp.mShots[0].lockedN, pp.mShots[pp.mShots.length - 1].lockedN] : null,
          subIntervalsOk: pp.subIntervalsOk
        };
      })
    };
  }

  // ---------- 跨照單軌投票與雙軌現行燈號決策 ----------
  function pickBestField(cands, keyFn) {
    if (!cands.length) return { best: null, unanimous: true, totalConf: 0, count: 0 };
    var groups = {}, order = [];
    cands.forEach(function (c) {
      var k = keyFn(c.val);
      if (!groups[k]) { groups[k] = { val: c.val, w: 0, n: 0, maxConf: 0, anyWeak: false }; order.push(k); }
      var g = groups[k];
      var edgeW = c.edgeClipped ? 0.35 : 1.0;
      g.w += Math.max(0.15, c.conf) * edgeW * (c.weak ? 0.65 : 1.0);
      g.n++;
      if (c.conf > g.maxConf) g.maxConf = c.conf;
      if (c.weak) g.anyWeak = true;
    });
    var bestK = order[0];
    for (var i = 1; i < order.length; i++) {
      if (groups[order[i]].w > groups[bestK].w) bestK = order[i];
    }
    return {
      best: groups[bestK].val,
      unanimous: order.length === 1,
      maxConf: groups[bestK].maxConf,
      anyWeak: groups[bestK].anyWeak,
      count: groups[bestK].n,
      nAlts: order.length
    };
  }

  function buildTrackShot(insts, trackKey, onlyScoreAndSeq) {
    // trackKey: 'M' (PARSeq 主線) 或 'B' (docTR CRNN 後備)
    var scCands = [], tCands = [], xCands = [], yCands = [];
    insts.forEach(function (it) {
      var r = it.row, rec = r.rec || {}, ec = !!r.edgeClipped;
      var sc = trackKey === 'M' ? rec.scoreM : rec.scoreB;
      var scConf = trackKey === 'M' ? rec.scoreMConf : rec.scoreBConf;
      if (sc) scCands.push({ val: sc, conf: scConf, edgeClipped: ec, weak: !!sc.weakStar });

      if (!onlyScoreAndSeq) {
        var tm = trackKey === 'M' ? rec.timeM : rec.timeB;
        var tmConf = trackKey === 'M' ? rec.timeMConf : rec.timeBConf;
        if (tm) tCands.push({ val: tm, conf: tmConf, edgeClipped: ec, weak: !!tm.repairedSep });

        var xv = trackKey === 'M' ? rec.xM : rec.xB;
        var xConf = trackKey === 'M' ? rec.xMConf : rec.xBConf;
        if (xv) xCands.push({ val: xv, conf: xConf, edgeClipped: ec, weak: !!xv.weak });

        var yv = trackKey === 'M' ? rec.yM : rec.yB;
        var yConf = trackKey === 'M' ? rec.yMConf : rec.yBConf;
        if (yv) yCands.push({ val: yv, conf: yConf, edgeClipped: ec, weak: !!yv.weak });
      }
    });

    var pSc = pickBestField(scCands, function (v) { return v.d + '|' + v.in; });
    var pT = pickBestField(tCands, function (v) { return v.t; });
    var pX = pickBestField(xCands, function (v) { return v.val.toFixed(2); });
    var pY = pickBestField(yCands, function (v) { return v.val.toFixed(2); });

    return {
      d: pSc.best ? pSc.best.d : null,
      in: pSc.best ? pSc.best.in : 0,
      decInt: pSc.best ? pSc.best.decInt : true,
      t: pT.best ? pT.best.t : '',
      x: pX.best ? pX.best.val : null,
      y: pY.best ? pY.best.val : null,
      conf: {
        d: pSc.maxConf || 0,
        x: pX.maxConf || 0,
        y: pY.maxConf || 0
      },
      selfConflict: (!pSc.unanimous) || (!pX.unanimous) || (!pY.unanimous),
      weakSyntax: !!(pSc.anyWeak || pX.anyWeak || pY.anyWeak),
      reads: insts.length
    };
  }

  function voteSlotAux(insts) {
    if (!insts.length) return { arrowDir: null, arrowSure: false, arrowVx: 0, arrowVy: 0, arrowVecMag: 0, xMinusProb: 0.5, yMinusProb: 0.5, starProb: 0.5 };
    var arrowVotes = {}, arrTot = 0, nArr = 0, vxSum = 0, vySum = 0, nVec = 0;
    var xmSum = 0, ymSum = 0, stSum = 0, cnt = 0;
    insts.forEach(function (it) {
      var rec = it.row.rec || {};
      if (rec.slotArrow) {
        if (typeof rec.slotArrow.arrowVx === 'number') {
          vxSum += rec.slotArrow.arrowVx;
          vySum += rec.slotArrow.arrowVy;
          nVec++;
        }
        if (rec.slotArrow.arrowDir && rec.slotArrow.arrowProb >= 0.45) {
          var dir = rec.slotArrow.arrowDir;
          arrowVotes[dir] = (arrowVotes[dir] || 0) + rec.slotArrow.arrowProb;
          arrTot += rec.slotArrow.arrowProb;
          nArr++;
        }
      }
      if (rec.slotX && rec.slotY && rec.slotScore) {
        xmSum += rec.slotX.minusProb;
        ymSum += rec.slotY.minusProb;
        stSum += rec.slotScore.starProb;
        cnt++;
      }
    });
    var bestDir = null, bestW = 0;
    Object.keys(arrowVotes).forEach(function (k) {
      if (arrowVotes[k] > bestW) { bestW = arrowVotes[k]; bestDir = k; }
    });
    var avgVx = nVec ? vxSum / nVec : 0;
    var avgVy = nVec ? vySum / nVec : 0;
    var vecMag = Math.sqrt(avgVx * avgVx + avgVy * avgVy);
    var avgBestP = nArr ? (bestW / insts.length) : 0;
    return {
      arrowDir: bestDir,
      arrowSure: !!(bestDir && avgBestP >= 0.62 && (bestW / Math.max(1e-6, arrTot)) >= 0.72),
      arrowVx: avgVx,
      arrowVy: avgVy,
      arrowVecMag: vecMag,
      xMinusProb: cnt ? xmSum / cnt : 0.5,
      yMinusProb: cnt ? ymSum / cnt : 0.5,
      starProb: cnt ? stSum / cnt : 0.5
    };
  }

  function ltBlank(a) { return !a || (a.d == null && a.x == null && a.y == null); }
  function ltInc(a) { return !a || a.d == null || a.x == null || a.y == null; }
  function ltSameCore(a, b) { return a.d === b.d && a.in === b.in && a.x === b.x && a.y === b.y; }
  function ltSameAll(a, b) { return ltSameCore(a, b) && a.t === b.t; }
  function ltSameSignInt(u, v) {
    if (u == null || v == null) return false;
    // 嚴格檢查正負號相同（含 -0.xx 與 +0.xx 異號不可視為相同！）
    if ((u < 0) !== (v < 0)) return false;
    return Math.floor(Math.abs(u)) === Math.floor(Math.abs(v));
  }
  function ltOnlyDec(m, b) {
    if (ltInc(m) || ltInc(b)) return false;
    if (m.in !== b.in) return false;
    if (Math.floor(m.d) !== Math.floor(b.d)) return false;
    if (m.x !== b.x && !ltSameSignInt(m.x, b.x)) return false;
    if (m.y !== b.y && !ltSameSignInt(m.y, b.y)) return false;
    return Math.abs(m.d - b.d) > 1e-9 || m.x !== b.x || m.y !== b.y;
  }
  function ltFitISSF(a, targetId, intSheet) {
    if (ltInc(a)) return false;
    var sc = scoreISSF(targetId, a.x, a.y);
    var scoreMatch = intSheet
      ? (sc.ring === Math.round(a.d))
      : (Math.round(sc.dec * 10) === Math.round(a.d * 10));
    var innerMatch = (a.d < 10) || (!!a.in === !!sc.inner);
    return scoreMatch && innerMatch;
  }

  function fuseAndLightShots(aligned, opt) {
    opt = opt || {};
    var onlyScoreAndSeq = !!opt.onlyScoreAndSeq;
    var slotMap = aligned.slotMap;
    // 補齊缺頁造成的區段內缺號（僅在某發完全無照片覆蓋時產生空白列 → 依 White 規則判紅燈 lt:R1；完整 7 張單無缺號不受影響）
    var qNums = [], mNums = [];
    Object.keys(slotMap).forEach(function (k) {
      var e = slotMap[k];
      if (e.s === 1) qNums.push(e.n);
      else mNums.push(e.n);
    });
    if (qNums.length >= 2) {
      var minQN = Math.min.apply(null, qNums), maxQN = Math.max.apply(null, qNums);
      for (var qn = minQN; qn <= maxQN; qn++) {
        if (!slotMap['1:' + qn]) slotMap['1:' + qn] = { s: 1, n: qn, insts: [] };
      }
    }
    if (mNums.length >= 2) {
      var minMN = Math.min.apply(null, mNums), maxMN = Math.max.apply(null, mNums);
      for (var mn = minMN; mn <= maxMN; mn++) {
        if (!slotMap['0:' + mn]) slotMap['0:' + mn] = { s: 0, n: mn, insts: [] };
      }
    }

    var keys = Object.keys(slotMap).sort(function (a, b) {
      var pa = a.split(':'), pb = b.split(':');
      if (+pa[0] !== +pb[0]) return +pb[0] - +pa[0]; // 試射 (s=1) 在前，正式 (s=0) 在後
      return +pa[1] - +pb[1];
    });

    // 判斷整張為整數手槍單 (ap10) 或小數步槍單 (ar10)
    var rawTracks = keys.map(function (k) {
      var entry = slotMap[k];
      var evalInsts = entry.insts.filter(function (it) { return it.row && it.row.rec && it.row.rec.fullEval; });
      if (!evalInsts.length) evalInsts = entry.insts;
      return {
        s: entry.s,
        n: entry.n,
        M: buildTrackShot(evalInsts, 'M', onlyScoreAndSeq),
        B: buildTrackShot(evalInsts, 'B', onlyScoreAndSeq),
        aux: voteSlotAux(evalInsts),
        nPhotos: entry.insts.length
      };
    });

    var nDecScore = 0, nHasScore = 0;
    rawTracks.forEach(function (rt) {
      var d = rt.M.d != null ? rt.M.d : rt.B.d;
      if (d != null) {
        nHasScore++;
        if (Math.abs(d - Math.round(d)) > 1e-6) nDecScore++;
      }
    });
    var intSheet = !(nHasScore > 0 && nDecScore >= Math.max(2, nHasScore * 0.15));
    var targetId = opt.targetId || (intSheet ? 'ap10' : 'ar10');

    // 組裝最終選值 F 並執行 White 現行燈號規則（紅燈只給沒讀到的欄位；V-a、V-b、V-c 照現行規則；5 道檢查抓自身讀錯攔截假綠燈）
    var shots = rawTracks.map(function (rt) {
      var M = rt.M, B = rt.B, aux = rt.aux;

      // 先選出最佳融合值 F（當 M 與 B 不同時，優先挑選符合 ISSF 幾何與箭頭方向之組合，否則優先主線 M）
      var dFinal = M.d != null ? M.d : B.d;
      var inFinal = M.d != null ? M.in : B.in;
      var tFinal = M.t || B.t || '';
      var xFinal = M.x != null ? M.x : B.x;
      var yFinal = M.y != null ? M.y : B.y;

      if (!onlyScoreAndSeq) {
        if (ltInc(M) && !ltInc(B) && ltFitISSF(B, targetId, intSheet)) {
          dFinal = B.d; inFinal = B.in; xFinal = B.x; yFinal = B.y; if (B.t) tFinal = B.t;
        } else if (!ltInc(M) && ltInc(B) && ltFitISSF(M, targetId, intSheet)) {
          dFinal = M.d; inFinal = M.in; xFinal = M.x; yFinal = M.y; if (M.t) tFinal = M.t;
        } else if ((!ltInc(M) && !ltInc(B) && !ltSameCore(M, B)) || (ltInc(M) && ltInc(B))) {
          var fitM = !ltInc(M) && ltFitISSF(M, targetId, intSheet) && (!aux.arrowSure || arrowCompat(M.x, M.y, aux.arrowDir));
          var fitB = !ltInc(B) && ltFitISSF(B, targetId, intSheet) && (!aux.arrowSure || arrowCompat(B.x, B.y, aux.arrowDir));
          if (fitB && !fitM) {
            dFinal = B.d; inFinal = B.in; xFinal = B.x; yFinal = B.y; if (B.t) tFinal = B.t;
          } else if (!fitM || (fitM && fitB)) {
            // 嘗試欄位交叉組合（例如雙軌半徑相同僅正負號相反，或各缺一欄互補時，以 ISSF 幾何 + SlotNet 負號機率 + 箭頭向量選值；燈號仍照規則判黃）
            var dOpts = [M, B].filter(function (o) { return o.d != null; });
            var xOpts = [M.x, B.x].filter(function (v) { return v != null; });
            var yOpts = [M.y, B.y].filter(function (v) { return v != null; });
            var bestCombo = null, bestSc = -1e9;
            dOpts.forEach(function (do0) {
              xOpts.forEach(function (xo0) {
                yOpts.forEach(function (yo0) {
                  var cand = { d: do0.d, in: do0.in, x: xo0, y: yo0 };
                  if (!ltFitISSF(cand, targetId, intSheet)) return;
                  var arVec = (aux.arrowVecMag >= 0.45) ? ((xo0 * aux.arrowVx + yo0 * aux.arrowVy) / Math.max(0.3, Math.sqrt(xo0 * xo0 + yo0 * yo0))) : 0;
                  var mSignOk = ((xo0 < 0) === (aux.xMinusProb > 0.45) ? 1 : 0) + ((yo0 < 0) === (aux.yMinusProb > 0.45) ? 1 : 0);
                  var preferM = (do0 === M ? 0.15 : 0) + (xo0 === M.x ? 0.15 : 0) + (yo0 === M.y ? 0.15 : 0);
                  var sc = 10 + arVec * 3.0 + mSignOk * 2.5 + preferM;
                  if (sc > bestSc) { bestSc = sc; bestCombo = cand; }
                });
              });
            });
            if (bestCombo) {
              dFinal = bestCombo.d; inFinal = bestCombo.in; xFinal = bestCombo.x; yFinal = bestCombo.y;
            }
          }
        }
      }

      var F = { d: dFinal, in: inFinal, t: tFinal, x: xFinal, y: yFinal };
      var status = '', lt = '', tMark = 0;

      // White 現行燈號規則（對齊 sius-v3.js lights2）：
      // 1) 紅燈（status='bad'）只給最終值沒讀到的欄位（d, x, y 任一為 null）！
      if (ltBlank(F) || ltInc(F)) {
        status = 'bad';
        lt = ltBlank(F) ? 'lt:R1' : 'lt:R2';
      } else if (ltBlank(M) || ltBlank(B)) {
        // V-b：其中一套整發空白 (ltBlank)，另一套完整讀出且分數與座標通過 ISSF 公式且等於最終值 → 綠（否則黃 Y1）
        var solo = !ltBlank(M) ? M : B;
        if (!ltInc(solo) && ltFitISSF(solo, targetId, intSheet) && ltSameCore(F, solo)) {
          status = 'ok'; lt = 'lt:Gb';
        } else {
          status = 'near'; lt = 'lt:Y1';
        }
      } else if (ltInc(M) || ltInc(B)) {
        // 兩套都有讀到該列，但其中一套某欄無法解析（如字元缺損被語法拒絕）＝兩套不一致 → 黃燈 Y2
        status = 'near'; lt = 'lt:Y2';
      } else if (!ltSameAll(M, B)) {
        if (ltSameCore(M, B)) {
          // 時間不一致時：若僅單軌有時間或雙軌時間不同，降為黃燈 lt:Yt 以嚴守時間錯綠 = 0 底線
          status = 'near';
          lt = 'lt:Yt';
          tMark = 1;
        } else if (ltOnlyDec(M, B)) {
          // V-c：只差小數（手槍整數單出現小數分數除外）；優先挑選通過 ISSF 幾何公式之軌道
          var fitVcM = ltFitISSF(M, targetId, intSheet);
          var fitVcB = ltFitISSF(B, targetId, intSheet);
          var pickVc = (fitVcM && !fitVcB) ? M : ((fitVcB && !fitVcM) ? B : ((M.conf.x + M.conf.y >= B.conf.x + B.conf.y) ? M : B));
          if (intSheet && ((M.d != null && Math.abs(M.d - Math.round(M.d)) > 1e-6) || (B.d != null && Math.abs(B.d - Math.round(B.d)) > 1e-6))) {
            status = 'near'; lt = 'lt:Yint';
          } else {
            F.d = pickVc.d; F.in = pickVc.in; F.x = pickVc.x; F.y = pickVc.y;
            status = 'ok'; lt = 'lt:Gc';
          }
        } else {
          status = 'near'; lt = 'lt:Y2';
        }
      } else if (!onlyScoreAndSeq && !F.t) {
        status = 'near'; lt = 'lt:Yt';
      } else if (!ltSameCore(F, M)) {
        status = 'near'; lt = 'lt:Y3';
      } else {
        status = 'ok'; lt = 'lt:G';
      }

      // ---------- 5 道自我抓錯檢查（只用來抓自己讀錯的地方，將可疑綠燈攔截為黃燈，絕不把黃／紅升綠！） ----------
      var selfFlags = [];
      if (status === 'ok') {
        var issfSc = (!ltInc(F)) ? scoreISSF(targetId, F.x, F.y) : null;

        // 檢查 1：校準信心、跨照雙軌衝突與 SlotNet 漏負號／臨界內十輔助矛盾
        var minFieldConf = Math.min(
          Math.max(M.conf.d, B.conf.d),
          Math.max(M.conf.x, B.conf.x),
          Math.max(M.conf.y, B.conf.y)
        );
        var confFloor = (lt === 'lt:G' || lt === 'lt:Ga') ? 0.60 : 0.76;
        if (minFieldConf < confFloor) selfFlags.push('chk1:lowConf');
        // 跨照衝突：對齊 sius-v3 ppConfirm 原則，若另一套獨立引擎跨照全票一致且雙軌結果相同，僅在雙軌皆自相矛盾或低信心時攔截
        if ((M.selfConflict && B.selfConflict) || ((M.selfConflict || B.selfConflict) && minFieldConf < 0.84)) {
          selfFlags.push('chk1:photoConflict');
        }
        if (M.weakSyntax && B.weakSyntax) selfFlags.push('chk1:weakSyntax');
        if (lt === 'lt:Gc') {
          var vcWin = (F.x === M.x && F.y === M.y && F.d === M.d) ? M : B;
          var vcOther = vcWin === M ? B : M;
          var vcUniqueISSF = !intSheet && ltFitISSF(vcWin, targetId, intSheet) && !ltFitISSF(vcOther, targetId, intSheet);
          if ((!vcUniqueISSF && rt.nPhotos < 2) || Math.min(vcWin.conf.x, vcWin.conf.y, vcWin.conf.d) < (vcUniqueISSF ? 0.80 : 0.88) || vcWin.selfConflict) {
            selfFlags.push('chk1:vcUncertain');
          }
        }
        // SlotNet 負號檢查：重點抓「雙軌共用裁切同時漏讀負號（F >= 0 但影像有明顯負號機率）」；若雙軌皆已明確讀出負號且箭頭方向相容則不誤殺
        var arrConfirmNegX = aux.arrowVecMag >= 0.40 && aux.arrowVx < -0.15;
        var arrConfirmNegY = aux.arrowVecMag >= 0.40 && aux.arrowVy < -0.15;
        if ((F.x >= 0 && aux.xMinusProb > 0.72) || (F.x < 0 && !arrConfirmNegX && aux.xMinusProb < 0.03 && minFieldConf < 0.80)) selfFlags.push('chk1:slotMinusX');
        if ((F.y >= 0 && aux.yMinusProb > 0.72) || (F.y < 0 && !arrConfirmNegY && aux.yMinusProb < 0.03 && minFieldConf < 0.80)) selfFlags.push('chk1:slotMinusY');
        // SlotNet 內十檢查：當落點處於內十線臨界帶（nearBoundary）且星號分類強烈矛盾時攔截
        if (F.d >= 10 && issfSc && issfSc.nearBoundary && ((F.in === 1 && aux.starProb < 0.18) || (F.in === 0 && aux.starProb > 0.82))) {
          selfFlags.push('chk1:slotStar');
        }

        // 檢查 2：ISSF 靶面幾何公式核對（分數與內十必須與 (X, Y) 完全吻合）
        if (!ltFitISSF(F, targetId, intSheet)) {
          selfFlags.push('chk2:issfMismatch');
        }

        // 檢查 3：8 向箭頭單軸漏負號貝氏象限否決（僅在該正軸確實存在漏負號風險或低信心時攔截，排除垂直／斜箭頭頭尾磨損 180° 誤判）
        if (F.x != null && F.y != null && aux.arrowVecMag >= 0.56) {
          var rXY = Math.sqrt(F.x * F.x + F.y * F.y);
          if (rXY >= 0.55) {
            var denom = rXY * aux.arrowVecMag;
            var cosCur = (F.x * aux.arrowVx + F.y * aux.arrowVy) / denom;
            if (cosCur < 0.22) {
              var xMayMissNeg = (aux.xMinusProb > 0.16 || minFieldConf < 0.86);
              var yMayMissNeg = (aux.yMinusProb > 0.16 || minFieldConf < 0.86);
              var flipXFit = (F.x >= 0 && Math.abs(F.x) >= 0.40 && xMayMissNeg) ? ((-F.x * aux.arrowVx + F.y * aux.arrowVy) / denom > 0.52) : false;
              var flipYFit = (F.y >= 0 && Math.abs(F.y) >= 0.40 && yMayMissNeg) ? ((F.x * aux.arrowVx - F.y * aux.arrowVy) / denom > 0.52) : false;
              var bothPos = (F.x >= 0 && F.y >= 0 && aux.xMinusProb > 0.35 && aux.yMinusProb > 0.35);
              if (flipXFit || flipYFit || bothPos) selfFlags.push('chk3:arrowContra');
            }
          }
        }

        if (selfFlags.length > 0) {
          status = 'near';
          lt = lt + '->' + selfFlags[0];
        }
      }

      return {
        n: rt.n,
        pn: rt.n,
        s: rt.s,
        d: F.d,
        in: F.in,
        t: F.t,
        x: F.x,
        y: F.y,
        status: status,
        lt: lt,
        tMark: tMark,
        selfFlags: selfFlags,
        dual: {
          main: { d: M.d, in: M.in, t: M.t, x: M.x, y: M.y },
          back: { d: B.d, in: B.in, t: B.t, x: B.x, y: B.y }
        }
      };
    });

    // 檢查 4：小計（S1）與總計（S2）代數核對（White 現行規則 S1/S2：組內小計對不上→該組綠改黃；總計對不上→全單綠改黃）
    if (!onlyScoreAndSeq) {
      var subs = aligned.mergedSubs || [];
      for (var g = 0; g < subs.length; g++) {
        var grp = shots.filter(function (q) { return q.s === 0 && q.n > g * 10 && q.n <= (g + 1) * 10; });
        if (!grp.length) continue;
        var hasHole = grp.length !== 10 || grp.some(function (q) { return ltInc(q); });
        var subP = subs[g];
        var subBad = false;
        if (subP && grp.length === 10 && !hasHole) {
          var sumTenths = grp.reduce(function (acc, q) { return acc + Math.round(q.d * 10); }, 0);
          var sumInner = grp.reduce(function (acc, q) { return acc + (q.in ? 1 : 0); }, 0);
          if (sumTenths !== Math.round(subP.dec * 10) || sumInner !== subP.inner) subBad = true;
        } else if (hasHole) {
          subBad = true;
        }
        if (subBad) {
          grp.forEach(function (q) {
            if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:S1'; q.selfFlags.push('chk4:subMismatch'); }
          });
        }
      }

      var totP = aligned.mergedTotal;
      var allMatch = shots.filter(function (q) { return q.s === 0; });
      if (totP && totP.dec > 0 && allMatch.length > 0 && !allMatch.some(function (q) { return ltInc(q); })) {
        var totTenths = allMatch.reduce(function (acc, q) { return acc + Math.round(q.d * 10); }, 0);
        var totInner = allMatch.reduce(function (acc, q) { return acc + (q.in ? 1 : 0); }, 0);
        if (totTenths !== Math.round(totP.dec * 10) || totInner !== totP.inner) {
          // 若各組小計皆已讀出且小計總和等於總計，代表誤差已被 S1 精準鎖定於特定組別，不誤傷試射與其餘已通過 S1 核對之組別
          var nFullGroups = Math.floor(allMatch.length / 10);
          var subsCoverAll = (allMatch.length % 10 === 0) && subs.length >= nFullGroups && subs.slice(0, nFullGroups).every(function (x) { return x != null; });
          var subsSumTen = subsCoverAll ? subs.slice(0, nFullGroups).reduce(function (a, x) { return a + Math.round(x.dec * 10); }, 0) : -1;
          var subsSumIn = subsCoverAll ? subs.slice(0, nFullGroups).reduce(function (a, x) { return a + x.inner; }, 0) : -1;
          if (!(subsCoverAll && subsSumTen === Math.round(totP.dec * 10) && subsSumIn === totP.inner)) {
            allMatch.forEach(function (q) {
              if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:S2'; q.selfFlags.push('chk4:totMismatch'); }
            });
          }
        }
      }

      // 檢查 5：防全單任何跨段／同段重複時間、相鄰重複座標、發序斷號或時間非單調倒退
      var timeCounts = {};
      shots.forEach(function (q) { if (q.t) timeCounts[q.t] = (timeCounts[q.t] || 0) + 1; });
      var toSec = function (ts) {
        if (!ts) return null;
        var p = ts.split(':');
        return p.length === 2 ? (+p[0]) * 60 + (+p[1]) : null;
      };
      shots.forEach(function (q, i) {
        if (q.t && timeCounts[q.t] > 1) {
          if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:dupTime'; q.selfFlags.push('chk5:dupTime'); }
        }
        if (i === 0) return;
        var prev = shots[i - 1];
        if (prev.s === q.s && q.n !== prev.n + 1) {
          if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:nSeq'; q.selfFlags.push('chk5:nSeq'); }
          if (prev.status === 'ok') { prev.status = 'near'; prev.lt = 'lt:nSeq'; prev.selfFlags.push('chk5:nSeq'); }
        }
        var sameAdjXY = (q.x != null && q.y != null && prev.x === q.x && prev.y === q.y && (Math.abs(q.x) >= 0.25 || Math.abs(q.y) >= 0.25));
        var sameAdjT = (q.t && prev.t && q.t === prev.t);
        if (sameAdjXY || sameAdjT) {
          if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:dupRow'; q.selfFlags.push('chk5:dupRow'); }
          if (prev.status === 'ok') { prev.status = 'near'; prev.lt = 'lt:dupRow'; prev.selfFlags.push('chk5:dupRow'); }
        }
        var tCur = toSec(q.t), tPrv = toSec(prev.t);
        if (tCur != null && tPrv != null) {
          var dt = (tCur - tPrv + 3600) % 3600;
          if (dt === 0 || dt > 2400) {
            if (q.status === 'ok') { q.status = 'near'; q.lt = 'lt:tOrder'; q.selfFlags.push('chk5:tOrder'); }
            if (prev.status === 'ok') { prev.status = 'near'; prev.lt = 'lt:tOrder'; prev.selfFlags.push('chk5:tOrder'); }
          }
        }
      });
    }

    return {
      shots: shots,
      targetId: targetId,
      intSheet: intSheet,
      subs: aligned.mergedSubs,
      total: aligned.mergedTotal,
      nonShotCounts: aligned.nonShotCounts,
      photoRanges: aligned.photoRanges
    };
  }

  // ---------- 緊湊 Uint8 批次打包與多 Worker 分派工具 ----------
  function packTasksU8_128(items) {
    var N = items.length, u8 = new Uint8Array(N * 32 * 128);
    if (!N) return u8;
    u8.fill(240);
    for (var bi = 0; bi < N; bi++) {
      var it = items[bi], strip = it.strip, W = 384, H = 32;
      var xa = clamp(Math.round(it.xa), 0, W - 2);
      var xb = clamp(Math.round(it.xb), xa + 2, W);
      var cw = xb - xa, baseOff = bi * 32 * 128;
      if (cw <= 116) {
        var xOff = 6;
        for (var y = 0; y < H; y++) {
          var isB = (y < 2 || y >= 30), sR = y * W + xa, dR = baseOff + y * 128 + xOff;
          for (var x = 0; x < cw; x++) {
            var v = strip[sR + x];
            if (isB && v < 215) v = 215;
            u8[dR + x] = v;
          }
        }
      } else {
        for (var y2 = 0; y2 < H; y2++) {
          var isB2 = (y2 < 2 || y2 >= 30), sR0 = y2 * W, dR0 = baseOff + y2 * 128 + 6;
          for (var dx = 0; dx < 116; dx++) {
            var sx = xa + (dx + 0.5) * (cw / 116) - 0.5;
            var sx0 = clamp(Math.floor(sx), xa, xb - 1), sx1 = Math.min(xb - 1, sx0 + 1), fx = Math.max(0, sx - sx0);
            var v2 = Math.round(strip[sR0 + sx0] * (1 - fx) + strip[sR0 + sx1] * fx);
            if (isB2 && v2 < 215) v2 = 215;
            u8[dR0 + dx] = v2;
          }
        }
      }
    }
    return u8;
  }

  function packTasksU8_64(items) {
    var N = items.length, u8 = new Uint8Array(N * 32 * 64);
    if (!N) return u8;
    u8.fill(240);
    for (var bi = 0; bi < N; bi++) {
      var it = items[bi], strip = it.strip, W = 384, H = 32;
      var xa = clamp(Math.round(it.xa), 0, W - 2);
      var xb = clamp(Math.round(it.xb), xa + 2, W);
      var cw = xb - xa, baseOff = bi * 32 * 64;
      if (cw <= 56) {
        var xOff = (64 - cw) >> 1;
        for (var y = 0; y < H; y++) {
          var isB = (y < 2 || y >= 30), sR = y * W + xa, dR = baseOff + y * 64 + xOff;
          for (var x = 0; x < cw; x++) {
            var v = strip[sR + x];
            if (isB && v < 215) v = 215;
            u8[dR + x] = v;
          }
        }
      } else {
        for (var y2 = 0; y2 < H; y2++) {
          var isB2 = (y2 < 2 || y2 >= 30), sR0 = y2 * W, dR0 = baseOff + y2 * 64 + 4;
          for (var dx = 0; dx < 56; dx++) {
            var sx = xa + (dx + 0.5) * (cw / 56) - 0.5;
            var sx0 = clamp(Math.floor(sx), xa, xb - 1), sx1 = Math.min(xb - 1, sx0 + 1), fx = Math.max(0, sx - sx0);
            var v2 = Math.round(strip[sR0 + sx0] * (1 - fx) + strip[sR0 + sx1] * fx);
            if (isB2 && v2 < 215) v2 = 215;
            u8[dR0 + dx] = v2;
          }
        }
      }
    }
    return u8;
  }

  function dispatchParseq(S, textItems) {
    var N = textItems.length;
    if (!N) return Promise.resolve([]);
    if (S.mode && S.mode.indexOf('workers') === 0) {
      var u8 = packTasksU8_128(textItems);
      var wList = S.wParseqList, nW = Math.min(wList.length, N);
      var ps = [];
      for (var wi = 0; wi < nW; wi++) {
        var iA = Math.floor((wi * N) / nW), iB = Math.floor(((wi + 1) * N) / nW);
        var sub = u8.slice(iA * 32 * 128, iB * 32 * 128);
        ps.push(wList[wi].call({ cmd: 'runParseq', buf128: sub.buffer, nText: iB - iA }, [sub.buffer]));
      }
      return Promise.all(ps).then(function (parts) {
        var out = [];
        for (var i = 0; i < parts.length; i++) {
          var arr = parts[i].parseqOut;
          for (var j = 0; j < arr.length; j++) out.push(arr[j]);
        }
        return out;
      });
    }
    return runBatched128(S.ort, S.parseq, textItems, 48);
  }

  function dispatchCrnnSlot(S, textItems, slotItems) {
    var nT = textItems.length, nS = slotItems.length;
    if (!nT && !nS) return Promise.resolve({ crnnOut: [], slotOut: [] });
    if (S.mode && S.mode.indexOf('workers') === 0) {
      var u8T = packTasksU8_128(textItems);
      var u8S = packTasksU8_64(slotItems);
      var wList = S.wCrnnList, nW = wList.length;
      var ps = [];
      for (var wi = 0; wi < nW; wi++) {
        var tA = Math.floor((wi * nT) / nW), tB = Math.floor(((wi + 1) * nT) / nW);
        var sA = Math.floor((wi * nS) / nW), sB = Math.floor(((wi + 1) * nS) / nW);
        var subT = u8T.slice(tA * 32 * 128, tB * 32 * 128);
        var subS = u8S.slice(sA * 32 * 64, sB * 32 * 64);
        var xfer = [];
        if (tB > tA) xfer.push(subT.buffer);
        if (sB > sA) xfer.push(subS.buffer);
        ps.push(wList[wi].call({
          cmd: 'runCrnnSlot',
          buf128: subT.buffer,
          nText: tB - tA,
          buf64: subS.buffer,
          nSlot: sB - sA
        }, xfer));
      }
      return Promise.all(ps).then(function (parts) {
        var cOut = [], sOut = [];
        for (var i = 0; i < parts.length; i++) {
          var pc = parts[i].crnnOut || [], psl = parts[i].slotOut || [];
          for (var j = 0; j < pc.length; j++) cOut.push(pc[j]);
          for (var k = 0; k < psl.length; k++) sOut.push(psl[k]);
        }
        return { crnnOut: cOut, slotOut: sOut };
      });
    }
    var cRes = null;
    return runBatched128(S.ort, S.crnn, textItems, 64).then(function (r1) {
      cRes = r1;
      return runBatchedSlot64(S.ort, S.slot, slotItems, 64);
    }).then(function (r2) {
      return { crnnOut: cRes, slotOut: r2 };
    });
  }

  function applyFieldResults(textTasks, parseqOut, crnnOut, slotTasks, slotOut) {
    for (var i = 0; i < textTasks.length; i++) {
      var tk = textTasks[i], rObj = tk.row;
      var mRes = parseqOut ? parseqOut[i] : null;
      var bRes = crnnOut ? crnnOut[i] : null;
      if (tk.field === 'n') {
        if (mRes) { rObj.rec.nM = parseN(mRes.text); rObj.rec.nMConf = mRes.conf; }
        if (bRes) { rObj.rec.nB = parseN(bRes.text); rObj.rec.nBConf = bRes.conf; }
      } else if (tk.field === 'score') {
        if (mRes) { rObj.rec.scoreM = parseScore(mRes.text); rObj.rec.scoreMConf = mRes.conf; }
        if (bRes) { rObj.rec.scoreB = parseScore(bRes.text); rObj.rec.scoreBConf = bRes.conf; }
      } else if (tk.field === 'time') {
        if (mRes) { rObj.rec.timeM = parseTime(mRes.text); rObj.rec.timeMConf = mRes.conf; }
        if (bRes) { rObj.rec.timeB = parseTime(bRes.text); rObj.rec.timeBConf = bRes.conf; }
      } else if (tk.field === 'x') {
        if (mRes) { rObj.rec.xM = parseCoord(mRes.text, true); rObj.rec.xMConf = mRes.conf; }
        if (bRes) { rObj.rec.xB = parseCoord(bRes.text, true); rObj.rec.xBConf = bRes.conf; }
      } else if (tk.field === 'y') {
        if (mRes) { rObj.rec.yM = parseCoord(mRes.text, false); rObj.rec.yMConf = mRes.conf; }
        if (bRes) { rObj.rec.yB = parseCoord(bRes.text, false); rObj.rec.yBConf = bRes.conf; }
      } else if (tk.field === 'subVal') {
        var isTot = rObj.kind === 'total';
        var svM = mRes ? parseSubOrTot(mRes.text, isTot) : null;
        var svB = bRes ? parseSubOrTot(bRes.text, isTot) : null;
        if (svM && svB) {
          rObj.rec.subVal = (svM.dec === svB.dec && svM.inner === svB.inner) ? svM : (svM.hadStar && !svB.hadStar ? svM : (svB.hadStar && !svM.hadStar ? svB : svM));
        } else {
          rObj.rec.subVal = svM || svB || rObj.rec.subVal || null;
        }
      }
    }
    if (slotTasks && slotOut) {
      for (var j = 0; j < slotTasks.length; j++) {
        slotTasks[j].row.rec[slotTasks[j].field] = slotOut[j];
      }
    }
  }

  function queueRowCoreFields(r, onlyScoreAndSeq, dualTextArr, crnnOnlyTextArr, slotArr) {
    var fm = r.fieldsMeta;
    if (!fm || !r.normStrip) return;
    if (r.rec.scoreM === undefined) {
      dualTextArr.push({ row: r, field: 'score', strip: r.normStrip, xa: fm.score[0], xb: fm.score[1] });
    }
    if (!r.rec.slotScore) {
      slotArr.push({ row: r, field: 'slotScore', strip: r.normStrip, xa: fm.score[0], xb: fm.score[1] });
    }
    if (!onlyScoreAndSeq) {
      if (r.rec.xM === undefined) {
        dualTextArr.push({ row: r, field: 'x', strip: r.normStrip, xa: fm.x[0], xb: fm.x[1] });
        dualTextArr.push({ row: r, field: 'y', strip: r.normStrip, xa: fm.y[0], xb: fm.y[1] });
      }
      if (r.rec.timeB === undefined) {
        crnnOnlyTextArr.push({ row: r, field: 'time', strip: r.normStrip, xa: fm.time[0], xb: fm.time[1] });
      }
      if (!r.rec.slotArrow) {
        slotArr.push({ row: r, field: 'slotArrow', strip: r.normStrip, xa: fm.arrow[0], xb: fm.arrow[1] });
        slotArr.push({ row: r, field: 'slotX', strip: r.normStrip, xa: fm.x[0], xb: fm.x[1] });
        slotArr.push({ row: r, field: 'slotY', strip: r.normStrip, xa: fm.y[0], xb: fm.y[1] });
      }
    }
    r.rec.fullEval = true;
  }

  // ---------- 主推論流程：三階段跨照去重雙軌並行推論（Phase 1 快速對齊 → Phase 2 代表列雙軌精讀 → Phase 3 疑義列多照複核） ----------
  function recognizeSheet(photoResults, opt) {
    opt = opt || {};
    var onlyScoreAndSeq = !!opt.onlyScoreAndSeq;
    var myGen = _runGen;
    var t0 = now();
    var pg = typeof opt.onProgress === 'function' ? function (p, ph) { try { opt.onProgress(p, ph); } catch (e) {} } : function () {}; // v3.7.1：只回報進度，不改辨識

    function freeStrips() {
      (photoResults || []).forEach(function (p) {
        (p.rows || []).forEach(function (r) { delete r.normStrip; });
      });
    }
    function assertAlive() {
      if (myGen !== _runGen || (opt.signal && opt.signal.aborted) || (typeof opt.cancelled === 'function' && opt.cancelled())) {
        freeStrips();
        throw makeCancelErr();
      }
    }

    _inFlightJobs++;
    return ensureSessions(opt).then(function (S) {
      assertAlive();
      pg(0.4, 'p1');
      var loadMs = now() - t0;
      var tRec0 = now();
      var totParseqCrops = 0, totCrnnCrops = 0, totSlotCrops = 0;

      // Phase 1：快速跨照對齊（小計／總計雙軌 + 全部發序 CRNN + 無 Match 標題照片之前段試射 P 偵測）
      var p1DualText = [], p1CrnnOnlyText = [], p1Slot = [];
      photoResults.forEach(function (p, pIdx) {
        var rows = p.rows || [];
        var hasMatchHdr = rows.some(function (r) { return r.kind === 'match'; });
        var firstSubIdx = -1;
        for (var ri = 0; ri < rows.length; ri++) {
          if (rows[ri].kind === 'subtotal') { firstSubIdx = ri; break; }
        }
        var shotsBeforeSub = 0;
        if (!hasMatchHdr && firstSubIdx >= 0) {
          for (ri = 0; ri < firstSubIdx; ri++) if (rows[ri].kind === 'shot') shotsBeforeSub++;
        }
        var needEarlyP = !hasMatchHdr && (firstSubIdx < 0 || shotsBeforeSub > 10);

        rows.forEach(function (r, rIdx) {
          r.rec = {};
          r._pIdx = pIdx;
          r._rCenterDist = Math.abs(((rIdx + 0.5) / Math.max(1, rows.length)) - 0.5);
          if (!r.normStrip) return;
          if (r.kind === 'shot' && r.fieldsMeta) {
            var fm = r.fieldsMeta;
            p1CrnnOnlyText.push({ row: r, field: 'n', strip: r.normStrip, xa: fm.n[0], xb: fm.n[1] });
            if (needEarlyP && (firstSubIdx < 0 || rIdx < firstSubIdx)) {
              // Phase 1 僅用高速 CRNN + SlotNet 偵測試射 P（省去重複照片上的 PARSeq 推論，Phase 2 再對唯一列跑 PARSeq）
              p1CrnnOnlyText.push({ row: r, field: 'score', strip: r.normStrip, xa: fm.score[0], xb: fm.score[1] });
              p1Slot.push({ row: r, field: 'slotScore', strip: r.normStrip, xa: fm.score[0], xb: fm.score[1] });
            }
          } else if (r.kind === 'subtotal' || r.kind === 'total') {
            var sb = findSubValBounds(r.normStrip);
            p1DualText.push({ row: r, field: 'subVal', strip: r.normStrip, xa: sb[0], xb: sb[1] });
          }
        });
      });

      var p1AllCrnn = p1DualText.concat(p1CrnnOnlyText);
      totParseqCrops += p1DualText.length;
      totCrnnCrops += p1AllCrnn.length;
      totSlotCrops += p1Slot.length;

      return Promise.all([
        dispatchParseq(S, p1DualText),
        dispatchCrnnSlot(S, p1AllCrnn, p1Slot)
      ]).then(function (p1Res) {
        assertAlive();
        pg(0.6, 'p2');
        var nDual = p1DualText.length;
        applyFieldResults(p1DualText, p1Res[0], p1Res[1].crnnOut.slice(0, nDual), p1Slot, p1Res[1].slotOut);
        applyFieldResults(p1CrnnOnlyText, null, p1Res[1].crnnOut.slice(nDual), null, null);

        // 對極短殘片照片（< 8 列射擊）補跑 PARSeq 發序以確保發序投票萬無一失
        var fragN = [];
        photoResults.forEach(function (p) {
          var sRows = (p.rows || []).filter(function (r) { return r.kind === 'shot' && r.fieldsMeta && r.normStrip; });
          if (sRows.length > 0 && sRows.length < 8) {
            sRows.forEach(function (r) { fragN.push({ row: r, field: 'n', strip: r.normStrip, xa: r.fieldsMeta.n[0], xb: r.fieldsMeta.n[1] }); });
          }
        });
        if (!fragN.length) return null;
        totParseqCrops += fragN.length;
        return dispatchParseq(S, fragN).then(function (fnOut) {
          assertAlive();
          applyFieldResults(fragN, fnOut, null, null, null);
        });
      }).then(function () {
        var aligned = alignPhotosWithOCR(photoResults, opt);

        // Phase 2：針對每個唯一 (s, n) 發次挑選最清晰代表列（非邊緣裁切、近畫面中央），雙軌並行精讀計分核心欄位 (score, x, y) + 高速讀取 time/SlotNet
        var p2DualText = [], p2CrnnOnly = [], p2Slot = [];
        var slotKeys = Object.keys(aligned.slotMap);
        slotKeys.forEach(function (k) {
          var entry = aligned.slotMap[k];
          entry.insts.sort(function (a, b) {
            var ea = a.row.edgeClipped ? 1 : 0, eb = b.row.edgeClipped ? 1 : 0;
            if (ea !== eb) return ea - eb;
            return (a.row._rCenterDist || 0) - (b.row._rCenterDist || 0);
          });
          if (entry.insts.length > 0) {
            queueRowCoreFields(entry.insts[0].row, onlyScoreAndSeq, p2DualText, p2CrnnOnly, p2Slot);
          }
        });

        var p2AllCrnn = p2DualText.concat(p2CrnnOnly);
        totParseqCrops += p2DualText.length;
        totCrnnCrops += p2AllCrnn.length;
        totSlotCrops += p2Slot.length;

        return Promise.all([
          dispatchParseq(S, p2DualText),
          dispatchCrnnSlot(S, p2AllCrnn, p2Slot)
        ]).then(function (p2Res) {
          assertAlive();
          pg(0.8, 'p3');
          var nD2 = p2DualText.length;
          applyFieldResults(p2DualText, p2Res[0], p2Res[1].crnnOut.slice(0, nD2), p2Slot, p2Res[1].slotOut);
          applyFieldResults(p2CrnnOnly, null, p2Res[1].crnnOut.slice(nD2), null, null);

          // 時間欄：若 CRNN 高信心 (>=0.92)、無分隔符修補且與前後發時間單調遞增吻合，直接確認；否則排入 Phase 3 由 PARSeq 雙軌複核
          var p3ParseqOnlyTime = [];
          if (!onlyScoreAndSeq) {
            var orderedKeys = slotKeys.slice().sort(function (a, b) {
              var pa = a.split(':'), pb = b.split(':');
              if (+pa[0] !== +pb[0]) return +pb[0] - +pa[0];
              return +pa[1] - +pb[1];
            });
            var toSecP2 = function (tb) {
              if (!tb || !tb.t) return null;
              var p = tb.t.split(':');
              return p.length === 2 ? (+p[0]) * 60 + (+p[1]) : null;
            };
            for (var ki = 0; ki < orderedKeys.length; ki++) {
              var r0 = aligned.slotMap[orderedKeys[ki]].insts[0] && aligned.slotMap[orderedKeys[ki]].insts[0].row;
              if (!r0 || !r0.rec || !r0.fieldsMeta || !r0.normStrip) continue;
              var tb0 = r0.rec.timeB;
              var monoOk = true;
              var sCur = toSecP2(tb0);
              if (sCur == null) monoOk = false;
              if (monoOk && ki > 0) {
                var rPrv = aligned.slotMap[orderedKeys[ki - 1]].insts[0] && aligned.slotMap[orderedKeys[ki - 1]].insts[0].row;
                var sPrv = toSecP2(rPrv && rPrv.rec && rPrv.rec.timeB);
                if (sPrv != null) { var dt1 = (sCur - sPrv + 3600) % 3600; if (dt1 === 0 || dt1 > 1800) monoOk = false; }
              }
              if (monoOk && ki + 1 < orderedKeys.length) {
                var rNxt = aligned.slotMap[orderedKeys[ki + 1]].insts[0] && aligned.slotMap[orderedKeys[ki + 1]].insts[0].row;
                var sNxt = toSecP2(rNxt && rNxt.rec && rNxt.rec.timeB);
                if (sNxt != null) { var dt2 = (sNxt - sCur + 3600) % 3600; if (dt2 === 0 || dt2 > 1800) monoOk = false; }
              }
              if (tb0 && !tb0.repairedSep && r0.rec.timeBConf >= 0.92 && monoOk) {
                r0.rec.timeM = tb0;
                r0.rec.timeMConf = r0.rec.timeBConf;
              } else {
                p3ParseqOnlyTime.push({ row: r0, field: 'time', strip: r0.normStrip, xa: r0.fieldsMeta.time[0], xb: r0.fieldsMeta.time[1] });
              }
            }
          }

          // Phase 3：檢查是否有雙軌不一致、低信心、ISSF 不符、SlotNet 疑慮或組內小計不合之發次，僅對該少數發次補跑重疊照片
          var nDec = 0, nSc = 0;
          slotKeys.forEach(function (k) {
            var r0 = aligned.slotMap[k].insts[0] && aligned.slotMap[k].insts[0].row;
            var sc0 = r0 && r0.rec && (r0.rec.scoreM || r0.rec.scoreB);
            if (sc0 && sc0.d != null) {
              nSc++;
              if (Math.abs(sc0.d - Math.round(sc0.d)) > 1e-6) nDec++;
            }
          });
          var intSheetEst = !(nSc > 0 && nDec >= Math.max(2, nSc * 0.15));
          var targetEst = opt.targetId || (intSheetEst ? 'ap10' : 'ar10');

          var needMoreMap = {};
          var primShots = {};
          slotKeys.forEach(function (k) {
            var entry = aligned.slotMap[k];
            if (!entry.insts.length) return;
            var prim = [entry.insts[0]];
            var M0 = buildTrackShot(prim, 'M', onlyScoreAndSeq);
            var B0 = buildTrackShot(prim, 'B', onlyScoreAndSeq);
            var aux0 = voteSlotAux(prim);
            primShots[k] = { s: entry.s, n: entry.n, M0: M0, B0: B0 };
            if (entry.insts.length < 2) return;

            var doubt = false;
            if (onlyScoreAndSeq) {
              doubt = (M0.d == null || B0.d == null || M0.d !== B0.d || M0.in !== B0.in || Math.min(M0.conf.d, B0.conf.d) < 0.78);
            } else {
              var minC = Math.min(M0.conf.d, M0.conf.x, M0.conf.y, B0.conf.d, B0.conf.x, B0.conf.y);
              var fit0 = !ltInc(M0) && ltFitISSF(M0, targetEst, intSheetEst);
              var confThr = (ltSameCore(M0, B0) && fit0) ? 0.62 : 0.86;
              var arrBad = false;
              if (M0.x != null && M0.y != null && aux0.arrowVecMag >= 0.54) {
                var r0xy = Math.sqrt(M0.x * M0.x + M0.y * M0.y);
                if (r0xy >= 0.50 && ((M0.x * aux0.arrowVx + M0.y * aux0.arrowVy) / (r0xy * aux0.arrowVecMag)) < 0.25) arrBad = true;
              }
              doubt = (
                ltInc(M0) || ltInc(B0) || !ltSameAll(M0, B0) || !M0.t || minC < confThr ||
                (M0.weakSyntax && B0.weakSyntax) || !fit0 ||
                (M0.x >= 0 && aux0.xMinusProb > 0.65) || (M0.y >= 0 && aux0.yMinusProb > 0.65) || arrBad
              );
            }
            if (doubt) needMoreMap[k] = true;
          });

          // 若某組 10 發正式賽與小計不吻合，該組全部重疊照片亦納入多照複核
          var subs = aligned.mergedSubs || [];
          for (var g = 0; g < subs.length; g++) {
            var subP = subs[g];
            if (!subP) continue;
            var sTen = 0, sIn = 0, cntG = 0;
            for (var sn = g * 10 + 1; sn <= (g + 1) * 10; sn++) {
              var ps = primShots['0:' + sn];
              var dUse = ps && (ps.M0.d != null ? ps.M0.d : ps.B0.d);
              var inUse = ps && (ps.M0.d != null ? ps.M0.in : ps.B0.in);
              if (dUse != null) { cntG++; sTen += Math.round(dUse * 10); sIn += (inUse ? 1 : 0); }
            }
            if (cntG === 10 && (sTen !== Math.round(subP.dec * 10) || sIn !== subP.inner)) {
              for (sn = g * 10 + 1; sn <= (g + 1) * 10; sn++) {
                var ek = '0:' + sn;
                if (aligned.slotMap[ek] && aligned.slotMap[ek].insts.length > 1) needMoreMap[ek] = true;
              }
            }
          }

          var p3DualText = [], p3CrnnOnly = [], p3Slot = [];
          Object.keys(needMoreMap).forEach(function (k) {
            var insts = aligned.slotMap[k].insts;
            for (var ii = 1; ii < insts.length; ii++) {
              queueRowCoreFields(insts[ii].row, onlyScoreAndSeq, p3DualText, p3CrnnOnly, p3Slot);
            }
          });

          var p3ParseqAll = p3DualText.concat(p3ParseqOnlyTime);
          var p3CrnnAll = p3DualText.concat(p3CrnnOnly);
          if (!p3ParseqAll.length && !p3CrnnAll.length && !p3Slot.length) return aligned;
          totParseqCrops += p3ParseqAll.length;
          totCrnnCrops += p3CrnnAll.length;
          totSlotCrops += p3Slot.length;

          return Promise.all([
            dispatchParseq(S, p3ParseqAll),
            dispatchCrnnSlot(S, p3CrnnAll, p3Slot)
          ]).then(function (p3Res) {
            assertAlive();
            pg(0.92, 'fin');
            var nD3 = p3DualText.length;
            applyFieldResults(p3DualText, p3Res[0].slice(0, nD3), p3Res[1].crnnOut.slice(0, nD3), p3Slot, p3Res[1].slotOut);
            applyFieldResults(p3ParseqOnlyTime, p3Res[0].slice(nD3), null, null, null);
            applyFieldResults(p3CrnnOnly, null, p3Res[1].crnnOut.slice(nD3), null, null);
            p3CrnnOnly.forEach(function (tk) {
              var rr = tk.row.rec;
              if (tk.field === 'time' && rr.timeB && !rr.timeM) { rr.timeM = rr.timeB; rr.timeMConf = rr.timeBConf; }
            });
            return aligned;
          });
        });
      }).then(function (aligned) {
        freeStrips();
        var recMs = now() - tRec0;
        var fused = fuseAndLightShots(aligned, opt);
        fused.recTiming = {
          mode: S.mode,
          totalWorkers: S.totalWorkers || 0,
          ortLoadMs: Math.round(loadMs),
          nnInferMs: Math.round(recMs),
          nParseqCrops: totParseqCrops,
          nCrnnCrops: totCrnnCrops,
          nSlotCrops: totSlotCrops
        };
        _inFlightJobs = Math.max(0, _inFlightJobs - 1);
        return fused;
      });
    }).catch(function (err) {
      _inFlightJobs = Math.max(0, _inFlightJobs - 1);
      freeStrips();
      throw err;
    });
  }

  var api = {
    scoreISSF: scoreISSF,
    arrowCompat: arrowCompat,
    ensureSessions: ensureSessions,
    disposeSessions: disposeSessions,
    stop: stopInference,
    isCancelledErr: isCancelledErr,
    recognizeSheet: recognizeSheet
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WRCarbonRec = api;
})(typeof window !== 'undefined' ? window : this);
