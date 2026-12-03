import { inferFormat } from './rule-sources';

/** 目标端标识：与 Worker 侧 src/core/meta/types.ts 的 Target 一致 */
export type Target = 'mihomo' | 'loon' | 'qx';

/** target 全集：遍历矩阵一律用它 */
export const TARGETS: Target[] = ['mihomo', 'loon', 'qx'];

/** 展示用端名（QX 首次出现写全称） */
export function targetLabel(target: Target): string {
  return target === 'qx' ? 'qx（Quantumult X）' : target;
}

/** 兜底规则在该端的写法（QX 规范全小写）：与 Worker 侧 src/core/meta/targets.ts 保持一致 */
export function finalRuleName(target: Target): string {
  if (target === 'mihomo') return 'MATCH';
  if (target === 'qx') return 'final';
  return 'FINAL';
}

export type SupportKind = 'direct' | 'convert' | null;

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

export function groupTargets(group: { members: Array<Record<string, unknown>> }): Target[] {
  let result: Target[] = [...TARGETS];
  for (const member of group.members ?? []) {
    if (!('builtin' in member)) continue;
    const builtin = String((member as { builtin: string }).builtin);
    result = result.filter((t) => builtinTargets(builtin).includes(t));
  }
  return result;
}

const TEXT_FORMATS = ['clash-yaml', 'text', 'loon-list'];

export function rulesetTargets(sources: Array<{ url: string; target?: Target; format?: string }>): Record<Target, SupportKind> {
  const direct: Record<Target, boolean> = { mihomo: false, loon: false, qx: false };
  const convert: Record<Target, boolean> = { mihomo: false, loon: false, qx: false };
  for (const source of sources ?? []) {
    const format = inferFormat(source as any);
    if (format === 'mrs') { direct.mihomo = true; continue; }
    if (format === 'lsr') { direct.loon = true; continue; }
    if (!TEXT_FORMATS.includes(format)) continue;
    if (source.target === 'mihomo') { direct.mihomo = true; convert.loon = true; convert.qx = true; }
    else if (source.target === 'loon') { direct.loon = true; convert.mihomo = true; convert.qx = true; }
    else if (source.target === 'qx') { direct.qx = true; convert.mihomo = true; convert.loon = true; }
    else { direct.mihomo = true; direct.loon = true; direct.qx = true; }
  }
  const kind = (t: Target): SupportKind => (direct[t] ? 'direct' : (convert[t] ? 'convert' : null));
  return { mihomo: kind('mihomo'), loon: kind('loon'), qx: kind('qx') };
}

export function rulesetTargetList(sources: Array<{ url: string; target?: Target; format?: string }>): Target[] {
  const support = rulesetTargets(sources);
  return TARGETS.filter((t) => support[t] !== null);
}

export function standardRuleTargets(
  rule: { type: string; value: string; defaultPolicy?: string },
  meta: { groups?: any[]; rulesets?: any[]; profiles?: any[] },
): Target[] {
  let result: Target[] = [...TARGETS];
  const byType = TARGETS.filter((t) => typeSupports(rule.type, t));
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

export function typeTargets(type: string): Target[] {
  return TARGETS.filter((t) => typeSupports(type, t));
}

/** QX 没有 GEOSITE / PROCESS-NAME / URL-REGEX；Loon 没有前两者 */
const LOON_UNSUPPORTED = ['geosite', 'process-name'];
const QX_UNSUPPORTED = ['geosite', 'process-name', 'url-regex'];

export function typeSupports(type: string, target: Target): boolean {
  if (target === 'mihomo') return true;
  if (target === 'loon') return !LOON_UNSUPPORTED.includes(type);
  return !QX_UNSUPPORTED.includes(type);
}

export function policyTargets(policy: string, groups: any[]): Target[] {
  if (isBuiltin(policy)) return builtinTargets(policy);
  const group = groups.find((g) => g.name === policy);
  return group ? groupTargets(group) : [...TARGETS];
}
