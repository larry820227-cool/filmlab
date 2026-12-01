# FILM LAB — 專案說明（給 Claude Code）

## 這是什麼
瀏覽器裡跑的富士底片模擬修圖 PWA，部署在 GitHub Pages：
https://larry820227-cool.github.io/filmlab/
- 沒有後端，所有運算都在瀏覽器本地完成，照片不上傳
- 介面語言：繁體中文；風格：暖色手寫感（霞鶩文楷 LXGW WenKai TC、奶油底 `#faf3e6`、深棕字、虛線框）
- 主要使用情境：iPhone Safari（手機版要像 VSCO / Lightroom Mobile 一樣順手），電腦版也要能用
- 擁有者在 Windows + PowerShell 開發；GitHub 操作請一步一步說明

## 檔案（v6.3 起拆成手機版／電腦版）
- `engine.js`：**兩版共用的調色引擎**（濾鏡資料、調色、LUT、GPU、質感、邊框、`pipeline`、`renderFullCanvas`、設定碼、LUT 包載入）。不碰 DOM 元素；要通知介面走 `FL_HOOKS`。一般 script（非 module），函式即全域
- `lens.js`（v7.0）：**兩版共用的鏡頭模擬**（XF35mm F1.4 R／XF56mm F1.2 R 景深）；`lens-worker.js` 在背景跑 AI；`models/`（Depth Anything V2 Small＋UltraFace＋MODNet，授權見 models/README.md）、`vendor/ort/`（onnxruntime-web wasm）
- `jszip.min.js`：JSZip 3.10.1（原本內嵌，抽出來共用）
- `index.html`：**手機版**介面（`/filmlab/`）。不論螢幕寬度都用手機版面；寬螢幕會置中成 600px 並顯示「開電腦版」
- `pro/index.html`：**電腦版**介面（`/filmlab/pro/`）。右側面板全展開、預覽解析度依螢幕給到 2400px（GPU 時）、鍵盤快捷鍵（? 看表）
- `sw.js`（手機版，CACHE `filmlab-vNN`）、`pro/sw.js`（電腦版，CACHE `filmlab-pro-vNN`）：各管各的 scope，**清舊快取只清自己前綴的**（Cache Storage 是全網域共用）
- `luts.zip`：同網域的 LUT 包（33grid，照片模擬用），兩版共用，IndexedDB 快取也共用。不要改回 GitHub Releases（會被 CORS 擋）
- `manifest.json`、`pro/manifest.json`、`icon-192.png`、`icon-512.png`
- `tests/`：本機測試腳本（回歸比對、遮罩、效能），用法見 `tests/README.md`

## 局部遮罩（v6.5 電腦版、v6.6 手機版）
- 資料：`settings.masks=[{id,type,on,invert,adj:{exp,contrast,hi,sh,temp,tint,sat,clar},…幾何}]`，幾何用 0～1 相對座標（相對裁切後的照片）：linear `{x0,y0,x1,y1}`、radial `{cx,cy,rx,ry,feather}`、brush `{strokes:[{r,erase,pts}],feather,flow,size}`
- **遮罩屬於單張照片**（跟裁切一樣）：不進設定碼、不跟著「套用勾選/全部」；`isNoOp` 會把有效果的遮罩算進去
- 兩版編輯遮罩時預覽都不加邊框（`frameOn`），疊圖 `#maskOv` 畫紅色範圍與控制點；`render`/`selectPhoto`/`removePhoto` 在遮罩程式裡被包一層
- 手機版（v6.6）：底部「◐ 局部」分頁；編輯中分「範圍／調整」兩頁（範圍才顯示紅色），畫完範圍自動跳到調整；編輯中 `body.mask-editing` 隱藏 `.panel-mask` 與頂端列，看原圖改用面板上的「按住看原圖」；手指位置一律量 `cv` 的位置（面板高度變時照片會移動，疊圖靠 ResizeObserver 重新對齊）；筆刷有「上一筆」；離開分頁或收面板＝結束編輯
- 遮罩調整是 33³ LUT（OKLab）＋清晰度；GPU 預覽與 CPU 輸出平均差約 0.3，多個遮罩疊到接近爆白時少數像素預覽最多差約 20（輸出不受影響）

