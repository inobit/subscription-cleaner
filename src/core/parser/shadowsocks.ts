import type { ProxyNode, ParseResult } from '../types.ts';
import { decodeBase64 } from './base64.ts';

/**
 * 解析Shadowsocks Base64订阅格式
 * 格式: ss://Base64(method:password)@server:port#name
 * 或 ss://method:password@server:port#name
 * @param content Base64编码的订阅内容
 * @returns 解析结果
 */
export function parseShadowsocks(content: string): ParseResult {
  try {
    // 解码Base64
    const decoded = decodeBase64(content).trim();
    const lines = decoded.split(/\s+/).filter(Boolean);

    const nodes: ProxyNode[] = [];

    for (const line of lines) {
      if (!line.startsWith('ss://')) continue;

      try {
        const url = new URL(line);
        const name = decodeURIComponent(url.hash.slice(1) || '');
        const server = url.hostname;
        const port = url.port ? parseInt(url.port, 10) : 0;

        // 解析用户信息
        let method = '';
        let password = '';

        if (url.username) {
// ss://Base64(method:password)@server:port#name
// URL.username 可能带 URL 编码，先解码
const userInfo = decodeBase64(decodeURIComponent(url.username));
          const [m, p] = userInfo.split(':');
          method = m || '';
          password = p || '';
        } else {
          // ss://method:password@server:port#name (非标准，但存在)
          const beforeAt = line.slice(5).split('@')[0];
          const decodedInfo = decodeBase64(beforeAt);
          const [m, p] = decodedInfo.split(':');
          method = m || '';
          password = p || '';
        }

        // 解析插件参数
        const plugin = url.searchParams.get('plugin') || '';
        const pluginOpts: Record<string, string> = {};
        if (plugin) {
          const parts = plugin.split(';');
          for (const part of parts.slice(1)) {
            const [key, value] = part.split('=');
            if (key && value) pluginOpts[key] = value;
          }
        }

        nodes.push({
          name,
          type: 'ss',
          server,
          port,
          cipher: method,
          password,
          plugin: plugin.split(';')[0] || '',
          'plugin-opts': pluginOpts,
          udp: true,
        });
      } catch {
        // 跳过无效的URL
        continue;
      }
    }

    if (nodes.length === 0) {
      return { success: false, nodes: [], error: '未找到有效的Shadowsocks节点' };
    }

    return { success: true, nodes };
  } catch (error) {
    const message = error instanceof Error ? error.message : '解析失败';
    return { success: false, nodes: [], error: `Shadowsocks解析错误: ${message}` };
  }
}

/**
 * 解析单条 Shadowsocks 分享链接（SIP002，订阅内容解析走 parseShadowsocks）
 * 支持 ss://base64(method:password)@server:port#name 与 ss://method:password@server:port#name
 * @param uri 分享链接原文
 * @returns 节点对象；链接非法或缺少加密方式时返回 null
 */
export function parseShadowsocksUri(uri: string): ProxyNode | null {
  const trimmed = uri.trim();
  if (!/^ss:\/\//i.test(trimmed)) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const server = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number.parseInt(url.port, 10);
  if (!server || !Number.isInteger(port) || port <= 0) return null;

  let method = '';
  let password = '';
  if (url.username) {
    // 标准 SIP002：userinfo 是 base64(method:password)
    const decoded = decodeBase64(decodeURIComponent(url.username));
    const colon = decoded.indexOf(':');
    method = decoded.slice(0, colon);
    password = decoded.slice(colon + 1);
  }
  if (!method || !password) return null;

  const node: ProxyNode = {
    name: decodeURIComponent(url.hash.slice(1)) || `ss-${server}-${port}`,
    type: 'ss',
    server,
    port,
    cipher: method,
    password,
    udp: true,
  };

  // plugin 形如 obfs;obfs=tls;obfs-host=example.com，mihomo 侧是 plugin + plugin-opts 对象
  const plugin = url.searchParams.get('plugin');
  if (plugin) {
    const [name, ...rest] = plugin.split(';').filter(Boolean);
    node.plugin = name;
    const opts: Record<string, string> = {};
    for (const item of rest) {
      const index = item.indexOf('=');
      if (index > 0) opts[item.slice(0, index)] = item.slice(index + 1);
    }
    if (Object.keys(opts).length) node['plugin-opts'] = opts;
  }

  return node;
}
