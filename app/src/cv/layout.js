// 证件拼版：把拉正、增强后的卡片按真实尺寸排到 A4 上（打印出来和原件一样大）。
// 尺寸依据：身份证、银行卡都是 ISO/IEC 7810 ID-1 规格，85.60 × 53.98 毫米，圆角半径 3.18 毫米。

export const A4_MM = { w: 210, h: 297 };
export const ID1_MM = { w: 85.6, h: 53.98, r: 3.18 };

const mm2px = (mm, dpi) => Math.round((mm / 25.4) * dpi);

/** 卡片缩放到真实尺寸，竖着的先转成横的；四个圆角外面涂白 */
function prepareCard(cv, rgb, dpi) {
  const W = mm2px(ID1_MM.w, dpi), H = mm2px(ID1_MM.h, dpi), R = mm2px(ID1_MM.r, dpi);
  const src = new cv.Mat();
  const out = new cv.Mat();
  try {
    if (rgb.rows > rgb.cols) cv.rotate(rgb, src, cv.ROTATE_90_CLOCKWISE);
    else rgb.copyTo(src);
    // 每边裁 1%：四角定位的几个像素误差会在边上带进一线背景，卡片边缘裁掉一点看不出来
    const mx = Math.round(src.cols * 0.01), my = Math.round(src.rows * 0.01);
    const inner = src.roi(new cv.Rect(mx, my, src.cols - 2 * mx, src.rows - 2 * my));
    cv.resize(inner, out, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    inner.delete();
    const d = out.data;
    // 圆角：四个角各一个 R×R 区域，落在圆弧外的像素涂白（边缘做 1 像素抗锯齿）
    for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
      const dist = Math.hypot(R - x - 0.5, R - y - 0.5);
      const a = Math.min(1, Math.max(0, dist - R + 0.5)); // 0 在圆内，1 在圆外
      if (a <= 0) continue;
      for (const [xx, yy] of [[x, y], [W - 1 - x, y], [x, H - 1 - y], [W - 1 - x, H - 1 - y]]) {
        const i = (yy * W + xx) * 3;
        for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] * (1 - a) + 255 * a);
      }
    }
    return out.clone();
  } finally {
    src.delete(); out.delete();
  }
}

/**
 * 把 1～2 张卡片排到一张 A4 上，返回 RGB Mat。
 * 两张时上下排列（正面在上），中心分别在页面高度的 30% 和 70%；一张时居中。
 * opts.dpi 默认 300（A4 为 2480×3508）
 */
export function layoutCardsA4(cv, cards, opts = {}) {
  const dpi = opts.dpi || 300;
  const PW = mm2px(A4_MM.w, dpi), PH = mm2px(A4_MM.h, dpi);
  const page = new cv.Mat(PH, PW, cv.CV_8UC3, new cv.Scalar(255, 255, 255));
  const centers = cards.length === 1 ? [0.5] : [0.3, 0.7];
  cards.slice(0, 2).forEach((card, i) => {
    const c = prepareCard(cv, card, dpi);
    try {
      const x = Math.round((PW - c.cols) / 2), y = Math.round(PH * centers[i] - c.rows / 2);
      const roi = page.roi(new cv.Rect(x, y, c.cols, c.rows));
      c.copyTo(roi);
      roi.delete();
    } finally { c.delete(); }
  });
  return page;
}
