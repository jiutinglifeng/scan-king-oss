// 曲面展平：纸张有折痕、卷边、拱起时，四角透视变换拉不直。这里按纸边的真实曲线展平。
//
// 做法：
//   1. 用四个角点算透视变换，先去掉“拍斜了”的成分；
//   2. 在原图上沿四条边的法线方向找纸边：动态规划求一条“贴着最强边缘、又足够平滑”的曲线，
//      两端钉在角点上；
//   3. 把四条曲线变到拉正后的坐标里，用 Coons 曲面（由四条边界曲线插值出内部网格）
//      把残余的弯曲映射成矩形；
//   4. 网格在粗格点上算，放大成逐像素映射，remap 一次重采样。
// 纸边本身就是直的（平整的纸）时，曲线和直线几乎重合，结果等同透视拉正。

const D_EDGE = 2; // 判断边缘时，边内、边外各取离曲线几个像素的点（工作分辨率下）

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function toRGB(cv, src, dst) {
  const c = src.channels();
  if (c === 4) cv.cvtColor(src, dst, cv.COLOR_RGBA2RGB);
  else if (c === 1) cv.cvtColor(src, dst, cv.COLOR_GRAY2RGB);
  else src.copyTo(dst);
}

/** 3×3 单应矩阵作用到点上 */
function applyH(M, x, y) {
  const w = M[6] * x + M[7] * y + M[8];
  return { x: (M[0] * x + M[1] * y + M[2]) / w, y: (M[3] * x + M[4] * y + M[5]) / w };
}

/**
 * 沿一条边（P→Q，外法线朝纸外）找纸边曲线。返回采样点（工作分辨率坐标）和这条边的平均边缘强度。
 * K：法线方向搜索范围（像素）。
 */
function traceSide(ctx, P, Q, K) {
  const { lab, W, H } = ctx;
  const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy);
  const nx = dy / len, ny = -dx / len;
  const N = clamp(Math.round(len / 5), 24, 200);
  const S = 2 * K + 1;
  const at = (x, y) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? -1 : (yi * W + xi) * 3;
  };
  // 每个采样点、每个偏移量上的边缘得分
  const score = new Float32Array(N * S);
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const bx = P.x + dx * t, by = P.y + dy * t;
    for (let k = 0; k < S; k++) {
      const o = k - K;
      const x = bx + nx * o, y = by + ny * o;
      const a = at(x - nx * D_EDGE, y - ny * D_EDGE), b = at(x + nx * D_EDGE, y + ny * D_EDGE);
      let s = 0;
      if (a >= 0 && b >= 0) {
        const dL = lab[a] - lab[b], da = lab[a + 1] - lab[b + 1], db = lab[a + 2] - lab[b + 2];
        const c = Math.sqrt(dL * dL + 4 * (da * da + db * db));
        s = Math.min(c / 16, 1.5) * (dL >= -2 ? 1 : 0.6); // 纸一般比外面亮
      } else if (b < 0 && a >= 0) {
        s = 0.35; // 外侧出了画面：纸贴着画面边缘，给个中等分，免得被拉回画面里
      }
      score[i * S + k] = s;
    }
  }
  // 动态规划：总分 = Σ边缘得分 − 平滑惩罚 − 离开原直线的惩罚；两端钉在角点附近
  const lam = 0.12, prior = 0.006;
  const cost = new Float32Array(N * S), from = new Int16Array(N * S);
  for (let k = 0; k < S; k++) {
    const o = k - K;
    cost[k] = -score[k] + prior * Math.abs(o) + (Math.abs(o) > 2 ? 5 : 0);
  }
  for (let i = 1; i < N; i++) {
    const endPin = i === N - 1;
    for (let k = 0; k < S; k++) {
      const o = k - K;
      let best = Infinity, bk = 0;
      const lo = Math.max(0, k - 6), hi = Math.min(S - 1, k + 6); // 相邻采样点最多偏 6 像素
      for (let j = lo; j <= hi; j++) {
        const c = cost[(i - 1) * S + j] + lam * Math.abs(k - j);
        if (c < best) { best = c; bk = j; }
      }
      cost[i * S + k] = best - score[i * S + k] + prior * Math.abs(o) + (endPin && Math.abs(o) > 2 ? 5 : 0);
      from[i * S + k] = bk;
    }
  }
  let bk = 0, bc = Infinity;
  for (let k = 0; k < S; k++) if (cost[(N - 1) * S + k] < bc) { bc = cost[(N - 1) * S + k]; bk = k; }
  const offs = new Float32Array(N);
  let sum = 0;
  for (let i = N - 1; i >= 0; i--) {
    offs[i] = bk - K;
    sum += score[i * S + bk];
    if (i > 0) bk = from[i * S + bk];
  }
  // 平滑（窗口 5），两端保持 0（钉在角点上）
  const sm = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let a = 0, n = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(N - 1, i + 2); j++) { a += offs[j]; n++; }
    sm[i] = a / n;
  }
  sm[0] = 0; sm[N - 1] = 0;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    pts.push({ x: P.x + dx * t + nx * sm[i], y: P.y + dy * t + ny * sm[i] });
  }
  let maxOff = 0;
  for (const o of sm) maxOff = Math.max(maxOff, Math.abs(o));
  return { pts, strength: sum / N, maxOff, len };
}

/**
 * 找四条纸边曲线。quad 为原图坐标（左上、右上、右下、左下）。
 * 返回 { curves: [上, 右, 下, 左]（原图坐标，各自从起点角到终点角）, info }
 */
