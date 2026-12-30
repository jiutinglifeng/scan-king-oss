// 拉正之后的画面增强。输入输出都是 RGB 的 cv.Mat，调用方负责 delete 返回值。
// 尽量只用 OpenCV 自带的整图运算（在 WASM 里跑得快），少写逐像素的 JS 循环。

function odd(n) { n = Math.max(3, Math.round(n)); return n % 2 ? n : n + 1; }

/** 0/1 图沿一个方向（dx,dy）扩散：R 以内有值为 want 的像素就变成 want。want=1 是膨胀，want=0 是收缩 */
function spread(src, dst, W, H, R, dx, dy, want) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 1 - want;
    for (let t = -R; t <= R; t++) {
      const p = x + dx * t, q = y + dy * t;
      if (p >= 0 && p < W && q >= 0 && q < H && src[q * W + p] === want) { v = want; break; }
    }
    dst[y * W + x] = v;
  }
}

/**
 * 认出底色图里哪些是纸、哪些是大块色块或图片。d 是最大值滤波、中值之后的小图（RGB，文字笔画已经抹掉）。
 * 返回 { hole: Uint8Array（1 = 色块）, n: 色块像素数, solid: 整页都不像纸（深色卡片） }
 *   ① 纸色：按色调分箱，取“又多又亮又不鲜艳”的那一类，亮度取该类的 85% 分位；
 *   ② 种子：色调接近纸色、亮度不低于纸的 0.55；
 *   ③ 从种子往外长：色调还接近、相邻像素亮度变化很缓（阴影是渐变的，印刷色块的边是陡的），深阴影里的纸也能收进来；
 *   ④ 剩下的是色块。贴着画面边、整块都在边缘窄带里的是背景残留，不算色块。
 */
