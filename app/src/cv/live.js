// 取景页用的轻量模块：只加载 OpenCV 和快速找四角，不引入推理引擎（onnxruntime-web 很大，解析要好几秒）。
// 只在视图层（renderjs）里用。
import { findDocument } from './quad.js';

let cvPromise = null;
let cv = null;
export const getCV = () => cv;

/** 加载 OpenCV.js（全局 window.cv 是 Promise，要 await 之后才能用） */
export function loadCV(src = 'static/opencv.js') {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise((resolve, reject) => {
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

/** 取景时的快速找四角（小图），返回 0～1 相对坐标或 null */
export function detectLive(frame) {
  const r = findDocument(cv, frame, { fast: true });
  if (!r || !r.quad) return null;
  return r.quad.map((p) => ({ x: Math.min(1, Math.max(0, p.x / frame.cols)), y: Math.min(1, Math.max(0, p.y / frame.rows)) }));
}

export const errText = (e) => (e && (e.message || e.name)) || String(e);

// 在纸面内分格取亮度均值，减少桌面、取景框小幅漂移和相机噪声的影响。
export function pageSample(frame, q) {
  const { width, height, data } = frame;
  const grid = 24, out = new Float32Array(grid * grid);
  for (let y = 0; y < grid; y++) {
    const v = (y + 0.5) / grid;
    const left = (1 - v) * q[0].x + v * q[3].x, right = (1 - v) * q[1].x + v * q[2].x;
    const top = (1 - v) * q[0].y + v * q[3].y, bottom = (1 - v) * q[1].y + v * q[2].y;
    for (let x = 0; x < grid; x++) {
      const u = (x + 0.5) / grid;
      const X = Math.max(2, Math.min(width - 3, Math.floor(((1 - u) * left + u * right) * width)));
      const Y = Math.max(2, Math.min(height - 3, Math.floor(((1 - u) * top + u * bottom) * height)));
      let sum = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const k = ((Y + j) * width + X + i) * 4;
        sum += data[k] + 2 * data[k + 1] + data[k + 2];
      }
      out[y * grid + x] = sum / 100;
    }
  }
  return out;
}

export function differentPage(prev, next) {
  if (!prev) return true;
  if (!next) return false;
  // 自动曝光会整体变亮或变暗，比较时扣除这个偏移。
  const offset = next.reduce((s, v, i) => s + v - prev[i], 0) / next.length;
  let changed = 0;
  for (let i = 0; i < next.length; i++) if (Math.abs(next[i] - prev[i] - offset) > 16) changed++;
  return changed > next.length * 0.12;
}