export function traceEdges(cv, src, quad, opts = {}) {
  const work = opts.work || 1000;
  const scale = Math.min(1, work / Math.max(src.cols, src.rows));
  const W = Math.round(src.cols * scale), H = Math.round(src.rows * scale);
  const small = new cv.Mat(), rgb = new cv.Mat(), lab = new cv.Mat();
  try {
    cv.resize(src, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    toRGB(cv, small, rgb);
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    cv.GaussianBlur(lab, lab, new cv.Size(3, 3), 0);
    const ctx = { lab: lab.data, W, H };
    const q = quad.map((p) => ({ x: p.x * scale, y: p.y * scale }));
    const K = Math.round(Math.min(W, H) * (opts.searchFrac || 0.06));
    const sides = [];
    for (let i = 0; i < 4; i++) sides.push(traceSide(ctx, q[i], q[(i + 1) % 4], K));
    const curves = sides.map((s) => s.pts.map((p) => ({ x: p.x / scale, y: p.y / scale })));
    return {
      curves,
      info: sides.map((s) => ({ strength: s.strength, maxOffPct: (s.maxOff / s.len) * 100 })),
    };
  } finally {
    small.delete(); rgb.delete(); lab.delete();
  }
}

/** 折线按弧长重新取样成 n 个点 */
function resample(pts, n) {
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = acc[acc.length - 1] || 1;
  const out = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (total * i) / (n - 1);
    while (j < acc.length - 2 && acc[j + 1] < s) j++;
    const seg = acc[j + 1] - acc[j] || 1;
    const t = (s - acc[j]) / seg;
    out.push({ x: pts[j].x + (pts[j + 1].x - pts[j].x) * t, y: pts[j].y + (pts[j + 1].y - pts[j].y) * t });
  }
  return { pts: out, length: total };
}

/**
 * 按四条纸边曲线展平。curves：[上(左上→右上), 右(右上→右下), 下(右下→左下), 左(左下→左上)]，原图坐标。
 * 返回 RGB Mat。trim、maxSide 含义同 warpToRect。
 */
export function dewarpByEdges(cv, src, quad, curves, opts = {}) {
  const trim = opts.trim ?? 0.005;
  const maxSide = opts.maxSide ?? 3508;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // 输出尺寸：按曲线弧长估计（比直线距离更接近纸的真实长宽）
  const arc = (c) => resample(c, 2).length;
  let OW = Math.max(arc(curves[0]), arc(curves[2]), dist(quad[0], quad[1]));
  let OH = Math.max(arc(curves[1]), arc(curves[3]), dist(quad[0], quad[3]));
  const k = Math.min(1, maxSide / Math.max(OW, OH));
  OW = Math.round(OW * k); OH = Math.round(OH * k);

  // 透视：原图 → 拉正坐标（0..OW, 0..OH）
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [quad[0].x, quad[0].y, quad[1].x, quad[1].y, quad[2].x, quad[2].y, quad[3].x, quad[3].y]);
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, OW, 0, OW, OH, 0, OH]);
  const Hm = cv.getPerspectiveTransform(from, to);
  const Hinv = cv.getPerspectiveTransform(to, from);
  const h = Array.from(Hm.data64F), hi = Array.from(Hinv.data64F);
  from.delete(); to.delete(); Hm.delete(); Hinv.delete();

  // 曲线变到拉正坐标，按弧长取样。上、下从左到右；左、右从上到下
  const NS = 129;
  const tr = (c) => c.map((p) => applyH(h, p.x, p.y));
  const T = resample(tr(curves[0]), NS).pts;
  const R = resample(tr(curves[1]), NS).pts;
  const B = resample(tr(curves[2]).reverse(), NS).pts;
  const L = resample(tr(curves[3]).reverse(), NS).pts;
  const c00 = { x: 0, y: 0 }, c10 = { x: OW, y: 0 }, c11 = { x: OW, y: OH }, c01 = { x: 0, y: OH };
  const curveAt = (C, t) => {
    const f = t * (NS - 1), i = Math.min(NS - 2, Math.floor(f)), r = f - i;
    return { x: C[i].x + (C[i + 1].x - C[i].x) * r, y: C[i].y + (C[i + 1].y - C[i].y) * r };
  };

  // 粗网格上算映射：输出 (u,v) → 拉正坐标（Coons 曲面）→ 原图坐标（逆透视）
  const step = 16;
  const gw = Math.ceil(OW / step) + 1, gh = Math.ceil(OH / step) + 1;
  const tx = trim * OW, ty = trim * OH;
  const outW = Math.round(OW - 2 * tx), outH = Math.round(OH - 2 * ty);
  const gx = new cv.Mat(gh, gw, cv.CV_32FC1), gy = new cv.Mat(gh, gw, cv.CV_32FC1);
  const gxd = gx.data32F, gyd = gy.data32F;
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      // 网格点对应输出像素 (i*step, j*step)，加上裁边偏移后在拉正坐标里的位置
      const X = (i * (outW - 1)) / (gw - 1) + tx, Y = (j * (outH - 1)) / (gh - 1) + ty;
      const u = clamp(X / OW, 0, 1), v = clamp(Y / OH, 0, 1);
      const t = curveAt(T, u), b = curveAt(B, u), l = curveAt(L, v), r = curveAt(R, v);
      const px = (1 - v) * t.x + v * b.x + (1 - u) * l.x + u * r.x - ((1 - u) * (1 - v) * c00.x + u * (1 - v) * c10.x + (1 - u) * v * c01.x + u * v * c11.x);
      const py = (1 - v) * t.y + v * b.y + (1 - u) * l.y + u * r.y - ((1 - u) * (1 - v) * c00.y + u * (1 - v) * c10.y + (1 - u) * v * c01.y + u * v * c11.y);
      const s = applyH(hi, px, py);
      gxd[j * gw + i] = s.x;
      gyd[j * gw + i] = s.y;
    }
  }
  // 粗网格放大成逐像素映射（自己做双线性插值：网格点就在 0 和 outW-1 上，和 cv.resize 的像素中心约定不同）
  const mx = new cv.Mat(outH, outW, cv.CV_32FC1), my = new cv.Mat(outH, outW, cv.CV_32FC1);
  const warped = new cv.Mat(), rgb = new cv.Mat();
  try {
    const mxd = mx.data32F, myd = my.data32F;
    const sx = (gw - 1) / Math.max(1, outW - 1), sy = (gh - 1) / Math.max(1, outH - 1);
    const fx0 = new Int32Array(outW), fr = new Float32Array(outW);
    for (let x = 0; x < outW; x++) { const f = x * sx; const i = Math.min(gw - 2, Math.floor(f)); fx0[x] = i; fr[x] = f - i; }
    for (let y = 0; y < outH; y++) {
      const f = y * sy, j = Math.min(gh - 2, Math.floor(f)), ry = f - j;
      const r0 = j * gw, r1 = r0 + gw, o = y * outW;
      for (let x = 0; x < outW; x++) {
        const i = fx0[x], rx = fr[x];
        const a = r0 + i, b = r1 + i;
        mxd[o + x] = (gxd[a] * (1 - rx) + gxd[a + 1] * rx) * (1 - ry) + (gxd[b] * (1 - rx) + gxd[b + 1] * rx) * ry;
        myd[o + x] = (gyd[a] * (1 - rx) + gyd[a + 1] * rx) * (1 - ry) + (gyd[b] * (1 - rx) + gyd[b + 1] * rx) * ry;
      }
    }
    cv.remap(src, warped, mx, my, cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    toRGB(cv, warped, rgb);
  } finally {
    gx.delete(); gy.delete(); mx.delete(); my.delete(); warped.delete();
  }
  return rgb;
}

