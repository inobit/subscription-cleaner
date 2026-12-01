import type { MiddlewareHandler } from 'hono';
import type { WorkerEnv } from '../config-worker.ts';

const encoder = new TextEncoder();

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function signSession(secret: string, expiresAt: number): Promise<string> {
  const payload = String(expiresAt);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifySession(secret: string, value: string | undefined): Promise<boolean> {
  if (!value) return false;
  const [payload, sig] = value.split('.');
  const expiresAt = Number(payload);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expected = await signSession(secret, expiresAt);
  const [_, expectedSig] = expected.split('.');
  if (sig.length !== expectedSig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  return diff === 0;
}

export function readCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) result[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return result;
}

export function csrfToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const INTERNAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * 允许的同源主机：公网部署时只认 Host；反向代理下 Host 是内部地址时，
 * 才采信代理追加的 X-Forwarded-Host（取最后一个值）或显式配置的 PUBLIC_BASE_URL。
 */
export function allowedHosts(c: { req: { header: (name: string) => string | undefined; url: string }, env: unknown }): string[] {
  const env = c.env as WorkerEnv;
  const hosts = new Set<string>();
  const host = c.req.header('host')?.split(',')[0].trim().toLowerCase();
  const internal = !host || INTERNAL_HOST.test(host);

  if (host && !internal) hosts.add(host);
  if (env.PUBLIC_BASE_URL) {
    try { hosts.add(new URL(env.PUBLIC_BASE_URL).host.toLowerCase()); } catch { /* 配置错误时不扩展白名单 */ }
  }
  if (internal) {
    // 代理会把公开域名追加到 X-Forwarded-Host；客户端提供的值不能覆盖它
    const forwarded = c.req.header('x-forwarded-host')?.split(',').at(-1)?.trim().toLowerCase();
    if (forwarded) hosts.add(forwarded);
    if (!hosts.size) {
      try { hosts.add(new URL(c.req.url).host.toLowerCase()); } catch { /* 无可用主机 */ }
    }
  }
  return [...hosts];
}

/** D1 中未过期的 API token 可用于全部管理 API（含写操作） */
async function validApiToken(env: WorkerEnv, supplied: string | undefined): Promise<boolean> {
  if (!supplied || !env.CONFIG_DB) return false;
  const row = await env.CONFIG_DB.prepare(
    'SELECT id, expires_at FROM api_tokens WHERE hash = ? AND revoked_at IS NULL'
  ).bind(await sha256Hex(supplied)).first<{ id: string; expires_at: string | null }>();
  if (!row || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) return false;
  await env.CONFIG_DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), row.id).run();
  return true;
}

/**
 * 管理 API 认证：Cookie 会话（写请求需 CSRF/Origin）或 D1 API token（Bearer / ?token=）。
 * token 请求不经浏览器 Cookie 流程，跳过 CSRF/Origin 检查。
 */
export const adminAuthMiddleware: MiddlewareHandler = async (c, next) => {
  const env = c.env as WorkerEnv;
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
    return c.json({ error: '管理凭据未配置' }, 500);
  }
  const authHeader = c.req.header('authorization');
  const supplied = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : c.req.query('token');
  if (supplied && await validApiToken(env, supplied)) {
    await next();
    return undefined;
  }
  const cookies = readCookies(c.req.header('cookie'));
  if (!(await verifySession(env.SESSION_SECRET, cookies.session))) {
    return c.json({ error: '未登录或会话已过期' }, 401);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const suppliedCsrf = c.req.header('x-csrf-token');
    if (!suppliedCsrf || suppliedCsrf !== cookies.csrf) return c.json({ error: 'CSRF 校验失败' }, 403);
    const origin = c.req.header('origin');
    if (origin) {
      let originHost: string;
      try { originHost = new URL(origin).host.toLowerCase(); } catch { return c.json({ error: 'Origin 校验失败' }, 403); }
      if (!allowedHosts(c).includes(originHost)) {
        return c.json({ error: 'Origin 校验失败' }, 403);
      }
    }
  }
  await next();
  return undefined;
};
