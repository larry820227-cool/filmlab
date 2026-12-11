/* ════════════════════════════════════════
   FILM LAB 共用調色引擎 engine.js（v6.3 起）
   手機版 /filmlab/ 與電腦版 /filmlab/pro/ 共用，兩邊的設定碼互通。
   這裡只放「算圖」：濾鏡資料、調色、LUT、GPU、質感、邊框、管線、設定碼、LUT 包載入。
   不碰畫面（沒有 DOM 元素、沒有按鈕）；需要通知畫面的地方走 FL_HOOKS。
   一般 <script>（非 module）：裡面的函式/變數就是全域，介面程式直接呼叫。
   ⚠ 改了這個檔：兩個 index.html 引用的 engine.js?v= 都要加一，兩個 sw.js 的 CACHE 也要加一。
════════════════════════════════════════ */

/* 引擎所在資料夾（從 /pro/ 載入時，luts.zip 仍指向網站根目錄那份） */
const FL_BASE = (document.currentScript && document.currentScript.src) ? new URL('.', document.currentScript.src).href : './';
/* 介面掛上來的回呼：gpuLost(contextLost) — GPU 停用時通知介面更新標示／重畫 */
const FL_HOOKS = { gpuLost: null };

const BASIC = [
  { id:'strength', name:'濾鏡強度', min:0, max:100, def:100, unit:'%' },
  { id:'exp',      name:'曝光',     min:-50, max:50, def:0 },
  { id:'contrast', name:'對比',     min:-50, max:50, def:0 },
  { id:'sat',      name:'飽和度',   min:-50, max:50, def:0 },
  { id:'temp',     name:'色溫（藍↔黃）', min:-50, max:50, def:0 },
  { id:'tint',     name:'色調（綠↔洋紅）', min:-50, max:50, def:0 },
];
const FILM = [
  { id:'fade',  name:'褪色抬黑', min:0, max:100, def:0 },
  { id:'bloom', name:'高光光暈', min:0, max:100, def:0 },
  { id:'soft',  name:'柔焦',     min:0, max:100, def:0 },
  { id:'leak',  name:'漏光',     min:0, max:100, def:0, dice:true },
  { id:'grain', name:'顆粒',     min:0, max:100, def:20 },
  { id:'dust',  name:'灰塵刮痕', min:0, max:100, def:0 },
  { id:'vig',   name:'暗角',     min:0, max:100, def:15 },
];

const PRESETS = [
  { type:'preset', id:'okinawa', name:'沖繩夏日', desc:'青色海・褪色復古', stripe:'#3ba8a0',
    curve:[[0,26],[60,66],[128,138],[200,210],[255,244]], baseSat:0.88,
    shadowTint:[0,7,10], highTint:[4,3,0], wb:[0.985,1.005,1.02],
    hueShift:{ blueToTeal:0.5 },
    sliders:{ fade:45, bloom:30, soft:20, grain:30, dust:15, vig:10, temp:-6, contrast:-8 } },
  { type:'preset', id:'expired', name:'過期負片', desc:'重光暈・白霧感', stripe:'#c8b98f',
    curve:[[0,34],[64,84],[128,150],[192,214],[255,250]], baseSat:0.78,
    shadowTint:[3,4,5], highTint:[8,6,2], wb:[1.02,1.00,0.99],
    sliders:{ fade:60, bloom:70, soft:45, leak:35, grain:35, dust:25, vig:5, temp:8, tint:2, contrast:-14, exp:8 } },
  { type:'preset', id:'darkroom', name:'底片寫真', desc:'柔霧・灰塵・青空', stripe:'#7fb3c8',
    curve:[[0,30],[56,62],[128,140],[200,214],[255,248]], baseSat:0.92,
    shadowTint:[0,6,9], highTint:[6,4,1], wb:[1.00,1.005,1.015],
    hueShift:{ blueToTeal:0.35 },
    sliders:{ fade:50, bloom:45, soft:40, grain:40, dust:45, vig:8, temp:-3, contrast:-6 } },
  { type:'preset', id:'chrome60', name:'正片暖調', desc:'濃郁紅・柔光暈', stripe:'#c23b2a',
    curve:[[0,12],[52,44],[128,138],[204,220],[255,250]], baseSat:1.18,
    shadowTint:[4,2,0], highTint:[8,5,1], wb:[1.035,1.00,0.965],
    sliders:{ fade:25, bloom:40, soft:35, grain:25, dust:10, vig:12, temp:10, tint:3, contrast:4 } },
  { type:'preset', id:'cneg', name:'CLASSIC NEG', desc:'SUPERIA 街拍負片', stripe:'#4f7d5f',
    curve:[[0,14],[52,38],[128,132],[204,216],[255,246]], baseSat:0.88,
    shadowTint:[0,5,8], highTint:[8,3,0], wb:[1.02,1.00,0.98],
    hueShift:{ greenToTeal:0.35 },
    sliders:{ fade:18, bloom:12, soft:8, grain:28, vig:14, contrast:6 } },
  { type:'preset', id:'cc', name:'CLASSIC CHROME', desc:'低飽和紀實', stripe:'#7d8288',
    curve:[[0,8],[56,44],[128,128],[200,208],[255,246]], baseSat:0.80,
    shadowTint:[0,3,6], highTint:[4,2,0], wb:[0.99,1.00,1.01],
    hueShift:{ redDesat:0.12 },
    sliders:{ fade:10, bloom:6, grain:22, vig:14, temp:-2, contrast:4 } },
  { type:'preset', id:'nneg', name:'NOSTALGIC NEG', desc:'琥珀懷舊', stripe:'#b3782f',
    curve:[[0,20],[64,68],[128,136],[200,212],[255,246]], baseSat:0.95,
    shadowTint:[3,4,6], highTint:[10,5,0], wb:[1.03,1.00,0.97],
    sliders:{ fade:28, bloom:22, soft:15, leak:15, grain:26, dust:8, vig:12, temp:8, tint:2, contrast:-4 } },
  { type:'preset', id:'acros', name:'ACROS', desc:'黑白深邃', stripe:'#2c2e30',
    curve:[[0,4],[48,32],[128,132],[208,222],[255,255]], baseSat:0,
    shadowTint:[0,0,0], highTint:[0,0,0], wb:[1,1,1], bw:true, redFilter:true,
    sliders:{ fade:12, bloom:15, soft:5, grain:45, dust:20, vig:20, contrast:8 } },
];
/* v7.6「原圖」：不套任何底片色（曲線、飽和、色偏、顆粒、暗角全部是 0），曝光/對比等手動調整照樣有用。新照片預設用它 */
const ORIGINAL_FILM = { type:'preset', id:'none', name:'原圖', desc:'不套濾鏡', stripe:'#8f8a80',
  curve:[[0,0],[255,255]], linear:true, baseSat:1, shadowTint:[0,0,0], highTint:[0,0,0], wb:[1,1,1], sliders:{ grain:0, vig:0 } };
const LUTS = [];
function allFilms(){ return [ORIGINAL_FILM, ...PRESETS, ...LUTS]; }
function findFilm(id){ return allFilms().find(f=>f.id===id); }

/* ── 種子隨機（漏光/灰塵位置固定，不會調滑桿就亂跳） ── */
function mulberry32(seed){
  return function(){
    seed|=0; seed=seed+0x6D2B79F5|0;
    let t=Math.imul(seed^seed>>>15,1|seed);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return ((t^t>>>14)>>>0)/4294967296;
  };
}

/* ════════════════════════════════════════
   FILM LAB v6.0 調色引擎（Lightroom 式）
   光線：亮部/陰影/白色/黑色/自然飽和度
   曲線：RGB + 紅綠藍分通道（單調三次曲線）
   混色：8 色相 × 色相/飽和度/明度（OKLCh 空間）
   分級：陰影/中間調/亮部 三色輪 + 混合/平衡
   細節：清晰度/紋理/去朦朧（局部對比）
   全域調整會先「烘焙」成一顆 33³ 3D LUT，
   所以參數再多，每個像素也只要查一次表。
════════════════════════════════════════ */
const HSL_BANDS=[
  {id:'red',    name:'紅',  rgb:[1,0,0]},
  {id:'orange', name:'橙',  rgb:[1,.5,0]},
  {id:'yellow', name:'黃',  rgb:[1,1,0]},
  {id:'green',  name:'綠',  rgb:[0,1,0]},
  {id:'aqua',   name:'青',  rgb:[0,1,1]},
  {id:'blue',   name:'藍',  rgb:[0,0,1]},
  {id:'purple', name:'紫',  rgb:[.5,0,1]},
  {id:'magenta',name:'洋紅',rgb:[1,0,1]},
];
function defaultGrade(){
  const hsl={}; HSL_BANDS.forEach(b=>hsl[b.id]=[0,0,0]);
  const id=()=>[[0,0],[255,255]];
  return { hi:0, sh:0, wh:0, bl:0, vib:0, clar:0, tex:0, dehaze:0, cce:0, fxb:0,
    curve:{rgb:id(), r:id(), g:id(), b:id()},
    hsl, cg:{ sh:[220,0,0], mid:[40,0,0], hi:[45,0,0], blend:50, bal:0 } };
}
/* 舊照片/舊設定碼沒有 grade → 補齊；新版多的欄位也補齊 */
function normGrade(g){
  const d=defaultGrade();
  if(!g||typeof g!=='object') return d;
  ['hi','sh','wh','bl','vib','clar','tex','dehaze','cce','fxb'].forEach(k=>{ if(typeof g[k]==='number') d[k]=g[k]; });
  if(g.curve) ['rgb','r','g','b'].forEach(k=>{
    const c=g.curve[k];
    if(Array.isArray(c)&&c.length>=2) d.curve[k]=c.map(p=>[+p[0],+p[1]]).sort((a,b)=>a[0]-b[0]);
  });
  if(g.hsl) HSL_BANDS.forEach(b=>{ const v=g.hsl[b.id]; if(Array.isArray(v)&&v.length===3) d.hsl[b.id]=v.map(Number); });
  if(g.cg){
    ['sh','mid','hi'].forEach(z=>{ const v=g.cg[z]; if(Array.isArray(v)&&v.length===3) d.cg[z]=v.map(Number); });
    if(typeof g.cg.blend==='number') d.cg.blend=g.cg.blend;
    if(typeof g.cg.bal==='number') d.cg.bal=g.cg.bal;
  }
  return d;
}
function G(st){ if(!st.grade||!st.grade.curve) st.grade=normGrade(st.grade); return st.grade; }
function curveIsIdentity(c){ return c.length===2 && c[0][0]===0&&c[0][1]===0&&c[1][0]===255&&c[1][1]===255; }
function gradeGlobalNeutral(g){
  if(!g) return true;
  if(g.wh||g.bl||g.vib||g.cce||g.fxb) return false;
  for(const k of ['rgb','r','g','b']) if(!curveIsIdentity(g.curve[k])) return false;
  for(const b of HSL_BANDS){ const v=g.hsl[b.id]; if(v[0]||v[1]||v[2]) return false; }
  for(const z of ['sh','mid','hi']){ const v=g.cg[z]; if(v[1]||v[2]) return false; }
  return true;
}
function gradeDetailNeutral(g){ return !g || (!g.clar && !g.tex && !g.dehaze && !g.hi && !g.sh); }
function gradeNeutral(g){ return gradeGlobalNeutral(g) && gradeDetailNeutral(g); }

/* ── 色彩空間 ── */
const _S2L_T=new Float32Array(4097);
for(let i=0;i<=4096;i++){ const v=i/4096; _S2L_T[i]=v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4); }
function _s2l(v){
  if(v<=0) return v/12.92;
  if(v>=1) return Math.pow((v+0.055)/1.055,2.4);
  const x=v*4096, i=x|0; return _S2L_T[i]+(_S2L_T[i+1]-_S2L_T[i])*(x-i);
}
function _l2s(v){ return v<=0 ? 0 : v<=0.0031308 ? v*12.92 : 1.055*Math.pow(v,1/2.4)-0.055; }
function rgb2oklab(r,g,b){
  r=_s2l(r); g=_s2l(g); b=_s2l(b);
  const l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b);
  const m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b);
  const s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
  return [0.2104542553*l+0.7936177850*m-0.0040720468*s,
          1.9779984951*l-2.4285922050*m+0.4505937099*s,
          0.0259040371*l+0.7827717662*m-0.8086757660*s];
}
/* 回傳「線性」RGB（未截斷），方便判斷是否超出色域 */
function oklab2lin(L,a,b){
  const l_=L+0.3963377774*a+0.2158037573*b;
  const m_=L-0.1055613458*a-0.0638541728*b;
  const s_=L-0.0894841775*a-1.2914855480*b;
  const l=l_*l_*l_, m=m_*m_*m_, s=s_*s_*s_;
  return [ 4.0767416621*l-3.3077115913*m+0.2309699292*s,
          -1.2684380046*l+2.6097574011*m-0.3413193965*s,
          -0.0041960863*l-0.7034186147*m+1.7076147010*s];
}
function _inGamut(c){ const e=0.0005; return c[0]>=-e&&c[0]<=1+e&&c[1]>=-e&&c[1]<=1+e&&c[2]>=-e&&c[2]<=1+e; }
/* 超出色域時保留亮度與色相、只降彩度（避免硬截斷造成色偏） */
function oklab2rgbMapped(L,a,b,out){
  let c=oklab2lin(L,a,b);
  if(!_inGamut(c) && L>0 && L<1){
    let lo=0, hi=1;
    for(let i=0;i<10;i++){
      const mid=(lo+hi)/2;
      if(_inGamut(oklab2lin(L,a*mid,b*mid))) lo=mid; else hi=mid;
    }
    c=oklab2lin(L,a*lo,b*lo);
  }
  out[0]=Math.min(1,Math.max(0,_l2s(c[0])));
  out[1]=Math.min(1,Math.max(0,_l2s(c[1])));
  out[2]=Math.min(1,Math.max(0,_l2s(c[2])));
  return out;
}
function _hsv2rgb(h){ /* 色輪用：H 0-360，S=V=1 */
  h=((h%360)+360)%360/60;
  const x=1-Math.abs(h%2-1);
  return h<1?[1,x,0]:h<2?[x,1,0]:h<3?[0,1,x]:h<4?[0,x,1]:h<5?[x,0,1]:[1,0,x];
}
const _smooth=(a,b,x)=>{ const t=Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t); };

/* 8 個色相中心（以 OKLCh 色相角計，啟動時算一次） */
const HSL_CENTERS=HSL_BANDS.map(b=>{
  const [,a,bb]=rgb2oklab(...b.rgb);
  let h=Math.atan2(bb,a)*180/Math.PI; if(h<0)h+=360;
  return h;
});

/* ── 曲線：Fritsch–Carlson 單調三次插值，不會產生「回勾」 ── */
function curveTable(pts){
  const t=new Float32Array(256);
  const P=pts.slice().sort((a,b)=>a[0]-b[0]);
  const n=P.length, xs=P.map(p=>p[0]), ys=P.map(p=>p[1]);
  if(n<2){ for(let i=0;i<256;i++)t[i]=i/255; return t; }
  const d=[], m=new Array(n);
  for(let i=0;i<n-1;i++) d[i]=(ys[i+1]-ys[i])/Math.max(1e-6,xs[i+1]-xs[i]);
  m[0]=d[0]; m[n-1]=d[n-2];
  for(let i=1;i<n-1;i++) m[i]=(d[i-1]*d[i]<=0)?0:(d[i-1]+d[i])/2;
  for(let i=0;i<n-1;i++){
    if(d[i]===0){ m[i]=0; m[i+1]=0; continue; }
    const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b;
    if(s>9){ const tau=3/Math.sqrt(s); m[i]=tau*a*d[i]; m[i+1]=tau*b*d[i]; }
  }
  let seg=0;
  for(let x=0;x<256;x++){
    let y;
    if(x<=xs[0]) y=ys[0];
    else if(x>=xs[n-1]) y=ys[n-1];
    else{
      while(seg<n-2 && x>xs[seg+1]) seg++;
      const h=xs[seg+1]-xs[seg], u=(x-xs[seg])/h;
      const u2=u*u, u3=u2*u;
      y=(2*u3-3*u2+1)*ys[seg]+(u3-2*u2+u)*h*m[seg]+(-2*u3+3*u2)*ys[seg+1]+(u3-u2)*h*m[seg+1];
    }
    t[x]=Math.min(1,Math.max(0,y/255));
  }
  return t;
}
function _lookup(tab,v){ /* v: 0..1 浮點 */
  const x=Math.min(255,Math.max(0,v*255)), i=x|0, f=x-i;
  return i>=255 ? tab[255] : tab[i]+(tab[i+1]-tab[i])*f;
}

/* ── 光線：作用在 OKLab 亮度上的色調曲線（強制單調） ── */
/* v6.8：白色／黑色依「這支濾鏡實際的亮度範圍」作用（rg={lo,hi}，OKLab L）。
   以前固定只動 L<0.38 的暗部，但多數濾鏡會把黑色抬到 0.3 以上 → 黑色滑桿完全沒效果 */
function toneTable(g,rg){
  const N=1024, t=new Float32Array(N+1);
  const lo=rg?rg.lo:0, hi=rg?rg.hi:1, span=Math.max(0.25,hi-lo);
  const bA=g.bl<0?Math.max(0.12,lo*0.75):0.12, wA=g.wh>0?Math.max(0.12,(1-hi)*0.75):0.12;
  const bell=(x,c,w)=>{ const u=(x-c)/w; return u*u<1?(1-u*u)*(1-u*u):0; };
  let prev=0;
  for(let i=0;i<=N;i++){
    const L=i/N;
    let v=L;
    v+=g.bl/100*bA*(1-_smooth(lo,lo+0.4*span,L));
    v+=g.wh/100*wA*_smooth(hi-0.5*span,hi,L);
    v=Math.min(1,Math.max(0,v));
    if(v<prev) v=prev;            /* 不允許亮度反轉 */
    t[i]=prev=v;
  }
  return t;
}

