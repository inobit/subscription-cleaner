import type { Meta, ProfileMeta, RuleEntry } from './types.ts';

export interface TagConflict {
  tag: string;
  /** 冲突涉及的规则行下标 */
  rows: number[];
  reason: string;
}

/** 规则行在 Loon 里是否落成一条 [Remote Rule]，是则返回它引用或代表的规则集 slug */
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
 * 检查 Loon 配置里 [Remote Rule] 的 tag 是否唯一
 * tag 来自规则行的名称，重复即冲突（含同一规则集被两行用同一名称引用）
 * @param meta 全量元数据
 * @param profile 待校验配置
 * @returns 冲突列表；无冲突返回空数组
 */
export function loonTagConflicts(meta: Meta, profile: ProfileMeta): TagConflict[] {
  if (profile.target !== 'loon') return [];

  const byTag = new Map<string, { rows: number[]; slugs: Set<string> }>();
  profile.rules.forEach((entry, i) => {
    if (entry.only && !entry.only.includes('loon')) return;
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
      reason: `第 ${bucket.rows.map((i) => i + 1).join('、')} 条规则生成的 Loon 远程规则名「${tag}」重复（规则集 ${slugs}），请改名`,
    });
  }
  return conflicts;
}
