/*!
 * WRbeta 身分入口頁｜液態金屬背景 bg-metal.js  v1.0（handoff-v1，2026-12-10）
 * 來源：carbon2 定稿（White 2026-12-10 核可）。著色器參數與 carbon2 完全相同，請勿單獨改數值。
 *
 * v1.1（v4.3.0）：14 個顏色常數改成 uniform（uF0…uShT）；mount 的 opts.palette 給各佈景主題的顏色（沒給＝簡約亮色＝v1.0 原值）；api.setPalette(p) 可在開著時換色。
 *   著色器的運算、參數、30fps、0.7 倍解析度、背景暫停、減少動態、?nogl=1 都沒動。
 *
 * 用法：
 *   var bg = WRBgMetal.mount(document.querySelector('.wr-bg'), {
 *     parallaxEl: document.querySelector('.wr-entry'), // 讀這個元素 inline style 的 --px / --py（-0.5～0.5）
 *     fps: 30,            // 上限，預設 30
 *     dprMin: 1.5, dprMax: 2.0,  // 畫布解析度倍率夾在此範圍（太低會糊，carbon2 已驗證）
 *     scale: 'auto'       // 'auto'＝低階機（deviceMemory≤3 或 CPU 核心≤4）自動乘 0.7；也可給數字
 *   });
 *   bg.ok()      // true＝WebGL 運作中；false＝已改用 CSS 備援
 *   bg.pause(true/false)  bg.destroy()
 *
 * 網址參數（測試用）：?nogl=1 強制 CSS 備援；?fps=24；?scale=0.6
 * prefers-reduced-motion: reduce → 只畫一張靜態畫面（T_BASE），不跑動畫迴圈。
 * 分頁切到背景（document.hidden）時自動暫停。WebGL context lost → 自動切 CSS 備援。
 */
