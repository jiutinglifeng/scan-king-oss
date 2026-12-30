<template>
  <view class="page" v-if="doc">
    <!-- 预览（视图层画，带水印效果） -->
    <view class="preview-box">
      <view id="pvStage" class="pv" :cmd="cmd" :change:cmd="ex.onCmd"></view>
      <view class="row pv-tip">
        <text class="order tap" @click="previewIndex=Math.max(0,previewIndex-1);refreshPreview()">‹</text>
        {{ previewIndex+1 }} / {{ count }} · {{ fmtName }} · {{ wm?'已加水印':'无水印' }}
        <text class="order tap" @click="previewIndex=Math.min(count-1,previewIndex+1);refreshPreview()">›</text>
      </view>
    </view>

    <view class="card sec">
      <view class="opt row tap" @click="pickOpen=!pickOpen">
        <text class="flex1">选页{{fmt==='pdf'?'、遮挡':''}}与排序 · {{ selIds.length }} / {{ doc.pages.length }}</text>
        <text class="opt-s">{{ pickOpen?'收起':'展开' }}</text>
      </view>
      <text v-if="bundle" class="opt-s">仅导出副本，原文档和顺序保持不变</text>
      <view v-if="pickOpen">
        <view v-if="doc.pages.length>=4 && doc.pages.length===selIds.length" class="row">
          <text class="chip tap" @click="originalOrder?restoreOrder():duplex()">{{originalOrder?'还原原顺序':'双面交错排序'}}</text>
        </view>
        <view v-for="(p,i) in doc.pages" :key="p.id" class="pick-row row">
          <view class="row flex1 tap" @click="togglePick(p.id)">
            <text class="order">{{ sel[p.id] ? selIds.indexOf(p.id)+1 : '—' }}</text>
            <image class="small-img" :src="urlOf(p.thumb)" mode="aspectFit"/>
            <text class="flex1 ellipsis">{{ p.source }}</text>
          </view>
          <text v-if="fmt==='pdf' && sel[p.id]" class="order tap" style="font-size:13px" @click="editing=p">{{ boxes[p.id]?.length?'已遮挡':'遮挡' }}</text>
          <text class="order tap" @click="move(i,-1)">↑</text>
          <text class="order tap" @click="move(i,1)">↓</text>
        </view>
      </view>
    </view>
    <view class="card sec">
      <view class="seg row">
        <view v-for="f in fmts" :key="f.key" class="seg-i tap" :class="{ on: fmt === f.key }" @click="setFmt(f.key)">{{ f.name }}</view>
      </view>

      <view class="opt row">
        <text class="opt-t">文件名</text>
        <input class="opt-in flex1" v-model="fileName" maxlength="60" />
      </view>

      <view v-if="fmt==='pdf' && !cards && doc.pages.length>1" class="opt col">
        <text>票据排版</text>
        <view class="row chips"><text v-for="n in [1,2,4]" :key="n" class="chip tap" :class="{on:per===n}" @click="per=n;previewIndex=0;refreshPreview()">{{n===1?'每页一张':'A4 排 '+n+' 张'}}</text></view>
      </view>
      <view v-if="fmt==='pdf' && cards" class="opt col">
        <text>证件按 A4 原尺寸排版</text><text class="opt-s">打印请选择实际大小（100%），关闭缩放。其余页自动匹配。</text>
      </view>
      <view v-else-if="fmt === 'pdf' && group===1" class="opt col">
        <text class="opt-t">纸张大小</text>
        <view class="chips row">
          <view v-for="p in pageOpts" :key="p.key" class="chip tap" :class="{ on: pdfPage === p.key }" @click="pdfPage = p.key;refreshPreview()">{{ p.name }}</view>
        </view>
        <text class="opt-s">{{ pageDesc }}</text>
      </view>

      <view v-if="fmt === 'pdf' && !cards && group===1 && pdfPage !== 'image' && pdfPage !== 'auto'" class="opt row">
        <text class="opt-t">页边距</text>
        <view class="flex1"></view>
        <view class="chips row">
          <view v-for="m in margins" :key="m.v" class="chip tap" :class="{ on: margin === m.v }" @click="margin = m.v;refreshPreview()">{{ m.name }}</view>
        </view>
      </view>

      <view v-if="fmt==='pdf'" class="opt col">
        <text class="opt-t">文件大小上限</text>
        <view class="row chips"><text v-for="n in [0,1,2,5]" :key="n" class="chip tap" :class="{on:cap===n}" @click="cap=n">{{n?n+' MB':'不限'}}</text></view>
        <view class="row" style="margin-top:6px"><text class="opt-s">自定义上限（MB）</text><input class="opt-in flex1" type="digit" placeholder="不限" :value="cap||''" @blur="setLimit"/></view>
        <text v-if="cap" class="opt-s">必要时降低分辨率，超限不会发送。1 MB = 100 万字节</text>
      </view>
      <view class="opt row">
        <text class="opt-t">画质</text>
        <view class="flex1"></view>
        <view class="chips row">
          <view v-for="q in qualities" :key="q.key" class="chip tap" :class="{ on: quality === q.key }" @click="quality = q.key">{{ q.name }}</view>
        </view>
      </view>

      <view class="opt row">
        <text class="opt-t">仅给导出副本加水印</text>
        <view class="flex1"></view>
        <switch :checked="wmOn" color="#2f6bff" @change="(e) => { wmOn = e.detail.value; refreshPreview(); }" />
      </view>
      <view v-if="wmOn" class="opt col">
        <input class="input" v-model="wmText" maxlength="30" placeholder="水印文字" @blur="refreshPreview" @confirm="refreshPreview" />
        <view class="chips row" style="margin-top: 10px">
          <view v-for="t in wmPresets" :key="t" class="chip small tap" @click="wmText = t; refreshPreview()">{{ t }}</view>
        </view>
        <view class="row" style="margin-top: 10px">
          <text class="opt-s" style="margin: 0 10px 0 0">颜色</text>
          <view v-for="c in wmColors" :key="c" class="dot tap" :class="{ on: wmColor === c }" :style="{ background: c }" @click="wmColor = c; refreshPreview()"></view>
        </view>
      </view>
    </view>

    <view style="height: 100px"></view>

    <view class="bar row">
      <view class="btn btn-gray flex1 tap" @click="run('save')">{{ fmt === 'pdf' ? '保存到手机' : '存到相册' }}</view>
      <view class="btn btn-primary flex1 tap" style="margin-left: 10px" @click="run('share')">
        <image class="ico-s" src="/static/icons/share-white.svg" style="margin-right: 6px" />分享
      </view>
    </view>

    <Redact v-if="editing" :src="urlOf(editing.out)" :ratio="editing.w/editing.h" :boxes="boxes[editing.id]||[]" @apply="applyBoxes" @cancel="editing=null"/>
    <view v-if="busyText" class="mask">
      <view class="busy-box">
        <text>{{ busyText }}　{{ progress }}%</text>
        <view class="export-track"><view :style="{ width: progress + '%' }"></view></view>
      </view>
    </view>
  </view>