## 發版檢查表
1. 改了 `engine.js` → 兩個 index.html 的 `engine.js?v=NN` 和兩個 sw.js 的 ASSETS 裡的 `?v=NN` 一起加一；改了 `lens.js`／`lens-worker.js` 一樣要加它們的 `?v=`（lens-worker 的版號寫在 lens.js 裡）。換 AI 模型要換檔名（`filmlab-ai-v1` 快取不會自己更新）
2. 改了哪一版就把那一版 sw.js 的 `CACHE` 加一（改引擎＝兩版都加）
3. 測試：抽 `<script>` 跑 `node --check`；改手機版介面或引擎要跑 `tests/mobile_feature_test.js`，改鏡頭要跑 `tests/mobile_lens_test.js`（用有人臉的真照片）（每個控制項實際操作、看預覽/輸出有沒有變）；用無頭 Edge（puppeteer-core）把舊版／手機版／電腦版的 `renderFullCanvas` 與 `pipeline` 逐像素比對（顆粒圖塊用 Math.random，比對前要固定種子並清 `grainTile`）
4. 只動介面的修改，只改那一版的 index.html；兩版邏輯本來就不同，不要硬抽共用介面

## 版本
- v7.7（2026-12-01）：**鏡頭人像模式：人外圍不再有一圈白邊**（lens.js?v=6）。起因：朗軒的逆光照（左邊天空過曝、右邊樹）頭外圍一圈白。原因：人後面補洞（push-pull）補出來的是大範圍平均色，天空過曝時又被亮處還原放大 → 散景取樣時旁邊的背景把這塊亮色吸進來。修法：補洞的點在散景取樣（shader `KN()`，known 比例放在 coc 貼圖的 B 通道；CPU 版 `kn`）和散景層平均（`lf`）權重都 ×0.02 → 人旁邊只用真的背景糊；非人像模式 B=255 → 結果跟以前完全一樣。天空調亮 1.45 倍的測試照：肩頸、髮邊白暈消失
- v7.6（2026-12-01）：**新照片先保留原圖＋手機版拿掉小縮圖列**（engine.js?v=69、兩版介面）
  - 「原圖」濾鏡 `ORIGINAL_FILM`（id `none`，在 allFilms() 最前面、兩版濾鏡列第一張）：`linear:true` 讓 buildLUTs 的曲線是直線（原本兩點之間是 smoothstep，兩點曲線＝S 曲線，平均差 20）、顆粒/暗角 0。曝光/對比等手動調整照樣有用（不像強度 0 會把它們一起關掉）
  - `filmNeutral(st)`：強度 0，或「原圖」且所有滑桿 0 → isNoOp／縮圖標籤當原圖（下載直接給原始檔，實測跟原檔逐像素 0 差）
  - 新照片一律 `makeSettings('none')`，不再繼承上一張的濾鏡/鏡頭（要同一套用「套用到其他照片」）。起因：朗軒要「照片進去先不要套濾鏡」
  - 手機版：只有一張照片時不顯示縮圖列；照片右上角 `#photoRm` ✕（`placePhotoRm` 貼齊照片，ResizeObserver；有調整過先 confirm；遮罩編輯/對比模式隱藏）；上方按鈕列加 `#topAdd` ＋；兩張以上才出縮圖列（縮圖 50×38，不放 ✕/＋，保留勾選框）。起因：朗軒覺得縮圖列太小沒必要
