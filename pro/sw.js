/* 電腦版 /filmlab/pro/ 的 Service Worker（scope 只有 /pro/，手機版不受影響）
   之後 RAW（libraw-wasm）需要的 COOP/COEP 標頭會加在這裡
   ⚠ 每次發版 CACHE 加一；engine.js 改了，ASSETS 裡的 ?v= 也要跟 index.html 一致 */
const CACHE='filmlab-pro-v83';
const ASSETS=['./','./index.html','./manifest.json','../engine.js?v=72','../lens.js?v=14','../lens-worker.js?v=2','../jszip.min.js','../icon-192.png','../icon-512.png'];
const AI_CACHE='filmlab-ai-v1';   /* 不跟版本號，舊版清快取時不會刪到 */
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  /* AI 模型的快取不跟版本號，但換掉的舊模型要清掉（iPhone 空間有限）：v8.3 的 66MB 去背、v8.2 以前的 MODNet */
  e.waitUntil(caches.open(AI_CACHE).then(c=>c.keys().then(ks=>Promise.all(ks.filter(r=>/models\/(modnet-q8|birefnet-lite-640-q8)\.onnx/.test(r.url)).map(r=>c.delete(r))))).catch(()=>{}));
  /* 只清自己的舊快取（filmlab-pro-v數字），手機版的不能動 */
  e.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(k=>k!==CACHE && /^filmlab-pro-v\d+$/.test(k)).map(k=>caches.delete(k))
  )).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET') return;
  const url=new URL(req.url);
  if(url.origin!==location.origin) return;
  const scopePath=new URL(self.registration.scope).pathname;
  const isPage=req.mode==='navigate' || url.pathname===scopePath || url.pathname===scopePath+'index.html';
  if(isPage){
    e.respondWith(
      fetch(req,{cache:'no-store'}).then(res=>{
        const copy=res.clone();
        caches.open(CACHE).then(c=>c.put('./index.html',copy));
        return res;
      }).catch(()=>caches.match('./index.html'))
    );
    return;
  }
  /* v7.0 AI 模型與執行環境（幾十 MB）：用到才下載，存在獨立的快取，發新版也不用重抓 */
  if(/\/(models|vendor)\//.test(url.pathname)){
    e.respondWith(caches.open(AI_CACHE).then(c=>c.match(req).then(r=>r||fetch(req).then(res=>{ if(res.ok) c.put(req,res.clone()); return res; }))));
    return;
  }
  e.respondWith(caches.match(req).then(r=>r||fetch(req)));
});
