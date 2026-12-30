// onnxruntime-web 的公共初始化：展平模型（UVDoc）、找纸模型（docseg）等共用一个推理引擎。只在视图层（WebView）里用。
// 模型和 WASM 都由调用方读成字节：App 里加载的是本地文件，WebView 的 fetch 不一定能读 file://。
import * as ort from 'onnxruntime-web/wasm';

export { ort };
let engineReady = null;
const sessions = {};

/** 读本地资源（ArrayBuffer 或文本）：XHR 在 file:// 下也能用（fetch 不一定） */
export function loadBytes(url, type = 'arraybuffer') {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = type;
    xhr.onload = () => (xhr.status === 200 || (xhr.status === 0 && xhr.response) ? resolve(xhr.response) : reject(new Error(`读取 ${url} 失败：${xhr.status}`)));
    xhr.onerror = () => reject(new Error(`读取 ${url} 失败`));
    xhr.send();
  });
}

/** 准备推理引擎（只做一次）。base：静态资源目录（如 'static/ml/'） */
export function initEngine(base) {
  if (engineReady) return engineReady;
  engineReady = (async () => {
    const [wasm, loader] = await Promise.all([
      loadBytes(base + 'ort-wasm-simd-threaded.wasm'),
      loadBytes(base + 'ort-wasm-simd-threaded.mjs', 'text'),
    ]);
    // 推理引擎的 WASM 加载器（.mjs）原本按自身路径动态导入；打包后或在 file:// 页面里这条路不可靠。
    // 自己读成文本、包成 Blob 地址交给它，WASM 本体直接给字节，全程不依赖文件路径。
    // 加载器里会用 import.meta.url 拼地址；Blob 地址不能当基准，替换成资源目录的绝对地址
    const baseAbs = new URL(base, location.href).href;
    const patched = loader.split('import.meta.url').join(JSON.stringify(baseAbs + 'ort-wasm-simd-threaded.mjs'));
    const loaderURL = URL.createObjectURL(new Blob([patched], { type: 'text/javascript' }));
    // wasm 地址必须是绝对地址（加载器会拿它和自身地址拼 URL）；字节已经给了，不会真的去取
    ort.env.wasm.wasmPaths = { mjs: loaderURL, wasm: new URL(base + 'ort-wasm-simd-threaded.wasm', location.href).href };
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.numThreads = 1; // 多线程要求页面跨源隔离，App 的 WebView 里一般不满足
    ort.env.wasm.proxy = false;
  })();
  return engineReady;
}

/** 加载一个模型（按文件名缓存） */
export async function loadModel(base, file) {
  if (sessions[file]) return sessions[file];
  await initEngine(base);
  const model = await loadBytes(base + file);
  sessions[file] = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return sessions[file];
}
