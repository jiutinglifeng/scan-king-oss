// 纸张和证件的规格（毫米），以及“匹配纸张尺寸”：拉正后的比例接近某种标准纸时，把图片调成那种纸的准确比例。
// 纯数据和算术，逻辑层、视图层都能用。

/** 常用纸张，w × h 都是竖放时的毫米数 */
export const PAPERS = {
  A3: { name: 'A3', w: 297, h: 420 },
  A4: { name: 'A4', w: 210, h: 297 },
  A5: { name: 'A5', w: 148, h: 210 },
  B5: { name: 'B5', w: 176, h: 250 },
  Letter: { name: 'Letter', w: 215.9, h: 279.4 },
  Legal: { name: 'Legal', w: 215.9, h: 355.6 },
};

/** 导出 PDF 时可选的页面尺寸（auto：按每页识别出的纸张，没识别出的按 A4 摆放；image：页面等于图片大小） */
export const PDF_PAGE_OPTIONS = [
  { key: 'auto', name: '自动匹配' },
  { key: 'A4', name: 'A4' },
  { key: 'A3', name: 'A3' },
  { key: 'A5', name: 'A5' },
  { key: 'B5', name: 'B5' },
  { key: 'Letter', name: 'Letter' },
  { key: 'Legal', name: 'Legal' },
  { key: 'image', name: '原图尺寸' },
];

/**
 * 证件规格。sides：要拍的面；r：圆角半径（毫米），只有卡片类有。
 * 身份证、银行卡、社保卡是 ISO/IEC 7810 ID-1（85.6 × 53.98）；驾驶证、行驶证每页约 88 × 60；
 * 护照资料页约 125 × 88；户口本内页约 143 × 105。
 */
export const CARD_TYPES = [
  { key: 'idcard', name: '身份证', w: 85.6, h: 53.98, r: 3.18, sides: ['人像面', '国徽面'] },
  { key: 'bankcard', name: '银行卡', w: 85.6, h: 53.98, r: 3.18, sides: ['正面', '背面'] },
  { key: 'social', name: '社保卡', w: 85.6, h: 53.98, r: 3.18, sides: ['正面', '背面'] },
  { key: 'driver', name: '驾驶证', w: 88, h: 60, r: 0, sides: ['正页', '副页'] },
  { key: 'vehicle', name: '行驶证', w: 88, h: 60, r: 0, sides: ['正页', '副页'] },
  { key: 'passport', name: '护照', w: 125, h: 88, r: 0, sides: ['资料页'] },
  { key: 'hukou', name: '户口本', w: 143, h: 105, r: 0, sides: ['户主页', '本人页'] },
  { key: 'card', name: '其他卡证', w: 85.6, h: 53.98, r: 3.18, sides: ['正面', '背面'] },
];

export const cardType = (key) => CARD_TYPES.find((c) => c.key === key) || CARD_TYPES[0];

/**
 * 按长宽比猜纸张：A 系列（含 B5，比例都约 1.414）、Letter（1.294）、Legal（1.647）。
 * 相差 tol（默认 6%）以内才算；返回 { key, ratio } 或 null。A 系列统一记作 A4（照片里分不出 A3、A4、A5 的大小）。
 */
export function matchPaper(w, h, tol = 0.06) {
  const r = Math.max(w, h) / Math.min(w, h);
  // 国内绝大多数是 A4：A 系列放宽，Letter、Legal 从严（比例估计有几个百分点的误差，不收紧会把 A4 判成 Letter）
  const cands = [
    { key: 'A4', ratio: 297 / 210, tol },
    { key: 'Letter', ratio: 279.4 / 215.9, tol: tol * 0.4 },
    { key: 'Legal', ratio: 355.6 / 215.9, tol: tol * 0.5 },
    { key: 'ID1', ratio: 85.6 / 53.98, tol: tol * 0.6 }, // 身份证、银行卡：只校正比例，不算纸张（导出 PDF 时按 A4 摆放）
  ];
  let best = null;
  for (const c of cands) {
    const d = Math.abs(r - c.ratio) / c.ratio;
    if (d < c.tol && (!best || d < best.d)) best = { ...c, d };
  }
  return best ? { key: best.key, ratio: best.ratio } : null;
}

/** 把 w×h 调成指定比例（长/短）时的目标尺寸：长边不变，短边按比例算 */
export function sizeForRatio(w, h, ratio) {
  if (w >= h) return { w, h: Math.round(w / ratio) };
  return { w: Math.round(h / ratio), h };
}

/**
 * 由照片里纸张的四个角反推纸张真实的宽高比（宽/高）。
 * 方法：Zhang & He《Whiteboard scanning and image enhancement》（2007）——假设主点在画面中心、像素是方的，
 * 用四角先求相机焦距，再在去掉透视后的平面上量两条边的长度比。
 * q：按 左上/右上/右下/左下 排的四个点（像素坐标）；W、H：照片尺寸。
 * 透视太弱（接近正拍）时焦距解不出来，退回用对边长度的平均值。
 */
export function aspectFromQuad(q, W, H) {
  const side = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const fallback = (side(q[0], q[1]) + side(q[3], q[2])) / (side(q[0], q[3]) + side(q[1], q[2]));
  const u0 = W / 2, v0 = H / 2;
  // 论文的顺序：m1 左上、m2 右上、m3 左下、m4 右下（齐次坐标）
  const m1 = [q[0].x, q[0].y, 1], m2 = [q[1].x, q[1].y, 1], m3 = [q[3].x, q[3].y, 1], m4 = [q[2].x, q[2].y, 1];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c14 = cross(m1, m4);
  const k2 = dot(c14, m3) / dot(cross(m2, m4), m3);
  const k3 = dot(c14, m2) / dot(cross(m3, m4), m2);
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
  const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];
  if (Math.abs(n2[2]) < 1e-7 || Math.abs(n3[2]) < 1e-7) return fallback;
  const f2 = -((n2[0] * n3[0] - (n2[0] * n3[2] + n2[2] * n3[0]) * u0 + n2[2] * n3[2] * u0 * u0) +
    (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + n2[2] * n3[2] * v0 * v0)) / (n2[2] * n3[2]);
  if (!(f2 > 0)) return fallback;
  const f = Math.sqrt(f2);
  // 焦距不合理（等效焦距超出 0.4～4 倍画面长边）时不信
  const L = Math.max(W, H);
  if (f < 0.4 * L || f > 4 * L) return fallback;
  // n^T (A^-T A^-1) n，A = [[f,0,u0],[0,f,v0],[0,0,1]]
  const q2 = (n) => {
    const x = (n[0] - u0 * n[2]) / f, y = (n[1] - v0 * n[2]) / f;
    return x * x + y * y + n[2] * n[2];
  };
  const r = Math.sqrt(q2(n2) / q2(n3));
  if (!(r > 0.2 && r < 5)) return fallback;
  return r;
}

export const mm2px = (mm, dpi) => Math.round((mm / 25.4) * dpi);
export const mm2pt = (mm) => (mm / 25.4) * 72;
