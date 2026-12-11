/* WRbeta v3.8.0「個人紀錄」分頁（White 2026-12-09 指定）：分析結果、小白單結果、比賽模擬都可以「新增至個人紀錄」；列表＋成長曲線。
 * 跟帳號綁定：要先登入（沒登入跳提示、帶去「設定/說明 › 帳號」）；本機永遠先存（依帳號分開），登入後背景同步到雲端 users/{uid}/precords/{id}（White 2026-12-10 選 A；純邏輯見 precords.js）。
 * 同一個結果只能加一次（第二次顯示「已加入」）。美術先沿用現有元件，之後由美術仔重做。
 * 同步（跟 cloud.js 同一套做法）：本機先存→getDocs（where updated > 上次拉取）→merge→存本機→writeBatch（每批 400）上傳；刪除寫墓碑；離線時排隊，連線（online／回到前景／重新開頁）再同步；失敗 60 秒後重試。 */
(function (App) {
  'use strict';
  var K_OPT = 'match.opt_', K_SRC = 'prec.src_', K_MET = 'prec.m_'; // 依代碼組 i18n key（match.opt_paper…、prec.src_analysis…、prec.m_totalDec…）
  var $ = App.$, P = window.WRPrec, esc = function (x) { return App.esc(x); };
  var view = { tg: 'all', metric: 'totalDec' };
  var K_META = 'wr_prec_meta_v1:', K_TOMB = 'wr_prec_tomb_v1:', BATCH = 400, TIMEOUT = 25000, RETRY = 60000;
  var CS = { busy: false, again: false, st: 'idle', timer: 0, retry: 0 }; // st：idle｜syncing｜ok｜err｜offline
  function uid() { var M = window.WRMember, st = M && M.state; return st && st.status === 'signed-in' && st.user && st.user.uid ? st.user.uid : null; }
  function load(u) { var k = P.keyOf(u || uid()); return k ? P.parse(App.store.get(k)) : []; }
  function save(u, list) { var k = P.keyOf(u); if (!k) return false; return App.store.set(k, JSON.stringify(list)); }
  function jget(k) { try { return JSON.parse(App.store.get(k)); } catch (e) { return null; } }
  function meta(u) { var m = jget(K_META + u); return m && typeof m === 'object' ? m : {}; }
  function tombs(u) { var a = jget(K_TOMB + u); return Array.isArray(a) ? a.filter(function (t) { return t && t.id && isFinite(+t.updated); }) : []; }
  function cloudOn() { var C = window.WRCloud; return !!(C && C.enabled); }
  function cloudCtx(u) { var C = window.WRCloud, f = C && C.fb && C.fb(); return f && f.uid === u && !(C.state && C.state.deleting) ? f : null; }
  function pushMs(u) { var t = Date.parse(meta(u).lastPush); return isFinite(t) ? t : 0; }
  function pendingN(u) { return P.countPending(load(u), pushMs(u), tombs(u)); }
  function syncText(u) {
    if (!cloudOn()) return wrT('prec.sync_off');
    var n = pendingN(u);
    if (CS.st === 'syncing') return wrT('prec.sync_busy');
    if (CS.st === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return n ? wrT('prec.sync_offline', [n]) : wrT('prec.sync_ok');
    if (CS.st === 'err') return wrT('prec.sync_err', [n]);
    return n ? wrT('prec.sync_wait', [n]) : (meta(u).lastSync ? wrT('prec.sync_ok') : wrT('prec.sync_wait', [0]));
  }
  function paintSync() { var el = document.getElementById('precSync'), u = uid(); if (el && u) { el.textContent = syncText(u); el.dataset.st = CS.st; } }
  function schedule(ms) { clearTimeout(CS.timer); CS.timer = setTimeout(syncNow, ms == null ? 800 : ms); }
  /* 同步一次（同時只跑一個；跑的時候又有變動就記起來跑完再來一次）。回傳 Promise（不會 reject） */
  function syncNow() {
    var u = uid(); if (!u || !cloudOn()) return Promise.resolve();
    var f = cloudCtx(u); if (!f) return Promise.resolve();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { CS.st = 'offline'; paintSync(); return Promise.resolve(); }
    if (CS.busy) { CS.again = true; return Promise.resolve(); }
    CS.busy = true; CS.again = false; CS.st = 'syncing'; paintSync();
    var F = f.F, db = f.db, m = meta(u), startedAt = new Date().toISOString(), lastPush = pushMs(u), maxPull = m.lastPull || '';
    var col = F.collection(db, 'users', u, 'precords');
    var q = m.lastPull ? F.query(col, F.where('updated', '>', m.lastPull)) : col;
    var run = F.getDocs(q).then(function (snap) {
      if (uid() !== u) throw new Error('uid');
      var remote = []; snap.forEach(function (d) { var x = d.data(); if (x && typeof x.updated === 'string' && x.updated > maxPull) maxPull = x.updated; remote.push(x); });
      var tb = tombs(u), r = P.merge(load(u), remote, tb, lastPush);
      if (r.changed) save(u, r.list); // 先存本機，再上傳（中途斷線也不會丟）
      var now = new Date().toISOString(), ops = [];
      r.upload.forEach(function (e) { var d = P.docOf(e, now); if (d && P.validDoc(e.id, d)) ops.push([e.id, d]); });
      r.del.forEach(function (id) { ops.push([id, P.tombDoc(id, now)]); });
      var chain = Promise.resolve();
      for (var i = 0; i < ops.length; i += BATCH) (function (part) {
        chain = chain.then(function () { var b = F.writeBatch(db); part.forEach(function (o) { b.set(F.doc(db, 'users', u, 'precords', o[0]), o[1]); }); return b.commit(); });
      })(ops.slice(i, i + BATCH));
      return chain.then(function () {
        if (uid() !== u) return;
        var done = {}; r.tombDone.forEach(function (id) { done[id] = 1; });
        var left = tombs(u).filter(function (t) { return !done[t.id]; });
        App.store.set(K_TOMB + u, JSON.stringify(left));
        App.store.set(K_META + u, JSON.stringify({ lastPull: maxPull || m.lastPull || '', lastPush: startedAt, lastSync: now }));
        if (r.changed && document.getElementById('precRoot') && App.curTab === 'precords') render();
      });
    });
    var to = new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, TIMEOUT); });
    return Promise.race([run, to]).then(function () { CS.st = 'ok'; }, function (e) {
      CS.st = e && e.message === 'uid' ? 'idle' : 'err';
      if (CS.st === 'err') { clearTimeout(CS.retry); CS.retry = setTimeout(syncNow, RETRY); }
    }).then(function () { CS.busy = false; paintSync(); syncButtons(); if (CS.again) schedule(1500); });
  }
  function tName(id) { var t = App.T[id]; return t ? t.name : id; }
  function f1(v) { return v == null ? '—' : (+v).toFixed(1); }
  function needLogin() {
    App.ask(wrT('prec.login_first'), function () { if (window.WRMember && WRMember.goAcct) WRMember.goAcct(); else App.showTab('about'); }, null, { yes: wrT('prec.go_login') });
  }
  /* 加一筆（entry 由 precords.js 的 fromAnalysis／fromSius／fromMatch 做好）；回傳 true＝加進去了 */
  function add(entry) {
    if (App.coachCtx && App.coachCtx.on()) return App.coachCtx.add(entry); // v4.6.0 教練幫選手記錄：存到那位選手（不進自己的個人紀錄）
    var u = uid(); if (!u) { needLogin(); return false; }
    if (!entry) { App.toast(wrT('prec.nothing')); return false; }
    var r = P.add(load(u), entry, Date.now());
    if (r.dup) { App.toast(wrT('prec.already')); syncButtons(); return false; }
    if (r.full) { App.toast(wrT('prec.full')); return false; }
    if (!r.added) return false;
    if (!save(u, r.list) && App.storageOK) { App.toast(wrT('app.save_failed_out_of_storage')); return false; }
    var tb = tombs(u); if (tb.some(function (t) { return t.id === r.entry.id; })) App.store.set(K_TOMB + u, JSON.stringify(tb.filter(function (t) { return t.id !== r.entry.id; }))); // 刪掉又加回來：不用再寫墓碑
    App.toast(wrT('prec.added')); syncButtons(); schedule(); return true;
  }
  function isIn(entry) { var u = uid(); return !!(u && entry && P.has(load(u), entry.key)); }
  /* 按鈕狀態：已加入＝灰掉並寫「已加入」；沒登入照樣可以按（按了跳登入提示） */
  function btnState(b, entry) {
    if (!b) return;
    var cc = App.coachCtx && App.coachCtx.on() ? App.coachCtx : null; // v4.6.0：教練幫選手記錄時，按鈕寫「新增至 ○○ 的紀錄」
    var inn = cc ? !!(entry && cc.has(entry.key)) : isIn(entry);
    b.disabled = !entry || inn; b.classList.toggle('done', inn);
    var tx = b.querySelector('.pr-tx') || b; tx.textContent = inn ? wrT('prec.added_short') : cc ? wrT('pg.rec_add_for', [cc.player.name]) : wrT('prec.add');
  }
  function anaEntry() { var s = App.anaSummary && App.anaSummary(); return s ? P.fromAnalysis(s) : null; }
  function syncButtons() {
    var card = $('anaPrecCard');
    if (card) { var ro = !!App.anaRO, e = ro ? null : anaEntry(); card.hidden = ro || !e; btnState($('anaPrecAdd'), e); }
    var sb = document.getElementById('siusPrecAdd'); if (sb) btnState(sb, App.siusSummary ? P.fromSius(App.siusSummary()) : null);
  }
  if ($('anaPrecAdd')) $('anaPrecAdd').onclick = function () { add(anaEntry()); };

  function srcTag(e) { return '<span class="pr-tag pr-' + e.src + '">' + esc(wrT(K_SRC + e.src)) + '</span>'; }
  function itemHTML(e) {
    var sc = e.totalDec != null ? '<b class="pr-sc">' + f1(e.totalDec) + '</b><small>' + esc(wrT('prec.int_total', [e.total != null ? e.total : '—'])) + '</small>' : '<b class="pr-sc pr-none">—</b>';
    var sub = [];
    if (e.n) sub.push(wrT('prec.n_shots', [e.n]) + (e.avgDec != null ? wrT('prec.avg', [(+e.avgDec).toFixed(2)]) : ''));
    var m = e.match;
    if (m) {
      if (m.matchMs != null || m.trialMs != null) sub.push(wrT('prec.times', [WRMatch.fmt(m.trialMs || 0), WRMatch.fmt(m.matchMs || 0), m.totalMin || '—']));
      var st = [m.equip, m.body, m.mind].filter(Boolean).map(function (k) { return wrT(K_OPT + k); });
      if (st.length) sub.push(st.join('・'));
    }
    return '<div class="rec pr-item" data-id="' + esc(e.id) + '"><div class="meta"><div class="pr-h">' + srcTag(e) + '<span class="pr-date">' + esc(e.date || '') + '</span><span class="pr-tg">' + esc(tName(e.targetId)) + '</span></div>' +
      (e.name ? '<div class="pr-name">' + esc(e.name) + '</div>' : '') + (sub.length ? '<div class="pr-sub">' + sub.map(esc).join('<br>') + '</div>' : '') +
      (m && m.note ? '<div class="pr-note">' + esc(m.note) + '</div>' : '') + '</div>' +
      '<div class="pr-r">' + sc + '<button type="button" class="pr-del" data-del="' + esc(e.id) + '" aria-label="' + esc(wrT('prec.del')) + '">✕</button></div></div>';
  }
  function chartHTML(list, tg) {
    var pts = P.series(list, tg, view.metric);
    if (!pts.length) return '<p class="pr-empty-c">' + esc(wrT('prec.chart_empty')) + '</p>';
    var lab = pts.map(function (p) { return p.date ? p.date.slice(5).replace('-', '/') : ''; });
    return App.lineChart(pts.map(function (p) { return p.v; }), lab, { trend: pts.length >= 3, dp: view.metric === 'avgDec' ? 2 : 1, minSpan: view.metric === 'avgDec' ? 0.5 : 5, title: wrT('prec.chart_title') });
  }
  function render() {
    var R = $('precRoot'); if (!R) return;
    var u = uid();
    if (!u) {
      R.innerHTML = '<div class="card pr-login"><div class="pr-lh">' + esc(wrT('prec.title')) + '</div><p>' + esc(wrT('prec.login_p')) + '</p><button type="button" class="wr-pill pri" id="precLogin">' + esc(wrT('prec.go_login')) + '</button></div>';
      $('precLogin').onclick = function () { if (window.WRMember && WRMember.goAcct) WRMember.goAcct(); else App.showTab('about'); };
      return;
    }
    var list = load(u), tgs = P.targetsIn(list);
    if (view.tg !== 'all' && tgs.indexOf(view.tg) < 0) view.tg = 'all';
    var h = '<div class="pr-top"><b class="pr-title">' + esc(wrT('prec.title')) + '</b><small>' + esc(wrT('prec.count', [list.length])) + '</small></div>';
    if (!list.length) h += '<div class="card pr-emptyc"><p>' + esc(wrT('prec.empty')) + '</p></div>';
    else {
      // 成長曲線：依靶種分開畫（不同靶種的分數不能放在同一條線）；「全部」＝每個靶種各一張
      var seg = '<div class="wr-seg mini" id="precTg" role="radiogroup">' + ['all'].concat(tgs).map(function (k) { var on = view.tg === k; return '<button type="button" role="radio" data-v="' + esc(k) + '" class="' + (on ? 'on' : '') + '" aria-checked="' + on + '">' + esc(k === 'all' ? wrT('prec.all') : tName(k)) + '</button>'; }).join('') + '</div>';
      var mseg = '<div class="wr-seg mini" id="precMetric" role="radiogroup">' + ['totalDec', 'total', 'avgDec'].map(function (k) { var on = view.metric === k; return '<button type="button" role="radio" data-v="' + k + '" class="' + (on ? 'on' : '') + '" aria-checked="' + on + '">' + esc(wrT(K_MET + k)) + '</button>'; }).join('') + '</div>';
      h += '<div class="ana-card pr-chartc"><div class="ana-ct">' + esc(wrT('prec.chart_title')) + '</div><div class="pr-segs">' + seg + mseg + '</div>';
      (view.tg === 'all' ? tgs : [view.tg]).forEach(function (k) { h += (tgs.length > 1 || view.tg === 'all' ? '<div class="pr-ctg">' + esc(tName(k)) + '</div>' : '') + chartHTML(list, k); });
      h += '<p class="s">' + esc(wrT('prec.chart_note')) + '</p></div>';
      var shown = view.tg === 'all' ? list : list.filter(function (e) { return e.targetId === view.tg; });
      h += '<div class="pr-list">' + shown.map(itemHTML).join('') + '</div>';
    }
    h += '<p class="pr-sync" id="precSync" role="status" data-st="' + CS.st + '">' + esc(syncText(u)) + '</p><p class="pr-foot">' + esc(wrT('prec.foot')) + '</p>';
    R.innerHTML = h;
    if (cloudOn() && !CS.busy && (pendingN(u) || !meta(u).lastSync)) schedule(400); // 打開頁面時，有待上傳（或還沒同步過）就順便同步
    R.querySelectorAll('#precTg button').forEach(function (b) { b.onclick = function () { view.tg = b.dataset.v; render(); }; });
    R.querySelectorAll('#precMetric button').forEach(function (b) { b.onclick = function () { view.metric = b.dataset.v; render(); }; });
    R.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.del;
        App.ask(wrT('prec.del_q'), function () { var u2 = uid(); if (!u2) return; save(u2, P.remove(load(u2), id)); if (cloudOn()) { var tb = tombs(u2).filter(function (t) { return t.id !== id; }); tb.push({ id: id, updated: Date.now() }); App.store.set(K_TOMB + u2, JSON.stringify(tb)); schedule(); } render(); syncButtons(); App.toast(wrT('prec.deleted')); }, null, { yes: wrT('app.delete'), danger: true });
      };
    });
  }
  // 觸發時機：登入狀態變化、連線恢復、回到前景、打開個人紀錄頁（render 時順便排一次）
  if (window.WRCloud && WRCloud.on) WRCloud.on(function (st) { if (st && st.status === 'signed-in') schedule(1200); else { CS.st = 'idle'; } });
  window.addEventListener('online', function () { CS.st = 'idle'; schedule(300); });
  window.addEventListener('offline', function () { CS.st = 'offline'; paintSync(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && uid() && pendingN(uid())) schedule(500); });
  App.prec = { syncNow: syncNow, pending: function () { var u = uid(); return u ? pendingN(u) : 0; }, add: add, render: render, sync: syncButtons, load: function () { return load(); }, uid: uid, isIn: isIn };
})(window.WRApp = window.WRApp || {});
