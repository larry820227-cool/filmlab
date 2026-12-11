# 測試（在本機跑，不影響網站）

需要：Node.js、Microsoft Edge、`npm install puppeteer-core@23.11.1`（裝在任一資料夾，用 NODE_PATH 指過去）

| 檔案 | 用途 | 執行 |
|---|---|---|
| `regression_test.js` | 舊版 v6.2 vs 手機版 vs 電腦版：5 組設定的下載輸出與預覽逐像素比對＋快捷鍵、設定碼互通、SW 截圖 | `git show c30e17b:index.html > v62.html` 後 `node tests/regression_test.js <repo> v62.html <截圖資料夾>` |
| `mask_test.js` | 局部遮罩：引擎正確性、預覽與輸出一致、電腦版滑鼠操作 | `node tests/mask_test.js <repo> <截圖資料夾>` |
| `mobile_mask_test.js` | 手機版遮罩：模擬 iPhone 觸控拉漸層/圓形/筆刷、面板、疊圖對齊 | `node tests/mobile_mask_test.js <repo> <截圖資料夾>` |
| `mobile_dial_test.js` | 手機版轉盤＋常駐工具區版面：撥動、卡 0、慣性、連點歸零、照片置中、縮圖列位置 | `node tests/mobile_dial_test.js <repo> <截圖資料夾>` |
| `mobile_feature_test.js` | 手機版**每個功能都真的有作用**：42 支濾鏡、所有轉盤（撥動→數值/預覽/輸出有變、連點兩下回原樣；小幅看不出來的再拉到最大確認）、曲線、色輪、裁切、遮罩、邊框文字/字型/顏色、日期、對比、總覽牆、存預設、套用、設定碼、下載/分享/ZIP | `node tests/mobile_feature_test.js <repo> <截圖資料夾>`（約 11 分鐘，超過指令 10 分鐘上限要放背景跑） |
| `mobile_lens_test.js` | 手機版鏡頭分頁：手指撥光圈/距離/鏡頭（35↔56mm）、AI 景深＋人臉、點照片對焦、對焦框、預覽＝下載、關掉＝原圖 | `node tests/mobile_lens_test.js <repo> <截圖資料夾> [真照片.jpg]`（給有人臉的真照片才測得到人臉對焦／自動距離） |
| `mobile_zoom_test.js` | 手機版照片兩指放大（v8.0）：CDP 多點觸控捏放大/拖曳/點兩下/按住看原圖、高解析度跟下載一致、上下列不動、鏡頭對焦與遮罩在放大中對得上 | `node tests/mobile_zoom_test.js <repo> <截圖資料夾>`（約 1 分鐘） |
| `mobile_tap_test.js` | 手機版每顆按鈕按得到、不被擋（v8.7）：iPhone SE／14／15 Pro Max／17 Pro × 每個分頁、子頁、彈出視窗，每顆取 5×5 點看手指會不會被蓋住、量大小／間距／Home 條；紅框＝被擋、橘框＝太小太擠 | `node tests/mobile_tap_test.js <repo> <截圖資料夾>`（約 4 分鐘；最後一行「被擋住／看不到（紅）：0」才算過） |
| `mobile_session_test.js` | 手機版自動保存＋上一步／下一步（v8.8）：每張照片各自的紀錄、停手才記、上一步/下一步按鈕、關掉重開接回照片和調整、全部移除清空 | `node tests/mobile_session_test.js <repo> <截圖資料夾>` |
| `mobile_glpreview_test.js` | 手機版預覽整段在顯示晶片算（v8.8 `glPreview`）：14 組設定跟原本預覽逐像素比、手指撥轉盤不降解析度、放手＝直接算、顯示晶片被收回會退回再回來、GPU 開關 | `node tests/mobile_glpreview_test.js <repo> <截圖資料夾>`（要實體顯示卡 d3d11） |
| `mobile_fujiai_test.js` | 手機版 AI 富士調色（v8.8）：色彩效果／藍色效果只動飽和色、富士直出重算 PROVIA 灰階不變、AI 補曝光/救亮部/修白平衡、手指點兩張 AI 卡、上一步、預覽＝下載、設定碼、重開還在、點一般濾鏡離開 AI | `node tests/mobile_fujiai_test.js <repo> <截圖資料夾> [有人臉的真照片.jpg]`（要 luts.zip；給真照片才測得到以膚色定曝光） |
| `bench.js` | 新舊版每格算圖時間（用實體顯示卡 d3d11） | `git archive <舊版> \| tar -x -C old` 後 `node tests/bench.js <repo> old` |

注意：無頭 Edge 預設是軟體 GPU（swiftshader），量速度要用 `--use-angle=d3d11`；顆粒圖塊用 Math.random，比對前要固定種子並清 `grainTile`。
