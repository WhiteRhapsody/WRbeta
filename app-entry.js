/* WRbeta v4.2.0 角色進板畫面（「進板畫面」＝首頁的四個角色入口：裁判／教練／新聞／社群）
 * 美術：Figma仔 handoff-v1（/workspace/wr-role-entry/handoff-v1，White 2026-12-10 看過同意）；樣式 src/entry.css、背景 src/bg-metal.js（逐字沿用）。
 * - 首頁四顆軟 Q 鈕 → App.entry.open(角色)：一張蓋在 App 上的全頁（z-index 同舊教練版 150），左上「首頁」回首頁、右上「回選手」回選手分頁；
 *   Android 返回＝回首頁（沿用 v2.9.5 教練版：只 App.back.push／drop，不另外 pushState）。
 * - 取代 v2.9.4 的教練版（兩個空白分頁）；App.coach 保留成 App.entry 的別名（open/close/home/on），舊呼叫點不用改。
 * - White 指定（2026-12-10，經 Figma仔轉達）：裁判頁分類＝ISSF 規則、各國賽事、社群（交付包原本寫「新聞」→ 一律「各國賽事」；「分類待確認」標籤拿掉）；教練頁保留社群入口（handoff-v1 更新版：White 確認拿掉「可選」字樣）。
 * - 內容還沒做：磚、清單、chips、底部列其他格按了一律提示「施工中」（不跳到其他頁，保守做法）；清單是交付包的範例資料，標「範例資料」。
 * - 狀態（White 指定先做基本版）：清單區有 ok／loading／empty／error 四種（App.entry.state(s)）；目前沒有真資料來源，預設 ok＝範例資料。
 * - 背景：打開時 WRBgMetal.mount、關掉時 destroy（不在背後耗電）；?nogl=1、減少動態、低階機 0.7 倍、切到背景暫停都由 bg-metal.js 處理。
 * - 視差（滑鼠／陀螺儀／閒置自動擺動，30fps 上限）與按下回饋改寫自交付包 entry.js，只在畫面打開時跑。 */
