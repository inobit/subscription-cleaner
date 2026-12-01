import type { ParsedSubscription, ProxyNode } from '../types.ts';
import { decodeBase64 } from './base64.ts';
import { parseClash } from './clash.ts';
import { parseProxyUri } from './uri.ts';

/** 订阅内容里可以逐行解析的分享链接 scheme */
const URI_LINE = /^(vless|vmess|trojan|ss|ssr|hysteria2|hy2):\/\//i;

/**
 * 自动识别并解析订阅内容，不依赖对端指定协议：
 * 1. 含 `proxies:` → Clash YAML
 * 2. 逐行分享链接（vless://…）
 * 3. base64(逐行分享链接)
 * @param content 上游返回的原始文本
 * @returns 解析出的节点与识别到的内容形态
 */
export function parseSubscriptionContent(content: string): ParsedSubscription {
  const body = String(content ?? '').trim();
  if (!body) return { success: false, nodes: [], detected: 'empty', error: '内容为空' };

  if (/(^|\n)\s*proxies\s*:/.test(body)) {
    const parsed = parseClash(body);
    return {
      success: parsed.success,
      nodes: parsed.nodes,
      detected: 'clash-yaml',
      ...(parsed.error ? { error: parsed.error } : {}),
    };
  }

  const nodes: ProxyNode[] = [];
  for (const source of [body, decodeBase64(body)]) {
    const text = String(source ?? '').trim();
    if (!text || !URI_LINE.test(text)) continue;
    for (const line of text.split(/\r?\n/)) {
      const uri = line.trim();
      if (!uri) continue;
      const node = parseProxyUri(uri);
      if (node) nodes.push(node);
    }
    if (nodes.length) {
      return { success: true, nodes, detected: text === body ? 'uri-list' : 'base64-uri-list' };
    }
  }

  return { success: false, nodes: [], detected: 'unknown', error: '无法识别的内容格式' };
}
