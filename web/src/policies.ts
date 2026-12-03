import { TARGETS, type Target } from './targets';

/** 策略下拉：组名 + 可选节点名 + 按当前 target 过滤的内置策略。 */
export type PolicyTarget = Target;

export interface PolicyOption {
  value: string;
  label: string;
}

interface BuiltinPolicy {
  value: string;
  /** 支持的 target 全集；三端全支持时标签里不标注 */
  targets: Target[];
}

const BUILTIN_POLICIES: BuiltinPolicy[] = [
  { value: 'DIRECT', targets: ['mihomo', 'loon', 'qx'] },
  { value: 'REJECT', targets: ['mihomo', 'loon', 'qx'] },
  { value: 'REJECT-IMG', targets: ['loon'] },
  { value: 'REJECT-DICT', targets: ['loon'] },
  { value: 'REJECT-DROP', targets: ['mihomo', 'loon'] },
  { value: 'REJECT-ARRAY', targets: ['loon'] },
];

/** 标签里的端名沿用既有写法：mihomo / Loon */
const SUPPORT_LABEL: Record<Target, string> = { mihomo: 'mihomo', loon: 'Loon', qx: 'Quantumult X' };

export function builtinsForTarget(target?: PolicyTarget): ReadonlyArray<BuiltinPolicy> {
  if (!target) return BUILTIN_POLICIES;
  return BUILTIN_POLICIES.filter((b) => b.targets.includes(target));
}

/** 内置策略标签：三端通用只显示名字，端特有才标注 target */
function builtinLabel(builtin: BuiltinPolicy): string {
  return builtin.targets.length === TARGETS.length
    ? builtin.value
    : `${builtin.value}（${builtin.targets.map((t) => SUPPORT_LABEL[t]).join(' / ')}）`;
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
