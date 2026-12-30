// 视图层（renderjs）用的图像处理引擎：加载 OpenCV 和模型、读图、找四角、拉正展平、滤镜、证件拼版、编码。
// 只能在有 DOM 的环境里用（App 的 WebView、浏览器）。逻辑层不要引入这个文件。
import { availableModels } from './available.js';
import { findDocument } from './quad.js';
import { refineCardEdges, cardNeedsReview } from './cardEdges.js';
import { recoverCard } from './cardCandidates.js';
import { detectOrientation } from './orient.js';
import { warpToRect } from './pipeline.js';
import { refineAndRemap, anchorMapper, planeMapper } from './dewarp.js';
import { chooseGeometry, paperPlane } from './geometry.js';
import { refineMargins } from './margins.js';
import { uvdocPrepare, uvdocMapperFromGrid } from './uvdoc.js';
import { initUVDoc, runUVDoc } from './uvdoc_ort.js';
import { docsegPrepare } from './docseg.js';
import { initDocSeg, runDocSeg } from './docseg_ort.js';
import { textsrPrepare, textsrCompose } from './textsr.js';
import { initTextSR, runTextSR } from './textsr_ort.js';
import { loadBytes } from './ml_ort.js';
import { enhanceDocument } from './enhance.js';
import { applyFilter, adjustMat, rotateMat } from './filters.js';
import { matchPaper, sizeForRatio, mm2px, PAPERS, aspectFromQuad } from './paper.js';

export const ML_BASE = 'static/ml/';
const TEXTSR_MAX = 2000; // 拉正后长边不到这个数才用文字修复：大图本来就清楚，跑模型也慢
const TEXTSR_MAX_PIXELS = 1.5e6;
export const MAX_SIDE = 4096; // 读图时长边封顶：5000 万像素的照片全读进来，WASM 内存会爆

let cvPromise = null;
export let cv = null;
/** 已加载的 OpenCV 模块（全局 window.cv 是 Promise，不能直接用） */
export const getCV = () => cv;

/** 加载 OpenCV.js（每个页面的 WebView 各加载一次） */
export function loadCV(src = 'static/opencv.js') {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise((resolve, reject) => {
    if (window.cv && window.cv.Mat) { cv = window.cv; resolve(cv); return; }
    const s = document.createElement('script');
    s.src = src;
    s.onerror = () => reject(new Error('图像处理库加载失败'));
    s.onload = async () => {
      try { cv = await window.cv; resolve(cv); } catch (e) { reject(e); }
    };
    document.head.appendChild(s);
  });
  return cvPromise;
}

// —— 模型：第一次用时加载，失败一次就记下来，以后走传统路线 ——
const models = { docseg: null, uvdoc: null, textsr: null };
const inits = { docseg: initDocSeg, uvdoc: initUVDoc, textsr: initTextSR };
export async function modelReady(name) {
  if (!availableModels.includes(name)) return false;
  if (models[name] === null) {
    models[name] = (async () => {
      dbg('模型加载开始', name);
      try { await inits[name](ML_BASE); dbg('模型加载完成', name); return true; } catch (e) { dbg('模型加载失败', name, errText(e)); return false; }
    })();
  }
  return models[name];
}

