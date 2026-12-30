// 找纸张四角。思路：多路出候选框，统一打分，挑最好的再局部微调。
//   候选来源：① 直线检测后两两组合（横线对 × 竖线对，画面边缘也算一条线）；
//             ② 按“偏白、偏亮”分割出纸面，取外轮廓；③ 边缘图里的大轮廓。
//   打分：沿四条边采样，比较边内、边外各几个像素处的颜色差（Lab 空间），
//         差别大且方向一致（里亮外暗或反过来，整条边保持一致）的边得分高。
//         贴着画面边缘的边（纸张超出画面）不参与计分，只做轻微扣分。
// 所有坐标在内部都用缩小图坐标，最后换算回原图。

const D_IN = 3;      // 边内、边外的采样距离（缩小图像素）
const T_CONTRAST = 14; // 颜色差达到这个值算“满分”

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 输入可能是 RGBA（相机、相册）、RGB 或灰度，统一转成 RGB */
function toRGB(cv, src, dst) {
  const c = src.channels();
  if (c === 4) cv.cvtColor(src, dst, cv.COLOR_RGBA2RGB);
  else if (c === 1) cv.cvtColor(src, dst, cv.COLOR_GRAY2RGB);
  else src.copyTo(dst);
}

/** 把任意 4 点排成 左上、右上、右下、左下（屏幕坐标下顺时针） */
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i;
  return [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]);
}

function quadArea(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}

function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    const s = Math.sign(z);
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}

function anglesOk(q, minDeg = 40) {
  const lim = Math.cos((minDeg * Math.PI) / 180);
  for (let i = 0; i < 4; i++) {
    const p = q[(i + 3) % 4], c = q[i], n = q[(i + 1) % 4];
    const ux = p.x - c.x, uy = p.y - c.y, vx = n.x - c.x, vy = n.y - c.y;
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) + 1e-9);
    if (Math.abs(cos) > lim) return false; // 角度在 [minDeg, 180-minDeg] 之外
  }
  return true;
}

// —— 打分 ——

const RING = [6, 12]; // 判断“像不像纸”的采样深度（缩小图像素），边内、边外各取这两处

function labDist(lab, i, j) {
  const dL = lab[i] - lab[j], da = lab[i + 1] - lab[j + 1], db = lab[i + 2] - lab[j + 2];
  return Math.sqrt(dL * dL + 4 * (da * da + db * db));
}

/**
 * 估计整张图的纸色：画面中间一半区域里，取亮度靠前（85% 分位附近）的像素的中位颜色。
 * 再算每个像素“像纸”的程度 0~1。
 */
function buildPaperMap(ctx) {
  const { lab, W, H } = ctx;
  const Ls = [];
  for (let y = Math.floor(H * 0.25); y < H * 0.75; y += 2) for (let x = Math.floor(W * 0.25); x < W * 0.75; x += 2) Ls.push(lab[(y * W + x) * 3]);
  Ls.sort((a, b) => a - b);
  const Lp = Ls[Math.floor(Ls.length * 0.85)];
  const as = [], bs = [], ls = [];
  for (let y = Math.floor(H * 0.25); y < H * 0.75; y += 2) for (let x = Math.floor(W * 0.25); x < W * 0.75; x += 2) {
    const i = (y * W + x) * 3;
    if (Math.abs(lab[i] - Lp) <= 12) { ls.push(lab[i]); as.push(lab[i + 1]); bs.push(lab[i + 2]); }
  }
  const med = (arr) => { arr.sort((a, b) => a - b); return arr[arr.length >> 1]; };
  const paper = [med(ls), med(as), med(bs)];
  const map = new Float32Array(W * H);
  const tau2 = 28 * 28;
  for (let p = 0, i = 0; p < W * H; p++, i += 3) {
    const dL = lab[i] - paper[0], da = lab[i + 1] - paper[1], db = lab[i + 2] - paper[2];
    map[p] = Math.exp(-(dL * dL + 4 * (da * da + db * db)) / tau2);
  }
  ctx.paper = paper;
  ctx.paperMap = map;
}

/**
 * 沿一条边取采样点。返回 { pts, border }，每个点是若干像素下标：
 *   [边内紧邻, 边外紧邻, 边内 RING..., 边外 RING...]
 * 每个采样点在法线方向 ±tol 像素内找颜色差最大的位置，容忍纸边轻微弯曲和候选框的小偏差。
 */
function sampleSide(ctx, P, Q, n, tol) {
  const { W, H, lab } = ctx;
  const dx = Q.x - P.x, dy = Q.y - P.y;
  const len = Math.hypot(dx, dy);
  const pts = [];
  if (len < 4) return { pts, border: false };
  const nx = dy / len, ny = -dx / len; // 外法线（四点为顺时针时）
  const at = (x, y) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? -1 : yi * W + xi;
  };
  let border = 0;
  for (let k = 0; k < n; k++) {
    const t = 0.08 + (0.84 * (k + 0.5)) / n;
    const x0 = P.x + dx * t, y0 = P.y + dy * t;
    if (at(x0 + nx * D_IN, y0 + ny * D_IN) < 0) { border++; continue; }
    let bs = 0, bestC = -1, bi = -1, bo = -1;
    for (let s = -tol; s <= tol; s++) {
      const x = x0 + nx * s, y = y0 + ny * s;
      const o1 = at(x + nx * D_IN, y + ny * D_IN);
      const i1 = at(x - nx * D_IN, y - ny * D_IN);
      if (o1 < 0 || i1 < 0) continue;
      const c = labDist(lab, i1 * 3, o1 * 3) * (1 - 0.04 * Math.abs(s)); // 偏离原位置轻微扣分
      if (c > bestC) { bestC = c; bs = s; bi = i1; bo = o1; }
    }
    if (bi < 0) continue;
    const x = x0 + nx * bs, y = y0 + ny * bs;
    const pt = [bi, bo];
    for (const d of RING) pt.push(at(x - nx * d, y - ny * d));
    for (const d of RING) pt.push(at(x + nx * d, y + ny * d));
    pts.push(pt);
  }
  return { pts, border: border > n * 0.6 };
}

/**
 * 四边形总分。每条边看两件事，各占一半：
 *   边缘 E：边内、边外紧挨着的两点颜色差（方向要一致：整条边都是里亮外暗，或反过来）；
 *   纸面 R：边内几处像纸的程度 减去 边外几处像纸的程度。
 * 纸内部的文字行、印刷边框：外侧也是纸，R 为负；把桌面圈进来的框：里侧不是纸，R 接近 0。
 * edgeOnly=true 时只算边缘项（用于微调定位）。
 */
