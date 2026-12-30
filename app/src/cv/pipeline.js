// 扫描的核心图像算法。只依赖传入的 cv（OpenCV.js），不碰页面，方便以后在别处复用。
// 页面只从这个文件引入；具体实现分在同目录的几个文件里。
import { findDocument } from './quad.js';
import { enhanceDocument, enhanceCard, toBlackWhite } from './enhance.js';
import { layoutCardsA4 } from './layout.js';
import { detectOrientation } from './orient.js';

export { findDocument, enhanceDocument, enhanceCard, toBlackWhite, layoutCardsA4, detectOrientation };

/** 找纸张四角。返回原图坐标下按 左上/右上/右下/左下 排序的 4 个点，没把握时返回 null */
export function detectQuad(cv, src) {
  const r = findDocument(cv, src);
  return r.score >= 0.5 ? r.quad : null;
}

/** 第 1 轮的基础算法（边缘 → 最大凸四边形），留作对照 */
export function detectQuadBasic(cv, src, maxSide = 800) {
  const scale = Math.min(1, maxSide / Math.max(src.cols, src.rows));
  const small = new cv.Mat();
  const gray = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  const kClose = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
  const kDil = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  let best = null;
  try {
    cv.resize(src, small, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.morphologyEx(gray, gray, cv.MORPH_CLOSE, kClose); // 抹掉纸上的文字，只留纸张轮廓
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, edges, 40, 120);
    cv.dilate(edges, edges, kDil);
    cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const minArea = small.cols * small.rows * 0.12;
    let bestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area > minArea && area > bestArea) {
        const approx = new cv.Mat();
        cv.approxPolyDP(c, approx, 0.02 * cv.arcLength(c, true), true);
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          bestArea = area;
          best = Array.from(approx.data32S);
        }
        approx.delete();
      }
      c.delete();
    }
  } finally {
    small.delete(); gray.delete(); edges.delete(); contours.delete(); hier.delete(); kClose.delete(); kDil.delete();
  }
  if (!best) return null;
  const pts = [];
  for (let i = 0; i < 8; i += 2) pts.push({ x: best[i] / scale, y: best[i + 1] / scale });
  const bySum = [...pts].sort((a, b) => (a.x + a.y) - (b.x + b.y));
  const byDiff = [...pts].sort((a, b) => (a.x - a.y) - (b.x - b.y));
  return [bySum[0], byDiff[3], bySum[3], byDiff[0]];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 透视拉正，输入 RGBA / RGB / 灰度，输出 RGB。
 * trim：四周各裁掉的比例（默认 0.5%）。四角定位有几个像素的误差，不裁的话边上常带进一线背景。
 * maxSide：输出长边上限。
 */
export function warpToRect(cv, src, q, trim = 0.005, maxSide = 3508) {
  let W = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  let H = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  // 输出长边封顶（默认 3508，即 A4 在 300dpi 下的长边）：4800 万像素的照片拉正后不必保留全部像素，
  // 否则后续增强时同时存在的几张全尺寸图会占掉上 GB 的 WASM 内存
  const k = Math.min(1, maxSide / Math.max(W, H));
  W = Math.round(W * k); H = Math.round(H * k);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [q[0].x, q[0].y, q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y]);
  const tx = W * trim, ty = H * trim;
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [-tx, -ty, W - tx, -ty, W - tx, H - ty, -tx, H - ty]);
  const M = cv.getPerspectiveTransform(from, to);
  const warped = new cv.Mat();
  const rgb = new cv.Mat();
  try {
    cv.warpPerspective(src, warped, M, new cv.Size(Math.round(W - 2 * tx), Math.round(H - 2 * ty)), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    if (warped.channels() === 4) cv.cvtColor(warped, rgb, cv.COLOR_RGBA2RGB);
    else if (warped.channels() === 1) cv.cvtColor(warped, rgb, cv.COLOR_GRAY2RGB);
    else warped.copyTo(rgb);
  } finally {
    from.delete(); to.delete(); M.delete(); warped.delete();
  }
  return rgb;
}

/** 去阴影：在缩小图上估计“纸张底色”，放大后用原图除以底色 */
export function removeShadow(cv, rgb) {
  const scale = Math.min(1, 480 / Math.max(rgb.cols, rgb.rows));
  const small = new cv.Mat();
  const bg = new cv.Mat();
  const out = new cv.Mat();
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9));
  try {
    cv.resize(rgb, small, new cv.Size(Math.round(rgb.cols * scale), Math.round(rgb.rows * scale)), 0, 0, cv.INTER_AREA);
    cv.dilate(small, small, k);
    cv.medianBlur(small, small, 21);
    cv.resize(small, bg, new cv.Size(rgb.cols, rgb.rows), 0, 0, cv.INTER_LINEAR);
    cv.divide(rgb, bg, out, 255, -1);
    out.convertTo(out, -1, 1.12, -18);
  } finally {
    small.delete(); bg.delete(); k.delete();
  }
  return out;
}

/** 黑白文档 */
export function toBlackWhiteBasic(cv, rgb) {
  const gray = new cv.Mat();
  const bw = new cv.Mat();
  try {
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    let block = Math.round(Math.max(rgb.cols, rgb.rows) / 60);
    if (block % 2 === 0) block += 1;
    cv.adaptiveThreshold(gray, bw, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, Math.max(block, 15), 14);
  } finally {
    gray.delete();
  }
  return bw;
}
