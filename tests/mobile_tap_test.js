/* v8.7 手機版每顆按鈕「按得到、不被擋」檢查
   四種 iPhone 螢幕（17 Pro 是主要機型；加到主畫面的 App：上面狀態列不算畫面、下面有 Home 條）× 每個分頁、子頁、彈出視窗：
   - 找出畫面上所有能按的東西（按鈕、選單、勾選、轉盤、縮圖、濾鏡圓圈…）
   - 每顆在按鈕範圍內取 5×5 個點，用 elementFromPoint 看手指按下去是不是真的按到它（被別的東西蓋住就算擋住）
   - 要捲動才看得到的先捲過去再檢查；記下按鈕大小（Apple 建議至少 44×44）、跟隔壁按鈕的距離
   node mobile_tap_test.js <repo> <截圖資料夾>   → 截圖：紅框＝被擋住，橘框＝太小／太擠 */
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const [REPO, SHOTS] = process.argv.slice(2);
const PORT = 8941;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
/* 模擬 iPhone 安全區：把 env(safe-area-inset-*) 換成實際的數字（無頭瀏覽器沒有瀏海和 Home 條） */
const srv = http.createServer((q, r) => {
  const [p0, qs] = q.url.split('?'); let u = decodeURIComponent(p0); if (!u.startsWith('/filmlab/')) { r.writeHead(404); return r.end(); }
  let f = path.join(REPO, u.slice(9)); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' });
  if (f.endsWith('.html')) {
    const P = new URLSearchParams(qs || ''), sat = +(P.get('sat') || 0), sab = +(P.get('sab') || 0);
    let s = fs.readFileSync(f, 'utf8').replace(/env\(safe-area-inset-top,\s*0px\)/g, sat + 'px').replace(/env\(safe-area-inset-bottom,\s*0px\)/g, sab + 'px');
    return r.end(s);
  }
  fs.createReadStream(f).pipe(r);
}).listen(PORT);
const wait = ms => new Promise(r => setTimeout(r, ms));
/* 加到主畫面的 App：狀態列在網頁外面（沒有 black-translucent），所以高度扣掉狀態列、上方安全區 0；下面 Home 條 34 */
const DEVICES = [
  { name: 'iPhone SE', w: 375, h: 647, sat: 0, sab: 0 },
  { name: 'iPhone 14', w: 390, h: 797, sat: 0, sab: 34 },
  { name: 'iPhone 15 Pro Max', w: 430, h: 873, sat: 0, sab: 34 },
  { name: 'iPhone 17 Pro', w: 402, h: 812, sat: 0, sab: 34 },   // 402×874，扣掉動態島狀態列 62
];
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

