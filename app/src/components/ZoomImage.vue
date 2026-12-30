<template>
  <view class="zoom-stage" :id="zoomId" :stamp="stamp" :change:stamp="pinch.reset">
    <image class="zoom-picture" mode="aspectFit" :src="src" :draggable="false" />
  </view>
</template>

<script>
let zoomSerial = 0;
export default {
  props: { src: String, active: { type: Boolean, default: true } },
  data() { return { zoomId: 'zoomImage'+(++zoomSerial) }; },
  computed: { stamp() { return { id: this.zoomId, active: this.active, src: this.src }; } },
  emits: ['open'],
  methods: { openImage() { this.$emit('open'); } },
};
</script>

<script module="pinch" lang="renderjs">
// 在视图层跟手缩放，不逐帧往逻辑层传坐标。原尺寸时单指手势留给 swiper。
function attach(root, open) {
  const img = root.querySelector('.zoom-picture');
  let scale = 1, x = 0, y = 0, start, locked = false, skip = 0, timer;
  function draw(s, a, b) {
    scale = Math.max(1, Math.min(6, s));
    const w = root.clientWidth, h = root.clientHeight;
    const raw = img.querySelector('img');
    const iw = raw?.naturalWidth || w, ih = raw?.naturalHeight || h;
    const fit = Math.min(w/iw,h/ih);
    const limit = (value, spare) => Math.sign(value)*Math.min(Math.max(0,spare/2), Math.abs(value));
    x = limit(a,iw*fit*scale-w);
    y = limit(b,ih*fit*scale-h);
    img.style.transform = 'translate3d('+x+'px,'+y+'px,0) scale('+scale+')';
  }
  function reset() {
    clearTimeout(timer);
    timer = null;
    start = null;
    locked = false;
    draw(1,0,0);
  }
  function point(touches) {
    const a = touches[0], b = touches[1] || a, box = root.getBoundingClientRect();
    return { x: (a.clientX+b.clientX-box.width)/2-box.left, y: (a.clientY+b.clientY-box.height)/2-box.top,
      d: Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)) };
  }
  function begin(e) {
    if (e.touches.length > 1 || scale > 1) locked = true;
    if (!locked) return;
    e.stopPropagation();
    if (e.touches.length > 1) {
      clearTimeout(timer);
      timer = null;
      skip = Date.now()+350;
      if (e.cancelable) e.preventDefault();
    }
    start = { ...point(e.touches), scale, tx:x, ty:y };
  }
  function move(e) {
    if (!locked || !start || !e.touches.length) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    skip = Date.now()+350;
    const p = point(e.touches);
    const s = Math.max(1,Math.min(6,start.scale*p.d/start.d));
    draw(s,p.x+(start.tx-start.x)*s/start.scale,p.y+(start.ty-start.y)*s/start.scale);
  }
  function end(e) {
    if (!locked) return;
    if (e.touches.length) { begin(e); return; }
    locked = false;
    start = null;
    if (scale < 1.035) draw(1,0,0);
  }
  function tap(e) {
    if (Date.now()<skip) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
      const p = point([e]);
      if (scale > 1) reset();
      else draw(2.5,-1.5*p.x,-1.5*p.y);
      return;
    }
    timer = setTimeout(() => { timer = null; open(); },230);
  }
  const events = { touchstart:begin, touchmove:move, touchend:end, touchcancel:end, click:tap };
  for (const name in events) root.addEventListener(name,events[name],{passive:false});
  return { reset, destroy() {
    clearTimeout(timer);
    for (const name in events) root.removeEventListener(name,events[name]);
  } };
}
export default {
  beforeUnmount() { this.controller?.destroy(); },
  methods: {
    reset(value, old, owner) {
      if (!value?.id) return;
      const init = (n) => {
        const root = document.getElementById(value.id);
        if (!root?.querySelector('.zoom-picture')) {
          if (n < 8) requestAnimationFrame(() => init(n+1));
          return;
        }
        if (!root._pinch) root._pinch = attach(root, () => owner.callMethod('openImage'));
        this.controller = root._pinch;
        this.controller.reset();
      };
      init(0);
    },
  },
};
</script>

<style scoped>
.zoom-stage { position: relative; overflow: hidden; width: 100%; height: 100%; touch-action: none; user-select: none; }
.zoom-picture { width: 100%; height: 100%; display: block; pointer-events: none; transform-origin: center; }
</style>