function findBlocks(d, W, H, raw = d) {
  const N = W * H;
  const L = new Float32Array(N), U = new Float32Array(N), V = new Float32Array(N); // 平均亮度、r/平均、b/平均
  const bins = new Map();
  for (let i = 0, j = 0; i < N; i++, j += 3) {
    const r = d[j], g = d[j + 1], b = d[j + 2], m = Math.max(1, (r + g + b) / 3);
    L[i] = m; U[i] = r / m; V[i] = b / m;
    const key = Math.round(U[i] * 12) * 64 + Math.round(V[i] * 12);
    const c = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, r, g, b);
    const o = bins.get(key) || { n: 0, w: 0, u: 0, v: 0, c: 0 };
    o.n++; o.w += (m / 255) * (m / 255) * Math.max(0.15, 1 - c); o.u += U[i]; o.v += V[i]; o.c += c;
    bins.set(key, o);
  }
  let best = null;
  for (const o of bins.values()) if (!best || o.w > best.w) best = o;
  const u0 = best.u / best.n, v0 = best.v / best.n;
  const dist = (i) => Math.sqrt((U[i] - u0) ** 2 + (V[i] - v0) ** 2 + (U[i] + V[i] - u0 - v0) ** 2);
  const near = [];
  for (let i = 0; i < N; i += 3) if (dist(i) < 0.16) near.push(L[i]);
  near.sort((a, b) => a - b);
  const Lp = near[Math.floor(near.length * 0.85)] || 255;
  // 最像纸的那一类又深又艳：整页是深色卡片、海报，没有可以参照的纸
  if (Lp < 130 && best.c / best.n > 0.4) return { hole: new Uint8Array(N).fill(1), n: N, solid: true };

  // 锐利的边：印刷色块的边一两个像素就跳完，阴影的边再硬也有一段过渡。
  // 要在中值滤波之前的图（raw）上量：最大值滤波只是把边平移，不改变过渡的宽窄；中值会把边抹糊
  const steep = new Uint8Array(N);
  {
    // 窗口只取 5×5：窗口大了会把旁边第三种颜色（比如白边）的落差算进来，交界处就认不出锐边，从那里漏进色块
    const R = 2, A = new Float32Array(N), lo = new Float32Array(N), hi = new Float32Array(N), sharp = new Uint8Array(N);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < N; i++) A[i] = raw[i * 3 + c];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let a = 255, b = 0;
        for (let t = Math.max(0, x - R); t <= Math.min(W - 1, x + R); t++) { const v = A[y * W + t]; if (v < a) a = v; if (v > b) b = v; }
        lo[y * W + x] = a; hi[y * W + x] = b;
      }
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x, g = Math.max(Math.abs(A[i + 1] - A[i - 1]), Math.abs(A[i + W] - A[i - W]));
        if (g < 12) continue;
        let a = 255, b = 0;
        for (let t = Math.max(0, y - R); t <= Math.min(H - 1, y + R); t++) { const k = t * W + x; if (lo[k] < a) a = lo[k]; if (hi[k] > b) b = hi[k]; }
        if (b - a > b * 0.12 && g > (b - a) * 0.65) sharp[i] = 1;
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!sharp[y * W + x]) continue;
      for (let v = Math.max(0, y - 3); v <= Math.min(H - 1, y + 3); v++) for (let u = Math.max(0, x - 3); u <= Math.min(W - 1, x + 3); u++) steep[v * W + u] = 1;
    }
  }

  // 阴影里的色调会偏，越暗偏得越多（实测亮度剩 0.5 时偏 0.20，剩 0.42 时偏 0.27）；
  // 色块在同样亮度下偏得多得多（红 0.45、橙 0.39，皮肤亮度 0.87 时就有 0.15），所以容许的偏差跟着亮度走
  const tol = (i) => 0.11 + 0.33 * Math.max(0, 1 - L[i] / Lp);
  // 再加两条：阴影的偏色沿“暖—冷”方向（红多蓝少，或反过来），不会偏绿、偏品红；
  // 没经过中值的图（raw）上色调也要对得上：两块颜色交界处，中值会逐通道混出假的灰色
  const fits = (i) => {
    if (dist(i) >= tol(i) || Math.abs(U[i] + V[i] - u0 - v0) > 0.08 + 0.07 * Math.max(0, 1 - L[i] / Lp)) return false;
    const j = i * 3, m = Math.max(1, (raw[j] + raw[j + 1] + raw[j + 2]) / 3), du = raw[j] / m - u0, dv = raw[j + 2] / m - v0;
    return Math.sqrt(du * du + dv * dv + (du + dv) ** 2) < 0.14 + 0.36 * Math.max(0, 1 - m / Lp);
  };
  // 生长只走“宽路”：能走的地方先收缩 3 个像素，从里面长，长完再放回来。
  // 阴影的交界很宽，走得通；色块交界处的缺口只有几个像素，走不过去
  const paper = new Uint8Array(N), road = new Uint8Array(N), core = new Uint8Array(N), tmp = new Uint8Array(N);
  const stack = [];
  for (let i = 0; i < N; i++) {
    if (L[i] <= Lp * 0.2 || !fits(i)) continue;
    if (L[i] > Lp * 0.55 && dist(i) < 0.16) paper[i] = 1;
    if (!steep[i]) road[i] = 1;
  }
  spread(road, tmp, W, H, 3, 1, 0, 0); spread(tmp, core, W, H, 3, 0, 1, 0);
  const grown = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (core[i] && paper[i]) { grown[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop(), x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j < 0 || j >= N || !core[j] || grown[j]) continue;
      if (L[j] > L[i] * 0.8) { grown[j] = 1; stack.push(j); }
    }
  }
  spread(grown, tmp, W, H, 5, 1, 0, 1); spread(tmp, core, W, H, 5, 0, 1, 1);
  for (let i = 0; i < N; i++) if (core[i] && road[i]) paper[i] = 1;
  // 色块连通域：太小的不算；贴边且整块在窄带里的是背景残留
  const hole = new Uint8Array(N), seen = new Uint8Array(N);
  const band = Math.round(Math.min(W, H) * 0.05), minA = Math.max(30, N * 0.0004);
  const thin = new Uint8Array(N); // 存疑的像素，交给调用方逐个核对
  let n = 0;
  for (let s = 0; s < N; s++) {
    if (paper[s] || seen[s]) continue;
    const comp = [s]; seen[s] = 1;
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (let p = 0; p < comp.length; p++) {
      const i = comp[p], x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < N && !paper[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
    }
    const sliver = (x0 === 0 && x1 <= band) || (x1 === W - 1 && x0 >= W - 1 - band) || (y0 === 0 && y1 <= band) || (y1 === H - 1 && y0 >= H - 1 - band);
    if (sliver) continue;
    if (comp.length < minA) { for (const i of comp) thin[i] = 1; continue; }
    // 又小又淡又亮：是印章、荧光笔把底色带偏了一点，不是色块
    if (comp.length < N * 0.03) {
      const ex = comp.map((i) => dist(i) - tol(i)).sort((p, q) => p - q), lv = comp.map((i) => L[i]).sort((p, q) => p - q);
      if (ex[ex.length >> 1] < 0.05 && lv[lv.length >> 1] > Lp * 0.75) continue;
    }
    for (const i of comp) hole[i] = 1;
    n += comp.length;
  }
  // 夹在色块之间的窄条“纸”、紧贴色块的一圈：常是两块颜色交界处抹出来的灰带，拿它当光照参照会留下光斑
  {
    const a = new Uint8Array(N), b = new Uint8Array(N);
    // 色块和上面那些小块外扩 6 个像素：紧挨着的一圈被滤波抹过，颜色不可全信，一起核对
    const all = hole.map((v, i) => v | thin[i]);
    spread(all, a, W, H, 6, 1, 0, 1); spread(a, b, W, H, 6, 0, 1, 1);
    for (let i = 0; i < N; i++) if (!hole[i] && b[i]) thin[i] = 1;
    // 再收回来，夹在色块之间的窄缝收不回来
    spread(b, a, W, H, 6, 1, 0, 0); spread(a, b, W, H, 6, 0, 1, 0);
    for (let i = 0; i < N; i++) if (!hole[i] && b[i]) thin[i] = 1;
  }
  // 被色块围住、或只靠窄条和外面相连的小块“纸”（不到画面 8%）：可能真是纸，也可能是图片里颜色恰好接近纸的地方，交给调用方核对
  const islands = [];
  if (n) {
    let biggest = 0;
    seen.fill(0);
    const comps = [];
    for (let s = 0; s < N; s++) {
      if (hole[s] || thin[s] || seen[s]) continue;
      const comp = [s]; seen[s] = 1;
      for (let p = 0; p < comp.length; p++) {
        const i = comp[p], x = i % W;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && !hole[j] && !thin[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
      comps.push(comp);
      biggest = Math.max(biggest, comp.length);
    }
    for (const c of comps) if (c.length < N * 0.08 && c.length < biggest) islands.push(c);
  }
  return { hole, n, solid: false, islands, thin };
}

/** 色块下面的光照：从周围的纸插值（在约 100 像素的小图上做扩散）。直接改 d */
function fillHoles(d, hole, W, H) {
  const s = Math.max(1, Math.ceil(Math.max(W, H) / 100));
  const w = Math.ceil(W / s), h = Math.ceil(H / s), n = w * h;
  const sum = new Float32Array(n * 3), cnt = new Float32Array(n);
  let m0 = 0, m1 = 0, m2 = 0, mc = 0;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    if (hole[i]) continue;
    const k = ((y / s) | 0) * w + ((x / s) | 0);
    cnt[k]++;
    sum[k * 3] += d[i * 3]; sum[k * 3 + 1] += d[i * 3 + 1]; sum[k * 3 + 2] += d[i * 3 + 2];
    m0 += d[i * 3]; m1 += d[i * 3 + 1]; m2 += d[i * 3 + 2]; mc++;
  }
  if (!mc) return;
  const mean = [m0 / mc, m1 / mc, m2 / mc];
  const val = new Float32Array(n * 3), fixed = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    fixed[k] = cnt[k] > 0 ? 1 : 0;
    for (let c = 0; c < 3; c++) val[k * 3 + c] = fixed[k] ? sum[k * 3 + c] / cnt[k] : mean[c];
  }
  for (let it = 0; it < 400; it++) {
    for (let k = 0; k < n; k++) {
      if (fixed[k]) continue;
      const x = k % w, y = (k / w) | 0;
      const l = x > 0 ? k - 1 : k, r = x < w - 1 ? k + 1 : k, u = y > 0 ? k - w : k, b = y < h - 1 ? k + w : k;
      for (let c = 0; c < 3; c++) val[k * 3 + c] = (val[l * 3 + c] + val[r * 3 + c] + val[u * 3 + c] + val[b * 3 + c]) / 4;
    }
  }
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    if (!hole[i]) continue;
    const fx = Math.max(0, Math.min(w - 1, (x + 0.5) / s - 0.5)), fy = Math.max(0, Math.min(h - 1, (y + 0.5) / s - 0.5));
    const xa = Math.floor(fx), ya = Math.floor(fy), xb = Math.min(w - 1, xa + 1), yb = Math.min(h - 1, ya + 1), tx = fx - xa, ty = fy - ya;
    for (let c = 0; c < 3; c++) {
      d[i * 3 + c] = (val[(ya * w + xa) * 3 + c] * (1 - tx) + val[(ya * w + xb) * 3 + c] * tx) * (1 - ty)
        + (val[(yb * w + xa) * 3 + c] * (1 - tx) + val[(yb * w + xb) * 3 + c] * tx) * ty;
    }
  }
}

