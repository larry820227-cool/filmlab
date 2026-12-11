/* ════════════════════════════════════════
   FILM LAB v7.0 鏡頭：模擬 FUJINON XF35mm F1.4 R／（v7.4）XF56mm F1.2 R 的大光圈景深（手機版、電腦版共用）
   settings.lens = {f, fl, dist, fx, fy}
     f    ：光圈（0＝關閉，1.4～16；56mm 從 1.2 起）
     fl   ：鏡頭焦距 35／56（沒有＝35）
     dist ：對焦距離（公尺；null＝自動，用臉的大小推算）——跟真的鏡頭一樣，越近背景越糊
     fx,fy：對焦點（相對裁切後照片 0～1；null＝自動找主體）
   流程：
   1. AI 判斷遠近（Depth Anything V2 Small，在背景 worker 跑，一張照片只算一次 → photo.depth）
   2. 景深圖照裁切/旋轉對齊，用照片當導引把邊緣貼齊（guided filter）
   3. 依真實光學算每一點的模糊圈大小：35mm 焦距、APS-C 片幅（對角 28.2mm）
        模糊圈 = f²/(N·(s−f)) × |1 − (視差+β)/(對焦點視差+β)|
        （β 用人臉大小校正：多張不同遠近的臉 → 求得出來；不然最遠處當無限遠，β=0）
   4. 散景層（固定 LENS_RES 解析度）：
        - 光圈形狀：f/1.4 全開正圓；收光圈後 7 片圓角葉片 → 圓角七邊形
        - 貓眼：畫面邊緣的光斑被鏡筒切成橄欖形（全開最明顯，f/2.8 後幾乎消失）
        - 縱向色差：焦點後方的光斑外緣偏綠、前方偏洋紅（全開才有）
        - 亮點在線性光下擴散，光斑才會亮、圓
        - 前景擋住背景（清楚的主體不會被背景蓋到）
   5. 合成到目標尺寸：清楚的地方用原圖、模糊的地方用散景層；再加全開時的柔光（球面像差）與暗角
   人像模式（v7.4）：單人照、對焦在人身上 → 人整個清楚；背景層先把人摳掉、用周圍背景補起來再模糊（不會有白暈），最後照人像輪廓疊回
   散景層與目標尺寸無關 → 預覽和下載用同一層，兩邊結果一致
   這一步在底片濾鏡之前做（光學 → 底片），之後的顏色/顆粒照舊
════════════════════════════════════════ */
const LENS_BASE=(()=>{ try{ return new URL('.',document.currentScript.src).href; }catch(e){ return new URL('./',location.href).href; } })();
const LENS_MODEL=LENS_BASE+'models/depth-anything-v2-small-q8.onnx';
const LENS_FACE_MODEL=LENS_BASE+'models/ultraface-rfb-640.onnx';
const LENS_MATTE_MODEL=LENS_BASE+'models/birefnet-lite-640-lowmem.onnx';   /* v8.3：MODNet → BiRefNet-lite（MIT）：衣服不破洞、拿的東西/外套/帽子都算進來、髮絲清楚
   v8.4：可變形卷積改成一次算一列（models/README.md），結果一樣、記憶體 3GB → 1GB（原本 iPhone 會把網頁整個重開） */
const LENS_SEG_RES=640;
const LENS_STOPS=[0,1.4,2,2.8,4,5.6,8,11,16];
const LENS_STOPS56=[0,1.2,1.4,2,2.8,4,5.6,8,11,16];
/* 鏡頭：35＝XF35mm F1.4 R（標準）、56＝XF56mm F1.2 R（人像鏡：同樣構圖背景約糊 1.9 倍） */
const LENS_KINDS={35:{fl:35,name:'XF35mm F1.4 R'},56:{fl:56,name:'XF56mm F1.2 R'}};
function lensFl(L){ return L&&L.fl===56?56:35; }
function lensStops(L){ return lensFl(L)===56?LENS_STOPS56:LENS_STOPS; }
const LENS_DISTS=[0.3,0.35,0.4,0.5,0.6,0.7,0.8,1,1.2,1.5,2,2.5,3,4,5,7,10];
const LENS_RES=800;          /* 景深圖/散景層的長邊 */
const LENS_RMAX=36;          /* 散景層上最大模糊半徑（px） */
const LENS_FG_BLUR=false;    /* 比對焦點近的東西要不要糊。v8.3：朗軒看草莓園那張（兩側草叢離鏡頭很近）選「只糊人後面」→ 關掉；
                                打開就是真實鏡頭（前景也糊，_lensCocSeam／_lensBleed 才有作用） */
const LENS_FG_CAP=0.6;       /* v8.5 人像模式「浮在前面」的近景（沒連著人，像畫面邊上的牆）也糊，但最多糊到無限遠的 0.6 倍：
                                朗軒看巷子那張選「最左邊的牆也糊」；草莓園那次嫌的是草叢糊得比後面的牆還多 */
const LENS_SEP_Q=0.85;       /* v8.5 人像模式：比人遠的東西，視差比 q（1＝跟人一樣遠）從 1 到這個值之間，至少補糊到「這張背景的一般程度」 */
const LENS_F=35, LENS_DIAG=28.2;
function defaultLens(){ return {f:0, fl:35, dist:null, fx:null, fy:null}; }   /* dist:null＝自動（用人臉推算） */
function lensActive(st){ return !!(st && st.lens && st.lens.f>0); }
const LENS={ status:'', worker:null, jobs:new Map(), jobId:0, gl:null, glTried:false, idleT:0, lastModel:null };

/* ── 光圈對應的鏡頭特性（依 XF35mm F1.4 R 的實拍特性調）── */
function lensTraits(N){
  const t=(a,b,c,d,e)=>N<=1.4?a:N<=2?b:N<=2.8?c:N<=4?d:e;
  return {
    blade: t(0,0.3,0.6,0.8,0.9),        /* 0＝正圓，1＝七邊形 */
    cat:   t(0.55,0.32,0.12,0.03,0),    /* 貓眼 */
    ca:    t(0.05,0.03,0.012,0,0),      /* 縱向色差 */
    rim:   t(0.18,0.15,0.12,0.1,0.08),  /* 光斑邊緣稍亮 */
    glow:  t(0.22,0.09,0.03,0,0),       /* 全開柔光（球面像差） */
    halo:  t(0.1,0.05,0.015,0,0),       /* v8.3 全開時清楚的地方混一層淡光（跟背景一樣柔）；收光圈就沒有（專業鏡頭 f/2.8 以後主體是銳利的） */
    vig:   t(0.8,0.45,0.25,0.15,0.1),   /* 角落暗幾格（EV） */
  };
}

/* ═══ 1. AI 景深 ═══ */
function _lensStatus(s){ LENS.status=s; if(FL_HOOKS.lensStatus) FL_HOOKS.lensStatus(s); }
function _lensOnMsg(m){
  if(m.type==='progress'){
    if(m.phase==='download') _lensStatus(m.total?`下載 AI 模型 ${Math.round(m.loaded/m.total*100)}%（第一次才要，照片不會上傳）`:'下載 AI 模型…（第一次才要，照片不會上傳）');
    else if(m.phase==='init') _lensStatus('啟動 AI…');
    else if(m.phase==='infer') _lensStatus('AI 正在判斷遠近…');
    return;
  }
  const j=LENS.jobs.get(m.id); if(!j) return;
  LENS.jobs.delete(m.id);
  if(m.ok){
    /* 去背跑完馬上關（下一個工作本來就會開新的 worker）：不然主執行緒接著算散景時，worker 的 0.9GB 還沒放掉 → 疊在一起最高 */
    if(!LENS.jobs.size){ if(j.model===LENS_MATTE_MODEL && LENS.worker){ clearTimeout(LENS.idleT); LENS.worker.terminate(); LENS.worker=null; LENS.lastModel=null; } else _lensIdleLater(); }
    j.res(m); return;
  }
  /* worker 裡跑不起來（例如舊版 Safari 的 worker 不支援動態載入）→ 之後都改在主執行緒跑 */
  console.warn('鏡頭 worker 執行失敗，改在主執行緒跑：',m.error);
  if(LENS.worker){ LENS.worker.terminate(); LENS.worker=false; }
  const js=[j,...LENS.jobs.values()]; LENS.jobs.clear();
  js.forEach(q=>_lensRunMain(q.model,q.input,q.dims,q.big).then(q.res,q.rej));
}
/* 主執行緒備案（worker 開不起來時） */
const _lensMainSess={};
async function _lensRunMain(model,input,dims,big){
  if(!_lensMainSess[model]) _lensMainSess[model]=(async()=>{
    if(typeof ort==='undefined'){
      await new Promise((res,rej)=>{ const s=document.createElement('script'); s.src=LENS_BASE+'vendor/ort/ort.wasm.min.js'; s.onload=res; s.onerror=()=>rej(new Error('AI 程式載入失敗')); document.head.appendChild(s); });
    }
    ort.env.wasm.wasmPaths=LENS_BASE+'vendor/ort/'; ort.env.wasm.numThreads=1; ort.env.logLevel='error';
    if(big) _lensStatus('下載 AI 模型…（第一次才要，照片不會上傳）');
    const buf=new Uint8Array(await (await fetch(model)).arrayBuffer());
    if(big) _lensStatus('啟動 AI…');
    return ort.InferenceSession.create(buf,{executionProviders:['wasm'],logSeverityLevel:3});
  })();
  _lensMainSess[model].catch(()=>{ delete _lensMainSess[model]; });
  const s=await _lensMainSess[model];
  if(big) _lensStatus('AI 正在判斷遠近…');
  const out=await s.run({[s.inputNames[0]]:new ort.Tensor('float32',input,dims)});
  return {outs:s.outputNames.map(n=>({data:new Float32Array(out[n].data),dims:out[n].dims}))};
}
/* v8.4 AI 跑完 3 秒沒新工作就把 worker 關掉：wasm 的記憶體只會長不會縮（去背跑一次就一直佔著約 1GB），
   留著 → iPhone 上繼續調照片時記憶體不夠，Safari 把整個網頁重開（跳回一開始的畫面、照片不見）。
   下次要用再開一個（模型在快取裡不用重新下載，只多約 1～2 秒啟動） */
const LENS_IDLE_MS=3000;
function _lensIdleLater(){
  clearTimeout(LENS.idleT);
  LENS.idleT=setTimeout(()=>{ if(LENS.worker && !LENS.jobs.size){ LENS.worker.terminate(); LENS.worker=null; LENS.lastModel=null; } },LENS_IDLE_MS);
}
function _lensRun(model,input,dims,big){
  clearTimeout(LENS.idleT);
  if(LENS.worker===false) return _lensRunMain(model,input,dims,big);
  /* 去背每跑一次就換一個新的 worker：同一個 worker 先跑景深再跑去背、或連跑兩次去背（第二段精修），wasm 記憶體會一直往上疊（不會縮、舊的空間重用不到）
     → 實測最高多 0.5GB。關掉後記憶體馬上還回去；代價是每次多約 1 秒啟動模型（模型在快取裡，不用重新下載） */
  if(LENS.worker && !LENS.jobs.size && LENS.lastModel && (LENS.lastModel===LENS_MATTE_MODEL || model===LENS_MATTE_MODEL)){ LENS.worker.terminate(); LENS.worker=null; }
  LENS.lastModel=model;
  try{
    if(!LENS.worker){
      LENS.worker=new Worker(LENS_BASE+'lens-worker.js?v=2');
      LENS.worker.onmessage=e=>_lensOnMsg(e.data);
      LENS.worker.onerror=e=>{ e.preventDefault&&e.preventDefault(); console.warn('鏡頭 worker 失敗，改在主執行緒跑',e.message);
        LENS.worker.terminate(); LENS.worker=false;
        const js=[...LENS.jobs.values()]; LENS.jobs.clear();
        js.forEach(j=>_lensRunMain(j.model,j.input,j.dims,j.big).then(j.res,j.rej)); };
    }
    const id=++LENS.jobId;
    return new Promise((res,rej)=>{
      LENS.jobs.set(id,{res,rej,model,input:input.slice(),dims,big});
      LENS.worker.postMessage({id,base:LENS_BASE,model,input,dims,big},[input.buffer]);
    });
  }catch(err){ LENS.worker=false; return _lensRunMain(model,input,dims,big); }
}
function _lensPixels(img,w,h,cr){
  const c=document.createElement('canvas'); c.width=w; c.height=h;
  const x=c.getContext('2d',{willReadFrequently:true}); x.imageSmoothingQuality='high';
  if(cr) x.drawImage(img,cr.x,cr.y,cr.w,cr.h,0,0,w,h); else x.drawImage(img,0,0,w,h);
  return x.getImageData(0,0,w,h).data;
}
/* 人臉偵測（UltraFace RFB-640）：回傳 [{x0,y0,x1,y1,s}]（相對原圖 0～1） */
async function _lensFaces(img){
  const w=640, h=480, d=_lensPixels(img,w,h), n=w*h, f=new Float32Array(3*n);
  for(let i=0;i<n;i++) for(let k=0;k<3;k++) f[k*n+i]=(d[i*4+k]-127)/128;
  const r=await _lensRun(LENS_FACE_MODEL,f,[1,3,h,w],false);
  const sc=r.outs.find(o=>o.dims[o.dims.length-1]===2).data, bx=r.outs.find(o=>o.dims[o.dims.length-1]===4).data;
  const cand=[];
  for(let i=0;i<sc.length/2;i++){ const s=sc[i*2+1]; if(s>0.7) cand.push({s,x0:bx[i*4],y0:bx[i*4+1],x1:bx[i*4+2],y1:bx[i*4+3]}); }
  cand.sort((a,b)=>b.s-a.s);
  const iou=(a,b)=>{ const ix=Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0)), iy=Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
    const I=ix*iy; return I/((a.x1-a.x0)*(a.y1-a.y0)+(b.x1-b.x0)*(b.y1-b.y0)-I); };
  const keep=[];
  for(const c of cand){ if(keep.every(k=>iou(k,c)<0.3)) keep.push(c); if(keep.length>=60) break; }
  return keep;
}
/* 單人照？只有一張「主要」的臉（比它小很多的路人不算），而且臉不能太小（全身照、遠景不用）
   → 才另外跑人像輪廓 AI。團體照用它會漏人、把腿縫當人，所以只在單人時用 */
