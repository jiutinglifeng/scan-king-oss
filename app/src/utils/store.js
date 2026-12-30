// 文档数据和设置（逻辑层用）。元数据存在 uni 的本地存储里，图片文件在 fs.js 管的目录里。
//
// 文档：{ id, name, kind: 'doc'|'card', created, updated, cardType?, pages: [页] }
// 页：{ id, raw, quad, warp, out, thumb, filter, rotate, brightness, contrast, w, h, paper, dewarp }
//   raw：原始照片（重新裁剪时用）；quad：四角（0～1 相对坐标）；warp：拉正后的彩色图（换滤镜时用）；
//   out：成品；thumb：缩略图。证件页另有 parts：[{ raw, quad }]，重新编辑时用。
import { removeDir, remove, listDirs } from './fs.js';
import { session } from './session.js';

const DOCS_KEY = 'sk_docs_v1';
const SET_KEY = 'sk_settings_v1';

export const DEFAULT_SETTINGS = {
  titleOCR: false,
  filter: 'auto', // 默认滤镜
  dewarp: true, // 曲面展平
  textsr: false, // 低清文字修复
  autoRotate: true, // 自动转正
  paperMatch: true, // 匹配纸张比例
  cameraMode: 'inapp', // 拍照方式：inapp App 内取景（实时描边）；system 系统相机（全分辨率原图）
  autoCapture: false, // 取景稳定后自动拍
  grid: true, // 取景网格线
  pdfPage: 'auto', // 导出 PDF 的页面尺寸
  pdfMargin: 0, // 页边距（毫米）
  quality: 'high', // 导出质量：high / medium / small
  watermark: '', // 上次用的水印文字
};

export function getSettings() {
  try { return { ...DEFAULT_SETTINGS, ...(uni.getStorageSync(SET_KEY) || {}) }; } catch (e) { return { ...DEFAULT_SETTINGS }; }
}
export function setSettings(patch) {
  const s = { ...getSettings(), ...patch };
  uni.setStorageSync(SET_KEY, s);
  return s;
}

// 只有确认从未创建索引才能初始化。读取失败时绝不能把空列表写回。
function readDocs() {
  const d = uni.getStorageSync(DOCS_KEY);
  if ((d === '' || d == null) && !uni.getStorageInfoSync().keys.includes(DOCS_KEY)) return [];
  if (!Array.isArray(d) || d.some(doc => !doc || !doc.id || !Array.isArray(doc.pages))) {
    throw new Error('文档索引异常');
  }
  return d;
}
export function listDocs() {
  try { return readDocs(); } catch (e) {
    uni.showToast({ title: '读取文档失败，请重新打开应用', icon: 'none' });
    return [];
  }
}
function saveAll(docs) {
  uni.setStorageSync(DOCS_KEY, docs);
}
export function uniqueName(name) {
  const used = new Set(readDocs().map(d=>d.name));
  let candidate=name;
  for (let i=2; used.has(candidate); i++) candidate=name+' ('+i+')';
  return candidate;
}
export function getDoc(id) {
  return listDocs().find((d) => d.id === id) || null;
}
export function saveDoc(doc) {
  const docs = readDocs();
  doc.updated = Date.now();
  const i = docs.findIndex((d) => d.id === doc.id);
  if (i >= 0) docs[i] = doc; else docs.unshift(doc);
  saveAll(docs);
  return doc;
}
export function mergeDocs(ids) {
  const all = readDocs();
  const docs = ids.map(id => all.find(d => d.id === id));
  if (docs.length < 2 || docs.some(d => !d) || new Set(ids).size !== ids.length) throw new Error('文档列表已变化');
  const first = docs[0];
  const merged = { ...first, name: first.name.replace(/(_合并)?$/, '_合并'), updated: Date.now(), pages: docs.flatMap(d => d.pages) };
  saveAll(all.filter(d => !ids.slice(1).includes(d.id)).map(d => d.id === first.id ? merged : d));
  return merged;
}
export async function deleteDoc(id) {
  const docs = readDocs();
  const doc = docs.find(d => d.id === id);
  if (!doc) return;
  const rest = docs.filter(d => d.id !== id);
  saveAll(rest);
  // 合并过的文档，页面文件可能在别的文档目录里：逐页删
  const others = rest.flatMap(d => d.pages);
  for (const p of doc.pages) await removePageFiles(p, others);
  if (!others.some(p => pageFiles(p).some(f => f.startsWith('docs/' + id + '/')))) await removeDir('docs/' + id);
}

