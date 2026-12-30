// 用 onnxruntime-web 跑文字修复模型。只在视图层（WebView）里用。
import { ort, loadModel } from './ml_ort.js';

let session = null;

export async function initTextSR(base, file = 'textsr.onnx') {
  if (!session) session = await loadModel(base, file);
  return session;
}

/** prep：textsrPrepare 的结果；返回两倍尺寸的亮度 Float32Array，交给 textsrCompose */
export async function runTextSR(prep) {
  const x = new ort.Tensor('float32', prep.y, [1, 1, prep.h, prep.w]);
  const out = await session.run({ x });
  return out.y.data;
}