</template>

<script>
import Redact from '../../components/Redact.vue';
import { interleave } from '../../cv/sheets.js';
import { session } from '../../utils/session.js';
import { getDoc, getSettings, setSettings } from '../../utils/store.js';
import { urlOf, writeBase64, removeDir, copyRel } from '../../utils/fs.js';
import { shareFiles, saveToDownloads, saveToAlbum } from '../../utils/native.js';
import { PDF_PAGE_OPTIONS } from '../../cv/paper.js';

const QUALITY = {
  high: { maxSide: 0, q: 0.92 },
  medium: { maxSide: 2480, q: 0.82 },
  small: { maxSide: 1654, q: 0.7 },
};

export default {
  components:{Redact},
  data() {
    return {
      cmd: null,
      id: '',
      doc: null,
      fmt: 'pdf',
      fmts: [{ key: 'pdf', name: 'PDF' }, { key: 'image', name: '图片' }, { key: 'long', name: '长图' }],
      fileName: '',
      pdfPage: 'auto',
      pageOpts: PDF_PAGE_OPTIONS,
      margin: 0,
      margins: [{ v: 0, name: '无' }, { v: 6, name: '窄' }, { v: 15, name: '标准' }],
      quality: 'high',
      qualities: [{ key: 'high', name: '高清' }, { key: 'medium', name: '标准' }, { key: 'small', name: '小文件' }],
      wmOn: false,
      wmText: '',
      wmColor: '#7a7f87',
      wmColors: ['#7a7f87', '#2f6bff', '#f04438', '#12b886'],
      wmPresets: ['仅供办理业务使用，他用无效', '仅供存档', '复印无效', '内部资料 请勿外传'],
      sel: {},
      pickOpen: false,
      busyText: '',
      progress: 0,
      per:1,editing:null,boxes:{},originalOrder:null,
      cap:0, bundle:false, previewIndex:0,
    };
  },
  computed: {
    selIds() {
      return this.doc ? this.doc.pages.filter((p) => this.sel[p.id]).map((p) => p.id) : [];
    },
    count() { return Math.ceil(this.selIds.length/this.group); },
    group() { return this.cards || this.fmt!=='pdf'?1:this.per; },
    masked() { return Object.values(this.boxes).some(list=>list.length); },
    cards() { return this.doc?.pages.some(p=>p.composite && this.sel[p.id]); },
    fmtName() {
      return { pdf: 'PDF 文档', image: '图片', long: '拼成一张长图' }[this.fmt];
    },
    pageDesc() {
      return {
        auto: '识别出纸张的页按那种纸铺满，其余页按 A4 摆放',
        image: '每页大小和图片一致，不留白',
      }[this.pdfPage] || `每页都是 ${this.pdfPage}，横向的图片自动用横版`;
    },
    wm() {
      return this.wmOn && this.wmText.trim() ? { text: this.wmText.trim(), color: this.wmColor, alpha: 0.3, size: 0.045 } : null;
    },
  },
  onLoad(q) {
    this.id = q.id;
    this.fmt = ['pdf', 'image', 'long'].includes(q.fmt) ? q.fmt : 'pdf';
    this.bundle=q.bundle==='1';
    if(this.bundle){
      const docs=(session.bundle||[]).map(id=>getDoc(id));
      session.bundle=null;
      if(docs.length && docs.every(Boolean)) {
        this.doc={name:'组合材料',pages:docs.flatMap(d=>d.pages.map((p,i)=>({...p,source:d.name+' · 第 '+(i+1)+' 页'})))};
        this.pickOpen=true;
      }
    } else {
      this.doc=getDoc(this.id);
      if(this.doc && q.page){
        const i=this.doc.pages.findIndex(p=>p.id===q.page);
        this.doc=i<0 ? null : {...this.doc,name:this.doc.name+'_第'+(i+1)+'页',pages:[this.doc.pages[i]]};
      }
    }
    if (!this.doc) { uni.navigateBack(); return; }
    const s = getSettings();
    this.pdfPage = s.pdfPage;
    this.margin = s.pdfMargin;
    this.quality = s.quality;
    this.wmText = s.watermark || '仅供办理业务使用，他用无效';
    this.fileName = this.doc.name;
    const sel = {};
    this.doc.pages.forEach((p,i) => {sel[p.id]=true; p.source=p.source||('第 '+(i+1)+' 页');});
    this.sel = sel;
  },
  onBackPress(){ if(this.editing){this.editing=null;return true;} if(this.busyText)return true; },
  methods: {
    setLimit(e) {
      const n=Number(e.detail.value);
      if(!Number.isFinite(n)||n<0||n>1000||(n>0&&n<0.01)){
        uni.showToast({title:'请输入 0.01 至 1000 MB',icon:'none'});return;
      }
      this.cap=n;
    },
    applyBoxes(list){
      this.boxes={...this.boxes,[this.editing.id]:list};
      this.editing=null;
      this.refreshPreview();
    },
    restoreOrder(){
      this.doc={...this.doc,pages:this.originalOrder};
      this.originalOrder=null;
      this.refreshPreview();
    },
    duplex(){
      const pages=this.doc.pages;
      if(pages.length%2) return uni.showToast({title:'正反页数不相等，请先补页',icon:'none'});
      uni.showActionSheet({title:'前半为正面，后半为背面。请核对配对顺序',itemList:['背面为倒序','背面为顺序'],success:({tapIndex})=>{
        this.originalOrder=pages.slice();
        this.doc={...this.doc,pages:interleave(pages,tapIndex===0)};
        this.previewIndex=0;
        this.refreshPreview();
      }});
    },
    urlOf,
    send(type, extra) {
      this.cmd = { id: Date.now() + Math.random(), type, ...extra };
    },
    setFmt(f) {
      if(this.masked && f!=='pdf') return uni.showToast({title:'已遮挡的副本仅支持 PDF',icon:'none'});
      this.fmt = f;
      this.refreshPreview();
    },
    togglePick(id) {
      const next = { ...this.sel, [id]: !this.sel[id] };
      if (!Object.values(next).some(Boolean)) return;
      this.sel = next;
      this.refreshPreview();
    },
    refreshPreview() {
      const pages=this.doc.pages.filter(p=>this.sel[p.id]);
      this.previewIndex=Math.min(this.previewIndex,this.count-1);
      const batch=pages.slice(this.previewIndex*this.group,(this.previewIndex+1)*this.group);
      if(batch.length) this.send('preview',{urls:batch.map(p=>urlOf(p.out)),boxes:batch.map(p=>this.boxes[p.id]||[]),per:this.group,wm:this.wm,paper:this.group>1?'A4':batch[0].paper,mode:this.fmt==='pdf'?(this.cards||this.group>1?'auto':this.pdfPage):'image',margin:this.cards||this.group>1?0:this.margin});
    },
    move(i,delta) {
      const target=i+delta;
      if(target<0||target>=this.doc.pages.length) return;
      const pages=this.doc.pages.slice();
      pages.splice(target,0,pages.splice(i,1)[0]);
      this.doc={...this.doc,pages};
      this.refreshPreview();
    },
    onView(e) {
      if (e.type === 'ready') {
        this.refreshPreview();

      } else if (e.type === 'progress' && this._jobs && this._jobs[e.req]) {
        this.progress = Math.floor(85 * e.done / e.total);
        this.busyText = e.done === e.total ? '正在合成文件' : `已读取 ${e.done}/${e.total} 页`;
      } else if (e.type === 'done') {
        const r = this._jobs && this._jobs[e.req];
        if (r) {
          if (e.ok && this.fmt !== 'image') this.progress = 100;
          delete this._jobs[e.req];
          r(e);
        }
      } else if (e.type === 'write') {
        writeBase64(e.rel, e.b64).then(() => this.send('ack', { req: e.req, ok: true }), (err) => this.send('ack', { req: e.req, ok: false, error: String(err && err.message) }));
      }
    },
    job(type, payload) {
      return new Promise((resolve) => {
        const req = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        this._jobs = this._jobs || {};
        const timeout = setTimeout(() => {
          delete this._jobs[req];
          resolve({ ok: false, error: '导出超时，请尝试分批导出' });
        }, 300000);
        this._jobs[req] = result => { clearTimeout(timeout); resolve(result); };
        this.send(type, { ...payload, req });
      });
    },
    safeName() {
      return (this.fileName.trim() || this.doc.name).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
    },
    // 按画质和水印准备每页的 JPEG，返回相对路径数组
    // 文件名用“文档名_页码.jpg”，存进相册、分享出去都好认
    async prepareImages(pages, name, share) {
      const qs = QUALITY[this.quality];
      const out = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const rel = pages.length > 1 ? `exports/${name}_${i + 1}.jpg` : `exports/${name}.jpg`;
        this.progress = Math.floor((share ? 100 : 60) * i / pages.length);
        this.busyText = `处理图片 ${i + 1}/${pages.length}`;
        if (this.quality === 'high' && !this.wm) { out.push(await copyRel(p.out, rel)); continue; }
        const r = await this.job('encode', { url: urlOf(p.out), maxSide: qs.maxSide, quality: qs.q, wm: this.wm, rel });
        if (!r.ok) throw new Error(r.error || '图片处理失败');
        out.push(rel);
      }
      return out;
    },
    async run(action) {
      if (this.busyText) return;
      if(this.fmt!=='pdf' && this.masked) return;
      if(this.wmOn && !this.wm) return uni.showToast({title:'请填写水印文字',icon:'none'});
      this.progress = 0;
      const pages = this.doc.pages.filter((p) => this.sel[p.id]);
      if (!pages.length) return;
      setSettings({ pdfPage: this.pdfPage, pdfMargin: this.margin, quality: this.quality, watermark: this.wmOn ? this.wmText : getSettings().watermark });
      const name = this.safeName();
      const tag = Date.now().toString(36);
      try {
        this.busyText = '准备中…';
        await removeDir('exports');
        if (this.fmt === 'pdf') {
          // PDF 在视图层拼：那边读字节、转 base64 都有原生接口，比逻辑层逐字节处理快得多
          this.busyText = '生成 PDF…';
          const qs = QUALITY[this.quality];
          const rel = `exports/${name}.pdf`;
          const r = await this.job('pdf', {
            urls: pages.map((p) => urlOf(p.out)),
            per:this.group, boxes:pages.map(p=>this.boxes[p.id]||[]),
            papers: pages.map((p) => p.paper || null),
            reencode: this.masked || !(this.quality === 'high' && !this.wm),
            maxSide: qs.maxSide, quality: qs.q, wm: this.wm,
            page: this.cards || this.group>1?'auto':this.pdfPage, margin: this.cards || this.group>1?0:this.margin, rel, limit:this.cap*1000000,
          });
          if (!r.ok) throw new Error(r.error || '生成 PDF 失败');
          this.busyText = '';
          if(this.cap) {
            const {confirm}=await uni.showModal({title:'符合 '+this.cap+' MB 限制',content:r.size+' 字节 · '+this.count+' 页'+(r.reduced?'，已压缩，请核对小字。':'。'),confirmText:action==='share'?'继续分享':'继续保存'});
            if(!confirm) return;
          }
          if (action === 'share') await shareFiles([rel], 'application/pdf', '分享 PDF');
          else {
            const where = await saveToDownloads(rel, `${name}.pdf`, 'application/pdf');
            uni.showModal({ title: '已保存', content: `PDF 已保存到：${where}`, showCancel: false });
          }
        } else if (this.fmt === 'image') {
          const rels = await this.prepareImages(pages, name, action === 'share');
          this.busyText = '';
          if (action === 'share') await shareFiles(rels, 'image/jpeg', '分享图片');
          else {
            for (let i = 0; i < rels.length; i++) {
              this.progress = 60 + Math.floor(40 * i / rels.length);
              this.busyText = `存相册 ${i + 1}/${rels.length}`;
              await saveToAlbum(rels[i]);
            }
            this.busyText = '';
            uni.showToast({ title: `已存 ${rels.length} 张到相册`, icon: 'none' });
          }
        } else {
          this.busyText = '拼接长图…';
          const qs = QUALITY[this.quality];
          const rel = `exports/${name}_长图.jpg`;
          const r = await this.job('long', { urls: pages.map((p) => urlOf(p.out)), wm: this.wm, quality: qs.q, width: this.quality === 'small' ? 1080 : 1440, rel });
          if (!r.ok) throw new Error(r.error || '拼接失败');
          this.busyText = '';
          if (action === 'share') await shareFiles([rel], 'image/jpeg', '分享长图');
          else { await saveToAlbum(rel); uni.showToast({ title: '长图已存到相册', icon: 'none' }); }
        }
      } catch (e) {
        this.busyText = '';
        uni.showModal({ title: '没有成功', content: (e && e.message) || String(e), showCancel: false });
      }
    },
  },
};
</script>

