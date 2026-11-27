/* v6.5 局部遮罩測試：引擎正確性＋預覽/輸出一致＋電腦版滑鼠操作＋截圖
   node mask_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8935);
let fails = 0; const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 240000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage(); await page.setViewport({ width: 1440, height: 900 });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto('http://localhost:8935/filmlab/pro/', { waitUntil: 'load' }); await page.bringToFront();
  await page.waitForFunction('LUTS.length>=34', { timeout: 120000 });

  /* ── 1. 引擎 ── */
  const E = await page.evaluate(() => {
    const W = 600, H = 400, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#203a5c'); g.addColorStop(.5, '#c98a5a'); g.addColorStop(1, '#e8e0d0');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 30; i++) { x.fillStyle = `hsl(${i * 47 % 360},65%,${30 + i % 5 * 10}%)`; x.fillRect((i * 83) % W, (i * 41) % H, 40, 30); }
    const px = cnv => cnv.getContext('2d').getImageData(0, 0, cnv.width, cnv.height).data;
    const mean = (d, x0, y0, x1, y1, w, ch) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let xx = x0; xx < x1; xx++) { const i = (y * w + xx) * 4; s += ch == null ? (d[i] + d[i + 1] + d[i + 2]) / 3 : d[i + ch]; n++; } return s / n; };
    const same = (a, b, x0, y0, x1, y1, w) => { for (let y = y0; y < y1; y++) for (let xx = x0; xx < x1; xx++) { const i = (y * w + xx) * 4; if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) return false; } return true; };
    const mk = (extra) => { const st = makeSettings('cc'); Object.assign(st.opts, { grain: 0, dust: 0, leak: 0, vig: 0, bloom: 0, soft: 0 }); st.masks = extra; return { img: c, settings: st, seed: 9, file: { lastModified: 0 }, name: 'x' }; };
    const R = {};
    const base = px(renderFullCanvas(mk([]), 1));
    const adj = o => Object.assign(defaultMaskAdj(), o);
    /* 線性：上方曝光 +60，下半部完全不變 */
    const lin = px(renderFullCanvas(mk([{ type: 'linear', x0: .5, y0: 0, x1: .5, y1: .5, adj: adj({ exp: 60 }) }]), 1));
    R.linTop = [mean(base, 0, 0, W, 20, W), mean(lin, 0, 0, W, 20, W)];
    R.linBottomSame = same(base, lin, 0, 210, W, H, W);
    /* 放射反轉：中心不變、角落變暗 */
    const rad = px(renderFullCanvas(mk([{ type: 'radial', cx: .5, cy: .5, rx: .3, ry: .3, feather: 30, invert: true, adj: adj({ exp: -60 }) }]), 1));
    R.radCenterSame = same(base, rad, 290, 190, 310, 210, W);
    R.radCorner = [mean(base, 0, 0, 30, 30, W), mean(rad, 0, 0, 30, 30, W)];
    /* 筆刷：中間橫一筆變亮；擦掉右半 */
    const bm = { type: 'brush', feather: 20, flow: 100, strokes: [{ r: .05, pts: [[.1, .5], [.9, .5]] }], adj: adj({ exp: 60 }) };
    const br1 = px(renderFullCanvas(mk([bm]), 1));
    R.brushMid = [mean(base, 100, 195, 200, 205, W), mean(br1, 100, 195, 200, 205, W)];
    R.brushFarSame = same(base, br1, 0, 0, W, 120, W);
    const bm2 = JSON.parse(JSON.stringify(bm)); bm2.strokes.push({ r: .08, erase: true, pts: [[.55, .5], [.95, .5]] });
    const br2 = px(renderFullCanvas(mk([bm2]), 1));
    R.brushErased = [mean(base, 450, 195, 520, 205, W), mean(br2, 450, 195, 520, 205, W)];
    /* 各調整方向（整張範圍＝線性從底下外面開始） */
    const full = o => px(renderFullCanvas(mk([{ type: 'linear', x0: .5, y0: 2, x1: .5, y1: 3, adj: adj(o) }]), 1));
    const tWarm = full({ temp: 80 }), tCool = full({ temp: -80 }), tMag = full({ tint: 80 }), sDown = full({ sat: -100 }), cUp = full({ contrast: 80 }), sh = full({ sh: 80 }), hi = full({ hi: -80 }), cl = full({ clar: 80 });
    R.temp = [mean(base, 0, 0, W, H, W, 2) - mean(base, 0, 0, W, H, W, 0), mean(tWarm, 0, 0, W, H, W, 2) - mean(tWarm, 0, 0, W, H, W, 0), mean(tCool, 0, 0, W, H, W, 2) - mean(tCool, 0, 0, W, H, W, 0)];
    R.tint = [mean(base, 0, 0, W, H, W, 1), mean(tMag, 0, 0, W, H, W, 1)];
    let gray = 0; for (let i = 0; i < sDown.length; i += 4) gray = Math.max(gray, Math.max(sDown[i], sDown[i + 1], sDown[i + 2]) - Math.min(sDown[i], sDown[i + 1], sDown[i + 2])); R.satGrayMaxSpread = gray;
    const spread = d => { let a = [], s = 0; for (let i = 0; i < d.length; i += 4) a.push((d[i] + d[i + 1] + d[i + 2]) / 3); const m = a.reduce((x, y) => x + y) / a.length; a.forEach(v => s += (v - m) ** 2); return Math.sqrt(s / a.length); };
    R.contrast = [spread(base), spread(cUp)];
    R.shadowsDark = [mean(base, 0, 0, 60, H, W), mean(sh, 0, 0, 60, H, W)];     // 左邊最暗
    R.highsBright = [mean(base, 540, 0, W, H, W), mean(hi, 540, 0, W, H, W)];  // 右邊最亮
    R.clarDiff = (() => { let s = 0; for (let i = 0; i < cl.length; i += 4) s += Math.abs(cl[i] - base[i]); return s / (cl.length / 4); })();
    /* 預覽（CPU 路徑）與下載輸出逐像素一致 */
    const ph = mk([{ type: 'radial', cx: .4, cy: .5, rx: .25, ry: .3, feather: 60, adj: adj({ exp: 30, temp: 20, clar: 40 }) }, bm2]);
    const was = GPU.ok; GPU.ok = false;
    const src = prepareSource(ph, null), sd = src.getContext('2d').getImageData(0, 0, src.width, src.height);
    const pv = px(pipeline(sd, ph.settings, ph.seed, true, src, { photo: ph, frameNo: 1 }));
    const ex = px(renderFullCanvas(ph, 1));
    GPU.ok = was;
    let diff = 0; for (let i = 0; i < pv.length; i++) if (pv[i] !== ex[i]) diff++;
    R.previewExportDiff = diff;
    R.gpuPv = (() => { const p2 = px(pipeline(sd, ph.settings, ph.seed, true, src, { photo: ph, frameNo: 1 })); let s = 0, mx = 0; for (let i = 0; i < p2.length; i += 4) for (let k = 0; k < 3; k++) { const d = Math.abs(p2[i + k] - ex[i + k]); s += d; if (d > mx) mx = d; } return [+(s / (p2.length / 4 * 3)).toFixed(2), mx, GPU.ok]; })();
    const z = ms => { const st = makeSettings('cc'); st.opts.strength = 0; st.masks = ms; return st; }; R.noopFlag = [isNoOp(z([])), isNoOp(z(ph.settings.masks)), isNoOp(z([{ type: 'linear', x0: 0, y0: 0, x1: 1, y1: 1, adj: defaultMaskAdj() }]))];
    R.codeHasNoMasks = !settingsToCode(ph.settings).includes('masks');
    return R;
  });
  ok(E.linTop[1] > E.linTop[0] + 15, `線性漸層：上方變亮 ${E.linTop.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.linBottomSame, '線性漸層：終點以外完全不變');
  ok(E.radCenterSame, '放射反轉：圈內完全不變');
  ok(E.radCorner[1] < E.radCorner[0] - 5, `放射反轉：角落變暗 ${E.radCorner.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.brushMid[1] > E.brushMid[0] + 15, `筆刷：塗過的地方變亮 ${E.brushMid.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.brushFarSame, '筆刷：沒塗的地方完全不變');
  ok(Math.abs(E.brushErased[1] - E.brushErased[0]) < 3, `筆刷擦除：擦掉的地方回到原樣 ${E.brushErased.map(v => v.toFixed(1)).join(' / ')}`);
  ok(E.temp[1] < E.temp[0] - 5 && E.temp[2] > E.temp[0] + 5, `色溫：正＝偏黃、負＝偏藍（藍-紅 ${E.temp.map(v => v.toFixed(1)).join(' / ')}）`);
  ok(E.tint[1] < E.tint[0] - 3, `色調 +：綠色變少（偏洋紅）${E.tint.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.satGrayMaxSpread <= 3, `飽和度 -100：變黑白（最大色差 ${E.satGrayMaxSpread}）`);
  ok(E.contrast[1] > E.contrast[0] + 3, `對比 +：明暗差變大 ${E.contrast.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.shadowsDark[1] > E.shadowsDark[0] + 3, `陰影 +：暗部變亮 ${E.shadowsDark.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.highsBright[1] < E.highsBright[0] - 3, `亮部 -：亮部變暗 ${E.highsBright.map(v => v.toFixed(1)).join(' → ')}`);
  ok(E.clarDiff > 0.5, `清晰度：有作用（平均變化 ${E.clarDiff.toFixed(2)}）`);
  ok(E.previewExportDiff === 0, `預覽（CPU）與下載輸出逐像素相同（不同的位元組 ${E.previewExportDiff}）`);
  ok(E.gpuPv[0] < 1 && E.gpuPv[1] <= 4, `預覽（GPU）與下載輸出差異：平均 ${E.gpuPv[0]}、最大 ${E.gpuPv[1]}（GPU=${E.gpuPv[2]}）`);
  ok(E.noopFlag[0] === true && E.noopFlag[1] === false && E.noopFlag[2] === true, `原圖直出判斷：無遮罩 ${E.noopFlag[0]}、有遮罩 ${E.noopFlag[1]}、遮罩沒調整 ${E.noopFlag[2]}`);
  ok(E.codeHasNoMasks, '設定碼不含遮罩（遮罩屬於單張照片）');

  /* ── 2. 介面操作 ── */
  await page.evaluate(async () => {
    const dt = new DataTransfer();
    for (let k = 0; k < 2; k++) {
      const c = document.createElement('canvas'); c.width = 2400; c.height = 1600; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, 1600); g.addColorStop(0, '#7fb2e0'); g.addColorStop(.55, '#f1dcc0'); g.addColorStop(.56, '#3d5a3a'); g.addColorStop(1, '#22311f');
      x.fillStyle = g; x.fillRect(0, 0, 2400, 1600); x.fillStyle = '#f2c14e'; x.beginPath(); x.arc(1700, 420, 170, 0, 7); x.fill();
      x.fillStyle = '#8a4b2a'; x.fillRect(500, 700, 300, 500);
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .92)); dt.items.add(new File([b], `p${k}.jpg`, { type: 'image/jpeg' }));
    }
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction('photos.length===2 && cv.width>0'); await new Promise(r => setTimeout(r, 500));
  await page.evaluate(() => document.querySelector('.tab-panel[data-tab="mask"]').scrollIntoView());
  await page.click('#maskPanel [data-add="linear"]');
  ok(await page.evaluate(() => maskEditing() && maskCreating === 'linear' && getComputedStyle(maskOv).display === 'block'), '新增線性漸層 → 進入編輯、等使用者拖');
  const box = await page.evaluate(() => { const r = cv.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  /* 從上方往中間拖 */
  await page.mouse.move(box.x + box.w * .5, box.y + box.h * .05); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.w * .5, box.y + box.h * (.05 + .4 * i / 8));
  await page.mouse.up(); await new Promise(r => setTimeout(r, 400));
  const g1 = await page.evaluate(() => { const m = curMask(); return [m.x0, m.y0, m.x1, m.y1, maskCreating].map(v => typeof v === 'number' ? +v.toFixed(2) : v); });
  ok(Math.abs(g1[1] - .05) < .03 && Math.abs(g1[3] - .45) < .03 && g1[4] === null, `拖出線性範圍 y0=${g1[1]} y1=${g1[3]}`);
  const before = await page.evaluate(() => { const d = ctx.getImageData(0, 0, cv.width, 30).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });
  await page.evaluate(() => { const r = document.querySelectorAll('#mkSliders input')[0]; r.value = -70; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await new Promise(r => setTimeout(r, 500));
  const after = await page.evaluate(() => { const d = ctx.getImageData(0, 0, cv.width, 30).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });
  ok(after < before - 10, `拉遮罩曝光 -70 → 天空變暗 ${before.toFixed(1)} → ${after.toFixed(1)}`);
  await page.bringToFront(); await page.screenshot({ path: SHOTS + '/m1_線性漸層.png' });
  /* 拖中間點移動 */
  const mid = await page.evaluate(() => { const m = curMask(), r = cv.getBoundingClientRect(); return [r.left + (m.x0 + m.x1) / 2 * r.width, r.top + (m.y0 + m.y1) / 2 * r.height]; });
  await page.mouse.move(mid[0], mid[1]); await page.mouse.down(); await page.mouse.move(mid[0], mid[1] + box.h * .1, { steps: 5 }); await page.mouse.up();
  const g2 = await page.evaluate(() => +curMask().y0.toFixed(2));
  ok(Math.abs(g2 - (g1[1] + .1)) < .03, `拖中間點整條往下移 y0 ${g1[1]} → ${g2}`);
  await page.keyboard.press('o'); const shown = await page.evaluate(() => maskShow); await page.keyboard.press('o');
  ok(shown === false, 'O 鍵切換紅色範圍');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => !maskEditing() && getComputedStyle(maskOv).display === 'none'), 'Esc 完成編輯');

  /* 放射狀：Shift 拖出正圓、反轉、羽化 */
  await page.click('#maskPanel [data-add="radial"]');
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.w * .3, box.y + box.h * .62); await page.mouse.down();
  await page.mouse.move(box.x + box.w * .42, box.y + box.h * .62, { steps: 6 }); await page.mouse.up();
  await page.keyboard.up('Shift');
  const rg = await page.evaluate(() => { const m = curMask(); return [m.rx * cv.width, m.ry * cv.height]; });
  ok(Math.abs(rg[0] - rg[1]) < 3, `Shift 拖出正圓（半徑 ${rg.map(v => v.toFixed(0)).join(' / ')} px）`);
  await page.evaluate(() => { const r = document.querySelectorAll('#mkSliders input')[0]; r.value = 60; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await new Promise(r => setTimeout(r, 400));
  await page.screenshot({ path: SHOTS + '/m2_放射狀.png' });
  await page.keyboard.press('Escape');

  /* 筆刷：塗一筆、Alt 擦一段 */
  await page.click('#maskPanel [data-add="brush"]');
  await page.mouse.move(box.x + box.w * .15, box.y + box.h * .85); await page.mouse.down();
  await page.mouse.move(box.x + box.w * .85, box.y + box.h * .85, { steps: 25 }); await page.mouse.up();
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + box.w * .6, box.y + box.h * .85); await page.mouse.down();
  await page.mouse.move(box.x + box.w * .9, box.y + box.h * .85, { steps: 10 }); await page.mouse.up();
  await page.keyboard.up('Alt');
  const bs = await page.evaluate(() => curMask().strokes.map(s => [s.erase, s.pts.length]));
  ok(bs.length === 2 && !bs[0][0] && bs[1][0] && bs[0][1] > 5, `筆刷：一筆塗（${bs[0] && bs[0][1]} 點）＋一筆 Alt 擦`);
  await page.keyboard.press(']'); const sz = await page.evaluate(() => curMask().size);
  ok(sz > 8, `] 鍵筆刷變大 → ${sz}%`);
  await page.mouse.move(box.x + box.w * .4, box.y + box.h * .5);
  await new Promise(r => setTimeout(r, 400));
  await page.screenshot({ path: SHOTS + '/m3_筆刷.png' });
  const nm = await page.evaluate(() => curMasks().length);
  await page.keyboard.press('Escape');

  /* 換照片：遮罩跟著照片、第二張沒有遮罩 */
  await page.keyboard.press('ArrowRight');
  const other = await page.evaluate(() => [currentIdx, (cur().settings.masks || []).length, document.querySelectorAll('#mkList .mk-row').length]);
  await page.keyboard.press('ArrowLeft');
  const back = await page.evaluate(() => [currentIdx, curMasks().length, document.querySelectorAll('#mkList .mk-row').length]);
  ok(nm === 3 && other[1] === 0 && other[2] === 0 && back[1] === 3 && back[2] === 3, `遮罩跟著照片走（第 1 張 ${back[1]} 個、第 2 張 ${other[1]} 個）`);
  /* 套用到全部：不會把遮罩帶過去 */
  await page.evaluate(() => $('applyAll').click());
  ok(await page.evaluate(() => !(photos[1].settings.masks || []).length), '「套用全部」不帶遮罩');
  /* 下載：有遮罩不能走原檔直出 */
  ok(await page.evaluate(() => !isNoOp(cur().settings)), '有遮罩時下載會重新算圖（不是原檔直出）');
  /* 半解析拖曳路徑也正常 */
  const lowOk = await page.evaluate(async () => { _fullMs = 1e9; markInteract(); render(); const w = cv.width; await new Promise(r => setTimeout(r, 300)); return w === previewOriginalCanvas.width; });
  ok(lowOk, '拖曳中半解析預覽＋遮罩：畫面尺寸正確');
  await page.screenshot({ path: SHOTS + '/m4_完成.png' });

  ok(errs.length === 0, '頁面沒有錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  console.log(fails ? `\n${fails} 項失敗` : '\n全部通過');
  await br.close(); srv.close();
})().catch(e => { console.error('測試中斷：', e); process.exit(1); });
