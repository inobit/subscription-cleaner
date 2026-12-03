import type { Meta, ProfileMeta, RuleEntry } from './types.ts';
import { canUseType } from '../render/rule-types.ts';
import { targetFeasible } from './rule-sources.ts';
import { builtinTargets, groupTargets, isBuiltin, standardRuleTargets } from './targets.ts';
import { remoteTagConflicts } from './rule-tags.ts';
import { validateBaseRuleSets } from './base-refs.ts';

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
    if (!group) add(`选组第 ${i + 1} 项引用的策略组「${selected.group}」已被删除`, 'groups[].group', i);
    else if (!groupTargets(group).includes(target)) {
      add(`选组第 ${i + 1} 项的策略组「${selected.group}」不能用于 ${target}`, 'groups[].group', i);
    }
  });

  (profile.localGroups ?? []).forEach((group, gi) => {
    const label = `本地组「${group.name || `#${gi + 1}`}」第 ${0} 个成员`;
    group.members.forEach((member, mi) => {
      const at = label.replace('第 0 个', `第 ${mi + 1} 个`);
      if ('group' in member) {
        const child = groups.find((g) => g.name === member.group);
        if (!child) add(`${at}引用的策略组「${member.group}」已被删除`, `localGroups[${gi}].members[].group`, mi);
        else if (!groupTargets(child).includes(target)) {
          add(`${at}的策略组「${member.group}」不能用于 ${target}`, `localGroups[${gi}].members[].group`, mi);
        }
      } else if ('builtin' in member && isBuiltin(member.builtin) && !builtinTargets(member.builtin).includes(target)) {
        add(`${at}使用的内置策略「${member.builtin}」不支持 ${target}`, `localGroups[${gi}].members[].builtin`, mi);
      }
    });
  });

  const visible = profile.rules.map((entry, i) => ({ entry, i }))
    .filter(({ entry }) => !entry.only || entry.only.includes(target));
  const finals = visible.filter(({ entry }) => 'final' in entry);
  if (finals.length !== 1) add(`配置必须恰好有一条兜底规则（当前 ${finals.length} 条）`, 'rules[].final');
  else if (finals[finals.length - 1].i !== visible[visible.length - 1].i) {
    add('兜底规则（MATCH / FINAL）必须放在最后一条', 'rules[].final');
  }

  // base 里 rule-set:<slug> 的引用同样要能解析到规则集
  for (const baseIssue of validateBaseRuleSets(meta, profile)) add(baseIssue.reason, baseIssue.fieldPath);

  // Loon [Remote Rule] / QX [filter_remote] 的 tag 来自名称，因此规则集行必填且互不重复
  for (const conflict of remoteTagConflicts(meta, profile)) {
    add(conflict.reason, 'rules[].ruleset', conflict.rows[conflict.rows.length - 1]);
  }

  visible.forEach(({ entry, i }) => {
    if ((target === 'loon' || target === 'qx') && !('rule' in entry)) {
      // 标准规则行的 tag 回退到规则集 slug，只有手写的规则集行需要显式名称
      const slug = 'ruleset' in entry ? entry.ruleset
        : 'type' in entry && entry.type === 'ruleset' ? entry.value : null;
      if (slug && !(('name' in entry ? entry.name : '') ?? '').trim()) {
        const label = target === 'qx' ? 'QuantumultX' : 'Loon';
        add(`第 ${i + 1} 条规则引用的规则集「${slug}」需要填写名称（作为 ${label} 的 tag）`, 'rules[].name', i);
      }
    }
    if ('type' in entry && !canUseType(entry.type, target, false)) {
      add(`第 ${i + 1} 条规则的类型无法用于 ${target}`, 'rules[].type', i);
    }
    if ('ruleset' in entry) {
      const rs = rulesets.find((r) => r.slug === entry.ruleset);
      if (!rs) add(`第 ${i + 1} 条规则引用的规则集「${entry.ruleset}」已被删除`, 'rules[].ruleset', i);
      else if (!targetFeasible(rs.sources, target)) {
        add(`第 ${i + 1} 条规则引用的规则集「${entry.ruleset}」没有 ${target} 可用的源`, 'rules[].ruleset', i);
      }
    }
    if ('rule' in entry) {
      const standard = standards.find((r) => r.slug === entry.rule);
      if (!standard) add(`第 ${i + 1} 条规则引用的标准规则「${entry.rule}」已被删除`, 'rules[].rule', i);
      else if (!standardRuleTargets(standard, meta).includes(target)) {
        add(`第 ${i + 1} 条规则引用的标准规则「${standard.name}」不能用于 ${target}`, 'rules[].rule', i);
      }
    }
    const policy = 'policy' in entry ? entry.policy : undefined;
    if (!policyOk(policy)) add(`第 ${i + 1} 条规则的策略「${policy}」不能用于 ${target}`, 'rules[].policy', i);
  });

  return { problems, issues };
}

export function rulePolicy(entry: RuleEntry): string | undefined {
  if ('policy' in entry) return entry.policy;
  return undefined;
}
