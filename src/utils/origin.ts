/** 对外公网基址：PUBLIC_BASE_URL > 代理转发头 > Host > Worker 内部 URL */
export function publicOrigin(c: {
  env: unknown;
  req: { header: (name: string) => string | undefined; url: string };
}): string {
  const env = c.env as { PUBLIC_BASE_URL?: string };
  if (env?.PUBLIC_BASE_URL) {
    try { return new URL(env.PUBLIC_BASE_URL).origin; } catch { /* 配置错误时继续降级 */ }
  }

  // 代理会把真实域名追加到 x-forwarded-host，取最后一个值
  const forwardedHost = c.req.header('x-forwarded-host')?.split(',').at(-1)?.trim();
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',').at(-1)?.trim();
  if (forwardedHost) {
    const proto = forwardedProto && /^https?$/i.test(forwardedProto)
      ? forwardedProto.toLowerCase()
      : 'https';
    return `${proto}://${forwardedHost}`;
  }

  const host = c.req.header('host')?.split(',')[0].trim();
  if (host) {
    const proto = forwardedProto && /^https?$/i.test(forwardedProto)
      ? forwardedProto.toLowerCase()
      : (() => { try { return new URL(c.req.url).protocol.replace(':', ''); } catch { return 'https'; } })();
    return `${proto}://${host}`;
  }

  try { return new URL(c.req.url).origin; } catch { return ''; }
}
