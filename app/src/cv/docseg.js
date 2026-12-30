// 找纸模型（自训的分割模型，见 找纸模型训练记录.md）：输入照片，输出“要扫的那张纸露在外面的部分”。
// 这里只管输入准备和输出换算，和推理引擎无关：App 里用 docseg_ort.js，Node 评测脚本直接用 onnxruntime-web。
// 模型输入 'img'：1×3×384×384，RGB，照片直接拉伸成正方形，按 ImageNet 均值方差归一化；输出 'mask'：1×1×384×384 的 logits。

export const DOCSEG_IN = 384;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** 原图（RGBA/RGB/灰度 Mat）→ 模型输入 Float32Array（CHW） */
export function docsegPrepare(cv, src) {
  const S = DOCSEG_IN;
  const small = new cv.Mat();
  const input = new Float32Array(3 * S * S);
  try {
    cv.resize(src, small, new cv.Size(S, S), 0, 0, cv.INTER_AREA);
    const d = small.data, c = small.channels(), P = S * S;
    for (let i = 0, j = 0; i < P; i++, j += c) {
      const r = d[j], g = c >= 3 ? d[j + 1] : r, b = c >= 3 ? d[j + 2] : r;
      input[i] = (r / 255 - MEAN[0]) / STD[0];
      input[P + i] = (g / 255 - MEAN[1]) / STD[1];
      input[2 * P + i] = (b / 255 - MEAN[2]) / STD[2];
    }
  } finally {
    small.delete();
  }
  return input;
}

/** 模型输出 logits → 概率图 { data: Float32Array(384×384), size: 384 }，交给 findDocument 的 opts.segProb */
export function docsegProb(logits) {
  const p = new Float32Array(logits.length);
  for (let i = 0; i < p.length; i++) p[i] = 1 / (1 + Math.exp(-logits[i]));
  return { data: p, size: DOCSEG_IN };
}