function quadScore(ctx, q, n = 40, edgeOnly = false, tol = 3) {
  const { lab, paperMap } = ctx;
  const sides = [];
  for (let i = 0; i < 4; i++) sides.push(sampleSide(ctx, q[i], q[(i + 1) % 4], n, tol));
  const nr = RING.length;
  const out = sides.map((s) => {
    if (s.border) return { border: true, v: 0, E: 0, R: 0 };
    if (s.pts.length < n * 0.3) return { border: false, v: 0, E: 0, R: 0 };
    let pos = 0, neg = 0;
    const es = [], sg = [];
    let rsum = 0, rcnt = 0;
    for (const pt of s.pts) {
      const i1 = pt[0] * 3, o1 = pt[1] * 3;
      es.push(Math.min(labDist(lab, i1, o1) / T_CONTRAST, 1));
      const dL = lab[i1] - lab[o1];
      const g = Math.abs(dL) >= 3 ? Math.sign(dL) : 0;
      sg.push(g);
      if (g > 0) pos++; else if (g < 0) neg++;
      let pin = 0, pout = 0, ci = 0, co = 0;
      for (let k = 0; k < nr; k++) {
        if (pt[2 + k] >= 0) { pin += paperMap[pt[2 + k]]; ci++; }
        if (pt[2 + nr + k] >= 0) { pout += paperMap[pt[2 + nr + k]]; co++; }
      }
      if (ci && co) { rsum += pin / ci - pout / co; rcnt++; }
    }
    const major = pos >= neg ? 1 : -1;
    let esum = 0;
    for (let i = 0; i < es.length; i++) esum += sg[i] === -major ? es[i] * 0.3 : es[i];
    const E = esum / es.length;
    const R = rcnt ? rsum / rcnt : 0;
    return { border: false, E, R, v: edgeOnly ? E : 0.5 * E + 0.5 * R };
  });
  const vs = out.filter((s) => !s.border).map((s) => s.v);
  if (vs.length < 2) return { score: -1, sides: out };
  const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
  const min = Math.min(...vs);
  const borderPenalty = Math.pow(0.9, 4 - vs.length);
  let score = (0.55 * mean + 0.45 * min) * borderPenalty;
  if (!edgeOnly) {
    score += 0.12 * Math.min(1, quadArea(q) / (ctx.W * ctx.H));
    if (pointInQuad(q, ctx.W / 2, ctx.H / 2)) score += 0.04; // 文件通常在画面中间
  }
  return { score, sides: out };
}

function pointInQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const z = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    const s = Math.sign(z);
    if (s === 0) continue;
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}

/** 局部微调：逐个角点在小范围内移动，只要边缘得分变高就接受 */
function refineQuad(ctx, q0, maxMove = Infinity) {
  let q = q0.map((p) => ({ x: p.x, y: p.y }));
  let best = quadScore(ctx, q, 60, true, 1).score;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const lim = { x0: -0.08 * ctx.W, x1: 1.08 * ctx.W, y0: -0.08 * ctx.H, y1: 1.08 * ctx.H };
  for (const step of [6, 3, 1.5, 0.75]) {
    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      for (let i = 0; i < 4; i++) {
        for (const [ux, uy] of dirs) {
          const cand = q.map((p) => ({ x: p.x, y: p.y }));
          cand[i].x = clamp(cand[i].x + ux * step, lim.x0, lim.x1);
          cand[i].y = clamp(cand[i].y + uy * step, lim.y0, lim.y1);
          if (Math.hypot(cand[i].x - q0[i].x, cand[i].y - q0[i].y) > maxMove) continue;
          if (!isConvex(cand)) continue;
          const s = quadScore(ctx, cand, 60, true, 1).score;
          if (s > best + 1e-4) { best = s; q = cand; moved = true; }
        }
      }
      if (!moved) break;
    }
  }
  return q;
}

// —— 候选来源 ①：直线组合 ——

function lineCandidates(cv, ctx, edges) {
  const { W, H } = ctx;
  const minSide = Math.min(W, H);
  const lines = new cv.Mat();
  const segs = [];
  try {
    cv.HoughLinesP(edges, lines, 1, Math.PI / 180, 30, Math.round(minSide * 0.08), Math.round(minSide * 0.02));
    const d = lines.data32S;
    // 注意：OpenCV.js 5.0 的输出是 1 行 N 列，不能按 rows 数
    for (let i = 0; i < d.length / 4; i++) segs.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]]);
  } finally { lines.delete(); }

  // 每条线段延长成整条直线：横线记 (左端 y, 右端 y)，竖线记 (上端 x, 下端 x)，相近的合并
  const hs = [], vs = [];
  const tol = minSide * 0.012;
  for (const [x1, y1, x2, y2] of segs) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    if (Math.abs(dx) >= Math.abs(dy)) {
      const m = dy / dx;
      const a = y1 - m * x1, b = y1 + m * (W - 1 - x1);
      addLine(hs, a, b, len, tol);
    } else {
      const m = dx / dy;
      const a = x1 - m * y1, b = x1 + m * (H - 1 - y1);
      addLine(vs, a, b, len, tol);
    }
  }
  const top = (arr, k) => arr.sort((p, q) => q.len - p.len).slice(0, k);
  const H2 = top(hs, 14).concat([{ a: 0, b: 0, len: 0, edge: true }, { a: H - 1, b: H - 1, len: 0, edge: true }]);
  const V2 = top(vs, 14).concat([{ a: 0, b: 0, len: 0, edge: true }, { a: W - 1, b: W - 1, len: 0, edge: true }]);
  ctx.hLines = top(hs, 40);
  ctx.vLines = top(vs, 40);

  const inter = (h, v) => {
    // 横线 y = h.a + (h.b-h.a) * x/(W-1)；竖线 x = v.a + (v.b-v.a) * y/(H-1)
    const ka = (h.b - h.a) / (W - 1), kb = (v.b - v.a) / (H - 1);
    const x = (v.a + kb * h.a) / (1 - ka * kb);
    return { x, y: h.a + ka * x };
  };
  const out = [];
  const minGapY = H * 0.15, minGapX = W * 0.15;
  for (let i = 0; i < H2.length; i++) for (let j = 0; j < H2.length; j++) {
    const t = H2[i], b = H2[j];
    if ((b.a + b.b) / 2 - (t.a + t.b) / 2 < minGapY) continue;
    for (let k = 0; k < V2.length; k++) for (let l = 0; l < V2.length; l++) {
      const L = V2[k], R = V2[l];
      if ((R.a + R.b) / 2 - (L.a + L.b) / 2 < minGapX) continue;
      const q = [inter(t, L), inter(t, R), inter(b, R), inter(b, L)];
      if (q.some((p) => p.x < -0.1 * W || p.x > 1.1 * W || p.y < -0.1 * H || p.y > 1.1 * H)) continue;
      out.push(q);
    }
  }
  return out;
}

function addLine(arr, a, b, len, tol) {
  for (const g of arr) {
    if (Math.abs(g.a - a) < tol && Math.abs(g.b - b) < tol) {
      const w = g.len + len;
      g.a = (g.a * g.len + a * len) / w;
      g.b = (g.b * g.len + b * len) / w;
      g.len = w;
      return;
    }
  }
  arr.push({ a, b, len });
}

// —— 候选来源 ②③：区域和轮廓 ——

/** 凸包化简成四边形：反复去掉“贡献面积最小”的顶点，直到剩 4 个 */
export function hullToQuad(pts) {
  let p = pts.slice();
  while (p.length > 4) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      if (area < ba) { ba = area; bi = i; }
    }
    p.splice(bi, 1);
  }
  return p.length === 4 ? orderQuad(p) : null;
}

export function contourQuads(cv, bin, minArea, out) {
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  try {
    cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      if (cv.contourArea(c) >= minArea) {
        const hull = new cv.Mat();
        cv.convexHull(c, hull, false, true);
        const pts = [];
        for (let k = 0; k < hull.rows; k++) pts.push({ x: hull.data32S[k * 2], y: hull.data32S[k * 2 + 1] });
        hull.delete();
        const q = hullToQuad(pts);
        if (q) out.push(q);
      }
      c.delete();
    }
  } finally { contours.delete(); hier.delete(); }
}

