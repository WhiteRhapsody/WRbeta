/* WRbeta 雲端同步（備註4）：Firebase Auth（Google；之後可加 Apple）＋ Firestore。
 * 原則：離線優先。本機 localStorage 永遠是主要資料，沒登入時完全不連網；登入後在背景同步。
 * 只有在 firebase-config.js 有設定時，才從 gstatic CDN 動態載入 Firebase 模組（沒設定＝零流量、零影響）。
 * Firestore 結構：users/{uid}（個人資料）、users/{uid}/records/{紀錄id}（每筆紀錄一份文件，data＝紀錄 JSON 字串）。
 *   v3.8.0：users/{uid}/precords/{id}＝個人紀錄（欄位直接存，不是 JSON 字串；同步邏輯在 precords.js／app-precords.js，只借 WRCloud.fb()、WRCloud.on()）；刪帳號時一起刪。
 * 衝突處理：以紀錄的 updated（ISO 時間）較新者為準；刪除用「墓碑」（deleted:true）讓其他裝置也刪掉。
 * v1.8.0：正式啟用（wrbeta-81118）。只在網址版（https 或 localhost）啟用；單檔版（file://）不能登入 Google，維持離線。
 *   寫入的欄位要跟 firestore.rules 一致：users/{uid} 只能有 email／name／provider／relay／updated／app（v2.5.0 另有 pf＝選填資料，由 member.js syncPf 用 mergeFields 寫）；
 *   records 只能有 id／kind／targetId／created／updated／name／v／data／size（墓碑＝id／updated／deleted）。
 *   新增：pending()（這台裝置待上傳幾筆）、deleteAccount()（刪雲端紀錄＋個人資料文件＋Firebase 帳號）。
 * v2.0.0：on(fn)（登入狀態變化通知其他模組）、fb()（給 member.js 用的 Firestore／Auth）；刪帳號前先呼叫 WRMember.purge() 清掉會員、好友、分享資料。 */