(function(global){
'use strict';
var VS='attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}';
var FS=[
'#ifdef GL_FRAGMENT_PRECISION_HIGH',
'precision highp float;',
'#else',
'precision mediump float;',
'#endif',
'uniform vec2 res;',
'uniform float t;',
'uniform vec2 par;',
'uniform vec3 uF0,uF1,uH1,uC1,uC2,uC3,uRim,uEdge,uFloor,uBnc,uPl0,uPl1,uPlr,uShT;',
'',
'float gblob(vec2 q,vec2 c,vec2 r,float rot,float w){',
' vec2 d=q-c;',
' float ca=cos(rot),sa=sin(rot);',
' vec2 u=vec2(d.x*ca+d.y*sa,-d.x*sa+d.y*ca)/r;',
' return w*exp(-dot(u,u));',
'}',
'',
'float field(vec2 p,float tt){',
' vec2 w=0.030*vec2(sin(p.y*2.5+tt*0.35),cos(p.x*2.8-tt*0.30))',
'       +0.013*vec2(cos(p.x*4.3-p.y*3.0+tt*0.52),sin(p.y*3.8+p.x*2.9-tt*0.44));',
' vec2 q=p+w;',
' float f=0.0;',
' f+=gblob(q,vec2(0.79+0.06*sin(tt*0.29+0.3),0.42+0.05*cos(tt*0.23+0.2)),vec2(0.240,0.195),0.28+0.26*sin(tt*0.20),1.08);',
' f+=gblob(q,vec2(0.61+0.06*cos(tt*0.36+1.1),0.53+0.06*sin(tt*0.27+0.8)),vec2(0.180,0.150),-0.38+0.28*cos(tt*0.24),0.80);',
' f+=gblob(q,vec2(0.15+0.08*sin(tt*0.25+1.9),1.02+0.08*cos(tt*0.21+1.1)),vec2(0.250,0.205),-0.22+0.25*cos(tt*0.18),1.10);',
' f+=gblob(q,vec2(0.39+0.09*cos(tt*0.31+0.5),1.10+0.08*sin(tt*0.24+2.3)),vec2(0.195,0.158),0.36+0.24*sin(tt*0.22),0.80);',
' f+=gblob(q,vec2(0.80+0.07*cos(tt*0.24+3.4),1.49+0.08*sin(tt*0.20+0.7)),vec2(0.250,0.208),0.22+0.24*sin(tt*0.17),1.08);',
' f+=gblob(q,vec2(0.59+0.09*sin(tt*0.28+1.6),1.60+0.08*cos(tt*0.31+2.4)),vec2(0.180,0.150),-0.30+0.25*cos(tt*0.23),0.76);',
' f+=gblob(q,vec2(0.34+0.11*cos(tt*0.27+4.0),1.96+0.06*sin(tt*0.22+2.9)),vec2(0.245,0.190),-0.18+0.22*sin(tt*0.19),1.06);',
' f+=gblob(q,vec2(0.54+0.10*sin(tt*0.33+0.9),1.90+0.07*cos(tt*0.29+1.5)),vec2(0.175,0.148),0.25+0.22*cos(tt*0.21),0.76);',
' return f;',
'}',
'',
'float hfn(vec2 p,float tt,float f){',
' float s=max(f-0.44,0.0);',
' float u=1.0-exp(-s*2.50);',
' float dome=sqrt(u+0.000289)-0.017;',
' float rip=0.020*sin(p.x*6.6+p.y*5.0-tt*0.72)+0.015*cos(p.x*4.8-p.y*7.4+tt*0.56)+0.008*sin((p.x-p.y)*9.2+tt*0.86);',
' return 0.228*dome+0.094*s+rip*smoothstep(0.0,0.35,u);',
'}',
'',
'vec3 aces(vec3 x){',
' return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0);',
'}',
'',
'void main(){',
' vec2 uv=gl_FragCoord.xy/res;',
' uv.y=1.0-uv.y;',
' float asp=res.y/res.x;',
' vec2 p=vec2(uv.x,uv.y*asp)-par*0.040;',
'',
' float gp=smoothstep(0.0,1.0,uv.y*0.82+uv.x*0.18);',
' vec3 plane=mix(uPl0,uPl1,gp);',
' float rl=clamp(1.0-0.50*length(uv-vec2(0.24,0.16)),0.0,1.0);',
' plane+=uPlr*rl;',
'',
' float e=0.0030;',
' float f0=field(p,t);',
' float fx1=field(p+vec2(e,0.0),t),fx0=field(p-vec2(e,0.0),t);',
' float fy1=field(p+vec2(0.0,e),t),fy0=field(p-vec2(0.0,e),t);',
' vec2 gf=vec2(fx1-fx0,fy1-fy0)/(2.0*e);',
' float gfl=max(length(gf),0.08);',
' float d=(0.44-f0)/gfl;',
'',
' float hx1=hfn(p+vec2(e,0.0),t,fx1),hx0=hfn(p-vec2(e,0.0),t,fx0);',
' float hy1=hfn(p+vec2(0.0,e),t,fy1),hy0=hfn(p-vec2(0.0,e),t,fy0);',
' vec2 dh=vec2(hx1-hx0,hy1-hy0)/(2.0*e);',
' vec3 N=normalize(vec3(-dh.x,-dh.y,1.0));',
' vec3 V=normalize(vec3(-par.x*0.28,-par.y*0.28,1.0));',
' float ndv=clamp(dot(N,V),0.0,1.0);',
' vec3 R=reflect(-V,N);',
'',
' float fres=pow(max(1.0-ndv,0.0001),3.8);',
' vec3 F=mix(uF0,uF1,fres);',
'',
' vec3 L1=normalize(vec3(-0.46,-0.58,0.67));',
' vec3 L2=normalize(vec3(0.24,-0.72,0.65));',
' vec3 L3=normalize(vec3(0.62,0.52,0.59));',
' float rl1=dot(R,L1),rl2=dot(R,L2),rl3=dot(R,L3);',
'',
' float sky=0.56+0.62*smoothstep(-0.55,0.75,rl1*0.75+rl2*0.35);',
' float skystep=smoothstep(0.20,0.31,rl1*0.65+rl2*0.55)*0.36;',
' float rib=smoothstep(-0.18,0.45,sin(R.y*4.3-R.x*3.0+R.z*2.2))*0.44;',
' float E=sky+skystep+rib;',
'',
' float sl=1.0-N.z;',
' float iring=smoothstep(0.15,0.34,sl)*(1.0-smoothstep(0.52,0.71,sl));',
' float saz=smoothstep(-0.10,0.45,R.x*0.60+R.y*0.80);',
' float dseam=smoothstep(0.08,0.155,rl1)*(1.0-smoothstep(0.175,0.26,rl1))*smoothstep(0.06,0.36,sl)*0.60;',
' float dkm=clamp(iring*saz*1.25+dseam*1.2,0.0,0.97);',
' E*=1.0-dkm*0.82;',
'',
' float otaper=smoothstep(-0.001,-0.0085,d);',
' float trim=smoothstep(0.48,0.80,sl)*otaper;',
' E+=trim*(1.12+0.70*smoothstep(-0.2,0.7,rl3));',
'',
' vec3 T1=normalize(vec3(-L1.y,L1.x,0.0));',
' vec3 B1=cross(L1,T1);',
' float u1=dot(R,T1),v1=dot(R,B1);',
' float b1=length(vec2(u1/0.56,(v1-0.11*u1*u1+0.03)/0.115));',
' float pos1=step(0.0,rl1);',
' float sb1h=(1.0-smoothstep(0.55,1.45,b1))*pos1;',
' float sb1c=(1.0-smoothstep(0.71,0.96,b1))*pos1;',
' float b1s=length(vec2((u1-0.05)/0.43,(v1-0.11*u1*u1-0.22)/0.048));',
' float sb2c=(1.0-smoothstep(0.60,0.96,b1s))*pos1*0.84;',
'',
' vec3 T3=normalize(vec3(-L3.y,L3.x,0.0));',
' vec3 B3=cross(L3,T3);',
' float u3=dot(R,T3),v3=dot(R,B3);',
' float b3=length(vec2(u3/0.36,(v3+0.03)/0.066));',
' float sb3c=(1.0-smoothstep(0.60,0.96,b3))*step(0.0,rl3)*0.94;',
'',
' float litd=smoothstep(-0.20,0.60,-(N.x*0.55+N.y*0.72));',
' float lrim=smoothstep(0.62,0.90,sl)*litd*otaper*1.25;',
'',
' vec3 hdr=(E+uH1*sb1h)*F',
'         +uC1*sb1c',
'         +uC2*sb2c',
'         +uC3*sb3c',
'         +uRim*lrim;',
' vec3 mcol=pow(max(aces(hdr),vec3(0.0001)),vec3(1.0/2.2));',
'',
' float men=(1.0-smoothstep(0.0,0.0062,-d))*(0.44+0.48*(1.0-litd));',
' mcol=mix(mcol,uEdge,men*0.60);',
' float dclamp=smoothstep(0.0,0.12,dot(mcol,vec3(0.30,0.50,0.20)));',
' mcol=mix(uFloor,mcol,dclamp);',
'',
' float fsh=field(p-vec2(0.009,0.015),t);',
' float dsh=(0.44-fsh)/gfl;',
' float csh=smoothstep(0.028,-0.006,dsh);',
' float aosh=smoothstep(0.011,0.0,d);',
' float sht=clamp(csh*0.30+aosh*0.24,0.0,0.42);',
' float bnc=smoothstep(0.045,0.0,d)*smoothstep(-0.006,0.020,dsh);',
' vec3 pcol=plane*(1.0-uShT*sht)+uBnc*bnc*0.048;',
'',
' float aa=1.35/res.x;',
' float mask=smoothstep(aa,-aa,d);',
' vec3 col=mix(pcol,mcol,mask);',
' gl_FragColor=vec4(clamp(col,0.0,1.0),1.0);',
'}'
].join('\n');
var T_BASE=12.6;
var KEYS=['uF0','uF1','uH1','uC1','uC2','uC3','uRim','uEdge','uFloor','uBnc','uPl0','uPl1','uPlr','uShT'];
var LIGHT={uF0:[1.06,0.08,0.012],uF1:[1.0,0.38,0.14],uH1:[1.6,1.25,0.9],uC1:[6.4,6.0,5.4],uC2:[3.2,2.7,2.1],uC3:[2.8,1.7,0.85],uRim:[1.6,1.15,0.72],uEdge:[0.19,0.05,0.015],uFloor:[0.29,0.102,0.031],uBnc:[0.95,0.4,0.11],uPl0:[0.97,0.952,0.923],uPl1:[0.929,0.899,0.855],uPlr:[0.014,0.012,0.01],uShT:[0.24,0.31,0.38]};
function qp(name){var m=new RegExp('[?&]'+name+'=([^&#]+)').exec(location.search);return m?decodeURIComponent(m[1]):null;}

function mount(host,opts){
  opts=opts||{};
  var cv=document.createElement('canvas');cv.className='wr-metal';cv.setAttribute('aria-hidden','true');
  var fb=document.createElement('div');fb.className='wr-metal-fb';fb.hidden=true;fb.setAttribute('aria-hidden','true');
  fb.innerHTML='<i class="o1"></i><i class="o2"></i><i class="o3"></i><i class="o4"></i>';
  host.appendChild(cv);host.appendChild(fb);

  var reduce=global.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fps=+(qp('fps')||opts.fps||30);
  var dprMin=opts.dprMin!=null?opts.dprMin:1.5, dprMax=opts.dprMax!=null?opts.dprMax:2.0;
  var scale=qp('scale')!=null?+qp('scale'):opts.scale;
  if(scale==null||scale==='auto'){
    var low=(navigator.deviceMemory&&navigator.deviceMemory<=3)||(navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=4);
    scale=low?0.7:1;
  }
  var pel=opts.parallaxEl||host;
  var gl=null,U={},ok=false,paused=false,raf=0,T0=null,lastDraw=-1e9,dead=false;

  function useFallback(){ok=false;cv.style.display='none';fb.hidden=false;if(raf)cancelAnimationFrame(raf);raf=0;}
  function init(){
    if(/[?&]nogl=1/.test(location.search)||opts.noGL)return false;
    try{gl=cv.getContext('webgl',{antialias:false,depth:false,stencil:false,alpha:false,powerPreference:'low-power'})||cv.getContext('experimental-webgl',{antialias:false,depth:false,stencil:false,alpha:false});}catch(e){gl=null;}
    if(!gl)return false;
    function sh(tp,s){var o=gl.createShader(tp);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)){console.warn('[bg-metal]',gl.getShaderInfoLog(o));return null;}return o;}
    var v=sh(gl.VERTEX_SHADER,VS),f=sh(gl.FRAGMENT_SHADER,FS);if(!v||!f)return false;
    var prog=gl.createProgram();gl.attachShader(prog,v);gl.attachShader(prog,f);gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS))return false;
    gl.useProgram(prog);
    var b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    var a=gl.getAttribLocation(prog,'a');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
    U.res=gl.getUniformLocation(prog,'res');U.t=gl.getUniformLocation(prog,'t');U.par=gl.getUniformLocation(prog,'par');
    KEYS.forEach(function(k){U[k]=gl.getUniformLocation(prog,k);});setPal(opts.palette);
    cv.addEventListener('webglcontextlost',function(e){e.preventDefault();if(dead)return;useFallback();});
    return true;
  }
  function setPal(p){
    if(!gl)return;p=p||{};
    KEYS.forEach(function(k){var v=p[k]||LIGHT[k];if(U[k])gl.uniform3f(U[k],v[0],v[1],v[2]);});
  }
  function syncSize(){
    if(!ok)return;
    var r=host.getBoundingClientRect();
    var d=Math.min(Math.max(global.devicePixelRatio||1,dprMin),dprMax)*scale;
    var w=Math.max(2,Math.round((r.width||390)*d)),h=Math.max(2,Math.round((r.height||844)*d));
    if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}
    gl.viewport(0,0,w,h);gl.uniform2f(U.res,w,h);
  }
  function drawAt(tt){
    if(!ok)return;
    var px=parseFloat(pel.style.getPropertyValue('--px'))||0,py=parseFloat(pel.style.getPropertyValue('--py'))||0;
    gl.uniform1f(U.t,tt);gl.uniform2f(U.par,px,py);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  function frame(now){
    raf=0;if(!ok||dead)return;
    if(T0===null)T0=now;
    if(now-lastDraw>=1000/fps-2){lastDraw=now;drawAt((now-T0)/1000+T_BASE);}
    if(!paused)raf=requestAnimationFrame(frame);
  }
  function start(){if(ok&&!reduce&&!paused&&!raf)raf=requestAnimationFrame(frame);}

  ok=init();
  if(!ok)useFallback();
  else{syncSize();drawAt(T_BASE);start();}
  if(reduce)fb.classList.add('is-static');

  var ro=global.ResizeObserver?new ResizeObserver(function(){if(ok){syncSize();drawAt(reduce?T_BASE:((T0==null?0:(performance.now()-T0)/1000)+T_BASE));}}):null;
  function onResize(){if(ok){syncSize();if(reduce)drawAt(T_BASE);}}
  function onVisibility(){api.pause(document.hidden);}
  if(ro)ro.observe(host);else addEventListener('resize',onResize);
  document.addEventListener('visibilitychange',onVisibility);

  var api={
    ok:function(){return ok;},
    pause:function(p){paused=!!p;if(paused){if(raf)cancelAnimationFrame(raf);raf=0;}else start();},
    setPalette:function(p){if(ok){setPal(p);api.redraw();}},
    redraw:function(){if(ok)drawAt(reduce?T_BASE:((T0==null?0:(performance.now()-T0)/1000)+T_BASE));},
    destroy:function(){dead=true;if(raf)cancelAnimationFrame(raf);if(ro)ro.disconnect();else removeEventListener('resize',onResize);document.removeEventListener('visibilitychange',onVisibility);try{var lc=gl&&gl.getExtension('WEBGL_lose_context');if(lc)lc.loseContext();}catch(e){}cv.remove();fb.remove();}
  };
  return api;
}
/* v1.2（v4.7.2）prewarm()：用 1×1 隱形畫布先把這支 shader 編譯＋連結（有 KHR_parallel_shader_compile 就不卡主執行緒），畫一個點讓驅動真的編完，然後把 context 釋放。
 * 目的：進入選手頁／各入口頁真的 mount 時，瀏覽器的 shader 程式快取已經有了，不用再編一次。外觀不變（mount 的參數、解析度、fps 都沒動）。回傳 Promise（只給測試看，失敗也 resolve）。 */
