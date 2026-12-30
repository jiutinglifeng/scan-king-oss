import { availableModels } from './available.js';
// 仅从首页上部找一条独立标题行，不做全文识别。
import { loadModel, loadBytes, ort } from './ml_ort.js';

function heading(canvas) {
  const w=canvas.width, h=Math.floor(canvas.height*.32);
  if (w<180 || h<40) return;
  const rgba=canvas.getContext('2d').getImageData(0,0,w,h).data;
  const rows=[];
  let row;
  for (let y=0;y<h;y++) {
    let x0=w,x1=0,count=0;
    for(let x=Math.floor(.045*w);x<.955*w;x++){
      const k=(y*w+x)*4;
      if (rgba[k]+rgba[k+1]*2+rgba[k+2]<640) {
        x0=Math.min(x0,x); x1=x; count++;
      }
    }
    if(count<Math.max(3,w*.005)) continue;
    if(!row || y-row.end>Math.max(2,w*.003)){
      row={x:w,right:0,y,end:y,ink:0};rows.push(row);
    }
    row.x=Math.min(row.x,x0);row.right=Math.max(row.right,x1);
    row.end=y;row.ink+=count;
  }
  return rows.map((r,i)=>{
    const height=r.end-r.y+1, width=r.right-r.x+1;
    const offset=Math.abs((r.x+r.right)/w-1);
    const gap=(rows[i+1]?.y??h)-r.end;
    const fill=r.ink/(width*height);
    if(height<Math.max(10,w*.014) || height>w*.14 || width<1.35*height ||
       width>Math.min(w*.88,height*28) || offset>.49 || fill<.045 || fill>.68 ||
       gap<height*.34 || (offset>.19 && height<w*.032)) return null;
    return {...r,width,height,score:height*(1-offset)*(1-.48*r.y/h)};
  }).filter(Boolean).sort((a,b)=>b.score-a.score)[0];
}

let dictionary;
export async function recognizeTitle(canvas,base='static/ml/'){
  if (!availableModels.includes('title')) return '';
  const r=heading(canvas);
  if (!r) return '';
  const pad=Math.round(r.height*.2);
  const line=document.createElement('canvas');
  const width=Math.min(992,Math.ceil(48*(r.width+2*pad)/(r.height+2*pad)));
  const stride=Math.max(320,Math.ceil(width/8)*8);
  line.width=width;line.height=48;
  const ctx=line.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,48);
  ctx.drawImage(canvas,r.x-pad,r.y-pad,r.width+2*pad,r.height+2*pad,0,0,width,48);
  const pixels=ctx.getImageData(0,0,width,48).data;
  const values=new Float32Array(3*48*stride);
  for(let y=0;y<48;y++) for(let x=0;x<width;x++) for(let ch=0;ch<3;ch++)
    values[(ch*48+y)*stride+x]=pixels[4*(y*width+x)+2-ch]/127.5-1;

  const model=await loadModel(base,'title.onnx');
  if(!dictionary) dictionary=JSON.parse(await loadBytes(base+'title.json','text'));
  const tensor=new ort.Tensor('float32',values,[1,3,48,stride]);
  const result=await model.run({[model.inputNames[0]]:tensor});
  const output=result[model.outputNames[0]];
  const n=output.dims[2],p=output.data;
  if(n!==dictionary.length) return '';
  let prev=0, text='', sum=0, count=0, min=1;
  for(let i=0;i<p.length;i+=n){
    let k=0;
    for(let j=1;j<n;j++) if(p[i+j]>p[i+k]) k=j;
    if(k && k!==prev){
      text+=dictionary[k];count++;sum+=p[i+k];min=Math.min(min,p[i+k]);
    }
    prev=k;
  }
  text=text.trim().replace(/([一-龥]) +(?=[一-龥])/g,'$1');
  if(count<2 || sum/count<.90 || min<.50 || text.length>32 ||
    /[\\/:*?"<>|@，。；：]|姓名|身份证号|账号|电话|地址|开户|编号|签字|联系人|\d{6}/.test(text.replace(/\s/g,'')) ||
    !/[一-龥A-Za-z]{2}/.test(text)) return '';
  return text;
}
