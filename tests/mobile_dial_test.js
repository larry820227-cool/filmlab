/* v6.7 手機版轉盤＋常駐工具區測試（模擬 iPhone 觸控）
   node mobile_dial_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8937);
let fails = 0; const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 240000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/luts\.zip|404/.test(m.text())) errs.push(m.text()); });
  await page.goto('http://localhost:8937/filmlab/', { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const tap = async sel => { await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(150); const b = await center(sel); await page.touchscreen.tap(b[0], b[1]); await wait(250); };
  /* 在看得到的刻度尺上撥：dx>0＝手指往右（數值變小），fast＝甩一下 */
  const swipe = async (dx, fast) => {
    const c = await page.evaluate(() => { const r = [...document.querySelectorAll('.dial-ruler')].find(e => e.offsetParent); const b = r.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
    const n = fast ? 4 : 20;
    await page.touchscreen.touchStart(c[0], c[1]);
    for (let i = 1; i <= n; i++) { await page.touchscreen.touchMove(c[0] + dx * i / n, c[1]); await wait(fast ? 8 : 16); }
    if (!fast) await wait(150);
    await page.touchscreen.touchEnd(); await wait(fast ? 1500 : 350);
  };
  const addPhotos = (n, w, h) => page.evaluate(async (n, w, h) => {
    const dt = new DataTransfer();
    for (let k = 0; k < n; k++) {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#7fb2e0'); g.addColorStop(.5, '#f1dcc0'); g.addColorStop(.51, '#3d5a3a'); g.addColorStop(1, '#22311f');
      x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#c98a6a'; x.beginPath(); x.ellipse(w * .4, h * .65, w * .12, h * .14, 0, 0, 7); x.fill();
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); dt.items.add(new File([b], `p${k}.jpg`, { type: 'image/jpeg' }));
    }
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  }, n, w, h);

  /* ── 橫式照片：工具區自動打開、照片置中、縮圖列在中間、沒有大空白 ── */
  await addPhotos(1, 3000, 2000);
  await page.waitForFunction('photos.length===1 && cv.width>0', { timeout: 60000 }); await wait(800);
  const L = await page.evaluate(() => {
    const st = document.querySelector('.stage').getBoundingClientRect(), c = cv.getBoundingClientRect(), s = strip.getBoundingClientRect(), p = document.querySelector('.panel').getBoundingClientRect();
    return { tab: currentMobileTab, stTop: st.top, stBot: st.bottom, cTop: c.top, cBot: c.bottom, sTop: s.top, sBot: s.bottom, pTop: p.top, tools: getComputedStyle($('stripTools')).display };
  });
  ok(L.tab === 'film', '加入照片 → 工具區自動打開（濾鏡）');
  ok(Math.abs((L.cTop - L.stTop) - (L.stBot - L.cBot)) < 8, `照片在可用空間置中（上 ${(L.cTop - L.stTop).toFixed(0)} / 下 ${(L.stBot - L.cBot).toFixed(0)}）`);
  ok(L.sTop >= L.stBot - 1 && L.sBot <= L.pTop + 1, `縮圖列在照片和工具區中間（照片區底 ${L.stBot.toFixed(0)}、縮圖 ${L.sTop.toFixed(0)}–${L.sBot.toFixed(0)}、工具區頂 ${L.pTop.toFixed(0)}）`);
  ok(L.tools === 'none', '不再顯示「全選／全不選」');
  await page.screenshot({ path: SHOTS + '/d0_橫式_濾鏡.png' });
  await tap('#mobileTabbar button[data-tab="film"]');
  ok(await page.evaluate(() => currentMobileTab === 'film' && document.querySelector('.panel').classList.contains('on')), '再點同一個分頁不會收起工具區');

  /* ── 調整分頁：轉盤 ── */
  await tap('#mobileTabbar button[data-tab="adjust"]');
  const chips = await page.evaluate(() => [...document.querySelectorAll('#mAdjust .dial-chip')].map(b => b.querySelector('small').textContent));
  ok(chips.length >= 6, '調整分頁換成圓圈參數：' + chips.join('、'));
  const oldHidden = await page.evaluate(() => getComputedStyle($('mChips')).display === 'none' && getComputedStyle(document.querySelector('#mAdjust .m-slider-row')).display === 'none');
  ok(oldHidden, '舊的籤條＋滑桿藏起來了');
  /* 選「顆粒」：往左撥 → 變大 */
  const gi = chips.findIndex(n => n.includes('顆粒'));
  await tap(`#mAdjust .dial-chip:nth-child(${gi + 1})`);
  const g0 = await page.evaluate(() => cur().settings.opts.grain);
  await swipe(-80);
  const g1 = await page.evaluate(() => cur().settings.opts.grain);
  ok(g1 > g0 + 5, `往左撥 80px → 顆粒 ${g0} → ${g1}`);
  await swipe(60);
  const g2 = await page.evaluate(() => cur().settings.opts.grain);
  ok(g2 < g1, `往右撥 → 變小 ${g1} → ${g2}`);
  const ringTxt = await page.evaluate(gi => document.querySelectorAll('#mAdjust .dial-chip')[gi].querySelector('b').textContent, gi);
  ok(ringTxt === String(g2), `圓圈裡顯示數值 ${ringTxt}`);
  await page.screenshot({ path: SHOTS + '/d1_調整_轉盤.png' });

  /* ── 調色：光線，經過 0 會卡住 ── */
  await tap('#mobileTabbar button[data-tab="grade"]');
  await tap('#grLight .dial-chip:nth-child(2)');      /* 陰影 */
  const nm = await page.evaluate(() => document.querySelector('#grLight .dial-label span').textContent);
  await swipe(-40);
  const s1 = await page.evaluate(() => G(cur().settings).sh);
  ok(s1 > 0, `${nm}：往左撥 → ${s1}`);
  const px = await page.evaluate(s1 => { const W = document.querySelector('#grLight .dial-ruler').clientWidth; return Math.min(14, Math.max(3, 2.2 * W / 200)) * s1; }, s1);
  await swipe(px + 4);                                   /* 撥回 0 再多一點點：應該卡在 0 */
  const s2 = await page.evaluate(() => G(cur().settings).sh);
  ok(s2 === 0, `撥回來多撥 4px 仍停在 0（卡住）→ ${s2}`);
  await swipe(-30); const s3 = await page.evaluate(() => G(cur().settings).sh);
  /* 連點兩下歸零 */
  const c2 = await center('#grLight .dial-chip:nth-child(2)');
  await page.touchscreen.tap(c2[0], c2[1]); await wait(120); await page.touchscreen.tap(c2[0], c2[1]); await wait(400);
  const s4 = await page.evaluate(() => [G(cur().settings).sh, document.querySelector('#grLight .dial-chip:nth-child(2)').classList.contains('mod')]);
  ok(s3 !== 0 && s4[0] === 0 && !s4[1], `連點圓圈兩下歸零（${s3} → ${s4[0]}）`);
  /* 甩一下有慣性 */
  await tap('#grLight .dial-chip:nth-child(1)');        /* 亮部 */
  /* 甩：在頁面裡用精準的 8ms 間隔送事件（模擬器送觸控太慢，算不出真實手速） */
  await page.evaluate(async () => {
    const r = [...document.querySelectorAll('.dial-ruler')].find(e => e.offsetParent), b = r.getBoundingClientRect(), y = b.top + b.height / 2;
    let x = b.left + b.width / 2;
    const ev = (type, x) => r.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    ev('pointerdown', x);
    for (let i = 0; i < 4; i++) { await new Promise(s => setTimeout(s, 8)); x += 15; ev('pointermove', x); }
    await new Promise(s => setTimeout(s, 4)); ev('pointerup', x);
  });
  await wait(1500);
  const h1 = await page.evaluate(() => G(cur().settings).hi);
  ok(h1 < -16, `甩一下（手指只動 60px）有慣性 → 亮部 ${h1}`);
  await page.screenshot({ path: SHOTS + '/d2_調色_光線.png' });
  /* 混色：換色點後轉盤跟著換值 */
  await tap('#grSeg button[data-sub="mix"]');
  ok(await page.evaluate(() => document.querySelectorAll('#grMix .dial-chip').length === 3), '混色：色相/飽和度/明度三個圓圈');
  await tap('#grMix .dial-chip:nth-child(2)'); await swipe(-50);
  const band = await page.evaluate(() => { const g = G(cur().settings); return Object.entries(g.hsl).find(([k, v]) => v[1])?.[0]; });
  ok(!!band, '混色飽和度撥動後有寫進 ' + band);
  await page.evaluate(() => document.querySelectorAll('#grDots .g-dot')[5].click()); await wait(200);
  ok(await page.evaluate(() => document.querySelector('#grMix .dial-chip:nth-child(2) b').textContent.trim() === '0'), '換另一個色點 → 圓圈數值跟著換（0）');
  await page.screenshot({ path: SHOTS + '/d3_調色_混色.png' });

  /* ── 裁切：水平微調只有一個轉盤 ── */
  await tap('#mobileTabbar button[data-tab="crop"]');
  await swipe(-50);
  const ang = await page.evaluate(() => cur().settings.crop.angle);
  ok(ang > 0 && ang % 0.5 === 0, `裁切水平微調 → ${ang}°`);
  await page.screenshot({ path: SHOTS + '/d4_裁切.png' });
  await page.evaluate(() => { $('s_cropAngle').value = 0; $('s_cropAngle').dispatchEvent(new Event('input')); });

  /* ── 局部：遮罩調整也是轉盤 ── */
  await tap('#mobileTabbar button[data-tab="mask"]');
  await tap('#maskPanel [data-add="radial"]');
  const cb = await page.evaluate(() => { const r = cv.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  await page.touchscreen.touchStart(cb[0] + cb[2] * .4, cb[1] + cb[3] * .6);
  for (let i = 1; i <= 8; i++) { await page.touchscreen.touchMove(cb[0] + cb[2] * (.4 + .2 * i / 8), cb[1] + cb[3] * .6); await wait(16); }
  await page.touchscreen.touchEnd(); await wait(400);
  ok(await page.evaluate(() => maskSeg === 'adj' && document.querySelectorAll('#mkSliders .dial-chip').length === 8), '遮罩調整：8 個圓圈');
  await tap('#mkSliders .dial-chip:nth-child(1)'); await swipe(-60);
  const e1 = await page.evaluate(() => curMask().adj.exp);
  ok(e1 > -20, `遮罩曝光撥動 -20 → ${e1}`);
  await page.screenshot({ path: SHOTS + '/d5_局部.png' });
  await tap('#mkSeg button[data-s="area"]');
  ok(await page.evaluate(() => document.querySelectorAll('#mkTools .dial-chip').length === 1 && document.querySelector('#mkTools .dial.single') !== null), '圓形遮罩的「羽化」是單一轉盤');
  await tap('#mkDone');

  /* ── 直式照片、多張 ── */
  await addPhotos(2, 3000, 4000);
  await page.waitForFunction('photos.length===3', { timeout: 60000 }); await wait(800);
  await page.evaluate(() => selectPhoto(1)); await wait(500);
  const P = await page.evaluate(() => { const c = cv.getBoundingClientRect(), s = strip.getBoundingClientRect(), p = document.querySelector('.panel').getBoundingClientRect(); return [c.bottom, s.top, s.bottom, p.top, c.height]; });
  ok(P[0] <= P[1] + 1 && P[2] <= P[3] + 1 && P[4] > 250, `直式照片：照片底 ${P[0].toFixed(0)} ≤ 縮圖 ${P[1].toFixed(0)}–${P[2].toFixed(0)} ≤ 工具區 ${P[3].toFixed(0)}，照片高 ${P[4].toFixed(0)}`);
  await tap('#mobileTabbar button[data-tab="adjust"]');
  await page.screenshot({ path: SHOTS + '/d6_直式_調整.png' });

  ok(errs.length === 0, '頁面沒有錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
  await br.close(); srv.close();
})().catch(e => { console.error('測試中斷：', e); process.exit(1); });
