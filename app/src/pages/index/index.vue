<template>
  <view class="page">
    <view class="sb"></view>
    <view class="top row">
      <view class="brand row">
        <view class="logo"><image class="ico" src="/static/icons/crop-white.svg" /></view>
        <text class="title">随手扫描</text>
      </view>
      <view class="flex1"></view>
      <view class="icon-btn tap" @click="go('/pages/settings/settings')"><image class="ico" src="/static/icons/settings-dark.svg" /></view>
    </view>

    <scroll-view scroll-y class="body" :style="{ height: bodyH }">
      <view class="row list-head">
        <text class="flex1 h2">我的文档</text>
        <text v-if="docs.length" class="link tap" @click="selecting ? stopSelect() : startSelect()">{{ selecting ? '取消' : '选择' }}</text>
      </view>
      <view class="search row">
        <image class="ico-s" src="/static/icons/search-gray.svg" />
        <input class="search-in" v-model="q" placeholder="按名称搜索" confirm-type="search" />
        <text v-if="q" @click="q=''" class="link">清空</text>
      </view>
      <view v-if="docs.length" class="row list-head">
        <text class="flex1">{{ q ? '搜索结果' : '全部文档' }} · {{ shown.length }}</text>
        <text class="link tap" @click="byName=!byName">{{ byName ? '名称 ↑' : '修改时间 ↓' }}</text>
      </view>
      <view v-if="!docs.length" class="empty col">
        <image class="empty-ico" src="/static/icons/doc-gray.svg" />
        <text class="empty-t">还没有文档</text>
        <text class="empty-s">拍照或从相册导入，文档只保存在本机。</text>
      </view>

      <view v-else class="list">
        <view v-for="d in shown" :key="d.id" class="item row tap" @click="open(d)" @longpress="startSelect(d)">
          <view v-if="selecting" class="chk" :class="{ on: selected[d.id] }"><text v-if="selected[d.id]">{{ order.indexOf(d.id)+1 }}</text></view>
          <view class="thumb">
            <image v-if="d.pages.length" class="thumb-img" mode="aspectFit" :src="urlOf(d.pages[0].thumb)" />
          </view>
          <view class="col flex1 meta">
            <text class="name ellipsis">{{ d.name }}</text>
            <view class="row sub">
              <text v-if="d.kind === 'card'" class="tag">证件</text>
              <text>{{ d.pages.length }} 页 · {{ fmtTime(d.updated) }}</text>
            </view>
          </view>
          <view v-if="!selecting" class="icon-btn tap" @click.stop="more(d)"><image class="ico" src="/static/icons/more-gray.svg" /></view>
        </view>
        <view v-if="q && !shown.length" class="nores">没有找到“{{ q }}”</view>
      </view>
      <view style="height: 120px"></view>
    </scroll-view>

    <!-- 多选操作 -->
    <view v-if="selecting" class="selbar row">
      <text class="sel-n">已选 {{ selCount }}</text>
      <view class="flex1"></view>
      <view class="btn btn-ghost tap" :class="{disabled:!selCount}" @click="combine">组合导出</view>
      <view class="btn btn-gray tap" :class="{disabled:selCount<2}" @click="mergeSel">合并</view>
      <view class="btn del tap" :class="{disabled:!selCount}" @click="deleteSel">删除</view>
    </view>
    <view v-else class="dock row">
      <view class="btn btn-ghost tap" @click="importImages()"><image class="ico" src="/static/icons/image-blue.svg"/>导入</view>
      <view class="btn btn-primary tap" @click="scan()"><image class="ico" src="/static/icons/camera-white.svg"/>拍照扫描</view>
      <view class="btn btn-ghost tap" @click="go('/pages/idcard/idcard')"><image class="ico" src="/static/icons/idcard-blue.svg"/>证件</view>
    </view>

    <!-- 重命名 -->
    <view v-if="renaming" class="mask" @click="renaming = null">
      <view class="dialog" @click.stop>
        <text class="sheet-title">重命名</text>
        <input class="input" v-model="newName" focus maxlength="60" />
        <view class="row dlg-btns">
          <view class="btn btn-gray flex1 tap" @click="renaming = null">取消</view>
          <view class="btn btn-primary flex1 tap" @click="doRename">确定</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { listDocs, saveDoc, deleteDoc, getDoc, mergeDocs, fmtTime, newId, defaultName } from '../../utils/store.js';