// ———————————————————— 内部直线引导的展平 ————————————————————
//
// 证书花边、表格线、下划线、文字行在原件上都是直的，比纸边（可能被遮挡、卷起）更可靠。
// 在透视拉正后的小图里找出这些线条，连同纸边一起，拟合一个平滑的位移场把它们全部拉直：
//   输出 y = Y − gy(X, Y)：同一条“本该水平”的线上的点，输出 y 相同；
//   输出 x = X − gx(X, Y)：同一条“本该竖直”的线上的点，输出 x 相同。
// gx、gy 定义在一张粗控制网格上（双线性插值），加平滑约束；离群的线条（不直的笔画、被遮挡的纸边）
// 用迭代重加权自动降权。

/** 稠密对称正定方程组求解（高斯消元，带部分主元） */
function solveDense(M, b, n) {
  const A = M, x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c, pv = Math.abs(A[c * n + c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > pv) { pv = v; p = r; } }
    if (pv < 1e-12) continue;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; }
      const t = x[c]; x[c] = x[p]; x[p] = t;
    }
    const d = A[c * n + c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / d;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      x[r] -= f * x[c];
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let s = x[c];
    for (let k = c + 1; k < n; k++) s -= A[c * n + k] * x[k];
    x[c] = Math.abs(A[c * n + c]) < 1e-12 ? 0 : s / A[c * n + c];
  }
  return x;
}

/** 控制网格上的双线性基函数：返回 4 个节点下标和权重 */
function basis(X, Y, Ws, Hs, nx, ny) {
  const fx = clamp((X / Ws) * nx, 0, nx - 1e-6), fy = clamp((Y / Hs) * ny, 0, ny - 1e-6);
  const i = Math.floor(fx), j = Math.floor(fy), rx = fx - i, ry = fy - j;
  const s = nx + 1;
  return [[j * s + i, (1 - rx) * (1 - ry)], [j * s + i + 1, rx * (1 - ry)], [(j + 1) * s + i, (1 - rx) * ry], [(j + 1) * s + i + 1, rx * ry]];
}

/**
 * 拟合一个方向的位移场。guides：[{ pts: [{X, Y}], w }]，coord 是要拉齐的坐标（'Y' 表示水平线拉平）。
 * 返回网格节点上的位移（长度 (nx+1)(ny+1)）和每条引导线的残差。
 */
function fitField(guides, coord, Ws, Hs, nx, ny, lam) {
  const N = (nx + 1) * (ny + 1), K = guides.length, n = N + K;
  const ptW = guides.map((g) => g.pts.map(() => 1));
  const gW = guides.map((g) => g.w);
  let sol = new Float64Array(n);
  for (let iter = 0; iter < 4; iter++) {
    const M = new Float64Array(n * n), b = new Float64Array(n);
    // 数据项：c_k + f(X,Y) = coord
    guides.forEach((g, k) => {
      g.pts.forEach((p, j) => {
        const w = gW[k] * ptW[k][j];
        if (w <= 0) return;
        const bs = basis(p.X, p.Y, Ws, Hs, nx, ny);
        const idx = bs.map((e) => e[0]).concat([N + k]), val = bs.map((e) => e[1]).concat([1]);
        const tgt = coord === 'Y' ? p.Y : p.X;
        for (let a = 0; a < 5; a++) {
          b[idx[a]] += w * val[a] * tgt;
          for (let c = 0; c < 5; c++) M[idx[a] * n + idx[c]] += w * val[a] * val[c];
        }
      });
    });
    // 平滑项：网格二阶差分；外加很小的幅度约束（位移倾向于 0，固定住整体平移的自由度）
    const s = nx + 1;
    const addRow = (ids, vals, w) => {
      for (let a = 0; a < ids.length; a++) for (let c = 0; c < ids.length; c++) M[ids[a] * n + ids[c]] += w * vals[a] * vals[c];
    };
    for (let j = 0; j <= ny; j++) for (let i = 1; i < nx; i++) addRow([j * s + i - 1, j * s + i, j * s + i + 1], [1, -2, 1], lam);
    for (let j = 1; j < ny; j++) for (let i = 0; i <= nx; i++) addRow([(j - 1) * s + i, j * s + i, (j + 1) * s + i], [1, -2, 1], lam);
    for (let i = 0; i < N; i++) M[i * n + i] += 1e-4 * lam;
    for (let k = 0; k < K; k++) M[(N + k) * n + N + k] += 1e-9;
    sol = solveDense(M, b, n);
    // 重加权：点的残差大于 1.5 像素按 Huber 降权；整条线中位残差大于 3 像素的大幅降权
    guides.forEach((g, k) => {
      const rs = g.pts.map((p, j) => {
        const bs = basis(p.X, p.Y, Ws, Hs, nx, ny);
        let f = 0; for (const [id, v] of bs) f += sol[id] * v;
        const r = (coord === 'Y' ? p.Y : p.X) - f - sol[N + k];
        ptW[k][j] = Math.abs(r) <= 1.5 ? 1 : 1.5 / Math.abs(r);
        return Math.abs(r);
      });
      const med = rs.slice().sort((a, c) => a - c)[rs.length >> 1] || 0;
      g.residual = med;
      gW[k] = med > 3 ? g.w * 0.05 : g.w;
    });
  }
  return { field: sol.subarray(0, N), consts: sol.subarray(N) };
}

