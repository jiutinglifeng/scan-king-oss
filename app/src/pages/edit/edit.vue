<template>
  <view class="edit">
    <view class="sb"></view>
    <view class="top row">
      <view class="tb tap" @click="back"><image class="ico" :src="step === 'crop' ? '/static/icons/close-white.svg' : '/static/icons/back-white.svg'" /></view>
      <view class="flex1 col center">
        <input v-if="isNew && mode==='doc' && step==='result' && !busyText" class="t name-input" v-model="draftName" @input="nameEdited=true" maxlength="55" placeholder="输入文档名"/>
        <text v-else class="t">{{ title }}</text>
        <text v-if="step === 'result' && cur && cur.paper && mode !== 'card'" class="t-sub">{{ paperLabel(cur) }}</text>
      </view>
      <view v-if="step === 'result'" class="done tap" :class="{ disabled: !allDone }" @click="save()">{{ items.some(it=>it.err) ? '查看失败页' : (replace ? '确认替换' : '保存') }}</view>
      <view v-else class="tb"></view>
    </view>

    <!-- 视图层画布：裁剪界面画在这里；结果页时隐藏 -->
    <view id="cropStage" class="crop-stage" :class="{ hidden: step !== 'crop' }" :cmd="cmd" :change:cmd="eng.onCmd"></view>

    <!-- 结果预览 -->
    <view v-if="step === 'result'" class="result">
      <swiper class="swiper" :current="idx" @change="onSwipe" :style="{ height: swiperH }">
        <swiper-item v-for="(it, i) in slides" :key="it.key">
          <view class="slide">
            <view v-if="it.out && !it.err" class="slide-img">
              <ZoomImage :src="urlOf(it.out)" :active="idx===i" @open="inspect(it,false)" />
            </view>
            <view v-else-if="!busyText" class="slide-wait col tap" @click="retry(it)">
              <text>{{ it.err || '排版未完成' }}</text>
              <text>点此重试</text>
            </view>
            <view v-if="it.composite" class="badge">A4 排版预览（按原件 1:1 尺寸）</view>
            <view v-else-if="it.out && !it.err && !it.detected && !it.checked" class="badge warn tap" @click="startCrop">请检查{{ mode === 'card' ? '证件边缘' : '纸边' }} · 点此调整</view>
          </view>
        </swiper-item>
      </swiper>
      <view v-if="!panel" class="review row">
        <text>{{ idx+1 }} / {{ slides.length }}</text>
        <text v-if="pendingReview.length" class="alert tap" @click="review">{{ mode === 'card' ? '检查证件边缘' : '检查纸边' }} · {{ pendingReview.length }} 页</text>
        <text v-if="cur && cur.out" class="tap" @click="inspect(cur)">{{ cur.raw ? '对比原图' : '查看成品' }}</text>
        <text v-if="mode==='doc' && !replace" class="tap" @click="addMore()">＋ 添加页</text>
      </view>
      <scroll-view v-if="slides.length > 1 && !panel" scroll-x class="strip" :scroll-into-view="'th' + idx">
        <view class="strip-row row">
          <view v-for="(it, i) in slides" :key="it.key" :id="'th' + i" class="th tap" :class="{ on: i === idx }" @click="idx = i">
            <image v-if="it.composite ? composite && composite.thumb : it.thumb" class="th-img" mode="aspectFit" :src="urlOf(it.composite ? composite.thumb : it.thumb)" />
            <view v-else class="th-wait"></view>
            <text class="th-n">{{ it.err ? '失败' :  it.composite ? 'A4' : mode === 'card' ? i : i + 1 }}</text>
          </view>
        </view>
      </scroll-view>
      <view v-else-if="panel" class="dots row">
        <text class="pg">{{ idx + 1 }} / {{ slides.length }}</text>
      </view>
    </view>

    <!-- 滤镜面板 -->
    <view v-if="step === 'result' && panel === 'filter'" class="panel">
      <scroll-view scroll-x class="fl-scroll">
        <view class="fl-row row">
          <view v-for="f in filterList" :key="f.key" class="fl tap" :class="{ on: tgt && tgt.filter === f.key }" @click="setFilter(f.key)">
            <view class="fl-img-wrap">
              <image v-if="thumbs[f.key]" class="fl-img" mode="aspectFill" :src="thumbs[f.key]" />
              <view v-else class="fl-img ph"></view>
            </view>
            <text class="fl-t">{{ f.name }}</text>
          </view>
        </view>
      </scroll-view>
      <view class="row panel-foot">
        <text class="pf-tip">{{ mode === 'page' ? '再点一次当前滤镜，会用新版算法重新处理' : '滤镜只改变成品，随时可以换回' }}</text>
        <view class="flex1"></view>
        <view v-if="items.length > 1" class="pill tap" @click="applyAll">应用到全部页</view>
      </view>
    </view>

    <!-- 调节面板 -->
    <view v-if="step === 'result' && panel === 'adjust' && tgt" class="panel">
      <view class="adj row">
        <text class="adj-t">亮度</text>
        <slider class="flex1" :value="tgt.brightness || 0" min="-50" max="50" block-size="20" activeColor="#2f6bff" backgroundColor="#3a3d42" @change="(e) => setAdjust('brightness', e.detail.value)" />
        <text class="adj-v">{{ tgt.brightness || 0 }}</text>
      </view>
      <view class="adj row">
        <text class="adj-t">对比度</text>
        <slider class="flex1" :value="tgt.contrast || 0" min="-50" max="50" block-size="20" activeColor="#2f6bff" backgroundColor="#3a3d42" @change="(e) => setAdjust('contrast', e.detail.value)" />
        <text class="adj-v">{{ tgt.contrast || 0 }}</text>
      </view>
      <view class="row panel-foot">
        <view class="flex1"></view>
        <view class="pill tap" @click="resetAdjust">恢复默认</view>
      </view>
    </view>

    <!-- 底部工具栏 -->
    <view v-if="step === 'result'" class="tools row">
      <view v-if="cur && !cur.composite" class="tool tap" @click="startCrop"><image class="ico" src="/static/icons/crop-white.svg" /><text>裁剪</text></view>
      <view class="tool tap" :class="{ on: panel === 'filter' }" @click="togglePanel('filter')"><image class="ico" src="/static/icons/filter-white.svg" /><text>滤镜</text></view>
      <view v-if="cur && !cur.composite" class="tool tap" @click="rotate"><image class="ico" src="/static/icons/rotate-white.svg" /><text>旋转</text></view>
      <view v-if="mode !== 'card' && cur && !cur.composite" class="tool tap" @click="chooseDewarp"><image class="ico" src="/static/icons/magic-white.svg" /><text>拉正</text></view>
      <view class="tool tap" @click="moreTools"><image class="ico" src="/static/icons/more-white.svg" /><text>更多</text></view>
    </view>

    <!-- 裁剪时的底栏 -->
    <view v-if="step === 'crop'" class="crop-bar row">
      <view class="cb tap" @click="cancelCrop">取消</view>
      <view class="flex1 row center">
        <view class="pill dark tap" @click="cropAuto"><image class="ico-s" src="/static/icons/magic-white.svg" /><text>自动识别</text></view>
        <view class="pill dark tap" @click="cropFull"><image class="ico-s" src="/static/icons/full-white.svg" /><text>全图</text></view>
      </view>
      <view class="cb ok tap" :class="{ disabled: !cropValid }" @click="confirmCrop">确定</view>
    </view>
    <view v-if="step === 'crop'" class="crop-tip row">
      <view class="tap" @click="resizeCrop(0.99)">内收</view>
      <view class="tap" @click="send('corner')">查看四角</view>
      <view class="tap" @click="resizeCrop(1/0.99)">外扩</view>
    </view>

    <PhotoPreview v-if="inspectUrls.length" :urls="inspectUrls" :index="inspectIndex" :labels="['扫描结果','原照片']"
      @close="inspectUrls=[]" @change="inspectIndex=$event" />
    <view v-if="busyText" class="mask busy-mask">
      <view class="busy-box">
        <view v-if="step === 'loading'" class="spinner"></view>
        <view class="progress-row"><text>{{ busyText }}</text><text v-if="step !== 'loading'" class="percent">{{ progress }}%</text></view>
        <view v-if="step !== 'loading'" class="track"><view class="fill" :style="{ width: progress + '%' }"></view></view>
        <text v-if="stageText" class="stage-t">{{ stageText }}</text>
      </view>
    </view>
  </view>