function _lensSinglePerson(faces,W,H){
  if(!faces.length) return false;
  const hs=faces.map(f=>(f.y1-f.y0)*H/Math.max(W,H)), hm=Math.max(...hs);
  return hm>=0.06 && hs.filter(h=>h>=hm*0.4).length===1;
}
/* 主體輪廓（v8.3 BiRefNet-lite，MIT）：回傳灰階 canvas（白＝主體，原圖方向，LENS_SEG_RES 正方形，用的時候拉回原比例）
   照片拉成正方形餵進去（模型就是這樣訓練的），輸出是 logit → sigmoid */
async function _lensMatte(img,cr){
  const R=LENS_SEG_RES, d=_lensPixels(img,R,R,cr), n=R*R, f=new Float32Array(3*n);
  const MU=[0.485,0.456,0.406], SD=[0.229,0.224,0.225];
  for(let i=0;i<n;i++) for(let k=0;k<3;k++) f[k*n+i]=(d[i*4+k]/255-MU[k])/SD[k];
  const r=(await _lensRun(LENS_MATTE_MODEL,f,[1,3,R,R],true)).outs[0];
  const ow=r.dims[r.dims.length-1], oh=r.dims[r.dims.length-2];
  const c=document.createElement('canvas'); c.width=ow; c.height=oh;
  const x=c.getContext('2d'), id=x.createImageData(ow,oh);
  for(let i=0;i<ow*oh;i++){ const v=Math.round(255/(1+Math.exp(-r.data[i]))); id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=v; id.data[i*4+3]=255; }
  x.putImageData(id,0,0);
  return c;
}
/* v8.3 輪廓精修（第二段）：主體在畫面裡小（全身照）時，640 的輸入裡人只有一兩百像素 → 邊緣（牌子、手指、髮絲）太軟
   → 找出主體範圍（外擴 10%），裁出來再跑一次，貼回去。先用第一段的結果顯示，精修好再自動重畫（不用多等）
   主體已經佔畫面 70% 以上就不用（裁了也差不多） 實測：跑道/球場全身照邊緣誤差 2.8 → 1.5～1.8 */
async function _lensMatteRefine(photo,img){
  const m0=photo.matte, out=await _lensMatteRefined(m0,img);
  if(!out || photo.matte!==m0) return;
  photo.matte=out;
  if(FL_HOOKS.lensReady) FL_HOOKS.lensReady(photo);
}
/* 精修本身（v8.8 抽出來，局部的「人物」也用）：回傳新的輪廓 canvas；不需要精修回傳 null */
async function _lensMatteRefined(m0,img){
  const W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
  const R=m0.width, md=m0.getContext('2d').getImageData(0,0,R,m0.height).data, RH=m0.height;
  let x0=R, x1=-1, y0=RH, y1=-1;
  for(let y=0;y<RH;y++) for(let x=0;x<R;x++) if(md[(y*R+x)*4]>127){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  if(x1<0) return;
  let cx0=x0/R*W, cx1=(x1+1)/R*W, cy0=y0/RH*H, cy1=(y1+1)/RH*H;
  const mg=0.1*Math.max(cx1-cx0,cy1-cy0)+8;
  cx0=Math.max(0,Math.floor(cx0-mg)); cy0=Math.max(0,Math.floor(cy0-mg)); cx1=Math.min(W,Math.ceil(cx1+mg)); cy1=Math.min(H,Math.ceil(cy1+mg));
  if((cx1-cx0)*(cy1-cy0)>=0.7*W*H) return;
  const cr={x:cx0,y:cy0,w:cx1-cx0,h:cy1-cy0};
  const c2=await _lensMatte(img,cr);
  /* 合成：原圖比例、長邊 2048 */
  const s=Math.min(1,2048/Math.max(W,H)), MW=Math.max(2,Math.round(W*s)), MH=Math.max(2,Math.round(H*s));
  const out=document.createElement('canvas'); out.width=MW; out.height=MH;
  const ox=out.getContext('2d'); ox.imageSmoothingQuality='high';
  ox.drawImage(m0,0,0,MW,MH);
  ox.drawImage(c2,cr.x*s,cr.y*s,cr.w*s,cr.h*s);
  return out;
}
/* v8.8 局部「人物」：AI 框出照片裡的人（沒有人就框主角）。跟鏡頭用同一個 BiRefNet-lite
   photo.subjMatte＝灰階 canvas（白＝人物，原圖方向）；photo._smGen 每次更新加一（遮罩快取、放大快取用）
   鏡頭已經算好（單人照）就直接拿來用，不重跑 */
let _smGen=0;
function ensureSubjectMatte(photo){
  if(photo.subjMatte) return Promise.resolve(photo.subjMatte);
  if(photo._smP) return photo._smP;
  photo._smErr=null;
  photo._smP=(async()=>{
    let m=null;
    if(photo.matte){ if(photo._matteRefine) await photo._matteRefine; m=photo.matte; }
    else{
      const img=photo.img;
      m=await _lensMatte(img);
      try{ m=(await _lensMatteRefined(m,img))||m; }catch(err){ console.warn('人物輪廓精修失敗（用第一段的）',err); }
    }
    photo.subjMatte=m; photo._smGen=++_smGen;
    if(FL_HOOKS.subjectReady) FL_HOOKS.subjectReady(photo);
    return m;
  })();
  photo._smP.catch(err=>{ photo._smP=null; photo._smErr=err; console.warn('找人物失敗',err); if(FL_HOOKS.subjectReady) FL_HOOKS.subjectReady(photo); });
  return photo._smP;
}
/* 試過用導向濾波（亮度當導引）把人物邊緣貼齊照片：人跟背景亮度接近時（米色毛帽 vs 灰牆）反而多出一圈白光 → 不用，AI 原本的邊緣最乾淨 */
function photoHasSubjectMask(p){ return !!(p && p.settings.masks && p.settings.masks.some(m=>m.type==='subject' && maskHasEffect(m))); }
/* 用人臉校正距離：臉的實際高度差不多（約 22cm），臉框越小＝越遠。
   AI 的視差只知道「相對遠近」（差一個比例和一個位移），用臉框高度 h（佔對角線比例）回推：
     h ≈ c·(n+β)  → 任何一點的距離 s = LENS_FACE_F/(c·(n+β))
   兩張以上不同遠近的臉 → 比例和位移都求得出來；只有一張臉 → 位移當 0（最遠處當無限遠） */
const LENS_FACE_H=0.22, LENS_FACE_F=LENS_F*LENS_FACE_H*1000/LENS_DIAG;   /* s(mm)·h = 這個常數 */
function _lensCalibrate(faces,dd,ow,oh,W,H){
  const diag=Math.hypot(W,H), pts=[]; let rel=0, relN=0, relH=0;
  for(const f of faces){
    const v=[], bx0=f.x0+(f.x1-f.x0)*0.3, bx1=f.x1-(f.x1-f.x0)*0.3, by0=f.y0+(f.y1-f.y0)*0.2, by1=f.y1-(f.y1-f.y0)*0.4;
    for(let y=Math.floor(by0*oh);y<=Math.ceil(by1*oh);y++) for(let x=Math.floor(bx0*ow);x<=Math.ceil(bx1*ow);x++){
      if(x>=0&&y>=0&&x<ow&&y<oh) v.push(dd[(y*ow+x)*4]/255); }
    if(!v.length) continue;
    v.sort((a,b)=>a-b);
    const n=v[v.length>>1], h=(f.y1-f.y0)*H/diag;
    if(n>0.02 && h>0.004) pts.push({n,h});
    /* 最大那張臉中間（眼睛到鼻子）的遠近起伏：AI 會把近拍的臉起伏放大好幾倍 → 之後拿來當「這張照片裡的人有多厚」 */
    if(h>relH && v.length>=9){ relH=h; relN=n; rel=v[Math.floor((v.length-1)*0.9)]-v[Math.floor((v.length-1)*0.1)]; }
  }
  const R={rel,relN};
  if(!pts.length) return {c:0,beta:0,n:0,...R};
  const med=a=>{ a.sort((x,y)=>x-y); return a[a.length>>1]; };
  const ns=pts.map(p=>p.n), spread=Math.max(...ns)-Math.min(...ns);
  if(pts.length>=3 && spread>=0.08){
    const sl=[];
    for(let i=0;i<pts.length;i++) for(let j=i+1;j<pts.length;j++){ const dn=pts[j].n-pts[i].n; if(Math.abs(dn)>0.04) sl.push((pts[j].h-pts[i].h)/dn); }
    if(sl.length){
      const c=med(sl), b=med(pts.map(p=>p.h-c*p.n)), beta=c>0?b/c:-1;
      if(c>0 && beta>-0.02) return {c,beta:Math.min(10,Math.max(0,beta)),n:pts.length,fit:true,...R};
    }
  }
  return {c:med(pts.map(p=>p.h/p.n)),beta:0,n:pts.length,fit:false,...R};
}
/* 自動距離（公尺）：有臉就用臉校正；沒有就當 2 公尺（35mm 的距離）
   56mm 要拍出一樣的構圖得站遠一點 → ×56/35 */
function lensAutoDist(photo,nf){
  const cal=photo.lensCal, k=lensFl(photo.settings.lens)/35;
  if(!cal||!(cal.c>0)) return 2*k;
  return Math.min(30,Math.max(0.3,LENS_FACE_F/(cal.c*(nf+cal.beta))/1000*k));
}
/* 目前實際用的對焦距離（介面顯示「自動 2.3m」用） */
function lensDistNow(photo){
  const L=photo.settings.lens;
  if(L.dist) return L.dist;
  if(!photo.depth) return null;
  return lensAutoDist(photo,lensFocusDisp(photo));
}
/* 一張照片算一次：photo.depth＝canvas（灰階，越白越近，方向跟 photo.img 一樣）、photo.faces＝人臉框 */
function ensureDepth(photo){
  if(photo.depth) return Promise.resolve(photo.depth);
  if(photo._depthP) return photo._depthP;
  photo._depthP=(async()=>{
    const img=photo.img, W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    const s=518/Math.max(W,H);
    const w=Math.max(14,Math.round(W*s/14)*14), h=Math.max(14,Math.round(H*s/14)*14);
    const d=_lensPixels(img,w,h), n=w*h, f=new Float32Array(3*n);
    const M=[0.485,0.456,0.406], S=[0.229,0.224,0.225];
    for(let i=0;i<n;i++) for(let k=0;k<3;k++) f[k*n+i]=(d[i*4+k]/255-M[k])/S[k];
    const t0=performance.now();
    const r=(await _lensRun(LENS_MODEL,f,[1,3,h,w],true)).outs[0];
    const ow=r.dims[r.dims.length-1], oh=r.dims[r.dims.length-2];
    /* 用 0.5%～99.5% 百分位正規化成 0～1（0＝最遠，當作無限遠） */
    const srt=Float32Array.from(r.data).sort();
    const lo=srt[Math.floor(srt.length*0.005)], hi=srt[Math.floor(srt.length*0.995)];
    const dc=document.createElement('canvas'); dc.width=ow; dc.height=oh;
    const dx=dc.getContext('2d'), id=dx.createImageData(ow,oh);
    for(let i=0;i<ow*oh;i++){
      const v=Math.round(Math.min(1,Math.max(0,(r.data[i]-lo)/(hi-lo||1)))*255);
      id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=v; id.data[i*4+3]=255;
    }
    dx.putImageData(id,0,0);
    _lensStatus('找人臉…');
    let faces=[];
    try{ faces=await _lensFaces(img); }catch(err){ console.warn('人臉偵測失敗（改用畫面中央對焦）',err); }
    photo.faces=faces; photo.lensCal=_lensCalibrate(faces,id.data,ow,oh,W,H);
    photo.matte=null; photo.matteSubj=false;
    /* 單人照找人像輪廓；v8.3：完全找不到臉（側臉、背影、人很小、寵物、物品）也跑，當成「主體」對焦（_lensSubjectFocus） */
    const single=_lensSinglePerson(faces,W,H);
    if(single || !faces.length){
      _lensStatus(single?'找人像輪廓…（第一次要下載 AI，約 49MB）':'找主體…（第一次要下載 AI，約 49MB）');
      try{ photo.matte=await _lensMatte(img); photo.matteSubj=!single; }catch(err){ console.warn('人像輪廓失敗（照一般方式算）',err); }
      if(photo.matte) photo._matteRefine=_lensMatteRefine(photo,img).catch(err=>console.warn('輪廓精修失敗（用第一段的）',err)).then(()=>{ photo._mrDone=true; if(photo._pfBk && lensActive(photo.settings)) _lensPrefetchSoon(photo); });
    }
    photo.depth=dc; photo.depthMs=performance.now()-t0;
    _lensStatus('');
    return dc;
  })();
  photo._depthP.catch(err=>{ photo._depthP=null; _lensStatus('AI 景深失敗：'+err.message); });
  return photo._depthP;
}

/* ═══ 2. 對齊裁切＋邊緣貼齊 ═══ */
function _boxMean(src,w,h,r){
  const tmp=new Float32Array(w*h), out=new Float32Array(w*h);
  for(let y=0;y<h;y++){
    const o=y*w; let s=0;
    for(let x=-r;x<=r;x++) s+=src[o+Math.min(w-1,Math.max(0,x))];
    for(let x=0;x<w;x++){
      tmp[o+x]=s/(2*r+1);
      s+=src[o+Math.min(w-1,x+r+1)]-src[o+Math.max(0,x-r)];
    }
  }
  for(let x=0;x<w;x++){
    let s=0;
    for(let y=-r;y<=r;y++) s+=tmp[Math.min(h-1,Math.max(0,y))*w+x];
    for(let y=0;y<h;y++){
      out[y*w+x]=s/(2*r+1);
      s+=tmp[Math.min(h-1,y+r+1)*w+x]-tmp[Math.max(0,y-r)*w+x];
    }
  }
  return out;
}
function _guided(I,P,w,h,r,eps){
  const n=w*h, IP=new Float32Array(n), II=new Float32Array(n);
  for(let i=0;i<n;i++){ IP[i]=I[i]*P[i]; II[i]=I[i]*I[i]; }
  const mI=_boxMean(I,w,h,r), mP=_boxMean(P,w,h,r), mIP=_boxMean(IP,w,h,r), mII=_boxMean(II,w,h,r);
  const A=new Float32Array(n), B=new Float32Array(n);
  for(let i=0;i<n;i++){ const v=mII[i]-mI[i]*mI[i], cv=mIP[i]-mI[i]*mP[i]; A[i]=cv/(v+eps); B[i]=mP[i]-A[i]*mI[i]; }
  const mA=_boxMean(A,w,h,r), mB=_boxMean(B,w,h,r), q=new Float32Array(n);
  for(let i=0;i<n;i++) q[i]=Math.min(1,Math.max(0,mA[i]*I[i]+mB[i]));
  return q;
}
/* 遠近圖的邊緣貼齊照片真正的邊（加權中位數）：
   AI 遠近圖在人和背景交界是一段「漸層」→ 頭髮、肩膀邊緣會變半糊。
   只在遠近有落差的地方做：看周圍 13×13 的點，顏色跟自己越像的權重越大，取遠近值的「中位數」
   → 交界變成乾淨的一刀，切在照片顏色真正變化的地方（不會有半糊的中間值） */
function _mkWMF_C(){ const t=new Float32Array(12289); for(let i=0;i<t.length;i++) t[i]=Math.exp(-(i*16)/(2*20*20)); return t; }
function _mkWMF_M(){ const t=new Float32Array(257); for(let i=0;i<t.length;i++) t[i]=Math.exp(-((i/256)**2)/(2*0.15*0.15)); return t; }
const _WMF_C=_mkWMF_C(), _WMF_M=_mkWMF_M();
/* M（單人照才有）＝人像輪廓：鄰居「是不是人」跟自己一樣才算數 → 交界切在輪廓上，顏色相近（黑髮配暗背景）也切得準 */
function _lensSnap(rgb,P,w,h,iters,M){
  const R=6, NB=64, hist=new Float32Array(NB), hsum=new Float32Array(NB);
  const sp=new Float32Array((2*R+1)*(2*R+1));
  for(let dy=-R;dy<=R;dy++) for(let dx=-R;dx<=R;dx++) sp[(dy+R)*(2*R+1)+dx+R]=Math.exp(-(dx*dx+dy*dy)/(2*4*4));
  let cur=P, Mb=null;
  /* 輪廓交界帶（附近有人也有背景）也要做 */
  if(M){ Mb=new Uint8Array(w*h); const S=new Float32Array(w*h); for(let i=0;i<w*h;i++) S[i]=M[i]>0.5?1:0;
    const A=_boxMean(S,w,h,R); for(let i=0;i<w*h;i++) Mb[i]=A[i]>0.02&&A[i]<0.98?1:0; }
  for(let it=0;it<iters;it++){
    /* 落差帶：附近 ±R 內遠近差 >0.025 的點 */
    const mx=new Float32Array(w*h), mn=new Float32Array(w*h);
    { const tx=new Float32Array(w*h), tn=new Float32Array(w*h);
      for(let y=0;y<h;y++) for(let x=0;x<w;x++){ let a=-1,b=2; for(let k=Math.max(0,x-R);k<=Math.min(w-1,x+R);k++){ const v=cur[y*w+k]; if(v>a)a=v; if(v<b)b=v; } tx[y*w+x]=a; tn[y*w+x]=b; }
      for(let y=0;y<h;y++) for(let x=0;x<w;x++){ let a=-1,b=2; for(let k=Math.max(0,y-R);k<=Math.min(h-1,y+R);k++){ const i=k*w+x; if(tx[i]>a)a=tx[i]; if(tn[i]<b)b=tn[i]; } mx[y*w+x]=a; mn[y*w+x]=b; } }
    const out=Float32Array.from(cur);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++){
      const i=y*w+x; if(mx[i]-mn[i]<0.025 && !(Mb&&Mb[i])) continue;
      const m0=M?M[i]:0;
      hist.fill(0); hsum.fill(0); let tot=0;
      const r0=rgb[i*4], g0=rgb[i*4+1], b0=rgb[i*4+2];
      for(let dy=-R;dy<=R;dy++){ const yy=y+dy; if(yy<0||yy>=h) continue;
        for(let dx=-R;dx<=R;dx++){ const xx=x+dx; if(xx<0||xx>=w) continue;
          const j=yy*w+xx, dr=rgb[j*4]-r0, dg=rgb[j*4+1]-g0, db=rgb[j*4+2]-b0;
          let wt=_WMF_C[Math.min(12288,(dr*dr+dg*dg+db*db)>>4)]*sp[(dy+R)*(2*R+1)+dx+R];
          if(M) wt*=_WMF_M[Math.round(Math.abs(M[j]-m0)*256)];
          const v=cur[j], bn=Math.min(NB-1,(v*NB)|0); hist[bn]+=wt; hsum[bn]+=wt*v; tot+=wt; } }
      let acc=0, half=tot/2;
      for(let k=0;k<NB;k++){ acc+=hist[k]; if(acc>=half){ out[i]=hist[k]>0?hsum[k]/hist[k]:cur[i]; break; } }
    }
    cur=out;
  }
  return cur;
}
/* v8.3：MODNet 時代的四個輪廓補丁（_lensMatteFar 拿掉人後面的遠東西／_lensMatteExtend 補漏掉的外套／_lensMatteHoles 補洞／_lensMatteNear 補細帶子）
   換成 BiRefNet-lite 後逐一用 16 張標準答案測過：每一條都會把背景補進來或把人削掉，好處很小 → 全部拿掉 */
