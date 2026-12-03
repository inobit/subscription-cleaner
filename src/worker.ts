import { Hono } from 'hono';
import { createSubscriptionRouter } from './routes/subscription-worker';
import { createConfigRouter } from './routes/config-worker.ts';
import { createAdminRouter } from './routes/admin-worker.ts';
import { createRulesRouter } from './routes/rules-worker.ts';
import type { WorkerEnv } from './config-worker';
import pkg from '../package.json';

const app = new Hono();

// 接口一律不缓存：provenance / meta 这类数据需要每次拿到最新
app.use('*', async (c, next) => {
  await next();
  if (c.req.path.startsWith('/api/')) {
    c.header('Cache-Control', 'no-store');
  }
});

// /admin 与 /admin/* 都返回 SPA 入口（前端用 History 路由，深链如 /admin/nodes 直开也能进）；静态资源由 assets 绑定直接提供
const serveAdmin = async (c: any) => {
  const assets = (c.env as WorkerEnv).ASSETS as { fetch: (input: string) => Promise<Response> };
  const res = await assets.fetch(new URL('/index.html', c.req.url).toString());
  // 入口页不缓存，避免升级后仍加载旧构建
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, headers });
};
app.get('/admin', serveAdmin);
app.get('/admin/*', serveAdmin);

// 健康检查
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    // 版本号以 package.json 为唯一来源，避免 /health 与发布版本漂移
    version: pkg.version,
  });
});

// 订阅路由
app.route('/subscription', createSubscriptionRouter());

// 双端整份配置出口
app.route('/', createConfigRouter());

// 管理 API（Cookie 会话 / API token）与规则集惰性服务
app.route('/api', createAdminRouter());
app.route('/', createRulesRouter());

// 未知路径不回退首页，统一返回 JSON 404
app.notFound((c) => c.json({ error: 'Not Found', path: new URL(c.req.url).pathname }, 404));

export default app;
