<template>
  <view class="cam">
    <!-- 取景画面和描边由视图层（renderjs）画在这个节点里 -->
    <view id="camStage" class="stage" :cmd="cmd" :change:cmd="cam.onCmd"></view>

    <view v-if="grid && ready" class="gridlines" :style="gridStyle">
      <view class="gl v" style="left: 33.33%"></view><view class="gl v" style="left: 66.66%"></view>
      <view class="gl h" style="top: 33.33%"></view><view class="gl h" style="top: 66.66%"></view>
    </view>

    <view v-if="mode === 'card' && ready" class="guide-wrap">
      <view class="guide" :style="{ height: guideH }">
        <view class="gc tl"></view><view class="gc tr"></view><view class="gc bl"></view><view class="gc br"></view>
      </view>
      <text class="guide-t">请将{{ spec.name }}{{ spec.sides[Math.min(raws.length, spec.sides.length - 1)] }}放入框内</text>
    </view>

    <view class="topbar">
      <view class="sb"></view>
      <view class="row bar">
        <view class="tb tap" @click="back"><image class="ico" src="/static/icons/close-white.svg" /></view>
        <view class="flex1"></view>
        <view v-if="torchOk" class="tb tap" @click="toggleTorch"><image class="ico" :src="`/static/icons/${torch ? 'flash' : 'flashoff'}-white.svg`" /></view>
        <view class="tb tap" @click="toggleAuto">
          <image class="ico" src="/static/icons/auto-white.svg" />
          <text class="tb-t" :class="{ on: auto }">{{ auto ? '自动拍' : '手动' }}</text>
        </view>
        <view class="tb tap" @click="grid = !grid"><image class="ico" src="/static/icons/grid-white.svg" /></view>
      </view>
      <view v-if="shooting || hint" class="hint">{{ shooting ? '正在拍摄，请保持稳定' : hint }}</view>
    </view>

    <view v-if="failed" class="fail col">
      <text class="fail-t">{{ useSystem ? '使用系统相机拍照' : '无法打开相机预览' }}</text>
      <text class="fail-s">{{ useSystem ? '在“设置 → 拍照方式”里可以换回 App 内取景' : failMsg }}</text>
      <view class="btn btn-primary tap" style="margin-top: 18px" @click="systemCamera">{{ raws.length ? '继续拍下一张' : '打开系统相机' }}</view>
    </view>

    <view class="bottom">
      <view v-if="replace" class="tabs row"><text class="tab on">替换当前页</text></view>
      <view v-else-if="mode === 'doc'" class="tabs row">
        <text class="tab" :class="{ on: !multi }" @click="multi = false">单张</text>
        <text class="tab" :class="{ on: multi }" @click="multi = true">多页连拍</text>
      </view>
      <view v-else class="tabs row"><text class="tab on">{{ spec.name }} · {{ raws.length }}/{{ spec.sides.length }}</text></view>
      <view class="row ctrl">
        <view class="side tap" @click="album">
          <image class="ico-l" src="/static/icons/image-white.svg" />
          <text class="side-t">相册</text>
        </view>
        <view v-if="!failed" class="shutter tap" :class="{ busy: shooting }" @click="shoot"><view class="shutter-in"></view></view>
        <view v-else class="shutter-ph"></view>
        <view class="side tap" @click="finish">
          <view v-if="raws.length" class="stack">
            <image class="stack-img" mode="aspectFill" :src="lastUrl" />
            <text class="stack-n">{{ raws.length }}</text>
          </view>
          <text v-if="raws.length" class="side-t">{{ mode === 'card' && raws.length < spec.sides.length ? '只要这一面' : '完成' }}</text>
        </view>
      </view>
    </view>
    <view v-if="flashFx" class="flashfx"></view>
  </view>
</template>

<script>
import { getSettings, setSettings, newId } from '../../utils/store.js';
import { urlOf, writeBase64, copyIn, remove } from '../../utils/fs.js';
import { session } from '../../utils/session.js';
import { choosePhotos } from '../../utils/album.js';
import { requestCamera } from '../../utils/native.js';
import { cardType } from '../../cv/paper.js';

