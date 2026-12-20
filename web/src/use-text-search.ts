import { computed, ref, watch } from 'vue';
import { countLines, findMatchRanges, wrapMatchIndex, type MatchRange } from './text-search';

/**
 * 文本搜索状态：query 变化跳到第一处，文本变化（编辑）只重算匹配并把当前下标夹回范围内，
 * 不主动跳转——滚动由调用方在搜索输入 / 上下导航时触发，避免编辑时把光标位置抢走。
 */
export function useTextSearch(getText: () => string) {
  const query = ref('');
  /** 当前命中下标（0 基）；无匹配为 -1。显示时用 currentDisplay（无匹配为 0） */
  const current = ref(-1);
  const matches = computed<MatchRange[]>(() => findMatchRanges(getText(), query.value));
  const lineCount = computed(() => countLines(getText()));
  const currentDisplay = computed(() =>
    (current.value >= 0 && matches.value.length) ? current.value + 1 : 0);

  // 文本被编辑导致匹配数变化时夹回范围：多出匹配时落到第一处，变少时落到最后一处
  watch(matches, (next) => {
    if (!next.length) current.value = -1;
    else if (current.value < 0) current.value = 0;
    else if (current.value >= next.length) current.value = next.length - 1;
  });

  function setQuery(value: string): void {
    query.value = value;
    current.value = findMatchRanges(getText(), value).length ? 0 : -1;
  }

  function clear(): void {
    setQuery('');
  }

  function next(): void {
    current.value = wrapMatchIndex(current.value, matches.value.length, 1);
  }

  function prev(): void {
    current.value = wrapMatchIndex(current.value, matches.value.length, -1);
  }

  return { query, current, matches, lineCount, currentDisplay, setQuery, clear, next, prev };
}
