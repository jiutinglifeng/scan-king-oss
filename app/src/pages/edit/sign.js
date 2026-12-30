// 手写签名（视图层 renderjs 里用，直接操作 DOM）：
//   openSignPad(saved, done)：全屏签名板，done({ dataUrl }) 新签的透明 PNG，或 done({ url }) 选了已保存的，取消时 done(null)
//   openPlacer(pageSrc, signSrc, done)：把签名放到页面上，拖动移动、拖右下角缩放，done({ x, y, w, h }) 为 0～1 相对坐标

const css = (el, s) => { el.style.cssText = s; return el; };
function mk(tag, style, text) {
  const e = document.createElement(tag);
  if (style) e.style.cssText = style;
  if (text) e.textContent = text;
  return e;
}
const BTN = 'padding:9px 16px;border-radius:18px;font-size:15px;border:none;';

export function openSignPad(saved, done) {
  const root = mk('div', 'position:fixed;left:0;top:0;right:0;bottom:0;background:#fff;z-index:9999;display:flex;flex-direction:column;font-family:sans-serif;');
  const top = mk('div', 'display:flex;align-items:center;padding:calc(env(safe-area-inset-top) + 34px) 12px 8px;gap:10px;');
  const title = mk('div', 'flex:1;font-size:16px;font-weight:700;color:#1f2329', '手写签名');
  const cancel = mk('button', BTN + 'background:#f0f1f3;color:#1f2329', '取消');
  const ok = mk('button', BTN + 'background:#2f6bff;color:#fff;font-weight:600', '使用');
  top.append(title, cancel, ok);

  // 已保存的签名
  const savedRow = mk('div', 'display:flex;gap:10px;overflow-x:auto;padding:4px 12px 8px;min-height:0');
  if (saved && saved.length) {
    savedRow.appendChild(mk('div', 'font-size:12px;color:#8f959e;align-self:center;white-space:nowrap', '常用：'));
    for (const s of saved) {
      const b = mk('div', 'flex:none;width:96px;height:48px;border:1px solid #e3e5e8;border-radius:8px;background:#fafbfc center/contain no-repeat;');
      b.style.backgroundImage = `url("${s.src}")`;
      b.onclick = () => { root.remove(); done({ url: s.url }); };
      savedRow.appendChild(b);
    }
  }

  const area = mk('div', 'flex:1;position:relative;margin:0 12px;border:1.5px dashed #cfd3d9;border-radius:12px;background:#fcfcfd;overflow:hidden');
  const hint = mk('div', 'position:absolute;left:0;right:0;top:45%;text-align:center;color:#c2c6cc;font-size:20px;pointer-events:none', '在这里签名');
  const line = mk('div', 'position:absolute;left:8%;right:8%;bottom:30%;border-bottom:1px solid #e3e5e8;pointer-events:none');
  const cvs = css(document.createElement('canvas'), 'position:absolute;left:0;top:0;width:100%;height:100%;touch-action:none');
  area.append(hint, line, cvs);

  const bar = mk('div', 'display:flex;align-items:center;gap:14px;padding:12px 16px calc(14px + env(safe-area-inset-bottom));');
  const colors = ['#111111', '#1a3fbf', '#d62828'];
  let color = colors[0];
  const dots = colors.map((c) => {
    const d = mk('div', `width:28px;height:28px;border-radius:14px;background:${c};border:3px solid #fff;box-shadow:0 0 0 1px #d0d3d8`);
    d.onclick = () => { color = c; dots.forEach((x) => (x.style.boxShadow = '0 0 0 1px #d0d3d8')); d.style.boxShadow = '0 0 0 2px #2f6bff'; };
    return d;
  });
  dots[0].style.boxShadow = '0 0 0 2px #2f6bff';
  const sizes = [{ n: '细', w: 3 }, { n: '中', w: 5 }, { n: '粗', w: 8 }];
  let width = 5;
  const sizeBtns = sizes.map((s) => {
    const b = mk('div', 'font-size:13px;padding:5px 10px;border-radius:12px;background:#f0f1f3;color:#646a73', s.n);
    b.onclick = () => { width = s.w; sizeBtns.forEach((x) => { x.style.background = '#f0f1f3'; x.style.color = '#646a73'; }); b.style.background = '#eaf0ff'; b.style.color = '#2f6bff'; };
    return b;
  });
  sizeBtns[1].style.background = '#eaf0ff'; sizeBtns[1].style.color = '#2f6bff';
  const clear = mk('div', 'margin-left:auto;font-size:14px;color:#646a73;padding:6px 10px;white-space:nowrap', '清除');
  bar.append(...dots, mk('div', 'width:8px'), ...sizeBtns, clear);
  root.append(top, savedRow, area, bar);
  document.body.appendChild(root);

  const dpr = window.devicePixelRatio || 1;
  cvs.width = Math.round(area.clientWidth * dpr);
  cvs.height = Math.round(area.clientHeight * dpr);
  const ctx = cvs.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let drawing = false, last = null, lastMid = null, used = false;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const pos = (e) => {
    const t = (e.touches && e.touches[0]) || e;
    const r = cvs.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top, t: performance.now() };
  };
  const grow = (p) => { box.x0 = Math.min(box.x0, p.x); box.y0 = Math.min(box.y0, p.y); box.x1 = Math.max(box.x1, p.x); box.y1 = Math.max(box.y1, p.y); };
  const down = (e) => { e.preventDefault(); drawing = true; last = pos(e); lastMid = last; hint.style.display = 'none'; used = true; grow(last);
    ctx.beginPath(); ctx.fillStyle = color; ctx.arc(last.x, last.y, width / 2, 0, Math.PI * 2); ctx.fill(); };
  const move = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = pos(e);
    const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
    // 越快越细，像真笔
    const v = Math.hypot(p.x - last.x, p.y - last.y) / Math.max(1, p.t - last.t);
    ctx.lineWidth = Math.max(width * 0.55, width * (1.15 - Math.min(0.6, v * 0.25)));
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(lastMid.x, lastMid.y);
    ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y);
    ctx.stroke();
    last = p; lastMid = mid; grow(p);
  };
  const up = () => { drawing = false; };
  cvs.addEventListener('touchstart', down, { passive: false });
  cvs.addEventListener('touchmove', move, { passive: false });
  cvs.addEventListener('touchend', up);
  cvs.addEventListener('mousedown', down);
  cvs.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  clear.onclick = () => { ctx.clearRect(0, 0, cvs.width, cvs.height); used = false; hint.style.display = ''; box.x0 = box.y0 = Infinity; box.x1 = box.y1 = -Infinity; };
  cancel.onclick = () => { root.remove(); done(null); };
  ok.onclick = () => {
    if (!used) return;
    // 裁到笔迹范围（留一点边）
    const pad = 12;
    const x0 = Math.max(0, (box.x0 - pad) * dpr), y0 = Math.max(0, (box.y0 - pad) * dpr);
    const x1 = Math.min(cvs.width, (box.x1 + pad) * dpr), y1 = Math.min(cvs.height, (box.y1 + pad) * dpr);
    const out = document.createElement('canvas');
    out.width = Math.round(x1 - x0); out.height = Math.round(y1 - y0);
    out.getContext('2d').drawImage(cvs, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    root.remove();
    done({ dataUrl: out.toDataURL('image/png') });
  };
}

