/* 手機版照片兩指放大（v8.0）：模擬 iPhone 真的用兩根手指捏
   node mobile_zoom_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
}).listen(8943);
let fails = 0;
const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 900000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const cdp = await page.target().createCDPSession();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
  await page.goto('http://localhost:8943/filmlab/', { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const tap = async sel => { const b = await center(sel); await page.touchscreen.tap(b[0], b[1]); await wait(300); };
  const settle = async () => { await page.evaluate(async () => { for (let i = 0; i < 400; i++) { await new Promise(r => requestAnimationFrame(r)); if (!interacting && !renderQueued && !zHiT && !zHiBusy) break; } await new Promise(r => setTimeout(r, 80)); }); };
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i, radiusX: 5, radiusY: 5, force: 1 })) });
  /* 兩指捏：從 (cx±d0) 拉到 (cx±d1) */
  const pinch = async (cx, cy, d0, d1, steps = 12) => {
    await touch('touchStart', [[cx - d0, cy]]); await wait(30);
    await touch('touchStart', [[cx - d0, cy], [cx + d0, cy]]); await wait(30);
    for (let i = 1; i <= steps; i++) { const d = d0 + (d1 - d0) * i / steps; await touch('touchMove', [[cx - d, cy], [cx + d, cy]]); await wait(16); }
    await touch('touchEnd', [[cx - d1, cy]]); await wait(30);
    await touch('touchEnd', []); await wait(200);
  };
  const drag = async (x, y, dx, dy, steps = 10) => {
    await touch('touchStart', [[x, y]]);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x + dx * i / steps, y + dy * i / steps]]); await wait(16); }
    await touch('touchEnd', []); await wait(200);
  };
  /* 點兩下：無頭瀏覽器在畫放大的大圖時，兩下之間可能被拖到 350ms 以上（真手機不會），量到太慢就重點一次 */
  const dtap = async (x, y, cond) => {
    for (let k = 0; k < 4; k++) {
      await page.evaluate(() => { window.__te = []; if (!window.__teOn) { window.__teOn = 1; zStage.addEventListener('touchend', e => __te.push(e.timeStamp), true); } });
      await touch('touchStart', [[x, y]]); await wait(30); await touch('touchEnd', []); await wait(80); await touch('touchStart', [[x, y]]); await wait(30); await touch('touchEnd', []); await wait(400);
      const gap = await page.evaluate(() => __te.length > 1 ? __te[1] - __te[0] : 0);
      if (!cond || await page.evaluate(cond) || gap < 340) return gap;
      console.log(`  （測試機兩下間隔 ${gap.toFixed(0)}ms 太慢，重點）`); await wait(800);
    }
  };
  const rects = () => page.evaluate(() => { const g = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v)); };
    return { bar: g('.active-tag-bar'), tabs: g('#mobileTabbar'), stage: g('.stage'), cv: g('#cv'), vv: visualViewport.scale }; });

  /* 4000×3000 細紋照片（放大才看得出解析度差別） */
  const addPhoto = name => page.evaluate(async (name) => {
    const w = 4000, h = 3000, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    /* 平滑漸層＋大字（太細的條紋縮小會有波紋，比對不準） */
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#235'); g.addColorStop(.5, '#c97'); g.addColorStop(1, '#efd'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#c99a7c'; x.beginPath(); x.ellipse(w * 0.5, h * 0.45, 500, 650, 0, 0, 7); x.fill();
    x.fillStyle = '#111'; x.font = 'bold 110px sans-serif'; for (let y = 200; y < h; y += 700) x.fillText('FILM LAB 細節 detail 0123', 250, y);
    const file = await new Promise(r => c.toBlob(b => r(new File([b], name, { type: 'image/jpeg' })), 'image/jpeg', 0.95));
    const dt = new DataTransfer(); dt.items.add(file); fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  }, name);
  await addPhoto('a.jpg');
  await page.waitForFunction('photos.length===1 && cv.width>0', { timeout: 60000 }); await settle();
  await wait(1500); await settle();
  const r0 = await rects();
  const pv = await page.evaluate(() => cv.width);

  /* 1. 兩指捏放大 */
  const [cx, cy] = [r0.cv[0] + r0.cv[2] / 2, r0.cv[1] + r0.cv[3] / 2];
  await pinch(cx, cy, 40, 120);
  let z = await page.evaluate(() => ({ s: Z.s, cls: document.body.classList.contains('zoomed') }));
  ok(z.s > 2.6 && z.s < 3.4 && z.cls, `兩指拉開 3 倍 → 照片放大 ${z.s.toFixed(2)} 倍`);
  let r1 = await rects();
  ok(JSON.stringify(r1.bar) === JSON.stringify(r0.bar) && JSON.stringify(r1.tabs) === JSON.stringify(r0.tabs) && r1.vv === 1, '上方按鈕列、下方分頁列位置大小都沒變，整頁沒被放大');
  ok(Math.abs(r1.cv[2] / r0.cv[2] - z.s) < 0.02, `照片顯示寬度 ${r0.cv[2]} → ${r1.cv[2]}`);
  ok(r1.cv[0] <= r1.stage[0] + 1 && r1.cv[0] + r1.cv[2] >= r1.stage[0] + r1.stage[2] - 1, '放大後照片左右蓋滿照片區（沒有拉出空白）');
  /* 捏的中心點下面還是同一個位置 */
  const anchorErr = await page.evaluate(([cx, cy, r0]) => { const r = cv.getBoundingClientRect(); return Math.hypot((cx - r.left) / r.width - (cx - r0[0]) / r0[2], (cy - r.top) / r.height - (cy - r0[1]) / r0[3]); }, [cx, cy, r0.cv]);
  ok(anchorErr < 0.01, `手指中間的位置放大前後是照片同一點（差 ${(anchorErr * 100).toFixed(2)}%）` + (anchorErr < 0.01 ? '' : JSON.stringify([cx, cy, r0.cv, await page.evaluate(() => [cv.getBoundingClientRect().toJSON(), Z])])));
  await settle(); await wait(500); await settle();
  let hi = await page.evaluate(() => ({ w: cv.width, tag: $('zoomTag').textContent, vis: $('zoomTag').style.display }));
  ok(hi.w > pv * 2, `停手後換成高解析度：${pv} → ${hi.w} 像素寬`);
  ok(hi.vis === 'block' && /3\.?\d?×|2\.\d×/.test(hi.tag), `左上角顯示倍數「${hi.tag}」`);
  await page.screenshot({ path: path.join(SHOTS, 'zoom_3x.png') });
  /* 高解析度跟一般預覽內容一致（縮小回同尺寸比較） */
  await page.evaluate(() => { const o = curSettings().opts; o.grain = 0; o.dust = 0; queueRender(); });
  await settle(); await wait(500); await settle();
  const same = await page.evaluate(() => {
    /* 測試照有很細的條紋，直接縮小會有波紋；縮到 1/8 再比 */
    const p = cur(), sm = c => { const a = document.createElement('canvas'); a.width = 160; a.height = 120; const x = a.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      let s = c; while (s.width > 640) { const t = document.createElement('canvas'); t.width = Math.round(s.width / 2); t.height = Math.round(s.height / 2); const tx = t.getContext('2d'); tx.imageSmoothingQuality = 'high'; tx.drawImage(s, 0, 0, t.width, t.height); s = t; }
      x.drawImage(s, 0, 0, 160, 120); return x.getImageData(0, 0, 160, 120).data; };
    const o = pipeline(previewOriginal, p.settings, p.seed, zFrameOn(), previewOriginalCanvas, { photo: p, frameNo: 1 });
    const F = renderFullCanvas(p, 1);   /* 下載的全解析度 */
    const A = sm(cv), B = sm(o), C = sm(F);
    let s2 = 0; for (let i = 0; i < A.length; i += 4) s2 += Math.abs(A[i] - C[i]) + Math.abs(A[i + 1] - C[i + 1]) + Math.abs(A[i + 2] - C[i + 2]);
    window.__dl = s2 / (A.length * 0.75);
    let s = 0, n = 0; for (let i = 0; i < A.length; i += 4) { s += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); n += 3; }
    return s / n;
  });
  const dl = await page.evaluate(() => __dl);
  ok(dl < 2, `高解析度跟下載的全尺寸平均差 ${dl.toFixed(2)}（跟一般預覽差 ${same.toFixed(2)}；顆粒/灰塵關掉比）`);

  /* 2. 單指拖曳＝移動，不會跳原圖 */
  const tx0 = await page.evaluate(() => Z.tx);
  await drag(cx, cy, 120, 0);
  z = await page.evaluate(() => ({ tx: Z.tx, orig: zOrigOn, badge: origBadge.style.display }));
  ok(Math.abs(z.tx - tx0 - 120) < 2, `單指往右拖 120 → 照片跟著移 ${(z.tx - tx0).toFixed(0)}`);
  ok(!z.orig, '拖曳時不會跳成原圖');
  await drag(cx, cy, 4000, 0, 6);
  r1 = await rects();
  ok(Math.abs(r1.cv[0] - r1.stage[0]) <= 1, '拖到底就停在照片邊緣（不會拉出空白）');

  /* 3. 按住不動＝看原圖 */
  await touch('touchStart', [[cx, cy]]); await wait(150);
  const early = await page.evaluate(() => zOrigOn);
  await wait(400);
  const held = await page.evaluate(() => ({ o: zOrigOn, tag: $('zoomTag').textContent, w: cv.width }));
  await touch('touchEnd', []); await wait(300);
  const after = await page.evaluate(() => zOrigOn);
  ok(!early && held.o && !after, `放大中按住 0.3 秒才看原圖（左上角「${held.tag}」），放開回成品`);
  ok(held.w > pv * 2, '看原圖也是高解析度');

  /* 4. 調設定：放大中會重算高解析度 */
  const before = await page.evaluate(() => zHi && zHi.key);
  await page.evaluate(() => { curSettings().grade.exp = 60; queueRender(); });
  await settle(); await wait(500); await settle();
  const k2 = await page.evaluate(() => ({ key: zHi && zHi.key, w: cv.width, match: zHi && zHi.key === zKey(cur(), zFrameOn()) }));
  ok(k2.key !== before && k2.match && k2.w > pv * 2, '放大中改設定 → 自動重算高解析度');

  /* 5. 點兩下回原大小、再點兩下放大 2.5 倍 */
  await dtap(cx, cy, () => Z.s === 1);
  z = await page.evaluate(() => ({ s: Z.s, cls: document.body.classList.contains('zoomed'), tag: $('zoomTag').style.display }));
  ok(z.s === 1 && !z.cls && z.tag === 'none', '點兩下回原大小' + (z.s === 1 ? '' : JSON.stringify(z) + await page.evaluate(() => JSON.stringify([zLastTap, zpan, zp, Date.now()]))));
  await settle();
  ok(await page.evaluate(() => cv.width) === pv, '回原大小後換回一般預覽（省記憶體）');
  await dtap(cx, cy, () => Z.s > 1);
  z = await page.evaluate(() => Z.s);
  ok(Math.abs(z - 2.5) < 0.01, '點兩下放大 2.5 倍');
  /* 剛放大、高解析度還在算（右邊有「細節載入中」）就點：按鈕寬度不能變，不然手指會點空 */
  const zb = await page.evaluate(() => [$('zoomTag').getBoundingClientRect().width, $('zoomTag').classList.contains('busy')]);
  await tap('#zoomTag');
  const zok = await page.waitForFunction('Z.s===1', { timeout: 1500 }).then(() => true, () => false);
  ok(zok, `點左上角倍數也會回原大小（按鈕寬 ${Math.round(zb[0])}px${zb[1] ? '，點的時候正在載入細節' : ''}）`);

  /* 6. 沒放大時：一根手指按住還是看原圖、兩指捏不會閃原圖 */
  await touch('touchStart', [[cx, cy]]); await wait(250);
  const h1 = await page.evaluate(() => origBadge.style.display);
  await touch('touchEnd', []); await wait(300);
  ok(h1 === 'block', '沒放大時按住照片還是看原圖');
  let flash = false;
  await page.evaluate(() => { window.__fl = false; const o = showOriginal; window.__so = o; showOriginal = on => { if (on) window.__fl = true; o(on); }; });
  await pinch(cx, cy, 40, 100);
  flash = await page.evaluate(() => { showOriginal = window.__so; return window.__fl; });
  ok(!flash, '兩指捏放大時不會閃一下原圖');
  await tap('#zoomTag'); await wait(300);

  /* 7. 鏡頭分頁：放大後點照片對焦，對到手指下面那一點 */
  await tap('#mobileTabbar button[data-tab="lens"]'); await settle();
  await page.evaluate(() => { curSettings().lens.f = 1.4; queueRender(); });
  /* 等 AI 景深算好、第一次散景算完（第一次開鏡頭本來就要算幾秒，不算放大的事） */
  await page.waitForFunction('cur().depth && cur()._lb && cur()._lb.bokeh', { timeout: 120000 }).catch(() => {});
  await settle();
  const lensOn = await page.evaluate(() => lensActive(curSettings()));
  if (lensOn) {
    const r = (await rects()).cv;
    await pinch(r[0] + r[2] / 2, r[1] + r[3] / 2, 40, 100); await settle();
    const p = [r[0] + r[2] * 0.3, r[1] + r[3] * 0.4];
    const want = await page.evaluate(([x, y]) => { const r = cv.getBoundingClientRect(); return [(x - r.left) / r.width, (y - r.top) / r.height]; }, p);
    await page.touchscreen.tap(p[0], p[1]); await wait(300);
    const got = await page.evaluate(() => [curSettings().lens.fx, curSettings().lens.fy]);
    ok(Math.abs(got[0] - want[0]) < 0.01 && Math.abs(got[1] - want[1]) < 0.01, `放大中點照片對焦：對到 (${got.map(v => v.toFixed(3))})，手指下 (${want.map(v => v.toFixed(3))})`);
    const fx0 = got[0];
    await pinch(r[0] + r[2] / 2, r[1] + r[3] / 2, 60, 90);
    ok(await page.evaluate(() => curSettings().lens.fx) === fx0, '兩指捏不會被當成點一下對焦');
    await settle();   /* 手停了、高解析度算到一半也要能馬上回原大小 */
    await wait(450);
    const tz = Date.now(); await tap('#zoomTag');
    const back = await page.waitForFunction('Z.s===1', { timeout: 5000 }).then(() => true, () => false);
    const dt = Date.now() - tz;
    ok(back && dt < 1500, `鏡頭開著、放大後點左上角倍數 ${dt}ms 回原大小（高解析度分段算，不會卡住）`);
  } else ok(false, '鏡頭沒開起來（測不到對焦）');

  /* 8. 局部筆刷：一指塗一下接著第二指放大 → 那一筆取消，不會亂塗 */
  await page.evaluate(() => { curSettings().lens.f = 0; queueRender(); });
  await tap('#mobileTabbar button[data-tab="mask"]'); await settle();
  const made = await page.evaluate(() => { try { addMask('brush'); return true; } catch (e) { return e.message; } });
  if (made === true) {
    await settle();
    const r = (await rects()).cv;
    const n0 = await page.evaluate(() => curMask().strokes.length);
    await touch('touchStart', [[r[0] + r[2] / 2 - 40, r[1] + r[3] / 2]]); await wait(40);
    await touch('touchStart', [[r[0] + r[2] / 2 - 40, r[1] + r[3] / 2], [r[0] + r[2] / 2 + 40, r[1] + r[3] / 2]]); await wait(30);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [[r[0] + r[2] / 2 - 40 - i * 8, r[1] + r[3] / 2], [r[0] + r[2] / 2 + 40 + i * 8, r[1] + r[3] / 2]]); await wait(16); }
    await touch('touchEnd', []); await wait(300);
    const m = await page.evaluate(() => ({ n: curMask().strokes.length, s: Z.s }));
    ok(m.n === n0 && m.s > 1.5, `塗遮罩時用兩指 → 放大 ${m.s.toFixed(2)} 倍，沒有多出筆畫（${n0}→${m.n}）`);
    await settle();
    /* 放大後單指照樣是塗（不是拖曳） */
    const tx1 = await page.evaluate(() => Z.tx);
    await drag(r[0] + r[2] / 2, r[1] + r[3] / 2, 40, 10);
    const m2 = await page.evaluate(() => ({ n: curMask().strokes.length, tx: Z.tx, ov: [mkOv.width, mkOv.height] }));
    ok(m2.n === n0 + 1 && m2.tx === tx1, '放大後單指照樣是塗遮罩（照片不會跑）');
    ok(m2.ov[0] > r[2] * 3, `放大時遮罩疊圖解析度跟著提高（${m2.ov.join('×')}，照片寬 ${r[2]}）`);
    await page.screenshot({ path: path.join(SHOTS, 'zoom_mask.png') });
    await tap('#zoomTag'); await wait(300);
  } else ok(false, '新增筆刷遮罩失敗：' + made);

  /* 9. 換照片回原大小 */
  await pinch(cx, cy, 40, 100);
  await addPhoto('b.jpg');
  await page.waitForFunction('photos.length===2', { timeout: 60000 }); await settle();
  await page.evaluate(() => selectPhoto(currentIdx === 0 ? 1 : 0)); await settle();
  ok(await page.evaluate(() => Z.s === 1 && !document.body.classList.contains('zoomed')), '換照片回原大小');

  ok(!errs.length, '沒有錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fails ? `✘ 有 ${fails} 項沒過` : '全部通過');
  await br.close(); srv.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
