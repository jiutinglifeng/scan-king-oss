// 白底图文封面。所有检测均在透视预览上做，坐标随预览尺寸变化。
// 只采信有多处印刷特征互相印证的页面，不用照片中的单根斜线或单个椭圆推断纸面。
const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
const fade = x => .5 - .5 * Math.cos(Math.PI * clamp(x,0,1));
function median(a) { return a.sort((x,y) => x-y)[a.length >> 1]; }

// 分行消去截距后，拟合同一个水平位移趋势 y = ax² + bx + 每行自己的常数。
function fit(groups, linear = false) {
  let xx=0, xz=0, zz=0, xy=0, zy=0;
  for (const pts of groups) {
    if (pts.length < 5) return null;
    let sx=0, sy=0, sz=0;
    for (const [x,y] of pts) { sx+=x; sy+=y; sz+=x*x; }
    const n=pts.length;
    for (const [x,y] of pts) {
      const u=x-sx/n, v=y-sy/n, z=x*x-sz/n;
      xx+=u*u; xz+=u*z; zz+=z*z; xy+=u*v; zy+=z*v;
    }
  }
  const det=xx*zz-xz*xz;
  if (det <= 0) return null;
  const a=linear ? 0 : (zy*xx-xy*xz)/det, b=(xy-a*xz)/xx;
  return x => x*(a*x+b);
}
function trend(pts, tolerance, linear=false) {
  let group=pts, f, level;
  for (let i=0; i<4; i++) {
    f=fit([group], linear);
    if (!f) return null;
    level=median(group.map(([x,y])=>y-f(x)));
    group=pts.filter(([x,y])=>Math.abs(y-level-f(x))<=tolerance);
  }
  if (group.length < Math.max(7,pts.length*.66)) return null;
  const first=group[0][0], last=group[group.length-1][0];
  return { pts:group, f, level, first, last, width:last-first };
}

function bands(data,w,h,ink) {
  const rows=[];
  let start=-1;
  for (let y=0;y<=h;y++) {
    let count=0;
    if (y<h) for (let i=y*w;i<(y+1)*w;i++) if (data[i]<ink) count++;
    if (count>w*.055) {
      if (start<0) start=y;
    } else if (start>=0) {
      if (y-start>h*.01 && y-start<h*.069) rows.push([start,y]);
      start=-1;
    }
  }
  return rows;
}

// 短区间内取连续笔画的上下包络。剔除标点、细装饰纹、异常高的粘连块。
function textRow(d,w,ink,[top,bottom]) {
  const step=Math.round(w*.027), pts=[];
  for (let x=0;x+step<=w;x+=step) {
    let start=0, last=-100, size=0, mid=0, total=0;
    for (let y=top-6;y<bottom+6;y++) {
      let count=0;
      for (let i=y*w+x;i<y*w+x+step;i++) if (d[i]<ink) count++;
      total+=count;
      if (count<step*.15) continue;
      if (y-last>4) start=y;
      last=y;
      if (y-start+1>size) { size=y-start+1; mid=(y+start)/2; }
    }
    if (size>step*.48 && total>step*step*.16) pts.push([x+step/2,mid,size]);
  }
  const height=median(pts.map(p=>p[2]));
  const row=trend(pts.filter(p=>Math.abs(p[2]/height-1)<.21),2);
  if (!row || row.width<w*.34 || row.pts.length*step<row.width*.61) return null;
  return { ...row, top, bottom, height };
}

function caption(d,w,h,ink,rows) {
  const candidates=rows.filter(([a,b])=>a>h*.61 && b<h*.95).map(r=>textRow(d,w,ink,r)).filter(Boolean);
  for (let i=1;i<candidates.length;i++) {
    const a=candidates[i-1], b=candidates[i];
    if (b.top-a.bottom<4 || b.bottom-a.top>h*.19 || Math.max(a.width,b.width)<w*.62) continue;
    const l=Math.max(a.first,b.first), r=Math.min(a.last,b.last);
    if (r-l<w*.3 || Math.max(a.height,b.height)<w*.032) continue;
    const err=x=>(a.f(x)-a.f(l))-(b.f(x)-b.f(l));
    if (Math.abs(err(r))>3.5 || Math.abs(err((r+l)/2))>3) continue;
    const f=fit([a.pts,b.pts]);
    if (!f) continue;
    const v=Array.from({length:41},(_,j)=>f(w*j/40));
    const lo=Math.min(...v), hi=Math.max(...v), amp=hi-lo;
    if (amp>w*.046 || v.some((x,j)=>j && Math.abs(x-v[j-1])>w*.003)) continue;
    const mid=(hi+lo)/2;
    const y1=a.level+mid-a.height*.62, y2=b.level+mid+b.height*.62;
    const reach=Math.min(h*.1,h-y2);
    if (reach<amp*2 || y1<h*.58) continue;
    return { amp, top:a.top, bottom:b.bottom, shift:(x,y)=>
      (f(x)-mid)*fade(1+(y-y1)/reach)*fade(1+(y2-y)/reach) };
  }
  return null;
}