/**
 * 估计纸张底色（光照和阴影）：缩小后用“最大值滤波”抹掉比滤波核细的文字笔画，再中值、高斯平滑，放大回原尺寸。
 * 比滤波核宽的色块、图片会被留在底色里，直接除就成了白色，所以先认出来，用周围纸面的光照替换。
 * 返回 { bg: RGB Mat, block: 8U Mat（色块及其边缘为 255，软边）或 null（没有色块） }，调用方 delete。
 */
function estimateBackground(cv, rgb, keepBlocks = true, smallSide = 600) {
  const sc = Math.min(1, smallSide / Math.max(rgb.cols, rgb.rows));
  const small = new cv.Mat(), bg = new cv.Mat();
  const ks = odd(smallSide / 45);
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(ks, ks));
  let block = null;
  try {
    cv.resize(rgb, small, new cv.Size(Math.round(rgb.cols * sc), Math.round(rgb.rows * sc)), 0, 0, cv.INTER_AREA);
    cv.dilate(small, small, k);
    const raw = keepBlocks ? Uint8Array.from(small.data) : null;
    cv.medianBlur(small, small, odd(smallSide / 30));
    const W = small.cols, H = small.rows, d = small.data;
    const f = keepBlocks ? findBlocks(d, W, H, raw) : { n: 0 };
    if (keepBlocks && !f.solid && (f.n || f.thin.includes(1))) {
      // 先当它们不是纸，用其余纸面推算这里的光照；亮度和色调都对得上才算纸
      const t = Uint8Array.from(d), h2 = Uint8Array.from(f.hole);
      for (const c of f.islands) for (const i of c) h2[i] = 1;
      for (let i = 0; i < h2.length; i++) if (f.thin[i]) h2[i] = 1;
      fillHoles(t, h2, W, H);
      const isl = new Uint8Array(h2.length);
      for (const c of f.islands) for (const i of c) isl[i] = 1;
      for (let i = 0, j = 0; i < h2.length; i++, j += 3) {
        if (!f.thin[i] || isl[i] || f.hole[i]) continue;
        const r = d[j] / Math.max(1, t[j]), g = d[j + 1] / Math.max(1, t[j + 1]), b = d[j + 2] / Math.max(1, t[j + 2]);
        // 亮度、色调都和周围纸面对得上的才是纸
        if ((r + g + b) / 3 < 0.85 || Math.max(r, g, b) - Math.min(r, g, b) > 0.12) { f.hole[i] = 1; f.n++; }
      }
      for (const c of f.islands) {
        const a = [0, 0, 0], b = [0, 0, 0];
        for (const i of c) for (let k = 0; k < 3; k++) { a[k] += d[i * 3 + k]; b[k] += t[i * 3 + k]; }
        const q = a.map((v, k) => v / Math.max(1, b[k])), m = (q[0] + q[1] + q[2]) / 3;
        const ok = m > 0.85 && m < 1.25 && Math.max(...q) - Math.min(...q) < 0.12;
        if (!ok) { for (const i of c) f.hole[i] = 1; f.n += c.length; }
      }
    }
    if (f.n) {
      const m = new cv.Mat(H, W, cv.CV_8UC1);
      block = new cv.Mat();
      const k2 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(ks + 8, ks + 8));
      try {
        // 太小的块（不到画面 0.25%，比如粗框线的拐角）只修正光照，不免除后面的曲线：
        // 它和旁边没被认出来的同一条线要一样深，否则会留下一块浅斑
        const seen = new Uint8Array(W * H), md = m.data;
        md.fill(0);
        for (let s = 0; s < seen.length; s++) {
          if (!f.hole[s] || seen[s]) continue;
          const comp = [s]; seen[s] = 1;
          for (let p = 0; p < comp.length; p++) {
            const i = comp[p], x = i % W;
            for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < seen.length && f.hole[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
          }
          if (comp.length >= seen.length * 0.0025) for (const i of comp) md[i] = 255;
        }
        // 最大值滤波让色块缩小了半个核，往外扩回来，再多扩一点盖住边缘的抗锯齿
        cv.dilate(m, m, k2);
        cv.GaussianBlur(m, m, new cv.Size(5, 5), 1.2);
        cv.resize(m, block, new cv.Size(rgb.cols, rgb.rows), 0, 0, cv.INTER_LINEAR);
      } finally { m.delete(); k2.delete(); }
      if (f.solid) {
        // 没有纸可参照：不做光照校正，只按最亮处定白点（不漂色，三个通道用同一个值）
        const v = [];
        for (let i = 0; i < d.length; i += 21) v.push(Math.max(d[i], d[i + 1] || 0, d[i + 2] || 0));
        v.sort((a, b) => a - b);
        const w = Math.max(120, v[Math.floor(v.length * 0.98)]);
        for (let i = 0; i < d.length; i++) d[i] = w;
      } else fillHoles(d, f.hole, W, H);
    }
    cv.GaussianBlur(small, small, new cv.Size(0, 0), smallSide / 150);
    cv.resize(small, bg, new cv.Size(rgb.cols, rgb.rows), 0, 0, cv.INTER_LINEAR);
    return { bg, block };
  } finally {
    small.delete(); k.delete();
  }
}

