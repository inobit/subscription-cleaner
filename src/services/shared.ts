import { parseClash } from '../core/parser/clash.ts';
import { parseTrojan } from '../core/parser/trojan.ts';
import { parseShadowsocks } from '../core/parser/shadowsocks.ts';
import { parseVless } from '../core/parser/vless.ts';
import { parseHysteria2 } from '../core/parser/hysteria2.ts';
import type { ParseResult } from '../core/types.ts';

/**
 * 拉取订阅时的默认请求头
 * Workers 的 fetch 默认只带 host/cf-worker 头，部分订阅服务端会拒绝此类“裸请求”，
 * 因此补上常规浏览器请求头
 */
const DEFAULT_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: '*/*',
};

/**
 * 获取远程订阅内容
 * @param url 订阅URL
 * @returns 原始内容
 */
export async function fetchSubscription(url: string): Promise<string> {
  const response = await fetch(url, { headers: DEFAULT_FETCH_HEADERS });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

/**
 * 根据协议类型选择解析器
 * @param protocol 协议类型
 * @returns 解析函数
 */
export function getParser(protocol: string): ((content: string) => ParseResult) | undefined {
  const parsers: Record<string, (content: string) => ParseResult> = {
    clash: parseClash,
    trojan: parseTrojan,
    ss: parseShadowsocks,
    vless: parseVless,
    hysteria2: parseHysteria2,
    hy2: parseHysteria2,
  };
  return parsers[protocol];
}