// 分开的标志常有不同倾斜方向。只在同一横带中有两段可靠的、近乎对齐的下缘时修正。
function header(d,w,h,ink,rows) {
  const step=Math.max(6,Math.round(w/90));
  for (const [top,bottom] of rows) {
    if (top<h*.023 || bottom>h*.21 || bottom-top<h*.022) continue;
    const parts=[];
    let part=[];
    for (let x=0;x+step<w;x+=step) {
      let yMax=-1, total=0;
      for (let y=top-4;y<bottom+5;y++) {
        let n=0;
        for (let j=0;j<step;j++) if (d[y*w+x+j]<ink) n++;
        if (n>=2) yMax=y;
        total+=n;
      }
      if (yMax<bottom-(bottom-top)*.28 || total<step*(bottom-top)*.09) continue;
      if (part.length && x+step/2-part[part.length-1][0]>2*step) part=[];
      if (!part.length) parts.push(part);
      part.push([x+step/2,yMax]);
    }
    const fits=parts.filter(p=>p.length>=9).map(p=>trend(p,1.45,p.length<20)).filter(Boolean);
    if (fits.length!==2) continue;
    const [a,b]=fits;
    if (a.width+b.width<w*.4 || b.first-a.last<step*2) continue;
    const value=(p,x)=>p.f(x)+p.level;
    if (Math.abs(value(a,a.last)-value(b,b.first))>h*.009) continue;
    const vals=fits.flatMap(p=>p.pts.map(([x])=>value(p,x)));
    const lo=Math.min(...vals), hi=Math.max(...vals);
    if (hi-lo<1.25 || hi-lo>h*.018) continue;
    const left=Math.max(0,a.first-a.width), edge=a.last+step;
    const right=b.last+step;
    const base=x=>{
      const t=fade((x-edge)/Math.min(w*.08,b.first-edge));
      return (1-t)*value(a,clamp(x,left,edge))+t*value(b,clamp(x,b.first,right));
    };
    const next=rows.find(r=>r[0]>bottom);
    const reach=Math.min(h*.026,(next ? next[0]-bottom : h)-5);
    if (reach<2*(hi-lo) || top<3*(hi-lo)) continue;
    return {amp:hi-lo, shift:(x,y)=>clamp(base(x)-(lo+hi)/2,lo-hi,hi-lo)*
      fade(y/(top-3))*fade(1+(bottom-y)/reach)};
  }
  return null;
}