/** 引导线的抖动程度：沿长方向拟合二次曲线后的残差均方根（像素） */
function roughness(pts, horiz) {
  const n = pts.length;
  const xs = pts.map((p) => (horiz ? p.X : p.Y)), ys = pts.map((p) => (horiz ? p.Y : p.X));
  const m = xs.reduce((a, b) => a + b, 0) / n, sc = Math.max(1, Math.max(...xs.map((v) => Math.abs(v - m))));
  // 最小二乘 y = a + b t + c t²，t 归一化到 [-1, 1]
  const S = new Float64Array(9), r = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    const t = (xs[i] - m) / sc, v = [1, t, t * t];
    for (let a = 0; a < 3; a++) { r[a] += v[a] * ys[i]; for (let b = 0; b < 3; b++) S[a * 3 + b] += v[a] * v[b]; }
  }
  for (let a = 0; a < 3; a++) S[a * 3 + a] += 1e-9;
  const c = solveDense(S, Array.from(r), 3);
  let e = 0;
  for (let i = 0; i < n; i++) { const t = (xs[i] - m) / sc; const d = ys[i] - (c[0] + c[1] * t + c[2] * t * t); e += d * d; }
  return Math.sqrt(e / n);
}

/**
 * 在拉正后的灰度小图里找“本该是直的”长线条：文字行、花边、表格线、下划线。
 * 返回 { horiz: [{pts, w}], vert: [{pts, w}] }，坐标在小图里。
 */
export function findGuides(cv, gray) {
  const Ws = gray.cols, Hs = gray.rows;
  const ink = new cv.Mat(), tmp = new cv.Mat();
  const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  const out = { horiz: [], vert: [] };
  try {
    cv.adaptiveThreshold(gray, ink, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 31, 12);
    for (const dir of ['h', 'v']) {
      // 先沿线的方向合并（把一行字连成一条），再用更长的同向核做开运算：
      // 只留下足够长的同向结构，花边、表格在角上连成的环也被切开
      const span = dir === 'h' ? Ws : Hs;
      const kl = Math.max(9, Math.round(span * 0.025)), ko = Math.max(15, Math.round(span * 0.06));
      const k = cv.getStructuringElement(cv.MORPH_RECT, dir === 'h' ? new cv.Size(kl, 1) : new cv.Size(1, kl));
      const k2 = cv.getStructuringElement(cv.MORPH_RECT, dir === 'h' ? new cv.Size(ko, 1) : new cv.Size(1, ko));
      cv.morphologyEx(ink, tmp, cv.MORPH_CLOSE, k);
      cv.morphologyEx(tmp, tmp, cv.MORPH_OPEN, k2);
      k.delete(); k2.delete();
      const n = cv.connectedComponentsWithStats(tmp, labels, stats, cents, 8, cv.CV_32S);
      const ld = labels.data32S;
      for (let c = 1; c < n; c++) {
        const x = stats.intPtr(c, cv.CC_STAT_LEFT)[0], y = stats.intPtr(c, cv.CC_STAT_TOP)[0];
        const w = stats.intPtr(c, cv.CC_STAT_WIDTH)[0], h = stats.intPtr(c, cv.CC_STAT_HEIGHT)[0];
        if (dir === 'h' ? !(w > Ws * 0.15 && h < Hs * 0.05 && w > h * 6) : !(h > Hs * 0.15 && w < Ws * 0.035 && h > w * 6)) continue;
        // 竖线必须够长（花边、表格边框）：手写字的竖笔在相邻几行间会连成细而直的短“竖线”，不可靠
        if (dir === 'v' && h < Hs * 0.35) continue;
        if (dir === 'h' && w < Ws * 0.2) continue;
        // 中心线：沿长方向每隔几个像素，取这一截的平均位置
        const pts = [];
        const stepL = 6;
        if (dir === 'h') {
          for (let xx = x; xx < x + w; xx += stepL) {
            let s = 0, m = 0;
            for (let yy = y; yy < y + h; yy++) if (ld[yy * Ws + xx] === c) { s += yy; m++; }
            if (m) pts.push({ X: xx, Y: s / m });
          }
        } else {
          for (let yy = y; yy < y + h; yy += stepL) {
            let s = 0, m = 0;
            for (let xx = x; xx < x + w; xx++) if (ld[yy * Ws + xx] === c) { s += xx; m++; }
            if (m) pts.push({ X: s / m, Y: yy });
          }
        }
        if (pts.length < 8) continue;
        // 平滑度检查：拟合二次曲线，残差均方根过大（手写行、字列这种本身就歪歪扭扭的）不要
        const rough = roughness(pts, dir === 'h');
        if (rough > 1.2) continue;
        (dir === 'h' ? out.horiz : out.vert).push({ pts, w: 1, kind: 'line', rough });
      }
    }
    // 第二种来源：长直的“亮度台阶”（证书花边带的内外边界、纸边、色块边界）。
    // 先大幅模糊，把花边的细碎纹理糊成一整条带子，再找沿线方向连续的强梯度。
    const blur = new cv.Mat(), grad = new cv.Mat(), g8 = new cv.Mat();
    try {
      const sig = Math.max(2, Math.min(Ws, Hs) / 200);
      cv.GaussianBlur(gray, blur, new cv.Size(0, 0), sig);
      for (const dir of ['h', 'v']) {
        cv.Sobel(blur, grad, cv.CV_32F, dir === 'h' ? 0 : 1, dir === 'h' ? 1 : 0, 3);
        cv.convertScaleAbs(grad, g8, 1, 0);
        cv.threshold(g8, g8, 18, 255, cv.THRESH_BINARY);
        const span = dir === 'h' ? Ws : Hs;
        const ko = Math.max(15, Math.round(span * 0.08));
        const k = cv.getStructuringElement(cv.MORPH_RECT, dir === 'h' ? new cv.Size(ko, 1) : new cv.Size(1, ko));
        cv.morphologyEx(g8, g8, cv.MORPH_OPEN, k);
        k.delete();
        const n = cv.connectedComponentsWithStats(g8, labels, stats, cents, 8, cv.CV_32S);
        const ld = labels.data32S;
        for (let c = 1; c < n; c++) {
          const x = stats.intPtr(c, cv.CC_STAT_LEFT)[0], y = stats.intPtr(c, cv.CC_STAT_TOP)[0];
          const w = stats.intPtr(c, cv.CC_STAT_WIDTH)[0], h = stats.intPtr(c, cv.CC_STAT_HEIGHT)[0];
          if (dir === 'h' ? !(w > Ws * 0.3 && h < Hs * 0.04) : !(h > Hs * 0.3 && w < Ws * 0.04)) continue;
          const pts = [];
          if (dir === 'h') {
            for (let xx = x; xx < x + w; xx += 6) { let sm = 0, m = 0; for (let yy = y; yy < y + h; yy++) if (ld[yy * Ws + xx] === c) { sm += yy; m++; } if (m) pts.push({ X: xx, Y: sm / m }); }
          } else {
            for (let yy = y; yy < y + h; yy += 6) { let sm = 0, m = 0; for (let xx = x; xx < x + w; xx++) if (ld[yy * Ws + xx] === c) { sm += xx; m++; } if (m) pts.push({ X: sm / m, Y: yy }); }
          }
          if (pts.length < 8 || roughness(pts, dir === 'h') > 1.5) continue;
          (dir === 'h' ? out.horiz : out.vert).push({ pts, w: 1.5, kind: 'step' });
        }
      }
    } finally { blur.delete(); grad.delete(); g8.delete(); }
  } finally {
    ink.delete(); tmp.delete(); labels.delete(); stats.delete(); cents.delete();
  }
  return out;
}