/* ── 把全部全域調整烘焙成 3D LUT ── */
const GRADE_LUT_N=33, GRADE_LUT_FAST_N=17;
let GRADE_FAST=false;            /* 拖曳中：用較粗的 LUT 換速度，放開後自動補回 */
let _gradeLutKey='', _gradeLut=null;
function gradeKey(g){
  return JSON.stringify([g.wh,g.bl,g.vib,g.curve,g.hsl,g.cg,g.cce||0,g.fxb||0]);
}
/* 濾鏡輸出的亮度範圍（黑→白各跑一次濾鏡），給白色/黑色/分級當基準 */
const _frCache=new Map();
function filmRange(settings){
  if(!settings||!settings.opts) return null;
  const o=settings.opts, key=JSON.stringify([settings.filmId,o.strength,o.exp,o.contrast,o.sat,o.temp,o.tint,o.fade,o.rr?'rr'+LUTS.length:0]);
  const hit=_frCache.get(key); if(hit) return hit;
  const n=17, img=new ImageData(n,1), d=img.data;
  for(let i=0;i<n;i++){ const v=Math.round(i/(n-1)*255); d[i*4]=d[i*4+1]=d[i*4+2]=v; d[i*4+3]=255; }
  const f=findFilm(settings.filmId)||PRESETS[0];
  if(f.type==='lut') lutPixelPass(img,o,f); else presetPixelPass(img,f,o);
  let lo=1, hi=0;
  for(let i=0;i<n;i++){ const L=rgb2oklab(d[i*4]/255,d[i*4+1]/255,d[i*4+2]/255)[0]; if(L<lo)lo=L; if(L>hi)hi=L; }
  const r={lo:+Math.max(0,lo).toFixed(3), hi:+Math.min(1,hi).toFixed(3)};
  _frCache.set(key,r); if(_frCache.size>40) _frCache.delete(_frCache.keys().next().value);
  return r;
}
function bakeGradeLUT(g,N,rg){
  N=N||GRADE_LUT_N;
  const key=N+'|'+gradeKey(g)+'|'+(rg?rg.lo+','+rg.hi:'');
  if(key===_gradeLutKey && _gradeLut) return _gradeLut;
  const N1=N-1;
  const data=new Float32Array(N*N*N*3);
  const tone=toneTable(g,rg), toneOn=!!(g.wh||g.bl);
  const rLo=rg?rg.lo:0, rSpan=rg?Math.max(0.25,rg.hi-rg.lo):1;
  const cR=curveTable(g.curve.rgb), cr=curveTable(g.curve.r), cg_=curveTable(g.curve.g), cb=curveTable(g.curve.b);
  const curveOn=!['rgb','r','g','b'].every(k=>curveIsIdentity(g.curve[k]));
  const bands=HSL_BANDS.map(b=>g.hsl[b.id]);
  const hslOn=bands.some(v=>v[0]||v[1]||v[2]);
  /* 依色相角排序的中心，方便做循環內插 */
  const order=HSL_CENTERS.map((h,i)=>({h,i})).sort((a,b)=>a.h-b.h);
  const vib=g.vib/100;
  /* 分級：每個區域的色偏向量（用色輪上的顏色在 OKLab 的方向） */
  const zoneVec=z=>{
    const [hue,sat,lum]=g.cg[z];
    const [,a,b]=rgb2oklab(..._hsv2rgb(hue));
    const len=Math.hypot(a,b)||1;
    return {a:a/len*sat/100*0.05, b:b/len*sat/100*0.05, l:lum/100*0.12};
  };
  const zs=zoneVec('sh'), zm=zoneVec('mid'), zh=zoneVec('hi');
  const cgOn=['sh','mid','hi'].some(z=>g.cg[z][1]||g.cg[z][2]);
  const kC=(g.cce||0)/100, kB=(g.fxb||0)/100;
  const pivot=0.5-g.cg.bal/100*0.22;
  const width=0.12+g.cg.blend/100*0.36;
  const out=[0,0,0];
  let idx=0;
  for(let zi=0;zi<N;zi++)for(let yi=0;yi<N;yi++)for(let xi=0;xi<N;xi++){
    let r=xi/N1, gg=yi/N1, b=zi/N1;
    let lab;
    /* 0. v8.8 色彩效果／藍色色彩效果（富士相機的 Color Chrome Effect／FX Blue）：
       很飽和的顏色（紅黃綠、藍天）壓深一點、保住層次；膚色、灰色這種低彩度的不動 */
    if(kC||kB){
      lab=rgb2oklab(r,gg,b);
      const A=lab[1], B=lab[2], C=Math.hypot(A,B);
      let dl=0;
      if(kC) dl+=kC*0.075*_smooth(0.07,0.20,C)*_smooth(0.25,0.6,lab[0]);
      if(kB){ const u=(Math.atan2(B,A)+2.0)/0.55; dl+=kB*0.08*Math.exp(-u*u)*_smooth(0.025,0.10,C)*_smooth(0.3,0.7,lab[0]); }
      if(dl>0){ const cs=1+dl*0.9; oklab2rgbMapped(Math.max(0,lab[0]-dl),A*cs,B*cs,out); r=out[0]; gg=out[1]; b=out[2]; }
    }
    /* 1. 光線 */
    if(toneOn){
      lab=rgb2oklab(r,gg,b);
      const L=lab[0], Lt=tone[Math.min(1024,Math.max(0,Math.round(L*1024)))];
      const k=L>1e-4?Math.min(1.6,Math.max(0.6,Math.sqrt(Lt/L))):1;
      oklab2rgbMapped(Lt,lab[1]*k,lab[2]*k,out); r=out[0]; gg=out[1]; b=out[2];
    }
    /* 2. 曲線 */
    if(curveOn){
      r=_lookup(cR,r); gg=_lookup(cR,gg); b=_lookup(cR,b);
      r=_lookup(cr,r); gg=_lookup(cg_,gg); b=_lookup(cb,b);
    }
    if(hslOn||vib||cgOn){
      lab=rgb2oklab(r,gg,b);
      let L=lab[0], A=lab[1], B=lab[2];
      let C=Math.hypot(A,B), h=Math.atan2(B,A)*180/Math.PI; if(h<0)h+=360;
      let skin=0;
      /* 3. 混色 HSL */
      if(hslOn||vib){
        let j=order.length-1;
        for(let q=0;q<order.length;q++){ if(order[q].h<=h) j=q; }
        const lo=order[j], hiB=order[(j+1)%order.length];
        let span=hiB.h-lo.h; if(span<=0) span+=360;
        let dh=h-lo.h; if(dh<0) dh+=360;
        const t=_smooth(0,1,dh/span), w0=1-t, w1=t;
        const v0=bands[lo.i], v1=bands[hiB.i];
        skin=(lo.i===1?w0:0)+(hiB.i===1?w1:0);
        if(hslOn){
          const hv=w0*v0[0]+w1*v1[0], sv=w0*v0[1]+w1*v1[1], lv=w0*v0[2]+w1*v1[2];
          h+=hv/100*30;
          C*=Math.max(0,1+sv/100);
          L+=lv/100*0.16*Math.min(1,C/0.1);
        }
      }
      /* 自然飽和度：越不飽和的顏色加越多，膚色（橙）減半 */
      if(vib){
        const room=1-Math.min(1,C/0.2);
        C*=Math.max(0,1+vib*0.9*room*(1-0.5*skin));
      }
      const hr=h*Math.PI/180;
      A=C*Math.cos(hr); B=C*Math.sin(hr);
      /* 4. 顏色分級 */
      if(cgOn){
        const t=Math.min(1,Math.max(0,(L-rLo)/rSpan));   /* 分級區域也照濾鏡亮度範圍分 */
        const ws=1-_smooth(pivot-width,pivot+width*0.25,t);
        const wh=_smooth(pivot-width*0.25,pivot+width,t);
        const wm=Math.max(0,1-Math.pow((t-pivot)/(width*1.6),2));
        A+=zs.a*ws+zm.a*wm+zh.a*wh;
        B+=zs.b*ws+zm.b*wm+zh.b*wh;
        L+=zs.l*ws+zm.l*wm+zh.l*wh;
      }
      oklab2rgbMapped(Math.min(1,Math.max(0,L)),A,B,out); r=out[0]; gg=out[1]; b=out[2];
    }
    data[idx++]=r; data[idx++]=gg; data[idx++]=b;
  }
  _gradeLutKey=key; _gradeLut={size:N,data};
  return _gradeLut;
}

/* ── 套用 3D LUT（三線性內插） ── */
function gradePixelPass(imgData,g,rg){
  if(!g || gradeGlobalNeutral(g)) return imgData;
  const lut=bakeGradeLUT(g,GRADE_FAST?GRADE_LUT_FAST_N:GRADE_LUT_N,rg);
  const d=imgData.data, N=lut.size, NN=N*N, data=lut.data, N1=N-1, s=N1/255;
  for(let i=0;i<d.length;i+=4){
    const x=d[i]*s, y=d[i+1]*s, z=d[i+2]*s;
    const x0=x|0,y0=y|0,z0=z|0;
    const x1=x0<N1?x0+1:N1, y1=y0<N1?y0+1:N1, z1=z0<N1?z0+1:N1;
    const fx=x-x0,fy=y-y0,fz=z-z0, gx=1-fx,gy=1-fy,gz=1-fz;
    const i000=(z0*NN+y0*N+x0)*3, i100=(z0*NN+y0*N+x1)*3;
    const i010=(z0*NN+y1*N+x0)*3, i110=(z0*NN+y1*N+x1)*3;
    const i001=(z1*NN+y0*N+x0)*3, i101=(z1*NN+y0*N+x1)*3;
    const i011=(z1*NN+y1*N+x0)*3, i111=(z1*NN+y1*N+x1)*3;
    const w000=gx*gy*gz,w100=fx*gy*gz,w010=gx*fy*gz,w110=fx*fy*gz;
    const w001=gx*gy*fz,w101=fx*gy*fz,w011=gx*fy*fz,w111=fx*fy*fz;
    for(let c=0;c<3;c++){
      d[i+c]=(data[i000+c]*w000+data[i100+c]*w100+data[i010+c]*w010+data[i110+c]*w110
             +data[i001+c]*w001+data[i101+c]*w101+data[i011+c]*w011+data[i111+c]*w111)*255;
    }
  }
  return imgData;
}

/* ── 細節：清晰度 / 紋理 / 去朦朧
   三種模糊都從「調色後的底圖」取，CPU 與 GPU 用同一套公式，預覽＝輸出 ── */
const DETAIL_A=238, TONE_SIGMA=18;
/* 局部亮部/陰影：作用在「大範圍明暗」（底層）上的曲線，0-255 → 0-255，強制單調 */
let _ltKey='', _lt=null;
function localToneTable(g){
  const key=g.hi+','+g.sh;
  if(key===_ltKey) return _lt;
  const t=new Float32Array(256);
  const bell=(x,c,w)=>{ const u=(x-c)/w; return u*u<1?(1-u*u)*(1-u*u):0; };
  let prev=0;
  for(let i=0;i<256;i++){
    const L=i/255;
    let v=L+g.sh/100*0.24*bell(L,0.18,0.5)+g.hi/100*0.24*bell(L,0.82,0.5);
    v=Math.min(1,Math.max(0,v))*255;
    if(v<prev) v=prev;
    t[i]=prev=v;
  }
  _ltKey=key; _lt=t; return t;
}
function detailRadii(w,h){
  const long=Math.max(w,h);
  return { tone:Math.max(2,Math.round(long*0.03)),
           dehaze:Math.max(2,Math.round(long*0.045)),
           clar:  Math.max(2,Math.round(long*0.022)),
           tex:   Math.max(2,Math.round(long*0.0045)) };
}
function applyGradeDetail(canvas,g){
  if(!g || gradeDetailNeutral(g)) return;
  const w=canvas.width, h=canvas.height, R=detailRadii(w,h);
  const c=canvas.getContext('2d');
  const img=c.getImageData(0,0,w,h), d=img.data;
  const bl=f=>blurredData(canvas,f);
  const Bs=(g.hi||g.sh)?bl(R.tone):null, T=Bs?localToneTable(g):null;
  const Bd=g.dehaze?bl(R.dehaze):null, Bc=g.clar?bl(R.clar):null, Bt=g.tex?bl(R.tex):null;
  const A=DETAIL_A, kd=g.dehaze/100, kc=g.clar/100*0.9, kt=g.tex/100*0.8;
  const cl=v=>v<0?0:v>255?255:v;
  for(let i=0;i<d.length;i+=4){
    let r=d[i], gg=d[i+1], b=d[i+2];
    const Y0=0.299*r+0.587*gg+0.114*b;
    if(Bs){
      /* 底層＝模糊亮度，但在明暗交界（像素和模糊差很多）退回像素本身 → 不起光暈 */
      const Yb=0.299*Bs[i]+0.587*Bs[i+1]+0.114*Bs[i+2];
      const e=(Y0-Yb)/TONE_SIGMA, w=Math.exp(-e*e);
      const base=w*Yb+(1-w)*Y0;
      const bi=Math.min(254,base|0), bf=base-bi;
      const delta=T[bi]+(T[bi+1]-T[bi])*bf-base;
      if(Y0>10){ /* 亮度照比例、彩度只放大 k^0.6，陰影拉亮時顏色不會過飽和 */
        const k=Math.min(3,Math.max(0.4,(Y0+delta)/Y0)), kc2=Math.pow(k,0.6), Yn=Y0*k;
        r=Yn+(r-Y0)*kc2; gg=Yn+(gg-Y0)*kc2; b=Yn+(b-Y0)*kc2; }
      else{ r+=delta; gg+=delta; b+=delta; }
      r=cl(r); gg=cl(gg); b=cl(b);
    }
    if(Bd){
      const hz=Math.min(Bd[i],Bd[i+1],Bd[i+2])/A;
      if(kd>0){ const t=Math.max(0.38,1-kd*0.85*hz); r=(r-A)/t+A; gg=(gg-A)/t+A; b=(b-A)/t+A; }
      else{ const m=-kd*0.55*(0.35+0.65*(1-hz)); r+=(A-r)*m; gg+=(A-gg)*m; b+=(A-b)*m; }
      r=cl(r); gg=cl(gg); b=cl(b);
    }
    if(Bc){
      const Y=0.299*r+0.587*gg+0.114*b, u=Y/127.5-1, m=1-u*u;
      let dl=(Y0-(0.299*Bc[i]+0.587*Bc[i+1]+0.114*Bc[i+2]))*kc*m;
      dl=dl>40?40:dl<-40?-40:dl;
      r=cl(r+dl); gg=cl(gg+dl); b=cl(b+dl);
    }
    if(Bt){
      let dl=(Y0-(0.299*Bt[i]+0.587*Bt[i+1]+0.114*Bt[i+2]))*kt;
      dl=dl>40?40:dl<-40?-40:dl;
      r=cl(r+dl); gg=cl(gg+dl); b=cl(b+dl);
    }
    d[i]=r; d[i+1]=gg; d[i+2]=b;
  }
  c.putImageData(img,0,0);
}


/* ════════════════════════════════════════
   FILM LAB v6.1 GPU 預覽引擎（WebGL 1）
   1. 底片濾鏡＋調色 → 烘焙成一顆 52³ 合併 LUT（每格剛好是 8-bit 整數，0,5,10…255）
   2. GPU 每個像素查一次表（三線性內插）
   3. 清晰度/紋理/去朦朧 → 細節著色器（公式與 CPU 版相同）
   只用在「預覽」；下載輸出仍走 CPU 原路徑。任何錯誤自動退回 CPU。
════════════════════════════════════════ */
const GPU={ok:false, gl:null, canvas:null, maxTex:0, srcRef:null, lutRef:null, fails:0};
const CLUT_N=52;

let _clutKey='', _clut=null;
function combinedLutKey(settings){
  const o=settings.opts, g=settings.grade;
  return JSON.stringify([GRADE_FAST?1:0,settings.filmId,o.strength,o.exp,o.contrast,o.sat,o.temp,o.tint,o.fade,o.rr?'rr'+LUTS.length:0,
    g&&!gradeGlobalNeutral(g)?gradeKey(g):0]);
}
function getCombinedLUT(settings){
  const key=combinedLutKey(settings);
  if(key===_clutKey && _clut) return _clut;
  const N=CLUT_N, W=N*N, img=new ImageData(W,N), d=img.data, step=255/(N-1);
  for(let y=0;y<N;y++)for(let z=0;z<N;z++)for(let x=0;x<N;x++){
    const i=(y*W+z*N+x)*4;
    d[i]=Math.round(x*step); d[i+1]=Math.round(y*step); d[i+2]=Math.round(z*step); d[i+3]=255;
  }
  const f=findFilm(settings.filmId)||PRESETS[0], o=settings.opts;
  if(f.type==='lut') lutPixelPass(img,o,f); else presetPixelPass(img,f,o);
  if(settings.grade) gradePixelPass(img,settings.grade,filmRange(settings));
  _clutKey=key; _clut={img,key};
  return _clut;
}

const GPU_VS=`attribute vec2 p; varying vec2 uv;
void main(){ uv=vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position=vec4(p,0.0,1.0); }`;
const GPU_PREC=`#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
`;
const GPU_FS_LUT=GPU_PREC+`uniform sampler2D src; uniform sampler2D lut; uniform float N;
void main(){
  vec3 c=texture2D(src,uv).rgb;
  float s=c.b*(N-1.0); float z0=floor(s); float z1=min(z0+1.0,N-1.0); float f=s-z0;
  float W=N*N;
  vec2 xy=vec2(c.r*(N-1.0)+0.5, c.g*(N-1.0)+0.5);
  vec3 a=texture2D(lut,vec2((z0*N+xy.x)/W, xy.y/N)).rgb;
  vec3 b=texture2D(lut,vec2((z1*N+xy.x)/W, xy.y/N)).rgb;
  gl_FragColor=vec4(mix(a,b,f),1.0);
}`;
const GPU_FS_DETAIL=GPU_PREC+`uniform sampler2D base; uniform sampler2D bd; uniform sampler2D bc; uniform sampler2D bt;
uniform sampler2D bs; uniform sampler2D tt;
uniform float kd; uniform float kc; uniform float kt; uniform float ks;
float tone(float i){ vec4 p=texture2D(tt,vec2((i+0.5)/256.0,0.5)); return (p.r*65280.0+p.g*255.0)/256.0; }
float luma(vec3 c){ return dot(c,vec3(0.299,0.587,0.114)); }
void main(){
  vec3 b0=texture2D(base,uv).rgb*255.0; vec3 c=b0;
  float Y0=luma(b0);
  if(ks!=0.0){
    float Yb=luma(texture2D(bs,uv).rgb*255.0);
    float e=(Y0-Yb)/18.0; float w=exp(-e*e);
    float base=w*Yb+(1.0-w)*Y0;
    float bi=min(254.0,floor(base)); float bf=base-bi;
    float delta=mix(tone(bi),tone(bi+1.0),bf)-base;
    if(Y0>10.0){ float k=clamp((Y0+delta)/Y0,0.4,3.0); c=vec3(Y0*k)+(c-Y0)*pow(k,0.6); } else { c+=delta; }
    c=clamp(c,0.0,255.0);
  }
  if(kd!=0.0){
    vec3 h=texture2D(bd,uv).rgb*255.0; float hz=min(h.r,min(h.g,h.b))/238.0;
    if(kd>0.0){ float t=max(0.38,1.0-kd*0.85*hz); c=(c-238.0)/t+238.0; }
    else{ float m=-kd*0.55*(0.35+0.65*(1.0-hz)); c=c+(238.0-c)*m; }
    c=clamp(c,0.0,255.0);
  }
  if(kc!=0.0){
    float Y=luma(c); float u=Y/127.5-1.0; float m=1.0-u*u;
    float dl=clamp((Y0-luma(texture2D(bc,uv).rgb*255.0))*kc*m,-40.0,40.0);
    c=clamp(c+dl,0.0,255.0);
  }
  if(kt!=0.0){
    float dl=clamp((Y0-luma(texture2D(bt,uv).rgb*255.0))*kt,-40.0,40.0);
    c=clamp(c+dl,0.0,255.0);
  }
  gl_FragColor=vec4(c/255.0,1.0);
}`;

function gpuInit(){
  try{
    if(localStorage.getItem('flNoGPU')==='1') return false;
  }catch(e){}
  try{
    const cvs=document.createElement('canvas');
    const gl=cvs.getContext('webgl',{preserveDrawingBuffer:true,premultipliedAlpha:false,antialias:false,alpha:false})
          || cvs.getContext('experimental-webgl',{preserveDrawingBuffer:true,premultipliedAlpha:false,antialias:false,alpha:false});
    if(!gl) return false;
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog=fs=>{ const p=gl.createProgram();
      gl.attachShader(p,sh(gl.VERTEX_SHADER,GPU_VS)); gl.attachShader(p,sh(gl.FRAGMENT_SHADER,fs));
      gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    const tex=()=>{ const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));
      return t; };
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    const pLut=prog(GPU_FS_LUT), pDet=prog(GPU_FS_DETAIL);
    const U=(p,n)=>gl.getUniformLocation(p,n);
    Object.assign(GPU,{gl,canvas:cvs,pLut,pDet,
      t:{src:tex(),lut:tex(),base:tex(),bd:tex(),bc:tex(),bt:tex(),bs:tex(),tt:tex()},
      u:{lut:{src:U(pLut,'src'),lut:U(pLut,'lut'),N:U(pLut,'N')},
         det:{base:U(pDet,'base'),bd:U(pDet,'bd'),bc:U(pDet,'bc'),bt:U(pDet,'bt'),bs:U(pDet,'bs'),tt:U(pDet,'tt'),kd:U(pDet,'kd'),kc:U(pDet,'kc'),kt:U(pDet,'kt'),ks:U(pDet,'ks')}},
      maxTex:gl.getParameter(gl.MAX_TEXTURE_SIZE)});
    if(GPU.maxTex<CLUT_N*CLUT_N) return false;
    gl.bindTexture(gl.TEXTURE_2D,GPU.t.tt);   /* 色調表：精確取值，不內插 */
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    cvs.addEventListener('webglcontextlost',e=>{ e.preventDefault(); GPU.ok=false; if(FL_HOOKS.gpuLost) FL_HOOKS.gpuLost(true); });
    /* v8.6：顯示晶片被重置（存大圖記憶體不夠等）後瀏覽器會還原 → 重建，預覽回到 GPU（以前會一直停在很慢的 CPU 預覽） */
    cvs.addEventListener('webglcontextrestored',()=>{ if(GPU.canvas!==cvs) return; GPU.gl=null; GPU.srcRef=null; GPU.lutRef=null; GPU.ttKey=null; GPU.fails=0;
      if(gpuInit() && FL_HOOKS.gpuLost) FL_HOOKS.gpuLost(true); });
    GPU.ok=true;
    return true;
  }catch(err){
    console.warn('GPU 預覽停用：',err); GPU.ok=false; return false;
  }
}
function _gpuUpload(unit,t,source){
  const gl=GPU.gl; gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
}
function _gpuBind(unit,t){ const gl=GPU.gl; gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t); }