<script module="ex" lang="renderjs">
import { loadImg, encodeJpeg, drawWatermark, errText, loadCV, readMat, stackVertical } from '../../cv/engine.js';
import { coverPixels, sheetCanvas } from '../../cv/sheets.js';
import { loadBytes } from '../../cv/ml_ort.js';
import { writeBase64 } from '../../utils/fs.js';
import { makePdf, jpegSize, layout } from '../../utils/pdf.js';

let owner = null;
let pv = null;
let viewWrites = true;
const pendingWrites = {};
const emit = (p) => owner && owner.callMethod('onView', p);
let queue = Promise.resolve();

async function save(rel, b64) {
  if (viewWrites) {
    try { await writeBase64(rel, b64); return; } catch (e) { viewWrites = false; }
  }
  const req = Math.random().toString(36).slice(2);
  await new Promise((resolve, reject) => {
    pendingWrites[req] = { resolve, reject };
    emit({ type: 'write', req, rel, b64 });
  });
}

// 读成可以画到画布上又不“污染”画布的图片
async function img(url) {
  let src = url, rev = null;
  if (!/^(blob:|data:)/.test(url)) {
    const buf = await loadBytes(url);
    src = rev = URL.createObjectURL(new Blob([buf]));
  }
  try { return await loadImg(src); } finally { if (rev) setTimeout(() => URL.revokeObjectURL(rev), 1000); }
}