/** 由粗网格映射（输出网格点 → 原图坐标）生成逐像素映射并 remap，返回 RGB */
function remapGrid(cv, src, gxd, gyd, gw, gh, outW, outH) {
  const mx = new cv.Mat(outH, outW, cv.CV_32FC1), my = new cv.Mat(outH, outW, cv.CV_32FC1);
  const warped = new cv.Mat(), rgb = new cv.Mat();
  try {
    const mxd = mx.data32F, myd = my.data32F;
    const sx = (gw - 1) / Math.max(1, outW - 1), sy = (gh - 1) / Math.max(1, outH - 1);
    const fx0 = new Int32Array(outW), fr = new Float32Array(outW);
    for (let x = 0; x < outW; x++) { const f = x * sx; const i = Math.min(gw - 2, Math.floor(f)); fx0[x] = i; fr[x] = f - i; }
    for (let y = 0; y < outH; y++) {
      const f = y * sy, j = Math.min(gh - 2, Math.floor(f)), ry = f - j;
      const r0 = j * gw, r1 = r0 + gw, o = y * outW;
      for (let x = 0; x < outW; x++) {
        const i = fx0[x], rx = fr[x], a = r0 + i, b = r1 + i;
        mxd[o + x] = (gxd[a] * (1 - rx) + gxd[a + 1] * rx) * (1 - ry) + (gxd[b] * (1 - rx) + gxd[b + 1] * rx) * ry;
        myd[o + x] = (gyd[a] * (1 - rx) + gyd[a + 1] * rx) * (1 - ry) + (gyd[b] * (1 - rx) + gyd[b + 1] * rx) * ry;
      }
    }
    cv.remap(src, warped, mx, my, cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    toRGB(cv, warped, rgb);
  } finally {
    mx.delete(); my.delete(); warped.delete();
  }
  return rgb;
}

/**
 * 内部直线引导的展平。quad：四角（原图坐标）；curves：traceEdges 找到的四条纸边（可省略）。
 * 返回 { rgb, info }。
 */
export function dewarpGuided(cv, src, quad, curves, opts = {}) {
  const trim = opts.trim ?? 0.005;
  const maxSide = opts.maxSide ?? 3508;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let OW = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
  let OH = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  if (curves) {
    const arc = (c) => resample(c, 2).length;
    OW = Math.max(OW, arc(curves[0]), arc(curves[2]));
    OH = Math.max(OH, arc(curves[1]), arc(curves[3]));
  }
  const kk = Math.min(1, maxSide / Math.max(OW, OH));
  OW = Math.round(OW * kk); OH = Math.round(OH * kk);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [quad[0].x, quad[0].y, quad[1].x, quad[1].y, quad[2].x, quad[2].y, quad[3].x, quad[3].y]);
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, OW, 0, OW, OH, 0, OH]);
  const Hm = cv.getPerspectiveTransform(from, to);
  const Hinv = cv.getPerspectiveTransform(to, from);
  const h = Array.from(Hm.data64F), hi = Array.from(Hinv.data64F);
  from.delete(); to.delete(); Hinv.delete();

  // 拉正后的小图（长边 1200）上找引导线
  const s = Math.min(1, 1200 / Math.max(OW, OH));
  const Ws = Math.round(OW * s), Hs = Math.round(OH * s);
  const S = cv.matFromArray(3, 3, cv.CV_64FC1, [s, 0, 0, 0, s, 0, 0, 0, 1]);
  const Hs_ = new cv.Mat();
  cv.gemm(S, Hm, 1, new cv.Mat(), 0, Hs_);
  const small = new cv.Mat(), gray = new cv.Mat();
  let guides;
  try {
    cv.warpPerspective(src, small, Hs_, new cv.Size(Ws, Hs), cv.INTER_AREA, cv.BORDER_REPLICATE, new cv.Scalar());
    if (small.channels() === 4) cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    else if (small.channels() === 3) cv.cvtColor(small, gray, cv.COLOR_RGB2GRAY);
    else small.copyTo(gray);
    guides = findGuides(cv, gray);
  } finally {
    S.delete(); Hs_.delete(); Hm.delete(); small.delete(); gray.delete();
  }
  // 纸边也当引导线，权重低一些（可能被遮挡、卷起，拟合时会自动降权）
  if (curves) {
    const tr = (c) => c.map((p) => { const q = applyH(h, p.x, p.y); return { X: q.x * s, Y: q.y * s }; });
    const ew = opts.edgeWeight ?? 0.5;
    guides.horiz.push({ pts: tr(curves[0]), w: ew, kind: 'edge' }, { pts: tr(curves[2]), w: ew, kind: 'edge' });
    guides.vert.push({ pts: tr(curves[1]), w: ew, kind: 'edge' }, { pts: tr(curves[3]), w: ew, kind: 'edge' });
  }
  const nx = opts.grid || 12, ny = opts.grid || 12;
  const lam = opts.smooth ?? 40;
  const fy = guides.horiz.length ? fitField(guides.horiz, 'Y', Ws, Hs, nx, ny, lam) : null;
  const fx = guides.vert.length ? fitField(guides.vert, 'X', Ws, Hs, nx, ny, lam) : null;
  const evalF = (F, X, Y) => { if (!F) return 0; let v = 0; for (const [id, w] of basis(X, Y, Ws, Hs, nx, ny)) v += F.field[id] * w; return v; };

  // 输出网格点 → 拉正小图坐标（反解 输出 = 原位置 − 位移，迭代 3 次）→ 拉正大图 → 原图
  const step = 16;
  const tx = trim * OW, ty = trim * OH;
  const outW = Math.round(OW - 2 * tx), outH = Math.round(OH - 2 * ty);
  const gw = Math.ceil(outW / step) + 1, gh = Math.ceil(outH / step) + 1;
  const gxd = new Float32Array(gw * gh), gyd = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const xo = ((i * (outW - 1)) / (gw - 1) + tx) * s, yo = ((j * (outH - 1)) / (gh - 1) + ty) * s;
    let X = xo, Y = yo;
    for (let it = 0; it < 3; it++) { const dx = evalF(fx, X, Y), dy = evalF(fy, X, Y); X = xo + dx; Y = yo + dy; }
    const p = applyH(hi, X / s, Y / s);
    gxd[j * gw + i] = p.x; gyd[j * gw + i] = p.y;
  }
  // 位移场有一个整体平移的自由度：取网格中心的位移把它减掉，保持纸面居中
  const rgb = remapGrid(cv, src, gxd, gyd, gw, gh, outW, outH);
  const info = {
    horiz: guides.horiz.length, vert: guides.vert.length,
    edgeResid: [...guides.horiz, ...guides.vert].filter((g) => g.kind === 'edge').map((g) => +(g.residual ?? 0).toFixed(1)),
    guides, Ws, Hs,
  };
  return { rgb, info };
}