import { urlOf, fsReady, copyIn } from '../../utils/fs.js';
import { session } from '../../utils/session.js';
import { choosePhotos } from '../../utils/album.js';

export default {
  data() {
    return {
      docs: [],
      q: '',
      bodyH: '100vh',
      selecting: false,
      selected: {},
      renaming: null,
      newName: '',
      byName: false,
    };
  },
  computed: {
    shown() {
      const q = this.q.trim().toLowerCase();
      const docs = this.docs.filter(d => d.name.toLowerCase().includes(q));
      return docs.sort((a,b) => this.byName ? a.name.localeCompare(b.name) : b.updated-a.updated);
    },
    order() { return Object.keys(this.selected); },
    selCount() { return this.order.length; },
  },
  onLoad() {
    const sys = uni.getSystemInfoSync();
    this.bodyH = sys.windowHeight - (sys.statusBarHeight || 0) - 56 + 'px';
    // 浏览器预览里的开发入口：__skDemo(['data:image/jpeg;base64,…'], 'doc'|'card', 'idcard') 直接把图片送进处理页
    if (typeof plus === 'undefined' && typeof window !== 'undefined') {
      window.__skDemo = async (srcs, mode = 'doc', type = '') => {
        const docId = newId();
        const raws = [];
        for (let i = 0; i < srcs.length; i++) raws.push(await copyIn(srcs[i], `docs/${docId}/r${i}.jpg`));
        session.pending = { mode, raws, docId, isNew: true, cardType: type };
        this.go('/pages/edit/edit');
      };
    }
  },
  async onShow() {
    await fsReady();
    this.reload();
  },
  onBackPress() {
    if (this.selecting) { this.stopSelect(); return true; }
    return false;
  },
  methods: {
    urlOf,
    fmtTime,
    reload() {
      this.docs = listDocs();
    },
    go(url) {
      uni.navigateTo({ url });
    },
    scan(multi) {
      this.go('/pages/camera/camera?mode=doc' + (multi ? '&multi=1' : ''));
    },
    importImages(toPdf) {
      choosePhotos({
        count: 30,
        success: async (res) => {
          const docId = newId();
          uni.showLoading({ title: '读取图片', mask: true });
          const raws = [];
          try {
            for (let i = 0; i < res.tempFilePaths.length; i++) {
              raws.push(await copyIn(res.tempFilePaths[i], `docs/${docId}/r${Date.now().toString(36)}_${i}.jpg`));
            }
          } catch (e) {
            uni.hideLoading();
            uni.showToast({ title: '读取图片失败', icon: 'none' });
            return;
          }
          uni.hideLoading();
          session.pending = { mode: 'doc', raws, docId, isNew: true, then: toPdf ? 'pdf' : '' };
          this.go('/pages/edit/edit');
        },
      });
    },
    open(d) {
      if (this.selecting) {
        const next = { ...this.selected };
        if (next[d.id]) delete next[d.id]; else next[d.id] = true;
        this.selected = next;
        return;
      }
      this.go('/pages/doc/doc?id=' + d.id);
    },
    more(d) {
      const acts = ['导出与分享', '重命名', '删除'];
      uni.showActionSheet({
        itemList: acts,
        success: ({ tapIndex }) => {
          const a = acts[tapIndex];
          if (a === '导出与分享') this.go(`/pages/export/export?id=${d.id}&fmt=pdf`);
          else if (a === '重命名') { this.renaming = d; this.newName = d.name; }
          else if (a === '删除') this.confirmDelete([d.id]);
        },
      });
    },
    doRename() {
      const name = this.newName.trim();
      if (!name) return;
      const d = getDoc(this.renaming.id);
      d.name = name;
      saveDoc(d);
      this.renaming = null;
      this.reload();
    },
    confirmDelete(ids) {
      uni.showModal({
        title: '删除文档',
        content: `确定删除 ${ids.length} 个文档？删除后不能恢复。`,
        confirmColor: '#f04438',
        success: async ({ confirm }) => {
          if (!confirm) return;
          for (const id of ids) await deleteDoc(id);
          this.stopSelect();
          this.reload();
        },
      });
    },
    startSelect(d) {
      this.selecting = true;
      this.selected = d ? { [d.id]: true } : {};
    },
    stopSelect() {
      this.selecting = false;
      this.selected = {};
    },
    deleteSel() {
      const ids = Object.keys(this.selected).filter((k) => this.selected[k]);
      if (ids.length) this.confirmDelete(ids);
    },
    combine() {
      if (!this.selCount) return;
      session.bundle = this.order.slice();
      this.go('/pages/export/export?bundle=1');
    },
    async mergeSel() {
      const ids = this.order;
      if (ids.length < 2) return;
      const names = ids.map((id,i)=> (i+1)+' · '+this.docs.find(d=>d.id===id).name);
      const {confirm} = await uni.showModal({title:'合并后原文档不再单列', content:names.join('\n')+'\n仅需要一份副本请使用组合导出。',confirmText:'确认合并'});
      if (!confirm) return;
      let target;
      try { target = mergeDocs(ids); } catch (e) {
        uni.showToast({ title: '合并失败，请检查存储空间后重试', icon: 'none' });
        return;
      }
      this.stopSelect();
      this.reload();
      uni.showToast({ title: `已合并为 ${target.pages.length} 页`, icon: 'none' });
    },
  },
};
</script>

