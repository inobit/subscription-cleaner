import type { MiddlewareHandler } from 'hono';
import { safeEqual } from './auth-worker.ts';
import { sha256Hex } from './admin-auth.ts';
import type { WorkerEnv } from '../config-worker.ts';

/** 机器读端点认证：兼容现有静态 AUTH_TOKEN，也接受 D1 中登记的 API token */
export const readAuthMiddleware: MiddlewareHandler = async (c, next) => {
  const env = c.env as WorkerEnv;
  const header = c.req.header('authorization');
  const supplied = header?.startsWith('Bearer ') ? header.slice(7) : c.req.query('token');
  if (!supplied) return c.json({ error: '未提供认证 Token' }, 401);

  if (env.AUTH_TOKEN && (await safeEqual(supplied, env.AUTH_TOKEN))) return next();

  if (env.CONFIG_DB) {
    const hash = await sha256Hex(supplied);
    const row = await env.CONFIG_DB.prepare(
      'SELECT id, expires_at FROM api_tokens WHERE hash = ? AND revoked_at IS NULL'
    ).bind(hash).first<{ id: string; expires_at: string | null }>();
    if (row && (!row.expires_at || Date.parse(row.expires_at) > Date.now())) {
      await env.CONFIG_DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
        .bind(new Date().toISOString(), row.id).run();
      return next();
    }
  }
  return c.json({ error: '认证失败' }, 401);
};
