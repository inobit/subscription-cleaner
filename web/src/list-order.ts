/**
 * 把 index 位置的元素和 index + delta 位置的元素互换（列表上下移动用）
 * 越界或原地不动时返回 null，调用方据此跳过保存
 */
export function moveInArray<T>(list: readonly T[], index: number, delta: number): T[] | null {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return null;
  const target = index + delta;
  if (target === index || target < 0 || target >= list.length) return null;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
