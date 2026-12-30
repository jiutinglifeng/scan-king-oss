<template>
  <view class="page">
    <view class="intro card">
      <text class="in-t">证件按原件 1:1 尺寸排到 A4 上</text>
      <text class="in-s">正反面拍完自动裁切、拉正、增强，排在同一页。打印时请选实际大小或 100%，关闭缩放；导出时还能加“仅供××使用”水印。</text>
    </view>
    <view class="grid">
      <view v-for="c in types" :key="c.key" class="cell tap" @click="pick(c)">
        <view class="shape" :style="shapeStyle(c)">
          <view class="shape-line" style="width: 46%"></view>
          <view class="shape-line" style="width: 64%"></view>
          <view class="shape-line" style="width: 38%"></view>
        </view>
        <text class="c-name">{{ c.name }}</text>
        <text class="c-sub">{{ c.sides.length === 2 ? '正反两面' : '单面' }} · {{ c.w }}×{{ c.h }}mm</text>
      </view>
    </view>
    <view class="tips card">
      <text class="tip-t">拍摄小技巧</text>
      <text class="tip">· 证件放在深色、不反光的桌面上，四边都露出来</text>
      <text class="tip">· 避免顶光直射造成反光，可以稍微倾斜手机</text>
      <text class="tip">· 没找准边时，可以在下一步手动拖角调整</text>
    </view>
  </view>
</template>

<script>
import { CARD_TYPES } from '../../cv/paper.js';

import { choosePhotos } from '../../utils/album.js';
import { session } from '../../utils/session.js';
import { newId } from '../../utils/store.js';
import { copyIn } from '../../utils/fs.js';
export default {
  data() {
    return { types: CARD_TYPES };
  },
  methods: {
    pick(c) {
      const count=c.sides.length;
      uni.showActionSheet({itemList:['拍照扫描','从相册导入 · '+c.sides.join('、')],success:({tapIndex})=>{
        if (!tapIndex) return uni.navigateTo({ url: '/pages/camera/camera?mode=card&type='+c.key });
        choosePhotos({count,success:async({tempFilePaths})=>{
          if (tempFilePaths.length!==count) return uni.showToast({title:'请依次选择'+c.sides.join('、'),icon:'none'});
          const docId=newId(),raws=[];
          try {
            for (const src of tempFilePaths) raws.push(await copyIn(src,'docs/'+docId+'/r'+raws.length+'.jpg'));
            session.pending={docId,mode:'card',raws,isNew:true,cardType:c.key};
            uni.navigateTo({url:'/pages/edit/edit'});
          } catch { uni.showToast({title:'读取失败，请重新选择',icon:'none'}); }
        }});
      }});
    },
    shapeStyle(c) {
      const w = 92, h = Math.round((w * c.h) / c.w);
      const colors = { idcard: '#4f8bff', bankcard: '#ff9f1c', social: '#12b886', driver: '#36c6f0', vehicle: '#8f7bff', passport: '#1e3a8a', hukou: '#c2410c', card: '#6b7684' };
      return { width: w + 'px', height: h + 'px', background: colors[c.key] || '#4f8bff', borderRadius: c.r ? '7px' : '3px' };
    },
  },
};
</script>

<style scoped>
.page { min-height: 100vh; padding: 12px 14px 30px; box-sizing: border-box; background: var(--c-bg); }
.intro { padding: 16px; background: linear-gradient(135deg, #eef3ff, #ffffff); }
.in-t { font-size: 16px; font-weight: 700; display: block; }
.in-s { font-size: 13px; color: var(--c-sub); line-height: 1.6; margin-top: 6px; display: block; }
.grid { display: flex; flex-direction: row; flex-wrap: wrap; margin: 6px -5px 0; }
.cell { width: 50%; padding: 5px; box-sizing: border-box; }
.cell > view, .cell { display: flex; flex-direction: column; align-items: center; }
.cell { background-clip: content-box; }
.shape { margin-top: 10px; padding: 10px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-end; box-shadow: 0 6px 14px rgba(0, 0, 0, 0.12); }
.shape-line { height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.6); margin-top: 4px; }
.c-name { font-size: 15px; font-weight: 600; margin-top: 12px; }
.c-sub { font-size: 11px; color: var(--c-weak); margin: 4px 0 10px; }
.grid .cell { background: transparent; }
.grid .cell::before { content: none; }
.tips { margin-top: 12px; padding: 14px 16px; }
.tip-t { font-size: 14px; font-weight: 700; display: block; margin-bottom: 6px; }
.tip { font-size: 13px; color: var(--c-sub); line-height: 1.8; display: block; }
</style>