/* 回傳 true＝已把「調色後的影像」畫進 work（2D canvas）；false＝請走 CPU */
function gpuColor(srcCanvas,settings,work){
  if(!GPU.ok || !srcCanvas) return false;
  const w=srcCanvas.width, h=srcCanvas.height;
  if(w>GPU.maxTex||h>GPU.maxTex) return false;
  try{
    const gl=GPU.gl, glc=GPU.canvas;
    if(glc.width!==w||glc.height!==h){ glc.width=w; glc.height=h; }
    gl.viewport(0,0,w,h);
    if(GPU.srcRef!==srcCanvas){ _gpuUpload(0,GPU.t.src,srcCanvas); GPU.srcRef=srcCanvas; }
    const L=getCombinedLUT(settings);
    if(GPU.lutRef!==L){ _gpuUpload(1,GPU.t.lut,L.img); GPU.lutRef=L; }
    gl.useProgram(GPU.pLut);
    _gpuBind(0,GPU.t.src); _gpuBind(1,GPU.t.lut);
    gl.uniform1i(GPU.u.lut.src,0); gl.uniform1i(GPU.u.lut.lut,1); gl.uniform1f(GPU.u.lut.N,CLUT_N);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    const c=work.getContext('2d');
    c.drawImage(glc,0,0);
    const g=settings.grade;
    if(g && !gradeDetailNeutral(g)){
      const R=detailRadii(w,h);
      _gpuUpload(2,GPU.t.base,work);
      const pk=w*h<=POOL_MAX?'det':null, upB=(u,t,f)=>{ const b=makeBlurred(work,f,pk&&pk+u); _gpuUpload(u,t,b); _tmpFree(pk,b); };
      if(g.dehaze) upB(3,GPU.t.bd,R.dehaze);
      if(g.clar)   upB(4,GPU.t.bc,R.clar);
      if(g.tex)    upB(5,GPU.t.bt,R.tex);
      const toneOn=!!(g.hi||g.sh);
      if(toneOn){
        upB(6,GPU.t.bs,R.tone);
        if(GPU.ttKey!==g.hi+','+g.sh){
          const T=localToneTable(g), px=new Uint8Array(256*4);
          for(let i=0;i<256;i++){ const v=Math.round(T[i]*256); px[i*4]=v>>8; px[i*4+1]=v&255; px[i*4+3]=255; }
          GPU.gl.activeTexture(GPU.gl.TEXTURE7); GPU.gl.bindTexture(GPU.gl.TEXTURE_2D,GPU.t.tt);
          GPU.gl.texImage2D(GPU.gl.TEXTURE_2D,0,GPU.gl.RGBA,256,1,0,GPU.gl.RGBA,GPU.gl.UNSIGNED_BYTE,px);
          GPU.ttKey=g.hi+','+g.sh;
        }
      }
      gl.useProgram(GPU.pDet);
      const u=GPU.u.det;
      _gpuBind(2,GPU.t.base); _gpuBind(3,GPU.t.bd); _gpuBind(4,GPU.t.bc); _gpuBind(5,GPU.t.bt); _gpuBind(6,GPU.t.bs); _gpuBind(7,GPU.t.tt);
      gl.uniform1i(u.base,2); gl.uniform1i(u.bd,3); gl.uniform1i(u.bc,4); gl.uniform1i(u.bt,5); gl.uniform1i(u.bs,6); gl.uniform1i(u.tt,7);
      gl.uniform1f(u.ks,toneOn?1:0);
      gl.uniform1f(u.kd,g.dehaze/100); gl.uniform1f(u.kc,g.clar/100*0.9); gl.uniform1f(u.kt,g.tex/100*0.8);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      c.drawImage(glc,0,0);
    }
    if(gl.getError()!==gl.NO_ERROR) throw new Error('WebGL error');
    return true;
  }catch(err){
    console.warn('GPU 繪製失敗，改用 CPU：',err);
    if(++GPU.fails>=2){ GPU.ok=false; if(FL_HOOKS.gpuLost) FL_HOOKS.gpuLost(false); }
    GPU.srcRef=null; GPU.lutRef=null; GPU.ttKey=null;
    return false;
  }
}

function defaultOpts(){
  const o={};
  [...BASIC,...FILM].forEach(s=>o[s.id]=s.def);
  return o;
}
function defaultCrop(){ return {aspect:'orig', angle:0, rot90:0}; }
function defaultDeco(){ return {frame:'none', dateOn:false, dateText:'', frameText:'', capFont:'hand', capAlign:'center', frameNo:'auto', textColor:''}; }
/* ═══ 濾鏡個人預設：存在瀏覽器本機，跨次開啟仍在 ═══ */
let FILM_OVERRIDES={};
try{ FILM_OVERRIDES=JSON.parse(localStorage.getItem('flOverrides')||'{}'); }catch(e){ FILM_OVERRIDES={}; }
function persistOverrides(){ try{ localStorage.setItem('flOverrides', JSON.stringify(FILM_OVERRIDES)); }catch(e){} }

function makeSettings(filmId){
  const f = findFilm(filmId) || PRESETS[0];
  const o = defaultOpts();
  Object.assign(o, f.sliders||{});
  if(FILM_OVERRIDES[f.id]) Object.assign(o, FILM_OVERRIDES[f.id]);
  return { filmId:f.id, opts:o, crop:defaultCrop(), deco:defaultDeco(), grade:defaultGrade() };
}

function detectLutMode(lut){
  const N=lut.size, mid=Math.floor(N/2);
  const i=(mid*N*N+mid*N+mid)*3;
  const luma=0.299*lut.data[i]+0.587*lut.data[i+1]+0.114*lut.data[i+2];
  return luma > 0.58 ? 'flog2' : 'direct';
}
function parseCube(text){
  const lines=text.split(/\r?\n/);
  let size=0, data=null, idx=0;
  for(const raw of lines){
    const line=raw.trim();
    if(!line||line[0]==='#')continue;
    const up=line.toUpperCase();
    if(up.startsWith('TITLE'))continue;
    if(up.startsWith('LUT_1D_SIZE')) throw new Error('這是 1D LUT，需要 3D .cube');
    if(up.startsWith('LUT_3D_SIZE')){
      size=parseInt(line.split(/\s+/)[1]);
      data=new Float32Array(size*size*size*3);
      continue;
    }
    if(up.startsWith('DOMAIN_'))continue;
    const parts=line.split(/\s+/);
    if(parts.length>=3 && data && idx<data.length){
      data[idx++]=parseFloat(parts[0]);
      data[idx++]=parseFloat(parts[1]);
      data[idx++]=parseFloat(parts[2]);
    }
  }
  if(!size||!data||idx<size*size*size*3) throw new Error('資料不完整');
  return {size,data};
}

const SRGB2LIN=new Float32Array(256);
for(let i=0;i<256;i++){
  const v=i/255;
  SRGB2LIN[i]= v<=0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055,2.4);
}
function lin2flog2(x){
  const a=5.555556,b=0.064829,c=0.245281,d=0.384316,e=8.799461,f=0.092864,cut=0.000889;
  return x>=cut ? c*Math.log10(a*x+b)+d : e*x+f;
}

/* ═══ v8.8「富士直出」重算（opts.rr）═══
   官方 F-Log2 LUT 是給「相機錄的 F-Log2」用的。一般照片（手機、相機 JPEG）已經套過一次亮暗曲線、而且是 sRGB 色域，
   直接當線性光送進去 → 曲線疊兩次（亮處發白、整張平）＋色域沒換（顏色過飽和）。rr 模式改成：
   ① 把照片當成 PROVIA 直出，用同一組 PROVIA LUT 的中性軸反推「PROVIA 之前」的線性光（每個通道各一條）
   ② sRGB → 富士色域（FLog2C_ 那組＝F-Gamut C；FLog2_ 那組＝BT.2020）
   ③ 轉 F-Log2 → 目標底片 LUT。所以選 PROVIA 時灰階不變，換 CLASSIC CHROME 就是「同一個場景改用 CLASSIC CHROME 拍」
   只認官方通用那兩組（lut_FLog2C_to_／lut_FLog2_to_），找不到同組的 PROVIA 就照舊算 */
const _RR={};
function _rgb2xyzM(P){
  const W=[0.3127/0.3290,1,(1-0.3127-0.3290)/0.3290];
  const M=[0,1,2].map(r=>P.map(([x,y])=>[x/y,1,(1-x-y)/y][r]));
  const I=_inv3(M), S=I.map(row=>row[0]*W[0]+row[1]*W[1]+row[2]*W[2]);
  return M.map(row=>row.map((v,j)=>v*S[j]));
}
function _inv3(m){
  const [a,b,c]=m[0],[d,e,f]=m[1],[g,h,i]=m[2], A=e*i-f*h, B=-(d*i-f*g), C=d*h-e*g, det=a*A+b*B+c*C;
  return [[A/det,-(b*i-c*h)/det,(b*f-c*e)/det],[B/det,(a*i-c*g)/det,-(a*f-c*d)/det],[C/det,-(a*h-b*g)/det,(a*e-b*d)/det]];
}
function _mul3(A,B){ return A.map(r=>B[0].map((_,j)=>r[0]*B[0][j]+r[1]*B[1][j]+r[2]*B[2][j])); }
function _flog2lin(y){ return y>=0.100686685 ? (Math.pow(10,(y-0.384316)/0.245281)-0.064829)/5.555556 : (y-0.092864)/8.799461; }
function fujiRR(lutObj){
  const m=/^lut_(FLog2C?)_to_/.exec(lutObj.id||''); if(!m) return null;
  if(_RR[m[1]]!==undefined) return _RR[m[1]];
  const pv=LUTS.find(l=>l.id.startsWith('lut_'+m[1]+'_to_PROVIA_'));
  if(!pv) return null;                                         /* LUT 包還沒載入完：這次照舊算、下次再找 */
  const N=pv.size, D=pv.data, N1=N-1, K=2048;
  const inv=[0,1,2].map(ch=>{
    const ys=new Float32Array(K+1);
    for(let k=0;k<=K;k++){ const t=k/K*N1, i=Math.min(N1-1,t|0), f=t-i, at=j=>D[(j*N*N+j*N+j)*3+ch]; ys[k]=at(i)*(1-f)+at(i+1)*f; if(k&&ys[k]<ys[k-1]) ys[k]=ys[k-1]; }
    const T=new Float32Array(256); let k=0;
    for(let v=0;v<256;v++){
      const t=v/255; while(k<K && ys[k+1]<t) k++;
      const y0=ys[k], y1=ys[Math.min(K,k+1)], f=y1>y0?Math.min(1,Math.max(0,(t-y0)/(y1-y0))):0;
      T[v]=_flog2lin((k+f)/K);
    }
    return T;
  });
  const SRGB=[[0.64,0.33],[0.30,0.60],[0.15,0.06]];
  const DST=m[1]==='FLog2C' ? [[0.7347,0.2653],[0.0263,0.9737],[0.1173,-0.0224]]   /* F-Gamut C */
                            : [[0.708,0.292],[0.170,0.797],[0.131,0.046]];          /* BT.2020＝F-Gamut */
  return _RR[m[1]]={inv, M:_mul3(_inv3(_rgb2xyzM(DST)),_rgb2xyzM(SRGB))};
}
/* 線性光 → F-Log2（0～1）。對數段查表（√ 刻度，4096 格，線性內插）；暗部是直線，直接算 */
const _FL2_T=(()=>{ const T=new Float32Array(4098); for(let i=0;i<=4097;i++){ const s=i/4096*8; T[i]=Math.min(1,lin2flog2(s*s)); } return T; })();
function _flog2Fast(x){
  if(x<0.000889) return Math.max(0,8.799461*x+0.092864);
  const u=Math.sqrt(x)*512; if(u>=4096) return 1;
  const i=u|0; return _FL2_T[i]+(_FL2_T[i+1]-_FL2_T[i])*(u-i);
}

function lutPixelPass(imgData,o,lutObj){
  const d=imgData.data;
  const gain=Math.pow(2,o.exp/100);
  const tempR=1+o.temp/280, tempB=1-o.temp/280;
  const tintG=1-o.tint/400, tintRB=1+o.tint/800;
  const gains=[gain*tempR*tintRB, gain*tintG, gain*tempB*tintRB];
  const rr=o.rr && lutObj.mode==='flog2' ? fujiRR(lutObj) : null;
  const I0=rr&&rr.inv[0], I1=rr&&rr.inv[1], I2=rr&&rr.inv[2], RM=rr&&rr.M;
  const inTab=[new Float32Array(256),new Float32Array(256),new Float32Array(256)];
  for(let ch=0;ch<3;ch++)for(let i=0;i<256;i++){
    if(lutObj.mode==='flog2'){
      const lin=Math.max(0,SRGB2LIN[i]*gains[ch]);
      inTab[ch][i]=Math.min(1,Math.max(0,lin2flog2(lin)));
    }else{
      inTab[ch][i]=Math.min(1,Math.max(0,(i/255)*gains[ch]));
    }
  }
  const N=lutObj.size, NN=N*N, data=lutObj.data, N1=N-1;
  const fade=o.fade/100, lift=fade*46, cap=fade*18;
  const cAmt=1+o.contrast/100;
  const sat=Math.max(0,1+o.sat/100);
  const strength=o.strength/100;
  for(let i=0;i<d.length;i+=4){
    const or_=d[i],og=d[i+1],ob=d[i+2];
    let x,y,z;
    if(rr){
      const lr=I0[or_]*gains[0], lg=I1[og]*gains[1], lb=I2[ob]*gains[2];
      x=_flog2Fast(RM[0][0]*lr+RM[0][1]*lg+RM[0][2]*lb)*N1;
      y=_flog2Fast(RM[1][0]*lr+RM[1][1]*lg+RM[1][2]*lb)*N1;
      z=_flog2Fast(RM[2][0]*lr+RM[2][1]*lg+RM[2][2]*lb)*N1;
    }else{ x=inTab[0][or_]*N1; y=inTab[1][og]*N1; z=inTab[2][ob]*N1; }
    const x0=x|0,y0=y|0,z0=z|0;
    const x1=Math.min(N1,x0+1),y1=Math.min(N1,y0+1),z1=Math.min(N1,z0+1);
    const fx=x-x0,fy=y-y0,fz=z-z0;
    const gx=1-fx,gy=1-fy,gz=1-fz;
    const i000=(z0*NN+y0*N+x0)*3, i100=(z0*NN+y0*N+x1)*3;
    const i010=(z0*NN+y1*N+x0)*3, i110=(z0*NN+y1*N+x1)*3;
    const i001=(z1*NN+y0*N+x0)*3, i101=(z1*NN+y0*N+x1)*3;
    const i011=(z1*NN+y1*N+x0)*3, i111=(z1*NN+y1*N+x1)*3;
    const w000=gx*gy*gz,w100=fx*gy*gz,w010=gx*fy*gz,w110=fx*fy*gz;
    const w001=gx*gy*fz,w101=fx*gy*fz,w011=gx*fy*fz,w111=fx*fy*fz;
    let r=(data[i000]*w000+data[i100]*w100+data[i010]*w010+data[i110]*w110
          +data[i001]*w001+data[i101]*w101+data[i011]*w011+data[i111]*w111)*255;
    let g=(data[i000+1]*w000+data[i100+1]*w100+data[i010+1]*w010+data[i110+1]*w110
          +data[i001+1]*w001+data[i101+1]*w101+data[i011+1]*w011+data[i111+1]*w111)*255;
    let b=(data[i000+2]*w000+data[i100+2]*w100+data[i010+2]*w010+data[i110+2]*w110
          +data[i001+2]*w001+data[i101+2]*w101+data[i011+2]*w011+data[i111+2]*w111)*255;
    r=lift+r*(255-lift-cap)/255; g=lift+g*(255-lift-cap)/255; b=lift+b*(255-lift-cap)/255;
    r=128+(r-128)*cAmt; g=128+(g-128)*cAmt; b=128+(b-128)*cAmt;
    const luma=0.299*r+0.587*g+0.114*b;
    r=luma+(r-luma)*sat; g=luma+(g-luma)*sat; b=luma+(b-luma)*sat;
    d[i]=or_+(r-or_)*strength;
    d[i+1]=og+(g-og)*strength;
    d[i+2]=ob+(b-ob)*strength;
  }
  return imgData;
}

function buildLUTs(p,o){
  const curve=new Float32Array(256);
  const xs=p.curve.map(q=>q[0]),ys=p.curve.map(q=>q[1]);
  for(let x=0;x<256;x++){
    let i=0;while(i<xs.length-2&&x>xs[i+1])i++;
    const t=(x-xs[i])/(xs[i+1]-xs[i]),tt=p.linear?t:t*t*(3-2*t);   /* 原圖：直線，不是 S 曲線 */
    curve[x]=ys[i]+(ys[i+1]-ys[i])*tt;
  }
  const gain=Math.pow(2,o.exp/100);
  const tempR=1+o.temp/280,tempB=1-o.temp/280;
  const tintG=1-o.tint/400,tintRB=1+o.tint/800;
  const wbs=[p.wb[0]*tempR*tintRB,p.wb[1]*tintG,p.wb[2]*tempB*tintRB];
  const fade=o.fade/100,lift=fade*46,cap=fade*18,cAmt=1+o.contrast/100;
  const luts=[];
  for(let ch=0;ch<3;ch++){
    const lut=new Uint8ClampedArray(256);
    for(let x=0;x<256;x++){
      let v=x*gain*wbs[ch];v=v>255?255:v;
      v=curve[v|0];
      v=lift+v*(255-lift-cap)/255;
      v=128+(v-128)*cAmt;
      lut[x]=v;
    }
    luts.push(lut);
  }
  return luts;
}
function presetPixelPass(imgData,p,o){
  const d=imgData.data;
  const [lr,lg,lb]=buildLUTs(p,o);
  const sat=Math.max(0,p.baseSat*(1+o.sat/100));
  const strength=o.strength/100;
  const [str_,stg,stb]=p.shadowTint,[htr,htg,htb]=p.highTint;
  const hs=p.hueShift||{};
  for(let i=0;i<d.length;i+=4){
    const or_=d[i],og=d[i+1],ob=d[i+2];
    let r=lr[or_],g=lg[og],b=lb[ob];
    let luma=0.299*r+0.587*g+0.114*b;
    if(p.bw){
      luma=p.redFilter?(0.45*r+0.45*g+0.10*b):luma;
      r=g=b=luma;
    }else{
      r=luma+(r-luma)*sat;g=luma+(g-luma)*sat;b=luma+(b-luma)*sat;
      if(hs.redDesat){
        const red=Math.max(0,(r-g)+(r-b))/510,k=red*hs.redDesat*2;
        r=r*(1-k)+luma*k;
      }
      if(hs.greenToTeal){
        const gr=Math.max(0,(g-r))/255;
        b+=gr*hs.greenToTeal*40;g-=gr*hs.greenToTeal*12;
      }
      if(hs.blueToTeal){
        const bl=Math.max(0,(b-r))/255;
        g+=bl*hs.blueToTeal*26;b-=bl*hs.blueToTeal*10;
      }
      const sm=1-luma/255,hm=luma/255;
      r+=str_*sm*2.2+htr*hm*2.2;
      g+=stg*sm*2.2+htg*hm*2.2;
      b+=stb*sm*2.2+htb*hm*2.2;
    }
    d[i]=or_+(r-or_)*strength;
    d[i+1]=og+(g-og)*strength;
    d[i+2]=ob+(b-ob)*strength;
  }
  return imgData;
}

