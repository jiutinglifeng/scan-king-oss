// 用 UVDoc 模型做曲面展平（模型：https://github.com/tanguymagne/UVDoc，代码 MIT 许可）。
// 模型输入 488×712 的 RGB（0~1），输出 2×45×31 的网格：输出图上每个网格点对应输入图里的位置（-1~1）。
// 网络通过 OpenCV.js 自带的推理模块（cv.dnn）运行，和找四角、增强共用同一份 OpenCV.js。
//
// 流程：按找到的四角裁出纸张附近的区域（四周留一点背景，模型训练时见过背景）→ 缩到 488×712 推理
//       → 网格换算回原图坐标 → 放大成逐像素映射，全分辨率重采样一次。

export const UVDOC_IN = { w: 488, h: 712 };
const GRID = { w: 31, h: 45 };

/** 从 ONNX 文件内容加载网络（Uint8Array）。返回 cv.dnn_Net，调用方负责保存复用 */
export function loadUVDoc(cv, bytes) {
  const name = 'uvdoc.onnx';
  try { cv.FS_unlink('/' + name); } catch (e) { /* 第一次加载时不存在 */ }
  cv.FS_createDataFile('/', name, bytes, true, false, false);
  return cv.readNetFromONNX(name);
}

function toRGB(cv, src, dst) {
  const c = src.channels();
  if (c === 4) cv.cvtColor(src, dst, cv.COLOR_RGBA2RGB);
  else if (c === 1) cv.cvtColor(src, dst, cv.COLOR_GRAY2RGB);
  else src.copyTo(dst);
}

/**
 * 用模型算展平映射。src：原图（RGBA/RGB）；quad：找到的四角（原图坐标，可为 null 表示整张图）。
 * opts.margin：裁剪时四周留的背景比例（默认 0.04）；opts.maxSide：输出长边上限（默认 3508）。
 * 返回映射器 { OW, OH, map(x, y), ms }，交给 dewarp.js 的 refineAndRemap 做内部直线修正和重采样。
 */
export function uvdocMapper(cv, net, src, quad, opts = {}) {
  const prep = uvdocPrepare(cv, src, quad, opts);
  const t0 = performance.now();
  const blobM = cv.matFromArray(1, prep.input.length, cv.CV_32FC1, prep.input);
  // cv.dnn 要 4 维 blob：用 blobFromImage 的结果形状，数据直接覆盖
  const tmp = new cv.Mat(UVDOC_IN.h, UVDOC_IN.w, cv.CV_8UC3);
  const blob = cv.blobFromImage(tmp, 1, new cv.Size(UVDOC_IN.w, UVDOC_IN.h), new cv.Scalar(0, 0, 0, 0), false, false);
  blob.data32F.set(prep.input);
  let out = null, gxy;
  try {
    net.setInput(blob);
    out = net.forward();
    gxy = Float32Array.from(out.data32F);
  } finally { blobM.delete(); tmp.delete(); blob.delete(); if (out) out.delete(); }
  const M = uvdocMapperFromGrid(gxy, prep.info, opts);
  M.ms = performance.now() - t0;
  return M;
}

/**
 * 准备模型输入（和推理引擎无关）：返回 { input: Float32Array(3×712×488，CHW，0~1), info }。
 * 推理可以用 cv.dnn（uvdocMapper），也可以用 onnxruntime-web 等，得到网格后交给 uvdocMapperFromGrid。
 */
