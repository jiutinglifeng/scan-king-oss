// 本地文件存储（逻辑层用）。所有文件都在应用私有目录的 sk/ 下，路径一律用相对路径（如 'docs/abc/p1_f123.jpg'）。
// App 里用 plus.io；浏览器预览（H5）里没有 plus，用 IndexedDB 存 Blob，启动时把所有文件映射成 Blob 地址。
// 同一路径的内容变了要换文件名（调用方在文件名里带时间戳），否则 <image> 可能显示缓存的旧图。

// 在调用时判断：视图层（renderjs）里 plus 对象注入得比模块求值晚
const isApp = () => typeof plus !== 'undefined';
const ROOT = '_doc/sk/';

// —— H5：IndexedDB ——
let idb = null;
const h5Urls = new Map(); // rel → blob: URL
function idbOpen() {
  if (idb) return idb;
  idb = new Promise((resolve, reject) => {
    const req = indexedDB.open('scan-king-fs', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return idb;
}
async function idbDo(mode, fn) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const r = fn(tx.objectStore('files'));
    tx.oncomplete = () => resolve(r && r.result);
    tx.onerror = () => reject(tx.error);
  });
}
function b64ToBlob(b64, type = 'image/jpeg') {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type });
}
function blobToB64(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).split(',')[1] || '');
    r.readAsDataURL(blob);
  });
}

let readyP = null;
/** 启动时调用一次（H5 要把已有文件映射成地址；App 里什么也不做） */
export function fsReady() {
  if (readyP) return readyP;
  readyP = (async () => {
    if (isApp()) return;
    const db = await idbOpen();
    await new Promise((resolve) => {
      const tx = db.transaction('files', 'readonly');
      const req = tx.objectStore('files').openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        h5Urls.set(c.key, URL.createObjectURL(c.value));
        c.continue();
      };
      req.onerror = () => resolve();
    });
  })();
  return readyP;
}

// —— App：plus.io ——
function resolveEntry(path) {
  return new Promise((resolve, reject) => plus.io.resolveLocalFileSystemURL(path, resolve, reject));
}
function getDir(relDir) {
  return new Promise((resolve, reject) => {
    plus.io.requestFileSystem(plus.io.PRIVATE_DOC, (fs) => {
      const parts = ('sk/' + relDir).split('/').filter(Boolean);
      let cur = fs.root;
      const next = (i) => {
        if (i >= parts.length) return resolve(cur);
        cur.getDirectory(parts[i], { create: true }, (d) => { cur = d; next(i + 1); }, reject);
      };
      next(0);
    }, reject);
  });
}
const splitRel = (rel) => {
  const i = rel.lastIndexOf('/');
  return i < 0 ? ['', rel] : [rel.slice(0, i), rel.slice(i + 1)];
};

/** 绝对路径（App），给 saveImageToPhotosAlbum、分享等原生接口用 */
export function absPath(rel) {
  return isApp() ? plus.io.convertLocalFileSystemURL(ROOT + rel) : rel;
}

/** 给 <image> 和视图层用的地址（同步） */
export function urlOf(rel) {
  if (!rel) return '';
  if (isApp()) return 'file://' + absPath(rel);
  return h5Urls.get(rel) || '';
}

/** 写入 base64 内容（不带 data: 前缀） */
export async function writeBase64(rel, b64, type) {
  if (!isApp()) {
    const blob = b64ToBlob(b64, type);
    await idbDo('readwrite', (s) => s.put(blob, rel));
    const old = h5Urls.get(rel);
    if (old) URL.revokeObjectURL(old);
    h5Urls.set(rel, URL.createObjectURL(blob));
    return rel;
  }
  const [dir, name] = splitRel(rel);
  const d = await getDir(dir);
  await new Promise((resolve) => d.getFile(name, { create: false }, (e) => e.remove(resolve, resolve), resolve));
  return new Promise((resolve, reject) => {
    d.getFile(name, { create: true }, (entry) => {
      entry.createWriter((w) => {
        w.onwrite = () => resolve(rel);
        w.onerror = (e) => reject(new Error('写文件失败：' + ((e && e.message) || '')));
        w.writeAsBinary(b64);
      }, reject);
    }, reject);
  });
}

