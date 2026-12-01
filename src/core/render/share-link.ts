import type { ProxyNode } from '../types.ts';

/**
 * 节点对象 → 分享链接
 * 与 core/parser/uri.ts 的 parseProxyUri 互为逆运算，保证「表单 ↔ 链接」往返不丢字段。
 * 只覆盖能完整表达 node 的协议；表达不了（例如 vmess 之外的私有字段）时返回 null，
 * 调用方应保留对象形态而不是退化成残缺链接。
 */

function q(params: Array<[string, unknown]>): string {
  const usp = new URLSearchParams();
  for (const [key, value] of params) {
    if (value === undefined || value === null || value === '') continue;
    usp.set(key, String(value));
  }
  const text = usp.toString();
  return text ? `?${text}` : '';
}

function hash(name: unknown): string {
  return `#${encodeURIComponent(String(name ?? ''))}`;
}

function hostOf(node: ProxyNode): string {
  const server = String(node.server ?? '');
  // IPv6 字面量在 URL 里必须带方括号
  return server.includes(':') ? `[${server}]` : server;
}

function listOf(value: unknown): string {
  return Array.isArray(value) ? value.join(',') : String(value ?? '');
}

function vlessLink(node: ProxyNode): string {
  const reality = node['reality-opts'] as Record<string, unknown> | undefined;
  const ws = node['ws-opts'] as Record<string, unknown> | undefined;
  const grpc = node['grpc-opts'] as Record<string, unknown> | undefined;
  const h2 = node['h2-opts'] as Record<string, unknown> | undefined;
  const http = node['http-opts'] as Record<string, unknown> | undefined;
  const network = String(node.network ?? 'tcp');
  const security = reality ? 'reality' : node.tls ? 'tls' : 'none';

  const params: Array<[string, unknown]> = [
    ['type', network],
    ['security', security],
    ['sni', node.servername],
    ['flow', node.flow],
    ['fp', node['client-fingerprint']],
    ['alpn', listOf(node.alpn)],
    ['encryption', node.encryption],
    ['insecure', node['skip-cert-verify'] ? '1' : ''],
    ['pbk', reality?.['public-key']],
    ['sid', reality?.['short-id']],
  ];

  if (network === 'ws') {
    params.push(['path', ws?.path], ['host', (ws?.headers as any)?.Host]);
  } else if (network === 'grpc') {
    params.push(['serviceName', grpc?.['grpc-service-name']]);
  } else if (network === 'h2') {
    params.push(['host', listOf(h2?.host)], ['path', h2?.path]);
  } else if (network === 'http') {
    params.push(['host', listOf((http?.headers as any)?.Host)], ['path', listOf(http?.path)]);
  }

  return `vless://${encodeURIComponent(String(node.uuid ?? ''))}@${hostOf(node)}:${node.port}${q(params)}${hash(node.name)}`;
}

function hysteria2Link(node: ProxyNode): string {
  const auth = String(node.password ?? '');
  const params: Array<[string, unknown]> = [
    ['sni', node.sni],
    ['insecure', node['skip-cert-verify'] ? '1' : ''],
    ['obfs', node.obfs],
    ['obfs-password', node['obfs-password']],
    ['alpn', listOf(node.alpn)],
    ['pinSHA256', node.fingerprint],
    ['up', node.up],
    ['down', node.down],
  ];
  const ports = node.ports ? String(node.ports) : '';
  // 端口跳变用 mport 表达，authority 只放主端口，避免解析时 port 被改成跳变区间的首个端口
  if (ports && !/^\d+$/.test(ports)) params.splice(2, 0, ['mport', ports]);
  const authority = `${hostOf(node)}:${node.port}`;
  return `hysteria2://${encodeURIComponent(auth)}@${authority}/${q(params)}${hash(node.name)}`;
}

function trojanLink(node: ProxyNode): string {
  const ws = node['ws-opts'] as Record<string, unknown> | undefined;
  const grpc = node['grpc-opts'] as Record<string, unknown> | undefined;
  const network = String(node.network ?? 'tcp');
  const params: Array<[string, unknown]> = [
    ['sni', node.sni],
    ['allowInsecure', node['skip-cert-verify'] ? '1' : ''],
    ['type', network === 'tcp' ? '' : network],
    ['fp', node['client-fingerprint']],
    ['alpn', listOf(node.alpn)],
  ];
  if (network === 'ws') params.push(['path', ws?.path], ['host', (ws?.headers as any)?.Host]);
  if (network === 'grpc') params.push(['serviceName', grpc?.['grpc-service-name']]);
  return `trojan://${encodeURIComponent(String(node.password ?? ''))}@${hostOf(node)}:${node.port}${q(params)}${hash(node.name)}`;
}

function ssLink(node: ProxyNode): string {
  const userinfo = btoa(`${String(node.cipher ?? '')}:${String(node.password ?? '')}`);
  const opts = node['plugin-opts'];
  const optsText = opts && typeof opts === 'object'
    ? Object.entries(opts as Record<string, unknown>).map(([k, v]) => `${k}=${v}`).join(';')
    : String(opts ?? '');
  const plugin = node.plugin ? `${node.plugin}${optsText ? ';' + optsText : ''}` : '';
  const suffix = plugin ? `${q([['plugin', plugin]])}` : '';
  return `ss://${encodeURIComponent(userinfo)}@${hostOf(node)}:${node.port}${suffix}${hash(node.name)}`;
}

/**
 * 把节点对象转成分享链接
 * @param node 节点对象
 * @returns 分享链接；协议不支持或缺少关键字段时返回 null
 */
export function toShareLink(node: ProxyNode | null | undefined): string | null {
  if (!node || typeof node !== 'object') return null;
  if (!node.server || !node.port) return null;

  switch (String(node.type ?? '').toLowerCase()) {
    case 'vless':
      return node.uuid ? vlessLink(node) : null;
    case 'hysteria2':
    case 'hy2':
      return hysteria2Link(node);
    case 'trojan':
      return node.password ? trojanLink(node) : null;
    case 'ss':
      return node.cipher && node.password ? ssLink(node) : null;
    default:
      return null;
  }
}
