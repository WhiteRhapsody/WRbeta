// WRbeta service worker
// 更新策略：網頁本體（HTML、JS、CSS、manifest）一律「先抓網路，失敗才用快取」→ 有網路時永遠是最新版；
// 圖示等靜態檔才用快取優先。安裝時用 cache:'reload' 跳過 HTTP 快取（GitHub Pages 會快取 10 分鐘），避免把舊檔存進新快取。
// 新版啟用後：刪掉所有舊快取（含 bm-v3/v4 時代的），接管頁面，並讓開著的舊頁面自動重新載入一次。
var VERSION = 'v4.8.1';
var CACHE = 'wrbeta-' + VERSION;
var SHELL = ['./', 'index.html', 'version.js', 'i18n/zh-TW.js', 'i18n/en.js', 'i18n/i18n.js', 'privacy-en.html', 'licenses.html', 'licenses-en.html', 'style.css', 'core.js', 'threepos.js', 'vision50.js', 'recordcode.js', 'liteflow.js', 'vision.js', 'firebase-config.js', 'cloud.js', 'member.js', 'member-friends.js', 'member-admin.js', 'press.js', 'crosshair.js', 'themes.css', 'entry.css', 'forum.css', 'themefx.js', 'layout.js', 'dock.js', 'app-base.js', 'app-forecast.js', 'app-lite.js', 'app-photo.js', 'app-mods.js', 'app-analysis.js', 'sius.js', 'sius-x-parse.js', 'sius-x-align.js', 'sius-x-check.js', 'sius-x-img.js', 'sius-x-core.js', 'sius-arrow.js', 'sius-reread.js', 'sius-x.js', 'sius-x-img0.js', 'sius-reread0.js', 'sius-x0.js', 'sius-v3.js', 'sius-pp.js', 'sius-carbon-geom.js', 'sius-index.js', 'sius-carbon-rec.js', 'sius-carbon.js', 'sius-owner.js', 'sius-tri-lights.js', 'sius-3p.js', 'xbabies.js', 'makoto1-worker.js', 'sius-header.js', 'sius-makoto.js', 'app-sius.js', 'report.js', 'app-records.js', 'precords.js', 'matchsim.js', 'app-precords.js', 'app-match.js', 'app-nav.js', 'app.js', 'app-account.js', 'app-back.js', 'bg-metal.js', 'app-forum.js', 'app-entry.js', 'app-home.js', 'app-pages.js', 'pdf-report.js', 'pdf-export.js', 'pdf-glyphs.js', 'pdf-target.js', 'manifest.webmanifest', 'privacy.html'];
// v2.9.3 小白單 OCR 引擎（vendor/tesseract/，約 7 MB）：第一次按「小白單」才下載，存在獨立的快取，換版時不刪（檔名不變＝內容不變；換 tesseract 版本就改 OCR_CACHE）
var OCR_CACHE = 'wrbeta-ocr-tess7.0.0';
// v3.1.4 混合引擎的認字層（vendor/ppocr/：onnxruntime-web 1.31.1 單執行緒 WASM＋PP-OCRv6 tiny 模型，約 21 MB）：第一次掃描才下載，獨立快取、換版不刪，之後可離線；換模型或 ORT 版本就改 PP_CACHE
// GitHub Pages 不能設 COOP／COEP → 不用多執行緒 WASM（不需要 SharedArrayBuffer），所以這裡不必補標頭
var PP_CACHE = 'wrbeta-ocr-pp6tiny-ort1.31.1';
// v3.7.1 碳引擎 v2 的模型（vendor/carbon/：PARSeq-tiny 6.5 MB＋CRNN 8.3 MB＋欄位分類 0.1 MB，ORT 共用 vendor/ppocr/）：第一次讀小白單才下載，獨立快取、換版不刪；換模型就改 CB_CACHE
var CB_CACHE = 'wrbeta-carbon-v2-dd11cbe1';
var STATIC = ['icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'fonts/wr-chakra-700.woff', 'fonts/wr-rajdhani-700.woff', 'fonts/wr-saira-700.woff', 'fonts/wr-orbitron-800.woff', 'fonts/wr-playfair-700.woff', 'fonts/wr-dearmrpotter.woff', 'fonts/wr-tinos-700.woff', 'fonts/genseki-title-subset.woff2'];
// Keep the local reader scripts from different releases out of the
// same cache. Regenerate this manifest when any reader script changes.
var receiptScripts = {
  "makoto1-worker.js": "8f78aae3ec75373ac4700cbb545ab801f01172d283dfe96d39d1512fea1d44b5",
  "sius-header.js": "12d81dfa16ee0ccfa7105c6802b2cf8f5934eefea5034a110e9bdcba928fcee2",
  "sius-makoto.js": "3324908ac0cc68ad5b8b83983150a96d0b376a9275ed347212da5bbaff2e1e80",
  "app-sius.js": "66787333033036de55a969020a354ae27feaadd34e3ac367166f3a081c209eea"
};
function receiptRequired(k) {
  return Object.prototype.hasOwnProperty.call(receiptScripts, k);
}
function verifyReceiptScript(k, r) {
  if (!receiptRequired(k)) return r;
  if (!r || !r.ok || !self.crypto || !self.crypto.subtle) throw new Error('receipt asset unavailable');
  return r.clone().arrayBuffer().then(function (bytes) {
    return self.crypto.subtle.digest('SHA-256', bytes);
  }).then(function (digest) {
    var s = Array.from(new Uint8Array(digest), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    if (s !== receiptScripts[k]) throw new Error('receipt asset version mismatch');
    return r;
  });
}

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.concat(STATIC).map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) {
        return verifyReceiptScript(u, r);
      }).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function (err) {
        if (receiptRequired(u)) throw err;
      });
    }));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    var old = ks.filter(function (k) { return /^(?:wrbeta-|bm-v[34](?:-|$))/.test(k) && k !== CACHE && k !== OCR_CACHE && k !== PP_CACHE && k !== CB_CACHE; });
    return Promise.all(old.map(function (k) { return caches.delete(k); })).then(function () { return self.clients.claim(); }).then(function () {
      if (!old.length) return;
      // 從舊版升級：舊版的頁面不會自己更新，幫它重新載入一次
      return self.clients.matchAll({ type: 'window' }).then(function (cs) {
        cs.forEach(function (c) { try { if (c.navigate) c.navigate(c.url); } catch (err) {} });
      });
    });
  }));
});
self.addEventListener('message', function (e) { if (e.data === 'skipWaiting') self.skipWaiting(); });
function isShell(req) {
  if (req.mode === 'navigate') return true;
  var p = new URL(req.url).pathname;
  return /\/$|\.(html|js|css|webmanifest)$/.test(p);
}
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (/\/vendor\/ppocr\//.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(PP_CACHE).then(function (c) { return c.match(req, { ignoreSearch: true }).then(function (r) { return r || fetch(req, { cache: 'reload' }).then(function (r2) { if (r2 && r2.ok && r2.status === 200) c.put(req, r2.clone()).catch(function () {}); return r2; }); }); })); // c.put 失敗（手機空間不夠）不噴錯，照樣用這次下載的
    return;
  }
  if (/\/vendor\/carbon\//.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(CB_CACHE).then(function (c) { return c.match(req, { ignoreSearch: true }).then(function (r) { return r || fetch(req, { cache: 'reload' }).then(function (r2) { if (r2 && r2.ok && r2.status === 200) c.put(req, r2.clone()).catch(function () {}); return r2; }); }); }));
    return;
  }
  if (/\/vendor\/tesseract\//.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(OCR_CACHE).then(function (c) { return c.match(req, { ignoreSearch: true }).then(function (r) { return r || fetch(req).then(function (r2) { if (r2 && r2.ok) c.put(req, r2.clone()); return r2; }); }); }));
    return;
  }
  var url = new URL(req.url), scope = new URL('./', self.location.href);
  if (!url.pathname.startsWith(scope.pathname)) return;
  var rel = url.pathname.slice(scope.pathname.length);
  var data = /^(?:schedule\.json|news\.json|intl_zh\.json|news\/[A-Za-z0-9_-]+\.json)$/.test(rel);
  var shell = isShell(req);
  var inCache = function (key) { return caches.match(key, { cacheName: CACHE }); };
  var home = req.mode === 'navigate' && (!rel || rel === 'index.html');
  var current = url.searchParams.get('v') === VERSION && shell && /\.(?:js|css|webmanifest)$/.test(rel);
  var key = home ? 'index.html' : data || current ? rel : req;
  if (data || shell) {
    var guardReceipt = receiptRequired(rel) && (current || !url.search);
    var looked = fetch(req, { cache: data ? 'no-store' : 'no-cache' }).then(function (r) {
      return guardReceipt ? verifyReceiptScript(rel, r) : r;
    }).then(function (r) {
      return { response: r, copy: r && r.ok ? r.clone() : null };
    });
    e.waitUntil(looked.then(function (x) {
      if (x.copy) return caches.open(CACHE).then(function (c) { return c.put(key, x.copy); });
    }).catch(function () {}));
    e.respondWith(looked.then(function (x) { return x.response; }, function () {
      return inCache(key).then(function (r) { return r || (home ? inCache('./') : undefined); }).then(function (r) {
        return guardReceipt && r ? verifyReceiptScript(rel, r) : r || Response.error();
      });
    }));
    return;
  }
  e.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then(function (r) { return r || fetch(req); }));
});
