/* WRbeta v3.8.0 個人紀錄（純邏輯，不碰畫面，Node 測試可直接 require）。
 * 資料存在這台裝置的 localStorage，依帳號分開：key＝'wr_prec_v1:' + uid（沒登入不能用；不同帳號互不相見）。
 * 雲端（White 2026-12-10 00:12 選 A）：本機永遠先存，登入後背景同步到 Firestore users/{uid}/precords/{id}（規則：只有本人能讀寫）。
 *   文件 id＝idOf(key)（同一個結果在任何裝置、重複上傳都是同一份文件，不會重複）；刪除用墓碑（{id, updated, deleted:true}），離線刪的也會在連線後同步。
 *   這個檔只放純邏輯（文件格式、檢查、合併、待上傳數），I/O 在 app-precords.js。
 * 一筆紀錄：{ id, key（判斷重複用）, src：'analysis'｜'sius'｜'match', added（加入時間 ISO）, date（成績日期 YYYY-MM-DD）, targetId,
 *   n（發數）, total（整數總分）, totalDec（小數總分，1 位）, avgDec（平均每發小數分）, name, match（比賽模擬才有：器材、狀態、時間） }
 * 不存照片、不存小白單上的選手姓名。 */
(function (root) {
  'use strict';
  var PREFIX = 'wr_prec_v1:', MAX = 2000, DOC_V = 1, KEY_MAX = 200;
  function keyOf(uid) { return uid ? PREFIX + String(uid) : null; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function num(v) { v = +v; return isFinite(v) ? v : null; }
  function dateOf(s) { // ISO／'2026/12/09'／'09.12.2026'／Date → 'YYYY-MM-DD'（認不得回 null）
    if (!s) return null;
    if (s instanceof Date) return isFinite(s) ? s.getFullYear() + '-' + pad(s.getMonth() + 1) + '-' + pad(s.getDate()) : null;
    s = String(s).trim(); var m;
    if (/^\d{4}-\d{2}-\d{2}T\d/.test(s)) { var dt = new Date(s); if (isFinite(dt)) return dateOf(dt); } // ISO 時間（UTC）→ 這台裝置的當地日期
    if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s))) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    if ((m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/.exec(s))) return m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]); // 小白單：日.月.年
    var d = new Date(s); return isFinite(d) ? dateOf(d) : null;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function newId(now) { return 'P' + (now || Date.now()).toString(36) + Math.random().toString(36).slice(2, 7); }
  /* 由 key 算出固定的文件 id（兩組 53 位元雜湊，只含英數；跟裝置、時間都無關） */
  function h53(str, seed) {
    var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (var i = 0; i < str.length; i++) { var ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }
  function idOf(key) { key = String(key || '').slice(0, KEY_MAX); return key ? 'p' + h53(key, 0).toString(36) + h53(key, 7).toString(36) : ''; }
  function ts(e) { var t = Date.parse(e && (e.updated || e.added)); return isFinite(t) ? t : 0; }
  function clean(e) {
    if (!e || typeof e !== 'object') return null;
    var key = String(e.key || '').slice(0, KEY_MAX);
    var o = { id: key ? idOf(key) : String(e.id || ''), key: key, src: e.src === 'sius' || e.src === 'match' ? e.src : 'analysis', added: String(e.added || '').slice(0, 40),
      date: dateOf(e.date) || dateOf(e.added) || '', targetId: String(e.targetId || 'ap10').slice(0, 16), name: String(e.name || '').slice(0, 60) };
    o.updated = String(e.updated || e.added || '').slice(0, 40);
    ['n', 'total', 'totalDec', 'avgDec'].forEach(function (k) { var v = num(e[k]); if (v != null) o[k] = v; });
    if (e.match && typeof e.match === 'object') {
      var M = e.match, mm = {};
      ['equip', 'body', 'mind'].forEach(function (k) { if (M[k]) mm[k] = String(M[k]).slice(0, 40); });
      if (M.note) mm.note = String(M.note).slice(0, 500);
      ['trialMs', 'matchMs', 'totalMin', 'remindMin'].forEach(function (k) { var v = num(M[k]); if (v != null) mm[k] = Math.max(0, Math.round(v)); });
      o.match = mm;
    }
    return o.id ? o : null;
  }
  function uniq(list) { var seen = {}; return list.filter(function (e) { if (seen[e.id]) return false; seen[e.id] = 1; return true; }); }
  function parse(json) { try { var a = JSON.parse(json); return Array.isArray(a) ? uniq(a.map(clean).filter(Boolean)) : []; } catch (e) { return []; } }
  function has(list, key) { return !!key && (list || []).some(function (e) { return e.key === key; }); }
  /* 加一筆：重複（key 一樣）就不加，回傳 { list, added:false, dup:true } */
  function add(list, entry, now) {
    list = (list || []).slice();
    var e = clean(Object.assign({ id: newId(now), added: new Date(now || Date.now()).toISOString() }, entry));
    if (!e) return { list: list, added: false };
    if (has(list, e.key) || list.some(function (x) { return x.id === e.id; })) return { list: list, added: false, dup: true };
    if (list.length >= MAX) return { list: list, added: false, full: true };
    list.unshift(e);
    return { list: list, added: true, entry: e };
  }
  function remove(list, id) { return (list || []).filter(function (e) { return e.id !== id; }); }
  /* 成績摘要 → 紀錄。sum＝{ id, targetId, n, total, totalDec, avgDec, date, name }（分析頁／小白單各自算好） */
  function shotKey(sum) { return [sum.n | 0, r1(+sum.totalDec || 0)].join(':'); }
  function fromAnalysis(sum) {
    if (!sum || !sum.n) return null;
    return { key: 'ana:' + sum.id + ':' + shotKey(sum), src: 'analysis', date: sum.date, targetId: sum.targetId, n: sum.n, total: sum.total, totalDec: r1(sum.totalDec), avgDec: r2(sum.avgDec), name: sum.name || '' };
  }
  function fromSius(sum) {
    if (!sum || !sum.n) return null;
    return { key: 'sius:' + (sum.sig || sum.id || '') + ':' + shotKey(sum), src: 'sius', date: sum.date, targetId: sum.targetId, n: sum.n, total: sum.total, totalDec: r1(sum.totalDec), avgDec: r2(sum.avgDec), name: sum.name || '' };
  }
  function fromMatch(s) { // s＝比賽模擬存檔（matchsim.js summary）
    if (!s || !s.id) return null;
    var e = { key: 'match:' + s.id, src: 'match', date: s.date, targetId: s.targetId, name: s.name || '', match: s.match || {} };
    var tot = num(s.score); if (tot != null && tot > 0) { e.totalDec = r1(tot); e.total = Math.floor(tot); if (s.n > 0) { e.n = s.n | 0; e.avgDec = r2(tot / e.n); } }
    return e;
  }
  /* 成長曲線：某靶種、某個量（'totalDec'｜'total'｜'avgDec'）依成績日期排序（同一天照加入順序） */
  function series(list, targetId, metric) {
    metric = metric || 'totalDec';
    var pts = (list || []).filter(function (e) { return (!targetId || e.targetId === targetId) && num(e[metric]) != null; })
      .map(function (e, i) { return { e: e, d: e.date || '', a: e.added || '', i: i }; });
    pts.sort(function (p, q) { return p.d < q.d ? -1 : p.d > q.d ? 1 : p.a < q.a ? -1 : p.a > q.a ? 1 : q.i - p.i; });
    return pts.map(function (p) { return { v: +p.e[metric], date: p.d, id: p.e.id }; });
  }
  function targetsIn(list) { var o = []; (list || []).forEach(function (e) { if (o.indexOf(e.targetId) < 0) o.push(e.targetId); }); return o; }

  // ---------- 雲端文件（users/{uid}/precords/{id}）；檢查要跟 firestore.rules 的 validPrec 一樣 ----------
  var DOC_KEYS = ['id', 'key', 'src', 'added', 'date', 'targetId', 'name', 'n', 'total', 'totalDec', 'avgDec', 'match', 'updated', 'v'];
  var MATCH_STR = { equip: 40, body: 40, mind: 40, note: 500 }, MATCH_NUM = ['trialMs', 'matchMs', 'totalMin', 'remindMin'];
  function docOf(e, updated) { // 上傳用：updated＝這次同步的時間（讓別台裝置用「updated 比上次拉取晚」找得到）
    var c = clean(e); if (!c) return null; c.v = DOC_V; c.updated = String(updated || c.updated || c.added).slice(0, 40); return c;
  }
  function tombDoc(id, updated) { return { id: String(id), updated: String(updated).slice(0, 40), deleted: true }; }
  function isStr(v, n) { return typeof v === 'string' && v.length <= n; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function validDoc(id, d) {
    if (!d || typeof d !== 'object' || typeof id !== 'string' || id.length < 1 || id.length > 64 || d.id !== id || !isStr(d.updated, 40)) return false;
    var ks = Object.keys(d);
    if (d.deleted === true) return ks.every(function (k) { return k === 'id' || k === 'updated' || k === 'deleted'; });
    if (!ks.every(function (k) { return DOC_KEYS.indexOf(k) >= 0; })) return false;
    if (['id', 'key', 'src', 'added', 'date', 'targetId', 'name', 'updated', 'v'].some(function (k) { return !(k in d); })) return false;
    if (['analysis', 'sius', 'match'].indexOf(d.src) < 0 || !isStr(d.key, KEY_MAX) || d.key.length < 1 || !isStr(d.added, 40) || !isStr(d.date, 10) || !isStr(d.targetId, 16) || !isStr(d.name, 60) || !Number.isInteger(d.v)) return false;
    if (['n', 'total', 'totalDec', 'avgDec'].some(function (k) { return k in d && !isNum(d[k]); })) return false;
    if ('match' in d) {
      var m = d.match; if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
      if (!Object.keys(m).every(function (k) { return k in MATCH_STR || MATCH_NUM.indexOf(k) >= 0; })) return false;
      if (Object.keys(MATCH_STR).some(function (k) { return k in m && !isStr(m[k], MATCH_STR[k]); })) return false;
      if (MATCH_NUM.some(function (k) { return k in m && !isNum(m[k]); })) return false;
    }
    return true;
  }
  function fromDoc(d, id) { // 雲端文件 → 本機紀錄；id 對不上 key 的當作壞資料不收
    if (!validDoc(id, d) || d.deleted === true) return null;
    var e = clean(d); return e && e.id === id ? e : null;
  }
  /* 合併：local＝本機紀錄；remote＝雲端文件（可以只是「上次拉取之後有變的」）；tombs＝本機待刪 [{id, updated(ms)}]；
   * sinceMs＝上次上傳時間（本機有、雲端這次沒回傳的紀錄，只有比這更新才上傳）。內容不會被修改（同一個 key＝同一個結果），兩邊都有就留本機。
   * 回傳 { list（新到舊）, upload（要上傳的紀錄）, del（要寫墓碑的 id）, tombDone（這次處理掉的墓碑 id）, changed（本機有沒有變）, bad（壞文件數） } */
  function merge(local, remote, tombs, sinceMs) {
    var L = {}, R = {}, T = {}, out = [], upload = [], del = [], tombDone = [], changed = false, bad = 0;
    (local || []).forEach(function (e) { if (e && e.id) L[e.id] = e; });
    (remote || []).forEach(function (d) { if (d && d.id) R[d.id] = d; });
    (tombs || []).forEach(function (t) { if (t && t.id) T[t.id] = +t.updated || 0; });
    var ids = {}; [L, R, T].forEach(function (o) { Object.keys(o).forEach(function (id) { ids[id] = 1; }); });
    Object.keys(ids).forEach(function (id) {
      var l = L[id], r = R[id], rt = r ? Date.parse(r.updated) || 0 : 0;
      if (id in T) {
        tombDone.push(id);
        if (r && r.deleted !== true && rt > T[id]) { var s0 = fromDoc(r, id); if (s0) { out.push(s0); changed = true; } else bad++; } // 別台在我刪掉之後又加了：留別台的
        else { del.push(id); if (l) changed = true; }
        return;
      }
      if (r && r.deleted === true) { if (l && ts(l) > rt) { out.push(l); upload.push(l); } else if (l) changed = true; return; }
      if (l && r) { out.push(l); return; }
      if (l) { out.push(l); if (ts(l) > (sinceMs || 0)) upload.push(l); return; }
      var s = fromDoc(r, id); if (s) { out.push(s); changed = true; } else bad++;
    });
    out.sort(function (a, b) { return a.added < b.added ? 1 : a.added > b.added ? -1 : 0; });
    return { list: out, upload: upload, del: del, tombDone: tombDone, changed: changed, bad: bad };
  }
  function countPending(list, sinceMs, tombs) { var n = 0; (list || []).forEach(function (e) { if (ts(e) > (sinceMs || 0)) n++; }); return n + (tombs || []).length; }

  var api = { PREFIX: PREFIX, DOC_V: DOC_V, DOC_KEYS: DOC_KEYS, idOf: idOf, ts: ts, docOf: docOf, tombDoc: tombDoc, validDoc: validDoc, fromDoc: fromDoc, merge: merge, countPending: countPending, keyOf: keyOf, dateOf: dateOf, clean: clean, parse: parse, has: has, add: add, remove: remove,
    fromAnalysis: fromAnalysis, fromSius: fromSius, fromMatch: fromMatch, series: series, targetsIn: targetsIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WRPrec = api;
})(typeof window !== 'undefined' ? window : this);
