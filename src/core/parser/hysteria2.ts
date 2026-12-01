import type { ProxyNode, ParseResult } from '../types.ts';
import { splitUriLines } from './uri-utils.ts';

/** Hysteria 2 官方 scheme 与常见简写 */
const HYSTERIA2_SCHEME = /^(hysteria2|hy2):\/\//i;

/**
 * 解析单条 Hysteria 2 分享链接
 * 格式: hysteria2://[auth@]host:port/?obfs=...&sni=...&insecure=...#name
 * 字段映射遵循 mihomo 的 hysteria2 outbound（Clash YAML 输出，Loon 亦可读取）
 * @param uri 分享链接原文
 * @returns 节点对象；链接非法或缺少关键参数时返回 null
 */
export function parseHysteria2Uri(uri: string): ProxyNode | null {
  const trimmed = uri.trim();
  if (!HYSTERIA2_SCHEME.test(trimmed)) return null;

  // 官方 URI 的端口段支持跳变写法（如 443,5000-6000），URL 无法解析这种 authority
  const { authority, portSpec } = splitAuthority(trimmed);
  const normalized = normalizePortHop(trimmed, authority, portSpec);
  if (!normalized) return null;

  let url: URL;
  try {
    url = new URL(normalized.uri);
  } catch {
    return null;
  }

  // URL.username / URL.password 都是 URL 编码值，需先解码
  const username = safeDecode(url.username);
  const password = safeDecode(url.password);
  const auth = password ? `${username}:${password}` : username;

  // IPv6 字面量会被 URL 保留方括号，mihomo 侧要求裸地址
  const server = url.hostname.replace(/^\[|\]$/g, '');
  const port = portSpec && !/^\d+$/.test(portSpec)
    ? Number.parseInt(url.port, 10)
    : Number.parseInt(url.port || '443', 10);

  if (!server || !isValidPort(port)) return null;

  const params = url.searchParams;
  const node: ProxyNode = {
    name: safeDecode(url.hash.slice(1)) || `hysteria2-${server}-${port}`,
    type: 'hysteria2',
    server,
    port,
    udp: true,
  };

  // 无认证服务端允许省略 auth
  if (auth) node.password = auth;

  // 端口跳变有两种写法：authority 里写 443,5000-6000，或查询参数 mport/ports
  const mport = params.get('mport') ?? params.get('ports') ?? '';
  const portSpecValue = normalized.ports || (mport && parsePortSpec(mport) !== null ? mport : '');
  if (portSpecValue) node.ports = portSpecValue;

  const sni = params.get('sni');
  if (sni) node.sni = sni;

  const obfs = params.get('obfs');
  if (obfs) node.obfs = obfs;
  const obfsPassword = params.get('obfs-password');
  if (obfsPassword) node['obfs-password'] = obfsPassword;

  // 部分上游沿用 allowInsecure 写法，与 vless 解析器保持一致
  const insecure = params.get('insecure') ?? params.get('allowInsecure');
  if (insecure === '1' || insecure?.toLowerCase() === 'true') node['skip-cert-verify'] = true;

  const alpn = params.get('alpn');
  if (alpn) {
    node.alpn = alpn
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  // 官方 URI 用 pinSHA256 传递证书指纹，mihomo 对应 fingerprint 字段
  const fingerprint = params.get('pinSHA256') ?? params.get('pinsha256');
  if (fingerprint) node.fingerprint = fingerprint;

  // 带宽参数不属于官方 URI 规范，但部分上游仍会带上；未写单位时 mihomo 按 Mbps 处理
  const up = params.get('up') ?? params.get('upmbps');
  if (up) node.up = up;
  const down = params.get('down') ?? params.get('downmbps');
  if (down) node.down = down;

  return node;
}

/**
 * 解析 Hysteria 2 订阅内容
 * 支持裸分享链接（每行一条）与 Base64 编码两种上游格式
 * @param content 订阅内容
 * @returns 解析结果
 */
export function parseHysteria2(content: string): ParseResult {
  try {
    const nodes: ProxyNode[] = [];
    for (const line of splitUriLines(content)) {
      const node = parseHysteria2Uri(line);
      if (node) nodes.push(node);
    }

    if (nodes.length === 0) {
      return { success: false, nodes: [], error: '未找到有效的Hysteria2节点' };
    }

    return { success: true, nodes };
  } catch (error) {
    const message = error instanceof Error ? error.message : '解析失败';
    return { success: false, nodes: [], error: `Hysteria2解析错误: ${message}` };
  }
}

/**
 * 从 URI 中拆出 authority 与端口段，兼容 userinfo 中的冒号与 IPv6 方括号
 * @param uri 分享链接原文
 * @returns authority 与端口段（无端口时为空串）
 */
function splitAuthority(uri: string): { authority: string; portSpec: string } {
  const authority = uri.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1] ?? '';
  const hostPart = authority.slice(authority.lastIndexOf('@') + 1);

  if (hostPart.startsWith('[')) {
    const end = hostPart.indexOf(']');
    const tail = end >= 0 ? hostPart.slice(end + 1) : '';
    return { authority, portSpec: tail.startsWith(':') ? tail.slice(1) : '' };
  }

  const colon = hostPart.lastIndexOf(':');
  return { authority, portSpec: colon >= 0 ? hostPart.slice(colon + 1) : '' };
}

/**
 * 把端口跳变写法替换成合法的第一个端口，同时保留原始端口范围供 mihomo 使用
 * @param uri 原始链接
 * @param authority 原始 authority
 * @param portSpec 原始端口段
 * @returns 可用于 URL 解析的链接与 ports 字段；端口段非法时返回 null
 */
function normalizePortHop(
  uri: string,
  authority: string,
  portSpec: string
): { uri: string; ports: string } | null {
  if (!portSpec || /^\d+$/.test(portSpec)) return { uri, ports: '' };

  const firstPort = parsePortSpec(portSpec);
  if (firstPort === null) return null;

  const prefixEnd = uri.indexOf('://') + 3;
  const authorityWithoutPort = authority.slice(0, authority.length - portSpec.length - 1);
  return {
    uri: `${uri.slice(0, prefixEnd)}${authorityWithoutPort}:${firstPort}${uri.slice(prefixEnd + authority.length)}`,
    ports: portSpec,
  };
}

/**
 * 校验端口跳变范围并返回首个端口
 * @param spec 形如 443,5000-6000 的端口段
 * @returns 首个端口；存在非法端口或范围时返回 null
 */
function parsePortSpec(spec: string): number | null {
  const parts = spec.split(',');
  let firstPort: number | null = null;

  for (const part of parts) {
    const match = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) return null;

    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (!isValidPort(start) || !isValidPort(end) || end < start) return null;
    if (firstPort === null) firstPort = start;
  }

  return firstPort;
}

/**
 * 端口是否在合法范围内
 * @param port 端口号
 * @returns 合法时返回 true
 */
function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

/**
 * URL 解码，非法编码时退回原值
 * @param value 待解码字符串
 * @returns 解码后的字符串
 */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