/* v8.6 景深對齊（_lensSnap 每次 1～2 秒）、輪廓的邊、補洞的背景都搬到背景執行緒算，算的時候畫面照常可以操作：
   原本第一次開鏡頭、輪廓精修好的時候各卡住 2～3 秒。算好 → FL_HOOKS.lensReady 重畫
   _lensBase：回傳現在能用的（裁切一樣；輪廓精修中先用舊的），還沒好回 null（先照原樣顯示） */
let _lensBaseGen=0;
function _lensBase(photo){
  const key=JSON.stringify(photo.settings.crop), lb=photo._lb;
  if(!(lb && lb.key===key && lb.depth===photo.depth && lb.matte===photo.matte)) _lensBaseBuild(photo);
  return (lb && lb.key===key && lb.depth===photo.depth) ? lb : null;
}
/* 介面用：景深整理好了沒（還沒好時提示字不要先顯示對焦/距離） */
function lensBaseReady(photo){
  const lb=photo&&photo._lb;
  return !!(lb && lb.key===JSON.stringify(photo.settings.crop) && lb.depth===photo.depth);
}
/* 等到這張照片的景深整理好（下載前用） */
function _lensBaseBuild(photo){
  const key=JSON.stringify(photo.settings.crop), lb=photo._lb;
  if(lb && lb.key===key && lb.depth===photo.depth && lb.matte===photo.matte) return Promise.resolve(lb);
  const j=photo._lbJob;
  if(j && j.key===key && j.depth===photo.depth && j.matte===photo.matte) return j.p;
  const job={key,depth:photo.depth,matte:photo.matte}, first=!(lb && lb.key===key && lb.depth===photo.depth);
  photo._lbJob=job;
  if(first) _lensStatus('套用景深…');
  job.p=new Promise(r=>setTimeout(r,0)).then(async()=>{
    if(photo._lbJob!==job) return photo._lbJob?photo._lbJob.p:photo._lb;
    if(JSON.stringify(photo.settings.crop)!==key) throw new Error('crop changed');
    const src=prepareSource(photo,LENS_RES), w=src.width, h=src.height;
    const rgb=src.getContext('2d').getImageData(0,0,w,h).data;
    const dd=prepareSource(photo,LENS_RES,job.depth).getContext('2d').getImageData(0,0,w,h).data;
    const md=job.matte?prepareSource(photo,LENS_RES,job.matte).getContext('2d').getImageData(0,0,w,h).data:null;
    const big=prepareSource(photo,LENS_RES*2), bw=big.width, bh=big.height, bd=big.getContext('2d').getImageData(0,0,bw,bh).data; big.width=0;
    const r=await _lensCoreRun({rgb,dd,md,bd,w,h,bw,bh});
    if(photo._lbJob!==job) return photo._lbJob?photo._lbJob.p:photo._lb;
    photo._lbJob=null;
    photo._lb={key,depth:job.depth,matte:job.matte,w,h,src,rgb,disp:r.disp,lin:r.lin,M:r.M,bokeh:null,gen:++_lensBaseGen,
               edgeC:r.M?r.edge:undefined, ppC:r.M?r.pp:null};
    if(first && LENS.status==='套用景深…') _lensStatus('');
    if(FL_HOOKS.lensReady) FL_HOOKS.lensReady(photo);
    return photo._lb;
  });
  job.p.catch(err=>{ if(photo._lbJob===job) photo._lbJob=null; if(LENS.status==='套用景深…') _lensStatus(''); if(!/crop changed/.test(err&&err.message)) console.warn('鏡頭景深整理失敗',err); });
  return job.p;
}
/* 純計算（主執行緒、背景執行緒共用同一份程式 → 結果一模一樣）
   rgb/dd/md：800px 的照片、景深圖、人像輪廓（RGBA）；bd：1600px 的照片（算線性光） */
function _lensBaseCore(rgb,dd,md,bd,w,h,bw,bh){
  const I=new Float32Array(w*h), P=new Float32Array(w*h);
  for(let i=0;i<w*h;i++){ I[i]=(0.299*rgb[i*4]+0.587*rgb[i*4+1]+0.114*rgb[i*4+2])/255; P[i]=dd[i*4]/255; }
  /* 單人照：人像輪廓對齊裁切；跟遠近圖對不上（輪廓裡有一堆遠的東西）就不用 */
  let M=null;
  if(md){
    M=new Float32Array(w*h); const pv=[];
    for(let i=0;i<w*h;i++){ M[i]=md[i*4]/255; if(M[i]>0.9) pv.push(P[i]); }
    if(pv.length<w*h*0.01) M=null;
    else{ /* 輪廓裡跟「人後面的背景」一樣遠的點超過 8% → 輪廓抓錯了
         v8.3：只拿比人遠的背景來比。原本拿全部背景的中位數 → 隔著花草、葉子拍（前景比人近、佔畫面一大塊）時中位數被拉近，
         人身上一堆點都算「比背景遠」→ 人像模式整個被關掉，人只能照遠近圖糊（草莓園那張：手、包包、下半身被糊、邊緣一圈切痕） */
      pv.sort((a,b)=>a-b); const pm=pv[pv.length>>1];
      const bv=[]; for(let i=0;i<w*h;i++) if(M[i]<0.1 && P[i]<pm) bv.push(P[i]);
      bv.sort((a,b)=>a-b); const bm=bv.length?bv[bv.length>>1]:0; let bad=0;
      for(const v of pv) if(v<bm) bad++;
      if(bad>pv.length*0.08) M=null; }
  }
  /* 先讓邊緣貼齊照片（加權中位數），再用很小的導向濾波去掉鋸齒 */
  const snapped=_lensSnap(rgb,P,w,h,2,M);
  const disp=_guided(I,snapped,w,h,1,0.0004);
  /* 線性光＋亮處還原（在 2 倍解析度做完再平均下來：小燈泡才不會先被縮小平均掉） */
  const S2L=_mkS2L(), lin=new Float32Array(w*h*3), cnt=new Float32Array(w*h);
  for(let y=0;y<bh;y++){ const ty=Math.min(h-1,Math.floor(y*h/bh));
    for(let x=0;x<bw;x++){ const tx=Math.min(w-1,Math.floor(x*w/bw)), o=(y*bw+x)*4, t=ty*w+tx;
      const r=S2L[bd[o]], g=S2L[bd[o+1]], b=S2L[bd[o+2]], k=_lensExpandK(Math.max(r,g,b));
      lin[t*3]+=r*k; lin[t*3+1]+=g*k; lin[t*3+2]+=b*k; cnt[t]++; } }
  for(let i=0;i<w*h;i++){ const c=cnt[i]||1; lin[i*3]/=c; lin[i*3+1]/=c; lin[i*3+2]/=c; }
  /* 有輪廓：人像模式要的邊（_lensEdgePrep）、補好洞的背景（_lensPPCore）也先算好（都跟光圈無關） */
  const edge=M?_lensEdgePrep(rgb,M,w,h):null, pp=M?_lensPPCore(lin,M,w,h):null;
  return {disp,lin,M,edge,pp};
}
/* 人像模式：人的範圍（再外擴 1px）挖掉，背景顏色用旁邊的補起來（_pushPull）
   v8.3 前外擴畫面 0.5%（MODNet 輪廓不準才要擴那麼多），會把手臂跟身體中間的窄縫整條挖掉、補成遠處的亮色
   補洞要在「還沒做亮處還原」的亮度上做，補完再還原：逆光的髮絲邊很亮，還原後是十幾倍 → 直接拿來補，補出來的背景會整片發亮 */
