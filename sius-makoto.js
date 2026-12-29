/* WRbeta — boundary between the offline receipt reader and the existing editor.
 * The reader has no App globals or answer keys. It never synthesizes missing
 * fields. Numeric conversion is for the legacy editor, not evidence.
 * Only the existing lt, why, okd, unc and rep fields are persisted.
 */
(function (root) {
  'use strict';
  var labels = { green: 'ok', yellow: 'near', red: 'bad' };
  var lamps = { g: 'green', y: 'yellow', r: 'red' };
  var forms = { integer: 'i', decimal: 'd', unknown: 'u' };
  function num(v) {
    if (v == null || typeof v === 'boolean' || !/^-?\d+(?:\.\d+)?$/.test(String(v))) return null;
    return isFinite(Number(v)) ? Number(v) : null;
  }
  function key(q) { return (q.sighter ? 'Q' : 'M') + q.n; }
  function fail(k) { var e = new Error(k); e.code = k; throw e; }
  function uniq(a) { return a.filter(function (x,i) { return a.indexOf(x) === i; }); }
  function valid(q) {
    return Number.isInteger(q.n) && q.n > 0 && num(q.dec) != null && q.dec >= 0 && q.dec <= 10.9 &&
           (!q.decInt || Number.isInteger(q.dec)) && Number.isInteger(q.dec*10) &&
           [q.x,q.y].every(function (v) { return num(v)!=null && Math.abs(v*100-Math.round(v*100))<1e-6; }) &&
           num(q.x) != null && num(q.y) != null && typeof q.inner === 'boolean';
  }
  function row(r, region, integer) {
    if (!r || !/^(M|Q)$/.test(r.section) || !Number.isInteger(r.seq) || r.seq <= 0 ||
        !Object.prototype.hasOwnProperty.call(labels,r.status) || !Array.isArray(r.reasons)) fail('schema');
    return {
      sighter: r.section === 'Q', n: r.seq, pn: r.seq, dec: num(r.score), decInt: integer,
      inner: typeof r.inner === 'boolean' ? r.inner : null,
      t: typeof r.time === 'string' ? r.time : '', x: num(r.x), y: num(r.y),
      mk: { light:r.status, reasons:r.reasons.slice(), clocks:(r.clocks || []).slice(),
        raw:r.raw, origin:r.provenance, source:r.source, region:region || null }
    };
  }
  function printed(m, readings) {
    var match = m.shots.filter(function (q) { return !q.sighter; }), seen = Object.create(null);
    (readings || []).forEach(function (v) {
      var score = num(v.score), inner = num(v.inner), k;
      if (score == null || score < 0 || !Number.isInteger(inner) || inner < 0) return;
      if (v.kind === 'total') k = 'total';
      else if (v.kind === 'subtotal' && v.last && v.last % 10 === 0 &&
               match[v.last - 1] && match[v.last - 1].n === v.last &&
               match.slice(v.last - 10, v.last).every(function (q, j) { return q.n === v.last - 9 + j; }))
        k = String(v.last / 10 - 1);
      else return; // An unanchored subtotal cannot be assigned to a card.
      var cur = seen[k];
      if (cur === null) return;
      if (cur && (cur.dec !== score || cur.inner !== inner)) {
        seen[k] = null; m.mk.warnings.push('checkTotals'); return;
      }
      seen[k] = { dec:score, inner:inner };
    });
    Object.keys(seen).forEach(function (k) {
      if (!seen[k]) return;
      if (k === 'total') m.total = seen[k];
      else { while (m.subs.length <= +k) m.subs.push(null); m.subs[+k] = seen[k]; }
    });
    var codes = m.mk.warnings = uniq(m.mk.warnings);
    if (match.length && codes.some(function (c) {
      return ['verifyLength','headerConflict','unassigned','retake','unpairedControls'].indexOf(c) >= 0;
    })) m.shotShort = { unknown:true, got:match.length, src:'none' };
  }
  function fromResult(r, targetId) {
    if (!r || !r.inference_complete || r.version !== 'WRBETA-MAKOTO1-1229' || !Array.isArray(r.rows) ||
        !Object.prototype.hasOwnProperty.call(forms,r.form) || r.output_rows !== r.rows.length) fail('schema');
    if (!r.rows.length) fail('unreadable');
    var integer = r.form === 'integer';
    var guess = integer ? 'ap10' : r.form === 'decimal' ? 'ar10' : null;
    // A decimal score alone does not establish the event. Keep the original
    // picker and label the candidate as a suggestion only.
    var tid = targetId || guess || 'ar10';
    if (tid !== 'ap10' && tid !== 'ar10') fail('unsupported');
    var m = { v:2, lv:1, targetId:tid, intSheet:integer, event:'', name:'', date:'',
      gun: { id:null, guess:guess, auto:false, sure:false, unverified:tid==='ap10' },
      shots:r.rows.map(function (v,i) { return row(v,(r.regions || [])[i],integer); }),
      subs:[], total:null, mk:{ form:r.form, warnings:(r.warnings || []).slice(), retake:(r.retake || []).slice() } };
    printed(m,r.printed_controls);
    return m;
  }
  // The same key can occur after more photos are added. A manual decision
  // belongs to the exact row the person saw. Do not confirm a different one.
  function preserve(old, updated) {
    if (!old || !old.mk || !updated.mk) return updated;
    var latest = Object.create(null);
    updated.shots.forEach(function (q) { latest[key(q)] = q; });
    old.shots.forEach(function (q) {
      if (!(q.okd || q.ed || q.man)) return;
      var v = latest[key(q)];
      if (!v || old.mk.form !== updated.mk.form) fail('editing');
      if (q.okd) {
        ['dec','inner','x','y','t','ed','okd','unc','man','mk'].forEach(function (f) { v[f] = q[f]; });
      }
    });
    return updated;
  }
  function restore(m,rec) {
    // 雙子 PR #54 第 5 則：空模型或 shots 非陣列時不丟例外，回傳 null 讓呼叫端停止處理。
    if (!m || typeof m !== 'object' || !Array.isArray(m.shots)) return null;
    if (m.shots.some(function (q) { return !q || typeof q !== 'object'; })) return null;
    var rep = rec && rec.sius && rec.sius.rep;
    var record = !!(rep && rep.eng === 'Makoto.1');
    var tag = m.shots.map(function (q) { return String(q.why0 || '').split('|')[0]; })
        .find(function (v) { return /^mk1:[uid]$/.test(v); });
    if (!record && !tag) return m;
    var form = tag === 'mk1:i' ? 'integer' : tag === 'mk1:d' ? 'decimal' : 'unknown';
    m.intSheet = form === 'integer';
    m.mk = { form:form, warnings:[], retake:[], reopened:true };
    m.shots.forEach(function (q) {
      var codes = String(q.why0 || '').split('|');
      q.decInt = m.intSheet;
      q.mk = { light:lamps[q.lt0] || 'yellow', reasons:[], clocks:[] };
      codes.forEach(function (v) {
        if (v.indexOf('mk:') === 0) q.mk.reasons.push(v.slice(3));
        if (v.indexOf('mkt:') === 0) q.mk.clocks.push(v.slice(4));
        if (v.indexOf('mkd:') === 0) m.mk.warnings.push(v.slice(4));
        if (/^mkr:[1-9]\d{0,2}$/.test(v)) m.mk.retake.push(+v.slice(4));
        if (v === 'mk:zX' && q.x === 0) q.x = -0;
        if (v === 'mk:zY' && q.y === 0) q.y = -0;
        if (v === 'mk:missingStar' && !q.okd) q.inner = null;
      });
      q.mk.reasons = q.mk.reasons.filter(function (v) { return !/^(zX|zY|missingStar)$/.test(v); });
    });
    m.mk.warnings = uniq(m.mk.warnings);
    return m;
  }
  function apply(m,ck) {
    var counts = Object.create(null);
    m.shots.forEach(function (q) { counts[key(q)] = (counts[key(q)] || 0) + 1; });
    ck.rows.forEach(function (r) {
      var q = m.shots[r.i], a = q && q.mk;
      var state = a && labels[a.light] || 'near';
      var reasons = ['mk1:'+(forms[m.mk.form] || 'u')];
      if (!q) fail('schema');
      if (a) {
        a.reasons.forEach(function (v) { reasons.push('mk:'+v); });
        a.clocks.forEach(function (v) { reasons.push('mkt:'+v); });
      }
      if (r.i === 0) {
        m.mk.warnings.forEach(function (v) { reasons.push('mkd:'+v); });
        m.mk.retake.forEach(function (v) { reasons.push('mkr:'+v); });
      }
      if (Object.is(q.x,-0)) reasons.push('mk:zX');
      if (Object.is(q.y,-0)) reasons.push('mk:zY');
      if (q.inner == null) reasons.push('mk:missingStar');
      if (!valid(q) || (q.unc && !q.okd)) state = 'bad';
      else if (q.ed || q.okd) state = q.okd ? 'ok' : 'near';
      else if (q.decCalc || q.decSub || q.rowsBack || q.ocr && q.ocr.rowsBack) state = 'bad';
      if (state === 'ok' && (counts[key(q)] !== 1 || (q.pn != null && q.pn !== q.n))) {
        state = 'near'; reasons.push('lt:YdupN');
      }
      if (state === 'ok' && !q.okd && (!a || q.mk.reasons.length || m.mk.form === 'unknown')) state = 'near';
      r.tMark = !q.t ? ['miss:t'] : (r.tWarn || a && a.clocks.length && !q.ed) ? ['tWarn'] : null;
      r.status = state; r.lt = 'lt:mk1'; r.why = uniq(reasons); r.orange = false;
      r.triConf = null; r.engLt = null; r.missing = !valid(q);
    });
  }
  function why(r,q,T) {
    if (r.status === 'ok') return T(q.okd ? 'sius.mk_manual' : 'sius.mk_read');
    if (r.status === 'bad') return T('sius.mk_missing');
    if (q.ed) return T('sius.mk_edited');
    var s = (r.why || []).join('|');
    if (/YdupN|Sequence|duplicate|order|ambiguousKey/i.test(s)) return T('sius.mk_duplicate');
    if (/sign|prefix|minus/i.test(s)) return T('sius.mk_sign');
    if (/Yfit|GroupConflict|TotalConflict/i.test(s)) return T('sius.mk_conflict');
    if (/crossPhoto/i.test(s)) return T('sius.mk_photo');
    return T('sius.mk_review');
  }
  root.WRSiusMakoto = Object.freeze({valid:valid,fromResult:fromResult,preserve:preserve,restore:restore,apply:apply,why:why});
})(window);