/* ── 在頁面裡跑：找出所有能按的東西、檢查每一顆 ── */
function auditInPage(sab) {
  const VW = innerWidth, VH = innerHeight;
  const NATIVE = 'button,a[href],input:not([type=hidden]),select,textarea,summary';
  const shown = e => {
    if (!e.getClientRects().length) return false;
    for (let a = e; a && a.nodeType === 1; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; }
    const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1;
  };
  const ptr = e => /pointer|resize|grab/.test(getComputedStyle(e).cursor);
  let cands = [...document.querySelectorAll('body *')].filter(e => {
    if (e.matches('#cv,#maskOv,canvas#cv')) return false;
    if (e.matches(NATIVE)) return true;
    if (e.matches('.dial-ruler')) return true;
    return ptr(e) && !(e.parentElement && ptr(e.parentElement));
  }).filter(shown);
  /* 勾選框：用包著它的 label（手指按的是整行字） */
  cands = cands.map(e => { if (e.matches('input[type=checkbox],input[type=radio]')) { const l = e.closest('label') || (e.id && document.querySelector(`label[for="${e.id}"]`)); if (l && shown(l)) return l; } return e; });
  cands = [...new Set(cands)];
  /* 彈出視窗開著：只檢查視窗裡面的（後面的本來就該被蓋住） */
  const modal = [...document.querySelectorAll('.modal-mask.on')].pop();
  if (modal) cands = cands.filter(e => modal.contains(e));
  /* 按鈕裡面的字、圖示不另外算 */
  cands = cands.filter(e => !cands.some(a => a !== e && a.contains(e) && !e.matches(NATIVE)));
  const desc = e => {
    if (!e) return '（空白）';
    let s = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const t = (e.getAttribute('title') || e.textContent || e.value || '').replace(/\s+/g, ' ').trim().slice(0, 14);
    const d = e.dataset && (e.dataset.tab || e.dataset.sub || e.dataset.add || e.dataset.s || e.dataset.id || e.dataset.z || e.dataset.ch);
    return s + (d ? `[${d}]` : '') + (t ? ` 「${t}」` : '');
  };
  /* 看得到的範圍：跟畫面、每一層會裁切（overflow 不是 visible）的外框取交集 */
  const clip = e => {
    const r = e.getBoundingClientRect(); let L = r.left, T = r.top, R = r.right, B = r.bottom;
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const b = a.getBoundingClientRect();
        if (cs.overflowX !== 'visible') { L = Math.max(L, b.left); R = Math.min(R, b.right); }
        if (cs.overflowY !== 'visible') { T = Math.max(T, b.top); B = Math.min(B, b.bottom); } }
      if (cs.position === 'fixed') break;
    }
    L = Math.max(L, 0); T = Math.max(T, 0); R = Math.min(R, VW); B = Math.min(B, VH);
    return { r, L, T, R, B, w: Math.max(0, R - L), h: Math.max(0, B - T) };
  };
  const labelOf = e => e.closest('label');
  /* 圓角：四個角落在圓外面的點不算按鈕（圓形按鈕的角本來就按不到） */
  const inShape = (e, r, x, y) => {
    const cs = getComputedStyle(e), v = cs.borderTopLeftRadius;
    let rx = parseFloat(v) || 0, ry = rx;
    if (/%/.test(v)) { rx = rx / 100 * r.width; ry = parseFloat(v) / 100 * r.height; }
    rx = Math.min(rx, r.width / 2); ry = Math.min(ry, r.height / 2);
    if (rx < 2 || ry < 2) return true;
    const px = x - r.left, py = y - r.top;
    const cx = px < rx ? rx : (px > r.width - rx ? r.width - rx : null), cy = py < ry ? ry : (py > r.height - ry ? r.height - ry : null);
    if (cx === null || cy === null) return true;
    return ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 0.92;
  };
  const hits = (e, x, y) => { const h = document.elementFromPoint(x, y); if (!h) return [false, null];
    if (e.contains(h) || h.contains(e) && h.matches('label')) return [true, h];
    const l = labelOf(h); if (l && (l === e || l.contains(e))) return [true, h];
    if (h.matches('label') && h.htmlFor && document.getElementById(h.htmlFor) === e) return [true, h];
    return [false, h]; };
  const out = [];
  /* 先記下沒捲動時每顆的位置（算跟隔壁的距離、畫框用），檢查完把捲動位置還原 */
  const raw = new Map(cands.map(e => [e, clip(e)]));
  const scrollers = [...document.querySelectorAll('*')].filter(a => a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1).map(a => [a, a.scrollLeft, a.scrollTop]);
  const restore = () => { for (const [a, l, t] of scrollers) { a.scrollLeft = l; a.scrollTop = t; } };
  for (const e of cands) {
    let c = raw.get(e);
    const full = c.r.width * c.r.height;
    /* 被捲動容器切到：先捲過去（使用者也會這樣滑） */
    let moved = false;
    if (c.w * c.h < full * 0.98) { try { e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); moved = true; } catch (_) {} c = clip(e); }
    const visFrac = full ? (c.w * c.h) / full : 0;
    let ok = 0, n = 0; const block = new Map();
    let center = null;
    if (c.w > 2 && c.h > 2) {
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
        const x = c.L + 1 + (c.w - 2) * (i + 0.5) / 5, y = c.T + 1 + (c.h - 2) * (j + 0.5) / 5;
        if (!inShape(e, c.r, x, y)) continue;
        const [good, h] = hits(e, x, y); n++; if (good) ok++; else { const k = desc(h); block.set(k, (block.get(k) || 0) + 1); }
        if (i === 2 && j === 2) center = good;
      }
    }
    /* 實際手指範圍：有些按鈕用 ::after 往外加大可以按的範圍（外觀不變），往四邊探看看還按不按得到 */
    let ext = [0, 0, 0, 0];
    if (c.w > 2 && c.h > 2) {
      const mx = c.L + c.w / 2, my = c.T + c.h / 2;
      const probe = (dx, dy) => { let d = 0; for (let k = 1; k <= 20; k++) { const x = (dx < 0 ? c.L : dx > 0 ? c.R : mx) + dx * k, y = (dy < 0 ? c.T : dy > 0 ? c.B : my) + dy * k;
        if (x < 0 || y < 0 || x > VW || y > VH || !hits(e, x, y)[0]) break; d = k; } return d; };
      ext = [probe(-1, 0), probe(0, -1), probe(1, 0), probe(0, 1)];
    }
    const inHome = sab ? Math.max(0, Math.min(c.B, VH) - Math.max(c.T, VH - sab)) / Math.max(1, c.h) : 0;
    if (moved) restore();
    const r0 = raw.get(e);
    out.push({ el: desc(e), sel: e, L: c.L, T: c.T, w: c.w, h: c.h, ew: c.w + ext[0] + ext[2], eh: c.h + ext[1] + ext[3], L0: r0.L, T0: r0.T, w0: r0.w, h0: r0.h, fullW: c.r.width, fullH: c.r.height, visFrac, okFrac: n ? ok / n : 0, center, inHome,
      disabled: !!e.disabled, blockers: [...block.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).slice(0, 2) });
  }
  /* 跟隔壁按鈕的距離（手指 44px 的範圍內有別顆 → 容易按錯） */
  for (const a of out) {
    let gap = 1e9, who = '';
    if (a.w0 * a.h0 === 0) { a.gap = 1e9; a.near = ''; continue; }
    for (const b of out) { if (a === b || b.w0 * b.h0 === 0 || a.sel.contains(b.sel) || b.sel.contains(a.sel)) continue;
      const dx = Math.max(0, Math.max(a.L0, b.L0) - Math.min(a.L0 + a.w0, b.L0 + b.w0)), dy = Math.max(0, Math.max(a.T0, b.T0) - Math.min(a.T0 + a.h0, b.T0 + b.h0));
      const g = Math.hypot(dx, dy); if (g < gap) { gap = g; who = b.el; } }
    a.gap = gap; a.near = who;
  }
  return out.map(o => {
    const issues = [];
    const sev = [];
    if (o.w * o.h === 0) { issues.push('完全看不到（被裁掉／在畫面外）'); sev.push(3); }
    else {
      if (o.center === false || o.okFrac < 0.5) { issues.push(`被擋住：只有 ${Math.round(o.okFrac * 100)}% 按得到，擋住的是 ${o.blockers.join('、')}`); sev.push(3); }
      else if (o.okFrac < 0.95) { issues.push(`邊緣被擋 ${Math.round((1 - o.okFrac) * 100)}%（${o.blockers.join('、')}）`); sev.push(1); }
      if (o.visFrac < 0.6) { issues.push(`只露出 ${Math.round(o.visFrac * 100)}%`); sev.push(2); }
      if (o.inHome > 0.5) { issues.push(`有 ${Math.round(o.inHome * 100)}% 在 Home 條區域`); sev.push(2); }
      const m = Math.min(o.ew, o.eh), sz = `${Math.round(o.ew)}×${Math.round(o.eh)}`;
      if (m < 24) { issues.push(`太小 ${sz}`); sev.push(2); }
      else if (m < 32 && o.gap < 6) { issues.push(`偏小 ${sz} 又跟「${o.near}」只隔 ${o.gap.toFixed(0)}px`); sev.push(1); }
    }
    return { el: o.el, box: [o.L0, o.T0, o.w0, o.h0].map(v => Math.round(v)), size: `${Math.round(o.fullW)}×${Math.round(o.fullH)}` + (o.ew > o.w + 1 || o.eh > o.h + 1 ? `，手指範圍 ${Math.round(o.ew)}×${Math.round(o.eh)}` : ''), ok: Math.round(o.okFrac * 100), gap: Math.round(Math.min(o.gap, 999)),
      disabled: o.disabled, issues, sev: sev.length ? Math.max(...sev) : 0 };
  });
}