<style scoped>
.page { background: #fff; min-height: 100vh; }
.top { height: 56px; padding: 0 16px; }
.brand .logo {
  width: 32px; height: 32px; border-radius: 9px; background: var(--c-primary);
  display: flex; align-items: center; justify-content: center; margin-right: 10px;
}
.title { font-size: 17px; font-weight: 650; letter-spacing: 0.5px; }
.icon-btn { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; }
.body { box-sizing: border-box; }
.list-head { padding: 0 20px; height: 56px; font-weight: 600; }
.h2 { font-size: 27px; font-weight: 700; }
.link { font-weight: 500; color: var(--c-primary); font-size: 14px; line-height: 46px; }
.search { margin: 8px 20px 0; background:#f2f4f7; border-radius:9px; height:44px; padding:0 12px; }
.search-in { font-size:14px; margin-left:8px; flex:1; }
.list { margin: 0 20px; }
.item { padding: 11px 0; }
.chk {color:white;font-size:12px}
.item + .item { border-top: 1px solid var(--c-line); }
.thumb { width: 50px; height: 64px; border-radius: 6px; overflow: hidden; background: #eef0f3; border: 1px solid #e6e8eb; }
.thumb-img { width: 50px; height: 64px; }
.meta { margin-left: 12px; }
.name { font-size: 15px; font-weight: 600; }
.sub { font-size: 12px; color: var(--c-weak); margin-top: 6px; }
.tag { font-size: 10px; color: var(--c-primary); background: #eaf0ff; border-radius: 4px; padding: 1px 5px; margin-right: 6px; }
.chk { width: 22px; height: 22px; border-radius: 11px; border: 2px solid #c9cdd4; margin-right: 10px; display: flex; align-items: center; justify-content: center; box-sizing: border-box; }
.chk.on { background: var(--c-primary); border-color: var(--c-primary); }
.nores { padding: 20px; text-align: center; color: var(--c-weak); font-size: 13px; }
.empty { align-items: center; padding: 36px 40px; }
.empty-ico { width: 56px; height: 56px; opacity: 0.6; }
.empty-t { font-size: 15px; color: var(--c-sub); margin-top: 12px; font-weight: 600; }
.empty-s { font-size: 13px; color: var(--c-weak); margin-top: 6px; text-align: center; line-height: 1.6; }
.dock,.selbar { position:fixed; bottom:0; left:0; right:0; background:white; border-top:1px solid var(--c-line); padding:12px 14px calc(16px + env(safe-area-inset-bottom)); gap:8px; }
.dock .btn,.selbar .btn {height:50px; padding:0 4px; flex:1; gap:5px; white-space:nowrap; }
.dock .btn-primary {flex:1.4}
.selbar .del {color:var(--c-danger)}
.sel-n { font-size: 14px; color: var(--c-sub); }
.dialog { width: 300px; background: #fff; border-radius: 16px; padding: 20px; }
.dlg-btns { margin-top: 18px; }
.dlg-btns .btn + .btn { margin-left: 10px; }
</style>