</template>

<script>
import { session } from '../../utils/session.js';
import { choosePhotos } from '../../utils/album.js';
import { urlOf, writeBase64, remove, removeDir, copyIn } from '../../utils/fs.js';
import { getSettings, setSettings, getDoc, saveDoc, newId, defaultName, removePageFiles, recordPerf, uniqueName } from '../../utils/store.js';
import { FILTERS, filterName } from '../../cv/filters.js';
import { cardType, PAPERS } from '../../cv/paper.js';
import ZoomImage from '../../components/ZoomImage.vue';
import PhotoPreview from '../../components/PhotoPreview.vue';

export default {
  components: { ZoomImage, PhotoPreview },
  data() {
    return {
      inspectUrls: [], inspectIndex: 0,
      cmd: null,
      step: 'loading', // loading | result | crop
      mode: 'doc', // doc | card | page
      items: [],
      composite: null, // 证件拼版结果 { out, thumb, w, h }
      idx: 0,
      panel: '',
      thumbs: {},
      thumbsFor: '',
      busyText: '正在加载图像引擎…',
      stageText: '',
      progress: 0,
      progressIndex: 0,
      progressTotal: 1,
      cropValid: true,
      cropIdx: -1,
      cropQuad: null,
      settings: getSettings(),
      spec: null,
      docId: '',
      isNew: true,
      draftName:'', nameEdited:false, anchor:'', replace:false, swapId:'',
      pageId: '',
      then: '',
      engineReady: false,
      created: new Set(),
      saving: false,
      swiperH: '60vh',
    };
  },
  computed: {
    slides() {
      const s = this.items.map((it) => ({ ...it, key: it.id }));
      if (this.mode === 'card') s.unshift({ key: 'composite', composite: true, out: this.composite && this.composite.out, filter: 'original' });
      return s;
    },
    cur() {
      return this.slides[this.idx] || null;
    },
    curItem() {
      const c = this.cur;
      return c && !c.composite ? this.items.find((it) => it.id === c.id) : null;
    },
    tgt() {
      return this.targets()[0] || null;
    },
    // 失败的页可重试，用户也可以明确删除该页。
    allDone() {
      return !this.busyText && this.items.length && this.items.every(it => !it.err && it.out)
        && (this.mode !== 'card' || (this.composite && this.composite.out));
    },
    title() {
      if (this.step === 'crop') return '裁剪';
      if (this.step === 'loading') return '处理中';
      if (this.mode === 'card') return this.spec ? this.spec.name : '证件';
      return this.items.length > 1 ? `共 ${this.items.length} 页` : '预览';
    },
    pendingReview() { return this.items.filter(x=>x.out && !x.err && !x.detected && !x.checked); },
    filterList() {
      return this.mode === 'card' ? FILTERS : FILTERS.filter((f) => f.key !== 'card');
    },
  },
  onLoad() {
    const p = session.pending;
    session.pending = null;
    if (!p) { uni.navigateBack(); return; }
    const sys = uni.getSystemInfoSync();
    this.swiperH = sys.windowHeight - (sys.statusBarHeight || 0) - 52 - 202 - (sys.safeAreaInsets?.bottom || 0) + 'px';
    this.anchor=p.anchor||'';
    this.replace=!!p.replace;
    this.then = p.then || '';
    this.docId = p.docId;
    session.activeDocId = p.docId;
    this.isNew = !!p.isNew;
    if (p.mode === 'page') {
      // 重新编辑已有的页（一页，或 pageIds 给出的多页：文档页的“批量编辑”）
      this.mode = 'page';
      this.pageId = p.pageId;
      const doc = getDoc(p.docId);
      const ids = p.pageIds || [p.pageId];
      const pages = doc ? doc.pages.filter((x) => ids.includes(x.id)) : [];
      if (!pages.length) { uni.navigateBack(); return; }
      this.items = pages.map((page) => ({ ...page, orig: { ...page }, detected: true }));
      this.idx = Math.max(0, pages.findIndex((x) => x.id === p.pageId));
      this.wantCrop = !!p.crop;
    } else {
      this.mode = p.mode === 'card' ? 'card' : 'doc';
      if (this.mode === 'card') this.spec = cardType(p.cardType);
      const s = this.settings;
      this.items = p.raws.map((raw) => ({
        id: newId(), raw, quad: null, detected: false, warp: '', out: '', thumb: '',
        filter: this.mode === 'card' ? 'card' : s.filter, rotate: 0, brightness: 0, contrast: 0,
        w: 0, h: 0, paper: null, dewarp: this.mode === 'card' ? false : s.dewarp, err: '',
      }));
    }
  },
  onShow() {
    const more = session.appendRaws;
    session.appendRaws = null;
    if (more && more.length) this.appendRaws(more);
  },
  onBackPress(e) {
    if (this.inspectUrls.length) { this.inspectUrls = []; return true; }
    if (e.from === 'backbutton') { this.back(); return true; }
    return false;
  },
  methods: {
    urlOf,
    review() {
      const it=this.pendingReview[0];
      if (!it) return;
      this.idx=this.items.indexOf(it)+(this.mode==='card'?1:0);
      const actions=['保留此页',this.mode==='card'?'调整证件边缘':'调整纸边'];
      if(this.mode==='doc') actions.push('重拍或替换');
      uni.showActionSheet({itemList:actions,success:({tapIndex})=>{
        if(tapIndex===0) it.checked=true;
        if(tapIndex===1) this.startCrop();
        if(tapIndex===2) this.addMore(it.id);
      }});
    },
    moreTools() {
      const it=this.curItem;
      const actions={'亮度与对比度':()=>this.togglePanel('adjust')};
      if(it && this.mode!=='card') actions['签名']=()=>this.sign();
      if(it && this.mode==='doc') {
        actions['重拍或替换本页']=()=>this.addMore(it.id);
        if(!this.replace && !it.half && it.w>it.h*1.1) actions['拆成两页']=()=>this.splitBook();
        if(this.items.length>1) actions['删除本页']=()=>this.removeCur();
      }
      if(this.isNew && this.mode==='doc') actions['保存并导出']=()=>this.save(true);
      const itemList=Object.keys(actions);
      uni.showActionSheet({itemList,success:({tapIndex})=>actions[itemList[tapIndex]]()});
    },
    async suggestName() {
      if(this.nameEdited) return;
      const first=this.items[0];
      if(this.isNew && this.mode==='doc' && this.settings.titleOCR && first?.out && !first.err) {
        this.busyText='正在识别首页标题…';
        const r=await this.job('title',{url:urlOf(first.out)},6000);
        this.draftName=r.title||'';
      }
      if(this.isNew && this.mode==='doc' && !this.draftName) this.draftName=defaultName();
    },
    inspect(it,original=true) {
      const urls = [urlOf(it.out)];
      if (it.raw) urls.push(urlOf(it.raw));
      this.inspectIndex = original && it.raw ? 1 : 0;
      this.inspectUrls = urls;
    },
    beginPage(index, total) {
      this.progressIndex = index;
      this.progressTotal = total + (this.mode === 'card' ? 1 : 0);
      this.progress = Math.floor(100 * index / this.progressTotal);
      this.stageText = '读取图片';
    },
    async retry(slide) {
      if (this.busyText) return;
      const it = slide.composite ? this.items.find(x => x.err || !x.out) : this.curItem;
      this.busyText = '重新处理';
      if (it) await this.processItem(it, it.quad);
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
    },
    paperLabel(it) {
      return it.paper && PAPERS[it.paper] ? `已匹配 ${PAPERS[it.paper].name} 纸张比例` : '';
    },
    send(type, extra) {
      this.cmd = { id: Date.now() + Math.random(), type, ...extra };
    },
    // 视图层（renderjs）发来的消息都走这里
    async onView(e) {
      if (e.type === 'ready') {
        this.engineReady = true;
        if (this.mode === 'page') {
          this.busyText = '';
          this.step = 'result';
          if (this.wantCrop) this.startCrop();
        } else {
          this.processAll();
        }
      } else if (e.type === 'fatal') {
        this.busyText = '';
        uni.showModal({ title: '图像引擎加载失败', content: e.error || '', showCancel: false, success: () => uni.navigateBack() });
      } else if (e.type === 'write') {
        // 视图层写不了文件时，由逻辑层代写
        try { await writeBase64(e.rel, e.b64); this.send('ack', { req: e.req, ok: true }); } catch (err) { this.send('ack', { req: e.req, ok: false, error: String(err && err.message) }); }
      } else if (e.type === 'signPicked') {
        this.onSignPicked(e.rel);
      } else if (e.type === 'placed') {
        this.onPlaced(e);
      } else if (e.type === 'stage') {
        if (!this._jobs || !this._jobs[e.req]) return;
        this.stageText = e.text;
        this.progress = Math.max(this.progress, Math.floor((100 * this.progressIndex + e.percent) / this.progressTotal));
      } else if (e.type === 'done') {
        this.resolveJob(e);
      } else if (e.type === 'thumbs') {
        if (e.forKey === this.thumbsFor) this.thumbs = e.list;
      } else if (e.type === 'quad') {
        this.cropQuad = e.quad;
        this.cropValid = e.valid;
      }
    },
    // 每个任务发给视图层后等它回 done
    // 超时（默认 5 分钟；模拟器上一页就要一两分钟）当作失败：视图层万一崩了（比如内存不够），界面不至于一直转圈
    job(type, payload, timeoutMs = 300000) {
      return new Promise((resolve) => {
        const req = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        this._jobs = this._jobs || {};
        const timer = setTimeout(() => {
          if (this._jobs[req]) { delete this._jobs[req]; resolve({ ok: false, error: '处理超时' }); }
        }, timeoutMs);
        this._jobs[req] = (e) => { clearTimeout(timer); resolve(e); };
        this.send(type, { ...payload, req });
      });
    },
    resolveJob(e) {
      const r = this._jobs && this._jobs[e.req];
      if (r) {
        if (e.ok) this.progress = Math.floor(100 * (this.progressIndex + 1) / this.progressTotal);
        this.stageText = '';
        delete this._jobs[e.req];
        r(e);
      }
    },
    track(rel) {
      if (rel) this.created.add(rel);
      return rel;
    },
    names(it) {
      const t = Date.now().toString(36);
      const base = `docs/${this.docId}/${it.id}`;
      return { warp: `${base}_w${t}.jpg`, out: `${base}_f${t}.jpg`, thumb: `${base}_t${t}.jpg` };
    },
    procOpts(it) {
      const s = this.settings;
      return {
        dewarp: !!it.dewarp,
        forceCurve: !!it.forceCurve,
        manual: !!it.manual,
        paper: s.paperMatch ? 'auto' : 'none',
        autoRotate: s.autoRotate,
        card: this.mode === 'card' ? { w: this.spec.w, h: this.spec.h, r: this.spec.r } : null,
        filter: it.filter, rotate: it.rotate, brightness: it.brightness, contrast: it.contrast, textsr: s.textsr,
        half: it.half || '',
        marks: (it.marks || []).map((m) => ({ url: urlOf(m.sign), x: m.x, y: m.y, w: m.w, h: m.h })),
      };
    },
    // 整页处理：（找四角）→ 拉正 → 滤镜 → 存文件
    async processItem(it, quad, index = 0, total = 1) {
      this.beginPage(index, total);
      const names = this.names(it);
      let r = await this.job('process', { url: urlOf(it.raw), quad: quad || null, opts: this.procOpts(it), names });
      if (!r.ok && it.dewarp) {
        // 展平出错时退回平面拉正再试一次
        it.dewarp = false;
        it.forceCurve = false;
        r = await this.job('process', { url: urlOf(it.raw), quad: quad || null, opts: this.procOpts(it), names });
      }
      if (!r.ok) { it.err = r.error || '处理失败'; it.quad = quad; return false; }
      if (r.timing) recordPerf(r.size, r.timing);
      const old = { warp: it.warp, out: it.out, thumb: it.thumb };
      Object.assign(it, { quad: r.quad, detected: r.detected, warp: this.track(names.warp), out: this.track(names.out), thumb: this.track(names.thumb), w: r.w, h: r.h, paper: r.paper, err: '' });
      it.how = r.how;
      if (it.forceCurve && r.how !== '展平') it.forceCurve = it.dewarp = false;
      it.filter = r.filter;
      it.autoAngle = r.angle;
      await this.dropOld(old);
      return true;
    },
    // 只换滤镜、旋转、调节：从拉正图重新出图
    async renderItem(it, index = 0, total = 1) {
      this.beginPage(index, total);
      const t = Date.now().toString(36);
      const base = `docs/${this.docId}/${it.id}`;
      const names = { out: `${base}_f${t}.jpg`, thumb: `${base}_t${t}.jpg` };
      const r = await this.job('render', { url: urlOf(it.warp), opts: this.procOpts(it), names });
      if (!r.ok) { uni.showToast({ title: '处理失败：' + (r.error || ''), icon: 'none' }); return false; }
      const old = { out: it.out, thumb: it.thumb };
      Object.assign(it, { out: this.track(names.out), thumb: this.track(names.thumb), w: r.w, h: r.h });
      await this.dropOld(old);
      return true;
    },
    // 本次新建、又被替换掉的文件直接删；原来就有的（重新编辑已有页）等保存时再删
    async dropOld(old) {
      for (const k of Object.keys(old)) {
        const rel = old[k];
        if (rel && this.created.has(rel)) { await remove(rel); this.created.delete(rel); }
      }
    },
    async processAll() {
      this.step = 'result';
      const n = this.items.length;
      for (let i = 0; i < n; i++) {
        const it = this.items[i];
        this.busyText = n > 1 ? `正在处理第 ${i + 1}/${n} 页` : '正在识别和增强…';
        await this.processItem(it, null, i, n);
      }
      if (this.mode === 'card') await this.recompose();
      await this.suggestName();
      this.busyText = '';
      if (this.items.some((it) => it.err)) uni.showToast({ title: '有页面处理失败', icon: 'none' });
    },
    async recompose() {
      const old = this.composite;
      this.composite = null;
      if (this.items.some(it => it.err || !it.out)) {
        this.idx = 1 + this.items.findIndex(it => it.err || !it.out);
        return;
      }
      this.progressIndex = this.progressTotal - 1;
      this.busyText = '正在排版…';
      const t = Date.now().toString(36);
      const names = { out: `docs/${this.docId}/card_f${t}.jpg`, thumb: `docs/${this.docId}/card_t${t}.jpg` };
      const r = await this.job('compose', { faces: this.items.filter((it) => it.out && !it.err).map((it) => urlOf(it.out)), spec: { w: this.spec.w, h: this.spec.h, r: this.spec.r }, names });
      this.busyText = '';
      if (!r.ok) { uni.showToast({ title: '排版失败：' + (r.error || ''), icon: 'none' }); return; }
      this.composite = { out: this.track(names.out), thumb: this.track(names.thumb), w: r.w, h: r.h };
      if (old) await this.dropOld({ out: old.out, thumb: old.thumb });
    },
    onSwipe(e) {
      this.idx = e.detail.current;
      if (this.panel === 'filter') this.loadThumbs();
    },
    togglePanel(p) {
      this.panel = this.panel === p ? '' : p;
      if (this.panel === 'filter') this.loadThumbs();
    },
    // 当前操作对象：普通页就是这一页；证件的排版预览页对应所有面
    targets() {
      if (this.curItem) return this.curItem.warp ? [this.curItem] : [];
      return this.mode === 'card' ? this.items.filter((it) => it.warp) : [];
    },
    loadThumbs() {
      const it = this.targets()[0];
      if (!it || !it.warp) { this.thumbs = {}; return; }
      const key = it.warp + '|' + it.rotate;
      if (this.thumbsFor === key) return;
      this.thumbsFor = key;
      this.thumbs = {};
      this.send('thumbs', { url: urlOf(it.warp), rotate: it.rotate, keys: this.filterList.map((f) => f.key), forKey: key });
    },
    async afterChange(it) {
      this.busyText = '处理中…';
      const ok=await this.renderItem(it);
      if (this.mode === 'card' && ok) await this.recompose();
      this.busyText = '';
      return ok;
    },
    async setFilter(key) {
      // 旧文档点当前滤镜也要重新出图（成品可能是旧版算法做的）；这次进来已经出过图的才跳过
      const ts = this.targets().filter((it) => it.filter !== key || !this.created.has(it.out));
      if (!ts.length) return;
      this.busyText = '处理中…';
      for (const [i, it] of ts.entries()) {
        const prev = it.filter;
        it.filter = key;
        if (!await this.renderItem(it, i, ts.length)) it.filter = prev;
      }
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
    },
    async applyAll() {
      const it = this.curItem;
      if (!it) return;
      const key = it.filter;
      const todo = this.items.filter(x => x.warp && (x.filter !== key || !this.created.has(x.out)));
      const n = todo.length;
      let failed = 0;
      for (let i = 0; i < n; i++) {
        const x = todo[i], prev = x.filter;
        x.filter = key;
        this.busyText = `应用“${filterName(key)}” ${i + 1}/${n}`;
        if (!await this.renderItem(x, i, n)) { x.filter = prev; failed++; }
      }
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
      uni.showToast({ title: failed ? `${failed} 页未能应用滤镜` : '已应用到全部页', icon: 'none' });
    },
    async rotate() {
      const it = this.curItem;
      if (!it) {
        uni.showToast({ title: '请先滑到要旋转的那一面', icon: 'none' });
        return;
      }
      const previous=it.rotate;
      it.rotate = ((it.rotate || 0) + 90) % 360;
      if (!await this.afterChange(it)) it.rotate=previous;
      if (this.panel === 'filter') this.loadThumbs();
    },
    async setAdjust(k, v) {
      const ts = this.targets();
      if (!ts.length) return;
      this.busyText = '处理中…';
      for (const [i, it] of ts.entries()) {
        const prev = it[k];
        it[k] = v;
        if (!await this.renderItem(it, i, ts.length)) it[k] = prev;
      }
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
    },
    async resetAdjust() {
      const ts = this.targets().filter((it) => it.brightness || it.contrast);
      if (!ts.length) return;
      this.busyText = '处理中…';
      for (const [i, it] of ts.entries()) {
        const { brightness, contrast } = it;
        it.brightness = 0;
        it.contrast = 0;
        if (!await this.renderItem(it, i, ts.length)) Object.assign(it, { brightness, contrast });
      }
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
    },
    // 书本摊开拍的左右两页：拆成两页（按中缝），原页变成左页，后面插入右页
    splitBook() {
      const it = this.curItem;
      if (!it) return;
      uni.showModal({
        title: '拆成左右两页？',
        content: '适合摊开拍的书本、对折的宣传册。会按中缝自动拆开',
        success: async ({ confirm }) => {
          if (!confirm) return;
          it.half = 'L';
          const i = this.items.indexOf(it);
          this.items.splice(i + 1, 0, { ...it, id: newId(), half: 'R', warp: '', out: '', thumb: '', err: '' });
          // 要改数组里的响应式对象，改原始对象界面不会刷新
          const right = this.items[i + 1];
          this.busyText = '拆分左页…';
          await this.processItem(it, it.quad, 0, 2);
          this.busyText = '拆分右页…';
          await this.processItem(right, right.quad, 1, 2);
          this.busyText = '';
          this.thumbsFor = '';
        },
      });
    },
    // —— 继续添加页面 ——
    addMore(swapId='') {
      this.swapId=swapId;
      uni.showActionSheet({
        itemList: swapId ? ['重拍本页（不保留签名）','相册替换（不保留签名）'] : ['拍照添加', '从相册添加'],
        success: ({ tapIndex }) => {
          if (tapIndex === 0) {
            uni.navigateTo({ url: `/pages/camera/camera?mode=doc&multi=${swapId?0:1}&docId=${this.docId}&back=1&replace=${swapId?1:0}` });
            return;
          }
          choosePhotos({
            count: swapId ? 1 : 30,
            success: async (res) => {
              const raws = [];
              try {
                for (let i = 0; i < res.tempFilePaths.length; i++) raws.push(await copyIn(res.tempFilePaths[i], `docs/${this.docId}/r${Date.now().toString(36)}_${i}.jpg`));
              } catch (e) {
                uni.showToast({ title: '读取图片失败', icon: 'none' });
              }
              if (raws.length) this.appendRaws(raws);
            },
          });
        },
      });
    },
    async appendRaws(raws) {
      const s = this.settings;
      const fresh = raws.map((raw) => ({
        id: newId(), raw, quad: null, detected: false, warp: '', out: '', thumb: '',
        filter: s.filter, rotate: 0, brightness: 0, contrast: 0, w: 0, h: 0, paper: null, dewarp: s.dewarp, err: '',
      }));
      // 新拍的照片也算本次新建的文件，放弃时要删
      raws.forEach((r) => this.created.add(r));
      if (this.swapId) {
        const i=this.items.findIndex(p=>p.id===this.swapId);
        this.swapId='';
        if(i<0) return;
        const old=this.items[i];
        this.busyText='正在处理替换页…';
        if(await this.processItem(fresh[0],null)) {
          this.items.splice(i,1,fresh[0]);
          await this.dropOld({warp:old.warp,out:old.out,thumb:old.thumb});
          if(!this.items.some(p=>p.raw===old.raw)) await remove(old.raw);
          if(!i) await this.suggestName();
        } else uni.showToast({title:'替换失败，已保留原页',icon:'none'});
        this.busyText='';
        return;
      }
      this.items.push(...fresh);
      this.idx = this.slides.length - fresh.length;
      // 要改数组里的响应式对象，改原始对象界面不会刷新
      const added = this.items.slice(-fresh.length);
      for (let i = 0; i < added.length; i++) {
        this.busyText = `正在处理新添加的第 ${i + 1}/${added.length} 页`;
        await this.processItem(added[i], null, i, added.length);
      }
      this.busyText = '';
    },
    // —— 签名 ——
    sign() {
      const it = this.curItem;
      if (!it || !it.out) return;
      const start = () => {
        const saved = (getSettings().signs || []).map((rel) => ({ rel, url: urlOf(rel) }));
        this.send('signPad', { saved });
      };
      if (it.marks && it.marks.length) {
        uni.showActionSheet({
          itemList: ['再加一个签名', '清除这一页的签名'],
          success: async ({ tapIndex }) => {
            if (tapIndex === 0) start();
            else { const prev=it.marks; it.marks=[]; if(!await this.afterChange(it)) it.marks=prev; }
          },
        });
      } else start();
    },
    onSignPicked(rel) {
      const list = [rel, ...(getSettings().signs || []).filter((r) => r !== rel)].slice(0, 6);
      setSettings({ signs: list });
      const it = this.curItem;
      if (it) this.send('place', { page: urlOf(it.out), sign: urlOf(rel), rel });
    },
    async onPlaced(e) {
      const it = this.curItem;
      if (!it || !e.box) return;
      it.marks = [...(it.marks || []), { sign: e.rel, ...e.box }];
      await this.afterChange(it);
    },
    geometryLabel(it) {
      if (it.manual) return '手动裁剪';
      if (it.how === '表格拉正' || it.how === '图文拉正') return it.how;
      return (it.how ? it.how === '展平' : it.dewarp) ? '曲面展平' : '平面拉正';
    },
    chooseDewarp() {
      const it = this.curItem;
      if (!it || this.busyText) return;
      if (!it.raw) return uni.showToast({ title: '未保留原图，无法重新拉正', icon: 'none' });
      const labels = ['自动选择', '仅透视拉正', '曲面展平'];
      if (it.manual) labels[0] = '重新找边并自动选择';
      uni.showActionSheet({
        title: '当前 · '+this.geometryLabel(it),
        itemList: labels,
        success: async ({ tapIndex }) => {
          const previous = { ...it };
          const redetect = it.manual && tapIndex === 0;
          it.dewarp = tapIndex !== 1;
          it.forceCurve = tapIndex === 2;
          if (it.dewarp) it.manual = false;
          this.busyText = '正在拉正纸面…';
          const ok = await this.processItem(it, redetect ? null : it.quad);
          this.busyText = '';
          if (!ok) {
            Object.assign(it, previous, { forceCurve: !!previous.forceCurve, manual: !!previous.manual });
            return uni.showToast({ title: '处理失败，已保留原结果', icon: 'none' });
          }
          this.thumbsFor = '';
          const fallback = tapIndex === 2 && it.how !== '展平';
          uni.showToast({ title: fallback ? '未能展平，已用平面拉正' : '已用' + this.geometryLabel(it), icon: 'none' });
        },
      });
    },
    removeCur() {
      const it = this.curItem;
      if (!it) return;
      uni.showModal({
        title: '删除这一页？',
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          const first=it===this.items[0];
          this.items = this.items.filter((x) => x !== it);
          await this.dropOld({ warp: it.warp, out: it.out, thumb: it.thumb });
          if (this.mode !== 'page' && it.raw && !this.items.some(x => x.raw === it.raw)) {
            await remove(it.raw);
            this.created.delete(it.raw);
          }
          this.idx = Math.min(this.idx, this.slides.length - 1);
          if(first){ await this.suggestName(); this.busyText=""; }
        },
      });
    },
    // —— 裁剪 ——
    startCrop() {
      const it = this.curItem;
      if (!it) return;
      if (!it.raw) { uni.showToast({ title: '这一页没有保留原图，不能重新裁剪', icon: 'none' }); return; }
      this.panel = '';
      this.cropIdx = this.items.indexOf(it);
      this.cropQuad = it.quad;
      this.cropValid = true;
      this.step = 'crop';
      this.$nextTick(() => this.send('crop', { url: urlOf(it.raw), quad: it.quad }));
    },
    cropAuto() {
      this.send('cropAuto', { card: this.mode === 'card' ? this.spec : null });
    },
    resizeCrop(scale) {
      const q = this.cropQuad;
      if (!q || !this.cropValid) return;
      const clamp = v => Math.min(1, Math.max(0, v));
      const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
      this.cropQuad = q.map(p => ({ x: clamp(cx + (p.x - cx) * scale), y: clamp(cy + (p.y - cy) * scale) }));
      this.send('cropSet', { quad: this.cropQuad });
    },
    cropFull() {
      this.send('cropSet', { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] });
    },
    cancelCrop() {
      this.step = 'result';
      this.send('cropHide');
    },
    async confirmCrop() {
      if (!this.cropValid) { uni.showToast({ title: '四边形交叉了，请调整', icon: 'none' }); return; }
      const it = this.items[this.cropIdx];
      const quad = this.cropQuad;
      this.step = 'result';
      this.send('cropHide');
      this.busyText = '处理中…';
      it.manual = true;
      it.dewarp = false;
      it.forceCurve = false;
      await this.processItem(it, quad);
      if (this.mode === 'card') await this.recompose();
      this.busyText = '';
      this.thumbsFor = '';
    },
    // —— 保存 ——
    pageOf(it) {
      const { id, raw, quad, warp, out, thumb, filter, rotate, brightness, contrast, w, h, paper, dewarp, half, marks } = it;
      return { id, raw, quad, warp, out, thumb, filter, rotate, brightness, contrast, w, h, paper, dewarp,
        how: it.how, forceCurve: !!it.forceCurve, manual: !!it.manual, half: half || '', marks: marks || [] };
    },
    async save(exportNow=false) {
      if (!this.allDone || this.saving) {
        const i = this.items.findIndex(it => it.err);
        if (i >= 0) {
          this.idx = i + (this.mode === 'card' ? 1 : 0);
          uni.showToast({ title: '有页面处理失败，请点此页重试', icon: 'none' });
        }
        return;
      }
      this.saving = true;
      if(exportNow) this.then="pdf";
      try { await this.commitPages(); } catch (e) {
        this.saving = false;
        uni.showModal({ title: '未能保存文档', content: '请检查剩余存储空间，再点“完成”重试。', showCancel: false });
      }
    },
    async commitPages() {
      if (this.mode === 'page') {
        const doc = getDoc(this.docId);
        for (const it of this.items) {
          const i = doc.pages.findIndex((x) => x.id === it.id);
          if (i < 0) throw new Error('原页不存在');
          doc.pages[i] = { ...doc.pages[i], ...this.pageOf(it) };
        }
        saveDoc(doc);
        this.created.clear();
        for (const it of this.items) await removePageFiles(it.orig, doc.pages);
        uni.navigateBack();
        return;
      }
      let page;
      const pages = [];
      if (this.mode === 'card') {
        page = { id: newId(), raw: '', quad: null, warp: this.composite.out, out: this.composite.out, thumb: this.composite.thumb, filter: 'original', rotate: 0, brightness: 0, contrast: 0, w: this.composite.w, h: this.composite.h, paper: 'A4', composite: true, parts: this.items.map((it) => this.pageOf(it)) };
        pages.push(page);
      } else {
        for (const it of this.items) pages.push(this.pageOf(it));
      }
      let doc = this.isNew ? null : getDoc(this.docId);
      if (!doc && !this.isNew) throw new Error('原文档读取失败');
      if (!doc) {
        doc = { id: this.docId, name: this.draftName.trim() ? uniqueName(this.draftName.trim()) : defaultName(this.mode === 'card' ? 'card' : 'doc', this.spec && this.spec.name), kind: this.mode === 'card' ? 'card' : 'doc', cardType: this.spec ? this.spec.key : '', created: Date.now(), pages: [] };
      }
      let old;
      if(this.anchor) {
        const i=doc.pages.findIndex(p=>p.id===this.anchor);
        if(i<0 || (this.replace && pages.length!==1)) throw Error('原页已变化');
        if(this.replace) {
          old=doc.pages[i];
          pages[0].id=old.id;
          doc.pages.splice(i,1,pages[0]);
        } else doc.pages.splice(i+1,0,...pages);
      } else doc.pages.push(...pages);
      saveDoc(doc);
      if(old) await removePageFiles(old,doc.pages);
      this.created.clear();
      session.dirty = true;
      if (this.then === 'pdf') uni.redirectTo({ url: `/pages/export/export?id=${doc.id}&fmt=pdf` });
      else if (this.isNew) uni.redirectTo({ url: `/pages/doc/doc?id=${doc.id}` });
      else uni.navigateBack();
    },
    back() {
      if (this.saving || this.busyText) return;
      if (this.step === 'crop') { this.cancelCrop(); return; }
      if (this.panel) { this.panel = ''; return; }
      const fresh = this.mode !== 'page';
      uni.showModal({
        title: fresh ? '放弃这次扫描？' : '放弃修改？',
        content: fresh ? '拍摄的照片和处理结果都不会保存' : '这一页保持原样',
        confirmText: '放弃',
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          if (fresh && this.isNew) {
            await removeDir('docs/' + this.docId);
          } else {
            for (const rel of this.created) await remove(rel);
            if (fresh) for (const raw of new Set(this.items.map((it) => it.raw))) await remove(raw);
          }
          this.created.clear();
          uni.navigateBack();
        },
      });
    },
  },
};
</script>