export default {
  data() {
    return {
      cmd: null,
      mode: 'doc',
      multi: false, replace:false, anchor:'',
      spec: cardType('idcard'),
      docId: '',
      isNew: true,
      raws: [],
      ready: false,
      failed: false,
      failMsg: '',
      torchOk: false,
      torch: false,
      auto: false,
      grid: true,
      hint: '',
      shooting: false,
      flashFx: false,
      started: false,
      backToEdit: false,
      useSystem: false,
      guideH: '200px',
      rect: null, // 取景画面在屏幕上的位置
    };
  },
  computed: {
    gridStyle() {
      const r = this.rect;
      return r ? { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px' } : {};
    },
    lastUrl() {
      return this.raws.length ? urlOf(this.raws[this.raws.length - 1]) : '';
    },
  },
  async onLoad(q) {
    const s = getSettings();
    this.mode = q.mode === 'card' ? 'card' : 'doc';
    this.replace = q.replace === '1';
    this.anchor = q.anchor || '';
    this.multi = !this.replace && q.multi === '1';
    if (this.mode === 'card') this.spec = cardType(q.type);
    this.docId = q.docId || newId();
    this.isNew = !q.docId;
    session.activeDocId = this.docId;
    this.backToEdit = q.back === '1';
    this.testMode = session.cameraTest || 0;
    session.cameraTest = 0;
    this.auto = !this.testMode && s.autoCapture;
    this.grid = s.grid;
    const sys = uni.getSystemInfoSync();
    this.guideH = Math.round((sys.windowWidth * 0.86 * this.spec.h) / this.spec.w) + 'px';
    if (s.cameraMode === 'system') {
      // 设置里选了系统相机：不开 App 内取景，直接调系统相机
      this.useSystem = true;
      this.failed = true;
      this.systemCamera();
      return;
    }
    const ok = await requestCamera();
    if (!ok) {
      this.failed = true;
      this.failMsg = '没有相机权限，可以在系统设置里打开，或者改用系统相机';
      return;
    }
    this.start();
  },
  onShow() {
    if (this.started && !this.failed) this.start();
  },
  onHide() {
    this.ready = false;
    this.send('stop');
  },
  onUnload() {
    this.send('stop');
  },
  onBackPress(e) {
    if (e.from === 'backbutton' && (this.raws.length || this.shooting)) {
      this.back();
      return true;
    }
    return false;
  },
  methods: {
    send(type, extra) {
      this.cmd = { id: Date.now() + Math.random(), type, ...extra };
    },
    start() {
      this.started = true;
      this.send('start', { auto: this.auto, card: this.mode === 'card', docId: this.docId, testMode: this.testMode });
    },
    onView(e) {
      if (e.type === 'cameraPerf') {
        this.recordCamera(e.metrics);
      } else if (e.type === 'ready') {
        this.ready = true;
        this.failed = false;
        this.torchOk = e.torch;
        if (this.testMode) this.flashHint(this.testMode === 1 ? '测速中，仅取景' : '测速中，取景并读取像素', 4500);
        else if (!this.raws.length) this.flashHint(this.mode === 'card' ? '' : this.auto ? '对准文件，稳定后自动拍摄' : '对准文件，绿框贴合纸边后拍摄', 2500);
      } else if (e.type === 'rect') {
        this.rect = e.rect;
      } else if (e.type === 'fail') {
        this.failed = true;
        this.failMsg = e.error || '';
      } else if (e.type === 'autoShot') {
        if (this.auto) this.shoot();
      } else if (e.type === 'shot') {
        this.onShot(e);
      } else if (e.type === 'shotFail') {
        this.shooting = false;
        uni.showToast({ title: '拍照失败：' + (e.error || ''), icon: 'none' });
      } else if (e.type === 'hint') {
        this.flashHint(e.text, 1500);
      }
    },
    flashHint(text, ms) {
      this.hint = text;
      clearTimeout(this._ht);
      if (text) this._ht = setTimeout(() => (this.hint = ''), ms);
    },
    recordCamera(metrics) {
      try {
        const items = uni.getStorageSync('sk_camera_perf') || [];
        uni.setStorageSync('sk_camera_perf', [metrics, ...items].slice(0, 20));
      } catch (e) { /* 诊断记录不影响拍照 */ }
    },
    shoot() {
      if (this.shooting || !this.ready) return;
      this.shooting = true;
      this._press = Date.now();
      this.send('shoot');
    },
    async onShot(e) {
      this.flashFx = true;
      try { if (typeof plus !== 'undefined') plus.device.vibrate(25); } catch (err) { /* 不支持就算了 */ }
      setTimeout(() => (this.flashFx = false), 160);
      try {
        const t = Date.now();
        const rel = e.rel || (await writeBase64(`docs/${this.docId}/r${Date.now().toString(36)}.jpg`, e.b64));
        this.raws.push(rel);
        this.recordCamera({ ...e.metrics, extraWrite: Date.now() - t, total: Date.now() - this._press, fallback: e.fallback });
        if (e.fallback) uni.showToast({ title: '已使用取景画面，细字可用系统相机重拍', icon: 'none', duration: 3000 });
      } catch (err) {
        this.shooting = false;
        this.send('unsaved');
        uni.showToast({ title: '保存照片失败', icon: 'none' });
        return;
      }
      this.shooting = false;
      if (this.mode === 'card') {
        if (this.raws.length >= this.spec.sides.length) this.finish();
        else this.flashHint(`请翻面，拍摄${this.spec.sides[this.raws.length]}`, 2500);
      } else if (!this.multi) {
        this.finish();
      } else if (this.auto) {
        this.flashHint('已拍摄，请换页。相似页面可手动拍', 2600);
      }
    },
    toggleTorch() {
      this.torch = !this.torch;
      this.send('torch', { on: this.torch });
    },
    toggleAuto() {
      if (this.testMode) { this.flashHint('测速期间仅支持手动拍摄', 1500); return; }
      this.auto = !this.auto;
      setSettings({ autoCapture: this.auto });
      this.send('auto', { on: this.auto });
      this.flashHint(this.auto ? '自动拍摄：画面稳定后自动按快门' : '已切换为手动拍摄', 1500);
    },
    album() {
      if (this.shooting) return;
      const left = this.mode === 'card' ? this.spec.sides.length - this.raws.length : 30;
      choosePhotos({
        count: this.replace ? 1 : Math.max(1, left),
        success: async (res) => {
          uni.showLoading({ title: '读取图片', mask: true });
          try {
            for (let i = 0; i < res.tempFilePaths.length; i++) {
              this.raws.push(await copyIn(res.tempFilePaths[i], `docs/${this.docId}/r${Date.now().toString(36)}_${i}.jpg`));
            }
          } catch (e) {
            uni.showToast({ title: '读取图片失败', icon: 'none' });
          }
          uni.hideLoading();
          if (this.mode === 'card' ? this.raws.length >= this.spec.sides.length : !this.multi) this.finish();
        },
      });
    },
    systemCamera() {
      if (this.shooting) return;
      uni.chooseImage({
        count: 1,
        sizeType: ['original'],
        sourceType: ['camera'],
        success: async (res) => {
          try {
            this.raws.push(await copyIn(res.tempFilePaths[0], `docs/${this.docId}/r${Date.now().toString(36)}.jpg`));
          } catch (e) {
            uni.showToast({ title: '读取照片失败', icon: 'none' });
            return;
          }
          if (this.mode === 'card' ? this.raws.length >= this.spec.sides.length : !this.multi) this.finish();
          else if (this.mode === 'card') this.flashHint(`请翻面，拍摄${this.spec.sides[this.raws.length]}`, 2500);
        },
      });
    },
    finish() {
      if (this.shooting) { this.flashHint('正在保存照片，请稍候', 1200); return; }
      if (!this.raws.length) return;
      this.ready = false;
      this.send('stop');
      if (this.backToEdit) {
        // 从处理页来补拍的：照片交回处理页
        session.appendRaws = this.raws.slice();
        uni.navigateBack();
        return;
      }
      session.pending = {
        mode: this.mode,
        raws: this.raws.slice(),
        docId: this.docId,
        isNew: this.isNew, anchor:this.anchor, replace:this.replace,
        cardType: this.mode === 'card' ? this.spec.key : '',
      };
      uni.redirectTo({ url: '/pages/edit/edit' });
    },
    back() {
      if (this.shooting) { this.flashHint('正在保存照片，请稍候', 1200); return; }
      if (!this.raws.length) return uni.navigateBack();
      uni.showModal({
        title: '放弃拍摄？',
        content: `已拍的 ${this.raws.length} 张照片不会保存`,
        confirmText: '放弃',
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          for (const r of this.raws) await remove(r);
          this.raws = [];
          uni.navigateBack();
        },
      });
    },
  },
};
</script>

