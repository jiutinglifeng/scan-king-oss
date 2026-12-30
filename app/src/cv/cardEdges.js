// 圆角卡片的边缘复核。沿粗框法线在原图上稀疏采样，不创建整幅中间图。
// 四角始终取相邻直边延长线的交点，不把圆角上的像素当顶点。
const N = 48;
const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

function distance(data, i, j) {
  const r = data[i] - data[j], g = data[i + 1] - data[j + 1], b = data[i + 2] - data[j + 2];
  return Math.sqrt((r * r + g * g + b * b) / 3);
}

// 在每条法线上找内外颜色持续不同的跃变。窄条印刷线的两侧颜色接近，降权。
function samples(img, a, b, side) {
  const { data, cols: w, rows: h } = img, ch = img.channels();
  const dx = b.x - a.x, dy = b.y - a.y, len = length(a, b);
  const nx = -dy / len, ny = dx / len;
  const radius = Math.ceil(side * 0.085), step = Math.max(3, Math.round(side * 0.006));
  const reach = Math.max(10, Math.round(side * 0.038));
  const pad = radius + reach, idx = new Int32Array(2 * pad + 1), points = [];
  for (let k = 0; k < N; k++) {
    const t = 0.1 + 0.8 * (k + 0.5) / N;
    const x = a.x + t * dx, y = a.y + t * dy;
    for (let i = -pad; i <= pad; i++) {
      const u = Math.round(x + i * nx), v = Math.round(y + i * ny);
      idx[i + pad] = u < 0 || v < 0 || u >= w || v >= h ? -1 : (v * w + u) * ch;
    }
    let peak = 0, pos = 0;
    for (let j = reach; j <= pad + radius; j++) {
      if (idx[j - step] < 0 || idx[j + step] < 0) continue;
      const wide = distance(data, idx[j - step], idx[j + step]);
      if (wide < 10) continue;
      const local = distance(data, idx[j - 1], idx[j + 1]);
      const score = (Math.min(local, wide) + 0.4 * wide) / (1 + 0.6 * Math.abs(j - pad) / radius);
      if (score <= peak || local < wide * 0.32) continue;
      // 若短距离内颜色又回到跃变前的值，通常是装饰框的两条平行边。
      let stripe = false, prevIn = false, prevOut = false;
      for (let d = step + 1; d <= reach; d++) {
        const backIn = idx[j + d] >= 0 && distance(data, idx[j - step], idx[j + d]) < 0.35 * wide;
        const backOut = idx[j - d] >= 0 && distance(data, idx[j + step], idx[j - d]) < 0.35 * wide;
        if ((backIn && prevIn) || (backOut && prevOut)) {
          stripe = true;
          break;
        }
        prevIn = backIn;
        prevOut = backOut;
      }
      if (!stripe) { peak = score; pos = j - pad; }
    }
    if (peak >= 11) points.push({ t, pos });
  }
  return { points, nx, ny };
}

// 直线写成法向位移 pos = m*t + c。先找横跨两端的共识，再用内点做最小二乘。
function fit(points, side) {
  if (points.length < N * 0.6) return null;
  const tol = Math.max(1.6, side * 0.0025);
  let best = 0, m = 0, c = 0;
  for (const p of points) {
    for (const q of points) {
      if (q.t - p.t < 0.38) continue;
      const slope = (q.pos - p.pos) / (q.t - p.t), base = p.pos - slope * p.t;
      let score = 0;
      for (const r of points) {
        const e = Math.abs(r.pos - base - r.t * slope);
        if (e < tol) score += 1 - 0.5 * e / tol;
      }
      if (score > best) { best = score; m = slope; c = base; }
    }
  }
  let n = 0, x = 0, y = 0, xx = 0, xy = 0, left = 0, right = 0;
  for (const { t, pos } of points) {
    if (Math.abs(pos - c - m * t) >= tol) continue;
    n++; x += t; y += pos; xx += t * t; xy += t * pos;
    if (t < 0.35) left++;
    if (t > 0.65) right++;
  }
  if (n < N * 0.6 || left < 6 || right < 6) return null;
  m = (n * xy - x * y) / (n * xx - x * x);
  c = (y - m * x) / n;
  return { m, c };
}

function edgeLine(img, a, b, side) {
  const { points, nx, ny } = samples(img, a, b, side);
  const line = fit(points, side);
  if (!line) return null;
  const { m, c } = line;
  const x = a.x + nx * c, y = a.y + ny * c;
  const dx = b.x - a.x + nx * m, dy = b.y - a.y + ny * m;
  return { x, y, dx, dy };
}

function intersect(a, b) {
  const det = a.dx * b.dy - a.dy * b.dx;
  if (det < 0.5 * Math.hypot(a.dx, a.dy) * Math.hypot(b.dx, b.dy)) return null;
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det;
  return { x: a.x + t * a.dx, y: a.y + t * a.dy };
}

export function refineCardEdges(img, quad, trace = false) {
  const sides = quad.map((p, i) => length(p, quad[(i + 1) % 4]));
  const side = Math.min(...sides);
  if (side < 120 || Math.max(...sides) > 2.6 * side || img.channels() < 3) return null;
  const lines = quad.map((p, i) => (trace ? traceSide : edgeLine)(img, p, quad[(i + 1) % 4], side));
  if (lines.some(l => !l)) return null;
  const fitted = trace ? lines.map(l => polish(img, l, side)) : lines;
  const q = fitted.map((l, i) => intersect(fitted[(i + 3) % 4], l));
  if (q.some((p, i) => !p || p.x < 0 || p.y < 0 || p.x >= img.cols || p.y >= img.rows ||
      length(p, quad[i]) > side * (trace ? 0.15 : 0.095))) return null;
  return q;
}

