<template>
  <view class="mask col">
    <view class="work" id="redact" :style="size" @touchstart.stop.prevent="start" @touchmove.stop.prevent="move" @touchend.stop.prevent="end" @touchcancel="origin=null;draft=null">
      <image class="photo" :src="src" mode="scaleToFill"/>
      <view v-for="(a,i) in visible" :key="i" class="block" :style="{left:a.x*100+'%',top:a.y*100+'%',width:(a.r-a.x)*100+'%',height:(a.b-a.y)*100+'%'}"/>
    </view>
    <text>拖动框选敏感内容，只遮挡本次 PDF 副本</text>
    <view class="row controls">
      <text @click="$emit('cancel')">取消</text>
      <text @click="list.pop()">撤销</text>
      <text @click="$emit('apply',list.slice())">确定</text>
    </view>
  </view>
</template>
<script>
export default {
  props:['src','ratio','boxes'],
  emits:['cancel','apply'],
  data(){
    const sys=uni.getSystemInfoSync(),w=Math.min(sys.windowWidth-28,(sys.windowHeight-160)*this.ratio);
    return {list:this.boxes.slice(),origin:null,draft:null,rect:null,size:{width:w+'px',height:w/this.ratio+'px'}};
  },
  computed:{ visible(){return this.draft?[...this.list,this.draft]:this.list;} },
  mounted(){uni.createSelectorQuery().in(this).select('#redact').boundingClientRect(r=>{this.rect=r;}).exec();},
  methods:{
    point(e){
      const p=e.touches[0],r=this.rect;
      const clamp=n=>Math.max(0,Math.min(1,n));
      return {x:clamp((p.clientX-r.left)/r.width),y:clamp((p.clientY-r.top)/r.height)};
    },
    start(e){if(this.rect)this.origin=this.point(e);},
    move(e){
      if(!this.origin)return;
      const p=this.point(e),o=this.origin;
      this.draft={x:Math.min(p.x,o.x),y:Math.min(p.y,o.y),r:Math.max(p.x,o.x),b:Math.max(p.y,o.y)};
    },
    end(){
      const a=this.draft;
      if(a && a.r>a.x && a.b>a.y)this.list.push(a);
      this.draft=null;this.origin=null;
    }
  }
};
</script>
<style scoped>
.mask{background:#12161c;color:white;font-size:14px;gap:14px;z-index:999}
.work{position:relative;touch-action:none}
.photo{width:100%;height:100%}
.block{position:absolute;background:black;pointer-events:none}
.controls{justify-content:space-around;width:100%}
.controls text{padding:14px 24px;background:#263449;border-radius:8px}
</style>
