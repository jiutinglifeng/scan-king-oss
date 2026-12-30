<template>
  <view class="page" v-if="doc">
    <view class="head row tap" @click="rename">
      <view class="col flex1">
        <text class="name ellipsis">{{ doc.name }}</text>
        <text class="sub">{{ doc.pages.length }} 页 · {{ fmtTime(doc.updated) }}{{ doc.kind === 'card' ? ' · 证件' : '' }}</text>
      </view>
      <image class="ico-s" src="/static/icons/edit-gray.svg" />
    </view>

    <view v-if="!sorting" class="sort-tip row">
      <text class="flex1">点页查看，点「···」插入或替换</text>
      <view class="pill tap" @click="sorting=true">整理页面</view>
    </view>
    <view v-if="sorting" class="sort-tip row">
      <text class="flex1">用箭头调整页面顺序</text>
      <view class="pill tap" @click="sorting = false">完成</view>
    </view>

    <view class="grid" :class="{sorting}">
      <view v-for="(p, i) in doc.pages" :key="p.id" class="cell">
        <view class="pg-card tap" @click="openPage(i)">
          <image class="pg-img" mode="aspectFit" :src="urlOf(p.thumb)" />
          <view v-if="!sorting" class="pg-actions tap" @click.stop="pageActions(i)"><image class="ico" src="/static/icons/more-dark.svg"/></view>
          <text class="pg-n">{{ i + 1 }}</text>
        </view>
        <view v-if="sorting" class="sort-btns row">
          <view class="sb-btn tap" :class="{ off: i === 0 }" @click="move(i, -1)">↑</view>
          <view class="sb-btn tap" :class="{ off: i === doc.pages.length - 1 }" @click="move(i, 1)">↓</view>
          <view class="sb-btn del tap" @click="delPage(i)">删</view>
        </view>
      </view>
    </view>
    <view style="height: 110px"></view>

    <view class="bar row">
      <view class="bt tap" @click="addPages()"><image class="ico" src="/static/icons/plus-dark.svg" /><text>添加页</text></view>
      <view class="bt tap" @click="more"><image class="ico" src="/static/icons/more-dark.svg" /><text>更多</text></view>
      <view class="btn btn-primary flex1 tap" @click="go('pdf')">导出与分享</view>
    </view>

    <view v-if="renaming" class="mask" @click="renaming = false">
      <view class="dialog" @click.stop>
        <text class="sheet-title">重命名</text>
        <input class="input" v-model="newName" focus maxlength="60" />
        <view class="row dlg-btns">
          <view class="btn btn-gray flex1 tap" @click="renaming = false">取消</view>
          <view class="btn btn-primary flex1 tap" @click="doRename">确定</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { getDoc, saveDoc, deleteDoc, fmtTime, deletePage } from '../../utils/store.js';
import { urlOf, copyIn } from '../../utils/fs.js';
import { session } from '../../utils/session.js';
import { choosePhotos } from '../../utils/album.js';