function regionCandidates(cv, ctx, L, edges) {
  const { W, H, lab } = ctx;
  const out = [];
  const minArea = W * H * 0.08;
  const white = new cv.Mat(H, W, cv.CV_8UC1);
  const bin = new cv.Mat();
  const k5 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  const k9 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
  try {
    // “偏白”程度：亮度减去色度
    const wd = white.data;
    for (let i = 0, j = 0; i < wd.length; i++, j += 3) {
      const a = lab[j + 1] - 128, b = lab[j + 2] - 128;
      wd[i] = clamp(lab[j] - 1.5 * Math.sqrt(a * a + b * b), 0, 255);
    }
    for (const m of [white, L]) {
      cv.threshold(m, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      cv.morphologyEx(bin, bin, cv.MORPH_OPEN, k5);
      cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k9);
      contourQuads(cv, bin, minArea, out);
    }
    // 边缘图闭运算后的大轮廓（老办法，换成凸包化简，不再要求恰好 4 个点）
    cv.morphologyEx(edges, bin, cv.MORPH_CLOSE, k9);
    contourQuads(cv, bin, minArea, out);
  } finally { white.delete(); bin.delete(); k5.delete(); k9.delete(); }
  return out;
}

// —— 前景分割（GrabCut）——

/**
 * 在很小的图上做 GrabCut：画面四周一圈当背景，中间当“可能是前景”，让它自己分出纸面。
 * 返回 { map: 每个像素属于纸面的程度 0~1（工作分辨率）, bin: 二值 Mat（调用方负责 delete）, frac: 前景占比 }
 */
export function grabcutPaper(cv, rgb, W, H, soft, side = 200, iters = 4) {
  const sc = side / Math.max(W, H);
  const gw = Math.max(32, Math.round(W * sc)), gh = Math.max(32, Math.round(H * sc));
  const sm = new cv.Mat(), mask = new cv.Mat(), bgd = new cv.Mat(), fgd = new cv.Mat();
  const fg = new cv.Mat(gh, gw, cv.CV_8UC1);
  const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const big = new cv.Mat();
  try {
    cv.resize(rgb, sm, new cv.Size(gw, gh), 0, 0, cv.INTER_AREA);
    // GrabCut 初始化用 OpenCV 的全局随机数，状态会被之前的调用带走，结果依赖调用顺序。每次固定种子，保证同一张图结果一致
    if (cv.setRNGSeed) cv.setRNGSeed(20261127);
    if (!soft) {
      // 四周 4% 一定是背景：适合纸张完整落在画面里的照片
      const m = Math.max(2, Math.round(Math.min(gw, gh) * 0.04));
      cv.grabCut(sm, mask, new cv.Rect(m, m, gw - 2 * m, gh - 2 * m), bgd, fgd, iters, cv.GC_INIT_WITH_RECT);
    } else {
      // 四周 3% 只是“可能是背景”：纸张贴边或超出画面时，让它自己把边上的纸认回来
      const b = Math.max(2, Math.round(Math.min(gw, gh) * 0.03));
      mask.create(gh, gw, cv.CV_8UC1);
      const d = mask.data;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) d[y * gw + x] = x < b || y < b || x >= gw - b || y >= gh - b ? cv.GC_PR_BGD : cv.GC_PR_FGD;
      cv.grabCut(sm, mask, new cv.Rect(0, 0, 1, 1), bgd, fgd, iters, cv.GC_INIT_WITH_MASK);
    }
    const md = mask.data, fd = fg.data;
    for (let i = 0; i < md.length; i++) fd[i] = md[i] === 1 || md[i] === 3 ? 255 : 0;
    cv.morphologyEx(fg, fg, cv.MORPH_OPEN, k3);
    // 只留最大的一块
    const n = cv.connectedComponentsWithStats(fg, labels, stats, cents, 8, cv.CV_32S);
    let best = 0, bestA = 0;
    for (let i = 1; i < n; i++) { const a = stats.intPtr(i, cv.CC_STAT_AREA)[0]; if (a > bestA) { bestA = a; best = i; } }
    const ld = labels.data32S;
    for (let i = 0; i < fd.length; i++) fd[i] = best && ld[i] === best ? 255 : 0;
    cv.resize(fg, big, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    const map = new Float32Array(W * H);
    const bd = big.data;
    for (let i = 0; i < map.length; i++) map[i] = bd[i] / 255;
    cv.threshold(big, big, 127, 255, cv.THRESH_BINARY);
    return { map, bin: big.clone(), frac: bestA / (gw * gh) };
  } finally {
    sm.delete(); mask.delete(); bgd.delete(); fgd.delete(); fg.delete(); labels.delete(); stats.delete(); cents.delete(); k3.delete(); big.delete();
  }
}

// —— 两种分割怎么挑 ——

function medianLab(lab, idxs) {
  const c = [[], [], []];
  for (const p of idxs) for (let k = 0; k < 3; k++) c[k].push(lab[p * 3 + k]);
  return c.map((v) => { v.sort((x, y) => x - y); return v[v.length >> 1]; });
}

/**
 * 两种 GrabCut 结果里挑一个。“可能背景版”(S) 通常比“强制背景版”(R) 圈得大，
 * 看 S 多圈进来的那块像不像纸：和 R 的纸边颜色接近、或者更亮且色调相同，就是纸（选 S）；否则是桌面之类（选 R）。
 */
function chooseMask(cv, ctx, gR, gS) {
  const ok = (g) => g.frac > 0.06 && g.frac < 0.99;
  if (!ok(gR) && !ok(gS)) return null;
  if (!ok(gR)) return { g: gS, which: 'S' };
  if (!ok(gS)) return { g: gR, which: 'R' };
  const { W, H, lab } = ctx;
  const r = gR.bin.data, sb = gS.bin.data;
  const er = new cv.Mat();
  const ks = Math.max(3, Math.round(Math.min(W, H) * 0.035)) | 1;
  const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(ks, ks));
  try {
    cv.erode(gR.bin, er, k);
    const e = er.data;
    const extra = [], band = [];
    for (let p = 0; p < W * H; p += 2) {
      if (sb[p] && !r[p]) extra.push(p);
      else if (r[p] && !e[p]) band.push(p);
    }
    if (extra.length < W * H * 0.005 || band.length < 20) return { g: gR, which: 'R' };
    const m1 = medianLab(lab, extra), m2 = medianLab(lab, band);
    const dC = Math.sqrt(4 * ((m1[1] - m2[1]) ** 2 + (m1[2] - m2[2]) ** 2));
    const d = Math.sqrt((m1[0] - m2[0]) ** 2 + dC * dC);
    const paperLike = d < 45 || (m1[0] > m2[0] && dC < 16);
    return { g: paperLike ? gS : gR, which: paperLike ? 'S' : 'R', d, dC };
  } finally { er.delete(); k.delete(); }
}

/**
 * 纸色分出的纸面 gC 是不是“嵌在 GrabCut 前景里的那张纸”：
 * gC 九成以上落在前景里，两者各自化成四边形后在纸色图上打分（ctx.paperMap 此时是纸色图），
 * gC 的分数不低于 0.75 且比前景的高 0.15 以上。
 * 不能用 GrabCut 自己的前景图给它自己的四边形打分：里外必然分得开，圈错了也接近满分。
 * 也不限制面积比：多带进一截桌面时，纸的面积可以是前景的八九成（真机 11-29）。
 */
