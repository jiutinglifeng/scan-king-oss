// 图文封面与彩印增强。不需要用户照片，手工构造已知弯曲、相反斜率及椭圆干扰。
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { inspectCover, coverMapper } from '../app/src/cv/cover.js';
import { applyFilter } from '../app/src/cv/filters.js';

const cv=await createRequire(import.meta.url)('../app/src/static/opencv.js');
const w=800, h=1080;
function page({single=false,conflict=false,inner=true,logo=true,rx=265,ry=253}={}) {
  const im=new cv.Mat(h,w,cv.CV_8UC1);
  const d=im.data;
  d.fill(210);
  for (let y=180;y<760;y++) for (let x=80;x<720;x++) {
    const r=Math.hypot((x-409)/rx,(y-475)/ry);
    if (Math.abs(r-1)<.005) d[y*w+x]=69;
    if (inner && r<.84) d[y*w+x]=188;
    if (r<.57) d[y*w+x]=140;
  }
  function letters(x0,x1,y0,height,step,offset) {
    for (let x=x0;x<x1;x++) {
      const y=y0+Math.round(offset(x));
      for (let j=0;j<height;j++) {
        const k=(x-x0)%step;
        if (k<step-4 && (k<5 || j<5 || j>height-6 || k>step-10)) d[(y+j)*w+x]=64;
      }
    }
  }
  const bend=x=>.00005*(x-420)**2+.016*(x-420);
  letters(152,645,805,42,38,bend);
  if (!single) letters(68,744,898,25,23,x=>conflict?-bend(x):bend(x));
  if (logo) {
    letters(90,290,58,34,22,x=>.034*(x-90));
    letters(360,689,64,27,18,x=>-.026*(x-360));
  }
  return im;
}
for (const opts of [{},{inner:false},{logo:false},{single:true},{conflict:true},{ry:200}]) {
  const im=page(opts);
  try {
    const obs=inspectCover(cv,im,false);
    if (opts.single || opts.conflict) {
      assert.equal(obs,null);
      continue;
    }
    assert.ok(obs && obs.title.amp>10,JSON.stringify(opts));
    if (opts.inner===false || opts.ry===200) assert.ok(!obs.ratio);
    else assert.ok(Math.abs(obs.ratio-265/253)<.01,JSON.stringify(opts));
    if (opts.logo!==false) assert.ok(obs.logo);
    const plane={OW:w/.99,OH:h/.99,map:(x,y)=>({x,y})};
    const mapper=coverMapper(plane,obs);
    for (const x of [100,380,620]) {
      for (const y of [0,450,plane.OH]) assert.equal(mapper.map(x,y).y,y);
      let prev=-1;
      for (let y=0;y<h;y++) {
        const v=mapper.map(x,y).y;
        assert.ok(v>prev);
        prev=v;
      }
    }
  } finally {im.delete();}
}
console.log('双行标题、分段标志、同心圆、单行、反向弯曲和椭圆保护通过');
const rgb=new cv.Mat(160,240,cv.CV_8UC3);
rgb.data.fill(192);
for (let y=50;y<110;y++) for (let x=20;x<210;x++) {
  const i=(y*240+x)*3;
  rgb.data.set(x<75?[169,169,169]:x<127?[140,140,140]:x<165?[50,83,166]:[155,59,50],i);
}
const before=rgb.data.slice();
const out=applyFilter(cv,rgb,'print');
try {
  assert.deepEqual(rgb.data,before);
  const sample=x=>out.ucharPtr(80,x);
  assert.ok(sample(10)[0]>245 && sample(44)[0]<237 && sample(44)[0]>sample(101)[0]+15);
  assert.ok(sample(146)[2]>sample(146)[0]+75 && sample(180)[0]>sample(180)[2]+75);
} finally {rgb.delete();out.delete();}
console.log('彩印保留浅灰层次和红蓝色，原拉正图未修改');
