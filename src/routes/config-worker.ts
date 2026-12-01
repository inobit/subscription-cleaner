import { Hono } from 'hono';
import { readAuthMiddleware } from '../middleware/read-auth.ts';
import { D1ConfigStore } from '../storage/d1-config.ts';
import { aggregateSubscriptions } from '../services/subscription-worker';
import { renderMihomo } from '../core/render/mihomo.ts';
import { renderLoon, validateLoonConfig } from '../core/render/loon.ts';
import { validateProfileForTarget } from '../core/meta/profile-check.ts';
import type { Meta, ProfileMeta, Target } from '../core/meta/types.ts';
import type { WorkerEnv } from '../config-worker.ts';
import { publicOrigin } from '../utils/origin.ts';

/** 双端整份配置出口（D1/D13）。元数据来自 config:meta，节点来自现有聚合层。 */
export function createConfigRouter(): Hono {
  const router = new Hono();


  const load = async (c: any, target: Target) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = (await store.getMeta()) ?? (await env.SUBSCRIPTION_KV.get<Meta>('config:meta', 'json'));
    if (!meta) return { error: '尚未初始化 config:meta' as const };
    const profile = meta.profiles.find((p: ProfileMeta) => p.target === target);
    if (!profile) return { error: `没有 target=${target} 的配置` as const };
    const cache = c.get('storage');
    const sources = await store.getSources();
    const manual = await store.getProxies();
    const nodes = await aggregateSubscriptions(sources, manual, cache);
    const fullCheck = validateProfileForTarget(meta, profile as ProfileMeta);
    return {
      meta,
      profile: profile as ProfileMeta,
      nodes,
      rulesBaseUrl: publicOrigin(c),
      token: c.req.query('token') ?? (() => {
        const auth = c.req.header('authorization');
        return auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
      })(),
      fullProblems: fullCheck.problems,
    };
  };

  router.get('/mihomo', readAuthMiddleware, async (c) => {
    const ctx = await load(c, 'mihomo');
    if ('error' in ctx) return c.json({ error: ctx.error }, 503);
    const { text, report } = renderMihomo(ctx);
    report.problems.push(...(ctx.fullProblems ?? []));
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    if (report.problems.length > 0) {
      const lastGood = await store.getRelease('mihomo');
      if (lastGood) {
        c.header('X-Last-Good', 'true');
        c.header('Content-Type', 'text/yaml; charset=utf-8');
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: report.problems }, 500);
    }
    await store.saveRelease('mihomo', ctx.profile.name, text);
    c.header('Content-Type', 'text/yaml; charset=utf-8');
    return c.body(text);
  });

  router.get('/loon', readAuthMiddleware, async (c) => {
    const ctx = await load(c, 'loon');
    if ('error' in ctx) return c.json({ error: ctx.error }, 503);
    const { text, report } = renderLoon(ctx);
    report.problems.push(...(ctx.fullProblems ?? []));
    const errors = [...report.problems, ...validateLoonConfig(text)];
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    if (errors.length > 0) {
      const lastGood = await store.getRelease('loon');
      if (lastGood) {
        c.header('X-Last-Good', 'true');
        c.header('Content-Type', 'text/plain; charset=utf-8');
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: errors }, 500);
    }
    await store.saveRelease('loon', ctx.profile.name, text);
    c.header('Content-Type', 'text/plain; charset=utf-8');
    return c.body(text);
  });

  return router;
}
