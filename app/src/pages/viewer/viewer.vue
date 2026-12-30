<template>
  <view class="viewer" v-if="doc">
    <view class="sb"></view>
    <view class="top row">
      <view class="tb tap" @click="back"><image class="ico" src="/static/icons/back-white.svg" /></view>
      <text class="flex1 t">{{ idx + 1 }} / {{ doc.pages.length }}</text>
      <view class="tb"></view>
    </view>
    <swiper class="sw" :current="idx" @change="(e) => (idx = e.detail.current)">
      <swiper-item v-for="(p,i) in doc.pages" :key="p.id">
        <view class="slide">
          <ZoomImage :src="urlOf(p.out)" :active="idx===i" @open="fullscreen=true" />
        </view>
      </swiper-item>
    </swiper>
    <PhotoPreview v-if="fullscreen" :urls="pageUrls" :index="idx" @close="fullscreen=false" @change="idx=$event" />
    <view class="tools row">
      <view v-if="page && !page.composite" class="tool tap" @click="edit(false)"><image class="ico" src="/static/icons/filter-white.svg" /><text>滤镜/调节</text></view>
      <view v-if="page && page.raw" class="tool tap" @click="edit(true)"><image class="ico" src="/static/icons/crop-white.svg" /><text>重新裁剪</text></view>
      <view class="tool tap" @click="share"><image class="ico" src="/static/icons/share-white.svg" /><text>导出本页</text></view>
      <view class="tool tap" @click="del"><image class="ico" src="/static/icons/trash-white.svg" /><text>删除</text></view>
    </view>
  </view>
</template>

<script>
import { getDoc, deletePage } from '../../utils/store.js';
import { urlOf } from '../../utils/fs.js';
import { session } from '../../utils/session.js';
import ZoomImage from '../../components/ZoomImage.vue';
import PhotoPreview from '../../components/PhotoPreview.vue';

export default {
  components: { ZoomImage, PhotoPreview },
  data() {
    return { id: '', doc: null, idx: 0, fullscreen: false };
  },
  computed: {
    pageUrls() { return this.doc.pages.map(p => urlOf(p.out)); },
    page() {
      return this.doc ? this.doc.pages[this.idx] : null;
    },
  },
  onLoad(q) {
    this.id = q.id;
    this.idx = Number(q.i) || 0;
  },
  onShow() {
    this.doc = getDoc(this.id);
    if (!this.doc || !this.doc.pages.length) { uni.navigateBack(); return; }
    this.idx = Math.min(this.idx, this.doc.pages.length - 1);
  },
  onBackPress() {
    if (this.fullscreen) { this.fullscreen = false; return true; }
  },
  methods: {
    urlOf,
    back() { uni.navigateBack(); },
    edit(crop) {
      session.pending = { mode: 'page', docId: this.id, pageId: this.page.id, crop };
      uni.navigateTo({ url: '/pages/edit/edit' });
    },
    share() {
      uni.navigateTo({ url: '/pages/export/export?id='+this.id+'&fmt=image&page='+this.page.id });
    },
    del() {
      uni.showModal({
        title: '删除这一页？',
        content: '删除后不能恢复',
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          try {
            const next = await deletePage(this.doc, this.idx);
            if (!next) { uni.navigateBack({ delta: 2 }); return; }
            this.idx = Math.min(this.idx, next.pages.length - 1);
            this.doc = next;
          } catch (e) { uni.showToast({ title: '删除失败，请重试', icon: 'none' }); }
        },
      });
    },
  },
};
</script>

<style scoped>
.viewer { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: #000; display: flex; flex-direction: column; color: #fff; }
.top { height: 50px; padding: 0 6px; }
.t { text-align: center; font-size: 15px; }
.tb { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; }
.sw { flex: 1; }
.slide { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
.tools { height: 70px; padding-bottom: env(safe-area-inset-bottom); justify-content: space-around; background: #111; }
.tool { display: flex; flex-direction: column; align-items: center; font-size: 11px; color: rgba(255, 255, 255, 0.85); }
.tool .ico { margin-bottom: 4px; }
</style>