(async () => {
  const br = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, protocolTimeout: 240000,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const report = [];
  let errsAll = [];
  for (const D of DEVICES) {
    const ctx = await br.createBrowserContext(); const page = await ctx.newPage();
    await page.setBypassServiceWorker(true); await page.setUserAgent(UA);
    await page.setViewport({ width: D.w, height: D.h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/luts\.zip|404|Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await page.goto(`http://localhost:${PORT}/filmlab/?sat=${D.sat}&sab=${D.sab}`, { waitUntil: 'load' }); await page.bringToFront(); await wait(600);
    const tap = async sel => { const ok = await page.$eval(sel, e => { e.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }); return !!e.getClientRects().length; }).catch(() => false);
      if (!ok) return false; await wait(120); const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      await page.touchscreen.tap(b[0], b[1]); await wait(350); return true; };
    const addPhotos = (n, w, h) => page.evaluate(async (n, w, h) => {
      const dt = new DataTransfer();
      for (let k = 0; k < n; k++) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
        const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#7fb2e0'); g.addColorStop(.5, '#f1dcc0'); g.addColorStop(.51, '#3d5a3a'); g.addColorStop(1, '#22311f');
        x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#c98a6a'; x.beginPath(); x.ellipse(w * .4, h * .65, w * .12, h * .14, 0, 0, 7); x.fill();
        const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)); dt.items.add(new File([b], `p${k}.jpg`, { type: 'image/jpeg' })); }
      fileInput.files = dt.files; fileInput.dispatchEvent(new Event('change'));
    }, n, w, h);
    const audit = async (state, prep) => {
      await wait(450);
      const res = await page.evaluate(auditInPage, D.sab);
      const bad = res.filter(r => r.sev > 0);
      report.push({ device: D.name, state, total: res.length, bad, all: res });
      const tag = `${D.name.replace(/\s+/g, '')}_${state.replace(/[\\/:*?"<>|\s]+/g, '_')}`;
      if (bad.length) {
        await page.evaluate(bad => { const o = document.createElement('div'); o.id = '__ov'; o.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99999';
          for (const b of bad) { const d = document.createElement('div'); d.style.cssText = `position:absolute;left:${b.box[0]}px;top:${b.box[1]}px;width:${Math.max(4, b.box[2])}px;height:${Math.max(4, b.box[3])}px;border:2px solid ${b.sev >= 3 ? '#e00' : '#f80'};box-sizing:border-box`; o.appendChild(d); }
          document.body.appendChild(o); }, bad);
      }
      await page.screenshot({ path: path.join(SHOTS, tag + '.png') });
      await page.evaluate(() => { const o = document.getElementById('__ov'); if (o) o.remove(); });
      console.log(`${D.name}｜${state}：${res.length} 顆，有問題 ${bad.length}`);
      for (const b of bad) console.log(`   ${b.sev >= 3 ? '✘' : '△'} ${b.el}（${b.size}）${b.issues.join('；')}`);
    };

    /* 0. 還沒放照片 */
    await audit('空白首頁');
    /* 1. 一張橫式照片：每個分頁 */
    await addPhotos(1, 3000, 2000);
    await page.waitForFunction('photos.length===1 && cv.width>0', { timeout: 60000 }); await wait(900);
    for (const tab of ['film', 'crop', 'lens', 'adjust']) { await tap(`#mobileTabbar button[data-tab="${tab}"]`); await audit('橫式_' + tab); }
    /* 鏡頭開著：提示字最長的時候「自動對焦」還按得到 */
    await tap('#mobileTabbar button[data-tab="lens"]');
    await page.evaluate(() => { $('lensHint').textContent = '對焦在你點的位置 · 距離約 4.6m（遠，背景微糊；距離調近更糊）'; });
    await audit('橫式_lens_長提示');
    await tap('#mobileTabbar button[data-tab="grade"]');
    for (const sub of ['light', 'curve', 'mix', 'cg', 'detail']) { await tap(`#grSeg button[data-sub="${sub}"]`); await audit('橫式_grade_' + sub); }
    await tap('#mobileTabbar button[data-tab="mask"]'); await audit('橫式_mask_首頁');
    for (const kind of ['linear', 'radial', 'brush']) {
      await tap(`.mk-add button[data-add="${kind}"]`); await wait(300);
      await tap('#mkSeg button[data-s="area"]'); await audit(`橫式_mask_${kind}_範圍`);
      await tap('#mkSeg button[data-s="adj"]'); await audit(`橫式_mask_${kind}_調整`);
      await tap('#mkDone');
    }
    await audit('橫式_mask_有三個遮罩');
    await tap('#mobileTabbar button[data-tab="frame"]');
    await page.select('#frameSel', 'polaroid'); await wait(300);
    await page.evaluate(() => { if (!$('dateOn').checked) { $('dateOn').click(); } document.querySelector('details.m-minor').open = true; });
    await audit('橫式_frame_拍立得全展開');
    await page.evaluate(() => { const p = document.querySelector('.panel'); p.scrollTop = p.scrollHeight; }); await audit('橫式_frame_捲到底');
    await tap('#mobileTabbar button[data-tab="export"]'); await audit('橫式_export');
    /* 放大照片、對比、總覽牆 */
    await tap('#mobileTabbar button[data-tab="film"]');
    await page.evaluate(() => { const r = cv.getBoundingClientRect(); zZoomAt(2.5, r.left + r.width / 2, r.top + r.height / 2, false); }); await wait(600);
    await audit('橫式_放大中');
    await page.evaluate(() => zReset(false)); await wait(300);
    await tap('#topCompare'); await audit('橫式_對比模式'); await tap('#topCompare');
    await tap('#topGallery'); await wait(1500); await audit('總覽牆');
    await page.evaluate(() => { const m = $('galleryModal').querySelector('.modal'); m.scrollTop = m.scrollHeight; }); await audit('總覽牆_捲到底');
    await tap('#galleryClose');
    if (await page.evaluate(() => !!$('lutHelp').getClientRects().length)) { await tap('#lutHelp'); await audit('LUT 說明'); await tap('#modalClose'); }
    /* 2. 多張（有縮圖列）＋直式 */
    await addPhotos(3, 2000, 3000);
    await page.waitForFunction('photos.length===4', { timeout: 60000 }); await wait(1200);
    for (const tab of ['film', 'adjust', 'grade', 'mask', 'frame', 'export']) { await tap(`#mobileTabbar button[data-tab="${tab}"]`); await audit('多張直式_' + tab); }
    errsAll = errsAll.concat(errs.map(e => D.name + '：' + e));
    await ctx.close();
  }
  fs.writeFileSync(path.join(SHOTS, 'tap_report.json'), JSON.stringify(report.map(r => ({ ...r, all: r.all.map(a => ({ el: a.el, size: a.size, ok: a.ok, gap: a.gap })) })), null, 1));
  const worst = report.flatMap(r => r.bad.filter(b => b.sev >= 3).map(b => `${r.device}｜${r.state}｜${b.el}`));
  console.log('\n被擋住／看不到（紅）：' + worst.length);
  console.log('頁面錯誤：' + (errsAll.length ? errsAll.join('\n') : '沒有'));
  await br.close(); srv.close();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
