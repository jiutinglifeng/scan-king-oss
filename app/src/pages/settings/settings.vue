<template>
  <view class="page">
    <text class="grp">扫描</text>
    <view class="card item row">
      <view class="col flex1"><text>用首页标题命名</text><text class="desc">仅在本机识别新文档的标题。证件按类型命名</text></view>
      <switch :checked="s.titleOCR" color="#2455c4" @change="e=>set('titleOCR',e.detail.value)" />
    </view>
    <view class="card">
      <view class="item row" @click="pickFilter">
        <text class="flex1">默认滤镜</text>
        <text class="val">{{ filterName(s.filter) }}</text>
        <image class="ico-s" src="/static/icons/right-gray.svg" />
      </view>
      <view class="item row">
        <view class="col flex1"><text>自动拉正纸面</text><text class="desc">按纸面和文字行选择透视、表格拉正或曲面展平</text></view>
        <switch :checked="s.dewarp" color="#2f6bff" @change="(e) => set('dewarp', e.detail.value)" />
      </view>
      <view class="item row">
        <view class="col flex1"><text>低清文字修复</text><text class="desc">照片分辨率低时，用模型让文字更清楚</text></view>
        <switch :checked="s.textsr" color="#2f6bff" @change="(e) => set('textsr', e.detail.value)" />
      </view>
      <view class="item row">
        <view class="col flex1"><text>自动转正</text><text class="desc">按文字方向把横着、倒着的页转正</text></view>
        <switch :checked="s.autoRotate" color="#2f6bff" @change="(e) => set('autoRotate', e.detail.value)" />
      </view>
      <view class="item row">
        <view class="col flex1"><text>匹配纸张比例</text><text class="desc">匹配常见纸张尺寸，图文封面可参考同心圆校正比例</text></view>
        <switch :checked="s.paperMatch" color="#2f6bff" @change="(e) => set('paperMatch', e.detail.value)" />
      </view>
    </view>

    <text class="grp">拍摄</text>
    <view class="card">
      <view class="item row" @click="pickCamera">
        <view class="col flex1"><text>拍照方式</text><text class="desc">App 内取景能实时描边；系统相机拍的是全分辨率原图</text></view>
        <text class="val">{{ s.cameraMode === 'system' ? '系统相机' : 'App 内取景' }}</text>
        <image class="ico-s" src="/static/icons/right-gray.svg" />
      </view>
      <view class="item row">
        <view class="col flex1"><text>自动拍摄</text><text class="desc">取景框稳定后自动按快门，适合连续拍多页</text></view>
        <switch :checked="s.autoCapture" color="#2f6bff" @change="(e) => set('autoCapture', e.detail.value)" />
      </view>
      <view class="item row">
        <text class="flex1">取景网格线</text>
        <switch :checked="s.grid" color="#2f6bff" @change="(e) => set('grid', e.detail.value)" />
      </view>
    </view>

    <text class="grp">存储</text>
    <view class="card">
      <view class="item row">
        <text class="flex1">已用空间</text>
        <text class="val">{{ used }}</text>
      </view>
      <view class="item row tap" @click="clearCache">
        <text class="flex1">清理导出缓存</text>
        <image class="ico-s" src="/static/icons/right-gray.svg" />
      </view>
    </view>

    <text class="grp">处理耗时记录（最近 {{ perf.length }} 页）</text>
    <view class="card">
      <view v-if="!perf.length" class="item"><text class="desc">还没有记录。扫描一页后，这里会显示每一步用了多久</text></view>
      <view v-for="(p, i) in perf.slice(0, perfAll ? 20 : 3)" :key="i" class="item col">
        <view class="row"><text class="flex1">{{ fmtTime(p.at) }} · 原图 {{ p.size }}</text><text class="val">共 {{ (p.total / 1000).toFixed(1) }} 秒</text></view>
        <text class="desc">{{ fmtTiming(p.timing) }}</text>
      </view>
      <view v-if="perf.length > 3 && !perfAll" class="item tap" @click="perfAll = true"><text class="desc">显示全部</text></view>
    </view>

    <text v-if="camera.length" class="grp">内置相机测速 · 毫秒</text>
    <view v-if="camera.length" class="card">
      <view v-for="(p, i) in camera.slice(0, cameraAll ? 20 : 2)" :key="i" class="item col">
        <text>{{ ['实时描边','仅取景','只读像素'][p.mode] }} · {{ p.size }} · {{ p.fps ? p.fps + ' 帧/秒' : '帧率未知' }}</text>
        <text class="desc">启动 {{ p.first }} · 帧间隔第 95 百分位 {{ p.p95 || '—' }} · 超过 100 毫秒 {{ p.stalls }} 次</text>
        <text v-if="p.reads" class="desc">平均取帧 {{ p.read }} · 平均描边 {{ p.detect }} · 采样 {{ p.reads }} 次</text>
        <text v-if="p.total != null" class="desc">{{ p.fallback ? '取景帧回退' : '拍照' }} {{ p.take }} · 编码 {{ p.encode }} · 写入 {{ p.write + p.extraWrite }} · 总计 {{ p.total }}</text>
      </view>
      <view v-if="camera.length > 2 && !cameraAll" class="item tap" @click="cameraAll = true"><text class="desc">显示全部</text></view>
    </view>
    <text class="grp">关于</text>
    <view class="card">
      <view class="item row">
        <image class="ico" src="/static/icons/lock-blue.svg" style="margin-right: 10px" />
        <view class="col flex1"><text>全部在手机上处理</text><text class="desc">照片和文档不上传任何服务器，不联网也能用</text></view>
      </view>
      <view class="item row" @click="tapVer">
        <text class="flex1">版本</text>
        <text class="val">{{ version }}</text>
      </view>
      <view v-if="dev" class="item row tap" @click="testCamera"><text>下次内置取景测速</text></view>
      <view class="item row tap" @click="support=true">
        <text class="flex1">支持开发者</text><text class="desc">自愿捐助</text>
        <image class="ico-s" src="/static/icons/right-gray.svg"/>
      </view>
      <view v-if="support" class="mask" @click="support=false">
        <view class="sheet col support" @click.stop>
          <view class="row"><text class="flex1 sheet-title">支持随手扫描</text><text class="close tap" @click="support=false">关闭</text></view>
          <text class="desc">所有功能永久免费。捐助完全自愿，不提供额外权益。</text>
          <view class="row methods">
            <text v-for="(t,i) in ['微信支付','支付宝']" :key="t" class="btn flex1 tap" :class="i===pay?'btn-primary':'btn-gray'" @click="pay=i">{{ t }}</text>
          </view>
          <image :key="code" :src="code" class="code" mode="aspectFit" @click="zoom=!zoom" :class="{zoom}"/>
          <text class="desc">点码图放大，或保存后在支付应用中识别。请核对收款人。付款需要支付应用联网。</text>
          <view class="btn btn-primary tap" @click="saveCode">保存收款码到相册</view>
        </view>
      </view>
    </view>
    <view style="height: 40px"></view>
  </view>