/* ── 質感圖層 ── */
/* 縮小再放大＝通用模糊（不用 ctx.filter，舊版 iOS Safari 也支援）
   _blurSmall 只做到「縮小後放大 2 倍」那一層：要疊回大圖的（柔焦）直接放大畫上去，不另外開一張原尺寸的畫布
   （v8.6：存 2600 萬畫素時一張原尺寸畫布 100MB，柔焦一次開兩張，連存兩次顯示晶片記憶體爆掉 → 整張黑）
   用完的暫存畫布寬設 0 馬上釋放，不等垃圾回收 */
/* 預覽每一格都要的暫存畫布重複用（pk＝名字），不要每格新開十幾張（開畫布、配顯示晶片記憶體本身就慢）。
   只給預覽大小用；存大圖的照舊用完就丟 */
const _POOL=new Map();
function _tmpCanvas(pk,w,h){
  if(!pk) { const c=document.createElement('canvas'); c.width=w; c.height=h; return c; }
  let c=_POOL.get(pk); if(!c){ c=document.createElement('canvas'); _POOL.set(pk,c); }
  if(c.width!==w || c.height!==h){ c.width=w; c.height=h; }
  return c;
}
function _tmpFree(pk,c){ if(!pk) c.width=0; }
function _blurSmall(src,strength,pk){
  const w=src.width,h=src.height;
  const f=Math.max(2,strength);
  const sw=Math.max(1,Math.round(w/f)), sh=Math.max(1,Math.round(h/f));
  const a=_tmpCanvas(pk&&pk+'a',sw,sh);
  const ac=a.getContext('2d');ac.imageSmoothingEnabled=true;ac.imageSmoothingQuality='high';ac.globalCompositeOperation='copy';
  ac.drawImage(src,0,0,sw,sh);
  const b=_tmpCanvas(pk&&pk+'b',Math.max(1,sw*2),Math.max(1,sh*2));
  const bc=b.getContext('2d');bc.imageSmoothingEnabled=true;bc.imageSmoothingQuality='high';bc.globalCompositeOperation='copy';
  bc.drawImage(a,0,0,b.width,b.height);
  _tmpFree(pk,a);
  return b;
}
function makeBlurred(src,strength,pk){
  const w=src.width,h=src.height;
  const b=_blurSmall(src,strength,pk);
  const out=_tmpCanvas(pk&&pk+'o',w,h);
  const oc=out.getContext('2d');oc.imageSmoothingEnabled=true;oc.imageSmoothingQuality='high';oc.globalCompositeOperation='copy';
  oc.drawImage(b,0,0,w,h);
  _tmpFree(pk,b);
  return out;
}
const POOL_MAX=4.2e6;   /* 比這大（存大圖、放大的高解析度）不放進重複用的畫布 */
/* 模糊後讀像素（讀完畫布馬上釋放） */
function blurredData(src,strength){
  const o=makeBlurred(src,strength), d=o.getContext('2d').getImageData(0,0,o.width,o.height).data;
  o.width=0; return d;
}
function applySoft(canvas,amt){
  if(amt<=0)return;
  const a=Math.min(1,amt/100), c=canvas.getContext('2d'), w=canvas.width, h=canvas.height, u=w/900;
  const pk=w*h<=POOL_MAX?'soft':null;
  const blur1=_blurSmall(canvas,Math.max(2,u*(3+5*a)),pk&&pk+'1');
  const blur2=_blurSmall(canvas,Math.max(3,u*(9+15*a)),pk&&pk+'2');
  c.save();
  c.imageSmoothingEnabled=true; c.imageSmoothingQuality='high';
  c.globalAlpha=0.5*Math.pow(a,0.55);
  c.drawImage(blur1,0,0,w,h);
  c.globalCompositeOperation='lighten';
  c.globalAlpha=0.65*Math.pow(a,0.6);
  c.drawImage(blur2,0,0,w,h);
  c.restore();
  _tmpFree(pk,blur1); _tmpFree(pk,blur2);
}
/* v8.6 光暈「挑出亮的地方」改在顯示晶片做（預覽用）：原本要把畫面從顯示晶片讀回來算（getImageData），
   每一格都要等顯示晶片把前面全部畫完 → 拖轉盤時最慢的一步。存檔（renderFullCanvas）照舊在 CPU 算 */
const GPU_FS_BLOOM=GPU_PREC+`uniform sampler2D src; uniform float th;
void main(){
  vec3 c=texture2D(src,uv).rgb*255.0;
  float l=dot(c,vec3(0.299,0.587,0.114));
  float k=l<=th?0.0:(l-th)/(255.0-th);
  gl_FragColor=vec4(c*(k*k)/255.0,1.0);
}`;
const BLOOM={tried:false, gl:null};
function _bloomGL(){
  if(BLOOM.tried) return BLOOM.gl;
  BLOOM.tried=true;
  try{
    const cvs=document.createElement('canvas');
    const gl=cvs.getContext('webgl',{preserveDrawingBuffer:true,premultipliedAlpha:false,antialias:false,alpha:false});
    if(!gl) return null;
    const sh=(t,src)=>{ const o=gl.createShader(t); gl.shaderSource(o,src); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p=gl.createProgram(); gl.attachShader(p,sh(gl.VERTEX_SHADER,GPU_VS)); gl.attachShader(p,sh(gl.FRAGMENT_SHADER,GPU_FS_BLOOM));
    gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p); if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    gl.useProgram(p);
    BLOOM.gl={gl,cvs,p,t,uSrc:gl.getUniformLocation(p,'src'),uTh:gl.getUniformLocation(p,'th'),maxTex:gl.getParameter(gl.MAX_TEXTURE_SIZE)};
    cvs.addEventListener('webglcontextlost',e=>{ e.preventDefault(); BLOOM.gl=null; });
    cvs.addEventListener('webglcontextrestored',()=>{ BLOOM.tried=false; });
  }catch(err){ console.warn('光暈 GPU 停用：',err); BLOOM.gl=null; }
  return BLOOM.gl;
}
/* 回傳畫好「亮的地方」的小畫布（sw×sh，WebGL 畫布）；不行就回 null 走 CPU */
function _bloomGPU(canvas,sw,sh,th){
  const B=_bloomGL(); if(!B) return null;
  if(canvas.width>B.maxTex || canvas.height>B.maxTex) return null;
  try{
    const gl=B.gl;
    if(B.cvs.width!==sw || B.cvs.height!==sh){ B.cvs.width=sw; B.cvs.height=sh; }
    gl.viewport(0,0,sw,sh); gl.useProgram(B.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,B.t);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
    gl.uniform1i(B.uSrc,0); gl.uniform1f(B.uTh,th);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost()) return null;
    return B.cvs;
  }catch(err){ return null; }
}
/* ref＝[寬,高]：拖曳中的低解析預覽傳完整尺寸進來，光暈擴散範圍照完整畫質算，放手時才不會跳
   gpu＝預覽：挑亮處在顯示晶片做（不讀回像素） */
function applyBloom(canvas,amt,ref,gpu){
  if(amt<=0)return;
  const w=canvas.width,h=canvas.height;
  const rw=ref?ref[0]:w, rh=ref?ref[1]:h;
  const sw=Math.max(1,Math.round(rw*0.25)), sh=Math.max(1,Math.round(rh*0.25));
  const th=200-amt*0.55;
  const pk=w*h<=POOL_MAX?'bloom':null;
  let small=gpu?_bloomGPU(canvas,sw,sh,th):null, own=false;
  if(!small){
    own=true; small=_tmpCanvas(pk&&pk+'s',sw,sh);
    const s=small.getContext('2d'); s.globalCompositeOperation='copy';
    s.drawImage(canvas,0,0,small.width,small.height);
    const id=s.getImageData(0,0,small.width,small.height),d=id.data;
    for(let i=0;i<d.length;i+=4){
      const l=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
      const k=l<=th?0:(l-th)/(255-th),kk=k*k;
      d[i]*=kk;d[i+1]*=kk;d[i+2]*=kk;
    }
    s.putImageData(id,0,0);
  }
  const c=canvas.getContext('2d');
  const alpha=Math.min(1,amt/100);
  c.save();
  c.globalCompositeOperation='screen';
  const bloomA=makeBlurred(small,2,pk&&pk+'A');
  const bloomB=makeBlurred(small,5,pk&&pk+'B');
  c.globalAlpha=alpha*0.7;c.drawImage(bloomA,0,0,w,h);
  c.globalAlpha=alpha*0.55;c.drawImage(bloomB,0,0,w,h);
  c.restore();
  if(own) _tmpFree(pk,small);
  _tmpFree(pk,bloomA); _tmpFree(pk,bloomB);
}
/* 漏光：種子隨機的橘紅光斑 */
function applyLeak(canvas,amt,rng){
  if(amt<=0)return;
  const c=canvas.getContext('2d');
  const w=canvas.width,h=canvas.height;
  const count=1+Math.floor(rng()*2.5);   // 1~3 個
  c.save();
  c.globalCompositeOperation='screen';
  for(let i=0;i<count;i++){
    const edge=Math.floor(rng()*4);      // 0上 1右 2下 3左
    let x,y;
    if(edge===0){x=rng()*w;y=-h*0.1;}
    else if(edge===1){x=w*1.1;y=rng()*h;}
    else if(edge===2){x=rng()*w;y=h*1.1;}
    else{x=-w*0.1;y=rng()*h;}
    const rad=(0.35+rng()*0.55)*Math.max(w,h);
    const hue=8+rng()*30;               // 橘紅
    const satu=85+rng()*15;
    const alpha=(0.35+rng()*0.4)*(amt/100);
    const g=c.createRadialGradient(x,y,0,x,y,rad);
    g.addColorStop(0,`hsla(${hue},${satu}%,58%,${alpha})`);
    g.addColorStop(0.55,`hsla(${hue+12},${satu}%,45%,${alpha*0.5})`);
    g.addColorStop(1,'hsla(0,0%,0%,0)');
    c.fillStyle=g;
    c.fillRect(0,0,w,h);
  }
  /* 偶爾加一道垂直光帶（底片背蓋漏光） */
  if(rng()>0.5){
    const bx=rng()*w;
    const bw2=(0.03+rng()*0.08)*w;
    const g=c.createLinearGradient(bx-bw2,0,bx+bw2,0);
    const alpha=0.3*(amt/100);
    g.addColorStop(0,'hsla(15,90%,55%,0)');
    g.addColorStop(0.5,`hsla(18,95%,60%,${alpha})`);
    g.addColorStop(1,'hsla(15,90%,55%,0)');
    c.fillStyle=g;
    c.fillRect(0,0,w,h);
  }
  c.restore();
}
let grainTile=null;
function getGrainTile(){
  if(grainTile)return grainTile;
  const t=document.createElement('canvas');t.width=t.height=256;
  const c=t.getContext('2d');
  const id=c.createImageData(256,256);
  for(let i=0;i<id.data.length;i+=4){
    const n=128+(Math.random()-0.5)*255;
    id.data[i]=id.data[i+1]=id.data[i+2]=n;id.data[i+3]=255;
  }
  c.putImageData(id,0,0);grainTile=t;return t;
}
function applyGrain(canvas,amt){
  if(amt<=0)return;
  const c=canvas.getContext('2d');
  const tile=getGrainTile();
  const scale=Math.max(1,canvas.width/1300);
  c.save();
  c.globalCompositeOperation='overlay';
  c.globalAlpha=amt/100*0.5;
  const size=256*scale;
  for(let y=0;y<canvas.height;y+=size)
    for(let x=0;x<canvas.width;x+=size)
      c.drawImage(tile,x,y,size,size);
  c.restore();
}
/* v6.8 灰塵刮痕：以前的點只有 1～2px、手機上看不到，而且數量跟解析度有關（預覽和下載不一樣）。
   現在數量與大小都照「照片長邊」比例算 → 預覽和下載同一組灰塵；有點、毛髮、直向刮痕 */
function applyDust(canvas,amt,rng){
  if(amt<=0)return;
  const c=canvas.getContext('2d');
  const w=canvas.width,h=canvas.height,u=Math.max(w,h)/1300,a=amt/100;
  const nDot=Math.round(a*150*Math.min(w,h)/Math.max(w,h)), nHair=Math.round(a*9), nScr=a>0.2?Math.round(a*3):0;
  const col=(light,al)=>light?'rgba(255,252,245,'+al+')':'rgba(22,19,16,'+al+')';
  c.save();
  for(let i=0;i<nDot;i++){
    const x=rng()*w,y=rng()*h,light=rng()>0.3,q=rng();
    c.fillStyle=col(light,light?0.4+rng()*0.45:0.3+rng()*0.35);
    c.beginPath();c.arc(x,y,(0.9+q*q*3.4)*u,0,7);c.fill();
  }
  c.lineCap='round';
  for(let i=0;i<nHair;i++){
    const x=rng()*w,y=rng()*h,L=(18+rng()*70)*u,an=rng()*Math.PI*2,bend=(rng()-0.5)*L*0.9;
    const x1=x+Math.cos(an)*L,y1=y+Math.sin(an)*L;
    c.strokeStyle=col(rng()>0.35,0.45+rng()*0.35);c.lineWidth=(0.9+rng()*0.9)*u;
    c.beginPath();c.moveTo(x,y);c.quadraticCurveTo((x+x1)/2-Math.sin(an)*bend,(y+y1)/2+Math.cos(an)*bend,x1,y1);c.stroke();
  }
  for(let i=0;i<nScr;i++){
    const x=rng()*w,y0=rng()*h*0.5,y1=y0+h*(0.35+rng()*0.65),dx=(rng()-0.5)*12*u;
    c.strokeStyle=col(true,0.22+rng()*0.25);c.lineWidth=(0.7+rng()*0.6)*u;
    c.beginPath();c.moveTo(x,y0);c.lineTo(x+dx,y1);c.stroke();
  }
  c.restore();
}
function applyVignette(canvas,amt){
  if(amt<=0)return;
  const c=canvas.getContext('2d');
  const w=canvas.width,h=canvas.height;
  const g=c.createRadialGradient(w/2,h/2,Math.min(w,h)*0.35,w/2,h/2,Math.hypot(w,h)/2);
  g.addColorStop(0,'rgba(0,0,0,0)');
  g.addColorStop(1,'rgba(0,0,0,'+(amt/100*0.5)+')');
  c.save();c.fillStyle=g;c.fillRect(0,0,w,h);c.restore();
}

