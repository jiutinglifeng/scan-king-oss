// 几何评估始终在小图上进行。最终映射从原照片直接采样，避免多次插值。
import { findGuides, refineAndRemap } from './dewarp.js';
import { inspectCover, coverMapper } from './cover.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function median(values) {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] || 0;
}

// 独立于文字连通块追踪细线。沿切向分段平均，沿法线找窄暗脊。
// 允许轻微弯曲与印章、竖线、反光造成的短缺口。
function tracks(gray, vertical) {
  const d = gray.data, w = gray.cols;
  const length = vertical ? gray.rows : w, depth = vertical ? w : gray.rows;
  const along = vertical ? w : 1, across = vertical ? 1 : w;
  const step = 12, minLen = Math.max(54, length * .046);
  const profile = new Float32Array(depth);
  const candidates = [];
  let active = [];
  for (let t = step; t < length - step; t += step) {
    for (let y = 0; y < depth; y++) {
      let sum = 0, p = (t - step / 2) * along + y * across;
      for (let j = 0; j < step; j++, p += along) sum += d[p];
      profile[y] = sum / step;
    }
    active = active.filter(l => t - l.end <= 3 * step);
    for (let y = 5; y < depth - 5; y++) {
      const center = profile[y];
      if (center > profile[y-1] || center >= profile[y+1]) continue;
      const floor = Math.min(profile[y-3], profile[y+3]);
      if (floor - center < 8) continue;
      const a = Math.max(0, floor - profile[y-1]), b = Math.max(0, floor - profile[y+1]);
      const pos = y + (b - a) / (a + b + floor - center);
      let track = null, error = 3;
      for (const line of active) {
        if (line.end === t) continue;
        const distance = Math.abs(line.last - pos);
        if (distance < error) { track = line; error = distance; }
      }
      if (!track) {
        track = { start: t, points: [] };
        active.push(track);
        candidates.push(track);
      }
      track.points.push([t, pos]);
      track.end = t;
      track.last = pos;
    }
  }
  return candidates.filter(l => l.end - l.start >= minLen && l.points.length * step >= .81 * (l.end - l.start))
    .map(l => ({ ...l, ...fitLine(l.points) }))
    .filter(l => Math.abs(l.slope) < .09 && Math.min(l.pos, depth-l.pos) >= Math.max(16, depth*.015));
}

function fitLine(points) {
  const n = points.length;
  let x = 0, y = 0, xx = 0, xy = 0;
  for (const [a, b] of points) { x += a; y += b; xx += a*a; xy += a*b; }
  const slope = (xy - x*y/n) / Math.max(1, xx - x*x/n);
  const residuals = points.map(([a, b]) => b - y/n - slope * (a - x/n));
  const bend = Math.sqrt(residuals.reduce((s, r) => s + r*r, 0) / n);
  return { pos: y/n, mid: x/n, slope, bend };
}

function crossing(a, b) {
  const x = b.pos + b.slope * (a.pos - b.mid), y = a.pos + a.slope * (b.pos - a.mid);
  return x >= a.start - 22 && x <= a.end + 22 && y >= b.start - 22 && y <= b.end + 22;
}

// 靠纸边的线必须在两端接到表格分隔线，且这两条分隔线共享至少两条内部横线。
// 没有这些证据的纸边、装饰线和桌面纹理仍按旧规则排除。
function supportedLines(lines, other, length, depth) {
  const inner = l => Math.min(l.pos, depth-l.pos) > depth*.035;
  const core = lines.filter(inner);
  return lines.filter(l => {
    if (inner(l)) return true;
    if (l.end-l.start < length*.38 || l.bend >= 3) return false;
    const joins = other.filter(c => crossing(l,c) && Math.min(c.pos,length-c.pos) > length*.035);
    const at = (x) => joins.find(c => Math.abs(c.pos + c.slope * (l.pos-c.mid) - x) <= 18);
    const left = at(l.start), right = at(l.end);
    if (!left || !right || left === right) return false;
    const peers = core.filter(r => Math.abs(r.slope-l.slope) < .026 && crossing(r,left) && crossing(r,right));
    if (peers.length < 2) return false;
    l.outer = true;
    return true;
  });
}

