// 每张 A4 的网格统一用于预览和导出。坐标相对原成品，遮挡直接写进栅格。
export function interleave(pages, reverse) {
  if (pages.length % 2) throw Error('正反页数不相等，请先核对');
  const n=pages.length/2, backs=pages.slice(n);
  if(reverse) backs.reverse();
  return pages.slice(0,n).flatMap((p,i)=>[p,backs[i]]);
}

export function coverPixels(canvas,boxes=[]) {
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  ctx.fillStyle='#000';
  for(const {x,y,r,b} of boxes) {
    if(!(0<=x && x<r && r<=1 && 0<=y && y<b && b<=1)) throw Error('遮挡位置无效');
    ctx.fillRect(Math.floor(x*w)-1,Math.floor(y*h)-1,Math.ceil((r-x)*w)+3,Math.ceil((b-y)*h)+3);
  }
}

export async function sheetCanvas(urls,per,side,load,boxes) {
  const canvas=document.createElement('canvas');
  canvas.height=side; canvas.width=Math.round(side*210/297);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,side);
  const cols=per===4?2:1, cw=canvas.width/cols, ch=side/2;
  for(let i=0;i<urls.length;i++){
    const im=await load(urls[i]);
    const s=Math.min((cw-side*.045)/im.naturalWidth,(ch-side*.045)/im.naturalHeight);
    const tile=document.createElement('canvas');
    tile.width=Math.max(1,Math.round(im.naturalWidth*s));tile.height=Math.max(1,Math.round(im.naturalHeight*s));
    tile.getContext('2d').drawImage(im,0,0,tile.width,tile.height);
    coverPixels(tile,boxes[i]);
    ctx.drawImage(tile,Math.floor((i%cols+.5)*cw-tile.width/2),Math.floor((Math.floor(i/cols)+.5)*ch-tile.height/2));
  }
  return canvas;
}