/** 调试日志：记在 window.__skLog 里（最近 200 条），用 tools/cdp.mjs 读出来 */
export function dbg(...a) {
  try {
    const w = window;
    w.__skLog = w.__skLog || [];
    w.__skLog.push(Math.round(performance.now()) + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    if (w.__skLog.length > 200) w.__skLog.shift();
  } catch (e) { /* 忽略 */ }
}

export const errText = (e) => (e && (e.message || e.name)) || String(e);

/** 用 plus.io 把本地文件读成 data URL（XHR 读不了时的后备） */
function plusDataURL(url) {
  return new Promise((resolve, reject) => {
    if (typeof plus === 'undefined') return reject(new Error('读不到文件：' + url));
    plus.io.resolveLocalFileSystemURL(url, (entry) => {
      entry.file((file) => {
        const r = new plus.io.FileReader();
        r.onloadend = (e) => resolve(e.target.result);
        r.onerror = () => reject(new Error('读文件失败'));
        r.readAsDataURL(file);
      }, reject);
    }, reject);
  });
}

/**
 * 把图片地址变成可以读像素的地址。App 里的 file:// 图片直接画到画布上会被当成跨域，读不出像素，
 * 所以先用 XHR 读成字节，包成 Blob 地址。返回 { src, revoke }。
 */
async function safeSrc(url) {
  if (/^(blob:|data:)/.test(url)) return { src: url, revoke: () => {} };
  try {
    const buf = await loadBytes(url);
    const u = URL.createObjectURL(new Blob([buf]));
    return { src: u, revoke: () => URL.revokeObjectURL(u) };
  } catch (e) {
    return { src: await plusDataURL(url), revoke: () => {} };
  }
}

export function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

/** 读图片为 RGBA Mat，长边不超过 maxSide。返回 { mat, w, h }（w、h 为 Mat 尺寸） */
export async function readMat(url, maxSide = MAX_SIDE) {
  dbg('读图', url.slice(-40));
  const { src, revoke } = await safeSrc(url);
  try {
    const img = await loadImg(src);
    const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    c.width = 1; c.height = 1;
    return { mat: cv.matFromImageData(data), w, h };
  } finally {
    revoke();
  }
}

/** 读叠加用的图片（签名等），返回 [{ img, x, y, w, h }] */
export async function loadOverlays(marks) {
  const out = [];
  for (const m of marks || []) {
    const { src, revoke } = await safeSrc(m.url);
    try { out.push({ img: await loadImg(src), x: m.x, y: m.y, w: m.w, h: m.h }); } finally { setTimeout(revoke, 2000); }
  }
  return out;
}

/** 同 readMat，但给出可直接显示的 <img>/画布用的地址和尺寸（裁剪界面用） */
export async function readForDisplay(url, maxSide = 1600) {
  const { src, revoke } = await safeSrc(url);
  const img = await loadImg(src);
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  revoke();
  return c;
}

const fullQuad = () => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const toPx = (q, w, h) => q.map((p) => ({ x: p.x * w, y: p.y * h }));
const toN = (q, w, h) => q.map((p) => ({ x: Math.min(1, Math.max(0, p.x / w)), y: Math.min(1, Math.max(0, p.y / h)) }));

/**
 * 找纸张四角。返回 { quad（0～1 的相对坐标）, detected, score, method }。没把握时给整张图。
 * opts.card：证件规格。圆角卡片额外核对原图四边。
 */
export async function detectQuad(mat, opts = {}) {
  let segProb = null;
  if (await modelReady('docseg')) {
    try { segProb = await runDocSeg(docsegPrepare(cv, mat)); } catch (e) { console.warn(e); }
  }
  dbg('找纸模型', !!segProb);
  const r = findDocument(cv, mat, segProb ? { segProb } : {});
  dbg('找四角', r.method, r.score);
  const ok = r.quad && r.score >= (opts.card ? 0.4 : 0.5);
  // 保留低置信的框供拖角，不能把后备分数 0.5 当作识别成功。
  let review = !ok || (r.uncertain && r.score < 0.85) || r.segConf === 0;
  if (opts.card?.r > 0) {
    const refined = ok && refineCardEdges(mat, r.quad);
    if (refined) {
      r.quad = refined;
      r.method += '+card-edges';
    } else {
      const card = recoverCard(cv, mat, opts.card);
      if (card) return { quad: toN(card.quad, mat.cols, mat.rows), detected: !card.review, score: card.score, method: card.method };
      review = true;
    }
  }
  return { quad: ok ? toN(r.quad, mat.cols, mat.rows) : fullQuad(), detected: !review, score: r.score || 0, method: r.method || '' };
}

// 彩色卡片的底色是内容，不能当成白纸消去。保留显式选定的滤镜。
export function applyDetection(opts, detection, mat) {
  if (opts.card) return;
  const panel = detection.method === 'color-panel';
  if (panel) {
    opts.dewarp = false;
    // 小幅彩页的长宽比未必符合纸张规格，图片里的纹理也容易被当成文字行。
    opts.paper = 'none';
    opts.autoRotate = false;
  }
  if (opts.filter && opts.filter !== 'auto') return;
  if (panel || (detection.detected && colorCover(mat, detection.quad))) opts.filter = 'color';
}

// 只采样框内区域，避免把木桌算作彩色底纸。深色封面和满版彩印都缺少白色参照。
function colorCover(mat, quad) {
  const data = mat.data, channels = mat.channels();
  if (channels < 3) return false;
  let dark = 0, vivid = 0, white = 0;
  const N = 24;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = 0.1 + 0.8 * (x + 0.5) / N, v = 0.1 + 0.8 * (y + 0.5) / N;
    const at = k => (1 - v) * ((1 - u) * quad[0][k] + u * quad[1][k]) +
      v * ((1 - u) * quad[3][k] + u * quad[2][k]);
    const i = (Math.floor(at('y') * mat.rows) * mat.cols + Math.floor(at('x') * mat.cols)) * channels;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (chroma < 18 && g > 145) white++;
    if (chroma > 12 && r + 2 * g + b < 400) dark++;
    // 偏蓝光线下的白纸也有色差，普通色偏不触发彩页。
    if (chroma > 55) vivid++;
  }
  return (dark > N * N * 0.45 && white < N * N * 0.09) || vivid > N * N * 0.6;
}