function nestedPaper(cv, ctx, gC, gG, W, H, segQ = null) {
  if (!(gC.frac > 0.06 && gC.frac < 0.99)) return null;
  const c = gC.bin.data, g = gG.bin.data;
  let nc = 0, ng = 0, both = 0;
  for (let i = 0; i < c.length; i += 2) { if (c[i]) { nc++; if (g[i]) both++; } if (g[i]) ng++; }
  if (!nc || !ng) return null;
  const inside = both / nc, ratio = nc / ng;
  const diag = Math.hypot(W, H);
  const fit = (bin) => {
    const q0 = maskQuad(cv, bin, W, H);
    if (!q0 || !isConvex(q0) || !anglesOk(q0, 30)) return { q: null, s: -1 };
    const q = refineQuad(ctx, q0, diag * 0.03);
    return { q, s: quadScore(ctx, q, 60).score };
  };
  const C = fit(gC.bin), G = fit(gG.bin);
  const sC = C.s, sG = G.s;
  let use = inside > 0.9 && sC >= 0.75 && sC > sG + 0.15;
  // 模型没把握时掩码位置通常还是对的，让它投一票：半深半浅的文件，纸色版只框到浅的那半
  let vote = null;
  if (use && segQ && G.q) {
    vote = quadIoU(C.q, segQ, W, H) - quadIoU(G.q, segQ, W, H);
    use = vote > 0;
  }
  return { use, vote: vote === null ? null : +vote.toFixed(2), inside: +inside.toFixed(2), ratio: +ratio.toFixed(2), sC: +sC.toFixed(2), sG: +sG.toFixed(2) };
}

/**
 * 按纸色分出纸面：像纸程度 >0.5 的像素，闭运算连起文字行，留最大一块并填平空洞。
 * 用在 GrabCut 把浅色桌面连纸分成一块的时候。返回值和 grabcutPaper 相同
 */
function colorPaperMask(cv, colorMap, W, H) {
  const bin = new cv.Mat(H, W, cv.CV_8UC1);
  const filled = cv.Mat.zeros(H, W, cv.CV_8UC1);
  const cs = new cv.MatVector(), hi = new cv.Mat();
  try {
    const d = bin.data;
    for (let i = 0; i < d.length; i++) d[i] = colorMap[i] > 0.5 ? 255 : 0;
    const r = Math.max(2, Math.round(Math.min(W, H) * 0.02));
    const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(2 * r + 1, 2 * r + 1));
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k);
    k.delete();
    cv.findContours(bin, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    let bi = -1, ba = 0;
    for (let i = 0; i < cs.size(); i++) { const c = cs.get(i); const a = cv.contourArea(c); if (a > ba) { ba = a; bi = i; } c.delete(); }
    if (bi < 0) return null;
    cv.drawContours(filled, cs, bi, new cv.Scalar(255), -1);
    return { map: colorMap, bin: filled.clone(), frac: ba / (W * H) };
  } finally {
    bin.delete(); filled.delete(); cs.delete(); hi.delete();
  }
}

/** 分割结果里最大一块的外形化成四边形：先用凸包得到粗四边形，再对轮廓的四段分别稳健拟合直线 */
function maskQuad(cv, bin, W, H, flat = false) {
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  let pts = null;
  try {
    cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    let bi = -1, ba = 0;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const a = cv.contourArea(c);
      if (a > ba) { ba = a; bi = i; }
      c.delete();
    }
    if (bi < 0 || ba < W * H * 0.05) return null;
    const c = contours.get(bi);
    const d = c.data32S;
    pts = [];
    for (let k = 0; k < d.length; k += 2) pts.push({ x: d[k], y: d[k + 1] });
    c.delete();
  } finally { contours.delete(); hier.delete(); }
  // 粗四边形：凸包化简
  const hull = convexHullPts(pts);
  const q0 = hullToQuad(hull);
  if (!q0) return null;
  // 轮廓点按离哪条边最近分成四组，每组 RANSAC 拟合直线
  const diag = Math.hypot(W, H);
  const groups = [[], [], [], []];
  for (const p of pts) {
    // 贴着画面边缘的轮廓点不参与拟合（那是画面边界，不是纸边）
    if (p.x <= 1 || p.y <= 1 || p.x >= W - 2 || p.y >= H - 2) continue;
    let bi = -1, bd = Infinity;
    for (let i = 0; i < 4; i++) {
      const dd = segDist(p, q0[i], q0[(i + 1) % 4]);
      if (dd < bd) { bd = dd; bi = i; }
    }
    if (bd < diag * 0.08) groups[bi].push(p);
  }
  const lines = groups.map((g, i) => ransacLine(g, q0[i], q0[(i + 1) % 4], diag));
  const q = [];
  for (let i = 0; i < 4; i++) {
    const p = intersectLines(lines[(i + 3) % 4], lines[i]);
    if (!p) return q0;
    q.push(p);
  }
  // 拟合结果离粗四边形太远（比如某组点太少拟歪了）就退回粗四边形
  for (let i = 0; i < 4; i++) if (Math.hypot(q[i].x - q0[i].x, q[i].y - q0[i].y) > diag * 0.12) return q0;
  if (flat) return q;
  // 纸边弯曲时，直线交点会落在纸面里面（纸还往外延伸），这个角改用凸包的角点。
  // 圆角卡片的虚拟角点落在纸面外，不受影响。
  // 判断方法：数一数这个角附近有多少纸面落在拟合四边形之外。
  const bd = bin.data;
  const R = diag * 0.06;
  const qFit = q.slice();
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(q[i].x - q0[i].x, q[i].y - q0[i].y) <= diag * 0.01) continue;
    let outside = 0;
    const x0 = Math.max(0, Math.floor(q0[i].x - R)), x1 = Math.min(W - 1, Math.ceil(q0[i].x + R));
    const y0 = Math.max(0, Math.floor(q0[i].y - R)), y1 = Math.min(H - 1, Math.ceil(q0[i].y + R));
    for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) {
      if (bd[y * W + x] && !pointInQuad(qFit, x, y)) outside += 4;
    }
    if (outside > W * H * 0.0015) q[i] = { x: q0[i].x, y: q0[i].y };
  }
  return isConvex(q) ? q : q0;
}

function convexHullPts(pts) {
  // Andrew 单调链
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], up = [];
  for (const v of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], v) <= 0) lo.pop(); lo.push(v); }
  for (let i = p.length - 1; i >= 0; i--) { const v = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], v) <= 0) up.pop(); up.push(v); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** 直线用 {px, py, dx, dy}（过点 + 单位方向）表示。点太少时退回给定的两点连线 */
function ransacLine(g, a, b, diag) {
  const fallback = () => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { px: a.x, py: a.y, dx: (b.x - a.x) / l, dy: (b.y - a.y) / l }; };
  if (g.length < 12) return fallback();
  const thr = Math.max(1.5, diag * 0.003);
  let best = null, bestN = 0;
  // 确定性的“随机”：固定步长取点对，结果可复现
  const n = g.length;
  for (let it = 0; it < 120; it++) {
    const i = (it * 7919) % n, j = (it * 104729 + (n >> 1)) % n;
    if (i === j) continue;
    const p = g[i], q = g[j];
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l < diag * 0.05) continue;
    const dx = (q.x - p.x) / l, dy = (q.y - p.y) / l;
    let cnt = 0;
    for (const r of g) if (Math.abs((r.x - p.x) * dy - (r.y - p.y) * dx) < thr) cnt++;
    if (cnt > bestN) { bestN = cnt; best = { px: p.x, py: p.y, dx, dy }; }
  }
  if (!best || bestN < 10) return fallback();
  // 用内点做最小二乘（主方向）
  const inl = g.filter((r) => Math.abs((r.x - best.px) * best.dy - (r.y - best.py) * best.dx) < thr * 1.5);
  let mx = 0, my = 0;
  for (const r of inl) { mx += r.x; my += r.y; }
  mx /= inl.length; my /= inl.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const r of inl) { const u = r.x - mx, v = r.y - my; sxx += u * u; sxy += u * v; syy += v * v; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { px: mx, py: my, dx: Math.cos(th), dy: Math.sin(th) };
}