async function preview(c) {
  const box = document.getElementById('pvStage');
  if (!pv) {
    pv = document.createElement('canvas');
    pv.style.cssText = 'max-width:100%;max-height:100%;box-shadow:0 4px 14px rgba(0,0,0,0.12);background:#fff';
    box.appendChild(pv);
  }
  try {
    const im=c.per>1?await sheetCanvas(c.urls,c.per,800,img,c.boxes):await img(c.urls[0]);
    const l=layout({width:im.naturalWidth||im.width,height:im.naturalHeight||im.height,paper:c.paper},c.mode,c.margin,200);
    const scale=Math.min(box.clientHeight/l.ph,box.clientWidth/l.pw)*(window.devicePixelRatio||1);
    pv.width=Math.max(1,Math.round(l.pw*scale));pv.height=Math.max(1,Math.round(l.ph*scale));
    const ctx=pv.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,pv.width,pv.height);
    const image=document.createElement('canvas');
    image.width=Math.max(1,Math.round(l.dw*scale));image.height=Math.max(1,Math.round(l.dh*scale));
    image.getContext('2d').drawImage(im,0,0,image.width,image.height);
    if(c.per===1) coverPixels(image,c.boxes[0]);
    if(c.wm) drawWatermark(image,c.wm);
    ctx.drawImage(image,l.dx*scale,l.dy*scale);
  } catch (e) { console.warn(e); }
}

