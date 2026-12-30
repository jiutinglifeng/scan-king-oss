<template>
  <view class="photo-preview">
    <view class="sb"></view>
    <view class="row preview-top">
      <view class="preview-close tap" @click="$emit('close')"><image class="ico" src="/static/icons/close-white.svg" /></view>
      <text class="flex1 pos">{{ labels[index] || (index+1) + ' / ' + urls.length }}</text>
      <view class="preview-close"></view>
    </view>
    <swiper class="full-swiper" :current="index" @change="change">
      <swiper-item v-for="(url,i) in urls" :key="i">
        <ZoomImage v-if="Math.abs(i-index)<=1" :src="url" :active="index===i" @open="$emit('close')" />
      </swiper-item>
    </swiper>
    <view v-if="selectable" class="row preview-footer">
      <view class="row pick-current tap" @click="$emit('toggle',index)">
        <text class="pick-number" :class="{ picked: order }">{{ order || '' }}</text>{{ order ? '已选择' : '选择这张' }}
      </view>
      <view class="btn btn-primary tap" @click="$emit('confirm',index)">{{ count ? '导入 ('+count+')' : '导入这张' }}</view>
    </view>
    <view v-else class="hint">双指缩放 · 双击放大或还原 · 单击返回</view>
  </view>
</template>
<script>
import ZoomImage from './ZoomImage.vue';
export default {
  components: { ZoomImage },
  props: { urls: Array, index: Number, labels: { type: Array, default: () => [] },
    selectable: Boolean, order: Number, count: Number },
  emits: ['close','change','toggle','confirm'],
  methods: { change(e) { this.$emit('change',e.detail.current); } },
};
</script>
<style scoped>
.photo-preview { position: fixed; inset: 0; z-index: 1100; background: #090a0d; color: white; display: flex; flex-direction: column; padding-bottom: env(safe-area-inset-bottom); }
.preview-top { height: 52px; }
.preview-close { width: 54px; height: 48px; display: flex; align-items: center; justify-content: center; }
.pos { text-align: center; font-size: 16px; }
.full-swiper { flex: 1; min-height: 0; }
.preview-footer { justify-content: space-between; padding: 14px 18px; }
.pick-current { padding: 8px 0; }
.pick-number { border: 2px solid white; border-radius: 50%; width: 22px; height: 22px; margin-right: 8px; text-align: center; line-height: 22px; }
.picked { background: #2f6bff; border-color: #2f6bff; }
.hint { padding: 18px 0; text-align: center; color: #bec4ce; font-size: 13px; }
</style>