- v7.5（2026-12-01）：**手機版底部分頁列放大、可左右滑**（index.html 最後一段 `v7.5 底部分頁列` CSS＋initMobileTabs 的 `centerTab`/`edgeFade`）。起因：朗軒覺得下面 8 個分頁太小（每個約 48px、字 10.5px）。改成每個至少 68px、圖示 25px、字 12.5px，`--tab-h` 50→58px；一次看到約 5 個半，點到的分頁平滑捲到中間，兩邊還有分頁時淡出（mask-image）提示可滑；寬螢幕（≥700px 置中版）8 個仍然全部放得下。測試改成「按鈕 ≥64px＋可滑＋點到的在畫面內」，mobile_mask_test 的 tap 先 scrollIntoView
- v7.4（2026-12-01）：**鏡頭：人像模式（人整個清楚、背景乾淨地糊）＋56mm F1.2 人像鏡**（lens.js、兩版介面）
  - 起因：朗軒給一張實拍人像（全身清楚、背景奶油糊）要這種感覺。v7.3 單人照外圍有一圈白暈（逆光髮絲的亮邊在散景層被擴散）、身體/頭髮部分會糊、背景不夠糊
  - 人像模式 `pf`（`_lensPersonFocus`）：有輪廓（lb.M）且對焦點落在輪廓裡（自動＝主角臉中心；點對焦＝點的位置 M>0.5）。點背景 → 不是人像模式，人照舊跟著糊（v7.3 的路）
    - 背景層：輪廓 M>0.03 再外擴 max(w,h)/200 當洞，coc 與顏色用 `_pushPull` 補（顏色先反還原亮處 l/(1+0.94m)、補完再還原，不然白牆補成灰色、亮邊補成整片亮）
    - 合成：al ×= (1−M) → 人＝原圖（整個清楚）、背景＝背景層；頭髮細毛照 MODNet 的半透明
  - `_lensMatteExtend`：MODNet 漏掉身上的東西（掛肩外套、包包）→ 從輪廓 BFS 往外找「原始遠近 ≥ 人的 p10−0.02」且連著人的點（最遠 7% 畫面），導向濾波柔邊後併進 M。深色外套配深背景、遠近 AI 也判錯的情況救不回來
  - `_lensUpJ`：散景層放大回 w×h 改成「只跟模糊程度相近的格子內插」（4 次方衰減），清楚的東西顏色不會滲進旁邊糊掉的背景（取代 `_lensUp`）。團體照遠距離時跟 v7.3 逐像素一樣
  - 鏡頭選擇 `settings.lens.fl`（35／56，沒有＝35）：`LENS_KINDS`、`lensFl()`、`lensStops()`（56mm 多 f/1.2）。同構圖 56mm 站遠 56/35 倍（`lensAutoDist` ×fl/35），K=fl²/(N(s−fl)) → 背景約糊 1.9 倍。LENS_RMAX 28→36
    - 手機版：鏡頭轉盤第 3 格「鏡頭」35mm/56mm（hidden range #lensFl 0/1）；換鏡頭時光圈盡量維持同一格（35mm 沒 f/1.2 → f/1.4），ap.max 跟著換
    - 電腦版：鏡頭分頁加 `<select id="lensFl">`，光圈選單跟著重建，標題 #lensName
  - 測試：mobile_lens_test 新增 56mm 段（模糊半徑 75 百分位比 35mm 大 1.3 倍以上、f/1.2、換回 35mm 變 f/1.4）；單人/團體/合成三張全過；CPU 備用 vs GPU 平均差 0.02
- v7.3（2026-11-30）：**鏡頭：近拍單人照臉不再糊＋單人照人像輪廓**（lens.js，模型 `models/modnet-q8.onnx`）
  - 臉糊的原因：只有一兩張臉時 β=0（最遠處當無限遠），AI 把近拍的人「起伏」放大 3～4 倍（臉中間 p10–p90 遠近差換算成 8～10cm，實際 2～3cm）→ f/1.4 時連對焦的臉都糊（v7.0～7.2 都有，團體照臉小不明顯）
  - 修法：`_lensCalibrate` 多記最大那張臉中間（x 30–70%、y 20–60%）的遠近起伏 `rel`／`relN`；算模糊圈前把離對焦點的差 d 換成 d − t·tanh(d/t)，t＝rel·(nf/relN)²（夾在 0.008～0.12，沒臉用 0.012）→ 對焦附近一層變清楚、背景幾乎不變（團體照前後平均差 0.1～0.4）
  - 單人照（`_lensSinglePerson`：最大臉高 ≥ 長邊 6%，且其他臉都 < 它的 40%）才另外跑 MODNet（Apache-2.0，6.6MB，短邊 512）→ `photo.matte`；對齊裁切後檢查：輪廓裡比背景中位數還遠的點 >8% 就不用
  - 用法：①`_lensSnap` 的權重再乘「鄰居是不是人跟自己一樣」（σ=0.15），輪廓交界帶也做 → 交界切在輪廓上 ②合成時輪廓半透明處（頭髮）「人」那部分用附近人身上的模糊程度 `pc`（M>0.5 的 |coc| 盒平均）→ 對焦在人時髮絲自然、對焦在背景時人照樣糊
  - 團體照不跑 MODNet（v7.2 測過：會漏人、把腿縫當人）
