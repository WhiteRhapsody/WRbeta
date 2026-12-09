/* WRbeta v4.1.0 研發：50 米步槍三姿小白單（SIUS「Standard Rifle 3*20」等）辨識（window.WRSius3P；Node 也能 require）。
 * 規則來源：answer_rules R25–R27（2026-12-10）；White 2026-12-10 04:18「保守黃燈好、男女共用」。
 * 做法（不改 10m 的任何程式；只有偵測到三姿單才走這裡）：
 *   1. detect：鷹眼／槳的整頁讀法裡出現姿勢標題（Kneeling／Prone／Standing）或表頭「3*20／3x20／3 Positions」→ 三姿單。
 *   2. split：照標題把每一份讀法（pass）的每一行分到 K／P／S 三段。
 *        a. 有標題的讀法：從上往下走，遇到標題就換段；第一個標題之前的行屬於前一段（第一個是 Kneeling → 之前是表頭）。
 *        b. 用 a 收集「時間（mm:ss.cc，嚴格格式）→ 段」的投票表；同一個時間被投到兩段＝這個時間作廢。
 *        c. 每一行：時間查得到就用查表的段；查表和 a 的段不同＝衝突，這一行丟掉（不猜）。
 *           查不到：用同一份讀法裡前後最近的已分段行；兩邊一樣才給；中間隔著「Total」（段總計）或標題就不跨過去。
 *   3. 每一段當成一張獨立的小單，交給現行 v3 流程（WRSiusV3.build＋check：鷹眼＋槳），段內 P＝試射、Match 1–20。
 *   4. 合併成整張：正式發 n＝1..60（跪 1–20、臥 21–40、立 41–60），試射 n 依段接續；pn＝段內發序；每發多 pos（K／P／S）。
 *      小計照段順序接成 6 組（剛好是全域每 10 發一組），total＝最後的 TOTAL；每段 Total 另放 posTotals。
 *   5. 燈號（保守；錯綠 = 0 硬標準；在封存考卷前）：v3 檢查的綠燈還要全部通過才保留綠，否則降黃：
 *        - 分數、內十、X、Y、時間都有；50m 環距驗算（內十 ≤5.3、10 ≤8.0、9 ≤16.0、每環 +8.0）相符，且離門檻 ≥ MARGIN mm；
 *        - 該段切段沒有衝突、該段正式發剛好 20 發且段內發序 1–20 不重複；
 *        - 三層加總：該發所在 10 發小計、該姿勢 Total、整張 TOTAL 都有讀到而且和逐發加總（分數＋內十數）相符；
 *        - 段內時間（跨整點自動 +60 分）嚴格遞增；
 *        - 試射沒有加總可以驗算 → 預設一律最多黃燈（opt.sighterGreen=true 才放行）。
 *      缺發補紅燈（段內找不到的發序）；整張分不出三段 → 全部最多黃燈並在 flags 標 split。 */
