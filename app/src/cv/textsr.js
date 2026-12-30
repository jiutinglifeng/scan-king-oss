// 文字修复模型（自训，见 找纸模型训练记录.md 附录）：亮度两倍超分辨率，替换增强最后那一步插值放大。
// 这里只管输入准备和输出合成，和推理引擎无关：App 里用 textsr_ort.js，Node 评测脚本直接用 onnxruntime-web。
// 模型输入 'x'：1×1×h×w，亮度 0~1；输出 'y'：1×1×2h×2w。
// 用法：enhanceDocument(cv, rgb, { minSide: 0 }) 在原尺寸上增强 → textsrPrepare → 推理 → textsrCompose。

/** 增强后的 RGB Mat → { y: Float32Array 亮度, w, h, ycc: YCrCb Mat（调用方不用管，compose 时释放） } */
export function textsrPrepare(cv, rgb) {
  const ycc = new cv.Mat();
  cv.cvtColor(rgb, ycc, cv.COLOR_RGB2YCrCb);
  const w = ycc.cols, h = ycc.rows, d = ycc.data;
  const y = new Float32Array(w * h);
  for (let i = 0, j = 0; i < y.length; i++, j += 3) y[i] = d[j] / 255;
  return { y, w, h, ycc };
}

/** 模型输出的亮度（Float32Array，2w×2h）+ 原色度 → 两倍尺寸的 RGB Mat（调用方 delete） */
export function textsrCompose(cv, prep, yOut) {
  const W = prep.w * 2, H = prep.h * 2;
  const up = new cv.Mat();
  const out = new cv.Mat();
  try {
    cv.resize(prep.ycc, up, new cv.Size(W, H), 0, 0, cv.INTER_CUBIC);
    const d = up.data;
    for (let i = 0, j = 0; i < W * H; i++, j += 3) {
      const v = yOut[i] * 255;
      d[j] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5;
    }
    cv.cvtColor(up, out, cv.COLOR_YCrCb2RGB);
  } catch (e) {
    out.delete();
    throw e;
  } finally {
    up.delete();
    prep.ycc.delete();
  }
  return out;
}
