/* WRbeta 小白單「三隻寶寶」（拍照／相簿／檔案）自動收邊模組（window.WRThreeBabies）
 * v4.5.0 從 app-sius.js 原封不動抽出來（外觀與行為零改變）：設定、包 shown、init、holdOn／go 都跟 v3.2.0～v4.4.1 一樣。
 * 外觀（HTML）仍在 index.html #xbDock／#xbEye／#xbHome，樣式仍在 themes.css（.tr-*、.xb-eye）；底層是共用的 dock.js（window.WRDockMake）。
 * 用法：var XB = WRThreeBabies.make({ busy, active, enabled, toast }) → { dock, holdOn(), go() }；window.WRDockXB＝XB.dock（設定頁開關用）。 */
(function () {
  'use strict';
  var D = document;
  function $(id) { return D.getElementById(id); }
  function make(o) {
    o = o || {};
    if (!window.WRDockMake) return null;
    var hold = false; // v3.2.0：打開小白單 → 寶寶回預設位置、保持展開（拍照／選檔都不縮），按「開始分析」才縮
    var XD = window.WRDockMake({ key: 'wr_dock_sius_v1', idle: 1800, dock: $('xbDock'), eye: $('xbEye'), home: $('xbHome'), morph: 'xb',
      main: function () { return $('siusPickBtn'); }, base: function () { return D.querySelector('#xbDock .tr-base'); },
      acc: '.tr-bub, .tr-tag, .tr-arm',
      busy: function () { return hold || !!(o.busy && o.busy()); },
      homeMsg: function () { return wrT('sius.dock_home'); } });
    window.WRDockXB = XD;
    // v3.2.0（White 2026-11-28）：跟分析頁不一樣——每次打開小白單都回到預設位置、展開，直到按下「開始分析」（先包 shown 再 init；Carbon 審查）
    if (XD) { var shown0 = XD.shown; XD.shown = function () { hold = true; try { XD.home(true); } catch (e) {} shown0(); }; }
    if (XD) XD.init({ enabled: o.enabled(), active: o.active, toast: o.toast });
    if (XD && o.active()) try { XD.shown(); } catch (e) {}
    return {
      dock: XD,
      holdOn: function () { if (XD && o.active()) hold = true; }, // 排了照片還沒分析／清空 → 保持展開
      go: function () { if (!XD) return; hold = false; if (o.enabled()) try { XD.hide(); } catch (e) {} } // 按「開始分析」→ 縮
    };
  }
  window.WRThreeBabies = { make: make };
})();