<script module="eng" lang="renderjs">
import { loadCV, getCV, dbg, readMat, readForDisplay, detectQuad, applyDetection, rectify, render, encodeJpeg, composeCards, errText, modelReady, loadOverlays } from '../../cv/engine.js';
import { recognizeTitle } from '../../cv/title.js';
import { openSignPad, openPlacer } from './sign.js';
import { applyFilter, rotateMat } from '../../cv/filters.js';
import { writeBase64 } from '../../utils/fs.js';
import { Cropper } from './cropper.js';

let owner = null;
let cropper = null;
let cropCanvas = null;
let cropMat = null; // 裁剪页的原图（自动识别时用），小图
const pendingWrites = {};
let viewWrites = true; // 视图层能不能直接写文件
const emit = (p) => owner && owner.callMethod('onView', p);
let queue = Promise.resolve();

// 写文件：先试视图层直接写，失败就交给逻辑层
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

async function stage(c, text, percent) {
  emit({ type: 'stage', req: c.req, text, percent });
  // 让 WebView 有机会在下一段同步 WASM 运算前画出进度。
  await new Promise(resolve => setTimeout(resolve, 20));
}

function thumbOf(mat, overlays) {
  return encodeJpeg(mat, { quality: 0.8, maxSide: 360, overlays }).b64;
}

