// 圆角卡片落在另一张纸、键盘或反光面时，整图分割可能选中背景。
// 在缩小图上分离不同颜色的连通区，只提名四边完整、比例接近卡片的矩形。
import { orderQuad } from './quad.js';
import { refineCardEdges } from './cardEdges.js';

export function recoverCard(cv, src, spec) {
  const ratio = spec.w / spec.h;
  const candidates = cardCandidates(cv, src, ratio);
  let found = null;
  for (const { q, score } of candidates.slice(0, 6)) {
    if (score < 0.7 || (found && score < found.score - 0.08)) break;
    const corners = refineCardEdges(src, q, true);
    if (!corners) continue;
    const sides = corners.map((p, i) => {
      const b = corners[(i + 1) % 4];
      return Math.hypot(p.x-b.x, p.y-b.y);
    });
    const shape = (sides[0]+sides[2]) / (sides[1]+sides[3]);
    if (Math.abs(Math.log(Math.max(shape,1/shape)/ratio)) > 0.12) continue;
    if (!found) found = { quad: corners, score, method: 'card-contour', review: false };
    // 两张卡片同时入镜时不能代替用户选择。
    else if (corners.some(p => !found.quad.some(b => Math.hypot(b.x-p.x,b.y-p.y) < 0.1*Math.min(...sides)))) {
      found.review = true;
      break;
    }
  }
  return found;
}

export function cardCandidates(cv, src, ratio) {
  const scale = Math.min(1, 496 / Math.max(src.cols, src.rows));
  const w = Math.round(src.cols * scale), h = Math.round(src.rows * scale);
  const rgb = new cv.Mat(), lab = new cv.Mat(), plane = new cv.Mat(h, w, cv.CV_8U);
  const mask = new cv.Mat(), hierarchy = new cv.Mat();
  const close = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(13,13));
  const open = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7,7));
  const list = [];
  function collect(level, invert) {
    const cs = new cv.MatVector();
    try {
      cv.threshold(plane, mask, level, 255, invert ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY);
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, close);
      cv.morphologyEx(mask, mask, cv.MORPH_OPEN, open);
      cv.findContours(mask, cs, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < cs.size(); i++) {
        const cnt = cs.get(i);
        try {
          const area = cv.contourArea(cnt);
          if (area < w*h*0.028 || area > w*h*0.85) continue;
          const rect = cv.minAreaRect(cnt);
          const { width: a, height: b } = rect.size;
          const fill = area / (a*b), err = Math.abs(Math.log(Math.max(a,b)/Math.min(a,b)/ratio));
          if (fill < 0.76 || err > 0.15) continue;
          const corners = cv.RotatedRect.points(rect);
          if (corners.some(p => p.x < 2 || p.y < 2 || p.x >= w-2 || p.y >= h-2)) continue;
          const q = orderQuad(corners.map(p => ({ x:(p.x+0.5)/scale, y:(p.y+0.5)/scale })));
          const centerDist = Math.hypot(rect.center.x/w-0.5, rect.center.y/h-0.5);
          list.push({ q, score: fill - 0.7*err - 0.35*centerDist });
        } finally { cnt.delete(); }
      }
    } finally { cs.delete(); }
  }
  try {
    cv.resize(src, rgb, new cv.Size(w,h), 0, 0, cv.INTER_AREA);
    if (rgb.channels() === 4) cv.cvtColor(rgb, rgb, cv.COLOR_RGBA2RGB);
    cv.GaussianBlur(rgb, rgb, new cv.Size(7,7), 1.8);
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    // 红蓝差保留浅彩卡和灰底间的微弱色差。Lab 的两个色轴和亮度补充其它配色。
    const d = rgb.data, p = plane.data;
    for (let i=0; i<p.length; i++) p[i] = Math.max(0, Math.min(255, 128+d[3*i+2]-d[3*i]));
    for (const level of [112,122,126,130,138,144]) {
      collect(level,false);
      collect(level,true);
    }
    for (const k of [0,1,2]) {
      const l = lab.data, channel = plane.data;
      for (let i=0; i<channel.length; i++) channel[i] = l[3*i+k];
      const otsu = cv.threshold(plane,mask,0,255,cv.THRESH_OTSU);
      for (const level of k === 0 ? [otsu] : [otsu,126,128]) {
        collect(level,false);
        collect(level,true);
      }
    }
  } finally {
    for (const m of [rgb,lab,plane,mask,hierarchy,close,open]) m.delete();
  }
  return list.sort((a,b) => b.score-a.score);
}