/**
 * 只做“除以底色”：抵消光照、阴影和纸张底色，不动对比度曲线，淡的细笔画都还在。
 * 给文字修复模型当输入用（模型之后再做完整增强）。返回新的 RGB Mat，调用方 delete。
 */
export function flattenBackground(cv, rgb) {
  const { bg, block } = estimateBackground(cv, rgb);
  const out = new cv.Mat();
  try {
    cv.divide(rgb, bg, out, 255, -1);
    return out;
  } finally {
    bg.delete();
    if (block) block.delete();
  }
}

/** 同一条曲线作用到三个通道：低于 black 变 0，高于 white 变 255，中间按 gamma 压暗 */
function toneLUT(cv, black, white, gamma) {
  const lut = new cv.Mat(1, 256, cv.CV_8UC1);
  for (let i = 0; i < 256; i++) {
    const t = Math.min(1, Math.max(0, (i - black) / (white - black)));
    lut.data[i] = Math.round(255 * Math.pow(t, gamma));
  }
  return lut;
}

/** 灰度直方图的分位数 */
function percentile(cv, gray, p) {
  const d = gray.data;
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(d.length / 400000));
  let n = 0;
  for (let i = 0; i < d.length; i += step) { hist[d[i]]++; n++; }
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * p) return v; }
  return 255;
}

