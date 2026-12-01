import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 单包项目：前端源码在 web/，产物输出到 dist/client 由 Worker Static Assets 同源托管。
 * `vite-node` 也用这个配置跑 scripts/ 下的本地脚本。
 */
export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')) },
  plugins: [vue()],
  root: 'web',
  base: '/',
  build: { outDir: '../dist/client', emptyOutDir: true },
});
