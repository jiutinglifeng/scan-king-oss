// 原图直边复核的独立测试。粗框特意带偏差，不依赖模型恰好给出某个角点。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cardNeedsReview, refineCardEdges } from '../app/src/cv/cardEdges.js';

const cv = await createRequire(import.meta.url)('../app/src/static/opencv.js');
const truth = [[132, 147], [781, 103], [827, 509], [122, 552]].map(([x,y]) => ({ x,y }));
const rect = cv.matFromArray(4,1,cv.CV_32FC2,[0,0,640,0,640,404,0,404]);
const dst = cv.matFromArray(4,1,cv.CV_32FC2,truth.flatMap(p=>[p.x,p.y]));
const transform = cv.getPerspectiveTransform(rect,dst);
const ink = new cv.Scalar(25,32,41,255);
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
function make(bg,fg,kind) {
  const mat = new cv.Mat(405,641,cv.CV_8UC4,new cv.Scalar(...fg,255));
  for (const x of [0,640]) for (const y of [0,404]) {
    for (let u=0;u<24;u++) for (let v=0;v<24;v++) {
      if (Math.hypot(24-u,24-v)>24) mat.data.set([...bg,255],4*(Math.abs(y-v)*641+Math.abs(x-u)));
    }
  }
  if (kind==='frame') cv.rectangle(mat,new cv.Point(14,14),new cv.Point(626,390),ink,5);
  const im = new cv.Mat();
  cv.warpPerspective(mat,im,transform,new cv.Size(960,660),cv.INTER_LINEAR,cv.BORDER_CONSTANT,new cv.Scalar(...bg,255));
  mat.delete();
  if (kind==='shadow') cv.rectangle(im,new cv.Point(45,300),new cv.Point(930,344),ink,-1);
  if (kind==='hidden') cv.rectangle(im,new cv.Point(700,160),new cv.Point(959,470),ink,-1);
  cv.GaussianBlur(im,im,new cv.Size(5,5),1);
  return im;
}

let n=0, worst=0;
for (const [kind,bg,fg] of [
  ['blue',[42,112,166],[228,218,203]], ['light',[233,233,233],[185,184,181]],
  ['dark',[222,210,189],[27,41,56]], ['shadow',[57,38,22],[241,245,233]],
  ['frame',[214,208,205],[240,237,236]],
]) {
  const im=make(bg,fg,kind);
  for (let k=0;k<4;k++) for (const dir of [-1,1]) {
    const rough=truth.map(({x,y},i)=>({x:x+(i===k?26*dir:3),y:y+(i===k?-8*dir:-2)}));
    const q=refineCardEdges(im,rough);
    assert.ok(q,kind+' 未拟合');
    const err=Math.max(...q.map((p,i)=>distance(p,truth[i])));
    assert.ok(err<4,kind+' 偏差 '+err);
    worst=Math.max(worst,err);
    n++;
  }
  im.delete();
}
for (const kind of ['flat','hidden']) {
  const im=make([180,180,180],kind==='flat'?[181,181,181]:[78,68,58],kind);
  assert.equal(refineCardEdges(im,truth),null,kind);
  im.delete();
}
const rgb=new cv.Mat(757,1200,cv.CV_8UC3,new cv.Scalar(220,220,220));
assert.equal(cardNeedsReview(rgb),false);
for(let y=190;y<757;y++) for(let x=1200-Math.floor((y-190)/16);x<1200;x++)
  rgb.data.set([28,110,188],3*(1200*y+x));
assert.equal(cardNeedsReview(rgb),true);
for (const m of [rgb,rect,dst,transform]) m.delete();
console.log(n,'组粗框校正通过，最大误差',worst.toFixed(2),'像素。弱边、遮挡回退及残边复核通过。');