</template>

<script>
import { getSettings, setSettings, listPerf, fmtTime } from '../../utils/store.js';
import { FILTERS, filterName } from '../../cv/filters.js';
import { session } from '../../utils/session.js';
import { usage, fmtSize, removeDir } from '../../utils/fs.js';

export default {
  data() {
    return { s: getSettings(), used: '…', version: (typeof plus !== 'undefined' && plus.runtime && plus.runtime.version) || '1.0.15',
      support:false, zoom:false, pay:0, taps: 0, dev: false, perf: [], perfAll: false, camera: [], cameraAll: false };
  },
  async onShow() {
    this.s = getSettings();
    this.perf = listPerf();
    try { this.camera = uni.getStorageSync('sk_camera_perf') || []; } catch (e) { this.camera = []; }
    this.used = fmtSize(await usage());
    try {
      if (typeof plus !== 'undefined') this.version = plus.runtime.version;
    } catch (e) { /* 预览里没有 */ }
  },
  computed: {
    code() { return '/static/support/'+(this.pay?'alipay':'wechat')+'.png'; }
  },
  onBackPress() { if (this.support) { this.support=false; return true; } },
  methods: {
    saveCode() {
      // #ifdef APP-PLUS
      uni.saveImageToPhotosAlbum({filePath:'_www'+this.code,
        success:()=>uni.showToast({title:'已保存到相册'}),
        fail:()=>uni.showToast({title:'保存失败，可截图后识别',icon:'none'})});
      // #endif
      // #ifdef H5
      const a=document.createElement('a');
      a.download=this.pay?'alipay.png':'wechat.png'; a.href=this.code; a.click();
      // #endif
    },
    filterName,
    testCamera() {
      uni.showActionSheet({ itemList: ['正常描边', '仅取景，不自动拍', '只读像素，不自动拍'],
        success: ({ tapIndex }) => { session.cameraTest = tapIndex; } });
    },
    fmtTime,
    fmtTiming(t) {
      return Object.entries(t).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}`).join(' · ');
    },
    set(k, v) {
      this.s = setSettings({ [k]: v });
    },
    pickCamera() {
      const opts = [{ k: 'inapp', n: 'App 内取景（实时描边、自动拍）' }, { k: 'system', n: '系统相机（全分辨率原图）' }];
      uni.showActionSheet({ itemList: opts.map((o) => o.n), success: ({ tapIndex }) => this.set('cameraMode', opts[tapIndex].k) });
    },
    pickFilter() {
      const list = FILTERS.filter((f) => f.key !== 'card');
      uni.showActionSheet({ itemList: list.map((f) => f.name), success: ({ tapIndex }) => this.set('filter', list[tapIndex].key) });
    },
    async clearCache() {
      await removeDir('exports');
      await removeDir('camtmp');
      this.used = fmtSize(await usage());
      uni.showToast({ title: '已清理', icon: 'none' });
    },
    tapVer() {
      if (++this.taps >= 5) this.dev = true;
    },
    go(url) { uni.navigateTo({ url }); },
  },
};
</script>

<style scoped>
.page { min-height: 100vh; padding: 0 14px; background: var(--c-bg); }
.grp { display: block; font-size: 13px; color: var(--c-weak); padding: 18px 4px 8px; }
.item { padding: 14px 16px; font-size: 15px; }
.item + .item { border-top: 1px solid var(--c-line); }
.desc { font-size: 12px; color: var(--c-weak); margin-top: 4px; }
.val { font-size: 14px; color: var(--c-weak); margin-right: 4px; }
.support{max-height:88vh;overflow-y:auto;gap:14px}
.support>*{flex-shrink:0}.methods{gap:10px}.close{line-height:44px;color:var(--c-primary)}
.code{width:58vw;height:58vw;align-self:center}.code.zoom{width:85vw;height:85vw}
</style>
