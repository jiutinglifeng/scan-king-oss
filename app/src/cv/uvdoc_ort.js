// 用 onnxruntime-web 跑 UVDoc（比 OpenCV.js 自带的推理模块快约 4 倍）。只在视图层（WebView）里用。
import { ort, loadModel } from './ml_ort.js';
import { UVDOC_IN } from './uvdoc.js';

export { loadBytes } from './ml_ort.js';
let session = null;

/** 加载推理引擎和模型。base：静态资源目录（如 'static/ml/'） */
export async function initUVDoc(base) {
  if (!session) session = await loadModel(base, 'uvdoc.onnx');
  return session;
}

/** 推理：input 为 uvdocPrepare 给出的 Float32Array，返回网格 Float32Array（2×45×31） */
export async function runUVDoc(input) {
  const x = new ort.Tensor('float32', input, [1, 3, UVDOC_IN.h, UVDOC_IN.w]);
  const out = await session.run({ image: x });
  return out.grid.data;
}
