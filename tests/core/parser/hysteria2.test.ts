import { describe, it, expect } from 'vitest';
import { parseHysteria2, parseHysteria2Uri } from '../../../src/core/parser/hysteria2.ts';

describe('parseHysteria2Uri', () => {
  it('应解析标准 Hysteria2 分享链接为 mihomo 节点', () => {
    const node = parseHysteria2Uri(
      'hysteria2://pass%40word@example.com:443/?obfs=salamander&obfs-password=gawrgura&sni=real.example.com&insecure=1&alpn=h3&pinSHA256=deadbeef#cool-server'
    );

    expect(node).toEqual({
      name: 'cool-server',
      type: 'hysteria2',
      server: 'example.com',
      port: 443,
      udp: true,
      password: 'pass@word',
      sni: 'real.example.com',
      obfs: 'salamander',
      'obfs-password': 'gawrgura',
      'skip-cert-verify': true,
      alpn: ['h3'],
      fingerprint: 'deadbeef',
    });
  });

  it('应支持 hy2 简写与 user:pass 认证', () => {
    const node = parseHysteria2Uri('hy2://user%3Apass@example.com:8443/?sni=example.com#hy2');

    expect(node).toMatchObject({
      name: 'hy2',
      type: 'hysteria2',
      server: 'example.com',
      port: 8443,
      password: 'user:pass',
      sni: 'example.com',
    });
  });

  it('未写端口时默认 443，缺少名称时回退命名', () => {
    const node = parseHysteria2Uri('hysteria2://passwd@example.com/?sni=example.com');

    expect(node).toMatchObject({
      name: 'hysteria2-example.com-443',
      server: 'example.com',
      port: 443,
      password: 'passwd',
    });
  });

  it('无认证服务端应省略 password', () => {
    const node = parseHysteria2Uri('hysteria2://example.com:443/?alpn=h3,h2#no-auth');

    expect(node?.password).toBeUndefined();
    expect(node?.alpn).toEqual(['h3', 'h2']);
  });

  it('应识别 allowInsecure 别名', () => {
    const node = parseHysteria2Uri(
      'hysteria2://pass@example.com:443/?allowInsecure=true#legacy-insecure'
    );

    expect(node?.['skip-cert-verify']).toBe(true);
  });

  it('应解析端口跳变写法并保留 ports 字段', () => {
    const node = parseHysteria2Uri(
      'hysteria2://passwd@example.com:443,5000-6000/?sni=example.com#hop'
    );

    expect(node).toMatchObject({
      name: 'hop',
      server: 'example.com',
      port: 443,
      ports: '443,5000-6000',
      password: 'passwd',
    });
  });

  it('应解析首段为范围的端口跳变', () => {
    const node = parseHysteria2Uri('hysteria2://passwd@example.com:10000-10010/#range');

    expect(node?.port).toBe(10000);
    expect(node?.ports).toBe('10000-10010');
  });

  it('应支持 IPv6 地址与带宽参数', () => {
    const node = parseHysteria2Uri(
      'hysteria2://passwd@[2001:db8::1]:443/?up=30&down=200%20Mbps#v6'
    );

    expect(node?.server).toBe('2001:db8::1');
    expect(node?.up).toBe('30');
    expect(node?.down).toBe('200 Mbps');
  });

  it('非法链接应返回 null', () => {
    expect(parseHysteria2Uri('vless://uuid@1.2.3.4:443#wrong-scheme')).toBeNull();
    expect(parseHysteria2Uri('hysteria2://passwd@example.com:70000/#bad-port')).toBeNull();
    expect(parseHysteria2Uri('hysteria2://passwd@example.com:443,70000-70010/#bad-range')).toBeNull();
    expect(parseHysteria2Uri('hysteria2://passwd@:443/#no-host')).toBeNull();
    expect(parseHysteria2Uri('随便一段文本')).toBeNull();
  });
});

describe('parseHysteria2', () => {
  it('应解析 Base64 编码的多行订阅', () => {
    const urls = [
      'hysteria2://pass@example.com:443/?sni=example.com&insecure=1#HK',
      'hy2://pass2@example.com:8443/?obfs=salamander&obfs-password=secret#SG',
    ];
    const content = Buffer.from(urls.join('\n')).toString('base64');

    const result = parseHysteria2(content);

    expect(result.success).toBe(true);
    expect(result.nodes.map((node) => node.name)).toEqual(['HK', 'SG']);
    expect(result.nodes[0]['skip-cert-verify']).toBe(true);
    expect(result.nodes[1]['obfs-password']).toBe('secret');
  });

  it('应支持未编码的裸分享链接并跳过其它协议', () => {
    const content = [
      'hysteria2://pass@example.com:443/#A',
      'vless://uuid@example.com:443#B',
      'hysteria2://pass@example.com:8443/#C',
    ].join('\n');

    const result = parseHysteria2(content);

    expect(result.success).toBe(true);
    expect(result.nodes.map((node) => node.name)).toEqual(['A', 'C']);
  });

  it('未找到有效节点时应返回失败', () => {
    const result = parseHysteria2('invalid base64');

    expect(result.success).toBe(false);
    expect(result.error).toContain('未找到有效的Hysteria2节点');
  });
});
