/* 手機版「每個功能都真的有作用」總檢查（模擬 iPhone）
   每個控制項：實際操作 → 數值有沒有變、預覽畫面有沒有變、下載輸出有沒有變、歸零能不能回到原樣
   node mobile_feature_test.js <repo> <截圖資料夾> */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8941);
let fails = 0; const rows = [];
const ok = (c, msg) => { console.log((c ? '✔ ' : '✘ ') + msg); if (!c) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 600000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await br.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto('http://localhost:8941/filmlab/', { waitUntil: 'load' }); await page.bringToFront();
  const center = sel => page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  /* 真的用手指點：先捲到看得到，確認那個位置真的是這顆按鈕（沒被擋住）才點 */
  const tap = async sel => {
    await page.$eval(sel, e => e.scrollIntoView({ block: 'nearest', inline: 'center' })); await wait(120);
    const b = await center(sel);
    const hit = await page.evaluate((sel, x, y) => { const e = document.querySelector(sel), h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h)); }, sel, b[0], b[1]);
    if (!hit) { ok(false, `按不到（被擋住或看不到）：${sel}`); return false; }
    await page.touchscreen.tap(b[0], b[1]); await wait(250); return true;
  };
  const settle = () => page.evaluate(() => __T.settle());

  /* ── 測試照片：色相環＋灰階＋膚色＋細紋理＋亮點，讓每種調整都有東西可以改 ── */
  await page.evaluate(async () => {
    const mk = async (w, h, k) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      for (let i = 0; i < w; i++) { const g = x.createLinearGradient(0, 0, 0, h * .45); g.addColorStop(0, `hsl(${i / w * 360},90%,30%)`); g.addColorStop(.5, `hsl(${i / w * 360},80%,55%)`); g.addColorStop(1, `hsl(${i / w * 360},45%,85%)`); x.fillStyle = g; x.fillRect(i, 0, 1, h * .45); }
      const gr = x.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff'); x.fillStyle = gr; x.fillRect(0, h * .45, w, h * .15);
      x.fillStyle = '#d9a184'; x.fillRect(0, h * .6, w * .3, h * .4);
      x.fillStyle = '#6b8fb0'; x.fillRect(w * .3, h * .6, w * .3, h * .4);
      for (let y = h * .6; y < h; y += 4) for (let i = w * .6; i < w; i += 4) { const v = ((i * 7 + y * 13 + k * 5) % 23) * 9; x.fillStyle = `rgb(${v},${v * .9},${v * .8})`; x.fillRect(i, y, 4, 4); }
      x.fillStyle = '#fff'; x.beginPath(); x.arc(w * .8, h * .8, h * .06, 0, 7); x.fill();
      return new Promise(r => c.toBlob(b => r(new File([b], `t${k}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', .95));
    };
    const dt = new DataTransfer(); dt.items.add(await mk(1500, 1000, 0)); dt.items.add(await mk(1500, 1000, 1));
    fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction('photos.length===2 && cv.width>0', { timeout: 60000 });
  /* 等 LUT 包載完 */
  await page.waitForFunction('typeof currentLutCategory!=="undefined" && currentLutCategory!==null', { timeout: 120000 }).catch(() => {});   /* 整包載完才會設分類 */
  await page.evaluate(() => {
    window.__T = {
      async settle() {
        for (let i = 0; i < 300; i++) { await new Promise(r => requestAnimationFrame(r)); if (!interacting && !renderQueued) break; }
        await new Promise(r => setTimeout(r, 40)); await new Promise(r => requestAnimationFrame(r));
      },
      snap() { return { w: cv.width, h: cv.height, d: new Uint8ClampedArray(ctx.getImageData(0, 0, cv.width, cv.height).data) }; },
      exp() { const c = renderFullCanvas(cur(), currentIdx + 1); return { w: c.width, h: c.height, d: new Uint8ClampedArray(c.getContext('2d').getImageData(0, 0, c.width, c.height).data) }; },
      /* 明顯變了（RGB 差加起來 >40）的像素佔多少：灰塵這種點點效果，平均差很小但點點很清楚 */
      changed(a, b) { let n = 0; for (let i = 0; i < a.d.length; i += 4) if (Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]) > 40) n++; return n / (a.d.length / 4); },
      diff(a, b) { if (a.w !== b.w || a.h !== b.h) return 999; let s = 0; for (let i = 0; i < a.d.length; i += 4) s += Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]); return s / (a.d.length / 4 * 3); },
      /* 在刻度尺上慢慢撥（不甩） */
      async swipe(ruler, dx) {
        const b = ruler.getBoundingClientRect(), x0 = b.left + b.width / 2, y = b.top + b.height / 2, id = 91;
        const ev = (t, x) => ruler.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true }));
        ev('pointerdown', x0);
        for (let i = 1; i <= 20; i++) { ev('pointermove', x0 + dx * i / 20); await new Promise(r => setTimeout(r, 16)); }
        await new Promise(r => setTimeout(r, 140)); ev('pointerup', x0 + dx);
        window.dispatchEvent(new PointerEvent('pointerup', { pointerId: id }));
      },
      /* 一組轉盤裡每個圓圈都試：選 → 撥 → 看數值/預覽/輸出 → 連點兩下歸零 → 看有沒有回原樣 */
      async dialSweep(dialEl, tag, withExport) {
        const D = DIALS.find(d => d.el === dialEl), out = [];
        const chips = [...dialEl.querySelectorAll('.dial-chip')], ruler = dialEl.querySelector('.dial-ruler');
        for (let i = 0; i < D.items.length; i++) {
          const it = D.items[i];
          if (chips[i] && D.sel !== i) chips[i].click();
          await new Promise(r => setTimeout(r, 420)); await this.settle();
          const a = this.snap(), ea = withExport ? this.exp() : null, v0 = +it.input.value;
          const mn = +it.input.min, mx = +it.input.max;
          const dx = (v0 - mn) > (mx - v0) ? 110 : -110;          /* 往離比較遠的那一端撥 */
          await this.swipe(ruler, dx); await this.settle();
          const v1 = +it.input.value, b = this.snap(), eb = withExport ? this.exp() : null;
          const shown = (chips[i] ? chips[i].querySelector('b').textContent : dialEl.querySelector('.dial-label b').textContent);
          /* 歸零：單一轉盤沒有圓圈，用 item.reset */
          if (chips[i]) { chips[i].click(); await new Promise(r => setTimeout(r, 60)); chips[i].click(); } else it.reset();
          await this.settle();
          const v2 = +it.input.value, c = this.snap(), prev = this.diff(a, b);
          /* 撥一小段看不出來的，再直接拉到最遠那端確認是「效果小」還是「壞掉」 */
          let strong = null, far = null;
          if (prev < 0.15) {
            const s0 = this.snap(); far = dx < 0 ? mx : mn;
            it.input.value = far; it.input.dispatchEvent(new Event('input', { bubbles: true })); it.input.dispatchEvent(new Event('change', { bubbles: true }));
            await this.settle(); const s1 = this.snap(); strong = this.diff(s0, s1); var strongPix = this.changed(s0, s1);
            it.input.value = v2; it.input.dispatchEvent(new Event('input', { bubbles: true })); it.input.dispatchEvent(new Event('change', { bubbles: true }));
            await this.settle();
          }
          out.push({ tag, name: it.name, v0, v1, v2, shown, prev, exp: withExport ? this.diff(ea, eb) : null, back: this.diff(a, c), strong, far, strongPix: strong == null ? null : strongPix });
          await new Promise(r => setTimeout(r, 420));
        }
        return out;
      }
    };
  });
  await settle();
  /* 灰塵/漏光的位置跟著照片的亂數種子走：固定下來，「拉到最大差多少」才不會每次跑都不一樣 */
  await page.evaluate(() => photos.forEach(p => p.seed = 1)); await settle();
  const o0 = await page.evaluate(() => ({ film: curSettings().filmId, noop: isNoOp(curSettings()), strip: getComputedStyle(strip).display, rm: getComputedStyle($('photoRm')).display, label: $('activeTagName').textContent }));
  ok(o0.film === 'none' && o0.noop && o0.label === '原圖', `新照片先保留原圖、不套濾鏡（${o0.film}／${o0.label}）`);
  ok(o0.strip === 'block' && o0.rm === 'flex', `兩張照片：有縮圖列可以切換、照片右上角有 ✕（縮圖列 ${o0.strip}、✕ ${o0.rm}）`);
  const info = await page.evaluate(() => ({ films: allFilms().length, luts: LUTS.length, gpu: GPU.ok, cv: [cv.width, cv.height] }));
  console.log(`濾鏡 ${info.films} 支（LUT ${info.luts}）· GPU ${info.gpu} · 預覽 ${info.cv}`);

  const report = (list, opts = {}) => {
    for (const r of list) {
      const big = r.strong != null && (r.strong > 0.15 || r.strongPix > 0.002);
      const valOK = r.v1 !== r.v0, prevOK = r.prev > 0.15 || big, expOK = r.exp == null || r.exp > 0.15 || big, backOK = (r.v2 === r.v0 && r.back < 0.6) || (opts.resetTo0 && r.v2 === 0);
      const good = valOK && prevOK && expOK && backOK;
      const note = opts.expectNone && opts.expectNone(r) ? '（預期不變）' : '';
      const line = `${r.tag}｜${r.name}：${r.v0}→${r.v1}（圈內 ${r.shown}）預覽差 ${r.prev.toFixed(2)}` + (r.exp != null ? `、輸出差 ${r.exp.toFixed(2)}` : '') + `｜歸零→${r.v2} 回原樣差 ${r.back.toFixed(2)}` + (r.strong != null ? `｜拉到 ${r.far} 時差 ${r.strong.toFixed(2)}（明顯變的像素 ${(r.strongPix * 100).toFixed(2)}%）` : '');
      rows.push({ ...r, good });
      if (note) console.log('・ ' + line + note); else ok(good, line);
    }
  };

  /* ════ 1. 濾鏡：每一支都點一次 ════ */
  await tap('#mobileTabbar button[data-tab="film"]');
  const filmRes = await page.evaluate(async () => {
    const res = []; let prev = __T.snap();
    const cats = LUT_CATEGORIES.map(c => c.name);
    const visit = async () => {
      for (const b of [...document.querySelectorAll('#films .film:not(.ai)')]) {   /* AI 富士調色卡另外測（mobile_fujiai_test） */
        const id = b.dataset.id; if (res.some(r => r.id === id)) continue;
        b.click(); await __T.settle();
        const s = __T.snap(), d = __T.diff(prev, s); prev = s;
        res.push({ id, name: b.querySelector('.name').textContent, active: curSettings().filmId === id, d });
      }
    };
    if (cats.length) for (const c of cats) { currentLutCategory = c; renderFilms(); await visit(); } else await visit();
    return res;
  });
  const badFilm = filmRes.filter((r, i) => !r.active || (i > 0 && r.d < 0.1));   /* 第一支本來就是目前的濾鏡 */
  ok(badFilm.length === 0, `濾鏡 ${filmRes.length} 支逐一點選，每支都換得過去且畫面有變` + (badFilm.length ? '；沒變的：' + badFilm.map(r => `${r.name}(${r.d.toFixed(2)})`).join('、') : ''));
  await page.evaluate(async () => { document.querySelector('#films .film[data-id="okinawa"]') || (currentLutCategory = null, renderFilms()); selectFilm('okinawa'); await __T.settle(); });

  /* ════ 2. 調整：每個轉盤 ════ */
  await tap('#mobileTabbar button[data-tab="adjust"]');
  report(await page.evaluate(() => __T.dialSweep(document.querySelector('#mAdjust .dial'), '調整', true)));
  const dice = await page.evaluate(async () => {
    const chips = [...document.querySelectorAll('#mAdjust .dial-chip')], btn = document.querySelector('#mAdjust .dial-dice');
    chips[0].click(); await new Promise(r => setTimeout(r, 420)); const hidden = getComputedStyle(btn).display === 'none';
    const st = curSettings(); st.opts.leak = 60; st.opts.dust = 60; queueRender(); await __T.settle();
    chips.find(c => c.textContent.includes('漏光')).click(); await new Promise(r => setTimeout(r, 50)); const shown = getComputedStyle(btn).display !== 'none';
    const a = __T.snap(), s0 = cur().seed; btn.click(); await __T.settle(); const d = __T.diff(a, __T.snap());
    const f = makeSettings(st.filmId).opts; st.opts.leak = f.leak; st.opts.dust = f.dust; loadSettingsToPanel(st); queueRender(); await __T.settle();
    chips[0].click(); await new Promise(r => setTimeout(r, 420));
    return { hidden, shown, d, changed: cur().seed !== s0 };
  });
  ok(dice.hidden && dice.shown && dice.changed && dice.d > 0.15, `🎲 換一組樣式：選漏光/灰塵才出現，點了漏光灰塵位置換掉（差 ${dice.d.toFixed(2)}）`);

  /* ════ 3. 調色 ════ */
  await tap('#mobileTabbar button[data-tab="grade"]');
  await tap('#grSeg button[data-sub="light"]');
  report(await page.evaluate(() => __T.dialSweep(document.querySelector('#grLight .dial'), '調色・光線', true)));
  await tap('#grSeg button[data-sub="detail"]');
  report(await page.evaluate(() => __T.dialSweep(document.querySelector('#grDetail .dial'), '調色・細節', true)));
  await tap('#grSeg button[data-sub="mix"]');
  for (let k = 0; k < 8; k++) {
    await tap(`#grDots .g-dot:nth-child(${k + 1})`);
    const band = await page.evaluate(() => document.querySelector('#grMix .g-band').textContent);
    report(await page.evaluate(b => __T.dialSweep(document.querySelector('#grMix .dial'), '混色・' + b, false), band));
  }
  await tap('#grSeg button[data-sub="cg"]');
  for (const z of ['sh', 'mid', 'hi']) {
    await tap(`#grZone button[data-z="${z}"]`);
    const zn = { sh: '陰影', mid: '中間調', hi: '亮部' }[z];
    report(await page.evaluate(z => __T.dialSweep(document.querySelector('#grCg .dial'), '分級・' + z, false), zn),
      { expectNone: r => ['色相', '混合', '平衡'].includes(r.name) && r.prev < 0.15 });   /* 三區飽和度/明度都是 0 時，色相／混合／平衡本來就沒效果 */
  }
  /* 分級：先把陰影飽和度拉上去，色相／混合／平衡才看得出來 */
  await tap('#grZone button[data-z="sh"]');
  const cgHue = await page.evaluate(async () => {
    const g = G(curSettings()); g.cg.sh[1] = 60; g.cg.hi[1] = 40; g.cg.hi[0] = 50; __syncGrade && __syncGrade(); queueRender(); await __T.settle(); refreshDials();
    const all = await __T.dialSweep(document.querySelector('#grCg .dial'), '分級（陰影飽和度 60 時）', false);
    g.cg.sh[1] = 0; g.cg.hi[1] = 0; g.cg.hi[0] = 45; __syncGrade && __syncGrade(); queueRender(); await __T.settle();
    return all.filter(r => ['色相', '混合', '平衡'].includes(r.name));
  });
  report(cgHue);
  /* 色輪：真的用手指在輪上拖（setPointerCapture 要真的觸控才行） */
  await page.$eval('#wheelCv', e => e.scrollIntoView({ block: 'center' })); await wait(200);
  const wb = await page.$eval('#wheelCv', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  const w0 = await page.evaluate(() => { window.__wa = __T.snap(); return 0; });
  await page.touchscreen.touchStart(wb[0] + wb[2] * .5, wb[1] + wb[3] * .5);
  for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(wb[0] + wb[2] * (.5 + .03 * i), wb[1] + wb[3] * (.5 - .02 * i)); await wait(20); }
  await page.touchscreen.touchEnd(); await settle();
  const wheel = await page.evaluate(() => ({ v: G(curSettings()).cg.sh.slice(), d: __T.diff(__wa, __T.snap()), ring: document.querySelector('#grCg .dial-chip:nth-child(2) b').textContent }));
  ok(wheel.v[1] > 0 && wheel.d > 0.15, `色輪拖曳 → 陰影 色相 ${wheel.v[0]} 飽和度 ${wheel.v[1]}，預覽差 ${wheel.d.toFixed(2)}，轉盤圓圈顯示飽和度 ${wheel.ring}`);
  ok(wheel.ring === String(wheel.v[1]), '拖色輪後轉盤上的數字跟著更新');
  await page.evaluate(async () => { const g = G(curSettings()); g.cg.sh = [220, 0, 0]; __syncGrade && __syncGrade(); queueRender(); await __T.settle(); });
  /* 曲線 */
  await tap('#grSeg button[data-sub="curve"]');
  const curveRes = [];
  for (const ch of ['rgb', 'r', 'g', 'b']) {
    await tap(`#grChan button[data-ch="${ch}"]`); await tap('#curveReset'); await settle();
    await page.$eval('#curveCv', e => e.scrollIntoView({ block: 'center' })); await wait(200);
    const cb = await page.$eval('#curveCv', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
    await page.evaluate(() => { window.__ca = __T.snap(); });
    await page.touchscreen.touchStart(cb[0] + cb[2] * .5, cb[1] + cb[3] * .5);
    for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(cb[0] + cb[2] * .5, cb[1] + cb[3] * (.5 - .025 * i)); await wait(20); }
    await page.touchscreen.touchEnd(); await settle();
    const r = await page.evaluate(ch => ({ ch, d: __T.diff(__ca, __T.snap()), pts: G(curSettings()).curve[ch].length }), ch);
    await tap('#curveReset'); await settle();
    r.back = await page.evaluate(() => __T.diff(__ca, __T.snap()));
    curveRes.push(r);
  }
  for (const r of curveRes) ok(r.pts === 3 && r.d > 0.15 && r.back < 0.6, `曲線 ${r.ch}：中間拖上去 → 點數 ${r.pts}，預覽差 ${r.d.toFixed(2)}；重設回原樣差 ${r.back.toFixed(2)}`);
  const quick = await page.evaluate(async () => {
    const out = []; $('curveReset').click();
    for (const q of ['fade', 'scurve', 'matte']) { ['rgb', 'r', 'g', 'b'].forEach(k => G(curSettings()).curve[k] = [[0, 0], [255, 255]]); queueRender(); await __T.settle(); const a = __T.snap(); document.querySelector(`[data-quick="${q}"]`).click(); await __T.settle(); out.push({ q, d: __T.diff(a, __T.snap()) }); }
    return out;
  });
  for (const r of quick) ok(r.d > 0.15, `曲線快速「${r.q}」預覽差 ${r.d.toFixed(2)}`);
  const resetAll = await page.evaluate(async () => {
    const g = G(curSettings()); g.hi = 40; g.clar = 30; g.hsl.blue[1] = 50; queueRender(); await __T.settle();
    const a = __T.snap(); $('gradeResetAll').click(); await __T.settle();
    const g2 = G(curSettings());
    return { d: __T.diff(a, __T.snap()), clean: !g2.hi && !g2.clar && !g2.hsl.blue[1] && ['rgb', 'r', 'g', 'b'].every(k => curveIsIdentity(g2.curve[k])) };
  });
  ok(resetAll.clean && resetAll.d > 0.15, `全部調色重設：數值全歸零、畫面變回（差 ${resetAll.d.toFixed(2)}）`);

  /* ════ 4. 裁切 ════ */
  await tap('#mobileTabbar button[data-tab="crop"]');
  report(await page.evaluate(() => __T.dialSweep(document.querySelector('.tab-panel[data-tab="crop"] .dial'), '裁切', true)));
  for (const [v, ar] of [['1:1', 1], ['4:5', .8], ['3:2', 1.5], ['16:9', 16 / 9], ['orig', 1.5]]) {
    await page.select('#cropAspect', v); await settle();
    const r = await page.evaluate(() => [cv.width, cv.height]);
    ok(Math.abs(r[0] / r[1] - ar) < .02, `比例 ${v} → 預覽 ${r[0]}×${r[1]}`);
  }
  const r0 = await page.evaluate(() => [cv.width, cv.height]);
  await tap('#rot90Btn'); await settle();
  const r1 = await page.evaluate(() => [cv.width, cv.height]);
  ok(r1[0] === r0[1] && r1[1] === r0[0], `轉 90° → ${r0} 變 ${r1}`);
  for (let i = 0; i < 3; i++) { await tap('#rot90Btn'); } await settle();

  /* ════ 5. 局部遮罩：調整轉盤＋工具轉盤 ════ */
  await tap('#mobileTabbar button[data-tab="mask"]');
  for (const type of ['radial', 'linear', 'brush']) {
    await tap(`#mkHome [data-add="${type}"]`);
    if (type === 'brush') {   /* 先畫一筆 */
      await page.evaluate(async () => {
        const r = cv.getBoundingClientRect(), o = $('maskOv');
        const ev = (t, x, y) => o.dispatchEvent(new PointerEvent(t, { pointerId: 94, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
        ev('pointerdown', r.left + r.width * .58, r.top + r.height * .82);   /* 畫在有紋理的暗部，陰影/清晰度才有東西可調 */
        for (let i = 1; i <= 15; i++) { ev('pointermove', r.left + r.width * (.58 + .025 * i), r.top + r.height * .82); await new Promise(q => setTimeout(q, 16)); }
        ev('pointerup', 0, 0); await __T.settle();
      });
    } else if (type === 'linear') {
      await page.evaluate(async () => { maskSeg = 'adj'; syncMaskPanel(); await __T.settle(); });
    } else await page.evaluate(async () => { maskSeg = 'adj'; syncMaskPanel(); await __T.settle(); });
    await page.evaluate(async () => { maskSeg = 'adj'; syncMaskPanel(); await __T.settle(); });
    report(await page.evaluate(t => __T.dialSweep(document.querySelector('#mkSliders .dial'), '局部' + t, true), type), { resetTo0: true });   /* 新遮罩預設曝光 ±20，連點兩下歸 0 */
    /* 範圍工具：先給一點曝光，羽化／大小才看得出差別 */
    const tools = await page.evaluate(async () => {
      curMask().adj.exp = 60; maskSeg = 'area'; maskShow = false; syncMaskPanel(); queueRender(); await __T.settle();
      const d = document.querySelector('#mkTools .dial'); if (!d) return [];
      return __T.dialSweep(d, '局部範圍', false);
    });
    report(tools, { expectNone: r => (/大小|流量|濃度/.test(r.name)) && r.prev < 0.15 });   /* 筆刷大小／流量只影響之後畫的筆 */
    await page.evaluate(async () => { maskShow = true; $('mkInvert').checked = false; });
    const inv = await page.evaluate(async () => { const a = __T.snap(); $('mkInvert').click(); await __T.settle(); const d = __T.diff(a, __T.snap()); $('mkInvert').click(); await __T.settle(); return d; });
    ok(inv > 0.15, `局部${type}：反轉範圍 → 預覽差 ${inv.toFixed(2)}`);
    await tap('#mkDel'); await settle();
  }
  /* 筆刷大小／流量：改了之後新畫的筆要不一樣 */
  const brushNew = await page.evaluate(async () => {
    addMask('brush'); maskSeg = 'area'; syncMaskPanel(); curMask().adj.exp = 60; await __T.settle();
    const draw = async y => { const r = cv.getBoundingClientRect(), o = $('maskOv');
      const ev = (t, x, yy) => o.dispatchEvent(new PointerEvent(t, { pointerId: 95, pointerType: 'touch', clientX: x, clientY: yy, bubbles: true }));
      ev('pointerdown', r.left + r.width * .2, r.top + r.height * y); for (let i = 1; i <= 10; i++) { ev('pointermove', r.left + r.width * (.2 + .05 * i), r.top + r.height * y); await new Promise(q => setTimeout(q, 16)); } ev('pointerup', 0, 0); await __T.settle(); };
    await draw(.3); const m = curMask(); const s1 = m.strokes[0] && m.strokes[0].r;
    m.size = 25; await draw(.7); const s2 = m.strokes[1] && m.strokes[1].r;
    const res = { s1, s2, n: m.strokes.length }; deleteMask(maskSel); await __T.settle(); return res;
  });
  ok(brushNew.n === 2 && brushNew.s2 > brushNew.s1, `筆刷大小改大後新畫的筆比較粗（${brushNew.s1?.toFixed?.(3)} → ${brushNew.s2?.toFixed?.(3)}）`);
  await tap('#mobileTabbar button[data-tab="film"]');

  /* ════ 6. 邊框與日期 ════ */
  await tap('#mobileTabbar button[data-tab="frame"]');
  const frameRes = await page.evaluate(async () => {
    const out = [], sel = $('frameSel'), set = async (el, v, evn) => { el.value = v; el.dispatchEvent(new Event(evn || 'change')); await __T.settle(); };
    for (const f of ['film35', 'slide', 'polaroid', 'white', 'black', 'none']) {
      const a = __T.snap(), ea = __T.exp(); await set(sel, f); const b = __T.snap(), eb = __T.exp();
      out.push({ name: '邊框 ' + f, prev: __T.diff(a, b), exp: __T.diff(ea, eb) });
    }
    const one = async (name, fn) => { const a = __T.snap(), ea = __T.exp(); await fn(); out.push({ name, prev: __T.diff(a, __T.snap()), exp: __T.diff(ea, __T.exp()) }); };
    await set(sel, 'polaroid');
    await one('拍立得文字', () => set($('frameText'), '沖繩 2026', 'input'));
    await one('字型 楷體', () => set($('capFont'), 'mono'));
    await one('對齊 靠左', () => set($('capAlign'), 'left'));
    await one('文字顏色', () => set($('textColor'), '#2050c0', 'input'));
    await one('文字顏色「預設」', async () => { $('textColorReset').click(); await __T.settle(); });
    await set(sel, 'film35');
    await one('底片框文字', () => set($('frameText'), 'KODAK TEST', 'input'));
    await one('編號 不顯示', () => set($('frameNoSel'), 'off'));
    await set(sel, 'slide');
    await one('正片框文字', () => set($('frameText'), 'SLIDE TEST', 'input'));
    await set(sel, 'none');
    await one('日期戳章 開', async () => { $('dateOn').click(); await __T.settle(); });
    await one('日期文字', () => set($('dateText'), "'88 8 8", 'input'));
    await one('日期戳章 關', async () => { $('dateOn').click(); await __T.settle(); });
    return out;
  });
  for (const r of frameRes) ok(r.prev > 0.02 && r.exp > 0.02, `${r.name}：預覽差 ${r.prev.toFixed(3)}、輸出差 ${r.exp.toFixed(3)}`);
  const vis = await page.evaluate(async () => { const s = $('frameSel'); const res = {}; for (const f of ['film35', 'slide', 'polaroid', 'white']) { s.value = f; s.dispatchEvent(new Event('change')); res[f] = ['frameTextRow', 'capStyleRow', 'frameNoRow', 'textColorRow'].filter(id => $(id).style.display !== 'none').join(','); } s.value = 'none'; s.dispatchEvent(new Event('change')); await __T.settle(); return res; });
  console.log('  各邊框顯示的選項：' + JSON.stringify(vis));
  await page.screenshot({ path: SHOTS + '/f6_邊框.png' });

  /* ════ 7. 對比、按住看原圖、總覽牆 ════ */
  const cmp = await page.evaluate(async () => { const a = __T.snap(); $('topCompare').click(); await __T.settle(); const d = __T.diff(a, __T.snap()), on = compareOn; $('topCompare').click(); await __T.settle(); return { d, on, off: !compareOn, back: __T.diff(a, __T.snap()) }; });
  ok(cmp.on && cmp.d > 0.15 && cmp.off && cmp.back < 0.6, `上方 ⇆ 對比：開（差 ${cmp.d.toFixed(2)}）、關（回原樣 ${cmp.back.toFixed(2)}）`);
  const hold = await page.evaluate(async () => {
    const a = __T.snap(), r = cv.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 96, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    await new Promise(q => setTimeout(q, 100));
    const o = ctx.getImageData(0, 0, cv.width, cv.height).data, src = previewOriginalCanvas.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let s = 0; for (let i = 0; i < o.length; i += 4) s += Math.abs(o[i] - src[i]); const isOrig = s / (o.length / 4) < 1, badge = getComputedStyle(origBadge).display !== 'none';
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 96 })); await __T.settle();
    return { isOrig, badge, back: __T.diff(a, __T.snap()) };
  });
  ok(hold.isOrig && hold.badge && hold.back < 0.6, `按住照片 → 顯示原圖＋ORIGINAL 標籤，放開回來（差 ${hold.back.toFixed(2)}）`);
  await tap('#topGallery'); await page.waitForFunction(() => document.querySelectorAll('#galleryGrid .g-item').length >= allFilms().length, { timeout: 120000 });
  const gal = await page.evaluate(async () => { const all = allFilms().length, n = document.querySelectorAll('#galleryGrid .g-item').length; const it = document.querySelectorAll('#galleryGrid .g-item')[3]; const nm = it.querySelector('.g-name').textContent; it.click(); await __T.settle(); return { all, n, nm, open: $('galleryModal').classList.contains('on'), now: findFilm(curSettings().filmId).name }; });
  ok(gal.n === gal.all && !gal.open && gal.now === gal.nm, `總覽牆 ${gal.n} 張縮圖（共 ${gal.all} 支），點「${gal.nm}」→ 現在是「${gal.now}」、視窗${gal.open ? '還開著' : '已關'}`);
  await page.evaluate(async () => { selectFilm('okinawa'); await __T.settle(); });

  /* ════ 8. 存預設／還原 ════ */
  await tap('#mobileTabbar button[data-tab="adjust"]');
  const def = await page.evaluate(async () => {
    const st = curSettings(); st.opts.grain = 77; loadSettingsToPanel(st);
    $('saveDefBtn').click(); selectFilm('expired'); selectFilm('okinawa'); const kept = curSettings().opts.grain;
    $('resetDefBtn').click(); const factory = curSettings().opts.grain; await __T.settle();
    return { kept, factory, ring: [...document.querySelectorAll('#mAdjust .dial-chip')].find(b => b.textContent.includes('顆粒')).querySelector('b').textContent };
  });
  ok(def.kept === 77 && def.factory !== 77, `存預設：換濾鏡再換回來顆粒還是 ${def.kept}；還原 → ${def.factory}`);
  ok(def.ring === String(def.factory), `還原後轉盤圓圈也跟著更新（${def.ring}）`);

  /* ════ 9. 換照片時轉盤跟著換、套用全部、勾選套用、設定碼 ════ */
  const sw = await page.evaluate(async () => {
    const st = curSettings(); st.opts.exp = 20; loadSettingsToPanel(st); queueRender(); await __T.settle();
    selectPhoto(1); await __T.settle(); refreshDials();
    const ringB = [...document.querySelectorAll('#mAdjust .dial-chip')].find(b => b.textContent.includes('曝光')).querySelector('b').textContent;
    selectPhoto(0); await __T.settle(); refreshDials();
    const ringA = [...document.querySelectorAll('#mAdjust .dial-chip')].find(b => b.textContent.includes('曝光')).querySelector('b').textContent;
    return { ringA, ringB, b: photos[1].settings.opts.exp };
  });
  ok(sw.ringA === '20' && sw.ringB === String(sw.b), `換照片轉盤跟著換：第 1 張曝光 ${sw.ringA}、第 2 張 ${sw.ringB}`);
  await tap('#mobileTabbar button[data-tab="frame"]');
  await page.evaluate(() => document.querySelector('details.m-minor').open = true); await wait(200);
  await tap('#applyAll');
  ok(await page.evaluate(() => photos[1].settings.opts.exp === 20 && photos[1].settings.filmId === photos[0].settings.filmId), '套用全部 → 第 2 張也變成曝光 20');
  const ckVis = await page.evaluate(() => { const c = document.querySelector('.thumb .ck'), r = c.getBoundingClientRect(); return r.width > 0 && getComputedStyle(c).display !== 'none'; });
  ok(ckVis, '縮圖上的勾選框看得到（套用勾選用）');
  const code = await page.evaluate(async () => {
    selectPhoto(1); curSettings().opts.exp = 0; loadSettingsToPanel(curSettings()); selectPhoto(0);
    const st = curSettings(); st.opts.sat = -30; G(st).hi = 25; loadSettingsToPanel(st); updateCode(); const c = codeBox.value;
    selectPhoto(1); codeBox.value = c; $('applyCode').click(); await __T.settle();
    const b = photos[1].settings; return { ok: b.opts.sat === -30 && G(b).hi === 25 && b.opts.exp === 20 };
  });
  ok(code.ok, '設定碼：第 1 張的碼貼到第 2 張 → 飽和度／調色一起帶過去');

  /* ════ 10. 輸出 ════ */
  await tap('#mobileTabbar button[data-tab="export"]');
  await page.evaluate(() => { window.__dl = []; triggerDownload = (b, n) => window.__dl.push({ n, size: b.size, type: b.type }); });
  for (const q of ['0.93', 'png']) {
    await page.select('#outQ', q);
    await tap('#dlOne'); await page.waitForFunction(() => __dl.length > 0 && !dlOne.disabled, { timeout: 60000 });
    const d = await page.evaluate(() => __dl.pop());
    ok(d.size > 20000 && d.type === (q === 'png' ? 'image/png' : 'image/jpeg'), `下載目前這張（${q}）→ ${d.n}，${(d.size / 1024).toFixed(0)} KB ${d.type}`);
  }
  await page.select('#outQ', '0.93');
  await page.evaluate(() => { navigator.canShare = () => false; });
  await tap('#shareOne'); await page.waitForFunction(() => __dl.length > 0 && !shareOne.disabled, { timeout: 60000 });
  ok(true, `分享（這台不支援分享 → 改下載）：${(await page.evaluate(() => __dl.pop())).n}`);
  await tap('#dlAll'); await page.waitForFunction(() => __dl.length > 0 && !dlAll.disabled, { timeout: 120000 });
  const z = await page.evaluate(() => __dl.pop());
  ok(/\.zip$/.test(z.n) && z.size > 40000, `全部輸出 ZIP → ${z.n}，${(z.size / 1024).toFixed(0)} KB`);
  const noop = await page.evaluate(async () => { const st = curSettings(); const o = JSON.stringify(st); Object.assign(st, makeSettings(st.filmId)); st.opts.strength = 0; dlOne.click(); await new Promise(r => setTimeout(r, 400)); const d = __dl.pop(); return { same: d && d.size === cur().file.size }; });
  ok(noop.same, '濾鏡強度 0＋沒調整 → 下載直接給原始檔（不重壓縮）');

  /* ════ 11. 移除照片／加入更多 ════ */
  const rm = await page.evaluate(async () => { selectPhoto(0); await __T.settle(); const adj = !isNoOp(curSettings()); let asked = 0; const oc = window.confirm; window.confirm = () => (asked++, true); $('photoRm').click(); window.confirm = oc; await __T.settle(); return { n: photos.length, asked, adj, strip: getComputedStyle(strip).display }; });
  ok(rm.adj && rm.n === 1 && rm.asked === 1 && rm.strip === 'none', `照片右上角 ✕ 移除照片（有調整過先問一聲：問了 ${rm.asked} 次）→ 剩 ${rm.n} 張、縮圖列 ${rm.strip}`);
  ok(await page.evaluate(() => { let c = 0; const o = fileInput.click; fileInput.click = () => c++; $('addMore').click(); $('topAdd').click(); fileInput.click = o; return c === 2; }), '「加入更多照片」和上方「＋」都會開選照片');

  console.log(errs.length ? '頁面錯誤：\n  ' + errs.join('\n  ') : '頁面沒有錯誤');
  if (errs.length) fails++;
  fs.writeFileSync(path.join(SHOTS, 'feature_rows.json'), JSON.stringify(rows, null, 1));
  console.log(fails ? `\n✘ 有 ${fails} 項沒過` : '\n✔ 全部通過');
  await br.close(); srv.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
