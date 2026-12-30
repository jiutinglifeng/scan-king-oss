// 在展平后的实际像素上复查四边。只改与背景相连的空白边，不移动正文。
// 颜色按 RGB 读取。用原照片框外的样本区分纸边阴影、深色桌面和印刷线。
function outside(src, quad, side) {
  const a = quad[side], b = quad[(side + 1) % 4];
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = src.data, c = src.channels();
  const samples = [];
  let across = 0;
  for (let i = 1; i < 40; i++) {
    const x = Math.round(a.x + dx * i / 40 + dy * 0.025);
    const y = Math.round(a.y + dy * i / 40 - dx * 0.025);
    if (x < 0 || y < 0 || x >= src.cols || y >= src.rows) continue;
    const j = (y * src.cols + x) * c;
    samples.push(d[j + 1]);
    // 大面积收边必须在原图纸框附近也有连续木纹，防止裁掉印刷横幅。
    const at = (offset) => {
      const sx = Math.round(a.x + dx * i / 40 + dy * offset);
      const sy = Math.round(a.y + dy * i / 40 - dx * offset);
      return sx >= 0 && sy >= 0 && sx < src.cols && sy < src.rows && wood(d, (sy * src.cols + sx) * c);
    };
    if (at(-0.01) && (at(0) || at(0.005))) across++;
  }
  samples.sort((a, b) => a - b);
  const spread = samples.length >= 30 ? samples[Math.floor(samples.length*.8)] - samples[Math.floor(samples.length*.2)] : 0;
  return { level: samples.length >= 20 ? samples[samples.length >> 1] : null, across, spread };
}

// 红印、蓝笔、黑色笔画均不能作为木纹。宽色带还必须在整边连续且内侧有白纸。
function wood(d, j) {
  return d[j] - d[j + 2] > 42 && d[j + 1] - d[j + 2] > 17 && d[j] >= d[j + 1];
}

// 暗角木纹的绝对色差较低。只放宽窄边检查，不能用它触发整条裁切。
function dimWood(d, j) {
  return d[j+1] < 91 && d[j] >= d[j+1] && d[j] - d[j+2] > 30 && d[j+1] - d[j+2] > 13;
}

function ink(r, g, b) {
  return g < 18 || b - r > 60 || r - g > Math.max(29, (g - b) * 1.5 + 12);
}

function sides(w, h) {
  return [[w, 0, 3, 3*w], [h, 3*(w-1), 3*w, -3],
    [w, 3*(w*h-1), -3, -3*w], [h, 3*w*(h-1), -3*w, 3]];
}

function wideBand(d, [len, start, step, inward], depth) {
  const runs = [];
  let textured = 0;
  for (let i = 2; i < 99; i++) {
    let j = start + Math.floor(len * i / 100) * step;
    let k = 0, count = 0, lowG = 255, highG = 0;
    for (; k < depth * 0.13; k += 2, j += 2 * inward) {
      if (wood(d, j)) {
        count++;
        lowG = Math.min(lowG, d[j+1]);
        highG = Math.max(highG, d[j+1]);
      }
      if (d[j + 1] > 128 && Math.abs(d[j] - d[j + 2]) < 22) break;
    }
    if (k < depth * 0.13 && count > k * 0.36 && k > depth * 0.012) runs.push(k);
    if (highG - lowG > 14) textured++;
  }
  if (runs.length < 96 || textured < 50) return 0;
  runs.sort((a, b) => a - b);
  const low = runs[0], high = runs[runs.length - 1];
  if (high - low > depth * 0.055) return 0;
  // 只去除公共部分，余下的不规则边缘交给逐行检查。
  return Math.max(0, low - 4);
}

// 检查窄带内侧有没有密集线条。满版图案和邻页正文不能用作纸色参照。
function patterned(d, [len, start, step, inward], band) {
  let busy = 0;
  for (let i = 0; i < 100; i++) {
    const base = start + Math.floor(len * (i + 0.5) / 100) * step;
    let sum = 0, square = 0;
    for (let j = 0; j < 16; j++) {
      const g = d[base + Math.round((0.8 + j / 20) * band) * inward + 1];
      sum += g; square += g * g;
    }
    if (square / 16 - (sum / 16) ** 2 > 81) busy++;
  }
  return busy >= 10;
}

