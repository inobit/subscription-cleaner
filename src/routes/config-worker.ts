import { Hono, type Context } from 'hono';
import { readAuthMiddleware } from '../middleware/read-auth.ts';
import { D1ConfigStore } from '../storage/d1-config.ts';
import { loadRenderNodes } from '../services/node-sync.ts';
import { renderMihomo } from '../core/render/mihomo.ts';
import { renderLoon, validateLoonConfig } from '../core/render/loon.ts';
import { renderQuantumultX, validateQuantumultXConfig } from '../core/render/qx.ts';
import { validateProfileForTarget } from '../core/meta/profile-check.ts';
import type { ProfileMeta, Target } from '../core/meta/types.ts';
import type { WorkerEnv } from '../config-worker.ts';
import { publicOrigin } from '../utils/origin.ts';
import { recordConfigRead } from '../services/read-log.ts';

/** 三端整份配置出口（D1/D13）：元数据与节点都来自 D1。 */
export function createConfigRouter(): Hono {
  const router = new Hono();


  const load = async (c: any, target: Target) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = (await store.getMeta());
    if (!meta) return { error: '尚未初始化 config:meta' as const };
    const profile = meta.profiles.find((p: ProfileMeta) => p.target === target);
    if (!profile) return { error: `没有 target=${target} 的配置` as const };
    const nodes = await loadRenderNodes(store);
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
        await recordConfigRead(store, c, { target: 'mihomo', profile: ctx.profile.name, outcome: 'last-good' });
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: report.problems }, 500);
    }
    await store.saveRelease('mihomo', ctx.profile.name, text);
    await recordConfigRead(store, c, { target: 'mihomo', profile: ctx.profile.name });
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
        await recordConfigRead(store, c, { target: 'loon', profile: ctx.profile.name, outcome: 'last-good' });
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: errors }, 500);
    }
    await store.saveRelease('loon', ctx.profile.name, text);
    await recordConfigRead(store, c, { target: 'loon', profile: ctx.profile.name });
    c.header('Content-Type', 'text/plain; charset=utf-8');
    return c.body(text);
  });

  // QX 从 URL 导入整份配置习惯 .conf 后缀，/qx 与 /qx.conf 同一处理函数
  const qx = async (c: Context) => {
    const ctx = await load(c, 'qx');
    if ('error' in ctx) return c.json({ error: ctx.error }, 503);
    const { text, report } = renderQuantumultX(ctx);
    report.problems.push(...(ctx.fullProblems ?? []));
    const errors = [...report.problems, ...validateQuantumultXConfig(text)];
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    if (errors.length > 0) {
      const lastGood = await store.getRelease('qx');
      if (lastGood) {
        c.header('X-Last-Good', 'true');
        c.header('Content-Type', 'text/plain; charset=utf-8');
        await recordConfigRead(store, c, { target: 'qx', profile: ctx.profile.name, outcome: 'last-good' });
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: errors }, 500);
    }
    await store.saveRelease('qx', ctx.profile.name, text);
    await recordConfigRead(store, c, { target: 'qx', profile: ctx.profile.name });
    c.header('Content-Type', 'text/plain; charset=utf-8');
    return c.body(text);
  };
  router.get('/qx', readAuthMiddleware, qx);
  router.get('/qx.conf', readAuthMiddleware, qx);

  return router;
}
