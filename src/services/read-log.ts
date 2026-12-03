import type { D1ConfigStore } from '../storage/d1-config.ts';

/** 读取请求里能拿到的最小上下文（Hono Context 的结构子集，便于测试） */
interface ReadContext {
  req: {
    header: (name: string) => string | undefined;
    query?: (name: string) => string | undefined;
  };
}

/**
 * 客户端 IP：Workers 上是 cf-connecting-ip，走反向代理时退到 x-forwarded-for 的第一段
 * 两者都没有就记空串，卡片显示「未知 IP」
 */
export function clientIp(c: ReadContext): string {
  const direct = c.req.header('cf-connecting-ip')?.trim();
  if (direct) return direct;
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || '';
}

/**
 * 记录一次配置拉取（mihomo / loon / qx / 订阅）
 * 记录失败不影响下发：写日志是旁路，不能因此让客户端拿不到配置
 */
export async function recordConfigRead(
  store: D1ConfigStore,
  c: ReadContext,
  entry: { target: string; profile?: string; outcome?: 'ok' | 'last-good' },
): Promise<void> {
  try {
    await store.recordConfigRead({
      at: new Date().toISOString(),
      target: entry.target,
      profile: entry.profile ?? '',
      ip: clientIp(c),
      outcome: entry.outcome ?? 'ok',
    });
  } catch {
    /* 旁路记录，忽略写入失败 */
  }
}