// ———————————————————— 两段式：纸边展平 + 内部直线修正 ————————————————————

/**
 * Coons 映射器：输出坐标（0..OW, 0..OH）→ 原图坐标。先按四角透视，再按四条边界曲线做 Coons 修正。
 * 不提供 curves 时仅做透视变换。
 */
function makeCoonsMapper(cv, quad, curves, maxSide) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const arc = (i) => curves ? resample(curves[i], 2).length : 0;
  let OW = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]), arc(0), arc(2));
  let OH = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]), arc(1), arc(3));
  const k = Math.min(1, maxSide / Math.max(OW, OH));
  OW = Math.round(OW * k); OH = Math.round(OH * k);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [quad[0].x, quad[0].y, quad[1].x, quad[1].y, quad[2].x, quad[2].y, quad[3].x, quad[3].y]);
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, OW, 0, OW, OH, 0, OH]);
  const Hm = cv.getPerspectiveTransform(from, to), Hinv = cv.getPerspectiveTransform(to, from);
  const h = Array.from(Hm.data64F), hi = Array.from(Hinv.data64F);
  from.delete(); to.delete(); Hm.delete(); Hinv.delete();
  if (!curves) return { OW, OH, map: (x, y) => applyH(hi, x, y) };
  const NS = 129;
  const tr = (c) => c.map((p) => applyH(h, p.x, p.y));
  const T = resample(tr(curves[0]), NS).pts, R = resample(tr(curves[1]), NS).pts;
  const B = resample(tr(curves[2]).reverse(), NS).pts, L = resample(tr(curves[3]).reverse(), NS).pts;
  const at = (C, t) => { const f = clamp(t, 0, 1) * (NS - 1), i = Math.min(NS - 2, Math.floor(f)), r = f - i; return [C[i].x + (C[i + 1].x - C[i].x) * r, C[i].y + (C[i + 1].y - C[i].y) * r]; };
  const map = (x, y) => {
    const u = x / OW, v = y / OH;
    const t = at(T, u), b = at(B, u), l = at(L, v), r = at(R, v);
    const px = (1 - v) * t[0] + v * b[0] + (1 - u) * l[0] + u * r[0] - (u * (1 - v) * OW + u * v * OW);
    const py = (1 - v) * t[1] + v * b[1] + (1 - u) * l[1] + u * r[1] - ((1 - u) * v * OH + u * v * OH);
    return applyH(hi, px, py);
  };
  return { OW, OH, map };
}

const straight = (P, Q, n = 32) => Array.from({ length: n }, (_, i) => ({ x: P.x + ((Q.x - P.x) * i) / (n - 1), y: P.y + ((Q.y - P.y) * i) / (n - 1) }));

export function planeMapper(cv, quad) {
  return makeCoonsMapper(cv, quad, null, 3508);
}

/**
 * 第二段：在第一段映射 M（输出坐标 → 原图坐标）的结果上找内部直线，拟合位移场修正残余弯曲，
 * 两段合成一个映射，全分辨率只重采样一次。M = { OW, OH, map(x, y) → {x, y} }。返回 { rgb, info }。
 */
export function refineAndRemap(cv, src, M, opts = {}) {
  const trim = opts.trim ?? 0.005;
  const { OW, OH } = M;
  const s = Math.min(1, 1200 / Math.max(OW, OH));
  const Ws = Math.round(OW * s), Hs = Math.round(OH * s);
  let fx = null, fy = null, guides = { horiz: [], vert: [] };
  const nx = opts.grid || 12, ny = opts.grid || 12, lam = opts.smooth ?? 40;
  if (opts.refine !== false) {
    const sgw = Math.ceil(Ws / 8) + 1, sgh = Math.ceil(Hs / 8) + 1;
    const sgx = new Float32Array(sgw * sgh), sgy = new Float32Array(sgw * sgh);
    for (let j = 0; j < sgh; j++) for (let i = 0; i < sgw; i++) {
      const p = M.map(((i * (Ws - 1)) / (sgw - 1)) / s, ((j * (Hs - 1)) / (sgh - 1)) / s);
      sgx[j * sgw + i] = p.x; sgy[j * sgw + i] = p.y;
    }
    const smallRGB = remapGrid(cv, src, sgx, sgy, sgw, sgh, Ws, Hs);
    const gray = new cv.Mat();
    try {
      cv.cvtColor(smallRGB, gray, cv.COLOR_RGB2GRAY);
      guides = findGuides(cv, gray);
    } finally { smallRGB.delete(); gray.delete(); }
    fy = guides.horiz.length >= 2 ? fitField(guides.horiz, 'Y', Ws, Hs, nx, ny, lam) : null;
    fx = guides.vert.length >= 2 ? fitField(guides.vert, 'X', Ws, Hs, nx, ny, lam) : null;
  }
  const evalF = (F, X, Y) => { if (!F) return 0; let v = 0; for (const [id, w] of basis(X, Y, Ws, Hs, nx, ny)) v += F.field[id] * w; return v; };
  const cx0 = evalF(fx, Ws / 2, Hs / 2), cy0 = evalF(fy, Ws / 2, Hs / 2);
  const step = opts.step ?? 16;
  const tx = trim * OW, ty = trim * OH;
  const outW = Math.round(OW - 2 * tx), outH = Math.round(OH - 2 * ty);
  const gw = Math.ceil(outW / step) + 1, gh = Math.ceil(outH / step) + 1;
  const gxd = new Float32Array(gw * gh), gyd = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const xo = ((i * (outW - 1)) / (gw - 1) + tx) * s, yo = ((j * (outH - 1)) / (gh - 1) + ty) * s;
    let X = xo, Y = yo;
    for (let it = 0; it < 3; it++) { const dx = evalF(fx, X, Y) - cx0, dy = evalF(fy, X, Y) - cy0; X = xo + dx; Y = yo + dy; }
    const p = M.map(X / s, Y / s);
    gxd[j * gw + i] = p.x; gyd[j * gw + i] = p.y;
  }
  const rgb = remapGrid(cv, src, gxd, gyd, gw, gh, outW, outH);
  return { rgb, info: { horiz: guides.horiz.length, vert: guides.vert.length, guides, Ws, Hs } };
}