/** 读成 base64（不带前缀） */
export async function readBase64(rel) {
  if (!isApp()) {
    const blob = await idbDo('readonly', (s) => s.get(rel));
    if (!blob) throw new Error('文件不存在：' + rel);
    return blobToB64(blob);
  }
  const entry = await resolveEntry(ROOT + rel);
  return new Promise((resolve, reject) => {
    entry.file((file) => {
      const r = new plus.io.FileReader();
      r.onloadend = (e) => resolve(String(e.target.result).split(',')[1] || '');
      r.onerror = () => reject(new Error('读文件失败：' + rel));
      r.readAsDataURL(file);
    }, reject);
  });
}

/** 把外部文件（相册、系统相机给的临时路径，H5 里是 blob: 地址）拷进来 */
export async function copyIn(src, rel) {
  if (!isApp()) {
    const blob = await (await fetch(src)).blob();
    await idbDo('readwrite', (s) => s.put(blob, rel));
    h5Urls.set(rel, URL.createObjectURL(blob));
    return rel;
  }
  let p = src;
  if (p.startsWith('/')) p = 'file://' + p;
  const entry = await resolveEntry(p);
  const [dir, name] = splitRel(rel);
  const d = await getDir(dir);
  await new Promise((resolve) => d.getFile(name, { create: false }, (e) => e.remove(resolve, resolve), resolve));
  return new Promise((resolve, reject) => entry.copyTo(d, name, () => resolve(rel), reject));
}

/** 在 sk/ 里复制一个文件 */
export function copyRel(srcRel, destRel) {
  return copyIn(isApp() ? absPath(srcRel) : urlOf(srcRel), destRel);
}

export async function remove(rel) {
  if (!rel) return;
  if (!isApp()) {
    await idbDo('readwrite', (s) => s.delete(rel));
    const u = h5Urls.get(rel);
    if (u) URL.revokeObjectURL(u);
    h5Urls.delete(rel);
    return;
  }
  try {
    const e = await resolveEntry(ROOT + rel);
    await new Promise((resolve) => e.remove(resolve, resolve));
  } catch (e) { /* 本来就没有 */ }
}

/** 删除整个目录（如 'docs/abc'） */
export async function removeDir(relDir) {
  if (!isApp()) {
    const keys = [...h5Urls.keys()].filter((k) => k.startsWith(relDir + '/'));
    for (const k of keys) await remove(k);
    return;
  }
  try {
    const e = await resolveEntry(ROOT + relDir);
    await new Promise((resolve) => e.removeRecursively(resolve, resolve));
  } catch (e) { /* 没有这个目录 */ }
}

/** 列出目录下的子目录名（如 listDirs('docs')） */
export async function listDirs(relDir) {
  if (!isApp()) {
    const names = new Set();
    for (const k of h5Urls.keys()) if (k.startsWith(relDir + '/')) names.add(k.slice(relDir.length + 1).split('/')[0]);
    return [...names];
  }
  try {
    const d = await getDir(relDir);
    return await new Promise((resolve) => {
      d.createReader().readEntries((list) => resolve(list.filter((e) => e.isDirectory).map((e) => e.name)), () => resolve([]));
    });
  } catch (e) { return []; }
}

/** sk/ 下占用的字节数 */
export async function usage() {
  if (!isApp()) {
    let n = 0;
    for (const k of h5Urls.keys()) {
      const b = await idbDo('readonly', (s) => s.get(k));
      n += (b && b.size) || 0;
    }
    return n;
  }
  try {
    const d = await getDir('');
    return await new Promise((resolve) => d.getMetadata((m) => resolve(m.size || 0), () => resolve(0), true));
  } catch (e) { return 0; }
}

export const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
export { isApp };
