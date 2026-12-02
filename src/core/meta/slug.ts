/**
 * slug 是配置里的引用标识符：rule-providers 键、/rules/<slug>.<ext> 路径、
 * base 中的 rule-set:<slug>、标准规则的 value。这里限制成 URL / YAML 安全的形态。
 */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SLUG_MAX = 64;

/**
 * 校验 slug 写法
 * @param slug 待校验标识
 * @returns 不合法时返回原因，合法返回 null
 */
export function slugProblem(slug: string | undefined): string | null {
  const value = String(slug ?? '');
  if (!value) return 'slug 不能为空';
  if (value.length > SLUG_MAX) return `slug 不能超过 ${SLUG_MAX} 个字符`;
  if (!SLUG_PATTERN.test(value)) {
    return 'slug 只能用小写字母、数字、-、_、.，且必须以字母或数字开头';
  }
  return null;
}