- v7.2（2026-11-30）：**鏡頭：人的邊緣不再半糊**（lens.js）。①`_lensSnap`：AI 遠近圖在交界是漸層 → 加權中位數（13×13、顏色越像權重越大、只在遠近有落差的地方做、2 次）把邊切在照片顏色真正變化處，再用 r=1 導向濾波去鋸齒（每張照片多約 1 秒，有快取）②散景層平均顏色時只算同一個遠近的點（頭外圍不再有一圈暗暈）③大光斑雜點抹平改 3 次、鄰居相似度跟著模糊大小放寬 ④散景層放大前 1-2-1 柔一下（只在模糊 ≥1px 處）→ 存大圖時糊掉的地方不再有一格一格鋸齒 ⑤取樣密度 /1.8→/1.2、上限 400→600。試過 MODNet 人像去背（Xenova/modnet），團體照/全身照會漏人、把腿縫當人，沒採用（v7.3 改成只在單人照用）
- v7.1（2026-11-30）：**手機版照片變大、工具區變矮**：index.html 最後一段 `v7.1 版面` CSS 蓋過舊規則。上方按鈕列 `--top-h`（照片不再被按鈕蓋住）、分頁列 `--tab-h`（Home 條上方少留 12px）、工具區內距/轉盤圓圈 36px/刻度尺 32px/縮圖 38×28 都縮小；鏡頭分頁拿掉標題列和三行說明（說明併進提示文字）。iPhone 14 尺寸鏡頭分頁的直式照片高 339→504px。mobile_feature_test 固定照片亂數種子，「拉到最大」另外看明顯變了的像素比例（灰塵是點點，平均差本來就小）
- v7.0（2026-11-30）：**鏡頭分頁：模擬 FUJINON XF35mm F1.4 R 大光圈景深**（`lens.js`＋`lens-worker.js`，手機、電腦版共用；手機版新增第 8 個分頁「◎ 鏡頭」，電腦版在構圖下面）
  - AI：Depth Anything V2 Small（int8，27MB，`models/`）判斷遠近＋UltraFace RFB-640（1.5MB）找人臉；onnxruntime-web 1.20.1 wasm 版放在 `vendor/ort/`（GitHub Pages 沒有 COOP/COEP → 單執行緒）。在 worker 跑，失敗才改主執行緒。一張照片算一次 → `photo.depth`（灰階 canvas，原圖方向）、`photo.faces`、`photo.lensCal`
  - SW：`/models/`、`/vendor/` 用到才下載，存在獨立快取 `filmlab-ai-v1`（不跟版本號，發新版不重抓）
  - `settings.lens={f,dist,fx,fy}`：f＝0（關）或 1.4～16；dist＝null（自動）或公尺；fx/fy＝對焦點（裁切後 0～1，null＝自動）。不進設定碼；「套用全部」會帶光圈/距離但對焦點重設；新照片不繼承對焦點
  - 光學：35mm、APS-C 對角 28.2mm，模糊圈＝f²/(N(s−f))·|1−(n+β)/(nf+β)|。β 和距離用人臉校正（臉高約 22cm，臉框越小越遠；≥3 張不同遠近的臉用 Theil–Sen 求比例和位移，否則 β=0＝最遠處當無限遠）。自動對焦＝最大、最靠中間那張臉的眼睛一帶
  - XF35 特性（`lensTraits`）：f/1.4 正圓、收光圈變 7 片圓角葉片；邊緣貓眼（全開最明顯）；縱向色差（焦點後偏綠、前偏洋紅）；光斑邊緣稍亮；亮點在線性光下擴散；全開柔光（球面像差）；暗角 0.8EV@f/1.4
  - 算法：景深圖對齊裁切（`prepareSource(photo,max,drawImg)`）→ guided filter 貼齊邊緣（800 長邊）→ WebGL 單次 scatter-as-gather（背景不蓋到清楚的前景；模糊大時散景層自動降解析度，`LENS_LAYER_R`）→ 合成到目標尺寸（清楚處用原圖）。散景層跟輸出尺寸無關 → 預覽與下載一致（鏡頭本身的差 0.28/255；有濾鏡時 3.7 是顆粒本來就有的）。拖曳中用快速層（`LENS_LAYER_R_FAST`）
  - 位置：pipeline 一開始、底片濾鏡之前（光學 → 底片）。總覽牆不套鏡頭。下載前一定要 `await lensPrepare([p])`
  - 鏡頭分頁裡點照片＝對焦（不是看原圖），而且不加邊框（座標才對得上）
