// 自动转正：判断文字朝向，返回需要顺时针旋转的角度（0/90/180/270）。不做文字识别，只看排版规律：
//   ① 横排还是竖排：横排文字的行与行之间有整行空白，列方向很少有整列空白；
//   ② 正着还是倒着：横排文字左边对齐、右边参差（段落末行、表单“标签：内容”都在右边提前结束），
//      倒过来正好相反；另外文件内容通常偏上（标题在上、下方留白）。
// 输入：增强后的 RGB（或灰度）图。只读不改。

function textMap(cv, img, side) {
  const gray = new cv.Mat(), small = new cv.Mat(), bin = new cv.Mat();
  const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  try {
    if (img.channels() === 3) cv.cvtColor(img, gray, cv.COLOR_RGB2GRAY);
    else if (img.channels() === 4) cv.cvtColor(img, gray, cv.COLOR_RGBA2GRAY);
    else img.copyTo(gray);
    const sc = Math.min(1, side / Math.max(gray.cols, gray.rows));
    // 只看页面中间 84%：证书的花边、页边残留都在四周
    const mx = Math.round(gray.cols * 0.08), my = Math.round(gray.rows * 0.08);
    const inner = gray.roi(new cv.Rect(mx, my, gray.cols - 2 * mx, gray.rows - 2 * my));
    cv.resize(inner, small, new cv.Size(Math.round(inner.cols * sc), Math.round(inner.rows * sc)), 0, 0, cv.INTER_AREA);
    inner.delete();
    cv.threshold(small, bin, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU);
    const W = bin.cols, H = bin.rows;
    const n = cv.connectedComponentsWithStats(bin, labels, stats, cents, 8, cv.CV_32S);
    // 只留文字大小的连通块：去掉印章、照片、边框、花纹和噪点
    const maxDim = Math.max(W, H) * 0.06;
    const keep = new Uint8Array(n);
    const boxes = [];
    for (let k = 1; k < n; k++) {
      const x = stats.intPtr(k, cv.CC_STAT_LEFT)[0], y = stats.intPtr(k, cv.CC_STAT_TOP)[0];
      const w = stats.intPtr(k, cv.CC_STAT_WIDTH)[0], h = stats.intPtr(k, cv.CC_STAT_HEIGHT)[0];
      const a = stats.intPtr(k, cv.CC_STAT_AREA)[0];
      if (w < maxDim && h < maxDim && a >= 3 && !(w <= 2 && h <= 2)) { keep[k] = 1; boxes.push({ x, y, w, h }); }
    }
    const map = new Uint8Array(W * H);
    const ld = labels.data32S;
    for (let i = 0; i < map.length; i++) map[i] = keep[ld[i]];
    return { map, W, H, boxes };
  } finally {
    gray.delete(); small.delete(); bin.delete(); labels.delete(); stats.delete(); cents.delete();
  }
}

/** 横排的证据：整行空白的比例 减去 整列空白的比例（都只在文字所在范围内算） */
function blankFractions(t) {
  const { map, W, H } = t;
  const rows = new Uint32Array(H), cols = new Uint32Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map[y * W + x]) { rows[y]++; cols[x]++; }
  const span = (a) => { let s = 0, e = a.length - 1; while (s < a.length && !a[s]) s++; while (e > s && !a[e]) e--; return [s, e]; };
  const [r0, r1] = span(rows), [c0, c1] = span(cols);
  let br = 0, bc = 0;
  for (let y = r0; y <= r1; y++) if (rows[y] === 0) br++;
  for (let x = c0; x <= c1; x++) if (cols[x] === 0) bc++;
  return { rowBlank: br / Math.max(1, r1 - r0 + 1), colBlank: bc / Math.max(1, c1 - c0 + 1), rows, r0, r1 };
}

/**
 * 横排文字的“正着”得分（>0 正着，<0 倒着）。
 * 先按行投影切出文字行，再比较左右两侧的参差程度；加上内容偏上的程度。
 */