(function (App) {
  'use strict';
  var D = document, W = window;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var T = function (k, a) { return W.wrT ? W.wrT(k, a) : k; };
  var ICONS = {
    home: '<path d="M3.5 11.2 12 4l8.5 7.2"/><path d="M6 9.8V20h4.5v-5.4h3V20H18V9.8"/>',
    back: '<path d="M9 6.5 3.5 12 9 17.5"/><path d="M3.5 12h8.5"/><circle cx="17.6" cy="8.4" r="2.6"/><path d="M13.6 19c.4-2.6 2-4.2 4-4.2s3.6 1.6 4 4.2"/>',
    rulebook: '<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5"/><path d="M9 8.2h5.5M9 11h3.5"/>',
    news: '<rect x="3.5" y="5" width="13.5" height="14.5" rx="1.8"/><path d="M17 9h3.2v8.3a2.2 2.2 0 0 1-2.2 2.2h-1"/><path d="M6.6 9h7.3M6.6 12.4h7.3M6.6 15.8h4.6"/>',
    users: '<circle cx="9" cy="8.8" r="3.2"/><path d="M3 19.5c0-3.3 2.7-5.6 6-5.6s6 2.3 6 5.6"/><circle cx="17.2" cy="9.8" r="2.5"/><path d="M16 14.4c2.9-.2 5.1 1.7 5.1 4.7"/>',
    scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M7.5 9.5h9M7.5 12h9M7.5 14.5h5.5"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.6"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/>',
    flag: '<path d="M5.5 21V4"/><path d="M5.5 4.5h11.2l-2.2 4 2.2 4H5.5"/>',
    calendar: '<rect x="3.8" y="5.2" width="16.4" height="15" rx="2.4"/><path d="M3.8 9.8h16.4M8.3 3.2v3.6M15.7 3.2v3.6"/><path d="M7.8 13.4h2.4M13.8 13.4h2.4M7.8 16.6h2.4"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r="1.1"/><circle cx="4.8" cy="12" r="1.1"/><circle cx="4.8" cy="17.5" r="1.1"/>',
    trophy: '<path d="M7.5 4h9v5.2a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6H4.5v1.3a3 3 0 0 0 3 3M16.5 6h3v1.3a3 3 0 0 1-3 3"/><path d="M12 13.7V17M8.5 20.2h7l-.8-3.2H9.3z"/>',
    dispute: '<path d="M4 5.5h16v10.2H11l-4.5 3.8v-3.8H4z"/><path d="M12 8.2v3.4M12 13.6v.2"/>',
    chats: '<path d="M3.8 5h11v8H9l-3.6 3v-3H3.8z"/><path d="M14.8 9h5.4v8h-1.6v3l-3.6-3h-4.8v-4"/>',
    chevron: '<path d="M9 5.5 15.5 12 9 18.5"/>',
    check: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    doc: '<path d="M6.5 3.5h7.5l4 4v13h-11.5z"/><path d="M14 3.5v4h4M9.3 12h5.4M9.3 15.5h5.4"/>',
    gyro: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M3.5 9.5c-1 1.6-1 3.4 0 5M20.5 9.5c1 1.6 1 3.4 0 5"/>',
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6v5.2M12 15.9v.2"/>',
    empty: '<rect x="4" y="5" width="16" height="14" rx="2.4"/><path d="M4 13h4.5l1.5 2h4l1.5-2H20"/>'
  };
  var DECO = '<svg class="t-deco" viewBox="0 0 200 200" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor"><circle cx="100" cy="100" r="96" stroke-width="2"/><circle cx="100" cy="100" r="74" stroke-width="2"/><circle cx="100" cy="100" r="52" stroke-width="2"/><circle cx="100" cy="100" r="30" stroke-width="2"/><circle cx="100" cy="100" r="10" fill="currentColor" stroke="none"/><path d="M100 0v40M100 160v40M0 100h40M160 100h40" stroke-width="2"/></g></svg>';
  function svg(n, cls) { return '<svg class="' + (cls || 'wr-ic') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + ICONS[n] + '</svg>'; }

  // 四頁資料（文字都是 i18n key）。tile：[kind, icon, 名稱, 說明, 選項]；row：[icon, 標題, 說明, 結尾標籤]；event：[標題, 說明, chips]
  var PAGES = {
    judge: { sub: 'entry.judge_sub',
      hero: ['dark', 'rulebook', 'entry.j_rules', 'entry.j_rules_d'],
      pair: [['glass', 'news', 'entry.j_events', 'entry.j_events_d'], ['accent', 'users', 'entry.social', 'entry.social_d']],
      sec: 'entry.j_recent', rows: [['doc', 'entry.j_r1', 'entry.j_r1_m']],
      tabs: [['rulebook', 'entry.tab_rules'], ['news', 'entry.j_events'], ['users', 'entry.social']] },
    coach: { sub: 'entry.coach_sub',
      hero: ['accent', 'scan', 'entry.c_scan', 'entry.c_scan_d'],
      pair: [['dark', 'target', 'entry.c_ana', 'entry.c_ana_d'], ['glass', 'users', 'entry.social', 'entry.social_d']],
      sec: 'entry.c_recent', rows: [['scan', 'entry.c_r1', 'entry.c_r1_m', 'ok'], ['scan', 'entry.c_r2', 'entry.c_r2_m', 'wait']],
      tabs: [['scan', 'entry.tab_sius'], ['target', 'entry.c_ana'], ['users', 'entry.social']] },
    news: { sub: 'entry.news_sub',
      pair: [['dark', 'globe', 'entry.n_intl', 'entry.n_intl_d'], ['accent', 'flag', 'entry.n_dom', 'entry.n_dom_d']],
      sec: 'entry.n_next', events: [['entry.n_e1', 'entry.n_e1_m', 3], ['entry.n_e2', 'entry.n_e2_m', 2], ['entry.n_e3', 'entry.n_e3_m', 1]],
      tabs: [['calendar', 'entry.n_sched'], ['list', 'entry.n_draw'], ['trophy', 'entry.n_result']] },
    social: { sub: 'entry.social_sub',
      hero: ['accent', 'dispute', 'entry.s_dispute', 'entry.s_dispute_d'],
      pair: [['dark', 'flag', 'entry.s_dom', 'entry.s_dom_d', { fit: 1 }], ['glass', 'chats', 'entry.s_forum', 'entry.s_forum_d']],
      sec: 'entry.s_latest', rows: [['dispute', 'entry.s_r1', 'entry.s_r1_m', 'hot'], ['chats', 'entry.s_r2', 'entry.s_r2_m', 'soft']],
      tabs: [['dispute', 'entry.s_dispute'], ['flag', 'entry.s_dom'], ['chats', 'entry.s_forum']] }
  };
  var ROLES = ['judge', 'coach', 'news', 'social'];
  var CHIPS = [['calendar', 'entry.n_sched'], ['list', 'entry.n_draw'], ['trophy', 'entry.n_result']];

  var host = null, role = null, state = 'ok', bg = null, raf = 0, toastT = 0, metaPrev = null, offs = [];
  var reduce = function () { return !!(W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  var dark = function () { return !!(W.matchMedia && W.matchMedia('(prefers-color-scheme: dark)').matches); };

  function tile(t, wide) {
    var o = t[4] || {}, nm = T(t[2]);
    return '<button type="button" class="wr-tile wr-tile--' + t[0] + ' wr-press' + (wide ? ' wr-tile--wide wr-tile--hero' : '') + '" data-wip="' + esc(nm) + '">' + DECO +
      '<span class="t-ic">' + svg(t[1], wide ? 'wr-ic wr-ic--lg' : 'wr-ic') + '</span><span class="t-go">' + svg('chevron', 'wr-ic wr-ic--sm') + '</span>' +
      '<span class="t-name' + (o.fit ? ' t-name--fit' : '') + '">' + esc(nm) + '</span><span class="t-desc">' + esc(T(t[3])) + '</span>' + '</button>';
  }
  function badge(k) {
    if (k === 'ok') return '<span class="wr-badge wr-badge--ok">' + svg('check', 'wr-ic wr-ic--sm') + esc(T('entry.checked')) + '</span>';
    if (k === 'wait') return '<span class="wr-badge wr-badge--wait">' + svg('clock', 'wr-ic wr-ic--sm') + esc(T('entry.pending')) + '</span>';
    if (k === 'hot') return '<span class="wr-badge wr-badge--hot">' + esc(T('entry.hot')) + '</span>';
    if (k === 'soft') return '<span class="wr-badge wr-badge--soft">' + esc(T('entry.discuss')) + '</span>';
    return svg('chevron', 'wr-ic wr-ic--sm');
  }
  function listHTML(P) {
    if (state === 'loading') return '<ul class="wr-list" aria-busy="true"><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li></ul><p class="wr-sr" role="status">' + esc(T('entry.loading')) + '</p>';
    if (state === 'empty') return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + svg('empty') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.empty')) + '</span><span class="r-meta">' + esc(T('entry.empty_d')) + '</span></span></div>';
    if (state === 'error') return '<div class="wr-state wr-state--error" role="alert"><span class="r-ic">' + svg('alert') + '</span><span class="r-body"><span class="r-title">' + esc(T('entry.error')) + '</span><span class="r-meta">' + esc(T('entry.error_d')) + '</span></span><button type="button" class="wr-chip wr-chip--primary wr-press" id="entryRetry">' + esc(T('entry.retry')) + '</button></div>';
    if (P.events) return '<ul class="wr-list">' + P.events.map(function (e) {
      return '<li><div class="wr-event"><div class="e-top"><span class="r-ic">' + svg('calendar') + '</span><span class="r-body"><span class="r-title">' + esc(T(e[0])) + '</span><span class="r-meta">' + esc(T(e[1])) + '</span></span></div><div class="e-chips">' +
        CHIPS.slice(0, e[2]).map(function (c, i) { var nm = T(c[1]); return '<button type="button" class="wr-chip wr-press' + (i === 0 ? ' wr-chip--primary' : '') + '" data-wip="' + esc(nm) + '">' + svg(c[0], 'wr-ic wr-ic--sm') + esc(nm) + '</button>'; }).join('') + '</div></div></li>';
    }).join('') + '</ul>';
    return '<ul class="wr-list">' + P.rows.map(function (r) {
      return '<li><button type="button" class="wr-row wr-press" data-wip="' + esc(T(r[1])) + '"><span class="r-ic">' + svg(r[0]) + '</span><span class="r-body"><span class="r-title">' + esc(T(r[1])) + '</span><span class="r-meta">' + esc(T(r[2])) + '</span></span><span class="r-end">' + badge(r[3]) + '</span></button></li>';
    }).join('') + '</ul>';
  }
  function html(k) {
    var P = PAGES[k];
    var tiles = (P.hero ? tile(P.hero, true) : '') + '<div class="wr-pair">' + P.pair.map(function (t) { return tile(t, false); }).join('') + '</div>';
    var tabs = P.tabs.map(function (t, i) { var nm = T(t[1]); return '<button type="button" class="wr-tab wr-press' + (i === 0 ? ' is-active" aria-current="page"' : '"') + ' data-wip="' + esc(nm) + '">' + svg(t[0]) + '<span>' + esc(nm) + '</span></button>'; }).join('');
    return '<div class="wr-bg"></div><div class="wr-frost"></div><div class="wr-grain"></div>' +
      '<div class="wr-screen">' +
      '<div class="wr-topbar wr-in" style="--i:0"><button type="button" class="wr-iconbtn wr-press" id="entryHome" aria-label="' + esc(T('home.go_home')) + '">' + svg('home') + '</button>' +
      '<button type="button" class="wr-pill wr-press" id="entryPlayer">' + svg('back', 'wr-ic wr-ic--sm') + esc(T('coach.to_player')) + '</button></div>' +
      '<div class="wr-head wr-in" style="--i:1"><h1 class="wr-title">' + esc(T('home.' + k)) + '</h1><p class="wr-sub">' + esc(T(P.sub)) + '</p></div>' +
      '<div class="wr-tiles wr-in" style="--i:2">' + tiles + '</div>' +
      '<section class="wr-section wr-in" style="--i:4"><div class="wr-sec-head"><h2 class="wr-sec-title">' + esc(T(P.sec)) + '</h2><span class="wr-badge">' + esc(T('entry.sample')) + '</span></div><div class="wr-sec-body">' + listHTML(P) + '</div></section>' +
      '</div>' +
      '<nav class="wr-tabbar wr-in" aria-label="' + esc(T('entry.tabs_aria')) + '">' + tabs + '</nav>' +
      '<button type="button" class="wr-gyro">' + svg('gyro', 'wr-ic wr-ic--sm') + esc(T('entry.gyro')) + '</button>' +
      '<div class="wr-toast" role="status" aria-live="polite"></div>';
  }

  // ---------- 提示 ----------
  function toast(msg) {
    var t = host && host.querySelector('.wr-toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show'); clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  // ---------- 視差（改寫自交付包 entry.js；只在打開時跑） ----------
  var px = { tx: .22, ty: .08, cx: .22, cy: .08, mode: 'auto', last: 0, t0: 0, lastF: 0 };
  function on(el, n, f, o) { el.addEventListener(n, f, o); offs.push(function () { el.removeEventListener(n, f, o); }); }
  function setTarget(x, y, m) { px.tx = Math.max(-.5, Math.min(.5, x)); px.ty = Math.max(-.5, Math.min(.5, y)); px.mode = m; px.last = performance.now(); }
  function writePx() { host.style.setProperty('--px', px.cx.toFixed(4)); host.style.setProperty('--py', px.cy.toFixed(4)); }
  function loop(now) {
    raf = 0; if (!host || host.hidden) return;
    if (!D.hidden && now - px.lastF >= 1000 / 30 - 2) {
      px.lastF = now; var t = (now - px.t0) / 1000;
      if (px.mode !== 'auto' && px.mode !== 'frozen' && now - px.last > 4000) px.mode = 'auto';
      if (px.mode === 'auto') { px.tx = .42 * Math.sin(t * 2 * Math.PI / 7.5); px.ty = .22 * Math.sin(t * 2 * Math.PI / 9.5 + .8); }
      px.cx += (px.tx - px.cx) * .14; px.cy += (px.ty - px.cy) * .14; writePx();
    }
    raf = requestAnimationFrame(loop);
  }
  function startFx() {
    px.cx = px.tx = .22; px.cy = px.ty = .08; px.mode = 'auto'; px.t0 = performance.now(); writePx();
    var red = reduce();
    on(W, 'pointermove', function (e) { if (e.pointerType === 'touch') return; setTarget(e.clientX / innerWidth - .5, e.clientY / innerHeight - .5, 'pointer'); });
    var gy = host.querySelector('.wr-gyro');
    var onOrient = function (e) { if (e.gamma == null) return; setTarget(e.gamma / 45, (e.beta - 45) / 60, 'gyro'); };
    var enableGyro = function () { on(W, 'deviceorientation', onOrient); gy.classList.remove('show'); };
    if (W.DeviceOrientationEvent && !red) {
      var isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (isIOS && typeof DeviceOrientationEvent.requestPermission === 'function') {
        gy.classList.add('show');
        gy.onclick = function () { DeviceOrientationEvent.requestPermission().then(function (r) { if (r === 'granted') enableGyro(); else gy.classList.remove('show'); }).catch(function () { gy.classList.remove('show'); }); };
      } else if (W.matchMedia && W.matchMedia('(pointer:coarse)').matches) enableGyro();
    }
    // 按下回饋：手指按住時 .is-pressed（iOS 上 :active 不穩）
    on(host, 'pointerdown', function (e) { var el = e.target.closest && e.target.closest('.wr-press'); if (el) el.classList.add('is-pressed'); });
    var unpress = function () { [].forEach.call(host.querySelectorAll('.is-pressed'), function (e) { e.classList.remove('is-pressed'); }); };
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { on(D, n, unpress); }); on(W, 'blur', unpress);
    if (W.WRBgMetal) { try { bg = W.WRBgMetal.mount(host.querySelector('.wr-bg'), { parallaxEl: host }); } catch (e) { bg = null; } }
    if (!red) raf = requestAnimationFrame(loop);
  }
  function stopFx() {
    if (raf) cancelAnimationFrame(raf); raf = 0;
    offs.forEach(function (f) { f(); }); offs = [];
    if (bg) { try { bg.destroy(); } catch (e) {} bg = null; }
    clearTimeout(toastT);
  }

  // ---------- 打開／關閉 ----------
  function bind() {
    D.getElementById('entryHome').onclick = goHome;
    D.getElementById('entryPlayer').onclick = close;
    host.querySelector('.wr-screen').addEventListener('click', onWip);
    host.querySelector('.wr-tabbar').addEventListener('click', function (e) {
      var b = e.target.closest('.wr-tab'); if (!b) return;
      if (b.classList.contains('is-active')) { host.querySelector('.wr-screen').scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      toast(T('entry.wip_toast', [b.dataset.wip]));
    });
  }
  function onWip(e) {
    if (e.target.closest('#entryRetry')) { setState('ok'); return; }
    var b = e.target.closest('[data-wip]'); if (b) toast(T('entry.wip_toast', [b.dataset.wip]));
  }
  function setState(s) {
    state = ['ok', 'loading', 'empty', 'error'].indexOf(s) >= 0 ? s : 'ok';
    if (!host || host.hidden || !role) return;
    host.querySelector('.wr-sec-body').innerHTML = listHTML(PAGES[role]);
  }
  function open(k) {
    if (PAGES[k] == null) k = 'coach';
    if (host && !host.hidden) stopFx();
    if (!host) { host = D.createElement('div'); host.id = 'wrEntry'; host.className = 'wr-entry'; host.setAttribute('role', 'region'); D.body.appendChild(host); }
    role = k; state = 'ok';
    host.dataset.page = k; host.setAttribute('aria-label', T('home.' + k));
    host.innerHTML = html(k); host.hidden = false; D.body.classList.add('entry-open'); bind();
    var mc = D.querySelector('meta[name=theme-color]');
    if (mc) { if (metaPrev == null) metaPrev = mc.getAttribute('content'); mc.setAttribute('content', dark() ? '#1d1916' : '#f3ece0'); }
    startFx();
    if (App.back) App.back.push('entry', goHome); // 返回＝回首頁（同 v2.9.5 教練版）
  }
  function close() {
    if (!host || host.hidden) return;
    stopFx(); host.hidden = true; host.innerHTML = ''; role = null; D.body.classList.remove('entry-open');
    var mc = D.querySelector('meta[name=theme-color]'); if (mc && metaPrev != null) mc.setAttribute('content', metaPrev); metaPrev = null;
    if (App.back) App.back.drop('entry');
  }
  function goHome() { close(); if (App.home && !App.home.on) App.home.show(); }
  App.entry = {
    open: open, close: close, home: goHome, state: setState, ROLES: ROLES,
    get on() { return !!host && !host.hidden; }, get role() { return host && !host.hidden ? role : null; }, get bg() { return bg; },
    freeze: function (x, y) { px.mode = 'frozen'; px.tx = px.cx = x; px.ty = px.cy = y; if (host) writePx(); if (bg) bg.redraw(); } // 截圖用：固定視差
  };
  // v2.9.4 教練版的別名（首頁、返回鍵與舊測試都用 App.coach）
  App.coach = { open: function () { open('coach'); }, close: close, home: goHome, get on() { return App.entry.role === 'coach'; } };
})(window.WRApp = window.WRApp || {});
