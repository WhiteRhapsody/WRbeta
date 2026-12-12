/* WRbeta v4.6.0 進板畫面子頁（docs/NAV_TREE.md；White 2026-12-11 14:51 開工）
 * - ndom：國內新聞／消息（中華民國射擊協會「最新消息」＋國家運動訓練中心公西靶場「最新消息」）：點開＝App 裡讀好的內容（art），最下面附原網址。
 * - nintl：國際新聞（ISSF）：英文版點了連到原網站；中文版顯示翻好的中文（intl_zh.json，每日由反重 Hydrogen 補翻），v4.7.0 起沒有翻譯的不顯示（不退回原文），
 *   點了開 App 內的說明頁（{t:'in', id}：中文標題、日期來源、中文摘要、原網址）。國際賽事說明頁 {t:'iev', name}：中文名稱、日期地點、簡短說明 d、原網址。
 * - art：內容頁。{t:'n', id}＝一則國內新聞；{t:'ev', name}＝一場國內賽事（各則公告＋附件 PDF 的文字）。資料：news.json、news/<檔名>.json（wr-schedule/fetch_news.py 每天產生）。
 * - cplayers：教練「我的選手」（按「分析」或「掃描小白單」都先到這裡挑選手）；cplayer：選手詳情（分析紀錄、小白單紀錄＋新增）。
 *   資料：Firestore users/{教練uid}/cplayers/{id}＝{name, kind:'mid'|'name', mid?, puid?, created, updated}；…/recs/{id}＝{src:'analysis'|'sius', key, date, targetId, n, total, totalDec, avgDec, created}。
 *   只有教練本人能讀寫（規則見 firestore.rules）；用會員 ID 加選手時只讀 usernames/{id}（會員 ID → uid 對照），只存對方 uid／會員 ID 參照，不讀對方任何私人資料。
 *   「新增」＝帶著「目前選手」去共用的分析／小白單畫面（分析頁內部不改）：那裡的「新增至個人紀錄」改存到這位選手（App.coachCtx）；上一頁回選手詳情。 */
