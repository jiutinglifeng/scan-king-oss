// 拖角裁剪界面（视图层 renderjs 里用，直接操作 DOM 和画布，拖动不经过逻辑层，跟手）。
// 四个角可拖，四条边的中点也可拖（整条边平移）；拖动时左上或右上出现放大镜。
// 四角用 0～1 的相对坐标，顺序：左上、右上、右下、左下。

const PAD = 28; // 图片四周留白（CSS 像素），角点拖到边上也够得着
const HIT = 34; // 手指命中半径

function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) < 1e-9) return false;
    if (!sign) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

export class Cropper {
  constructor(container, onChange) {
    this.box = container;
    this.onChange = onChange;
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;touch-action:none';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.img = null;
    this.quad = null;
    this.drag = -1;
    this.finger = null;
    this._bind();
  }

  setImage(imgCanvas, quad) {
    this.corner = -1;
    this.img = imgCanvas;
    this.quad = quad.map((p) => ({ x: p.x, y: p.y }));
    this.layout();
    this.draw();
  }

  setQuad(quad) {
    this.quad = quad.map((p) => ({ x: p.x, y: p.y }));
    this.draw();
  }

  inspectCorner() {
    if (!this.img || !this.quad) return;
    this.corner = this.corner === 3 ? -1 : this.corner + 1;
    this.draw();
  }

  isValid() {
    return !!this.quad && convex(this.quad);
  }

  layout() {
    const dpr = window.devicePixelRatio || 1;
    const W = this.box.clientWidth, H = this.box.clientHeight;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.dpr = dpr;
    this.W = W; this.H = H;
    if (!this.img) return;
    const s = Math.min((W - PAD * 2) / this.img.width, (H - PAD * 2) / this.img.height);
    this.s = s;
    this.iw = this.img.width * s; this.ih = this.img.height * s;
    this.ox = (W - this.iw) / 2; this.oy = (H - this.ih) / 2;
  }

  toScreen(p) { return { x: this.ox + p.x * this.iw, y: this.oy + p.y * this.ih }; }
  toNorm(x, y) {
    return { x: Math.min(1, Math.max(0, (x - this.ox) / this.iw)), y: Math.min(1, Math.max(0, (y - this.oy) / this.ih)) };
  }

