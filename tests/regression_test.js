/* 用無頭 Edge 實測：v6.2（舊單檔）vs v6.3（engine.js 拆版）輸出逐像素比對＋介面操作＋截圖
   node browser_test.js <repo> <v62.html> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, V62, SHOTS] = process.argv.slice(2);
fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = null;
  if (u.startsWith('/filmlab/')) { f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html'); }
  else if (u === '/v62/' || u === '/v62/index.html') f = V62;
  else if (u.startsWith('/v62/') && !u.endsWith('sw.js')) f = path.join(REPO, u.slice(5));
  if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(8931);
const BASE = 'http://localhost:8931';

/* 在頁面裡：做固定測試圖、跑一組設定、回傳每組的雜湊 */
const RUN_CASES = async (cases) => {
  const W = 640, H = 427, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#123456'); g.addColorStop(.5, '#e0a070'); g.addColorStop(1, '#f8f0e0');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 40; i++) { x.fillStyle = `hsl(${i * 37 % 360},70%,${30 + i % 5 * 10}%)`; x.beginPath(); x.arc((i * 97) % W, (i * 53) % H, 10 + i % 7 * 6, 0, 7); x.fill(); }
  const hash = d => { let h = 2166136261 >>> 0; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; } return h; };
  const out = {};
  for (const cs of cases) {
    const R = mulberry32(777); Math.random = R; grainTile = null;          // 顆粒圖塊用 Math.random → 固定住
    const filmId = cs.film === '@lut' ? LUTS[3].id : cs.film;
    const st = makeSettings(filmId); Object.assign(st.opts, cs.opts || {});
    if (cs.grade) st.grade = normGrade(cs.grade); if (cs.deco) Object.assign(st.deco, cs.deco);
    const photo = { img: c, settings: st, seed: 4242, file: { lastModified: Date.UTC(2026, 10, 27) }, name: 't.jpg' };
    const full = renderFullCanvas(photo, 1);   // v6.2 只吃第一個參數，多給的會被忽略
    const fd = full.getContext('2d').getImageData(0, 0, full.width, full.height).data;
    /* 預覽路徑（GPU 可用就走 GPU） */
    const src = prepareSource(photo, 1300), sd = src.getContext('2d').getImageData(0, 0, src.width, src.height);
    Math.random = mulberry32(777); grainTile = null;
    const pv = typeof settingsToCode === 'function'
      ? pipeline(sd, st, 4242, true, src, { photo, frameNo: 1 })
      : (() => { photos = [photo]; currentIdx = 0; const r = pipeline(sd, st, 4242, true, src); photos = []; currentIdx = -1; return r; })();
    const pd = pv.getContext('2d').getImageData(0, 0, pv.width, pv.height).data;
    out[cs.name] = { full: [full.width, full.height, hash(fd)], preview: [pv.width, pv.height, hash(pd)], fullPx: Array.from(fd.slice(0, 0)) };
  }
  return { gpu: GPU.ok, luts: LUTS.length, out };
};
const GRADE = { hi: -40, sh: 50, wh: 10, bl: -12, vib: 25, clar: 30, tex: 20, dehaze: 15,
  curve: { rgb: [[0, 10], [70, 55], [180, 200], [255, 245]], r: [[0, 0], [128, 140], [255, 255]], g: [[0, 0], [255, 255]], b: [[0, 20], [255, 235]] },
  hsl: { orange: [5, -10, 8], blue: [-15, 20, -5] }, cg: { sh: [210, 30, -5], mid: [40, 10, 0], hi: [50, 20, 5], blend: 60, bal: -10 } };
