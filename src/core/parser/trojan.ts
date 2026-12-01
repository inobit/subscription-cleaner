import type { ProxyNode, ParseResult } from '../types.ts';
import { decodeBase64 } from './base64.ts';

/**
 * 解析Trojan Base64订阅格式
 * 格式: trojan://password@server:port?params#name
 * @param content Base64编码的订阅内容
 * @returns 解析结果
 */
export function parseTrojan(content: string): ParseResult {
  try {
    // 解码Base64
    const decoded = decodeBase64(content).trim();
    const lines = decoded.split(/\s+/).filter(Boolean);

    const nodes: ProxyNode[] = [];
    const pattern = /^trojan:\/\/(.+)@(.+):(\d+)\?(.*)#(.+)$/;

    for (const line of lines) {
      const match = line.match(pattern);
      if (!match) continue;

      const [, password, server, portStr, paramsStr, name] = match;
      const params = new URLSearchParams(paramsStr);

      nodes.push({
        name: decodeURIComponent(name),
        type: 'trojan',
        server,
        port: parseInt(portStr, 10),
        password: decodeURIComponent(password),
        sni: params.get('sni') || '',
        'skip-cert-verify': params.get('allowInsecure') === '1',
        network: params.get('type') || 'tcp',
        udp: true,
      });
    }

    if (nodes.length === 0) {
      return { success: false, nodes: [], error: '未找到有效的Trojan节点' };
    }

    return { success: true, nodes };
  } catch (error) {
    const message = error instanceof Error ? error.message : '解析失败';
    return { success: false, nodes: [], error: `Trojan解析错误: ${message}` };
  }
}

/**
 * 解析单条 Trojan 分享链接（订阅内容解析走 parseTrojan）
 * 格式: trojan://password@server:port?sni=...&allowInsecure=1&type=ws&path=...#name
 * @param uri 分享链接原文
 * @returns 节点对象；链接非法时返回 null
 */
export function parseTrojanUri(uri: string): ProxyNode | null {
  const trimmed = uri.trim();
  if (!/^trojan:\/\//i.test(trimmed)) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  // URL.username 是 URL 编码值，需先解码
  const password = decodeURIComponent(url.username);
  // IPv6 字面量会被 URL 保留方括号，mihomo 侧要求裸地址
  const server = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number.parseInt(url.port || '443', 10);
  if (!password || !server || !Number.isInteger(port) || port <= 0) return null;

  const params = url.searchParams;
  const network = (params.get('type') || 'tcp').toLowerCase();
  const node: ProxyNode = {
    name: decodeURIComponent(url.hash.slice(1)) || `trojan-${server}-${port}`,
    type: 'trojan',
    server,
    port,
    password,
    network,
    udp: true,
  };

  const sni = params.get('sni') || params.get('peer');
  if (sni) node.sni = sni;

  const insecure = params.get('allowInsecure') ?? params.get('insecure');
  if (insecure === '1' || insecure?.toLowerCase() === 'true') node['skip-cert-verify'] = true;

  const alpn = params.get('alpn');
  if (alpn) node.alpn = alpn.split(',').map((item) => item.trim()).filter(Boolean);

  const fingerprint = params.get('fp');
  if (fingerprint) node['client-fingerprint'] = fingerprint;

  const host = params.get('host') || '';
  const path = params.get('path') || '';

  if (network === 'ws') {
    node['ws-opts'] = { path: path || '/', ...(host ? { headers: { Host: host } } : {}) };
  } else if (network === 'grpc') {
    node['grpc-opts'] = { 'grpc-service-name': params.get('serviceName') || path || '' };
  }

  return node;
}