function _lensPPCore(lin,M,w,h){
  const n=w*h, hole=new Float32Array(n);
  for(let i=0;i<n;i++) hole[i]=M[i]>0.03?1:0;
  const hb=_boxMean(hole,w,h,Math.max(1,Math.round(Math.max(w,h)/800))), known=new Float32Array(n);
  for(let i=0;i<n;i++) known[i]=hb[i]>0.001?0:1;
  const Lc=new Float32Array(n*3);
  for(let i=0;i<n;i++){ const r=lin[i*3], g=lin[i*3+1], b=lin[i*3+2], k=1/(1+0.94*Math.max(r,g,b)); Lc[i*3]=r*k; Lc[i*3+1]=g*k; Lc[i*3+2]=b*k; }
  const Lf=_pushPull(Lc,3,known,w,h), LIN=Float32Array.from(lin);
  for(let i=0;i<n;i++) if(!known[i]){ const r=Lf[i*3], g=Lf[i*3+1], b=Lf[i*3+2], k=_lensExpandK(Math.max(r,g,b)); LIN[i*3]=r*k; LIN[i*3+1]=g*k; LIN[i*3+2]=b*k; }
  return {known,LIN};
}
/* 背景執行緒：把上面用到的函式原封不動放進去（Blob worker，不用另外的檔案）；開不了就在主執行緒算 */
const _LENS_CORE_FNS=[_boxMean,_guided,_mkWMF_C,_mkWMF_M,_mkS2L,_lensSnap,_lensExpandK,_pushPull,_lensEdgePrep,_lensPPCore,_lensBaseCore];   /* 載入時就抓住原本的函式（之後被包一層也不影響） */
function _lensCoreSrc(){
  const fns=_LENS_CORE_FNS;
  return 'const LENS_PP_K='+LENS_PP_K+';\nconst _WMF_C=_mkWMF_C(), _WMF_M=_mkWMF_M();\n'+fns.map(f=>f.toString()).join('\n')+
    '\nonmessage=e=>{ const d=e.data; try{ const r=_lensBaseCore(d.rgb,d.dd,d.md,d.bd,d.w,d.h,d.bw,d.bh); const t=new Set();'+
    ' for(const a of [r.disp,r.lin,r.M,r.edge&&r.edge.E,r.edge&&r.edge.FB,r.edge&&r.edge.AB,r.pp&&r.pp.known,r.pp&&r.pp.LIN]) if(a) t.add(a.buffer);'+
    ' postMessage({ok:true,r},[...t]); }catch(err){ postMessage({ok:false,err:String(err&&err.stack||err)}); } };';
}
function _lensCoreRun(m){
  const sync=()=>_lensBaseCore(m.rgb,m.dd,m.md,m.bd,m.w,m.h,m.bw,m.bh);
  let wk=null;
  try{ if(!LENS.coreURL) LENS.coreURL=URL.createObjectURL(new Blob([_lensCoreSrc()],{type:'text/javascript'})); wk=new Worker(LENS.coreURL); }catch(err){ wk=null; }
  if(!wk) return new Promise(r=>setTimeout(r,0)).then(sync);
  return new Promise((res,rej)=>{
    let done=false;
    const fallback=why=>{ if(done) return; done=true; try{ wk.terminate(); }catch(e){} console.warn('景深整理改在主執行緒算：',why); try{ res(sync()); }catch(err){ rej(err); } };
    wk.onmessage=e=>{ if(done) return; if(!e.data.ok) return fallback(e.data.err); done=true; wk.terminate(); res(e.data.r); };
    wk.onerror=e=>{ e.preventDefault&&e.preventDefault(); fallback(e.message||'worker error'); };
    /* 複製過去（不轉移）：背景執行緒出錯時主執行緒還要用同一份資料重算 */
    wk.postMessage({rgb:m.rgb,dd:m.dd,md:m.md,bd:m.bd,w:m.w,h:m.h,bw:m.bw,bh:m.bh});
  });
}
/* 原圖上的點（0～1）→ 裁切旋轉後的位置（0～1），跟 prepareSource 同一套幾何 */
function lensMapPoint(photo,u,v){
  const img=photo.img, cset=photo.settings.crop, W=img.width, H=img.height;
  const swap=cset.rot90%2===1, bw=swap?H:W, bh=swap?W:H;
  const ratios={'orig':bw/bh,'1:1':1,'4:5':4/5,'3:2':3/2,'16:9':16/9};
  const R=ratios[cset.aspect]||bw/bh;
  let cw,ch; if(bw/bh>R){ch=bh;cw=bh*R;}else{cw=bw;ch=bw/R;}
  const th=cset.angle*Math.PI/180, cos=Math.abs(Math.cos(th)), sin=Math.abs(Math.sin(th));
  const z=Math.max((cw*cos+ch*sin)/bw,(cw*sin+ch*cos)/bh);
  const lx=(u-0.5)*W*z, ly=(v-0.5)*H*z, a=th+cset.rot90*Math.PI/2;
  return [(lx*Math.cos(a)-ly*Math.sin(a))/cw+0.5, (lx*Math.sin(a)+ly*Math.cos(a))/ch+0.5];
}
/* 裁切後畫面裡的人臉（0～1） */
function lensFacesInCrop(photo){
  return (photo.faces||[]).map(f=>{
    const a=lensMapPoint(photo,f.x0,f.y0), b=lensMapPoint(photo,f.x1,f.y1), c=lensMapPoint(photo,(f.x0+f.x1)/2,(f.y0+f.y1)/2);
    const x0=Math.min(a[0],b[0]), x1=Math.max(a[0],b[0]), y0=Math.min(a[1],b[1]), y1=Math.max(a[1],b[1]);
    return {x:c[0],y:c[1],x0,y0,x1,y1,area:(x1-x0)*(y1-y0)};
  }).filter(f=>f.x>0&&f.x<1&&f.y>0&&f.y<1);
}
/* 自動對焦（像富士的人臉偵測對焦）：
   有人臉 → 對「主角」那張臉：臉越大（越近）、越靠中間越優先；對眼睛那一帶
   沒人臉 → 畫面中間偏上那塊，取比較近的那群 */
function _lensAutoFocus(photo,lb){
  const fs=lensFacesInCrop(photo);
  if(fs.length){
    let best=null, bs=-1;
    for(const f of fs){ const sc=f.area*(1.25-Math.hypot(f.x-0.5,f.y-0.45)); if(sc>bs){ bs=sc; best=f; } }
    LENS.focusFaces=[best];
    return _lensFocusAt(lb,best.x,best.y-(best.y1-best.y0)*0.1);
  }
  LENS.focusFaces=[];
  const sf=_lensSubjectFocus(photo,lb);
  if(sf){ LENS.focusFaces=[sf]; return _lensFocusAt(lb,sf.x,sf.y); }
  const {w,h,disp}=lb, v=[];
  for(let y=Math.round(h*0.15);y<h*0.8;y+=2) for(let x=Math.round(w*0.2);x<w*0.8;x+=2) v.push(disp[y*w+x]);
  v.sort((a,b)=>a-b);
  return v[Math.floor(v.length*0.75)]||0.5;
}
/* v8.3 沒有臉的時候對焦在主體上：主體輪廓（M>0.5）要佔畫面 1.5%～65%、不能貼滿畫面邊緣（那是前景/地面不是主體）
   對焦點＝主體上面 20% 那段的中間（人就是頭、肩膀；物品就是上緣），而且一定落在主體上 */
function _lensSubjectFocus(photo,lb){
  if(!photo.matteSubj || !lb.M) return null;
  const {w,h,M}=lb; let n=0, x0=w, x1=0, y0=h, y1=0, edge=0;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) if(M[y*w+x]>0.5){ n++; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; if(x===0||y===0||x===w-1) edge++; }
  if(n<w*h*0.015 || n>w*h*0.65 || edge>(w+h)*0.5) return null;
  const yb=y0+Math.max(2,Math.round((y1-y0)*0.2)); let sx=0, sy=0, c=0;
  for(let y=y0;y<=yb;y++) for(let x=x0;x<=x1;x++) if(M[y*w+x]>0.8){ sx+=x; sy+=y; c++; }
  if(!c) return null;
  let fx=Math.round(sx/c), fy=Math.round(sy/c);
  if(M[fy*w+fx]<=0.5){ let bd=1e9; for(let y=y0;y<=yb;y++) for(let x=x0;x<=x1;x++) if(M[y*w+x]>0.8){ const d=(x-fx)**2+(y-fy)**2; if(d<bd){ bd=d; fx=x; fy=y; } } }
  return {x:fx/(w-1), y:fy/(h-1), x0:x0/w, x1:(x1+1)/w, y0:y0/h, y1:(y1+1)/h, subj:true};
}
function _lensFocusAt(lb,fx,fy){
  const {w,h,disp}=lb, cx=Math.round(fx*(w-1)), cy=Math.round(fy*(h-1)), v=[], r=Math.max(2,Math.round(w/200));
  for(let y=cy-r;y<=cy+r;y++) for(let x=cx-r;x<=cx+r;x++){ if(x>=0&&y>=0&&x<w&&y<h) v.push(disp[y*w+x]); }
  v.sort((a,b)=>a-b);
  return v.length?v[v.length>>1]:0.5;
}
/* 對焦點的視差 */
function lensFocusDisp(photo){
  const L=photo.settings.lens, lb=_lensBase(photo);
  if(!lb) return 0.5;
  return (L.fx==null) ? _lensAutoFocus(photo,lb) : _lensFocusAt(lb,L.fx,L.fy);
}

/* ═══ 3+4. 模糊圈＋散景層 ═══ */
const LENS_FS=`precision highp float;
varying vec2 uv;
uniform sampler2D colH, colL, coc;
uniform vec2 res;
uniform float rmax, nS, blade, cat, ca, rim, dA;
const float ENC=64.0;
const float LENS_EMAX=17.0;
float C(vec2 t){ vec4 c=texture2D(coc,t); return ((c.r*65280.0+c.g*255.0)/65535.0-0.5)*2.0*ENC; }
/* 人像模式：人後面「補出來的背景」只是猜的平均色 → 取樣權重壓很低，旁邊的背景只用真的背景來糊（不然人外圍會有一圈白邊） */
float KN(vec2 t){ return mix(0.02,1.0,texture2D(coc,t).b); }
/* 顏色＝線性光（亮處已還原），16 位元平方根編碼分兩張圖存 */
vec3 E(vec2 t){ vec3 v=(texture2D(colH,t).rgb*65280.0+texture2D(colL,t).rgb*255.0)/65535.0; return v*v*LENS_EMAX; }
float aper(vec2 u, vec2 pos){
  float rr=length(u);
  float th=atan(u.y,u.x)+0.2;
  float seg=6.2831853/7.0;
  float a=mod(th,seg)-seg*0.5;
  float lim=mix(1.0, 0.9009689/cos(a), blade);
  float d1=rr/lim;
  float pl=length(pos);
  float d2=1.0;
  if(pl>0.001){ vec2 s=pos/pl*cat*pow(pl,1.5); d2=length(u-s); }
  return max(d1,d2);
}
void main(){
  vec2 p=uv*res;
  float c0=C(uv), a0=abs(c0);
  vec3 cen=E(uv);
  float w0=KN(uv)/max(3.14159*a0*a0,1.0);
  vec3 acc=cen*w0, ws=vec3(w0);
  float rot=fract(sin(dot(floor(p),vec2(12.9898,78.233)))*43758.5453)*6.2831853;
  for(int i=0;i<600;i++){
    if(float(i)>=nS) break;
    float fi=float(i)+0.5;
    float r=rmax*sqrt(fi/nS);
    float th=fi*2.3999632+rot;
    vec2 o=vec2(cos(th),sin(th))*r;
    vec2 t=(p+o)/res;
    if(t.x<0.0||t.y<0.0||t.x>1.0||t.y>1.0) continue;
    float cq=C(t), aq=abs(cq);
    if(cq>c0) aq=min(aq,max(a0*2.0,1.0));
    if(aq<0.5||aq*1.06+1.0<r) continue;
    vec2 pos=(t-0.5)*2.0*vec2(res.x/length(res),res.y/length(res))*1.41421356;
    float d=aper(-o/aq,pos);
    float k=aq;
    vec3 sc= cq>0.0 ? vec3(1.0-ca,1.0,1.0-ca) : vec3(1.0,1.0-ca,1.0);
    vec3 cov=clamp((sc-d)*k+0.5,0.0,1.0);
    float wa=dA/max(3.14159*aq*aq,1.0)*(1.0+rim*pow(min(d,1.0),6.0))*KN(t);
    vec3 cl=E(t);
    acc+=cl*cov*wa; ws+=cov*wa;
  }
  vec3 e=acc/ws;
  float m=max(max(e.r,e.g),e.b);
  vec3 l=e*(1.0/(1.0+0.94*m));
  gl_FragColor=vec4(pow(min(l,vec3(1.0)),vec3(1.0/2.2)),1.0);
}`;
function _lensGL(){
  if(LENS.glTried) return LENS.gl;
  LENS.glTried=true;
  try{
    const cvs=document.createElement('canvas');
    const gl=cvs.getContext('webgl',{preserveDrawingBuffer:true,premultipliedAlpha:false,antialias:false,alpha:false});
    if(!gl) return null;
    const sh=(t,s)=>{ const o=gl.createShader(t); gl.shaderSource(o,s); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p=gl.createProgram(); gl.attachShader(p,sh(gl.VERTEX_SHADER,GPU_VS)); gl.attachShader(p,sh(gl.FRAGMENT_SHADER,LENS_FS));
    gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p); if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    const tex=filt=>{ const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filt); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filt);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); return t; };
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    const U=n=>gl.getUniformLocation(p,n);
    LENS.gl={gl,cvs,p,tColH:tex(gl.NEAREST),tColL:tex(gl.NEAREST),tCoc:tex(gl.NEAREST),
      u:{colH:U('colH'),colL:U('colL'),coc:U('coc'),res:U('res'),rmax:U('rmax'),nS:U('nS'),blade:U('blade'),cat:U('cat'),ca:U('ca'),rim:U('rim'),dA:U('dA')}};
    cvs.addEventListener('webglcontextlost',e=>{ e.preventDefault(); LENS.gl=null; });
  }catch(err){ console.warn('鏡頭 GPU 停用：',err); LENS.gl=null; }
  return LENS.gl;
}
const _L2S=new Uint8ClampedArray(4096);
function _mkS2L(){ const t=new Float32Array(256); for(let i=0;i<256;i++) t[i]=Math.pow(i/255,2.2); return t; }
const _S2L=_mkS2L();
for(let i=0;i<4096;i++) _L2S[i]=Math.round(Math.pow(i/4095,1/2.2)*255);
/* 亮處還原成「真的很亮」：JPEG 把燈泡、反光都壓在白色，真的光比白色亮十幾倍 → 散景光斑才會又亮又圓
   e = l/(1−0.94m)（m＝最亮的色版，最多 16.7 倍）；反過來 l = e/(1+0.94m_e)，清楚的地方來回一次完全不變 */