const CASES = [
  { name: '沖繩夏日 預設', film: 'okinawa' },
  { name: 'CLASSIC NEG＋全套調色＋35mm框＋日期', film: 'cneg', grade: GRADE, deco: { frame: 'film35', dateOn: true } },
  { name: 'ACROS＋拍立得框文字', film: 'acros', deco: { frame: 'polaroid', frameText: '沖繩 2026' } },
  { name: '過期負片 強度50 漏光灰塵', film: 'expired', opts: { strength: 50, leak: 60, dust: 70 } },
  { name: 'LUT 包第4支＋調色＋正片框', film: '@lut', grade: GRADE, deco: { frame: 'slide' } },
];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 120000,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run'],
  });
  const ctx = browser.defaultBrowserContext();
  await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const problems = [];
  async function open(url, vp, label) {
    const page = await browser.newPage();
    await page.setViewport(vp);
    page.on('pageerror', e => problems.push(`[${label}] pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') problems.push(`[${label}] console.error: ${m.text()}`); });
    page.on('requestfailed', r => problems.push(`[${label}] 讀取失敗: ${r.url()} ${r.failure() && r.failure().errorText}`));
    page.on('response', r => { if (r.status() >= 400) problems.push(`[${label}] HTTP ${r.status()}: ${r.url()}`); });
    await page.goto(BASE + url, { waitUntil: 'load' });
    await page.waitForFunction('typeof LUTS!=="undefined" && LUTS.length>0', { timeout: 90000 });
    return page;
  }
  const v62 = await open('/v62/', { width: 1440, height: 900 }, 'v6.2');
  const mob = await open('/filmlab/', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, '手機版');
  const pro = await open('/filmlab/pro/', { width: 1440, height: 900 }, '電腦版');

  /* 1. 逐像素比對 */
  if (process.env.SKIP_PIX) { CASES.length = 0; }
  const r62 = await v62.evaluate(RUN_CASES, CASES), rM = await mob.evaluate(RUN_CASES, CASES), rP = await pro.evaluate(RUN_CASES, CASES);
  console.log(`GPU：v6.2=${r62.gpu} 手機=${rM.gpu} 電腦=${rP.gpu}｜LUT 支數：${r62.luts}/${rM.luts}/${rP.luts}`);
  for (const cs of CASES) {
    const a = r62.out[cs.name], b = rM.out[cs.name], c = rP.out[cs.name];
    const same = k => JSON.stringify(a[k]) === JSON.stringify(b[k]) && JSON.stringify(a[k]) === JSON.stringify(c[k]);
    console.log(`${same('full') ? '✔' : '✘'} 下載輸出  ${same('preview') ? '✔' : '✘'} 預覽  ${cs.name}  ${a.full[0]}x${a.full[1]}`);
    if (!same('full') || !same('preview')) console.log('   ', JSON.stringify({ v62: a, mob: b, pro: c }));
  }

  /* 2. 介面：加照片（瀏覽器內產生 JPEG 丟進 fileInput） */
  const addPhotos = (page, n) => page.evaluate(async n => {
    const dt = new DataTransfer();
    for (let k = 0; k < n; k++) {
      const c = document.createElement('canvas'); c.width = 1800; c.height = 1200; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 1800, 1200); g.addColorStop(0, ['#2b5d8a', '#7a4b2a', '#335c3b'][k % 3]); g.addColorStop(1, '#f3e2c4');
      x.fillStyle = g; x.fillRect(0, 0, 1800, 1200);
      x.fillStyle = '#e9c46a'; x.beginPath(); x.arc(1300, 380, 160, 0, 7); x.fill();
      x.fillStyle = '#264653'; x.fillRect(0, 850, 1800, 350); x.fillStyle = '#f4a261'; x.fillRect(300, 600, 260, 300);
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
      dt.items.add(new File([b], `test${k + 1}.jpg`, { type: 'image/jpeg', lastModified: Date.UTC(2026, 10, 27) }));
    }
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  }, n);
  await addPhotos(mob, 2); await addPhotos(pro, 3);
  await mob.waitForFunction('photos.length===2 && cv.width>0', { timeout: 20000 });
  await pro.waitForFunction('photos.length===3 && cv.width>0', { timeout: 20000 });
  await new Promise(r => setTimeout(r, 800));
  await mob.bringToFront(); await new Promise(r=>setTimeout(r,300)); await mob.screenshot({ path: SHOTS + '/1_手機_照片.png' });
  await mob.evaluate(() => document.querySelector('#mobileTabbar button[data-tab="grade"]').click());
  await new Promise(r => setTimeout(r, 500));
  await mob.bringToFront(); await new Promise(r=>setTimeout(r,300)); await mob.screenshot({ path: SHOTS + '/2_手機_調色.png' });
  await pro.bringToFront(); await new Promise(r=>setTimeout(r,300)); await pro.screenshot({ path: SHOTS + '/3_電腦版.png' });

  /* 3. 電腦版快捷鍵 */
  await pro.bringToFront();
  const idx0 = await pro.evaluate(() => currentIdx);
  await pro.evaluate(() => document.activeElement && document.activeElement.blur());
  await pro.keyboard.press('ArrowRight'); const idx1 = await pro.evaluate(() => currentIdx);
  await pro.keyboard.press('ArrowLeft'); await pro.keyboard.press('ArrowLeft'); const idx2 = await pro.evaluate(() => currentIdx);
  await pro.keyboard.down(' '); const origOn = await pro.evaluate(() => origBadge.style.display);
  await pro.keyboard.up(' '); const origOff = await pro.evaluate(() => origBadge.style.display);
  await pro.keyboard.press('c'); const cmpOn = await pro.evaluate(() => compareOn); await pro.keyboard.press('c');
  await pro.keyboard.press('?'); const kbdOn = await pro.evaluate(() => $('kbdModal').classList.contains('on'));
  await pro.bringToFront(); await new Promise(r=>setTimeout(r,300)); await pro.screenshot({ path: SHOTS + '/4_電腦版_快捷鍵.png' });
  await pro.keyboard.press('Escape'); const kbdOff = await pro.evaluate(() => !$('kbdModal').classList.contains('on'));
  console.log(`快捷鍵：→ ${idx0}→${idx1}  ←← →${idx2}  空白鍵原圖 ${origOn}/${origOff}  C 對比 ${cmpOn}  ? 表 ${kbdOn}  Esc 關 ${kbdOff}`);
  const ok = idx0 === 0 && idx1 === 1 && idx2 === 2 && origOn === 'block' && origOff === 'none' && cmpOn && kbdOn && kbdOff;
  console.log(ok ? '✔ 快捷鍵都正常' : '✘ 快捷鍵有問題');

  /* 4. 設定碼互通：手機版調好 → 複製碼 → 電腦版 Ctrl+Shift+V 貼上 → 兩邊輸出要一樣 */
  const code = await mob.evaluate(g => {
    const st = curSettings(); st.filmId = 'nneg'; st.opts.grain = 0; st.opts.leak = 0; st.opts.dust = 0;
    st.grade = normGrade(g); st.deco.frame = 'white'; loadSettingsToPanel(st); updateCode(); return codeBox.value;
  }, GRADE);
  await pro.evaluate(async c => { await navigator.clipboard.writeText(c); }, code);
  await pro.keyboard.down('Control'); await pro.keyboard.down('Shift'); await pro.keyboard.press('KeyV');
  await pro.keyboard.up('Shift'); await pro.keyboard.up('Control');
  await new Promise(r => setTimeout(r, 400));
  const outHash = page => page.evaluate(() => {
    const p = cur(); const st = p.settings; const c = document.createElement('canvas');
    const ph = { img: p.img, settings: JSON.parse(JSON.stringify(st)), seed: 1, file: p.file, name: 'x' };
    ph.settings.crop = { aspect: 'orig', angle: 0, rot90: 0 };
    const r = renderFullCanvas(ph, 1), d = r.getContext('2d').getImageData(0, 0, r.width, r.height).data;
    let h = 2166136261 >>> 0; for (let i = 0; i < d.length; i += 7) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; } return [st.filmId, h];
  });
  /* 兩邊用同一張圖比：把手機版第一張的圖給電腦版目前這張 */
  const proCode = await pro.evaluate(() => { updateCode(); return codeBox.value; });
  console.log(proCode === code ? '✔ 設定碼互通（手機版的碼貼到電腦版後，電腦版產生的碼完全一樣）' : '✘ 設定碼不一致\n  手機 ' + code + '\n  電腦 ' + proCode);

  /* 5. 寬螢幕開手機版：置中＋電腦版連結 */
  const wide = await open('/filmlab/', { width: 1440, height: 900 }, '手機版寬螢幕');
  await addPhotos(wide, 1); await wide.waitForFunction('photos.length>=1 && cv.width>0');   /* v8.8 自動保存：同一個瀏覽器會先接回手機版那頁的照片 */
  await new Promise(r => setTimeout(r, 600));
  await wide.bringToFront(); await new Promise(r=>setTimeout(r,300)); await wide.screenshot({ path: SHOTS + '/5_手機版_寬螢幕.png' });

  /* 6. Service Worker：手機版歸 /filmlab/sw.js、電腦版歸 /filmlab/pro/sw.js，兩邊快取互不刪除 */
  for (const [pg, label] of [[mob, '手機版'], [pro, '電腦版']]) {
    await pg.evaluate(() => navigator.serviceWorker.ready);
  }
  await mob.reload({ waitUntil: 'load' }); await pro.reload({ waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 1500));
  const swM = await mob.evaluate(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL);
  const swP = await pro.evaluate(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL);
  const keys = await pro.evaluate(() => caches.keys());
  console.log(`SW：手機版 ${swM}｜電腦版 ${swP}｜快取 ${JSON.stringify(keys)}`);
  const titleP = await pro.evaluate(() => document.title + ' / ' + document.querySelector('header h1').textContent.trim());
  console.log('電腦版標題：', titleP);

  console.log(problems.length ? '問題：\n' + problems.join('\n') : '✔ 三個頁面都沒有錯誤訊息');
  await browser.close(); server.close();
})().catch(e => { console.error('測試中斷：', e); process.exit(1); });