<script module="cam" lang="renderjs">
import { loadCV, getCV, detectLive, errText, pageSample, differentPage } from '../../cv/live.js';
import { writeBase64 } from '../../utils/fs.js';

let owner = null;
let stream = null, track = null, video = null, overlay = null, octx = null;
let timer = null, cvReady = false, grab = null, gctx = null;
let quad = null, stable = 0, lastShot = 0, auto = false, card = false, busy = false;
let previous = null, current = null, changedFrames = 0;
let imageCapture = null;
let generation = 0, metrics = null, frameCallback = null, layout = null;
let testMode = 0, lastFrame = -1, frameNumber = 0;
const now = () => performance.now();

// 只保留最近一个取景窗口的数值，不存画面、文档路径或设备标识。
function measureFrame() {
  if (!video.requestVideoFrameCallback) return;
  frameCallback = video.requestVideoFrameCallback((t) => {
    if (!stream || !metrics) return;
    frameNumber++;
    if (!busy && metrics.last) {
      const dt = t - metrics.last;
      if (dt > 0) {
        metrics.intervals[metrics.index++ % 240] = dt;
        if (dt > 100) metrics.stalls++;
      }
    }
    metrics.last = busy ? 0 : t;
    measureFrame();
  });
}

function snapshot() {
  const { first, intervals, stalls, samples, mode } = metrics;
  const sorted = intervals.slice().sort((a,b) => a-b);
  const mean = (a) => a.reduce((s,v) => s + v, 0) / (a.length || 1);
  return { mode, first, stalls, size: video.videoWidth + '×' + video.videoHeight,
    fps: sorted.length ? +(1000 / mean(sorted)).toFixed(1) : null,
    p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] || 0),
    frames: sorted.length, reads: samples.length,
    read: Math.round(mean(samples.map(s => s[0]))),
    detect: Math.round(mean(samples.map(s => s[1]))) };
}
let docId = 'camtmp';
const barH = { top: 90, bottom: 190 }; // 顶栏、底栏的高度，place() 里按实际量
const emit = (p) => owner && owner.callMethod('onView', p);