/**
 * 用检测到的纸边校正展平模型给出的纸张范围。
 *
 * 模型估的纸边有时缩进纸面里（纸压在另一张白纸上、纸张超出画面时会切掉花边、页脚，甚至把角卷起来），
 * 有时又比检测到的纸边更准（纸边被键盘等东西挡住时，检测到的纸边会把遮挡物框进来）。
 * 做法：每条边沿边取样。检测纸边在模型边界外侧、中间那条带子又是纸（亮度接近内侧纸面）时往外扩，
 * 遇到不是纸的东西或画面边缘就停；模型边界内侧最外面是一条“不是纸”的带子（遮挡物、画面外）时往里收。
 * 每条边取一个统一的量（第 75 百分位），新范围是模型输出坐标里的矩形，超出部分按最外一圈格子外推。
 * 内部的弯曲仍用模型的。不用逐段不同的曲线边界：那样会把边界的歪斜带进纸面内部，文字跟着歪。
 *
 * M：模型映射器（需要 mapExt）；quad：找到的四角（原图坐标）。返回新的映射器（范围没变化时原样返回）。
 */
export function anchorMapper(cv, src, M, quad, opts = {}) {
  if (!quad || !M.mapExt) return M;
  const { OW, OH } = M;
  const F = M.mapExt;
  const ext = opts.ext ?? 0.25; // 最多往模型范围外扩多少
  const ratio = opts.paperRatio ?? 0.6; // 亮度低于内侧纸面的这个比例就不算纸

  // 1. 检测到的纸边（和 dewarpDocument 同样的取舍：边缘弱的退回四角连线）
  const tr = traceEdges(cv, src, quad);
  const used = tr.info.map((x) => x.strength >= 1.2 && x.maxOffPct > 0.3);
  const curves = tr.curves.map((c, i) => (used[i] ? c : straight(quad[i], quad[(i + 1) % 4], 64)));

  // 2. 判断“是不是纸”用的模糊亮度小图
  const sc = Math.min(1, 800 / Math.max(src.cols, src.rows));
  const W = Math.round(src.cols * sc), H = Math.round(src.rows * sc);
  const small = new cv.Mat(), gray = new cv.Mat();
  let lumData;
  try {
    cv.resize(src, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    const c = small.channels();
    if (c === 4) cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY); else if (c === 3) cv.cvtColor(small, gray, cv.COLOR_RGB2GRAY); else small.copyTo(gray);
    cv.GaussianBlur(gray, gray, new cv.Size(0, 0), Math.max(1.5, Math.max(W, H) * 0.005));
    lumData = Uint8Array.from(gray.data);
  } finally { small.delete(); gray.delete(); }
  const lum = (p) => {
    const x = Math.round(p.x * sc), y = Math.round(p.y * sc);
    return x < 0 || y < 0 || x >= W || y >= H ? -1 : lumData[y * W + x];
  };

  // 3. 原图坐标 → 模型输出坐标（反解 F）：粗格点找最近点，再牛顿迭代
  const NL = 48, lat = [];
  for (let j = 0; j < NL; j++) for (let i = 0; i < NL; i++) {
    const x = (-ext + ((1 + 2 * ext) * i) / (NL - 1)) * OW, y = (-ext + ((1 + 2 * ext) * j) / (NL - 1)) * OH;
    lat.push([x, y, F(x, y)]);
  }
  const inv = (p) => {
    let best = Infinity, x = 0, y = 0;
    for (const [lx, ly, q] of lat) { const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (d < best) { best = d; x = lx; y = ly; } }
    for (let it = 0; it < 12; it++) {
      const q = F(x, y), qx = F(x + 1, y), qy = F(x, y + 1);
      const a = qx.x - q.x, b = qy.x - q.x, c = qx.y - q.y, d = qy.y - q.y, det = a * d - b * c;
      if (Math.abs(det) < 1e-9) break;
      const ex = p.x - q.x, ey = p.y - q.y;
      const dx = (d * ex - b * ey) / det, dy = (a * ey - c * ex) / det;
      x = clamp(x + dx, -ext * OW, (1 + ext) * OW); y = clamp(y + dy, -ext * OH, (1 + ext) * OH);
      if (Math.abs(dx) + Math.abs(dy) < 0.05) break;
    }
    return { x, y };
  };

  // 4. 四条检测纸边换到模型输出坐标，写成函数：上下边 y(x)，左右边 x(y)
  const asFunc = (pts, horiz) => {
    const s = pts.map((p) => (horiz ? [p.x, p.y] : [p.y, p.x])).sort((a, b) => a[0] - b[0]);
    return (t) => {
      if (t <= s[0][0]) return s[0][1];
      if (t >= s[s.length - 1][0]) return s[s.length - 1][1];
      let k = 1;
      while (s[k][0] < t) k++;
      const r = (t - s[k - 1][0]) / (s[k][0] - s[k - 1][0] || 1);
      return s[k - 1][1] + (s[k][1] - s[k - 1][1]) * r;
    };
  };
  const det = curves.map((c) => resample(c, 81).pts.map(inv));
  const detF = [asFunc(det[0], true), asFunc(det[1], false), asFunc(det[2], true), asFunc(det[3], false)];

  // 5. 每条边：沿边取样，检测纸边在模型边界外侧的地方，从模型边界往外走，一直是纸就走到检测纸边，
  //    遇到不是纸的东西或画面边缘就停。只往外扩，不往里收（检测纸边在里面时多半是遮挡或四角连线斜穿纸面）。
  //    每条边取一个统一的外扩量：模型坐标里纸边本该是直线，逐段不同的外扩会把纸面内容带歪。
  const NS = 65;
  const exts = [];
  for (let si = 0; si < 4; si++) {
    const horiz = si === 0 || si === 2;
    const len = horiz ? OW : OH, depth = horiz ? OH : OW;
    const modelPos = si === 0 || si === 3 ? 0 : depth; // 上、左在 0；右、下在 OW/OH
    const out = si === 0 || si === 3 ? -1 : 1; // 往纸外走的方向
    const pt = (t, d) => (horiz ? F(t, d) : F(d, t));
    const ex = new Float32Array(NS); // 每个取样点能往外扩多少（模型坐标像素，≥0）
    const tr = new Float32Array(NS); // 模型边界内侧最外面一条“不是纸”的带子有多深（≥0），要收掉
    const step = depth * 0.002;
    const notPaper = (L, ref) => L < 0 || (ref > 0 && L < ratio * ref);
    for (let k = 0; k < NS; k++) {
      const t = (len * k) / (NS - 1);
      const ref = lum(pt(t, modelPos - out * depth * 0.1));
      const want = (detF[si](t) - modelPos) * out;
      if (want >= depth * 0.002) {
        let e = 0;
        for (let d = step; d <= Math.min(want, ext * depth); d += step) {
          if (notPaper(lum(pt(t, modelPos + out * d)), ref)) break;
          e = d;
        }
        ex[k] = e;
      }
      // 往里收：模型把遮挡物（键盘等）、画面外的部分当成了纸
      let d = 0;
      while (d < depth * 0.06 && notPaper(lum(pt(t, modelPos - out * (d + step / 2))), ref)) d += step;
      tr[k] = d;
    }
    // 取第 75 百分位：大部分地方都该扩时才扩够，个别点（角上、纸下面还垫着别的纸）不带偏；
    // 收边同理，超过四分之一的地方有遮挡才收
    const p75 = (a) => Array.from(a).sort((x, y) => x - y)[Math.floor(NS * 0.75)];
    const e75 = p75(ex), t75 = p75(tr);
    const e = e75 >= depth * 0.002 ? e75 : t75 >= depth * 0.002 ? -t75 : 0;
    exts.push(e);
    if (opts.debug) {
      const pick = [0, 8, 16, 24, 32, 40, 48, 56, 64];
      const pc = (v) => +((v / depth) * 100).toFixed(1);
      opts.debug.push({ side: si, det: pick.map((k) => pc((detF[si]((len * k) / (NS - 1)) - modelPos) * out)), ext: pick.map((k) => pc(ex[k])), trim: pick.map((k) => pc(tr[k])), e: pc(e) });
    }
  }
  const [eT, eR, eB, eL] = exts;
  const changes = [eT / OH, eR / OW, eB / OH, eL / OW];
  if (Math.max(...changes.map(Math.abs)) < 0.002) return M;

  // 6. 新的输出范围：模型坐标里的矩形 [-eL, OW+eR] × [-eT, OH+eB]，超出模型范围的部分外推
  const maxSide = opts.maxSide ?? 3508;
  const k = Math.min(1, maxSide / Math.max(OW + eL + eR, OH + eT + eB));
  const NW = Math.round((OW + eL + eR) * k), NH = Math.round((OH + eT + eB) * k);
  const map = (X, Y) => F(X / k - eL, Y / k - eT);
  return { OW: NW, OH: NH, map, ms: M.ms, anchor: { changes: changes.map((c) => +(c * 100).toFixed(1)), used } };
}

