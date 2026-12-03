import type { ExtraValue, ProfileMeta, Target } from '../meta/types.ts';
import type { ProxyNode } from '../types.ts';

/** 旧参数无对应项，直接丢弃，不写进任何发射结果 */
const LEGACY_KEYS = new Set([
  'parser-enabled', 'vmess-aead', 'flexible-sni',
  'token', 'url-token', 'subscription-token', 'subscription-url-token',
]);

/** 只有这些字段可写入 mihomo 节点；旧参数与未知字段直接丢弃 */
const MIHOMO_NODE_FIELDS = new Set([
  'name', 'type', 'server', 'port', 'uuid', 'password', 'udp', 'tls', 'flow', 'servername',
  'network', 'skip-cert-verify', 'client-fingerprint', 'reality-opts', 'ws-opts', 'http-opts',
  'grpc-opts', 'hysteria-opts', 'plugin', 'plugin-opts', 'sni', 'down', 'up', 'ports',
  'port-hopping', 'cipher', 'method', 'path', 'host', 'server-ports',
]);

export const DEFAULT_LOON_NODE_EXTRA: Record<string, ExtraValue> = {
  udp: true,
  'block-quic': true,
  'fast-open': false,
  'skip-cert-verify': 'default',
};

export function normalizeExtra(extra: Record<string, ExtraValue> | undefined): Record<string, ExtraValue> {
  const result: Record<string, ExtraValue> = {};
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (LEGACY_KEYS.has(key) || value === undefined || value === null || value === '') continue;
    // default 表示不显式写该参数（Loon 默认 false）
    if (value === 'default') continue;
    result[key] = value;
  }
  return result;
}

/** 配置级节点默认参数；Loon 没配时用 [Remote Proxy] 的默认集合，QX 没有默认值 */
export function configNodeExtra(profile: ProfileMeta, target: Target): Record<string, ExtraValue> {
  if (target === 'loon') {
    return normalizeExtra(profile.extra?.loon ?? DEFAULT_LOON_NODE_EXTRA);
  }
  if (target === 'qx') {
    return normalizeExtra(profile.extra?.qx);
  }
  return normalizeExtra(profile.extra?.mihomo);
}

/** mihomo：节点自身字段优先，extra 只补节点已有字段，旧参数已由 normalizeExtra 丢弃 */
export function mergeMihomoNode(node: ProxyNode, extra: Record<string, ExtraValue>): ProxyNode {
  const merged: Record<string, unknown> = { ...node };
  for (const [key, value] of Object.entries(extra)) {
    if (!MIHOMO_NODE_FIELDS.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(node, key) && (node as Record<string, unknown>)[key] !== undefined) continue;
    merged[key] = value;
  }
  return merged as ProxyNode;
}

function hasParam(parts: string[], key: string): boolean {
  const prefix = `${key}=`;
  return parts.some((part) => part === key || part.startsWith(prefix) || part.includes(`,${prefix}`));
}

/** 节点行已解析出的参数优先（Loon / QX 都是 k=v 行），extra 只补未出现的参数 */
export function appendNodeExtra(parts: string[], extra: Record<string, ExtraValue>): void {
  for (const [key, value] of Object.entries(extra)) {
    if (hasParam(parts, key)) continue;
    parts.push(`${key}=${String(value)}`);
  }
}