// 大弧线仅提供初值，在原灰度图上沿半径重找暗脊，允许部分圆弧被名片遮住。
function ring(cv,gray,prior,sigma=.7) {
  const w=gray.cols,h=gray.rows,d=gray.data;
  const edges=new cv.Mat(), cs=new cv.MatVector(), hi=new cv.Mat();
  const fitEllipse=mat=>{
    const e=cv.fitEllipse(mat), t=e.angle*Math.PI/180;
    const a=e.size.width/2,b=e.size.height/2;
    return {x:e.center.x,y:e.center.y,rx:Math.hypot(a*Math.cos(t),b*Math.sin(t)),
      ry:Math.hypot(b*Math.cos(t),a*Math.sin(t))};
  };
  const rays=Array.from({length:180},(_,i)=>[Math.cos(i*Math.PI/90),Math.sin(i*Math.PI/90)]);
  const sample=(x,y)=>d[Math.round(y)*w+Math.round(x)];
  function verify(e,range) {
    if (!e || Math.min(e.x-e.rx,w-e.x-e.rx,e.y-e.ry,h-e.y-e.ry)<range+5) return null;
    const pts=[], quarters=[0,0,0,0];
    for (let i=0;i<rays.length;i++) {
      const [dx,dy]=rays[i], x=e.x+dx*e.rx,y=e.y+dy*e.ry;
      let best=10, at=0;
      for (let k=-range;k<=range;k++) {
        const u=x+k*dx,v=y+k*dy;
        const score=Math.min(sample(u+3*dx,v+3*dy),sample(u-3*dx,v-3*dy))-sample(u,v)-Math.abs(k)*.65;
        if (score>best) {best=score;at=k;}
      }
      if (best>10) {pts.push(x+at*dx,y+at*dy); quarters[Math.floor(i/45)]++;}
    }
    if (pts.length<210 || Math.min(...quarters)<8) return null;
    const mat=cv.matFromArray(pts.length/2,1,cv.CV_32FC2,pts);
    try {return fitEllipse(mat);} finally {mat.delete();}
  }
  try {
    if (!prior) {
      cv.GaussianBlur(gray,edges,new cv.Size(3,3),sigma);
      cv.Canny(edges,edges,18,50);
      cv.findContours(edges,cs,hi,cv.RETR_LIST,cv.CHAIN_APPROX_NONE);
    }
    for (let i=0;i<(prior ? 1 : cs.size());i++) {
      let e=prior;
      if (!e) {
        const c=cs.get(i);
        try {if (c.rows<w*.55) continue; e=fitEllipse(c);} finally {c.delete();}
      }
      if (Math.abs(e.x-w/2)>w*.12 || Math.abs(e.y-h/2)>h*.19 || e.rx<w*.22 || e.rx>w*.45 ||
          Math.abs(e.rx/e.ry-1)>.14) continue;
      e=verify(verify(e,Math.round(w*.018)),4);
      if (!e) continue;
      const refined=verify(e,4);
      if (!refined || Math.abs(refined.rx/refined.ry-e.rx/e.ry)>.006) continue;
      e=refined;
      // 同时要求同心内圈、四象限支持和接近标准纸的结果。单个椭圆不决定全页比例。
      const ratio=e.rx/e.ry;
      if (Math.abs(ratio-1)>.115 || Math.abs(h/w*ratio/Math.SQRT2-1)>.025) continue;
      for (let scale=.7;scale<.96;scale+=.012) {
        let support=0;
        for (const [dx,dy] of rays) {
          const x=e.x+dx*e.rx*scale, y=e.y+dy*e.ry*scale;
          if (Math.abs(sample(x+3*dx,y+3*dy)-sample(x-3*dx,y-3*dy))>8) support++;
        }
        if (support>rays.length*.42) return {...e,ratio};
      }
    }
    return null;
  } finally { edges.delete(); cs.delete(); hi.delete(); }
}

export function inspectCover(cv,gray,landscape,prior) {
  const w=gray.cols,h=gray.rows,d=gray.data;
  if (w<500 || h/w<1.12 || h/w>1.8) return null;
  const hist=new Uint32Array(256);
  for (let i=0;i<d.length;i+=4) hist[d[i]]++;
  let white=255, n=0;
  while (white>0 && (n+=hist[white])<d.length*.15/4) white--;
  if (white<140) return null;
  // 大面积连续中间色调与留白并存。纯文字、细线和小印章不足以触发。
  let mid=0, light=0;
  for (let y=Math.floor(h*.22);y<h*.68;y+=4) for (let x=4;x<w-4;x+=4) {
    const i=y*w+x;
    if (d[i]>white*.95) light++;
    if (d[i]<white*.83 && d[i]>white*.28 && Math.abs(d[i-3]-d[i+3])+Math.abs(d[i-3*w]-d[i+3*w])<15) mid++;
  }
  if (mid<w*h*.035/16 || light<w*h*.08/16) return null;
  const ink=white*.62;
  let rows=bands(d,w,h,ink);
  if (rows.length>18) return null;
  let title=prior?.reversed ? null : caption(d,w,h,ink,rows);
  const reversed=!title;
  if (reversed && (!prior || prior.reversed)) {
    // 横拍或倒置时，先把标题所在的一端转到下方。灰度图由调用方临时持有。
    cv.flip(gray,gray,-1);
    rows=bands(gray.data,w,h,ink);
    title=caption(gray.data,w,h,ink,rows);
  }
  if (!title) return null;
  const logo=header(gray.data,w,h,ink,rows);
  let ellipse=ring(cv,gray,prior?.ellipse);
  // 轻微缩放会打断细圆弧。仅已有成对标志和标题的候选再尝试其他平滑尺度。
  if (!ellipse && logo && !prior) ellipse=ring(cv,gray,null,1.1) || ring(cv,gray,null,.5);
  if (!logo && !ellipse && !prior) return null;
  return {w,h,landscape,reversed,title,logo,ellipse,ratio:ellipse?.ratio};
}

export function coverMapper(m,cover) {
  const {w,h,landscape,reversed,title,logo}=cover;
  const sx=w/(.99*(landscape?m.OH:m.OW)), sy=h/(.99*(landscape?m.OW:m.OH));
  return {...m,map(x,y) {
    let u=(landscape?y:x)*sx-w/198, v=(landscape?x:y)*sy-h/198;
    if (reversed) {u=w-1-u; v=h-1-v;}
    const delta=(title.shift(u,v)+(logo?.shift(u,v)||0))/sy*(reversed?-1:1);
    return landscape ? m.map(x+delta,y) : m.map(x,y+delta);
  }};
}
