// WRbeta service worker
// 更新策略：網頁本體（HTML、JS、CSS、manifest）一律「先抓網路，失敗才用快取」→ 有網路時永遠是最新版；
// 圖示等靜態檔才用快取優先。安裝時用 cache:'reload' 跳過 HTTP 快取（GitHub Pages 會快取 10 分鐘），避免把舊檔存進新快取。
// 新版啟用後：刪掉所有舊快取（含 bm-v3/v4 時代的），接管頁面，並讓開著的舊頁面自動重新載入一次。
var VERSION = 'v4.6.1';
var CACHE = 'wrbeta-' + VERSION;
var SHELL = ['./', 'index.html', 'version.js', 'i18n/zh-TW.js', 'i18n/en.js', 'i18n/i18n.js', 'privacy-en.html', 'licenses.html', 'licenses-en.html', 'style.css', 'core.js', 'threepos.js', 'vision50.js', 'recordcode.js', 'liteflow.js', 'vision.js', 'firebase-config.js', 'cloud.js', 'member.js', 'member-friends.js', 'member-admin.js', 'press.js', 'crosshair.js', 'themes.css', 'entry.css', 'forum.css', 'themefx.js', 'layout.js', 'dock.js', 'app-base.js', 'app-forecast.js', 'app-lite.js', 'app-photo.js', 'app-mods.js', 'app-analysis.js', 'sius.js', 'sius-x-parse.js', 'sius-x-align.js', 'sius-x-check.js', 'sius-x-img.js', 'sius-x-core.js', 'sius-arrow.js', 'sius-reread.js', 'sius-x.js', 'sius-x-img0.js', 'sius-reread0.js', 'sius-x0.js', 'sius-v3.js', 'sius-pp.js', 'sius-carbon-geom.js', 'sius-index.js', 'sius-carbon-rec.js', 'sius-carbon.js', 'sius-owner.js', 'sius-tri-lights.js', 'sius-3p.js', 'xbabies.js', 'app-sius.js', 'report.js', 'app-records.js', 'precords.js', 'matchsim.js', 'app-precords.js', 'app-match.js', 'app-nav.js', 'app.js', 'app-account.js', 'app-back.js', 'bg-metal.js', 'app-forum.js', 'app-entry.js', 'app-home.js', 'app-pages.js', 'pdf-report.js', 'pdf-export.js', 'pdf-glyphs.js', 'pdf-target.js', 'manifest.webmanifest', 'privacy.html'];
// v2.9.3 小白單 OCR 引擎（vendor/tesseract/，約 7 MB）：第一次按「小白單」才下載，存在獨立的快取，換版時不刪（檔名不變＝內容不變；換 tesseract 版本就改 OCR_CACHE）
var OCR_CACHE = 'wrbeta-ocr-tess7.0.0';
// v3.1.4 混合引擎的認字層（vendor/ppocr/：onnxruntime-web 1.31.1 單執行緒 WASM＋PP-OCRv6 tiny 模型，約 21 MB）：第一次掃描才下載，獨立快取、換版不刪，之後可離線；換模型或 ORT 版本就改 PP_CACHE
// GitHub Pages 不能設 COOP／COEP → 不用多執行緒 WASM（不需要 SharedArrayBuffer），所以這裡不必補標頭
var PP_CACHE = 'wrbeta-ocr-pp6tiny-ort1.31.1';
// v3.7.1 碳引擎 v2 的模型（vendor/carbon/：PARSeq-tiny 6.5 MB＋CRNN 8.3 MB＋欄位分類 0.1 MB，ORT 共用 vendor/ppocr/）：第一次讀小白單才下載，獨立快取、換版不刪；換模型就改 CB_CACHE
var CB_CACHE = 'wrbeta-carbon-v2-dd11cbe1';
var STATIC = ['icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'fonts/wr-chakra-700.woff', 'fonts/wr-rajdhani-700.woff', 'fonts/wr-saira-700.woff', 'fonts/wr-orbitron-800.woff', 'fonts/wr-playfair-700.woff', 'fonts/wr-dearmrpotter.woff', 'fonts/wr-tinos-700.woff', 'fonts/genseki-title-subset.woff2'];
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.concat(STATIC).map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {});
    }));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    var old = ks.filter(function (k) { return k !== CACHE && k !== OCR_CACHE && k !== PP_CACHE && k !== CB_CACHE; });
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
  // v4.6.0 國內外消息（news.json、news/*.json、intl_zh.json，每天更新）：先上網拿，沒網路才用上次存的
  if (/\/(news\.json|intl_zh\.json|news\/[A-Za-z0-9_-]+\.json)$/.test(new URL(req.url).pathname)) {
    var nk = new URL(req.url).pathname.replace(/^.*\/((news\/)?[^/]+)$/, '$1');
    e.respondWith(fetch(req, { cache: 'no-store' }).then(function (r) { if (r && r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(nk, cp); }); } return r; })
      .catch(function () { return caches.match(nk); }));
    return;
  }
  // v4.4.0 賽程（schedule.json，每天更新）：一律先上網拿，沒網路才用上次存的
  if (/\/schedule\.json$/.test(new URL(req.url).pathname)) {
    e.respondWith(fetch(req, { cache: 'no-store' }).then(function (r) { if (r && r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put('schedule.json', cp); }); } return r; })
      .catch(function () { return caches.match('schedule.json'); }));
    return;
  }
  if (isShell(req)) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(function (r) {
      if (r && r.ok) { var cp = r.clone(), pth = new URL(req.url).pathname; var key = (req.mode === 'navigate' && /(\/|\/index\.html)$/.test(pth)) ? 'index.html' : req; caches.open(CACHE).then(function (c) { c.put(key, cp); }); } // v3.0 beta：只有首頁的導覽才存成 index.html（開隱私權頁不會蓋掉 App，離線照樣打得開；上線前 Gemini 審查抓到）
      return r;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
    }));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (r) { return r || fetch(req); }));
});