function tableLines(rows, cols, span) {
  // 至少三条平行线共享两个以上交点。短分隔符和正文笔画不构成表格。
  const groups = [];
  for (const r of rows) {
    if (r.end - r.start < span * .38) continue;
    const cross = cols.filter(c => crossing(r, c));
    if (cross.length < 2) continue;
    const group = groups.find(g => Math.abs(g.first.slope - r.slope) < .026 &&
      g.cross.filter(c => cross.includes(c)).length >= 2);
    if (group) group.rows.push(r);
    else groups.push({ first: r, rows: [r], cross });
  }
  return groups.filter(g => g.rows.length >= 3).flatMap(g => g.rows);
}

// 比较贴边红色笔画占页面的比例，防止正文同样平直时选到截去更多红章的候选。
function redEdge(rgb) {
  const { cols: w, rows: h, data: d } = rgb;
  let red = 0, touches = 0, inside = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dist = Math.min(x, y, w-1-x, h-1-y);
    if (dist > Math.min(w,h) * .16) continue;
    const j = (y*w+x)*3;
    const contrast = d[j] - Math.max(d[j+1], d[j+2]);
    if (contrast > 22 && Math.abs(d[j+1]-d[j+2]) < Math.min(24, contrast * .6)) {
      red++;
      if (dist < 4) touches++;
      if (dist > Math.min(w,h) * .03) inside++;
    }
  }
  // 木桌的暖色仅在外沿，真正的压边印章还应在纸内留下成片笔画。
  return { red: red / (w*h), touches: inside > w*h*.0004 ? touches : 0 };
}

// 页眉、页脚的独立小表：两条同宽横边，左右闭合，还有一条贯穿的分隔线。
// 只在大表之外寻找。条码内部的竖条没有接到上下两边，不能用作分隔线。
function smallFrame(rows, cols, span, body) {
  if (body.length < 3) return null;
  const low = Math.min(...body.map(l => l.pos)), high = Math.max(...body.map(l => l.pos));
  const edges = rows.filter(l => (l.pos < low-10 || l.pos > high+10) && l.bend < .65 &&
    l.end-l.start >= span*.14 && l.end-l.start <= span*.36 && Math.abs(l.slope) < .04);
  for (const a of edges) for (const b of edges) {
    if (b.pos-a.pos < 60 || (a.pos < low && b.pos > high) ||
        Math.abs(a.start-b.start) > 12 || Math.abs(a.end-b.end) > 12 ||
        Math.abs(a.slope-b.slope) > .018) continue;
    const sides = cols.filter(c => c.start <= a.pos+9 && c.end >= b.pos-9 &&
      c.pos >= a.start-12 && c.pos <= a.end+12 && Math.abs(c.slope)<.05 && c.bend < 1.5);
    // 方格纸的外框也会闭合，但有多列分隔或贯穿整框的内部横线。
    if (sides.length < 3 || sides.length > 4 || rows.some(r => r.pos > a.pos+10 &&
        r.pos < b.pos-10 && r.start <= a.start+12 && r.end >= a.end-12)) continue;
    if (!sides.some(c => Math.abs(c.pos-a.start)<12) ||
        !sides.some(c => Math.abs(c.pos-a.end)<12)) continue;
    const local = sides.filter(c => c.start >= a.pos-12 && c.end <= b.pos+12 && c.bend < .55);
    if (local.length < 2 || !local.some(c => c.pos > a.start+18 && c.pos < a.end-18)) continue;
    const slope = median(local.map(c => c.slope));
    if (local.some(c => Math.abs(c.slope-slope)>.012)) continue;
    return { a, b, slope, gap: a.pos < low ? low-b.pos : a.pos-high };
  }
  return null;
}