- v6.9（2026-11-30）：柔焦重做（`applySoft`）。以前透明度跟數值成正比（25 跟 0 看不出差別、100 才突然變成重影），改成「細節柔化 0.5·a^0.55 ＋ 亮處往外暈開（lighten）0.65·a^0.6」，模糊半徑照照片寬度比例（`u=寬/900`），低數值就看得出來、100 仍保留清楚輪廓。內建濾鏡有開柔焦的會稍微更柔一點
- v6.8（2026-11-30）：全功能逐一檢查（`tests/mobile_feature_test.js`，138 項）後修「調了沒變化」的問題，**引擎有改（兩版都受影響）**：
  - 黑色／白色／分級三區改依「濾鏡實際的亮度範圍」作用（`filmRange(settings)`：黑→白跑一次濾鏡取 OKLab L 的最小/最大，傳進 `bakeGradeLUT(g,N,rg)`／`gradePixelPass(img,g,rg)`）。以前黑色只動 L<0.38，多數濾鏡把黑抬到 0.3 以上 → 黑色 ±100 完全沒效果
  - 灰塵刮痕重寫：數量與大小照照片長邊比例（預覽和下載同一組），有點、毛髮、直向刮痕；以前 1～2px 在手機上看不到，且數量隨解析度變
  - 遮罩的亮部／陰影加強（0.2→0.3、範圍放寬）
  - 手機版「調整」連點兩下改回到這支濾鏡原本的值（含個人預設），不再一律歸 0／全域預設；正負值參數卡在 0，其他不卡
  - 手機版加「🎲 換一組樣式」（選到漏光／灰塵才出現，換 `photo.seed`）
  - 會讓舊設定碼裡有用到白色／黑色／分級的照片看起來略有不同（本來就幾乎沒效果的才會明顯變）