export function openPlacer(pageSrc, signSrc, done) {
  const root = mk('div', 'position:fixed;left:0;top:0;right:0;bottom:0;background:#15171a;z-index:9999;display:flex;flex-direction:column;font-family:sans-serif;');
  const top = mk('div', 'display:flex;align-items:center;padding:calc(env(safe-area-inset-top) + 34px) 12px 8px;gap:10px;');
  const title = mk('div', 'flex:1;font-size:15px;color:#fff', '拖动签名到合适位置，拖右下角调大小');
  const cancel = mk('button', BTN + 'background:rgba(255,255,255,0.12);color:#fff', '取消');
  const ok = mk('button', BTN + 'background:#2f6bff;color:#fff;font-weight:600', '确定');
  top.append(title, cancel, ok);
  const area = mk('div', 'flex:1;position:relative;margin:8px 12px calc(20px + env(safe-area-inset-bottom));');
  const page = mk('img', 'position:absolute;box-shadow:0 4px 18px rgba(0,0,0,0.4);background:#fff');
  const sign = mk('div', 'position:absolute;border:1.5px dashed #2f6bff;box-sizing:border-box;touch-action:none');
  const signImg = mk('img', 'width:100%;height:100%;pointer-events:none;display:block');
  const handle = mk('div', 'position:absolute;right:-13px;bottom:-13px;width:26px;height:26px;border-radius:13px;background:#2f6bff;border:2px solid #fff;touch-action:none');
  sign.append(signImg, handle);
  area.append(page, sign);
  root.append(top, area);
  document.body.appendChild(root);

  let L = null; // 页面在屏幕上的位置
  let st = null; // 签名框 { x, y, w, h }（相对页面的 0～1）
  let ratio = 0.4; // 签名高/宽
  const apply = () => {
    sign.style.left = L.x + st.x * L.w + 'px';
    sign.style.top = L.y + st.y * L.h + 'px';
    sign.style.width = st.w * L.w + 'px';
    sign.style.height = st.h * L.h + 'px';
  };
  const layout = () => {
    const W = area.clientWidth, H = area.clientHeight;
    const s = Math.min(W / page.naturalWidth, H / page.naturalHeight);
    L = { w: page.naturalWidth * s, h: page.naturalHeight * s };
    L.x = (W - L.w) / 2; L.y = (H - L.h) / 2;
    css(page, `position:absolute;left:${L.x}px;top:${L.y}px;width:${L.w}px;height:${L.h}px;box-shadow:0 4px 18px rgba(0,0,0,0.4);background:#fff`);
    if (!st) {
      const w = 0.32;
      const h = (w * L.w * ratio) / L.h;
      st = { x: 0.6, y: Math.min(0.85, 0.8 - h / 2), w, h };
    }
    apply();
  };
  let loaded = 0;
  const ready = () => { if (++loaded === 2) { ratio = signImg.naturalHeight / signImg.naturalWidth; layout(); } };
  page.onload = ready;
  signImg.onload = ready;
  page.src = pageSrc;
  signImg.src = signSrc;

  let mode = null, start = null, st0 = null;
  const pt = (e) => { const t = (e.touches && e.touches[0]) || e; return { x: t.clientX, y: t.clientY }; };
  const onDown = (m) => (e) => { e.preventDefault(); e.stopPropagation(); mode = m; start = pt(e); st0 = { ...st }; };
  sign.addEventListener('touchstart', onDown('move'), { passive: false });
  handle.addEventListener('touchstart', onDown('size'), { passive: false });
  sign.addEventListener('mousedown', onDown('move'));
  handle.addEventListener('mousedown', onDown('size'));
  const onMove = (e) => {
    if (!mode) return;
    e.preventDefault();
    const p = pt(e);
    const dx = (p.x - start.x) / L.w, dy = (p.y - start.y) / L.h;
    if (mode === 'move') {
      st.x = Math.min(1 - st.w, Math.max(0, st0.x + dx));
      st.y = Math.min(1 - st.h, Math.max(0, st0.y + dy));
    } else {
      const w = Math.min(1 - st0.x, Math.max(0.06, st0.w + dx));
      st.w = w;
      st.h = Math.min(1 - st0.y, (w * L.w * ratio) / L.h);
    }
    apply();
  };
  const onUp = () => { mode = null; };
  root.addEventListener('touchmove', onMove, { passive: false });
  root.addEventListener('touchend', onUp);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  cancel.onclick = () => { root.remove(); done(null); };
  ok.onclick = () => { root.remove(); done(st ? { ...st } : null); };
}
