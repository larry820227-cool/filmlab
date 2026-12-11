/* v8.8 AI 富士調色（手機版濾鏡列的「日系富士」「富士直出」）
   - 引擎：色彩效果／藍色色彩效果只動很飽和的顏色（灰、膚色不動）；富士直出重算（opts.rr）選 PROVIA 時灰階不變
   - AI 看照片：太暗會補曝光、爆白會救亮部、偏藍會往暖修（只修一部分）
   - 手指點卡片：設定、卡片亮法、上方名稱、提示字、上一步／下一步、點一般濾鏡會離開 AI、調色分頁的兩個新轉盤
   - 預覽＝下載、設定碼帶得過去、關掉重開（自動保存）還在
   node mobile_fujiai_test.js <repo> <截圖資料夾> [有人臉的真照片.jpg]（給真照片才測得到「以臉上膚色定曝光」） */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS, IMG] = process.argv.slice(2);
const PORT = 8946;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/img.jpg' && IMG) { r.writeHead(200, { 'Content-Type': 'image/jpeg' }); return fs.createReadStream(IMG).pipe(r); }
  if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(PORT);
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? '✔ ' : '✘ ') + m); if (!c) fails++; };

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
    protocolTimeout: 600000, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage(); await page.setBypassServiceWorker(true);
  await page.setViewport({ width: 402, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/filmlab/`, { waitUntil: 'load' }); await page.bringToFront();
  await page.waitForFunction('fujiLutId("CLASSIC_CHROME") && fujiLutId("PROVIA")', { timeout: 120000, polling: 300 });
  const tap = async sel => {
    await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(700);
    const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + Math.min(r.height / 2, 28)]; });
    await page.touchscreen.tap(b[0], b[1]); await wait(250);
  };

  /* ── 1 引擎 ── */
  const eng = await page.evaluate(() => {
    const px = (rgb) => { const id = new ImageData(rgb.length, 1); rgb.forEach((c, i) => { id.data.set([...c, 255], i * 4); }); return id; };
    const diff = (a, b) => { let m = 0; for (let i = 0; i < a.data.length; i += 4) for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(a.data[i + k] - b.data[i + k])); return m; };
    const lum = id => [...Array(id.width)].map((_, i) => rgb2oklab(id.data[i * 4] / 255, id.data[i * 4 + 1] / 255, id.data[i * 4 + 2] / 255)[0]);
    const g0 = defaultGrade(), g1 = defaultGrade(); g1.cce = 100; g1.fxb = 100;
    const grays = [[30, 30, 30], [128, 128, 128], [220, 220, 220]], skin = [[224, 172, 140], [198, 140, 110]];
    const vivid = [[200, 30, 30], [40, 160, 40], [230, 200, 20]], sky = [[60, 120, 220], [90, 150, 230]];
    const run = (rgb, g) => { const a = px(rgb), b = px(rgb); gradePixelPass(b, g, null); return [a, b]; };
    const [ga, gb] = run(grays, g1), [sa, sb] = run(skin, g1), [va, vb] = run(vivid, (() => { const g = defaultGrade(); g.cce = 100; return g; })());
    const [ka, kb] = run(sky, (() => { const g = defaultGrade(); g.fxb = 100; return g; })()), [ra, rb] = run(vivid.slice(0, 1), (() => { const g = defaultGrade(); g.fxb = 100; return g; })());
    const dv = lum(va).map((l, i) => l - lum(vb)[i]), dk = lum(ka).map((l, i) => l - lum(kb)[i]);
    /* 富士直出重算：灰階進 PROVIA → 幾乎原樣出來；沒重算（舊做法）會被疊兩次曲線 */
    const ramp = px([...Array(32)].map((_, i) => { const v = Math.round(i / 31 * 255); return [v, v, v]; }));
    const prov = findFilm(fujiLutId('PROVIA')), o = makeSettings(prov.id).opts;
    const a1 = new ImageData(new Uint8ClampedArray(ramp.data), 32, 1); lutPixelPass(a1, Object.assign({}, o, { rr: 1 }), prov);
    const a0 = new ImageData(new Uint8ClampedArray(ramp.data), 32, 1); lutPixelPass(a0, o, prov);
    const mid = id => id.data[16 * 4];
    /* AI 看照片 */
    const solid = (w, h, f) => { const id = new ImageData(w, h); for (let i = 0; i < w * h; i++) id.data.set([...f(i % w, (i / w) | 0), 255], i * 4); return id; };
    const dark = fujiAnalyze(solid(300, 200, (x) => [25 + x / 30, 22 + x / 30, 20 + x / 30]), []);
    const bright = fujiAnalyze(solid(300, 200, (x) => x < 60 ? [255, 255, 255] : [150, 140, 130]), []);
    const blue = fujiAnalyze(solid(300, 200, (x) => [110 + x / 10, 128 + x / 10, 160 + x / 10]), []);
    const normal = fujiAnalyze(solid(300, 200, (x, y) => [((x * 7 + y * 3) % 160) + 50, ((x * 3 + y * 5) % 150) + 55, ((x * 5 + y * 7) % 140) + 50]), []);
    return {
      neutral0: gradeGlobalNeutral(g0), neutral1: gradeGlobalNeutral(g1), grayMax: diff(ga, gb), skinMax: diff(sa, sb),
      vividDarker: dv.map(v => +v.toFixed(3)), skyDarker: dk.map(v => +v.toFixed(3)), fxbOnRed: diff(ra, rb),
      provRR: diff(ramp, a1), provOld: diff(ramp, a0), mid: [mid(ramp), mid(a1), mid(a0)],
      dark, bright, blue, normal,
      code: (() => { const st = makeSettings('none'); fujiApply(st, 'sooc', normal); const c = settingsToCode(st); const s2 = makeSettings('none'); applyCodeToSettings(s2, c);
        return { rr: s2.opts.rr, cce: s2.grade.cce, fxb: s2.grade.fxb, film: s2.filmId === st.filmId }; })(),
    };
  });
  ok(eng.neutral0 && !eng.neutral1, '色彩效果／藍色效果 0＝沒作用、開了才算進調色');
  ok(eng.grayMax <= 1 && eng.skinMax <= 3, `色彩效果＋藍色效果開到 100：灰色最多差 ${eng.grayMax}、膚色最多差 ${eng.skinMax}（不該動）`);
  ok(eng.vividDarker.every(v => v > 0.015), `色彩效果：很飽和的紅綠黃變深（亮度少 ${eng.vividDarker.join(' / ')}）`);
  ok(eng.skyDarker.every(v => v > 0.01) && eng.fxbOnRed <= 2, `藍色效果：藍天變深（${eng.skyDarker.join(' / ')}）、紅色不動（差 ${eng.fxbOnRed}）`);
  ok(eng.provRR <= 4, `富士直出重算：灰階進 PROVIA 幾乎原樣（最多差 ${eng.provRR}；中灰 ${eng.mid[0]}→${eng.mid[1]}，舊做法 ${eng.mid[2]}、最多差 ${eng.provOld}）`);
  ok(eng.dark.ev > 0.3, `太暗的照片會補曝光（+${eng.dark.ev} 級）`);
  ok(eng.bright.hi < 0, `大片爆白會救亮部（亮部 ${eng.bright.hi}）`);
  ok(eng.blue.qT > 1.03, `偏藍的照片白平衡往暖修（紅藍比例 ×${eng.blue.qT.toFixed(3)}）`);
  ok(eng.normal.ev === 0 && eng.normal.hi === 0, '正常的照片曝光、亮部不動');
  ok(eng.code.rr === 1 && eng.code.cce === 100 && eng.code.fxb === 100 && eng.code.film, '設定碼：富士直出的重算、色彩效果帶得過去');

  /* ── 2 照片 ── */
  await page.evaluate(async (real) => {
    let b;
    if (real) b = await (await fetch('/img.jpg')).blob();
    else {
      const w = 2400, h = 1600, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#7fa8dc'); g.addColorStop(.5, '#e6dccb'); g.addColorStop(.52, '#5f7f4a'); g.addColorStop(1, '#2b3322');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      [['#c8352b', .2], ['#e7b22a', .4], ['#3f8f4a', .6], ['#2f63b8', .8]].forEach(([col, k]) => { x.fillStyle = col; x.fillRect(w * k - 160, h * .55, 320, 420); });
      x.fillStyle = '#e0ad8c'; x.beginPath(); x.ellipse(w * .5, h * .3, 150, 190, 0, 0, 7); x.fill();
      b = await new Promise(r => c.toBlob(r, 'image/jpeg', .92));
    }
    const dt = new DataTransfer(); dt.items.add(new File([b], 'ai.jpg', { type: 'image/jpeg' })); fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  }, !!IMG);
  await page.waitForFunction('photos.length===1 && cv.width>0 && previewOriginal && !renderQueued', { timeout: 60000, polling: 200 }); await wait(800);
  const snap = () => page.evaluate(() => { const p = cur(); return { ai: p.settings.ai || null, film: p.settings.filmId, rr: p.settings.opts.rr || 0, cce: p.settings.grade.cce, fxb: p.settings.grade.fxb,
    hsl: !gradeGlobalNeutral(p.settings.grade), top: $('activeTagName').textContent, active: [...document.querySelectorAll('.film.active')].map(b => b.dataset.ai || b.dataset.id),
    toast: $('flToast').classList.contains('on') ? $('flToast').textContent : '', undo: !$('undoBtn').disabled }; });
  const pix = () => page.evaluate(() => { const d = ctx.getImageData(0, 0, cv.width, cv.height).data; return Array.from(d.filter((_, i) => i % 4000 === 0)); });
  const meanDiff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  const p0 = await pix();

  await page.evaluate(() => document.querySelector('#mobileTabbar button[data-tab="film"]').click()); await wait(400);
  ok(await page.evaluate(() => { const c = [...document.querySelectorAll('#films > *')]; return c[1].dataset.ai === 'jp' && c[2].dataset.ai === 'sooc' && c[0].dataset.id === 'none'; }), '濾鏡列：原圖後面是「日系富士」「富士直出」兩張 AI 卡');
  await tap('.film[data-ai="jp"]');
  ok(await page.evaluate(() => !!document.querySelector('.film[data-ai="jp"].busy') || cur().settings.ai === 'jp'), '點下去卡片顯示分析中');
  await page.waitForFunction('cur().settings.ai==="jp" && !_aiBusy && !renderQueued', { timeout: 60000, polling: 200 }); await wait(500);
  let s = await snap();
  ok(s.film === 'none' && !s.rr && s.hsl, '日系富士：用原圖底＋調色（混色、分級）');
  ok(s.top === '日系富士' && s.active.join() === 'jp', `上方名稱「${s.top}」、只有日系富士那張亮（${s.active.join()}）`);
  ok(/^AI/.test(s.toast), `提示字：「${s.toast}」`);
  const pJ = await pix(); ok(meanDiff(p0, pJ) > 3, `預覽有變（平均差 ${meanDiff(p0, pJ).toFixed(1)}）`);
  if (IMG) ok(await page.evaluate(() => cur()._aiLog.base === '皮膚'), `真照片：用臉上膚色定曝光（${JSON.stringify(await page.evaluate(() => cur()._aiLog))}）`);
  await page.screenshot({ path: path.join(SHOTS, 'ai_jp.png') });

  await tap('.film[data-ai="sooc"]');
  await page.waitForFunction('cur().settings.ai==="sooc" && !_aiBusy && !renderQueued', { timeout: 60000, polling: 200 }); await wait(500);
  s = await snap();
  ok(/CLASSIC_CHROME/.test(s.film) && s.rr === 1 && s.cce === 100 && s.fxb === 100, '富士直出：CLASSIC CHROME＋重算＋色彩效果強＋藍色效果強');
  ok(s.top === '富士直出' && s.active.join() === 'sooc', `上方名稱「${s.top}」、只有富士直出那張亮`);
  await page.screenshot({ path: path.join(SHOTS, 'ai_sooc.png') });
  /* 上一步／下一步 */
  await page.evaluate(() => { histCheck(cur()); });
  await tap('#undoBtn'); await wait(600);
  s = await snap(); ok(s.ai === 'jp' && s.film === 'none', '上一步：回到日系富士');
  await tap('#redoBtn'); await wait(600);
  s = await snap(); ok(s.ai === 'sooc' && s.rr === 1, '下一步：回到富士直出');

  /* 預覽（整段 GPU）＝下載（CPU）：顆粒是亂數，先關掉比 */
  const pv = await page.evaluate(async () => {
    const p = cur(); p.settings.opts.grain = 0; render(); await new Promise(r => setTimeout(r, 700));
    const full = await renderFullSafe(p, 1), t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
    const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(full, 0, 0, t.width, t.height);
    const A = x.getImageData(0, 0, t.width, t.height).data, B = ctx.getImageData(0, 0, cv.width, cv.height).data; let s = 0;
    for (let k = 0; k < A.length; k += 4) s += (Math.abs(A[k] - B[k]) + Math.abs(A[k + 1] - B[k + 1]) + Math.abs(A[k + 2] - B[k + 2])) / 3;
    p.settings.opts.grain = 22; render(); return +(s / (A.length / 4)).toFixed(2);
  });
  ok(pv <= 2, `富士直出：預覽跟下載平均差 ${pv}`);
  await wait(800);

  /* 調色→光線的兩個轉盤 */
  await page.evaluate(() => document.querySelector('#mobileTabbar button[data-tab="grade"]').click()); await wait(800);
  const dial = await page.evaluate(() => {
    const names = [...document.querySelectorAll('.tab-panel[data-tab="grade"] .gr-sub[data-sub="light"] *')].filter(e => e.children.length === 0).map(e => e.textContent.trim());
    return { cce: names.includes('色彩效果'), fxb: names.includes('藍色效果') };
  });
  ok(dial.cce && dial.fxb, '調色→光線有「色彩效果」「藍色效果」轉盤');
  const before = await pix();
  await page.evaluate(() => { const r = [...document.querySelectorAll('.tab-panel[data-tab="grade"] .g-row')].find(r => r.querySelector('.g-name').textContent === '色彩效果'); const el = r.querySelector('input'); el.value = 0; el.dispatchEvent(new Event('input')); });
  await page.waitForFunction('!renderQueued', { timeout: 20000, polling: 100 }); await wait(500);
  const after = await pix();
  ok(await page.evaluate(() => cur().settings.grade.cce === 0) && meanDiff(before, after) > 0.05, `色彩效果轉到 0：設定變 0、預覽有變（平均差 ${meanDiff(before, after).toFixed(2)}）`);
  await page.evaluate(() => { const r = [...document.querySelectorAll('.tab-panel[data-tab="grade"] .g-row')].find(r => r.querySelector('.g-name').textContent === '色彩效果'); const el = r.querySelector('input'); el.value = 100; el.dispatchEvent(new Event('input')); });
  await wait(800);

  /* 關掉重開：自動保存接回 AI 設定 */
  await page.evaluate(() => { histCheck(cur()); sessSave(true); }); await wait(2500);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('photos.length===1 && cv.width>0 && fujiLutId("CLASSIC_CHROME")', { timeout: 120000, polling: 300 }); await wait(1500);
  s = await snap();
  ok(s.ai === 'sooc' && s.rr === 1 && s.cce === 100 && s.top === '富士直出', `關掉重開：還是富士直出（${s.top}、重算 ${s.rr}、色彩效果 ${s.cce}）`);

  /* 點一般濾鏡＝離開 AI */
  await page.evaluate(() => document.querySelector('#mobileTabbar button[data-tab="film"]').click()); await wait(400);
  await tap('.film[data-id="okinawa"]'); await wait(800);
  s = await snap();
  ok(!s.ai && s.film === 'okinawa' && !s.rr && !s.hsl && !s.cce, '點沖繩夏日：離開 AI（重算、色彩效果、AI 的調色都清掉）');
  ok(s.active.join() === 'okinawa', `只有沖繩夏日那張亮（${s.active.join()}）`);

  ok(!errs.length, '沒有錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fails ? `✘ ${fails} 項沒過` : '全部通過');
  await br.close(); srv.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