/**
 * 不用模型的展平：
 *   1. 找四条纸边曲线，只采用“边缘强而连贯”的（被遮挡、卷起的边退回直线），按纸边做 Coons 展平；
 *   2. refineAndRemap 用内部直线修正。
 */
export function dewarpDocument(cv, src, quad, opts = {}) {
  const tr = traceEdges(cv, src, quad);
  const minStrength = opts.edgeStrength ?? 1.2;
  const used = tr.info.map((x) => x.strength >= minStrength && x.maxOffPct > 0.3);
  const curves = tr.curves.map((c, i) => (used[i] ? c : straight(quad[i], quad[(i + 1) % 4])));
  const M = makeCoonsMapper(cv, quad, curves, opts.maxSide ?? 3508);
  const r = refineAndRemap(cv, src, M, opts);
  r.info.edgesUsed = used; r.info.edgeInfo = tr.info; r.info.curves = tr.curves;
  return r;
}

/**
 * 直线度评测：在图里找长线条（同 findGuides），对每条拟合直线，返回加权平均偏差（占短边的千分比）。
 * 越小越直。用于比较透视拉正和曲面展平的效果。
 */
export function straightness(cv, rgb) {
  const s = Math.min(1, 1200 / Math.max(rgb.cols, rgb.rows));
  const small = new cv.Mat(), gray = new cv.Mat();
  try {
    cv.resize(rgb, small, new cv.Size(Math.round(rgb.cols * s), Math.round(rgb.rows * s)), 0, 0, cv.INTER_AREA);
    cv.cvtColor(small, gray, small.channels() === 4 ? cv.COLOR_RGBA2GRAY : cv.COLOR_RGB2GRAY);
    const g = findGuides(cv, gray);
    const short = Math.min(gray.cols, gray.rows);
    let num = 0, den = 0, worst = 0;
    for (const [list, horiz] of [[g.horiz, true], [g.vert, false]]) {
      for (const l of list) {
        const pts = l.pts, n = pts.length;
        const xs = pts.map((p) => (horiz ? p.X : p.Y)), ys = pts.map((p) => (horiz ? p.Y : p.X));
        const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
        let sxx = 0, sxy = 0;
        for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
        const k = sxx ? sxy / sxx : 0;
        let mxd = 0;
        for (let i = 0; i < n; i++) mxd = Math.max(mxd, Math.abs(ys[i] - my - k * (xs[i] - mx)));
        const len = Math.max(...xs) - Math.min(...xs);
        num += mxd * len; den += len; worst = Math.max(worst, mxd);
      }
    }
    return { mean: den ? (num / den / short) * 1000 : 0, worst: (worst / short) * 1000, lines: g.horiz.length + g.vert.length };
  } finally { small.delete(); gray.delete(); }
}
