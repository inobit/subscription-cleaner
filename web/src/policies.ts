/** 策略下拉：组名 + 可选节点名 + 按当前 target 过滤的内置策略。 */
export type PolicyTarget = 'mihomo' | 'loon';

export interface PolicyOption {
  value: string;
  label: string;
}

/** support 为空表示两端通用，标签里不再标注 target */
const BUILTIN_POLICIES = [
  { value: 'DIRECT', support: '' },
  { value: 'REJECT', support: '' },
  { value: 'REJECT-IMG', support: 'Loon' },
  { value: 'REJECT-DICT', support: 'Loon' },
  { value: 'REJECT-DROP', support: '' },
  { value: 'REJECT-ARRAY', support: 'Loon' },
] as const;

export function builtinsForTarget(target?: PolicyTarget): ReadonlyArray<{ value: string; support: string }> {
  if (!target) return BUILTIN_POLICIES;
  return BUILTIN_POLICIES.filter((b) => !b.support || b.support.includes(target === 'mihomo' ? 'mihomo' : 'Loon'));
}

/** 内置策略标签：通用策略只显示名字，端特有才标注 target */
function builtinLabel(builtin: { value: string; support: string }): string {
  return builtin.support ? `${builtin.value}（${builtin.support}）` : builtin.value;
}

export function policyOptions(groupNames: string[], nodeNames: string[] = [], includeNodes = false, target?: PolicyTarget): PolicyOption[] {
  const seen = new Set<string>();
  const options: PolicyOption[] = [];
  const add = (value: string, label: string): void => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    options.push({ value, label });
  };
  for (const name of groupNames) add(name, name);
  if (includeNodes) for (const name of nodeNames) add(name, `节点 ${name}`);
  for (const builtin of builtinsForTarget(target)) add(builtin.value, builtinLabel(builtin));
  return options;
}

/** 历史数据中的策略可能不在当前选项里，保证编辑时原值仍可见。 */
export function withCurrent(options: PolicyOption[], current: string): PolicyOption[] {
  return current && !options.some((o) => o.value === current)
    ? [{ value: current, label: current }, ...options]
    : options;
}

export const builtinOptions = (target?: PolicyTarget): PolicyOption[] =>
  builtinsForTarget(target).map((b) => ({ value: b.value, label: builtinLabel(b) }));