export default {
  data() {
    return { id: '', doc: null, sorting: false, renaming: false, newName: '' };
  },
  onLoad(q) {
    this.id = q.id;
  },
  onShow() {
    this.reload();
  },
  methods: {
    urlOf,
    fmtTime,
    reload() {
      this.doc = getDoc(this.id);
      if (!this.doc) { uni.navigateBack(); return; }
      uni.setNavigationBarTitle({ title: this.doc.kind === 'card' ? '证件' : '文档' });
    },
    openPage(i) {
      if (this.sorting) return;
      uni.navigateTo({ url: `/pages/viewer/viewer?id=${this.id}&i=${i}` });
    },
    go(fmt) {
      uni.navigateTo({ url: '/pages/export/export?id='+this.id+'&fmt='+fmt });
    },
    pageActions(i) {
      const p=this.doc.pages[i];
      const acts=['在此页后插入','删除本页'];
      if (!p.composite) acts.splice(1,0,'替换本页');
      uni.showActionSheet({ itemList:acts, success:({tapIndex})=>{
        if (acts[tapIndex]==='删除本页') return this.delPage(i);
        this.addPages(p.id,tapIndex===1);
      }});
    },
    addPages(anchor='',replace=false) {
      uni.showActionSheet({
        itemList: replace ? ['重拍此页（不保留签名）','从相册替换（不保留签名）'] : ['拍照添加','从相册添加'],
        success: ({ tapIndex }) => {
          if (tapIndex === 0) uni.navigateTo({ url: '/pages/camera/camera?mode=doc&multi='+(replace?0:1)+'&docId='+this.id+'&anchor='+anchor+'&replace='+(replace?1:0) });
          else this.importInto(anchor,replace);
        },
      });
    },
    importInto(anchor,replace) {
      choosePhotos({
        count: replace ? 1 : 30,
        success: async (res) => {
          uni.showLoading({ title: '读取图片', mask: true });
          const raws = [];
          try {
            for (let i = 0; i < res.tempFilePaths.length; i++) raws.push(await copyIn(res.tempFilePaths[i], `docs/${this.id}/r${Date.now().toString(36)}_${i}.jpg`));
          } catch (e) {
            uni.hideLoading();
            uni.showToast({ title: '读取图片失败', icon: 'none' });
            return;
          }
          uni.hideLoading();
          session.pending = { mode: 'doc', raws, anchor, replace, docId: this.id, isNew: false };
          uni.navigateTo({ url: '/pages/edit/edit' });
        },
      });
    },
    more() {
      const acts = ['调整页面顺序', '重命名', '删除文档'];
      if (!this.doc.pages.some(p=>p.composite)) acts.unshift('批量编辑（滤镜、调节、裁剪）');
      uni.showActionSheet({
        itemList: acts,
        success: ({ tapIndex }) => {
          const a = acts[tapIndex];
          if (a.startsWith('批量编辑')) {
            session.pending = { mode: 'page', docId: this.id, pageId: this.doc.pages[0].id, pageIds: this.doc.pages.map((p) => p.id) };
            uni.navigateTo({ url: '/pages/edit/edit' });
          } else if (a === '调整页面顺序') this.sorting = true;
          else if (a === '重命名') this.rename();
          else if (a === '删除文档') {
            uni.showModal({
              title: '删除文档',
              content: '删除后不能恢复',
              confirmColor: '#f04438',
              success: async ({ confirm }) => {
                if (!confirm) return;
                await deleteDoc(this.id);
                uni.navigateBack();
              },
            });
          }
        },
      });
    },
    move(i, d) {
      const j = i + d;
      const pages = this.doc.pages;
      if (j < 0 || j >= pages.length) return;
      [pages[i], pages[j]] = [pages[j], pages[i]];
      saveDoc(this.doc);
      this.doc = { ...this.doc };
    },
    delPage(i) {
      uni.showModal({
        title: `删除第 ${i + 1} 页？`,
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          try {
            const next = await deletePage(this.doc, i);
            if (next) this.doc = next;
            else uni.navigateBack();
          } catch (e) { uni.showToast({ title: '删除失败，请重试', icon: 'none' }); }
        },
      });
    },
    rename() {
      this.newName = this.doc.name;
      this.renaming = true;
    },
    doRename() {
      const n = this.newName.trim();
      if (!n) return;
      this.doc.name = n;
      saveDoc(this.doc);
      this.renaming = false;
      this.doc = { ...this.doc };
    },
  },
};
</script>

<style scoped>
.page { min-height: 100vh; background: var(--c-bg); }
.head { background: #fff; padding: 14px 16px; }
.name { font-size: 17px; font-weight: 700; }
.sub { font-size: 12px; color: var(--c-weak); margin-top: 4px; }
.sort-tip { margin: 10px 16px 0; background: #eaf0ff; color: var(--c-primary); font-size: 13px; padding: 8px 12px; border-radius: 10px; }
.pill { background: var(--c-primary); color: #fff; font-size: 13px; padding: 4px 12px; border-radius: 12px; }
.grid { display: flex; flex-direction: row; flex-wrap: wrap; padding: 10px 10px 0; }
.cell { width: 33.33%; padding: 6px; box-sizing: border-box; }
.pg-card { position: relative; background: #fff; border-radius: 10px; height: 150px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04); overflow: hidden; }
.pg-img { width: 94%; height: 94%; }
.pg-n { position: absolute; left: 6px; bottom: 6px; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 11px; padding: 0 6px; border-radius: 8px; }
.add { flex-direction: column; border: 1.5px dashed #cfd3d9; background: transparent; box-shadow: none; }
.add-t { font-size: 12px; color: var(--c-weak); margin-top: 6px; }
.sort-btns { justify-content: space-around; margin-top: 6px; }
.sb-btn { width: 30px; height: 26px; border-radius: 6px; background: #fff; text-align: center; line-height: 26px; font-size: 14px; color: var(--c-primary); }
.sb-btn.off { opacity: 0.3; }
.sb-btn.del { color: var(--c-danger); font-size: 12px; }
.bar { position: fixed; left: 0; right: 0; bottom: 0; background: #fff; padding: 8px 12px calc(8px + env(safe-area-inset-bottom)); box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.06); }
.bt { flex: 1; display: flex; flex-direction: column; align-items: center; font-size: 11px; color: var(--c-sub); }
.bt .ico { margin-bottom: 3px; }
.dialog { width: 300px; background: #fff; border-radius: 16px; padding: 20px; }
.dlg-btns { margin-top: 18px; }
.dlg-btns .btn + .btn { margin-left: 10px; }
.pg-actions{position:absolute;right:0;top:0;width:44px;height:44px;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.9)}
.sorting .cell{width:50%}
.sb-btn{height:44px;width:44px;line-height:44px}
.bar{gap:12px}
</style>