async function doProcess(c) {
  let src = null, rgb = null, out = null;
  const T = {}; // 各步耗时（毫秒），存进设置页的“处理耗时记录”
  let t = performance.now();
  const lap = (k) => { const n = performance.now(); T[k] = Math.round(n - t); t = n; };
  try {
    const r = await readMat(c.url);
    src = r.mat;
    lap('读图');
    let quad = c.quad, detected = !!c.quad;
    if (!quad) {
      await stage(c, '识别纸张边框', 10);
      const d = await detectQuad(src, { card: c.opts.card });
      applyDetection(c.opts, d, src);
      quad = d.quad; detected = d.detected;
    }
    lap('找边');
    dbg('四角', detected);
    await stage(c, c.opts.dewarp ? '拉正、展平纸面' : '拉正纸面', 30);
    const srcSize = `${src.cols}×${src.rows}`;
    const rec = await rectify(src, quad, c.opts);
    if (rec.info.cuts || rec.info.adjusted || rec.info.cardReview) detected = false;
    src.delete(); src = null;
    rgb = rec.rgb;
    lap(rec.info.how);
    const w = encodeJpeg(rgb, { quality: 0.92, maxSide: 3508 });
    await save(c.names.warp, w.b64);
    lap('存拉正图');
    dbg('拉正图已存');
    await stage(c, '增强画质', 60);
    out = await render(rgb, c.opts);
    lap('增强');
    dbg('出图', out.cols, out.rows);
    await stage(c, '保存扫描图', 90);
    const overlays = await loadOverlays(c.opts.marks);
    const o = encodeJpeg(out, { quality: 0.9, overlays });
    await save(c.names.out, o.b64);
    await save(c.names.thumb, thumbOf(out, overlays));
    lap('存成品');
    dbg('处理完成', T);
    emit({ type: 'done', req: c.req, ok: true, quad, detected, filter: c.opts.filter, w: o.w, h: o.h, paper: rec.info.paper, how: rec.info.how, angle: rec.info.angle, timing: T, size: srcSize });
  } catch (e) {
    dbg('处理出错', errText(e));
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  } finally {
    if (src) src.delete();
    if (rgb) rgb.delete();
    if (out) out.delete();
  }
}

