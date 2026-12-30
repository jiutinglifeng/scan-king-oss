import { defineConfig } from 'vite';
import uniImport from '@dcloudio/vite-plugin-uni';

// uni 插件是 CommonJS 包，ES 模块里默认导入拿到的是整个模块对象，要取 .default
const uni = uniImport.default ?? uniImport;

export default defineConfig({
  plugins: [uni()],
  server: { port: 5191, strictPort: true },
});
