import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 构建版本：最新提交有 tag 时用 tag，否则用短 hash。
 * 构建环境（如 Cloudflare Workers Builds）未拉取 tag 引用时也会如实回退到短 hash；
 * 完全取不到 git 信息时回退到构建时间戳，保证前端标识始终可辨。
 */
function buildVersion(fallback: string): string {
  const git = (args: string): string => execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try { return git('describe --tags --exact-match HEAD'); } catch { /* 没有精确 tag 时用短 hash */ }
  try { return git('rev-parse --short HEAD'); } catch { return fallback; }
}

const buildId = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

/**
 * 单包项目：前端源码在 web/，产物输出到 dist/client 由 Worker Static Assets 同源托管。
 * `vite-node` 也用这个配置跑 scripts/ 下的本地脚本。
 */
export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
    __BUILD_VERSION__: JSON.stringify(buildVersion(buildId)),
  },
  plugins: [vue()],
  root: 'web',
  base: '/',
  build: { outDir: '../dist/client', emptyOutDir: true },
});
