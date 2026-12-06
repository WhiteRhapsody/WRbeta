/* WRbeta v2.9.6+ 小白單高速平行引擎（window.WRSiusX）：
 *   1. 多執行緒前置 Worker 池（OffscreenCanvas 解碼＋像素方向判斷＋裁紙拉直＋切谷對齊＋8-bit 灰階 BMP 零壓縮直傳）；
 *   2. 依總列高動態配平切段數（≤ Tesseract Worker 數），全照片單波次（Single-Wave）平行辨識；
 *   3. 結合字元信心度、靶面幾何環數、8 方向箭頭、精準字元框負號微檢測與小計代數核對，僅針對可疑單行啟動第二階段放大補讀（rr2x）與 PaddleOCR 單行覆核（ppCrops）。 */
(function (root) {
  'use strict';
  var VENDOR = 'vendor/tesseract/', CANCEL = { cancel: true };
  var CFG = { crop: 1, pitch: 34, maxW: 560, maxSide: 1950, seg: 1, zoom: 1, norm: 1, segLines: 10, curl: 'slice', pass2: null, keepCol: 0, fast: 1 };
  function I() { return root.WRSiusXImg; }
  function X() { return root.WRSiusXCore; }
  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  function quiet(p) { if (p && p.catch) p.catch(function () {}); return p; }
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = function () { rej(new Error('load ' + src)); }; document.head.appendChild(s); }); }
  function base() { return new URL(VENDOR, root.location.href).href; }

  /* Tesseract worker 數（每個會載一份模型）。iOS 固定 2。
   * 其他：deviceMemory <=3 → 2；>=8 → 最多 8；4–8 或量不到 → 最多 4。
   * v3.4.3：雙子指出舊快路線在 8 核 Android 可能一次開 8 個，容易把分頁殺掉。 */
  function nWorkers() {
    if (CFG.workers) return CFG.workers;
    var ua = (root.navigator && navigator.userAgent) || '', ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && root.navigator && navigator.maxTouchPoints > 1);
    if (ios) return 2;
    var hc = (root.navigator && navigator.hardwareConcurrency) || 4, dm = root.navigator && navigator.deviceMemory;
    if (dm && dm <= 3) return 2;
    if (dm && dm >= 8) return Math.min(8, Math.max(2, hc));
    return Math.min(4, Math.max(2, hc));
  }

  /* ---------- Tesseract Worker 池（保持常駐熱啟動，僅在使用者取消時關閉） ---------- */
  var gen = 0, pool = [], pending = [], libP = null;
  function lib() { if (root.Tesseract) return Promise.resolve(); if (!libP) libP = loadScript(VENDOR + 'tesseract.min.js').catch(function (e) { libP = null; throw e; }); return libP; }
  function makeWorker(my) {
    var b = base();
    var unpend = function () { var ix = pending.indexOf(p); if (ix >= 0) pending.splice(ix, 1); };
    var p = root.Tesseract.createWorker('eng', 1, { workerPath: b + 'worker.min.js', corePath: b, langPath: b, gzip: true, workerBlobURL: false, cacheMethod: 'write' }).then(function (w) {
      unpend();
      if (my !== gen) { try { quiet(w.terminate()); } catch (e) {} throw CANCEL; }
      return w.setParameters({ tessedit_pageseg_mode: '6', tessedit_do_invert: '0' }).then(function () { if (my !== gen) { try { quiet(w.terminate()); } catch (e) {} throw CANCEL; } pool.push(w); return w; });
    }, function (e) { unpend(); throw e; });
    pending.push(p); quiet(p); return p;
  }
  function getPool(n) {
    var my = gen;
    return lib().then(function () {
      if (my !== gen) throw CANCEL;
      for (var i = pool.length + pending.length; i < n; i++) makeWorker(my);
      return Promise.all(pending.slice()).then(function () { if (my !== gen) throw CANCEL; return pool.slice(0, n); });
    });
  }
  function track(w, img, blocks) {
    if (w._kill) return Promise.reject(CANCEL);
    w._n = (w._n || 0) + 1;
    var done = function () { w._n--; if (!w._n && w._kill === 1) { w._kill = 2; try { quiet(w.terminate()); } catch (e) {} } };
    var p; try { p = blocks ? w.recognize(img, {}, { text: true, blocks: true }) : w.recognize(img); } catch (e) { done(); return Promise.reject(e); }
    p.then(done, done); return p;
  }
  function kill(w) { if (!w || w._kill) return; w._kill = 1; if (!w._n) { w._kill = 2; try { quiet(w.terminate()); } catch (e) {} } }
  function stop() { gen++; var ws = pool; pool = []; pending = []; ws.forEach(kill); prepCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null; clearGrayCache(); }
  function warm() { try { quiet(getPool(nWorkers())); ensurePrepPool(); } catch (e) {} }

  /* ---------- 前置處理 Worker 池（平行解碼、裁紙、拉直、切段與 8-bit BMP 封裝） ---------- */
  var PW = null, prepSeq = 0, graySeq = 0, prepCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null, grayCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function clearGrayCache() { grayCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null; }
  var PREP_SRC = [
    "var COLS={};",
    "function clamp8(v){return v<0?0:v>255?255:v;}",
    "function toGray(img){var d=img.data,w=img.width,h=img.height,g=new Uint8ClampedArray(w*h);for(var i=0,j=0;i<w*h;i++,j+=4)g[i]=(d[j]*77+d[j+1]*150+d[j+2]*29)>>8;return{g:g,w:w,h:h};}",
    "function rotG(G,k){k=((k%4)+4)%4;if(!k)return G;var w=G.w,h=G.h,W=k%2?h:w,H=k%2?w:h,o=new Uint8ClampedArray(w*h),g=G.g,x,y;for(y=0;y<h;y++){var r=y*w;for(x=0;x<w;x++){var nx,ny;if(k===1){nx=h-1-y;ny=x;}else if(k===2){nx=w-1-x;ny=h-1-y;}else{nx=y;ny=w-1-x;}o[ny*W+nx]=g[r+x];}}return{g:o,w:W,h:H};}",
    "function resize(G,s){var W=Math.max(1,Math.round(G.w*s)),H=Math.max(1,Math.round(G.h*s)),o=new Uint8ClampedArray(W*H),gw=G.w,g=G.g,xs=new Int32Array(W),xf=new Float32Array(W),x,y;for(x=0;x<W;x++){var sx=Math.min(G.w-1.001,Math.max(0,(x+0.5)/s-0.5));xs[x]=Math.floor(sx);xf[x]=sx-xs[x];}for(y=0;y<H;y++){var sy=Math.min(G.h-1.001,Math.max(0,(y+0.5)/s-0.5)),y0=Math.floor(sy),fy=sy-y0,r0=y0*gw,r1=Math.min(G.h-1,y0+1)*gw;for(x=0;x<W;x++){var x0=xs[x],fx=xf[x];o[y*W+x]=(g[r0+x0]*(1-fx)+g[r0+x0+1]*fx)*(1-fy)+(g[r1+x0]*(1-fx)+g[r1+x0+1]*fx)*fy;}}return{g:o,w:W,h:H};}",
    "function boxBlur(G,r){var g=G.g,w=G.w,h=G.h,W1=w+1,II=new Uint32Array(W1*(h+1)),o=new Uint8ClampedArray(w*h),x,y;for(y=0;y<h;y++){var s=0,ro=(y+1)*W1,rp=y*W1;for(x=0;x<w;x++){s+=g[y*w+x];II[ro+x+1]=II[rp+x+1]+s;}}for(y=0;y<h;y++){var y0=Math.max(0,y-r),y1=Math.min(h,y+r+1),dy=y1-y0;for(x=0;x<w;x++){var x0=Math.max(0,x-r),x1=Math.min(w,x+r+1);o[y*w+x]=(II[y1*W1+x1]-II[y0*W1+x1]-II[y1*W1+x0]+II[y0*W1+x0])/(dy*(x1-x0));}}return{g:o,w:w,h:h};}",
    "function inkMask(G,r,B){var m=new Uint8Array(G.w*G.h);for(var i=0;i<m.length;i++)m[i]=B.g[i]>120&&G.g[i]<B.g[i]*0.72?1:0;return m;}",
    "function flatten(G,r,B){var o=new Uint8ClampedArray(G.w*G.h);for(var i=0;i<o.length;i++)o[i]=clamp8(G.g[i]/Math.max(1,B.g[i]+8)*235);return{g:o,w:G.w,h:G.h};}",
    "function crop(G,x0,y0,x1,y1){x0=Math.max(0,Math.round(x0));y0=Math.max(0,Math.round(y0));x1=Math.min(G.w,Math.round(x1));y1=Math.min(G.h,Math.round(y1));var w=Math.max(1,x1-x0),h=Math.max(1,y1-y0),o=new Uint8ClampedArray(w*h);for(var y=0;y<h;y++)o.set(G.g.subarray((y+y0)*G.w+x0,(y+y0)*G.w+x0+w),y*w);return{g:o,w:w,h:h};}",
    "function median(a){if(!a.length)return 0;var b=a.slice().sort(function(x,y){return x-y;});return b[b.length>>1];}",
    "function mainColumn(G,m,y0,y1,gapPx){y0=y0||0;y1=y1||G.h;var w=G.w,col=new Int32Array(w),x,y;for(y=y0;y<y1;y++){var ro=y*w;for(x=0;x<w;x++)col[x]+=m[ro+x];}var R=Math.max(1,Math.round(w*0.01)),sm=new Int32Array(w),s=0,mx=0;for(x=0;x<w+R;x++){if(x<w)s+=col[x];if(x-2*R-1>=0&&x-2*R-1<w)s-=col[x-2*R-1];if(x-R>=0&&x-R<w){sm[x-R]=s;if(s>mx)mx=s;}}if(!mx)return null;var th=mx*0.06,gap=gapPx||Math.round(w*0.035),runs=[],st=-1,last=-1;for(x=0;x<w;x++)if(sm[x]>th){if(st<0)st=x;else if(x-last>gap){runs.push([st,last]);st=x;}last=x;}if(st>=0)runs.push([st,last]);var best=null,bm=-1;runs.forEach(function(r){var ms=0;for(var k=r[0];k<=r[1];k++)ms+=col[k];if(ms>bm){bm=ms;best=r;}});var pad=gapPx?Math.round(gapPx*1.2):Math.round(w*0.02);return[Math.max(0,best[0]-pad),Math.min(w,best[1]+pad)];}",
    "function paperSpans(base,B,m){var w=base.w,h=base.h,nb=10,cols=[];for(var b=0;b<nb;b++){var y0=Math.round(h*b/nb),y1=Math.round(h*(b+1)/nb),cc=mainColumn(base,m,y0,y1);if(cc){var ink=0;for(var y=y0;y<y1;y++)for(var x=cc[0];x<cc[1];x++)ink+=m[y*w+x];cols.push({a:cc[0],b:cc[1],ink:ink,y0:y0,y1:y1});}}if(!cols.length)return null;var ma=median(cols.map(function(c){return c.a;})),mb=median(cols.map(function(c){return c.b;})),good=cols.filter(function(c){return Math.min(c.b,mb)-Math.max(c.a,ma)>0.7*(c.b-c.a);});if(!good.length)return null;var vals=[];good.forEach(function(c){for(var y=c.y0;y<c.y1;y+=4)for(var x=c.a;x<c.b;x+=4)vals.push(B.g[y*w+x]);});var T=median(vals)*0.8,spans=new Array(h),lo=Math.max(0,Math.round(ma-(mb-ma)*0.6)),hi=Math.min(w-1,Math.round(mb+(mb-ma)*0.6));for(var y2=0;y2<h;y2++){var ro=y2*w,bestS=null,bestL=0,s=-1;for(var x2=0;x2<=w;x2++){var on=x2<w&&B.g[ro+x2]>=T;if(on&&s<0)s=x2;if(!on&&s>=0){var e=x2-1,ov=Math.min(e,mb)-Math.max(s,ma);if(ov>0.25*(mb-ma)&&ov>bestL){bestL=ov;bestS=[s,e];}s=-1;}}spans[y2]=bestS?[Math.max(bestS[0],lo),Math.min(bestS[1],hi)]:null;}var sm=new Array(h);for(y2=0;y2<h;y2++){var A=[],Bq=[];for(var k=-5;k<=5;k++){var q=spans[y2+k];if(q){A.push(q[0]);Bq.push(q[1]);}}sm[y2]=A.length>=6&&spans[y2]?[median(A),median(Bq)]:null;}return{spans:sm};}",
    "function pitchOf(mk,w,h,lo,hi){var p=new Float64Array(h),mean=0,y,x;for(y=0;y<h;y++){var s=0;for(x=0;x<w;x++)s+=mk[y*w+x];p[y]=s;mean+=s;}mean/=h;for(y=0;y<h;y++)p[y]-=mean;var best=0,bv=-Infinity,ac=[];for(var d=Math.max(2,Math.floor(lo));d<=Math.min(h-2,Math.ceil(hi));d++){var v=0;for(y=0;y+d<h;y++)v+=p[y]*p[y+d];v/=(h-d);ac[d]=v;if(v>bv){bv=v;best=d;}}var hb=Math.round(best/2);if(hb>=lo&&ac[hb]!=null&&ac[hb]>bv*0.8)best=hb;return bv>0?best:0;}",
    "function uprightScore(G){var k=Math.max(1,Math.ceil(Math.max(G.w,G.h)/500)),S=k>1?resize(G,1/k):G,w=S.w,h=S.h,rows=new Float64Array(h),mx=0,y,x;for(y=0;y<h;y++){var s=0;for(x=0;x<w;x++)if(S.g[y*w+x]<150)s++;rows[y]=s;if(s>mx)mx=s;}if(mx<5)return 0;var kk=Math.max(3,Math.floor(h/250)),sm=new Float64Array(h),smx=0;for(y=0;y<h;y++){var a=0;for(var j=y-(kk>>1);j<y-(kk>>1)+kk;j++)if(j>=0&&j<h)a+=rows[j];sm[y]=a/kk;if(sm[y]>smx)smx=sm[y];}var thr=smx*0.25,peaks=0,on=false;for(y=0;y<h;y++){if(sm[y]>=thr&&!on){peaks++;on=true;}else if(sm[y]<thr)on=false;}return peaks+8*Math.min(h/Math.max(1,w),4);}",
    "function fastShear(G,maxDeg,M){var g=G.g,w=G.w,h=G.h,cx=w/2,mg=M?M.g:null,np=0,sy=h>300?2:1,x,y;for(y=0;y<h;y+=sy){var row=y*w;for(x=0;x<w;x+=2)if(mg?mg[row+x]:g[row+x]<150)np++;}if(np<80)return 0;var px=new Float32Array(np),py=new Float32Array(np),q=0;for(y=0;y<h;y+=sy){var r0=y*w;for(x=0;x<w;x+=2)if(mg?mg[r0+x]:g[r0+x]<150){px[q]=x-cx;py[q]=y;q++;}}var H=new Int32Array(h*2+10),off=h>>1,hLen=H.length;function ev(deg){var t=Math.tan(deg*Math.PI/180);H.fill(0);for(var i=0;i<np;i++){var yy=(py[i]-px[i]*t+off+0.5)|0;if(yy>=0&&yy<hLen)H[yy]++;}var sc=0;for(i=0;i<hLen;i++)sc+=H[i]*H[i];return{sc:sc,t:t};}var bD=0,bs=-1,bT=0;for(var a=-maxDeg;a<=maxDeg+1e-9;a+=1.5){var r=ev(a);if(r.sc>bs){bs=r.sc;bD=a;bT=r.t;}}for(a=Math.max(-maxDeg,bD-1.5);a<=Math.min(maxDeg,bD+1.5)+1e-9;a+=0.3){var r2=ev(a);if(r2.sc>bs){bs=r2.sc;bD=a;bT=r2.t;}}return Math.abs(bT)<1e-9?0:bT;}",
    "function shear(G,t){if(!t)return G;var g=G.g,w=G.w,h=G.h,cx=w/2,pad=Math.ceil(Math.abs(t)*w/2)+2,H=h+pad*2,o=new Uint8ClampedArray(w*H).fill(255);for(var y=0;y<H;y++)for(var x=0;x<w;x++){var sy=y-pad+(x-cx)*t,y0=Math.floor(sy),f=sy-y0;if(y0<0||y0>=h-1)continue;o[y*w+x]=g[y0*w+x]*(1-f)+g[(y0+1)*w+x]*f;}return{g:o,w:w,h:H};}",
    "function norm(G){var hist=new Uint32Array(256),n=G.g.length,i,nw=0;for(i=0;i<n;i++){hist[G.g[i]]++;if(G.g[i]===255)nw++;}var tot=n-nw,a=0,lo=0,hi=255,acc=0;for(i=0;i<255;i++){acc+=hist[i];if(!a&&acc>=tot*0.02){lo=i;a=1;}if(acc>=tot*0.6){hi=i;break;}}if(hi-lo<20)return G;var o=new Uint8ClampedArray(n),sc=255/(hi-lo);for(i=0;i<n;i++)o[i]=(G.g[i]-lo)*sc;return{g:o,w:G.w,h:G.h};}",
    "function grayToBMP(G){var w=G.w,h=G.h,stride=(w+3)&~3,off=1078,size=off+stride*h,buf=new ArrayBuffer(size),dv=new DataView(buf),u8=new Uint8Array(buf);dv.setUint8(0,0x42);dv.setUint8(1,0x4D);dv.setUint32(2,size,true);dv.setUint32(10,off,true);dv.setUint32(14,40,true);dv.setInt32(18,w,true);dv.setInt32(22,-h,true);dv.setUint16(26,1,true);dv.setUint16(28,8,true);dv.setUint32(34,stride*h,true);dv.setUint32(38,2835,true);dv.setUint32(42,2835,true);dv.setUint32(46,256,true);for(var i=0;i<256;i++){var p=54+i*4;u8[p]=i;u8[p+1]=i;u8[p+2]=i;}if(stride===w)u8.set(G.g,off);else for(var y=0;y<h;y++)u8.set(G.g.subarray(y*w,(y+1)*w),off+y*stride);return u8;}",
    "function buildCol(full,targetPitch,maxW){var bs=Math.min(1,560/full.w),base=bs<1?resize(full,bs):full;var bB=boxBlur(base,10),bm=inkMask(base,10,bB),P=paperSpans(base,bB,bm),pm=null;if(P){pm=new Uint8Array(base.w*base.h);for(var y=0;y<base.h;y++){var q=P.spans[y];if(q)for(var x=q[0];x<=q[1];x++)pm[y*base.w+x]=1;}for(var i=0;i<bm.length;i++)bm[i]=bm[i]&pm[i];}var c=mainColumn(base,bm)||[0,base.w],yTop=0,yBot=base.h,rows=new Int32Array(base.h);for(var y2=0;y2<base.h;y2++){var s=0;for(var x2=c[0];x2<c[1];x2++)s+=bm[y2*base.w+x2];rows[y2]=s;}var f=0;while(f<base.h&&!rows[f])f++;var l=base.h-1;while(l>f&&!rows[l])l--;if(f<l){yTop=Math.max(0,f-8);yBot=Math.min(base.h,l+8);}var cw=Math.max(1,c[1]-c[0]),padX=Math.round(14/bs),x0=Math.max(0,Math.round(c[0]/bs)-padX),x1=Math.min(full.w,Math.round(c[1]/bs)+padX),Y0=Math.round(yTop/bs),Y1=Math.round(yBot/bs);var my0=Math.round(yTop+(yBot-yTop)*0.2),my1=Math.round(yTop+(yBot-yTop)*0.8),mw=cw,mh=Math.max(10,my1-my0),subM=new Uint8Array(mw*mh);for(var yy=0;yy<mh;yy++)subM.set(bm.subarray((my0+yy)*base.w+c[0],(my0+yy)*base.w+c[1]),yy*mw);var pb=pitchOf(subM,mw,mh,5,45);if(pb&&pb<=5)pb=0;var sc=pb?targetPitch/pb:(420/Math.max(120,cw));sc=Math.max(0.75,Math.min(3.5,sc));var estW=(x1-x0)*(sc*bs);if(estW>maxW)sc*=maxW/estW;var k=sc*bs,src=crop(full,x0,Y0,x1,Y1),U=Math.abs(k-1)<0.03?src:resize(src,k),r=Math.max(7,Math.round(15*sc)),B=boxBlur(U,r),m=inkMask(U,r,B),F=flatten(U,r,B);if(pm){for(var uy=0;uy<U.h;uy++){var by=Math.min(base.h-1,Math.max(0,Math.floor((uy+0.5)/sc+yTop)));for(var ux=0;ux<U.w;ux++){var bx=Math.min(base.w-1,Math.max(0,Math.floor((ux+0.5)/sc+x0*bs)));if(!pm[by*base.w+bx]){m[uy*U.w+ux]=0;F.g[uy*U.w+ux]=255;}}}}return{F:F,m:m,pitch:pb?pb*sc:targetPitch,rdT:{x0:x0,Y0:Y0,k:k,w:F.w,h:F.h,fullW:full.w,fullH:full.h}};}",
    "function cutStrips(F,m,pitch,nSt){var w=F.w,h=F.h,rowInk=new Int32Array(h),x,y;for(y=0;y<h;y++){var s=0;for(x=0;x<w;x++)s+=m[y*w+x];rowInk[y]=s;}function snap(yT){if(yT<=2||yT>=h-2)return yT;var rad=Math.round(pitch*0.45),bY=yT,bV=1e9;for(var yy=Math.max(2,yT-rad);yy<=Math.min(h-3,yT+rad);yy++){var v=rowInk[yy-1]+rowInk[yy]*2+rowInk[yy+1];if(v<bV){bV=v;bY=yy;}}return bY;}var ov=Math.round(pitch*0.95),out=[];for(var si=0;si<nSt;si++){var ya=si===0?0:snap(Math.max(0,Math.round(h*si/nSt)-ov));var yb=si===nSt-1?h:snap(Math.min(h,Math.round(h*(si+1)/nSt)+ov));if(yb-ya<8)continue;var c2=mainColumn(F,m,ya,yb,Math.round(pitch*0.9)),xa=0,xb=w;if(c2&&c2[1]-c2[0]>pitch*3){xa=Math.max(0,c2[0]-10);xb=Math.min(w,c2[1]+10);}var mk=crop({g:m,w:w,h:h},xa,ya,xb,yb),part=crop(F,xa,ya,xb,yb),sh=fastShear(part,10,mk),G=norm(shear(part,sh)),bmp=grayToBMP(G);out.push({g:G.g,w:G.w,h:G.h,bmp:bmp,rdT:{xa:xa,ya:ya,sh:sh,pad:sh?(Math.ceil(Math.abs(sh)*part.w/2)+2):0,si:si}});}return out;}",
    "onmessage=function(e){var d=e.data;try{",
    "if(d.cmd==='prep'){var bm=d.bm;if(bm.width<16||bm.height<16){bm.close();postMessage({id:d.id,empty:1,rot:0,w:1,h:1,pitch:28});return;}var sc=Math.min(1,(d.maxSide||1850)/Math.max(bm.width,bm.height)),W=Math.max(1,Math.round(bm.width*sc)),H=Math.max(1,Math.round(bm.height*sc)),cv=new OffscreenCanvas(W,H),cx=cv.getContext('2d',{willReadFrequently:true});var rdBW=bm.width,rdBH=bm.height;cx.drawImage(bm,0,0,W,H);bm.close();var G=toGray(cx.getImageData(0,0,W,H)),s0=uprightScore(G),s1=uprightScore(rotG(G,1));if(s1>s0*1.15){var R3=rotG(G,3),R1=rotG(G,1),mkP=function(R){var sub=crop(R,R.w*0.18,R.h*0.42,R.w*0.82,R.h*0.58);return grayToBMP(Math.max(sub.w,sub.h)>420?resize(sub,420/Math.max(sub.w,sub.h)):sub);};var b3=mkP(R3),b1=mkP(R1);COLS[d.key]={rawG:G,pitch:d.pitch||29,maxW:d.maxW||430,rdD:{bw:rdBW,bh:rdBH,W:W,H:H}};postMessage({id:d.id,needOrient:1,b3:b3,b1:b1},[b3.buffer,b1.buffer]);return;}var col=buildCol(G,d.pitch||29,d.maxW||430);COLS[d.key]={rawG:G,col:col,rot:0,pitch:d.pitch||29,maxW:d.maxW||430,rdD:{bw:rdBW,bh:rdBH,W:W,H:H}};postMessage({id:d.id,rot:0,w:col.F.w,h:col.F.h,pitch:col.pitch});}",
    "else if(d.cmd==='orient'){var st=COLS[d.key],G2=rotG(st.rawG,d.rotK),col2=buildCol(G2,st.pitch,st.maxW);st.col=col2;st.rot=d.rotK*90;postMessage({id:d.id,rot:st.rot,w:col2.F.w,h:col2.F.h,pitch:col2.pitch});}",
    "else if(d.cmd==='flip180'){var st2=COLS[d.key],Gf=rotG(st2.rawG,((Math.round((st2.rot||0)/90)+2)%4)),colf=buildCol(Gf,st2.pitch,st2.maxW);st2.col=colf;st2.rot=((st2.rot||0)+180)%360;var stsF=cutStrips(colf.F,colf.m,colf.pitch,d.nSt||2),trF=[];stsF.forEach(function(s){trF.push(s.g.buffer,s.bmp.buffer);});delete COLS[d.key];stsF.forEach(function(s){s.rdC=colf.rdT;s.rdRot=st2.rot;s.rdD=st2.rdD;});postMessage({id:d.id,rot:st2.rot,strips:stsF},trF);}",
    "else if(d.cmd==='cut'){var st3=COLS[d.key];if(!st3||!st3.col){postMessage({id:d.id,strips:[]});return;}var sts=cutStrips(st3.col.F,st3.col.m,st3.col.pitch,d.nSt||2),tr=[];sts.forEach(function(s){tr.push(s.g.buffer,s.bmp.buffer);});sts.forEach(function(s){s.rdC=st3.col.rdT;s.rdRot=st3.rot||0;s.rdD=st3.rdD;});if(!d.keep)delete COLS[d.key];postMessage({id:d.id,strips:sts},tr);}",
    "else if(d.cmd==='gray'){var bm2=d.bm;if(bm2.width<2||bm2.height<2){bm2.close();postMessage({id:d.id,g:new Uint8ClampedArray(1),w:1,h:1});return;}var mxP=d.maxPx||14000000,k2=Math.min(1,Math.sqrt(mxP/(bm2.width*bm2.height))),W2=Math.max(1,Math.round(bm2.width*k2)),H2=Math.max(1,Math.round(bm2.height*k2)),cv2=new OffscreenCanvas(W2,H2),cx2=cv2.getContext('2d',{willReadFrequently:true});cx2.drawImage(bm2,0,0,W2,H2);bm2.close();var G3=toGray(cx2.getImageData(0,0,W2,H2));postMessage({id:d.id,g:G3.g,w:G3.w,h:G3.h},[G3.g.buffer]);}",
    "else if(d.cmd==='drop'){delete COLS[d.key];postMessage({id:d.id,ok:1});}",
    "}catch(err){postMessage({id:d.id,err:String(err&&err.message||err)});}}"
  ].join('\n');

  function canFastPrep() {
    return CFG.fast !== 0 && !orientImpl && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof root.createImageBitmap === 'function';
  }
  function ensurePrepPool() {
    if (PW || !canFastPrep()) return PW;
    PW = [];
    var hc = (root.navigator && navigator.hardwareConcurrency) || 4, n = Math.min(3, Math.max(1, hc >> 1)), url;
    try { url = URL.createObjectURL(new Blob([PREP_SRC], { type: 'text/javascript' })); } catch (e) { PW = null; return null; }
    for (var i = 0; i < n; i++) {
      try {
        var w = new Worker(url), P0 = { w: w, cb: {}, dead: 0 };
        (function (P) {
          w.onmessage = function (e) { var m = e.data, c = P.cb[m.id]; delete P.cb[m.id]; if (c) { if (m.err) c[1](new Error(m.err)); else c[0](m); } };
          w.onerror = function () { P.dead = 1; for (var k in P.cb) P.cb[k][1](new Error('prep-err')); P.cb = {}; };
        })(P0);
        PW.push(P0);
      } catch (e) {}
    }
    try { URL.revokeObjectURL(url); } catch (e) {}
    if (!PW.length) PW = null;
    return PW;
  }
  function callPW(P, msg, transfer) {
    var id = ++prepSeq; msg.id = id;
    return new Promise(function (res, rej) { P.cb[id] = [res, rej]; P.w.postMessage(msg, transfer || []); });
  }

  /* 檔案選入佇列時即刻背景解碼＋裁紙拉直（WeakMap 依 File 快取，不影響 UI 狀態） */
  function startPrepFile(file, slotIdx) {
    if (!canFastPrep() || !file) return null;
    if (prepCache && prepCache.has(file)) return prepCache.get(file);
    var pws = ensurePrepPool(); if (!pws || !pws.length) return null;
    var P = pws[(slotIdx || 0) % pws.length]; if (P.dead) return null;
    var key = 'k' + (++prepSeq), t0 = now();
    var pr = root.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) {
      var tBm = now() - t0, t1 = now();
      return callPW(P, { cmd: 'prep', key: key, bm: bm, pitch: CFG.pitch || 29, maxW: CFG.maxW || 430, maxSide: CFG.maxSide || 1850 }, [bm]).then(function (r) {
        return { P: P, key: key, r: r, decodeMs: tBm, segMs: now() - t1 };
      });
    });
    quiet(pr);
    if (prepCache) prepCache.set(file, pr);
    return pr;
  }
  function prewarmFiles(files) {
    try { warm(); (files || []).forEach(function (f, i) { startPrepFile(f, i); }); (files || []).forEach(function (f) { quiet(fileToGray(f)); }); } catch (e) {}
  }

  /* ---------- 相容性工具：fileToGray（支援背景 Worker 平行解碼＋WeakMap 快取，消除重複主執行緒解碼） / rotG / oScore ---------- */
  function fileToGrayMain(file, maxPx) {
    var MAXPX = maxPx || 14e6;
    var draw = function (src, w, h) {
      var k = Math.min(1, Math.sqrt(MAXPX / (w * h))), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
      var c = document.createElement('canvas'); c.width = W; c.height = H; var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, W, H);
      var G = I().toGray(x.getImageData(0, 0, W, H)); c.width = c.height = 1; return G;
    };
    function viaImg() { return new Promise(function (res, rej) { var u = URL.createObjectURL(file), im = new Image(); im.onload = function () { try { res(draw(im, im.naturalWidth, im.naturalHeight)); } catch (e) { rej(e); } URL.revokeObjectURL(u); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('image')); }; im.src = u; }); }
    if (root.createImageBitmap) return root.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) { var G = draw(bm, bm.width, bm.height); if (bm.close) bm.close(); return G; }).catch(function () { return viaImg(); });
    return viaImg();
  }
  function fileToGray(file) {
    if (file && typeof file === 'object' && grayCache && grayCache.has(file)) return grayCache.get(file);
    var MAXPX = 14e6, p = null;
    if (canFastPrep() && file) {
      var pws = ensurePrepPool();
      if (pws && pws.length) {
        var P = pws[(graySeq++) % pws.length];
        if (!P.dead) {
          p = root.createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bm) {
            return callPW(P, { cmd: 'gray', bm: bm, maxPx: MAXPX }, [bm]);
          }).catch(function () { return fileToGrayMain(file, MAXPX); });
        }
      }
    }
    if (!p) p = fileToGrayMain(file, MAXPX);
    if (file && typeof file === 'object' && grayCache) {
      p = p.catch(function (e) { if (grayCache) try { grayCache.delete(file); } catch (er) {} throw e; });
      grayCache.set(file, p);
    }
    return p;
  }
  function grayImg(G) {
    if (I().grayToBMP) return I().grayToBMP(G);
    var c = document.createElement('canvas'); c.width = G.w; c.height = G.h; var x = c.getContext('2d'), id = x.createImageData(G.w, G.h); I().toRGBA(G, id.data); x.putImageData(id, 0, 0); return c;
  }
  function rec(w, G, my, blocks) {
    var im = (G instanceof Uint8Array) ? G : grayImg(G);
    return track(w, im, blocks).then(function (r) { if (im.width) im.width = im.height = 1; if (my !== gen) throw CANCEL; return r; }, function (e) { if (im.width) im.width = im.height = 1; if (my !== gen) throw CANCEL; throw e; });
  }
  function rotG(G, k) {
    k = ((k % 4) + 4) % 4; if (!k) return G; var w = G.w, h = G.h, W = k % 2 ? h : w, H = k % 2 ? w : h, o = new Uint8ClampedArray(w * h), g = G.g, x, y;
    for (y = 0; y < h; y++) { var r = y * w; for (x = 0; x < w; x++) { var nx, ny; if (k === 1) { nx = h - 1 - y; ny = x; } else if (k === 2) { nx = w - 1 - x; ny = h - 1 - y; } else { nx = y; ny = w - 1 - x; } o[ny * W + nx] = g[r + x]; } }
    return { g: o, w: W, h: H };
  }
  function oScore(t) { return 2 * (t.match(/\d{1,2}\s?[:;]\s?\d{2}\s?[.,]\s?\d{2}/g) || []).length + (t.match(/\d{1,2}[.,]\d{2}\s*\//g) || []).length + 2 * (t.match(/Subtot|Total|Match|Qualif|Target|Pistol|Rifle/gi) || []).length; }
  var orientImpl = null;
  function autoOrient(G, ws, my) {
    if (orientImpl) return orientImpl(G, ws, function (w, g) { return rec(w, g, my); }, { rotG: rotG, oScore: oScore, I: I() });
    var order = G.w > G.h ? [3, 1, 0, 2] : [0, 2, 3, 1], tried = [], i = 0, best = -1, bk = 0, TH = 8, w = ws[0];
    function probe(k) { var R = rotG(G, k), c = I().crop(R, R.w * 0.1, R.h * 0.35, R.w * 0.9, R.h * 0.65); if (Math.max(c.w, c.h) > 700) c = I().resize(c, 700 / Math.max(c.w, c.h));
      return rec(w, c, my).then(function (r) { var s = oScore(r.data.text || ''); tried.push([k * 90, s]); return s; }); }
    function next() { if (i >= order.length) return Promise.resolve({ k: bk, tried: tried }); var k = order[i++]; return probe(k).then(function (s) { if (s > best) { best = s; bk = k; } return s >= TH ? { k: bk, tried: tried } : next(); }); }
    return next();
  }

  /* ---------- 高速單波次流程（Fast Single-Wave + 精準單行補讀與 Paddle 覆核） ---------- */
  function runFast(files, opt) {
    var prog = opt.onProgress || function () {}, nf = files.length, base0 = opt.imgBase || 0, my = gen, t0 = now();
    var T = { decode: 0, orient: 0, segment: 0, ocr: 0, total: 0 }, info = { workers: 0, images: [] }, passes = [];
    var chk = function () { if (my !== gen || (opt.cancelled && opt.cancelled())) throw CANCEL; };
    prog(0.03, 'load');
    var nW = nWorkers(); info.workers = nW;
    var poolP = getPool(nW); quiet(poolP);
    var prepsP = Promise.all(files.map(function (f, i) { return startPrepFile(f, i); })); quiet(prepsP);

    return Promise.all([poolP, prepsP]).then(function (initRes) {
      chk();
      var ws = initRes[0], preps = initRes[1];
      prog(0.12, 'read');
      // 橫拍照片：用 2 個 worker 平行讀 420px 中心小塊決定 90° 或 270°（約 45 ms）
      var tOri0 = now();
      return Promise.all(preps.map(function (pr, idx) {
        T.decode += pr.decodeMs; T.segment += pr.segMs;
        if (pr.r.empty) return { P: pr.P, key: pr.key, empty: 1, rot: 0, w: 1, h: 1, pitch: 28 };
        if (!pr.r.needOrient) return { P: pr.P, key: pr.key, rot: pr.r.rot || 0, w: pr.r.w, h: pr.r.h, pitch: pr.r.pitch };
        return Promise.all([
          rec(ws[(idx * 2) % ws.length], pr.r.b3, my, false),
          rec(ws[(idx * 2 + 1) % ws.length], pr.r.b1, my, false)
        ]).then(function (rs) {
          var s3 = oScore(rs[0].data.text || ''), s1 = oScore(rs[1].data.text || ''), rotK = s1 > s3 ? 1 : 3, tSeg2 = now();
          return callPW(pr.P, { cmd: 'orient', key: pr.key, rotK: rotK }).then(function (r2) {
            T.segment += now() - tSeg2;
            return { P: pr.P, key: pr.key, rot: r2.rot, w: r2.w, h: r2.h, pitch: r2.pitch };
          });
        });
      })).then(function (cols) {
        chk();
        T.orient += now() - tOri0;
        // 依各照片行數比例配平切段數，總段數 ≤ nW，確保單一波次全部同時讀完！
        var counts = cols.map(function (c) { return c.empty ? 0 : 1; });
        var linesEst = cols.map(function (c) { return c.empty ? 0 : Math.max(1, c.h / Math.max(10, c.pitch)); });
        var cap = nf === 1 ? Math.min(nW, Math.max(2, Math.ceil(linesEst[0] / 8))) : nW;
        while (counts.reduce(function (a, b) { return a + b; }, 0) < cap) {
          var bi = -1, bLoad = -1;
          for (var i = 0; i < nf; i++) {
            if (cols[i].empty) continue;
            var ld = linesEst[i] / counts[i];
            if (ld > bLoad && linesEst[i] / (counts[i] + 1) >= 4.5) { bLoad = ld; bi = i; }
          }
          if (bi < 0) break;
          counts[bi]++;
        }
        var tCut0 = now();
        return Promise.all(cols.map(function (c, i) {
          if (c.empty) return { strips: [] };
          return callPW(c.P, { cmd: 'cut', key: c.key, nSt: counts[i], keep: 1 });
        })).then(function (cutRes) {
          chk();
          T.segment += now() - tCut0;
          var jobs = [], resByImg = cols.map(function (c, i) {
            var sts = cutRes[i].strips || [];
            info.images.push({ img: base0 + i, w: c.w, h: c.h, rot: c.rot, parts: 'strips:' + sts.length });
            sts.forEach(function (s, gi) { jobs.push({ localImg: i, img: base0 + i, gi: gi, G: { g: s.g, w: s.w, h: s.h }, bmp: s.bmp, area: s.w * s.h }); });
            return { n: sts.length, txt: new Array(sts.length), arr: new Array(sts.length), mns: new Array(sts.length), geo: new Array(sts.length), G: sts.map(function (s) { return { g: s.g, w: s.w, h: s.h }; }), rdT: sts.map(function (s) { return { C: s.rdC || null, S: s.rdT || null, rot: s.rdRot || 0, D: s.rdD || null }; }) };
          });
          if (!jobs.length) return [];
          jobs.sort(function (a, b) { return b.area - a.area; });
          var tOcr0 = now(), qi = 0, done = 0, A = root.WRSiusArrow, RR = root.WRSiusReread;
          function lane(w) {
            chk();
            if (qi >= jobs.length) return Promise.resolve();
            var jb = jobs[qi++];
            return rec(w, jb.bmp, my, true).then(function (r) {
              var O = resByImg[jb.localImg], tx = r.data.text || '';
              O.txt[jb.gi] = tx;
              if (A && A.CFG.on) { try { O.arr[jb.gi] = A.extract(jb.G, r.data); } catch (e) { O.arr[jb.gi] = null; } }
              if (RR && RR.CFG.on) {
                try { var g0 = RR.lineGeo(r.data); O.geo[jb.gi] = g0; O.mns[jb.gi] = RR.minusHints(jb.G, g0); } catch (e) { O.mns[jb.gi] = null; }
              }
              done++; prog(Math.min(0.82, 0.14 + 0.68 * done / jobs.length), 'read');
              return lane(w);
            });
          }
          return Promise.all(ws.map(lane)).then(function () {
            T.ocr += now() - tOcr0;
            // 檢查是否有倒拍（180°）：整張 oScore === 0 且非空白小圖 → 自動翻 180° 重切重讀
            var flips = [];
            cols.forEach(function (c, i) {
              if (c.empty || c.h < 80) return;
              var fullTx = resByImg[i].txt.join('\n');
              if (oScore(fullTx) === 0) flips.push(i);
            });
            var flipP = !flips.length ? Promise.resolve() : Promise.all(flips.map(function (i) {
              var c = cols[i], tF0 = now();
              return callPW(c.P, { cmd: 'flip180', key: c.key, nSt: counts[i] }).then(function (fr) {
                var sts = fr.strips || [], O = resByImg[i];
                info.images[i].rot = fr.rot;
                O.G = sts.map(function (s) { return { g: s.g, w: s.w, h: s.h }; });
                O.rdT = sts.map(function (s) { return { C: s.rdC || null, S: s.rdT || null, rot: s.rdRot || 0, D: s.rdD || null }; });
                return Promise.all(sts.map(function (s, gi) {
                  var Gf = O.G[gi];
                  return rec(ws[(i * 2 + gi) % ws.length], s.bmp, my, true).then(function (r) {
                    O.txt[gi] = r.data.text || '';
                    if (A && A.CFG.on) try { O.arr[gi] = A.extract(Gf, r.data); } catch (e) { O.arr[gi] = null; }
                    if (RR && RR.CFG.on) try { var g1 = RR.lineGeo(r.data); O.geo[gi] = g1; O.mns[gi] = RR.minusHints(Gf, g1); } catch (e) {}
                  });
                })).then(function () { T.ocr += now() - tF0; });
              });
            }));
            return flipP.then(function () {
              // 釋放 worker 端保留的欄位快取
              cols.forEach(function (c, i) { if (!c.empty && flips.indexOf(i) < 0) quiet(callPW(c.P, { cmd: 'drop', key: c.key })); });
              chk();
              // 組裝第一波 passes，同時記錄每一行目前所屬試射／正式段落供 Paddle 單行覆核帶入標題
              var stripSec = cols.map(function () { return []; });
              resByImg.forEach(function (O, i) {
                if (!O.n) return;
                var lines = [], arrows = [], minus = [], anyM = false, curSec = null;
                var rowG = []; ROWS[base0 + i] = rowG; // rd/sius-row-wr：每一行在長條圖上的位置（給第二次確認只切那一行）
                O.txt.forEach(function (tx, gi) {
                  var ls = String(tx || '').split('\n'), la = O.arr[gi], lm = O.mns[gi], secAt = new Array(ls.length);
                  ls.forEach(function (l, li) {
                    rowG.push({ G: O.G[gi], b: O.geo[gi] && O.geo[gi][li] ? O.geo[gi][li].bbox : null, rdT: O.rdT ? O.rdT[gi] : null, rdText: l });
                    if (/qual\s*[il1]?\s*f/i.test(l)) curSec = 'Q';
                    else if (/\b[mhn]atch\b/i.test(l) && !/\d\.\d/.test(l)) curSec = 'M';
                    else if (/sub\s*t[o0]t|subtota/i.test(l)) curSec = 'M';
                    secAt[li] = curSec;
                    lines.push(l);
                    arrows.push(la && la[li] || null);
                    minus.push(lm && lm[li] || null);
                    if (lm && lm[li]) anyM = true;
                  });
                  stripSec[i][gi] = secAt;
                });
                var ps = { img: base0 + i, kind: 'strips', lines: lines, lineArrows: arrows };
                if (anyM) ps.lineMinus = minus;
                passes.push(ps);
              });

              // 第二階段：物理／代數／箭頭／字元信心度精準篩選可疑行
              var V3 = root.WRSiusV3, m, ck;
              try {
                m = X().merge((opt.basePasses || []).concat(passes), { targetId: opt.targetId });
                ck = V3 ? V3.check(m) : X().check(m);
              } catch (e) { m = null; ck = null; }
              if (!m || !ck || !RR || !RR.CFG.on) return;

              var isPistol = m.targetId === 'ap10' || !!m.intSheet;
              var suspectTimes = {}, suspectNums = {}, anySuspect = false;
              ck.rows.forEach(function (r) {
                var q = m.shots[r.i], o = q && q.ocr;
                if (!q) return;
                var badRow = r.status === 'bad' || (CFG.rrNear !== 0 && r.status === 'near') || r.missing || r.orange || (r.diff != null && r.diff > 0) || r.innerOk === false || r.arrowWarn || r.tWarn ||
                  (o && (o.xyFix || o.decXY || o.arrowBad || o.scoreWins || o.tFix));
                // 單次讀到的發若有箭頭（即使只有 1 票）與座標方向矛盾，也排入第二階段覆核！
                if (!badRow && o && o.arw && o.arw.dir && A && q.x != null && q.y != null && !A.compat(q.x, q.y, o.arw.dir)) badRow = true;
                if (badRow) {
                  anySuspect = true;
                  if (q.t) suspectTimes[q.t] = 1;
                  var kn = q.pn != null ? q.pn : q.n;
                  if (kn != null) suspectNums[kn] = 1;
                }
              });
              ck.series.forEach(function (s) {
                if (s.status === 'bad') {
                  anySuspect = true;
                  s.rows.forEach(function (ri) { var q = m.shots[ri]; if (q && q.t) suspectTimes[q.t] = 1; if (q && q.n != null) suspectNums[q.n] = 1; });
                }
              });

              var confThr = isPistol ? 93.5 : 89.5;
              var rrJobs = [];
              resByImg.forEach(function (O, i) {
                for (var gi = 0; gi < O.n; gi++) {
                  var tx = O.txt[gi], geo = O.geo[gi], G0 = O.G[gi];
                  if (!geo || !G0) continue;
                  var ls = String(tx || '').split('\n'), lineSet = {};
                  ls.forEach(function (l, li) {
                    for (var st in suspectTimes) if (l.indexOf(st) >= 0) { lineSet[li] = 1; return; }
                    if (anySuspect) {
                      var mNum = l.match(/^\s*\|?\s*(\d{1,2})\b/);
                      if (mNum && suspectNums[+mNum[1]]) lineSet[li] = 1;
                    }
                  });
                  var cs = [];
                  try { cs = RR.plan(G0, tx, geo, I(), { lineSet: lineSet, confThr: confThr, zoom: 1.8 }); } catch (e) { cs = []; }
                  cs.forEach(function (c) {
                    rrJobs.push({ img: base0 + i, G: c.G, bmp: I().grayToBMP(c.G), preArrows: c.preArrows });
                  });
                }
              });

              if (!rrJobs.length) return Promise.resolve();

              info.reread = rrJobs.length;
              var tS2 = now(), rqi = 0, rrOut = new Array(rrJobs.length);
              function rrLane(w) {
                chk();
                if (rqi >= rrJobs.length) return Promise.resolve();
                var idx = rqi++, jb = rrJobs[idx];
                return rec(w, jb.bmp, my, true).then(function (r) {
                  var ls = String(r.data.text || '').split('\n'), ar = null;
                  if (A && A.CFG.on) { try { ar = A.extract(jb.G, r.data); } catch (e) { ar = null; } }
                  if ((!ar || !ar.some(Boolean)) && jb.preArrows && jb.preArrows.length) {
                    ar = ls.map(function (l, li) { return /\d{1,2}\s*[:;.,]\s*\d{2}/.test(l) ? (jb.preArrows[Math.min(li, jb.preArrows.length - 1)] || jb.preArrows[0]) : null; });
                  }
                  rrOut[idx] = { img: jb.img, lines: ls, lineArrows: ar };
                  return rrLane(w);
                });
              }
              return Promise.all(ws.map(rrLane)).then(function () {
                rrOut.forEach(function (o) {
                  if (!o) return;
                  var ps = { img: o.img, kind: 'rr2x', lines: o.lines };
                  if (o.lineArrows) ps.lineArrows = o.lineArrows;
                  passes.push(ps);
                });
                T.ocr += now() - tS2;
              });
            });
          });
        });
      });
    }).then(function () {
      T.total = now() - t0;
      for (var kk in T) T[kk] = Math.round(T[kk]);
      prog(1, 'done');
      return { passes: passes, n: nf, timing: T, info: info };
    });
  }

  /* rd/sius-row-wr：第二次確認只讀切準的那一行。passes 裡 kind:'strips' 那一張的第 li 行 → 從快路線自己的長條灰階圖照 Tesseract 行框裁出單行（上下各留 35% 行高） */
  var ROWS = {};
  function rowCrop(img, li, pad) {
    var R = ROWS[img], e = R && R[li]; if (!e || !e.b || !e.G || !e.G.g || e.G.g.length < e.G.w * e.G.h) return null;
    var G = e.G, b = e.b, h = Math.max(4, b.y1 - b.y0), p = h * (pad != null ? pad : 0.35), y0 = Math.max(0, Math.floor(b.y0 - p)), y1 = Math.min(G.h, Math.ceil(b.y1 + p));
    var x0 = Math.max(0, Math.floor(b.x0 - h)), x1 = Math.min(G.w, Math.ceil(b.x1 + h)), w = x1 - x0, hh = y1 - y0; if (w < 8 || hh < 6) return null;
    var o = new Uint8ClampedArray(w * hh); for (var y = 0; y < hh; y++) o.set(G.g.subarray((y0 + y) * G.w + x0, (y0 + y) * G.w + x1), y * w);
    return { g: o, w: w, h: hh };
  }
  function rowsClear() { ROWS = {}; }
  /* rd/sius-v346：只給逐發紀錄用——快路線長條圖上每一行的 Tesseract 行框＋該長條圖反推回原始照片所需的變換參數（只讀，不改辨識） */
  function rowLines() {
    var out = {};
    Object.keys(ROWS).forEach(function (img) {
      out[img] = (ROWS[img] || []).map(function (e, li) {
        var b = e && e.b ? { x0: e.b.x0, y0: e.b.y0, x1: e.b.x1, y1: e.b.y1 } : null;
        return { li: li, b: b, text: e && e.rdText != null ? String(e.rdText) : '', T: e && e.rdT ? e.rdT : null, gw: e && e.G ? e.G.w : null, gh: e && e.G ? e.G.h : null };
      });
    });
    return out;
  }

  /* ---------- 傳統備用流程（自訂 orientImpl 或不支援 OffscreenCanvas 的舊環境） ---------- */
  function wantArrows(kind) { var A = root.WRSiusArrow; return !!(A && A.CFG.on && /^strips/.test(kind)); }
  function readAll(ws, jobs, tick, opt, my) {
    var out = jobs.map(function (j) { return new Array(j.parts.length); }), arr = jobs.map(function (j) { return new Array(j.parts.length); }), mns = jobs.map(function (j) { return new Array(j.parts.length); }), q = [], qi = 0, RR = root.WRSiusReread;
    jobs.forEach(function (j, ji) { j.parts.forEach(function (g, gi) { q.push([ji, gi, g.w * g.h]); }); });
    q.sort(function (a, b) { return b[2] - a[2] || a[0] - b[0] || a[1] - b[1]; });
    function lane(w) {
      if (my !== gen || (opt.cancelled && opt.cancelled())) return Promise.reject(CANCEL);
      if (qi >= q.length) return Promise.resolve();
      var it = q[qi++], J = jobs[it[0]], G = J.parts[it[1]], wa = wantArrows(J.kind);
      return rec(w, G, my, wa).then(function (r) {
        var tx = r.data.text || ''; out[it[0]][it[1]] = tx;
        if (wa) { try { arr[it[0]][it[1]] = root.WRSiusArrow.extract(G, r.data, { debug: !!root.__arrDbg }); } catch (e) { arr[it[0]][it[1]] = null; } }
        if (wa && RR && RR.CFG.on) { try { var geo = RR.lineGeo(r.data); mns[it[0]][it[1]] = RR.minusHints(G, geo); if (opt.keepGeo && J.kind === 'strips') (opt.geo = opt.geo || []).push({ img: J.img, gi: it[1], G: G, text: tx, geo: geo }); } catch (e) { mns[it[0]][it[1]] = null; } }
        tick(); return lane(w);
      });
    }
    return Promise.all(ws.map(lane)).then(function () {
      return out.map(function (a, ji) {
        var text = a.join('\n'), la = null, lm = null;
        if (wantArrows(jobs[ji].kind)) { la = []; lm = []; var anyM = false; a.forEach(function (tx, gi) { var n = String(tx).split('\n').length, A = arr[ji][gi], M = mns[ji][gi]; for (var i = 0; i < n; i++) { la.push(A && A[i] || null); lm.push(M && M[i] || null); if (M && M[i]) anyM = true; } }); if (!anyM) lm = null; }
        return { text: text, arrows: la, minus: lm };
      });
    });
  }
  function prepOne(file, ws, my) {
    var Tp = { decode: 0, orient: 0, segment: 0 }, ta = now(), G;
    return fileToGray(file).then(function (g) {
      if (my !== gen) throw CANCEL; G = g; Tp.decode = now() - ta;
      return Promise.resolve(ws).then(function (ws2) {
        if (my !== gen) throw CANCEL; var tb = now();
        return autoOrient(G, ws2, my).then(function (o) {
          if (my !== gen) throw CANCEL; Tp.orient = now() - tb;
          var tc = now(); if (o.k) G = rotG(G, o.k);
          var pl = I().plan2(G, { v: CFG }); Tp.segment = now() - tc;
          return { G: G, o: o, pl: pl, T: Tp };
        });
      });
    });
  }
  function prep(file) { if (canFastPrep()) { startPrepFile(file, 0); return null; } var my = gen, p = prepOne(file, getPool(nWorkers()), my); quiet(p); return p; }

  function run(files, opt) {
    if (!(opt && opt.basePasses && opt.basePasses.length) && !(opt && opt.imgBase)) ROWS = {};
    opt = opt || {};
    if (canFastPrep() && !opt.pre) return runFast(files, opt);
    var prog = opt.onProgress || function () {}, nf = files.length, base0 = opt.imgBase || 0, my = gen, t0 = now();
    var T = { decode: 0, orient: 0, segment: 0, ocr: 0, total: 0 }, info = { workers: 0, images: [] }, passes = [], grays = [];
    var done = 0, total = 1; function tick() { done++; prog(Math.min(0.99, 0.1 + 0.88 * done / Math.max(1, total)), 'read'); }
    var chk = function () { if (my !== gen || (opt.cancelled && opt.cancelled())) throw CANCEL; };
    prog(0.02, 'load');
    var nW = nWorkers(); info.workers = nW;
    var poolP = getPool(nW); quiet(poolP);
    var jobs = [], k = 0, p0 = nf ? (opt.pre || prepOne(files[0], poolP, my)) : null; if (p0) quiet(p0);
    function prepLoop(ws) {
      if (k >= nf) { if (opt.onPlanned) try { opt.onPlanned(); } catch (e) {} return Promise.resolve(); }
      chk(); var idx = k++;
      var pp = idx === 0 ? p0 : prepOne(files[idx], ws, my);
      return pp.then(function (P) {
        chk(); var G = P.G, pl = P.pl; T.decode += P.T.decode; T.orient += P.T.orient; T.segment += P.T.segment; grays[idx] = G;
        info.images.push({ img: base0 + idx, w: G.w, h: G.h, rot: P.o.k * 90, tried: P.o.tried, parts: pl.passes.map(function (p) { return p.kind + ':' + p.parts.length; }).join(' ') });
        pl.passes.forEach(function (p, pk) { if (opt.light && pk > 0) return; jobs.push({ img: base0 + idx, kind: p.kind, parts: p.parts }); });
      }).then(function () { return prepLoop(ws); });
    }
    var RR = root.WRSiusReread, ropt = { cancelled: opt.cancelled, keepGeo: !!(RR && RR.CFG.on), geo: [] };
    return poolP.then(function (ws) {
      chk(); prog(0.08, 'read');
      var reread = function () {
        var G0 = ropt.geo; ropt.geo = []; if (!RR || !RR.CFG.on || !G0.length) return;
        G0.sort(function (a, b) { return a.img - b.img || a.gi - b.gi; });
        var tm = now(), jobs2 = [];
        G0.forEach(function (g) { var cs = []; try { cs = RR.plan(g.G, g.text, g.geo, I(), { focus: opt.focus || null }); } catch (e) { cs = []; } cs.forEach(function (c) { jobs2.push({ img: g.img, kind: 'rr2x', parts: [c.G] }); }); });
        if (!jobs2.length) return;
        total += jobs2.length; info.reread = jobs2.length;
        return readAll(ws, jobs2, tick, { cancelled: opt.cancelled }, my).then(function (ts3) { ts3.forEach(function (t, ji) { passes.push({ img: jobs2[ji].img, kind: 'rr2x', lines: t.text.split('\n') }); }); T.ocr += now() - tm; });
      };
      return prepLoop(ws).then(function () {
        chk(); total = 0; jobs.forEach(function (j) { total += j.parts.length; });
        var td = now();
        return readAll(ws, jobs, tick, ropt, my).then(function (ts) {
          ts.forEach(function (t, ji) { var ps = { img: jobs[ji].img, kind: jobs[ji].kind, lines: t.text.split('\n') }; if (t.arrows) ps.lineArrows = t.arrows; if (t.minus) ps.lineMinus = t.minus; passes.push(ps); });
          jobs = null; T.ocr += now() - td;
          var need = false; try { var m = X().merge((opt.basePasses || []).concat(passes), { targetId: opt.targetId }), ck = X().check(m); need = ck.bad > 0 || ck.rows.some(function (r) { return r.missing; }); } catch (e) { need = false; }
          if (need) return reread();
          ropt.geo = [];
        });
      });
    }).then(function () {
      grays = null; ropt.geo = []; T.total = now() - t0; for (var kk in T) T[kk] = Math.round(T[kk]); prog(1, 'done');
      return { passes: passes, n: nf, timing: T, info: info };
    }, function (e) { grays = null; jobs = null; ropt.geo = []; if (my !== gen || (opt.cancelled && opt.cancelled())) throw CANCEL; throw e; });
  }

  root.WRSiusX = {
    run: run, prep: prep, warm: warm, prewarmFiles: prewarmFiles, stop: stop, nWorkers: nWorkers, getPool: getPool, track: track, grayImg: grayImg, clearGrayCache: clearGrayCache, fileToGray: fileToGray, rowCrop: rowCrop, rowsClear: rowsClear, rowLines: rowLines, rotG: rotG, oScore: oScore,
    merge: function (p, o) { return X().merge(p, o); }, check: function (m) { return X().check(m); },
    setOrient: function (f) { orientImpl = f; }, CFG: CFG
  };
})(typeof window !== 'undefined' ? window : this);