async function encode(c) {
  try {
    const im = await img(c.url);
    const s = c.maxSide ? Math.min(1, c.maxSide / Math.max(im.naturalWidth, im.naturalHeight)) : 1;
    const cv = document.createElement('canvas');
    cv.width = Math.round(im.naturalWidth * s);
    cv.height = Math.round(im.naturalHeight * s);
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    if (c.wm) drawWatermark(cv, c.wm);
    const b64 = cv.toDataURL('image/jpeg', c.quality || 0.9).split(',')[1];
    cv.width = 1; cv.height = 1;
    await save(c.rel, b64);
    emit({ type: 'done', req: c.req, ok: true });
  } catch (e) {
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  }
}

async function long(c) {
  let mats = [], out = null;
  try {
    await loadCV();
    for (const u of c.urls) {
      mats.push((await readMat(u, 2400)).mat);
      emit({ type: 'progress', req: c.req, done: mats.length, total: c.urls.length });
    }
    out = stackVertical(mats, c.width || 1440, 20);
    mats.forEach((m) => m.delete());
    mats = [];
    const r = encodeJpeg(out, { quality: c.quality || 0.88, watermark: c.wm });
    await save(c.rel, r.b64);
    emit({ type: 'done', req: c.req, ok: true });
  } catch (e) {
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  } finally {
    mats.forEach((m) => m.delete());
    if (out) out.delete();
  }
}

