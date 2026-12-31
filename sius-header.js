/* WRbeta · local SIUS header reading for v4.8.2.
 * Input is dewarped grayscale from the same document, not a roster or a log.
 * No account data, filenames, per-row values or defaults are consulted. */
(function (root) {
  'use strict';
  const fields = ['athlete', 'event', 'date', 'lane'];
  function empty() {
    return {athlete:'', event:'', date:'', lane:'', targetId:'', warnings:[], totals:[]};
  }

  function readDate(s) {
    const m = /^(\d{1,2})[.,](\d{1,2})[.,](20\d\d)\s+(\d{1,2}):\s*(\d\d)(?::(\d\d))?$/.exec(s);
    if (!m || +m[4] > 23 || +m[5] > 59 || +m[6] > 59) return '';
    const stamp = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    if (stamp.getUTCDate() !== +m[1] || stamp.getUTCMonth() !== +m[2] - 1) return '';
    const two = n => n.padStart(2, '0');
    return two(m[1]) + '.' + two(m[2]) + '.' + m[3] + ' ' + two(m[4]) + ':' + m[5] +
      (m[6] ? ':' + m[6] : '');
  }

  function field(line) {
    // Trim OCR of a thin isolated paper edge. Never replace a printed digit.
    const s = String(line || '').trim().replace(/\s+/g, ' ').replace(/^[|]+\s*/, '');
    if (!s || s.length > 100) return;
    let m = /^Target\s*:?\s*(\d{1,3})\s*\/\s*(\d{1,2})$/i.exec(s);
    if (m) return ['lane', 'Target ' + m[1] + '/' + m[2]];
    const date = readDate(s);
    if (date) return ['date', date];
    // Only the two printed air events map to a 10 m ID. Do not infer 60
    // from event type, or the discipline from the score format.
    m = /^(?:10\s*m\s+)?A[i1l]r\s*(R[i1l]f[l1i]e|P[i1l]st[o0][l1i])(?:\s*([1-9]\d{0,2}))?$/i.exec(s);
    if (m) return ['event', (/^r/i.test(m[1]) ? 'Air Rifle' : 'Air Pistol') + (m[2] ? ' ' + m[2] : '')];
    // Same convention as sius-x-parse: keep the whole printed Latin name
    // field after bib, including a possible team suffix. No roster lookups.
    m = /^(?:\d{1,2}\s*[-~]\s*\d{1,5}|\d{1,2}\s+\d{3,5})\s*\(\s*\d{1,3}\s*\)\s*([A-Za-z][A-Za-z .,'-]{1,59})$/.exec(s);
    if (m && /[A-Za-z]{2}/.test(m[1])) return ['athlete', m[1].trim()];
  }

  function merge(entries, h) {
    for (const key of fields) {
      const found = new Set(entries.filter(e => e[0] === key).map(e => e[1]));
      if (!found.size) continue;
      if (key === 'event') {
        for (const v of found) if (/ \d+$/.test(v)) found.delete(v.replace(/ \d+$/, ''));
      }
      if (key === 'date') {
        for (const v of found) if (v.length === 19) found.delete(v.slice(0,16));
      }
      if (found.size === 1) h[key] = found.values().next().value;
      else if (key !== 'date') h.warnings.push('conflict:' + key);
    }
    if (h.event) h.targetId = h.event.startsWith('Air Rifle') ? 'ar10' : 'ap10';
    return h;
  }

  function parse(lines) {
    return merge(lines.map(field).filter(Boolean), empty());
  }

/*
 * SIUS 固定字寬的本機灰階字形比對，含熱感紙淡印與斷墨。
 * read(strip, 384, 32, null, 'event' | 'name', {fine: optional768x64}).
 * Input is one straightened row. Missing claims return empty text;
 * quality is a ranking heuristic, not a calibrated probability.
 * R2 hardened: compare clipped prefixes, case, stems and counters.
 * Origin: hand-drawn regular and heavy sans strokes plus a 5x7 alphabet.
 * No user dictionary, name list, OCR runtime, network, or persistent state.
 * Each glyph fingerprint is 3 geometry values plus 8x12 ink coverages (2 bits).
 */
  var abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789J";
  var src = [
  "GntAYACwAfQCqAKYB10LXgv+HVdYAmgCpAGGnsv6TlbdAK0ArQCuq86rzQCtAK0Arlbb+kGntC+ApaGAKkAbQANAA0ADQAJAGYAopaAvgGnsqpDluNAd0ArQBtAG0AbQBtAK0B3luL6QGnrv/6lVZAAkACgAKqkqqSgAJAAkAClVb/+Gnrv/6lVZAAkACgAKqkuqSgAJAAkACQAJAAGntC+ApaGAKkAbQANBU0f7QB5AHYAopbQvkGnokAagCqAGoAagCqqquq6gCqAGoAagCpAGGnIaqlv+m/6b/pv+m/6b/pv+m/6b/pv+mqlGnmAAYACgAKAAoACgAKAAoACpAKoAp5bRrkGnrkAaQHZB4keCngK9AutCgoKB0kCiQCpAGGnokACgAKAAoACgAKAAoACgAKAAoAClVb/+GnukAbgCvQe+C7tetqm19bShtFG0AbQBpAGGnokAa0CrgKrQqqCpeKkdqQqpB+kC6QHpAGGntG+R5baAKoArQB9AH0AfQB6AKoAp5bRvkGnsv6TlbdAK0ArQCuVt/+TQANAA0ADQAJAAGotG+R5baAKkAbQB9AH0AfQR6CqdH0uvQaWGnsv6TlbdAK0ArQCuq96tDR0NB00CjQHZAGGnoG6R5baAKoAB0AC5ABuQAHpAKoAp5bRukGntqqpWlQKAAoACgAKAAoACgAKAAoACgAFAGnokAagCqAKoAqgCqAKoAqgCqAKoAopbRrkGntkAagCnANNB0oKBwkHXQKoAegB9ACwAFAGntkAaQBqAKYopiyXfdO+0+vC14LXgsOBgkGntkAawCigoHXQKoAPQB9AKoB10KCygCpAGGntkAagCigcHTQKoAfQAoACgAKAAoACgAFAGntqqpVbgAsAHQAoAHQA0AKAB0AKAB1Vb/+PnlGqR+vWQeAVob/n5atAqgCqAKtG5u/hqVGnokACgAKAApVC+uKAeoAqgCqAKoAq5bKukPnoCqQuuXQeoAagAKAAoACgAKAGdB4uuQqkGnoAAYACgAKBqpuvrQKoAqgCqAKoAp5bhrqPnoCqQuuHQdoAqlWr/+qqmgAKAGdB4uuQqkGnlAa4HlQtAa5mvqQsACwALAAsACwALAAYAPvoGup5bqAKoAqgCqAKtB4uvgVaEAp5bRvkGnokACgAKAApVC+uKQeoAqgBqAGoAagCpAGGnIaqlapQAAVlRv+W/6b/pv+m/6b/pv+mqlGvYABoAFQAEAB4AHgAeAB4AHgAeAC4VuaqQGnlkACgAKAAoAWgLqC0ptC/0LWgoHigHZAKGnIaqlv+m/6b/pv+m/6b/pv+m/6b/pv+mqlPnuqWi//aaakoaShpKGkoaShpKGkoaShpFGPnomqC/+LhtoAqgCqAGoAagBqAGoAagCpAGPnoCqAv+HltoAqgCpAGkAagCqAKdB0uuAqgPvoqqS6raAKoAqgCqAKoAq5bLukoACgAJAAPvoGup5bqAKoAqgCqAKoAp5bhv6AAoACgAGPnjkaqr/r5QuACgAKAAoACgAKAAoACgAJAAPnoCqQuuXQedAZ0AC5QC/hRbqAKdBouvQqkInoCQAKAFpUv/0aVAoACgAKAAoACgAHlQGuPnokAagCqAGoAagBqAGoAagCqAKdC4uvgqlPntkAagCmAJdB0oKBgkHXQKoAeQB9ACgAFAPntkAaQBqAKoopiyXfde+0+vC18LXgsOBgUPnokAagCngtHXQKoAfQB9ALoB10aC2kCpAGPvtkAagCnQNKBgdJApwB6AC0AKAAkAaAGkAPnoqqq//gBtAHgAoAHQB4AKAB0AeAC+qmqqGnoBpAuuHQdoAqgCqAKoAqgCqAKdB0uuAqgGnYAGoG/m5uZB4AHgAeAB4AHgAeAB4AHgAZGnrG+B5aKAdUA0AHQAoAKACgAtALQB5Vb/+GnoG+R5baAKAAoAHgL4Aq0ACgAKkAp5bRvkGntACQAdAH0AqQHZB0kKCR1ab/+AGgAJAAkGnob/51VXAAoACmkL64UB4ACgAKkAp5rRukGnoCqAuqXQaoAChQKvkuW2gCqAKdBouqQqgGnoqqpVXgAdACgAOAB0AKAB0AKAB4ALQAoAGnoGqR5baAKoAq0Hi64eq2gCqAKoAp5bRvkGnoCqBuqaQeoAqgCnluG+oBSkAKpB1uuAqgGnQAKkBvgG+Ab4BvgG+Ab4BvgG+Bv1b5GpA",
  "FowAoADwAfQC+AOsB10Lrgv+HltdB2wCpAGFotv+T6veAe4AvgHvq9+r3gHuAL4B/6vr/kFowC+AuuHgesArgAOAA4ADgALAKeB4uuAvgFotv6D6+OAu4A/gC+AL4AvgC+AP4C76+L+gFotv/76quAA4ADgAPqo+qjgAOAA4AD6qr/+Fotv/76quAA4ADgAPqo//jgAOAA4ADgAKAAFowC+AuuHgesArgAOBV4f/gW7ALeB4uvQvkForoArwD/AP8A/wD/qv///0H/AP8A/wD6AKFoLaqW//r/+v/6//r/+v/6//r/+v/6//mqpFooAAoAHgAeAB4AHgAeAB4AHqAeuB5/vRvkFotoArgLuC44eDngP+A/tD14OC04D3gHqAKForoADwAPAA8ADwAPAA8ADwAPAA8AD6qr/+FowoAr0D/gv/D/9f///6+vn2+FL4AvgC5AGForoAr0D/wP/g//T/uP9t/x//C/8H/wL6AKFowG+R+vbQesA/gC+AL4AvgC7APtB5+vRvkFotv+T6veAe4AvgD/Vu//j1UOAA4ADgAKAAFpwG+R+vbQesAvgC+AL4Avhm7H+eb0v/gaaFotv+T6veAe4AvgH/q+/+Th4OC04D3gHqAKForG6R+vbQetAV4AC+QBvgAbqAPtB5+vRukFowv/6r6gKAAoACgAKAAoACgAKAAoACgAKAForoArwD/AP8A/wD/AP8A/wD7AOuB5+vRrkFowkAawCnQeeB0oKC14HXQOsAvgB9ADwAKAFowkAbgC7AOtp533nvtf/0//T68LngteBgkFowoAq0HngtLXgL8AfQB9AL4B54eC20HqAKFowoAq0HngtLXgf9AvgA8ACgAKAAoACgAKAFowv/6qvgAtAHgA8ALQB4ALQC0AeAC+qr/+OooGqQv/X6uJW4f/n+uuR60HrQevr4v/hqpForoADwAPAA+pD/+fQu8B7wD/AO9C7+vaukOorCqQv/X6utB6wBfAA8ACwBbQefq4v/QqkForAAoADwAPBq9v/7gftA/wD7APuB9+vxrqOorCqQv+H69tB65b//++qm0BbQefq4v+QqkFooAb4H6QtAb6m//htAC0ALQAtAC0ALQAoAOwrG+p//7gftA/wD7QPuW8v/wauZB5//RvkForoADwAPAA+pD/+flu8A7wD/AP8A/wD6AKFoLaqVv+QVAWqSv+r/+v/6//r/+v/6//mqpFwbAC4AKQAUAH4AfgB+AH4AfgB+AH5a+b6QFoooAC0ALQAtAm0LrW4u+C/0Ln0tHi0LqAKFoLaqW//r/+v/6//r/+v/6//r/+v/6//mqpOowqmj//vvv4svii+KL4ovii+KL4ovii5FGOorqqD/+P699B7wDvAP8A/wD/AP8A+wDqAJOorCqAv+H69tB6wDvAP8A+wDrQefr0v+AqgOwrq+T//fQu8B7wD/AO9B7+vf/k9ADwAKAAOwrG+p//7gftA/wD/APtB9+vxv/AB8ADwAKOolpaq//r+lvQC0ALQAtAC0ALQAtAC0AGAAOorCqQv/X6ueB55BS+kG/2hvrQefq4v/QqkIorCgAPAF9Uv/1vlA8ADwAPAA8AC0AH/gG+OoroAnwDvAP8A/wD/AP8A+wD7Qffr8v/gqpOowkAbwC7QeeC04LC14HrQP8AvgB9ADwAJAOowkAbgC7FOtp633nvtf/0//T68LXgteBgkOoroAq0Hn0uLrgf9AvgC+Af9C64fT20HqAKOwwoAq0DngdPCwteA60C+AH0APAB4BvAGkAOorqqq//la+ALgB9ALgC4AfQC4AfpW//mqpForBpAv+HgttB60HvAP8A/wD7QeuC4v+AaQFobAGkG/m/+uX4AfgB+AH4AfgB+AH4AfgApFotG+B++LQtoB0ALQB4AeQH0AtALgC+qr/+ForG+R+vbgeUA8Abgb8Br0AHgAPtB5+vRvkFowACQAuAH4AvgLuB54LTi+ub/+FXgAOAAkForb/5+qbQAtAC6oL/9pB4ADgAPtB5+/RukForBpAv+HgutAW1QP/4/q30HrQPeC4v+QaQForv/6qvgAtADwAeAC0AeAC0ALAB4ALQAoAForGqR//bQe8A+5bj/8fr20HvAPtB5+vRvkForBpAv+Lgt8B60H3l/L/8BXlAeuC1v+AaQFoSAakB/gG+Ab4BvgG+Ab4BvgH+Bvlr5GpA",
  "GmlH/RapeAL4AvgC//////gC+AL4AvgC+ALGml//T6peAL4AvgC//1//XgC+AL4Av6pf/0GmlH/RapeAL4AbgAOAA4ADgAOAF4AtapR/0Gml//T6peAL4AvgC+AL4AvgC+AL4Av6pf/0Gml///6quAA4ADgAP/0//TgAOAA4AD6qv//Gml///6quAA4ADgAP/0//TgAOAA4ADgAOAAGmlH/RapeAL4AbgAOL/4v/gC+AL4Atarx//Gml4AvgC+AL4AvgC//////gC+AL4AvgC+ALGmW//+r6gfQB9AH0AfQB9AH0AfQB9Cr6v//GmlA/8CugB0AHQAdAB0AHQAdFB04HRakB/AGml4AvgGuB04aTjwP0A/QDjwOKQ4HTgGuALGml4ADgAOAA4ADgAOAA4ADgAOAA4AD6qv//Gml4AvkG/1/6q/jy+PL4ovgC+AL4AvgC+ALGml4AvkC/0L/Qv9C+aL4pvgf+B/4H/gG+ALGmlH/RapeAL4AvgC+AL4AvgC+AL4AtapR/0Gml//T6peAL4AvgC//1//TgAOAA4ADgAOAAGmlH/RapeAL4AvgC+AL4Avjy+Ka4HRamh/LGml//T6peAL4AvgC//1//TjwOKQ4HTgGuALGmlH/9aquAA4ADgAF/0H/UACwALAAuqpf/0Gml//+r6gPAA8ADwAPAA8ADwAPAA8ADwAPAGml4AvgC+AL4AvgC+AL4AvgC+AL4AtapR/0Gml4AvgC+AL4AvgC+AL4AvgC6QaHXQGkAPAGml4AvgC+AL4AvgC+KL48vjy+PL48tZZR10Gml4AvgC+ALqCoddAaQBpAddFgl4AvgC+ALGml4AvgC+ALqCoddAaQA8ADwAPAA8ADwAPAGml//+qrwALACoAdAKQBoAdAFgA4AD6qv//QmlH/Qf9BVaAAsFWx//H/+lW+ALqq8f/x//Gml4ADgAOAA6qT/9OVb4AvgC+AL4Av6pf/0QmlH/8f/6VV4ADgAOAA4ADgAOAAqqof/x//GmlAAsACwALGq8f/+Vb4AvgC+AL4Atarx//QmlH/Qf9KVa4AvlW//////lVeAAqqQf9B/0GmlA/QGpR0LHQYdAP/0//QdAB0AHQAdAB0AQwlH/9ar+AL4AvgC+AL5Vsf/xqvAAsapR/0Gml4ADgAOAA4aTj9P1b/AvgC+AL4AvgC+ALGmWB9AGkAAAqoD/0FfQB9AH0AfQB9Cr6v//GweAA8ABQBVAP8ADwAPAA8ADwAPoA+lWg/wGme8ADwAPAA8ArwD/D19fD/APpQ8PDwWvAPGmW/9Cr0AfQB9AH0AfQB9AH0AfQB9Cr6v//Qml/XT9dOaa48vjy+PL48vjy+PL48vjy+PLQml4/Tj9Ola/Qv4C+AL4AvgC+AL4AvgC+ALQmlH/Qf9KVa4AvgC+AL4AvgC+ALqqof9B/0Qwl//T6peAL4AvgC+AL5Vv/9Oqk4ADgAOAAQwlH/9ar+AL4AvgC+AL5Vsf/xqvAAsACwALQml4/Tj9Ola/Qv4CuAA4ADgAOAA4ADgAOAAQmlH/8f/6VV4AClUB/0H/QFWgALqqr/9P/0GmlHQAdAB0ArqT/9G1QHQAdAB0FHQsGpQP0Qml4AvgC+AL4AvgC+AL4AvgL+B/qq8fyx/LQml4AvgC+AL4AvgC+AL4AtYJR10GqQDwAPAQml4AvgC+AL4AvhS+PL48vjy+PLqqoddB10Qml4AvgC1glHXQZZAPAA8AZZB10qCrgC+ALQwl4AvgC+AL4AvgC+AL5Vsf/xqvAAsapR/0Qml/////1W5AHQBZAPAA8AZQB0Arqr/////GmlH/RapeAL4C/gf+Kb5ov9C+gL4AtapR/0GmWB9Bb0P/Qq9AH0AfQB9AH0AfQB9Cr6v//GmlH/RapeALkAsACwA1AHQDwBaAHQCuqv//Gml//+qugB0AaQDwAB0ADUAC1AL4AtapR/0GmlAHQBdAP0GrQddOR05XX//6q6AHQAdAB0Gml///6quAA6qT/9FVbAAsAC1AL4AtapR/0GmlA/QGpB0AqADgAP/0//XgC+AL4AtapR/0Gml//+qrwALACoAdAKQBoAdAB0AHQAdAB0AGmlH/RapeAL4AvgC1/1X/XgC+AL4AtapR/0GmlH/RapeAL4AvgC1//H/8ACwAaAHQakB/AGmlA/8CugB0AHQAdAB0AHQAdFB04HRakB/A"
];
  var codec = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var n = abc.length, table;
  var glyph=Object.create(null);
  // Multiple outlines may share a label. Keep a single canonical class.
  for(var i=0;i<n;i++)if(glyph[abc[i]]===undefined)glyph[abc[i]]=i;
  var digitStart=glyph['0'], digitEnd=glyph['9']+1;
  function templates() {
    if (table) return table;
    table = [];
    for (var f=0; f<src.length; f++) {
      var font=src[f];
      for (var i=0;i<n;i++) {
        var idx=i*35, top=codec.indexOf(font[idx++])/32-.2, bot=codec.indexOf(font[idx++])/32-.2;
        var width=codec.indexOf(font[idx++])/48, v=new Float32Array(96), norm=0;
        for (var k=0;k<96;) {
          var u=codec.indexOf(font[idx++]);
          v[k++]=(u>>4)/3; v[k++]=((u>>2)&3)/3; v[k++]=(u&3)/3;
        }
        for (k=0;k<96;k++) norm+=v[k]*v[k];
        table.push({top:top, bot:bot, width:width, v:v, norm:norm});
      }
    }
    return table;
  }

  function q(a,f) {
    if (!a.length) return 0;
    a.sort(function(l,r){return l-r;});
    return a[Math.min(a.length-1, Math.max(0, Math.floor(f*(a.length-1)+.5)))];
  }
  function lev(hist,p) {
    for (var i=0;i<256;i++) if ((p-=hist[i])<=0) return i;
    return 255;
  }
  function sq(x){return x*x;}
  function clip(x,l,h){return Math.max(l,Math.min(x,h));}

  // All coordinates local to a single header row; y1 and x1 are exclusive.
  function extract(g,W,H,b) {
    b=b||{};
    var x0=clip(b.x0|0,0,W), x1=b.x1==null?W:clip(b.x1|0,0,W);
    var y0=clip(b.y0|0,0,H), y1=b.y1==null?H:clip(b.y1|0,0,H);
    var w=x1-x0,h=y1-y0;
    if (!g||g.length<W*H||w<7||h<5||w*h>150000) return null;
    var count=new Uint32Array(256),i,j;
    for (j=y0;j<y1;j++) for(i=x0;i<x1;i++) count[g[j*W+i]]++;
    var bg=lev(count,w*h*.80),ink=lev(count,w*h*.025);
    if (bg-ink<24) ink=lev(count,w*h*.005);
    if(bg-ink<24) return null;
    var inv=1/(bg-ink),mask=new Float32Array(w*h),raw=new Float32Array(w*h),pr=new Float32Array(h);
    var peak=0,y,x,indices=new Uint16Array(w*h),starts=new Uint32Array(h+1),used=0;
    for(y=0;y<h;y++) {
      starts[y]=used;
      var line=(y0+y)*W+x0;
      for(x=0;x<w;x++) {
        var val=clip(((bg-g[line+x])*inv-.235)*2,0,1);
        if(val>0)indices[used++]=x;
        mask[y*w+x]=val; pr[y]+=val;raw[y*w+x]=Math.max(0,(bg-g[line+x])*inv);
      }
      if (pr[y]>peak) peak=pr[y];
    }
    if(peak<3) return null;
    var t=0,z=h-1, minRow=Math.max(1,peak*.021);
    while(t<h&&pr[t]<minRow)t++;
    while(z>t&&pr[z]<minRow)z--;
    while(z+1<h&&pr[z+1]>.55)z++;
    if(z-t<4) return null;
    return {w:w,h:h,wid:W,indices:indices,starts:starts,pix:mask,raw:raw,y0:t,y1:z+1,ox:x0,oy:y0};
  }

  function project(R,shear) {
    var cols=new Float32Array(R.w), pix=R.pix,w=R.w,mid=(R.y0+R.y1-1)*.5;
    for(var y=R.y0;y<R.y1;y++) {
      var sh=(y-mid)*shear, d=Math.floor(sh),f=sh-d;
      for(var i=R.starts[y];i<R.starts[y+1];i++) {
        var x=R.indices[i];
        if(x+d<0||x+d+1>=w)continue;
        var val=pix[y*w+x];
        cols[x+d]+=val*(1-f); cols[x+d+1]+=val*f;
      }
    }
    return cols;
  }
  function projection(R) {
    var best=-1,col,slope=0;
    for(var a=-3;a<=3;a++) {
      var cs=project(R,a*.05), s=0;
      for(var j=0;j<cs.length;j++) s+=cs[j]*cs[j];
      s*=1-.0012*Math.abs(a);
      if(s>best){best=s;col=cs;slope=a*.05;}
    }
    R.shear=slope;
    return col;
  }

  // SIUS strips are often tall enough to include the next line and one
  // or both paper edges. Choose a local baseline from the relevant columns.
  function focus(g,w,h,kind) {
    var isName=kind==='name', x0=Math.floor(w*(isName ? .32:.09)),x1=Math.floor(w*(isName ? .60:.313));
    var y0=Math.floor(h*.26),y1=Math.floor(h*.77),hist=new Uint32Array(256),n=0,x,y;
    for(y=y0;y<y1;y++)for(x=x0;x<x1;x++){hist[g[y*w+x]]++;n++;}
    var bg=lev(hist,n*.86),lo=lev(hist,n*.018);
    if(bg-lo<24)return null;
    var cut=(lo+bg)*.50, left=0;
    for(x=0;x<Math.floor(w*.08);x++) {
      n=0;
      for(y=0;y<h;y++) if(g[y*w+x]<cut)n++;
      if(n>h*.76)left=x+2;
    }
    var proj=new Float32Array(h);
    for(y=0;y<h;y++)for(x=x0;x<x1;x++)if(g[y*w+x]<cut)proj[y]++;
    var win=Math.round(h*.48),best=-1,start=0;
    for(var i=Math.floor(h*.115);i<=Math.ceil(h*.40);i++) {
      var sum=0;
      for(var k=0;k<win;k++)sum+=proj[i+k]*(1-.27*sq((k/win-.5)*2));
      sum*=1-1.8*sq((i+win/2)/h-.49);
      if(sum>best){best=sum;start=i;}
    }
    return {x0:left,x1:Math.floor(w*(isName ? .946:.453)),y0:Math.max(0,start-1),y1:Math.min(h,start+win+1+(isName?Math.ceil(h*.12):0)),bg:bg,dark:lo};
  }
  // Exclude dates, headings and nearly empty margins at the row scale,
  // before the more expensive type-grid and character passes.
  function plausible(g,w,h,b,kind) {
    var name=kind==='name',p=w/41;
    var left=name?Math.floor(w*.232):b.x0,right=b.x1;
    var cutoff=b.bg-(b.bg-b.dark)*.38,gap=Math.max(3,Math.round(p*.68));
    var runs=0,first=-1,prev=-1,short=false,area=0;
    var end=Math.min(h,b.y0+Math.round(h*.50));
    for(var x=left;x<right;x++) {
      var y=b.y0,count=0;
      for(;y<end;y+=2)if(g[y*w+x]<cutoff)count++;
      if(!count)continue;
      area+=count;
      if(first<0)first=x;
      if(prev>=0&&x-prev>gap) {
        runs++;
        var span=prev-first+1;
        if(span>1.62*p&&span<3.66*p&&first<w*.175)short=true;
        first=x;
      }
      prev=x;
    }
    if(area<sq(p)*.29)return false;
    if(name)return runs>=1&&prev>w*.328;
    return short;
  }

  // Search a narrow pitch range around the normalized 41-column receipt.
  function thermalCells(R) {
   var p0=R.wid/41, cols=projection(R), pitch=p0,origin=0, low=Infinity;
   var cost=new Float32Array(R.w+1);
   var f=p0/18.5;
   for(var x=0;x<R.w;x++) {
    for(var d=-Math.ceil(1.5*f);d<=Math.ceil(1.5*f);d++) cost[x]+=(cols[x+d]||0)*Math.max(0,1-Math.abs(d)/(f*1.6));
   }
   var first=0, last=R.w-1;
   while(first<last&&cols[first]<2*f)first++;
   while(last>first&&cols[last]<2*f)last--;
   if(last-first<5*p0)return null;
   for(var k=-16;k<=14;k++){
    var p=p0*(1+k*.006);
    for(var a=0;a<35;a++) {
     var off=first-p*(1-a/35),sum=.20*Math.abs(k/18);
     for(var xx=off;xx<=last;xx+=p) if(xx>=0) {
      var j=xx|0,frac=xx-j;
      sum+=(cost[j]*(1-frac)+cost[j+1]*frac)/f;
     }
     if(sum<low){low=sum;pitch=p;origin=off;}
    }
   }
   var boxes=[];
   for(var q=origin;q<last;q+=pitch) {
     var l=Math.max(0,Math.round(q+.015*pitch)),r=Math.min(R.w,Math.round(q+.985*pitch));
     var mass=0;
     for(x=l;x<r;x++)mass+=cols[x];
     if(mass<.030*pitch*pitch)continue;
     while(l<r&&cols[l]<.048*pitch)l++;
     while(r>l&&cols[r-1]<.048*pitch)r--;
     // A thin vertical stem often shares a grid cell with a trace from
     // the next letter. Trim separated edge fragments, never the main stem.
     var mid=q+.50*pitch;
     var dl=l, dr=r;
     for(var kx=l;kx<r;kx++) if(cols[kx]<.05*pitch) {
       if(kx<mid-.13*pitch)dl=kx+1;
       if(kx>mid+.13*pitch){dr=kx;break;}
     }
     if((dl>l||dr<r)&&dr-dl<.54*pitch) {
       var core=0;
       for(x=dl;x<dr;x++)core+=cols[x];
       if(core>mass*.76){l=dl;r=dr;}
     }
     if(r-l<.28*pitch&&Math.abs((l+r)/2-mid)>.31*pitch)continue;
     if(l<r)boxes.push({l:l,r:r,x:q+.5*pitch,mass:mass});
   }
   if(boxes.length>58||boxes.length<2)return null;
   R.pitch=pitch;R.cols=cols;
   return boxes;
  }
  // Normalize each isolated component to its actual ink bounds. A local
  // baseline estimates case without relying on any lexical information.
  function describe(R,box,lo,hi) {
    var mid=(R.y0+R.y1-1)*.5, top=R.y1,bot=R.y0,li=box.r,ri=box.l;
    var w=box.r-box.l, pix=new Float32Array(w*(R.y1-R.y0)),mass=0;
    var y,x,k;
    for(y=R.y0;y<R.y1;y++) {
      var sh=(y-mid)*R.shear,d=Math.floor(sh),f=sh-d,line=y*R.w,level=0,strong=0;
      for(x=box.l;x<box.r;x++) {
        var xx=x-d;
        if(xx<0||xx>=R.w)continue;
        var dark=R.raw[line+xx]*(1-f)+(xx>0?R.raw[line+xx-1]*f:0);
        var u=clip((dark-lo)/(hi-lo),0,1);
        mass+=u; pix[(y-R.y0)*w+x-box.l]=u;
        if(u<.42)continue;
        level+=u;
        if(Math.abs(x+.5-box.x)<.375*R.pitch)strong+=u;
        li=Math.min(li,x);ri=Math.max(ri,x+1);
      }
      if(strong>.43||level>.105*R.pitch){top=Math.min(top,y);bot=Math.max(bot,y+1);}
    }
    if(bot<=top||ri<=li||mass<.028*R.pitch*R.pitch)return false;
    var v=new Float32Array(96),sx=8/(ri-li),sy=12/(bot-top);
    for(y=top;y<bot;y++) {
      var yl=(y-top)*sy,yr=(y-top+1)*sy;
      for(x=li;x<ri;x++) {
        var ink=pix[(y-R.y0)*w+x-box.l];
        if(ink<=0)continue;
        var xl=(x-li)*sx,xr=(x-li+1)*sx;
        for(var r=yl|0;r<yr&&r<12;r++) {
          var rowInk=ink*(Math.min(r+1,yr)-Math.max(r,yl));
          for(var c=xl|0;c<xr&&c<8;c++)v[r*8+c]+=rowInk*(Math.min(c+1,xr)-Math.max(c,xl));
        }
      }
    }
    var norm=0;
    for(k=0;k<96;k++)norm+=v[k]*v[k];
    box.lo=li;box.hi=ri;box.top=top;box.bot=bot;box.width=(ri-li)/R.pitch;
    box.v=v;box.norm=norm;
    return true;
  }
  function metric(R,boxes) {
    var i,j,heights=[],slopes=[],base=[];
    for(i=0;i<boxes.length;i++) heights.push(boxes[i].bot-boxes[i].top);
    var cap=q(heights,.76);
    if(cap<5)return false;
    for(i=0;i<boxes.length;i++) {
      var a=boxes[i];
      if(a.bot-a.top<cap*.52)continue;
      for(j=i+2;j<boxes.length;j++) {
        var b=boxes[j];
        if(b.bot-b.top<cap*.52) continue;
        var d=(b.bot-a.bot)/(b.x-a.x);
        if(Math.abs(d)<.10)slopes.push(d);
      }
    }
    var slope=q(slopes,.5);
    for(i=0;i<boxes.length;i++)base.push(boxes[i].bot-slope*boxes[i].x);
    var intercept=q(base,.44);
    for(i=0;i<boxes.length;i++) {
      var item=boxes[i], z=intercept+slope*item.x;
      item.base=z;item.a=1+(item.top-z)/cap; item.b=1+(item.bot-z)/cap;
    }
    R.cap=cap;
    return true;
  }
  function rank(item) {
    var t=templates(),v=item.v, values=new Float32Array(n),winner=9;
    values.fill(9);
    for(var i=0;i<t.length;i++) {
      var j=i%n, g=t[i];
      // Only permit the narrow sans J if the pixels show an actual
      // lower hook and an open left stem. A plain I must remain distinct.
      if(j>=digitEnd) {
        if(i>=2*n || item.width>.60 || item.a>.16 || item.b>1.18 ||
           region(v,0,2,2,6)>.22 || region(v,0,11,3,1)<.33)continue;
        j=glyph[abc[j]];
      }
      var geometry=.52*sq(item.a-g.top)+.65*sq(item.b-g.bot)+.26*sq(item.width-g.width);
      if(geometry>=values[j])continue;
      var dot=0,ref=g.v;
      for(var k=0;k<96;k++)dot+=v[k]*ref[k];
      var d=geometry+1-2*dot/(item.norm+g.norm);
      if(d<values[j])values[j]=d;
      if(d<winner){winner=d;item.dot=i>=2*n;}
    }
    item.scores=values;
    return item;
  }
  function closest(item,from,to) {
    var s=item.scores,idx=from, best=9,next=9;
    for(var i=from;i<to;i++) {
      var v=s[i];
      if(v<best){next=best;best=v;idx=i;}
      else if(v<next)next=v;
    }
    return {ch:abc[idx],cost:best,gap:next-best};
  }

  // Open counters, crossbars and the outline of a narrow stem help
  // separate common sans-print pairs. Measurements are in glyph space.
  function region(v, x, y, w, h) {
    var sum=0;
    for(var i=y;i<y+h;i++) for(var j=x;j<x+w;j++) sum+=v[8*i+j];
    return sum/(w*h);
  }
  // Measure the separation of a flat vertical stem and a rounded edge.
  function bend(v,threshold) {
    var gap=0;
    for(var y=0;y<12;y++) {
      var w=y===0||y===11 ? .65:y===1||y===10 ? .35:y===4||y===7?-1:0;
      if(!w)continue;
      var x=0;
      while(x<7&&v[y*8+x]<threshold)x++;
      gap+=w*x;
    }
    return gap;
  }
  function details(cell) {
    var v=cell.v, s=cell.scores;
    var centerTop=region(v,3,0,2,4),mid=region(v,3,4,2,3),bottom=region(v,3,8,2,4);
    var middleRight=region(v,6,4,2,2), lowerRight=region(v,5,6,2,2);
    var topGap=region(v,3,0,2,2), footGap=region(v,3,10,2,2);
    var tv=region(v,3,1,2,2), rightTop=region(v,5,1,3,2),rightFoot=region(v,5,9,3,2);
    // D and O differ most at the left corners.
    if(s[glyph.O]<.24&&s[glyph.D]<.24&&cell.width>.58) {
      var curvature=bend(v,.40),brightBend=bend(v,.75),corners=Math.min(region(v,0,0,2,1),region(v,0,11,2,1));
      if(curvature<1.70&&(corners>.32||brightBend<1.75)){s[glyph.O]+=.064;s[glyph.D]-=.024;}
      if(curvature<1.35&&brightBend<1.35){s[glyph.Q]+=.04;s[glyph.D]-=.018;}
      if(curvature>.99&&corners<.29&&brightBend>2.4)s[glyph.D]+=.035;
      if(curvature>1.85&&brightBend<1.35)cell.edgeConflict=true;
      if(curvature>1.85)s[glyph.D]+=.052;
    }
    var diagonal=region(v,2,2,1,3)+region(v,5,7,1,3)-region(v,5,2,1,3)-region(v,2,7,1,3);
    // N/M/W/H: diagonal, low join, raised central stem or horizontal bridge.
    if(centerTop>.52&&bottom<.65&&cell.width>.64&&diagonal<.50) {
      s[glyph.W]-=.030;
      s[glyph.N]+=.040;
    }
    var join=region(v,3,7,2,2),rim=region(v,5,8,1,2);
    if(diagonal>.55&&rim>.54&&topGap<.55&&centerTop<.68&&bottom<.28&&mid>.38&&cell.width>.58)s[glyph.N]-=.045;
    if(centerTop<.25&&mid>.45&&bottom<.28&&join<.37&&Math.abs(diagonal)<.76&&rim<.60) {
      s[glyph.H]-=.03;s[glyph.M]+=.04;
    }
    if(centerTop<.18&&join>.50&&bottom<.35&&mid>.41&&Math.abs(diagonal)<.78&&rim<.50)s[glyph.M]-=.028;
    if(topGap<.23&&footGap>.50&&mid<.28)s[glyph.U]-=.032;
    if(s[glyph.K]<.27&&Math.min(region(v,1,0,1,3),region(v,1,4,1,4),region(v,1,9,1,3))>.33&&region(v,6,4,2,3)<.27) {
      s[glyph.K]-=.07;s[glyph.X]+=.040;s[glyph.W]+=.022;
    }
    if(centerTop<.33&&bottom>.55&&mid<.30)s[glyph.M]-=.025;
    if(region(v,2,3,2,4)<.60&&((middleRight<.45&&lowerRight>.32)||region(v,4,6,2,1)>middleRight+.16)) {
      s[glyph.G]-=.034;s[glyph.O]+=.04;
    }
    if(cell.a>.18) {
      s[glyph.f]+=.075;
      if(region(v,5,5,3,7)<.08&&region(v,2,4,2,8)>.48&&region(v,5,0,3,3)>.28)s[glyph.r]-=.110;
    }
    if(cell.a<.15&&cell.width<.62&&region(v,2,2,4,2)>.77)s[glyph.i]+=.056;
    if(footGap<.23){s[glyph.b]+=.065;s[glyph.h]-=.014;}
    if(topGap<.22&&mid<.18){s[glyph.a]+=.052;s[glyph.u]-=.016;}
    if(footGap>.35&&mid>.20){s[glyph.F]+=.04;s[glyph.E]-=.015;}
    if(cell.width<.38) {
      s[glyph.T]+=.18;
      var dot=region(v,1,0,6,2), gap=region(v,1,2,6,1);
      if(dot>.22&&gap<dot*.72){s[glyph.i]-=.044;s[glyph.l]+=.035;}
    }else if(cell.width>.53) {
      s[glyph.I]+=.08; s[glyph.l]+=.12;
    }
    // Top and bottom arms of a block serif are absent on the opposite side.
    if(tv>.42&&rightTop>.36&&rightFoot<.1)s[glyph.L]+=.045;
  }
  function narrowStem(R,c) {
    if(c.width>=.62)return;
    var dot=0,gap=2,base=c.base-R.cap;
    // Read the actual gap below a small detached dot, even if the dot
    // was too light to contribute to the component's bounding rectangle.
    for(var y=Math.ceil(base-.02*R.cap);y<base+.36*R.cap;y++) {
      if(y<0||y>=R.h)continue;
      var peak=0,mid=c.x-(y-(R.y0+R.y1-1)*.5)*R.shear;
      for(var x=Math.round(mid-.21*R.pitch);x<=Math.round(mid+.21*R.pitch);x++)
        if(x>=0&&x<R.w)peak=Math.max(peak,R.raw[y*R.w+x]);
      if(y<base+.18*R.cap)dot=Math.max(dot,peak);
      else gap=Math.min(gap,peak);
    }
    if(gap>.42&&c.a<.15) {
      c.scores[glyph.i]+=.072;
      c.scores[glyph.l]-=.016;
    } else if(dot>.155&&dot-gap>.055&&dot>gap*1.23) {
      c.scores[glyph.i]=Math.min(c.scores[glyph.i],.62*c.scores[glyph.l]+.015);
      c.scores[glyph.l]+=.077;
      c.scores[glyph.I]+=.077;
    }
  }
  function digitDetails(c) {
    var v=c.v,s=c.scores;
    var left=region(v,0,7,2,2), right=region(v,6,3,2,2), bridge=region(v,3,4,2,2);
    if(left>.50) s[glyph['5']]+=.067;
    if(left<.20) s[glyph['6']]+=.068;
    if(right<.36) s[glyph['8']]+=.059;
    if(right>.68) s[glyph['6']]+=.053;
    if(bridge<.20){s[glyph['6']]+=.04;s[glyph['8']]+=.04;s[glyph['9']]+=.04;}
    if(bridge>.55)s[glyph['0']]+=.04;
  }
  function score(R,cell,mode) {
    if(cell.scores)return;
    rank(cell);
    var i,alt={l:cell.l,r:cell.r,x:cell.x};
    if(describe(R,alt,.195,.74)) {
      alt.a=1+(alt.top-cell.base)/R.cap;
      alt.b=1+(alt.bot-cell.base)/R.cap;
      rank(alt);
      for(i=0;i<n;i++) {
        var u=cell.scores[i],v=alt.scores[i];
        cell.scores[i]=.82*Math.min(u,v)+.18*Math.max(u,v);
      }
    }
    if(mode==='alpha'&&cell.a<.115&&cell.b>.84&&cell.b<1.12) {
      var short='acemnorsuvwxz';
      for(i=0;i<short.length;i++)cell.scores[glyph[short[i]]]+=.080;
    }
    if(mode==='number'&&cell.scores[glyph['0']]<.26&&cell.scores[glyph['8']]<.26) {
      var a=cell.v;
      // A slashed zero is diagonal through the centre, an eight horizontal.
      var diag=region(a,2,7,1,2)+region(a,5,3,1,2)-region(a,2,3,1,2)-region(a,5,7,1,2);
      if(diag>.55){cell.scores[glyph['8']]+=.15;cell.scores[glyph['0']]-=.065;}
    }
    if(!cell.dot) {
      if(mode==='alpha')details(cell);else digitDetails(cell);
    }
    if(mode==='alpha')narrowStem(R,cell);
  }
  function hyphen(R,x,base) {
    var w=R.w,p=R.pitch,h=R.cap,t=Math.round(base-.475*h),rad=Math.max(1,Math.round(h*.085));
    var off=Math.max(2,Math.round(h*.20)),a=Math.round(x-p*.28),b=Math.round(x+p*.28);
    if(t-rad-off<0||t+rad+off>=R.h||a<0||b>w||b-a<3)return false;
    var best=0,coverage=0;
    for(var y=t-rad;y<=t+rad;y++) {
      var sum=0,hit=0;
      for(var j=a;j<b;j++) {
        var u=Math.round(j-(y-(R.y0+R.y1-1)*.5)*R.shear);
        if(u<0||u>=w)continue;
        var idx=y*w+u;
        var contrast=R.raw[idx]-.5*(R.raw[idx-off*w]+R.raw[idx+off*w]);
        sum+=contrast;
        if(contrast>.066)hit++;
      }
      if(sum>best){best=sum;coverage=hit;}
    }
    return best/(b-a)>.086&&coverage>(b-a)*.56;
  }
  function prepare(g,w,h,b,kind,retry) {
    var region=focus(g,w,h,kind);
    if(!region)return null;
    if(b) {
      region.x0=Math.max(region.x0,b.x0||0);region.y0=Math.max(region.y0,b.y0||0);
      if(b.x1!=null) region.x1=Math.min(region.x1,b.x1);
      if(b.y1!=null) region.y1=Math.min(region.y1,b.y1);
    }
    if(!retry&&!plausible(g,w,h,region,kind))return null;
    var R=extract(g,w,h,region);
    if(!R)return null;
    var boxes=thermalCells(R);
    if(!boxes)return null;
    var eligible=0,spaces=0;
    for(var k=0;k<boxes.length;k++) {
      if(boxes[k].x+R.ox<R.wid*.237)continue;
      eligible++;
      if(k&&boxes[k].x-boxes[k-1].x>1.5*R.pitch)spaces++;
    }
    if(kind==='event'?boxes.length<8:eligible<4||!spaces)return null;
    boxes=boxes.filter(function(item){return describe(R,item,.105,.52);});
    if(boxes.length<2||!metric(R,boxes))return null;
    var words=[],word;
    for(var i=0;i<boxes.length;i++) {
      var cell=boxes[i];
      var prev=boxes[i-1],step=prev?(cell.x-prev.x)/R.pitch:0;
      if(kind==='name'&&step>1.5&&step<2.5&&hyphen(R,(cell.x+prev.x)*.5,(cell.base+prev.base)*.5)) {
        word.push({dash:true,x:(cell.x+prev.x)*.5});
      } else if(!prev||step>1.5)words.push(word=[]);
      if(cell.a>.24&&cell.a<.67&&cell.b-cell.a<.47&&cell.width>.33&&hyphen(R,cell.x,cell.base))cell.dash=true;
      word.push(cell);
    }
    return {words:words,pitch:R.pitch,cap:R.cap,count:boxes.length,R:R};
  }
  function no(){return {text:'',quality:0};}
  function result(text,avg,peak) {
    return {text:text,quality:Math.max(.01,Math.min(1,1-1.75*avg-.55*peak))};
  }
  // The label constrains the order only. Every glyph, including each
  // digit, has to be present in the pixels. No default length or count.
  function event(row) {
    if(!row)return no();
    var w=row.words,R=row.R,start=-1;
    for(var j=0;j+1<w.length;j++) {
      if(w[j].length===3&&(w[j+1].length===5||w[j+1].length===6)&&
         w[j][0].x+R.ox<R.wid*.17) {start=j;break;}
    }
    if(start<0)return no();
    var cells=w[start].concat(w[start+1]);
    var pattern=cells.length===8?'AirRifle':'AirPistol';
    var sum=0,max=0,worst=0;
    for(var i=0;i<cells.length;i++) {
      var c=cells[i];
      if(c.dash)return no();
      score(R,c,'alpha');
      var cost=c.scores[glyph[pattern[i]]],best=closest(c,0,digitStart).cost;
      if(cost>.35||cost>best+.13)return no();
      if(cost>best+.065)worst++;
      max=Math.max(max,cost);sum+=cost;
    }
    if(sum/cells.length>.172||worst>2)return no();
    var count=w[start+2],suffix='';
    if(count&&count.length<=3&&count[0].x-cells[cells.length-1].x<3.3*R.pitch) {
      var digits='',dSum=0,dMax=0;
      for(i=0;i<count.length;i++) {
        if(count[i].dash)break;
        score(R,count[i],'number');
        var d=closest(count[i],digitStart,digitEnd);
        if(d.cost>.23||d.gap<.009||d.cost>closest(count[i],0,digitStart).cost+.014)break;
        digits+=d.ch;dSum+=d.cost;dMax=Math.max(dMax,d.cost);
      }
      if(digits.length===count.length) {
        suffix=' '+digits;
        max=Math.max(max,dMax);sum+=dSum;
      }
    }
    return result('Air '+pattern.slice(3)+suffix,sum/(cells.length+Math.max(0,suffix.length-1)),max);
  }
  // A damaged number can leave just one or two full digits next to
  // several clipped bases. Only skip the prefix when those bases line
  // up and the next token starts a plausible independent name field.
  function damagedNumber(R,words,k) {
    var word=words[k],head=word[0],tail=word[word.length-1];
    if(k<1||word.length<2||word.length>4||k+2>=words.length||head.dash||tail.dash)return false;
    if((head.x+R.ox)/R.wid>.35||tail.b-tail.a<.73)return false;
    var next=words[k+1],x=(next[0].x+R.ox)/R.wid;
    if(next.length<2||next[0].dash||next[0].b-next[0].a<.72||x>=.425)return false;
    var clipped=head.b-head.a<.48&&head.a>.44,prior=0;
    var foot=clipped?head:words[k-1][words[k-1].length-1];
    if(foot.dash||foot.b-foot.a>.48||foot.a<.44)return false;
    for(var i=k-1;i>=0&&i>=k-5;i--) {
      var w=words[i],p=w[w.length-1];
      if(!p.dash&&p.b-p.a<.48&&Math.abs(p.a-foot.a)<.18&&Math.abs(p.b-foot.b)<.13)prior++;
    }
    if(!prior||(!clipped&&k+3>=words.length))return false;
    var strength=0;
    for(i=clipped?1:0;i<word.length;i++) {
      var c=word[i];if(c.dash||c.b-c.a<.73)return false;
      score(R,c,'alpha');
      var d=closest(c,digitStart,digitEnd),u=closest(c,0,glyph.a);
      if(d.cost>.17||d.cost>u.cost+.012)return false;
      strength+=u.cost-d.cost;
    }
    if(!clipped&&prior===1)return strength>.105;
    return strength>.035||(clipped&&prior>=2&&strength>=0);
  }
  // Compare the centre of ink near both corners against the shaft.
  // A bowed outside and straight left stroke indicate D rather than O.
  function rimOffset(v,reverse) {
    var offset=0;
    for(var y=0;y<12;y++){
      if(y===2||y===9)continue;
      var mass=0,xm=0;
      for(var x=0;x<4;x++){
        var a=v[8*y+(reverse?7-x:x)];
        mass+=a;xm+=x*a;
      }
      if(mass<.20)return NaN;
      offset+=(y<2||y>9 ? .25 : -1/6)*xm/mass;
    }
    return offset;
  }
  // At small sizes a rounded printer dot may fill less than half of a
  // grid square. Compare local ink differences, independent of dot size.
  function dotStructure(s,v) {
    if(s[glyph.B]<.25&&s[glyph.D]<.25&&Math.abs(s[glyph.B]-s[glyph.D])<.06) {
      // B has an internal bar plus a break along its outer right edge.
      // D has one open counter and an uninterrupted outside edge.
      var middle=region(v,2,5,4,2);
      var openings=.5*(region(v,2,3,4,2)+region(v,2,7,4,2));
      var side=Math.min(region(v,6,3,2,2),region(v,6,7,2,2));
      if(middle>.26&&middle-openings>.21&&side>.32&&side-region(v,6,5,2,2)>.16) {
        s[glyph.B]-=.026;s[glyph.D]+=.015;
      }
    }
    if(s[glyph.M]<.25&&s[glyph.H]<.25&&Math.abs(s[glyph.M]-s[glyph.H])<.06) {
      // M has paired upper shoulders, an inward join and an open bottom.
      // The bridge of H leaves the upper half open.
      var shoulders=Math.min(region(v,2,2,1,2),region(v,5,2,1,2));
      var join=region(v,2,3,4,2),gap=region(v,2,7,4,2);
      if(shoulders>.40&&join>.23&&gap<.15&&join-gap>.20) {
        s[glyph.M]-=.026;s[glyph.H]+=.015;
      }
    }
  }
  function checkLetter(c) {
    var s=c.scores,v=c.v;
    if(c.a>.14||c.b<.79||c.b>1.16||c.width<.62)return;
    if(s[glyph.D]<.29&&s[glyph.O]<.23&&s[glyph.D]>s[glyph.O]-.034) {
      var l=rimOffset(v,false), r=rimOffset(v,true);
      if(l<1.1&&r>1.22&&r-l>.59) {
        if(s[glyph.D]>s[glyph.O]+.10)c.roundConflict=true;
        else {s[glyph.O]+=.050;s[glyph.D]-=.045;}
      }
    }
    var u=Math.min(s[glyph.M],s[glyph.H],s[glyph.N]);
    if(u>.25||s[glyph.M]>u+.105)return;
    // The outer right stem stays continuous in M, N and H, but breaks
    // in the middle of K where its diagonals meet the left stem.
    if(s[glyph.X]>u+.045&&region(v,0,4,2,3)>.60&&s[glyph.K]<.25&&s[glyph.K]<u+.11&&
       region(v,7,4,1,3)<.17&&
       region(v,7,0,1,3)>.42&&region(v,7,9,1,3)>.42&&
       region(v,0,1,2,10)>.55) {
      s[glyph.K]-=.067;s[glyph.M]+=.048;s[glyph.N]+=.045;
      return;
    }
    var top=region(v,3,2,2,2),bottom=region(v,3,8,2,2);
    var diagonal=region(v,2,2,1,3)+region(v,5,7,1,3)-region(v,5,2,1,3)-region(v,2,7,1,3);
    if(top>.59&&bottom<.15&&Math.abs(diagonal)<.67) {
      s[glyph.M]-=.034;s[glyph.N]+=.034;
    }
    if(top<.30&&region(v,3,1,2,2)<.34&&bottom<.17&&Math.abs(diagonal)<.64&&
       region(v,3,4,2,4)>.40&&region(v,3,7,2,3)<.28) {
      s[glyph.H]-=.046;s[glyph.M]+=.030;s[glyph.N]+=.024;
    }
  }
  // Field shape and visible ascenders decide letter case. In particular,
  // a capital I and a lower-case l can share a straight-stem typeform.
  // A bare stem inside an otherwise undecidable word stays unresolved.
  function wordCase(word, first, tailCode, caps, lower) {
    if(lower)return 0;
    if(tailCode)return 1;
    var ambiguous=false,upperEvidence=0;
    for(var j=1;j<word.length;j++) {
      var c=word[j];if(c.dash||word[j-1].dash)continue;
      var big=closest(c,0,glyph.a),small=closest(c,glyph.a,digitStart);
      if(big.ch==='I'&&small.ch==='l'&&Math.abs(big.cost-small.cost)<.07) {
        // A dot-matrix capital has a two-sided top bar. Its lower-case
        // counterpart has no ink at the upper right corner.
        var right=region(c.v,6,0,2,2),bottom=region(c.v,6,10,2,2);
        if(c.dot&&c.width>.40&&right>.58&&bottom>.46)upperEvidence++;
        else if(c.dot&&c.width>.40&&right<.27&&bottom>.62)return 0;
        else ambiguous=true;
      }else if(small.cost+(first ? .055 : .036)<big.cost||c.b>1.15&&small.cost<big.cost)return 0;
      else if(big.cost+.055<small.cost)upperEvidence++;
    }
    if(ambiguous&&!upperEvidence)return -1;
    return caps===word.length?1:0;
  }
  function name(row) {
    if(!row)return no();
    var R=row.R,words=row.words,start=-1;
    // Identify the text column geometrically. The serial or bib can be
    // blank, split, unreadable, or arbitrarily formatted.
    for(var i=0;i<words.length;i++) {
      var x=(words[i][0].x+R.ox)/R.wid;
      if(x>=.238&&x<.425&&words[i].length>=2&&words[i].some(function(g){return !g.dash&&g.b-g.a>.72;})){
        if(damagedNumber(R,words,i))continue;
        start=i;break;
      }
    }
    if(start<0||words.length-start<2||words.length-start>6)return no();
    var max=0,count=0,sum=0,out=[],numeric=0,uppercase=0,uncertain=false;
    for(i=start;i<words.length;i++) {
      var word=words[i],first=i===start, last=i===words.length-1;
      if(!word.length||word.length>21)return no();
      var caps=0,lower=0,j,c;
      for(j=0;j<word.length;j++) {
        c=word[j];if(c.dash){caps++;continue;}
        score(R,c,'alpha');checkLetter(c);
        if(c.dot&&c.a<.15&&c.b>.78&&c.b<1.16&&c.width>.62)dotStructure(c.scores,c.v);
        if(c.a>.16&&c.b-c.a<.9&&c.width>.30)lower++;
        if(c.a<.15&&c.b-c.a>.78)caps++;
      }
      var block=wordCase(word,first,last&&words.length-start>2&&word.length===3,caps,lower);
      if(block<0)return no();
      var part='',initial=true;
      for(j=0;j<word.length;j++) {
        c=word[j];
        if(c.dash) {
          if(initial)return no();
          part+='-';initial=true;continue;
        }
        var upper=block||initial;
        var guess=closest(c,upper?0:glyph.a,upper?glyph.a:digitStart);
        if(guess.cost>.29||guess.gap<.008)uncertain=true;
        // Discard a weak lower-case result if a capital fits much better.
        // An isolated ink trace at the cell edge can look like an ascender.
        if(!upper&&guess.cost>.19&&closest(c,0,glyph.a).cost+.06<guess.cost)return no();
        // Two detached bars can come from adjacent cells. An uncertain
        // H, M or N still needs the crossbar or diagonal in the centre.
        if(upper&&guess.cost>.14&&'HMN'.indexOf(guess.ch)>=0&&
           region(c.v,3,4,2,4)<.13)return no();
        if((c.edgeConflict||c.roundConflict)&&(guess.ch==='D'||guess.ch==='O'))return no();
        if((guess.ch==='D'||guess.ch==='O')&&Math.abs(c.scores[glyph.D]-c.scores[glyph.O])<.045&&
           Math.abs(region(c.v,0,0,2,1)-region(c.v,0,11,2,1))>.46)return no();
        if(guess.cost>closest(c,digitStart,digitEnd).cost+.016)numeric++;
        if(upper&&c.b-c.a>.78&&c.a<.20)uppercase++;
        max=Math.max(max,guess.cost);sum+=guess.cost;count++;
        part+=guess.ch;
        initial=false;
      }
      if(initial)return no();
      out.push(part);
    }
    if(count<4||sum/count>.162||numeric>=2||!uppercase)return no();
    var text=out.join(' ');
    if(uncertain){row.weakText=text;return no();}
    return result(text,sum/count,max);
  }
  function read(g,w,h,b,kind,opt) {
    if(kind!=='event'&&kind!=='name')return no();
    if(!g||w<96||h<12||w>1536||h>128||g.length!==w*h)return no();
    var fn=kind==='event'?event:name, fine=opt&&opt.fine;
    if(fine&&fine.length===w*h*4) {
      var box=b&&{x0:(b.x0||0)*2,y0:(b.y0||0)*2,x1:(b.x1==null?w:b.x1)*2,y1:(b.y1==null?h:b.y1)*2};
      var row=prepare(fine,w*2,h*2,box,kind);
      if(!row)return no();
      var high=fn(row);
      if(high.text)return high;
      if(kind==='name') {
        // The smaller strip can confirm a weak letter, never replace a
        // conflicting spelling or fill a gap in the higher-resolution row.
        if(!row.weakText)return no();
        var reduced=fn(prepare(g,w,h,b,kind,true));
        return reduced.text===row.weakText?reduced:no();
      }
      if(kind==='event'&&!row.words.some(function(w){return w.length===3;}))return no();
    }
    // Thin inter-letter spaces may disappear at strip resolution.
    // A standalone low-resolution event still needs every label glyph.
    return fn(prepare(g,w,h,b,kind,!!fine||(kind==='event'&&w===384)));
  }

  // Numeric rows use the same single-glyph metric and measured print grid.
  // Keep space for four leading score digits, fractional and inner columns.
  function cleanBand(a,w,h) {
    var out=new Uint8Array(a.length);
    // Use the nearby bright paper, not either outer edge, as white. Local
    // peaks are computed on tiles and interpolated across the short line.
    var tile=Math.round(w/32),level=[],hist=new Uint32Array(256),x,y,j;
    for(var i=0;i<w;i+=tile) {
      hist.fill(0);
      for(y=0;y<h;y+=2)for(x=i;x<Math.min(w,i+tile);x++) hist[a[y*w+x]]++;
      level.push(lev(hist,tile*h*.43));
    }
    for(x=0;x<w;x++) {
      var t=clip((x+.5)/tile-.5,0,level.length-1),k=Math.floor(t),f=t-k;
      var ref=level[k]*(1-f)+level[Math.min(k+1,level.length-1)]*f;
      for(j=x;j<a.length;j+=w)out[j]=clip(Math.round(245-ref+a[j]),0,255);
    }
    return out;
  }
  function faintBand(g,w,h) {
    // Expand a weak ink cluster only when it separates from background noise.
    var counts=new Uint32Array(256), n=0;
    for(var y=h>>2;y<.75*h;y+=2)
      for(var x=Math.floor(.025*w);x<.4*w;x+=2){counts[g[y*w+x]]++;n++;}
    var hi=lev(counts,n*.87), low=lev(counts,n*.012), range=hi-low;
    if(range<11||range>=30||hi-lev(counts,n*.56)>range*.24)return null;
    var gain=72/range, a=new Uint8Array(g.length);
    for(var k=0;k<g.length;k++)a[k]=clip(Math.round(230+(g[k]-hi)*gain),0,255);
    return a;
  }
  function numCells(g,w,h,end,clipRight,clean=true) {
    if(clean)g=cleanBand(g,w,h);
    var b=focus(g,w,h,'event');
    if(!b&&clean){
      var boosted=faintBand(g,w,h);
      if(boosted)return numCells(boosted,w,h,end,clipRight,false);
    }
    if(!b)return null;
    b.x1=Math.min(w,Math.floor(w*(clipRight||(end ? .595 : .49))));
    var R=extract(g,w,h,b);
    if(!R)return null;
    var boxes=thermalCells(R);
    if(!boxes)return null;
    boxes=boxes.filter(c=>describe(R,c,.105,.52));
    if(boxes.length<5 || !metric(R,boxes))return null;
    var z=boxes[0].x;
    for(var c of boxes) {
      c.slot=Math.round((c.x-z)/R.pitch);
    }
    if(end) {
      // Short-circuit ordinary Subtotal rows before the expensive glyph pass.
      var run=1;
      for(var i=1;i<boxes.length;i++) {
        if(boxes[i].slot!==boxes[i-1].slot+1)run=0;
        if(++run>=7 && boxes[i].slot<9)return null;
      }
    }
    for(var c of boxes) {
      score(R,c,'number');
      c.digit=closest(c,digitStart,digitEnd);
      c.alpha=closest(c,0,digitStart);
    }
    return {cells:boxes, R, pitch:R.pitch, t:R.cap};
  }

  // On the line printer 1 has a hook but no foot. The slash leans across
  // the full character. A printed separator cannot become an extra digit.
  function stemShift(c) {
    var v=c.v;
    function center(y) {
      var weight=0,pos=0;
      for(var i=y*8;i<(y+3)*8;i++){weight+=v[i];pos+=v[i]*(i%8);}
      return weight ? pos/(weight*7) : .5;
    }
    return center(1)-center(8);
  }
  // A seven has a bar at the top left. The same slant in a slash leaves
  // that corner blank, even in low dot-matrix type.
  function topBar(c) {
    return c.digit.ch==='7' && region(c.v,0,0,3,2)>.28;
  }
  function digit(c) {
    var d=c.digit, h=c.b-c.a;
    if(h<.735||h>1.29||c.a>.275||c.b<.79||c.b>1.24)return '?';
    // Narrow print: a closed zero carries ink along both rims. For a
    // six or a nine require the other three rims and the interior bridge.
    if(c.width>.53 && c.a<.13 && c.b>.87 &&
       '0689'.includes(d.ch) && (c.bot-c.top)<17) {
      var ul=region(c.v,0,2,3,2), ll=region(c.v,0,8,3,2);
      var ur=region(c.v,5,2,3,2), lr=region(c.v,5,8,3,2);
      if(ul>.38&&lr>.38){
        if(ll<.12&&ur>.38&&region(c.v,2,6,3,2)>.51&&c.scores[glyph['9']]<.24)return '9';
        if(ur<.12&&ll>.38&&region(c.v,3,4,3,2)>.53&&c.scores[glyph['6']]<.24)return '6';
      }
    }
    var dx=stemShift(c);
    if(c.width<.51 && dx<.17 && dx>-.44 &&
        (d.ch==='1'||c.scores[glyph['1']]<.335) && c.width>=.155)return '1';
    if(c.width>.54 && dx>.46 && !topBar(c))return '?';
    if(d.cost>.252||d.gap<.006||d.cost>.185&&d.gap<.018)return '?';
    return d.ch;
  }
  function aligned(row) {
    var cells=[];
    for(var c of row.cells)cells[c.slot]=c;
    return cells;
  }
  // Fixed words only. Each hex nibble describes relative ink in one of
  // 4 x 6 regions between the measured cap and baseline. Medians from
  // photographed print (both faint broken strokes and solid strokes).
  // No ID, name, date, shot count or result is encoded in these features.
  const printWords = {
    "Target": [
      "bffb0dc00ed00fe00fd00c90",
      "1aa083b51cfac5abf3ad4ebe",
      "9bbcff83fa00f800f700c500",
      "19b9c00fd23f19cf601e7dd6",
      "0a90a43bfdeff335c22a2dc1",
      "5e50dfd8af618f408f503dda"
    ],
    "Air Pistol": [
      "06a00cf02fd57ffac87ee00d",
      "09c700109ffccfffeffdbee7",
      "c7cdfc42f500f500f400c100",
      "add8e43efacdf741f100e100",
      "4ab500109fffcfffefff7cc9",
      "5f90e063f92079c8d48f6ff6",
      "4c20cfb89f626f206f303fe9",
      "2cc2c56df00ff00ff44f7dd5",
      "09a28ffd9ffd8ffccffb2ed2"
    ],
    "Total": [
      "cffb1b900b800c800c801b60",
      "4de4a32cf00ef00ff24e7dd5",
      "1b00dfb88f315f105f103db9",
      "0cc080780afac59bf0ac9fdf",
      "07c60ff65ff7aff4cff5adc0"
    ],
    "TOTAL": [
      "befc0c800d700e700f700e60",
      "2cd4b42df00ff00ff13f6cc6",
      "affc08f008e00ae009c009b0",
      "06900bd12ca57ff9c67ed10d",
      "b100f100e300f300f400fc99"
    ],
    "Air Rifle": [
      "08c01ed15dd5bff9f58eb01e",
      "06940131affbdffcdffb7dc4",
      "acabff84fd10fb00fa00c700",
      "9bb4f21ff99df8f0f0a6c00d",
      "08b401318ffddffecffe6ed8",
      "07d96e82cfc84f504f503d20",
      "08b81fff4fff4ffe5ffe1ce6",
      "0dc0b52bfddff627d20d1df5"
    ]
  };
  function wordLoss(c,trace) {
    if (!c || c.b-c.a<.38 || c.width>1.12) return 1;
    if (!c.profile) {
      var v=c.v, a=[], i;
      for(var y=0;y<12;y+=2) for(var x=0;x<8;x+=2) {
        i=y*8+x;
        a.push((v[i]+v[i+1]+v[i+8]+v[i+9])*.25);
      }
      var q0=a.slice().sort(function(a,b){return a-b;});
      var span=Math.max(.20,q0[21]-q0[2]);
      c.profile=a.map(function(z){return clip((z-q0[2])/span,0,1);});
    }
    var sum=0;
    for(var k=0;k<24;k++)sum+=sq(c.profile[k]-parseInt(trace[k],16)/15);
    return sum/24;
  }
  function signature(cells,j,word) {
    var traces=printWords[word],total=0,thin=0,k=0;
    for(var i=0;i<word.length;i++) {
      var c=cells[j+i];
      if(word[i]===' ') { if(c)return 1;continue; }
      var d=wordLoss(c,traces[k++]);
      if(d>.16)thin++;
      total+=Math.min(d,.35);
    }
    // One broken letter is tolerable only with independently visible
    // neighbours. No positional guess when an entire block is missing.
    return thin>1?1:total/k;
  }
  function printedEvent(row) {
    if(!row)return;
    var c=aligned(row);
    for(var j=0;j<=6&&j+8<c.length;j++) {
      if(!c[j]||c[j+3]||!c[j+4]||!c[j+8]||(row.R.ox+c[j].x)>.175*row.R.wid)continue;
      var word=c[j+9]?'Air Pistol':'Air Rifle', end=j+word.length;
      if(c[end])continue;
      if(signature(c,j,word)>.081) {
        // A single broken letter in coarse dot-matrix type may have no
        // visible ink. Demand independent matches at every other slot.
        var bad=0,loss=0;
        for(var p=0;p<word.length;p++) {
          if(word[p]===' ')continue;
          var cell=c[j+p];
          if(!cell){bad++;continue;}
          var cost=cell.scores[glyph[word[p]]];
          loss+=cost;
          if(cost>.29||cost>cell.alpha.cost+.082)bad++;
        }
        if(bad>1||loss>(word.length-1)*.138)continue;
      }
      // Read the complete independent run, or keep just the event.
      var start=end+1;
      while(start<c.length&&!c[start])start++;
      if(start===c.length||start>end+7)return word;
      var count='';
      for(var k=start;k<c.length&&c[k];k++)count+=digit(c[k]);
      if(!/^[1-9]\d{0,2}$/.test(count)||k!==c.length)return;
      return word+' '+count;
    }
  }

  function labelCost(cells,j,word) {
    var total=0,miss=0;
    for(var i=0;i<word.length;i++) {
      var c=cells[j+i];
      if(!c){miss++;total+=.3;continue;}
      var d=c.scores[glyph[word[i]]];
      if(d>.36 || d>c.alpha.cost+.14)miss++;
      total+=Math.min(.39,d);
    }
    return miss>(word==='Target'?2:1)?1:total/word.length;
  }
  function topNumber(row) {
    if(!row)return;
    var cells=aligned(row);
    // Dates have two low periods and a pair of higher marks for each colon.
    // The two vertical dots can be a single connected component on faded
    // print. Only a physically empty grid cell may separate date and time.
    if(cells.length>=13) {
      var s='';
      for(var i=0;i<cells.length;i++){
        var c=cells[i];
        if(!c){s+=' ';continue;}
        var dh=c.b-c.a;
        if(dh<.41&&c.a>.53&&c.width<.59)s+='.';
        else if(dh>.38&&c.width<.59&&c.a>.09&&c.a<.58&&c.b>.72&&
          (region(c.v,1,4,6,4)<.39||dh<.78))s+=':';
        else s+=digit(c);
      }
      var stamp=/(?:^| )(\d{1,2}\.\d{1,2}\.20\d\d {1,5}\d{1,2}:\d\d(?::\d\d)?)(?:$| )/.exec(s);
      if(stamp && stamp.index<6) {
        var date=readDate(stamp[1]);
        if(date)return ['date',date];
      }
    }
    for(var start=0;start+9<cells.length && start<=6;start++) {
      if(!cells[start] || cells[start+6] ||
          (labelCost(cells,start,'Target')>.267 && signature(cells,start,'Target')>.07))continue;
      var suffix='', end=start+7;
      while(end<cells.length&&!cells[end]&&end-start<12)end++;
      var first=end;
      while(cells[end]&&end-first<6){
        var cc=cells[end++],shift=stemShift(cc);
        suffix+=shift>.432 && !topBar(cc) && cc.b-cc.a>.71 && cc.width>.41?'/':digit(cc);
      }
      if(!cells[end] && /^\d{1,3}\/\d{1,2}$/.test(suffix))return ['lane','Target '+suffix];
    }
  }

  function printing(row) {
    if(!row)return;
    var cells=aligned(row), label;
    // Total is a five-cell label followed by a right-aligned numeric field.
    // The margin can clip the T. A seven-cell subtotal is a different label.
    for(var j=-2;j<=5;j++) {
      if(cells[j+5])continue;
      // A faint final l/L is allowed only with all four preceding
      // anchor glyphs present. Never slide an abbreviated Subtota left.
      if(!cells[j+4] && !(j>=0&&cells[j]&&cells[j+1]&&cells[j+2]&&cells[j+3]))continue;
      if(cells[j-1]&&cells[j-2] && cells[j-1].width>.35)continue;
      if(cells[j]&&(row.R.ox+cells[j].x)/row.R.wid>.145)continue;
      var cost=Math.min(labelCost(cells,j,'Total'),labelCost(cells,j,'TOTAL'));
      // At a clipped left edge "tal" or "TAL" is reusable only with the
      // same total visible on a second physical line.
      if(j===-2&&cells[0]&&(row.R.ox+cells[0].x)<row.pitch*1.15) {
        cost=Math.min(labelCost(cells,0,'tal'),labelCost(cells,0,'TAL'))+.035;
      }
      if(cost>=.272&&j>=0) {
        var shape=Math.min(signature(cells,j,'Total'),signature(cells,j,'TOTAL'));
        if(shape<.079)cost=shape+.17;
      }
      if(cost<.272 && (!label||cost<label.cost))label={start:j,cost:cost};
    }
    if(!label)return;
    var start=label.start+6;
    while(start<cells.length&&!cells[start])start++;
    if(start>=cells.length)return;
    var seq='',star=false,dash=false;
    for(var i=start;i<cells.length;i++){
      var c=cells[i];
      if(!c) {
        // Skip an arbitrary gutter, never a digit. Validate the entire tail.
        seq+=' '; continue;
      }
      var height=c.b-c.a;
      if(height<.39&&c.a>.58&&c.b>.81&&c.width<.58){seq+='.';continue;}
      if(height<.42&&c.a>.21&&c.b<.83&&c.width>.30){seq+='-';dash=true;continue;}
      if(height>=.20&&height<.81&&c.a>-.11&&c.b<1.04&&i>=start+3&&i===cells.length-1){
        // Residual rays at the end confirm a suffix but never supply its digits.
        star=c.width>.275;
        if(star)seq+='*';
        break;
      }
      seq+=digit(c);
    }
    var m=/^(\d{1,4}(?:\.\d)?)( *- *| +)(\d{1,3})\*?$/.exec(seq);
    return {label:true, clipped:label.start===-2, cost:label.cost, run:seq,
      token:m?{score:m[1],inner:m[3],separator:dash,star:star}:null};
  }

  // Recover weak edges at the paper margin. The native grid, label and
  // punctuation checks are unchanged. Require two different spatial views
  // of the same line to yield one complete, unambiguous printed value.
  function edgeRead(a,w,h,end) {
    var g=cleanBand(a,w,h), r=w/384, found=null, key='', count=0;
    for(var step of [r,2*r,3*r]) {
      var view=new Uint8Array(g);
      for(var y=step;y<h-step;y++)for(var i=y*w+step;i<(y+1)*w-step;i++) {
        var s=(g[i-step]+g[i+step]+g[i-step*w]+g[i+step*w])*.25;
        view[i]=clip(Math.round(g[i]+(g[i]-s)*1.25),0,255);
      }
      var grid=numCells(view,w,h,end,end?1:.73,false);
      var v=end?printing(grid):topNumber(grid);
      if(!v||(end&&(!v.token||v.clipped)))continue;
      var k=end?v.token.score+'|'+v.token.inner:v.join('|');
      if(key&&key!==k)return;
      key=k;count++;
      if(!found||end&&v.token.star)found=v;
    }
    if(count>=2)return found;
  }

  function readTop(r) {
    var high=r.fine, a=high||r.strip, w=high?768:384, h=high?64:32;
    var grid=numCells(a,w,h,false), stamp=topNumber(grid);
    var printed=stamp?null:printedEvent(grid);
    if(stamp||printed) {
      var tail=grid.cells[grid.cells.length-1];
      if(tail.x+grid.R.ox+grid.pitch>w*.475 || (printed&&!/\d$/.test(printed))){
        var extra=numCells(a,w,h,false,.73);
        if(stamp){
          var more=topNumber(extra);
          if(more&&more[0]===stamp[0]&&more[1].startsWith(stamp[1]))return more;
        }else printed=printedEvent(extra)||printed;
      }
      return stamp||['event',printed];
    }
    var eventText=read(r.strip,384,32,null,'event',r);
    if(eventText.text)return ['event',eventText.text];
    var athlete=read(r.strip,384,32,null,'name',r);
    if(athlete.text)return ['athlete',athlete.text];
    // When the edge has a strong illumination gradient, the original
    // and locally flattened line may not have the same segmentation.
    var raw=numCells(a,w,h,false,0,false);
    stamp=topNumber(raw);
    if(stamp)return stamp;
    printed=printedEvent(raw);
    if(printed)return ['event',printed];
    // Isolated print dots can vanish or form pairs at native resolution.
    // Require the complete date/time grammar at the second sampling scale.
    if(grid&&grid.cells.length>=9) {
      // A wider clock field or leading margin may run past the first crop.
      // Do not infer dates from the filing order or the current day.
      if(grid.cells.length>=12) {
        stamp=topNumber(numCells(a,w,h,false,.65));
        if(stamp)return stamp;
      }
      if(high){
        stamp=topNumber(numCells(r.strip,384,32,false,.65));
        if(stamp)return stamp;
      }
    }
    if(r.row<10&&(!grid||grid.cells.length>=7))return edgeRead(a,w,h,false);
  }
  function footerSpan(g,w,h) {
    // Only expand when ink survives beyond the standard right margin.
    // Reject a dark vertical edge by checking its local vertical range.
    var hits=0;
    for(var x=Math.floor(w*.56);x<w;x+=2) {
      var hi=0,lo=255;
      for(var y=h>>2;y<h*.76;y+=2) {
        var c=g[y*w+x];
        if(c>hi)hi=c;
        if(c<lo)lo=c;
      }
      if(hi-lo>=12&&++hits>=2)return 1;
    }
    return .595;
  }
  function readBottom(r) {
    var high=r.fine, a=high||r.strip, w=high?768:384, h=high?64:32;
    // The label and values can sit at opposite margins. Retain the
    // narrow fit for standard paper, but use a full grid on wide layouts.
    var span=footerSpan(a,w,h);
    var v=printing(numCells(a,w,h,true,span));
    if(!v||!v.token)v=printing(numCells(a,w,h,true,span,false))||v;
    if((!v||!v.token)&&high)v=printing(numCells(r.strip,384,32,true,span))||v;
    if(!v||!v.token){
      var boost=faintBand(cleanBand(a,w,h),w,h);
      if(boost)v=printing(numCells(boost,w,h,true,1,false))||v;
    }
    if(!v||!v.token)v=edgeRead(a,w,h,true)||v;
    if(!v)return;
    var suffix=/^(\d{1,4}(?:\.\d)?)-(\d{1,3})\*$/.exec(r.suffix||'');
    var t=v.token;
    // A line with a weak divider and a faint star is still a numeric
    // observation. It must agree with an actual neighbouring printed
    // line before release. A cell with a missing digit is not a zero.
    var candidates=[];
    if(suffix)candidates.push({score:suffix[1],inner:suffix[2],exact:!v.clipped});
    if(t&&(!suffix||suffix[1]!==t.score||suffix[2]!==t.inner)) {
      var solid=!!(t.star&&(t.separator||/^\d{3,4}(?:\.\d)?$/.test(t.score)));
      if(!solid&&!suffix&&!v.clipped&&(t.separator||t.star)&&high){
        var lo=printing(numCells(r.strip,384,32,true,span));
        solid=!!(lo&&lo.token&&lo.token.score===t.score&&lo.token.inner===t.inner);
      }
      candidates.push({score:t.score,inner:t.inner,exact:solid&&!v.clipped});
    }
    if(candidates.length)return {photo:r.photo,row:r.row,native:candidates};
  }

  async function readBands(pages,active) {
    var h=empty(), entries=[], clock=Date.now();
    for(var photo=0;photo<Math.min(pages.length,128);photo++){
      if(!Array.isArray(pages[photo]))continue;
      for(var band of pages[photo].slice(0,24)) {
        if(!active())return empty();
        if(!band||!Number.isFinite(band.row)||!(band.strip instanceof Uint8Array)||
           band.strip.length!==384*32||!['header','qual','margin','total'].includes(band.kind))continue;
        var r={photo:photo,row:band.row,strip:band.strip,suffix:band.suffix,
          fine:band.fine instanceof Uint8Array&&band.fine.length===768*64?band.fine:null};
        if(band.kind==='total'){
          var item=readBottom(r);
          if(item)h.totals.push(item);
        } else {
          var fieldHit=readTop(r);
          if(fieldHit)entries.push(fieldHit);
        }
        // Give the cancel control a chance to run on long multi-photo jobs.
        if(Date.now()-clock>18) {
          await new Promise(resolve=>setTimeout(resolve,0)); clock=Date.now();
        }
      }
    }
    return merge(entries,h);
  }
  function start(pages) {
    let ended = false, timer, finish;
    const done = new Promise(resolve => {
      finish = value => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        resolve(value);
      };
      timer = setTimeout(() => finish({...empty(),warnings:['timeout']}), 15000);
      Promise.resolve().then(() => ended ? null : readBands(pages || [], () => !ended))
        .then(finish, () => finish({...empty(),warnings:['unavailable']}));
    });
    return {done, promise:done, cancel:() => finish({...empty(),warnings:['cancelled']})};
  }
  const api = Object.freeze({start, parse});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WRSiusHeader = api;
})(typeof window !== 'undefined' ? window : globalThis);