/** 取景时的快速找四角（小图），返回相对坐标或 null */
export function detectLive(frame) {
  const r = findDocument(cv, frame, { fast: true });
  return r && r.quad ? toN(r.quad, frame.cols, frame.rows) : null;
}

/**
 * 拉正一页：透视拉正（可选曲面展平）、匹配纸张比例、自动转正。返回 { rgb, info }，rgb 为 RGB Mat。
 * opts: { dewarp: bool, paper: 'auto'|'none'|'A4'…, autoRotate: bool, card: 证件规格 }
 */
export async function rectify(mat, quadN, opts = {}) {
  let quad = toPx(quadN, mat.cols, mat.rows);
  const isFull = quadN.every((p, i) => Math.abs(p.x - fullQuad()[i].x) < 0.002 && Math.abs(p.y - fullQuad()[i].y) < 0.002);
  let rgb = null, how = '透视';
  const info = { paper: null, angle: 0 };
  if (opts.dewarp && !isFull && !opts.manual && !opts.card) {
    try {
      const getCurve = async () => {
        try {
          if (!await modelReady('uvdoc')) return null;
          const prep = uvdocPrepare(cv, mat, quad);
          const grid = await runUVDoc(prep.input);
          return anchorMapper(cv, mat, uvdocMapperFromGrid(grid, prep.info), quad);
        } catch (e) {
          console.warn('曲面模型不可用', e);
          return null;
        }
      };
      if (opts.forceCurve || opts.half || ['color','original'].includes(opts.filter)) {
        const curve = await getCurve();
        if (curve) {
          rgb = refineAndRemap(cv, mat, curve).rgb;
          how = '展平';
        }
      } else {
        const base = planeMapper(cv, quad);
        const range = paperPlane(mat, base);
        const plane = range ? planeMapper(cv, range) : base;
        const chosen = await chooseGeometry(cv, mat, plane, getCurve, info);
        if (chosen.how !== '展平' && range) {
          quad = range;
          info.adjusted = true;
        }
        if (chosen.how !== '透视') {
          let mapper = chosen.mapper;
          if (info.geometry.ring && (opts.paper || 'auto') === 'auto') {
            // 圆环是在透视预览里测量的。将长边比例合入原图采样，避免重复插值和标准纸吸附。
            const baseMap = mapper;
            const side = n => Math.min(3508, Math.round(n * info.geometry.ring));
            const OW = mapper.OW > mapper.OH ? side(mapper.OW) : mapper.OW;
            const OH = mapper.OW > mapper.OH ? mapper.OH : side(mapper.OH);
            mapper = { OW, OH, map:(x,y)=>baseMap.map(x*baseMap.OW/OW,y*baseMap.OH/OH) };
            info.ringAspect = true;
          }
          rgb = refineAndRemap(cv, mat, mapper, { refine: chosen.how === '展平' }).rgb;
          how = chosen.how;
        }
      }
    } catch (e) {
      console.warn('展平出错', e);
      delete info.ringAspect;
      rgb = null;
    }
  }
  if (!rgb) rgb = warpToRect(cv, mat, quad, isFull || opts.manual ? 0 : 0.005);
  dbg('拉正', how, rgb.cols, rgb.rows);
  info.how = how;
  if (how === '图文拉正' && (!opts.filter || opts.filter === 'auto')) opts.filter = 'print';
  if (!isFull && !opts.card && !opts.manual && !opts.half && !['color', 'original'].includes(opts.filter)) {
    rgb = refineMargins(cv, mat, quad, rgb, info);
  }

  // 按四角反推的真实宽高比校正尺寸（展平模型的输出尺寸、按边长拉正的尺寸都会被透视带偏）
  if (!isFull && !opts.card && !info.ringAspect) {
    const ar = aspectFromQuad(quad, mat.cols, mat.rows) *
      (info.cuts ? (rgb.cols / (rgb.cols + info.cuts[1] + info.cuts[3])) /
        (rgb.rows / (rgb.rows + info.cuts[0] + info.cuts[2])) : 1);
    const cur = rgb.cols / rgb.rows;
    if (Number.isFinite(ar) && ar > 0 && Math.abs(cur / ar - 1) > 0.01) {
      const side = Math.min(3508, Math.max(rgb.cols, rgb.rows));
      const W = ar >= 1 ? side : Math.max(1, Math.round(side * ar));
      const H = ar >= 1 ? Math.max(1, Math.round(side / ar)) : side;
      const out = new cv.Mat();
      cv.resize(rgb, out, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
      rgb.delete();
      rgb = out;
      dbg('比例校正', cur.toFixed(3), '→', ar.toFixed(3));
    }
  }

  if (opts.card) {
    // 证件：按规格比例拉成横版（竖着拍的先转横）
    let r2 = rgb;
    if (rgb.rows > rgb.cols) { r2 = rotateMat(cv, rgb, 90); rgb.delete(); }
    const W = Math.max(r2.cols, 1200);
    const H = Math.round((W * opts.card.h) / opts.card.w);
    const out = new cv.Mat();
    cv.resize(r2, out, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    r2.delete();
    if (!opts.manual && opts.card.r > 0 && cardNeedsReview(out)) info.cardReview = true;
    return { rgb: out, info: { ...info, paper: 'card' } };
  }

  // 书本摊开拍的两页：按中缝拆成左页或右页
  if (opts.half === 'L' || opts.half === 'R') {
    const x = findGutter(rgb);
    const roi = opts.half === 'L' ? new cv.Rect(0, 0, x, rgb.rows) : new cv.Rect(x, 0, rgb.cols - x, rgb.rows);
    const part = rgb.roi(roi);
    const half = new cv.Mat();
    part.copyTo(half);
    part.delete();
    rgb.delete();
    rgb = half;
  }

  // 匹配纸张比例
  const want = opts.paper || 'auto';
  let ratio = null;
  if (want === 'auto' && !isFull && !info.ringAspect) {
    const m = matchPaper(rgb.cols, rgb.rows);
    if (m) { ratio = m.ratio; info.paper = m.key; }
  } else if (PAPERS[want]) {
    ratio = PAPERS[want].h / PAPERS[want].w;
    info.paper = want;
  }
  if (ratio) {
    const sz = sizeForRatio(rgb.cols, rgb.rows, ratio);
    if (sz.w !== rgb.cols || sz.h !== rgb.rows) {
      const out = new cv.Mat();
      cv.resize(rgb, out, new cv.Size(sz.w, sz.h), 0, 0, cv.INTER_AREA);
      rgb.delete();
      rgb = out;
    }
  }

  // 自动转正（只在有把握时转）
  if (opts.autoRotate !== false) {
    try {
      const ori = detectOrientation(cv, rgb);
      if (ori.angle) {
        const r = rotateMat(cv, rgb, ori.angle);
        rgb.delete();
        rgb = r;
        info.angle = ori.angle;
      }
    } catch (e) { console.warn(e); }
  }
  return { rgb, info };
}

/**
 * 找书本中缝：在中间 36%～64% 的范围里，找列平均亮度最低（装订处的阴影）的那一列。
 * 阴影不明显时就取正中间。返回原图坐标的 x。
 */
export function findGutter(rgb) {
  const s = Math.min(1, 400 / rgb.cols);
  const small = new cv.Mat(), gray = new cv.Mat();
  try {
    cv.resize(rgb, small, new cv.Size(Math.round(rgb.cols * s), Math.round(rgb.rows * s)), 0, 0, cv.INTER_AREA);
    cv.cvtColor(small, gray, cv.COLOR_RGB2GRAY);
    const W = gray.cols, H = gray.rows, d = gray.data;
    const col = new Float32Array(W);
    const y0 = Math.round(H * 0.1), y1 = Math.round(H * 0.9);
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) col[x] += d[y * W + x];
    for (let x = 0; x < W; x++) col[x] /= y1 - y0;
    const a = Math.round(W * 0.36), b = Math.round(W * 0.64);
    let best = Math.round(W / 2), bv = Infinity, sum = 0;
    for (let x = a; x < b; x++) {
      const v = (col[x - 1] + col[x] + col[x + 1]) / 3;
      sum += v;
      if (v < bv) { bv = v; best = x; }
    }
    const mean = sum / (b - a);
    if (mean - bv < 8) best = Math.round(W / 2); // 看不出中缝
    return Math.round(best / s);
  } finally {
    small.delete(); gray.delete();
  }
}

/**
 * 出图：滤镜 → 旋转 → 亮度对比度。返回新 Mat。
 * opts: { filter, rotate, brightness, contrast, textsr: bool }
 */
export async function render(rgb, opts = {}) {
  const key = opts.filter || 'auto';
  let out = null;
  // 文字修复只给低清的小图用：像素一多，手机上要好几秒
  if (key === 'auto' && opts.textsr !== false && Math.max(rgb.cols, rgb.rows) < TEXTSR_MAX && rgb.cols * rgb.rows < TEXTSR_MAX_PIXELS && (await modelReady('textsr'))) {
    let base = null;
    try {
      base = enhanceDocument(cv, rgb, { minSide: 0 });
      const prep = textsrPrepare(cv, base);
      let y;
      try { y = await runTextSR(prep); } catch (e) { prep.ycc.delete(); throw e; }
      out = textsrCompose(cv, prep, y);
    } catch (e) {
      console.warn('文字修复出错', e);
      out = null;
    } finally {
      if (base) base.delete();
    }
  }
  if (!out) out = applyFilter(cv, rgb, key);
  if (opts.rotate) {
    const r = rotateMat(cv, out, opts.rotate);
    out.delete();
    out = r;
  }
  adjustMat(cv, out, opts.brightness || 0, opts.contrast || 0);
  return out;
}

const encCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;

/** Mat → JPEG（base64，不带前缀）。opts: { quality, maxSide, watermark } */
export function encodeJpeg(mat, opts = {}) {
  let m = mat, tmp = null;
  if (opts.maxSide && Math.max(mat.cols, mat.rows) > opts.maxSide) {
    const s = opts.maxSide / Math.max(mat.cols, mat.rows);
    tmp = new cv.Mat();
    cv.resize(mat, tmp, new cv.Size(Math.round(mat.cols * s), Math.round(mat.rows * s)), 0, 0, cv.INTER_AREA);
    m = tmp;
  }
  try {
    cv.imshow(encCanvas, m);
    // 叠加签名等图片：overlays = [{ img, x, y, w, h }]（0～1 相对坐标）
    if (opts.overlays && opts.overlays.length) {
      const ctx = encCanvas.getContext('2d');
      for (const o of opts.overlays) ctx.drawImage(o.img, o.x * m.cols, o.y * m.rows, o.w * m.cols, o.h * m.rows);
    }
    if (opts.watermark && opts.watermark.text) drawWatermark(encCanvas, opts.watermark);
    const b64 = encCanvas.toDataURL('image/jpeg', opts.quality ?? 0.9).split(',')[1];
    return { b64, w: m.cols, h: m.rows };
  } finally {
    if (tmp) tmp.delete();
    encCanvas.width = 1; encCanvas.height = 1;
  }
}

/** 在画布上平铺斜向文字水印。wm: { text, color, alpha, size(相对短边的比例), angle } */
export function drawWatermark(canvas, wm) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const fs = Math.max(14, Math.round(Math.min(W, H) * (wm.size || 0.05)));
  ctx.save();
  ctx.globalAlpha = wm.alpha ?? 0.28;
  ctx.fillStyle = wm.color || '#888888';
  ctx.font = `bold ${fs}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(wm.text).width + fs * 2.5;
  const th = fs * 4;
  ctx.translate(W / 2, H / 2);
  ctx.rotate(((wm.angle ?? -30) * Math.PI) / 180);
  const R = Math.hypot(W, H);
  let row = 0;
  for (let y = -R; y < R; y += th, row++) {
    const off = row % 2 ? tw / 2 : 0;
    for (let x = -R; x < R; x += tw) ctx.fillText(wm.text, x + off, y);
  }
  ctx.restore();
}

/**
 * 证件拼版：把各面按真实尺寸排到一张 A4 上（打印出来和原件一样大）。
 * faces：RGB Mat 数组（已按规格比例拉好），spec：CARD_TYPES 里的一项。返回 RGB Mat（A4，dpi 默认 300）。
 */
export function composeCards(faces, spec, dpi = 300) {
  const PW = mm2px(210, dpi), PH = mm2px(297, dpi);
  const page = new cv.Mat(PH, PW, cv.CV_8UC3, new cv.Scalar(255, 255, 255));
  const W = mm2px(spec.w, dpi), H = mm2px(spec.h, dpi), R = mm2px(spec.r || 0, dpi);
  const centers = faces.length === 1 ? [0.4] : faces.length === 2 ? [0.28, 0.70] : faces.map((_, i) => (i + 1) / (faces.length + 1));
  faces.forEach((face, i) => {
    const c = new cv.Mat();
    try {
      // 每边裁 1%：四角定位的几个像素误差会在边上带进一线背景
      const mx = Math.round(face.cols * 0.01), my = Math.round(face.rows * 0.01);
      const inner = face.roi(new cv.Rect(mx, my, face.cols - 2 * mx, face.rows - 2 * my));
      cv.resize(inner, c, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
      inner.delete();
      if (c.channels() === 1) cv.cvtColor(c, c, cv.COLOR_GRAY2RGB);
      if (c.channels() === 4) cv.cvtColor(c, c, cv.COLOR_RGBA2RGB);
      if (R > 0) roundCorners(c, R);
      // 浅灰细边框，裁剪时好对齐
      cv.rectangle(c, new cv.Point(0, 0), new cv.Point(W - 1, H - 1), new cv.Scalar(225, 225, 225), 1);
      const x = Math.round((PW - W) / 2), y = Math.round(PH * centers[i] - H / 2);
      const roi = page.roi(new cv.Rect(x, Math.max(0, Math.min(PH - H, y)), W, H));
      c.copyTo(roi);
      roi.delete();
    } finally {
      c.delete();
    }
  });
  return page;
}

function roundCorners(m, R) {
  const W = m.cols, H = m.rows, d = m.data;
  for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
    const dist = Math.hypot(R - x - 0.5, R - y - 0.5);
    const a = Math.min(1, Math.max(0, dist - R + 0.5));
    if (a <= 0) continue;
    for (const [xx, yy] of [[x, y], [W - 1 - x, y], [x, H - 1 - y], [W - 1 - x, H - 1 - y]]) {
      const i = (yy * W + xx) * 3;
      for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] * (1 - a) + 255 * a);
    }
  }
}

/** 竖向拼长图：mats 按宽度统一缩放到 width，中间留 gap 像素白边。返回 RGB Mat */
export function stackVertical(mats, width = 1240, gap = 16) {
  const parts = mats.map((m) => {
    const h = Math.round((m.rows * width) / m.cols);
    const r = new cv.Mat();
    cv.resize(m, r, new cv.Size(width, h), 0, 0, cv.INTER_AREA);
    if (r.channels() === 1) cv.cvtColor(r, r, cv.COLOR_GRAY2RGB);
    if (r.channels() === 4) cv.cvtColor(r, r, cv.COLOR_RGBA2RGB);
    return r;
  });
  const H = parts.reduce((s, p) => s + p.rows, 0) + gap * (parts.length + 1);
  const out = new cv.Mat(H, width + gap * 2, cv.CV_8UC3, new cv.Scalar(255, 255, 255));
  let y = gap;
  for (const p of parts) {
    const roi = out.roi(new cv.Rect(gap, y, width, p.rows));
    p.copyTo(roi);
    roi.delete();
    y += p.rows + gap;
    p.delete();
  }
  return out;
}

/** WASM 内存占用（MB），拿不到时为 null */
export function heapMB() {
  try { return cv && cv.HEAPU8 ? Math.round(cv.HEAPU8.length / 1048576) : null; } catch (e) { return null; }
}
