// 把若干张 JPEG 拼成一个多页 PDF。纯 JS，不依赖 DOM，逻辑层、视图层、Node 里都能跑。
// PDF 允许把 JPEG 原样嵌进去（DCTDecode），所以不需要重新编码，也不需要第三方库。
//
// 用法：makePdf([{ jpeg: Uint8Array, width, height, gray?, paper? }, ...], { page, margin, dpi }) → Uint8Array
//   page='auto'（默认）：识别出纸张的页按那种纸、铺满；没识别出的按 A4 摆放（加边距、居中）
//   page='A4' 等：每页都是这种纸，横图自动用横向，图片按比例缩放居中
//   page='image'：页面尺寸等于图片在 dpi 下的物理尺寸
//   margin：边距（毫米），只对按纸张摆放的页有效
import { PAPERS, mm2pt } from '../cv/paper.js';

function enc(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function paperPt(key, land) {
  const p = PAPERS[key] || PAPERS.A4;
  const w = mm2pt(p.w), h = mm2pt(p.h);
  return land ? { pw: h, ph: w } : { pw: w, ph: h };
}

/** 一页的版面：页面尺寸和图片位置（单位：点） */
export function layout(im, mode, marginMm, dpi) {
  const land = im.width > im.height;
  if (mode === 'image') {
    const pw = (im.width / dpi) * 72, ph = (im.height / dpi) * 72;
    return { pw, ph, dw: pw, dh: ph, dx: 0, dy: 0 };
  }
  let key = mode, m = mm2pt(marginMm || 0);
  if (mode === 'auto') {
    if (im.paper && PAPERS[im.paper]) m = 0; // 已经按纸张比例调过，直接铺满
    key = im.paper && PAPERS[im.paper] ? im.paper : 'A4';
    if (!im.paper) m = Math.max(m, mm2pt(8));
  }
  const { pw, ph } = paperPt(key, land);
  const s = Math.min((pw - 2 * m) / im.width, (ph - 2 * m) / im.height);
  const dw = im.width * s, dh = im.height * s;
  return { pw, ph, dw, dh, dx: (pw - dw) / 2, dy: (ph - dh) / 2 };
}

export function makePdf(images, opts = {}) {
  const mode = opts.page === 'A4' && opts.legacy ? 'A4' : opts.page || 'auto';
  const dpi = opts.dpi || 200;
  const chunks = [];
  let size = 0;
  const offsets = [];
  const push = (u8) => { chunks.push(u8); size += u8.length; };
  const obj = (n, body) => { offsets[n] = size; push(enc(`${n} 0 obj\n`)); for (const b of [].concat(body)) push(typeof b === 'string' ? enc(b) : b); push(enc('\nendobj\n')); };

  push(enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  // 对象编号：1 目录，2 页树，之后每页 3 个对象（页面、内容流、图片），最后是文档信息
  const n = images.length;
  const pageIds = images.map((_, i) => 3 + i * 3);
  const infoId = 3 + n * 3;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>`);
  images.forEach((im, i) => {
    const pid = pageIds[i], cid = pid + 1, iid = pid + 2;
    const L = layout(im, mode, opts.margin, dpi);
    const f = (v) => v.toFixed(2);
    const content = `q ${f(L.dw)} 0 0 ${f(L.dh)} ${f(L.dx)} ${f(L.dy)} cm /Im0 Do Q`;
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(L.pw)} ${f(L.ph)}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`);
    obj(cid, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    obj(iid, [
      `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /${im.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`,
      im.jpeg,
      '\nendstream',
    ]);
  });
  obj(infoId, '<< /Producer (scan-king) /Creator (scan-king) >>');
  const xref = size;
  const total = infoId + 1;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(enc(x));
  push(enc(`trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));

  const out = new Uint8Array(size);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

/** 从 JPEG 文件头里读宽高（扫描 SOF 段），省得调用方另外传 */
export function jpegSize(u8) {
  let i = 2;
  while (i < u8.length) {
    if (u8[i] !== 0xff) { i++; continue; }
    const m = u8[i + 1];
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: (u8[i + 5] << 8) | u8[i + 6], width: (u8[i + 7] << 8) | u8[i + 8], gray: u8[i + 9] === 1 };
    }
    i += 2 + len;
  }
  return null;
}

/** base64 ↔ Uint8Array（逻辑层没有 atob 时也能用） */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64I = (() => { const t = new Int16Array(256).fill(-1); for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i; return t; })();
export function b64ToBytes(s) {
  s = s.replace(/[^A-Za-z0-9+/]/g, '');
  const n = Math.floor((s.length * 3) / 4);
  const out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const a = B64I[s.charCodeAt(i)], b = B64I[s.charCodeAt(i + 1)], c = B64I[s.charCodeAt(i + 2)], d = B64I[s.charCodeAt(i + 3)];
    const v = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    if (o < n) out[o++] = (v >> 16) & 255;
    if (c >= 0 && o < n) out[o++] = (v >> 8) & 255;
    if (d >= 0 && o < n) out[o++] = v & 255;
  }
  return out.subarray(0, o);
}
export function bytesToB64(u8) {
  let s = '';
  let i = 0;
  for (; i + 2 < u8.length; i += 3) {
    const v = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
    s += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
  }
  if (i < u8.length) {
    const v = (u8[i] << 16) | ((i + 1 < u8.length ? u8[i + 1] : 0) << 8);
    s += B64[v >> 18] + B64[(v >> 12) & 63] + (i + 1 < u8.length ? B64[(v >> 6) & 63] : '=') + '=';
  }
  return s;
}