function intersectLines(l1, l2) {
  const den = l1.dx * l2.dy - l1.dy * l2.dx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
  return { x: l1.px + l1.dx * t, y: l1.py + l1.dy * t };
}

/**
 * 以一个四边形为骨架，每条边换成附近检测到的直线（每边最多 4 条备选，外加原边），组合出新候选。
 * 用来修正分割被阴影、相邻物体带歪的边。
 */
function substituteSides(ctx, q) {
  const { W, H } = ctx;
  const opts = [];
  for (let i = 0; i < 4; i++) {
    const P = q[i], Q = q[(i + 1) % 4];
    const horiz = Math.abs(Q.x - P.x) >= Math.abs(Q.y - P.y);
    // 原边换算成和直线检测相同的表示：横线 (x=0 处 y, x=W-1 处 y)，竖线 (y=0 处 x, y=H-1 处 x)
    let a, b;
    if (horiz) { const m = (Q.y - P.y) / (Q.x - P.x); a = P.y - m * P.x; b = P.y + m * (W - 1 - P.x); }
    else { const m = (Q.x - P.x) / (Q.y - P.y); a = P.x - m * P.y; b = P.x + m * (H - 1 - P.y); }
    const span = horiz ? H : W;
    const near = (horiz ? ctx.hLines : ctx.vLines) || [];
    // 距离按这条边两个端点到候选直线的偏差算（不按整幅画面外推，斜得厉害的边也能换）
    const off = (l, p) => horiz ? Math.abs(l.a + (l.b - l.a) * p.x / (W - 1) - p.y) : Math.abs(l.a + (l.b - l.a) * p.y / (H - 1) - p.x);
    const list = near
      .map((l) => ({ l, d: Math.max(off(l, P), off(l, Q)) }))
      .filter((o) => o.d < span * 0.2)
      .sort((x, y) => x.d - y.d)
      .slice(0, 5)
      .map((o) => o.l);
    opts.push({ horiz, list: [{ a, b }].concat(list) });
  }
  // 四条边必须是 横、竖、横、竖 交替才好求交点；否则不做替换
  if (!(opts[0].horiz && !opts[1].horiz && opts[2].horiz && !opts[3].horiz)) return [];
  const inter = (h, v) => {
    const ka = (h.b - h.a) / (W - 1), kb = (v.b - v.a) / (H - 1);
    const x = (v.a + kb * h.a) / (1 - ka * kb);
    return { x, y: h.a + ka * x };
  };
  const out = [];
  for (const t of opts[0].list) for (const r of opts[1].list) for (const bt of opts[2].list) for (const l of opts[3].list) {
    out.push([inter(t, l), inter(t, r), inter(bt, r), inter(bt, l)]);
  }
  return out;
}

/**
 * 带印刷花边的证书（营业执照、开户许可证等）：分割和打分容易停在花边上，而不是纸边。
 * 对每条边：里侧一小段是花纹（不平整），外侧是一条干净、浅色的带子，带子尽头有一条清楚的边，
 * 就把这条边外移到那里。至少两条边外移才采用。返回 { q, moved } 或 null。
 *
 * 三处容易出错的地方（营业执照压在白纸上那张样张都踩到了）：
 *   - 留白像不像纸，不能拿纸面内部的颜色比：证书内部常有彩色防伪底纹，花边外的留白是白的，
 *     受光一侧还更亮。所以接受“和内部同色”或“不比内部暗、颜色很淡”两种。
 *   - 跳变要定位到亮度变化最陡的地方，不能直接取“和外面 5 像素处差得多”的位置，那样系统性偏向纸里。
 *   - 纸本身弯时纸边不是直线，整条边拟合一条直线只贴住中段，角会落到纸外。
 *     所以先试二次曲线，用曲线在两端的值定角点。
 */
function expandToSheet(ctx, q) {
  const { lab, W, H, paper } = ctx;
  const maxD = Math.round(Math.min(W, H) * 0.18);
  const m = 48;
  const T0 = 0.04, T1 = 0.96; // 沿边取样范围（靠近两端也要取，弯边的角点才定得准）
  const Lat = (x, y) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? -1 : (yi * W + xi) * 3;
  };
  const std = (a) => { const mu = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - mu) * (v - mu), 0) / a.length); };
  const lines = [];
  let moved = 0;
  for (let i = 0; i < 4; i++) {
    const P = q[i], Q = q[(i + 1) % 4];
    const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len, nx = uy, ny = -ux;
    const base = { px: P.x, py: P.y, dx: ux, dy: uy };
    lines.push(base);
    // 里侧是不是花纹
    const inner = [];
    for (let k = 0; k < 40; k++) {
      const t = 0.12 + (0.76 * (k + 0.5)) / 40;
      for (let d = -12; d <= -3; d++) { const idx = Lat(P.x + dx * t + nx * d, P.y + dy * t + ny * d); if (idx >= 0) inner.push(lab[idx]); }
    }
    if (inner.length < 200 || std(inner) < 7) continue;
    // 每个采样点各自往外走：带子保持平整（标准差小、浅色），遇到明显的颜色跳变就记下距离
    const hits = [];
    for (let k = 0; k < m; k++) {
      const t = T0 + ((T1 - T0) * (k + 0.5)) / m;
      const x0 = P.x + dx * t, y0 = P.y + dy * t;
      const at = (D) => Lat(x0 + nx * D, y0 + ny * D);
      let n = 0, sum = 0, sum2 = 0, sa = 0, sb = 0;
      for (let D = 5; D <= maxD; D++) {
        const c = at(D), far = at(D + 5);
        if (c < 0 || far < 0) break;
        if (D >= 9 && n >= 4) {
          const mu = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mu * mu));
          if (sd > 6 || mu < 120) break;
          // 带子得是纸：和纸面内部同色，或者不比内部暗、颜色很淡（白色留白）。桌面之类的颜色会在这里停下
          const ma = sa / n, mb = sb / n;
          const dP = Math.sqrt((mu - paper[0]) ** 2 + 4 * ((ma - paper[1]) ** 2 + (mb - paper[2]) ** 2));
          const chroma = 2 * Math.hypot(ma - 128, mb - 128);
          if (dP > 22 && !(mu >= paper[0] - 5 && chroma <= 14)) break;
          if (labDist(lab, c, far) >= Math.max(6, 3 * sd)) {
            // 定位到变化最陡的地方：在 D-1 … D+6 里找相邻两侧差别最大的位置
            let bestG = -1, bestD = D + 2;
            for (let s = D - 1; s <= D + 6; s++) {
              const a = at(s - 1), b = at(s + 1);
              if (a < 0 || b < 0) continue;
              const g = labDist(lab, a, b);
              if (g > bestG) { bestG = g; bestD = s; }
            }
            hits.push({ s: t * len, D: bestD });
            break;
          }
        }
        n++; sum += lab[c]; sum2 += lab[c] * lab[c]; sa += lab[c + 1]; sb += lab[c + 2];
      }
    }
    if (hits.length < m * 0.35) continue;
    // 对 (沿边位置, 外移距离) 做 RANSAC 拟合：先直线，再试二次曲线（纸边弯），容忍纸边和花边不平行
    const tol = 2;
    let best = null, bestN = 0;
    for (let a1 = 0; a1 < hits.length; a1++) for (let a2 = a1 + 1; a2 < hits.length; a2 += 2) {
      const h1 = hits[a1], h2 = hits[a2];
      if (Math.abs(h2.s - h1.s) < len * 0.2) continue;
      const beta = (h2.D - h1.D) / (h2.s - h1.s);
      if (Math.abs(beta) > 0.08) continue; // 和原边夹角不超过约 4.5°
      const alpha = h1.D - beta * h1.s;
      const f = (s) => alpha + beta * s;
      let cnt = 0;
      for (const h of hits) if (Math.abs(f(h.s) - h.D) <= tol) cnt++;
      if (cnt > bestN) { bestN = cnt; best = f; }
    }
    if (!best || bestN < m * 0.3) continue;
    // 二次曲线：三点定曲线，弓高不超过边长的 3%；比直线多出 20% 以上的支持点才采用
    let bestQ = null, bestQN = 0;
    const n3 = hits.length;
    for (let a1 = 0; a1 < n3; a1 += 2) for (let a2 = a1 + 3; a2 < n3; a2 += 2) for (let a3 = a2 + 3; a3 < n3; a3 += 2) {
      const [h1, h2, h3] = [hits[a1], hits[a2], hits[a3]];
      if (h3.s - h1.s < len * 0.5) continue;
      // 拉格朗日插值
      const f = (s) => h1.D * ((s - h2.s) * (s - h3.s)) / ((h1.s - h2.s) * (h1.s - h3.s))
        + h2.D * ((s - h1.s) * (s - h3.s)) / ((h2.s - h1.s) * (h2.s - h3.s))
        + h3.D * ((s - h1.s) * (s - h2.s)) / ((h3.s - h1.s) * (h3.s - h2.s));
      const mid = f(len / 2), lin = (f(0) + f(len)) / 2;
      if (Math.abs(mid - lin) > len * 0.03 || Math.abs(f(len) - f(0)) > len * 0.08) continue;
      let cnt = 0;
      for (const h of hits) if (Math.abs(f(h.s) - h.D) <= tol) cnt++;
      if (cnt > bestQN) { bestQN = cnt; bestQ = f; }
    }
    const fit = bestQ && bestQN >= bestN * 1.2 ? bestQ : best;
    const d0 = fit(0), d1 = fit(len);
    if (Math.min(d0, d1) < 4) continue;
    const p0 = { x: P.x + nx * d0, y: P.y + ny * d0 }, p1 = { x: Q.x + nx * d1, y: Q.y + ny * d1 };
    const l = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    lines[i] = { px: p0.x, py: p0.y, dx: (p1.x - p0.x) / l, dy: (p1.y - p0.y) / l };
    moved++;
  }
  if (moved < 2) return null;
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = intersectLines(lines[(i + 3) % 4], lines[i]);
    if (!p) return null;
    out.push(p);
  }
  return isConvex(out) ? { q: out, moved } : null;
}

