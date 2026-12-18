/* WRbeta v4.4.0 討論區（White 2026-12-11 定案；美術：Figma仔 forum-handoff-v1，樣式 src/forum.css）
 * - 一個共用討論區：要登入才能看、才能發；會員 ID 登入時取（4–16 字、不能改），暱稱可以改；顯示「暱稱 @ID」。
 * - 列表＝收合的標題條（C_list_v4），點一條就從那條原地撐開成全頁（C_open_v5）；再點標題／左上返回／Android 返回＝縮回，保留捲動位置。
 * - 讚／倒讚（文章、留言都有）；倒讚人數只有站長看得到（v4.5.0 起；Firestore 不存倒讚數，站長用 count() 算）；不能讚自己的文章、留言。
 * - 留言無限層（Threads 式細線）；畫面上直接顯示 3 層，更深的用「查看更多回覆（N）」打開同一套樣式的留言串頁。
 * - 發文間隔 60 秒、留言 15 秒；標題 30、內文 500、留言 500、分類 12 字（v4.5.0：一個 emoji 算 1 字，glen() 跟 firestore.rules glen() 同一個式子；暱稱、檢舉理由照舊算 UTF-16）。
 * - v4.5.0：管理員也能刪別人的文章、留言；打開文章時文章和留言分片同時讀，文章的 cmN 比較大才補讀；展開頁頁首不寫「討論區」。
 * - 照片每篇最多 2 張：壓縮到 300KB 內（上限 700KB），每張一個文件＋約 20KB 縮圖文件；留言不能放照片。
 * - 管理員隱藏的文章：作者和管理員看得到（標「已被管理員隱藏」）；刪除帳號後文章、留言保留，名字用發文當時的快照。
 * - 檢舉理由自由填寫；不先審後發。沿用既有 Google 登入、管理員名單（admins）與停權（suspended）。
 * - 「待 White 確認」的做法都集中在 CFG（見 docs/V440_HANDOFF.md），要改只改這裡。 */