function stage() { return document.getElementById('camStage'); }

function ensureDom() {
  const st = stage();
  if (!video || !st.contains(video)) {
    video = document.createElement('video');
    video.setAttribute('playsinline', '');
    video.setAttribute('autoplay', '');
    video.muted = true;
    // 透明占位图：不设的话安卓 WebView 在画面出来前会显示一个灰底的大“播放”图标
    video.setAttribute('poster', 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
    video.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:contain;background:#000';
    overlay = document.createElement('canvas');
    overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
    st.appendChild(video);
    st.appendChild(overlay);
    octx = overlay.getContext('2d');
  }
}

async function start(o) {
  if (o.docId !== docId) previous = null;
  auto = !!o.auto; card = !!o.card; docId = o.docId || docId;
  if (stream) return;
  const id = ++generation, started = now();
  testMode = o.testMode || 0;
  ensureDom();
  loadCV().then(() => { cvReady = true; }).catch(() => {});
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前系统不支持页面内取景');
    const opened = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
      audio: false,
    });
    if (id !== generation) { opened.getTracks().forEach(t => t.stop()); return; }
    stream = opened;
    track = stream.getVideoTracks()[0];
    // 对焦：尽量用连续自动对焦
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch (e) { /* 不支持就算了 */ }
    if (id !== generation) return;
    video.srcObject = stream;
    await video.play();
    if (id !== generation) return;
    metrics = { mode: testMode, first: Math.round(now() - started), samples: [], intervals: [], index: 0, stalls: 0, last: 0 };
    lastFrame = -1;
    measureFrame();
    imageCapture = null;
    try { if (window.ImageCapture) imageCapture = new ImageCapture(track); } catch (e) { imageCapture = null; }
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    lastRect = '';
    place();
    window.addEventListener('resize', place);
    video.addEventListener('resize', place);
    emit({ type: 'ready', w: video.videoWidth, h: video.videoHeight, torch: !!caps.torch, ic: !!imageCapture });
    loop();
  } catch (e) {
    if (id !== generation) return;
    stop();
    emit({ type: 'fail', error: (e && e.name ? e.name + '：' : '') + errText(e) });
  }
}

