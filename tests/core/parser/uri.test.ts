import { describe, it, expect, vi } from 'vitest';
import { normalizeManualProxies, parseProxyUri } from '../../../src/core/parser/uri.ts';

describe('parseProxyUri', () => {
  it('应分发到 vless 解析器', () => {
    const node = parseProxyUri(
      'vless://uuid@1.2.3.4:443?security=tls&type=ws&path=%2Fray#uri-node'
    );
    expect(node?.type).toBe('vless');
    expect(node?.name).toBe('uri-node');
  });

  it('应分发到 hysteria2 解析器（含 hy2 简写）', () => {
    const node = parseProxyUri(
      'hysteria2://pass@example.com:443/?sni=example.com&insecure=1#hy2-node'
    );
    expect(node?.type).toBe('hysteria2');
    expect(node?.name).toBe('hy2-node');
    expect(node?.['skip-cert-verify']).toBe(true);

    const shortNode = parseProxyUri('hy2://pass@example.com:8443/#short');
    expect(shortNode?.type).toBe('hysteria2');
  });

  it('应分发到 trojan / ss 解析器', () => {
    const trojan = parseProxyUri('trojan://pass@1.2.3.4:443?sni=t.example&allowInsecure=1#t');
    expect(trojan?.type).toBe('trojan');
    expect(trojan?.sni).toBe('t.example');
    expect(trojan?.['skip-cert-verify']).toBe(true);

    const ss = parseProxyUri('ss://YWVzLTI1Ni1nY206cGFzcw@1.2.3.4:8388#s');
    expect(ss?.type).toBe('ss');
    expect(ss?.cipher).toBe('aes-256-gcm');
    expect(ss?.password).toBe('pass');
  });

  it('未支持的 scheme 应返回 null', () => {
    expect(parseProxyUri('vmess://eyJhZGQiOiIxLjIuMy40In0=')).toBeNull();
    expect(parseProxyUri('随便一段文本')).toBeNull();
  });
});

describe('normalizeManualProxies', () => {
  it('应保留对象条目并解析分享链接条目', () => {
    const entries = [
      { name: 'mine-澳大利亚', type: 'vless', server: 'r.au.example.com', port: 443 },
      'vless://uuid@1.2.3.4:443?security=tls&type=ws&path=%2Fray#My-WS-Node',
      'hysteria2://pass@example.com:443/?sni=example.com#My-HY2-Node',
    ];

    const nodes = normalizeManualProxies(entries);

    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toEqual(entries[0]);
    expect(nodes[1].name).toBe('My-WS-Node');
    expect(nodes[1]['ws-opts']).toEqual({ path: '/ray' });
    expect(nodes[2].name).toBe('My-HY2-Node');
    expect(nodes[2].type).toBe('hysteria2');
  });

  it('应跳过无法解析的条目并记录 warn', () => {
    const warn = vi.fn();
    const nodes = normalizeManualProxies(
      [
        'vless://uuid@1.2.3.4:443?security=tls#ok',
        'vmess://eyJhZGQiOiIxLjIuMy40In0=#unsupported',
        'vless://broken',
        '',
      ],
      { warn }
    );

    expect(nodes).toHaveLength(1);
    expect(nodes[0].name).toBe('ok');
    expect(warn).toHaveBeenCalledTimes(2);
    // 日志不应暴露完整链接
    expect(warn.mock.calls[0][0]).toContain('vmess');
  });

  it('空数组应返回空结果', () => {
    expect(normalizeManualProxies([])).toEqual([]);
  });
});
