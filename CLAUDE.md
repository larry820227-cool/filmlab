# FILM LAB — 專案說明（給 Claude Code）

## 這是什麼
瀏覽器裡跑的富士底片模擬修圖 PWA，部署在 GitHub Pages：
https://larry820227-cool.github.io/filmlab/
- 沒有後端，所有運算都在瀏覽器本地完成，照片不上傳
- 介面語言：繁體中文；風格：暖色手寫感（霞鶩文楷 LXGW WenKai TC、奶油底 `#faf3e6`、深棕字、虛線框）
- 主要使用情境：iPhone Safari（手機版要像 VSCO / Lightroom Mobile 一樣順手），電腦版也要能用
- 擁有者在 Windows + PowerShell 開發；GitHub 操作請一步一步說明

## 檔案
- `index.html`：整個 App 都在這一個檔案（HTML + CSS + JS，JSZip 內嵌）
- `sw.js`：Service Worker。**每次發版都要把 `CACHE` 版本號加一**
- `luts.zip`：同網域的 LUT 包（33grid，照片模擬用）。不要改回 GitHub Releases（會被 CORS 擋）
- `manifest.json`、`icon-192.png`、`icon-512.png`

## 目前版本：v6.2（2026-11-27 已上傳）
repo 上目前是 v5.9。v6.x 新增：

### v6.0 調色分頁（底部工具列「🎨 調色」）
子分頁：光線｜曲線｜混色｜分級｜細節
- 資料：每張照片 `settings.grade`，預設值 `defaultGrade()`，舊資料用 `normGrade()` 補齊，取用一律走 `G(st)`
- 全域調整（白色/黑色/自然飽和度/曲線/HSL/顏色分級）在 OKLab 空間計算，烘焙成 33³ 3D LUT（`bakeGradeLUT`），套用用 `gradePixelPass`
- 曲線：Fritsch–Carlson 單調三次插值（`curveTable`）
- HSL 8 色相中心以 OKLCh 色相角計算（`HSL_CENTERS`），橙色＝膚色
- 設定碼、套用到勾選/全部、`isNoOp` 都已包含 grade

### v6.1 GPU 預覽（WebGL 1）
- 底片濾鏡＋全域調色 → 合併成 52³ LUT（`getCombinedLUT`，格點剛好是 8-bit 整數），GPU 一次查表（`gpuColor`）
- 只用在預覽；**下載輸出走 CPU**（`renderFullCanvas`），已驗證 GPU/CPU 平均差 < 0.4/255、最大 3/255
- 拖曳滑桿/曲線/色輪時用半解析度預覽（`markInteract` / `previewLowCanvas`），停手 0.2 秒補完整畫質
- 出錯自動退回 CPU；電腦版標題旁 `#gpuBadge` 可手動切換（記在 localStorage `flNoGPU`）

### v6.2 局部亮部/陰影
- 亮部、陰影改為局部色調映射：底層（模糊亮度）/細節分離，邊緣感知權重 `exp(-((Y-Yb)/18)^2)` 防光暈，彩度只放大 k^0.6
- 白色/黑色維持全域（在 LUT 裡）
- 細節階段（局部亮暗→去朦朧→清晰度→紋理）CPU 版 `applyGradeDetail` 與 GPU 細節著色器公式一致，改一邊一定要改另一邊

### sw.js
網頁本身「網路優先」（更新後重新整理就看得到），其他檔案快取優先。

## iOS Safari 注意事項（踩過的雷）
- 不支援 `ctx.filter` → 模糊一律用 `makeBlurred()`（縮小再放大）
- 柔焦曾有 bug，用 offscreen canvas 雙緩衝解決
- 存到相簿用 Web Share API
- 記憶體很緊，大圖要小心

## 下一步（依優先順序）
1. **把 v6.2 上傳並確認手機上看得到**（commit + push，必要時提醒清快取/完全關閉 PWA 再開）
2. **拆成兩個版本**：`/filmlab/`（手機版）與 `/filmlab/pro/`（電腦版），調色引擎抽成共用 `engine.js`，設定碼互通
3. **電腦版 RAW**：用 npm 套件 `libraw-wasm`（LibRaw 的 WebAssembly 版，需要 SharedArrayBuffer）
   - 需要跨來源隔離（COOP/COEP），GitHub Pages 不能設 header → 只在 `/pro/` 的 Service Worker scope 內補 header，手機版不受影響
   - Google Fonts 的 `<link>` 要加 `crossorigin`
   - 先在 16-bit 線性資料做 RAW 顯影（曝光、相機白平衡為起點、亮部復原），再轉 8-bit 接現有管線
   - 富士 X-Trans（.RAF）要用真的檔案測試，請向擁有者要範例檔
4. 復原/重做、自動保存（目前重新整理就會遺失照片與調整）

## 已知限制
- 8-bit 管線（JPEG），大幅拉亮暗部可能有色階斷層
- 沒有局部遮罩、去除雜物、降噪、鏡頭校正
- 輸出不保留 EXIF