/** 反锐化：out = img + amount * (img - blur(img)) */
function unsharp(cv, img, sigma, amount) {
  const blur = new cv.Mat();
  try {
    // 核尺寸封顶 5×5：大核在 WASM 里很慢（700 万像素三通道约 0.2 秒），对文字锐化的观感差别不大
    cv.GaussianBlur(img, blur, new cv.Size(5, 5), Math.min(sigma, 1.2));
    cv.addWeighted(img, 1 + amount, blur, -amount, 0, img);
  } finally { blur.delete(); }
}

/**
 * 颜色收尾（全在 RGB 里做，避免整图转 Lab，那在 WASM 里很慢）：
 *   彩色像素（最大、最小通道差大于阈值，如印章、金色标题）用曲线之前的颜色并适当提亮，曲线只负责把黑字压黑；
 *   接近白、又不是彩色的像素清成纯白，去掉阴影、反光留下的淡青淡黄斑。
 * before：曲线之前（只做了白点拉伸）的图。
 */
function fixColor(cv, rgb, before) {
  const ch = new cv.MatVector();
  const mx = new cv.Mat(), mn = new cv.Mat(), colored = new cv.Mat(), gray = new cv.Mat(), white = new cv.Mat();
  try {
    cv.split(before, ch);
    const r = ch.get(0), g = ch.get(1), b = ch.get(2);
    cv.max(r, g, mx); cv.max(mx, b, mx);
    cv.min(r, g, mn); cv.min(mn, b, mn);
    r.delete(); g.delete(); b.delete();
    cv.subtract(mx, mn, mx);
    cv.threshold(mx, colored, 30, 255, cv.THRESH_BINARY);
    // 手机拍的印章普遍偏暗，提亮一些更接近原件的朱红
    before.convertTo(before, -1, 1.3, 20);
    before.copyTo(rgb, colored);
    // 很亮、又不是彩色的地方当作纸
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    cv.threshold(gray, white, 226, 255, cv.THRESH_BINARY);
    cv.bitwise_not(colored, colored);
    cv.bitwise_and(white, colored, white);
    rgb.setTo(new cv.Scalar(255, 255, 255), white);
  } finally {
    ch.delete(); mx.delete(); mn.delete(); colored.delete(); gray.delete(); white.delete();
  }
}

/**
 * 文件增强（默认滤镜）：去掉光照和阴影，纸变纯白，文字加黑加锐，印章等彩色保留。
 * opts.minSide：长边小于它时先放大（低分辨率照片放大后锐化，观感更清楚），默认 2000
 */