function stop() {
  generation++;
  if (metrics && testMode) emit({ type: 'cameraPerf', metrics: snapshot() });
  metrics = null;
  window.removeEventListener('resize', place);
  if (video) {
    video.removeEventListener('resize', place);
    if (frameCallback != null) video.cancelVideoFrameCallback(frameCallback);
    video.srcObject = null;
  }
  frameCallback = null;
  if (timer) clearTimeout(timer);
  timer = null;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null; track = null; imageCapture = null;
  quad = null; current = null; stable = 0; changedFrames = 0;
  if (octx) octx.clearRect(0, 0, overlay.width, overlay.height);
}

// 视频坐标 → 屏幕坐标。画面完整显示，不裁边：照片是 4:3 全幅的，铺满长屏幕会裁掉两侧近四成，
// 用户把纸对满屏幕，照片里纸却只占三成，像素少、杂物多（真机 11-28）。
// 竖直方向放在顶栏和底栏之间；屏幕短、放不下时允许伸到半透明的底栏下面
function mapper() {
  const W = overlay.clientWidth, H = overlay.clientHeight, vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.min(W / vw, H / vh);
  const h = vh * s, top = barH.top, bottom = barH.bottom;
  const oy = Math.max(0, Math.min(H - h, top + Math.max(0, (H - top - bottom - h) / 2)));
  return { s, ox: (W - vw * s) / 2, oy, vw, vh, W, H };
}

let lastRect = '';
/** 按 mapper 摆放视频，位置变了就告诉逻辑层（网格线要跟着走） */
function place() {
  if (!video || !video.videoWidth) return;
  const t = document.querySelector('.topbar .bar'), b = document.querySelector('.bottom .tabs');
  if (t) barH.top = t.getBoundingClientRect().bottom - stage().getBoundingClientRect().top;
  if (b) barH.bottom = stage().getBoundingClientRect().bottom - b.getBoundingClientRect().top;
  const m = layout = mapper();
  const r = { l: Math.round(m.ox), t: Math.round(m.oy), w: Math.round(m.vw * m.s), h: Math.round(m.vh * m.s) };
  const key = [r.l, r.t, r.w, r.h].join();
  if (key === lastRect) return;
  lastRect = key;
  Object.assign(video.style, { left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px' });
  emit({ type: 'rect', rect: r });
}

function draw() {
  const dpr = window.devicePixelRatio || 1;
  const { W, H } = layout;
  if (overlay.width !== Math.round(W * dpr) || overlay.height !== Math.round(H * dpr)) {
    overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr);
  }
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, W, H);
  if (!quad) return;
  const m = layout;
  const pts = quad.map((p) => ({ x: m.ox + p.x * m.vw * m.s, y: m.oy + p.y * m.vh * m.s }));
  const good = stable >= 4;
  octx.beginPath();
  pts.forEach((p, i) => octx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
  octx.closePath();
  octx.fillStyle = good ? 'rgba(18,184,134,0.20)' : 'rgba(47,107,255,0.16)';
  octx.fill();
  octx.lineWidth = 3;
  octx.strokeStyle = good ? '#12b886' : '#2f6bff';
  octx.stroke();
  octx.fillStyle = '#fff';
  for (const p of pts) { octx.beginPath(); octx.arc(p.x, p.y, 5, 0, Math.PI * 2); octx.fill(); }
}

function area(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; a += p.x * n.y - n.x * p.y; }
  return Math.abs(a) / 2;
}