async function doRender(c) {
  let src = null, rgb = null, out = null;
  try {
    const r = await readMat(c.url);
    src = r.mat;
    const cv = getCV();
    rgb = new cv.Mat();
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    src.delete(); src = null;
    await stage(c, '应用调整', 25);
    out = await render(rgb, c.opts);
    await stage(c, '保存扫描图', 85);
    const overlays = await loadOverlays(c.opts.marks);
    const o = encodeJpeg(out, { quality: 0.9, overlays });
    await save(c.names.out, o.b64);
    await save(c.names.thumb, thumbOf(out, overlays));
    emit({ type: 'done', req: c.req, ok: true, w: o.w, h: o.h });
  } catch (e) {
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  } finally {
    if (src) src.delete();
    if (rgb) rgb.delete();
    if (out) out.delete();
  }
}

async function doThumbs(c) {
  const cv = getCV();
  let src = null, rgb = null;
  const list = {};
  try {
    const r = await readMat(c.url, 420);
    src = r.mat;
    rgb = new cv.Mat();
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    if (c.rotate) { const t = rotateMat(cv, rgb, c.rotate); rgb.delete(); rgb = t; }
    for (const key of c.keys) {
      let m = null;
      try {
        m = applyFilter(cv, rgb, key);
        list[key] = 'data:image/jpeg;base64,' + encodeJpeg(m, { quality: 0.75 }).b64;
        emit({ type: 'thumbs', forKey: c.forKey, list: { ...list } });
      } catch (e) { /* 单个滤镜失败不影响其他 */ } finally { if (m) m.delete(); }
      await new Promise((res) => setTimeout(res, 0));
    }
  } catch (e) {
    console.warn(e);
  } finally {
    if (src) src.delete();
    if (rgb) rgb.delete();
  }
}

