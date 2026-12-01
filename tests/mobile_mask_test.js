/* v6.6 手機版局部遮罩測試：模擬 iPhone（觸控）操作漸層／圓形／筆刷、面板與疊圖對齊、截圖
   node mobile_mask_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8936);
let fails = 0; const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 240000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/luts\.zip|404/.test(m.text())) errs.push(m.text()); });
  await page.goto('http://localhost:8936/filmlab/', { waitUntil: 'load' }); await page.bringToFront();
  const tap = async sel => { await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(150); const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); await page.touchscreen.tap(b[0], b[1]); await wait(250); };
  const drag = async (pts, holdEnd) => { await page.touchscreen.touchStart(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) { await page.touchscreen.touchMove(p[0], p[1]); await wait(16); } if (holdEnd) await holdEnd(); await page.touchscreen.touchEnd(); await wait(350); };
  const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
  const topMean = () => page.evaluate(() => { const d = ctx.getImageData(0, 0, cv.width, 30).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });

  await page.evaluate(async () => {
    const dt = new DataTransfer();
    for (let k = 0; k < 2; k++) {
      const c = document.createElement('canvas'); c.width = 3000; c.height = 4000; const x = c.getContext('2d');   /* 直式，像手機拍的 */
      const g = x.createLinearGradient(0, 0, 0, 4000); g.addColorStop(0, '#7fb2e0'); g.addColorStop(.5, '#f1dcc0'); g.addColorStop(.51, '#3d5a3a'); g.addColorStop(1, '#22311f');
      x.fillStyle = g; x.fillRect(0, 0, 3000, 4000); x.fillStyle = '#f2c14e'; x.beginPath(); x.arc(2100, 900, 300, 0, 7); x.fill();
      x.fillStyle = '#c98a6a'; x.beginPath(); x.ellipse(1200, 2600, 420, 560, 0, 0, 7); x.fill();
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .92)); dt.items.add(new File([b], `p${k}.jpg`, { type: 'image/jpeg' }));
    }
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction('photos.length===2 && cv.width>0', { timeout: 60000 }); await wait(600);

  /* ── 分頁列 ── */
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#mobileTabbar button')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.left), Math.round(r.right)]; }));
  ok(tabs.length === 8 && tabs.every(t => t[2] - t[1] >= 64) && tabs.some(t => t[0].includes('局部')), '分頁列 8 個按鈕夠大、可左右滑：' + tabs.map(t => t[0]).join(' '));
  await tap('#mobileTabbar button[data-tab="mask"]');
  ok(await page.evaluate(() => currentMobileTab === 'mask' && getComputedStyle($('mkHome')).display === 'flex'), '點「局部」打開遮罩面板');
  await page.screenshot({ path: SHOTS + '/mm0_面板.png' });

  /* ── 漸層：手指從上往下拉 ── */
  await tap('#maskPanel [data-add="linear"]');
  const st = await page.evaluate(() => [maskEditing(), maskCreating, getComputedStyle($('panelMask')).display, getComputedStyle($('mkEdit')).display]);
  ok(st[0] && st[1] === 'linear' && st[2] === 'none' && st[3] === 'flex', '新增漸層 → 編輯中、點照片不會收面板（' + st.join(', ') + '）');
  let box = await page.evaluate(() => { const r = cv.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const ovAlign = await page.evaluate(() => { const a = cv.getBoundingClientRect(), b = maskOv.getBoundingClientRect(); return Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.width - b.width), Math.abs(a.height - b.height)); });
  ok(ovAlign < 1.5, `疊圖貼齊照片（誤差 ${ovAlign.toFixed(2)} px）`);
  const P = (u, v) => [box.x + box.w * u, box.y + box.h * v];
  await drag(line(P(.5, .03), P(.5, .4), 10));
  const g1 = await page.evaluate(() => { const m = curMask(); return [m.y0, m.y1, maskCreating, maskSeg]; });
  ok(Math.abs(g1[0] - .03) < .03 && Math.abs(g1[1] - .4) < .03 && g1[2] === null && g1[3] === 'adj', `拉出漸層 y0=${g1[0].toFixed(2)} y1=${g1[1].toFixed(2)}，自動切到「調整」`);
  const before = await topMean();
  await page.evaluate(() => { const r = document.querySelectorAll('#mkSliders input')[0]; r.value = -70; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await wait(600);
  const after = await topMean();
  ok(after < before - 10, `曝光 -70 → 天空變暗 ${before.toFixed(1)} → ${after.toFixed(1)}`);
  await page.screenshot({ path: SHOTS + '/mm1_漸層_調整.png' });
  await tap('#mkSeg button[data-s="area"]');
  await page.screenshot({ path: SHOTS + '/mm2_漸層_範圍.png' });
  /* 拖線以外的地方 → 整條移動 */
  await drag(line(P(.3, .7), P(.3, .8), 6));
  const g2 = await page.evaluate(() => curMask().y0);
  ok(Math.abs(g2 - (g1[0] + .1)) < .03, `拖空白處整條往下移 y0 ${g1[0].toFixed(2)} → ${g2.toFixed(2)}`);
  /* 拖端點改方向 */
  const p1 = await page.evaluate(() => { const m = curMask(), r = maskOv.getBoundingClientRect(); return [r.left + m.x1 * r.width, r.top + m.y1 * r.height]; });
  await drag(line([p1[0] + 10, p1[1] + 8], [p1[0] + 80, p1[1] + 8], 6));     /* 手指稍微偏一點也抓得到 */
  const g3 = await page.evaluate(() => curMask().x1);
  ok(g3 > .6, `拖終點改方向 x1 → ${g3.toFixed(2)}`);
  /* 按住看原圖 */
  const pk = await page.$eval('#mkPeek', e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  let peek;
  await drag([pk, pk], async () => { await wait(200); peek = await page.evaluate(() => [origBadge.style.display, maskOv.style.visibility]); });
  const peekAfter = await page.evaluate(() => [origBadge.style.display, maskOv.style.visibility]);
  ok(peek[0] === 'block' && peek[1] === 'hidden' && peekAfter[0] === 'none' && peekAfter[1] === '', `按住看原圖：按著 ${peek}、放開 ${peekAfter}`);
  await tap('#mkDone');
  ok(await page.evaluate(() => !maskEditing() && getComputedStyle(maskOv).display === 'none' && document.querySelectorAll('#mkList .mk-row').length === 1), '完成 → 回到清單（1 個遮罩）');
  ok(await page.evaluate(() => document.querySelector('#mobileTabbar button[data-tab="mask"]').classList.contains('mod')), '分頁列「局部」出現有調整的小點');

  /* ── 圓形：從中心往外拉、拖圈內移動、拖邊點改大小 ── */
  await tap('#maskPanel [data-add="radial"]');
  box = await page.evaluate(() => { const r = cv.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });   /* 面板高度變了，照片位置跟著變 */
  await drag(line(P(.4, .65), P(.6, .72), 8));
  const r1 = await page.evaluate(() => { const m = curMask(); return [m.cx, m.cy, m.rx, m.ry]; });
  ok(Math.abs(r1[0] - .4) < .02 && Math.abs(r1[2] - .2) < .03 && Math.abs(r1[3] - .07) < .03, `拉出圓圈 中心(${r1[0].toFixed(2)},${r1[1].toFixed(2)}) 半徑 ${r1[2].toFixed(2)}/${r1[3].toFixed(2)}`);
  await tap('#mkSeg button[data-s="area"]');
  box = await page.evaluate(() => { const r = cv.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await drag(line(P(r1[0] + .02, r1[1]), P(r1[0] + .07, r1[1]), 5));
  const r2 = await page.evaluate(() => curMask().cx);
  ok(Math.abs(r2 - (r1[0] + .05)) < .02, `拖圈內移動 cx ${r1[0].toFixed(2)} → ${r2.toFixed(2)}`);
  const ry = await page.evaluate(() => { const m = curMask(), r = maskOv.getBoundingClientRect(); return [r.left + m.cx * r.width, r.top + (m.cy + m.ry) * r.height]; });
  await drag(line(ry, [ry[0], ry[1] + 60], 6));
  const r3 = await page.evaluate(() => curMask().ry);
  ok(r3 > r1[3] + .03, `拖下面的點變高 ry ${r1[3].toFixed(2)} → ${r3.toFixed(2)}`);
  await page.screenshot({ path: SHOTS + '/mm3_圓形.png' });
  await tap('#mkDone');

  /* ── 筆刷：塗、上一筆、擦 ── */
  await tap('#maskPanel [data-add="brush"]');
  await drag(line(P(.2, .62), P(.6, .62), 20));
  const n1 = await page.evaluate(() => curMask().strokes.map(s => [s.erase, s.pts.length]));
  ok(n1.length === 1 && !n1[0][0] && n1[0][1] > 5, `手指塗一筆（${n1[0] && n1[0][1]} 點）`);
  await drag(line(P(.25, .7), P(.55, .7), 12));
  await tap('#mkTools [data-e="undo"]');
  ok(await page.evaluate(() => curMask().strokes.length === 1), '↶ 上一筆：剩 1 筆');
  await tap('#mkTools [data-e="1"]');
  await drag(line(P(.45, .62), P(.65, .62), 8));
  ok(await page.evaluate(() => { const s = curMask().strokes; return s.length === 2 && s[1].erase; }), '切到「擦」再塗一筆 → 擦除筆畫');
  /* 第二根手指不會亂畫 */
  await page.screenshot({ path: SHOTS + '/mm4_筆刷.png' });

  /* ── 換分頁 → 結束編輯；邊框開著時編輯中不畫邊框 ── */
  await tap('#mobileTabbar button[data-tab="film"]');
  ok(await page.evaluate(() => !maskEditing() && !document.body.classList.contains('mask-editing')), '切到別的分頁 → 自動結束編輯');
  await page.evaluate(() => { cur().settings.deco.frame = 'white'; render(); });
  const wFrame = await page.evaluate(() => cv.width);
  await tap('#mobileTabbar button[data-tab="mask"]');
  await tap('#mkList .mk-row');
  const wEdit = await page.evaluate(() => [cv.width, previewOriginalCanvas.width, maskSeg]);
  ok(wFrame > wEdit[0] && wEdit[0] === wEdit[1] && wEdit[2] === 'adj', `有白框時編輯不畫框（${wFrame} → ${wEdit[0]}），點清單直接到「調整」`);
  /* v6.7 起工具區常駐：再點「局部」不收面板、繼續編輯；切到別的分頁才結束、邊框回來 */
  await tap('#mobileTabbar button[data-tab="mask"]');
  const still = await page.evaluate(() => [currentMobileTab, maskEditing()]);
  ok(still[0] === 'mask' && still[1], '再點「局部」：面板不收、繼續編輯');
  await tap('#mobileTabbar button[data-tab="frame"]');
  const closed = await page.evaluate(() => [currentMobileTab, maskEditing(), cv.width]);
  ok(closed[0] === 'frame' && !closed[1] && closed[2] === wFrame, '切到別的分頁 → 結束編輯、邊框回來');
  await page.evaluate(() => { cur().settings.deco.frame = 'none'; render(); });

  /* ── 換照片：遮罩跟著照片 ── */
  await page.evaluate(() => selectPhoto(1));
  const other = await page.evaluate(() => [(cur().settings.masks || []).length, document.querySelectorAll('#mkList .mk-row').length]);
  await page.evaluate(() => selectPhoto(0));
  const back = await page.evaluate(() => [curMasks().length, document.querySelectorAll('#mkList .mk-row').length]);
  ok(other[0] === 0 && other[1] === 0 && back[0] === 3 && back[1] === 3, `遮罩跟著照片走（第 1 張 ${back[0]} 個、第 2 張 ${other[0]} 個）`);
  ok(await page.evaluate(() => !isNoOp(cur().settings)), '有遮罩時下載會重新算圖');
  /* 下載輸出有遮罩效果：上方比沒遮罩的暗 */
  const ex = await page.evaluate(() => {
    const p = cur(), m = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, 60).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
    const a = m(renderFullCanvas(p, 1)); const keep = p.settings.masks; p.settings.masks = []; const b = m(renderFullCanvas(p, 1)); p.settings.masks = keep; return [a, b];
  });
  ok(ex[0] < ex[1] - 10, `下載的原尺寸照片有遮罩效果（上方 ${ex[1].toFixed(1)} → ${ex[0].toFixed(1)}）`);
  await tap('#mobileTabbar button[data-tab="mask"]');
  await page.screenshot({ path: SHOTS + '/mm5_清單.png' });

  ok(errs.length === 0, '頁面沒有錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
  await br.close(); srv.close();
})().catch(e => { console.error('測試中斷：', e); process.exit(1); });