if (typeof wrT === 'undefined' && typeof require === 'function') { try { require('./i18n/i18n.js'); } catch (e) {} } // v2.2.0：在 Node（測試）也有 wrT（預設繁體中文）
(function (root) {
  'use strict';
  var SDK = '13.4.0', BASE = 'https://www.gstatic.com/firebasejs/' + SDK + '/';
  var LS_TOMB = 'wr_cloud_tomb_v1', LS_META = 'wr_cloud_meta_v1';
  var MAX_DATA = 400000; // 單筆紀錄 JSON 上限（字元）；Firestore 單一文件上限 1 MiB，規則同步檢查
  var RELAY_RE = /@privaterelay\.appleid\.com$/i; // Apple「隱藏我的電子郵件」轉寄信箱

  // ---------- 純函式（Node 測試用） ----------
  function ts(s) { var t = Date.parse(s && (s.updated || s.created)); return isFinite(t) ? t : 0; }
  function clean(s) { // 只存需要的資料：去掉暫存欄位（底線開頭，例如 _undo）
    return JSON.parse(JSON.stringify(s, function (k, v) { return k && k.charAt(0) === '_' ? undefined : v; }));
  }
  function toDoc(s) {
    var c = clean(s), data = JSON.stringify(c);
    if (data.length > MAX_DATA) return null;
    return { id: String(s.id), kind: s.kind === 'analysis' ? 'analysis' : 'forecast', targetId: String(s.targetId || 'ap10'), created: String(s.created || ''),
      updated: new Date(ts(s) || Date.now()).toISOString(), name: String(s.name || '').slice(0, 60), v: 2, data: data, size: data.length };
  }
  function fromDoc(d) { try { var s = JSON.parse(d.data); if (!s || s.id !== d.id) return null; if (!s.updated) s.updated = d.updated; return s; } catch (e) { return null; } }
  function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9_\-]{1,64}$/.test(id); }
  /* 合併：local＝本機 sessions；remote＝雲端文件（可以只是「上次同步後有變的」）；tombs＝本機待刪 id；
   * sinceMs＝上次上傳時間（本機有、雲端這次沒回傳的紀錄，只有比這更新才上傳）。
   * 回傳 { list：合併後的 sessions（新到舊）, upload：要上傳的 sessions, del：要寫墓碑的 id, changed：本機有沒有變 } */
  function mergeSessions(local, remote, tombs, sinceMs) {
    var L = {}, R = {}, out = [], upload = [], del = [], changed = false, T = {};
    (tombs || []).forEach(function (id) { T[id] = 1; });
    (local || []).forEach(function (s) { if (s && s.id) L[s.id] = s; });
    (remote || []).forEach(function (d) { if (d && d.id) R[d.id] = d; });
    Object.keys(T).forEach(function (id) { del.push(id); if (L[id]) { delete L[id]; changed = true; } });
    var ids = {}; Object.keys(L).concat(Object.keys(R)).forEach(function (id) { ids[id] = 1; });
    Object.keys(ids).forEach(function (id) {
      if (T[id]) return;
      var l = L[id], r = R[id], rt = r ? Date.parse(r.updated) || 0 : 0;
      if (r && r.deleted) {
        if (l && ts(l) > rt) { out.push(l); upload.push(l); } // 本機在刪除之後又改過：保留並重新上傳
        else if (l) changed = true;                            // 別台裝置刪掉了：本機也刪
        return;
      }
      if (l && r) {
        if (ts(l) > rt) { out.push(l); upload.push(l); }
        else if (ts(l) < rt) { var s = fromDoc(r); if (s) { out.push(s); changed = true; } else out.push(l); }
        else out.push(l);
      } else if (l) { out.push(l); if (ts(l) > (sinceMs || 0)) upload.push(l); }
      else { var s2 = fromDoc(r); if (s2) { out.push(s2); changed = true; } }
    });
    // 保持本機原本順序，新的雲端紀錄依建立時間插入（新到舊）
    var order = {}; (local || []).forEach(function (s, i) { if (s) order[s.id] = i; });
    out.sort(function (a, b) {
      var ia = order[a.id], ib = order[b.id];
      if (ia != null && ib != null) return ia - ib;
      return (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0);
    });
    return { list: out, upload: upload, del: del, changed: changed };
  }
  function isRelayEmail(e) { return RELAY_RE.test(String(e || '')); }
  /* 待上傳：上次上傳之後有改過的紀錄＋還沒送出的刪除 */
  function countPending(list, sinceMs, tombs) {
    var n = 0; (list || []).forEach(function (s) { if (s && validId(String(s.id)) && ts(s) > (sinceMs || 0)) n++; });
    return n + (tombs || []).filter(validId).length;
  }
  /* 跟 firestore.rules 的 validProfile 一樣的檢查（測試用，也在寫入前把關） */
  var PROFILE_KEYS = ['email', 'name', 'provider', 'relay', 'updated', 'app'];
  function profileDoc(u, email, prov, now) {
    return { email: String(email || '').slice(0, 320), name: String(u.displayName || '').slice(0, 100), provider: String(prov || '').slice(0, 40), relay: isRelayEmail(email), updated: String(now).slice(0, 40), app: 'WRbeta' };
  }
  function validProfile(d) {
    return Object.keys(d).every(function (k) { return PROFILE_KEYS.indexOf(k) >= 0; }) && typeof d.email === 'string' && d.email.length <= 320 && typeof d.name === 'string' && d.name.length <= 100 &&
      typeof d.provider === 'string' && d.provider.length <= 40 && typeof d.relay === 'boolean' && typeof d.updated === 'string' && d.updated.length <= 40 && typeof d.app === 'string' && d.app.length <= 20;
  }
  var REC_KEYS = ['id', 'kind', 'targetId', 'created', 'updated', 'name', 'v', 'data', 'size'];
  function validRecordDoc(id, d) {
    if (!d || d.id !== id || String(id).length > 64 || typeof d.updated !== 'string' || d.updated.length > 40) return false;
    var ks = Object.keys(d);
    if (d.deleted === true) return ks.every(function (k) { return ['id', 'updated', 'deleted'].indexOf(k) >= 0; });
    return ks.every(function (k) { return REC_KEYS.indexOf(k) >= 0; }) && (d.kind === 'forecast' || d.kind === 'analysis') && typeof d.targetId === 'string' && d.targetId.length <= 16 &&
      typeof d.created === 'string' && d.created.length <= 40 && typeof d.name === 'string' && d.name.length <= 120 && Number.isInteger(d.v) && typeof d.data === 'string' && d.data.length <= 400000 && Number.isInteger(d.size);
  }
  function webOK(loc) { // Google 登入只在 https（或本機 localhost 測試）可用
    if (!loc) return false;
    return loc.protocol === 'https:' || (loc.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(loc.hostname));
  }

  // v3.2.1：序號計數器（純函式，Node 測試用）。cur＝目前的 n，n＝要發幾張；回傳 { start, next } 或 null（超過 7 位數／參數不對）
  var SERIAL_CAP = 30, SERIAL_MAX = 9999999, SERIAL_DOC = ['counters', 'targetSerial'];
  function serialPlan(cur, n) {
    if (!Number.isInteger(cur) || cur < 0 || !Number.isInteger(n) || n < 1 || n > SERIAL_CAP || cur + n > SERIAL_MAX) return null;
    return { start: cur + 1, next: cur + n };
  }
  // v3.2.2：同一個帳號 1 小時內發超過 SN_WARN 個序號 → 前端提示＋記一筆異常（不擋發號）。log＝[[時間 ms, 張數], …]；回傳修剪過的 log、1 小時內合計、是否超過
  var SN_WARN = 100, SN_WIN = 3600000, LS_SN = 'wr_sn_log_v1';
  function serialTrack(log, now, n) {
    var a = (Array.isArray(log) ? log : []).filter(function (e) { return Array.isArray(e) && typeof e[0] === 'number' && typeof e[1] === 'number' && e[0] > now - SN_WIN && e[0] <= now + 60000; });
    if (n > 0) a.push([now, n]);
    var sum = a.reduce(function (t, e) { return t + e[1]; }, 0);
    return { log: a.slice(-400), sum: sum, over: sum > SN_WARN };
  }
  function serialShouldWarn(warnedAt, now) { return !warnedAt || now - warnedAt >= SN_WIN; } // 同一個 1 小時內只提示／記錄一次
  var pure = { SERIAL_CAP: SERIAL_CAP, SERIAL_MAX: SERIAL_MAX, serialPlan: serialPlan, SN_WARN: SN_WARN, SN_WIN: SN_WIN, serialTrack: serialTrack, serialShouldWarn: serialShouldWarn, SDK: SDK, MAX_DATA: MAX_DATA, ts: ts, toDoc: toDoc, fromDoc: fromDoc, mergeSessions: mergeSessions, isRelayEmail: isRelayEmail, validId: validId,
    countPending: countPending, profileDoc: profileDoc, validProfile: validProfile, validRecordDoc: validRecordDoc, webOK: webOK };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

  // ---------- 瀏覽器端 ----------
  var hasCfg = !!root.WR_FIREBASE_CONFIG, web = webOK(root.location);
  var cfg = hasCfg && web ? root.WR_FIREBASE_CONFIG : null;
  var providers = (root.WR_AUTH_PROVIDERS || ['google']).filter(function (p) { return p === 'google' || p === 'apple'; });
  var state = { status: cfg ? 'loading' : 'off', offReason: cfg ? '' : hasCfg ? 'file' : 'nocfg', providers: providers, user: null, lastSync: null, syncing: false, error: '', deleting: false };
  var hooks = null, M = null, app = null, auth = null, db = null, user = null, timer = null, busy = false, again = false, blocked = false;
  function ls(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
  function meta() { var m = ls(LS_META) || {}; return user && m.uid === user.uid ? m : { uid: user && user.uid }; }
  var subs = []; // v2.0.0：其他模組（member.js）也要知道登入狀態
  function emit() { if (hooks && hooks.onState) try { hooks.onState(state); } catch (e) {} subs.forEach(function (f) { try { f(state); } catch (e) {} }); }
  function on(f) { subs.push(f); try { f(state); } catch (e) {} }
  /* v2.0.0：給 member.js 用的 Firebase 物件（只有登入後才有） */
  function fb() { return M && db && user ? { F: M.F, U: M.U, db: db, auth: auth, user: user, uid: user.uid } : null; }
  /* v4.4.0：公開資料（賽事爭議公告）用，不用登入也有（SDK 載入後） */
  function fbPub() { return M && db ? { F: M.F, db: db, uid: user ? user.uid : null } : null; }
  function setErr(e) { state.error = e ? (e.code ? e.code.replace('auth/', '') : String(e.message || e)).slice(0, 80) : ''; }
  function load() {
    return Promise.all(['firebase-app', 'firebase-auth', 'firebase-firestore'].map(function (n) { return import(BASE + n + '.js'); }))
      .then(function (m) {
        M = { A: m[0], U: m[1], F: m[2] }; app = M.A.initializeApp(cfg); auth = M.U.getAuth(app); db = M.F.getFirestore(app);
        try { auth.languageCode = (root.wrT && wrT.isEn()) ? 'en' : 'zh-TW'; } catch (e) {}
        state.sdk = SDK; root.WRCloud._ready = true;
      });
  }
  function onUser(u) {
    user = u;
    if (!u) { state.status = 'signed-out'; state.user = null; emit(); return; }
    blocked = false;
    var email = u.email || (u.providerData && u.providerData[0] && u.providerData[0].email) || '';
    var prov = (u.providerData && u.providerData[0] && u.providerData[0].providerId) || '';
    var photo = u.photoURL || (u.providerData && u.providerData[0] && u.providerData[0].photoURL) || '';
    state.status = 'signed-in'; state.user = { uid: u.uid, name: u.displayName || '', email: email, relay: isRelayEmail(email), provider: prov, photo: /^https:\/\//.test(photo) ? photo : '' };
    state.lastSync = meta().lastSync || null; emit();
    // 個人資料：Apple 轉寄信箱照樣存（寄信到轉寄信箱會轉給本人），名字只在第一次登入時由 Apple 提供
    var pd = profileDoc(u, email, prov, new Date().toISOString());
    if (validProfile(pd)) M.F.setDoc(M.F.doc(db, 'users', u.uid), pd, { merge: true }).catch(function () {});
    syncNow();
  }
  function init(h) {
    hooks = h; emit();
    if (!cfg) return;
    load().then(function () {
      M.U.onAuthStateChanged(auth, onUser);
      M.U.getRedirectResult(auth).catch(function (e) { setErr(e); emit(); });
    }).catch(function (e) { state.status = 'signed-out'; setErr({ message: wrT('cloud.couldnt_load_the_cloud_module') }); emit(); });
  }
  function provider(p) {
    if (p === 'apple') { var a = new M.U.OAuthProvider('apple.com'); a.addScope('email'); a.addScope('name'); a.setCustomParameters({ locale: 'zh_TW' }); return a; }
    var g = new M.U.GoogleAuthProvider(); g.setCustomParameters({ prompt: 'select_account' }); return g;
  }
  function signIn(p) {
    if (!auth) return;
    setErr(null); state.status = 'loading'; emit();
    var pr = provider(p);
    M.U.signInWithPopup(auth, pr).catch(function (e) {
      if (e && /popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) return M.U.signInWithRedirect(auth, pr);
      throw e;
    }).catch(function (e) { state.status = user ? 'signed-in' : 'signed-out'; if (!/popup-closed|cancelled-popup/.test(e && e.code || '')) setErr(e); emit(); });
  }
  function signOut() { if (auth) M.U.signOut(auth).catch(function (e) { setErr(e); emit(); }); }
  function pending(list) {
    if (!user) return 0;
    var m = meta();
    return countPending(list || (hooks && hooks.getSessions()) || [], m.lastPush ? Date.parse(m.lastPush) : 0, ls(LS_TOMB) || []);
  }
  /* 刪除帳號與雲端資料：users/{uid}/records/* → users/{uid} → Firebase 帳號。
   * Firebase 規定刪帳號前要「最近登入過」：登入超過 4 分鐘就先重新確認 Google 帳號（要在按鈕的點擊裡直接呼叫，彈出視窗才不會被擋）。
   * 這台裝置的紀錄（與紀錄碼）不受影響。回傳 Promise。 */
  function deleteAccount() {
    if (!user || !auth) return Promise.reject({ code: 'not-signed-in', message: wrT('cloud.not_signed_in') });
    var u = user, uid = u.uid, prov = (u.providerData && u.providerData[0] && u.providerData[0].providerId) || 'google.com';
    var last = Date.parse(u.metadata && u.metadata.lastSignInTime) || 0;
    var gate = (root.WRMember && root.WRMember.isHeld) ? root.WRMember.isHeld() : Promise.resolve(false);
    return gate.then(function (on) {
      if (on) return Promise.reject({ code: 'wr-suspended', message: wrT('cloud.suspended_cannot_delete') });
      var reauth = Date.now() - last > 4 * 60 * 1000
        ? M.U.reauthenticateWithPopup(u, provider(prov === 'apple.com' ? 'apple' : 'google'))
        : Promise.resolve();
      state.deleting = true; setErr(null); emit();
      return reauth.then(function () {
        blocked = true; clearTimeout(timer); // 刪除途中與刪除後都不要再同步（不然會把本機紀錄又傳上去）
        // v2.0.0：先刪會員資料（會員 ID 保留、公開頭像、好友、分享、兌換），再刪紀錄與帳號
        // v3.0 beta：也清掉自己送過的測試期回報（siusReports）
        return (root.WRMember && root.WRMember.purge ? root.WRMember.purge() : Promise.resolve()).then(function () { var R = root.WRApp && root.WRApp.siusReport; return R && R.purge ? R.purge() : null; });
      }).then(function () {
        // v3.8.0：users/{uid}/precords/*（個人紀錄）也一起刪；回傳的 n 仍只算 records 的筆數
        var wipe = function (name) {
          return M.F.getDocs(M.F.collection(db, 'users', uid, name)).then(function (snap) {
            var refs = []; snap.forEach(function (d) { refs.push(d.ref); });
            var chain = Promise.resolve();
            for (var i = 0; i < refs.length; i += 400) (function (part) {
              chain = chain.then(function () { var b = M.F.writeBatch(db); part.forEach(function (r) { b.delete(r); }); return b.commit(); });
            })(refs.slice(i, i + 400));
            return chain.then(function () { return refs.length; });
          });
        };
        var cpP = root.WRApp && root.WRApp.cplayersPurge; // v4.6.0：教練「我的選手」（users/{uid}/cplayers/*/recs/*）也一起刪
        return (cpP ? cpP() : Promise.resolve()).then(function () { return wipe('precords'); }).then(function () { return wipe('records'); });
      }).then(function (n) {
        return M.F.deleteDoc(M.F.doc(db, 'users', uid)).then(function () { return M.U.deleteUser(u); }).then(function () {
          try { localStorage.removeItem(LS_META); localStorage.removeItem(LS_TOMB); localStorage.removeItem('wr_prec_meta_v1:' + uid); localStorage.removeItem('wr_prec_tomb_v1:' + uid); } catch (e) {}
          state.deleting = false; state.lastSync = null; emit();
          return { deletedRecords: n };
        });
      }).catch(function (e) {
        state.deleting = false; blocked = false;
        if (!/popup-closed|cancelled-popup/.test(e && e.code || '')) setErr(e);
        emit(); throw e;
      });
    });
  }
  function syncNow() {
    if (!user || !hooks || blocked) return Promise.resolve();
    if (busy) { again = true; return Promise.resolve(); }
    busy = true; state.syncing = true; setErr(null); emit();
    var uid = user.uid, m = meta(), col = M.F.collection(db, 'users', uid, 'records');
    var q = m.lastPull ? M.F.query(col, M.F.where('updated', '>', m.lastPull)) : col;
    var startedAt = new Date().toISOString();
    return M.F.getDocs(q).then(function (snap) {
      var remote = []; snap.forEach(function (d) { remote.push(d.data()); });
      var tombs = (ls(LS_TOMB) || []).filter(validId);
      var r = mergeSessions(hooks.getSessions(), remote, tombs, m.lastPush ? Date.parse(m.lastPush) : 0);
      var ops = [], skipped = 0, now = new Date().toISOString();
      r.upload.forEach(function (s) { if (!validId(String(s.id))) { skipped++; return; } var d = toDoc(s); if (d && validRecordDoc(String(s.id), d)) ops.push([s.id, d]); else skipped++; });
      r.del.forEach(function (id) { ops.push([id, { id: id, updated: now, deleted: true }]); });
      var chain = Promise.resolve();
      for (var i = 0; i < ops.length; i += 400) (function (part) {
        chain = chain.then(function () { var b = M.F.writeBatch(db); part.forEach(function (o) { b.set(M.F.doc(db, 'users', uid, 'records', o[0]), o[1]); }); return b.commit(); });
      })(ops.slice(i, i + 400));
      return chain.then(function () {
        var done = {}; tombs.forEach(function (id) { done[id] = 1; }); // 只清掉這次處理過的墓碑（同步途中又刪的保留到下次）
        ls(LS_TOMB, (ls(LS_TOMB) || []).filter(function (id) { return !done[id]; }));
        if (r.changed) hooks.setSessions(r.list);
        var maxPull = m.lastPull || ''; remote.forEach(function (d) { if (d.updated > maxPull) maxPull = d.updated; });
        ops.forEach(function (o) { if (o[1].updated > maxPull) maxPull = o[1].updated; });
        ls(LS_META, { uid: uid, lastPull: maxPull, lastPush: startedAt, lastSync: new Date().toISOString() });
        state.lastSync = new Date().toISOString();
        if (skipped) state.error = wrT('cloud.too_large_or_invalid_not', [skipped]);
      });
    }).catch(function (e) {
      var held = (root.WRMember && root.WRMember.isHeld) ? root.WRMember.isHeld() : Promise.resolve(false);
      return held.then(function (on) {
        if (on) setErr({ code: 'wr-suspended-sync', message: wrT('cloud.suspended_cannot_sync') });
        else setErr(e);
      }, function () { setErr(e); });
    }).then(function () {
      busy = false; state.syncing = false; emit();
      if (again) { again = false; schedule(1500); }
    });
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }
  function markDirty() { if (user) schedule(4000); }
  function remove(id) { if (!cfg) return; var t = ls(LS_TOMB) || []; if (t.indexOf(id) < 0) t.push(id); ls(LS_TOMB, t); markDirty(); }
  /* v3.2.1：1:1 靶紙序號（7 位數）。計數器 counters/targetSerial = { n }，所有使用者共用；
   * 只在「這筆紀錄的目前版本已經上傳成功」（pending 為 0）而且登入中才發；一次交易把 n 加上這筆紀錄還沒編號的靶紙張數，回傳第一個號碼（連號）。
   * firestore.rules：只有登入者、沒停權、n 只能 +1…+SERIAL_CAP、不能減、只能有 n 這個欄位。 */
  var serial = {
    cap: SERIAL_CAP,
    ready: function (rec) { return !!(user && M && db && rec && state.status === 'signed-in' && pending([rec]) === 0); },
    issue: function (n) {
      if (!user || !M || !db) return Promise.reject(new Error('offline'));
      if (!Number.isInteger(n) || n < 1 || n > SERIAL_CAP) return Promise.reject(new Error('count'));
      var ref = M.F.doc(db, SERIAL_DOC[0], SERIAL_DOC[1]);
      // 兩個人同時發號時，輸的那一方的寫入可能被規則擋下（n 已經被別人加過）→ 隨機等一下、重讀再試（最多 4 次）。
      // 只有「已經讀到計數器、寫入時才被擋」才重試；連讀都被擋（停權、沒登入）＝真的沒權限，不重試。
      var run = function (left) {
        var got = false;
        return M.F.runTransaction(db, function (tx) {
          return tx.get(ref).then(function (snap) {
            got = true; var p = serialPlan(snap.exists() ? snap.data().n : 0, n); if (!p) throw new Error('counter');
            tx.set(ref, { n: p.next }); return p.start;
          });
        }).catch(function (e) {
          if (left > 0 && got && e && /permission-denied|aborted|failed-precondition/.test(String(e.code || e.message)))
            return new Promise(function (ok) { setTimeout(ok, 120 * (4 - left) + Math.floor(Math.random() * 180)); }).then(function () { return run(left - 1); });
          throw e;
        });
      };
      return run(3).then(function (start) { try { track(n); } catch (e) {} return start; });
    },
    _note: function (uid, n, now) { return note(uid, n, now || Date.now()); } // 測試用：只動這台裝置的計數＋提示，不寫雲端
  };
  /* v3.2.2 發號異常：只在這台裝置、照帳號（uid 的 SHA-256，不存 uid 本身）記最近 1 小時發了幾個號；
   * 超過 SN_WARN → 提示（不擋）＋寫一筆 serialAnomalies/{uh}_{小時}（規則：只能本人新增、任何人都不能讀／改／刪，站長在 Firebase 主控台看）。 */
  function sha256hex(t) {
    var c = root.crypto && root.crypto.subtle; if (!c || typeof TextEncoder === 'undefined') return Promise.reject(new Error('crypto'));
    return c.digest('SHA-256', new TextEncoder().encode(t)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); });
  }
  // 記一次發號（這台裝置、這個帳號）；超過就提示。回傳 { uh, sum, warn }（e2e 測試也用 serial._note）
  function note(uid, n, now) {
    return sha256hex(String(uid)).then(function (uh) {
      var all = ls(LS_SN) || {}, me = all[uh] || {}, r = serialTrack(me.log, now, n);
      me.log = r.log; all[uh] = me;
      var warn = r.over && serialShouldWarn(me.warned, now); if (warn) me.warned = now;
      Object.keys(all).forEach(function (k) { if (k !== uh && !(all[k] && all[k].log && all[k].log.some(function (e) { return e[0] > now - SN_WIN; }))) delete all[k]; }); // 別的帳號 1 小時沒發號就清掉
      ls(LS_SN, all);
      if (warn) { try { var A = root.WRApp; if (A && A.toast) A.toast(wrT('cloud.sn_warn', [r.sum]), 6000); } catch (e) {} try { console.warn('[WRbeta] serial anomaly', r.sum); } catch (e) {} }
      return { uh: uh, sum: r.sum, warn: warn };
    });
  }
  function track(n) {
    if (!user || !user.uid) return;
    var u = user, now = Date.now();
    note(u.uid, n, now).then(function (r) {
      if (!r.warn || !M || !db || user !== u) return;
      var h = Math.floor(now / SN_WIN);
      return M.F.setDoc(M.F.doc(db, 'serialAnomalies', r.uh + '_' + h), { uh: r.uh, h: h, n: Math.min(r.sum, 100000), win: 60, at: M.F.serverTimestamp(), app: String(root.WRApp && root.WRApp.APP_VERSION || '').slice(0, 20) }); // 同一小時已經記過（規則不給覆寫）就算了
    }).catch(function () {});
  }
  root.WRCloud = { enabled: !!cfg, state: state, init: init, signIn: signIn, signOut: signOut, syncNow: syncNow, markDirty: markDirty, remove: remove,
    pending: pending, serial: serial, deleteAccount: deleteAccount, on: on, fb: fb, fbPub: fbPub, get lastPush() { var m = meta(); return m.lastPush || null; }, _pure: pure };
})(typeof window !== 'undefined' ? window : this);
