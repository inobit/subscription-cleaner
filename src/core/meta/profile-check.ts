import type { Meta, ProfileMeta, RuleEntry } from './types.ts';
import { canUseType } from '../render/rule-types.ts';
import { targetFeasible } from './rule-sources.ts';
import { builtinTargets, groupTargets, isBuiltin, standardRuleTargets } from './targets.ts';
import { loonTagConflicts } from './rule-tags.ts';

export interface ValidationIssue {
  fieldPath: string;
  rowIndex?: number;
  reason: string;
}

export interface ProfileCheckResult {
  problems: string[];
  issues: ValidationIssue[];
}

/** 只校验指定配置在自身 target 下的兼容性；不串台其它配置 */
export function validateProfileForTarget(meta: Meta, profile: ProfileMeta): ProfileCheckResult {
  const target = profile.target;
  const problems: string[] = [];
  const issues: ValidationIssue[] = [];
  const add = (reason: string, fieldPath: string, rowIndex?: number): void => {
    if (!problems.includes(reason)) problems.push(reason);
    if (!issues.some((i) => i.fieldPath === fieldPath && i.rowIndex === rowIndex && i.reason === reason)) {
      issues.push({ fieldPath, rowIndex, reason });
    }
  };

  const groups = [...meta.groups, ...(profile.localGroups ?? [])];
  const rulesets = meta.rulesets;
  const standards = meta.rules ?? [];
  const policyOk = (policy?: string): boolean => {
    if (!policy) return true;
    if (isBuiltin(policy)) return builtinTargets(policy).includes(target);
    const group = groups.find((g) => g.name === policy);
    if (group) return groupTargets(group).includes(target);
    return true; // 节点名由节点全集决定，此处不拦
  };

  (profile.groups ?? []).forEach((selected, i) => {
    const group = groups.find((g) => g.name === selected.group);
    if (!group) add(`策略组 ${selected.group} 不存在`, 'groups[].group', i);
    else if (!groupTargets(group).includes(target)) add(`策略组 ${selected.group} 不支持 ${target}`, 'groups[].group', i);
  });

  (profile.localGroups ?? []).forEach((group, gi) => {
    group.members.forEach((member, mi) => {
      if ('group' in member) {
        const child = groups.find((g) => g.name === member.group);
        if (!child) add(`子组 ${member.group} 不存在`, `localGroups[${gi}].members[].group`, mi);
        else if (!groupTargets(child).includes(target)) add(`子组 ${member.group} 不支持 ${target}`, `localGroups[${gi}].members[].group`, mi);
      } else if ('builtin' in member && isBuiltin(member.builtin) && !builtinTargets(member.builtin).includes(target)) {
        add(`内置策略 ${member.builtin} 不支持 ${target}`, `localGroups[${gi}].members[].builtin`, mi);
      }
    });
  });

  const visible = profile.rules.map((entry, i) => ({ entry, i }))
    .filter(({ entry }) => !entry.only || entry.only.includes(target));
  const finals = visible.filter(({ entry }) => 'final' in entry);
  if (finals.length !== 1) add('兜底规则必须恰好一条', 'rules[].final');
  else if (finals[finals.length - 1].i !== visible[visible.length - 1].i) add('兜底规则必须固定在末尾', 'rules[].final');

  // Loon: [Remote Rule] 的 tag 必须唯一（同一规则集的 no-resolve 变体是 `<slug>-nr`）
  for (const conflict of loonTagConflicts(meta, profile)) {
    add(conflict.reason, 'rules[].ruleset', conflict.rows[conflict.rows.length - 1]);
  }

  visible.forEach(({ entry, i }) => {
    if ('type' in entry && !canUseType(entry.type, target, false)) {
      add(`规则类型 ${entry.type} 不支持 ${target}`, 'rules[].type', i);
    }
    if ('ruleset' in entry) {
      const rs = rulesets.find((r) => r.slug === entry.ruleset);
      if (!rs) add(`规则集 ${entry.ruleset} 不存在`, 'rules[].ruleset', i);
      else if (!targetFeasible(rs.sources, target)) add(`规则集 ${entry.ruleset} 不支持 ${target}`, 'rules[].ruleset', i);
    }
    if ('rule' in entry) {
      const standard = standards.find((r) => r.slug === entry.rule);
      if (!standard) add(`标准规则 ${entry.rule} 不存在`, 'rules[].rule', i);
      else if (!standardRuleTargets(standard, meta).includes(target)) {
        add(`标准规则 ${standard.name} 不支持 ${target}`, 'rules[].rule', i);
      }
    }
    const policy = 'policy' in entry ? entry.policy : undefined;
    if (!policyOk(policy)) add(`策略 ${policy} 不支持 ${target}`, 'rules[].policy', i);
  });

  return { problems, issues };
}

export function rulePolicy(entry: RuleEntry): string | undefined {
  if ('policy' in entry) return entry.policy;
  return undefined;
}
