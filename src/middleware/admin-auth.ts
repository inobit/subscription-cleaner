import type { MiddlewareHandler } from 'hono';
import type { WorkerEnv } from '../config-worker.ts';
import { publicOrigin } from '../utils/origin.ts';

const encoder = new TextEncoder();

/** 闲置超时：已认证请求会重签，连续 24h 不使用才失效 */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** 绝对上限：登录（issuedAt）起 7 天必须重新认证 */
export const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** 剩余不足 TTL 减这么多时才重签，避免每个响应都写 Cookie；闲置失效因此落在 23.5h~24h */
const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

/** 会话 Cookie 里的两个时间戳：expiresAt 随使用后移，issuedAt 固定为登录时间 */
export interface SessionState {
  expiresAt: number;
  issuedAt: number;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function signSession(secret: string, session: SessionState): Promise<string> {
  const payload = `${session.expiresAt}.${session.issuedAt}`;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${toBase64Url(sig)}`;
}

/** 校验会话签名、闲置超时与 7 天绝对上限；任何一项不满足都返回 null */
export async function readSession(secret: string, value: string | undefined): Promise<SessionState | null> {
  if (!value) return null;
  const [expires, issued, sig] = value.split('.');
  if (!sig) return null;
  const expiresAt = Number(expires);
  const issuedAt = Number(issued);
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || !Number.isFinite(issuedAt)) return null;
  if (expiresAt <= now) return null;
  if (issuedAt <= 0 || issuedAt > expiresAt) return null;
  if (now - issuedAt > SESSION_MAX_MS) return null;
  const expected = await signSession(secret, { expiresAt, issuedAt });
  const expectedSig = expected.slice(expected.lastIndexOf('.') + 1);
  if (sig.length !== expectedSig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  return diff === 0 ? { expiresAt, issuedAt } : null;
}

export function readCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) result[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return result;
}

/** 登录与续期共用的两个 Cookie：session（HttpOnly）+ csrf（前端读出来回传 header） */
export function authCookies(secure: boolean, session: string, csrf: string, maxAgeSec = SESSION_TTL_MS / 1000): string[] {
  return [
    `session=${session}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`,
    `csrf=${csrf}; Path=/; Max-Age=${maxAgeSec}; SameSite=Strict${secure ? '; Secure' : ''}`,
  ];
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
  const session = await readSession(env.SESSION_SECRET, cookies.session);
  if (session === null) {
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

  // 滑动续期：剩余不足 23.5h 才重签，issuedAt 保持不变，所以 7 天绝对上限不受续期影响；
  // 新过期时间也夹在 issuedAt + 7d 以内，Cookie 自己的 Max-Age 就等于真实失效点
  const now = Date.now();
  if (session.expiresAt - now < SESSION_TTL_MS - REFRESH_INTERVAL_MS) {
    const expiresAt = Math.min(now + SESSION_TTL_MS, session.issuedAt + SESSION_MAX_MS);
    const signed = await signSession(env.SESSION_SECRET, { expiresAt, issuedAt: session.issuedAt });
    const secure = publicOrigin(c).startsWith('https://');
    const maxAgeSec = Math.max(0, Math.round((expiresAt - now) / 1000));
    for (const header of authCookies(secure, signed, cookies.csrf || csrfToken(), maxAgeSec)) {
      c.header('Set-Cookie', header, { append: true });
    }
  }
  return undefined;
};