async function doCompose(c) {
  const cv = getCV();
  const faces = [];
  let page = null;
  try {
    for (const u of c.faces) {
      const r = await readMat(u);
      const rgb = new cv.Mat();
      cv.cvtColor(r.mat, rgb, cv.COLOR_RGBA2RGB);
      r.mat.delete();
      faces.push(rgb);
    }
    await stage(c, '拼版到 A4 纸', 35);
    page = composeCards(faces, c.spec);
    await stage(c, '保存排版图', 80);
    const o = encodeJpeg(page, { quality: 0.92 });
    await save(c.names.out, o.b64);
    await save(c.names.thumb, thumbOf(page));
    emit({ type: 'done', req: c.req, ok: true, w: o.w, h: o.h });
  } catch (e) {
    emit({ type: 'done', req: c.req, ok: false, error: errText(e) });
  } finally {
    faces.forEach((m) => m.delete());
    if (page) page.delete();
  }
}

async function showCrop(c) {
  const box = document.getElementById('cropStage');
  if (!cropper) cropper = new Cropper(box, (quad, valid) => emit({ type: 'quad', quad, valid }));
  try {
    cropCanvas = await readForDisplay(c.url, 1600);
    cropper.setImage(cropCanvas, c.quad || [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    emit({ type: 'quad', quad: cropper.quad, valid: cropper.isValid() });
  } catch (e) {
    emit({ type: 'fatal', error: '原图读取失败：' + errText(e) });
  }
}

async function cropAuto(c) {
  if (!cropCanvas || !cropper) return;
  const cv = getCV();
  const ctx = cropCanvas.getContext('2d');
  const m = cv.matFromImageData(ctx.getImageData(0, 0, cropCanvas.width, cropCanvas.height));
  try {
    const d = await detectQuad(m, { card: c.card });
    cropper.setQuad(d.quad);
    emit({ type: 'quad', quad: cropper.quad, valid: cropper.isValid() });
  } finally {
    m.delete();
  }
}

function run(fn) {
  queue = queue.then(fn).catch((e) => console.warn(e));
}

export default {
  mounted() {
    owner = this.$ownerInstance;
    loadCV()
      .then(() => {
        emit({ type: 'ready' });
        // 后台预热模型，第一页处理时少等一会儿
        modelReady('docseg');
      })
      .catch((e) => emit({ type: 'fatal', error: errText(e) }));
  },
  methods: {
    onCmd(c, old, ownerInstance) {
      if (!c) return;
      owner = ownerInstance || owner;
      dbg('命令', c.type);
      if (c.type === 'process') run(() => doProcess(c));
      else if (c.type === 'title') run(async()=>{
        let title='';
        try { title=await recognizeTitle(await readForDisplay(c.url,1600)); } catch { /* 缺少模型时仍可保存 */ }
        emit({type:'done',req:c.req,ok:true,title});
      });
      else if (c.type === 'render') run(() => doRender(c));
      else if (c.type === 'thumbs') run(() => doThumbs(c));
      else if (c.type === 'compose') run(() => doCompose(c));
      else if (c.type === 'crop') { document.getElementById('cropStage').style.display = 'block'; run(() => showCrop(c)); }
      else if (c.type === 'cropAuto') run(() => cropAuto(c));
      else if (c.type === 'corner') { if (cropper) cropper.inspectCorner(); }
      else if (c.type === 'cropSet') { if (cropper) { cropper.setQuad(c.quad); emit({ type: 'quad', quad: cropper.quad, valid: cropper.isValid() }); } }
      else if (c.type === 'cropHide') { /* 逻辑层用样式隐藏 */ }
      else if (c.type === 'signPad') {
        openSignPad(c.saved.map((x) => ({ src: x.url, url: x.rel })), async (r) => {
          if (!r) return;
          if (r.url) { emit({ type: 'signPicked', rel: r.url }); return; }
          const rel = `signs/s${Date.now().toString(36)}.png`;
          try { await save(rel, r.dataUrl.split(',')[1]); emit({ type: 'signPicked', rel }); } catch (e) { console.warn(e); }
        });
      } else if (c.type === 'place') {
        openPlacer(c.page, c.sign, (box) => { if (box) emit({ type: 'placed', rel: c.rel, box }); });
      }
      else if (c.type === 'ack') {
        const p = pendingWrites[c.req];
        if (p) { delete pendingWrites[c.req]; c.ok ? p.resolve() : p.reject(new Error(c.error || '写文件失败')); }
      }
    },
  },
};
</script>

<style scoped>
.edit { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: #15171a; color: #fff; display: flex; flex-direction: column; }
.top { height: 52px; padding: 0 8px; }
.center { align-items: center; justify-content: center; }
.t { font-size: 16px; font-weight: 600; }
.t-sub { font-size: 11px; color: rgba(255, 255, 255, 0.55); margin-top: 2px; }
.tb { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; }
.done { background: var(--c-primary); color: #fff; font-size: 14px; font-weight: 600; padding: 7px 16px; border-radius: 16px; margin-right: 6px; }
.done.disabled { opacity: 0.4; }
.crop-stage { position: absolute; left: 0; right: 0; top: calc(var(--status-bar-height) + 52px); bottom: calc(122px + env(safe-area-inset-bottom)); }
.crop-stage.hidden { visibility: hidden; pointer-events: none; }
.result { flex: 1; display: flex; flex-direction: column; }
.swiper { width: 100%; }
.slide { width: 100%; height: 100%; position: relative; display: flex; align-items: center; justify-content: center; }
.slide-img { width: 92%; height: 96%; }
.slide-wait { align-items: center; color: rgba(255, 255, 255, 0.7); font-size: 13px; }
.badge { position: absolute; bottom: 10px; left: 50%; transform: translateX(-50%); background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 12px; padding: 5px 12px; border-radius: 14px; white-space: nowrap; }
.badge.warn { background: rgba(240, 68, 56, 0.85); }
.dots { justify-content: center; padding: 6px 0; }
.strip { width: 100%; white-space: nowrap; height: 62px; }
.strip-row { padding: 4px 12px; }
.th { position: relative; width: 40px; height: 52px; margin-right: 8px; border-radius: 5px; border: 2px solid transparent; background: #24272b; flex-shrink: 0; overflow: hidden; }
.th.on { border-color: var(--c-primary); }
.th-img { width: 40px; height: 52px; }
.th-wait { width: 40px; height: 52px; background: #2c3036; }
.th-n { position: absolute; right: 2px; bottom: 1px; font-size: 10px; color: #fff; background: rgba(0, 0, 0, 0.55); padding: 0 3px; border-radius: 3px; }
.pg { font-size: 12px; color: rgba(255, 255, 255, 0.65); background: rgba(255, 255, 255, 0.1); padding: 2px 10px; border-radius: 10px; }
.panel { position: absolute; left: 0; right: 0; bottom: calc(70px + env(safe-area-inset-bottom)); background: #1f2226; padding: 12px 0 8px; border-radius: 14px 14px 0 0; }
.fl-scroll { width: 100%; white-space: nowrap; }
.fl-row { padding: 0 10px; }
.fl { display: inline-flex; flex-direction: column; align-items: center; margin: 0 5px; }
.fl-img-wrap { width: 62px; height: 80px; border-radius: 8px; overflow: hidden; border: 2px solid transparent; }
.fl.on .fl-img-wrap { border-color: var(--c-primary); }
.fl-img { width: 62px; height: 80px; }
.fl-img.ph { background: #2c3036; }
.fl-t { font-size: 12px; color: rgba(255, 255, 255, 0.75); margin-top: 5px; }
.fl.on .fl-t { color: #fff; font-weight: 600; }
.panel-foot { padding: 8px 14px 2px; }
.pf-tip { font-size: 11px; color: rgba(255, 255, 255, 0.4); }
.pill { display: flex; flex-direction: row; align-items: center; background: rgba(47, 107, 255, 0.18); color: #8fb0ff; font-size: 13px; padding: 6px 14px; border-radius: 16px; }
.pill.dark { background: rgba(255, 255, 255, 0.1); color: #fff; margin: 0 6px; }
.pill .ico-s { margin-right: 5px; }
.adj { padding: 4px 16px; }
.adj-t { width: 52px; font-size: 13px; color: rgba(255, 255, 255, 0.8); }
.adj-v { width: 34px; text-align: right; font-size: 12px; color: rgba(255, 255, 255, 0.6); }
.tools { position: absolute; left: 0; right: 0; bottom: 0; height: 70px; padding-bottom: env(safe-area-inset-bottom); background: #15171a; justify-content: flex-start; border-top: 1px solid rgba(255, 255, 255, 0.06); overflow-x: auto; overflow-y: hidden; }
.tool { display: flex; flex-direction: column; align-items: center; font-size: 11px; color: rgba(255, 255, 255, 0.85); flex: 1 1 0; min-height:48px; justify-content:center; white-space: nowrap; }
.tool .ico { margin-bottom: 4px; }
.tool.on { color: #8fb0ff; }
.crop-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 70px; padding: 0 8px env(safe-area-inset-bottom); background: #15171a; }
.cb { width: 64px; text-align: center; font-size: 15px; color: rgba(255, 255, 255, 0.85); padding: 10px 0; }
.cb.ok { color: #8fb0ff; font-weight: 700; }
.cb.disabled { opacity: 0.4; }
.crop-tip { position: absolute; left: 0; right: 0; bottom: calc(74px + env(safe-area-inset-bottom)); justify-content: center; color: #fff; font-size: 14px; }
.crop-tip .tap { padding: 12px 22px; }
.busy-mask { background: rgba(0, 0, 0, 0.35); }
.progress-row { display: flex; width: 216px; align-items: center; justify-content: space-between; font-size: 15px; font-weight: 600; }
.percent { font-variant-numeric: tabular-nums; color: #91bcff; }
.track { width: 216px; height: 5px; margin: 14px 0 6px; background: rgba(255,255,255,.18); border-radius: 4px; overflow: hidden; }
.fill { height: 100%; background: #72a7ff; border-radius: 4px; transition: width .16s ease-out; }
.stage-t { font-size: 12px; color: rgba(255, 255, 255, 0.6); margin-top: 6px; }
.review{justify-content:space-around;height:44px;font-size:13px;color:#d5e3ff}
.review text{line-height:44px}.review .alert{color:#ffd799}
.name-input{width:100%;height:30px;text-align:center}
.done{border-radius:8px;line-height:28px}
</style>