  draw() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    if (!this.img || !this.quad) return;
    c.drawImage(this.img, this.ox, this.oy, this.iw, this.ih);
    const pts = this.quad.map((p) => this.toScreen(p));
    // 四边形以外压暗
    c.save();
    c.beginPath();
    c.rect(this.ox, this.oy, this.iw, this.ih);
    pts.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p.x, p.y));
    c.closePath();
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.fill('evenodd');
    c.restore();
    const ok = this.isValid();
    const color = ok ? '#2f6bff' : '#f04438';
    c.beginPath();
    pts.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p.x, p.y));
    c.closePath();
    c.lineWidth = 2;
    c.strokeStyle = color;
    c.stroke();
    // 边中点把手
    for (let i = 0; i < 4; i++) {
      const a = pts[i], b = pts[(i + 1) % 4];
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      c.save();
      c.translate(mx, my);
      c.rotate(ang);
      c.fillStyle = '#fff';
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.beginPath();
      if (c.roundRect) c.roundRect(-13, -4, 26, 8, 4); else c.rect(-13, -4, 26, 8);
      c.fill();
      c.stroke();
      c.restore();
    }
    // 角把手
    pts.forEach((p, i) => {
      c.beginPath();
      c.arc(p.x, p.y, this.drag === i ? 13 : 10, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,255,255,0.95)';
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = color;
      c.stroke();
    });
    if (this.drag >= 0 && this.finger) this.magnifier(this.finger);
    else if (this.corner >= 0) {
      const p = pts[this.corner];
      this.magnifier(p);
      c.fillStyle = '#ffd43b';
      c.beginPath();
      c.arc(p.x, p.y, 6, 0, Math.PI * 2);
      c.fill();
    }
  }

  magnifier(f) {
    const c = this.ctx;
    const R = 58, Z = 2.4;
    const left = f.x > this.W / 2;
    const cx = left ? R + 14 : this.W - R - 14, cy = R + 14;
    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.closePath();
    c.fillStyle = '#000';
    c.fill();
    c.clip();
    // 放大镜里画原图（按图像坐标取样，比屏幕更清楚）
    const n = this.toNorm(f.x, f.y);
    const srcR = R / (this.s * Z);
    const sx = n.x * this.img.width - srcR, sy = n.y * this.img.height - srcR;
    c.drawImage(this.img, sx, sy, srcR * 2, srcR * 2, cx - R, cy - R, R * 2, R * 2);
    // 放大镜里的四边形
    c.translate(cx, cy);
    c.scale(Z, Z);
    c.translate(-f.x, -f.y);
    c.beginPath();
    this.quad.map((p) => this.toScreen(p)).forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](p.x, p.y));
    c.closePath();
    c.lineWidth = 1.2;
    c.strokeStyle = '#2f6bff';
    c.stroke();
    c.restore();
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.lineWidth = 3;
    c.strokeStyle = '#fff';
    c.stroke();
    c.beginPath();
    c.moveTo(cx - 9, cy); c.lineTo(cx + 9, cy); c.moveTo(cx, cy - 9); c.lineTo(cx, cy + 9);
    c.lineWidth = 1.5;
    c.strokeStyle = '#ffd43b';
    c.stroke();
  }

  _pos(e) {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
    const r = this.canvas.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }

  _bind() {
    const down = (e) => {
      if (!this.quad) return;
      const p = this._pos(e);
      const pts = this.quad.map((q) => this.toScreen(q));
      let best = -1, bd = HIT;
      pts.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
      if (best < 0) {
        for (let i = 0; i < 4; i++) {
          const a = pts[i], b = pts[(i + 1) % 4];
          const d = Math.hypot((a.x + b.x) / 2 - p.x, (a.y + b.y) / 2 - p.y);
          if (d < bd) { bd = d; best = 4 + i; }
        }
      }
      if (best < 0) return;
      e.preventDefault();
      this.drag = best;
      this.corner = -1;
      this.start = p;
      this.startQuad = this.quad.map((q) => ({ ...q }));
      this.finger = p;
      this.draw();
    };
    const move = (e) => {
      if (this.drag < 0) return;
      e.preventDefault();
      const p = this._pos(e);
      if (this.drag < 4) {
        this.quad[this.drag] = this.toNorm(p.x, p.y);
        this.finger = this.toScreen(this.quad[this.drag]);
      } else {
        // 整条边沿法线方向平移
        const i = this.drag - 4, j = (i + 1) % 4;
        const a = this.toScreen(this.startQuad[i]), b = this.toScreen(this.startQuad[j]);
        const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1;
        const nx = -ey / len, ny = ex / len;
        const d = (p.x - this.start.x) * nx + (p.y - this.start.y) * ny;
        this.quad[i] = this.toNorm(a.x + nx * d, a.y + ny * d);
        this.quad[j] = this.toNorm(b.x + nx * d, b.y + ny * d);
        this.finger = { x: (a.x + b.x) / 2 + nx * d, y: (a.y + b.y) / 2 + ny * d };
      }
      this.draw();
    };
    const up = () => {
      if (this.drag < 0) return;
      this.drag = -1;
      this.finger = null;
      this.draw();
      this.onChange && this.onChange(this.quad.map((q) => ({ ...q })), this.isValid());
    };
    this.canvas.addEventListener('touchstart', down, { passive: false });
    this.canvas.addEventListener('touchmove', move, { passive: false });
    this.canvas.addEventListener('touchend', up);
    this.canvas.addEventListener('touchcancel', up);
    this.canvas.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }
}