export async function deletePage(doc, index) {
  const pages = doc.pages.slice();
  const [p] = pages.splice(index, 1);
  if (!p) throw new Error('页面不存在');
  if (!pages.length) { await deleteDoc(doc.id); return null; }
  const next = saveDoc({ ...doc, pages });
  await removePageFiles(p, pages);
  return next;
}
/**
 * 启动时清理：删掉不属于任何文档的目录（拍了没保存、处理中途 App 被关掉留下的照片和中间结果）。
 * 合并过的文档，页面文件会留在原文档的目录里，所以按页面引用的路径判断，而不只看文档 id。
 */
export async function cleanOrphans() {
  // 保守：文档数据读不出来、或者一个文档都没有时不清理，免得误删
  let docs;
  try { docs = readDocs(); } catch (e) { return 0; }
  if (!Array.isArray(docs) || !docs.length) return 0;
  const used = new Set();
  for (const d of docs) {
    used.add(d.id);
    for (const p of d.pages) {
      const files = pageFiles(p);
      for (const f of files) if (f && f.startsWith('docs/')) used.add(f.split('/')[1]);
    }
  }
  if (session.activeDocId) used.add(session.activeDocId);
  let n = 0;
  for (const name of await listDirs('docs')) {
    if (session.activeDocId) used.add(session.activeDocId); // 清理过程中用户可能刚开始拍
    // 目录名前 8 位是创建时间（newId）。3 天内的不清：App 被系统结束、装新版时，刚拍的照片不能跟着没了
    const born = parseInt(name.slice(0, 8), 36);
    if (!(born > 0) || Date.now() - born < 3 * 86400000) continue;
    if (!used.has(name)) { await removeDir('docs/' + name); n++; }
  }
  await removeDir('exports');
  return n;
}

function pageFiles(p) {
  return [p, ...(p.parts || [])].flatMap(x => [x.raw, x.warp, x.out, x.thumb]).filter(Boolean);
}

/** 删一页的所有文件 */
// others：同一文档里的其他页。拆成两页的书页共用一张原图，别的页还在用的文件不删
export async function removePageFiles(p, others = []) {
  const used = new Set(others.flatMap(pageFiles));
  for (const f of new Set(pageFiles(p))) {
    if (!used.has(f)) await remove(f).catch(() => {}); // 索引已提交，清理失败不应触发重复保存
  }
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const pad = (n) => String(n).padStart(2, '0');
export function defaultName(kind = 'doc', cardName = '') {
  const d = new Date();
  const t = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  return kind === 'card' ? `${cardName || '证件'}_${t}` : `扫描文档_${t}`;
}

// 处理耗时记录（最近 20 页），设置页里展示，真机测试时用来看慢在哪一步
const PERF_KEY = 'sk_perf_v1';
export function recordPerf(size, timing) {
  try {
    const list = uni.getStorageSync(PERF_KEY) || [];
    const total = Object.values(timing).reduce((a, b) => a + b, 0);
    list.unshift({ at: Date.now(), size, total, timing });
    uni.setStorageSync(PERF_KEY, list.slice(0, 20));
  } catch (e) { /* 记录失败不影响使用 */ }
}
export function listPerf() {
  try { return uni.getStorageSync(PERF_KEY) || []; } catch (e) { return []; }
}

export function fmtTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
