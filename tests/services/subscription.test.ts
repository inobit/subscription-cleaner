import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ProxyNode, SubscriptionSource } from '../../src/core/types';
import {
  fetchSubscription,
  getParser,
  aggregateSubscriptions,
  type CacheAdapter,
  type Logger,
} from '../../src/services/shared';

// Mock 缓存适配器
const createMockCache = (): CacheAdapter => ({
  get: async () => null,
  set: async () => {},
});

// Mock 日志适配器
const createMockLogger = (): Logger => ({
  info: () => {},
  error: () => {},
  debug: () => {},
  warn: () => {},
});

describe('Shared Services', () => {
  describe('fetchSubscription', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('应携带默认请求头（UA/Accept），避免被订阅服务端拒绝', async () => {
      const fetchMock = vi.fn(async () => new Response('ok'));
      vi.stubGlobal('fetch', fetchMock);

      await fetchSubscription('https://example.com/sub');

      expect(fetchMock).toHaveBeenCalledOnce();
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      const headers = new Headers(init?.headers);
      expect(headers.get('User-Agent')).toContain('Mozilla');
      expect(headers.get('Accept')).toBe('*/*');
    });

    it('非 2xx 应抛出 HTTP 错误', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })));
      await expect(fetchSubscription('https://example.com/sub')).rejects.toThrow('HTTP 500');
    });
  });

  describe('getParser', () => {
    it('应返回 clash 解析器', () => {
      const parser = getParser('clash');
      expect(typeof parser).toBe('function');
    });

    it('应返回 trojan 解析器', () => {
      const parser = getParser('trojan');
      expect(typeof parser).toBe('function');
    });

    it('应返回 ss 解析器', () => {
      const parser = getParser('ss');
      expect(typeof parser).toBe('function');
    });

    it('应返回 hysteria2 解析器', () => {
      expect(typeof getParser('hysteria2')).toBe('function');
      expect(typeof getParser('hy2')).toBe('function');
      const result = getParser('hysteria2')?.('hysteria2://pass@example.com:443/#n');
      expect(result?.success).toBe(true);
      expect(result?.nodes[0].type).toBe('hysteria2');
    });

    it('不支持的协议应返回 undefined', () => {
      const parser = getParser('unsupported');
      expect(parser).toBeUndefined();
    });
  });

  describe('aggregateSubscriptions', () => {
    it('应返回手动节点（当订阅源为空时）', async () => {
      const manualNodes: ProxyNode[] = [
        { name: 'manual1', type: 'ss', server: '1.1.1.1', port: 443 },
      ];
      const sources: SubscriptionSource[] = [];
      const cache = createMockCache();
      const logger = createMockLogger();

      const result = await aggregateSubscriptions(sources, manualNodes, cache, logger);

      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('manual1');
    });

    it('应把手动代理里的分享链接解析为节点对象', async () => {
      const manualEntries = [
        { name: 'manual-object', type: 'ss', server: '1.1.1.1', port: 443 },
        'vless://uuid@192.0.2.1:443?encryption=none&security=tls&sni=example.com&type=ws&path=%2Fray#My-WS-Node',
      ];
      const cache = createMockCache();
      const logger = createMockLogger();

      const result = await aggregateSubscriptions([], manualEntries, cache, logger);

      expect(result).toHaveLength(2);
      // 手动代理依旧排在前面
      expect(result[0].name).toBe('manual-object');
      expect(result[1]).toMatchObject({
        name: 'My-WS-Node',
        type: 'vless',
        server: '192.0.2.1',
        port: 443,
        tls: true,
        network: 'ws',
        'ws-opts': { path: '/ray' },
      });
    });

    it('应把手动代理中的 hysteria2 分享链接解析为节点对象', async () => {
      const cache = createMockCache();
      const logger = createMockLogger();

      const result = await aggregateSubscriptions(
        [],
        ['hysteria2://pass@example.com:443/?sni=example.com&insecure=1#HY2-Node'],
        cache,
        logger
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        name: 'HY2-Node',
        type: 'hysteria2',
        server: 'example.com',
        port: 443,
        password: 'pass',
        sni: 'example.com',
        'skip-cert-verify': true,
      });
    });

    it('无法解析的手动代理条目应被跳过而不报错', async () => {
      const cache = createMockCache();
      const logger = createMockLogger();

      const result = await aggregateSubscriptions([], ['vmess://eyJhZGQiOiIxLjIuMy40In0=#t'], cache, logger);

      expect(result).toHaveLength(0);
    });

    it('空订阅源和空手动节点应返回空数组', async () => {
      const sources: SubscriptionSource[] = [];
      const cache = createMockCache();
      const logger = createMockLogger();

      const result = await aggregateSubscriptions(sources, [], cache, logger);

      expect(result).toHaveLength(0);
    });
  });
});