function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function pdf(c) {
  try {
    const imgs = [];
    for (let i = 0; i < c.urls.length; i+=c.per) {
      let bytes;
      if(c.per>1) {
        const sheet=await sheetCanvas(c.urls.slice(i,i+c.per),c.per,c.maxSide||3508,img,c.boxes.slice(i,i+c.per));
        if(c.wm) drawWatermark(sheet,c.wm);
        bytes=new Uint8Array(await (await fetch(sheet.toDataURL('image/jpeg',c.quality))).arrayBuffer());
        sheet.width=1;
      } else if (c.reencode) {
        const im = await img(c.urls[i]);
        const s = c.maxSide ? Math.min(1, c.maxSide / Math.max(im.naturalWidth, im.naturalHeight)) : 1;
        const cv = document.createElement('canvas');
        cv.width = Math.round(im.naturalWidth * s);
        cv.height = Math.round(im.naturalHeight * s);
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        coverPixels(cv,c.boxes[i]);
        if (c.wm) drawWatermark(cv, c.wm);
        // 不用 toBlob：安卓 Chrome 会把它排到空闲时执行，白等几秒
        const url = cv.toDataURL('image/jpeg', c.quality || 0.9);
        bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        cv.width = 1; cv.height = 1;
      } else {
        bytes = new Uint8Array(await loadBytes(c.urls[i]));
      }
      const sz = jpegSize(bytes);
      if (!sz) throw new Error(`第 ${i + 1} 页图片读不出尺寸`);
      imgs.push({ jpeg: bytes, width: sz.width, height: sz.height, gray: sz.gray, paper: c.per>1?'A4':c.papers[i] });
      emit({ type: 'progress', req: c.req, done: Math.min(i+c.per,c.urls.length), total: c.urls.length });
    }
    const out = makePdf(imgs, { page: c.page, margin: c.margin });
    if(c.limit && out.length>c.limit) {
      const levels=[[2000,.78],[1550,.68],[1200,.58],[960,.52]];
      const i=c.level||0;
      if(i>=levels.length) throw Error('压缩后仍超限，请减少页数或提高上限。');
      const [side,q]=levels[i];
      imgs.length=0;
      return pdf({...c,level:i+1,reencode:true,maxSide:Math.min(c.maxSide||side,side),quality:Math.min(c.quality,q)});
    }
    await save(c.rel, await blobToB64(new Blob([out], { type: 'application/pdf' })));
    emit({ type: 'done', req: c.req, ok: true,size:out.length,reduced:!!c.level });
  } catch (e) {
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  }
}

