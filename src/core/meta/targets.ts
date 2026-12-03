import type { GroupMeta, Meta, RuleFormat, RuleSource, StandardRule, Target } from './types.ts';
import { TARGETS } from './types.ts';
import { canUseType } from '../render/rule-types.ts';
import { inferFormat } from './format.ts';

export type SupportKind = 'direct' | 'convert' | null;

/** 兜底规则在该端的写法；与 rules.ts 发射的兜底行一致 */
export function finalRuleName(target: Target): string {
  if (target === 'mihomo') return 'MATCH';
  if (target === 'qx') return 'final';
  return 'FINAL';
}

/** 内置策略按端支持范围；未列出的视为三端通用 */
export const BUILTIN_TARGETS: Record<string, Target[]> = {
  DIRECT: ['mihomo', 'loon', 'qx'],
  REJECT: ['mihomo', 'loon', 'qx'],
  'REJECT-DROP': ['mihomo', 'loon'],
  'REJECT-IMG': ['loon'],
  'REJECT-DICT': ['loon'],
  'REJECT-ARRAY': ['loon'],
};

export function isBuiltin(policy?: string): boolean {
  return Boolean(policy && policy in BUILTIN_TARGETS);
}

export function builtinTargets(policy: string): Target[] {
  return BUILTIN_TARGETS[policy] ?? [...TARGETS];
}

/** 组内成员若含某端专有内置策略，则整组只能用于该端 */
export function groupTargets(group: GroupMeta): Target[] {
  let result: Target[] = [...TARGETS];
  for (const member of group.members) {
    if (!('builtin' in member)) continue;
    const allowed = builtinTargets(member.builtin);
    result = result.filter((t) => allowed.includes(t));
  }
  return result;
}

/** 简化矩阵：clash-yaml/text/loon-list 行级互转；mrs 只 mihomo；lsr 只 loon；其它格式无 tag */
const TEXT_FORMATS: RuleFormat[] = ['clash-yaml', 'text', 'loon-list'];

export function rulesetTargets(sources: RuleSource[]): Record<Target, SupportKind> {
  const direct: Record<Target, boolean> = { mihomo: false, loon: false, qx: false };
  const convert: Record<Target, boolean> = { mihomo: false, loon: false, qx: false };
  for (const source of sources ?? []) {
    const format = inferFormat(source);
    if (format === 'mrs') { direct.mihomo = true; continue; }
    if (format === 'lsr') { direct.loon = true; continue; }
    if (!TEXT_FORMATS.includes(format)) continue;
    // 文本三格式互转：source.target 只是首选，可同时覆盖另两端
    if (source.target === 'mihomo') { direct.mihomo = true; convert.loon = true; convert.qx = true; }
    else if (source.target === 'loon') { direct.loon = true; convert.mihomo = true; convert.qx = true; }
    else if (source.target === 'qx') { direct.qx = true; convert.mihomo = true; convert.loon = true; }
    else { direct.mihomo = true; direct.loon = true; direct.qx = true; }
  }
  const kind = (t: Target): SupportKind => (direct[t] ? 'direct' : (convert[t] ? 'convert' : null));
  return {
    mihomo: kind('mihomo'),
    loon: kind('loon'),
    qx: kind('qx'),
  };
}

export function rulesetTargetList(sources: RuleSource[]): Target[] {
  const support = rulesetTargets(sources);
  return TARGETS.filter((t) => support[t] !== null);
}

/** 标准规则取「类型 ∩ 引用规则集 ∩ 默认策略」的最小生效范围 */
export function standardRuleTargets(rule: StandardRule, meta: Meta): Target[] {
  let result: Target[] = [...TARGETS];
  const byType = TARGETS.filter((t) => canUseType(rule.type, t, true));
  result = result.filter((t) => byType.includes(t));
  if (rule.type === 'ruleset') {
    const rs = meta.rulesets
      .find((r) => r.slug === rule.value);
    if (!rs) return [];
    result = result.filter((t) => rulesetTargetList(rs.sources).includes(t));
  }
  const policy = rule.defaultPolicy;
  if (policy && !isBuiltin(policy)) {
    const group = [...meta.groups, ...meta.profiles.flatMap((p) => p.localGroups ?? [])]
      .find((g) => g.name === policy);
    if (!group) return [];
    result = result.filter((t) => groupTargets(group).includes(t));
  } else if (policy) {
    result = result.filter((t) => builtinTargets(policy).includes(t));
  }
  return result;
}

export function policyTargets(policy: string, groups: GroupMeta[]): Target[] {
  if (isBuiltin(policy)) return builtinTargets(policy);
  const group = groups.find((g) => g.name === policy);
  return group ? groupTargets(group) : [...TARGETS];
}