export function enhanceDocument(cv, rgbIn, opts = {}) {
  const minSide = opts.minSide ?? 2000;
  let rgb = rgbIn;
  const up = new cv.Mat();
  if (Math.max(rgbIn.cols, rgbIn.rows) < minSide) {
    const s = minSide / Math.max(rgbIn.cols, rgbIn.rows);
    // 低分辨率照片：先轻微平滑压住 JPEG 块噪声，再三次插值放大，放大后的锐化才不会把噪声一起放大
    const sm0 = new cv.Mat();
    cv.GaussianBlur(rgbIn, sm0, new cv.Size(3, 3), 0.6);
    cv.resize(sm0, up, new cv.Size(Math.round(rgbIn.cols * s), Math.round(rgbIn.rows * s)), 0, 0, cv.INTER_CUBIC);
    sm0.delete();
    rgb = up;
  }
  const { bg, block } = estimateBackground(cv, rgb, opts.keepBlocks !== false);
  const out = new cv.Mat();
  const gray = new cv.Mat();
  let lut = null;
  try {
    // 1. 除以底色：纸面接近 255，光照和阴影被抵消，墨迹和印章的颜色比例保留
    cv.divide(rgb, bg, out, 255, -1);
    // 2. 锐化（放在曲线之前，纸面的锐化噪点随后被“噪声底”抹掉）
    unsharp(cv, out, Math.max(1, Math.max(out.cols, out.rows) / 1600), opts.sharpen ?? 0.7);
    // 3. 量纸面的噪声：灰度的“暗度”（255 − 亮度）在纸面上的中位数和离散程度
    cv.cvtColor(out, gray, cv.COLOR_RGB2GRAY);
    const hist = new Float64Array(256);
    const gd = gray.data;
    const step = Math.max(1, Math.floor(gd.length / 400000));
    let n = 0;
    // 色块、图片不参与纸面噪声的统计
    const kd = block ? block.data : null;
    for (let i = 0; i < gd.length; i += step) { if (kd && kd[i]) continue; hist[255 - gd[i]]++; n++; }
    if (!n) { hist[0] = n = 1; }
    const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * p) return v; } return 255; };
    const med = pct(0.5), q75 = pct(0.75), q995 = pct(0.995);
    // 噪声底：纸面暗度中位数 + 约 3 倍离散。比它浅的都当纸，变纯白；比它深的都是内容，一点不丢
    const noise = Math.max(1, (q75 - med) * 1.5);
    const floor = Math.min(40, Math.max(opts.minFloor ?? 14, med + 3 * noise));
    // 最深的一小撮墨迹映射到纯黑
    const dmax = Math.max(floor + 60, Math.min(230, q995));
    // 4. 同一条曲线作用到三个通道：暗度 d → 255·((d−floor)/(dmax−floor))^γ，γ<1 把淡的笔画提深
    // 曲线随“附近最深的墨迹”变化：附近有深色笔画（这是深字的边缘）就用接近线性的曲线，保住抗锯齿、
    // 笔画不变粗；附近只有淡的内容（淡打印字）才用 γ<1 提深。做成 16 档 × 256 的二维查找表
    const gFaint = opts.gamma ?? 0.8, gStrong = opts.gammaStrong ?? 1.1;
    lut = new cv.Mat(1, 256, cv.CV_8UC1);
    const lut2 = new Uint8Array(16 * 256);
    for (let lv = 0; lv < 16; lv++) {
      // lv：附近最深处的暗度档位（0 = 很淡，15 = 很深）
      const near = lv / 15;
      const gm = gFaint + (gStrong - gFaint) * Math.min(1, Math.max(0, (near - 0.25) / 0.45));
      for (let v = 0; v < 256; v++) {
        const d = 255 - v;
        const t = Math.min(1, Math.max(0, (d - floor) / (dmax - floor)));
        lut2[lv * 256 + v] = Math.round(255 - 255 * Math.pow(t, gm));
      }
    }
    for (let v = 0; v < 256; v++) lut.data[v] = lut2[15 * 256 + v];
    // 附近最深处：灰度的局部最小值（5×5，在半分辨率上算再放大）
    const nearMin = new cv.Mat();
    {
      const hs = new cv.Mat(), k5 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      try {
        cv.resize(gray, hs, new cv.Size(Math.round(gray.cols / 2), Math.round(gray.rows / 2)), 0, 0, cv.INTER_AREA);
        cv.erode(hs, hs, k5);
        cv.resize(hs, nearMin, new cv.Size(gray.cols, gray.rows), 0, 0, cv.INTER_LINEAR);
      } finally { hs.delete(); k5.delete(); }
    }
    // 曲线只作用在亮度上，再把亮度的变化量同样加到三个通道：色相、饱和度不变，只改深浅。
    // （直接对三个通道分别过曲线，彩色笔画会被压得又深又艳）
    // 折痕、软阴影：边缘是虚的，附近没有清晰的笔画。算一张“清晰度”图（灰度与轻微模糊之差），
    // 向外扩散一段距离（保护实心的大字、色块），清晰度低的中性像素当成纸面
    const detail = new cv.Mat();
    if (opts.softShadow !== false) {
      // 在 1/4 分辨率上扩散（大核膨胀、大半径模糊在 WASM 里很慢：全分辨率要 2 秒以上）
      const bl = new cv.Mat(), sm = new cv.Mat();
      const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      const R = Math.max(3, Math.round(Math.max(out.cols, out.rows) * 0.003)) | 1;
      const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(R, R));
      try {
        cv.GaussianBlur(gray, bl, new cv.Size(5, 5), 1.5);
        cv.absdiff(gray, bl, detail);
        cv.dilate(detail, detail, k3);
        cv.resize(detail, sm, new cv.Size(Math.round(out.cols / 4), Math.round(out.rows / 4)), 0, 0, cv.INTER_AREA);
        cv.dilate(sm, sm, k);
        cv.GaussianBlur(sm, sm, new cv.Size(0, 0), R / 2);
        cv.resize(sm, detail, new cv.Size(out.cols, out.rows), 0, 0, cv.INTER_LINEAR);
      } finally { bl.delete(); sm.delete(); k3.delete(); k.delete(); }
    }
    const softT = opts.softT ?? 6;
    // 彩色像素（印章、彩色印刷）压深的幅度按饱和度打折：越艳的越接近原色，只提亮不压暗
    {
      const L = lut.data, od = out.data, g = gray.data, nm = nearMin.data;
      const dt = detail.rows ? detail.data : null;
      // 阴影里除以底色会把纸面纹理一起放大：底色越暗，噪声底抬得越高
      const bgG = new cv.Mat();
      cv.cvtColor(bg, bgG, cv.COLOR_RGB2GRAY);
      const bd = bgG.data;
      let bgRef = 0;
      { const h2 = new Uint32Array(256); let n2 = 0; for (let i = 0; i < bd.length; i += 97) { h2[bd[i]]++; n2++; } let acc = 0; for (let v = 255; v >= 0; v--) { acc += h2[v]; if (acc >= n2 * 0.1) { bgRef = v; break; } } }
      const cs = opts.colorKeep ?? 45; // 色度（max−min）达到这个值时基本不压暗
      const sat = opts.saturation ?? 1.35;
      for (let i = 0, j = 0; i < g.length; i++, j += 3) {
        const r = od[j], gg = od[j + 1], b = od[j + 2];
        // 色块、图片：光照校正之后就是它本来的样子，不套“压黑文字、清白纸面”的曲线
        // 权重里的软边，加上“本身就接近白”的像素仍按纸处理（色块旁边的白纸要清干净）
        let kb = 0;
        if (kd && kd[i]) {
          const dk = 255 - Math.min(r, gg, b);
          kb = (kd[i] / 255) * Math.min(1, Math.max(0, (dk - 18) / 22));
          if (kb >= 1) continue;
        }
        const f = bd[i] > 0 ? Math.min(3, Math.max(1, bgRef / bd[i])) : 3;
        const ga = f > 1.02 ? Math.min(255, g[i] + floor * (f - 1)) : g[i];
        const nd = 255 - nm[i];
        const lv = nd <= floor ? 0 : Math.min(15, (((nd - floor) / (dmax - floor)) * 15) | 0);
        const tg = lut2[lv * 256 + (ga | 0)];
        let d = tg - g[i];
        const c = Math.max(r, gg, b) - Math.min(r, gg, b);
        if (tg >= 250 && c < 60) { const w = 255 * (1 - kb); od[j] = w + r * kb; od[j + 1] = w + gg * kb; od[j + 2] = w + b * kb; continue; }
        if (dt && c < 25 && dt[i] < softT) {
          // 没有清晰细节的中性区域：按清晰度把它往纸面（白）拉
          const t = dt[i] / softT;
          d = (255 - g[i]) * (1 - t) + d * t;
        }
        if (d < 0) d *= c >= cs ? 0.25 : 1 - 0.75 * (c / cs);
        // 彩色像素再提一点饱和度（偏离自身灰度的部分放大 1.25 倍），印章更鲜明
        const k = c >= 20 ? sat : 1;
        const m = (r + gg + b) / 3;
        let nr = m + (r - m) * k + d, ng = m + (gg - m) * k + d, nb = m + (b - m) * k + d;
        if (kb) { nr += (r - nr) * kb; ng += (gg - ng) * kb; nb += (b - nb) * kb; }
        od[j] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
        od[j + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
        od[j + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
      }
      bgG.delete();
    }
    detail.delete(); nearMin.delete();
    // 纸面：亮度已到 255 的像素，去掉残留的淡色斑
    const paper = new cv.Mat();
    try {
      cv.cvtColor(out, gray, cv.COLOR_RGB2GRAY);
      cv.threshold(gray, paper, 250, 255, cv.THRESH_BINARY);
      out.setTo(new cv.Scalar(255, 255, 255), paper);
    } finally { paper.delete(); }
  } finally {
    bg.delete(); gray.delete(); up.delete();
    if (block) block.delete();
    if (lut) lut.delete();
  }
  return out;
}

