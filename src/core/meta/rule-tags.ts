import type { Meta, ProfileMeta, RuleEntry, Target } from './types.ts';

export interface TagConflict {
  tag: string;
  /** 冲突涉及的规则行下标 */
  rows: number[];
  reason: string;
}

/** 远程规则段的 tag 概念只有 Loon / QX 有，两端的端名不同 */
const REMOTE_TAG_TARGETS: Record<string, { label: string }> = {
  loon: { label: 'Loon' },
  qx: { label: 'QuantumultX' },
};

/** 规则行在该端是否落成一条远程规则段行，是则返回它引用或代表的规则集 slug */
function remoteRulesetOf(entry: RuleEntry, meta: Meta): string | null {
  if ('ruleset' in entry) return entry.ruleset;
  if ('rule' in entry) {
    const standard = (meta.rules ?? []).find((r) => r.slug === entry.rule);
    return standard?.type === 'ruleset' ? standard.value : null;
  }
  if ('type' in entry) return entry.type === 'ruleset' ? entry.value : null;
  return null;
}

/**
 * 检查配置里远程规则段的 tag 是否唯一（Loon 的 [Remote Rule] / QX 的 [filter_remote]）
 * tag 来自规则行的名称，重复即冲突（含同一规则集被两行用同一名称引用）
 * @param meta 全量元数据
 * @param profile 待校验配置
 * @returns 冲突列表；无冲突返回空数组
 */
export function remoteTagConflicts(meta: Meta, profile: ProfileMeta): TagConflict[] {
  const remote = REMOTE_TAG_TARGETS[profile.target];
  if (!remote) return [];
  const target = profile.target as Target;

  const byTag = new Map<string, { rows: number[]; slugs: Set<string> }>();
  profile.rules.forEach((entry, i) => {
    if (entry.only && !entry.only.includes(target)) return;
    const slug = remoteRulesetOf(entry, meta);
    if (!slug) return;
    // 标准规则行不可改名称，tag 回退到规则集 slug
    const standardName = 'rule' in entry
      ? (meta.rules ?? []).find((r) => r.slug === entry.rule)?.name?.trim()
      : '';
    const tag = ('name' in entry ? entry.name?.trim() : '') || standardName || ('rule' in entry ? slug : '');
    if (!tag) return;
    const bucket = byTag.get(tag) ?? { rows: [], slugs: new Set<string>() };
    bucket.rows.push(i);
    bucket.slugs.add(slug);
    byTag.set(tag, bucket);
  });

  const conflicts: TagConflict[] = [];
  for (const [tag, bucket] of byTag) {
    if (bucket.rows.length < 2) continue;
    const slugs = [...bucket.slugs].join(' / ');
    conflicts.push({
      tag,
      rows: bucket.rows,
      reason: `第 ${bucket.rows.map((i) => i + 1).join('、')} 条规则生成的 ${remote.label} 远程规则名「${tag}」重复（规则集 ${slugs}），请改名`,
    });
  }
  return conflicts;
}
