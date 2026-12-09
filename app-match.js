/* WRbeta v3.8.0「比賽模擬」分頁（White 2026-12-09 指定）：試射（正數）→ 比賽開始（倒數，預設 60 分鐘、可調）＋每 X 分鐘提醒；可暫停。
 * 計時用 Date.now() 時間點（matchsim.js），切到背景也不會跑掉；狀態存在這台裝置（重新整理照樣接著算）。
 * 提醒：WebAudio 嗶一聲＋畫面閃一下；有 navigator.vibrate 的裝置再震動。
 * 螢幕保持亮著（Screen Wake Lock）：計時中、在這一頁、畫面看得到時才要；切回 App（visibilitychange）重新要；離開這一頁就放掉；不支援就顯示一行說明。
 * 訓練器材／身體狀態／心理狀態（點選＋選填備註）跟著這次存進「個人紀錄」（要登入）。美術先沿用現有元件。 */
(function (App) {
  'use strict';
  var K_OPT = 'match.opt_', K_SRC = 'prec.src_', K_MET = 'prec.m_'; // 依代碼組 i18n key（match.opt_paper…、prec.src_analysis…、prec.m_totalDec…）
  var $ = App.$, M = window.WRMatch, P = window.WRPrec, esc = function (x) { return App.esc(x); };
  var LS = 'wr_match_v1';
  var OPTS = { equip: ['paper', 'etarget', 'dry', 'trainer'], body: ['b_good', 'b_ok', 'b_tired', 'b_ill'], mind: ['m_focus', 'm_ok', 'm_nervous', 'm_distract'] };
  var TOTALS = [15, 30, 45, 60, 75, 90, 105], REMINDS = [0, 5, 10, 15, 20, 30];
  var saved = (function () { try { return JSON.parse(App.store.get(LS)) || {}; } catch (e) { return {}; } })();
  var S = M.restore(saved.s), F = Object.assign({ targetId: '', equip: '', body: '', mind: '', note: '', score: '' }, saved.f || {});
  var timer = 0, wl = null, wlState = 'off', wlReq = false, actx = null, built = false; // wlReq：上一次 Wake Lock 要求還沒回來
  function persist() { App.store.set(LS, JSON.stringify({ s: S, f: F })); }
  function onTab() { return App.curTab === 'match'; }
  function tgId() { return F.targetId && App.T[F.targetId] ? F.targetId : (App.cur && App.cur.targetId) || 'ap10'; }

  // ---------- 提醒：嗶聲＋閃一下（＋震動） ----------
  function audio() { // 要在使用者按按鈕時建立／喚醒（iPhone Safari 規定）
    try { var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; if (!actx) actx = new AC(); if (actx.state === 'suspended' && actx.resume) actx.resume(); return actx; } catch (e) { return null; }
  }
  function beep(times) {
    var a = actx; if (!a) return;
    try {
      for (var i = 0; i < (times || 1); i++) {
        var t0 = a.currentTime + i * 0.32, o = a.createOscillator(), g = a.createGain();
        o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
        o.connect(g); g.connect(a.destination); o.start(t0); o.stop(t0 + 0.24);
      }
    } catch (e) {}
  }
  function flash() {
    var B = document.body; B.classList.remove('mt-flash'); void B.offsetWidth; B.classList.add('mt-flash');
    clearTimeout(flash._t); flash._t = setTimeout(function () { B.classList.remove('mt-flash'); }, 900);
  }
  function alertNow(times, msg) {
    beep(times); flash();
    if (navigator.vibrate) try { navigator.vibrate(times > 1 ? [200, 120, 200, 120, 400] : [250]); } catch (e) {}
    if (msg) App.toast(msg, 3000);
    App.matchAlerts = (App.matchAlerts || 0) + 1; // e2e 用：提醒次數
  }

  // ---------- 螢幕保持亮著 ----------
  function wlWanted() { return S.run && onTab() && document.visibilityState === 'visible'; }
  function wlSync() {
    var want = wlWanted();
    if (!('wakeLock' in navigator) || !navigator.wakeLock || !navigator.wakeLock.request) { wlState = want ? 'na' : 'off'; return wlLine(); }
    if (want && !wl && !wlReq) { // 雙子 PR #23 第 2 則（組長 12/10 00:05 決定修）：上一次要求還沒回來時不再要求，只會拿著一個鎖
      wlReq = true; wlState = 'asking';
      navigator.wakeLock.request('screen').then(function (l) {
        wlReq = false;
        if (!wlWanted()) { try { l.release(); } catch (e) {} wlState = 'off'; return wlLine(); }
        if (wl && wl !== l) { try { l.release(); } catch (e) {} return wlLine(); } // 保險：已經拿著一個就放掉多的
        wl = l; wlState = 'on'; l.addEventListener('release', function () { if (wl === l) { wl = null; wlState = wlWanted() ? 'lost' : 'off'; wlLine(); } }); wlLine();
      }, function () { wlReq = false; wl = null; wlState = 'fail'; wlLine(); });
    } else if (!want && wl) { var l = wl; wl = null; try { l.release(); } catch (e) {} wlState = 'off'; }
    else if (!want) wlState = 'off';
    wlLine();
  }
  function wlLine() {
    var n = $('mtWake'); if (!n) return;
    var k = { on: 'match.wl_on', na: 'match.wl_na', fail: 'match.wl_fail', lost: 'match.wl_fail', asking: 'match.wl_asking' }[wlState];
    n.textContent = k ? wrT(k) : wrT('match.wl_idle'); n.dataset.st = wlState;
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { tick(); } wlSync(); });

  // ---------- 計時 ----------
  function loop() { clearInterval(timer); timer = 0; if (S.run) timer = setInterval(tick, 250); }
  function tick() {
    var now = Date.now(), ev = M.tick(S, now);
    if (ev.remind) { persist(); alertNow(1, wrT('match.remind_toast', [ev.remind * S.remindMin, M.fmt(M.remaining(S, now) + 999)])); }
    if (ev.done) { persist(); loop(); wlSync(); alertNow(3, wrT('match.time_up')); render(); return; }
    paint(now);
  }
  function paint(now) {
    var big = $('mtClock'); if (!big) return;
    now = now || Date.now();
    var ph = S.phase, txt;
    if (ph === 'trial') txt = M.fmt(M.trialElapsed(S, now));
    else if (ph === 'match' || ph === 'done') txt = M.fmt(M.remaining(S, now) + (ph === 'done' ? 0 : 999));
    else txt = M.fmt(S.totalMin * M.MIN);
    big.textContent = txt;
    var lbl = ph === 'idle' ? 'match.ph_idle' : ph === 'done' ? 'match.ph_done' : !S.run ? 'match.ph_paused' : ph === 'trial' ? 'match.ph_trial' : 'match.ph_match';
    $('mtPhase').textContent = wrT(lbl);
    $('mtSub').textContent = ph === 'match' || ph === 'done' ? wrT('match.sub_match', [M.fmt(M.matchElapsed(S, now)), M.fmt(M.trialElapsed(S, now))]) : ph === 'trial' ? wrT('match.sub_trial', [S.totalMin]) : wrT('match.sub_idle', [S.totalMin]);
    var bar = $('mtBar'); if (bar) bar.style.width = (ph === 'match' || ph === 'done' ? Math.min(100, M.matchElapsed(S, now) / (S.totalMin * M.MIN) * 100) : 0).toFixed(2) + '%';
  }
  function act(fn) { audio(); var now = Date.now(); fn(now); persist(); loop(); wlSync(); render(); }

  // ---------- 畫面 ----------
  function chips(group) {
    return '<div class="mt-chips" role="radiogroup" data-g="' + group + '">' + OPTS[group].map(function (k) { var on = F[group] === k; return '<button type="button" role="radio" class="wr-tg' + (on ? ' on' : '') + '" aria-checked="' + on + '" data-v="' + k + '">' + esc(wrT(K_OPT + k)) + '</button>'; }).join('') + '</div>';
  }
  function sel(id, vals, cur, fmt) { return '<select id="' + id + '">' + vals.map(function (v) { return '<option value="' + v + '"' + (+v === +cur ? ' selected' : '') + '>' + esc(fmt(v)) + '</option>'; }).join('') + '</select>'; }
  function render() {
    var R = $('matchRoot'); if (!R) return;
    built = true;
    var ph = S.phase, running = S.run, totals = TOTALS.indexOf(S.totalMin) < 0 ? TOTALS.concat([S.totalMin]).sort(function (a, b) { return a - b; }) : TOTALS;
    var h = '<div class="card mt-clockc" data-ph="' + ph + '" data-run="' + (running ? 1 : 0) + '"><div class="mt-phase" id="mtPhase"></div><div class="mt-clock" id="mtClock" role="timer" aria-live="off"></div><div class="mt-barw"><i id="mtBar"></i></div><div class="mt-sub" id="mtSub"></div>';
    // 按鈕：試射／暫停（繼續）／比賽開始／結束
    var b = function (id, k, on, cls) { return '<button type="button" id="' + id + '" class="wr-pill mt-btn' + (cls ? ' ' + cls : '') + '"' + (on ? '' : ' disabled') + '>' + esc(wrT(k)) + '</button>'; };
    var canTrial = ph === 'idle' || (ph === 'trial' && !running), canPause = running, canResume = !running && ph === 'match', canMatch = ph === 'idle' || ph === 'trial', canEnd = ph === 'trial' || ph === 'match';
    h += '<div class="mt-btns">' + b('mtTrial', ph === 'trial' && !running ? 'match.resume_trial' : 'match.trial', canTrial) +
      (canResume ? b('mtResume', 'match.resume', true) : b('mtPause', 'match.pause', canPause)) +
      b('mtStart', 'match.start', canMatch, 'pri') + '</div>';
    h += '<div class="mt-btns mt-btns2">' + b('mtEnd', 'match.end', canEnd) + b('mtReset', 'match.reset', ph !== 'idle') + '</div>';
    h += '<div class="mt-wake" id="mtWake"></div></div>';
    // 設定
    h += '<div class="card mt-set"><div class="mt-row"><label for="mtTotal">' + esc(wrT('match.total_lbl')) + '</label>' + sel('mtTotal', totals, S.totalMin, function (v) { return wrT('match.min_n', [v]); }) + '</div>' +
      '<div class="mt-row"><label for="mtRemind">' + esc(wrT('match.remind_lbl')) + '</label>' + sel('mtRemind', REMINDS, S.remindMin, function (v) { return +v ? wrT('match.every_n', [v]) : wrT('match.remind_off'); }) + '</div>' +
      '<div class="mt-row"><span>' + esc(wrT('match.test_lbl')) + '</span><button type="button" id="mtTest" class="wr-pill">' + esc(wrT('match.test_btn')) + '</button></div>' +
      (ph === 'match' || ph === 'done' ? '<p class="s">' + esc(wrT('match.total_locked')) + '</p>' : '') + '</div>';
    // 狀態紀錄
    h += '<div class="card mt-form"><div class="mt-fh">' + esc(wrT('match.form_h')) + '</div>' +
      '<div class="mt-k">' + esc(wrT('match.equip')) + '</div>' + chips('equip') +
      '<div class="mt-k">' + esc(wrT('match.body')) + '</div>' + chips('body') +
      '<div class="mt-k">' + esc(wrT('match.mind')) + '</div>' + chips('mind') +
      '<div class="mt-row"><label for="mtTg">' + esc(wrT('match.target')) + '</label><select id="mtTg">' + Object.keys(App.T).map(function (k) { return '<option value="' + k + '"' + (k === tgId() ? ' selected' : '') + '>' + esc(App.T[k].name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="mt-row"><label for="mtScore">' + esc(wrT('match.score')) + '</label><input id="mtScore" type="number" inputmode="decimal" min="0" max="1100" step="0.1" value="' + esc(F.score || '') + '" placeholder="' + esc(wrT('match.score_ph')) + '"></div>' +
      '<textarea id="mtNote" rows="3" maxlength="500" placeholder="' + esc(wrT('match.note_ph')) + '" aria-label="' + esc(wrT('match.note_ph')) + '">' + esc(F.note || '') + '</textarea>' +
      '<div class="mt-save"><button type="button" id="mtSave" class="wr-pill pri"><span class="pr-tx"></span></button></div></div>';
    R.innerHTML = h;
    var on = function (id, fn) { var e = $(id); if (e) e.onclick = fn; };
    on('mtTrial', function () { act(function (n) { M.startTrial(S, n); }); });
    on('mtPause', function () { act(function (n) { M.pause(S, n); }); });
    on('mtResume', function () { act(function (n) { M.resume(S, n); }); });
    on('mtStart', function () {
      var go = function () { act(function (n) { M.startMatch(S, n); }); alertNow(1, wrT('match.started', [S.totalMin])); };
      if (S.phase === 'trial') App.ask(wrT('match.start_q'), go, null, { yes: wrT('match.start') }); else go();
    });
    on('mtEnd', function () { App.ask(wrT('match.end_q'), function () { act(function (n) { M.finish(S, n); }); }, null, { yes: wrT('match.end') }); });
    on('mtReset', function () {
      App.ask(wrT('match.reset_q'), function () { var t = S.totalMin, r = S.remindMin; S = M.create({ totalMin: t, remindMin: r }); F.note = ''; F.score = ''; persist(); loop(); wlSync(); render(); }, null, { yes: wrT('match.reset'), danger: true });
    });
    on('mtTest', function () { audio(); alertNow(1, wrT('match.test_toast')); });
    $('mtTotal').disabled = ph === 'match' || ph === 'done';
    $('mtTotal').onchange = function () { M.setTotal(S, +this.value); persist(); render(); };
    $('mtRemind').onchange = function () { M.setRemind(S, +this.value, Date.now()); persist(); render(); };
    R.querySelectorAll('.mt-chips').forEach(function (g) {
      g.querySelectorAll('button').forEach(function (b2) { b2.onclick = function () { var k = g.dataset.g; F[k] = F[k] === b2.dataset.v ? '' : b2.dataset.v; persist(); render(); }; });
    });
    $('mtTg').onchange = function () { F.targetId = this.value; persist(); saveSync(); };
    $('mtScore').oninput = function () { F.score = this.value; persist(); };
    $('mtNote').oninput = function () { F.note = this.value; persist(); };
    $('mtSave').onclick = function () {
      if (!S.id) { App.toast(wrT('match.save_none')); return; }
      if (App.prec.add(entry())) saveSync();
    };
    saveSync(); paint(); wlLine();
  }
  function entry() { var sc = parseFloat(F.score); return P.fromMatch(M.summary(S, Date.now(), { targetId: tgId(), score: isFinite(sc) ? sc : null, equip: F.equip, body: F.body, mind: F.mind, note: F.note })); }
  function saveSync() {
    var b = $('mtSave'); if (!b) return;
    var e = S.id ? entry() : null, inn = e && App.prec.isIn(e);
    b.disabled = !S.id || inn; b.classList.toggle('done', !!inn);
    b.querySelector('.pr-tx').textContent = inn ? wrT('prec.added_short') : wrT('match.save');
  }
  /* 換分頁時呼叫（app-base.js showTab）：進來就畫、離開就放掉螢幕鎖 */
  App.matchTab = function (name) { if (name === 'match') { render(); } wlSync(); };
  App.match = { get state() { return S; }, get form() { return F; }, render: render, tick: tick, get wakeLock() { return wlState; } };
  if (S.run) loop(); // 重新整理前還在跑：接著算（時間點不變，所以不會少算）
})(window.WRApp = window.WRApp || {});