const run = (fn) => { queue = queue.then(fn).catch((e) => console.warn(e)); };

export default {
  mounted() {
    owner = this.$ownerInstance;
    setTimeout(() => emit({ type: 'ready' }), 50);
  },
  methods: {
    onCmd(c, old, ownerInstance) {
      if (!c) return;
      owner = ownerInstance || owner;
      if (c.type === 'preview') run(() => preview(c));
      else if (c.type === 'encode') run(() => encode(c));
      else if (c.type === 'long') run(() => long(c));
      else if (c.type === 'pdf') run(() => pdf(c));
      else if (c.type === 'ack') {
        const p = pendingWrites[c.req];
        if (p) { delete pendingWrites[c.req]; c.ok ? p.resolve() : p.reject(new Error(c.error || '写文件失败')); }
      }
    },
  },
};
</script>

<style scoped>
.export-track { width: 216px; height: 5px; margin-top: 14px; background: rgba(255,255,255,.18); border-radius: 4px; overflow: hidden; }
.export-track > view { height: 100%; background: #72a7ff; border-radius: 4px; transition: width .16s ease-out; }
.page { min-height: 100vh; background: var(--c-bg); }
.preview-box { height: 230px; background: #e9ecf0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 14px 0 8px; }
.pv { width:94%;height: 180px; display: flex; align-items: center; justify-content: center; }
.pv-tip { font-size: 12px; color: var(--c-weak); margin-top: 8px; }
.sec { margin: 12px 14px 0; padding: 4px 14px; }
.seg { background: #f1f2f4; border-radius: 10px; padding: 3px; margin: 10px 0 6px; }
.seg-i { flex: 1; text-align: center; font-size: 14px; padding: 7px 0; border-radius: 8px; color: var(--c-sub); }
.seg-i.on { background: #fff; color: var(--c-text); font-weight: 700; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08); }
.opt { padding: 12px 0; border-bottom: 1px solid var(--c-line); }
.opt:last-child { border-bottom: none; }
.opt-t { font-size: 15px; }
.opt-s { font-size: 12px; color: var(--c-weak); margin-top: 8px; }
.opt-in { text-align: right; font-size: 14px; color: var(--c-sub); margin-left: 12px; }
.chips { flex-wrap: wrap; margin-top: 4px; }
.chip { font-size: 13px; padding: 5px 12px; border-radius: 14px; background: #f1f2f4; color: var(--c-sub); margin: 6px 8px 0 0; }
.chip.on { background: #eaf0ff; color: var(--c-primary); font-weight: 600; }
.chip.small { font-size: 12px; padding: 4px 10px; }
.dot { width: 22px; height: 22px; border-radius: 11px; margin-right: 12px; border: 3px solid #fff; box-shadow: 0 0 0 1px #dcdfe4; }
.dot.on { box-shadow: 0 0 0 2px var(--c-primary); }
.picks { display: flex; flex-direction: row; flex-wrap: wrap; padding-bottom: 10px; }
.pick { width: 25%; padding: 4px; box-sizing: border-box; position: relative; }
.pick-img { width: 100%; height: 90px; background: #f1f2f4; border-radius: 6px; }
.pick-chk { position: absolute; right: 8px; top: 8px; width: 20px; height: 20px; border-radius: 10px; border: 2px solid #fff; background: rgba(0, 0, 0, 0.25); color: #fff; font-size: 12px; text-align: center; line-height: 18px; box-sizing: border-box; }
.pick-chk.on { background: var(--c-primary); }
.pick-n { position: absolute; left: 8px; bottom: 8px; font-size: 11px; color: #fff; background: rgba(0, 0, 0, 0.5); padding: 0 5px; border-radius: 6px; }
.bar { position: fixed; left: 0; right: 0; bottom: 0; background: #fff; padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.06); }
.order{color:var(--c-primary);display:inline-block;min-width:44px;line-height:44px;text-align:center;font-size:17px}
.small-img{width:40px;height:52px;margin-right:8px}.pick-row{padding:6px 0;font-size:14px;border-bottom:1px solid var(--c-line)}
</style>