function _lensExpandK(m){ return 1/Math.max(1-0.94*m,0.06); }
/* 沒有 WebGL 時的 CPU 版本（同一套算法，取樣少一點） */
function _lensBokehCPU(w,h,L,coc,T,rmax,nS,kn){
  const out=new Uint8ClampedArray(w*h*4);
  const dA=Math.PI*rmax*rmax/nS, diag=Math.hypot(w,h), seg=2*Math.PI/7;
  const ox=new Float32Array(nS), oy=new Float32Array(nS), orr=new Float32Array(nS);
  for(let i=0;i<nS;i++){ const fi=i+0.5, r=rmax*Math.sqrt(fi/nS), th=fi*2.3999632; ox[i]=Math.cos(th)*r; oy[i]=Math.sin(th)*r; orr[i]=r; }
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const ci=y*w+x, c0=coc[ci], a0=Math.abs(c0);
    const w0=(kn?0.02+0.98*kn[ci]:1)/Math.max(Math.PI*a0*a0,1);
    let ar=L[ci*3]*w0, ag=L[ci*3+1]*w0, ab=L[ci*3+2]*w0, wr=w0, wg=w0, wb=w0;
    if(a0>=0.5 || rmax>=1){
      for(let i=0;i<nS;i++){
        const qx=Math.round(x+ox[i]), qy=Math.round(y+oy[i]);
        if(qx<0||qy<0||qx>=w||qy>=h) continue;
        const qi=qy*w+qx, cq=coc[qi]; let aq=Math.abs(cq);
        if(cq>c0) aq=Math.min(aq,Math.max(a0*2,1));
        if(aq<0.5||aq*1.06+1<orr[i]) continue;
        const ux=-ox[i]/aq, uy=-oy[i]/aq, rr=Math.hypot(ux,uy);
        const a=((Math.atan2(uy,ux)+0.2)%seg+seg)%seg-seg/2;
        const d1=rr/(1+(0.9009689/Math.cos(a)-1)*T.blade);
        const px=(qx/w-0.5)*2*w/diag*1.41421356, py=(qy/h-0.5)*2*h/diag*1.41421356, pl=Math.hypot(px,py);
        let d2=1; if(pl>0.001){ const s=T.cat*Math.pow(pl,1.5)/pl; d2=Math.hypot(ux-px*s,uy-py*s); }
        const d=Math.max(d1,d2);
        const sR=cq>0?1-T.ca:1, sG=cq>0?1:1-T.ca;
        const cR=Math.min(1,Math.max(0,(sR-d)*aq+0.5)), cG=Math.min(1,Math.max(0,(sG-d)*aq+0.5));
        if(cR<=0&&cG<=0) continue;
        const wa=dA/Math.max(Math.PI*aq*aq,1)*(1+T.rim*Math.pow(Math.min(d,1),6))*(kn?0.02+0.98*kn[qi]:1);
        ar+=L[qi*3]*cR*wa; ag+=L[qi*3+1]*cG*wa; ab+=L[qi*3+2]*cR*wa; wr+=cR*wa; wg+=cG*wa; wb+=cR*wa;
      }
    }
    let r=ar/wr, g=ag/wg, b=ab/wb; const m=Math.max(r,g,b), k=1/(1+0.94*m);
    out[ci*4]=_L2S[Math.min(4095,Math.round(r*k*4095))]; out[ci*4+1]=_L2S[Math.min(4095,Math.round(g*k*4095))];
    out[ci*4+2]=_L2S[Math.min(4095,Math.round(b*k*4095))]; out[ci*4+3]=255;
  }
  return out;
}
const LENS_LAYER_R=10, LENS_LAYER_R_FAST=5;   /* 散景層上的最大模糊半徑（超過就降解析度）；FAST＝手指還在拖時的快速預覽 */
const LENS_GPU_CHUNK=4e6;
const LENS_BOKEH_KEEP=12;    /* v8.6 每張照片記住幾組算好的散景（一組約 3～5MB）：每格光圈的拖曳版＋目前跟左右兩格的完整版 */    /* v8.5 顯示晶片每次最多算幾次取樣（散景層分條畫，見 _lensBokeh） */
/* 散景層放大回 w×h：只用「模糊程度跟這點差不多」的格子內插 → 清楚的東西（人、外套）的顏色不會滲到旁邊糊掉的背景，變成一圈暈 */
function _lensUpJ(c,lw,lh,lc,sc,coc,w,h){
  const d=c.getContext('2d').getImageData(0,0,lw,lh).data, out=new Uint8ClampedArray(w*h*4), kx=lw/w, ky=lh/h;
  for(let y=0;y<h;y++){ const v=Math.min(lh-1,Math.max(0,(y+0.5)*ky-0.5)), y0=Math.floor(v), y1=Math.min(lh-1,y0+1), ty=v-y0;
    for(let x=0;x<w;x++){ const u=Math.min(lw-1,Math.max(0,(x+0.5)*kx-0.5)), x0=Math.floor(u), x1=Math.min(lw-1,x0+1), tx=u-x0, i=y*w+x;
      const c0=coc[i]*sc, tol=0.6+0.3*Math.abs(c0);
      const J=[y0*lw+x0,y0*lw+x1,y1*lw+x0,y1*lw+x1], B=[(1-tx)*(1-ty),tx*(1-ty),(1-tx)*ty,tx*ty];
      let r=0,g=0,b=0,n=0;
      for(let k=0;k<4;k++){ const dc=(lc[J[k]]-c0)/tol, wt=B[k]/(1+dc*dc*dc*dc)+1e-6*B[k], j=J[k]*4; r+=d[j]*wt; g+=d[j+1]*wt; b+=d[j+2]*wt; n+=wt; }
      out[i*4]=r/n; out[i*4+1]=g/n; out[i*4+2]=b/n; out[i*4+3]=255; } }
  return out;
}
/* 大光斑裡的取樣雜點抹平：只在模糊大的地方做，清楚/微糊的地方不動
   3 次 3×3 平均（≈ 半徑 2 的柔化，比光斑小很多，看不出變糊），只跟「模糊程度差不多」的鄰居平均（差多少算差不多跟著模糊大小放寬）→ 不會把清楚的邊抹掉
   不做的話，存成大圖時糊掉的物體邊緣會有一顆一顆的鋸齒 */
function _lensDenoise(d,lc,w,h){
  for(let pass=0;pass<3;pass++){
    const src=new Uint8ClampedArray(d);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++){
      const i=y*w+x, a0=Math.abs(lc[i]), k=Math.min(1,Math.max(0,(a0-1.5)/2.5)); if(!k) continue;
      let r=0,g=0,b=0,n=0;
      for(let dy=-1;dy<=1;dy++){ const yy=y+dy; if(yy<0||yy>=h) continue;
        for(let dx=-1;dx<=1;dx++){ const xx=x+dx; if(xx<0||xx>=w) continue;
          const j=yy*w+xx, dd=(Math.abs(lc[j])-a0)/(0.3*a0+0.5), wt=1/(1+dd*dd);
          r+=src[j*4]*wt; g+=src[j*4+1]*wt; b+=src[j*4+2]*wt; n+=wt; } }
      d[i*4]=src[i*4]+(r/n-src[i*4])*k; d[i*4+1]=src[i*4+1]+(g/n-src[i*4+1])*k; d[i*4+2]=src[i*4+2]+(b/n-src[i*4+2])*k;
    }
  }
}
/* 人像模式：有人像輪廓、而且對焦點落在人身上（自動對焦＝主角的臉；點對焦＝點到的地方） */
function _lensPersonFocus(photo,lb){
  if(!lb.M) return false;
  const L=photo.settings.lens; let fx,fy;
  if(L.fx!=null){ fx=L.fx; fy=L.fy; }
  else{ const f=LENS.focusFaces&&LENS.focusFaces[0]; if(!f) return false; fx=f.x; fy=f.y; }
  const {w,h,M}=lb, cx=Math.round(fx*(w-1)), cy=Math.round(fy*(h-1)), r=Math.max(2,Math.round(w/200));
  let s=0, n=0;
  for(let y=cy-r;y<=cy+r;y++) for(let x=cx-r;x<=cx+r;x++) if(x>=0&&y>=0&&x<w&&y<h){ s+=M[y*w+x]; n++; }
  return n>0 && s/n>0.5;
}
/* 補洞（push-pull）：known=1 的點保留，0 的點用周圍已知的值由近到遠平滑補起來；V 有 C 個通道 */
/* 補洞（推拉法）：每一層「這格有幾成是真的資料」fW 乘 LENS_PP_K 當成用自己平均的比例，其餘用粗一層放大的
   v8.1：2 → 32。原本 2 的時候，洞邊幾格要真的資料佔一半以上才用自己的 → 人外面那圈補出來的顏色大多來自很粗的層
   （天空＋樹＋房子平均起來的灰白）→ 人像模式外圍一圈白霧。改 32：只要附近有一點真的背景就用它 → 補出來的顏色＝緊鄰的背景 */
const LENS_PP_K=32;
function _pushPull(V,C,known,w,h){
  const lv=[]; let cw=w, ch=h, P=new Float32Array(w*h*C), Wt=Float32Array.from(known);
  for(let i=0;i<w*h;i++) for(let c=0;c<C;c++) P[i*C+c]=V[i*C+c]*known[i];
  lv.push({w:cw,h:ch,P,Wt});
  while(cw>1||ch>1){
    const nw=Math.max(1,(cw+1)>>1), nh=Math.max(1,(ch+1)>>1), nP=new Float32Array(nw*nh*C), nW=new Float32Array(nw*nh);
    for(let y=0;y<nh;y++) for(let x=0;x<nw;x++){ const o=y*nw+x;
      for(let dy=0;dy<2;dy++) for(let dx=0;dx<2;dx++){ const sx=Math.min(cw-1,2*x+dx), sy=Math.min(ch-1,2*y+dy), j=sy*cw+sx;
        nW[o]+=Wt[j]/4; for(let c=0;c<C;c++) nP[o*C+c]+=P[j*C+c]/4; } }
    cw=nw; ch=nh; P=nP; Wt=nW; lv.push({w:cw,h:ch,P,Wt});
  }
  let top=lv[lv.length-1], F=new Float32Array(C);
  for(let c=0;c<C;c++) F[c]=top.Wt[0]>0?top.P[c]/top.Wt[0]:0;
  for(let l=lv.length-2;l>=0;l--){
    const {w:fw,h:fh,P:fP,Wt:fW}=lv[l], {w:uw,h:uh}=lv[l+1], G=new Float32Array(fw*fh*C);
    for(let y=0;y<fh;y++){ const v=Math.min(uh-1,Math.max(0,(y+0.5)/2-0.5)), y0=Math.floor(v), y1=Math.min(uh-1,y0+1), ty=v-y0;
      for(let x=0;x<fw;x++){ const u=Math.min(uw-1,Math.max(0,(x+0.5)/2-0.5)), x0=Math.floor(u), x1=Math.min(uw-1,x0+1), tx=u-x0, o=y*fw+x;
        const a=Math.min(1,fW[o]*LENS_PP_K);
        for(let c=0;c<C;c++){
          const up=(F[(y0*uw+x0)*C+c]*(1-tx)+F[(y0*uw+x1)*C+c]*tx)*(1-ty)+(F[(y1*uw+x0)*C+c]*(1-tx)+F[(y1*uw+x1)*C+c]*tx)*ty;
          G[o*C+c]=fW[o]>0 ? (fP[o*C+c]/fW[o])*a+up*(1-a) : up; } } }
    F=G;
  }
  return F;
}
/* v8.3 人像模式的邊（專業去背的兩個步驟）
   1. 輪廓照原圖的真邊放大：彩色 guided filter 的係數在 800px 算（a·RGB+b），合成時用「輸出尺寸的原圖像素」套
      → 邊緣貼齊原圖真正的邊，不是把 800px 的輪廓直接放大成一條 3～5px 的糊邊
   2. 前景色還原（Forte & Pitié 2021 blur-fusion）：人邊緣的像素＝α·人＋(1−α)·後面的背景。
      原圖直接疊到模糊背景上，邊緣就帶著一圈「清楚的原背景」（後面是亮天空＝白邊、是樹＝綠邊）
      → 先估出人本身的顏色 F，合成用 α·F＋(1−α)·散景
   只在輪廓邊附近算（E），其他地方照舊 */
