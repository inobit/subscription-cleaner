import type { Meta, RuleEntry, Target } from '../meta/types.ts';
import { canUseType, targetRuleName } from './rule-types.ts';
import { targetFeasible } from '../meta/rule-sources.ts';

export interface ResolvedRule {
  line?: string;
  remote?: string;
  groups: string[];
  rulesets: string[];
  problem?: string;
}

function paramsSuffix(params?: string[]): string {
  return params?.length ? `,${params.join(',')}` : '';
}

/**
 * 把配置里的规则条目解析为某一端的实际规则行，并收集它依赖的组/规则集。
 * 规则决定配置拉进哪些组和规则集；节点永远全量内嵌。
 */
export function resolveRule(entry: RuleEntry, meta: Meta, target: Target, rulesUrl: (slug: string) => string): ResolvedRule {
  const result: ResolvedRule = { groups: [], rulesets: [] };
  const addGroup = (policy?: string): void => {
    if (policy && meta.groups.some((g) => g.name === policy)) result.groups.push(policy);
  };

  if ('ruleset' in entry) {
    addGroup(entry.policy);
    result.rulesets.push(entry.ruleset);
    if (target === 'mihomo') {
      result.line = `RULE-SET,${entry.ruleset},${entry.policy}`;
    } else {
      const rs = meta.rulesets.find((r) => r.slug === entry.ruleset);
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${entry.ruleset} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else {
        result.remote = `${rulesUrl(entry.ruleset)}, policy = ${entry.policy}, tag = ${entry.ruleset}, enabled = true`;
      }
    }
    return result;
  }

  if ('rule' in entry) {
    const standard = meta.rules.find((r) => r.slug === entry.rule);
    if (!standard) {
      result.problem = `标准规则不存在: ${entry.rule}`;
      return result;
    }
    const name = targetRuleName(standard.type, target);
    if (!name || !canUseType(standard.type, target, true)) {
      result.problem = `规则 ${standard.name} 的类型 ${standard.type} 不被 ${target} 支持`;
      return result;
    }
    const policy = entry.policy ?? standard.defaultPolicy ?? '';
    addGroup(policy);
    if (name === '[Remote Rule]') result.rulesets.push(standard.value);
    const value = standard.value;
    if (target === 'loon' && name === '[Remote Rule]') {
      const rs = meta.rulesets.find((r) => r.slug === value);
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${value} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else {
        result.remote = `${rulesUrl(value)}, policy = ${policy}, tag = ${value}, enabled = true`;
      }
    } else {
      result.line = `${name},${value},${policy}${paramsSuffix(standard.params)}`;
    }
    return result;
  }

  if ('type' in entry) {
    const name = targetRuleName(entry.type, target);
    if (!name || !canUseType(entry.type, target, false)) {
      result.problem = `配置直接新增的规则类型 ${entry.type} 不被 ${target} 直接支持`;
      return result;
    }
    const policy = entry.policy ?? '';
    addGroup(policy);
    if (name === '[Remote Rule]') result.rulesets.push(entry.value);
    if (target === 'loon' && name === '[Remote Rule]') {
      const rs = meta.rulesets.find((r) => r.slug === entry.value);
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${entry.value} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else {
        result.remote = `${rulesUrl(entry.value)}, policy = ${policy}, tag = ${entry.value}, enabled = true`;
      }
    } else {
      result.line = `${name},${entry.value},${policy}${paramsSuffix(entry.params)}`;
    }
    return result;
  }

  if ('inline' in entry) {
    const parts = entry.inline.split(',').map((p) => p.trim());
    addGroup(parts[2]);
    result.line = entry.inline;
    return result;
  }

  addGroup(entry.final);
  result.line = target === 'mihomo' ? `MATCH,${entry.final}` : `FINAL, ${entry.final}`;
  return result;
}

/** 规则引用的策略若指向组库，自动拉入配置（D9/D14 的新规则） */
export function collectRuleDependencies(profile: { rules: RuleEntry[] }, meta: Meta, target: Target): { groups: string[]; rulesets: string[] } {
  const groups: string[] = [];
  const rulesets: string[] = [];
  for (const entry of profile.rules) {
    if (entry.only && !entry.only.includes(target)) continue;
    const resolved = resolveRule(entry, meta, target, () => '');
    groups.push(...resolved.groups);
    rulesets.push(...resolved.rulesets);
  }
  return { groups: [...new Set(groups)], rulesets: [...new Set(rulesets)] };
}
