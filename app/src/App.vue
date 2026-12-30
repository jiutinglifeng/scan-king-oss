<script>
import { fsReady } from './utils/fs.js';
import { cleanOrphans } from './utils/store.js';

export default {
  onLaunch() {
    // 启动后稍等再清理没保存的残留文件，不和首页抢时间
    fsReady().then(() => setTimeout(() => cleanOrphans().catch(() => {}), 3000));
  },
};
</script>

<style>
page {
  --c-primary: #2455c4;
  --c-primary-2: #5a8bff;
  --c-text: #1f2329;
  --c-sub: #646a73;
  --c-weak: #65717f;
  --c-line: #eceef1;
  --c-bg: #f5f6f8;
  --c-danger: #f04438;
  background: var(--c-bg);
  color: var(--c-text);
  font-size: 15px;
  font-family: -apple-system, 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif;
}
.ico { width: 22px; height: 22px; flex-shrink: 0; }
.ico-s { width: 18px; height: 18px; flex-shrink: 0; }
.ico-l { width: 28px; height: 28px; flex-shrink: 0; }
.row { display: flex; flex-direction: row; align-items: center; }
.col { display: flex; flex-direction: column; }
.flex1 { flex: 1; min-width: 0; }
.ellipsis { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.card { background: #fff; border-radius: 9px; }
.btn {
  display: flex; align-items: center; justify-content: center;
  height: 48px; border-radius: 10px; padding: 0 20px; font-size: 15px; font-weight: 600;
}
.btn-primary { background: var(--c-primary); color: #fff; }
.btn-ghost { background: #eef2ff; color: var(--c-primary); }
.btn-gray { background: #f0f1f3; color: var(--c-text); }
.btn[disabled], .btn.disabled { opacity: 0.45; }
.tap:active { opacity: 0.6; }
.sb { height: var(--status-bar-height); }
.mask {
  position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.45); z-index: 900;
  display: flex; align-items: center; justify-content: center;
}
.busy-box {
  background: rgba(20, 22, 26, 0.88); color: #fff; padding: 22px 26px; border-radius: 14px;
  display: flex; flex-direction: column; align-items: center; min-width: 140px;
}
.spinner {
  width: 30px; height: 30px; border-radius: 50%; border: 3px solid rgba(255, 255, 255, 0.25);
  border-top-color: #fff; animation: spin 0.8s linear infinite; margin-bottom: 12px;
}
@keyframes spin { to { transform: rotate(360deg); } }
.sheet {
  position: fixed; left: 0; right: 0; bottom: 0; background: #fff; z-index: 950;
  border-radius: 18px 18px 0 0; padding: 18px 18px calc(18px + env(safe-area-inset-bottom));
}
.sheet-title { font-size: 16px; font-weight: 700; margin-bottom: 14px; }
.input {
  height: 44px; background: #f3f4f6; border-radius: 10px; padding: 0 12px; font-size: 15px;
}
</style>