function loop() {
  if (!stream) return;
  const t0 = performance.now();
  if (testMode && t0 - (metrics.report || 0) >= 5000) {
    metrics.report = t0;
    emit({ type: 'cameraPerf', metrics: snapshot() });
  }
  const n = video.requestVideoFrameCallback ? frameNumber : video.currentTime;
  if (testMode !== 1 && cvReady && video.videoWidth && !busy && lastFrame !== n) {
    lastFrame = n;
    try {
      const vw = video.videoWidth, vh = video.videoHeight;
      const s = 360 / Math.max(vw, vh); // 与快速找边的工作尺寸一致，原始拍照流不变
      if (!grab) { grab = document.createElement('canvas'); gctx = grab.getContext('2d', { willReadFrequently: true }); }
      if (grab.width !== Math.round(vw * s)) grab.width = Math.round(vw * s);
      if (grab.height !== Math.round(vh * s)) grab.height = Math.round(vh * s);
      gctx.drawImage(video, 0, 0, grab.width, grab.height);
      const pixels = gctx.getImageData(0, 0, grab.width, grab.height);
      const read = now();
      let q = null;
      if (!testMode) {
        const frame = getCV().matFromImageData(pixels);
        try { q = detectLive(frame); } finally { frame.delete(); }
      }
      metrics.samples.push([read - t0, now() - read]);
      if (metrics.samples.length > 80) metrics.samples.shift();
      if (q && area(q) > (card ? 0.04 : 0.1)) {
        if (quad) {
          const move = Math.max(...q.map((p, i) => Math.hypot(p.x - quad[i].x, p.y - quad[i].y)));
          stable = move < 0.02 ? stable + 1 : 0;
          const k = move > 0.08 ? 1 : 0.5; // 大跳变直接跟上，小抖动做平滑
          quad = quad.map((p, i) => ({ x: p.x + (q[i].x - p.x) * k, y: p.y + (q[i].y - p.y) * k }));
        } else {
          quad = q; stable = 0;
        }
      } else {
        quad = null; stable = 0;
      }
      if (!testMode) draw();
      current = auto && quad ? pageSample(pixels, quad) : null;
      changedFrames = stable >= 4 && current && differentPage(previous, current) ? changedFrames + 1 : 0;
      if (auto && stable >= 8 && changedFrames >= 4 && performance.now() - lastShot > 2500) {
        lastShot = performance.now();
        stable = 0;
        emit({ type: 'autoShot' });
      }
    } catch (e) { /* 单帧出错不影响取景 */ }
  }
  const cost = performance.now() - t0;
  // 取帧与描边耗时较高时主动让出主线程，保留原始照片分辨率。
  const costMean=metrics.samples.slice(-6).reduce((sum,[read,detect])=>sum+read+detect,0)/Math.max(1,Math.min(6,metrics.samples.length));
  const interval=busy || testMode===1 ? 200 : Math.max(stable>=4 ? 150 : 100, Math.min(350,costMean*5));
  timer=setTimeout(loop,Math.max(65,interval-cost));
}

function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function capture() {
  if (busy) return;
  if (!stream) { emit({ type: 'shotFail', error: '相机未就绪' }); return; }
  busy = true;
  const sample = current;
  const start = now(), perf = snapshot();
  let taken = start;
  try {
    let b64 = null;
    if (imageCapture) {
      try {
        let timeout;
        const blob = await Promise.race([imageCapture.takePhoto(), new Promise((_, rej) => {
          timeout = setTimeout(() => rej(new Error('超时')), 6000);
        })]).finally(() => clearTimeout(timeout));
        taken = now();
        if (blob && blob.size > 50000) b64 = await blobToB64(blob);
      } catch (e) { /* 退回截取视频帧 */ }
    }
    const fallback = !b64;
    if (fallback) {
      taken = now();
      if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('取景画面尚未就绪');
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      b64 = c.toDataURL('image/jpeg', 0.95).split(',')[1];
      c.width = 1; c.height = 1;
    }
    // 视图层能直接写文件就自己写，省掉几兆字节的跨层传输；写不了再交给逻辑层
    let rel = null;
    const encoded = now();
    try {
      rel = await writeBase64(`docs/${docId}/c${Date.now().toString(36)}.jpg`, b64);
    } catch (e) { rel = null; }
    previous = sample;
    stable = 0;
    lastShot = performance.now();
    Object.assign(perf, { take: Math.round(taken - start), encode: Math.round(encoded - taken), write: Math.round(now() - encoded) });
    emit({ type: 'shot', ...(rel ? { rel } : { b64 }), fallback, metrics: perf });
  } catch (e) {
    emit({ type: 'shotFail', error: errText(e) });
  } finally {
    busy = false;
  }
}

async function setTorch(on) {
  try { await track.applyConstraints({ advanced: [{ torch: !!on }] }); } catch (e) { emit({ type: 'hint', text: '这台手机不支持在取景时开闪光灯' }); }
}

export default {
  mounted() { owner = this.$ownerInstance; },
  methods: {
    onCmd(cmd, old, ownerInstance) {
      if (!cmd) return;
      owner = ownerInstance || owner;
      if (cmd.type === 'start') start(cmd);
      else if (cmd.type === 'stop') stop();
      else if (cmd.type === 'shoot') capture();
      else if (cmd.type === 'unsaved') previous = null;
      else if (cmd.type === 'torch') setTorch(cmd.on);
      else if (cmd.type === 'auto') { auto = !!cmd.on; stable = 0; }
    },
  },
};
</script>