(function (App) {
  'use strict';
  var W = window, D = document;
  var KEYS = ['ndom', 'nintl', 'art', 'cplayers', 'cplayer'];
  var files = {}, cp = { st: 'idle', list: [], recs: {} };
  function T(k, a) { return W.wrT ? W.wrT(k, a) : k; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function has(k) { return KEYS.indexOf(k) >= 0; }
  function body(A) { return A.host && A.host.querySelector('.wr-view .wr-subbody'); }
  function stateHTML(A, kind, msg, retry) {
    if (kind === 'loading') return '<ul class="wr-list" aria-busy="true"><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li></ul><p class="wr-sr" role="status">' + esc(T('entry.loading')) + '</p>';
    return '<div class="wr-state wr-state--' + (kind === 'error' ? 'error" role="alert"' : 'empty" role="status"') + '><span class="r-ic">' + A.svg(kind === 'error' ? 'alert' : 'empty') + '</span><span class="r-body"><span class="r-title">' + esc(msg) + '</span></span>' +
      (retry ? '<button type="button" class="wr-chip wr-chip--primary wr-press" data-act="' + retry + '">' + esc(T('entry.retry')) + '</button>' : '') + '</div>';
  }
  function getJSON(u) { return fetch(u + (u.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }); }
  function fileLoad(name) { if (!files[name]) files[name] = getJSON('news/' + name + '.json').catch(function (e) { delete files[name]; throw e; }); return files[name]; }
  function srcName(s) { return T('pg.src_' + String(s || '').toLowerCase()); }
  function ymd(d) { var p = String(d || '').split('-'); return p.length === 3 ? T('pg.ymd', [p[0], +p[1], +p[2]]) : ''; }

  // ---------- 新聞清單 ----------
  function newsRows(A, scope, list) {
    if (scope === 'intl' && A.zhOn()) list = list.filter(function (x) { return !!zhNews(A, x); }); // v4.7.0 中文版：沒有中文的不顯示
    if (!list.length) return stateHTML(A, 'empty', T('pg.news_empty'));
    return '<ul class="wr-list">' + list.map(function (x) {
      var intl = scope === 'intl', z = intl ? zhNews(A, x) : null;
      var t = z ? z.t : x.title, h = intl ? (z ? z.h : x.headline) : '';
      var inner = '<span class="r-ic">' + A.svg(intl ? 'globe' : 'news') + '</span><span class="r-body"><span class="r-title">' + esc(t) + '</span>' +
        '<span class="r-meta">' + esc(ymd(x.date) + T('entry.dot') + srcName(x.src)) + '</span>' + (h ? '<span class="r-meta r-meta--2">' + esc(h) + '</span>' : '') + '</span>' +
        '<span class="r-end">' + A.svg(intl && !z ? 'ext' : 'chevron', 'wr-ic wr-ic--sm') + '</span>';
      if (intl && z) return '<li><button type="button" class="wr-row wr-press" data-act="art:in:' + esc(x.id) + '">' + inner + '</button></li>';
      if (intl) return '<li><a class="wr-row wr-press" href="' + esc(/^https:\/\//.test(x.url) ? x.url : '#') + '" target="_blank" rel="noopener noreferrer">' + inner + '</a></li>';
      return '<li><button type="button" class="wr-row wr-press" data-act="art:n:' + esc(x.id) + '">' + inner + '</button></li>';
    }).join('') + '</ul>';
  }
  function zhNews(A, x) { var z = A._zhData && A._zhData.n; return z && z[x.id] && z[x.id].t ? z[x.id] : null; } // 中文版才有（A.zh() 在英文版回 null）
  function paintNews(A, scope) {
    var b = body(A); if (!b) return;
    b.innerHTML = stateHTML(A, 'loading');
    Promise.all([A.news(), A.zh()]).then(function (r) {
      A._zhData = r[1] || null;
      var b2 = body(A); if (!b2 || A.role !== (scope === 'intl' ? 'nintl' : 'ndom')) return;
      var list = (r[0] && Array.isArray(r[0][scope]) ? r[0][scope] : []).filter(function (x) { return x && x.title && x.id; });
      b2.innerHTML = newsRows(A, scope, list) + footHTML(A, r[0] && r[0].updated, scope);
    }, function () { var b2 = body(A); if (b2 && A.role === (scope === 'intl' ? 'nintl' : 'ndom')) b2.innerHTML = stateHTML(A, 'error', T('pg.news_err'), 'pg-retry'); });
  }
  function footHTML(A, upd, scope) {
    var src = scope === 'intl' ? T('pg.foot_intl') : T('pg.foot_dom');
    return '<p class="pg-foot">' + A.svg('lock') + esc(src) + (upd ? esc(T('entry.sched_updated', [upd])) : '') + '</p>';
  }

  // ---------- 內容頁（國內新聞／國內賽事）----------
  function itemHTML(A, it, showTitle) {
    var paras = (it.body || []).filter(function (p, i) { return !(i === 0 && p === it.title) && !(it.files || []).some(function (f) { return f.name === p; }); });
    var h = '<article class="pg-item">' + (showTitle ? '<h2 class="pg-h">' + esc(it.title) + '</h2>' : '') +
      '<p class="pg-meta">' + esc([ymd(it.date), srcName(it.src)].filter(Boolean).join(T('entry.dot'))) + '</p>' +
      paras.map(function (p) { return '<p class="pg-p">' + esc(p) + '</p>'; }).join('') +
      (it.imgs || []).filter(function (u) { return /^https:\/\//.test(u); }).map(function (u) { return '<img class="pg-img" src="' + esc(u) + '" alt="" loading="lazy" decoding="async">'; }).join('');
    (it.files || []).forEach(function (f, i) {
      var txt = f.text || '';
      h += '<details class="pg-file"' + (txt && txt.length < 2500 && i < 2 ? ' open' : '') + '><summary>' + A.svg('doc', 'wr-ic wr-ic--sm') + '<span>' + esc(f.name) + '</span></summary>' +
        (txt ? '<pre class="pg-pre">' + esc(txt) + '</pre>' + (f.cut ? '<p class="pg-note">' + esc(T('pg.cut')) + '</p>' : '') : '<p class="pg-note">' + esc(T('pg.no_text')) + '</p>') +
        '<a class="pg-link" href="' + esc(f.url) + '" target="_blank" rel="noopener noreferrer">' + esc(T('pg.orig_file')) + A.svg('ext', 'wr-ic wr-ic--sm') + '</a></details>';
    });
    h += '<a class="pg-link pg-link--src" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(T('pg.orig_url')) + A.svg('ext', 'wr-ic wr-ic--sm') + '<span class="pg-url">' + esc(it.url) + '</span></a></article>';
    return h;
  }
  // v4.7.0 中文版國際內容頁：只用翻好的中文＋原網址（說明是反重 Hydrogen 依賽事名稱、日期、地點寫的；沒有說明就只列日期地點，不自己補）
  function linkHTML(A, u) { return /^https:\/\//.test(u || '') ? '<a class="pg-link pg-link--src" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(T('pg.orig_url')) + A.svg('ext', 'wr-ic wr-ic--sm') + '<span class="pg-url">' + esc(u) + '</span></a>' : ''; }
  function paintIntl(A, p) {
    var b = body(A); if (!b) return;
    b.innerHTML = stateHTML(A, 'loading');
    Promise.all([A.schedLoad(), A.news(), A.zh()]).then(function (r) {
      A._zhData = r[2] || null;
      var b2 = body(A); if (!b2 || A.role !== 'art') return;
      var h = '', title = '';
      if (p.t === 'iev') {
        var e = A.intlFind(p.name); if (!e) throw new Error('missing');
        var d = A.zhD(e.title); title = A.zhT('t', e.title);
        h = '<article class="pg-item"><p class="pg-meta">' + esc(A.evMeta(e, 'intl')) + '</p>' + (d ? '<p class="pg-p">' + esc(d) + '</p>' : '') + linkHTML(A, e.url) + '</article>';
      } else {
        var x = (r[1] && r[1].intl || []).filter(function (y) { return y && y.id === p.id; })[0], z = x && zhNews(A, x); if (!z) throw new Error('missing');
        title = z.t;
        h = '<article class="pg-item"><p class="pg-meta">' + esc([ymd(x.date), srcName(x.src)].filter(Boolean).join(T('entry.dot'))) + '</p>' + (z.h ? '<p class="pg-p">' + esc(z.h) + '</p>' : '') +
          (/^https:\/\//.test(x.img || '') ? '<img class="pg-img" src="' + esc(x.img) + '" alt="" loading="lazy" decoding="async">' : '') + linkHTML(A, x.url) + '</article>';
      }
      var t = b2.closest('.wr-screen').querySelector('.wr-title--sub'); if (t && title) t.textContent = title;
      b2.innerHTML = h + footHTML(A, null, 'intl');
    }).catch(function () { var b2 = body(A); if (b2 && A.role === 'art') b2.innerHTML = stateHTML(A, 'error', T('pg.art_err'), 'pg-retry'); });
  }
  function paintArt(A, p) {
    if (p.t === 'iev' || p.t === 'in') { paintIntl(A, p); return; }
    var b = body(A); if (!b) return;
    b.innerHTML = stateHTML(A, 'loading');
    A.news().then(function (n) {
      var fn = p.t === 'ev' ? n && n.ev && n.ev[p.name] : p.id;
      if (!fn || !/^[\w-]+$/.test(fn)) throw new Error('missing');
      return fileLoad(fn);
    }).then(function (d) {
      var b2 = body(A); if (!b2 || A.role !== 'art') return;
      if (p.t === 'ev') {
        var evs = A.schedFind(p.name);
        var sum = evs.length ? '<section class="pg-sum"><h2 class="pg-h">' + esc(T('pg.ev_when')) + '</h2><ul>' + evs.map(function (e) { return '<li><b>' + esc(e.title) + '</b><span>' + esc(A.evMeta(e, 'dom')) + '</span></li>'; }).join('') + '</ul></section>' : '';
        b2.innerHTML = sum + (d.items || []).map(function (it) { return itemHTML(A, it, true); }).join('') + footHTML(A, null, 'dom');
      } else {
        var t = b2.closest('.wr-screen').querySelector('.wr-title--sub'); if (t && d.title) t.textContent = d.title;
        b2.innerHTML = itemHTML(A, d, false) + footHTML(A, null, 'dom');
      }
    }).catch(function () { var b2 = body(A); if (b2 && A.role === 'art') b2.innerHTML = stateHTML(A, 'error', T('pg.art_err'), 'pg-retry'); });
  }

  // ---------- 教練：我的選手 ----------
  function fb() { var C = W.WRCloud; return C && C.fb ? C.fb() : null; }
  function col(f) { return f.F.collection(f.db, 'users', f.uid, 'cplayers'); }
  function cpLoad(A, force) {
    var f = fb(); if (!f) { cp.st = W.WRCloud && W.WRCloud.enabled ? 'login' : 'off'; return Promise.resolve(); }
    if (cp.st === 'ok' && cp.uid === f.uid && !force) return Promise.resolve();
    cp.st = 'loading'; cp.uid = f.uid;
    return f.F.getDocs(f.F.query(col(f), f.F.orderBy('created', 'desc'), f.F.limit(300))).then(function (qs) {
      cp.list = qs.docs.map(function (d) { var x = d.data(); x.id = d.id; return x; }); cp.st = 'ok';
    }, function () { cp.st = 'error'; });
  }
  function plSub(x) { return x.kind === 'mid' ? '@' + x.mid : T('pg.cp_manual'); }
  function cplayersHTML(A) {
    if (cp.st === 'login' || cp.st === 'off') return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + A.svg('lock') + '</span><span class="r-body"><span class="r-title">' + esc(T('pg.cp_login')) + '</span><span class="r-meta">' + esc(T('pg.cp_login_d')) + '</span></span>' +
      (cp.st === 'login' ? '<button type="button" class="wr-chip wr-chip--primary wr-press" data-act="cp-login">' + esc(T('pg.cp_login_btn')) + '</button>' : '') + '</div>';
    if (cp.st === 'loading' || cp.st === 'idle') return stateHTML(A, 'loading');
    if (cp.st === 'error') return stateHTML(A, 'error', T('pg.cp_err'), 'pg-retry');
    return '<button type="button" class="pg-add wr-press" data-act="cp-new">' + A.svg('plus') + '<span>' + esc(T('pg.cp_add')) + '</span></button>' +
      (cp.list.length ? '<ul class="wr-list pg-players">' + cp.list.map(function (x) {
        return '<li><button type="button" class="wr-row wr-press" data-act="cp-open:' + esc(x.id) + '"><span class="r-ic">' + A.svg('users') + '</span><span class="r-body"><span class="r-title">' + esc(x.name) + '</span><span class="r-meta">' + esc(plSub(x)) + '</span></span><span class="r-end">' + A.svg('chevron', 'wr-ic wr-ic--sm') + '</span></button></li>';
      }).join('') + '</ul>' : '<p class="pg-note pg-note--c">' + esc(T('pg.cp_none')) + '</p>');
  }
  function paintCp(A) { var b = body(A); if (b && A.role === 'cplayers') b.innerHTML = cplayersHTML(A); }
  function newForm(A) {
    var kind = 'mid';
    var el = A.openSheet('<section class="fm-sheet fm-sheet--form" role="dialog" aria-modal="true" aria-labelledby="cpH"><div class="grab"></div><h2 id="cpH">' + esc(T('pg.cp_add')) + '</h2>' +
      '<div class="fm-toggle fm-toggle--sheet" role="tablist"><span role="tab" tabindex="0" class="wr-press on" aria-selected="true" data-k="mid">' + esc(T('pg.cp_by_mid')) + '</span><span role="tab" tabindex="0" class="wr-press" aria-selected="false" data-k="name">' + esc(T('pg.cp_by_name')) + '</span></div>' +
      '<label class="fm-lab" id="cpMidL"><span>' + esc(T('pg.cp_mid')) + '</span></label><input class="fm-input fm-in" id="cpMid" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + esc(T('pg.cp_mid_ph')) + '">' +
      '<label class="fm-lab"><span id="cpNameL">' + esc(T('pg.cp_name_opt')) + '</span></label><input class="fm-input fm-in" id="cpName" maxlength="30" autocomplete="off">' +
      '<p class="pg-note" id="cpErr" role="alert"></p>' +
      '<div class="g-btns"><button type="button" class="wr-btn wr-press" data-act="sheet-x">' + esc(T('entry.cancel')) + '</button><button type="button" class="wr-btn wr-btn--primary wr-press" id="cpGo">' + esc(T('pg.cp_save')) + '</button></div></section>');
    var q = function (s) { return el.querySelector(s); };
    el.querySelectorAll('[data-k]').forEach(function (t) {
      t.onclick = function () {
        kind = t.dataset.k;
        el.querySelectorAll('[data-k]').forEach(function (u) { var on = u === t; u.classList.toggle('on', on); u.setAttribute('aria-selected', on); });
        q('#cpMid').hidden = q('#cpMidL').hidden = kind !== 'mid';
        q('#cpNameL').textContent = T(kind === 'mid' ? 'pg.cp_name_opt' : 'pg.cp_name');
        q('#cpErr').textContent = '';
      };
    });
    q('#cpGo').onclick = function () {
      var f = fb(); if (!f) return;
      var err = function (k) { q('#cpErr').textContent = T(k); b.disabled = false; };
      var b = q('#cpGo'); b.disabled = true;
      var name = q('#cpName').value.trim(), mid = q('#cpMid').value.trim(), F = f.F;
      var save = function (d) {
        d.created = F.serverTimestamp(); d.updated = F.serverTimestamp();
        return F.setDoc(F.doc(col(f)), d).then(function () { A.closeSheet(); A.toast(T('pg.cp_added', [d.name])); cpLoad(A, true).then(function () { paintCp(A); }); }, function (e) { err('pg.cp_save_err'); });
      };
      if (kind === 'name') { if (!name) return err('pg.cp_need_name'); return save({ name: name.slice(0, 30), kind: 'name' }); }
      if (!/^[A-Za-z0-9_]{3,20}$/.test(mid)) return err('pg.cp_bad_mid');
      if (cp.list.some(function (x) { return x.kind === 'mid' && String(x.mid).toLowerCase() === mid.toLowerCase(); })) return err('pg.cp_dup');
      F.getDoc(F.doc(f.db, 'usernames', mid.toLowerCase())).then(function (s) { // 只讀會員 ID 對照表（會員 ID → uid），不讀對方資料
        var u = s.exists() && s.data().uid; if (!u) return err('pg.cp_no_mid');
        return save({ name: (name || mid).slice(0, 30), kind: 'mid', mid: mid, puid: u });
      }, function () { err('pg.cp_save_err'); });
    };
  }

  // ---------- 教練：選手詳情 ----------
  function player(id) { for (var i = 0; i < cp.list.length; i++) if (cp.list[i].id === id) return cp.list[i]; return null; }
  function recsLoad(id) {
    var f = fb(); if (!f) return Promise.reject(new Error('login'));
    return f.F.getDocs(f.F.query(f.F.collection(f.db, 'users', f.uid, 'cplayers', id, 'recs'), f.F.orderBy('created', 'desc'), f.F.limit(300))).then(function (qs) {
      cp.recs[id] = qs.docs.map(function (d) { var x = d.data(); x.id = d.id; return x; }); return cp.recs[id];
    });
  }
  function tName(id) { var t = App.T && App.T[id]; return t ? t.name : (id || ''); }
  function recRows(A, list) {
    if (!list.length) return '<p class="pg-note">' + esc(T('pg.rec_none')) + '</p>';
    return '<ul class="wr-list">' + list.map(function (r) {
      var sc = r.totalDec != null ? (+r.totalDec).toFixed(1) : r.total != null ? String(r.total) : '—';
      var meta = [r.date ? ymd(r.date) : '', tName(r.targetId), r.n ? T('prec.n_shots', [r.n]) : ''].filter(Boolean).join(T('entry.dot'));
      return '<li><div class="wr-row"><span class="r-ic">' + A.svg(r.src === 'sius' ? 'scan' : 'target') + '</span><span class="r-body"><span class="r-title">' + esc(sc) + '</span><span class="r-meta">' + esc(meta) + '</span></span></div></li>';
    }).join('') + '</ul>';
  }
  function cplayerHTML(A, p, recs) {
    var sec = function (src, ttl) {
      return '<section class="wr-section pg-sec"><div class="wr-sec-head"><h2 class="wr-sec-title">' + esc(T(ttl)) + '</h2><span class="wr-sec-act"><button type="button" class="wr-chip wr-chip--primary wr-press" data-act="cp-rec:' + src + '">' + A.svg('plus', 'wr-ic wr-ic--sm') + esc(T('pg.rec_add')) + '</button></span></div>' +
        '<div class="wr-sec-body">' + (recs ? recRows(A, recs.filter(function (r) { return r.src === src; })) : stateHTML(A, 'loading')) + '</div></section>';
    };
    var first = p && p.next === 'sius' ? ['sius', 'analysis'] : ['analysis', 'sius'];
    return first.map(function (s) { return sec(s, s === 'sius' ? 'pg.rec_sius' : 'pg.rec_ana'); }).join('') +
      '<div class="pg-danger"><button type="button" class="wr-chip wr-press" data-act="cp-del">' + A.svg('trash', 'wr-ic wr-ic--sm') + esc(T('pg.cp_del')) + '</button></div>';
  }
  function paintPl(A, p) {
    var b = body(A); if (!b || A.role !== 'cplayer' || !A.param || A.param.id !== p.id) return;
    var pl = player(p.id);
    if (!pl) { b.innerHTML = stateHTML(A, 'error', T('pg.cp_err'), 'pg-retry'); return; }
    b.innerHTML = cplayerHTML(A, p, cp.recs[p.id] || null);
    recsLoad(p.id).then(function (r) { var b2 = body(A); if (b2 && A.role === 'cplayer' && A.param && A.param.id === p.id) b2.innerHTML = cplayerHTML(A, p, r); },
      function () { var b2 = body(A); if (b2 && A.role === 'cplayer' && A.param && A.param.id === p.id) b2.innerHTML = stateHTML(A, 'error', T('pg.cp_err'), 'pg-retry'); });
  }
  // 帶著「目前選手」去共用的分析／小白單畫面；上一頁＝回選手詳情（App.back 的 base）
  var ctx = { pl: null, snap: null, keys: {} };
  App.coachCtx = {
    get player() { return ctx.pl; },
    on: function () { return !!ctx.pl && (App.curTab === 'analysis' || App.curTab === 'sius'); },
    has: function (key) { return !!(ctx.pl && key && ctx.keys[key]); },
    begin: function (pl, snap, tab) {
      ctx.pl = { id: pl.id, name: pl.name }; ctx.snap = snap; ctx.keys = {};
      (cp.recs[pl.id] || []).forEach(function (r) { if (r.key) ctx.keys[r.key] = 1; });
      if (App.back && App.back.base) App.back.base(function () { var s = ctx.snap; App.coachCtx.end(); if (App.entry) App.entry.api.restore(s); });
      try { App.showTab(tab); window.scrollTo(0, 0); } catch (e) {}
      if (App.back && App.back.resetTabs) App.back.resetTabs();
      if (App.toast) App.toast(T('pg.ctx_on', [pl.name]));
      if (App.prec && App.prec.sync) try { App.prec.sync(); } catch (e) {}
    },
    end: function () { var was = !!ctx.pl; ctx.pl = null; ctx.snap = null; ctx.keys = {}; if (was) { if (App.back && App.back.base) App.back.base(null); if (App.prec && App.prec.sync) try { App.prec.sync(); } catch (e) {} } },
    add: function (entry) { // 從 app-precords.js add() 轉過來：存到這位選手（不進教練自己的個人紀錄）
      var f = fb(), pl = ctx.pl; if (!f || !pl || !entry) { if (App.toast) App.toast(T('prec.nothing')); return false; }
      if (ctx.keys[entry.key]) { if (App.toast) App.toast(T('prec.already')); return false; }
      var F = f.F, d = { src: entry.src === 'sius' ? 'sius' : 'analysis', key: String(entry.key).slice(0, 200), created: F.serverTimestamp() };
      if (/^\d{4}-\d{2}-\d{2}$/.test(entry.date || '')) d.date = entry.date;
      if (entry.targetId) d.targetId = String(entry.targetId).slice(0, 20);
      ['n', 'total', 'totalDec', 'avgDec'].forEach(function (k) { if (typeof entry[k] === 'number' && isFinite(entry[k])) d[k] = k === 'n' ? Math.round(entry[k]) : entry[k]; });
      var id = W.WRPrec && W.WRPrec.idOf ? W.WRPrec.idOf(entry.key) : null;
      ctx.keys[entry.key] = 1;
      F.setDoc(id ? F.doc(f.db, 'users', f.uid, 'cplayers', pl.id, 'recs', id) : F.doc(F.collection(f.db, 'users', f.uid, 'cplayers', pl.id, 'recs')), d).then(function () {
        if (App.toast) App.toast(T('pg.rec_added', [pl.name])); delete cp.recs[pl.id];
      }, function () { delete ctx.keys[entry.key]; if (App.toast) App.toast(T('pg.cp_save_err')); if (App.prec && App.prec.sync) App.prec.sync(); });
      if (App.prec && App.prec.sync) setTimeout(function () { App.prec.sync(); }, 0);
      return true;
    }
  };
  // 刪帳號時一起刪（cloud.js deleteAccount 會呼叫）
  App.cplayersPurge = function () {
    var f = fb(); if (!f) return Promise.resolve();
    var F = f.F;
    return F.getDocs(col(f)).then(function (qs) {
      var chain = Promise.resolve();
      qs.docs.forEach(function (d) {
        chain = chain.then(function () { return F.getDocs(F.collection(f.db, 'users', f.uid, 'cplayers', d.id, 'recs')); }).then(function (rs) {
          var b = F.writeBatch(f.db); rs.docs.slice(0, 450).forEach(function (r) { b.delete(r.ref); }); b.delete(d.ref); return b.commit();
        });
      });
      return chain;
    }).catch(function () {});
  };

  // ---------- 介面（app-entry.js 呼叫）----------
  function label(k, p) {
    if (k === 'ndom') return T('entry.n_ndom'); if (k === 'nintl') return T('entry.n_nintl');
    if (k === 'cplayers') return T('pg.cp_title'); if (k === 'cplayer') { var pl = p && player(p.id); return pl ? pl.name : T('pg.cp_title'); }
    if (k === 'art') return p && p.t === 'ev' ? p.name : p && p.t === 'iev' ? (App.entry && App.entry.api.zhT('t', p.name)) || T('pg.art') : T('pg.art');
    return '';
  }
  function html(k, p, A) {
    if (k === 'ndom') return { title: T('entry.n_ndom'), sub: T('pg.ndom_sub'), body: stateHTML(A, 'loading') };
    if (k === 'nintl') return { title: T('entry.n_nintl'), sub: T('pg.nintl_sub'), body: stateHTML(A, 'loading') };
    if (k === 'art') return { title: p && p.t === 'ev' ? p.name : p && p.t === 'iev' ? A.zhT('t', p.name) || T('pg.art') : T('pg.art'), body: stateHTML(A, 'loading') };
    if (k === 'cplayers') return { title: T('pg.cp_title'), sub: T(p === 'sius' ? 'pg.cp_sub_sius' : p === 'analysis' ? 'pg.cp_sub_ana' : 'pg.cp_sub'), body: cplayersHTML(A) };
    if (k === 'cplayer') { var pl = p && player(p.id); return { title: pl ? pl.name : T('pg.cp_title'), sub: pl ? plSub(pl) : '', body: stateHTML(A, 'loading') }; }
    return {};
  }
  function bind(k, p, A) {
    if (k === 'ndom' || k === 'nintl') { paintNews(A, k === 'ndom' ? 'dom' : 'intl'); return; }
    if (k === 'art') { A.schedLoad(); paintArt(A, p || {}); return; }
    if (k === 'cplayers') { cpLoad(A).then(function () { paintCp(A); }); return; }
    if (k === 'cplayer') { if (!player(p && p.id)) cpLoad(A, true).then(function () { paintPl(A, p || {}); }); else paintPl(A, p); }
  }
  function act(a, A) {
    if (a.indexOf('art:n:') === 0) { A.go('art', { t: 'n', id: a.slice(6) }); return; }
    if (a.indexOf('art:in:') === 0) { A.go('art', { t: 'in', id: a.slice(7) }); return; } // v4.7.0 中文版國際新聞
    if (a === 'pg-retry') { cp.st = 'idle'; A.render(); return; }
    if (a === 'cp-login') { A.close(); if (W.WRMember && W.WRMember.goAcct) W.WRMember.goAcct(); return; }
    if (a === 'cp-new') { newForm(A); return; }
    if (a.indexOf('cp-open:') === 0) { A.go('cplayer', { id: a.slice(8), next: A.role === 'cplayers' ? A.param : null }); return; }
    if (a.indexOf('cp-rec:') === 0) {
      var pl = player(A.param && A.param.id); if (!pl) return;
      var snap = A.snapshot(); A.close(); App.coachCtx.begin(pl, snap, a.slice(7) === 'sius' ? 'sius' : 'analysis'); return;
    }
    if (a === 'cp-del') {
      var p2 = player(A.param && A.param.id), f = fb(); if (!p2 || !f) return;
      var el = A.openSheet('<section class="fm-sheet fm-sheet--form" role="dialog" aria-modal="true" aria-labelledby="cpDH"><div class="grab"></div><h2 id="cpDH">' + esc(T('pg.cp_del_q', [p2.name])) + '</h2><p class="pg-note">' + esc(T('pg.cp_del_d')) + '</p>' +
        '<div class="g-btns"><button type="button" class="wr-btn wr-press" data-act="sheet-x">' + esc(T('entry.cancel')) + '</button><button type="button" class="wr-btn wr-btn--primary wr-press" id="cpDGo">' + esc(T('pg.cp_del')) + '</button></div></section>');
      el.querySelector('#cpDGo').onclick = function () {
        this.disabled = true;
        var F = f.F;
        F.getDocs(F.collection(f.db, 'users', f.uid, 'cplayers', p2.id, 'recs')).then(function (rs) {
          var b = F.writeBatch(f.db); rs.docs.slice(0, 450).forEach(function (r) { b.delete(r.ref); }); b.delete(F.doc(col(f), p2.id)); return b.commit();
        }).then(function () { cp.list = cp.list.filter(function (x) { return x.id !== p2.id; }); A.closeSheet(); A.toast(T('pg.cp_deleted')); A.back(); }, function () { A.closeSheet(); A.toast(T('pg.cp_save_err')); });
      };
    }
  }
  // 登入狀態改變：我的選手重讀
  if (W.WRCloud && W.WRCloud.on) W.WRCloud.on(function () { var f = fb(); if ((f ? f.uid : null) !== cp.uid || cp.st === 'login') { cp.st = 'idle'; cp.recs = {}; var A = App.entry && App.entry.api; if (A && A.host && !A.host.hidden && A.role === 'cplayers') cpLoad(A).then(function () { paintCp(A); }); } });
  W.WREntryPages = { has: has, html: html, bind: bind, act: act, label: label, _cp: cp };
})(window.WRApp = window.WRApp || {});
