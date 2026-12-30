// 浅底彩印。按粗网格估计纸白，不让插图里的浅灰色变成局部白点。
function percentile(hist, count) {
  for (let i=0;i<255;i++) if ((count-=hist[i])<=0) return i;
  return 255;
}

function paperWhite(cv,rgb,white) {
  const cols=rgb.cols>rgb.rows ? 20 : 15, rows=rgb.cols>rgb.rows ? 15 : 20;
  const tile=32, area=tile*tile;
  const small=new cv.Mat(), grid=new cv.Mat(rows,cols,cv.CV_8UC3);
  const kernel=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(7,7));
  try {
    cv.resize(rgb,small,new cv.Size(cols*tile,rows*tile),0,0,cv.INTER_AREA);
    const h=new Uint32Array(256), dark=[];
    const d=small.data;
    for (let k=0;k<3;k++) {
      h.fill(0);
      for (let i=k;i<d.length;i+=3) h[d[i]]++;
      const floor=percentile(h,area*cols*rows*.001);
      dark.push(Math.min(50,floor*.73));
      for (let y=0;y<rows;y++) for (let x=0;x<cols;x++) {
        h.fill(0);
        for (let j=0;j<tile;j++) {
          let i=((y*tile+j)*cols+x)*tile*3+k;
          for (let n=0;n<tile;n++,i+=3) h[d[i]]++;
        }
        grid.data[(y*cols+x)*3+k]=percentile(h,area*.9);
      }
    }
    // 暗区只向周围借纸白，保留缓慢变化的照明。边缘格不跨整片阴影取亮度。
    cv.morphologyEx(grid,small,cv.MORPH_CLOSE,kernel);
    const a=grid.data, b=small.data;
    for (let y=1;y<rows-1;y++) for (let x=1;x<cols-1;x++) {
      const i=(y*cols+x)*3;
      if (b[i+1]>a[i+1]) a.set(b.subarray(i,i+3),i);
    }
    cv.GaussianBlur(grid,grid,new cv.Size(5,5),.85);
    cv.resize(grid,white,new cv.Size(rgb.cols,rgb.rows),0,0,cv.INTER_CUBIC);
    return dark;
  } finally {small.delete();grid.delete();kernel.delete();}
}

export function enhancePrint(cv,rgb) {
  const white=new cv.Mat(), smooth=new cv.Mat(), gray=new cv.Mat(), low=new cv.Mat(), out=new cv.Mat();
  try {
    const [r0,g0,b0]=paperWhite(cv,rgb,white);
    cv.bilateralFilter(rgb,smooth,5,10,1.2);
    cv.cvtColor(smooth,gray,cv.COLOR_RGB2GRAY);
    cv.GaussianBlur(gray,low,new cv.Size(7,7),1.35);
    out.create(rgb.rows,rgb.cols,cv.CV_8UC3);
    const src=smooth.data, bg=white.data, y=gray.data, blur=low.data;
    const dst=new Uint8ClampedArray(out.data.buffer,out.data.byteOffset,out.data.length);
    for (let i=0,j=0;i<src.length;i+=3,j++) {
      const R=src[i],G=src[i+1],B=src[i+2];
      const r=(R-r0)/Math.max(70,bg[i]-r0),g=(G-g0)/Math.max(70,bg[i+1]-g0),b=(B-b0)/Math.max(70,bg[i+2]-b0);
      const l=.299*r+.587*g+.114*b;
      const light=(.04+.96*Math.min(1,Math.max(0,l*1.064-.031)))*255+.66*(y[j]-blur[j]);
      const chroma=Math.max(R,G,B)-Math.min(R,G,B);
      const sat=255*(.22+1.16*Math.max(0,Math.min(1,(chroma-9)/24)));
      dst[i]=light+(r-l)*sat;
      dst[i+1]=light+(g-l)*sat;
      dst[i+2]=light+(b-l)*sat;
    }
    return out;
  } catch (e) {out.delete();throw e;}
  finally {white.delete();smooth.delete();gray.delete();low.delete();}
}
