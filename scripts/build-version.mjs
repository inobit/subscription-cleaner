import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * 构建版本：最新提交有 tag 时用 tag，否则用短 hash；git 不可用时回退 fallback。
 * vite.config.ts（前端注入）与 deploy 脚本（Worker define 注入）共用同一逻辑，
 * 保证设置页版本与 /health 版本一致。构建环境未拉取 tag 引用时会如实回退短 hash。
 */
export function buildVersion(fallback) {
  const git = (args) =>
    execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return git('describe --tags --exact-match HEAD');
  } catch {
    /* 没有精确 tag 时用短 hash */
  }
  try {
    return git('rev-parse --short HEAD');
  } catch {
    return fallback;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(buildVersion('dev'));
}