function _lensEdgePrep(rgb,M,w,h){
  const n=w*h, E=new Uint8Array(n), er=new Float32Array(n);
  for(let i=0;i<n;i++) er[i]=M[i]>0.004&&M[i]<0.996?1:0;
  const ed=_boxMean(er,w,h,3); let ne=0;
  for(let i=0;i<n;i++) if(ed[i]>0.001){ E[i]=1; ne++; }
  if(!ne) return null;
  const I=[0,1,2].map(k=>{ const a=new Float32Array(n); for(let i=0;i<n;i++) a[i]=rgb[i*4+k]/255; return a; });
  /* 彩色 guided filter（He et al.）：每格解 3×3 */
  const r=2, eps=4e-4, bm=a=>_boxMean(a,w,h,r), mul=(a,b)=>{ const o=new Float32Array(n); for(let i=0;i<n;i++) o[i]=a[i]*b[i]; return o; };
  const [Rr,Gg,Bb]=I, mR=bm(Rr), mG=bm(Gg), mB=bm(Bb), mP=bm(M);
  const vRR=bm(mul(Rr,Rr)), vRG=bm(mul(Rr,Gg)), vRB=bm(mul(Rr,Bb)), vGG=bm(mul(Gg,Gg)), vGB=bm(mul(Gg,Bb)), vBB=bm(mul(Bb,Bb));
  const cR=bm(mul(Rr,M)), cG=bm(mul(Gg,M)), cB=bm(mul(Bb,M));
  const aR=new Float32Array(n), aG=new Float32Array(n), aB=new Float32Array(n), b0=new Float32Array(n);
  for(let i=0;i<n;i++){
    const xR=mR[i], xG=mG[i], xB=mB[i], p=mP[i];
    const s11=vRR[i]-xR*xR+eps, s12=vRG[i]-xR*xG, s13=vRB[i]-xR*xB, s22=vGG[i]-xG*xG+eps, s23=vGB[i]-xG*xB, s33=vBB[i]-xB*xB+eps;
    const c1=cR[i]-xR*p, c2=cG[i]-xG*p, c3=cB[i]-xB*p;
    const i11=s22*s33-s23*s23, i12=s13*s23-s12*s33, i13=s12*s23-s13*s22, i22=s11*s33-s13*s13, i23=s12*s13-s11*s23, i33=s11*s22-s12*s12;
    const det=s11*i11+s12*i12+s13*i13;
    const ar=(i11*c1+i12*c2+i13*c3)/det, ag=(i12*c1+i22*c2+i23*c3)/det, ab=(i13*c1+i23*c2+i33*c3)/det;
    aR[i]=ar; aG[i]=ag; aB[i]=ab; b0[i]=p-ar*xR-ag*xG-ab*xB;
  }
  const A=[bm(aR),bm(aG),bm(aB),bm(b0)];
  /* blur-fusion 兩次（大半徑找顏色、小半徑貼近） */
  const fuse=(Fi,Bi,rr)=>{
    const mA=_boxMean(M,w,h,rr), Fo=[], Bo=[];
    for(let k=0;k<3;k++){
      const fa=new Float32Array(n), ba=new Float32Array(n);
      for(let i=0;i<n;i++){ fa[i]=M[i]*Fi[k][i]; ba[i]=(1-M[i])*Bi[k][i]; }
      const fm=_boxMean(fa,w,h,rr), bmm=_boxMean(ba,w,h,rr), F=new Float32Array(n), B=new Float32Array(n);
      for(let i=0;i<n;i++){ F[i]=mA[i]>1e-4?fm[i]/mA[i]:Fi[k][i]; B[i]=mA[i]<1-1e-4?bmm[i]/(1-mA[i]):Bi[k][i]; }
      Fo.push(F); Bo.push(B);
    }
    return [Fo,Bo];
  };
  const [F1,B1]=fuse(I,I,Math.max(4,Math.round(Math.max(w,h)/30)));
  const F=[], B=[];
  for(let k=0;k<3;k++){ const f=new Float32Array(n), b=new Float32Array(n);
    for(let i=0;i<n;i++){ const a=M[i], x=I[k][i], fb=F1[k][i], bb=B1[k][i];
      f[i]=Math.min(1,Math.max(0,fb+a*(x-a*fb-(1-a)*bb))); b[i]=Math.min(1,Math.max(0,bb+(1-a)*(x-(1-a)*bb-a*fb))); }
    F.push(f); B.push(b); }
  const [F2,B2]=fuse(F,B,2);
  /* 存成 0～255、交錯排列（合成時一次讀） */
  const FB=new Float32Array(n*6), AB=new Float32Array(n*4);
  for(let i=0;i<n;i++){ for(let k=0;k<3;k++){ FB[i*6+k]=F2[k][i]*255; FB[i*6+3+k]=B2[k][i]*255; } for(let k=0;k<4;k++) AB[i*4+k]=A[k][i]; }
  return {E,FB,AB};
}
/* v8.3 近景直接接著遠景（草莓叢後面就是遠處的牆）：遠近圖在交界那 1～2px 是中間值 → 模糊圈從「前面」跨到「後面」剛好經過 0
   → 交界一條細細的清楚線、葉子尖端零星的清楚碎點。自己接近對焦、可是旁邊 r 內同時有明顯在前和明顯在後的點 → 是交界不是東西
   → 用前面那邊的模糊（真的鏡頭前景的糊本來就會蓋過交界）。正常的地面/牆面由近到遠是慢慢變，不會在幾 px 內跨過這麼多 */
function _lensCocSeam(coc,w,h){
  const r=Math.max(2,Math.round(Math.max(w,h)/270)), n=w*h, T=1.25;
  const t1=new Float32Array(n), t2=new Float32Array(n), mn=new Float32Array(n), mx=new Float32Array(n);
  for(let y=0;y<h;y++){ const o=y*w; for(let x=0;x<w;x++){ let a=1e9, b=-1e9;
    for(let k=Math.max(0,x-r);k<=Math.min(w-1,x+r);k++){ const v=coc[o+k]; if(v<a)a=v; if(v>b)b=v; } t1[o+x]=a; t2[o+x]=b; } }
  for(let x=0;x<w;x++) for(let y=0;y<h;y++){ let a=1e9, b=-1e9;
    for(let k=Math.max(0,y-r);k<=Math.min(h-1,y+r);k++){ const j=k*w+x; if(t1[j]<a)a=t1[j]; if(t2[j]>b)b=t2[j]; } mn[y*w+x]=a; mx[y*w+x]=b; }
  for(let i=0;i<n;i++) if(Math.abs(coc[i])<T && mn[i]<-T && mx[i]>T) coc[i]=mn[i];
}
/* v8.3 前景溢出：真的鏡頭在前景（比對焦點近）糊掉時，糊的邊會「溢」出去、半透明蓋在後面清楚的東西上（離邊越遠越淡，範圍＝前景的模糊半徑）
   原本合成只看每點自己該糊多少 → 清楚的地方被一刀切，前景糊葉子跟後面清楚的葉子之間一條硬邊（草莓園那張）
   做法：前景照模糊半徑分幾層（2/4/8/16/32px），每層用跟半徑一樣寬的方框平均（做兩次，邊緣比較圓滑）算「這點被蓋住幾成」跟蓋上去的顏色（散景層本身）
   人像模式時人不算前景（人底下的模糊圈是用旁邊補的，不是人自己的） */
function _lensBleed(px,coc,M,w,h){
  const n=w*h, lv=[[1.25,3,2],[3,6,4],[6,12,8],[12,24,16],[24,1e9,32]];
  const keep=new Float32Array(n).fill(1), num=new Float32Array(n*3), den=new Float32Array(n); let any=false;
  for(const [lo,hi,r] of lv){
    const ind=new Float32Array(n); let cnt=0;
    for(let i=0;i<n;i++){ const c=-coc[i]; if(c>=lo && c<hi){ const v=M?1-M[i]:1; if(v>0){ ind[i]=v; cnt++; } } }
    if(cnt<4) continue;
    any=true; const R=Math.max(1,Math.round(r/2)), B=a=>_boxMean(_boxMean(a,w,h,R),w,h,R);
    const cv=B(ind);
    for(let k=0;k<3;k++){ const a=new Float32Array(n); for(let i=0;i<n;i++) a[i]=ind[i]*px[i*4+k]; const b=B(a); for(let i=0;i<n;i++) num[i*3+k]+=b[i]; }
    for(let i=0;i<n;i++){ den[i]+=cv[i]; keep[i]*=1-Math.min(1,cv[i]); }
  }
  if(!any) return null;
  const cov=new Float32Array(n), col=new Float32Array(n*3);
  for(let i=0;i<n;i++){ cov[i]=1-keep[i]; if(den[i]>1e-6) for(let k=0;k<3;k++) col[i*3+k]=num[i*3+k]/den[i]; }
  return {cov,col};
}
/* v8.5 人像模式的遠近修正（朗軒的巷子照：左邊的柱子、招牌幾乎沒糊，右邊的店糊很多）
   原因：AI 景深常把人旁邊的牆、柱子、招牌判斷成只在人後面一點點（那張判斷 30～40cm，實際一兩公尺）→ 照公式只糊一點點，跟右邊整片化開差很多
   bg＝這張照片「人後面的背景」一般糊到幾成（比人遠的背景，視差比的中位數）：人後面的東西至少補糊到這個程度（離人越近補越少）
     → 原本就遠的背景（樹、天空、遠處的房子）本來就到這個程度，不會變；只有被 AI 判斷得太近的東西變糊
   fg＝「浮在前面」的近景：比人近、而且沒有經過「跟人差不多遠或更近」的點連到人身上（巷子左邊那條牆，中間隔著柱子跟門口），
     而且碰到畫面左右邊（畫面裡面的東西清楚：市場照的肉）
     連著人的近景（她站的地面、身旁的草叢）照舊清楚 → 草莓園、球場跟以前一樣 */