var warmP=null;
function prewarm(){
  if(warmP)return warmP;
  warmP=new Promise(function(res){
    var t0=performance.now(),cv=null,gl=null,lc=null,done=false;
    function fin(ok){
      if(done)return;done=true;
      try{if(lc)lc.loseContext();}catch(e){}
      cv=null;gl=null;res({ok:ok,ms:Math.round(performance.now()-t0)});
    }
    try{
      if(/[?&]nogl=1/.test(location.search)||(global.matchMedia&&global.matchMedia('(prefers-reduced-motion: reduce)').matches))return res({ok:false,ms:0,skip:true});
      cv=document.createElement('canvas');cv.width=1;cv.height=1;
      gl=cv.getContext('webgl',{antialias:false,depth:false,stencil:false,alpha:false,powerPreference:'low-power'})||cv.getContext('experimental-webgl',{antialias:false,depth:false,stencil:false,alpha:false});
      if(!gl)return fin(false);
      lc=gl.getExtension('WEBGL_lose_context');
      var par=gl.getExtension('KHR_parallel_shader_compile');
      var v=gl.createShader(gl.VERTEX_SHADER);gl.shaderSource(v,VS);gl.compileShader(v);
      var f=gl.createShader(gl.FRAGMENT_SHADER);gl.shaderSource(f,FS);gl.compileShader(f);
      var p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);
      var tries=0;
      (function wait(){
        if(done)return;
        try{ // 雙子 PR #41 第 1 則：非同步輪詢裡的 WebGL 呼叫拋錯時也要收尾，Promise 不會永遠 pending
        var ready=par?gl.getProgramParameter(p,par.COMPLETION_STATUS_KHR):true;
        if(!ready&&++tries<400)return void setTimeout(wait,16);
        try{
          if(gl.getProgramParameter(p,gl.LINK_STATUS)){
            gl.useProgram(p);var b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
            gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
            var a=gl.getAttribLocation(p,'a');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
            var u=gl.getUniformLocation(p,'res');if(u)gl.uniform2f(u,1,1);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
            gl.deleteBuffer(b);
          }
          gl.deleteProgram(p);gl.deleteShader(v);gl.deleteShader(f);
        }catch(e){}
        fin(true);
        }catch(e){fin(false);}
      })();
    }catch(e){fin(false);}
  });
  return warmP;
}
global.WRBgMetal={mount:mount,prewarm:prewarm,version:'1.2.0'};
})(window);