function inspect(cv, rgb, coverCheck) {
  const gray = new cv.Mat();
  try {
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    const w = gray.cols, h = gray.rows;
    const hTracks = tracks(gray, false), vTracks = tracks(gray, true);
    const long = (tracks, span) => tracks.filter(l => l.end-l.start >= Math.max(75, span*.085));
    const hLong = long(hTracks,w), vLong = long(vTracks,h);
    const rows = supportedLines(hLong, vLong, w, h), cols = supportedLines(vLong, hLong, h, w);
    const horiz = tableLines(rows, cols, w), vert = tableLines(cols, rows, h);
    const cross = (lines, other) => lines.filter(l => other.filter(a => crossing(l, a)).length >= 3);
    const shortH = cross(rows, vert), shortV = cross(cols, horiz);
    // 横拍也沿文字行取样。通用文字指标只参与打分，图文封面另验相邻行。
    if (w > h) cv.transpose(gray, gray);
    const text = findGuides(cv, gray).horiz.filter(g => g.kind === 'line' &&
      g.pts[0].Y > gray.rows * .05 && g.pts[0].Y < gray.rows * .95 &&
      g.pts.length * 6 > gray.cols * .26 && g.pts.length * 6 < gray.cols * .75);
    const words = text.map(g => fitLine(g.pts.map(p => [p.X, p.Y])).bend);
    const lines = [...horiz, ...vert];
    const outer = lines.filter(l => l.outer);
    const frame = smallFrame(hTracks,vTracks,w,horiz);
    const rotated = frame ? null : smallFrame(vTracks,hTracks,h,vert);
    const cover = coverCheck && !lines.length ? inspectCover(cv, gray, w > h, coverCheck.prior) : null;
    return { w, h, horiz, vert, shortH, shortV, outer, frame, rotated, cover, ...redEdge(rgb), count: lines.length, text: words.length,
      borderBend: outer.reduce((b,l) => Math.max(b,l.bend), 0),
      wordBend: median(words), bend: median(lines.map(l => l.bend)) };
  } finally { gray.delete(); }
}

export function previewGeometry(cv, src, mapper, refine = false, coverCheck = null) {
  const s = Math.min(1, 1200 / Math.max(mapper.OW, mapper.OH));
  const small = { OW: Math.round(mapper.OW * s), OH: Math.round(mapper.OH * s),
    map: (x, y) => mapper.map(x / s, y / s) };
  const { rgb } = refineAndRemap(cv, src, small, { refine, step: 6 });
  try { return inspect(cv, rgb, coverCheck); } finally { rgb.delete(); }
}

export function metrics(g) {
  return [g.horiz.length, g.vert.length, +g.bend.toFixed(3), g.text, +g.wordBend.toFixed(3)];
}

