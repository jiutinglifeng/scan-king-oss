// 从本次安装的依赖恢复运行时文件，仅复制清单内的可选模型。
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const app = fileURLToPath(new URL('../', import.meta.url));
const vendor = join(app, 'node_modules');
const resources = join(app, 'src/static');
const opencv = readFileSync(join(vendor, '@techstark/opencv-js/dist/opencv.js'));
if (createHash('sha256').update(opencv).digest('hex') !== 'b873c8211421da7b9bf41ae157a923f05a46a0b8d3e5904c44c6f3ad6d39a1bd') {
  throw Error('OpenCV.js 与验证版本不一致，请检查依赖锁文件');
}
writeFileSync(join(resources, 'opencv.js'), opencv);
const models = join(app, 'models');
const ml = join(resources, 'ml');
const files = {
  docseg: ['docseg_fp16.onnx'],
  textsr: ['textsr.onnx'],
  uvdoc: ['uvdoc.onnx'],
  title: ['title.onnx', 'title.json'],
};
const enabled = Object.keys(files).filter(key => files[key].every(f => existsSync(join(models,f))));
const runtime = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const selected = enabled.flatMap(k => files[k]);
mkdirSync(ml, { recursive: true });
for (const name of readdirSync(ml)) {
  if (![...Object.values(files).flat(), ...runtime].includes(name)) throw Error('生成目录含有未知文件，请核对 src/static/ml');
  if (!selected.includes(name) && !(enabled.length && runtime.includes(name))) unlinkSync(join(ml, name));
}
for (const name of selected) copyFileSync(join(models, name), join(ml, name));
if (enabled.length) {
  for (const name of runtime) copyFileSync(join(vendor,'onnxruntime-web/dist',name), join(ml,name));
}
writeFileSync(join(app,'src/cv/available.js'), 'export const availableModels = ' + JSON.stringify(enabled) + ';\n');
console.log('已准备 OpenCV.js。可选模型', enabled.join(', ') || '无');