export function uvdocPrepare(cv, src, quad, opts = {}) {
  const margin = opts.margin ?? 0.04;
  let x0 = 0, y0 = 0, x1 = src.cols, y1 = src.rows;
  if (quad) {
    const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    x0 = Math.floor(Math.min(...xs) - bw * margin);
    y0 = Math.floor(Math.min(...ys) - bh * margin);
    x1 = Math.ceil(Math.max(...xs) + bw * margin);
    y1 = Math.ceil(Math.max(...ys) + bh * margin);
  }
  // 纸贴着画面边缘（或超出画面）时，裁剪框会伸到画面外：画面外补深灰色。
  // 不补的话模型看不到纸的尽头，会把纸边估到纸面里面，切掉页脚、把角卷起来。
  const pad = opts.pad ?? 0.03;
  const minPadX = Math.round((x1 - x0) * pad), minPadY = Math.round((y1 - y0) * pad);
  // 只在纸本身贴着画面边缘时补（四角离画面边不到 1%）；只是留的余量出了画面，照旧裁掉
  const near = 0.01 * Math.max(src.cols, src.rows);
  const qx = quad ? quad.map((p) => p.x) : [0, src.cols], qy = quad ? quad.map((p) => p.y) : [0, src.rows];
  const touches = { l: Math.min(...qx) <= near, t: Math.min(...qy) <= near, r: Math.max(...qx) >= src.cols - near, b: Math.max(...qy) >= src.rows - near };
  if (!touches.l) x0 = Math.max(0, x0);
  if (!touches.t) y0 = Math.max(0, y0);
  if (!touches.r) x1 = Math.min(src.cols, x1);
  if (!touches.b) y1 = Math.min(src.rows, y1);
  if (touches.l) x0 = Math.min(x0, -minPadX);
  if (touches.t) y0 = Math.min(y0, -minPadY);
  if (touches.r) x1 = Math.max(x1, src.cols + minPadX);
  if (touches.b) y1 = Math.max(y1, src.rows + minPadY);
  const rx0 = Math.max(0, x0), ry0 = Math.max(0, y0), rx1 = Math.min(src.cols, x1), ry1 = Math.min(src.rows, y1);
  const cw = x1 - x0, ch = y1 - y0;
  // 横向的纸先转成竖向喂给模型（模型输入是竖的），网格再转回来
  const land = cw > ch;
  const roi = src.roi(new cv.Rect(rx0, ry0, rx1 - rx0, ry1 - ry0));
  const rgb0 = new cv.Mat(), rgb = new cv.Mat(), rot = new cv.Mat(), small = new cv.Mat();
  const input = new Float32Array(3 * UVDOC_IN.w * UVDOC_IN.h);
  try {
    toRGB(cv, roi, rgb0);
    const padColor = opts.padColor ?? 40;
    cv.copyMakeBorder(rgb0, rgb, ry0 - y0, y1 - ry1, rx0 - x0, x1 - rx1, cv.BORDER_CONSTANT, new cv.Scalar(padColor, padColor, padColor, 255));
    if (land) cv.rotate(rgb, rot, cv.ROTATE_90_CLOCKWISE); else rgb.copyTo(rot);
    cv.resize(rot, small, new cv.Size(UVDOC_IN.w, UVDOC_IN.h), 0, 0, cv.INTER_AREA);
    const d = small.data, P = UVDOC_IN.w * UVDOC_IN.h;
    for (let i = 0, j = 0; i < P; i++, j += 3) { input[i] = d[j] / 255; input[P + i] = d[j + 1] / 255; input[2 * P + i] = d[j + 2] / 255; }
  } finally {
    roi.delete(); rgb0.delete(); rgb.delete(); rot.delete(); small.delete();
  }
  return { input, info: { x0, y0, cw, ch, land } };
}

