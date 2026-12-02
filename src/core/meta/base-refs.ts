import type { Meta, ProfileMeta } from './types.ts';
import { rankedSources } from './rule-sources.ts';

/**
 * base 里通过 `rule-set:<slug>` 引用规则集的位置（mihomo 官方语法）
 * - dns.fake-ip-filter / fake-ip-filter：`- "rule-set:xxx"`（仅 domain / classical 行为）
 * - dns.nameserver-policy：`'rule-set:google,cloudflare': ...`（可逗号分隔多个）
 * 这些规则集同样要进入 rule-providers，否则运行时报 provider 不存在
 */
const RULE_SET_REF = /rule-set:\s*([A-Za-z0-9_.\-,\s]+)/g;

/** 从 base 文本里抽出所有被引用的规则集 slug（保持出现顺序、去重） */
export function baseRuleSetRefs(base: string | undefined): string[] {
  if (!base) return [];
  const slugs: string[] = [];
  for (const match of base.matchAll(RULE_SET_REF)) {
    for (const part of (match[1] ?? '').split(',')) {
      const slug = part.trim();
      if (slug && !slugs.includes(slug)) slugs.push(slug);
    }
  }
  return slugs;
}

/**
 * 校验 base 引用的规则集是否可用
 * @param meta 全量元数据
 * @param profile 配置（仅 mihomo 有意义）
 * @returns 每个问题的描述与字段位置
 */
export function validateBaseRuleSets(
  meta: Meta,
  profile: ProfileMeta
): Array<{ reason: string; fieldPath: string }> {
  if (profile.target !== 'mihomo') return [];
  const problems: Array<{ reason: string; fieldPath: string }> = [];
  for (const slug of baseRuleSetRefs(profile.base)) {
    const ruleset = meta.rulesets.find((r) => r.slug === slug);
    if (!ruleset) {
      problems.push({ reason: `base 里引用的规则集「${slug}」已被删除`, fieldPath: 'base' });
      continue;
    }
    if (!rankedSources(ruleset.sources, 'yaml').length
      && !rankedSources(ruleset.sources, 'list').length
      && !rankedSources(ruleset.sources, 'mrs').length) {
      problems.push({ reason: `base 里引用的规则集「${slug}」没有 mihomo 可用的源`, fieldPath: 'base' });
    }
  }
  return problems;
}