// 拉正后复查四条边的内侧窄带。连续出现色差时让用户核对，不自动抹掉卡面内容。
export function cardNeedsReview(rgb) {
  const { cols: w, rows: h, data } = rgb;
  const depth = Math.min(64, Math.round(Math.min(w, h) * 0.06));
  for (const [start, along, inward, span] of [
    [0, 1, w, w], [w - 1, w, -1, h], [(h - 1) * w, 1, -w, w], [0, w, 1, h],
  ]) {
    let run = 0;
    for (let k = 0; k < N; k++) {
      const i = 3 * (start + along * Math.floor(span * (0.1 + 0.8 * k / N)));
      let hit = false;
      for (let j = 1; j <= depth; j++) {
        const u = i + 3 * inward * j, v = u + 3 * inward * 4;
        if (distance(data, i, u) < 14 && distance(data, u, v) > 30 && distance(data, i, v) > 32) {
          hit = true;
          break;
        }
      }
      run = hit ? run + 1 : 0;
      if (run >= 16) return true;
    }
  }
  return false;
}

// 网格、文字、键盘的局部梯度常强于卡边。对整条边的两端位移投票，
// 要求同一条线穿过多数采样点。先粗搜，再在原图上缩小搜索半径。
function traceSide(img, a, b, side) {
  const { data, cols: w, rows: h } = img, ch = img.channels();
  const dx = b.x-a.x, dy = b.y-a.y, len = length(a,b);
  const nx = -dy/len, ny = dx/len;
  const radius = Math.ceil(0.115*side), stride = Math.max(2, Math.round(side*0.003));
  const width = 2*radius+1;
  const scores = new Float32Array(N*width);
  const idx = new Int32Array(width+2*stride);
  for (let k=0; k<N; k++) {
    const t = 0.1+0.8*(k+0.5)/N;
    const x = a.x+dx*t, y = a.y+dy*t;
    for (let j=0; j<idx.length; j++) {
      const u = Math.round(x+nx*(j-radius-stride)), v = Math.round(y+ny*(j-radius-stride));
      idx[j] = u<0 || v<0 || u>=w || v>=h ? -1 : (u+v*w)*ch;
    }
    for (let j=0; j<width; j++) {
      if (idx[j]<0 || idx[j+2*stride]<0) continue;
      const wide = distance(data,idx[j],idx[j+2*stride]);
      const fine = distance(data,idx[j+stride-1],idx[j+stride+1]);
      scores[k*width+j] = Math.min(1,(0.65*wide+0.35*fine)/32);
    }
  }
  let left=0, right=0, best=-1;
  for (let step=Math.max(2,Math.round(radius/26)); ; step=Math.max(1,Math.floor(step/2))) {
    const range=best<0 ? radius : step*4;
    const l=left, r=right;
    for(let i=Math.max(-radius,l-range);i<=Math.min(radius,l+range);i+=step) {
      for(let j=Math.max(-radius,r-range);j<=Math.min(radius,r+range);j+=step) {
        let sum=0;
        for(let k=0;k<N;k++) {
          const t=0.1+0.8*(k+0.5)/N;
          sum+=scores[k*width+radius+Math.round(i+(j-i)*t)];
        }
        const score=sum/N/(1+0.12*(Math.abs(i)+Math.abs(j))/radius);
        if(score>best){best=score;left=i;right=j;}
      }
    }
    if(step===1) break;
  }
  const points=[];
  for(let k=0;k<N;k++) {
    const t=0.1+0.8*(k+0.5)/N, mid=left+(right-left)*t;
    let max=0, pos=0;
    for(let j=Math.round(mid)-stride;j<=Math.round(mid)+stride;j++) {
      if(Math.abs(j)>radius) continue;
      const score=scores[k*width+radius+j]/(1+0.1*Math.abs(j-mid));
      if(score>max){max=score;pos=j;}
    }
    if(max>0.21) points.push({t,pos});
  }
  const line=fit(points,side);
  if(!line || best<0.30) return null;
  const {m,c}=line;
  return {x:a.x+nx*c,y:a.y+ny*c,dx:dx+nx*m,dy:dy+ny*m,score:best};
}

// 对连续边缘按相邻像素的平均色差找峰值，避免在高反差边缘的宽平台上任取一点。
function polish(img, line, side) {
  const { data, cols: w, rows: h } = img, ch = img.channels();
  const { x, y, dx, dy } = line, len = Math.hypot(dx,dy);
  const nx = -dy/len, ny = dx/len;
  const rad = Math.ceil(side*0.014), gap = Math.max(2, Math.round(side*0.003));
  const samples = [], pad = rad+gap;
  const indexes = new Int32Array(pad*2+1);
  for (let k=0; k<N; k++) {
    const t = 0.1+0.8*(k+0.5)/N;
    for (let d=-pad; d<=pad; d++) {
      const u = Math.round(x+t*dx+nx*d), v = Math.round(y+t*dy+ny*d);
      indexes[d+pad] = u<0 || v<0 || u>=w || v>=h ? -1 : (v*w+u)*ch;
    }
    let peak=0, pos=0;
    for (let d=-rad; d<=rad; d++) {
      const j=d+pad;
      if (indexes[j-gap]<0 || indexes[j+gap]<0) continue;
      let score=0;
      for(let r=1;r<=gap;r++) score+=distance(data,indexes[j-r],indexes[j+r]);
      score/=gap*(1+0.6*Math.abs(d)/rad);
      if(score>peak){peak=score;pos=d;}
    }
    if(peak>6) samples.push({t,pos});
  }
  const fitLine = fit(samples,side);
  if(!fitLine) return line;
  const {m,c}=fitLine;
  return {x:x+nx*c,y:y+ny*c,dx:dx+nx*m,dy:dy+ny*m};
}
