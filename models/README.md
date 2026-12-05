# AI 景深模型

`depth-anything-v2-small-q8.onnx`：Depth Anything V2 Small（int8 量化，ONNX）
- 來源：https://huggingface.co/onnx-community/depth-anything-v2-small （`onnx/model_quantized.onnx`）
- 原始模型：https://github.com/DepthAnything/Depth-Anything-V2 （Small 版為 Apache-2.0 授權）
- 用途：鏡頭分頁判斷照片遠近（`lens.js` / `lens-worker.js`），在使用者手機上執行，照片不會上傳

`ultraface-rfb-640.onnx`：UltraFace version-RFB-640（人臉偵測，1.5MB）
- 來源：https://github.com/onnx/models/tree/main/validated/vision/body_analysis/ultraface （MIT）
- 原始專案：https://github.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB （MIT，Copyright (c) 2019 linzai）
- 用途：自動對焦對在臉上、用臉的大小推算拍攝距離

執行環境：`vendor/ort/` 是 onnxruntime-web 1.20.1（MIT，見 LICENSE），只放 wasm 版需要的三個檔

`birefnet-lite-640-lowmem.onnx`：BiRefNet-lite 人像／主體去背（輸入 640×640，int8 量化，49MB）
- 來源：https://huggingface.co/ramkarmakar12/birefnet-general-lite-640-onnx （`birefnet-general-lite-640.onnx`；該頁沒標授權，是下面原始模型固定 640 輸入的 ONNX 匯出）
- 原始模型：https://github.com/ZhengPeng7/BiRefNet （`BiRefNet_lite`，MIT）
- 處理（自己的腳本，只改檔案內容、沒跑對方的程式碼）：拿掉 Identity 節點、權重的 Transpose 先算好併掉並去重複，再用 onnxruntime `quantize_dynamic`（QUInt8，MatMul＋Conv）→ 66MB（v8.3 用的 `birefnet-lite-640-q8.onnx`）
- v8.4 再用 `tools/conv_deform.py` 改寫：原檔的可變形卷積（deform_conv2d 被拆成 GatherND 版）一次把 K×K 個取樣點全部展開，第一個解碼區塊 7×7 一個張量就 306MB → wasm 記憶體 3GB、iPhone 會把網頁整個重開。改成一次一列：GridSample 雙線性取樣 → 乘調變遮罩 → 1×1 卷積（權重＝原本的那一列，int8＋DequantizeLinear）→ 累加。數學上一樣，17 張照片輸出（0～1）平均差 ≤0.0002、最大 0.11、輪廓重疊 ≥99.9%（差別來自拿掉那一步的動態量化），wasm 記憶體約 1GB、快約 10%、檔案 66→49MB
- 用途：只有單人照（一張主要的臉）或點在主體上才跑，讓鏡頭模糊時人／主體整個保持清楚、邊緣（頭髮）切得準；手機 wasm 單執行緒約 9 秒
- v8.3 取代 MODNet（`modnet-q8.onnx`，Apache-2.0）：MODNet 衣服會破洞、拿的東西/外套/帽子會漏
