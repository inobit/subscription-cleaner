/** 与 Worker 侧 src/core/meta/slug.ts 保持一致：配置名同时是下载链接的路径段 */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SLUG_MAX = 64;

/** 固定路由与旧版按 target 寻址的别名，配置名不能与之重名 */
const RESERVED = new Set(['admin', 'api', 'rules', 'subscription', 'health', 'assets']);

/**
 * 校验配置名（slug 规范 + 保留字 + .conf 后缀）
 * @param name 配置名
 * @returns 不合法时返回原因，合法返回 null
 */
export function profileNameProblem(name: string | undefined): string | null {
  const value = String(name ?? '');
  if (!value) return '配置名不能为空';
  if (value.length > SLUG_MAX) return `配置名不能超过 ${SLUG_MAX} 个字符`;
  if (!SLUG_PATTERN.test(value)) return '配置名只能用小写字母、数字、-、_、.，且必须以字母或数字开头';
  if (RESERVED.has(value)) return `配置名「${value}」与系统路由冲突，请换一个`;
  if (value.toLowerCase().endsWith('.conf')) return '配置名不能以 .conf 结尾';
  return null;
}
