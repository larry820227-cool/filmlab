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

`modnet-q8.onnx`：MODNet 人像去背（int8 量化，6.6MB）
- 來源：https://huggingface.co/Xenova/modnet （`onnx/model_quantized.onnx`）
- 原始專案：https://github.com/ZHKKKe/MODNet （Apache-2.0）
- 用途：只有單人照（一張主要的臉）才跑，讓鏡頭模糊的人物邊緣（頭髮）切得準
