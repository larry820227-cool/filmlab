const http=require('http'),fs=require('fs'),path=require('path'),puppeteer=require('puppeteer-core');
const [NEW,OLD]=process.argv.slice(2);
const T={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.png':'image/png','.zip':'application/zip'};
http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);let root=null;
  if(u.startsWith('/new/'))root=NEW,u=u.slice(5);else if(u.startsWith('/old/'))root=OLD,u=u.slice(5);
  if(!root){r.writeHead(404);return r.end();} let f=path.join(root,u); if(u===''||u.endsWith('/'))f=path.join(f,'index.html');
  if(!fs.existsSync(f)){r.writeHead(404);return r.end();} r.writeHead(200,{'Content-Type':T[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);}).listen(8934);
const BENCH=async(noGpu)=>{
  if(noGpu)GPU.ok=false;
  const c=document.createElement('canvas');c.width=4032;c.height=3024;const x=c.getContext('2d');
  const g=x.createLinearGradient(0,0,4032,3024);g.addColorStop(0,'#2b5d8a');g.addColorStop(1,'#fff3dc');x.fillStyle=g;x.fillRect(0,0,4032,3024);
  const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));const dt=new DataTransfer();dt.items.add(new File([b],'a.jpg',{type:'image/jpeg'}));
  fileInput.files=dt.files;fileInput.dispatchEvent(new Event('change'));
  while(!(photos.length&&previewOriginal))await new Promise(r=>setTimeout(r,50));
  const st=cur().settings; st.grade.sh=40; st.grade.clar=30;   // 沖繩夏日預設（有光暈/柔焦/顆粒/灰塵/暗角）＋陰影＋清晰度
  const out={}; const acc={}; for(const n of ["gpuColor","presetPixelPass","gradePixelPass","applyGradeDetail","applySoft","applyBloom","applyLeak","applyGrain","applyDust","applyVignette","addFrame","getCombinedLUT"]){const f=window[n]; window[n]=function(){const t=performance.now(); try{return f.apply(this,arguments)}finally{acc[n]=(acc[n]||0)+performance.now()-t}}}
  const time=(n)=>{ render(); let t=performance.now(); for(let i=0;i<n;i++){ st.opts.exp=i%2?5:-5; render(); } return +((performance.now()-t)/n).toFixed(1); };
  interacting=false; out.完整畫質=time(6);
  interacting=true; if(typeof _fullMs!=='undefined'){ _fullMs=1e9; _dragLow=true; } for(const k in acc)delete acc[k]; out.拖曳中半解析=time(6); out.拆解=Object.fromEntries(Object.entries(acc).map(([k,v])=>[k,+(v/7).toFixed(1)]).sort((a,b)=>b[1]-a[1])); interacting=false;
  return out;
};
(async()=>{
  const br=await puppeteer.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,protocolTimeout:240000,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu-rasterization']});
  for(const noGpu of [false,true]) for(const v of ['old','new']){
    const p=await br.newPage(); await p.setViewport({width:1440,height:900});
    await p.goto(`http://localhost:8934/${v}/pro/`,{waitUntil:'load'}); await p.bringToFront();
    const gl=await p.evaluate(()=>{const g=document.createElement("canvas").getContext("webgl");const d=g&&g.getExtension("WEBGL_debug_renderer_info");return d?g.getParameter(d.UNMASKED_RENDERER_WEBGL):"?"}); const r=await p.evaluate(BENCH,noGpu); r.顯示卡=gl; console.log(`${noGpu?'CPU':'GPU'} ${v==='old'?'v6.3':'v6.4'}`,JSON.stringify(r)); await p.close();
  }
  await br.close(); process.exit(0);
})();