/**
 * 找纸模型的概率图 → 四边形。segProb = { data: Float32Array(size×size)，size }，概率 0~1。
 * 掩码放大到工作尺寸，只留最大一块并填平空洞，再用 maskQuad 求四角（贴着画面边缘的轮廓点不参与拟合，纸出画面也能处理）。
 * 置信度 conf：最终外轮廓两侧各约 1.5% 宽的带子里，“半信半疑”（0.25～0.75）的像素越少越有把握（纸面内部的空洞不算）。
 * 返回 { q, ok, conf, frac, score }；ok 为 false 时调用方退回传统路线。
 */
function segQuad(cv, ctx, segProb, W, H, opts = {}) {
  const S = segProb.size;
  const pm = cv.matFromArray(S, S, cv.CV_32FC1, segProb.data);
  const big = new cv.Mat();
  const bin = new cv.Mat(H, W, cv.CV_8UC1);
  const filled = cv.Mat.zeros(H, W, cv.CV_8UC1);
  const cs = new cv.MatVector(), hi = new cv.Mat();
  try {
    cv.resize(pm, big, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    const m = big.data32F, bd = bin.data;
    for (let i = 0; i < m.length; i++) bd[i] = m[i] > 0.5 ? 255 : 0;
    // 开运算：去掉沿阴影漏出去的细长一块（run6 在大理石发票上就是这样，四角被拉歪）
    const openR = opts.segOpen ?? 0;
    if (openR > 0) {
      const r0 = Math.max(1, Math.round(Math.min(W, H) * openR));
      const ko = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(2 * r0 + 1, 2 * r0 + 1));
      cv.morphologyEx(bin, bin, cv.MORPH_OPEN, ko);
      ko.delete();
    }
    cv.findContours(bin, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    let bi = -1, ba = 0;
    for (let k = 0; k < cs.size(); k++) { const c = cs.get(k); const a = cv.contourArea(c); if (a > ba) { ba = a; bi = k; } c.delete(); }
    if (bi < 0) return null;
    cv.drawContours(filled, cs, bi, new cv.Scalar(255), -1);
    const frac = ba / (W * H);
    // 外轮廓附近的带子
    const band = new cv.Mat(), er = new cv.Mat();
    const r = Math.max(2, Math.round(Math.min(W, H) * 0.015));
    const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(2 * r + 1, 2 * r + 1));
    cv.dilate(filled, band, k);
    cv.erode(filled, er, k);
    let nb = 0, unc = 0;
    const bdd = band.data, ed = er.data;
    for (let i = 0; i < m.length; i++) {
      if (bdd[i] && !ed[i]) { nb++; if (m[i] > 0.25 && m[i] < 0.75) unc++; }
    }
    band.delete(); er.delete(); k.delete();
    // 带子里本来就有约 1/(2r) 的像素正好压在边上，扣掉这部分再算
    const conf = Math.max(0, Math.min(1, 1 - Math.max(0, unc / Math.max(1, nb) - 1 / (2 * r)) * 3));
    let q = frac > 0.05 && frac < 0.995 ? maskQuad(cv, filled, W, H) : null;
    const shapeOk = !!q && isConvex(q) && anglesOk(q, 25);
    const ok = shapeOk && conf >= (opts.segMinConf ?? 0.3);
    if (ok && opts.segRefine) q = refineQuad(ctx, q, Math.hypot(W, H) * opts.segRefine);
    return { q, ok, shapeOk, conf, frac, score: 0.5 + 0.6 * conf };
  } finally {
    pm.delete(); big.delete(); bin.delete(); filled.delete(); cs.delete(); hi.delete();
  }
}

/**
 * 模型否决传统结果的条件：传统四边形至少一条边贴着画面边缘（纸被当成超出画面），
 * 模型的四角都离画面边缘 3% 以上（纸完整在画面里），且两者重合度（IoU）低于 0.75。
 */
function segVeto(ctx, qBest, qSeg, W, H) {
  const m = 0.03;
  const inside = qSeg.every((p) => p.x > W * m && p.x < W * (1 - m) && p.y > H * m && p.y < H * (1 - m));
  if (!inside) return false;
  const touch = quadScore(ctx, qBest, 60).sides.some((s) => s.border);
  if (!touch) return false;
  return quadIoU(qBest, qSeg, W, H) < 0.75;
}

/** 两个凸四边形的重合度，在 96×96 的网格上数点估算 */
function quadIoU(a, b, W, H) {
  const inQ = (q, x, y) => {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const p = q[i], r = q[(i + 1) % 4];
      const c = (r.x - p.x) * (y - p.y) - (r.y - p.y) * (x - p.x);
      if (c !== 0) { const s = Math.sign(c); if (sign && s !== sign) return false; sign = s; }
    }
    return true;
  };
  const N = 96;
  let inter = 0, uni = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5) * W / N, y = (j + 0.5) * H / N;
      const ia = inQ(a, x, y), ib = inQ(b, x, y);
      if (ia && ib) inter++;
      if (ia || ib) uni++;
    }
  }
  return uni ? inter / uni : 0;
}

