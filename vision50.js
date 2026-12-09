/* WRbeta v4.1.0 研發模組：50 米步槍靶紙照片找彈孔（WR研發仔仔，2026-12-10）
 * 入口：載入後自動 WR3P.register('holes', impl)。impl.detect(g, w, h, Tg, target, sens, chroma[, cal]) → { ok, holes:[{x,y,conf,group,why,conf0}], … }
 *   - 參數同 BMVision.detectHoles；第 8 個參數 cal（可省略）＝這張照片的自動校正結果（visRun 的 P.info；手動校正傳 null）。
 *   - 找彈孔本身沿用 BMVision.detectHoles（環徑、彈徑照 target＝TARGETS.r50 算）；之後每個彈孔過 lights50 給保守燈號。
 *   - allowGreen 預設關閉（交付時也關）：WR3P.conservativeHoles 會把每個彈孔壓到 0.45＝全部黃燈。組長審過、考卷（White 核對過的 50m 實拍）考過才打開；
 *     打開後由 lights50 決定哪些可以綠。
 * 燈號（lights50）：App 的規則是 conf < 0.5＝黃燈。下列任一條成立就把 conf 壓到 ≤ 0.45，why 記原因：
 *   cal＝沒有校正資訊、不是透視擬合、或校正殘差 > 0.25mm（整張黃）；conf＝引擎原本信心 < 0.75；ovl＝重疊孔拆出來的；notch＝黑區邊緣缺口推的；
 *   line＝彈孔中心離任一計分臨界（內十 5.3、10 環 8.0、9 環 16.0…每環 +8，到 1 環 80.0）不到 margin＝1.0mm＋2×校正殘差；
 *   bedge＝跨在黑區邊緣（中心距 56.2 ± 3.4mm）。 */
(function (root) {
  'use strict';
  var VERSION = 'holes50-rd-20261210a';
  function V() { return root.BMVision || (typeof require === 'function' ? require('./vision.js') : null); }
  function lights50(holes, target, cal) {
    if (!holes || !target) return holes;
    var r = target.pellet / 2, thr = [target.innerTen.diam / 2 + r], Rb = target.blackDiam / 2;
    for (var n = 10; n >= 1; n--) thr.push(target.ringDiam[n] / 2 + r);
    var rms = cal && isFinite(cal.rmsMm) ? cal.rmsMm : 0.5, margin = 1.0 + 2 * Math.min(rms, 1);
    var calBad = !cal || !cal.ok || !(cal.proj && cal.proj.used) || !(rms <= 0.25);
    holes.forEach(function (q) {
      var d = Math.sqrt(q.x * q.x + q.y * q.y), why = [];
      if (calBad) why.push('cal');
      if (!(q.conf >= 0.75)) why.push('conf');
      if (q.group > 1) why.push('ovl');
      if (q.edgeNotch) why.push('notch');
      if (thr.some(function (t) { return Math.abs(d - t) < margin; })) why.push('line');
      if (Math.abs(d - Rb) < r + 0.6) why.push('bedge');
      q.conf0 = q.conf; q.why = why.join(',');
      if (why.length) q.conf = Math.min(q.conf, 0.45);
    });
    return holes;
  }
  function detect(g, w, h, Tg, target, sens, chroma, cal) {
    var det = V().detectHoles(g, w, h, Tg, target, sens, chroma);
    if (det && det.holes) { lights50(det.holes, target, cal || null); det.engine = VERSION; }
    return det;
  }
  var impl = { id: 'holes50', version: VERSION, detect: detect, lights50: lights50 }; // allowGreen 刻意不設（＝關）
  if (root.WR3P && typeof root.WR3P.register === 'function') root.WR3P.register('holes', impl);
  if (typeof module !== 'undefined' && module.exports) module.exports = impl; else root.WRHoles50 = impl;
})(typeof window !== 'undefined' ? window : this);
