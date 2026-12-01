import { describe, expect, it } from 'vitest';
import { parseProxyUri } from '../../src/core/parser/uri.ts';
import { toShareLink } from '../../src/core/render/share-link.ts';

const links = [
  'hysteria2://uid@1.2.3.4:443/?insecure=1&sni=hy2&mport=20000-30000&up=20&down=50#mine-hy2',
  'vless://uuid-1234@example.com:443?type=ws&security=tls&sni=a.example&path=%2Fws&host=cdn.example&fp=chrome&alpn=h2,http%2F1.1#ws',
  'vless://uuid-5678@1.1.1.1:8443?security=reality&pbk=abc&sid=12&sni=r.example&flow=xtls-rprx-vision#reality',
  'trojan://pass%40word@t.example:443?sni=t.example&allowInsecure=1&type=ws&path=%2Ft#trojan-ws',
  'ss://YWVzLTI1Ni1nY206cEBzcw@s.example:8388#ss',
];

describe('分享链接 ↔ 节点对象往返', () => {
  for (const link of links) {
    it(`不丢字段: ${link.split('#')[1] ?? link}`, () => {
      const node = parseProxyUri(link);
      expect(node).not.toBeNull();
      const back = toShareLink(node);
      expect(back).not.toBeNull();
      const again = parseProxyUri(back!);
      expect(again).toEqual(node);
    });
  }

  it('hy2 保留 mport/up/down/insecure', () => {
    const node = parseProxyUri(links[0])!;
    expect(node.ports).toBe('20000-30000');
    expect(node.up).toBe('20');
    expect(node.down).toBe('50');
    expect(node['skip-cert-verify']).toBe(true);
    expect(node.password).toBe('uid');
  });

  it('vless ws 保留 path/host/fp/alpn', () => {
    const node = parseProxyUri(links[1])!;
    expect(node['ws-opts']).toEqual({ path: '/ws', headers: { Host: 'cdn.example' } });
    expect(node['client-fingerprint']).toBe('chrome');
    expect(node.alpn).toEqual(['h2', 'http/1.1']);
  });
});