/* ═══════════════════════════════════════
   v8.8 預覽整段在顯示晶片算（手機版拖轉盤更順）
   原本：顯示晶片算顏色 → 交回一般畫布做柔焦／光暈／漏光／顆粒／灰塵／暗角，每一步都要等顯示晶片（沖繩夏日每格 40～55ms）
   現在：顏色→柔焦→光暈→漏光→顆粒→灰塵→暗角都在同一個 WebGL 裡一路算完，最後交回一次
   - 縮放：縮小＝一層層對半平均（像一般畫布的 'high'；直接一步縮小差很多），放大＝雙線性
     （試過 Mitchell／Catmull-Rom 三次內插、三線性：跟一般畫布的差距一樣或更大，而且三次內插在整張大小上慢很多）
     跟一般畫布版平均差：柔焦 100 約 2、光暈 100 約 0.8、漏光／灰塵／顆粒／暗角 ≤0.1
   - 漏光、灰塵是種子隨機的圖形：照原本的畫法畫在黑底／透明畫布上（參數沒變就不重畫），再疊上去（疊法跟原本數學上一樣）
   - 只給手機版預覽用（GLP.on＋render 傳 meta.gl）；存檔、放大高解析、總覽牆照舊
   - 細節（去霧／清晰度／紋理／陰影亮部）、局部遮罩也在裡面（遮罩的範圍圖、顏色表做成貼圖）
════════════════════════════════════════ */
const GLP={on:false, ok:true, gl:null, P:null, pool:new Map(), ovKey:'', grainRef:null, alpha:[], mlut:[]};
/* 顯示晶片被系統收回又還原（手機切到背景常見）→ gpuInit 會換新的 GL；舊的貼圖都失效，全部重建 */
function _glpReset(gl){ GLP.gl=gl; GLP.P=null; GLP.pool=new Map(); GLP.ovKey=''; GLP.grainRef=null; GLP.alpha=[]; GLP.mlut=[]; }
const GLP_VS=`attribute vec2 p; varying vec2 uv; void main(){ uv=p*0.5+0.5; gl_Position=vec4(p,0.0,1.0); }`;   /* 畫進貼圖：第 0 列＝照片最上面（跟上傳的貼圖同方向） */
const GLP_FS={
  copy:GPU_PREC+`uniform sampler2D s; void main(){ gl_FragColor=texture2D(s,uv); }`,
  th:GPU_FS_BLOOM,
  lut:GPU_FS_LUT,
  det:GPU_FS_DETAIL,
  mask:GPU_PREC+`uniform sampler2D base; uniform sampler2D lut; uniform sampler2D al; uniform sampler2D bc; uniform float N; uniform float kc;
void main(){ vec3 c=texture2D(base,uv).rgb; float a=texture2D(al,uv).r;
  if(a<0.002){ gl_FragColor=vec4(c,1.0); return; }
  float s=c.b*(N-1.0); float z0=floor(s); float z1=min(z0+1.0,N-1.0); float f=s-z0; float W=N*N;
  vec2 xy=vec2(c.r*(N-1.0)+0.5, c.g*(N-1.0)+0.5);
  vec3 n=mix(texture2D(lut,vec2((z0*N+xy.x)/W, xy.y/N)).rgb, texture2D(lut,vec2((z1*N+xy.x)/W, xy.y/N)).rgb, f);
  if(kc!=0.0){ vec3 w=vec3(0.299,0.587,0.114); float Y=dot(c,w)*255.0, Yb=dot(texture2D(bc,uv).rgb,w)*255.0, t=Y/127.5-1.0;
    n+=vec3((Y-Yb)*kc*(1.0-t*t)/255.0); }
  gl_FragColor=vec4(c+(n-c)*a,1.0); }`,
  soft:GPU_PREC+`uniform sampler2D base; uniform sampler2D b1; uniform sampler2D b2; uniform float a1; uniform float a2;
void main(){ vec3 d=texture2D(base,uv).rgb;
  d=mix(d,texture2D(b1,uv).rgb,a1);
  d=mix(d,max(d,texture2D(b2,uv).rgb),a2);
  gl_FragColor=vec4(d,1.0); }`,
  bloom:GPU_PREC+`uniform sampler2D base; uniform sampler2D bA; uniform sampler2D bB; uniform float aA; uniform float aB;
void main(){ vec3 d=texture2D(base,uv).rgb;
  d=d+aA*texture2D(bA,uv).rgb*(1.0-d);
  d=d+aB*texture2D(bB,uv).rgb*(1.0-d);
  gl_FragColor=vec4(d,1.0); }`,
  fin:GPU_PREC+`uniform sampler2D base; uniform sampler2D leak; uniform sampler2D grain; uniform sampler2D dust;
uniform float uL; uniform float ga; uniform float uD; uniform float va; uniform vec2 sz; uniform float gs; uniform float r0; uniform float r1;
void main(){ vec3 d=texture2D(base,uv).rgb;
  if(uL>0.5){ vec3 L=texture2D(leak,uv).rgb; d=1.0-(1.0-d)*(1.0-L); }
  if(ga>0.0){ float g=texture2D(grain,uv*sz/gs).r; vec3 o=mix(2.0*d*g,1.0-2.0*(1.0-d)*(1.0-g),step(0.5,d)); d=mix(d,o,ga); }
  if(uD>0.5){ vec4 D=texture2D(dust,uv); d=mix(d,D.rgb,D.a); }
  if(va>0.0){ float r=length(uv*sz-sz*0.5); d=d*(1.0-clamp((r-r0)/(r1-r0),0.0,1.0)*va); }
  gl_FragColor=vec4(d,1.0); }`,
};
function _glpInit(){
  if(GLP.P) return GLP.P;
  const gl=GPU.gl;
  const sh=(type,src)=>{ const o=gl.createShader(type); gl.shaderSource(o,src); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const P={};
  for(const k in GLP_FS){
    for(const fin of (k==='fin'?[true]:[false])){
      const p=gl.createProgram(); gl.attachShader(p,sh(gl.VERTEX_SHADER,fin?GPU_VS:GLP_VS)); gl.attachShader(p,sh(gl.FRAGMENT_SHADER,GLP_FS[k]));
      gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p); if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u={}, n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
      for(let i=0;i<n;i++){ const a=gl.getActiveUniform(p,i); u[a.name]=gl.getUniformLocation(p,a.name); }
      P[k]={p,u};
    }
  }
  const mk=()=>{ const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); return t; };
  P.leakT=mk(); P.dustT=mk();
  P.grainT=mk(); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
  GLP.P=P; return P;
}
/* 畫進去用的貼圖（同一個 key 重複用；尺寸變了才重配） */
function _glpRT(key,w,h){
  const gl=GPU.gl; let e=GLP.pool.get(key);
  if(e && e.w===w && e.h===h) return e;
  if(!e){ e={t:gl.createTexture(), fb:gl.createFramebuffer()}; GLP.pool.set(key,e); }
  gl.bindTexture(gl.TEXTURE_2D,e.t);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.bindFramebuffer(gl.FRAMEBUFFER,e.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,e.t,0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer');
  e.w=w; e.h=h; return e;
}
/* 跑一個 pass：dst＝貼圖（null＝畫到 GPU.canvas）；tex＝{uniform 名: 貼圖}；un＝其他 uniform */
function _glpPass(name,dst,w,h,tex,un){
  const gl=GPU.gl, P=GLP.P[name];
  gl.bindFramebuffer(gl.FRAMEBUFFER,dst?dst.fb:null); gl.viewport(0,0,w,h); gl.useProgram(P.p);
  let unit=0;
  for(const k in tex){ gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,tex[k]); gl.uniform1i(P.u[k],unit); unit++; }
  for(const k in (un||{})){ const v=un[k]; if(!P.u[k]) continue; if(Array.isArray(v)) gl.uniform2f(P.u[k],v[0],v[1]); else gl.uniform1f(P.u[k],v); }
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}
/* 'high' 縮小：一層層對半（雙線性取在 2×2 中間＝平均），最後一步雙線性到目標大小 */
function _glpDown(src,tw,th,tag){
  let cur=src, k=0;
  while(cur.w>=tw*2 && cur.h>=th*2){
    const nw=Math.max(tw,Math.ceil(cur.w/2)), nh=Math.max(th,Math.ceil(cur.h/2));
    const d=_glpRT(tag+'h'+(k++),nw,nh); _glpPass('copy',d,nw,nh,{s:cur.t}); cur=d;
  }
  if(cur.w!==tw || cur.h!==th){ const d=_glpRT(tag+'f',tw,th); _glpPass('copy',d,tw,th,{s:cur.t}); cur=d; }
  return cur;
}
function _glpUp(src,tw,th,tag){ const d=_glpRT(tag,tw,th); _glpPass('copy',d,tw,th,{s:src.t}); return d; }
/* _blurSmall：縮到 1/f（high）再放大 2 倍（high） */
function _glpBlurSmall(src,f,tag){
  f=Math.max(2,f);
  const sw=Math.max(1,Math.round(src.w/f)), sh=Math.max(1,Math.round(src.h/f));
  const a=_glpDown(src,sw,sh,tag+'d');
  return _glpUp(a,Math.max(1,sw*2),Math.max(1,sh*2),tag+'u');
}
/* 漏光（黑底，screen 疊上去）＋灰塵（透明底，蓋上去）：照原本的畫法、同一串種子亂數 */
function _glpOverlays(w,h,seed,leak,dust){
  const key=[w,h,seed,leak,dust].join(',');
  if(GLP.ovKey===key) return;
  const gl=GPU.gl, rng=mulberry32(seed||12345);
  const up=(t,c)=>{ gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,t); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c); };
  const c=document.createElement('canvas'); c.width=w; c.height=h;
  if(leak>0){ const x=c.getContext('2d'); x.fillStyle='#000'; x.fillRect(0,0,w,h); applyLeak(c,leak,rng); up(GLP.P.leakT,c); }
  if(dust>0){ c.width=w; applyDust(c,dust,rng); up(GLP.P.dustT,c); }
  c.width=0; GLP.ovKey=key;
}
/* 這次預覽能不能整段在顯示晶片算（render 用來決定拖曳中要不要降解析度：能整段算就不用降） */
function glPreviewable(srcCanvas,settings){
  if(!GLP.on || !GLP.ok || !GPU.ok || !srcCanvas) return false;
  const w=srcCanvas.width, h=srcCanvas.height;
  return !(w>GPU.maxTex || h>GPU.maxTex || w*h>2.4e6);
}
/* 遮罩的範圍圖、顏色表做成貼圖（同一份就不重傳；各留 6 份） */
function _glpCached(list,ref,make){
  const gl=GPU.gl; let e=list.find(x=>x.ref===ref);
  if(!e){ e={ref,t:make()}; list.push(e); if(list.length>6){ const o=list.shift(); gl.deleteTexture(o.t); } }
  return e.t;
}
function _glpTex(w,h,fmt,data){
  const gl=GPU.gl, t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,t);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  gl.texImage2D(gl.TEXTURE_2D,0,fmt,w,h,0,fmt,gl.UNSIGNED_BYTE,data);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
  return t;
}
function _glpAlphaTex(A,w,h){
  return _glpCached(GLP.alpha,A,()=>{ const u=new Uint8Array(w*h); for(let i=0;i<u.length;i++) u[i]=Math.round(A[i]*255); return _glpTex(w,h,GPU.gl.LUMINANCE,u); });
}
function _glpMaskLutTex(L){
  return _glpCached(GLP.mlut,L,()=>{ const N=L.size, W=N*N, D=L.data, u=new Uint8Array(W*N*4);
    for(let z=0,o=0;z<N;z++)for(let y=0;y<N;y++)for(let x=0;x<N;x++,o+=3){ const q=(y*W+z*N+x)*4;
      u[q]=Math.round(D[o]*255); u[q+1]=Math.round(D[o+1]*255); u[q+2]=Math.round(D[o+2]*255); u[q+3]=255; }
    return _glpTex(W,N,GPU.gl.RGBA,u); });
}
function glPreview(srcCanvas,settings,seed,photo){
  if(!glPreviewable(srcCanvas,settings)) return null;
  const w=srcCanvas.width, h=srcCanvas.height, gl=GPU.gl;
  if(GLP.gl!==gl) _glpReset(gl);
  try{
    _glpInit();
    const o=settings.opts, k=o.strength/100;
    /* 1 顏色（跟 gpuColor 同一張合成 LUT） */
    if(GPU.srcRef!==srcCanvas){ _gpuUpload(0,GPU.t.src,srcCanvas); GPU.srcRef=srcCanvas; }
    const L=getCombinedLUT(settings);
    if(GPU.lutRef!==L){ _gpuUpload(1,GPU.t.lut,L.img); GPU.lutRef=L; }
    let cur=_glpRT('A',w,h);
    _glpPass('lut',cur,w,h,{src:GPU.t.src,lut:GPU.t.lut},{N:CLUT_N});
    const other=()=>cur.t===GLP.pool.get('A').t?_glpRT('B',w,h):GLP.pool.get('A');
    /* 1b 細節：去霧／清晰度／紋理／陰影亮部（模糊版直接取樣小張的＝雙線性放大，跟 makeBlurred 一樣） */
    const g=settings.grade;
    if(g && !gradeDetailNeutral(g)){
      const R=detailRadii(w,h), toneOn=!!(g.hi||g.sh);
      const bl=(on,f,tag)=>on?_glpBlurSmall(cur,f,tag).t:cur.t;
      const bd=bl(g.dehaze,R.dehaze,'dd'), bc=bl(g.clar,R.clar,'dc'), bt=bl(g.tex,R.tex,'dt'), bs=bl(toneOn,R.tone,'ds');
      if(toneOn && GPU.ttKey!==g.hi+','+g.sh){
        const T=localToneTable(g), px=new Uint8Array(256*4);
        for(let i=0;i<256;i++){ const v=Math.round(T[i]*256); px[i*4]=v>>8; px[i*4+1]=v&255; px[i*4+3]=255; }
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,GPU.t.tt);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,1,0,gl.RGBA,gl.UNSIGNED_BYTE,px);
        GPU.ttKey=g.hi+','+g.sh;
      }
      const d=other(); _glpPass('det',d,w,h,{base:cur.t,bd,bc,bt,bs,tt:GPU.t.tt},
        {ks:toneOn?1:0,kd:g.dehaze/100,kc:g.clar/100*0.9,kt:g.tex/100*0.8}); cur=d;
    }
    /* 1c 局部遮罩（照 applyMasks：清晰度的模糊版在所有遮罩之前取一次） */
    const ml=(settings.masks||[]).filter(maskHasEffect);
    if(ml.length){
      const bcm=ml.some(m=>m.adj.clar)?_glpBlurSmall(cur,detailRadii(w,h).clar,'mc'):null;
      for(const m of ml){
        const at=_glpAlphaTex(maskAlpha(m,w,h,photo),w,h), lt=_glpMaskLutTex(bakeMaskLUT(m.adj));
        const d=other(); _glpPass('mask',d,w,h,{base:cur.t,lut:lt,al:at,bc:bcm?bcm.t:at},{N:bakeMaskLUT(m.adj).size,kc:(+m.adj.clar||0)/100*0.9}); cur=d;
      }
    }
    /* 2 柔焦 */
    const soft=o.soft*k;
    if(soft>0){
      const a=Math.min(1,soft/100), u=w/900;
      const b1=_glpBlurSmall(cur,Math.max(2,u*(3+5*a)),'s1'), b2=_glpBlurSmall(cur,Math.max(3,u*(9+15*a)),'s2');
      const d=other(); _glpPass('soft',d,w,h,{base:cur.t,b1:b1.t,b2:b2.t},{a1:0.5*Math.pow(a,0.55),a2:0.65*Math.pow(a,0.6)}); cur=d;
    }
    /* 3 光暈 */
    const bloom=o.bloom*k;
    if(bloom>0){
      const sw=Math.max(1,Math.round(w*0.25)), sh=Math.max(1,Math.round(h*0.25));
      const sm=_glpRT('bt',sw,sh); _glpPass('th',sm,sw,sh,{src:cur.t},{th:200-bloom*0.55});
      const mb=(f,tag)=>{ const b=_glpBlurSmall(sm,f,tag); return _glpUp(b,sw,sh,tag+'o'); };
      const A=mb(2,'bA'), B=mb(5,'bB'), al=Math.min(1,bloom/100);
      const d=other(); _glpPass('bloom',d,w,h,{base:cur.t,bA:A.t,bB:B.t},{aA:al*0.7,aB:al*0.55}); cur=d;
    }
    /* 4 漏光、顆粒、灰塵、暗角 → 畫到 GPU.canvas */
    const leak=(o.leak||0)*k, dust=o.dust*k, grain=o.grain*k, vig=o.vig*k;
    _glpOverlays(w,h,seed,leak,dust);
    if(grain>0){ const t=getGrainTile(); if(GLP.grainRef!==t){ gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,GLP.P.grainT); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,t); GLP.grainRef=t; } }
    const glc=GPU.canvas; if(glc.width!==w||glc.height!==h){ glc.width=w; glc.height=h; }
    _glpPass('fin',null,w,h,{base:cur.t,leak:GLP.P.leakT,grain:GLP.P.grainT,dust:GLP.P.dustT},
      {uL:leak>0?1:0,ga:grain>0?grain/100*0.5:0,uD:dust>0?1:0,va:vig>0?vig/100*0.5:0,sz:[w,h],gs:256*Math.max(1,w/1300),
       r0:Math.min(w,h)*0.35,r1:Math.hypot(w,h)/2});
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost()) throw new Error('WebGL error');
    return glc;
  }catch(err){
    const lost=gl.isContextLost();   /* 被收回：這次走原本的路，還原後重建；其他錯誤（不支援的寫法等）就一直用原本的路 */
    if(!lost){ console.warn('整段 GPU 預覽停用（改回原本的做法）：',err); GLP.ok=false; }
    try{ gl.bindFramebuffer(gl.FRAMEBUFFER,null); }catch(e){}
    _glpReset(null); GPU.srcRef=null; GPU.lutRef=null; GPU.ttKey=null; return null;
  }
}

/* ── 日期戳章（7 段顯示數字） ── */
const SEG7={'0':'abcdef','1':'bc','2':'abged','3':'abgcd','4':'fgbc','5':'afgcd',
  '6':'afgcde','7':'abc','8':'abcdefg','9':'abcdfg'};
function drawDateStamp(c,W,H,text){
  const s=Math.max(14,Math.min(W,H)*0.032);   // 數字高度
  const dw=s*0.62, gap=s*0.42, t=Math.max(1.5,s*0.13);
  /* 計算總寬 */
  let total=0;
  for(const ch of text){
    if(ch===' ')total+=dw*0.7;
    else if(ch==="'")total+=dw*0.4;
    else total+=dw+gap*0.35;
  }
  let x=W-total-W*0.045, y=H-s-H*0.05;
  c.save();
  c.strokeStyle='#ff9a2e';
  c.fillStyle='#ff9a2e';
  c.lineWidth=t;
  c.lineCap='round';
  c.shadowColor='rgba(255,140,30,.85)';
  c.shadowBlur=s*0.38;
  c.globalAlpha=0.92;
  c.transform(1,0,-0.09,1,0,0);   // 微斜體
  for(const ch of text){
    if(ch===' '){x+=dw*0.7;continue;}
    if(ch==="'"){
      c.beginPath();
      c.moveTo(x+dw*0.32,y+s*0.02);c.lineTo(x+dw*0.18,y+s*0.24);
      c.stroke();
      x+=dw*0.4;continue;
    }
    const segs=SEG7[ch]||'';
    c.beginPath();
    if(segs.includes('a')){c.moveTo(x,y);c.lineTo(x+dw,y);}
    if(segs.includes('b')){c.moveTo(x+dw,y);c.lineTo(x+dw,y+s/2);}
    if(segs.includes('c')){c.moveTo(x+dw,y+s/2);c.lineTo(x+dw,y+s);}
    if(segs.includes('d')){c.moveTo(x,y+s);c.lineTo(x+dw,y+s);}
    if(segs.includes('e')){c.moveTo(x,y+s/2);c.lineTo(x,y+s);}
    if(segs.includes('f')){c.moveTo(x,y);c.lineTo(x,y+s/2);}
    if(segs.includes('g')){c.moveTo(x,y+s/2);c.lineTo(x+dw,y+s/2);}
    c.stroke();
    x+=dw+gap*0.35;
  }
  c.restore();
}
function resolveDate(photo,deco){
  const txt=(deco.dateText||'').trim();
  if(txt)return txt;
  const d=new Date(photo&&photo.file?photo.file.lastModified:Date.now());
  return `'${String(d.getFullYear()).slice(2)} ${d.getMonth()+1} ${d.getDate()}`;
}

/* ── 邊框 ── */
const CAP_FONTS={
  hand:'"Segoe Script","Bradley Hand","Comic Sans MS",cursive',
  kai:'"DFKai-SB","BiauKai","KaiTi","TW-Kai","Noto Serif TC",serif',
  mono:'"IBM Plex Mono","Courier New",monospace',
  sans:'"Noto Sans TC","Microsoft JhengHei",sans-serif',
  serif:'Georgia,"Noto Serif TC","Times New Roman",serif'
};
function addFrame(canvas,deco,frameNo){
  const type=deco.frame;
  if(type==='none')return canvas;
  const w=canvas.width,h=canvas.height;
  const custom=(deco.frameText||'').trim();
  let out,c;

  /* 白框 / 黑框 */
  if(type==='white'||type==='black'){
    const b=Math.round(Math.min(w,h)*0.03);
    out=document.createElement('canvas');
    out.width=w+b*2;out.height=h+b*2;
    c=out.getContext('2d');
    c.fillStyle=type==='white'?'#faf8f4':'#141414';
    c.fillRect(0,0,out.width,out.height);
    c.drawImage(canvas,b,b);
    return out;
  }

  /* 拍立得（可加手寫字） */
  if(type==='polaroid'){
    /* 邊寬以短邊計算，橫幅照片不會出現過厚下緣 */
    const base=Math.min(w,h);
    const side=Math.round(base*0.06), top=Math.round(base*0.06), bottom=Math.round(base*0.2);
    out=document.createElement('canvas');
    out.width=w+side*2;out.height=h+top+bottom;
    c=out.getContext('2d');
    c.fillStyle='#f6f4ee';c.fillRect(0,0,out.width,out.height);
    const g=c.createLinearGradient(0,0,0,out.height);
    g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,.035)');
    c.fillStyle=g;c.fillRect(0,0,out.width,out.height);
    c.drawImage(canvas,side,top);
    c.strokeStyle='rgba(0,0,0,.18)';c.lineWidth=1;
    c.strokeRect(side+0.5,top+0.5,w-1,h-1);
    if(custom){
      const fam=CAP_FONTS[deco.capFont]||CAP_FONTS.hand;
      let fs=Math.round(bottom*0.36);
      c.font=`${fs}px ${fam}`;
      while(fs>9 && c.measureText(custom).width>out.width*0.86){
        fs--; c.font=`${fs}px ${fam}`;
      }
      c.fillStyle=(deco.textColor||'#4a463f');
      c.textBaseline='middle';
      const cy=top+h+bottom*0.52;
      if(deco.capAlign==='left'){ c.textAlign='left'; c.fillText(custom,side*1.4,cy); }
      else if(deco.capAlign==='right'){ c.textAlign='right'; c.fillText(custom,out.width-side*1.4,cy); }
      else{ c.textAlign='center'; c.fillText(custom,out.width/2,cy); }
      c.textAlign='left';
    }
    return out;
  }

  /* 35mm 負片框（橙字，自動縮字避免重疊） */
  if(type==='film35'){
    const tb=Math.round(h*0.13), side=Math.round(w*0.035);
    out=document.createElement('canvas');
    out.width=w+side*2;out.height=h+tb*2;
    c=out.getContext('2d');
    c.fillStyle='#100e0c';c.fillRect(0,0,out.width,out.height);
    c.drawImage(canvas,side,tb);
    const hw=Math.round(w*0.028), hh=Math.round(tb*0.42);
    const gapX=hw*1.9, r=hw*0.25;
    c.fillStyle='#d9d3c6';
    for(let row=0;row<2;row++){
      const y=row===0? (tb-hh)/2 : out.height-tb+(tb-hh)/2;
      for(let x=side*0.5;x<out.width-hw;x+=gapX){
        c.beginPath();
        if(c.roundRect)c.roundRect(x,y,hw,hh,r);
        else c.rect(x,y,hw,hh);
        c.fill();
      }
    }
    const leftText=custom||'FUJICOLOR  SUPERIA  X-TRA 400';
    const n=frameNo||1;
    const rightText=(deco.frameNo==='off')?'':`\u25b6 ${n}  ${n}A`;
    const mono='"IBM Plex Mono","Courier New",monospace';
    let fs=Math.max(9,Math.round(tb*0.26));
    c.textBaseline='middle';
    /* 先縮字級直到左右字放得下 */
    c.font=`bold ${fs}px ${mono}`;
    while(fs>7 && c.measureText(leftText).width+c.measureText(rightText).width+side*2+fs*2>out.width){
      fs--; c.font=`bold ${fs}px ${mono}`;
    }
    /* 還放不下就截斷左邊文字 */
    let lt=leftText;
    while(lt.length>3 && c.measureText(lt+'\u2026').width+c.measureText(rightText).width+side*2+fs*2>out.width){
      lt=lt.slice(0,-1);
    }
    if(lt!==leftText)lt+='\u2026';
    /* 齒孔上下各留 (tb-hh)/2 的縫隙；文字放在「靠照片側」縫隙正中央（真實底片邊印位置） */
    const gapC=(tb-hh)/4;
    const yBottom=out.height-tb+gapC;      /* 下框：照片下緣與齒孔之間 */
    const yTop=tb-gapC;                     /* 上框：齒孔與照片上緣之間 */
    c.fillStyle=(deco.textColor||'#ff8c1a');
    c.fillText(lt, side, yBottom);
    if(rightText){
      c.textAlign='right';
      c.fillText(rightText, out.width-side, yBottom);
      c.textAlign='left';
    }
    c.fillText('FUJIFILM', side, yTop);
    return out;
  }

  /* 正片紙框（幻燈片 slide mount） */
  if(type==='slide'){
    const bx=Math.round(w*0.11), by=Math.round(h*0.13);
    out=document.createElement('canvas');
    out.width=w+bx*2;out.height=h+by*2;
    c=out.getContext('2d');
    c.fillStyle='#f1ede4';c.fillRect(0,0,out.width,out.height);
    c.strokeStyle='rgba(0,0,0,.12)';c.lineWidth=2;
    c.strokeRect(3,3,out.width-6,out.height-6);
    /* 窗口內陰影，做出紙框厚度感 */
    c.save();
    c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=Math.max(4,w*0.012);c.shadowOffsetY=1;
    c.fillStyle='#000';
    c.fillRect(bx,by,w,h);
    c.restore();
    c.drawImage(canvas,bx,by);
    const fam=CAP_FONTS[deco.capFont]||'"IBM Plex Mono","Courier New",monospace';
    let fs=Math.max(9,Math.round(by*0.3));
    c.font=`${fs}px ${fam}`;
    c.fillStyle=(deco.textColor||'#6b6458');
    c.textBaseline='middle';
    let st=custom||'FUJICHROME  PROVIA 100F';
    while(st.length>3 && c.measureText(st).width>out.width-bx*1.4){ st=st.slice(0,-1); }
    const ty=by*0.5;
    if(deco.capAlign==='center'){ c.textAlign='center'; c.fillText(st,out.width/2,ty); }
    else if(deco.capAlign==='right'){ c.textAlign='right'; c.fillText(st,out.width-bx*0.55,ty); }
    else{ c.textAlign='left'; c.fillText(st,bx*0.55,ty); }
    if(deco.frameNo!=='off'){
      c.textAlign='right';
      c.fillText(String(frameNo||1), out.width-bx*0.55, out.height-by*0.5);
    }
    c.textAlign='left';
    return out;
  }
  return canvas;
}

