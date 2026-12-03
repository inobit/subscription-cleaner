export interface Sections {
  order: string[];
  body: Map<string, string[]>;
  /** 第一个 `[段]` 之前的行；QX 的 base 用它放 `#!` 头注释等 */
  preamble: string[];
}

/** 按 `[段名]` 切分单文件配置；段名保持原文，未命中的行归属最近的段 */
export function parseSections(text: string): Sections {
  const order: string[] = [];
  const body = new Map<string, string[]>();
  const preamble: string[] = [];
  let current = '';
  for (const line of text.split(/\r?\n/)) {
    const match = /^\[([^\]]+)\]\s*$/.exec(line);
    if (match) {
      current = match[1];
      if (!body.has(current)) {
        body.set(current, []);
        order.push(current);
      }
      continue;
    }
    if (current) body.get(current)!.push(line);
    else preamble.push(line);
  }
  return { order, body, preamble };
}