/**
 * 证件增强：不做底色相除（会把人像漂白），只做白平衡、温和的局部对比和锐化。
 */
export function enhanceCard(cv, rgb) {
  const out = new cv.Mat();
  const lab = new cv.Mat();
  const ch = new cv.MatVector();
  const gray = new cv.Mat();
  let clahe = null;
  try {
    // 白平衡：取最亮的三成像素（卡面底色）当作中性灰白
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    const thr = percentile(cv, gray, 0.7);
    const d = rgb.data, g = gray.data;
    let r = 0, gg = 0, b = 0, n = 0;
    const step = Math.max(1, Math.floor(g.length / 300000));
    for (let i = 0; i < g.length; i += step) {
      if (g[i] >= thr) { r += d[i * 3]; gg += d[i * 3 + 1]; b += d[i * 3 + 2]; n++; }
    }
    r /= n; gg /= n; b /= n;
    const target = Math.min(245, Math.max(r, gg, b) * 1.05);
    const gains = [target / r, target / gg, target / b];
    const planes = new cv.MatVector();
    cv.split(rgb, planes);
    for (let c = 0; c < 3; c++) { const p = planes.get(c); p.convertTo(p, -1, gains[c], 0); planes.set(c, p); p.delete(); }
    cv.merge(planes, out);
    planes.delete();
    // 局部对比：只动亮度
    cv.cvtColor(out, lab, cv.COLOR_RGB2Lab);
    cv.split(lab, ch);
    clahe = new cv.CLAHE(1.6, new cv.Size(8, 8));
    const L = ch.get(0);
    clahe.apply(L, L);
    ch.set(0, L);
    L.delete();
    cv.merge(ch, lab);
    cv.cvtColor(lab, out, cv.COLOR_Lab2RGB);
    // 提亮：卡面底色（亮度 85% 分位）拉到接近纯白，中间调略提亮
    cv.cvtColor(out, gray, cv.COLOR_RGB2GRAY);
    const white = Math.max(160, percentile(cv, gray, 0.85));
    const black = Math.min(60, percentile(cv, gray, 0.01));
    const lut = toneLUT(cv, black, white + 6, 0.85);
    cv.LUT(out, lut, out);
    lut.delete();
    unsharp(cv, out, Math.max(1, Math.max(out.cols, out.rows) / 1400), 0.5);
  } finally {
    lab.delete(); ch.delete(); gray.delete();
    if (clahe) clahe.delete();
  }
  return out;
}