/* ── 完整管線：回傳 canvas ── */
/* meta＝{photo, frameNo, finishAt}：日期戳章要用照片檔案日期、邊框要印張數（引擎不知道目前選哪張）
   finishAt＝[寬,高]：拖曳中用低解析算色彩，先放大到這個尺寸再畫顆粒/灰塵/暗角/日期/邊框，
   這些質感就跟完整畫質一模一樣，放手換回完整畫質時畫面不會跳 */
function pipeline(sourceImgData, settings, seed, withFrame, srcCanvas, meta){
  const mPhoto=meta&&meta.photo, mNo=(meta&&meta.frameNo)||1;
  const o=settings.opts;
  /* v7.0 鏡頭：在底片之前先做光學（景深還沒算好就先照原樣顯示） */
  if(mPhoto && srcCanvas && !meta.lensDone && typeof lensApplySource==='function'){   /* lensDone：呼叫的人已經自己套好鏡頭（v8.0 放大細節） */
    const ls=lensApplySource(mPhoto,settings,srcCanvas,false,!!(meta&&meta.finishAt));
    if(ls){ srcCanvas=ls; sourceImgData=null; }   /* 像素資料等走原本的路才讀（整段 GPU 用不到） */
  }
  /* v8.8 手機版預覽：整段在顯示晶片算（顯示晶片不能用、照片太大、拖曳中的低解析度就走下面原本的路） */
  if(meta && meta.gl && !meta.finishAt){
    const g=glPreview(srcCanvas,settings,seed,mPhoto);
    if(g){
      if(!settings.deco.dateOn && !withFrame) return g;
      const out=document.createElement('canvas'); out.width=g.width; out.height=g.height; out.getContext('2d').drawImage(g,0,0);
      if(settings.deco.dateOn) drawDateStamp(out.getContext('2d'),out.width,out.height,resolveDate(mPhoto,settings.deco));
      return withFrame ? addFrame(out,settings.deco,mNo) : out;
    }
  }
  if(!sourceImgData) sourceImgData=srcCanvas._data||(srcCanvas._data=srcCanvas.getContext('2d').getImageData(0,0,srcCanvas.width,srcCanvas.height));
  const work=document.createElement('canvas');
  work.width=sourceImgData.width; work.height=sourceImgData.height;
  const c=work.getContext('2d');
  if(!gpuColor(srcCanvas,settings,work)){
  const copy=new ImageData(new Uint8ClampedArray(sourceImgData.data),sourceImgData.width,sourceImgData.height);
  const f=findFilm(settings.filmId)||PRESETS[0];
  if(f.type==='lut'){ lutPixelPass(copy,o,f); }
  else{ presetPixelPass(copy,f,o); }
  gradePixelPass(copy,settings.grade,filmRange(settings));
  c.putImageData(copy,0,0);
  applyGradeDetail(work,settings.grade);
  }
  applyMasks(work,settings.masks,mPhoto);   /* v6.5 局部調整（v8.8 人物要照片本身） */
  const k=o.strength/100;
  const rng=mulberry32(seed||12345);
  applySoft(work,o.soft*k);
  const fin=meta&&meta.finishAt;
  applyBloom(work,o.bloom*k,fin,GPU.ok);
  applyLeak(work,(o.leak||0)*k,rng);
  let out=work;
  if(fin){
    out=document.createElement('canvas'); out.width=fin[0]; out.height=fin[1];
    const oc=out.getContext('2d'); oc.imageSmoothingEnabled=true; oc.imageSmoothingQuality='high';
    oc.drawImage(work,0,0,out.width,out.height);
  }
  applyGrain(out,o.grain*k);
  applyDust(out,o.dust*k,rng);
  applyVignette(out,o.vig*k);
  /* 日期戳章（畫在照片上，邊框之前） */
  if(settings.deco.dateOn){
    drawDateStamp(out.getContext('2d'),out.width,out.height,resolveDate(mPhoto,settings.deco));
  }
  if(withFrame) return addFrame(out,settings.deco,mNo);
  return out;
}

/* ── 構圖：從原圖產生裁切旋轉後的來源 ── */
/* drawImg：用同一套裁切旋轉畫另一張圖（鏡頭的景深圖，尺寸可以跟原圖不同） */
function prepareSource(photo,maxSide,drawImg){
  const img=photo.img;
  const cset=photo.settings.crop;
  const W=img.width,H=img.height;
  const swap=cset.rot90%2===1;
  const bw=swap?H:W, bh=swap?W:H;
  const ratios={'orig':bw/bh,'1:1':1,'4:5':4/5,'3:2':3/2,'16:9':16/9};
  const R=ratios[cset.aspect]||bw/bh;
  let cw,ch;
  if(bw/bh>R){ch=bh;cw=bh*R;}else{cw=bw;ch=bw/R;}
  let scale=1;
  if(maxSide) scale=Math.min(1,maxSide/Math.max(cw,ch));
  const Wc=Math.max(2,Math.round(cw*scale)), Hc=Math.max(2,Math.round(ch*scale));
  const canvas=document.createElement('canvas');
  canvas.width=Wc;canvas.height=Hc;
  const c=canvas.getContext('2d');
  const th=cset.angle*Math.PI/180;
  const cos=Math.abs(Math.cos(th)),sin=Math.abs(Math.sin(th));
  const needW=cw*cos+ch*sin, needH=cw*sin+ch*cos;
  const z=Math.max(needW/bw,needH/bh)*scale;
  c.imageSmoothingQuality='high';
  c.translate(Wc/2,Hc/2);
  c.rotate(th);
  c.rotate(cset.rot90*Math.PI/2);
  c.drawImage(drawImg||img,-W*z/2,-H*z/2,W*z,H*z);
  return canvas;
}

/* ── 輸出 ── */
/* 底片色這一段有沒有作用：強度 0，或「原圖」而且所有滑桿都在 0 */
function filmNeutral(st){
  const o=st.opts; if(o.strength===0) return true;
  return st.filmId==='none' && [...BASIC,...FILM].every(s=>s.id==='strength'||!+o[s.id]);
}
function isNoOp(st){
  return filmNeutral(st) && gradeNeutral(st.grade) && st.deco.frame==='none' && !st.deco.dateOn
    && st.crop.aspect==='orig' && st.crop.angle===0 && st.crop.rot90===0 && !masksActive(st.masks)
    && !(st.lens && st.lens.f>0);
}
/* 全解析度輸出（一律走 CPU）。frameNo＝邊框上印的張數
   v8.6：大圖（2600 萬畫素一張畫布 100MB）用完的畫布馬上釋放；算完檢查是不是整張黑／透明
   （顯示晶片記憶體不夠被重置時畫布內容會不見）→ 標 _lost，renderFullSafe 會重算 */
function renderFullCanvas(photo,frameNo){
  const src0=prepareSource(photo,null);
  let src=src0;
  if(typeof lensApplySource==='function') src=lensApplySource(photo,photo.settings,src,true)||src;   /* v7.0 鏡頭（要先 lensPrepare） */
  const copy=src.getContext('2d').getImageData(0,0,src.width,src.height);
  src0.width=0; if(src!==src0) src.width=0;
  const expect=_sampleMean(copy.data);
  const o=photo.settings.opts;
  const work=document.createElement('canvas');
  work.width=copy.width;work.height=copy.height;
  const c=work.getContext('2d',{willReadFrequently:true});   /* 大圖放在一般記憶體算（不放顯示晶片：不會因為顯示晶片被重置而整張不見） */
  const f=findFilm(photo.settings.filmId)||PRESETS[0];
  if(f.type==='lut'){ lutPixelPass(copy,o,f); }
  else{ presetPixelPass(copy,f,o); }
  gradePixelPass(copy,photo.settings.grade,filmRange(photo.settings));
  c.putImageData(copy,0,0);
  applyGradeDetail(work,photo.settings.grade);
  applyMasks(work,photo.settings.masks,photo);   /* v6.5 局部調整 */
  const k=o.strength/100;
  const rng=mulberry32(photo.seed||12345);
  applySoft(work,o.soft*k);
  applyBloom(work,o.bloom*k);
  applyLeak(work,(o.leak||0)*k,rng);
  applyGrain(work,o.grain*k);
  applyDust(work,o.dust*k,rng);
  applyVignette(work,o.vig*k);
  const lost=_canvasLost(work,expect);
  if(photo.settings.deco.dateOn){
    drawDateStamp(c,work.width,work.height,resolveDate(photo,photo.settings.deco));
  }
  const out=addFrame(work,photo.settings.deco,frameNo||1);
  if(out!==work) work.width=0;
  out._lost=lost;
  return out;
}
/* 原圖大概多亮（每隔幾千個像素取一點） */
function _sampleMean(d){
  let m=0,n=0; const step=4*997;
  for(let i=0;i<d.length;i+=step){ m+=d[i]+d[i+1]+d[i+2]; n++; }
  return n?m/n/3:0;
}
/* 畫布內容不見了嗎：內容被清掉會變成全透明，或原圖不黑卻整張黑 */
function _canvasLost(cv,expect){
  try{ const x=cv.getContext('2d'); if(x.isContextLost && x.isContextLost()) return true; }catch(e){}
  const s=document.createElement('canvas'); s.width=16; s.height=12;
  const x=s.getContext('2d'); x.drawImage(cv,0,0,16,12);
  const d=x.getImageData(0,0,16,12).data; s.width=0;
  let m=0,al=0; const n=d.length/4;
  for(let i=0;i<d.length;i+=4){ m+=d[i]+d[i+1]+d[i+2]; al+=d[i+3]; }
  return al/n<250 || (m/n/3<0.5 && expect>3);
}
/* 存檔用：內容不見就放掉、等一下重算一次；還是不行就回報錯誤（不存黑圖） */
async function renderFullSafe(photo,frameNo){
  for(let k=0;;k++){
    const c=renderFullCanvas(photo,frameNo);
    if(!c._lost) return c;
    c.width=0;
    if(k>=1) throw new Error('記憶體不夠，存出來會是黑的；請重新整理網頁再存一次');
    await new Promise(r=>setTimeout(r,600));
  }
}

/* ════════════════════════════════════════
   v6.5 局部調整（遮罩）
   settings.masks = [{id, type, on, invert, adj:{exp,contrast,hi,sh,temp,tint,sat,clar}, …幾何}]
   幾何一律用 0～1 的相對座標（相對裁切後的照片），預覽／半解析／全解析都對得上：
   - linear：{x0,y0,x1,y1}  起點那側＝完整效果，終點那側＝沒效果，中間平滑過渡
   - radial：{cx,cy,rx,ry,feather}  rx 相對寬、ry 相對高；feather 0～100（邊緣漸層佔半徑的比例）
   - brush ：{strokes:[{r,erase,pts:[[x,y],…]}], feather, flow}  r＝筆刷半徑（相對照片長邊）
   套用位置：底片濾鏡＋全域調色＋細節 之後、柔焦/光暈/漏光/顆粒 之前（質感蓋在整張上，像真的底片）
   遮罩屬於單張照片：不放進設定碼、不跟著「套用到其他照片」（跟裁切一樣）
════════════════════════════════════════ */
const MASK_ADJ=[
  {id:'exp',      name:'曝光'},
  {id:'contrast', name:'對比'},
  {id:'hi',       name:'亮部'},
  {id:'sh',       name:'陰影'},
  {id:'temp',     name:'色溫'},
  {id:'tint',     name:'色調'},
  {id:'sat',      name:'飽和度'},
  {id:'clar',     name:'清晰度'},
];
function defaultMaskAdj(){ const a={}; MASK_ADJ.forEach(d=>a[d.id]=0); return a; }
function maskHasEffect(m){ return !!(m && m.on!==false && m.adj && MASK_ADJ.some(d=>m.adj[d.id])); }
function masksActive(masks){ return !!(masks && masks.some(maskHasEffect)); }

/* ── 範圍（alpha 0～1，每個像素一格）── */
const _maskAlphaCache=new Map();
function _maskGeomKey(m){
  return JSON.stringify([m.type,m.invert?1:0,m.x0,m.y0,m.x1,m.y1,m.cx,m.cy,m.rx,m.ry,m.feather,m.flow,m.strokes]);
}
function maskAlpha(m,W,H,photo){
  /* v8.8 人物：照片的 AI 輪廓（photo.subjMatte）照同一套裁切旋轉對齊；還沒算好＝沒效果（算好會重畫），不快取 */
  if(m.type==='subject'){
    const mt=photo&&photo.subjMatte;
    if(!mt){ if(photo && !photo._smErr && typeof ensureSubjectMatte==='function') ensureSubjectMatte(photo);   /* 失敗過就不自己重試（按「重試」才再跑） */ const Z=new Float32Array(W*H); if(m.invert) Z.fill(1); return Z; }
    const skey=W+'x'+H+'|subject|'+(m.invert?1:0)+'|'+(photo._smGen||0)+'|'+JSON.stringify(photo.settings.crop);
    const sh=_maskAlphaCache.get(skey); if(sh){ _maskAlphaCache.delete(skey); _maskAlphaCache.set(skey,sh); return sh; }
    let c=prepareSource(photo,Math.max(W,H),mt);   /* 通常剛好 W×H；差一兩像素才再縮放一次（存大圖時不多開一張大畫布） */
    if(c.width!==W || c.height!==H){ const c2=document.createElement('canvas'); c2.width=W; c2.height=H;
      const x2=c2.getContext('2d'); x2.imageSmoothingQuality='high'; x2.drawImage(c,0,0,W,H); c.width=0; c=c2; }
    const d=c.getContext('2d').getImageData(0,0,W,H).data; c.width=0;
    const A=new Float32Array(W*H);
    for(let i=0;i<A.length;i++) A[i]=d[i*4]/255;
    if(m.invert) for(let i=0;i<A.length;i++) A[i]=1-A[i];
    _maskAlphaCache.set(skey,A);
    if(_maskAlphaCache.size>16) _maskAlphaCache.delete(_maskAlphaCache.keys().next().value);
    return A;
  }
  const key=W+'x'+H+'|'+_maskGeomKey(m);
  const hit=_maskAlphaCache.get(key);
  if(hit){ _maskAlphaCache.delete(key); _maskAlphaCache.set(key,hit); return hit; }
  const A=new Float32Array(W*H);
  if(m.type==='linear'){
    const x0=m.x0*W, y0=m.y0*H, dx=m.x1*W-x0, dy=m.y1*H-y0, L2=(dx*dx+dy*dy)||1;
    for(let y=0,i=0;y<H;y++){
      const py=(y+0.5-y0)*dy;
      for(let x=0;x<W;x++,i++){
        let t=((x+0.5-x0)*dx+py)/L2; t=t<0?0:t>1?1:t;
        A[i]=1-t*t*(3-2*t);
      }
    }
  }else if(m.type==='radial'){
    const cx=m.cx*W, cy=m.cy*H, rx=Math.max(1,m.rx*W), ry=Math.max(1,m.ry*H);
    const f=Math.min(1,Math.max(0.01,(m.feather==null?50:m.feather)/100)), inner=1-f;
    for(let y=0,i=0;y<H;y++){
      const v=(y+0.5-cy)/ry, v2=v*v;
      for(let x=0;x<W;x++,i++){
        const u=(x+0.5-cx)/rx;
        let t=(Math.sqrt(u*u+v2)-inner)/f; t=t<0?0:t>1?1:t;
        A[i]=1-t*t*(3-2*t);
      }
    }
  }else if(m.type==='brush'){
    /* 所有筆畫先畫成硬邊（塗＝加、擦＝減），再整張模糊一次當羽化，最後乘上強度 */
    const c=document.createElement('canvas'); c.width=W; c.height=H;
    const x=c.getContext('2d');
    const long=Math.max(W,H);
    x.lineCap='round'; x.lineJoin='round'; x.strokeStyle='#fff'; x.fillStyle='#fff';
    for(const s of (m.strokes||[])){
      const pts=s.pts||[]; if(!pts.length) continue;
      const r=Math.max(0.5,s.r*long);
      x.globalCompositeOperation=s.erase?'destination-out':'source-over';
      if(pts.length===1){ x.beginPath(); x.arc(pts[0][0]*W,pts[0][1]*H,r,0,7); x.fill(); continue; }
      x.lineWidth=r*2;
      x.beginPath(); x.moveTo(pts[0][0]*W,pts[0][1]*H);
      for(let k=1;k<pts.length;k++) x.lineTo(pts[k][0]*W,pts[k][1]*H);
      x.stroke();
    }
    x.globalCompositeOperation='source-over';
    const fe=(m.feather==null?50:m.feather)/100;
    const d=fe>0.02 ? blurredData(c,Math.max(2,fe*0.04*long)) : x.getImageData(0,0,W,H).data;
    c.width=0;
    const flow=Math.min(1,Math.max(0,(m.flow==null?100:m.flow)/100));
    for(let i=0;i<A.length;i++) A[i]=d[i*4+3]/255*flow;
  }
  if(m.invert) for(let i=0;i<A.length;i++) A[i]=1-A[i];
  _maskAlphaCache.set(key,A);
  if(_maskAlphaCache.size>16) _maskAlphaCache.delete(_maskAlphaCache.keys().next().value);
  return A;
}