// 以相邻交点间的实测线形为依据，限制校正范围。端点外、表格外平滑衰减，
// 不把一个区域的字行高低传播到整页。对已有整体倾斜的表格同时约束平行度。
function adjustment(lines, length, depth) {
  const zero = () => 0;
  if (lines.length < 3) return zero;
  const slope = median(lines.map(l => l.slope));
  const constraints = lines.filter(l => l.bend < 3 && Math.abs(l.slope - slope) < .027)
    .sort((a,b) => a.pos - b.pos);
  if (constraints.length < 3) return zero;
  // 已验证的边框处保留完整校正量，至纸张边缘仍衰减为零。
  const borderFade = constraints.reduce((d,l) => l.outer ? Math.min(d,l.pos-5,depth-l.pos-5) : d, 45);
  const fade = x => {
    const t = clamp(1 - x / (depth * .09), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const data = constraints.map(l => {
    const curve = new Float32Array(length);
    // 用邻域点的加权均值去掉栅格噪声。截断过大移动，避免纹理被误拉成直线。
    for (let t = 0; t < length; t++) {
      const dist = Math.max(l.start - t, t - l.end, 0);
      if (dist > depth * .09) continue;
      let num = 0, den = 0;
      const x = clamp(t, l.start, l.end);
      for (const [a,b] of l.points) {
        if (Math.abs(a - x) > 60) continue;
        const weight = Math.exp(-((a - x) ** 2) / (l.outer ? 350 : 850));
        num += (b - l.pos - l.slope * (a - x)) * weight;
        den += weight;
      }
      curve[t] = clamp(num / (den || 1), -5, 5) * fade(dist);
    }
    return { pos: l.pos, curve, outer: l.outer };
  });
  return (t, v) => {
    const i = clamp(Math.round(t), 0, length - 1);
    let num = 0, den = 0;
    for (const row of data) {
      const distance = Math.abs(row.pos - v);
      const w = 1 / (distance * distance + (row.outer ? 12 : 36));
      den += w;
      num += row.curve[i] * w;
    }
    const boundary = Math.min(v / borderFade, (depth-v) / borderFade, t / 45, (length-t) / 45);
    return (num / den) * fade(Math.max(data[0].pos - v, v - data[data.length-1].pos)) *
      clamp(boundary, 0, 1);
  };
}

// 在独立小框内按局部斜率校正，框外过渡回主体映射，不把大表边线外推到页眉。
function frameShift(frame, x, y, dx, dy) {
  const { a,b,slope,gap } = frame;
  const mid = (a.pos+b.pos)/2;
  // 线段采样点不一定落在几何端点上，在一格内保留完整位移。
  const dist = Math.max((Math.max(a.pos-y, y-b.pos)-4)/Math.min(30,gap-4),
    (Math.max(a.start-x,x-a.end)-12)/28, 0);
  const w = clamp(1-dist,0,1);
  const t = clamp((y-a.pos)/(b.pos-a.pos),0,1);
  const shiftX = clamp((y-mid)*slope,-4,4);
  const offset = l => {
    let sum = 0, weight = 0;
    for (const [u,v] of l.points) {
      const k = Math.exp(-((u-x)**2)/720);
      sum += k*(v-l.pos+l.slope*(x-u));
      weight += k;
    }
    return sum / Math.max(weight,1e-6);
  };
  const shiftY = clamp((1-t)*offset(a)+t*offset(b),-4,4);
  return [dx+w*(shiftX-dx),dy+w*(shiftY-dy)];
}

function guidedPlane(m, g) {
  const xShift = adjustment(g.vert.length ? g.vert : g.shortV, g.h, g.w);
  const yShift = adjustment(g.horiz.length ? g.horiz : g.shortH, g.w, g.h);
  const sx = g.w / (.99 * m.OW), sy = g.h / (.99 * m.OH);
  return { ...m, map(x, y) {
    const a = (x - .005 * m.OW) * sx, b = (y - .005 * m.OH) * sy;
    let dx = xShift(b,a), dy = yShift(a,b);
    if (g.frame) [dx,dy] = frameShift(g.frame,a,b,dx,dy);
    if (g.rotated) [dy,dx] = frameShift(g.rotated,b,a,dy,dx);
    return m.map(x + dx / sx, y + dy / sy);
  } };
}

// 只在长边大部分都出现纹理背景、纸侧呈中性且过渡点共线时，校正透视取样范围。
// 不改动编辑器的原始四角；手调、全图、彩页不进入这里。
export function paperPlane(src, m) {
  const d = src.data, channels = src.channels(), { OW, OH } = m;
  const margins = [];
  for (let side = 0; side < 4; side++) {
    const samples = [];
    let outside = 0;
    for (let j = 2; j <= 48; j++) {
      const t = j / 50;
      let wood = 0;
      for (let k = -2; k < 125; k++) {
        const v = k / 1000;
        const x = side === 1 ? 1 - v : side === 3 ? v : t;
        const y = side === 0 ? v : side === 2 ? 1 - v : t;
        const p = m.map(x * OW, y * OH);
        const a = Math.round(p.x), b = Math.round(p.y);
        if (a < 0 || b < 0 || a >= src.cols || b >= src.rows) break;
        const idx = (b * src.cols + a) * channels;
        const r = d[idx], g = d[idx+1], blue = d[idx+2];
        if (r-blue > 40 && g-blue > 14 && r >= g) {
          if (k === -2) outside++;
          wood++;
        }
        if (g > 90 && Math.abs(r-blue) < 28) {
          if (k >= 3 && wood > .72 * k) samples.push([t,v]);
          break;
        }
      }
    }
    let offset = () => 0;
    if (samples.length >= 15 && outside >= 12) {
      const { pos, slope, mid, bend } = fitLine(samples);
      if (bend < .005 && Math.abs(slope) < .12 && pos > .008) {
        // 未观测部分只允许短距离外推，避免一个角的木纹决定整条边。
        const lo = samples[0][0] - .12, hi = samples[samples.length-1][0] + .12;
        offset = t => clamp(pos + slope * (clamp(t, lo, hi) - mid) - .004, 0, .12);
      }
    }
    margins.push([offset(0), offset(1)]);
  }
  const [top, right, bottom, left] = margins;
  if (!margins.some(edge => edge.some(Boolean))) return null;
  const point = (x, y) => m.map(x * OW, y * OH);
  return [point(left[0], top[0]), point(1-right[0], top[1]),
    point(1-right[1], 1-bottom[1]), point(left[1], 1-bottom[0])];
}

export async function chooseGeometry(cv, src, plane, getCurve, info) {
  const flat = previewGeometry(cv, src, plane, false, {});
  info.geometry = { flat: metrics(flat) };
  if (flat.cover) {
    const { title, logo, ratio } = flat.cover;
    const mapper = coverMapper(plane, flat.cover);
    const after = previewGeometry(cv, src, mapper, false, { prior: flat.cover }).cover;
    if (after && Math.abs(after.title.top-title.top)<flat.cover.h*.025 &&
        after.title.amp < Math.max(3, title.amp*.55) &&
        (!after.logo || after.logo.amp <= (logo?.amp || 0) + 1)) {
      info.geometry.caption = [title.amp,after.title.amp];
      if (ratio && after.ratio && Math.abs(ratio-after.ratio)<.01) info.geometry.ring = ratio;
      return {mapper, how:'图文拉正'};
    }
  }
  const preservesText = g => g.text >= flat.text * .6 &&
    (flat.text < 3 || g.wordBend <= flat.wordBend + .12);
  const preservesGrid = g => g.horiz.length >= flat.horiz.length * .7 &&
    g.vert.length >= flat.vert.length * .7 && g.shortH.length >= flat.shortH.length * .6 &&
    g.shortV.length >= flat.shortV.length * .6;
  let best = { mapper: plane, how: '透视' }, score = flat;
  if (flat.count) {
    let trial = guidedPlane(plane, flat);
    let after = previewGeometry(cv, src, trial);
    const frame = flat.frame || flat.rotated;
    const next = flat.frame ? after.frame : after.rotated;
    if (frame) {
      info.geometry.frame = [frame.slope, next?.slope ?? null];
      if (!next || Math.abs(next.slope) >= Math.abs(frame.slope)*.8) {
        trial = guidedPlane(plane, { ...flat, frame:null, rotated:null });
        after = previewGeometry(cv, src, trial);
      }
    }
    info.geometry.corrected = metrics(after);
    const improvesBody = after.bend < flat.bend * .88 && flat.bend > .1;
    const improvesBorder = flat.borderBend > .2 && after.borderBend < flat.borderBend * .72 &&
      after.bend <= flat.bend + .06;
    if (flat.outer.length) info.geometry.border = [flat.borderBend, after.borderBend];
    const keepsBorders = !flat.outer.length || (after.outer.length >= flat.outer.length &&
      after.borderBend <= flat.borderBend + .12);
    const improvesFrame = frame && next && Math.abs(frame.slope) > .008 &&
      Math.abs(next.slope) < Math.abs(frame.slope)*.55 && after.bend <= flat.bend+.06;
    if (preservesGrid(after) && preservesText(after) && keepsBorders &&
        (improvesBody || improvesBorder || improvesFrame)) {
      best = { mapper: trial, how: '表格拉正' };
      score = after;
    }
    // 规则表格已经平直时跳过模型，尤其避免连拍时重复推理。
    if (score.count >= 5 && score.bend < .25 && score.borderBend < .25 &&
        score.wordBend < .65 && flat.touches < 3) return best;
  }
  const curve = await getCurve();
  if (!curve) return best;
  const curved = previewGeometry(cv, src, curve, true);
  info.geometry.curve = metrics(curved);
  if (!preservesText(curved)) return best;
  const clearer = curved.text >= Math.max(3, flat.text * .75) &&
    (curved.wordBend < flat.wordBend * .84 || (flat.text < 3 && curved.text > flat.text + 3));
  if (!clearer && flat.touches >= 8 && curved.red < flat.red * .90) return best;
  const stamp = flat.touches >= 8 && (curved.red > flat.red * 1.05 ||
    (curved.red >= flat.red * .98 && curved.touches < flat.touches * .72));
  const better = flat.count
    ? (preservesGrid(curved) && curved.bend < score.bend * .72) ||
      (curved.count >= flat.count * .8 && curved.bend < score.bend && clearer && curved.wordBend < flat.wordBend * .65)
    : clearer || stamp || (curved.count >= 4 && curved.bend < 1.1);
  return better ? { mapper: curve, how: '展平' } : best;
}