<style scoped>
.cam { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: #000; overflow: hidden; }
.stage { position: absolute; left: 0; top: 0; right: 0; bottom: 0; }
.gridlines { position: absolute; left: 0; top: 0; right: 0; bottom: 0; pointer-events: none; }
.gl { position: absolute; background: rgba(255, 255, 255, 0.22); }
.gl.v { top: 0; bottom: 0; width: 1px; }
.gl.h { left: 0; right: 0; height: 1px; }
.topbar { position: absolute; left: 0; right: 0; top: 0; background: linear-gradient(rgba(0,0,0,0.55), rgba(0,0,0,0)); padding-bottom: 20px; }
.bar { height: 52px; padding: 0 8px; }
.tb { height: 40px; min-width: 40px; padding: 0 8px; display: flex; flex-direction: row; align-items: center; justify-content: center; }
.tb-t { color: #fff; font-size: 13px; margin-left: 4px; opacity: 0.75; }
.tb-t.on { color: #ffd43b; opacity: 1; }
.hint {
  margin: 8px auto 0; width: fit-content; max-width: 80%; background: rgba(0, 0, 0, 0.55); color: #fff;
  font-size: 13px; padding: 6px 14px; border-radius: 16px; text-align: center;
}
.guide-wrap { position: absolute; left: 0; right: 0; top: 30%; display: flex; flex-direction: column; align-items: center; pointer-events: none; }
.guide { width: 86%; position: relative; border: 1px dashed rgba(255, 255, 255, 0.55); border-radius: 12px; box-sizing: border-box; }
.gc { position: absolute; width: 22px; height: 22px; border-color: #fff; border-style: solid; }
.gc.tl { left: -2px; top: -2px; border-width: 3px 0 0 3px; border-top-left-radius: 12px; }
.gc.tr { right: -2px; top: -2px; border-width: 3px 3px 0 0; border-top-right-radius: 12px; }
.gc.bl { left: -2px; bottom: -2px; border-width: 0 0 3px 3px; border-bottom-left-radius: 12px; }
.gc.br { right: -2px; bottom: -2px; border-width: 0 3px 3px 0; border-bottom-right-radius: 12px; }
.guide-t { color: #fff; font-size: 14px; margin-top: 14px; background: rgba(0, 0, 0, 0.45); padding: 5px 12px; border-radius: 14px; }
.fail { position: absolute; left: 30px; right: 30px; top: 35%; align-items: center; }
.fail-t { color: #fff; font-size: 17px; font-weight: 700; }
.fail-s { color: rgba(255, 255, 255, 0.65); font-size: 13px; margin-top: 8px; text-align: center; }
.bottom { position: absolute; left: 0; right: 0; bottom: 0; padding-bottom: calc(18px + env(safe-area-inset-bottom)); background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.7) 30%); }
.tabs { justify-content: center; padding: 18px 0 10px; }
.tab { color: rgba(255, 255, 255, 0.6); font-size: 14px; margin: 0 14px; padding: 4px 2px; }
.tab.on { color: #fff; font-weight: 700; border-bottom: 2px solid #ffd43b; }
.ctrl { justify-content: space-around; align-items: center; }
.side { width: 72px; height: 76px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.side-t { color: #fff; font-size: 12px; margin-top: 4px; }
.shutter { width: 74px; height: 74px; border-radius: 37px; border: 4px solid #fff; display: flex; align-items: center; justify-content: center; box-sizing: border-box; }
.shutter-ph { width: 74px; height: 74px; }
.shutter-in { width: 58px; height: 58px; border-radius: 29px; background: #fff; transition: transform 0.15s; }
.shutter:active .shutter-in, .shutter.busy .shutter-in { transform: scale(0.8); background: #12b886; }
.stack { width: 46px; height: 46px; border-radius: 8px; border: 2px solid #fff; overflow: hidden; position: relative; }
.stack-img { width: 46px; height: 46px; }
.stack-n { position: absolute; right: 0; top: 0; background: #2f6bff; color: #fff; font-size: 11px; padding: 0 5px; border-radius: 0 0 0 6px; }
.flashfx { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: #fff; opacity: 0.7; pointer-events: none; }
</style>
