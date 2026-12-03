import { Hono } from 'hono';
import * as yaml from 'js-yaml';
import { loadRenderNodes } from '../services/node-sync.ts';
import { fetchSubscription } from '../services/shared';
import { D1ConfigStore } from '../storage/d1-config.ts';
import type { WorkerEnv } from '../config-worker.ts';
import { readAuthMiddleware } from '../middleware/read-auth.ts';
import { recordConfigRead } from '../services/read-log.ts';
import { createChildLogger } from '../utils/logger-worker';

const logger = createChildLogger('routes');

export function createSubscriptionRouter(): Hono {
  const router = new Hono();

  // 应用认证中间件
  router.use('*', readAuthMiddleware);

  /**
   * GET /subscription
   * 获取清洗后的节点订阅
   */
  router.get('/', async (c) => {
    logger.info('收到订阅请求');

    // 节点已统一存 D1，旧的 /subscription 也走同一份快照
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const nodes = await loadRenderNodes(store);
    if (nodes.length === 0) {
      return c.json({ error: '没有可用的节点' }, 503);
    }

    // 返回 YAML 格式
    const output = yaml.dump({ proxies: nodes });
    await recordConfigRead(store, c, { target: 'subscription' });
    c.header('Content-Type', 'text/plain; charset=utf-8');
    return c.body(output);
  });

  /**
   * GET /subscription/raw
   * 获取原始订阅内容
   */
  router.get('/raw', async (c) => {
    logger.info('收到原始订阅请求');

    // 节点源已统一存 D1
    const sources = await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB).getSources();
    const firstEnabled = sources.find((s) => s.enabled);

    if (!firstEnabled) {
      return c.json({ error: '没有启用的订阅源' }, 503);
    }

    try {
      const content = await fetchSubscription(firstEnabled.url);
      c.header('Content-Type', 'text/plain; charset=utf-8');
      return c.body(content);
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      return c.json({ error: `获取原始订阅失败: ${message}` }, 500);
    }
  });

  return router;
}
