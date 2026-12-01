import type { RuleFormat, RuleSource } from './types.ts';

const SUPPORTED: RuleFormat[] = ['clash-yaml', 'text', 'loon-list', 'mrs', 'lsr'];

/**
 * 推断规则源格式：先看内容形态，再看 URL 后缀，最后用旧数据的 format 兜底。
 * 内容优先是因为 Loyalsoldier 的 `*.txt` 实际是 `payload:` 形态的 clash-yaml。
 */
export function detectFormat(url: string, text?: string, hint?: RuleFormat): RuleFormat {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.mrs')) return 'mrs';
  if (path.endsWith('.lsr')) return 'lsr';

  if (text) {
    const head = text.replace(/^\uFEFF/, '').trimStart();
    if (/^payload\s*:/m.test(head) || /^rules\s*:/m.test(head)) return 'clash-yaml';
    if (/^- /.test(head)) return 'clash-yaml';
  }

  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'clash-yaml';
  if (path.endsWith('.list') || path.endsWith('.txt')) return 'text';
  return hint && SUPPORTED.includes(hint) ? hint : 'unknown';
}

/** 仅按 URL 后缀判定，用于 provenance 展示“源格式”标签 */
export function labelFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.mrs')) return 'mrs';
  if (path.endsWith('.lsr')) return 'lsr';
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'clash-yaml';
  if (path.endsWith('.list')) return 'loon-list';
  if (path.endsWith('.txt')) return 'text';
  return 'unknown';
}

export function inferFormat(source: RuleSource, text?: string): RuleFormat {
  return detectFormat(source.url, text, text ? undefined : source.format);
}