/** 模型输出的网格（Float32Array，2×45×31）→ 映射器 { OW, OH, map(x, y) } */
export function uvdocMapperFromGrid(gxy, info, opts = {}) {
  const { x0, y0, cw, ch, land } = info;
  const maxSide = opts.maxSide ?? 3508;
  const ms = 0;
  // 2. 网格点：模型坐标（-1~1，在“竖放后的裁剪图”里）→ 原图像素坐标
  const RW = land ? ch : cw, RH = land ? cw : ch; // 竖放后的裁剪图尺寸
  const N = GRID.w * GRID.h;
  const toSrc = (gx, gy) => {
    const rx = ((gx + 1) / 2) * (RW - 1), ry = ((gy + 1) / 2) * (RH - 1);
    // 顺时针转 90° 把原裁剪图 (x, y) 变到 (ch-1-y, x)；逆变换：竖放图 (rx, ry) → 原图 (ry, ch-1-rx)
    const x = land ? ry : rx, y = land ? ch - 1 - rx : ry;
    return [x + x0, y + y0];
  };
  // 竖放坐标系下的网格（45 行 31 列）；横向纸张的输出要再转回横向
  const Gx = new Float32Array(N), Gy = new Float32Array(N);
  for (let i = 0; i < N; i++) { const [x, y] = toSrc(gxy[i], gxy[N + i]); Gx[i] = x; Gy[i] = y; }

  // 3. 输出尺寸：沿网格量出纸的长宽（像素），封顶 maxSide
  const rowLen = (j) => { let s = 0; for (let i = 1; i < GRID.w; i++) s += Math.hypot(Gx[j * GRID.w + i] - Gx[j * GRID.w + i - 1], Gy[j * GRID.w + i] - Gy[j * GRID.w + i - 1]); return s; };
  const colLen = (i) => { let s = 0; for (let j = 1; j < GRID.h; j++) s += Math.hypot(Gx[j * GRID.w + i] - Gx[(j - 1) * GRID.w + i], Gy[j * GRID.w + i] - Gy[(j - 1) * GRID.w + i]); return s; };
  let PW = Math.max(rowLen(0), rowLen(GRID.h >> 1), rowLen(GRID.h - 1));
  let PH = Math.max(colLen(0), colLen(GRID.w >> 1), colLen(GRID.w - 1));
  const k = Math.min(1, maxSide / Math.max(PW, PH));
  PW = Math.round(PW * k); PH = Math.round(PH * k);
  // 横向纸：竖放结果再逆时针转回去，等价于输出 (u, v) 取竖放网格的 (行=PW-1-u 方向……)。直接按转回后的尺寸建映射
  const outW = land ? PH : PW, outH = land ? PW : PH;

  const sample = (G, gx, gy) => {
    gx = Math.max(0, Math.min(GRID.w - 1, gx)); gy = Math.max(0, Math.min(GRID.h - 1, gy));
    const i = Math.min(GRID.w - 2, Math.floor(gx)), j = Math.min(GRID.h - 2, Math.floor(gy));
    const rx = gx - i, ry = gy - j, a = j * GRID.w + i, b = a + GRID.w;
    return (G[a] * (1 - rx) + G[a + 1] * rx) * (1 - ry) + (G[b] * (1 - rx) + G[b + 1] * rx) * ry;
  };
  // 外推版：坐标超出网格时沿最外一圈格子线性外推（给 anchorMapper 把纸张范围往外扩用）
  const sampleExt = (G, gx, gy) => {
    const i = Math.max(0, Math.min(GRID.w - 2, Math.floor(gx))), j = Math.max(0, Math.min(GRID.h - 2, Math.floor(gy)));
    const rx = gx - i, ry = gy - j, a = j * GRID.w + i, b = a + GRID.w;
    return (G[a] * (1 - rx) + G[a + 1] * rx) * (1 - ry) + (G[b] * (1 - rx) + G[b + 1] * rx) * ry;
  };
  // 映射器：输出坐标 (x, y)（0..outW, 0..outH）→ 原图坐标
  const mk = (S) => (x, y) => {
    let u, v;
    // 竖放结果逆时针转 90° 得到横向输出：横向 (x, y) 对应竖放的 (PW-1-y, x)
    if (land) { u = 1 - y / outH; v = x / outW; } else { u = x / outW; v = y / outH; }
    const gx = u * (GRID.w - 1), gy = v * (GRID.h - 1);
    return { x: S(Gx, gx, gy), y: S(Gy, gx, gy) };
  };
  return { OW: outW, OH: outH, map: mk(sample), mapExt: mk(sampleExt), ms, grid: { Gx, Gy, w: GRID.w, h: GRID.h, land } };
}
