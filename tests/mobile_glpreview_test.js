/* v8.8 手機版預覽整段在顯示晶片算（engine.js glPreview）
   - 同一張、同設定：新做法（整段 WebGL）跟原本的做法（一般畫布）逐像素比，要看不出差別
     （柔焦／光暈的縮放做法不完全一樣，所以給一點容許：平均差 ≤3、99% 的像素差 ≤24）
   - 真的用手指撥轉盤：拖的時候走新做法、不降解析度，放手後預覽跟直接算的一樣
   - 顯示晶片被收回（手機切到背景常見）：改走原本的路、不出錯；還原後自己回到新做法
   - 右上角 GPU 開關關掉＝走原本的 CPU 路
   node mobile_glpreview_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const PORT = 8945;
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

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage(); await page.setBypassServiceWorker(true);
  await page.setViewport({ width: 402, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/luts\.zip|404/.test(m.text())) errs.push(m.text()); if (/整段 GPU 預覽停用/.test(m.text())) errs.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/filmlab/`, { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const tap = async sel => { await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(150); const b = await center(sel); await page.touchscreen.tap(b[0], b[1]); await wait(250); };

  /* 一張有細節的假照片（漸層＋色塊＋細線＋雜點；固定種子） */
  await page.evaluate(async () => {
    const w = 4000, h = 3000, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#9cc6ee'); g.addColorStop(.45, '#fbe8cf'); g.addColorStop(.46, '#4b6b43'); g.addColorStop(1, '#1d2a1a');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) { x.fillStyle = `hsl(${R() * 360},${30 + R() * 60}%,${15 + R() * 75}%)`; x.beginPath(); x.ellipse(R() * w, R() * h, 20 + R() * 260, 20 + R() * 200, R() * 3, 0, 7); x.fill(); }
    x.strokeStyle = '#fff'; for (let i = 0; i < 60; i++) { x.lineWidth = 1 + R() * 6; x.beginPath(); x.moveTo(R() * w, R() * h); x.lineTo(R() * w, R() * h); x.stroke(); }
    x.fillStyle = '#111'; x.font = 'bold 220px serif'; x.fillText('FILM LAB 2026', w * .12, h * .3);
    const id = x.getImageData(0, 0, w, h), d = id.data; for (let i = 0; i < d.length; i += 4) { const n = (R() - .5) * 18; d[i] += n; d[i + 1] += n; d[i + 2] += n; } x.putImageData(id, 0, 0);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .92));
    const dt = new DataTransfer(); dt.items.add(new File([b], 'test.jpg', { type: 'image/jpeg' })); fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction('photos.length===1 && cv.width>0 && !renderQueued', { timeout: 60000 }); await wait(800);
  ok(await page.evaluate(() => GLP.on && GPU.ok), '手機版有開整段 GPU 預覽（顯示晶片可用）');

  /* 1 新舊逐像素比 */
  const cases = [
    ['原圖', { film: 'none' }], ['柔焦 100', { film: 'none', o: { soft: 100 } }], ['光暈 100', { film: 'none', o: { bloom: 100 } }],
    ['漏光 100', { film: 'none', o: { leak: 100 } }], ['灰塵 100', { film: 'none', o: { dust: 100 } }], ['顆粒 100', { film: 'none', o: { grain: 100 } }],
    ['暗角 100', { film: 'none', o: { vig: 100 } }], ['沖繩夏日', { film: 'okinawa' }], ['過期負片', { film: 'expired' }], ['ACROS', { film: 'acros' }],
    ['清晰度＋去霧＋紋理', { film: 'none', g: { clar: 60, dehaze: 40, tex: 70 } }], ['陰影亮部', { film: 'cc', g: { sh: 60, hi: -50 } }],
    ['局部遮罩兩個（含清晰度、反轉）', { film: 'okinawa', g: { clar: 30 }, m: [
      { type: 'radial', cx: .5, cy: .4, rx: .3, ry: .3, feather: 50, invert: true, adj: { clar: 80, sh: 40, exp: 20 } },
      { type: 'linear', x0: .5, y0: 1, x1: .5, y1: .5, adj: { hi: -50, tint: 30, temp: -40, sat: 30, contrast: 30 } }] }],
    ['日期戳章＋邊框', { film: 'okinawa', date: true, frame: true }],
  ];
  for (const [name, c] of cases) {
    const r = await page.evaluate(c => {
      const p = cur(); p.settings = makeSettings(c.film); Object.assign(p.settings.opts, c.o || {}); Object.assign(p.settings.grade, c.g || {});
      p.settings.masks = (c.m || []).map((m, i) => Object.assign({ id: 't' + i, on: true, invert: false }, m, { adj: Object.assign(defaultMaskAdj(), m.adj) }));
      if (c.date) { p.settings.deco.dateOn = true; }
      const grab = cnv => { const t = document.createElement('canvas'); t.width = cnv.width; t.height = cnv.height; const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(cnv, 0, 0); return x.getImageData(0, 0, t.width, t.height).data; };
      let used = 0; const g0 = glPreview; window.glPreview = function () { const o = g0.apply(this, arguments); if (o) used++; return o; };
      const A = pipeline(previewOriginal, p.settings, p.seed, !!c.frame, previewOriginalCanvas, { photo: p, frameNo: 1 });
      const B = pipeline(previewOriginal, p.settings, p.seed, !!c.frame, previewOriginalCanvas, { photo: p, frameNo: 1, gl: true });
      window.glPreview = g0;
      if (A.width !== B.width || A.height !== B.height) return { size: A.width + 'x' + A.height + ' vs ' + B.width + 'x' + B.height };
      const a = grab(A), b = grab(B); let s = 0; const H = new Uint32Array(256);
      for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); s += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3; H[d]++; }
      const n = a.length / 4; let acc = 0, p99 = 0; for (let k = 0; k < 256; k++) { acc += H[k]; if (acc >= n * .99) { p99 = k; break; } }
      return { used, mean: +(s / n).toFixed(2), p99 };
    }, c);
    if (r.size) { ok(false, `${name}：尺寸不同 ${r.size}`); continue; }
    ok(r.used === 1 && r.mean <= 3 && r.p99 <= 24, `${name}：新做法有用上（${r.used}），跟原本平均差 ${r.mean}、99% 像素差 ≤${r.p99}`);
  }

  /* 2 真的撥轉盤：拖的時候走新做法、不降解析度 */
  await page.evaluate(() => { const p = cur(); p.settings = makeSettings('okinawa'); selectPhoto(currentIdx); });
  await page.waitForFunction('!renderQueued', { timeout: 10000 }); await wait(500);
  await page.evaluate(() => { window.__gl = { n: 0, ok: 0, low: 0 }; const g0 = glPreview; window.glPreview = function () { const o = g0.apply(this, arguments); __gl.n++; if (o) __gl.ok++; return o; };
    const p0 = pipeline; window.pipeline = function (a, b, c, d, e, m) { if (m && m.finishAt) __gl.low++; return p0.apply(this, arguments); }; });
  await tap('#mobileTabbar button[data-tab="adjust"]'); await wait(1000);
  const gi = await page.evaluate(() => [...document.querySelectorAll('#mAdjust .dial-chip')].findIndex(b => b.querySelector('small').textContent.includes('顆粒')));
  await tap(`#mAdjust .dial-chip:nth-child(${gi + 1})`); await wait(1000);
  const g0 = await page.evaluate(() => cur().settings.opts.grain);
  await page.waitForFunction('!renderQueued', { timeout: 10000 }); await page.evaluate(() => { __gl.n = __gl.ok = __gl.low = 0; });
  const fullW = await page.evaluate(() => previewOriginalCanvas.width);
  const c = await page.evaluate(() => { const r = [...document.querySelectorAll('.dial-ruler')].find(e => e.offsetParent); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await page.touchscreen.touchStart(c[0], c[1]);
  const widths = [];
  for (let i = 1; i <= 24; i++) { await page.touchscreen.touchMove(c[0] - 4 * i, c[1]); await wait(20); if (i % 6 === 0) widths.push(await page.evaluate(() => [interacting, cv.width])); }
  await wait(150);
  await page.touchscreen.touchEnd(); await page.waitForFunction('!interacting && !renderQueued', { timeout: 10000 }); await wait(300);
  const st = await page.evaluate(() => __gl);
  ok(st.ok >= 5 && st.ok === st.n && st.low === 0, `拖轉盤時每一格都走新做法（${st.ok}/${st.n} 格，降解析度 ${st.low} 次）`);
  ok(widths.every(w => w[1] >= fullW), `拖的時候一直是完整解析度（${widths.map(w => w[1]).join('、')}，完整 ${fullW}）`);
  const g1 = await page.evaluate(() => cur().settings.opts.grain);
  ok(g1 > g0 + 5, `轉盤真的有改到數值（顆粒 ${g0} → ${g1}）`);
  /* 放手後畫面＝直接算一次 */
  const same = await page.evaluate(() => {
    const p = cur(), g = pipeline(previewOriginal, p.settings, p.seed, zFrameOn(), previewOriginalCanvas, { photo: p, frameNo: currentIdx + 1, gl: true });
    const t = document.createElement('canvas'); t.width = g.width; t.height = g.height; const x = t.getContext('2d'); x.drawImage(g, 0, 0);
    if (t.width !== cv.width || t.height !== cv.height) return 999;
    const a = x.getImageData(0, 0, t.width, t.height).data, b = ctx.getImageData(0, 0, cv.width, cv.height).data; let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 64) { s += Math.abs(a[i] - b[i]); n++; } return +(s / n).toFixed(2);
  });
  ok(same <= 0.5, `放手後的預覽跟直接算的一樣（差 ${same}）`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'glpreview_drag.png') });

  /* 3 顯示晶片被收回 → 走原本的路；還原 → 回到新做法 */
  const lost = await page.evaluate(async () => {
    const ext = GPU.gl.getExtension('WEBGL_lose_context'); if (!ext) return { skip: 1 };
    const before = GLP.gl; __gl.n = __gl.ok = 0;
    ext.loseContext(); await new Promise(r => setTimeout(r, 300));
    cur().settings.opts.exp = 30; queueRender(); for (let i = 0; i < 60 && renderQueued; i++) await new Promise(r => requestAnimationFrame(r));
    const dur = { gpuOk: GPU.ok, glOk: __gl.ok, w: cv.width, px: ctx.getImageData(cv.width >> 1, cv.height >> 1, 1, 1).data[0] };
    ext.restoreContext();
    for (let i = 0; i < 100 && !(GPU.ok && GPU.gl && !GPU.gl.isContextLost()); i++) await new Promise(r => setTimeout(r, 50));
    __gl.n = __gl.ok = 0; cur().settings.opts.exp = 10; queueRender(); for (let i = 0; i < 60 && renderQueued; i++) await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => setTimeout(r, 200));
    return { dur, after: { gpuOk: GPU.ok, glOk: __gl.ok, glpOk: GLP.ok, newGL: GLP.gl !== before && GLP.gl === GPU.gl } };
  });
  if (lost.skip) console.log('（這個瀏覽器沒有 WEBGL_lose_context，略過收回測試）');
  else {
    ok(!lost.dur.gpuOk && lost.dur.glOk === 0 && lost.dur.w > 0 && lost.dur.px > 0, `收回時改走原本的路，畫面照常（${JSON.stringify(lost.dur)}）`);
    ok(lost.after.gpuOk && lost.after.glOk >= 1 && lost.after.glpOk && lost.after.newGL, `還原後回到新做法（${JSON.stringify(lost.after)}）`);
  }

  /* 4 GPU 開關關掉＝走原本的路 */
  const off = await page.evaluate(async () => {
    if (!$('gpuBadge')) return { skip: 1 };
    $('gpuBadge').click(); __gl.n = __gl.ok = 0; cur().settings.opts.exp = -10; queueRender();
    for (let i = 0; i < 60 && renderQueued; i++) await new Promise(r => requestAnimationFrame(r));
    const r = { gpu: GPU.ok, glOk: __gl.ok, w: cv.width }; $('gpuBadge').click(); try { localStorage.removeItem('flNoGPU'); } catch (e) {} return r;
  });
  if (off.skip) console.log('（沒有 GPU 開關，略過）');
  else ok(!off.gpu && off.glOk === 0 && off.w > 0, `GPU 開關關掉就走原本的路（${JSON.stringify(off)}）`);

  ok(errs.length === 0, '沒有錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  await br.close(); srv.close();
  console.log(fails ? `\n${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