(function (W) {
  'use strict';
  var D = document, App = W.WRApp = W.WRApp || {};
  var CFG = {
    titleMax: 30, bodyMax: 500, cmMax: 500, catMax: 12, nickMax: 12, photosMax: 2, postGap: 60, cmGap: 15, pageSize: 20, cmLimit: 100, cmShard: 200,
    imgTarget: 300 * 1024, imgHard: 700 * 1024, thumbTarget: 20 * 1024, imgSide: 1600, thumbSide: 360,
    inlineDepth: 3,          // White 2026-12-11 確認：畫面上直接顯示 3 層，更深的走「查看更多回覆」（同一套樣式，最多 3 層）
    likeOwnComment: false,   // White 2026-12-11 確認：不能讚自己的留言（規則也擋）
    needNick: true,          // White 2026-12-11 確認：舊會員（沒有暱稱）要先補設暱稱
    headerLabel: 'none'      // White 2026-12-11：展開頁頁首不寫「討論區」（'none'）；'forum'＝寫討論區、'cat'＝寫分類
  };
  function len(s) { return String(s == null ? '' : s).length; } // ＝Firestore size()（UTF-16）：emoji 算 2（暱稱、檢舉理由用）
  // v4.5.0：一個 emoji 算 1 字＝一個字＋後面黏著的變體符號／膚色／組合（ZWJ）／旗幟兩碼算一個；跟 firestore.rules 的 glen() 同一個式子
  var GRX = /[\u{1F1E6}-\u{1F1FF}][\u{1F1E6}-\u{1F1FF}]|[^\u200D\uFE0E\uFE0F\u20E3][\uFE0E\uFE0F\u20E3\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]*(?:\u200D[^\u200D\uFE0E\uFE0F\u20E3][\uFE0E\uFE0F\u20E3\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]*)*/gu;
  function glen(s) { s = String(s == null ? '' : s); return s.replace(GRX, '_').length; }
  function gok(s, n) { return glen(s) <= n && len(s) <= n * 4; } // 規則另外限制原始長度 ≤ 4 倍
  var GTK = new RegExp(GRX.source + '|[\\s\\S]', 'gu');
  function gcut(el, n) { // 輸入框超過 n 字（emoji 算 1）就切到 n 字（maxlength 是 UTF-16 的 4 倍，只當保險）
    var v = el.value; if (gok(v, n)) return;
    var s0 = el.selectionStart, s1 = el.selectionEnd; // 雙子 PR #30：切字後游標留在原處，不跳到最後
    var t = v.match(GTK) || [], out = '', c = 0;
    for (var i = 0; i < t.length && c < n && (out + t[i]).length <= n * 4; i++, c++) out += t[i];
    el.value = out;
    if (el.setSelectionRange && s0 != null) try { el.setSelectionRange(Math.min(s0, out.length), Math.min(s1, out.length)); } catch (e) {}
  }

  var A = null, active = false, BE = null, mocked = false, pickHook = null;
  function newState(viewer) {
    return { viewer: viewer, cat: '', posts: [], hidden: [], cursor: null, more: false, loading: false, err: '', cats: [], profs: {}, rate: {}, gen: 0 };
  }
  var st = newState(null);
  var ov = [];     // 打開的全頁（文章、留言串、發文、看大圖）
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var IC = {
    cm: '<path d="M4 5.5h16v10.2H11l-4.5 3.8v-3.8H4z"/>',
    down: '<path d="M6 9.5 12 15.5 18 9.5"/>',
    eyeoff: '<path d="M3.5 12s3.2-6 8.5-6 8.5 6 8.5 6-3.2 6-8.5 6-8.5-6-8.5-6z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 4l16 16"/>',
    pen: '<path d="M4 20l1-4.2L16.2 4.6a1.9 1.9 0 0 1 2.7 0l.5.5a1.9 1.9 0 0 1 0 2.7L8.2 19z"/><path d="M14.5 6.4l3.1 3.1"/>',
    left: '<path d="M15 5.5 8.5 12 15 18.5"/>',
    zoom: '<path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6"/>',
    thumb: '<path d="M3.8 10.5h3.4v9.2H3.8z"/><path d="M7.2 10.5 10.6 4.3c1.6-.1 2.5 1.1 2.2 2.6l-.6 2.9h5.4c1.3 0 2.2 1.2 1.9 2.4l-1.3 5.6c-.2 1-1.1 1.7-2.1 1.7H7.2"/>',
    reply: '<path d="M10 6 4 11.5 10 17"/><path d="M4.5 11.5h8.5a6 6 0 0 1 6 6v1"/>',
    more: '<circle cx="12" cy="5.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.5" fill="currentColor" stroke="none"/>',
    send: '<path d="M20.5 3.5 3.5 10.8l6.3 2.4 2.4 6.3z"/><path d="M9.8 13.2 20.5 3.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    tag: '<path d="M4 12.5V5.5a1.5 1.5 0 0 1 1.5-1.5h7l7.5 7.5-8.5 8.5z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    img: '<rect x="3.5" y="5" width="17" height="14" rx="2.4"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3L15 13l5 4.5"/>',
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    card: '<rect x="3.5" y="6" width="17" height="12" rx="2.6"/><circle cx="9" cy="11" r="2"/><path d="M5.8 16c.4-1.6 1.6-2.4 3.2-2.4s2.8.8 3.2 2.4M14.5 10h3.5M14.5 13h3.5"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.4"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/><path d="M12 14.6v2.2"/>',
    shield: '<path d="M12 3.5 5 6.2v5.3c0 4.2 2.8 7.4 7 9 4.2-1.6 7-4.8 7-9V6.2z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
    flag: '<path d="M5.5 21V4"/><path d="M5.5 4.5h11.2l-2.2 4 2.2 4H5.5"/>'
  };
  function ic(n, cls) { return IC[n] ? '<svg class="' + (cls || 'wr-ic') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + IC[n] + '</svg>' : A.svg(n, cls); }
  function toast(m) { if (A) A.toast(m); }
  function M() { return W.WRMember || {}; }
  function me() { var m = M(); return mocked ? (BE.uid && BE.uid()) : (m.uid || null); }
  function prof() { return M().profile; }
  function admin() { return !!M().admin; }
  function owner() { var P0 = W.WRMemberParts; return !!(P0 && P0.ownerMe && P0.ownerMe()); } // v4.5.0：站長（倒讚數只有站長看得到）
  function myNick(p) { p = p || prof() || {}; return p.nick || p.mid || ''; }
  function errOf(e) { return String((e && (e.code || e.message)) || e || '').replace(/^firestore\//, ''); }
  function fail(e) { var c = errOf(e); toast(c === 'permission-denied' ? wrT('forum.err_denied') : c === 'unavailable' ? wrT('forum.err_offline') : wrT('forum.err_any', [c])); }

  // ---------- 時間 ----------
  function ago(ms) {
    if (!ms) return wrT('forum.t_now');
    var s = (Date.now() - ms) / 1000, d = new Date(ms), hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    if (s < 60) return wrT('forum.t_now');
    if (s < 3600) return wrT('forum.t_min', [Math.floor(s / 60)]);
    var y = new Date(); y.setHours(0, 0, 0, 0);
    if (ms >= y.getTime()) return wrT('forum.t_hour', [Math.floor(s / 3600)]);
    if (ms >= y.getTime() - 864e5) return wrT('forum.t_yday', [hm]);
    return (d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '/' : '') + (d.getMonth() + 1) + '/' + d.getDate();
  }

  // ---------- 名字（暱稱 @ID；刪除帳號的人用快照） ----------
  function who(x) {
    var p = st.profs[x.uid];
    return { nick: (p && (p.nick || p.mid)) || x.nick || x.mid || '?', mid: (p && p.mid) || x.mid || '', av: p && p.avatarOn && p.avatar ? p.avatar : '', gone: p === null };
  }
  function avHTML(w, cls) {
    if (w.av) return '<span class="fm-av ' + (cls || '') + '" style="background-image:url(&quot;' + esc(w.av) + '&quot;);background-size:cover;background-position:center" aria-hidden="true"></span>';
    return '<span class="fm-av ' + (cls || '') + (w.gone ? ' fm-av--gone' : '') + '" aria-hidden="true">' + esc(Array.from(w.nick || '?')[0] || '?') + '</span>';
  }
  function loadProfs(uids) {
    var profiles = st.profs;
    var need = uids.filter(function (u, i) { return u && uids.indexOf(u) === i && !(u in st.profs); });
    if (!need.length) return Promise.resolve();
    return BE.profiles(need).then(function (m) { need.forEach(function (u) { profiles[u] = m[u] || null; }); }, function () {});
  }

  // ---------- 門檻：沒登入／沒會員資料／沒暱稱 ----------
  function gate() {
    if (mocked) { if (!me()) return 'login'; var p0 = prof(); if (!p0) return 'signup'; return CFG.needNick && !p0.nick ? 'nick' : ''; }
    var C = W.WRCloud;
    if (!C || !C.enabled) return 'off';
    var m = M();
    if (!m.signedIn || !m.signedIn()) return 'login';
    var p = m.profile;
    if (p === undefined) return 'wait';
    if (!p) return 'signup';
    if (CFG.needNick && !p.nick) return 'nick';
    return '';
  }

  // 會員或權限變更時，先清掉前一位使用者的清單與面板，再產生畫面。
  function syncViewer(g) {
    var prev = st.viewer, viewer = { uid: me(), gate: g, admin: admin(), owner: owner() };
    var same = prev && prev.uid === viewer.uid && prev.gate === g;
    if (same && prev.admin === viewer.admin && prev.owner === viewer.owner) return false;
    if (active && root('.fm-sheet-wrap .fm-sheet') && A.closeSheet) A.closeSheet();
    // 同帳號增加角色時保留輸入。撤銷角色時先清除受限內容，僅保留自己尚未送出的文字。
    if (same && !g && (!prev.admin || viewer.admin) && (!prev.owner || viewer.owner)) {
      st.viewer = viewer;
      return true;
    }
    var next = newState(viewer);
    if (same && !g) {
      next.rate = st.rate;
      var o = topOv('thread') || topOv('post'), ta = o && o.el.querySelector('#fmReply');
      if (ta && ta.value && cur && !cur.sending) {
        next.draft = { pid: cur.post.id, to: cur.to || o.cid || null, text: ta.value };
      }
    }
    if (!(same && !g && cmp)) while (ov.length) closeOv(true);
    st = next;
    return true;
  }

  // ---------- 列表頁 ----------
  function topbar() {
    return '<div class="wr-topbar wr-in" style="--i:0"><button type="button" class="wr-iconbtn wr-press" data-f="social" aria-label="' + esc(wrT('forum.back_social')) + '">' + ic('left') + '</button>' +
      '<button type="button" class="wr-pill wr-press" data-f="player">' + A.svg('back', 'wr-ic wr-ic--sm') + esc(wrT('coach.to_player')) + '</button></div>';
  }
  // v4.5.0：討論區列表頁的分頁列改由進板畫面的 dock（#entryDock，app-entry.js FORUM_TABS）顯示
  function html(api) {
    if (api) A = api; if (!A) return '';
    var g = gate(); syncViewer(g);
    if (g === 'nick') return nickHTML();
    var head = '<div class="wr-head wr-head--row wr-in" style="--i:1"><h1 class="wr-title fm-h1">' + esc(wrT('entry.s_forum')) + '</h1>' +
      (!g && admin() ? '<button type="button" class="wr-chip wr-press fm-adm-chip" data-f="reports">' + ic('shield', 'wr-ic wr-ic--sm') + esc(wrT('forum.reports')) + '</button>' : '') + '</div>';
    return '<div class="wr-screen" id="fmScreen">' + topbar() + head + (g ? '' : '<div class="fm-seg fm-seg--auto wr-in" style="--i:2;margin-bottom:14px" id="fmSeg">' + segHTML() + '</div><div class="wr-in" style="--i:3" id="fmListBox">' + listHTML() + '</div>') + '</div>' +
      (g ? gateHTML(g) : '') + (g ? '' : '<button type="button" class="fm-fab wr-press wr-in" data-f="compose" aria-label="' + esc(wrT('forum.post')) + '">' + ic('pen') + esc(wrT('forum.post')) + '</button>');
  }
  function gateHTML(g) {
    var t = { login: ['forum.g_login_h', 'forum.g_login_p', 'forum.g_login_btn'], signup: ['forum.g_signup_h', 'forum.g_signup_p', 'forum.g_signup_btn'], wait: ['forum.g_wait_h', 'forum.g_wait_p', ''], off: ['forum.g_off_h', 'forum.g_off_p', ''] }[g];
    return '<div class="fm-gatescrim"></div><section class="fm-gate" aria-labelledby="fmGateH"><div class="g-ic">' + ic('lock') + '</div><h2 id="fmGateH">' + esc(wrT(t[0])) + '</h2><p>' + esc(wrT(t[1])) + '</p>' +
      '<div class="g-btns">' + (t[2] ? '<button type="button" class="wr-btn wr-btn--primary wr-press" data-f="g-' + g + '">' + esc(wrT(t[2])) + '</button>' : '') + '<button type="button" class="wr-btn wr-press" data-f="social">' + esc(wrT('forum.back_social')) + '</button></div>' +
      (g === 'login' ? '<div class="g-foot">' + wrT('forum.g_login_foot') + '</div>' : '') + '</section>';
  }
  function segHTML() {
    var a = [['', wrT('forum.all')]].concat(st.cats.slice(0, 12).map(function (c) { return [c.k, c.name]; }));
    if (st.cat && !a.some(function (x) { return x[0] === st.cat; })) a.push([st.cat, st.cat]);
    return a.map(function (x) { return '<button type="button" class="wr-chip wr-press' + (x[0] === st.cat ? ' wr-chip--primary" aria-pressed="true"' : '" aria-pressed="false"') + ' data-cat="' + esc(x[0]) + '">' + esc(x[1]) + '</button>'; }).join('');
  }
  function shown() {
    var hid = st.hidden.filter(function (p) { return !st.cat || p.catKey === st.cat; });
    var all = st.posts.concat(hid.filter(function (h) { return !st.posts.some(function (p) { return p.id === h.id; }); }));
    return all.filter(function (p) { return p.status !== 'deleted'; }).sort(function (a, b) { return b.created - a.created; });
  }
  function listHTML() {
    var a = shown();
    if (st.loading && !a.length) return '<ul class="wr-list" aria-busy="true"><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li><li class="wr-skel" aria-hidden="true"><span class="sk-ic"></span><span class="sk-b"><i></i><i></i></span></li></ul><p class="wr-sr" role="status">' + esc(wrT('entry.loading')) + '</p>';
    if (st.err && !a.length) return '<div class="wr-state wr-state--error" role="alert"><span class="r-ic">' + A.svg('alert') + '</span><span class="r-body"><span class="r-title">' + esc(wrT('entry.error')) + '</span><span class="r-meta">' + esc(st.err) + '</span></span><button type="button" class="wr-chip wr-chip--primary wr-press" data-f="reload">' + esc(wrT('entry.retry')) + '</button></div>';
    if (!a.length) return '<div class="wr-state wr-state--empty" role="status"><span class="r-ic">' + A.svg('empty') + '</span><span class="r-body"><span class="r-title">' + esc(wrT('forum.empty')) + '</span><span class="r-meta">' + esc(wrT('forum.empty_d')) + '</span></span></div>';
    return '<ul class="ac-list" id="fmList">' + a.map(itemHTML).join('') + '</ul>' +
      (st.more ? '<div class="fm-more-wrap"><button type="button" class="wr-chip wr-press" data-f="more"' + (st.loading ? ' disabled' : '') + '>' + esc(wrT(st.loading ? 'entry.loading' : 'forum.load_more')) + '</button></div>' : '');
  }
  function itemHTML(p) {
    return '<li class="ac-item" data-pid="' + esc(p.id) + '"><div class="ac-bar wr-press" role="button" tabindex="0" data-f="open"><span class="ac-t">' + esc(p.title) + '</span>' +
      (p.status === 'hidden' ? '<span class="ac-hidden-ic" role="img" aria-label="' + esc(wrT('forum.hidden_by_admin')) + '">' + ic('eyeoff') + '</span>' : '') +
      '<span class="ac-n">' + ic('cm', 'wr-ic wr-ic--sm') + esc(wrT('forum.cm_n', [p.commentCount || 0])) + '</span><span class="ac-ch">' + ic('down') + '</span></div></li>';
  }
  function paintList() { var b = root('#fmListBox'); if (b) b.innerHTML = listHTML(); var s = root('#fmSeg'); if (s) s.innerHTML = segHTML(); }
  function root(sel) { return A && A.host ? A.host.querySelector(sel) : null; }
  function rerender() {
    if (!active || !A || !A.host) return;
    var v = A.host.querySelector('.wr-view'); if (!v) return;
    v.innerHTML = html(); wire();
  }

  function loadCats() { var state = st; return BE.cats().then(function (a) { if (state !== st) return; st.cats = a; var s = root('#fmSeg'); if (s) s.innerHTML = segHTML(); }, function () {}); }
  function loadList(reset) {
    if (st.loading && !reset) return Promise.resolve();
    var state = st, my = ++state.gen;
    function current() { return state === st && my === state.gen; }
    if (reset) { st.posts = []; st.cursor = null; st.more = false; st.err = ''; }
    st.loading = true; paintList();
    var jobs = [BE.list({ catKey: st.cat, cursor: st.cursor, admin: admin() })];
    if (reset && !admin()) jobs.push(BE.myHidden(me()).catch(function () { return []; }));
    return Promise.all(jobs).then(function (r) {
      if (!current()) return;
      st.posts = st.posts.concat(r[0].items); st.cursor = r[0].cursor; st.more = r[0].more;
      if (reset) st.hidden = r[1] || [];
    }, function (e) { if (current()) st.err = errOf(e); }).then(function () { if (current()) { st.loading = false; paintList(); } });
  }
  function loadRate() {
    var state = st, before = Object.assign({}, st.rate);
    return BE.rate().then(function (r) {
      if (state !== st) return;
      ['lastCm', 'lastPost'].forEach(function (k) {
        // 讀取期間剛送出成功的時間優先。
        if (st.rate[k] === before[k]) st.rate[k] = (r && r[k]) || 0;
      });
    }, function () {});
  }
  // 雙子 PR #27：手機時間跟伺服器不準時，最多只讓人等一個間隔（不會被鎖很久）；真正的限制由 Firestore 規則把關
  function waitLeft(k, gap) { var t = st.rate[k] || 0; return Math.min(gap, Math.ceil(gap - (Date.now() - t) / 1000)); }

  // ---------- 取暱稱（G_memberid_v2；會員 ID 已經在註冊時取好、不能改） ----------
  function nickHTML() {
    var p = prof() || {}, n = p.nick || p.mid || '';
    return '<div class="wr-screen" id="fmScreen"><div class="wr-topbar wr-in" style="--i:0"><button type="button" class="wr-iconbtn wr-press" data-f="social" aria-label="' + esc(wrT('forum.back_social')) + '">' + ic('left') + '</button><span class="fm-step"><b>' + esc(wrT('forum.nk_step')) + '</b></span></div>' +
      '<div class="wr-head wr-head--row wr-in" style="--i:1"><h1 class="wr-title fm-h1 fm-h1--long">' + esc(wrT('forum.nk_h')) + '</h1></div>' +
      '<section class="fm-panel wr-in" style="--i:2"><div class="fm-grp"><div class="fm-lab"><span>' + esc(wrT('forum.mid')) + '</span><small>' + esc(wrT('forum.mid_rule')) + '</small></div>' +
      '<div class="fm-input fm-idfield"><span class="at">@</span><span>' + esc(p.mid || '') + '</span><span class="lk">' + ic('lock') + esc(wrT('forum.locked')) + '</span></div></div>' +
      '<div class="fm-grp"><div class="fm-lab"><label for="fmNick">' + esc(wrT('forum.nick')) + '</label><small id="fmNickN">' + len(n) + ' / ' + CFG.nickMax + '</small></div>' +
      '<input class="fm-input fm-in" id="fmNick" maxlength="' + CFG.nickMax + '" autocomplete="off" value="' + esc(n) + '"><p class="fm-rule">' + esc(wrT('forum.nick_rule')) + '</p></div>' +
      '<div class="fm-info"><div class="i">' + ic('card') + '<div><b>' + esc(wrT('forum.nk_i1_b')) + '</b>' + esc(wrT('forum.nk_i1')) + '</div></div><div class="i">' + ic('pen') + '<div><b>' + esc(wrT('forum.nk_i2_b')) + '</b>' + esc(wrT('forum.nk_i2')) + '</div></div></div></section></div>' +
      '<nav class="wr-tabbar fm-bar wr-in" aria-label="' + esc(wrT('forum.actions')) + '" style="padding:8px"><button type="button" class="wr-btn wr-btn--primary wr-press" data-f="nick-go" style="flex:1">' + ic('ok') + esc(wrT('forum.nk_go')) + '</button></nav>';
  }
  function saveNick(btn) {
    var v = (root('#fmNick').value || '').trim();
    if (len(v) < 1 || len(v) > CFG.nickMax) { toast(wrT('forum.nick_bad', [CFG.nickMax])); return; }
    btn.disabled = true;
    var state = st;
    function current() { return active && st === state && A.host.contains(btn); }
    var p = mocked ? BE.setNick(v) : M().setNick(v);
    p.then(function () {
      if (!current()) return;
      toast(wrT('forum.nick_saved', [v])); rerender(); start();
    }, function (e) { if (current()) { btn.disabled = false; fail(e); } });
  }

  // ---------- 綁定 ----------
  function wire() {
    var v = A.host.querySelector('.wr-view'); if (!v || v._fm) return; v._fm = true;
    v.addEventListener('click', onClick);
    v.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role=button][data-f]')) { e.preventDefault(); onClick(e); } });
    v.addEventListener('input', function (e) { if (e.target.id === 'fmNick') { var n = root('#fmNickN'); if (n) n.textContent = len(e.target.value.trim()) + ' / ' + CFG.nickMax; } });
  }
  function bind(api) {
    A = api; active = true; if (!BE) BE = FB();
    wire(); start();
  }
  function start() { if (gate()) return; loadCats(); loadList(true); loadRate(); }
  function leave() { active = false; while (ov.length) closeOv(true); if (App.back) App.back.drop('forum-ov'); }
  D.addEventListener('wr-member', function () {
    if (!active) return;
    var g = gate();
    if (syncViewer(g) || (!g && !st.posts.length && !st.loading)) { rerender(); if (!g) start(); }
  }, true);

  function onClick(e) {
    var t = e.target.closest('[data-f], [data-cat]'); if (!t) return;
    if (t.hasAttribute('data-cat') && !t.dataset.f) { st.cat = t.dataset.cat; loadList(true); return; }
    var f = t.dataset.f, li = t.closest('[data-pid]');
    switch (f) {
      case 'social': A.back(); break;
      case 'player': A.close(); break;
      case 'top': var sc = root('#fmScreen'); if (sc) { if (sc.scrollTop > 10) sc.scrollTo({ top: 0, behavior: A.reduce() ? 'auto' : 'smooth' }); else if (!gate()) { loadCats(); loadList(true); } } break;
      case 'sched:dom': case 'sched:intl': A.sched(f.slice(6)); break;
      case 'disputes': A.back(); setTimeout(function () { var s = A.host && A.host.querySelector('#entryDisputes'); if (s) s.scrollIntoView({ block: 'start' }); }, 60); break;
      case 'g-login': if (W.WRCloud && W.WRCloud.signIn) W.WRCloud.signIn('google'); break;
      case 'g-signup': if (M().openSignup) M().openSignup(); break;
      case 'nick-go': saveNick(t); break;
      case 'reload': loadList(true); break;
      case 'more': loadList(false); break;
      case 'open': if (li) openPost(li.dataset.pid); break;
      case 'compose': openCompose(); break;
      case 'reports': openReports(); break;
    }
  }

  // ---------- 全頁（原地撐開／縮回） ----------
  function openOv(kind, inner, onClose) {
    var el = D.createElement('div'); el.className = 'fm-open fm-open--' + kind; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.innerHTML = inner; A.host.appendChild(el);
    var o = { el: el, kind: kind, onClose: onClose };
    ov.push(o); A.host.classList.add('fm-is-open');
    // v4.6.0（White 2026-12-11）：頁面切換不用淡入淡出 → 約 0.15 秒從右滑入；減少動態效果／主題動畫關閉時直接切換
    if (!(A.motionOff ? A.motionOff() : A.reduce()) && el.animate) {
      try { el.animate([{ transform: 'translateX(100%)' }, { transform: 'none' }], { duration: 150, easing: 'cubic-bezier(.2,.8,.2,1)' }); } catch (er) {}
    }
    if (App.back) App.back.push('forum-ov', function () { closeOv(); });
    kbOn();
    return o;
  }
  function closeOv(quiet) {
    var o = ov.pop(); if (!o) return;
    if (o.onClose) { try { o.onClose(); } catch (e) {} }
    if (!ov.length) A.host.classList.remove('fm-is-open');
    if (!quiet && !(A.motionOff ? A.motionOff() : A.reduce()) && o.el.animate) { // v4.6.0：上一頁＝往右滑出（約 0.15 秒）
      try { var an = o.el.animate([{ transform: 'none' }, { transform: 'translateX(100%)' }], { duration: 150, easing: 'cubic-bezier(.4,0,.2,1)' }); an.onfinish = function () { o.el.remove(); }; setTimeout(function () { o.el.remove(); }, 400); } catch (er) { o.el.remove(); }
    } else o.el.remove();
    if (App.back) { App.back.drop('forum-ov'); if (ov.length) App.back.push('forum-ov', function () { closeOv(); }); }
    if (!ov.length) kbOff();
  }
  // 鍵盤彈出時回覆列跟著往上（visualViewport）
  var kbF = null;
  function kbOn() {
    if (kbF || !W.visualViewport) return;
    kbF = function () { var vv = W.visualViewport, k = Math.max(0, W.innerHeight - vv.height - vv.offsetTop); if (A && A.host) A.host.style.setProperty('--fm-kb', Math.round(k) + 'px'); };
    W.visualViewport.addEventListener('resize', kbF); W.visualViewport.addEventListener('scroll', kbF); kbF();
  }
  function kbOff() { if (!kbF) return; W.visualViewport.removeEventListener('resize', kbF); W.visualViewport.removeEventListener('scroll', kbF); kbF = null; if (A && A.host) A.host.style.removeProperty('--fm-kb'); }
  function topOv(kind) { for (var i = ov.length - 1; i >= 0; i--) if (!kind || ov[i].kind === kind) return ov[i]; return null; }

  // ---------- 文章展開頁（C_open_v5） ----------
  var cur = null; // { post, cms:[], votes:{}, thumbs:{}, dis:{}, rep:0, to:null }
  function findPost(pid) { return shown().filter(function (p) { return p.id === pid; })[0] || null; }
  function openPost(pid, post) {
    var p = post || findPost(pid); if (!p) return;
    cur = { post: p, cms: [], votes: {}, voting: Object.create(null), thumbs: {}, dis: {}, rep: null, to: null, loaded: false };
    var o = openOv('post', postHTML(), function () { cur = null; });
    bindOv(o);
    loadPost();
  }
  function headLabel(p) { return CFG.headerLabel === 'cat' && p && p.cat ? p.cat : CFG.headerLabel === 'forum' ? wrT('entry.s_forum') : ''; }
  function postHTML() {
    var p = cur.post;
    return '<div class="wr-screen fm-oscreen"><div class="th-top"><button type="button" class="th-back wr-press" data-o="close" aria-label="' + esc(wrT('forum.back_list')) + '">' + ic('left') + '</button><span class="th-name">' + esc(headLabel(p)) + '</span><span class="th-sp"></span>' +
      '<button type="button" class="th-back th-more wr-press" data-o="pmore" aria-label="' + esc(wrT('forum.more')) + '">' + ic('more') + '</button></div>' +
      '<div class="fm-ov-body">' + postBody() + '</div></div>' + replyBar();
  }
  function postBody() {
    var p = cur.post, w = who(p), mine = p.uid === me(), v = cur.votes.p || 0;
    var notes = '';
    if (admin()) notes += '<div class="fm-note fm-note--admin th-note">' + ic('shield') + '<div><b>' + esc(wrT('forum.adm_view')) + '</b>' + esc(wrT('forum.adm_note', [cur.rep == null ? '…' : cur.rep])) + '</div></div>';
    if (p.status === 'hidden') notes += '<div class="fp-hidden th-note">' + ic('eyeoff') + '<div><b>' + esc(wrT('forum.hidden_by_admin')) + '</b>' + esc(wrT(mine ? 'forum.hidden_note' : 'forum.hidden_note_adm')) + '</div></div>';
    var photos = '';
    if (p.photos > 0) {
      var t0 = cur.thumbs.t0, t1 = cur.thumbs.t1, im = function (d) { return d ? '<img src="' + esc(d) + '" alt="">' : '<span class="fm-ph-ld"></span>'; };
      photos = '<div class="fm-two' + (p.photos === 1 ? ' fm-two--1' : '') + '"><button type="button" class="m" data-o="zoom" data-i="0" aria-label="' + esc(wrT('forum.zoom')) + '">' + im(t0) + '<span class="cnt">1 / ' + p.photos + '</span><span class="zoom">' + ic('zoom') + esc(wrT('forum.zoom')) + '</span></button>' +
        (p.photos > 1 ? '<button type="button" class="s" data-o="zoom" data-i="1" aria-label="' + esc(wrT('forum.zoom')) + '">' + im(t1) + '<span class="n2">2 / 2</span></button>' : '') + '</div>';
    }
    var dn = cur.dis.p, hint = owner() ? '<div class="hint">' + wrT('forum.hint_adm') + '</div>' : v === -1 ? '<div class="hint">' + wrT('forum.hint_down') + '</div>' : '';
    var off = p.status !== 'visible';
    return notes + '<div class="th-post"><h1 class="th-title" role="button" tabindex="0" data-o="close" title="' + esc(wrT('forum.tap_collapse')) + '">' + esc(p.title) + '</h1>' +
      '<div class="th-by">' + avHTML(w) + '<div><span class="nm">' + esc(w.nick) + (mine ? esc(wrT('forum.you')) : '') + '</span><span class="sub"><span>@' + esc(w.mid) + '</span><span>' + esc(wrT('entry.dot').trim()) + '</span><span>' + esc(ago(p.created)) + '</span><span class="ac-cat">' + esc(p.cat) + '</span></span></div></div>' +
      '<div class="th-body">' + paras(p.body) + '</div>' + photos +
      '<div class="th-react"><button type="button" class="fm-btn wr-press' + (v === 1 ? ' is-on' : '') + (off ? ' is-off' : '') + '" data-o="like" aria-pressed="' + (v === 1) + '">' + ic('thumb') + '<span>' + esc(wrT('forum.like')) + '</span><span class="n">' + (p.likeCount || 0) + '</span></button>' +
      '<button type="button" class="fm-btn fm-btn--down wr-press' + (v === -1 ? ' is-on' : '') + (off ? ' is-off' : '') + '" data-o="dislike" aria-pressed="' + (v === -1) + '">' + ic('thumb') + '<span>' + esc(wrT('forum.dislike')) + '</span>' +
      (owner() ? '<span class="n">' + (dn == null ? '…' : dn) + '</span><span class="adm">' + ic('shield') + esc(wrT('forum.owner_only')) + '</span>' : '') + '</button>' +
      '<button type="button" class="fm-btn wr-press" data-o="focus">' + ic('cm') + '<span>' + esc(wrT('forum.comment')) + '</span><span class="n">' + (p.commentCount || 0) + '</span></button>' + hint + '</div></div>' +
      '<div class="th-cmhead"><span>' + esc(wrT('forum.cm_n', [p.commentCount || 0])) + '</span></div><ul class="fm-thlist" id="fmCms">' + cmsHTML(null) + '</ul>';
  }
  function paras(s) { return String(s || '').split(/\n+/).filter(function (x) { return x.trim(); }).map(function (x) { return '<p>' + esc(x) + '</p>'; }).join(''); }

  // 留言樹
  function tree() {
    var by = {}, kids = {}, roots = [];
    cur.cms.forEach(function (c) { by[c.id] = c; });
    cur.cms.slice().sort(function (a, b) { return a.created - b.created; }).forEach(function (c) {
      if (c.parent && by[c.parent]) (kids[c.parent] = kids[c.parent] || []).push(c); else roots.push(c);
    });
    return { by: by, kids: kids, roots: roots };
  }
  function countDesc(T, id) { var n = 0; (T.kids[id] || []).forEach(function (k) { n += 1 + countDesc(T, k.id); }); return n; }
  function cmsHTML(rootId) {
    if (!cur.loaded) return '<li class="fm-cm-st" role="status">' + esc(wrT('entry.loading')) + '</li>';
    var T = tree(), list = rootId ? [T.by[rootId]].filter(Boolean) : T.roots;
    if (!list.length) return '<li class="fm-cm-st">' + esc(wrT('forum.no_cm')) + '</li>';
    return list.map(function (c) { return '<li class="fm-thread">' + cmHTML(T, c, 1) + '</li>'; }).join('');
  }
  function cmHTML(T, c, lvl) {
    var w = who(c), v = cur.votes[c.id] || 0, kids = T.kids[c.id] || [], gone = c.status !== 'visible';
    var orphan = c.parent && !T.by[c.parent] && lvl === 1;
    var body = gone && c.uid !== me() && !admin() ? '<p class="cm-txt cm-gone">' + esc(wrT('forum.cm_gone')) + '</p>' : '<p class="cm-txt">' + esc(c.body) + '</p>';
    var flag = c.status === 'hidden' ? '<span class="fm-cm-flag">' + ic('eyeoff', 'wr-ic wr-ic--sm') + esc(wrT('forum.hidden_by_admin')) + '</span>' : '';
    var out = '<div class="cm2 l' + Math.min(lvl, 3) + '" data-cid="' + esc(c.id) + '">' + avHTML(w, 'cm-av') + '<div class="cm-body">' +
      (orphan ? '<div class="fm-cm-orphan">' + esc(wrT('forum.cm_orphan')) + '</div>' : '') +
      '<div class="cm-name">' + esc(w.nick) + (c.uid === cur.post.uid ? '<span class="au">' + esc(wrT('forum.author')) + '</span>' : '') + '<i>' + esc(ago(c.created)) + '</i>' + flag + '</div>' + body +
      '<div class="cm-act"><button type="button" class="a' + (v === 1 ? ' on' : '') + '" data-o="clike" aria-pressed="' + (v === 1) + '" aria-label="' + esc(wrT('forum.like')) + '">' + ic('thumb') + (c.likeCount || 0) + '</button>' +
      '<button type="button" class="a dn' + (v === -1 ? ' on' : '') + '" data-o="cdislike" aria-pressed="' + (v === -1) + '" aria-label="' + esc(wrT('forum.dislike')) + '">' + ic('thumb') + (owner() ? '<span class="adm">' + (cur.dis[c.id] == null ? '…' : cur.dis[c.id]) + ic('shield') + '</span>' : '') + '</button>' +
      '<button type="button" class="a rp" data-o="creply">' + ic('reply') + '<span class="t">' + esc(wrT('forum.reply')) + '</span></button>' +
      '<button type="button" class="a more" data-o="cmore" aria-label="' + esc(wrT('forum.more')) + '">' + ic('more') + '</button></div>';
    if (kids.length) {
      if (lvl < CFG.inlineDepth) out += '<div class="cm-kids">' + kids.map(function (k) { return cmHTML(T, k, lvl + 1); }).join('') + '</div>';
      else out += '<div class="cm-kids"><button type="button" class="cm-more" data-o="thread">' + ic('down') + esc(wrT('forum.more_replies', [countDesc(T, c.id)])) + '</button></div>';
    }
    return out + '</div></div>';
  }
  function replyBar() {
    var p = cur.post, w = who({ uid: me(), nick: myNick(), mid: (prof() || {}).mid });
    var off = p.status !== 'visible';
    var to = cur.to ? cur.cms.filter(function (c) { return c.id === cur.to; })[0] : null;
    var toW = to ? who(to) : null;
    return '<nav class="wr-tabbar fm-bar th-reply' + (to ? ' has-to' : '') + '" aria-label="' + esc(wrT('forum.reply')) + '">' +
      (to ? '<div class="fm-reply-to"><span>' + esc(wrT('forum.reply_to')) + ' <b>' + esc(toW.nick) + '</b></span><button type="button" class="x" data-o="noto" aria-label="' + esc(wrT('forum.reply_cancel')) + '">' + ic('x') + '</button></div>' : '') +
      avHTML(w) + '<div class="fm-field"><textarea id="fmReply" rows="1" maxlength="' + CFG.cmMax * 4 + '"' + (off ? ' disabled' : '') + ' placeholder="' + esc(off ? wrT('forum.reply_off') : wrT('forum.reply_ph', [(toW || who(p)).mid])) + '" aria-label="' + esc(wrT('forum.reply')) + '"></textarea><em id="fmReplyN">0 / ' + CFG.cmMax + '</em></div>' +
      '<button type="button" class="fm-send wr-press' + (off ? ' fm-send--off' : '') + '" data-o="send" aria-label="' + esc(wrT('forum.send')) + '"' + (off ? ' disabled' : '') + '>' + ic('send') + '</button></nav>';
  }
  function paintPost(keepReply) {
    ov.forEach(function (o) {
      if (o.kind === 'post') { var b = o.el.querySelector('.fm-ov-body'); if (b) b.innerHTML = postBody(); }
      if (o.kind === 'thread') { var u = o.el.querySelector('#fmCms'); if (u) u.innerHTML = cmsHTML(o.cid); }
      if (!keepReply && (o.kind === 'post' || o.kind === 'thread')) {
        var bar = o.el.querySelector('.th-reply'), ta = bar && bar.querySelector('textarea'), val = ta ? ta.value : '';
        if (bar) { bar.outerHTML = replyBar(); var nt = o.el.querySelector('#fmReply'); if (nt) { nt.value = val; grow(nt); o.el.querySelector('#fmReplyN').textContent = glen(val) + ' / ' + CFG.cmMax; } }
      }
    });
  }
  // v4.4.1：留言放在分片（每份最多 200 則），打開文章＝文章 1＋分片 cmN 份＋自己的投票 2 份；不再逐則讀投票
  // v4.5.0：文章和留言分片同時讀（用列表上的 cmN）；讀回來的文章 cmN 比較大（剛好有人開了新分片）或留言數變多，才用新的文章再讀一次留言
  function loadPost() {
    var p = cur.post, c0 = cur, dm = null, p0 = Object.assign({}, p, { cmN: p.cmN || 0 });
    var opt = function (post) { return { admin: admin(), uid: me(), post: post }; };
    var pj = BE.post(p.id).then(function (x) {
      if (x && c0 === cur) {
        if (cur.savedStatus) x.status = cur.savedStatus;
        cur.post = x; syncList(x);
      }
      return x;
    }, function () { return null; });
    var cj = BE.comments(p.id, opt(p0)).then(function (a) { return { a: a }; }, function (e) { return { e: e }; });
    var jobs = [
      Promise.all([pj, cj]).then(function (r) {
        if (c0 !== cur) return;
        var x = r[0], got = r[1];
        var again = x && ((x.cmN || 0) > p0.cmN || ((x.commentCount || 0) > (p0.commentCount || 0) && (!got.a || got.a.length < (x.commentCount || 0))));
        return (again ? BE.comments(p.id, opt(Object.assign({}, x, { cmN: x.cmN || 0 }))).then(function (a) { return { a: a }; }, function (e) { return { e: e }; }) : Promise.resolve(got)).then(function (g) {
          if (c0 !== cur) return;
          cur.commentsReady = true;
          if (g.a) cur.cms = g.a; else { cur.cms = []; fail(g.e); }
          var d = st.draft;
          if (d && x && d.pid === x.id && x.status === 'visible' &&
              (!d.to || cur.cms.some(function (c) { return c.id === d.to && c.status === 'visible'; }))) {
            var ta = topOv('post').el.querySelector('#fmReply');
            if (ta && !ta.value) { cur.to = d.to; ta.value = d.text; }
            st.draft = null;
          }
        });
      }),
      BE.myVotes(p.id).then(function (v) { if (c0 !== cur) return; cur.votesReady = true; cur.votes.p = v.p || 0; Object.keys(v.c || {}).forEach(function (k) { cur.votes[k] = v.c[k]; }); }, function () {})
    ];
    if (p.photos > 0) jobs.push(BE.imgs(p.id, p.photos > 1 ? ['t0', 't1'] : ['t0']).then(function (m) { if (c0 === cur) cur.thumbs = m; }, function () {}));
    if (owner()) { // v4.5.0：倒讚數只有站長
      jobs.push(BE.dislikes(p.id, '').then(function (n) { if (c0 === cur) cur.dis.p = n; }, function () {}));
      jobs.push(BE.cmDislikes(p.id).then(function (m) { dm = m || {}; }, function () {}));
    }
    if (admin()) jobs.push(BE.reportCount(p.id).then(function (n) { if (c0 === cur) cur.rep = n; }, function () {}));
    Promise.all(jobs).then(function () {
      if (c0 !== cur) return;
      cur.loaded = true;
      if (dm) cur.cms.forEach(function (c) { if (!c._L) cur.dis[c.id] = dm[c.id] || 0; });
      return loadProfs([p.uid, me()].concat(cur.cms.map(function (c) { return c.uid; }))).then(function () {
        if (c0 !== cur) return; paintPost();
        // 只有 v4.4.0 舊留言（子集合）才需要逐則讀自己的票、倒讚數
        var ids = cur.cms.filter(function (c) { return c._L && c.status === 'visible'; }).map(function (c) { return c.id; });
        if (!ids.length) return;
        return Promise.all(ids.map(function (id) {
          c0.voting[id] = true;
          return Promise.all([BE.myVote(p.id, id).then(function (v) { if (c0 === cur) cur.votes[id] = v; }, function () {}).then(function () { delete c0.voting[id]; }), owner() ? BE.dislikes(p.id, id).then(function (n) { if (c0 === cur) cur.dis[id] = n; }, function () {}) : null]);
        })).then(function () { if (c0 === cur) paintPost(true); });
      });
    });
  }
  function syncList(x) { st.posts = st.posts.map(function (p) { return p.id === x.id ? x : p; }); st.hidden = st.hidden.map(function (p) { return p.id === x.id ? x : p; }); paintList(); }

  function bindOv(o) {
    o.el.addEventListener('click', function (e) {
      var t = e.target.closest('[data-o]'); if (!t) return;
      var c = t.closest('[data-cid]'), cid = c ? c.dataset.cid : '';
      switch (t.dataset.o) {
        case 'close': closeOv(); break;
        case 'like': vote('', 1); break;
        case 'dislike': vote('', -1); break;
        case 'clike': vote(cid, 1); break;
        case 'cdislike': vote(cid, -1); break;
        case 'focus': var ta = o.el.querySelector('#fmReply'); if (ta && !ta.disabled) ta.focus(); break;
        case 'creply': setTo(cid); break;
        case 'noto': setTo(null); break;
        case 'send': sendCm(o, t); break;
        case 'thread': openThread(cid); break;
        case 'zoom': zoom(+t.dataset.i); break;
        case 'pmore': moreMenu(''); break;
        case 'cmore': moreMenu(cid); break;
      }
    });
    o.el.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('th-title')) { e.preventDefault(); closeOv(); } });
    o.el.addEventListener('input', function (e) { if (e.target.id === 'fmReply') { gcut(e.target, CFG.cmMax); grow(e.target); var n = o.el.querySelector('#fmReplyN'); if (n) n.textContent = glen(e.target.value) + ' / ' + CFG.cmMax; } });
  }
  function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; }
  function setTo(cid) {
    cur.to = cid || null; paintPost();
    var o = topOv(), ta = o && o.el.querySelector('#fmReply'); if (ta && !ta.disabled) ta.focus();
  }
  function openThread(cid) {
    var o = openOv('thread', '<div class="wr-screen fm-oscreen"><div class="th-top"><button type="button" class="th-back wr-press" data-o="close" aria-label="' + esc(wrT('forum.back')) + '">' + ic('left') + '</button><span class="th-name">' + esc(wrT('forum.thread')) + '</span></div>' +
      '<div class="th-cmhead fm-th-title"><span>' + esc(cur.post.title) + '</span></div><ul class="fm-thlist" id="fmCms">' + cmsHTML(cid) + '</ul></div>' + replyBar());
    o.cid = cid; bindOv(o);
  }

  // 讚／倒讚（樂觀更新，失敗就還原）
  function vote(cid, kind) {
    var c0 = cur, p = cur.post, tgt = cid ? cur.cms.filter(function (c) { return c.id === cid; })[0] : p; if (!tgt) return;
    if (tgt.status !== 'visible') { toast(wrT('forum.vote_off')); return; }
    var key = cid || 'p', from = cur.votes[key] || 0, to = from === kind ? 0 : kind;
    if (!cur.loaded || cur.voting[key]) return;
    // 沒有讀到自己的舊票時，不可把「未知」當成 0 寫回。
    if (cid && tgt._L ? cur.votes[key] == null : !cur.votesReady) { toast(wrT('forum.err_offline')); return; }
    if (to === 1 && tgt.uid === me() && (!cid || !CFG.likeOwnComment)) { toast(wrT(cid ? 'forum.no_self_like_cm' : 'forum.no_self_like')); return; }
    var delta = (to === 1 ? 1 : 0) - (from === 1 ? 1 : 0);
    cur.voting[key] = true;
    cur.votes[key] = to; tgt.likeCount = (tgt.likeCount || 0) + delta; paintPost(true);
    BE.vote(p.id, cid, from, to, cid && !tgt._L ? tgt._s : '').then(function () {
      if (c0 !== cur) return;
      delete cur.voting[key];
      if (!cid) syncList(p);
      if (owner() && cid && !tgt._L) { cur.dis[key] = Math.max(0, (cur.dis[key] || 0) + (to === -1 ? 1 : 0) - (from === -1 ? 1 : 0)); paintPost(true); }
      else if (owner()) BE.dislikes(p.id, cid).then(function (n) { if (c0 !== cur) return; cur.dis[key] = n; paintPost(true); }, function () {});
    }, function (e) {
      tgt.likeCount -= delta;
      if (c0 !== cur) return;
      delete cur.voting[key];
      cur.votes[key] = from; paintPost(true); fail(e);
    });
  }

  // 留言
  function sendCm(o, btn) {
    var ta = o.el.querySelector('#fmReply'); if (!ta) return;
    if (cur.sending) return;
    if (!cur.commentsReady) { toast(wrT('entry.loading')); return; }
    var raw = ta.value, body = raw.trim(), c0 = cur, p = cur.post, to = cur.to, state = st;
    if (!body) { ta.focus(); return; }
    if (!gok(body, CFG.cmMax)) { toast(wrT('forum.too_long', [CFG.cmMax])); return; }
    var w = waitLeft('lastCm', CFG.cmGap); if (w > 0) { toast(wrT('forum.wait_cm', [w])); return; }
    var parentId = cur.to || (o.kind === 'thread' ? o.cid : ''), parent = parentId ? cur.cms.filter(function (c) { return c.id === parentId; })[0] : null;
    if (parentId && (!parent || parent.status !== 'visible')) { toast(wrT('forum.cm_parent_gone')); return; }
    var pf = prof() || {};
    cur.sending = true; btn.disabled = true;
    BE.addComment(p.id, { body: body, parent: parentId, depth: parent ? (parent.depth || 0) + 1 : 0, ps: parent ? (parent._L ? 'L' : parent._s) : '', mid: pf.mid, nick: myNick(pf) }).then(function (c) {
      if (state !== st) return;
      st.rate.lastCm = Date.now();
      p.commentCount = (p.commentCount || 0) + 1;
      if (c0 !== cur) { if (active && !gate()) paintList(); return; }
      cur.cms.push(c); if (parent) parent.replyCount = (parent.replyCount || 0) + 1;
      var live = o.el.querySelector('#fmReply');
      if (ov.indexOf(o) >= 0 && live && live.value === raw && cur.to === to) { cur.to = null; live.value = ''; }
      cur.sending = false;
      syncList(p); paintPost(); toast(wrT('forum.cm_sent'));
    }, function (e) {
      if (c0 !== cur) return;
      cur.sending = false; btn.disabled = false;
      if (errOf(e) === 'permission-denied' && waitLeft('lastCm', CFG.cmGap) <= 0) loadRate();
      fail(e);
    });
  }

  // ⋮ 選單：檢舉／刪除自己的／管理員隱藏、恢復
  function moreMenu(cid) {
    var c0 = cur, t = cid ? cur.cms.filter(function (c) { return c.id === cid; })[0] : cur.post; if (!t) return;
    var mine = t.uid === me(), btns = [];
    if (!mine) btns.push(['report', 'forum.m_report']);
    if (mine && t.status !== 'deleted') btns.push(['del', cid ? 'forum.m_del_cm' : 'forum.m_del']);
    else if (admin() && t.status !== 'deleted') btns.push(['del', cid ? 'forum.m_adel_cm' : 'forum.m_adel']); // v4.5.0：管理員刪別人的
    if (admin() && t.status === 'visible') btns.push(['hide', 'forum.m_hide']);
    if (admin() && t.status === 'hidden') btns.push(['unhide', 'forum.m_unhide']);
    if (!btns.length) return;
    var el = A.openSheet('<section class="fm-sheet fm-sheet--form" role="dialog" aria-modal="true" aria-label="' + esc(wrT('forum.more')) + '"><div class="grab"></div><div class="g-btns fm-menu">' +
      btns.map(function (b) { return '<button type="button" class="wr-btn wr-press' + (b[0] === 'del' ? ' fm-danger' : '') + '" data-m="' + b[0] + '">' + esc(wrT(b[1])) + '</button>'; }).join('') +
      '<button type="button" class="wr-btn wr-press" data-act="sheet-x">' + esc(wrT('entry.cancel')) + '</button></div></section>');
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-m]'); if (!b) return;
      if (c0 !== cur || !currentSheet(el)) return;
      var m = b.dataset.m; A.closeSheet();
      if (m === 'report') report(cid);
      else if (m === 'del') { if (W.confirm(wrT(mine ? (cid ? 'forum.del_cm_q' : 'forum.del_q') : (cid ? 'forum.adel_cm_q' : 'forum.adel_q')))) setStatus(cid, t, 'deleted'); }
      else setStatus(cid, t, m === 'hide' ? 'hidden' : 'visible');
    });
  }
  // 分片留言隱藏後原文另存。讀不到時不可用空字串覆寫，或刪掉唯一的原文。
  function canRestore(c) {
    return c._L || !c._s || (c.status === 'hidden' && typeof c.body === 'string' && c.body.trim().length > 0);
  }
  function setStatus(cid, t, s) {
    var c0 = cur, p = cur.post;
    if (cid && s === 'visible' && !canRestore(t)) { fail({ code: 'unavailable' }); return; }
    BE.setStatus(p.id, cid, s, cid ? t : null).then(function () {
      if (cid) t.status = s;
      else { c0.savedStatus = s; c0.post.status = s; }
      if (c0 !== cur) { if (active && !gate()) paintList(); return; }
      toast(wrT({ deleted: 'forum.st_deleted', hidden: 'forum.st_hidden', visible: 'forum.st_visible' }[s]));
      if (!cid) syncList(cur.post);
      if (!cid && s === 'deleted') {
        while (ov.length && cur === c0) closeOv();
      } else paintPost();
    }, function (e) { if (c0 === cur) fail(e); });
  }
  function currentSheet(el) { return active && A.host.contains(el); }
  function report(cid) {
    var p = cur.post;
    var el = A.openSheet('<section class="fm-sheet fm-sheet--form" role="dialog" aria-modal="true" aria-labelledby="fmRpH"><div class="grab"></div><h2 id="fmRpH">' + esc(wrT(cid ? 'forum.rp_h_cm' : 'forum.rp_h')) + '</h2><p>' + esc(wrT('forum.rp_p')) + '</p>' +
      '<div class="fm-ta-wrap"><textarea class="fm-input fm-in fm-ta" id="fmRpIn" maxlength="500" rows="4" placeholder="' + esc(wrT('forum.rp_ph')) + '"></textarea><span class="cnt" id="fmRpN">0 / 500</span></div>' +
      '<div class="g-btns"><button type="button" class="wr-btn wr-press" data-act="sheet-x">' + esc(wrT('entry.cancel')) + '</button><button type="button" class="wr-btn wr-btn--primary wr-press" id="fmRpGo">' + esc(wrT('forum.rp_go')) + '</button></div></section>');
    var ta = el.querySelector('#fmRpIn');
    ta.oninput = function () { el.querySelector('#fmRpN').textContent = len(ta.value) + ' / 500'; };
    el.querySelector('#fmRpGo').onclick = function () {
      var r = ta.value.trim(); if (!r) { ta.focus(); return; }
      var b = this; b.disabled = true;
      BE.report(p.id, cid, r).then(function () {
        if (!currentSheet(el)) return;
        A.closeSheet(); toast(wrT('forum.rp_done'));
      }, function (e) {
        if (!currentSheet(el)) return;
        b.disabled = false;
        if (errOf(e) === 'permission-denied') { A.closeSheet(); toast(wrT('forum.rp_dup')); } else fail(e);
      });
    };
    setTimeout(function () { try { ta.focus(); } catch (e) {} }, 60);
  }

  // 看大圖（原圖 p0／p1）
  function zoom(i) {
    var p = cur.post, o = openOv('zoom', '<div class="fm-zoom"><button type="button" class="wr-iconbtn wr-press fm-zoom-x" data-z="x" aria-label="' + esc(wrT('entry.close')) + '">' + ic('x') + '</button><div class="fm-zoom-img" role="status">' + esc(wrT('entry.loading')) + '</div></div>');
    o.el.addEventListener('click', function () { closeOv(); });
    BE.imgs(p.id, ['p' + i]).then(function (m) { var d = m['p' + i], box = o.el.querySelector('.fm-zoom-img'); if (box && d) box.innerHTML = '<img src="' + esc(d) + '" alt="">'; }, fail);
  }

  // ---------- 發文（E_compose_v4） ----------
  var cmp = null;
  function openCompose() {
    var w = waitLeft('lastPost', CFG.postGap); if (w > 0) { toast(wrT('forum.wait_post', [w])); return; }
    cmp = { photos: [], busy: false };
    var o = openOv('compose', '<div class="wr-screen fm-oscreen"><div class="wr-topbar"><button type="button" class="wr-iconbtn wr-press" data-c="x" aria-label="' + esc(wrT('entry.cancel')) + '">' + ic('x') + '</button></div>' +
      '<div class="wr-head wr-head--row"><h1 class="wr-title fm-h1">' + esc(wrT('forum.post')) + '</h1></div><section class="fm-panel">' +
      '<div class="fm-grp"><div class="fm-lab"><label for="fmCat">' + esc(wrT('forum.cat')) + '</label><small>' + esc(wrT('forum.cat_rule')) + '</small></div><input class="fm-input fm-in" id="fmCat" maxlength="' + CFG.catMax * 4 + '" autocomplete="off"><div class="fm-suggest" id="fmSug" role="listbox" hidden></div></div>' +
      '<div class="fm-grp"><div class="fm-lab"><label for="fmTitle">' + esc(wrT('forum.title')) + '</label><small id="fmTitleN">0 / ' + CFG.titleMax + '</small></div><input class="fm-input fm-in" id="fmTitle" maxlength="' + CFG.titleMax * 4 + '" autocomplete="off" placeholder="' + esc(wrT('forum.title_ph')) + '"></div>' +
      '<div class="fm-grp"><div class="fm-lab"><label for="fmBody">' + esc(wrT('forum.body')) + '</label><small id="fmBodyN">0 / ' + CFG.bodyMax + '</small></div><textarea class="fm-input fm-in fm-ta" id="fmBody" maxlength="' + CFG.bodyMax * 4 + '" rows="6" placeholder="' + esc(wrT('forum.body_ph')) + '"></textarea></div>' +
      '<div class="fm-grp"><div class="fm-lab"><span>' + esc(wrT('forum.photos')) + '</span><small id="fmPhN">' + esc(wrT('forum.photos_n', [0, CFG.photosMax])) + '</small></div><div class="fm-photos" id="fmPhotos"></div>' +
      '<div class="fm-hint">' + ic('img') + esc(wrT('forum.photo_hint')) + '</div><input type="file" id="fmFile" accept="image/*" multiple hidden></div></section></div>' +
      '<nav class="wr-tabbar fm-bar" aria-label="' + esc(wrT('forum.actions')) + '" style="padding:8px"><button type="button" class="wr-btn wr-press" data-c="x">' + esc(wrT('entry.cancel')) + '</button><button type="button" class="wr-btn wr-btn--primary wr-press" data-c="go" style="flex:1.5">' + ic('send') + esc(wrT('forum.send')) + '</button></nav>', function () { cmp = null; });
    paintPhotos(o);
    o.el.addEventListener('click', function (e) {
      var t = e.target.closest('[data-c]'); if (!t) return;
      var c = t.dataset.c;
      if (c === 'x') { if (!dirty(o) || W.confirm(wrT('forum.discard_q'))) closeOv(); }
      else if (c === 'sg') { o.el.querySelector('#fmCat').value = t.dataset.name; sugg(o); }
      else if (c === 'add') addPhoto(o);
      else if (c === 'rm') { cmp.photos.splice(+t.dataset.i, 1); paintPhotos(o); }
      else if (c === 'go') submit(o, t);
    });
    o.el.addEventListener('input', function (e) {
      var id = e.target.id;
      if (id === 'fmCat') { gcut(e.target, CFG.catMax); sugg(o); }
      if (id === 'fmTitle') gcut(e.target, CFG.titleMax);
      if (id === 'fmBody') gcut(e.target, CFG.bodyMax);
      if (id === 'fmTitle') o.el.querySelector('#fmTitleN').textContent = glen(e.target.value) + ' / ' + CFG.titleMax;
      if (id === 'fmBody') o.el.querySelector('#fmBodyN').textContent = glen(e.target.value) + ' / ' + CFG.bodyMax;
    });
    o.el.querySelector('#fmFile').addEventListener('change', function (e) { takeFiles(o, [].slice.call(e.target.files || [])); e.target.value = ''; });
    loadCats();
  }
  function dirty(o) { return ['#fmCat', '#fmTitle', '#fmBody'].some(function (s) { return o.el.querySelector(s).value.trim(); }) || (cmp && cmp.photos.length); }
  function sugg(o) {
    var v = o.el.querySelector('#fmCat').value.trim(), box = o.el.querySelector('#fmSug'), lv = v.toLowerCase();
    var a = v ? st.cats.filter(function (c) { return c.name.toLowerCase().indexOf(lv) >= 0 && c.name !== v; }).slice(0, 5) : [];
    box.hidden = !a.length;
    box.innerHTML = a.map(function (c) {
      var i = c.name.toLowerCase().indexOf(lv), nm = esc(c.name.slice(0, i)) + '<b>' + esc(c.name.slice(i, i + v.length)) + '</b>' + esc(c.name.slice(i + v.length));
      return '<button type="button" class="sg" role="option" data-c="sg" data-name="' + esc(c.name) + '">' + ic('tag') + '<span class="nm">' + nm + '</span><span class="cnt">' + esc(wrT('forum.cat_n', [c.n])) + '</span></button>';
    }).join('');
  }
  function paintPhotos(o) {
    var box = o.el.querySelector('#fmPhotos');
    box.innerHTML = cmp.photos.map(function (ph, i) { return '<div class="fm-th fm-th--lg"><img src="' + esc(ph.thumb) + '" alt=""><button type="button" class="x" data-c="rm" data-i="' + i + '" aria-label="' + esc(wrT('forum.photo_rm')) + '">' + ic('x') + '</button></div>'; }).join('') +
      (cmp.photos.length < CFG.photosMax ? '<button type="button" class="fm-add fm-add--lg" data-c="add">' + ic('plus') + esc(wrT('forum.photo_add')) + '</button>' : '');
    o.el.querySelector('#fmPhN').textContent = wrT('forum.photos_n', [cmp.photos.length, CFG.photosMax]);
  }
  function addPhoto(o) {
    if (pickHook) { pickHook().then(function (fs) { takeFiles(o, [].concat(fs)); }, function () {}); return; }
    o.el.querySelector('#fmFile').click();
  }
  function takeFiles(o, files) {
    if (!cmp || topOv('compose') !== o) return;
    files = files.filter(function (f) { return f && /^image\//.test(f.type || 'image/'); }).slice(0, CFG.photosMax - cmp.photos.length);
    if (!files.length) return;
    toast(wrT('forum.photo_busy'));
    var my = cmp; my.zip = (my.zip || 0) + 1; // 雙子 PR #27：壓縮中不能送出（不然照片會被丟掉）
    files.reduce(function (pr, f) {
      return pr.then(function () { return compress(f).then(function (ph) { if (cmp === my && cmp.photos.length < CFG.photosMax) cmp.photos.push(ph); if (cmp === my) paintPhotos(o); }); });
    }, Promise.resolve()).catch(function () { toast(wrT('forum.photo_bad')); }).then(function () { my.zip--; });
  }
  // 壓縮：長邊 1600 起、JPEG 品質往下調到 300KB 內，還不夠就再縮小；縮圖長邊 360、約 20KB
  function bytesOf(url) { var i = url.indexOf(','); return Math.floor((url.length - i - 1) * 3 / 4); }
  function loadImg(f) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(f), im = new Image();
      im.onload = function () { res(im); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('img')); };
      im.src = u;
    });
  }
  function shrink(im, side, target, hard) {
    var w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, s = Math.min(1, side / Math.max(w, h)), out = '';
    for (var round = 0; round < 6; round++) {
      var cv = D.createElement('canvas'); cv.width = Math.max(1, Math.round(w * s)); cv.height = Math.max(1, Math.round(h * s));
      var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      for (var q = 0.85; q >= 0.45; q -= 0.1) { out = cv.toDataURL('image/jpeg', q); if (bytesOf(out) <= target) return out; }
      s *= 0.75;
    }
    if (bytesOf(out) > hard) throw new Error('too big');
    return out;
  }
  function compress(f) {
    return loadImg(f).then(function (im) { return { full: shrink(im, CFG.imgSide, CFG.imgTarget, CFG.imgHard), thumb: shrink(im, CFG.thumbSide, CFG.thumbTarget, 44000) }; });
  }
  function submit(o, btn) {
    if (!cmp || cmp.busy) return;
    if (cmp.zip) { toast(wrT('forum.photo_busy')); return; }
    var g = function (s) { return o.el.querySelector(s).value.trim(); }, cat = g('#fmCat'), title = g('#fmTitle'), body = g('#fmBody');
    var ex = st.cats.filter(function (c) { return c.k === cat.toLowerCase(); })[0]; if (ex) cat = ex.name; // 已有的分類用原本的寫法
    if (!cat) { toast(wrT('forum.need_cat')); o.el.querySelector('#fmCat').focus(); return; }
    if (!gok(cat, CFG.catMax) || !/^[^/.\s][^/]*$/.test(cat.toLowerCase()) || /^__.*__$/.test(cat)) { toast(wrT('forum.bad_cat')); return; }
    if (!title) { toast(wrT('forum.need_title')); o.el.querySelector('#fmTitle').focus(); return; }
    if (!gok(title, CFG.titleMax) || !gok(body, CFG.bodyMax)) { toast(wrT('forum.too_long', [!gok(title, CFG.titleMax) ? CFG.titleMax : CFG.bodyMax])); return; }
    var w = waitLeft('lastPost', CFG.postGap); if (w > 0) { toast(wrT('forum.wait_post', [w])); return; }
    var pf = prof() || {};
    var my = cmp, state = st, photos = cmp.photos.slice();
    var fields = ['#fmCat', '#fmTitle', '#fmBody'].map(function (id) { return o.el.querySelector(id); });
    var values = fields.map(function (el) { return el.value; });
    cmp.busy = true; btn.disabled = true;
    BE.addPost({ cat: cat, title: title, body: body, photos: photos, mid: pf.mid, nick: myNick(pf) }).then(function () {
      if (state !== st && cmp !== my) return;
      st.rate.lastPost = Date.now();
      if (cmp !== my) {
        if (active && !gate()) { loadCats(); loadList(true); }
        return;
      }
      var edited = fields.some(function (el, i) { return el.value !== values[i]; }) || my.zip ||
        photos.length !== my.photos.length || photos.some(function (ph, i) { return ph !== my.photos[i]; });
      if (edited) { my.busy = false; btn.disabled = false; } else closeOv();
      toast(wrT('forum.posted')); st.cat = ''; loadCats(); loadList(true);
    }, function (e) { if (cmp !== my) return; cmp.busy = false; btn.disabled = false; if (errOf(e) === 'permission-denied') loadRate(); fail(e); });
  }

  // ---------- 管理員：檢舉清單 ----------
  function openReports() {
    if (!admin()) return;
    var el = A.openSheet('<section class="fm-sheet fm-sheet--form fm-rp-sheet" role="dialog" aria-modal="true" aria-labelledby="fmRpsH"><div class="grab"></div><div class="fm-sheet-h"><h2 id="fmRpsH">' + esc(wrT('forum.reports')) + '</h2><button type="button" class="wr-iconbtn wr-press" data-act="sheet-x" aria-label="' + esc(wrT('entry.close')) + '">' + ic('x') + '</button></div><ul class="fm-rp-list" role="status">' + esc(wrT('entry.loading')) + '</ul></section>');
    var ul = el.querySelector('.fm-rp-list'), request = 0;
    function current() { return currentSheet(el) && admin(); }
    function onError(e) { if (current()) fail(e); }
    BE.reports().then(function (a) {
      if (!current()) return;
      ul.innerHTML = a.length ? a.map(function (r) {
        return '<li class="fm-rp" data-id="' + esc(r.id) + '" data-pid="' + esc(r.pid) + '"><div class="fm-rp-m">' + esc(r.cid ? wrT('forum.rp_kind_cm') : wrT('forum.rp_kind_p')) + esc(wrT('entry.dot')) + esc(ago(r.created)) + '</div><p>' + esc(r.reason) + '</p>' +
          '<div class="fm-rp-b"><button type="button" class="wr-chip wr-chip--primary wr-press" data-r="view">' + esc(wrT('forum.rp_view')) + '</button><button type="button" class="wr-chip wr-press" data-r="done">' + esc(wrT('forum.rp_handled')) + '</button></div></li>';
      }).join('') : '<li class="fm-cm-st">' + esc(wrT('forum.rp_none')) + '</li>';
    }, function (e) { if (current()) ul.textContent = errOf(e); });
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return;
      var li = b.closest('.fm-rp');
      if (b.dataset.r === 'done') {
        BE.delReport(li.dataset.id).then(function () { if (current()) { li.remove(); toast(wrT('forum.rp_removed')); } }, onError);
        return;
      }
      var id = ++request;
      BE.post(li.dataset.pid).then(function (p) {
        if (!current() || id !== request || !el.contains(li)) return;
        if (!p) { toast(wrT('forum.rp_gone')); return; }
        A.closeSheet(); openPost(p.id, p);
      }, function (e) { if (id === request) onError(e); });
    });
  }

  // ---------- Firestore 後端 ----------
  function FB() {
    function C() { var c = W.WRCloud && W.WRCloud.fb(); if (!c) throw { code: 'not-signed-in' }; return c; }
    function P(f) { return new Promise(function (r) { r(f()); }); }
    function F() { return C().F; }
    function col() { return F().collection.apply(null, [C().db].concat([].slice.call(arguments))); }
    function dr() { return F().doc.apply(null, [C().db].concat([].slice.call(arguments))); }
    function ms(t) { return t && t.toMillis ? t.toMillis() : typeof t === 'number' ? t : 0; }
    function norm(d) { var x = d.data(); x.id = d.id; x.created = ms(x.created); return x; }
    function q(c, cs) { return F().getDocs(F().query.apply(null, [c].concat(cs))); }
    function cnt(c, cs) { return F().getCountFromServer(F().query.apply(null, [c].concat(cs))).then(function (s) { return s.data().count; }); }
    function legacyCms(pid, o) { // v4.4.0 舊留言（子集合）：沿用舊查詢，標 _L
      var f = F(), c = col('forumPosts', pid, 'comments');
      var mk = function (d) { var x = norm(d); x._L = true; return x; };
      if (o.admin) return q(c, [f.orderBy('created'), f.limit(CFG.cmLimit)]).then(function (s) { return s.docs.map(mk); });
      return Promise.all([q(c, [f.where('status', '==', 'visible'), f.orderBy('created'), f.limit(CFG.cmLimit)]), q(c, [f.where('uid', '==', o.uid), f.limit(CFG.cmLimit)])]).then(function (r) {
        var m = {}; r[0].docs.concat(r[1].docs).forEach(function (d) { var x = mk(d); if (x.status !== 'deleted') m[x.id] = x; });
        return Object.keys(m).map(function (k) { return m[k]; });
      });
    }
    function vref(pid, cid) { return cid ? dr('forumPosts', pid, 'comments', cid, 'votes', C().uid) : dr('forumPosts', pid, 'votes', C().uid); }
    var this0 = {
      uid: function () { var c = W.WRCloud && W.WRCloud.fb(); return c ? c.uid : null; },
      cats: function () { return P(function () { return q(col('forumCats'), [F().orderBy('n', 'desc'), F().limit(50)]).then(function (s) { return s.docs.map(function (d) { var x = d.data(); return { k: d.id, name: x.name, n: x.n || 0 }; }); }); }); },
      list: function (o) {
        return P(function () {
          var f = F(), cs = [o.admin ? f.where('status', 'in', ['visible', 'hidden']) : f.where('status', '==', 'visible')];
          if (o.catKey) cs.push(f.where('catKey', '==', o.catKey));
          cs.push(f.orderBy('created', 'desc')); if (o.cursor) cs.push(f.startAfter(o.cursor)); cs.push(f.limit(CFG.pageSize));
          return q(col('forumPosts'), cs).then(function (s) { return { items: s.docs.map(norm), cursor: s.docs[s.docs.length - 1] || null, more: s.docs.length === CFG.pageSize }; });
        });
      },
      myHidden: function (uid) { return P(function () { return q(col('forumPosts'), [F().where('uid', '==', uid), F().where('status', '==', 'hidden'), F().limit(CFG.pageSize)]).then(function (s) { return s.docs.map(norm); }); }); },
      post: function (pid) { return P(function () { return F().getDoc(dr('forumPosts', pid)).then(function (d) { return d.exists() ? norm(d) : null; }); }); },
      imgs: function (pid, ids) { return P(function () { var m = {}; return Promise.all(ids.map(function (i) { return F().getDoc(dr('forumPosts', pid, 'img', i)).then(function (d) { if (d.exists()) m[i] = d.data().d; }); })).then(function () { return m; }); }); },
      myVote: function (pid, cid) { return P(function () { return F().getDoc(vref(pid, cid)).then(function (d) { return d.exists() ? d.data().v : 0; }); }); },
      // 文章的票＋本篇全部留言的票（cmv 一份）＝2 次讀取
      myVotes: function (pid) {
        return P(function () {
          return Promise.all([F().getDoc(vref(pid, '')), F().getDoc(dr('forumPosts', pid, 'cmv', C().uid))]).then(function (r) {
            return { p: r[0].exists() ? r[0].data().v : 0, c: r[1].exists() ? (r[1].data().c || {}) : {} };
          });
        });
      },
      // s＝留言所在分片（空字串＝文章或 v4.4.0 舊留言）
      vote: function (pid, cid, from, to, s) {
        return P(function () {
          var f = F(), b = f.writeBatch(C().db), delta = (to === 1 ? 1 : 0) - (from === 1 ? 1 : 0);
          if (cid && s) {
            var cv = {}; cv[cid] = to === 0 ? f.deleteField() : to;
            b.set(dr('forumPosts', pid, 'cmv', C().uid), { c: cv, op: { cid: cid, s: s }, at: f.serverTimestamp() }, { merge: true });
            if (delta) { var u = { op: { k: 'vote', cid: cid } }; u['c.' + cid + '.likeCount'] = f.increment(delta); b.update(dr('forumPosts', pid, 'cm', s), u); }
            return b.commit();
          }
          var v = vref(pid, cid);
          if (to === 0) b.delete(v); else b.set(v, { v: to, at: f.serverTimestamp() });
          if (delta) b.update(cid ? dr('forumPosts', pid, 'comments', cid) : dr('forumPosts', pid), { likeCount: f.increment(delta) });
          return b.commit();
        });
      },
      // 分片 s0…s(cmN-1) 一次讀完；隱藏／刪除的內文另外從 cmOff 補（只有作者、管理員讀得到）；
      // commentCount 比分片裡的則數多 → 還有 v4.4.0 舊留言（子集合），照舊查詢一起顯示（標 _L）
      comments: function (pid, o) {
        return P(function () {
          var f = F();
          return (o.post && o.post.cmN != null ? Promise.resolve(o.post) : this0.post(pid)).then(function (post) {
            post = post || {};
            var n = post.cmN || 0, ids = []; for (var i = 0; i < n; i++) ids.push('s' + i);
            return Promise.all(ids.map(function (sid) { return f.getDoc(dr('forumPosts', pid, 'cm', sid)); })).then(function (ds) {
              var all = [];
              ds.forEach(function (d, i) { if (!d.exists()) return; var c = d.data().c || {}; Object.keys(c).forEach(function (k) { var x = Object.assign({}, c[k]); x.id = k; x._s = ids[i]; x.created = ms(x.created); all.push(x); }); });
              var keep = all.filter(function (x) { return x.status === 'visible' || o.admin || (x.uid === o.uid && x.status === 'hidden'); });
              var offs = keep.filter(function (x) { return x.status !== 'visible'; }).map(function (x) {
                return f.getDoc(dr('forumPosts', pid, 'cmOff', x.id)).then(function (d) { if (d.exists()) x.body = d.data().body; }, function () {});
              });
              var legacy = (post.commentCount || 0) > all.length ? legacyCms(pid, o) : Promise.resolve([]);
              return Promise.all([legacy].concat(offs)).then(function (r) { return keep.concat(r[0]).sort(function (a, b) { return a.created - b.created; }); });
            });
          });
        });
      },
      // 新增：transaction 讀文章 cmN＋最後一份分片；滿 200 則（或還沒有分片）就開新的一份並 cmN +1；同時有人寫會自動重試
      addComment: function (pid, d) {
        return P(function () {
          var f = F(), me0 = C().uid, cid = f.doc(col('forumPosts', pid, 'cm')).id, pr = dr('forumPosts', pid);
          var e = { uid: me0, mid: d.mid, nick: d.nick, body: d.body, parent: d.parent || '', depth: d.depth || 0, likeCount: 0, status: 'visible', created: f.serverTimestamp() };
          var op = { k: 'add', cid: cid, ps: d.parent ? (d.ps || '') : '' }, sid = '';
          return f.runTransaction(C().db, function (tx) {
            return tx.get(pr).then(function (ps) {
              if (!ps.exists()) throw { code: 'not-found' };
              var n = ps.data().cmN || 0;
              return (n > 0 ? tx.get(dr('forumPosts', pid, 'cm', 's' + (n - 1))) : Promise.resolve(null)).then(function (last) {
                var pu = { commentCount: f.increment(1) };
                if (last && last.exists() && Object.keys(last.data().c || {}).length < CFG.cmShard) {
                  sid = 's' + (n - 1); var u = { op: op }; u['c.' + cid] = e; tx.update(dr('forumPosts', pid, 'cm', sid), u);
                } else {
                  sid = 's' + n; var cc = {}; cc[cid] = e; tx.set(dr('forumPosts', pid, 'cm', sid), { c: cc, op: op }); pu.cmN = f.increment(1);
                }
                tx.update(pr, pu);
                tx.set(dr('forumRate', me0), { lastCm: f.serverTimestamp() }, { merge: true });
              });
            });
          }).then(function () { var x = Object.assign({}, e); x.id = cid; x._s = sid; x.created = Date.now(); return x; });
        });
      },
      addPost: function (d) {
        return P(function () {
          var f = F(), me0 = C().uid, k = d.cat.toLowerCase();
          var go = function (exists) {
            var b = f.writeBatch(C().db), r = f.doc(col('forumPosts'));
            b.set(r, { uid: me0, mid: d.mid, nick: d.nick, cat: d.cat, catKey: k, title: d.title, body: d.body, photos: d.photos.length, status: 'visible', likeCount: 0, commentCount: 0, cmN: 0, created: f.serverTimestamp() });
            d.photos.forEach(function (ph, i) { b.set(dr('forumPosts', r.id, 'img', 'p' + i), { d: ph.full }); b.set(dr('forumPosts', r.id, 'img', 't' + i), { d: ph.thumb }); });
            b.set(dr('forumRate', me0), { lastPost: f.serverTimestamp() }, { merge: true });
            if (exists) b.update(dr('forumCats', k), { n: f.increment(1) }); else b.set(dr('forumCats', k), { name: d.cat, n: 1 });
            return b.commit().then(function () { return r.id; });
          };
          return f.getDoc(dr('forumCats', k)).then(function (s) { return go(s.exists()).catch(function (e) { if (!s.exists() && errOf(e) === 'permission-denied') return go(true); throw e; }); }); // 同時有人建同一個新分類 → 改成 +1 再試一次
        });
      },
      // 分片留言：隱藏（管理員）／刪除（作者）時把內文搬進 cmOff、分片裡清空；恢復時搬回來、刪掉 cmOff
      setStatus: function (pid, cid, s, c) {
        return P(function () {
          var f = F();
          if (!cid || !c || c._L || !c._s) return f.updateDoc(cid ? dr('forumPosts', pid, 'comments', cid) : dr('forumPosts', pid), { status: s });
          if (s === 'visible' && !canRestore(c)) throw { code: 'unavailable' };
          var b = f.writeBatch(C().db), sh = dr('forumPosts', pid, 'cm', c._s), off = dr('forumPosts', pid, 'cmOff', cid), u = { op: { k: 'st', cid: cid } };
          u['c.' + cid + '.status'] = s;
          if (c.status === 'visible') { b.set(off, { uid: c.uid, body: c.body, s: c._s }); u['c.' + cid + '.body'] = ''; }
          else if (s === 'visible') { u['c.' + cid + '.body'] = c.body; b.delete(off); }
          b.update(sh, u);
          return b.commit();
        });
      },
      report: function (pid, cid, reason) { return P(function () { var u = C().uid; return F().setDoc(dr('forumReports', pid + '_' + (cid || 'p') + '_' + u), { uid: u, pid: pid, cid: cid || '', reason: reason, created: F().serverTimestamp() }); }); },
      // 管理員：列出本篇全部 cmv（每位投過票的人一份），算各則留言的倒讚數；倒讚數不存在任何地方
      cmDislikes: function (pid) {
        return P(function () {
          return q(col('forumPosts', pid, 'cmv'), [F().limit(500)]).then(function (sn) {
            var m = {}; sn.docs.forEach(function (d) { var c = d.data().c || {}; Object.keys(c).forEach(function (k) { if (c[k] === -1) m[k] = (m[k] || 0) + 1; }); }); return m;
          });
        });
      },
      dislikes: function (pid, cid) { return P(function () { return cnt(cid ? col('forumPosts', pid, 'comments', cid, 'votes') : col('forumPosts', pid, 'votes'), [F().where('v', '==', -1)]); }); },
      reportCount: function (pid) { return P(function () { return cnt(col('forumReports'), [F().where('pid', '==', pid)]); }); },
      reports: function () { return P(function () { return q(col('forumReports'), [F().orderBy('created', 'desc'), F().limit(50)]).then(function (s) { return s.docs.map(norm); }); }); },
      delReport: function (id) { return P(function () { return F().deleteDoc(dr('forumReports', id)); }); },
      profiles: function (uids) { return P(function () { var m = {}; return Promise.all(uids.map(function (u) { return F().getDoc(dr('profiles', u)).then(function (d) { m[u] = d.exists() ? d.data() : null; }, function () {}); })).then(function () { return m; }); }); },
      rate: function () { return P(function () { return F().getDoc(dr('forumRate', C().uid)).then(function (d) { var x = d.exists() ? d.data() : {}; return { lastPost: ms(x.lastPost), lastCm: ms(x.lastCm) }; }); }); }
    };
    return this0;
  }

  W.WRForum = {
    html: html, bind: bind, leave: leave, CFG: CFG, len: len, glen: glen, _FB: FB,
    get state() { return st; }, get open() { return cur; },
    /* e2e：換成假後端（be＝同 FB() 介面，另加 uid()、profile()、admin、setNick）；pick＝回傳 Promise<File[]> 的函式 */
    _mock: function (be, pick) { mocked = true; BE = be; pickHook = pick || null; st.profs = {}; st.cats = []; st.posts = []; st.hidden = []; }
  };
  // 假後端時：會員資料、管理員從假後端拿
  var realProf = prof, realAdmin = admin;
  prof = function () { return mocked && BE.profile ? BE.profile() : realProf(); };
  admin = function () { return mocked && 'admin' in BE ? !!BE.admin : realAdmin(); };
  var realOwner = owner;
  owner = function () { return mocked ? ('owner' in BE ? !!BE.owner : 'admin' in BE && !!BE.admin) : realOwner(); };
})(window);
