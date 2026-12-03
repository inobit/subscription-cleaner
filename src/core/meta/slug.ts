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

/**
 * 配置名与 slug 同类：它同时是下载链接的路径段（`/<配置名>`），
 * 因此除 slug 规则外还要避开固定路由与 `.conf` 别名后缀。
 */
const RESERVED_PROFILE_NAMES = new Set([
  'admin', 'api', 'rules', 'subscription', 'health', 'assets',
]);

/**
 * 校验单个配置名
 * @param name 配置名
 * @returns 不合法时返回原因，合法返回 null
 */
export function profileNameProblem(name: string | undefined): string | null {
  const value = String(name ?? '');
  const slug = slugProblem(value);
  if (slug) return slug.replace(/^slug/, '配置名');
  if (RESERVED_PROFILE_NAMES.has(value)) return `配置名「${value}」与系统路由冲突，请换一个`;
  if (value.toLowerCase().endsWith('.conf')) return '配置名不能以 .conf 结尾，会与下载别名冲突';
  return null;
}

/**
 * 校验整个配置名集合：逐条 slug / 保留字规则 + 全局唯一
 * @param profiles 全部配置（按名称去重）
 * @returns 问题列表；无问题返回空数组
 */
export function profileNameProblems(profiles: Array<{ name: string }>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const profile of profiles ?? []) {
    const name = String(profile?.name ?? '');
    const reason = profileNameProblem(name);
    if (reason) { problems.push(reason); continue; }
    if (seen.has(name)) problems.push(`配置名「${name}」重复，名称必须全局唯一`);
    seen.add(name);
  }
  return problems;
}