function uprightScore(t, rows) {
  const { map, W, H } = t;
  // 切行：连续有字的行合成一行（中间 1~2 行空白也算同一行）
  const lines = [];
  let s = -1, gap = 0;
  for (let y = 0; y <= H; y++) {
    const on = y < H && rows[y] > 0;
    if (on) { if (s < 0) s = y; gap = 0; }
    else if (s >= 0) { gap++; if (gap > 2 || y === H) { lines.push([s, y - gap]); s = -1; gap = 0; } }
  }
  const hs = lines.map(([a, b]) => b - a + 1).sort((a, b) => a - b);
  if (hs.length < 3) return { score: 0, lines: hs.length };
  const medH = hs[hs.length >> 1];
  const good = lines.filter(([a, b]) => { const h = b - a + 1; return h >= medH * 0.5 && h <= medH * 2.5; });
  if (good.length < 3) return { score: 0, lines: good.length };
  const Ls = [], Rs = [];
  let massY = 0, mass = 0;
  for (const [a, b] of good) {
    let l = W, r = -1;
    for (let y = a; y <= b; y++) for (let x = 0; x < W; x++) if (map[y * W + x]) { if (x < l) l = x; if (x > r) r = x; }
    // 行内找“左端”和“右端”时忽略离主体太远的零星笔画（行首行尾的噪点）
    Ls.push(l); Rs.push(r);
    const cy = (a + b) / 2, len = r - l;
    massY += cy * len; mass += len;
  }
  const sorted = (a) => a.slice().sort((p, q) => p - q);
  const mL = sorted(Ls)[Math.floor(Ls.length * 0.1)];
  const mR = sorted(Rs)[Math.floor(Rs.length * 0.9)];
  const width = Math.max(1, mR - mL);
  // 参差：行端离对齐线的平均距离（只计超过 1.5 个字宽的，避免对齐误差干扰）
  const tol = medH * 2.6; // 标准首行缩进是 2 个字，不算参差
  let rl = 0, rr = 0;
  for (let i = 0; i < Ls.length; i++) {
    const dl = Ls[i] - mL, dr = mR - Rs[i];
    if (dl > tol) rl += dl;
    if (dr > tol) rr += dr;
  }
  const ragged = (rr - rl) / (width * Ls.length);

  const top = 0.5 - massY / mass / H; // 内容偏上为正
  // 标题：比正文高、水平居中、不太长的行，位置偏上说明是正的（印章文字偏右，不会被当成标题）
  let title = 0;
  const midX = (mL + mR) / 2;
  lines.forEach(([a, b]) => {
    const h = b - a + 1;
    if (h < medH * 1.35 || h > medH * 4) return;
    let l = W, r = -1;
    for (let y = a; y <= b; y++) for (let x = 0; x < W; x++) if (map[y * W + x]) { if (x < l) l = x; if (x > r) r = x; }
    if (r < l || r - l > width * 0.75 || Math.abs((l + r) / 2 - midX) > width * 0.12) return;
    title += (0.5 - (a + b) / 2 / H) * (h / medH);
  });
  title = Math.max(-1, Math.min(1, title));
  return { score: ragged * 4 + top * 0.6 + title * 0.8, ragged, top, title, lines: good.length };
}

/**
 * 返回 { angle, confidence }：angle 为需要顺时针旋转的角度，confidence 0~1。
 * 没把握时（文字太少、两个方向分不开）angle 为 0。
 * opts.allowFlip：文字已经是横排时，是否允许判成倒置（转 180°）。默认 false：
 *   横竖判断很可靠，正反判断在样张上只有约九成，而手机正着拍、文件正着放是绝大多数情况，
 *   误翻一张正着的图比漏翻一张倒着的图更糟。需要转 90° 时方向必须选一个，这时才用正反线索。
 */
export function detectOrientation(cv, img, opts = {}) {
  const side = opts.side || 1000;
  const t = textMap(cv, img, side);
  if (t.boxes.length < 30) return { angle: 0, confidence: 0 };
  const bf = blankFractions(t);
  // 转 90° 后的同一张图：把 map 转置成“列变行”
  const tt = { W: t.H, H: t.W, map: new Uint8Array(t.map.length), boxes: t.boxes };
  for (let y = 0; y < t.H; y++) for (let x = 0; x < t.W; x++) tt.map[x * t.H + (t.H - 1 - y)] = t.map[y * t.W + x]; // 顺时针转 90°
  const bf90 = blankFractions(tt);
  const horiz = bf.rowBlank - bf.colBlank; // >0 说明现在就是横排
  let base, axisConf, ref;
  // 只有明确是竖排才转 90°（样张里横排最低 +0.12，竖排 -0.40），拿不准时保持原样
  if (horiz >= -0.08) { base = 0; axisConf = Math.abs(horiz); ref = { t, rows: bf.rows }; }
  else { base = 90; axisConf = -horiz; ref = { t: tt, rows: bf90.rows }; }
  const up = uprightScore(ref.t, ref.rows);
  const flip = up.score < 0 && (base === 90 || opts.allowFlip);
  const angle = (base + (flip ? 180 : 0)) % 360;
  const confidence = Math.max(0, Math.min(1, axisConf * 4)) * Math.max(0, Math.min(1, Math.abs(up.score) * 8));
  return { angle, confidence, detail: { horiz, up } };
}
