<template>
  <view class="album">
    <view class="sb"></view>
    <view class="row album-nav">
      <view class="tap nav-action" @click="cancel">取消</view>
      <text class="flex1 album-title">选择图片</text>
      <view class="tap nav-action alt" @click="fallback">其他相册</view>
    </view>
    <scroll-view class="photos" scroll-y :lower-threshold="280" @scrolltolower="more" @scroll="scroll">
      <view v-if="photos.length" class="photo-grid" :style="{ height: gridHeight }">
        <view v-for="photo in visible" :key="photo.id" class="tile" :style="photo.position" @click="index=photo.i">
          <image class="thumb" mode="aspectFill" :src="photo.path" />
          <view v-if="chosen.includes(photo.i)" class="tint"></view>
          <view class="hit" @click.stop="toggle(photo.i)">
            <view class="circle" :class="{ selected: chosen.includes(photo.i) }">{{ chosen.indexOf(photo.i)+1 || '' }}</view>
          </view>
        </view>
      </view>
      <view v-if="!photos.length || message" class="empty">
        <text>{{ message || '正在读取相册…' }}</text>
        <view v-if="message" class="btn btn-ghost tap" @click="fallback">使用原选图方式</view>
      </view>
      <view v-else-if="hasMore" class="load tap" @click="more">加载更多</view>
    </scroll-view>
    <view class="row foot">
      <view class="flex1">
        <view class="picked-count">已选 {{chosen.length}} / {{limit}} 张</view>
        <text class="help">点图片预览，点圆圈按顺序选择</text>
      </view>
      <view class="btn btn-primary tap import" :class="{ disabled: !chosen.length }" @click="done()">导入</view>
    </view>
    <PhotoPreview v-if="index>=0" :urls="urls" :index="index" selectable :order="chosen.indexOf(index)+1"
      :count="chosen.length" @toggle="toggle" @confirm="done" @change="change" @close="index=-1" />
  </view>
</template>
<script>
import PhotoPreview from '../../components/PhotoPreview.vue';
import { takeAlbumRequest, recentPhotos, requestPhotos } from '../../utils/album.js';
export default {
  components: { PhotoPreview },
  data() {
    return { photos: [], index: -1, chosen: [], limit: 30, hasMore: false, message:'', row:0, buffer:10, cell:1 };
  },
  computed: {
    urls() { return this.photos.map(p => p.path); },
    first() { return Math.max(0,this.row-2)*3; },
    end() { return Math.min(this.photos.length,(this.row+this.buffer)*3); },
    // 网格总高度只随照片数变化。视图层分批增删缩略图时，保留项的坐标始终不变，
    // 避免 Android WebView 对临时布局变化补偿滚动位置，再触发下一轮换行。
    gridHeight() { return Math.ceil(this.photos.length/3)*this.cell+'px'; },
    visible() {
      return this.photos.slice(this.first,this.end).map((p,offset) => {
        const i=this.first+offset;
        const position={ top:Math.floor(i/3)*this.cell+'px', left:(i%3)*100/3+'%', height:this.cell+'px' };
        return { ...p, i, position };
      });
    },
  },
  async onLoad() {
    const request = takeAlbumRequest();
    if (!request) { uni.navigateBack(); return; }
    this._return = request.success;
    this.limit = request.count;
    const sys = uni.getSystemInfoSync();
    this.cell = sys.windowWidth/3;
    this.buffer = Math.ceil(sys.windowHeight/this.cell)+3;
    if (request.files) {
      this.photos = request.files.map((path,id) => ({ id,path }));
      this.chosen = this.photos.map((_,i) => i).slice(0,this.limit);
      return;
    }
    try {
      if (!await requestPhotos()) {
        this.message = '未获得相册访问权限，可改用其他相册';
        return;
      }
      this.hasMore = true;
      this.more();
    } catch (e) { this.message = '无法读取相册，请使用其他相册'; }
  },
  onBackPress(e) {
    if (e.from==='backbutton' && this.index>=0) { this.index=-1; return true; }
  },
  methods: {
    scroll(e) { this.row = Math.max(0,Math.floor(e.detail.scrollTop/this.cell)); },
    more() {
      if (!this.hasMore) return;
      try {
        const batch = recentPhotos(this.photos[this.photos.length-1]?.id);
        this.photos.push(...batch.files);
        this.hasMore = batch.more;
        if (!this.photos.length) this.message='没有可读取的图片';
      } catch (e) { this.hasMore=false; this.message='无法继续读取照片，请使用其他相册'; }
    },
    change(i) {
      this.index = i;
      if (i >= this.photos.length-3) this.more();
    },
    toggle(i) {
      const order = this.chosen.indexOf(i);
      if (order>=0) this.chosen.splice(order,1);
      else if (this.chosen.length < this.limit) this.chosen.push(i);
      else uni.showToast({ title: '最多选择 '+this.limit+' 张', icon: 'none' });
    },
    cancel() { uni.navigateBack(); },
    fallback() {
      uni.chooseImage({
        count:this.limit, sourceType:['album'], sizeType:['original'],
        success: r => this.finish(r.tempFilePaths),
        fail: e => {
          if (!String(e.errMsg).includes('cancel')) uni.showToast({ title:'无法读取所选照片', icon:'none' });
        },
      });
    },
    done(i) {
      if (!this.chosen.length && Number.isInteger(i)) this.toggle(i);
      if (this.chosen.length) this.finish(this.chosen.map(j => this.photos[j].path));
    },
    finish(paths) {
      if (!this._return || !paths.length || this.leaving) return;
      this.leaving=true;
      const send = this._return;
      uni.navigateBack({
        animationDuration:0,
        success: () => send({ tempFilePaths: paths.slice(0,this.limit) }),
        fail: () => { this.leaving=false; },
      });
    },
  },
};
</script>
<style scoped>
.album { position: fixed; inset: 0; display: flex; flex-direction: column; background: white; }
.album-nav { height: 52px; }
.nav-action { width: 84px; line-height: 48px; text-align: center; color: #46546a; }
.alt { color: var(--c-primary); font-size: 14px; }
.album-title { font-weight: 600; text-align:center; font-size: 17px; }
.photos { flex:1; min-height: 0; height: 0; }
.photo-grid { position:relative; overflow-anchor:none; }
.tile { position:absolute; width:33.333333%; background:#e6ebf0; }
.thumb,.tint { position:absolute; inset:1px; width:calc(100% - 2px); height:calc(100% - 2px); }
.tint { background:rgba(23,55,103,.3); pointer-events:none; }
.hit { position:absolute; top:0; right:0; width:48px; height:48px; }
.circle { position:absolute; top:9px; right:9px; border-radius:50%; border:2px solid white; width:22px; height:22px; color:white; text-align:center; line-height:22px; background:rgba(0,0,0,.26); box-shadow:0 1px 4px #0003; }
.selected { background:#2f6bff; }
.foot { padding:13px 16px calc(13px + env(safe-area-inset-bottom)); box-shadow:0 -1px 5px #0001; }
.picked-count { font-weight:600; }
.help { color:#717887; font-size:12px; }
.import { min-width:52px; }
.load,.empty { text-align:center; color:#646a73; padding:24px; }
.empty .btn { margin:20px auto; max-width:150px; }
</style>
