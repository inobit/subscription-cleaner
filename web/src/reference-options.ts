export interface SelectOption {
  value: string;
  label: string;
}

/** 失效引用不能被过滤/置空：把旧值显式放回下拉，标注为已失效供用户手动改。 */
export function withStaleOption(
  options: SelectOption[],
  current: string | null | undefined,
  staleLabel: (value: string) => string = (value) => `旧值：${value}（已失效）`,
): SelectOption[] {
  if (!current) return options;
  if (options.some((option) => option.value === current)) return options;
  return [{ value: current, label: staleLabel(current) }, ...options];
}
