// 滤镜：输入拉正后的 RGB Mat，输出新的 Mat（RGB 或灰度），调用方负责 delete。
// “智能增强”里的文字修复模型是异步的，放在 engine.js 里处理，这里都是同步的 OpenCV 运算。
import { enhanceDocument, enhanceCard, toBlackWhite, flattenBackground } from './enhance.js';
import { enhancePrint } from './print.js';

export const FILTERS = [
  { key: 'auto', name: '智能增强' },
  { key: 'original', name: '原图' },
  { key: 'color', name: '彩页' },
  { key: 'print', name: '彩印' },
  { key: 'faint', name: '浅字' },
  { key: 'shadow', name: '去阴影' },
  { key: 'bright', name: '增亮' },
  { key: 'sharp', name: '锐化' },
  { key: 'bw', name: '黑白' },
  { key: 'gray', name: '灰度' },
  { key: 'inksave', name: '省墨' },
  { key: 'vivid', name: '鲜艳' },
  { key: 'card', name: '证件' },
];

export const filterName = (key) => (FILTERS.find((f) => f.key === key) || FILTERS[0]).name;

function grayPercentile(cv, rgb, p) {
  const gray = new cv.Mat();
  cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
  const d = gray.data, hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(d.length / 300000));
  let n = 0;
  for (let i = 0; i < d.length; i += step) { hist[d[i]]++; n++; }
  gray.delete();
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * p) return v; }
  return 255;
}

function lutMat(cv, fn) {
  const lut = new cv.Mat(1, 256, cv.CV_8UC1);
  for (let i = 0; i < 256; i++) lut.data[i] = Math.max(0, Math.min(255, Math.round(fn(i))));
  return lut;
}

/** 增亮：保留照片原貌，只把整体提亮（纸面的 90% 分位拉到 245），中间调略提 */
function brighten(cv, rgb) {
  const p90 = Math.max(60, grayPercentile(cv, rgb, 0.9));
  const gain = 245 / p90;
  const lut = lutMat(cv, (v) => 255 * Math.pow(Math.min(1, (v * gain) / 255), 0.85));
  const out = new cv.Mat();
  cv.LUT(rgb, lut, out);
  lut.delete();
  return out;
}

// 彩页没有可靠的白底。按最亮通道的高分位估计曝光，三个通道同倍率提亮，
// 让高光平滑过渡到 255，避免天空、彩色底纹和细字一起被截成白色。
function colorPrint(cv, rgb) {
  const d = rgb.data, hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < d.length; i += 21) {
    hist[Math.max(d[i], d[i + 1], d[i + 2])]++;
    n++;
  }
  let white = 255, sum = 0;
  while (white > 0 && (sum += hist[white]) < n * 0.02) white--;
  const gain = Math.max(1, Math.min(1.45, 240 / Math.max(1, white)));
  const scale = new Float32Array(256);
  for (let v = 1; v <= 255; v++) {
    const knee = 205 / gain;
    const t = Math.max(0, v - knee);
    scale[v] = v <= knee ? gain : (205 + 50 * t / (t + 50 / gain * (255 - v) / (255 - knee))) / v;
  }
  const out = new cv.Mat(rgb.rows, rgb.cols, cv.CV_8UC3);
  const src = rgb.data, dst = out.data;
  for (let i = 0; i < src.length; i += 3) {
    const k = scale[Math.max(src[i], src[i + 1], src[i + 2])];
    for (let j = i; j < i + 3; j++) dst[j] = Math.min(255, Math.round(src[j] * k));
  }
  return out;
}

/** 饱和度放大（在 HSV 里乘 S） */
function saturate(cv, rgb, k) {
  const hsv = new cv.Mat();
  const ch = new cv.MatVector();
  const out = new cv.Mat();
  try {
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    cv.split(hsv, ch);
    const s = ch.get(1);
    s.convertTo(s, -1, k, 0);
    ch.set(1, s);
    s.delete();
    cv.merge(ch, hsv);
    cv.cvtColor(hsv, out, cv.COLOR_HSV2RGB);
  } finally {
    hsv.delete(); ch.delete();
  }
  return out;
}

/** 省墨：在增强后的灰度上把笔画调淡（黑色变深灰），纸面保持纯白 */
function inkSave(cv, rgb) {
  const enh = enhanceDocument(cv, rgb, { keepBlocks: false });
  const gray = new cv.Mat();
  cv.cvtColor(enh, gray, cv.COLOR_RGB2GRAY);
  enh.delete();
  const lut = lutMat(cv, (v) => (v > 232 ? 255 : 255 - (255 - v) * 0.6));
  cv.LUT(gray, lut, gray);
  lut.delete();
  return gray;
}

/**
 * 同步滤镜。key 见 FILTERS。“auto” 在这里不带文字修复（engine.js 会在合适时改走模型）。
 */
export function applyFilter(cv, rgb, key) {
  switch (key) {
    // 不能用 clone()：OpenCV.js 5 的 clone 和原图共享数据，后面调亮度会把拉正图也改掉
    case 'original': { const o = new cv.Mat(); rgb.copyTo(o); return o; }
    case 'shadow': {
      const flat = flattenBackground(cv, rgb);
      flat.convertTo(flat, -1, 1.04, -4);
      return flat;
    }
    case 'bright': return brighten(cv, rgb);
    case 'color': return colorPrint(cv, rgb);
    case 'print': return enhancePrint(cv, rgb);
    // 浅色笔迹可能与透印、折痕同样浅，留给用户按需选择。
    case 'faint': return enhanceDocument(cv, rgb, { minFloor: 5, gamma: 0.58, gammaStrong: 1, softT: 3 });
    case 'sharp': return enhanceDocument(cv, rgb, { sharpen: 1.4 });
    case 'bw': return toBlackWhite(cv, rgb);
    case 'gray': {
      const enh = enhanceDocument(cv, rgb);
      const g = new cv.Mat();
      cv.cvtColor(enh, g, cv.COLOR_RGB2GRAY);
      enh.delete();
      return g;
    }
    case 'inksave': return inkSave(cv, rgb);
    case 'vivid': {
      const enh = enhanceDocument(cv, rgb);
      const v = saturate(cv, enh, 1.45);
      enh.delete();
      return v;
    }
    case 'card': return enhanceCard(cv, rgb);
    case 'auto':
    default: return enhanceDocument(cv, rgb);
  }
}

/**
 * 亮度、对比度微调（各 -50～50，0 为不变），原地修改 mat。
 * 对比度以 128 为中心拉伸，亮度整体加减。
 */
export function adjustMat(cv, mat, brightness = 0, contrast = 0) {
  if (!brightness && !contrast) return;
  const a = 1 + contrast / 100;
  const b = brightness * 1.6 + 128 * (1 - a);
  mat.convertTo(mat, -1, a, b);
}

/** 按 0/90/180/270 顺时针旋转，返回新 Mat（0 度时返回副本） */
export function rotateMat(cv, mat, deg) {
  const d = ((deg % 360) + 360) % 360;
  const out = new cv.Mat();
  if (!d) { mat.copyTo(out); return out; }
  cv.rotate(mat, out, { 90: cv.ROTATE_90_CLOCKWISE, 180: cv.ROTATE_180, 270: cv.ROTATE_90_COUNTERCLOCKWISE }[d]);
  return out;
}
