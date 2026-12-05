/* FILM LAB 鏡頭：在背景執行 AI（景深：Depth Anything V2 Small／Apache-2.0；人臉：UltraFace RFB-640／MIT）
   主程式傳進來：{id, base, model, input(Float32 NCHW), dims, big}
   回傳：{type:'progress', phase, loaded, total} / {id, ok:true, outs:[{data,dims}]} / {id, ok:false, error}
   big＝大模型才回報下載進度
   GitHub Pages 沒有 COOP/COEP → 只能單執行緒 wasm */
const sess={};
let ortReady=false;
function getSession(base,model,big){
  if(sess[model]) return sess[model];
  sess[model]=(async()=>{
    if(!ortReady){
      importScripts(base+'vendor/ort/ort.wasm.min.js');
      ort.env.wasm.wasmPaths=base+'vendor/ort/';
      ort.env.wasm.numThreads=1;
      ort.env.logLevel='error';   /* 人臉模型會印一堆無害的最佳化警告 */
      ortReady=true;
    }
    if(big) postMessage({type:'progress',phase:'download',loaded:0,total:0});
    const res=await fetch(model);
    if(!res.ok) throw new Error('模型下載失敗（'+res.status+'）');
    const total=+res.headers.get('content-length')||0;
    let buf;
    if(big && res.body && res.body.getReader){
      const rd=res.body.getReader(), parts=[]; let got=0, last=0;
      for(;;){
        const {done,value}=await rd.read(); if(done) break;
        parts.push(value); got+=value.length;
        if(got-last>total/50){ last=got; postMessage({type:'progress',phase:'download',loaded:got,total}); }
      }
      buf=new Uint8Array(got); let o=0; for(const p of parts){ buf.set(p,o); o+=p.length; }
    }else buf=new Uint8Array(await res.arrayBuffer());
    if(big) postMessage({type:'progress',phase:'init'});
    /* 去背模型（BiRefNet）只做基本最佳化：'all' 的融合讓 wasm 記憶體多約 110MB、只快 3%；完全不做（'disabled'）啟動要 7 秒（'basic' 2 秒）
       （v8.4，iPhone 記憶體不夠會把網頁重開） */
    return await ort.InferenceSession.create(buf,{executionProviders:['wasm'],graphOptimizationLevel:/birefnet/.test(model)?'basic':'all',logSeverityLevel:3});
  })();
  sess[model].catch(()=>{ delete sess[model]; });
  return sess[model];
}
onmessage=async e=>{
  const {id,base,model,input,dims,big}=e.data;
  try{
    const s=await getSession(base,model,big);
    if(big) postMessage({type:'progress',phase:'infer'});
    const out=await s.run({[s.inputNames[0]]:new ort.Tensor('float32',input,dims)});
    const outs=s.outputNames.map(n=>({data:new Float32Array(out[n].data),dims:out[n].dims}));
    postMessage({id,ok:true,outs},outs.map(o=>o.data.buffer));
  }catch(err){
    postMessage({id,ok:false,error:String(err&&err.message||err)});
  }
};