function cleanSide(d, [len, start, step, inward], limit, { level: exterior, spread }) {
  const widths = new Uint16Array(len);
  let low = 255, high = 0, count = 0;
  for (let i = 0, base = start; i < len; i++, base += step) {
    const ref = base + inward * limit;
    const g = d[ref+1], cast = d[ref] - d[ref+2];
    if (g < (dimWood(d, base) ? 54 : 76) || cast > 36 || cast < -58 || Math.abs(d[ref] - g) > 27) continue;
    // 逐像素向内，遇到纸、红章、彩色笔迹或疑似黑线就停。
    let k = 0, j = base, peak = 0, warm = 0;
    for (; k < limit - 5; k++, j += inward) {
      const r = d[j], v = d[j+1], b = d[j+2];
      if (ink(r, v, b)) break;
      const tint = r - b - cast;
      const delta = Math.max(g - v, tint);
      if (delta < 12) break;
      peak = Math.max(peak, delta);
      warm = Math.max(warm, tint);
    }
    if (!k || peak < 17) continue;
    // 编织纹的黑白相间背景不能用单个中位灰度代表。仅放宽最窄的三列。
    const textured = spread > 85 && k <= 3 && exterior < g - 35;
    if (!textured && warm < 16 && (exterior == null || exterior > g - 18 || Math.abs(d[base+1] - exterior) > 69)) continue;
    // 纸侧必须连续干净；不跨越字迹，不复制文字或图案。
    let blank = true;
    for (let p = j; p !== j + 5 * inward; p += inward) {
      if (Math.abs(d[p+1] - g) > 22 || Math.abs(d[p] - d[p+2] - cast) > 23) { blank = false; break; }
    }
    if (blank) {
      widths[i] = k;
      low = Math.min(low, d[base+1]); high = Math.max(high, d[base+1]);
      count++;
    }
  }
  // 相邻法线的跳变位置必须一致。孤立污点、装订孔、短笔画不作处理。
  let changed = 0;
  const span = Math.max(18, Math.round(len * 0.012));
  for (let i = 0, base = start; i < len; i++, base += step) {
    const lo = Math.max(0, i - span), hi = Math.min(len, i + span + 1);
    let support = 0, total = 0;
    for (let j = lo; j < hi; j++) if (widths[j]) {
      support++; total += widths[j];
    }
    const hasWood = (wood(d, base) || dimWood(d, base)) && !ink(d[base], d[base+1], d[base+2]);
    const ref = base + limit * inward;
    const faint = !widths[i] && d[base+1] >= d[ref+1]-24 && d[base+1] < d[ref+1] &&
      Math.abs(d[base] - d[base+2] - d[ref] + d[ref+2]) < 10;
    const fine = spread > 85 && high - low > 40 && count > len * .025 &&
      (widths[i] || faint) && widths[i] <= 3 && total <= 3 * support;
    if (!support || (support < (hi - lo) * (fine ? .12 : .32) && !(hasWood && count > len * 0.3))) continue;
    const mean = Math.round(total / support);
    if ((high - low < 10 || count < len * 0.06) && !hasWood && !fine) continue;
    let k = widths[i] && Math.abs(widths[i] - mean) < 5 ? widths[i] : mean;
    if (hasWood && !widths[i]) {
      let p = base;
      for (let x = 0; x < Math.min(limit - 5, mean + 7); x++, p += inward) {
        if (ink(d[p], d[p+1], d[p+2])) break;
        if (d[p+1] > 90 && d[p] - d[p+2] < 24) { k = x; break; }
      }
    }
    // 对局部漏检只清除与相邻位置吻合的背景，不越过笔迹。
    const src = base + (k + 3) * inward, outer = d[base+1];
    if (d[src+1] < (hasWood ? 54 : 75) || d[src] - d[src+1] > 19 || d[src] - d[src+2] > 38 || d[src+2] - d[src] > 60) continue;
    const paper = d[src+1];
    if (!widths[i] && !hasWood && Math.abs(paper - d[base + limit * inward + 1]) > 20) continue;
    // 只取平坦的纸色，避免把栏线或暗字延长到边缘。
    if (Math.abs(d[src + 4 * inward + 1] - paper) > 17 ||
        Math.abs(d[src + 7 * inward + 1] - paper) > 17) continue;
    let p = base;
    for (let x = 0; x < k + 2; x++, p += inward) {
      const r = d[p], g = d[p+1], b = d[p+2];
      if (ink(r, g, b) || (!wood(d, p) && g < outer-48)) break;
      d[p] = d[src]; d[p+1] = d[src+1]; d[p+2] = d[src+2];
      changed++;
    }
  }
  return changed;
}

export function refineMargins(cv, src, quad, rgb, info) {
  const w = rgb.cols, h = rgb.rows;
  if (Math.min(w, h) < 400 || rgb.channels() !== 3) return rgb;
  const edges = sides(w, h);
  const context = edges.map((_, i) => outside(src, quad, i));
  const cuts = edges.map((edge, i) => context[i].across >= 12 ? wideBand(rgb.data, edge, i % 2 ? w : h) : 0);
  const [top, right, bottom, left] = cuts;
  if (cuts.some(Boolean)) {
    const part = rgb.roi(new cv.Rect(left, top, w - left - right, h - top - bottom));
    const out = new cv.Mat();
    try { part.copyTo(out); } finally { part.delete(); }
    rgb.delete();
    rgb = out;
    info.cuts = cuts;
  }
  const band = Math.round(Math.min(rgb.cols, rgb.rows) * 0.024);
  const bounds = sides(rgb.cols, rgb.rows);
  const busy = bounds.map((edge, i) => !cuts[i] && patterned(rgb.data, edge, band));
  if (busy.filter(Boolean).length >= 2) return rgb;
  info.cleaned = bounds.map((edge, i) => busy[i] ? 0 :
    cleanSide(rgb.data, edge, cuts[i] ? 3 * band : band, context[i]));
  return rgb;
}
