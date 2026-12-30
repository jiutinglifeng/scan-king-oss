// 用已知位移的表格检查横拍、竖拍、空页和重复处理。无需照片、模型或手机。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chooseGeometry, paperPlane } from '../app/src/cv/geometry.js';
import { planeMapper, refineAndRemap } from '../app/src/cv/dewarp.js';

let memory;
const instantiate = WebAssembly.instantiate;
WebAssembly.instantiate = async function (...args) {
  const result = await instantiate.apply(WebAssembly, args);
  memory = Object.values((result.instance || result).exports).find(x => x instanceof WebAssembly.Memory);
  return result;
};
const cv = await createRequire(import.meta.url)('../app/src/static/opencv.js');
WebAssembly.instantiate = instantiate;

async function check(width, height, amplitude, blank = false) {
  const src = new cv.Mat(height, width, cv.CV_8UC4);
  try {
    src.data.fill(255);
    const horizontal = width > height;
    const w = Math.max(width,height), h = Math.min(width,height);
    const wave = x => amplitude * Math.sin(2 * Math.PI * x / w);
    const ink = (x,y) => {
      const i = horizontal ? y * width + x : x * width + y;
      src.data.fill(20, 4*i, 4*i+3);
    };
    if (!blank) {
      for (let x = 80; x <= w-80; x++) for (let y = 200; y <= 440; y += 40) {
        ink(x, y+Math.round(wave(x)));
        ink(x, y+1+Math.round(wave(x)));
      }
      for (let x = 80; x <= w-80; x += 160) for (let y = 200; y <= 440; y++) ink(x, y+Math.round(wave(x)));
    }
    const plane = planeMapper(cv, [{x:0,y:0}, {x:width,y:0}, {x:width,y:height}, {x:0,y:height}]);
    assert.equal(paperPlane(src, plane), null);
    const info = {};
    const chosen = await chooseGeometry(cv, src, plane, async () => null, info);
    assert.equal(chosen.how, amplitude ? '表格拉正' : '透视', JSON.stringify(info));
    if (amplitude) {
      assert.ok(info.geometry.corrected[2] < .35 * info.geometry.flat[2]);
      for (let x = 0; x < width; x += 70) assert.deepEqual(chosen.mapper.map(x, 0), plane.map(x, 0));
      const { rgb } = refineAndRemap(cv, src, chosen.mapper, { refine: false });
      try {
        // 独立从成品取同一行最暗点，不用选择器自身的评分作验收。
        const ys = [];
        for (let x = 110; x < w-100; x += 10) {
          if ((x-80)%160 === 0) continue;
          let low = Infinity, k;
          for (let y = 312; y <= 328; y++) {
            const a = x - Math.round(w*.005), b = y - Math.round(h*.005);
            const v = rgb.data[3*(horizontal ? b*rgb.cols+a : a*rgb.cols+b)];
            if (v < low) { low = v; k = y; }
          }
          assert.ok(low < 120);
          ys.push(k);
        }
        assert.ok(Math.max(...ys) - Math.min(...ys) <= 2);
      } finally { rgb.delete(); }
    }
  } finally { src.delete(); }
}

await check(960,640,0,true);
await check(960,640,0);

// 主体横线已经平直，只有距底边约 3% 的粗线弯曲。
// 旋转 90 度后也须校正，脱离表格的独立线不能带动纸面。
for (const rotate of [false,true]) for (const attached of [false,true]) {
  const src = new cv.Mat(1200,840,cv.CV_8UC4);
  try {
    src.data.fill(255);
    const dot = (x,y) => src.data.fill(25,4*(840*y+x),4*(840*y+x)+3);
    const bottom = x => 1156 + Math.round(3*Math.sin((x-84)*2*Math.PI/672));
    for (let x = 84; x <= 756; x++) {
      for (let y = 200; y <= 900; y += 100) dot(x,y);
      for (let dy = -1; dy <= 1; dy++) dot(x,bottom(x)+dy);
    }
    for (const x of [84,300,756]) for (let y = 200; y <= (attached ? bottom(x) : 900); y++) dot(x,y);
    if (rotate) cv.transpose(src,src);
    const m = { OW: src.cols, OH: src.rows, map: (x,y) => ({x,y}) };
    const info = {};
    const chosen = await chooseGeometry(cv,src,m,async () => null,info);
    if (!attached) {
      assert.equal(info.geometry.border,undefined);
      assert.equal(chosen.how,'透视');
      continue;
    }
    assert.equal(chosen.how,'表格拉正',JSON.stringify(info));
    assert.ok(info.geometry.border[1] < info.geometry.border[0] * .35);
    const { rgb } = refineAndRemap(cv,src,chosen.mapper,{refine:false});
    try {
      if (rotate) cv.transpose(rgb,rgb);
      const ys = [];
      for (let x = 100; x < 720; x+=10) {
        let sum = 0, mass = 0;
        for (let y = 1143; y <= 1157; y++) {
          const dark = 255-rgb.data[(y*rgb.cols+x)*3];
          sum += y*dark;
          mass += dark;
        }
        assert.ok(mass > 400);
        ys.push(sum/mass);
      }
      assert.ok(Math.max(...ys)-Math.min(...ys) < 1.6);
    } finally { rgb.delete(); }
  } finally { src.delete(); }
}
console.log('近边粗线、横竖互换、主体全直和无交点干扰线通过');
// 短竖线占页高不足 8.5%。页眉小表应独立拉正，同尺寸的密集方格不要参与。
for (const dense of [false,true]) for (const rotate of [false,true]) {
  const src = new cv.Mat(1200,840,cv.CV_8UC4);
  try {
    src.data.fill(255);
    const ink = (x,y) => src.data.fill(12,4*(840*y+x),4*(840*y+x)+3);
    for (let x=72; x<=768; x++) {
      for (let y=192; y<=992; y+=100) ink(x,y);
      if (x>=588) for (const y of [42,138]) ink(x,y);
    }
    for (const x of [72,264,768]) for (let y=192; y<=992; y++) ink(x,y);
    for (const x of dense ? [588,624,660,696,732,768] : [588,624,768]) {
      for (let y=42; y<=138; y++) ink(x+Math.round((90-y)/42),y);
    }
    if (rotate) cv.transpose(src,src);
    const info = {};
    const chosen = await chooseGeometry(cv,src,{OW:src.cols, OH:src.rows, map:(x,y)=>({x,y})},async()=>null,info);
    if (dense) assert.equal(info.geometry.frame,undefined);
    else {
      assert.equal(chosen.how,'表格拉正',JSON.stringify(info));
      const [before,after] = info.geometry.frame;
      assert.ok(after !== null && Math.abs(after)<Math.abs(before)*.55);
    }
  } finally { src.delete(); }
}
console.log('独立小表、转置小表和密集方格排除通过');
const sizes = [];
for (let i = 0; i < 14; i++) {
  await check(...(i%2 ? [960,640] : [640,960]), 3);
  sizes.push(memory.buffer.byteLength);
}
assert.equal(sizes.at(-1),sizes[7]);
console.log('空页、平直表格、双向弯曲表格及纸边保护通过，后七轮堆大小（字节）', sizes.slice(7));
