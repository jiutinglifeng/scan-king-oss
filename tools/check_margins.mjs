// 直接在像素上检查底色、印章与压边笔画。无需手机和真实照片。
import assert from 'node:assert/strict';
import { refineMargins } from '../app/src/cv/margins.js';

const cols = 800, rows = 1100;
const mat = (v) => ({ cols, rows, channels: () => 3, data: new Uint8Array(cols * rows * 3).fill(v) });
const src = mat(100);
const quad = [{ x:60, y:60 }, { x:740, y:60 }, { x:740, y:1040 }, { x:60, y:1040 }];
const process = rgb => refineMargins(null, src, quad, rgb, {});
const pixel = (x,y) => 3 * (x + y * cols);
for (const color of [[0,0,0], [80,80,80], [20,30,180], [167,88,88]]) {
  const rgb = mat(210);
  for (let x = 0; x < cols; x++) for (let y = 0; y < 3; y++) rgb.data.set(color, pixel(x,y));
  const before = rgb.data.slice();
  process(rgb);
  assert.deepEqual(rgb.data, before);
}
const page = mat(212);
for (let x = 0; x < cols; x++) {
  const v = 85 + x % 35;
  for (let y = 0; y < 10; y++) page.data.fill(v, pixel(x,y), pixel(x,y) + 3);
}
for (let x = 100; x < 130; x++) for (let y = 0; y < 55; y++) page.data.set([173,71,78], pixel(x,y));
for (let x = 310; x < 330; x++) for (let y = 0; y < 22; y++) page.data.fill(0, pixel(x,y), pixel(x,y)+3);
const before = page.data.slice();
process(page);
for (let x = 0; x < cols; x++) for (let y = 0; y < 55; y++) {
  const i = pixel(x,y);
  if ((x >= 100 && x < 130) || (x >= 310 && x < 330) || y >= 10) {
    assert.deepEqual(page.data.subarray(i, i+3), before.subarray(i, i+3));
  } else if (x > 380) assert.equal(page.data[i], 212);
}
const shadow = mat(71);
for (let y = 0; y < rows; y++) for (let x = 0; x < 8; x++) {
  shadow.data.set(y > 500 && y < 510 ? [110,41,48] : [63,45,21], pixel(x,y));
}
process(shadow);
assert.deepEqual([...shadow.data.slice(pixel(0,500), pixel(1,500))], [71,71,71]);
assert.deepEqual([...shadow.data.slice(pixel(0,505), pixel(1,505))], [110,41,48]);
for (let y = 0; y < 55; y++) for (let x = 0; x < cols; x++) {
  src.data.fill(x % 5 < 3 ? 45 : 180, pixel(x,y), pixel(x,y)+3);
}
const weave = mat(195);
for (let x = 200; x < 320; x++) {
  if (x%3) weave.data.fill(80 + x%95, pixel(x,0), pixel(x,0)+3);
}
process(weave);
assert.equal(weave.data[pixel(220,0)], 195);
console.log('贴边线、印章、孔洞、暗角木纹、编织纹和灰色背景通过');