(function (root) {
  'use strict';
  var VERSION = '3p-1';
  var isNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  function V3() { return root.WRSiusV3 || (isNode ? require('./sius-v3.js') : null); }
  var POS = ['K', 'P', 'S'];
  var POS_NAME = { K: 'Kneeling', P: 'Prone', S: 'Standing' };
  var POS_KEY = { K: 'kneeling', P: 'prone', S: 'standing' }; // 輸出用（WR3P 的 pos）；內部切段用 K／P／S
  var N_MATCH = 20; // 每個姿勢的正式發數（ISSF 7.7：3×20）
  var MARGIN = 0.05; // 環距門檻邊緣 mm：離門檻太近（讀值差 0.01 就換環）不給綠
  // 50 米步槍靶（ISSF 6.3.4.2，.22 彈徑 5.6mm，觸線算高分）：內十 ≤5.3、10 ≤8.0、9 ≤16.0、之後每環 +8.0
  function ring50(x, y) {
    var r = Math.sqrt(x * x + y * y);
    var ring = r <= 8.0 ? 10 : Math.max(0, 10 - Math.ceil((r - 8.0) / 8.0 - 1e-9));
    var edges = [5.3, 8.0]; for (var k = 1; k <= 10; k++) edges.push(8.0 + 8.0 * k);
    var near = edges.reduce(function (a, e) { return Math.min(a, Math.abs(r - e)); }, 1e9);
    return { r: r, ring: ring, inner: r <= 5.3, edge: near };
  }

  // ---- 文字判斷 ----
  function low(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }
  function titleOf(line) {
    var s = low(line).replace(/^[^a-z]+/, '');
    if (/^kn[e3c]{1,2}[l1i|!)\]]?[\s]?[il1|!j)\]]?n[gq9]|^kneel/.test(s)) return 'K';
    if (/^pr[o0]n[e3c]?(?![a-z])|^prone/.test(s)) return 'P';
    if (/^st[a4]nd[il1|!]?n[gq9]|^standin|^standing/.test(s)) return 'S';
    return null;
  }
  function isSubLine(line) { return /^\W*s[uv]b?t[o0]t?a/i.test(String(line || '').trim()); }
  function isTotLine(line) { var t = String(line || '').trim(); return !isSubLine(t) && /^\W*t[o0][tl][a4][l1i|]/i.test(t); }
  function isMatchLine(line) { return /^\W*ma[tf][cg]?h?\b|^\W*mat[,.]?$/i.test(String(line || '').trim()); }
  var TRE = /(?:^|[^\d])(\d{2}):(\d{2})\.(\d{2})(?!\d)/;
  function timeKey(line) { var m = String(line || '').match(TRE); if (!m) return null; if (+m[1] > 59 || +m[2] > 59) return null; return m[1] + ':' + m[2] + '.' + m[3]; }
  function totVal(line) { // "Total 180-5*"／"TOTAL 540-12*"（範例數字） → { dec, inner }
    var m = String(line || '').replace(/[oO]/g, '0').match(/(\d{2,4})\s*[-~]\s*(\d{1,2})/); if (!m) return null;
    return { dec: +m[1], inner: +m[2] };
  }
  function isUpperTOTAL(line) { return /^\W*T[O0]TAL/.test(String(line || '').trim()); }

  // ---- 偵測 ----
  function detect(passes, ppPasses) {
    var hits = { K: 0, P: 0, S: 0 }, hdr = 0;
    (passes || []).concat(ppPasses || []).forEach(function (p) {
      (p && p.lines || []).forEach(function (l) {
        var t = titleOf(l); if (t) hits[t]++;
        if (/rifle\s*3\s*[*x×]\s*[24]0|3\s*[*x×]\s*[24]0\b|3\s*positions/i.test(String(l))) hdr++;
      });
    });
    var nT = (hits.K ? 1 : 0) + (hits.P ? 1 : 0) + (hits.S ? 1 : 0);
    return { is3p: nT >= 2 || (nT >= 1 && hdr > 0), hits: hits, hdr: hdr };
  }

  // ---- 切段 ----
  function noShotBetween(lines, a, b) { for (var i = a + 1; i < b; i++) if (timeKey(lines[i]) || titleOf(lines[i])) return false; return true; }
  function walkPass(lines) { // 有標題的讀法：每一行的段（null＝不知道）
    var first = -1, firstT = null, i;
    for (i = 0; i < lines.length; i++) { var t = titleOf(lines[i]); if (t) { first = i; firstT = t; break; } }
    if (first < 0) return null;
    // 段 Total（不是 Subtota、也不是最後的 TOTAL）之後到下一個標題之前＝下一段；標題出現就以標題為準。最後的 TOTAL 歸 S（只拿來讀總分）。
    var out = new Array(lines.length), cur = firstT === 'K' ? 'H' : POS[POS.indexOf(firstT) - 1], nxt = { H: 'K', K: 'P', P: 'S', S: 'E', E: 'E' }, lastTot = null, lastTotI = -1;
    // 第一個標題之前：只有「最後一個段 Total 之後」的行能確定屬於前一段；更上面的行（可能又跨過再前一段）留給查表／鄰居決定
    var lastT = -1; for (i = 0; i < first; i++) if (isTotLine(lines[i])) lastT = i;
    if (lastT >= 0) { var tvL = totVal(lines[lastT]); for (i = lastT - 1; i >= 0; i--) { if (!isTotLine(lines[i])) break; var tvi = totVal(lines[i]); if (tvi && tvL && tvi.dec === tvL.dec && tvi.inner === tvL.inner) lastT = i; else break; } }
    for (i = 0; i < lines.length; i++) {
      if (i < first && lastT >= 0 && i < lastT) { out[i] = null; continue; }
      if (i < first) { out[i] = cur; continue; }
      var t2 = titleOf(lines[i]); if (t2) cur = t2;
      out[i] = cur === 'E' ? (isTotLine(lines[i]) ? 'S' : 'E') : cur;
      if (!t2 && isTotLine(lines[i]) && cur !== 'H' && cur !== 'E') {
        var tv0 = totVal(lines[i]);
        if (lastTot && tv0 && lastTot.dec === tv0.dec && lastTot.inner === tv0.inner && lastTotI >= 0 && noShotBetween(lines, lastTotI, i)) { out[i] = out[lastTotI]; cur = nxt[out[lastTotI]]; continue; } // 同一行 Total 被讀兩次
        lastTot = tv0; lastTotI = i; cur = nxt[cur];
      }
    }
    return out;
  }
  function split(passes, ppPasses) {
    var all = (passes || []).map(function (p) { return { p: p, pp: 0 }; }).concat((ppPasses || []).map(function (p) { return { p: p, pp: 1 }; }));
    var votes = {}, walks = all.map(function (e) { return walkPass(e.p && e.p.lines || []); });
    all.forEach(function (e, ei) {
      var w = walks[ei]; if (!w) return;
      (e.p.lines || []).forEach(function (l, li) {
        var tk = timeKey(l); if (!tk || !w[li] || w[li] === 'H') return;
        (votes[tk] = votes[tk] || {})[w[li]] = ((votes[tk] || {})[w[li]] || 0) + 1;
      });
    });
    var tmap = {}, tAmb = 0;
    Object.keys(votes).forEach(function (tk) { // 多數決：第一名要是第二名的 3 倍以上才算數，否則這個時間作廢
      var ks = Object.keys(votes[tk]).filter(function (k) { return k !== 'E'; }).sort(function (a, b) { return votes[tk][b] - votes[tk][a]; });
      if (!ks.length) return;
      if (ks.length === 1 || votes[tk][ks[0]] >= 3 * votes[tk][ks[1]]) tmap[tk] = ks[0]; else tAmb++;
    });
    var stats = { lines: 0, byTime: 0, byWalk: 0, byNb: 0, conflict: 0, none: 0, tAmb: tAmb, tKeys: Object.keys(tmap).length };
    var assigned = all.map(function (e, ei) {
      var L = e.p && e.p.lines || [], w = walks[ei], a = new Array(L.length);
      L.forEach(function (l, li) {
        var tk = timeKey(l), bt = tk && tmap[tk] || null, bw = w ? w[li] : null;
        if (bw === 'E') { a[li] = 'X'; return; }
        if (bt && bw && bw !== 'H' && bt !== bw) { a[li] = 'X'; stats.conflict++; return; }
        if (bt) { a[li] = bt; stats.byTime++; return; }
        if (bw) { a[li] = bw; stats.byWalk++; return; }
        a[li] = null;
      });
      // 沒有標題的讀法：用前後最近的已分段行（不跨過段 Total／標題）
      L.forEach(function (l, li) {
        if (a[li] !== null) return;
        var up = null, dn = null, j;
        for (j = li - 1; j >= 0; j--) { if (titleOf(L[j]) || (isTotLine(L[j]) && j !== li)) { up = up || 'B'; break; } if (a[j] && a[j] !== 'X') { up = a[j]; break; } }
        for (j = li + 1; j < L.length; j++) { if (a[j] && a[j] !== 'X' && !(isTotLine(L[j]))) { dn = a[j]; break; } if (titleOf(L[j]) || isTotLine(L[j])) { dn = dn || 'B'; break; } }
        var isTot = isTotLine(l), isSub = isSubLine(l);
        if (isTot && up && up !== 'B') { a[li] = up; stats.byNb++; return; } // 段 Total／TOTAL 跟著上一行
        if (up && dn && up === dn && up !== 'B') { a[li] = up; stats.byNb++; return; }
        if (isSub && up && up !== 'B') { a[li] = up; stats.byNb++; return; }
        if (up && !dn && up !== 'B') { a[li] = up; stats.byNb++; return; }   // 讀法尾巴
        if (dn && !up && dn !== 'B') { a[li] = dn; stats.byNb++; return; }   // 讀法開頭
        a[li] = 'X'; stats.none++;
      });
      stats.lines += L.length;
      return a;
    });
    // 每段的讀法：只留該段的行（平行陣列一起過濾）
    var secs = {}, seenSig = {};
    POS.forEach(function (k) { secs[k] = { key: k, passes: [], ppPasses: [], totals: [], grand: [] }; });
    all.forEach(function (e, ei) {
      var a = assigned[ei], p = e.p, L = p && p.lines || [];
      POS.forEach(function (k) {
        var idx = []; L.forEach(function (l, li) { if (a[li] === k) idx.push(li); });
        if (!idx.length) return;
        var c = {}, f; for (f in p) c[f] = p[f];
        ['lines', 'lineArrows', 'lineMinus', 'ppRaw', 'ppLines'].forEach(function (f2) { if (Array.isArray(p[f2]) && p[f2].length === L.length) c[f2] = idx.map(function (li) { return p[f2][li]; }); });
        delete c.tailRaw; delete c.tailXY; // 尾段另讀的行沒有對應的段，不帶
        // 段標題那一行：把標題字拿掉（槳常把標題跟第一發黏在同一行）
        c.lines = c.lines.map(function (l) { return titleOf(l) ? String(l).replace(/^\W*[A-Za-z!|]+\s*/, '') : l; });
        c.p3pos = k;
        if (!c.lines.some(function (l) { return timeKey(l) || /\d/.test(l); })) return;
        (e.pp ? secs[k].ppPasses : secs[k].passes).push(c);
        var sig = k + '|' + p.img + '|' + p.kind + '|' + L.join('\n'); if (seenSig[sig]) return; seenSig[sig] = 1; // 槳的整張讀法常跟另一份一字不差，總計只算一票
        idx.forEach(function (li) {
          var l = L[li]; if (!isTotLine(l)) return; var v = totVal(l); if (!v) return;
          if (k === 'S' && (isUpperTOTAL(l) || v.dec > N_MATCH * 10)) { if (v.dec <= 3 * N_MATCH * 10 && v.inner <= 3 * N_MATCH) secs[k].grand.push(v); }
          else if (v.dec <= N_MATCH * 10 && v.inner <= N_MATCH) secs[k].totals.push(v);
        });
      });
    });
    return { secs: secs, stats: stats, tmap: tmap };
  }
  function vote(list) { // 最多票的 {dec,inner}；同票取前面的；回傳 { v, n, of }
    var c = {}, best = null; (list || []).forEach(function (v) { var k = v.dec + '-' + v.inner; c[k] = (c[k] || 0) + 1; if (!best || c[k] > c[best]) best = k; });
    if (!best) return null; var s = best.split('-');
    var second = 0; Object.keys(c).forEach(function (k) { if (k !== best && c[k] > second) second = c[k]; });
    var sure = c[best] >= 2 && c[best] >= 2 * second; // 至少兩份讀法讀到同一個數字，而且是第二名的 2 倍以上
    return { v: sure ? { dec: +s[0], inner: +s[1] } : null, n: c[best], of: (list || []).length, cand: best };
  }

  // ---- 建模＋燈號 ----
  function build(passes, ppPasses, opt) {
    opt = opt || {};
    var tid = opt.targetId || 'ap10'; // 50m 靶進 BMCore.TARGETS 之前用 ap10 解析（整數計分；10/9 環門檻相同）；內十由本模組 ring50 重驗
    var det = detect(passes, ppPasses), sp = split(passes, ppPasses), V = V3();
    var flags = [], secOut = [], shots = [], subs = [], posTotals = [];
    var nS = 0, nM = 0;
    POS.forEach(function (k, pi) {
      var s = sp.secs[k], m = null, ck = null, err = null;
      if (!s.passes.length && !s.ppPasses.length) { flags.push('noPos:' + k); }
      else {
        // 解析一律用 ap10（整環單的讀法；r50 不在解析器的槍種表，會把整數分數當讀不到）；解析完才換成真正的靶（r50）做核對
        try { m = V.build(s.passes, [], { targetId: 'ap10' }, s.ppPasses); m.targetId = tid; m.intSheet = true; clean(m, k, flags); ck = V.check(m); } catch (e) { err = String(e && e.message || e).slice(0, 80); flags.push('posErr:' + k); }
      }
      // 段 Total：引擎的 total 和本模組直接從 Total 行投票的值；兩者要一致才算讀到
      var tv = vote(s.totals);
      secOut.push({ key: k, name: POS_NAME[k], model: m, ck: ck, err: err, nPass: s.passes.length, nPP: s.ppPasses.length, totVote: tv });
      var rowsQ = [], rowsM = {};
      (m && m.shots || []).forEach(function (q, i) {
        var pn = q.pn != null ? q.pn : q.n, r = ck && ck.rows[i];
        if (q.sighter) rowsQ.push({ q: q, r: r, pn: pn });
        else { if (rowsM[pn]) (rowsM[pn].dup = 1); else rowsM[pn] = { q: q, r: r, pn: pn }; }
      });
      rowsQ.sort(function (a, b) { return a.pn - b.pn; });
      var extraM = Object.keys(rowsM).filter(function (pn) { return +pn < 1 || +pn > N_MATCH; });
      if (extraM.length) flags.push('extra:' + k + ':' + extraM.join('/'));
      rowsQ.forEach(function (o) { nS++; shots.push(mk(o, k, true, nS)); });
      for (var pn = 1; pn <= N_MATCH; pn++) {
        nM++;
        if (rowsM[pn]) shots.push(mk(rowsM[pn], k, false, nM));
        else shots.push({ n: nM, pn: pn, pos: POS_KEY[k], blk: 0, sighter: false, dec: null, inner: false, t: '', x: null, y: null, decInt: true, ocr: { reads: 0, missing: true, conflict: [] }, p3: { base: 'bad', baseWhy: ['miss'] } });
      }
      var ms = m && m.subs || [];
      subs.push(ms[0] || null, ms[1] || null);
      posTotals.push(tv && tv.v ? tv.v : null); // 只認本模組從 Total 行投票、夠把握的值
    });
    function mk(o, k, sig, n) {
      var q = o.q, c = {}, f; for (f in q) c[f] = q[f];
      c.n = n; c.pn = o.pn; c.pos = POS_KEY[k]; c.blk = sig ? POS.indexOf(k) : 0; c.sighter = sig; c.decInt = true;
      c.p3 = { base: o.r ? o.r.status : 'bad', baseWhy: o.r ? (o.r.why || []).slice() : ['noCk'], dup: !!(o.dup || q.p3dup) };
      return c;
    }
    var gv = vote(sp.secs.S.grand);
    var total = gv && gv.v ? gv.v : null;
    var model = { v: 2, p3: 1, p3v: VERSION, targetId: tid, intSheet: true, event: 'Standard Rifle 3x20', shots: shots, subs: subs, total: total, posTotals: posTotals, p3info: { det: det, split: sp.stats, flags: flags, secs: secOut.map(function (s) { return { key: s.key, nPass: s.nPass, nPP: s.nPP, err: s.err, tot: s.totVote, nShots: s.model ? s.model.shots.length : 0 }; }) } };
    lights(model, opt);
    model.gun = { id: tid, auto: true, sure: true, unverified: false, p3: 1 }; // 三姿單不問槍種（靶型由呼叫端給 targetId）
    model.athlete = ''; model.lane = '';
    Object.defineProperty(model, '_secs', { value: secOut, enumerable: false }); // 研發用（app 不用、不存檔）
    return model;
  }
  /* 段內整理（交給 check 之前）：引擎在段內偶爾多生列（例如把試射第 13 發又當成正式第 8 發、或同一發抄成兩個發序）。
   *   1. 同一個時間、或同一組 X/Y（兩者都有值）出現在兩列 → 只留順序最前面的那列（試射在前、發序小的在前），其他丟掉並記 dupT。
   *   2. 同一段同一發序有兩列都有值 → 留欄位最齊的那列，標 p3dup（之後不能綠）。
   *   3. 正式發序超出 1–20 → 丟掉（記 extra）。試射發序以最大的有值發序為準。
   *   4. 中間缺號補空列（ocr.missing，check 會給紅燈）。n 重新編成段內發序。 */
  function clean(m, k, flags) {
    var filled = function (q) { return (q.dec != null ? 1 : 0) + (q.x != null ? 1 : 0) + (q.y != null ? 1 : 0) + (q.t ? 1 : 0); };
    var pnOf = function (q) { return q.pn != null ? q.pn : q.n; };
    var list = (m.shots || []).filter(function (q) { return filled(q) > 0; }).slice();
    list.sort(function (a, b) { return (a.sighter ? 0 : 1) - (b.sighter ? 0 : 1) || pnOf(a) - pnOf(b) || a.n - b.n; });
    var seenT = {}, seenXY = {}, kept = [], nDupT = 0;
    list.forEach(function (q) {
      var tk = q.t ? String(q.t) : null, xk = q.x != null && q.y != null ? Math.abs(q.x).toFixed(2) + '/' + Math.abs(q.y).toFixed(2) : null; // 正負號常讀錯，比絕對值
      if ((tk && seenT[tk]) || (xk && seenXY[xk])) { nDupT++; return; }
      if (tk) seenT[tk] = 1; if (xk) seenXY[xk] = 1; kept.push(q);
    });
    if (nDupT) flags.push('dupT:' + k + ':' + nDupT);
    var by = { Q: {}, M: {} }, extra = [];
    kept.forEach(function (q) {
      var sec = q.sighter ? 'Q' : 'M', pn = pnOf(q);
      if (!q.sighter && (pn < 1 || pn > N_MATCH)) { extra.push(pn); return; }
      var o = by[sec][pn];
      if (!o) by[sec][pn] = q;
      else { var w = filled(q) > filled(o) ? q : o; w.p3dup = 1; by[sec][pn] = w; }
    });
    if (extra.length) flags.push('extra:' + k + ':' + extra.join('/'));
    var maxQ = 0; Object.keys(by.Q).forEach(function (pn) { if (+pn > maxQ) maxQ = +pn; });
    var empty = function (sig, pn) { return { n: pn, pn: pn, blk: 0, sighter: sig, dec: null, inner: false, t: '', x: null, y: null, ocr: { reads: 0, missing: true, conflict: [], ppDone: 1, pp: null }, decInt: true, decIntS: 1 }; };
    var out = [], pn;
    for (pn = 1; pn <= maxQ; pn++) { var a = by.Q[pn] || empty(true, pn); a.n = pn; a.pn = pn; out.push(a); }
    for (pn = 1; pn <= N_MATCH; pn++) { var b = by.M[pn] || empty(false, pn); b.n = pn; b.pn = pn; out.push(b); }
    m.shots = out;
  }
  function tsec(t) { var m = String(t || '').match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,2}))?$/); return m ? (+m[1]) * 60 + (+m[2]) + (m[3] ? +m[3] / 100 : 0) : null; }
  function lights(model, opt) {
    opt = opt || {};
    var flags = model.p3info.flags, splitOk = true; // 切段衝突的行已經丟掉（不進任何段），不用整張降黃
    if (flags.some(function (f) { return /^noPos|^posErr/.test(f); })) splitOk = false;
    var M = model.shots.filter(function (q) { return !q.sighter; });
    var sumOf = function (arr) { var d = 0, i = 0, ok = true; arr.forEach(function (q) { if (q.dec == null) ok = false; else { d += Math.round(q.dec); i += q.inner ? 1 : 0; } }); return ok ? { dec: d, inner: i } : null; };
    var eq = function (a, b) { return !!(a && b && a.dec === b.dec && a.inner === b.inner); };
    var layer = { sub: [], pos: [], grand: null };
    for (var g = 0; g < 6; g++) layer.sub.push(eq(sumOf(M.slice(g * 10, g * 10 + 10)), model.subs[g] && { dec: Math.round(model.subs[g].dec), inner: model.subs[g].inner }));
    for (var p = 0; p < 3; p++) layer.pos.push(eq(sumOf(M.slice(p * 20, p * 20 + 20)), model.posTotals[p]));
    layer.grand = eq(sumOf(M), model.total);
    // 三段 Total 加起來也要等於 TOTAL（印出來的數字彼此驗算）
    var pt = model.posTotals; layer.printed = !!(pt[0] && pt[1] && pt[2] && model.total && pt[0].dec + pt[1].dec + pt[2].dec === model.total.dec && pt[0].inner + pt[1].inner + pt[2].inner === model.total.inner);
    model.p3info.layer = layer;
    var posIx = { kneeling: 0, prone: 1, standing: 2 };
    // 段內時間嚴格遞增（跨整點 +60 分）
    var tBad = {};
    POS.forEach(function (k) {
      var list = model.shots.filter(function (q) { return q.pos === POS_KEY[k]; }), prev = null;
      list.forEach(function (q) { var s = tsec(q.t); if (s == null) { tBad[q.n + (q.sighter ? 'Q' : 'M')] = 1; return; } if (prev != null) { var d = s - prev; if (d < -1800) d += 3600; if (d <= 0) tBad[q.n + (q.sighter ? 'Q' : 'M')] = 1; } prev = s; });
    });
    model.shots.forEach(function (q) {
      var L = q.p3 = q.p3 || { base: 'bad', baseWhy: ['noP3'] }; L.why = (L.baseWhy || []).slice(); var why = L.why, st = L.base;
      if (q.ed) { L.status = q.okd ? 'ok' : 'near'; if (why.indexOf('p3:edited') < 0) why.push('p3:edited'); return; } // 使用者改過／確認過：交給畫面原本的流程（app 端再跟 check 結果取較差的）
      var add = function (c) { if (why.indexOf(c) < 0) why.push(c); if (st === 'ok') st = 'near'; };
      if (st === 'ok') {
        if (q.dec == null || q.x == null || q.y == null || !q.t) add('p3:incomplete');
        else {
          var c = ring50(q.x, q.y);
          if (c.ring !== Math.round(q.dec) || (c.ring === 10 && c.inner !== !!q.inner)) add('p3:ring50');
          else if (c.edge < MARGIN) add('p3:edge');
        }
        if (!splitOk) add('p3:split');
        if (L.dup) add('p3:dup');
        if (tBad[q.n + (q.sighter ? 'Q' : 'M')]) add('p3:time');
        if (q.sighter) { if (!opt.sighterGreen) add('p3:sighter'); }
        else {
          var gi = Math.floor((q.n - 1) / 10), pi2 = posIx[q.pos];
          if (!layer.sub[gi]) add('p3:sub');
          if (!layer.pos[pi2]) add('p3:posTotal');
          if (!layer.grand) add('p3:TOTAL');
          if (!layer.printed) add('p3:printed');
        }
      }
      L.status = st;
    });
    var cnt = { ok: 0, near: 0, bad: 0 }; model.shots.forEach(function (q) { cnt[q.p3.status] = (cnt[q.p3.status] || 0) + 1; });
    model.p3info.count = cnt;
    return model;
  }
  /* 給 app 的燈號：baseCk＝現行 WRSiusV3.check 對整張（複本）算出來的結構（小計 6 組、總分、列）。
   * 每一列最後的燈＝baseCk 的燈和本模組三姿燈（lights）取較差的（ok < near < bad）；why 合併。不改 model 的值。 */
  var RANK = { ok: 0, near: 1, bad: 2 };
  function check(model, baseCk, opt) {
    lights(model, opt);
    (baseCk && baseCk.rows || []).forEach(function (r) {
      var q = model.shots[r.i]; if (!q || !q.p3) return;
      var a = r.status || 'bad', b = q.p3.status || 'bad';
      r.status = RANK[a] >= RANK[b] ? a : b;
      r.why = (r.why || []).concat(q.p3.why.filter(function (w) { return /^p3:/.test(w); }));
      r.p3 = { pos: q.pos, pn: q.pn, st: q.p3.status };
    });
    if (baseCk) {
      baseCk.bad = baseCk.rows.filter(function (r) { return r.status === 'bad'; }).length;
      baseCk.near = baseCk.rows.filter(function (r) { return r.status === 'near'; }).length;
      baseCk.p3 = { layer: model.p3info.layer, posTotals: model.posTotals, flags: model.p3info.flags };
    }
    return baseCk;
  }
  // 50m 步槍靶在 BMCore.TARGETS 的 id（v4.1.0 core.js 是 r50）；找不到才用 ap10 解析（10／9 環門檻相同，內十由 ring50 重驗）
  var TID_CANDS = ['r50'];
  function targetId() { var C = root.BMCore || (isNode ? (function () { try { return require('./core.js'); } catch (e) { return null; } })() : null), T = C && C.TARGETS || {}; for (var i = 0; i < TID_CANDS.length; i++) if (T[TID_CANDS[i]]) return TID_CANDS[i]; return 'ap10'; }
  /* ---- WR3P 研發模組接口（v4.1.0 d5f25a8 src/threepos.js）----
   * run(files, opt)：用現行鷹眼＋槳讀照片（WRSiusV3.run，opt 照 app 給的），再交給 build 切三段、組 model。
   *   照片讀不出三姿標題時（detect 失敗）：一樣照三段組 model，但 flags 會有 noPos／split，燈號最多黃、缺的發紅。
   * lights(model, ck)：三姿燈號（check）跟 app 算好的 ck 取較差的；之後 app 還會再過 WR3P.lights（allowGreen 沒開＝全部最多黃）。
   * allowGreen：不設（預設關閉；White 2026-12-10 04:18 保守黃燈）。 */
  function run(files, opt) {
    opt = opt || {}; var V = V3();
    if (!V || !V.run) return Promise.reject(new Error('3p-noV3'));
    var o = {}, k; for (k in opt) o[k] = opt[k];
    o.targetId = 'ap10'; o.prior = []; // 讀照片用 ap10（整環單讀法，解析器認得）；三姿單每次整張重讀（不跟 10m 的舊讀法混）
    var t0 = Date.now();
    return Promise.resolve(V.run(files, o)).then(function (res) {
      var m = build(res && res.passes || [], res && res.ppPasses || [], { targetId: targetId() });
      m.p3info.ms = Date.now() - t0; m.timing = res && res.timing ? res.timing : null;
      return m;
    });
  }
  function lightsCk(model, ck) { return model && model.p3 ? check(model, ck, {}) : ck; }
  var IMPL = { id: 'wr-rd-sius3p', version: VERSION, run: run, lights: lightsCk }; // 不設 allowGreen
  function registerSelf() { var W = root.WR3P; if (W && W.register && !(W.get && W.get('sius'))) { W.register('sius', IMPL); return true; } return false; }
  if (!isNode && !registerSelf() && root.addEventListener) root.addEventListener('DOMContentLoaded', registerSelf);

  var api = { VERSION: VERSION, check: check, targetId: targetId, run: run, IMPL: IMPL, registerSelf: registerSelf, POS_KEY: POS_KEY, POS: POS, POS_NAME: POS_NAME, N_MATCH: N_MATCH, MARGIN: MARGIN, ring50: ring50, titleOf: titleOf, timeKey: timeKey, detect: detect, split: split, build: build, lights: lights };
  if (isNode) module.exports = api; else root.WRSius3P = api;
})(typeof window !== 'undefined' ? window : this);