/* ── 遮罩內的色彩調整：烘焙成 33³ LUT（跟全域調色同一套 OKLab 做法）── */
function _lin2oklab(r,g,b){
  const l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b);
  const m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b);
  const s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
  return [0.2104542553*l+0.7936177850*m-0.0040720468*s,
          1.9779984951*l-2.4285922050*m+0.4505937099*s,
          0.0259040371*l+0.7827717662*m-0.8086757660*s];
}
const _maskLutCache=new Map();
function bakeMaskLUT(a){
  const key=MASK_ADJ.map(d=>+a[d.id]||0).join(',');
  const hit=_maskLutCache.get(key); if(hit) return hit;
  const N=33, N1=N-1, data=new Float32Array(N*N*N*3), out=[0,0,0];
  const ev=Math.pow(2,(+a.exp||0)/100*2);              /* 曝光 ±2 檔（線性光乘倍率） */
  const ct=(+a.contrast||0)/100, hi=(+a.hi||0)/100, sh=(+a.sh||0)/100;
  const tp=(+a.temp||0)/100, tn=(+a.tint||0)/100, sat=1+(+a.sat||0)/100;
  for(let z=0,o=0;z<N;z++)for(let y=0;y<N;y++)for(let x=0;x<N;x++,o+=3){
    const lab=_lin2oklab(_s2l(x/N1)*ev,_s2l(y/N1)*ev,_s2l(z/N1)*ev);
    let L=lab[0], A=lab[1], B=lab[2];
    if(sh){ const w=Math.max(0,1-L/0.85); L+=sh*0.3*w*w; }                 /* 陰影：只動暗部（v6.8 加強，以前 +100 也很難看出來） */
    if(hi){ const w=Math.max(0,(L-0.15)/0.85); L+=hi*0.3*w*w; }            /* 亮部：只動亮部 */
    if(ct) L=0.5+(L-0.5)*(1+ct*0.5);                                        /* 對比：以中間調為軸 */
    if(tp) B+=tp*0.045;                                                     /* 色溫：藍↔黃 */
    if(tn) A+=tn*0.04;                                                      /* 色調：綠↔洋紅 */
    A*=sat; B*=sat;
    L=L<0?0:L>1?1:L;
    oklab2rgbMapped(L,A,B,out);
    data[o]=out[0]; data[o+1]=out[1]; data[o+2]=out[2];
  }
  const lut={size:N,data};
  _maskLutCache.set(key,lut);
  if(_maskLutCache.size>12) _maskLutCache.delete(_maskLutCache.keys().next().value);
  return lut;
}

/* ── 套用全部遮罩（就地改 canvas）── */
function applyMasks(canvas,masks,photo){
  const list=(masks||[]).filter(maskHasEffect);
  if(!list.length) return;
  const W=canvas.width, H=canvas.height, c=canvas.getContext('2d');
  const img=c.getImageData(0,0,W,H), d=img.data;
  let blurD=null;
  if(list.some(m=>m.adj.clar)){
    const R=detailRadii(W,H);
    blurD=blurredData(canvas,R.clar);
  }
  for(const m of list){
    const A=maskAlpha(m,W,H,photo), lut=bakeMaskLUT(m.adj), N=lut.size, NN=N*N, L=lut.data, N1=N-1, s=N1/255;
    const kc=(+m.adj.clar||0)/100*0.9;
    for(let p=0,i=0;p<A.length;p++,i+=4){
      const a=A[p]; if(a<0.002) continue;
      const r0=d[i], g0=d[i+1], b0=d[i+2];
      const x=r0*s, y=g0*s, z=b0*s;
      const x0=x|0,y0=y|0,z0=z|0;
      const x1=x0<N1?x0+1:N1, y1=y0<N1?y0+1:N1, z1=z0<N1?z0+1:N1;
      const fx=x-x0,fy=y-y0,fz=z-z0, gx=1-fx,gy=1-fy,gz=1-fz;
      const i000=(z0*NN+y0*N+x0)*3, i100=(z0*NN+y0*N+x1)*3, i010=(z0*NN+y1*N+x0)*3, i110=(z0*NN+y1*N+x1)*3;
      const i001=(z1*NN+y0*N+x0)*3, i101=(z1*NN+y0*N+x1)*3, i011=(z1*NN+y1*N+x0)*3, i111=(z1*NN+y1*N+x1)*3;
      const w000=gx*gy*gz,w100=fx*gy*gz,w010=gx*fy*gz,w110=fx*fy*gz,w001=gx*gy*fz,w101=fx*gy*fz,w011=gx*fy*fz,w111=fx*fy*fz;
      let nr=(L[i000]*w000+L[i100]*w100+L[i010]*w010+L[i110]*w110+L[i001]*w001+L[i101]*w101+L[i011]*w011+L[i111]*w111)*255;
      let ng=(L[i000+1]*w000+L[i100+1]*w100+L[i010+1]*w010+L[i110+1]*w110+L[i001+1]*w001+L[i101+1]*w101+L[i011+1]*w011+L[i111+1]*w111)*255;
      let nb=(L[i000+2]*w000+L[i100+2]*w100+L[i010+2]*w010+L[i110+2]*w110+L[i001+2]*w001+L[i101+2]*w101+L[i011+2]*w011+L[i111+2]*w111)*255;
      if(kc && blurD){
        /* 清晰度：中間調的局部對比（跟原圖的模糊版相減） */
        const Y=0.299*r0+0.587*g0+0.114*b0, Yb=0.299*blurD[i]+0.587*blurD[i+1]+0.114*blurD[i+2];
        const t=Y/127.5-1, dl=(Y-Yb)*kc*(1-t*t);
        nr+=dl; ng+=dl; nb+=dl;
      }
      d[i]=r0+(nr-r0)*a; d[i+1]=g0+(ng-g0)*a; d[i+2]=b0+(nb-b0)*a;
    }
  }
  c.putImageData(img,0,0);
}

/* ── 設定碼（手機版、電腦版共用同一格式） ── */
function settingsToCode(st){
  const gr=G(st);
  return JSON.stringify(Object.assign({film:st.filmId, deco:st.deco, ...st.opts}, gradeNeutral(gr)?{}:{grade:gr}));
}
/* 把設定碼套到 st（就地修改）；格式錯會丟錯 */
function applyCodeToSettings(st,code){
  const s=JSON.parse(code);
  if(!s||typeof s!=='object') throw new Error('設定碼格式錯誤');
  if(s.film && findFilm(s.film)) st.filmId=s.film;
  if(s.deco) st.deco={...defaultDeco(),...s.deco};
  st.grade=s.grade?normGrade(s.grade):defaultGrade();
  [...BASIC,...FILM].forEach(d=>{ if(s[d.id]!==undefined) st.opts[d.id]=+s[d.id]; });
  if(s.rr) st.opts.rr=1; else delete st.opts.rr;
  delete st.ai;
  return st;
}

/* ═══ AI 富士調色（v8.8 上線；v8.9 改成每張照片朝同一個目標調）═══
   jp  「日系富士」：往擁有者給的 17 張日系人像的「共同樣子」靠（FUJI_REF_JP，_fujiApplyJP）
       v8.8 第一版是「偏冷、低飽和、亮部壓、暗部抬」→ 擁有者：「一點都不日系」（整張灰、霧、悶）
       之後試過只照其中一張（紅毛衣）＋每段色相各自調 → 公開照片「有一些可以有一些不行」、普通隨手拍「還是不行」
   sooc「富士直出」：CLASSIC CHROME 重算（opts.rr）＋X-T30 II 配方（色彩 +3、色彩效果強、藍色色彩效果強、顆粒弱、白平衡偏移 R+2 B+2）
   v8.8 只在「明顯不對」時修曝光／白平衡，色調是同一組固定數字 → 實際上每張都差不多沒調（6 張照片曝光全部 0）
   v8.9 富士直出：一組「目標樣子」（臉或整張的亮度、黑／白的落點、鮮豔程度、灰白處的色偏、膚色鮮豔度）。
   AI 把色調套在這張照片的縮小版（約 4 萬點）上試算、量結果離目標多遠，一個一個量調（割線法，每個最多試 3 次）：
     白平衡（色溫 → 色調）→ 亮度 → 黑 → 白 → 亮度 → 鮮豔度 → 膚色，亮度／黑白再對幾輪到不用動為止
   - 亮度：有臉看臉（主角），沒臉看整張中間亮度；只往目標走六～七成五（保留照片本身的氣氛）
   - 黑、白：只在超出範圍時往回拉（灰平的照片加深、太硬的放柔）；臉本身就是最亮的（暗處打光人像）不把白拉高
   - 偏色：照片裡最不鮮豔的 15% 當灰白；那群本身就很鮮豔（粉紅背景、夕陽，可能根本沒有灰白）→ 少修
   - 轉盤到底（曝光、色溫、色調 ±50；白色、黑色 ±100）還不夠 → 用曲線補（中間抬高、黑點／白點、紅綠藍曲線）
   試算約 5～30 次，桌機 0.05～0.3 秒。用的都是調色分頁裡看得到的參數，套完可以自己再調 */
const FUJI_LOOKS=[
  {id:'jp',   name:'日系富士', desc:'AI・明亮清透'},
  {id:'sooc', name:'富士直出', desc:'AI・CLASSIC CHROME'},
];
/* 富士直出的目標（OKLab）。中間亮度、色偏、鮮豔度、膚色：往目標走幾成（k）；黑、白的落點：只在超出範圍時拉回範圍內
   從擁有者看過說可以的那批結果量出來再調的（日系富士的標準在下面 FUJI_REF_JP） */
const FUJI_TARGET={
  sooc:{mid:0.60, skinL:0.73, black:[0.06,0.16], white:[0.86,0.98], chroma:0.036, a:0.000, b:0.003, skinC:0.066,
        k:{mid:0.65, chroma:0.4, cast:0.85, skin:0.4}, sat:[-15,20]},
};
/* 日系富士的標準：擁有者給的 17 張日系人像，每張取約 4 萬點量、取中位數（u06、u08 不像日系，沒算）
   q：亮度分布（P 那幾個百分位，OKLab L）；C：平均彩度
   跟普通照片比：亮很多（中間 0.73，隨手拍約 0.50）、黑是霧的（最暗 2% 在 0.28，不是死黑）、顏色淡（彩度約七成）
   色調：暗（L<0.45）／中／亮部「彩度<0.05 的點」平均 a,b＝暗 (−0.0066, +0.0089)、中 (−0.0105, +0.018)、亮 (+0.0023, +0.0034)，
   但「最灰的 15%」（真的灰白）幾乎是中性：暗 (−0.0037, +0.0013)、中 (−0.0025, +0.003)、亮 (0.0003, −0.0006)
   → 那層黃綠是米色、膚色、草木這些淡顏色帶出來的，不是灰被染色。照片自己的偏色交給白平衡（修到中性），
   再固定加一層底片色調 tint（OKLab a,b）→ 每張都一樣、不會被照片內容帶跑：中間調那層黃綠（擁有者看過說先試試的樣子）；
   暗部只照灰白處量到的帶一點綠（加黃的話暗的樹林會變咖啡色）；亮部灰白處本來就中性，不加
   （第二版以為是「暗部偏藍、亮部偏暖」，量了才知道不是；第三版每張照片各自往「彩度<0.05 的點」對 → 粉紅背景被當偏色修掉、
   雪山下面的樹被推成咖啡色）
   k：亮度分布往標準走幾成（保留照片自己的樣子）；kC：彩度走幾成；kMax：亮度一次最多動多少 */
const FUJI_REF_JP={P:[0.02,0.10,0.25,0.50,0.75,0.90,0.98], q:[0.277,0.393,0.545,0.727,0.84,0.937,0.955], C:0.0277,
  tint:{sh:[-0.0026,0.0009], md:[-0.006,0.0115], hi:[0,0]},
  k:0.7, kC:0.6, kMax:0.25};
function fujiLutId(film){ const l=LUTS.find(l=>l.id.startsWith('lut_FLog2C_to_'+film+'_')); return l?l.id:null; }
function _fujiSkin(r,g,b){
  const cb=128-0.168736*r-0.331264*g+0.5*b, cr=128+0.5*r-0.418688*g-0.081312*b;
  return cb>=77&&cb<=127&&cr>=137&&cr<=170&&r>g&&r>60;
}
/* 看照片：取樣成小圖（約 4 萬點）、記下臉上膚色的點、灰白的點、爆白比例
   img：裁切後的預覽原圖（ImageData）；faces：同一張圖上的臉 [{x0,y0,x1,y1}]（0～1） */
function fujiAnalyze(img,faces){
  const W=img.width, H=img.height, D=img.data;
  const step=Math.max(1,Math.sqrt(W*H/40000)), sw=Math.max(1,Math.floor(W/step)), sh=Math.max(1,Math.floor(H/step));
  const small=new ImageData(sw,sh), S=small.data;
  const fb=(faces||[]).map(f=>{ const w=f.x1-f.x0, h=f.y1-f.y0;   /* 臉中間（去掉頭髮、背景、下巴外） */
    return [(f.x0+w*0.2)*sw,(f.x1-w*0.2)*sw,(f.y0+h*0.25)*sh,(f.y1-h*0.1)*sh]; });
  const fc=(faces||[]).map(f=>{ const w=f.x1-f.x0, h=f.y1-f.y0;   /* 臉正中間（顏色偏很多、膚色判斷不到時用） */
    return [(f.x0+w*0.32)*sw,(f.x1-w*0.32)*sw,(f.y0+h*0.4)*sh,(f.y1-h*0.25)*sh]; });
  const n=sw*sh, skin=[], core=[], hist=new Uint32Array(256), Cn=new Float32Array(n), Ln=new Float32Array(n);
  for(let y=0;y<sh;y++) for(let x=0;x<sw;x++){
    const si=y*sw+x, i=(Math.min(H-1,Math.floor((y+0.5)*step))*W+Math.min(W-1,Math.floor((x+0.5)*step)))*4;
    const r=D[i], g=D[i+1], b=D[i+2]; S[si*4]=r; S[si*4+1]=g; S[si*4+2]=b; S[si*4+3]=255;
    hist[Math.max(r,g,b)]++;
    const inF=q=>x>=q[0]&&x<=q[1]&&y>=q[2]&&y<=q[3];
    if(fb.length && _fujiSkin(r,g,b) && fb.some(inF)) skin.push(si);
    if(fc.some(inF)) core.push(si);
    const lab=rgb2oklab(r/255,g/255,b/255); Ln[si]=lab[0]; Cn[si]=Math.hypot(lab[1],lab[2]);
  }
  /* 灰白的地方：亮度中間的點裡最不鮮豔的 15%（整張偏色時也找得到，例如黃燈下的白牆） */
  const mid=[]; for(let i=0;i<n;i++) if(Ln[i]>0.25&&Ln[i]<0.95) mid.push(i);
  mid.sort((a,b)=>Cn[a]-Cn[b]);
  const neu=mid.slice(0,Math.floor(mid.length*0.15)).filter(i=>Cn[i]<0.09);
  const neuC=neu.length?Cn[neu[neu.length>>1]]:1;   /* 灰白那群的鮮豔度（中位數）：越大越可能根本沒有灰白的東西 */
  let clip=0; for(let v=250;v<256;v++) clip+=hist[v];
  const sk=skin.length>=24?skin:core.length>=24?core:null;
  return {small, hist, skin:sk?Int32Array.from(sk):null, neu:neu.length>n*0.02?Int32Array.from(neu):null,
          neuC:+neuC.toFixed(4), clip:+(clip/n).toFixed(3), faces:fb.length};
}
/* 量一張（試算後的）小圖：中間亮度、黑白落點、平均彩度、灰白處色偏、膚色 */
function _fujiStats(img,an){
  const d=img.data, n=img.width*img.height, L=new Float32Array(n), A=new Float32Array(n), B=new Float32Array(n);
  let cs=0;
  for(let i=0;i<n;i++){ const o=rgb2oklab(d[i*4]/255,d[i*4+1]/255,d[i*4+2]/255); L[i]=o[0]; A[i]=o[1]; B[i]=o[2]; cs+=Math.hypot(o[1],o[2]); }
  const q=(arr,p)=>arr[Math.min(arr.length-1,Math.floor(p*arr.length))];
  const Ls=L.slice().sort();
  const s={mid:q(Ls,0.5), black:q(Ls,0.02), white:q(Ls,0.98), chroma:cs/n};
  if(an.neu){ let a=0,b=0; for(const i of an.neu){ a+=A[i]; b+=B[i]; } s.a=a/an.neu.length; s.b=b/an.neu.length; }
  if(an._ref) s.q=an._ref.map(p=>q(Ls,p));   /* 日系：亮度分布 */
  if(an.skin){
    const k=an.skin.length, sl=new Float32Array(k), sc=new Float32Array(k); let a=0,b=0;
    an.skin.forEach((i,j)=>{ sl[j]=L[i]; sc[j]=Math.hypot(A[i],B[i]); a+=A[i]; b+=B[i]; });
    sl.sort(); sc.sort();
    s.skinL=q(sl,0.6); s.skinC=q(sc,0.5); s.skinH=(Math.atan2(b,a)*180/Math.PI+360)%360;
  }
  return s;
}
function _fujiRender(an,st){
  const s=an.small, img=new ImageData(new Uint8ClampedArray(s.data),s.width,s.height);
  const f=findFilm(st.filmId)||ORIGINAL_FILM;
  if(f.type==='lut') lutPixelPass(img,st.opts,f); else presetPixelPass(img,f,st.opts);
  gradePixelPass(img,st.grade,filmRange(st));
  return img;
}
/* 色調本身（還沒依照片調之前） */
function _fujiBase(look){
  if(look==='sooc'){
    const id=fujiLutId('CLASSIC_CHROME'); if(!id) return null;
    const n=makeSettings(id);
    Object.assign(n.opts,{strength:100, exp:0, contrast:0, fade:0, temp:0, tint:3, sat:12, grain:22, vig:0, rr:1});
    Object.assign(n.grade,{cce:100, fxb:100});
    return n;
  }
  const n=makeSettings('none');   /* 日系：原圖底＋底片顆粒，其他全部 _fujiApplyJP 看照片決定 */
  Object.assign(n.opts,{grain:16});
  return n;
}
/* 把 AI 色調套到 st（就地修改；裁切、邊框、遮罩、鏡頭都不動）。富士直出要 LUT 包，沒有回 false */
function fujiApply(st,look,an){
  if(look==='jp') return _fujiApplyJP(st,an);
  const n=_fujiBase(look); if(!n) return false;
  const T=FUJI_TARGET[look], K=T.k, g=n.grade, o=n.opts;
  const cl=(x,a,b)=>Math.max(a,Math.min(b,x)), R=Math.round;
  const expMax=50;
  /* AI 調的 7 個量。轉盤只到 ±50（曝光、色溫、色調）、±100（白色、黑色），超過的部分改用曲線（曲線分頁看得到）：
     亮度＝曝光 → 再亮／暗就把曲線中間抬高／壓低；黑色 −100 以下＝曲線黑點往右（色階）；白色 +100 以上＝曲線白點往左；
     色溫、色調超過 ±50 → 紅／綠／藍曲線中間 */
  const v={bright:0, black:0, white:0, sat:o.sat, temp:o.temp, tint:o.tint, skin:0};
  const sync=()=>{
    const e=v.bright>=0?Math.min(v.bright,expMax):Math.max(v.bright,-50);
    o.exp=R(e); const lift=R(cl((v.bright-e)*0.5,-45,45));
    g.bl=R(cl(v.black,-100,80)); const lo=R(Math.max(0,-v.black-100)*0.9);
    g.wh=R(cl(v.white,-100,100)); const hi=R(255-Math.max(0,v.white-100)*0.6);
    const mx=R((lo+hi)/2);
    g.curve.rgb=(lo||lift||hi<255)?(lift?[[lo,0],[mx,cl(128+lift,4,251)],[hi,255]]:[[lo,0],[hi,255]]):[[0,0],[255,255]];
    o.sat=R(v.sat);
    o.temp=R(cl(v.temp,-50,50)); o.tint=R(cl(v.tint,-50,50));
    const et=v.temp-o.temp, ei=v.tint-o.tint;
    const ch=d=>Math.abs(d)>=1?[[0,0],[128,R(128+d)],[255,255]]:[[0,0],[255,255]];
    g.curve.r=ch(et*0.3); g.curve.g=ch(-ei*0.35); g.curve.b=ch(-et*0.3);
    g.hsl.orange[1]=R(v.skin); g.hsl.red[1]=R(v.skin*0.5);
  };
  /* [量, 下限, 上限, 第一步, 對應的量測, 夠接近]（每個量調大，對應的量測都會變大） */
  const P={
    temp:  [-110, 110, 15, 'b', 0.0015],
    tint:  [-80, 80, 12, 'a', 0.0015],
    bright:[-120, 140, 20, an.skin?'skinL':'mid', 0.006],
    black: [-200, 80, 50, 'black', 0.006],
    white: [-100, 200, 50, 'white', 0.006],
    sat:   [T.sat[0], T.sat[1], 10, 'chroma', 0],
    skin:  [-30, 20, 15, 'skinC', 0.003],
  };
  Object.keys(P).forEach(k=>v[k]=cl(v[k],P[k][0],P[k][1]));
  const fast=GRADE_FAST; GRADE_FAST=true;   /* 試算用粗一點的 LUT（17³），快很多 */
  let evals=0; const t0=performance.now();
  const stat=()=>{ evals++; sync(); return _fujiStats(_fujiRender(an,n),an); };
  let s0, s;
  try{
    s=s0=stat();
    const tgt={};
    const tv=(key,t,k)=>{ if(s0[key]!==undefined) tgt[key]=s0[key]+k*(t-s0[key]); };
    if(an.skin) tv('skinL',T.skinL,K.mid); else tv('mid',T.mid,K.mid);
    /* 鮮豔程度用比例走：很鮮豔的多降、本來就淡的少降 */
    if(s0.chroma>1e-4) tgt.chroma=Math.exp(Math.log(s0.chroma)+K.chroma*(Math.log(T.chroma)-Math.log(s0.chroma)));
    /* 偏色：照片裡找得到真的灰白（那群很不鮮豔）才大力修；找不到（粉紅背景棚拍、夕陽）就少修，
       綠↔洋紅那個方向再更保守（燈光偏色多半是黃↔藍） */
    const conf=cl((0.06-(an.neuC??0))/0.035,0.55,1);
    tv('a',T.a,K.cast*conf*conf); tv('b',T.b,K.cast*conf);
    if(an.skin) tv('skinC',T.skinC,K.skin);
    const sens={};
    /* 一次只調一個量：試一步 → 割線法逼近（夾住目標就在兩邊之間找），最多試 3 次 */
    const solve=(k,t)=>{
      const [lo,hi,step,m,tol0]=P[k]; if(t===undefined || s[m]===undefined) return;
      const tol=tol0||t*0.03;
      let va=v[k], ma=s[m], best=[Math.abs(ma-t),va,s];
      if(best[0]<=tol) return;
      let vb=sens[k]?va+(t-ma)/sens[k]:va+(t>ma?step:-step);
      let lo_=lo, hi_=hi;
      for(let i=0;i<3;i++){
        vb=cl(vb,lo_,hi_); if(Math.abs(vb-va)<0.5) break;
        v[k]=vb; const sb=stat(), mb=sb[m], e=Math.abs(mb-t);
        if(e<best[0]) best=[e,vb,sb];
        if(e<=tol) break;
        const d=(mb-ma)/(vb-va);
        if(d>1e-7) sens[k]=d;
        /* 縮小範圍：量測比目標小 → 答案在右邊 */
        if(mb<t) lo_=Math.max(lo_,vb); else hi_=Math.min(hi_,vb);
        if(!sens[k]){ vb=mb<t?vb+step:vb-step; continue; }   /* 還沒看出影響 → 繼續往同方向走 */
        va=vb; ma=mb; vb=va+(t-ma)/sens[k];
        if(vb<=lo_||vb>=hi_) vb=(lo_+hi_)/2;   /* 割線跳出範圍 → 取中間 */
      }
      v[k]=best[1]; s=best[2];
    };
    const band=(r,cur)=>cur<r[0]?cur+0.75*(r[0]-cur):cur>r[1]?cur+0.75*(r[1]-cur):undefined;   /* 也只走七成五 */
    /* 臉（主角）本身就是整張最亮的（暗處打光的人像）→ 不把白色往上拉，不然臉跟著變亮、跟亮度互相拉扯 */
    /* 大片爆白（>3%）不把白往下壓：壓了也救不回細節，只會變成一片灰 */
    const keyM=P.bright[3], wHi=an.clip>0.03?1:T.white[1], wLo=s0.white>s0[keyM]+0.05?[T.white[0],wHi]:[0,wHi];
    /* 先白平衡，再亮度 → 黑 → 白（黑白只在超出範圍時拉回），再鮮豔度、膚色；最後亮度、黑白再對一次 */
    if(an.neu){ solve('temp',tgt.b); solve('tint',tgt.a); }
    for(let pass=0;pass<4;pass++){
      const v0=JSON.stringify(v);
      solve('bright',tgt[P.bright[3]]);
      solve('black',band(T.black,s.black));
      solve('white',band(wLo,s.white));
      solve('bright',tgt[P.bright[3]]);   /* 黑白動完臉（主角）的亮度可能跑掉 → 以亮度為準 */
      if(!pass){ solve('sat',tgt.chroma); if(an.skin) solve('skin',tgt.skinC); }
      if(pass && JSON.stringify(v)===v0) break;   /* 都不用再動了 */
    }
    if(an.neu && (Math.abs(s.a-tgt.a)>0.003||Math.abs(s.b-tgt.b)>0.003)){ solve('temp',tgt.b); solve('tint',tgt.a); }
    sync();
  }finally{ GRADE_FAST=fast; }
  an.evals=evals; an.solveMs=Math.round(performance.now()-t0);
  /* 大片爆白：亮部（局部）往回拉 */
  if(an.clip>0.01) g.hi=Math.min(g.hi,-R(Math.min(45,10+an.clip*400)));
  an.before=s0; an.after=s; an.look=look;
  const b=_fujiBase(look);
  an.set={bright:R(v.bright), black:R(v.black), white:R(v.white), sat:o.sat-b.opts.sat, temp:R(v.temp-b.opts.temp), tint:R(v.tint-b.opts.tint), skin:R(v.skin), hi:g.hi};
  Object.assign(st,{filmId:n.filmId, opts:o, grade:g, ai:look});
  return true;
}
/* 日系富士：每張照片往 FUJI_REF_JP（擁有者那 17 張的共同樣子）走七成。照片差多少就調多少 → 每張調法都不一樣
   ① 白平衡：跟直出同一套（灰白的點往中性修，找不到真的灰白就少修），轉盤不夠用紅／綠／藍曲線
   ② 亮暗：量這張的亮度分布（2～98%），每個點往標準走七成（一次最多 0.25）。用一條平滑的曲線去貼
      （黑點 b、白點 w、中間調 γ、對比 c 四個量，L→b+(w−b)·S(L^γ,c)，格子搜尋＋最小平方），換成 RGB 曲線的 10 個點
      （曲線分頁看得到、可以再拉）。不直接逐點對：顏色鮮豔的照片逐點對會拉出很陡的折線（色階斷層）。試算再修 2 次
   ③ 濃淡：平均彩度往標準走六成（kC，最多淡到約七成五；本來就比標準淡的不補）。先用負的自然飽和度（淡的顏色降多、很鮮豔的重點色和膚色降少，
      紅毛衣那種重點色才不會被洗掉），不夠再降飽和度
   ④ 色調：固定的底片色調（FUJI_REF_JP.tint）→ 分級三個區域的色相＋強度
   ⑤ 亮暗再對一次（③④會讓亮度跑一點） */
