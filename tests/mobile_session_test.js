/* v8.8 上一步／下一步＋自動保存（重開接回上次的照片）
   - 真的用手指操作：點濾鏡、撥轉盤（手指按住不放時不記、放開才記一筆）、改裁切、加遮罩
   - 一路按上一步回到最開始、再一路下一步：每一步的設定和預覽都要跟當時一模一樣
   - 上一步後再改 → 下一步不能按；每張照片各自一串；套用全部後到別張可以退回
   - 重新整理頁面：兩張照片、每張的設定、目前那張、預覽都接回來；全部移除後重開＝空白
   node mobile_session_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const PORT = 8944;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(PORT);
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? '✔ ' : '✘ ') + m); if (!c) fails++; };
/* 預覽差多少（每 16 個像素取一個，RGB 平均差）；尺寸不同＝999 */
const dif = (a, b) => { const [da, sa] = a.split('|'), [db, sb] = b.split('|'); if (sa !== sb) return 999; const x = da.split(','), y = db.split(','); let t = 0; for (let i = 0; i < x.length; i++) t += Math.abs(x[i] - y[i]); return t / x.length; };

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage(); await page.setBypassServiceWorker(true);
  await page.setViewport({ width: 402, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/luts\.zip|404/.test(m.text())) errs.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(`http://localhost:${PORT}/filmlab/`, { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const tap = async sel => { await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(150); const b = await center(sel); await page.touchscreen.tap(b[0], b[1]); await wait(300); };
  const helpers = () => page.evaluate(() => {
    window.__T = {
      async settle() {
        for (let i = 0; i < 300; i++) { await new Promise(r => requestAnimationFrame(r)); if (!interacting && !renderQueued) break; }
        await new Promise(r => setTimeout(r, 60)); await new Promise(r => requestAnimationFrame(r));
      },
      snap() { return Array.from(ctx.getImageData(0, 0, cv.width, cv.height).data.filter((v, i) => i % 64 === 0)).join(',') + '|' + cv.width + 'x' + cv.height; },
    };
  });
  const settle = () => page.evaluate(() => __T.settle());
  /* 等這張的「記一筆」：停手 0.45 秒後才記 */
  const histN = () => page.evaluate(() => cur()._hist ? cur()._hist.s.length : 0);
  const waitHist = async n => { await page.waitForFunction(n => cur()._hist && cur()._hist.s.length === n, { timeout: 6000 }, n).catch(() => {}); return histN(); };
  const S = () => page.evaluate(() => JSON.stringify(cur().settings));
  const pix = async () => { await settle(); return page.evaluate(() => __T.snap()); };
  const btn = () => page.evaluate(() => ({ pill: getComputedStyle($('undoPill')).display !== 'none', u: !$('undoBtn').disabled, r: !$('redoBtn').disabled }));

  /* 兩張照片 */
  await page.evaluate(async () => {
    const dt = new DataTransfer();
    for (const [w, h, c] of [[3000, 2000, '#c98a6a'], [2000, 3000, '#6a8ac9']]) {
      const cnv = document.createElement('canvas'); cnv.width = w; cnv.height = h; const x = cnv.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#7fb2e0'); g.addColorStop(.5, '#f1dcc0'); g.addColorStop(.51, '#3d5a3a'); g.addColorStop(1, '#22311f');
      x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = c; x.beginPath(); x.ellipse(w * .4, h * .65, w * .12, h * .1, 0, 0, 7); x.fill();
      const b = await new Promise(r => cnv.toBlob(r, 'image/jpeg', .9)); dt.items.add(new File([b], `p${w}.jpg`, { type: 'image/jpeg' }));
    }
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction('photos.length===2 && cv.width>0', { timeout: 60000 });
  await page.waitForFunction('typeof currentLutCategory!=="undefined" && currentLutCategory!==null', { timeout: 120000 }).catch(() => {});
  await helpers(); await settle(); await wait(700);

  const st = [await S()], px = [await pix()];
  let b = await btn();
  ok(b.pill && !b.u && !b.r && await histN() === 1, `剛加照片：上一步／下一步都不能按（膠囊有顯示 ${b.pill}）`);
  await page.screenshot({ path: SHOTS + '/s0_剛加照片.png' });

  /* 1. 點濾鏡 */
  await tap('#mobileTabbar button[data-tab="film"]');
  await tap('#films .film[data-id="okinawa"]');
  ok(await waitHist(2) === 2, '點「沖繩夏日」→ 記一筆');
  st.push(await S()); px.push(await pix());

  /* 2. 撥轉盤：手指按住不放 1 秒時不記，放開才記 */
  await tap('#mobileTabbar button[data-tab="adjust"]');
  await tap('#mAdjust .dial-chip:nth-child(2)');
  const c = await page.evaluate(() => { const r = [...document.querySelectorAll('.dial-ruler')].find(e => e.offsetParent); const q = r.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; });
  await page.touchscreen.touchStart(c[0], c[1]);
  for (let i = 1; i <= 20; i++) { await page.touchscreen.touchMove(c[0] - 4 * i, c[1]); await wait(16); }
  await wait(1000);
  ok(await histN() === 2, '手指還按在轉盤上（停 1 秒）：還不記');
  await page.touchscreen.touchEnd();
  ok(await waitHist(3) === 3, '放開手指 → 記一筆');
  st.push(await S()); px.push(await pix());
  ok(st[2] !== st[1], '轉盤真的改到設定');

  /* 3. 裁切 1:1 */
  await tap('#mobileTabbar button[data-tab="crop"]');
  await page.select('#cropAspect', '1:1');
  ok(await waitHist(4) === 4, '裁切改 1:1 → 記一筆');
  st.push(await S()); px.push(await pix());

  /* 4. 局部：加一個漸層遮罩 → 完成 */
  await tap('#mobileTabbar button[data-tab="mask"]');
  await tap('.mk-add button[data-add="linear"]'); await wait(300);
  await tap('#mkDone'); await settle(); await wait(700);
  const n4 = await histN();
  ok(n4 >= 5, `加遮罩 → 記到第 ${n4} 筆`);
  st.push(await S()); px.push(await pix());
  b = await btn(); ok(b.u && !b.r, '改過以後：上一步可以按、下一步不能按');
  await page.screenshot({ path: SHOTS + '/s1_改了四次.png' });

  /* 一路上一步回到最開始 */
  for (let k = st.length - 2; k >= 0; k--) {
    await tap('#undoBtn'); await settle(); await wait(500);
    const s = await S(), p = await pix();
    const d = dif(p, px[k]); ok(s === st[k] && d < 0.5, `上一步 → 回到第 ${k} 步（設定一樣 ${s === st[k]}、預覽差 ${d.toFixed(2)}）`);
    if (k === 2) await page.screenshot({ path: SHOTS + '/s2_上一步到轉盤那步.png' });
  }
  b = await btn(); ok(!b.u && b.r, '回到最開始：上一步不能按、下一步可以按');
  ok(await page.evaluate(() => $('cropAspect').value) === 'orig' && await page.evaluate(() => curSettings().masks.length) === 0, '裁切選單回到「原始」、遮罩沒了');
  /* 一路下一步 */
  for (let k = 1; k < st.length; k++) {
    await tap('#redoBtn'); await settle(); await wait(500);
    const s = await S(), p = await pix();
    const d = dif(p, px[k]); ok(s === st[k] && d < 0.5, `下一步 → 第 ${k} 步（設定一樣 ${s === st[k]}、預覽差 ${d.toFixed(2)}）`);
  }
  b = await btn(); ok(b.u && !b.r, '到最後：下一步不能按');
  ok(await page.evaluate(() => $('cropAspect').value) === '1:1', '裁切選單跟著回到 1:1');

  /* 上一步兩次後再改 → 下一步不能按 */
  await tap('#undoBtn'); await tap('#undoBtn'); await settle(); await wait(500);
  await tap('#mobileTabbar button[data-tab="film"]');
  await tap('#films .film:nth-child(4)'); await settle(); await wait(900);
  b = await btn(); ok(b.u && !b.r, '上一步後又改了：下一步清掉（不能按）');
  const hAfter = await page.evaluate(() => [cur()._hist.i, cur()._hist.s.length]);
  ok(hAfter[0] === hAfter[1] - 1 && hAfter[1] === st.length - 1, `歷史：第 ${hAfter[0]} 步／共 ${hAfter[1]} 筆`);

  /* 每張各自一串 */
  const n1 = await histN();
  await page.evaluate(() => selectPhoto(1)); await settle(); await wait(600);
  b = await btn(); ok(!b.u && await histN() === 1, '換到第二張：它自己的歷史（上一步不能按）');
  await page.evaluate(() => selectPhoto(0)); await settle(); await wait(600);
  ok(await histN() === n1, '換回第一張：歷史還在');
  /* 套用全部 → 到第二張可以退回 */
  const s2before = await page.evaluate(() => JSON.stringify(photos[1].settings));
  await page.evaluate(() => $('applyAll').click()); await settle(); await wait(700);
  await page.evaluate(() => selectPhoto(1)); await settle(); await wait(600);
  b = await btn(); ok(b.u, '套用全部後到第二張：上一步可以按');
  await tap('#undoBtn'); await settle(); await wait(500);
  ok(await S() === s2before, '第二張按上一步 → 回到套用前');

  /* ── 自動保存：重新整理後接回 ── */
  await page.evaluate(() => selectPhoto(0)); await settle(); await wait(1500);
  const before = await page.evaluate(() => ({ n: photos.length, idx: currentIdx, st: photos.map(p => JSON.stringify(p.settings)), seed: photos.map(p => p.seed), names: photos.map(p => p.name) }));
  const pxBefore = await pix();
  const grainURL = await page.evaluate(() => getGrainTile().toDataURL());   /* 顆粒圖塊每次開 App 重新隨機：比對前換回同一塊 */
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('photos.length===2 && cv.width>0', { timeout: 60000 }).catch(() => {});
  await helpers(); await settle(); await wait(800);
  await page.screenshot({ path: SHOTS + '/s3_重開接回.png' });
  const after = await page.evaluate(() => ({ n: photos.length, idx: currentIdx, st: photos.map(p => JSON.stringify(p.settings)), seed: photos.map(p => p.seed), names: photos.map(p => p.name) }));
  ok(after.n === 2, `重開：接回 ${after.n} 張照片`);
  ok(after.idx === before.idx, '重開：停在同一張');
  ok(after.st.every((s, i) => s === before.st[i]), '重開：每張的設定都一樣（濾鏡、轉盤、裁切、遮罩）');
  ok(after.seed.every((s, i) => s === before.seed[i]) && after.names.every((s, i) => s === before.names[i]), '重開：顆粒/漏光位置（種子）跟檔名一樣');
  await page.evaluate(async u => { const im = new Image(); im.src = u; await im.decode(); const c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(im, 0, 0); grainTile = c; queueRender(); }, grainURL);
  const dr = dif(await pix(), pxBefore); ok(dr < 0.5, `重開：預覽一樣（差 ${dr.toFixed(2)}）`);
  ok(await page.evaluate(() => $('cropAspect').value) === JSON.parse(after.st[after.idx]).crop.aspect, '重開：面板也照設定（裁切選單）');

  /* 重開後再改，再重開 → 也有存到 */
  await tap('#mobileTabbar button[data-tab="film"]');
  await tap('#films .film[data-id="okinawa"]'); await settle(); await wait(1500);
  const sMod = await S();
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('photos.length===2 && cv.width>0', { timeout: 60000 }).catch(() => {});
  await helpers(); await settle();
  ok(await S() === sMod, '重開後改的也有存到');

  /* 全部移除 → 重開是空白 */
  await page.evaluate(() => { removePhoto(1); removePhoto(0); }); await wait(1500);
  await page.reload({ waitUntil: 'load' }); await wait(4000);
  ok(await page.evaluate(() => photos.length) === 0 && await page.evaluate(() => getComputedStyle(drop).display !== 'none'), '全部移除後重開：空白（不會再接回）');
  ok(await page.evaluate(() => getComputedStyle($('undoPill')).display === 'none'), '沒照片時不顯示上一步／下一步');
  ok(await page.evaluate(async () => { const db = await sessDB(); return new Promise(r => { const q = db.transaction('blobs').objectStore('blobs').count(); q.onsuccess = () => r(q.result); }); }) === 0, '手機裡存的原檔也清掉了');

  ok(!errs.length, '頁面沒有錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
  await br.close(); srv.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
