/* 手機版「鏡頭」分頁檢查（模擬 iPhone，真的用手指操作）
   node mobile_lens_test.js <repo> <截圖資料夾> [測試照片]
   沒給照片就用合成照片（有人臉輪廓的近景＋遠景）；有給就用真照片（人臉偵測、自動距離才有意義） */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS, IMG] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/img.jpg' && IMG) { r.writeHead(200, { 'Content-Type': 'image/jpeg' }); return fs.createReadStream(IMG).pipe(r); }
  if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
}).listen(8942);
let fails = 0;
const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 900000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
  await page.goto('http://localhost:8942/filmlab/', { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const tap = async sel => { await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(120); const b = await center(sel); await page.touchscreen.tap(b[0], b[1]); await wait(300); };
  const settle = async () => { await page.evaluate(async () => { for (let i = 0; i < 400; i++) { await new Promise(r => requestAnimationFrame(r)); if (!interacting && !renderQueued) break; } await new Promise(r => setTimeout(r, 60)); }); };
  /* 撥轉盤：刻度尺上用手指往左撥 dx（負＝數值變大） */
  const swipe = async (dx) => {
    const b = await page.$eval('[data-tab="lens"].tab-panel .dial-ruler', e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.touchStart(b[0], b[1]);
    for (let i = 1; i <= 16; i++) { await page.touchscreen.touchMove(b[0] + dx * i / 16, b[1]); await wait(16); }
    await wait(160); await page.touchscreen.touchEnd(); await wait(300);
  };

  /* 照片 */
  await page.evaluate(async (hasImg) => {
    let file;
    if (hasImg) { const b = await (await fetch('/img.jpg')).blob(); file = new File([b], 'real.jpg', { type: 'image/jpeg' }); }
    else {
      const w = 1500, h = 1000, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      for (let i = 0; i < 60; i++) { x.fillStyle = `hsl(${i * 37 % 360},60%,${30 + i % 5 * 10}%)`; x.fillRect((i * 97) % w, (i * 53) % (h * 0.6), 80, 60); }
      for (let i = 0; i < 25; i++) { x.fillStyle = '#fffbe0'; x.beginPath(); x.arc((i * 173) % w, 40 + (i * 61) % 300, 5, 0, 7); x.fill(); }
      x.fillStyle = '#c99a7c'; x.beginPath(); x.ellipse(w * 0.5, h * 0.45, 120, 160, 0, 0, 7); x.fill();
      x.fillStyle = '#222'; x.fillRect(w * 0.35, h * 0.62, w * 0.3, h * 0.38);
      file = await new Promise(r => c.toBlob(b => r(new File([b], 'syn.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.95));
    }
    const dt = new DataTransfer(); dt.items.add(file); fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  }, !!IMG);
  await page.waitForFunction('photos.length===1 && cv.width>0', { timeout: 60000 }); await settle();
  const snap = () => page.evaluate(() => Array.from(ctx.getImageData(0, 0, cv.width, cv.height).data.filter((_, i) => i % 4 !== 3)));
  const diff = (a, b) => { if (a.length !== b.length) return 999; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

  /* 1. 分頁按得到 */
  await tap('#mobileTabbar button[data-tab="lens"]'); await settle();
  ok(await page.evaluate(() => currentMobileTab === 'lens'), '點「鏡頭」分頁會打開');
  ok(await page.evaluate(() => { const bar = $('mobileTabbar'), bs = [...bar.querySelectorAll('button')], lb = bar.querySelector('[data-tab="lens"]').getBoundingClientRect();
    return bs.length === 8 && bs.every(b => b.getBoundingClientRect().width >= 64) && bar.scrollWidth > bar.clientWidth && lb.left >= 0 && lb.right <= innerWidth + 0.5; }), '8 個分頁按鈕夠大（≥64px）、分頁列可左右滑、點到的分頁在畫面內');
  const s0 = await snap();
  ok(await page.evaluate(() => !lensActive(cur().settings)), '一開始鏡頭是關的（不會自動改照片）');

  /* 2. 撥光圈到 f/1.4 → AI 算完 → 照片有變 */
  await swipe(-16); await settle();
  const f1 = await page.evaluate(() => cur().settings.lens.f);
  ok(f1 === 1.4, `撥一格光圈 → f/1.4（實際 ${f1}）`);
  /* v8.6 景深整理改在背景執行緒：AI 好了之後約 1～3 秒才套上散景 → 等散景算好再量 */
  await page.waitForFunction('cur().depth && cur()._lb && cur()._lb.bokeh && !cur()._lbJob', { timeout: 300000 }); await wait(400); await settle();
  const t0 = await page.evaluate(() => ({ ms: Math.round(cur().depthMs), faces: cur().faces.length, dist: lensDistNow(cur()), hint: $('lensHint').textContent, mod: document.querySelector('#mobileTabbar button[data-tab="lens"]').classList.contains('mod') }));
  console.log(`  AI：${t0.ms}ms，人臉 ${t0.faces} 張，自動距離 ${t0.dist.toFixed(2)}m，提示「${t0.hint}」`);
  ok(/對焦在/.test(t0.hint), '提示會說對焦在哪、距離多少');
  ok(t0.mod, '分頁上有「已調整」的小點');
  const s14 = await snap();
  const d14 = diff(s0, s14);
  ok(d14 > 1, `f/1.4 照片明顯變了（平均差 ${d14.toFixed(2)}）`);
  await page.screenshot({ path: path.join(SHOTS, 'lens_f14.png') });

  /* 3. 收光圈 f/2.8 → 比 f/1.4 更接近原圖 */
  await swipe(-58); await settle();
  const f28 = await page.evaluate(() => cur().settings.lens.f);
  const s28 = await snap(); const d28 = diff(s0, s28);
  ok(f28 > 1.4 && d28 < d14, `收光圈（f/${f28}）模糊變少：原圖差 ${d28.toFixed(2)} < ${d14.toFixed(2)}`);

  /* 4. 距離：調近 → 更糊 */
  await page.evaluate(() => { DIALS.find(d => d.el.closest('[data-tab="lens"]')).el.querySelectorAll('.dial-chip')[1].click(); }); await wait(450);
  await swipe(-12); await settle();
  let dist = await page.evaluate(() => cur().settings.lens.dist);
  ok(dist === 0.3, `距離撥一格 → 0.3m（實際 ${dist}）`);
  const sNear = await snap();
  ok(diff(s0, sNear) > d28, `距離 0.3m 比自動距離更糊（${diff(s0, sNear).toFixed(2)} > ${d28.toFixed(2)}）`);
  /* 連點兩下歸零 → 自動 */
  await page.evaluate(() => { const c = DIALS.find(d => d.el.closest('[data-tab="lens"]')).el.querySelectorAll('.dial-chip')[1]; c.click(); c.click(); }); await settle();
  dist = await page.evaluate(() => cur().settings.lens.dist);
  ok(dist === null, '距離連點兩下 → 回到「自動」');

  /* 5. 點照片對焦 → 對焦點改變、出現對焦框 */
  await page.evaluate(() => { DIALS.find(d => d.el.closest('[data-tab="lens"]')).el.querySelectorAll('.dial-chip')[0].click(); }); await wait(450);
  await swipe(200); await settle(); await swipe(-16); await settle();   /* 回到 f/1.4 */
  ok(await page.evaluate(() => cur().settings.lens.f === 1.4), '光圈撥回 f/1.4');
  const before = await snap();
  const box = await page.$eval('#cv', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  await page.touchscreen.tap(box[0] + box[2] * 0.15, box[1] + box[3] * 0.12); await wait(200); await settle();
  const L = await page.evaluate(() => ({ ...cur().settings.lens, mark: getComputedStyle($('lensMark')).display, orig: $('origBadge').style.display }));
  ok(L.fx > 0.1 && L.fx < 0.2 && L.fy > 0.07 && L.fy < 0.17, `點照片設定對焦點（${L.fx}, ${L.fy}）`);
  ok(L.mark === 'block', '點完出現綠色對焦框');
  ok(L.orig !== 'block', '在鏡頭分頁點照片不會跳出「原圖」');
  const after = await snap();
  ok(diff(before, after) > 0.5, `換對焦點畫面跟著變（差 ${diff(before, after).toFixed(2)}）`);
  await page.screenshot({ path: path.join(SHOTS, 'lens_tapfocus.png') });
  await tap('#lensAF'); await settle();
  ok(await page.evaluate(() => cur().settings.lens.fx === null), '「自動對焦」按鈕回到自動');

  /* 6. 預覽＝下載 */
  const cmp = await page.evaluate(async () => {
    await lensPrepare([cur()]);
    const full = renderFullCanvas(cur(), 1);
    const W = cv.width, H = cv.height, sm = document.createElement('canvas'); sm.width = W; sm.height = H;
    const sx = sm.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(full, 0, 0, W, H);
    const a = sx.getImageData(0, 0, W, H).data, b = ctx.getImageData(0, 0, W, H).data;
    let s = 0, n = 0; for (let i = 0; i < a.length; i += 4) { s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; }
    return { mean: s / n, full: [full.width, full.height] };
  });
  ok(cmp.mean < 4, `下載輸出跟預覽一致（縮小後平均差 ${cmp.mean.toFixed(2)}，輸出 ${cmp.full.join('x')}）`);
  ok(await page.evaluate(() => !isNoOp(cur().settings)), '開鏡頭時下載不會直接給原檔');

  /* 6b. 鏡頭換 56mm 人像鏡 → 背景更糊；光圈多一格 f/1.2；換回 35mm 時 f/1.2 → f/1.4 */
  const chip = i => page.evaluate(i => { DIALS.find(d => d.el.closest('[data-tab="lens"]')).el.querySelectorAll('.dial-chip')[i].click(); }, i);
  const cocQ = () => page.evaluate(() => { const a = Float32Array.from(cur()._lb.bokeh.coc, Math.abs).sort(); return a[Math.floor(a.length * 0.75)]; });
  const sB35 = await snap(), q35 = await cocQ();
  await chip(2); await wait(450); await swipe(-16); await settle();
  let LL = await page.evaluate(() => ({ ...cur().settings.lens }));
  ok(LL.fl === 56 && LL.f === 1.4, `「鏡頭」撥一格 → 56mm（光圈維持 f/${LL.f}）`);
  const sB56 = await snap(), q56 = await cocQ();
  ok(q56 > q35 * 1.3 && diff(sB35, sB56) > 0.05, `56mm 背景比 35mm 更糊（模糊半徑 ${q56.toFixed(1)} > ${q35.toFixed(1)}px，畫面差 ${diff(sB35, sB56).toFixed(2)}）`);
  await page.screenshot({ path: path.join(SHOTS, 'lens_56.png') });
  await chip(0); await wait(450); await swipe(16); await settle();
  LL = await page.evaluate(() => ({ ...cur().settings.lens, txt: document.querySelector('[data-tab="lens"].tab-panel .dial-label b').textContent }));
  ok(LL.f === 1.2 && LL.txt === 'f/1.2', `56mm 光圈往大撥 → f/1.2（顯示 ${LL.txt}）`);
  await chip(2); await wait(450); await swipe(16); await settle();
  LL = await page.evaluate(() => ({ ...cur().settings.lens }));
  ok(LL.fl === 35 && LL.f === 1.4, `換回 35mm → f/1.2 自動變 f/1.4（實際 ${LL.fl}mm f/${LL.f}）`);

  /* 7. 關掉 → 跟原圖一模一樣 */
  await page.evaluate(() => { const c = DIALS.find(d => d.el.closest('[data-tab="lens"]')).el.querySelectorAll('.dial-chip')[0]; c.click(); c.click(); }); await settle();
  ok(await page.evaluate(() => cur().settings.lens.f === 0), '光圈連點兩下 → 關');
  ok(diff(s0, await snap()) === 0, '關掉之後照片跟沒開過完全一樣');

  /* 8. 離開鏡頭分頁：按住照片照樣看原圖 */
  await tap('#mobileTabbar button[data-tab="film"]'); await settle();
  ok(await page.evaluate(() => getComputedStyle($('lensMark')).display === 'none'), '離開鏡頭分頁對焦框會收起來');

  ok(errs.length === 0, '頁面沒有錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fails ? `✘ ${fails} 項失敗` : '全部通過');
  await br.close(); srv.close(); process.exit(fails ? 1 : 0);
})();