let _cgHueTab=null;
function _cgFromVec(v){   /* OKLab 的 (a,b) 位移 → 分級 [色相, 強度, 0]（強度 100＝0.05） */
  if(!_cgHueTab){ _cgHueTab=[]; for(let h=0;h<360;h++){ const [,a,b]=rgb2oklab(..._hsv2rgb(h)); _cgHueTab.push(Math.atan2(b,a)); } }
  const len=Math.hypot(v[0],v[1]); if(len<1e-5) return [0,0,0];
  const t=Math.atan2(v[1],v[0]); let best=0, bd=9;
  for(let h=0;h<360;h++){ const d=Math.abs(Math.atan2(Math.sin(_cgHueTab[h]-t),Math.cos(_cgHueTab[h]-t))); if(d<bd){ bd=d; best=h; } }
  return [best, Math.min(100,Math.round(len/0.05*100)), 0];
}
function _fujiApplyJP(st,an){
  const RF=FUJI_REF_JP, R=Math.round, cl=(x,a,b)=>Math.max(a,Math.min(b,x));
  const n=_fujiBase('jp'), g=n.grade, o=n.opts;
  const L2v=L=>{ const Y=Math.max(0,L)**3; return 255*(Y<=0.0031308?12.92*Y:1.055*Math.pow(Y,1/2.4)-0.055); };
  let evals=0; const t0=performance.now();
  const stat=()=>{ evals++; return _fujiStats(_fujiRender(an,n),an); };
  let s0, s;
  /* 一個量的割線法（量測隨 x 單調），最多試 4 次，留最接近的 */
  const solve1=(x0,set,meas,t,lo,hi,step,tol)=>{
    let xa=x0, ma=meas(s); if(ma===undefined||Math.abs(ma-t)<=tol) return x0;
    let best=[Math.abs(ma-t),xa,s], xb=xa+(t>ma?step:-step);
    for(let i=0;i<4;i++){
      xb=cl(xb,lo,hi); if(Math.abs(xb-xa)<0.5) break;
      set(xb); const sb=stat(), mb=meas(sb), e=Math.abs(mb-t);
      if(e<best[0]) best=[e,xb,sb]; if(e<=tol) break;
      const d=(mb-ma)/(xb-xa);
      xa=xb; ma=mb; xb=Math.abs(d)>1e-9?xa+(t-ma)/d:xa+(t>ma?step:-step);
    }
    set(best[1]); s=best[2]; return best[1];
  };
  const wb={temp:0,tint:0};
  const setWB=()=>{
    o.temp=R(cl(wb.temp,-50,50)); o.tint=R(cl(wb.tint,-50,50));
    const et=wb.temp-o.temp, ei=wb.tint-o.tint, ch=d=>Math.abs(d)>=1?[[0,0],[128,R(128+d)],[255,255]]:[[0,0],[255,255]];
    g.curve.r=ch(et*0.3); g.curve.g=ch(-ei*0.35); g.curve.b=ch(-et*0.3);
  };
  const fast=GRADE_FAST; GRADE_FAST=true; an._ref=RF.P;
  let tL=null;
  const fitTone=t=>{   /* 回傳最貼近 t 的 {b,w,ga,c} */
    const x=s0q, wt=[1,1,1,2,1,1,1]; let best=null;
    for(let ga=0.35;ga<=1.8001;ga+=0.05) for(let c=-0.8;c<=0.8001;c+=0.1){
      const u=x.map(v=>{ const y=Math.pow(Math.max(0,v),ga); return y+c*y*(1-y)*(2*y-1); });
      let A=0,B=0,C=0,D=0,E=0;   /* 最小平方：t ≈ b(1−u)+w·u */
      u.forEach((ui,i)=>{ const p=1-ui, w=wt[i]; A+=w*p*p; B+=w*p*ui; C+=w*ui*ui; D+=w*p*t[i]; E+=w*ui*t[i]; });
      const det=A*C-B*B; if(Math.abs(det)<1e-12) continue;
      const b=cl((D*C-B*E)/det,0,0.4), w_=cl((A*E-B*D)/det,0.88,1);
      let err=0; u.forEach((ui,i)=>{ const e=b+(w_-b)*ui-t[i]; err+=wt[i]*e*e; });
      if(!best||err<best.err) best={b,w:w_,ga,c,err};
    }
    return best;
  };
  const tone=f=>{   /* 套到 RGB 曲線：灰色的 OKLab L＝∛Y，照 f 換算 */
    const X=[0,24,48,80,112,144,176,208,232,255];
    let prev=-1; g.curve.rgb=X.map(x=>{ const c=x/255, Y=c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4), Li=Math.cbrt(Y);
      const y=Math.pow(Li,f.ga), u=y+f.c*y*(1-y)*(2*y-1); let o=R(cl(L2v(f.b+(f.w-f.b)*u),0,255)); o=Math.max(o,prev); prev=o; return [x,o]; });
  };
  let s0q=null, fit=null;
  try{
    s=s0=stat();
    /* ① 白平衡 */
    if(an.neu){
      const conf=cl((0.06-(an.neuC??0))/0.035,0.55,1);
      const tb=s0.b+0.85*conf*(0-s0.b), ta=s0.a+0.85*conf*conf*(0.002-s0.a);
      wb.temp=solve1(0,x=>{wb.temp=x;setWB();},m=>m.b,tb,-110,110,15,0.0015);
      wb.tint=solve1(0,x=>{wb.tint=x;setWB();},m=>m.a,ta,-80,80,12,0.0015);
    }
    /* ② 亮暗 */
    s0q=s.q.slice(); const cW=s.chroma;   /* 濃淡以調亮之前為準（暗部抬亮時 RGB 曲線會把藏在暗處的偏色放大） */
    tL=s0q.map((x,i)=>x+cl(RF.k*(RF.q[i]-x),-RF.kMax,RF.kMax));
    for(let i=1;i<tL.length;i++) tL[i]=Math.max(tL[i],tL[i-1]+0.005);
    let tA=tL.slice(); fit=fitTone(tA); tone(fit); s=stat();
    const toneFix=()=>{   /* 量出來跟目標差（鮮豔的顏色曲線推不太動）→ 目標補差距再貼一次 */
      const e=tL.map((t,i)=>t-s.q[i]); if(Math.max(...e.map(Math.abs))<0.012) return false;
      tA=tA.map((t,i)=>t+cl(e[i],-0.06,0.06)); fit=fitTone(tA); tone(fit); s=stat(); return true; };
    for(let it=0;it<2;it++) if(!toneFix()) break;
    /* ③ 濃淡 */
    if(cW>1e-4){
      const tC=cW*Math.pow(cl(RF.C/cW,0.6,1),RF.kC);   /* 本來就比標準淡的不補（日系就是淡，雪景、陰天補了反而髒） */
      if(tC<s.chroma*0.99){
        g.vib=R(solve1(0,x=>{g.vib=R(x);},m=>m.chroma,tC,-80,0,30,tC*0.03));
        if(s.chroma>tC*1.03) o.sat=R(solve1(0,x=>{o.sat=R(x);},m=>m.chroma,tC,-30,0,10,tC*0.03));
      }
    }
    /* ④ 色調 */
    g.cg.sh=_cgFromVec(RF.tint.sh); g.cg.mid=_cgFromVec(RF.tint.md); g.cg.hi=_cgFromVec(RF.tint.hi);
    s=stat();
    /* ⑤ 亮暗再對一次 */
    toneFix();
  }finally{ GRADE_FAST=fast; delete an._ref; }
  an.evals=evals; an.solveMs=Math.round(performance.now()-t0);
  an.before=s0; an.after=s; an.look='jp';
  const d=(k,i)=>R(((s[k]?.[i]??0)-(s0[k]?.[i]??0))*100);
  an.set={bright:d('q',3), black:d('q',0), white:d('q',6), sat:R((s.chroma/Math.max(1e-4,s0.chroma)-1)*100),
          temp:R(wb.temp), tint:R(wb.tint), vib:g.vib, hi:g.hi, cg:[g.cg.sh,g.cg.mid,g.cg.hi].map(c=>c.slice(0,2))};
  Object.assign(st,{filmId:n.filmId, opts:o, grade:g, ai:'jp'});
  return true;
}
/* 給使用者看的一句話：AI 依這張照片調了什麼 */
function fujiNote(an){
  const S=an.set; if(!S) return 'AI 調色完成';
  const a=[];
  if(Math.abs(S.bright)>=8) a.push(S.bright>0?'調亮':'調暗');
  if(S.black<=-15||S.white>=15) a.push('加深黑白');
  else if(S.black>=15||S.white<=-15) a.push('收亮暗');
  if(Math.abs(S.sat)>=5) a.push(S.sat<0?'降鮮豔':'補鮮豔');
  if(Math.abs(S.temp)>=6||Math.abs(S.tint)>=5) a.push(Math.abs(S.temp)>=Math.abs(S.tint)?(S.temp<0?'去黃':'去藍'):(S.tint<0?'去洋紅':'去綠'));
  if(Math.abs(S.skin)>=8) a.push('膚色');
  if(an.look==='jp'){   /* 日系：bright／black／white 是亮度分布中間／最暗／最亮變了多少（×100），sat 是彩度變了幾 % */
    a.length=0;
    if(Math.abs(S.bright)>=3) a.push(S.bright>0?'調亮':'調暗');
    if(S.black>=3) a.push('黑色變霧');
    if(S.sat<=-8) a.push('顏色變淡'); else if(S.sat>=8) a.push('補鮮豔');
    if(Math.abs(S.temp)>=6||Math.abs(S.tint)>=5) a.push(Math.abs(S.temp)>=Math.abs(S.tint)?(S.temp<0?'去黃':'去藍'):(S.tint<0?'去洋紅':'去綠'));
    if((S.cg||[]).some(c=>c[1]>=6)) a.push('底片色調');
  } else if(an.clip>0.01) a.push('救亮部');
  return a.length?'AI 依這張照片：'+a.join('、'):'AI：這張本來就很接近，只套色調';
}

/* ═══ LUT 包：同網域 luts.zip，存在 IndexedDB（兩個版本共用同一份快取） ═══ */
const LUT_ZIP_URL = FL_BASE+'luts.zip';   /* 與網站同源，不會被跨網域安全機制擋下 */
const LUT_CACHE_KEY = 'filmlab_lut_cache_v2';
let LUT_CATEGORIES = [];  // [{name, luts:[lutObj]}]

/* 回傳載入支數；失敗丟錯。onStatus(msg)：給介面顯示進度 */
async function loadLutPack(onStatus){
  if(typeof JSZip === 'undefined') throw new Error('JSZip 未載入');
  let zipBlob = await loadCachedLutZip();
  if(!zipBlob){
    if(onStatus) onStatus('首次載入 LUT 包（約 15MB）…');
    const res = await fetch(LUT_ZIP_URL);
    if(!res.ok) throw new Error('HTTP '+res.status);
    zipBlob = await res.blob();
    await saveCachedLutZip(zipBlob);
  }
  const zip = await JSZip.loadAsync(zipBlob);
  const manifestFile = zip.file('manifest.json');
  if(!manifestFile) throw new Error('缺少 manifest.json');
  const manifest = JSON.parse(await manifestFile.async('string'));

  let total = 0;
  for(const cat of manifest.categories){
    const catLuts = [];
    for(const entry of cat.luts){
      const f = zip.file(entry.file);
      if(!f) continue;
      try{
        const text = await f.async('string');
        const parsed = parseCube(text);
        const id = 'lut_' + entry.file.replace(/[^\w]+/g,'_');
        const mode = detectLutMode(parsed);
        const lutObj = {
          type:'lut', id, name:entry.film, category:cat.name,
          desc: cat.name,
          stripe:'#c88ba8', data:parsed.data, size:parsed.size, mode,
          sliders:{ grain:20, vig:10 }
        };
        LUTS.push(lutObj);
        catLuts.push(lutObj);
        total++;
      }catch(e){ console.warn('LUT 解析失敗：',entry.file,e); }
    }
    if(catLuts.length){
      LUT_CATEGORIES.push({name: cat.name, luts: catLuts});
    }
  }
  return total;
}

/* IndexedDB 快取 LUT ZIP */
function openLutDb(){
  return new Promise(function(res,rej){
    const req = indexedDB.open('filmlab_lut_cache', 1);
    req.onupgradeneeded = function(){ req.result.createObjectStore('blobs'); };
    req.onsuccess = function(){ res(req.result); };
    req.onerror = function(){ rej(req.error); };
  });
}
async function loadCachedLutZip(){
  try{
    const db = await openLutDb();
    return await new Promise(function(res,rej){
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(LUT_CACHE_KEY);
      req.onsuccess = function(){ res(req.result || null); };
      req.onerror = function(){ rej(req.error); };
    });
  }catch(e){ return null; }
}
async function saveCachedLutZip(blob){
  try{
    const db = await openLutDb();
    await new Promise(function(res,rej){
      const tx = db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').put(blob, LUT_CACHE_KEY);
      tx.oncomplete = function(){ res(); };
      tx.onerror = function(){ rej(tx.error); };
    });
  }catch(e){ console.warn('快取失敗：',e); }
}