/**
 * 快速版，给取景实时描边用：低分辨率，只跑一次小 GrabCut，外形化成四边形后微调，不做候选打分。
 * 分割不像样时返回 quad 为 null。拍下之后仍用完整版重新找一遍。
 */
function findDocumentFast(cv, src, opts) {
  const work = opts.work || 360;
  const scale = Math.min(1, work / Math.max(src.cols, src.rows));
  const W = Math.round(src.cols * scale), H = Math.round(src.rows * scale);
  const small = new cv.Mat(), rgb = new cv.Mat(), labM = new cv.Mat();
  let g = null;
  try {
    cv.resize(src, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    toRGB(cv, small, rgb);
    cv.cvtColor(rgb, labM, cv.COLOR_RGB2Lab);
    cv.GaussianBlur(labM, labM, new cv.Size(3, 3), 0);
    const ctx = { lab: labM.data, W, H };
    g = grabcutPaper(cv, rgb, W, H, false, 120, 2);
    if (!(g.frac > 0.08 && g.frac < 0.97)) {
      // 纸张贴边或超出画面时，四周强制背景会把纸切掉，改用“四周可能是背景”再试一次
      g.bin.delete();
      g = grabcutPaper(cv, rgb, W, H, true, 120, 2);
      if (!(g.frac > 0.08 && g.frac < 0.99)) return { quad: null, score: 0, method: 'fast' };
    }
    ctx.paperMap = g.map;
    const q0 = maskQuad(cv, g.bin, W, H);
    if (!q0 || !isConvex(q0) || !anglesOk(q0, 30)) return { quad: null, score: 0, method: 'fast' };
    const q = refineQuad(ctx, q0, Math.hypot(W, H) * 0.03);
    const score = quadScore(ctx, q, 32).score;
    return { quad: q.map((p) => ({ x: p.x / scale, y: p.y / scale })), score, method: 'fast' };
  } finally {
    small.delete(); rgb.delete(); labM.delete();
    if (g) g.bin.delete();
  }
}

// 居中的彩色小卡片可能和桌上的另一件物品粘连。先按中心与背景的色度方向
// 分开不同颜色的物品，色调接近时再逐行估计桌面（允许上亮下暗）。
function colorPanel(cv, { W, H, lab }) {
  if (Math.min(W, H) < 160) return null;
  const mid = [], sides = [];
  for (let y = Math.round(H * 0.4); y < H * 0.6; y += 4) {
    for (let x = 0; x < W; x += 4) {
      const d = Math.abs(x / W - 0.5);
      if (d < 0.1) mid.push(y * W + x);
      if (d > 0.38) sides.push(y * W + x);
    }
  }
  const [, a, b] = medianLab(lab, mid), [, u, v] = medianLab(lab, sides);
  if (Math.hypot(a - 128, b - 128) < 10 || Math.hypot(u - 128, v - 128) < 8) return null;
  const da = a - u, db = b - v, dist2 = da * da + db * db;
  const bin = new cv.Mat(H, W, cv.CV_8UC1);
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7));
  try {
    const data = bin.data;
    for (let y = 0; y < H; y++) {
      const lo = [], hi = [];
      for (let x = 0; x < W * 0.13; x += 3) {
        lo.push(y * W + x);
        hi.push(y * W + W - 1 - x);
      }
      const left = medianLab(lab, lo), right = medianLab(lab, hi);
      for (let i = y * W; i < (y + 1) * W; i++) {
        const k = 3 * i, A = lab[k + 1], B = lab[k + 2];
        const t = (i - y * W) / W;
        const l = left[0] + t * (right[0] - left[0]), ca = left[1] + t * (right[1] - left[1]), cb = left[2] + t * (right[2] - left[2]);
        const inside = dist2 > 400
          ? (A - u) * da + (B - v) * db > dist2 * 0.45
          : Math.min(13, Math.abs(lab[k] - l)) ** 2 + 4 * ((A - ca) ** 2 + (B - cb) ** 2) > 15 ** 2;
        data[i] = inside ? 255 : 0;
      }
    }
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, kernel);
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, kernel);
    const q = maskQuad(cv, bin, W, H, true);
    if (!q || !isConvex(q) || !anglesOk(q, 68) || !pointInQuad(q, W / 2, H / 2)) return null;
    const frac = quadArea(q) / (W * H);
    if (frac < 0.07 || frac > 0.4 || q.some(p => Math.min(p.x, p.y, W - p.x, H - p.y) < 10)) return null;
    // 四边都须有连续的真实色差，且分割内外方向一致，避免误裁纸面内的照片。
    const mask = bin.data;
    for (let i = 0; i < 4; i++) {
      const p = q[i], r = q[(i + 1) % 4], dx = r.x - p.x, dy = r.y - p.y;
      const k = 5 / Math.hypot(dx, dy);
      let hits = 0;
      for (let j = 0; j < 40; j++) {
        const t = (j + 0.5) / 40, x = p.x + dx * t, y = p.y + dy * t;
        const inner = Math.round(y + dx * k) * W + Math.round(x - dy * k);
        const outer = Math.round(y - dx * k) * W + Math.round(x + dy * k);
        if (mask[inner] && !mask[outer] && labDist(lab, inner * 3, outer * 3) >= 14) hits++;
      }
      if (hits < 25) return null;
    }
    return q;
  } finally { bin.delete(); kernel.delete(); }
}

// —— 主函数 ——

/**
 * 找纸张四角。返回 { quad, score, method }，quad 为原图坐标下 左上/右上/右下/左下，找不到时 quad 为 null。
 * 主路：GrabCut 分出纸面 → 外形化成四边形 → 吸附到附近的边缘。
 * 备路：直线组合等候选统一打分。两路比分，备路要明显更好才用备路。
 * opts.work：内部工作分辨率（长边像素），默认 640
 */