- v6.7（2026-11-28）：手機版改成 iPhone「照片」式：有照片時工具區常駐（不再收起、`.panel-mask` 不開）、縮圖列夾在照片與工具區中間（`--strip-h`）、照片在剩下空間置中（修 `wrap.style.display` 被設成 block 的 bug）、拿掉「全選／全不選」；所有滑桿換成轉盤（`makeDial`：上排圓圈＝參數，下排刻度尺撥動、預設值卡一下、甩有慣性、連點圓圈兩下歸零）。轉盤底下原本的 `<input type=range>` 都還在（藏起來），轉盤改 value 再丟 input/change 事件，原本的調整程式沒動
- v6.6（2026-11-27）：手機版局部調整介面（漸層／圓形／筆刷，手指操作）。只改 index.html＋sw.js，引擎沒動
- v6.5（2026-11-27）：電腦版局部調整（遮罩）：線性漸層／放射狀／筆刷，每個遮罩有曝光/對比/亮部/陰影/色溫/色調/飽和度/清晰度。算圖在 engine.js（`maskAlpha`、`bakeMaskLUT`、`applyMasks`），套在全域調色＋細節之後、柔焦/光暈/顆粒之前；預覽與下載同一套 CPU 程式（逐像素相同）。手機版介面還沒做
- v6.4（2026-11-27）：修「拖曳後放手畫面跳一下」。render 依完整畫質耗時自動決定要不要降半解析度（`FAST_BUDGET` 40ms，一次拖曳只切一次）；降解析度時 `pipeline(...,{finishAt})` 只有色彩用半解析度，顆粒/灰塵/暗角/日期/邊框放大後照完整尺寸畫，光暈擴散照完整尺寸算（`applyBloom` 的 ref），預覽不再用 `GRADE_FAST` 粗 LUT。放手跳動平均差從 5.7～7.6/255 降到約 1（清晰度 4.6，半解析細節本質差異）
- v6.3（2026-11-27）：拆成手機版／電腦版＋共用 engine.js。拆版前後輸出逐像素相同（5 組設定含 LUT/全套調色/三種邊框/日期，下載與 GPU 預覽都比過）
- v6.2 以前是單一 index.html。v6.x 新增：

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
- 拖曳滑桿/曲線/色輪時用半解析度預覽（`markInteract` / `previewLowCanvas`），停手 0.2 秒補完整畫質（v6.4 起只在完整畫質太慢時才降，見上）
- 出錯自動退回 CPU（引擎呼叫 `FL_HOOKS.gpuLost`）；電腦版標題旁 `#gpuBadge` 可手動切換（記在 localStorage `flNoGPU`）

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
1. ~~上傳 v6.2~~（2026-11-27 完成）
2. ~~拆成手機版／電腦版＋共用 engine.js~~（v6.3 完成）。電腦版介面之後可再往桌面習慣做：滾輪縮放/100% 檢視、直方圖常駐、面板分區收合、多選批次
3. **電腦版 RAW**：用 npm 套件 `libraw-wasm`（LibRaw 的 WebAssembly 版，需要 SharedArrayBuffer）
   - 需要跨來源隔離（COOP/COEP），GitHub Pages 不能設 header → 只在 `/pro/` 的 Service Worker scope 內補 header，手機版不受影響
   - Google Fonts 的 `<link>` 要加 `crossorigin`（v6.3 電腦版已加）
   - 先在 16-bit 線性資料做 RAW 顯影（曝光、相機白平衡為起點、亮部復原），再轉 8-bit 接現有管線
   - 富士 X-Trans（.RAF）要用真的檔案測試，請向擁有者要範例檔
4. ~~手機版局部遮罩介面~~（v6.6 完成）。可再做：兩指縮放照片細修筆刷
5. 復原/重做、自動保存（目前重新整理就會遺失照片與調整）

## 已知限制
- 拖曳時仍不夠順：每格最貴的是 `applyBloom`（約 50～120ms，讀回像素）與 `applyGradeDetail`（CPU 約 150ms）。要像 Lightroom 一樣順，要把光暈/柔焦/局部亮暗/清晰度整段搬到 GPU，且維持與 CPU 下載輸出一致
- 效能量測：無頭 Edge 預設是軟體 GPU（swiftshader），數字會失真；量速度要加 `--use-angle=d3d11` 用實體顯示卡
- 8-bit 管線（JPEG），大幅拉亮暗部可能有色階斷層
- 沒有自動選天空/人物、去除雜物、降噪、鏡頭校正
- 輸出不保留 EXIF
- 分級的色相／混合／平衡：三個區域的飽和度和明度都是 0 時本來就不會有變化（測試裡標「預期不變」）；筆刷大小／流量只影響之後畫的筆
- 手機版轉盤：`dialFromRows` 會把容器內的 `.g-row` 換成轉盤（調色、遮罩），新增 `.g-row` 滑桿的地方要記得呼叫；`refreshDials()` 在 render 後與點面板後重畫