/**
 * 黑白：在“文件增强”去掉底色之后，背景已经是平的。用双阈值：
 *   很黑的像素一定是墨迹；中等灰度的像素，只有和墨迹连在一起时才算墨迹。
 * 这样淡的横线、底纹要么整条去掉，要么跟着文字保留，不会断成虚线；孤立的小噪点也一并去掉。
 * 返回单通道 Mat（0 黑 255 白）。
 */
export function toBlackWhite(cv, rgb, opts = {}) {
  // 黑白只有两种颜色：保留色块会让相邻色块糊成一片黑，所以不保留，只留轮廓
  const enh = opts.alreadyEnhanced ? rgb : enhanceDocument(cv, rgb, { ...opts, keepBlocks: false });
  const gray = new cv.Mat();
  const weak = new cv.Mat(), strong = new cv.Mat();
  const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  const bw = new cv.Mat();
  try {
    cv.cvtColor(enh, gray, cv.COLOR_RGB2GRAY);
    // 文件增强之后纸面已是 255，阈值直接按绝对值定：比纸略暗的算“可能是墨迹”，明显暗的算“一定是”
    const lo = opts.lo ?? 225;
    const hi = opts.hi ?? 175;
    cv.threshold(gray, weak, lo, 255, cv.THRESH_BINARY_INV);
    cv.threshold(gray, strong, hi, 255, cv.THRESH_BINARY_INV);
    const n = cv.connectedComponentsWithStats(weak, labels, stats, cents, 8, cv.CV_32S);
    const keep = new Uint8Array(n);
    const ld = labels.data32S, sd = strong.data;
    for (let i = 0; i < sd.length; i++) if (sd[i]) keep[ld[i]] = 1;
    // 太小的块（噪点）不要
    const minArea = Math.max(4, Math.round((gray.cols * gray.rows) / 2e6));
    for (let k = 1; k < n; k++) if (stats.intPtr(k, cv.CC_STAT_AREA)[0] < minArea) keep[k] = 0;
    keep[0] = 0;
    bw.create(gray.rows, gray.cols, cv.CV_8UC1);
    const bd = bw.data;
    for (let i = 0; i < bd.length; i++) bd[i] = keep[ld[i]] ? 0 : 255;
  } finally {
    gray.delete(); weak.delete(); strong.delete(); labels.delete(); stats.delete(); cents.delete();
    if (!opts.alreadyEnhanced) enh.delete();
  }
  return bw;
}