function _lensSep(lb,Q){
  const {w,h,M}=lb, n=w*h, reach=new Uint8Array(n), st=new Int32Array(n); let sp=0;
  for(let i=0;i<n;i++) if(M[i]>=0.5){ reach[i]=1; st[sp++]=i; }
  const go=j=>{ if(!reach[j] && Q[j]>=0.97){ reach[j]=1; st[sp++]=j; } };
  while(sp){ const i=st[--sp], x=i%w; if(x>0) go(i-1); if(x<w-1) go(i+1); if(i>=w) go(i-w); if(i<n-w) go(i+w); }
  let cnt=0; const fg=new Uint8Array(n);
  for(let i=0;i<n;i++) if(!reach[i] && Q[i]>1.03 && M[i]<0.5) fg[i]=1;
  /* 只留碰到畫面左右兩邊的塊（被畫面切到的近景：巷子最左邊的牆、角落的花）。畫面裡面的東西不管多近都清楚：
     市場照（女生在拍掛著的肉）右邊那串肉沒連著人，原本被糊掉 → 朗軒：「肉都不能糊啊 這張照片不是他在拍肉嗎」 */
  for(let y=0;y<h;y++) for(const x of [0,w-1]){ const i=y*w+x; if(fg[i]===1){ fg[i]=2; st[sp++]=i; } }
  const keep=j=>{ if(fg[j]===1){ fg[j]=2; st[sp++]=j; } };
  while(sp){ const i=st[--sp], x=i%w; if(x>0) keep(i-1); if(x<w-1) keep(i+1); if(i>=w) keep(i-w); if(i<n-w) keep(i+w); }
  for(let i=0;i<n;i++){ if(fg[i]===2){ fg[i]=1; cnt++; } else fg[i]=0; }
  const v=[]; for(let i=0;i<n;i+=3) if(M[i]<0.1 && Q[i]<1) v.push(Q[i]);
  let bg=0; if(v.length>n/300){ const a=Float32Array.from(v).sort(); bg=1-a[a.length>>1]; }
  return {fg:cnt>n*0.002?fg:null, bg};
}
/* fN：預先算別格光圈用（不改目前畫面用的 lb.bokeh） */
function _lensBokeh(photo,fast,fN){
  const L=photo.settings.lens, lb=_lensBase(photo), F0=fN||L.f;
  if(!lb) return null;   /* 景深還在背景整理，先照原樣顯示 */
  const nf=Math.max(0.02,lensFocusDisp(photo));
  const beta=(photo.lensCal&&photo.lensCal.beta)||0;
  const pf=_lensPersonFocus(photo,lb);
  const FL=lensFl(L);
  const key=[F0,FL,L.dist,nf,fast?1:0,beta,pf?1:0].join(',');
  if(lb.bokeh && lb.bokeh.key===key) return lb.bokeh;
  /* v8.6 算過的光圈記住幾個（拖光圈來回、拖其他轉盤時「拖曳中的快速版」跟「放手的完整版」不再互相蓋掉一直重算） */
  const BC=lb.bc||(lb.bc=new Map()), hit=BC.get(key);
  if(hit){ BC.delete(key); BC.set(key,hit); if(!fN) lb.bokeh=hit; return hit; }
  const {w,h,disp}=lb, N=F0, s=(L.dist||lensAutoDist(photo,nf))*1000, T=lensTraits(N);
  const K=FL*FL/(N*Math.max(1,s-FL));            /* 無限遠的模糊圈（mm） */
  const pxPerMm=Math.hypot(w,h)/LENS_DIAG;
  /* 對焦處附近的前後差先縮小（d − t·tanh(d/t)）：AI 會把近拍的人「起伏」放大 3～4 倍（臉的眼睛到鼻尖約 2～3cm，AI 給到 8～10cm）
     → f/1.4 近拍時臉自己會糊。t＝主角臉中間的遠近起伏（離對焦點越遠的東西照舊糊，背景幾乎不受影響） */
  const cal=photo.lensCal||{};
  const tz=Math.min(0.12,Math.max(0.008,cal.rel>0&&cal.relN>0 ? cal.rel*Math.pow(nf/cal.relN,2) : 0.012));
  let coc=new Float32Array(w*h), amax=0;
  const RI=K*pxPerMm/2, Q=new Float32Array(w*h);   /* RI＝無限遠的模糊半徑（px）；Q＝視差比（<1 比焦點遠） */
  for(let i=0;i<w*h;i++){ const dd=disp[i]-nf, dz=nf+dd-tz*Math.tanh(dd/tz); Q[i]=(dz+beta)/(nf+beta); }
  let sep=null;
  if(pf){ const sk=[nf,beta,tz].join(','); if(!lb.sep || lb.sep.k!==sk){ lb.sep=_lensSep(lb,Q); lb.sep.k=sk; } sep=lb.sep; }
  const fgL=sep&&sep.fg, bgL=sep?sep.bg:0;
  for(let i=0;i<w*h;i++){
    const q=Q[i]; let a;                                                  /* a＝半徑÷RI，正＝焦點後方 */
    if(q<1){ a=1-q; if(bgL>a){ const t=Math.min(1,(1-q)/(1-LENS_SEP_Q)); a=Math.max(a,bgL*t*t*(3-2*t)); } }
    else if(fgL && fgL[i]) a=-LENS_FG_CAP*Math.tanh((q-1)/LENS_FG_CAP);
    else a=LENS_FG_BLUR?1-q:0;
    coc[i]=Math.max(-LENS_RMAX,Math.min(LENS_RMAX,RI*a));
  }
  if(LENS_FG_BLUR||fgL) _lensCocSeam(coc,w,h);
  /* 人像模式（單人照、對焦在人身上）：像手機人像模式那樣分兩層
     背景層＝把人摳掉、用周圍的背景補起來再模糊 → 人的亮邊（逆光髮絲）不會被擴散成一圈白暈，人後面的背景也糊得自然
     人＝整個保持清楚，最後照輪廓疊回去（頭髮細毛半透明） */
  let LIN=lb.lin, known=null;
  if(pf){
    /* 人的範圍、補好洞的背景顏色跟光圈無關 → 每張照片（每個輪廓）只算一次（v8.6） */
    if(!lb.ppC) lb.ppC=_lensPPCore(lb.lin,lb.M,w,h);
    known=lb.ppC.known; LIN=lb.ppC.LIN;
    coc=_pushPull(coc,1,known,w,h);
  }
  for(let i=0;i<w*h;i++){ const a=Math.abs(coc[i]); if(a>amax) amax=a; }
  /* 模糊越大，散景層解析度越低（模糊本來就沒有細節）→ 每點取樣數固定在合理範圍，速度穩定 */
  const sc=Math.min(1,(fast?LENS_LAYER_R_FAST:LENS_LAYER_R)/Math.max(1,amax));
  const lw=Math.max(8,Math.round(w*sc)), lh=Math.max(8,Math.round(h*sc)), kx=w/lw, ky=h/lh;
  const lc=new Float32Array(lw*lh); let lmax=0;
  /* 散景層每格有幾成是真的背景（人像模式才有；其他情況全是 1） */
  let lk=null;
  if(known){ lk=new Float32Array(lw*lh); const cn=new Float32Array(lw*lh);
    for(let y=0;y<h;y++){ const ty=Math.min(lh-1,Math.floor(y*lh/h)); for(let x=0;x<w;x++){ const t=ty*lw+Math.min(lw-1,Math.floor(x*lw/w)); lk[t]+=known[y*w+x]; cn[t]++; } }
    for(let i=0;i<lw*lh;i++) lk[i]=cn[i]?lk[i]/cn[i]:1; }
  for(let y=0;y<lh;y++) for(let x=0;x<lw;x++){
    const v=coc[Math.min(h-1,Math.floor((y+0.5)*ky))*w+Math.min(w-1,Math.floor((x+0.5)*kx))]*sc;
    lc[y*lw+x]=v; if(Math.abs(v)>lmax) lmax=Math.abs(v);
  }
  /* 線性光平均到散景層解析度（能量守恆，小亮點不會不見）
     只平均「跟這格同一個遠近」的點：人和背景交界那格，背景格不會混進頭髮/衣服的顏色 → 頭的外圍不會有一圈暗暈 */
  let lf=new Float32Array(lw*lh*3);
  { const cn=new Float32Array(lw*lh), a3=new Float32Array(lw*lh*3), an=new Float32Array(lw*lh);
    for(let y=0;y<h;y++){ const ty=Math.min(lh-1,Math.floor(y*lh/h));
      for(let x=0;x<w;x++){ const tx=Math.min(lw-1,Math.floor(x*lw/w)), i=y*w+x, t=ty*lw+tx;
        const dc=coc[i]*sc-lc[t], wt=(known?0.02+0.98*known[i]:1)/(1+dc*dc);   /* 人像模式：補出來的顏色幾乎不算，交界格只用真的背景 */
        lf[t*3]+=LIN[i*3]*wt; lf[t*3+1]+=LIN[i*3+1]*wt; lf[t*3+2]+=LIN[i*3+2]*wt; cn[t]+=wt;
        a3[t*3]+=LIN[i*3]; a3[t*3+1]+=LIN[i*3+1]; a3[t*3+2]+=LIN[i*3+2]; an[t]++; } }
    for(let i=0;i<lw*lh;i++){
      if(cn[i]>0.05*an[i]){ const c=cn[i]; lf[i*3]/=c; lf[i*3+1]/=c; lf[i*3+2]/=c; }
      else { const c=an[i]||1; lf[i*3]=a3[i*3]/c; lf[i*3+1]=a3[i*3+1]/c; lf[i*3+2]=a3[i*3+2]/c; } } }
  /* 模糊大時先稍微柔一下（1-2-1）：小亮點的能量攤開，取樣才不會漏 → 光斑不會有顆粒 */
  if(amax*sc>=4){
    const t=new Float32Array(lf.length);
    for(let y=0;y<lh;y++) for(let x=0;x<lw;x++) for(let k=0;k<3;k++){ const a=Math.max(0,x-1), b=Math.min(lw-1,x+1);
      t[(y*lw+x)*3+k]=(lf[(y*lw+a)*3+k]+2*lf[(y*lw+x)*3+k]+lf[(y*lw+b)*3+k])/4; }
    for(let y=0;y<lh;y++) for(let x=0;x<lw;x++) for(let k=0;k<3;k++){ const a=Math.max(0,y-1), b=Math.min(lh-1,y+1);
      lf[(y*lw+x)*3+k]=(t[(a*lw+x)*3+k]+2*t[(y*lw+x)*3+k]+t[(b*lw+x)*3+k])/4; }
  }
  const rmax=Math.max(1,lmax*1.06+1);
  let px=null;
  const G=_lensGL();
  if(G){
    try{
      const gl=G.gl; G.cvs.width=lw; G.cvs.height=lh; gl.viewport(0,0,lw,lh);
      gl.useProgram(G.p);
      const hi=new Uint8Array(lw*lh*4), lo=new Uint8Array(lw*lh*4);
      for(let i=0;i<lw*lh;i++){ for(let k=0;k<3;k++){ const v=Math.round(Math.sqrt(Math.min(1,lf[i*3+k]/17))*65535); hi[i*4+k]=v>>8; lo[i*4+k]=v&255; } hi[i*4+3]=lo[i*4+3]=255; }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tColH);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,lw,lh,0,gl.RGBA,gl.UNSIGNED_BYTE,hi);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,G.tColL);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,lw,lh,0,gl.RGBA,gl.UNSIGNED_BYTE,lo);
      const enc=new Uint8Array(lw*lh*4);
      for(let i=0;i<lw*lh;i++){ const v=Math.round((lc[i]/64/2+0.5)*65535); enc[i*4]=v>>8; enc[i*4+1]=v&255; enc[i*4+2]=lk?Math.round(lk[i]*255):255; enc[i*4+3]=255; }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tCoc);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,lw,lh,0,gl.RGBA,gl.UNSIGNED_BYTE,enc);
      const nS=Math.round(Math.min(600,Math.max(24,Math.PI*rmax*rmax/1.2)));
      const u=G.u;
      gl.uniform1i(u.colH,0); gl.uniform1i(u.colL,2); gl.uniform1i(u.coc,1); gl.uniform2f(u.res,lw,lh);
      gl.uniform1f(u.rmax,rmax); gl.uniform1f(u.nS,nS); gl.uniform1f(u.blade,T.blade); gl.uniform1f(u.cat,T.cat);
      gl.uniform1f(u.ca,T.ca); gl.uniform1f(u.rim,T.rim); gl.uniform1f(u.dA,Math.PI*rmax*rmax/nS);
      /* v8.5 分條畫：一次畫整張的話，散景層接近 800px 又要取 300 多個樣本時（模糊半徑剛好 10～12px 的照片）
         顯示晶片一口氣要算 1.5 億次，慢的晶片超過 2 秒會被系統當成當機重置 → 整張變黑（朗軒的頂樓照）。
         切成每條 ≤ LENS_GPU_CHUNK 次取樣分開畫，結果完全一樣 */
      const rows=Math.max(1,Math.floor(LENS_GPU_CHUNK/(lw*nS)));
      gl.enable(gl.SCISSOR_TEST);
      for(let y0=0;y0<lh;y0+=rows){ gl.scissor(0,y0,lw,Math.min(rows,lh-y0)); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); gl.flush(); }
      gl.disable(gl.SCISSOR_TEST);
      if(gl.getError()!==gl.NO_ERROR) throw new Error('WebGL error');
      const rd=document.createElement('canvas'); rd.width=lw; rd.height=lh;
      const rx=rd.getContext('2d',{willReadFrequently:true}); rx.drawImage(G.cvs,0,0);
      const ld=rx.getImageData(0,0,lw,lh);
      /* 還是被重置了（讀回來整張全黑或透明）→ 丟給下面改用 CPU，不要存一張黑圖 */
      let drawn=false; { const D=ld.data; for(let i=0;i<D.length;i+=4) if(D[i+3] && (D[i]|D[i+1]|D[i+2])){ drawn=true; break; } }
      if(gl.isContextLost() || !drawn) throw new Error('WebGL context lost');
      _lensDenoise(ld.data,lc,lw,lh); rx.putImageData(ld,0,0);
      px=_lensUpJ(rd,lw,lh,lc,sc,coc,w,h);
    }catch(err){ console.warn('鏡頭 GPU 失敗，改用 CPU：',err); LENS.gl=null; px=null; }
  }
  if(!px){
    const nS=Math.round(Math.min(160,Math.max(24,Math.PI*rmax*rmax/4)));
    const lo=_lensBokehCPU(lw,lh,lf,lc,T,rmax,nS,lk);
    _lensDenoise(lo,lc,lw,lh);
    const c3=document.createElement('canvas'); c3.width=lw; c3.height=lh;
    c3.getContext('2d').putImageData(new ImageData(lo,lw,lh),0,0);
    px=_lensUpJ(c3,lw,lh,lc,sc,coc,w,h);
  }
  /* 放大前先柔一點點（1-2-1，約 0.7px）：散景層是 800px，存成 4000px 大圖要放大 5 倍，
     不柔的話糊掉的地方會有一格一格的鋸齒；只在模糊 ≥1px 的地方做（比模糊本身小，看不出變更糊），清楚的地方不動 */
  { const t=new Float32Array(w*h*3), q=new Uint8ClampedArray(px);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++){ const a=Math.max(0,x-1), b=Math.min(w-1,x+1), o=y*w;
      for(let k=0;k<3;k++) t[(o+x)*3+k]=(q[(o+a)*4+k]+2*q[(o+x)*4+k]+q[(o+b)*4+k])/4; }
    for(let y=0;y<h;y++){ const a=Math.max(0,y-1)*w, b=Math.min(h-1,y+1)*w, o=y*w;
      for(let x=0;x<w;x++){ const i=o+x, m=Math.min(1,Math.max(0,(Math.abs(coc[i])-0.8)/1.2)); if(!m) continue;
        for(let k=0;k<3;k++){ const v=(t[(a+x)*3+k]+2*t[i*3+k]+t[(b+x)*3+k])/4; px[i*4+k]=q[i*4+k]+(v-q[i*4+k])*m; } } } }
  /* 全開柔光用的模糊層（亮處往外微微發光） */
  let glow=null;
  if(T.glow>0 || T.halo>0){
    if(!lb.glowC){   /* 只跟照片有關（v8.6 算一次） */
      const gc=document.createElement('canvas'); gc.width=w; gc.height=h;
      const bm=makeBlurred(lb.src,Math.max(2,Math.hypot(w,h)/220));
      gc.getContext('2d').drawImage(bm,0,0,w,h); bm.width=0;
      lb.glowC=gc.getContext('2d').getImageData(0,0,w,h).data; gc.width=0;
    }
    glow=lb.glowC;
  }
  /* 單人照：輪廓半透明的地方（頭髮邊緣）＝一部分是人、一部分是背景
     → 「人」那部分照附近人身上的模糊程度（pc），不會整片跟著背景糊；對焦在背景時人本來就糊，不受影響 */
  let M=null, pc=null;
  let edge=null;
  if(pf){ M=lb.M; if(lb.edgeC===undefined) lb.edgeC=_lensEdgePrep(lb.rgb,M,w,h); edge=lb.edgeC; }   /* 邊只跟照片＋輪廓有關（v8.6 算一次，原本每撥一格光圈重算 0.25 秒） */
  else if(lb.M){
    M=lb.M; const r=Math.max(3,Math.round(Math.max(w,h)/130)), a=new Float32Array(w*h), b=new Float32Array(w*h);
    for(let i=0;i<w*h;i++) if(M[i]>0.5){ a[i]=Math.abs(coc[i]); b[i]=1; }
    const A=_boxMean(a,w,h,r), B=_boxMean(b,w,h,r); pc=new Float32Array(w*h);
    for(let i=0;i<w*h;i++) pc[i]=B[i]>0.01?A[i]/B[i]:99;
  }
  const bleed=(fast||!(LENS_FG_BLUR||fgL))?null:_lensBleed(px,coc,pf?lb.M:null,w,h);   /* 手指還在拖光圈時先不算（放開後的正式畫面才有） */
  const bk={key,px,coc,glow,T,w,h,M,pc,pf,edge,bleed};
  if(!fN) lb.bokeh=bk;
  BC.set(key,bk); while(BC.size>LENS_BOKEH_KEEP) BC.delete(BC.keys().next().value);
  return bk;
}

