import type { RuleTarget } from './rule-sources';

interface MetaLike {
  groups?: Array<{ name: string; members?: Array<Record<string, unknown>> }>;
  profiles?: Array<{ localGroups?: Array<{ name: string; members?: Array<Record<string, unknown>> }> }>;
  rules?: Array<{ slug: string; defaultPolicy?: string }>;
}

/** 规则行实际引用的策略（策略组名）；节点名与内置策略不计入 */
function policiesOf(profile: any, meta: MetaLike): string[] {
  const groups = new Set<string>([
    ...(meta.groups ?? []).map((g) => String(g.name)),
    ...(meta.profiles ?? []).flatMap((p) => (p.localGroups ?? []).map((g) => String(g.name))),
  ]);
  const standards = new Map((meta.rules ?? []).map((r) => [r.slug, r]));
  const used: string[] = [];

  for (const entry of profile.rules ?? []) {
    const policy = 'policy' in entry ? entry.policy
      : 'rule' in entry ? (entry.policy ?? standards.get(entry.rule)?.defaultPolicy)
        : 'final' in entry ? entry.final
          : undefined;
    if (policy && groups.has(policy)) used.push(policy);
  }
  // 子组会随父组一起进入配置，递归展开
  const allGroups = [
    ...(meta.groups ?? []),
    ...(meta.profiles ?? []).flatMap((p) => p.localGroups ?? []),
  ];
  const byName = new Map(allGroups.map((g) => [String(g.name), g]));
  const result = new Set(used);
  const stack = [...used];
  while (stack.length) {
    const group = byName.get(stack.pop()!);
    for (const member of group?.members ?? []) {
      const child = 'group' in member ? String(member.group) : '';
      if (child && !result.has(child)) { result.add(child); stack.push(child); }
    }
  }
  return [...result];
}

/**
 * 配置摘要：规则条数与规则实际引用的策略组数量
 * 策略组由规则依赖自动拉入，配置里不再有"选组"清单
 */
export function profileSummary(profile: any, meta: MetaLike, target?: RuleTarget): string {
  const rules = (profile.rules ?? []).filter((r: any) => !r.only || !target || r.only.includes(target)).length;
  const groups = policiesOf(profile, meta).length;
  return `${profile.target} · ${rules} 条规则 · ${groups} 个策略组`;
}
