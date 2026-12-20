/** 文本搜索：在整段文本中做不区分大小写的子串匹配（非重叠），供预览与 base 编辑区共用 */

export interface MatchRange {
  start: number;
  end: number;
}

export interface TextSegment {
  text: string;
  /** 命中序号（在本次输入文本内的顺序）；普通文本为 undefined */
  matchIndex?: number;
}

/** 找出全部非重叠匹配的起止下标；空查询或空文本无匹配 */
export function findMatchRanges(text: string, query: string): MatchRange[] {
  if (!query || !text) return [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const ranges: MatchRange[] = [];
  let from = 0;
  for (;;) {
    const start = haystack.indexOf(needle, from);
    if (start < 0) break;
    const end = start + needle.length;
    ranges.push({ start, end });
    from = end;
  }
  return ranges;
}

/** 逻辑行数：按 \n 切分，空文本算 1 行，末尾换行多出的空行也算一行（与编辑区行号一致） */
export function countLines(text: string): number {
  return text.split('\n').length;
}

/** 当前命中下标按 delta 绕回；无匹配返回 -1 */
export function wrapMatchIndex(current: number, total: number, delta: number): number {
  if (total <= 0) return -1;
  // 还没有当前命中时：向后落第一处，向前落最后一处
  if (current < 0) return delta >= 0 ? 0 : total - 1;
  return ((current + delta) % total + total) % total;
}

/** 按行拆分文本并逐行高亮：命中序号换算为全文本顺序，行尾 \r 剥掉；空行返回空分片数组 */
export function highlightLines(text: string, query: string): TextSegment[][] {
  let offset = 0;
  return text.split('\n').map((raw) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const segments = highlightSegments(line, query).map((seg) => ({
      text: seg.text,
      matchIndex: seg.matchIndex === undefined ? undefined : offset + seg.matchIndex,
    }));
    offset += segments.filter((seg) => seg.matchIndex !== undefined).length;
    return segments;
  });
}

/** 把文本按匹配切成普通片段与命中片段，拼接起来与原文逐字相同 */
export function highlightSegments(text: string, query: string): TextSegment[] {
  const ranges = findMatchRanges(text, query);
  if (!ranges.length) return text ? [{ text }] : [];
  const segments: TextSegment[] = [];
  let cursor = 0;
  ranges.forEach((range, i) => {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start) });
    segments.push({ text: text.slice(range.start, range.end), matchIndex: i });
    cursor = range.end;
  });
  if (cursor < text.length) segments.push({ text: text.slice(cursor) });
  return segments;
}