/* ═══ 5. 合成到目標尺寸 ═══ */
const _BAYER=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v=>(v+0.5)/16-0.5);
function _lensComposite(bk,src){
  const W=src.width, H=src.height, {w,h,px,coc,glow,T,M,pc,pf,edge,bleed}=bk;
  const EE=edge&&edge.E, FB=edge&&edge.FB, AB=edge&&edge.AB, BC=bleed&&bleed.cov, BK=bleed&&bleed.col;
  const alOf=cc=>{ if(cc>=1.25) return 1; if(cc<=0.35) return 0; const t=(cc-0.35)/0.9; return t*t*(3-2*t); };
  const out=document.createElement('canvas'); out.width=W; out.height=H;
  const oc=out.getContext('2d'); oc.drawImage(src,0,0);
  const id=oc.getImageData(0,0,W,H), d=id.data;
  const sx=w/W, sy=h/H;
  const x0=new Int32Array(W), x1=new Int32Array(W), fx=new Float32Array(W);
  for(let x=0;x<W;x++){ const u=Math.min(w-1,Math.max(0,(x+0.5)*sx-0.5)); x0[x]=Math.floor(u); x1[x]=Math.min(w-1,x0[x]+1); fx[x]=u-x0[x]; }
  const vigK=T.vig, hd=Math.hypot(W,H)/2, cx=W/2, cy=H/2;
  const vx=new Float32Array(W); for(let x=0;x<W;x++) vx[x]=(x+0.5-cx)*(x+0.5-cx);
  const VT=new Float32Array(2050), hd2=hd*hd;
  for(let i=0;i<2050;i++){ const rn=Math.sqrt(i/2048); VT[i]=Math.pow(Math.pow(2,-vigK*Math.pow(rn,2.6)),1/2.2); }
  const g=T.glow, hl=T.halo||0;
  for(let y=0;y<H;y++){
    const v=Math.min(h-1,Math.max(0,(y+0.5)*sy-0.5)), y0=Math.floor(v), y1=Math.min(h-1,y0+1), fy=v-y0;
    const r0=y0*w, r1=y1*w, vy=(y+0.5-cy)*(y+0.5-cy);
    for(let x=0;x<W;x++){
      const a=x0[x], b=x1[x], f=fx[x];
      const i00=r0+a, i01=r0+b, i10=r1+a, i11=r1+b;
      const w00=(1-f)*(1-fy), w01=f*(1-fy), w10=(1-f)*fy, w11=f*fy;
      const cc=Math.abs(coc[i00])*w00+Math.abs(coc[i01])*w01+Math.abs(coc[i10])*w10+Math.abs(coc[i11])*w11;
      let al=alOf(cc);
      const o=(y*W+x)*4;
      let R=d[o], Gc=d[o+1], B=d[o+2], pr=0, pg=0, pb=0;
      if(al>0){
        const j00=i00*4, j01=i01*4, j10=i10*4, j11=i11*4;
        pr=px[j00]*w00+px[j01]*w01+px[j10]*w10+px[j11]*w11;
        pg=px[j00+1]*w00+px[j01+1]*w01+px[j10+1]*w10+px[j11+1]*w11;
        pb=px[j00+2]*w00+px[j01+2]*w01+px[j10+2]*w10+px[j11+2]*w11;
      }
      if(pf){   /* 人像模式：out＝原圖＋al·（α·人本身的顏色＋(1−α)·散景 − 原圖）；al＝背景該糊多少 */
        let a=M[i00]*w00+M[i01]*w01+M[i10]*w10+M[i11]*w11, fr=R, fg=Gc, fb=B;
        if(EE && (EE[i00]|EE[i01]|EE[i10]|EE[i11])){
          const q00=i00*4, q01=i01*4, q10=i10*4, q11=i11*4, qa=k=>AB[q00+k]*w00+AB[q01+k]*w01+AB[q10+k]*w10+AB[q11+k]*w11;
          a=Math.min(1,Math.max(0,(qa(0)*R+qa(1)*Gc+qa(2)*B)/255+qa(3)));
          if(al>0 && a>0.002 && a<0.998){
            const f00=i00*6, f01=i01*6, f10=i10*6, f11=i11*6, qf=k=>FB[f00+k]*w00+FB[f01+k]*w01+FB[f10+k]*w10+FB[f11+k]*w11;
            const Fr=qf(0), Fg=qf(1), Fb=qf(2), Br=qf(3), Bg=qf(4), Bb=qf(5);
            fr=Math.min(255,Math.max(0,Fr+a*(R-a*Fr-(1-a)*Br)));
            fg=Math.min(255,Math.max(0,Fg+a*(Gc-a*Fg-(1-a)*Bg)));
            fb=Math.min(255,Math.max(0,Fb+a*(B-a*Fb-(1-a)*Bb)));
          }
        }
        if(al>0){ R+=(a*fr+(1-a)*pr-R)*al; Gc+=(a*fg+(1-a)*pg-Gc)*al; B+=(a*fb+(1-a)*pb-B)*al; al*=1-a; }
      } else {
        if(M && al>0){ const m=M[i00]*w00+M[i01]*w01+M[i10]*w10+M[i11]*w11;
          if(m>0.01){ const ap=alOf(pc[i00]*w00+pc[i01]*w01+pc[i10]*w10+pc[i11]*w11); if(ap<al) al-=m*(al-ap); } }
        if(al>0){ R+=(pr-R)*al; Gc+=(pg-Gc)*al; B+=(pb-B)*al; }
      }
      /* 前景溢出（_lensBleed）：這時 al＝用了幾成散景 → 還清楚的那幾成被前面的糊蓋住 */
      if(BC && al<1){
        const cv=BC[i00]*w00+BC[i01]*w01+BC[i10]*w10+BC[i11]*w11;
        if(cv>0.003){ const k=cv*(1-al), q00=i00*3, q01=i01*3, q10=i10*3, q11=i11*3;
          R+=(BK[q00]*w00+BK[q01]*w01+BK[q10]*w10+BK[q11]*w11-R)*k;
          Gc+=(BK[q00+1]*w00+BK[q01+1]*w01+BK[q10+1]*w10+BK[q11+1]*w11-Gc)*k;
          B+=(BK[q00+2]*w00+BK[q01+2]*w01+BK[q10+2]*w10+BK[q11+2]*w11-B)*k; }
      }
      if(glow){
        const j00=i00*4, j01=i01*4, j10=i10*4, j11=i11*4;
        const gr=glow[j00]*w00+glow[j01]*w01+glow[j10]*w10+glow[j11]*w11;
        const gg=glow[j00+1]*w00+glow[j01+1]*w01+glow[j10+1]*w10+glow[j11+1]*w11;
        const gb=glow[j00+2]*w00+glow[j01+2]*w01+glow[j10+2]*w10+glow[j11+2]*w11;
        if(gr>R) R+=(gr-R)*g; if(gg>Gc) Gc+=(gg-Gc)*g; if(gb>B) B+=(gb-B)*g;
        if(hl>0){   /* v8.3 清楚的地方混一層淡光（跟背景一樣柔）；已經糊的背景改混散景本身＝不變，不會把背景細節混回來 */
          const hr=gr+(pr-gr)*al, hg=gg+(pg-gg)*al, hb=gb+(pb-gb)*al;
          R+=(hr-R)*hl; Gc+=(hg-Gc)*hl; B+=(hb-B)*hl; }
      }
      if(vigK>0){
        const ms=VT[Math.min(2049,((vx[x]+vy)/hd2*2048)|0)];
        R*=ms; Gc*=ms; B*=ms;
      }
      const dn=_BAYER[(y&3)*4+(x&3)];   /* 抖動：暗角/散景在暗處不會出現一圈圈色階 */
      d[o]=R+dn; d[o+1]=Gc+dn; d[o+2]=B+dn;
    }
  }
  oc.putImageData(id,0,0);
  return out;
}
/* 給 pipeline 用：回傳套好鏡頭的來源 canvas（跟 src 同尺寸）；景深還沒好就回 null 並開始算 */
function lensApplySource(photo,settings,src,noCache,fast){
  if(!lensActive(settings) || !photo) return null;
  if(!photo.depth){
    ensureDepth(photo).then(()=>{ if(FL_HOOKS.lensReady) FL_HOOKS.lensReady(photo); },()=>{});
    return null;
  }
  const bk=_lensBokeh(photo,!!fast);
  if(!bk) return null;
  if(!fast && photo._pfBk!==bk){ photo._pfBk=bk; _lensPrefetchSoon(photo); }
  if(noCache) return _lensComposite(bk,src);
  /* v8.6 記住兩張（拖曳中的低解析＋放手的完整畫質），來回切換不用重新合成 */
  const C=Array.isArray(photo._lensOut)?photo._lensOut:(photo._lensOut=[]);
  for(const c of C) if(c.src===src && c.bk===bk) return c.out;
  const out=_lensComposite(bk,src);
  C.unshift({src,bk,out}); if(C.length>2) C.pop();
  return out;
}
/* v8.6 預先算光圈：完整畫質算好、手也沒在動時，把這顆鏡頭每一格光圈的「拖曳快速版」先算起來（從目前這格往兩邊），
   再算左右兩格的完整版 → 撥光圈每一格都直接顯示、放手不用等。手一碰螢幕就先停（每格約 0.1～0.2 秒，不會卡住手指） */
const LENS_PF={gen:0,t:0,last:0};
['pointerdown','touchstart','input','keydown','wheel'].forEach(ev=>document.addEventListener(ev,()=>{ LENS_PF.last=performance.now(); },{capture:true,passive:true}));
function _lensPrefetchSoon(photo){
  const gen=++LENS_PF.gen, L=photo.settings.lens;
  const stops=lensStops(L).filter(v=>v>0), ci=stops.indexOf(L.f);
  if(ci<0) return;
  const jobs=stops.map((v,i)=>[v,i]).sort((a,b)=>Math.abs(a[1]-ci)-Math.abs(b[1]-ci)).map(([v])=>[v,true]);
  for(const d of [1,-1]) if(stops[ci+d]) jobs.push([stops[ci+d],false]);
  const step=()=>{
    if(gen!==LENS_PF.gen || !jobs.length || !photo.depth || !lensActive(photo.settings)) return;
    if(photo._matteRefine && !photo._mrDone) return;   /* 輪廓精修好會重畫、整個重來（現在算的會白算） */
    if(performance.now()-LENS_PF.last<400 || (typeof document!=='undefined' && document.hidden)){ LENS_PF.t=setTimeout(step,250); return; }
    const [f,fast]=jobs.shift();
    try{ if(!_lensBokeh(photo,fast,f)) return; }catch(err){ return; }
    LENS_PF.t=setTimeout(step,20);
  };
  clearTimeout(LENS_PF.t); LENS_PF.t=setTimeout(step,300);
}
/* 下載前：確保要用鏡頭的照片都算好景深 */
function lensPrepare(list){
  return Promise.all([
    ...list.filter(p=>lensActive(p.settings)).map(p=>ensureDepth(p).then(()=>p._matteRefine).then(()=>_lensBaseBuild(p).catch(()=>_lensBaseBuild(p)))),
    ...list.filter(photoHasSubjectMask).map(p=>ensureSubjectMatte(p).catch(()=>null))   /* v8.8 局部「人物」 */
  ]);
}
