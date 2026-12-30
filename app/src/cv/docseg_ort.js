// 用 onnxruntime-web 跑找纸模型。只在视图层（WebView）里用。
import { ort, loadModel } from './ml_ort.js';
import { DOCSEG_IN, docsegProb } from './docseg.js';

let session = null;

export async function initDocSeg(base, file = 'docseg_fp16.onnx') {
  if (!session) session = await loadModel(base, file);
  return session;
}

/** input：docsegPrepare 的结果；返回 docsegProb 概率图 */
export async function runDocSeg(input) {
  const x = new ort.Tensor('float32', input, [1, 3, DOCSEG_IN, DOCSEG_IN]);
  const out = await session.run({ img: x });
  return docsegProb(out.mask.data);
}
