# 測試（在本機跑，不影響網站）

需要：Node.js、Microsoft Edge、`npm install puppeteer-core@23.11.1`（裝在任一資料夾，用 NODE_PATH 指過去）

| 檔案 | 用途 | 執行 |
|---|---|---|
| `regression_test.js` | 舊版 v6.2 vs 手機版 vs 電腦版：5 組設定的下載輸出與預覽逐像素比對＋快捷鍵、設定碼互通、SW 截圖 | `git show c30e17b:index.html > v62.html` 後 `node tests/regression_test.js <repo> v62.html <截圖資料夾>` |
| `mask_test.js` | 局部遮罩：引擎正確性、預覽與輸出一致、電腦版滑鼠操作 | `node tests/mask_test.js <repo> <截圖資料夾>` |
| `mobile_mask_test.js` | 手機版遮罩：模擬 iPhone 觸控拉漸層/圓形/筆刷、面板、疊圖對齊 | `node tests/mobile_mask_test.js <repo> <截圖資料夾>` |
| `mobile_dial_test.js` | 手機版轉盤＋常駐工具區版面：撥動、卡 0、慣性、連點歸零、照片置中、縮圖列位置 | `node tests/mobile_dial_test.js <repo> <截圖資料夾>` |
| `bench.js` | 新舊版每格算圖時間（用實體顯示卡 d3d11） | `git archive <舊版> \| tar -x -C old` 後 `node tests/bench.js <repo> old` |

注意：無頭 Edge 預設是軟體 GPU（swiftshader），量速度要用 `--use-angle=d3d11`；顆粒圖塊用 Math.random，比對前要固定種子並清 `grainTile`。
