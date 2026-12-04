/** 列表搜索：词间 AND、字段间 OR，大小写不敏感，子串匹配 */

/**
 * 把搜索框输入切成关键词
 * @param input 原始输入（空白或全角空格分隔）
 * @returns 小写去重后的关键词；空输入返回空数组
 */
export function parseQuery(input: string): string[] {
  return [...new Set(String(input ?? '').trim().toLowerCase().split(/[\s\u3000]+/).filter(Boolean))];
}

/**
 * 判断一条记录是否命中全部关键词
 * @param tokens parseQuery 的结果
 * @param fields 该条记录参与搜索的字段
 * @returns 空关键词恒 true；每个关键词至少命中一个字段才算命中
 */
export function matchesQuery(tokens: string[], fields: Array<string | number | null | undefined>): boolean {
  if (!tokens.length) return true;
  const haystack = fields
    .filter((field) => field !== null && field !== undefined && field !== '')
    .map((field) => String(field).toLowerCase());
  return tokens.every((token) => haystack.some((field) => field.includes(token)));
}
