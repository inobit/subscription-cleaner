import type { Meta, ProfileMeta, RuleEntry } from './types.ts';
import { loonRemoteTag } from '../render/rules.ts';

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
 * 同一规则集的 no-resolve 变体用 `<slug>-nr`，因此 slug 与 `<slug>-nr` 同时出现、
 * 或同一变体被两行重复引用，都会产生同 tag 冲突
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
    const tag = loonRemoteTag(slug, 'noResolve' in entry ? entry.noResolve : undefined);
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
      reason: `远程规则 tag 冲突: ${tag}（第 ${bucket.rows.map((i) => i + 1).join('、')} 行，规则集 ${slugs}）`,
    });
  }
  return conflicts;
}
