/* WRbeta v3.8.0 比賽模擬計時（純邏輯，不碰畫面，Node 測試可直接 require）。
 * 流程：「試射」＝正數計時；「暫停」／「繼續」；「比賽開始」＝倒數（總時間可調，預設 60 分鐘，White 定）；每 X 分鐘提醒一次（X 使用者設，0＝不提醒）。
 * 時間一律用 Date.now() 的時間點加總（running 時＝acc＋(now−at)），不靠 setInterval 累加：App 被切到背景、計時器被瀏覽器放慢也不會跑掉。
 * 狀態 s：{ v:1, id, phase:'idle'|'trial'|'match'|'done', run, at, trialMs, matchMs, totalMin, remindMin, lastK, startedAt } */
(function (root) {
  'use strict';
  var MIN = 60000, DEF_TOTAL = 60, DEF_REMIND = 10;
  function clampMin(v, lo, hi, d) { v = Math.round(+v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; }
  function create(opt) {
    opt = opt || {};
    return { v: 1, id: '', phase: 'idle', run: false, at: 0, trialMs: 0, matchMs: 0, totalMin: clampMin(opt.totalMin, 1, 600, DEF_TOTAL), remindMin: clampMin(opt.remindMin, 0, 120, DEF_REMIND), lastK: 0, startedAt: 0 };
  }
  function restore(o) { // 從 localStorage 讀回（欄位不對就重新開始，只保留設定）
    if (!o || typeof o !== 'object' || o.v !== 1) return create(o || {});
    var s = create(o);
    s.id = String(o.id || ''); s.phase = ['idle', 'trial', 'match', 'done'].indexOf(o.phase) >= 0 ? o.phase : 'idle';
    s.run = !!o.run && (s.phase === 'trial' || s.phase === 'match'); s.at = +o.at || 0;
    s.trialMs = Math.max(0, +o.trialMs || 0); s.matchMs = Math.max(0, +o.matchMs || 0); s.lastK = Math.max(0, o.lastK | 0); s.startedAt = +o.startedAt || 0;
    return s;
  }
  function live(s, now) { return s.run ? Math.max(0, now - s.at) : 0; }
  function trialElapsed(s, now) { return s.trialMs + (s.phase === 'trial' ? live(s, now) : 0); }
  function matchElapsed(s, now) { return Math.min(totalMs(s), s.matchMs + (s.phase === 'match' ? live(s, now) : 0)); }
  function totalMs(s) { return s.totalMin * MIN; }
  function remaining(s, now) { return s.phase === 'idle' || s.phase === 'trial' ? totalMs(s) : Math.max(0, totalMs(s) - matchElapsed(s, now)); }
  function bank(s, now) { // 把正在跑的這段加進目前階段
    if (!s.run) return;
    var d = live(s, now);
    if (s.phase === 'trial') s.trialMs += d; else if (s.phase === 'match') s.matchMs = Math.min(totalMs(s), s.matchMs + d);
    s.at = now;
  }
  function newId(now) { return 'M' + now.toString(36) + Math.random().toString(36).slice(2, 6); }
  /* 試射：還沒開始＝開始正數；試射暫停中＝繼續 */
  function startTrial(s, now) {
    if (s.phase === 'match' || s.phase === 'done') return false;
    if (s.phase === 'idle') { s.id = s.id || newId(now); s.startedAt = s.startedAt || now; s.phase = 'trial'; s.trialMs = 0; }
    if (!s.run) { s.run = true; s.at = now; }
    return true;
  }
  function pause(s, now) { if (!s.run) return false; bank(s, now); s.run = false; return true; }
  function resume(s, now) { if (s.run || (s.phase !== 'trial' && s.phase !== 'match')) return false; s.run = true; s.at = now; return true; }
  /* 比賽開始：試射（跑或停）都結束、倒數從頭開始；沒試射直接開始也可以 */
  function startMatch(s, now) {
    if (s.phase === 'match' || s.phase === 'done') return false;
    bank(s, now); s.id = s.id || newId(now); s.startedAt = s.startedAt || now;
    s.phase = 'match'; s.matchMs = 0; s.lastK = 0; s.run = true; s.at = now;
    return true;
  }
  function finish(s, now) { if (s.phase === 'idle' || s.phase === 'done') return false; bank(s, now); s.run = false; s.phase = 'done'; return true; }
  function setTotal(s, min) { if (s.phase === 'match' || s.phase === 'done') return false; s.totalMin = clampMin(min, 1, 600, s.totalMin); return true; }
  function setRemind(s, min, now) { s.remindMin = clampMin(min, 0, 120, s.remindMin); if (s.phase === 'match' && s.remindMin > 0) s.lastK = Math.floor(matchElapsed(s, now) / (s.remindMin * MIN)); return true; }
  /* 每次畫面更新呼叫：回傳這次要做的事 { remind:k（第幾次提醒；0＝不用）, done:true（時間到） } */
  function tick(s, now) {
    var ev = { remind: 0, done: false };
    if (s.phase !== 'match') return ev;
    var e = matchElapsed(s, now);
    if (e >= totalMs(s)) { s.matchMs = totalMs(s); s.run = false; s.phase = 'done'; ev.done = true; return ev; }
    if (s.remindMin > 0 && s.run) { var k = Math.floor(e / (s.remindMin * MIN)); if (k > s.lastK) { s.lastK = k; ev.remind = k; } }
    return ev;
  }
  function fmt(ms) { // 分:秒，分鐘不換成小時（60:00、105:00，跟比賽場上的倒數一樣）；無條件捨去到秒，倒數時呼叫端傳剩餘時間＋999 讓 59:59.5 顯示 60:00
    ms = Math.max(0, Math.floor(ms / 1000)); var m = Math.floor(ms / 60), sec = ms % 60;
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(m) + ':' + p(sec);
  }
  function summary(s, now, form) { // 存進個人紀錄用
    form = form || {};
    return { id: s.id, date: new Date(s.startedAt || now), targetId: form.targetId || 'ap10', score: form.score, n: form.n, name: form.name || '',
      match: { equip: form.equip || '', body: form.body || '', mind: form.mind || '', note: form.note || '', trialMs: trialElapsed(s, now), matchMs: matchElapsed(s, now), totalMin: s.totalMin, remindMin: s.remindMin } };
  }
  var api = { MIN: MIN, DEF_TOTAL: DEF_TOTAL, DEF_REMIND: DEF_REMIND, create: create, restore: restore, trialElapsed: trialElapsed, matchElapsed: matchElapsed,
    remaining: remaining, startTrial: startTrial, pause: pause, resume: resume, startMatch: startMatch, finish: finish, setTotal: setTotal, setRemind: setRemind, tick: tick, fmt: fmt, summary: summary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WRMatch = api;
})(typeof window !== 'undefined' ? window : this);
