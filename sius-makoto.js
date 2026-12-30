/* WRbeta — boundary between the offline receipt reader and the existing editor.
 * The reader has no App globals or answer keys. It never synthesizes missing
 * fields. Numeric conversion is for the legacy editor, not evidence.
 * Only the existing lt, why, okd, unc and rep fields are persisted.
 */
(function (root) {
  'use strict';
  // v4.8.0 caches may still supply yellow. Nothing but explicit green can pass.
  var labels = { green: 'ok', yellow: 'bad', red: 'bad' };
  var lamps = { g: 'green', y: 'red', r: 'red' };
  var forms = { integer: 'i', decimal: 'd', unknown: 'u' };
  function num(v) {
    if (v == null || typeof v === 'boolean' || !/^-?\d+(?:\.\d+)?$/.test(String(v))) return null;
    return isFinite(Number(v)) ? Number(v) : null;
  }
  function key(q) { return (q.sighter ? 'Q' : 'M') + q.n; }
  function fail(k) { var e = new Error(k); e.code = k; throw e; }
  function uniq(a) { return a.filter(function (x,i) { return a.indexOf(x) === i; }); }
  function valid(q) {
    return !!q && Number.isInteger(q.n) && q.n > 0 && num(q.dec) != null && q.dec >= 0 && q.dec <= 10.9 &&
           (!q.decInt || Number.isInteger(q.dec)) && Number.isInteger(q.dec*10) &&
           [q.x,q.y].every(function (v) { return num(v)!=null && Math.abs(v*100-Math.round(v*100))<1e-6; }) &&
           num(q.x) != null && num(q.y) != null && typeof q.inner === 'boolean';
  }
  function row(r, region, integer) {
    if (!r || !/^(M|Q)$/.test(r.section) || !Number.isInteger(r.seq) || r.seq <= 0 ||
        !Object.prototype.hasOwnProperty.call(labels,r.status) || !Array.isArray(r.reasons)) fail('schema');
    // Only an anchored observation with its original, complete payload can
    // carry an automatic green across the worker/editor boundary.
    var witnessed = r.anchor === true && r.raw && r.sources &&
      ['section','seq','score','inner','x','y'].every(function (k) {
        return r.sources[k] === 'raw' && r.raw[k] != null && r.raw[k] === r[k];
      });
    var reasons = r.reasons.slice();
    if (!witnessed && r.status === 'green') reasons.push('missingEvidence');
    return {
      sighter: r.section === 'Q', n: r.seq, pn: r.seq, dec: num(r.score), decInt: integer,
      inner: typeof r.inner === 'boolean' ? r.inner : null,
      t: typeof r.time === 'string' ? r.time : '', x: num(r.x), y: num(r.y),
      mk: { light:r.status === 'green' && !reasons.length ? 'green' : 'red', reasons:reasons, clocks:(r.clocks || []).slice(),
        raw:r.raw, origin:r.provenance, source:r.source, region:region || null }
    };
  }
  // Only an explicit event determines the editor target. Number format is
  // merely a suggestion for the chooser, never a replacement for a missing field.
  function readHeading(h) {
    h = h || {};
    function field(s) { return typeof s === 'string' ? s.trim() : ''; }
    var event = field(h.event);
    var e = /^Air\s+(Rifle|Pistol)(?:\s+([1-9]\d{0,2}))?(?:\s|$)/i.exec(event);
    var id = e && (/rifle/i.test(e[1]) ? 'ar10' : 'ap10');
    if (h.targetId && h.targetId !== id) { id = null; e = null; }
    return { athlete:field(h.athlete), date:field(h.date), lane:field(h.lane),
      event:e ? event : '', id:id, count:e && e[2] ? +e[2] : null };
  }
  // Never fill broken digits from the row sum. A clipped or unlabelled
  // auxiliary read is not independent evidence of a printed total.
  function totalCandidates(v) {
    var line = typeof v === 'string' ? {text:v} : v || {};
    // The new native path exposes only the printed numeric observations.
    // Repeated photos, made-up separators and computed sums are not votes.
    if (Array.isArray(line.native)) {
      if (!Number.isInteger(line.photo) || !Number.isInteger(line.row)) return [];
      return line.native.filter(function (v) {
        return v && typeof v.score==='string' && /^\d{1,4}(?:\.\d)?$/.test(v.score) &&
          typeof v.inner==='string' && /^\d{1,3}$/.test(v.inner);
      }).map(function(v) {
        return { kind:'total', score:v.score, inner:+v.inner, weak:v.exact!==true,
          photo:line.photo, row:line.row };
      });
    }
    var sources = Array.isArray(line.reads) ? line.reads : [line.text];
    var votes = Object.create(null);
    function accept(score, inner, exact) {
      var k = score.replace(',', '.') + '-' + inner;
      var t = votes[k] || (votes[k] = { score:score.replace(',', '.'), inner:+inner, exact:false, n:0 });
      t.exact = t.exact || exact; t.n++;
    }
    sources.forEach(function (s) {
      var match = /^\s*total\s*[:~]*\s*(\d{1,4}(?:[.,]\d)?)(\s*[-–−]\s*|\s+)(\d{1,3})\s*([*+#%=«»:~]?)\s*$/i.exec(String(s || ''));
      if (match) accept(match[1],match[3],/[-–−]/.test(match[2]) && match[4] === '*');
    });
    if (line.suffix && sources.some(function (s) { return /^\s*total(?![a-z])/i.test(s); })) {
      var suf = /^(\d{1,4}(?:\.\d)?)-(\d{1,3})\*$/.exec(line.suffix);
      if (suf) accept(suf[1],suf[2],true);
    }
    return Object.keys(votes).filter(function (k) {
      return votes[k].exact || votes[k].n >= 2;
    }).map(function (k) {
      var item = votes[k];
      return { kind:'total', score:item.score, inner:item.inner, weak:!item.exact,
        photo:line.photo, row:line.row };
    });
  }
  function footerEvidence(lines, record, warnings) {
    var candidates = lines.map(totalCandidates), conflict = false;
    function same(a,b) { return +a.score === +b.score && a.inner === b.inner; }
    candidates.forEach(function (items, i) {
      if (!items.length) return;
      if (items.length === 1) { record(items[0]); return; }
      // One damaged separator may yield several readings. Accept only an
      // unambiguous intersection with a second physical line on that photo.
      // A contradictory literal reading cannot be outvoted by weak ones.
      var pair = items.filter(function (a) {
        return Number.isInteger(a.photo) && Number.isInteger(a.row) &&
          candidates.some(function (others,j) {
            return i !== j && others.some(function (b) {
              return b.photo === a.photo && Math.abs(b.row-a.row) === 1 && same(a,b);
            });
          });
      });
      if (pair.length === 1 && !items.some(function (b) { return !b.weak && !same(pair[0],b); })) {
        record(pair[0]);
      } else {
        warnings.push('checkTotals');
        if (items.some(function (b) { return !b.weak; })) conflict = true;
      }
    });
    return !conflict;
  }
  function agrees(rows, v) {
    if (!v || !rows.length || rows.some(function(q) { return num(q.dec) == null || typeof q.inner !== 'boolean'; })) return false;
    return rows.reduce(function(s,q) { return s + Math.round(q.dec*10); },0) === Math.round(v.dec*10) &&
      rows.reduce(function(s,q) { return s + Number(q.inner); },0) === v.inner;
  }
  function printed(m, readings, extra) {
    var match = m.shots.filter(function(q) { return !q.sighter; });
    var seen = Object.create(null), headers = m.mk.warnings;
    var totals = [], anchored = [];
    function record(v) {
      if (!v) return;
      var score = num(v.score), inner = num(v.inner);
      if (score == null || score < 0 || !Number.isInteger(score*10) ||
          !Number.isInteger(inner) || inner < 0 || inner > 999) return;
      var item = { dec:score, inner:inner };
      if (v.kind === 'total') {
        item.weak = !!v.weak; item.photo = v.photo; item.row = v.row;
        totals.push(item); return;
      }
      if (v.kind !== 'subtotal' || !Number.isInteger(v.last) || v.last <= 0 ||
          v.last % 10 || inner > 10 || score > 109) return;
      var k = v.last / 10 - 1;
      if (!match[v.last-1] || !match.slice(v.last-10,v.last).every(function(q,j) {
        return q.n === v.last-9+j;
      })) return;
      var cur = seen[k];
      if (cur === null) return;
      if (cur && (cur.dec !== score || cur.inner !== inner)) {
        seen[k] = null; headers.push('checkTotals'); return;
      }
      seen[k] = item;
    }
    (readings || []).forEach(record);
    var unambiguous = footerEvidence(extra || [], record, headers);
    Object.keys(seen).forEach(function(k) {
      if (!seen[k]) return;
      while (m.subs.length <= +k) m.subs.push(null);
      m.subs[+k] = seen[k];
      if (agrees(match.slice(+k*10,+k*10+10),seen[k])) anchored.push((+k+1)*10);
    });
    var unique = [];
    totals.forEach(function (v) {
      var a = unique.find(function (x) { return x.dec === v.dec && x.inner === v.inner; });
      if (!a) { a = {dec:v.dec,inner:v.inner,dual:false,exact:false}; unique.push(a); }
      if (!v.weak) a.exact = true;
      // Two photos of a single physical line are not separate printed totals.
      if (Number.isInteger(v.row) && totals.some(function (x) {
        return x.photo === v.photo && Math.abs(x.row-v.row) === 1 && x.dec === v.dec && x.inner === v.inner;
      })) a.dual = true;
    });
    if (unambiguous && unique.length === 1 && (unique[0].exact || unique[0].dual)) {
      m.total = {dec:unique[0].dec,inner:unique[0].inner};
    } else if (unique.length) headers.push('checkTotals');
    m.mk.warnings = uniq(headers);
    return anchored;
  }
  // Document notices (e.g. one unassigned observation in a photo overlap)
  // are distinct from a missing match row. Sighters never count toward N.
  function checkLength(m, r, anchored) {
    var match = m.shots.filter(function(q) { return !q.sighter; }), n = match.length;
    var counts = uniq((r.printed_headers || []).filter(function(h) {
      return h && h.state === 'observed' && Number.isInteger(h.count) && h.count > 0 &&
        (!h.form || h.form === r.form);
    }).map(function(h) { return h.count; }));
    if (m.count) counts = uniq(counts.concat(m.count));
    var expect = counts.length === 1 ? counts[0] : null;
    var keys = uniq(match.map(function(q) { return q.n; }));
    var contiguous = match.every(function(q,i) { return q.n === i+1 && (q.pn == null || q.pn === q.n); });
    var totalOK = agrees(match,m.total);
    var groupsOK = n > 0 && n % 10 === 0 && anchored.length === n/10 && anchored.indexOf(n) >= 0;
    // A photographed practice slip may legitimately end before the event length.
    // Do not create absent numbers or fabricate a printed subtotal.
    var shortPractice = totalOK && groupsOK && expect > n;
    if (!n && !anchored.length && !(m.total && m.total.dec > 0)) {
      // A complete sighting/practice slip is not 60 missing match shots.
      if (m.shots.length && m.shots.every(function (q) { return q.sighter; })) {
        m.practice = true;
        m.mk.warnings = m.mk.warnings.filter(function(c) { return c !== 'verifyLength'; });
      }
      return;
    }
    if (n && contiguous && counts.length <= 1 && (expect === n || shortPractice ||
        (!expect && (totalOK || (!m.total && groupsOK && m.mk.warnings.indexOf('checkTotals') < 0))))) {
      m.mk.warnings = m.mk.warnings.filter(function(c) { return c !== 'verifyLength'; });
      return;
    }
    var inRange = expect ? keys.filter(function(k) { return k >= 1 && k <= expect; }).length : n;
    if (expect && inRange < expect && !shortPractice) {
      m.shotShort = { expect:expect, got:inRange, short:expect-inRange, src:'header' };
    } else {
      m.shotShort = { unknown:true, got:n, src:'none' };
    }
  }
  function fromResult(r, targetId, header) {
    if (!r || !r.inference_complete || r.version !== 'WRBETA-MAKOTO1-1229' || !Array.isArray(r.rows) ||
        !Object.prototype.hasOwnProperty.call(forms,r.form) || r.output_rows !== r.rows.length) fail('schema');
    if (!r.rows.length) fail('unreadable');
    var integer = r.form === 'integer';
    var guess = integer ? 'ap10' : r.form === 'decimal' ? 'ar10' : null;
    // A decimal score alone does not establish the event. Keep the original
    // picker and label the candidate as a suggestion only.
    var h = readHeading(header), tid = targetId || h.id || guess || 'ar10';
    if (tid !== 'ap10' && tid !== 'ar10') fail('unsupported');
    var m = { v:2, lv:1, targetId:tid, intSheet:integer, event:h.event, athlete:h.athlete, lane:h.lane, name:'', date:h.date, count:h.count,
      gun: { id:h.id, header:h.id, guess:h.id || guess, auto:!!h.id && !targetId, sure:!!h.id, unverified:tid==='ap10' },
      shots:r.rows.map(function (v,i) { return row(v,(r.regions || [])[i],integer); }),
      subs:[], total:null, mk:{ form:r.form, warnings:(r.warnings || []).slice(), retake:(r.retake || []).slice() } };
    if (header && (header.warnings || []).some(function (w) { return w === 'unavailable' || w === 'timeout'; })) m.mk.warnings.push('headerUnavailable');
    var anchors = printed(m,r.printed_controls,header && header.totals);
    checkLength(m,r,anchors);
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
      q.mk = { light:lamps[q.lt0] || 'red', reasons:[], clocks:[] };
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
      var state = a && labels[a.light] || 'bad';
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
      else if (q.ed || q.okd) state = q.okd ? 'ok' : 'bad';
      else if (q.decCalc || q.decSub || q.rowsBack || q.ocr && q.ocr.rowsBack) state = 'bad';
      if (state === 'ok' && (counts[key(q)] !== 1 || (q.pn != null && q.pn !== q.n))) {
        state = 'bad'; reasons.push('lt:YdupN');
      }
      if (state === 'ok' && !q.okd && (!a || q.mk.reasons.length || m.mk.form === 'unknown')) state = 'bad';
      r.tMark = !q.t ? ['miss:t'] : (r.tWarn || a && a.clocks.length && !q.ed) ? ['tWarn'] : null;
      r.status = state; r.lt = 'lt:mk1'; r.why = uniq(reasons); r.orange = false;
      r.triConf = null; r.engLt = null; r.missing = !valid(q);
    });
  }
  function why(r,q,T) {
    if (r.status === 'ok') return T(q.okd ? 'sius.mk_manual' : 'sius.mk_read');
    if (r.missing || !valid(q)) return T('sius.mk_missing');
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