export function findDocument(cv, src, opts = {}) {
  if (opts.fast) return findDocumentFast(cv, src, opts);
  const work = opts.work || 640;
  const scale = Math.min(1, work / Math.max(src.cols, src.rows));
  const W = Math.round(src.cols * scale), H = Math.round(src.rows * scale);
  const small = new cv.Mat(), rgb = new cv.Mat(), labM = new cv.Mat();
  const ch = new cv.MatVector();
  const edges = new cv.Mat(), e2 = new cv.Mat();
  let result = { quad: null, score: 0, method: null };
  let gR = null, gS = null, gC = null;
  try {
    cv.resize(src, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    toRGB(cv, small, rgb);
    cv.cvtColor(rgb, labM, cv.COLOR_RGB2Lab);
    cv.GaussianBlur(labM, labM, new cv.Size(5, 5), 0);
    const ctx = { lab: labM.data, W, H };
    buildPaperMap(ctx);

    // 找纸模型给了概率图：优先用它（见 docseg.js）。掩码不像样或模型没把握时退回下面的传统路线
    let segBackup = null;
    if (opts.segProb) {
      const seg = segQuad(cv, ctx, opts.segProb, W, H, opts);
      if (opts.debug) result.segDebug = seg && { frac: seg.frac, conf: seg.conf, ok: seg.ok };
      if (seg) result.uncertain = seg.conf < 0.3;
      if (seg && seg.ok && seg.conf < 0.6) {
        const panel = colorPanel(cv, ctx);
        if (panel && quadIoU(panel, seg.q, W, H) > 0.75) {
          return { ...result, method: 'color-panel', score: 0.9, quad: panel.map(p => ({ x: p.x / scale, y: p.y / scale })) };
        }
      }
      if (seg && seg.ok) {
        result.score = seg.score;
        result.method = 'seg';
        result.segConf = seg.conf;
        result.quad = seg.q.map((p) => ({ x: p.x / scale, y: p.y / scale }));
        return result;
      }
      // 模型没把握但形状正常：留作后备，传统路线自己也没把握时用它（见函数末尾）
      if (seg && seg.shapeOk) segBackup = seg;
    }

    cv.split(labM, ch);
    const L = ch.get(0), A = ch.get(1), B = ch.get(2);
    cv.Canny(L, edges, 20, 60);
    cv.Canny(A, e2, 12, 30); cv.bitwise_or(edges, e2, edges);
    cv.Canny(B, e2, 12, 30); cv.bitwise_or(edges, e2, edges);
    const cands = lineCandidates(cv, ctx, edges).concat(regionCandidates(cv, ctx, L, edges));
    L.delete(); A.delete(); B.delete();

    // 主路：分割
    gR = grabcutPaper(cv, rgb, W, H, false);
    gS = grabcutPaper(cv, rgb, W, H, true);
    let pick = chooseMask(cv, ctx, gR, gS);
    const colorMap = ctx.paperMap;
    let segs = [gR, gS];
    if (pick) {
      // GrabCut 可能把浅色桌面连纸分成一块（真机 11-28，木桌上的电费单）。这时纸外的桌面也算“像纸”，
      // 真正的纸边得不到分。按纸色另分一版：它套在 GrabCut 前景里、明显更小、四边在纸色图上又明显更像纸边，就改用它
      gC = colorPaperMask(cv, colorMap, W, H);
      const nest = gC && nestedPaper(cv, ctx, gC, pick.g, W, H, segBackup && segBackup.q);
      if (opts.debug && nest) result.nest = nest;
      if (nest && nest.use && opts.nested !== false) { pick = { g: gC, which: 'C' }; segs = [gC]; }
    }
    let maskQ = null;
    if (pick) {
      ctx.paperMap = pick.g.map;
      // 两版分割都化成四边形并打分，取分高的；按颜色挑中的那版加 0.05 优先。
      // 只靠颜色判断时，GrabCut 随机初始化的差异会让选择翻转（个别样张换个种子就选错）
      const opts2 = [];
      for (const g of segs) {
        if (!(g.frac > 0.06 && g.frac < 0.99)) continue;
        const q0 = maskQuad(cv, g.bin, W, H);
        if (!q0 || !isConvex(q0) || !anglesOk(q0, 30)) continue;
        const q = refineQuad(ctx, q0, Math.hypot(W, H) * 0.03);
        const bonus = g === pick.g ? 0.05 : 0;
        opts2.push({ q0, q, s: quadScore(ctx, q, 60).score + bonus, which: g === gR ? 'R' : g === gS ? 'S' : 'C' });
      }
      opts2.sort((a, b) => b.s - a.s);
      if (opts2.length) {
        maskQ = opts2[0].q;
        pick.which = opts2[0].which;
        for (const o of opts2) {
          cands.push(o.q);
          for (const q of substituteSides(ctx, o.q0)) cands.push(q);
        }
      }
    }

    // 备路：候选统一打分
    const minArea = W * H * 0.1;
    let pool = [];
    for (const q of cands) {
      if (!isConvex(q) || !anglesOk(q) || quadArea(q) < minArea) continue;
      const s = quadScore(ctx, q, 12).score;
      if (s > 0) pool.push({ q, s });
    }
    pool.sort((a, b) => b.s - a.s);
    pool = pool.slice(0, 40).map(({ q }) => ({ q, s: quadScore(ctx, q, 48).score }));
    pool.sort((a, b) => b.s - a.s);
    pool = pool.slice(0, 6).map(({ q }) => {
      const r = refineQuad(ctx, q);
      return { q: r, s: quadScore(ctx, r, 60).score };
    });
    pool.sort((a, b) => b.s - a.s);

    let best = null;
    const sMask = maskQ ? quadScore(ctx, maskQ, 60).score : -1;
    if (maskQ) best = { q: maskQ, s: sMask, method: 'mask-' + pick.which };
    if (pool.length && (!best || pool[0].s > sMask + 0.15)) best = { q: pool[0].q, s: pool[0].s, method: 'lines' };
    if (best) {
      const ex = expandToSheet(ctx, best.q);
      if (ex) { best.q = ex.q; best.method += '+扩边' + ex.moved; }
    }
    // 外部候选（找四角模型给的四角，原图坐标）：和传统结果用同一套打分，结果放在 result.cands 里
    if (opts.extra && opts.extra.length) {
      result.cands = [];
      if (best) result.cands.push({ tag: 'classic', s: quadScore(ctx, best.q, 60).score, q: best.q.map((p) => ({ x: p.x / scale, y: p.y / scale })) });
      for (const e of opts.extra) {
        if (!e.q) continue;
        const qw = e.q.map((p) => ({ x: p.x * scale, y: p.y * scale }));
        const s = isConvex(qw) ? quadScore(ctx, qw, 60) : { score: -1, sides: [] };
        result.cands.push({ tag: e.tag, s: s.score, sides: s.sides.map((x) => +(x.v ?? 0).toFixed(2)), q: e.q });
      }
    }

    if (opts.debug) {
      result.debug = {
        candidates: cands.length, pick: pick && { which: pick.which, d: pick.d, dC: pick.dC }, sMask,
        top: pool.map((p) => ({ s: p.s, sides: quadScore(ctx, p.q, 60).sides, q: p.q.map((pt) => ({ x: pt.x / scale, y: pt.y / scale })) })),
      };
      if (maskQ) result.debug.top.unshift({ s: sMask, sides: quadScore(ctx, maskQ, 60).sides, q: maskQ.map((pt) => ({ x: pt.x / scale, y: pt.y / scale })) });
      if (opts.probe) result.debug.probe = quadScore(ctx, opts.probe.map((p) => ({ x: p.x * scale, y: p.y * scale })), 60);
    }
    // 传统路线得分很低（比如白纸放白桌面，纸边几乎看不出来）时，改用模型的后备结果。
    // 门槛 0.6 是按 19 张样张定的：只有大理石发票那张落在这一档，证据还很少
    const segBelow = opts.segBackupBelow ?? 0.6;
    if (segBackup && (!best || best.s < segBelow)) {
      best = { q: segBackup.q, s: segBackup.score, method: 'seg后备' };
      result.segConf = segBackup.conf;
    } else if (segBackup && best && opts.segVeto !== false && segVeto(ctx, best.q, segBackup.q, W, H)) {
      // 传统结果有边贴着画面，模型却认为纸完整在画面里，两者又差得多：
      // 多半是浅色桌面连同纸被当成了一整块（真机 11-28 电费单放木桌上）。模型的掩码边缘再软，位置也比这可信
      if (opts.debug) result.segVetoed = { q: best.q.map((p) => ({ x: p.x / scale, y: p.y / scale })), s: best.s, method: best.method };
      best = { q: segBackup.q, s: segBackup.score, method: 'seg否决' };
      result.segConf = segBackup.conf;
    }
    const panel = colorPanel(cv, ctx);
    if (panel && (!best || best.s < 0.8 || quadIoU(panel, best.q, W, H) > 0.75)) {
      best = { q: panel, s: 0.9, method: 'color-panel' };
      result.uncertain = false;
      delete result.segConf;
    }
    if (best) {
      result.score = best.s;
      result.method = best.method;
      result.quad = best.q.map((p) => ({ x: p.x / scale, y: p.y / scale }));
    }
  } finally {
    small.delete(); rgb.delete(); labM.delete(); ch.delete(); edges.delete(); e2.delete();
    if (gR) gR.bin.delete();
    if (gS) gS.bin.delete();
    if (gC) gC.bin.delete();
  }
  return result;
}
