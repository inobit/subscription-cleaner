import { Hono, type Context } from 'hono';
import { readAuthMiddleware } from '../middleware/read-auth.ts';
import { D1ConfigStore } from '../storage/d1-config.ts';
import { loadRenderNodes } from '../services/node-sync.ts';
import { renderMihomo } from '../core/render/mihomo.ts';
import { renderLoon, validateLoonConfig } from '../core/render/loon.ts';
import { renderQuantumultX, validateQuantumultXConfig } from '../core/render/qx.ts';
import { validateProfileForTarget } from '../core/meta/profile-check.ts';
import type { Meta, ProfileMeta, RenderOptions, RenderReport, Target } from '../core/meta/types.ts';
import type { WorkerEnv } from '../config-worker.ts';
import { publicOrigin } from '../utils/origin.ts';
import { recordConfigRead } from '../services/read-log.ts';

interface Rendered {
  text: string;
  report: RenderReport;
}

interface Renderer {
  mime: string;
  render: (options: RenderOptions) => Rendered;
  /** 不依赖客户端的段结构校验 */
  validate?: (text: string) => string[];
}

/** target → 渲染器与内容类型；新增 target 只在这里加一行 */
const RENDERERS: Record<Target, Renderer> = {
  mihomo: { mime: 'text/yaml; charset=utf-8', render: renderMihomo },
  loon: { mime: 'text/plain; charset=utf-8', render: renderLoon, validate: validateLoonConfig },
  qx: { mime: 'text/plain; charset=utf-8', render: renderQuantumultX, validate: validateQuantumultXConfig },
};

/** last-good 按配置名存；旧版本按 target 存的记录仍可用于兜底 */
const releaseKey = (profile: ProfileMeta): string => `${profile.target}:${profile.name}`;

/** 整份配置出口（D1/D13）：一份配置 = 一个下载链接 /<配置名> */
export function createConfigRouter(): Hono {
  const router = new Hono();

  const serve = async (c: Context, meta: Meta, profile: ProfileMeta) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const renderer = RENDERERS[profile.target];
    const nodes = await loadRenderNodes(store);
    const token = c.req.query('token') ?? (() => {
      const auth = c.req.header('authorization');
      return auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    })();
    const rendered = renderer.render({ nodes, meta, profile, rulesBaseUrl: publicOrigin(c), token });
    const errors = [
      ...rendered.report.problems,
      ...validateProfileForTarget(meta, profile).problems,
      ...(renderer.validate?.(rendered.text) ?? []),
    ];

    c.header('Content-Type', renderer.mime);
    if (errors.length > 0) {
      const lastGood = (await store.getRelease(releaseKey(profile))) ?? (await store.getRelease(profile.target));
      if (lastGood) {
        c.header('X-Last-Good', 'true');
        await recordConfigRead(store, c, { target: profile.target, profile: profile.name, outcome: 'last-good' });
        return c.body(lastGood);
      }
      return c.json({ error: '渲染自检失败，且没有 last-good', problems: errors }, 500);
    }
    await store.saveRelease(releaseKey(profile), profile.name, rendered.text);
    await recordConfigRead(store, c, { target: profile.target, profile: profile.name });
    return c.body(rendered.text);
  };

  /** /<配置名> 与 /<配置名>.conf（QX 客户端习惯 .conf 后缀整份导入） */
  const handler = async (c: Context) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = await store.getMeta();
    if (!meta) return c.json({ error: '尚未初始化 config:meta' }, 503);

    const file = c.req.param('file') ?? '';
    const suffix = file.toLowerCase().endsWith('.conf') ? '.conf' : '';
    const name = decodeURIComponent(suffix ? file.slice(0, -suffix.length) : file);

    const profile = meta.profiles.find((p: ProfileMeta) => p.name === name);
    if (!profile) return c.json({ error: `没有名为 ${name} 的配置` }, 404);
    return serve(c, meta, profile);
  };

  router.get('/:file', readAuthMiddleware, handler);
  return router;
}
