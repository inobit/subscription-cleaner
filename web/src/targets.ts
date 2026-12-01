import type { RuleTarget } from './rule-sources';
import { inferFormat } from './rule-sources';

export type SupportKind = 'direct' | 'convert' | null;

export const BUILTIN_TARGETS: Record<string, RuleTarget[]> = {
  DIRECT: ['mihomo', 'loon'],
  REJECT: ['mihomo', 'loon'],
  'REJECT-DROP': ['mihomo', 'loon'],
  'REJECT-IMG': ['loon'],
  'REJECT-DICT': ['loon'],
  'REJECT-ARRAY': ['loon'],
};

export function isBuiltin(policy?: string): boolean {
  return Boolean(policy && policy in BUILTIN_TARGETS);
}

export function builtinTargets(policy: string): RuleTarget[] {
  return BUILTIN_TARGETS[policy] ?? ['mihomo', 'loon'];
}

export function groupTargets(group: { members: Array<Record<string, unknown>> }): RuleTarget[] {
  let result: RuleTarget[] = ['mihomo', 'loon'];
  for (const member of group.members ?? []) {
    if (!('builtin' in member)) continue;
    const builtin = String((member as { builtin: string }).builtin);
    result = result.filter((t) => builtinTargets(builtin).includes(t));
  }
  return result;
}

const TEXT_FORMATS = ['clash-yaml', 'text', 'loon-list'];

export function rulesetTargets(sources: Array<{ url: string; target?: RuleTarget; format?: string }>): Record<RuleTarget, SupportKind> {
  const direct: Record<RuleTarget, boolean> = { mihomo: false, loon: false };
  const convert: Record<RuleTarget, boolean> = { mihomo: false, loon: false };
  for (const source of sources ?? []) {
    const format = inferFormat(source as any);
    if (format === 'mrs') { direct.mihomo = true; continue; }
    if (format === 'lsr') { direct.loon = true; continue; }
    if (!TEXT_FORMATS.includes(format)) continue;
    if (source.target === 'mihomo') { direct.mihomo = true; convert.loon = true; }
    else if (source.target === 'loon') { direct.loon = true; convert.mihomo = true; }
    else { direct.mihomo = true; direct.loon = true; }
  }
  return {
    mihomo: direct.mihomo ? 'direct' : (convert.mihomo ? 'convert' : null),
    loon: direct.loon ? 'direct' : (convert.loon ? 'convert' : null),
  };
}

export function rulesetTargetList(sources: Array<{ url: string; target?: RuleTarget; format?: string }>): RuleTarget[] {
  const support = rulesetTargets(sources);
  return (['mihomo', 'loon'] as RuleTarget[]).filter((t) => support[t] !== null);
}

export function standardRuleTargets(
  rule: { type: string; value: string; defaultPolicy?: string },
  meta: { groups?: any[]; rulesets?: any[]; profiles?: any[] },
): RuleTarget[] {
  let result: RuleTarget[] = ['mihomo', 'loon'];
  const byType = (['mihomo', 'loon'] as RuleTarget[]).filter((t) => typeSupports(rule.type, t));
  result = result.filter((t) => byType.includes(t));
  if (rule.type === 'ruleset') {
    const groups: any[] = [];
    const rs = [...(meta.rulesets ?? []), ...groups].find((r: any) => r.slug === rule.value);
    if (!rs) return [];
    result = result.filter((t) => rulesetTargetList(rs.sources).includes(t));
  }
  const allGroups = [...(meta.groups ?? []), ...(meta.profiles ?? []).flatMap((p: any) => p.localGroups ?? [])];
  if (rule.defaultPolicy) {
    if (isBuiltin(rule.defaultPolicy)) {
      result = result.filter((t) => builtinTargets(rule.defaultPolicy!).includes(t));
    } else {
      const group = allGroups.find((g) => g.name === rule.defaultPolicy);
      if (!group) return [];
      result = result.filter((t) => groupTargets(group).includes(t));
    }
  }
  return result;
}

export function typeTargets(type: string): RuleTarget[] {
  return (['mihomo', 'loon'] as RuleTarget[]).filter((t) => typeSupports(type, t));
}

export function typeSupports(type: string, target: RuleTarget): boolean {
  const mihomoOnly = ['geosite', 'process-name'];
  if (target === 'loon' && mihomoOnly.includes(type)) return false;
  return true;
}

export function policyTargets(policy: string, groups: any[]): RuleTarget[] {
  if (isBuiltin(policy)) return builtinTargets(policy);
  const group = groups.find((g) => g.name === policy);
  return group ? groupTargets(group) : ['mihomo', 'loon'];
}
