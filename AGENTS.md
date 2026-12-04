# AGENTS.md

Hono + TypeScript + Vue 的 **mihomo / Loon 配置管理与订阅生成服务**，部署于 **Cloudflare Workers**（非 Node.js）。一套元数据（策略组 / 规则集 / 标准规则 / 配置）渲染两份自包含配置；D1 是唯一事实来源，KV 只做缓存。

## 常用命令

```bash
pnpm dev                 # 本地开发（wrangler 模拟，端口 8787）
pnpm build:ui            # 构建管理界面到 dist/client
pnpm run deploy          # build:ui + db:migrate + wrangler deploy（pnpm v10 下必须带 run）
pnpm db:migrate          # 远端 D1 迁移；本地用 pnpm db:migrate:local
pnpm test / pnpm type-check / pnpm lint
pnpm gen                 # 生成随机密钥（SESSION_SECRET 等）
npx wrangler tail subscription-cleaner   # 实时日志
```

## 架构要点

- **单包**：Worker 与前端同仓库，`vite build`（root `web`，outDir `../dist/client`）产出静态资产；`GET /admin` 返回 SPA 入口，其余静态资源由 `assets` 绑定提供
- **入口**：`src/worker.ts` 挂载 `GET /health`、`/mihomo`、`/loon`、`/subscription(*)`、`/rules/*`、`/api/*`；未知路径返回 JSON 404（不做 SPA 全局回退）
- **D1 主存储**（`src/storage/d1-config.ts`）：`groups` / `rulesets` / `rules` / `profiles` / `sources` / `nodes` / `api_tokens` / `audit` / `settings`；迁移在 `migrations/`，**新增迁移必须同时跑本地与远端**
- **KV 只做缓存**：`rules:*` 规则集转换结果、`prov:*` 取源记录；缓存可丢，D1 才是事实来源
- **节点**（`nodes` 表）：手动节点（`source_tag=''`）与节点源节点同构，配置渲染只读这张表。节点源同步见 `src/services/node-sync.ts`：内容自动识别（Clash YAML / 分享链接 / base64），按指纹对账，上游同名字段覆盖、手工字段保留、源里消失的自动删除
- **解析**：`core/parser/auto.ts`（订阅内容识别）、`uri.ts`（分享链接分发到 vless / hysteria2 / trojan / ss）、`base64.ts`（**唯一**允许的 base64 实现）
- **渲染**：`core/render/mihomo.ts`、`loon.ts`；规则映射在 `rule-types.ts` 与 `rules.ts`；分享链接发射在 `share-link.ts`（与解析器互为逆运算）
- **规则集惰性服务**：`/rules/<slug>.(yaml|list|mrs|lsr)`；缓存键 `rules:<版本>:<slug>:<变体>:<源指纹>`，变体为 `yaml|list|list:nr|mrs|lsr`（`core/meta/cache-keys.ts`），TTL 取规则集 `cacheTtlHours`（1/6/24h，默认 24h），`?refresh=1` 跳过读取；`POST /api/rulesets/:slug/cache/purge` 清除该规则集全部 `rules:*`（含历史版本与 last-good）
- **缓存状态**：`GET /api/rulesets/provenance` 同时返回 `cache[slug] = { expected, cached }`（按当前指纹与可用源推导），列表徽章直接显示实际已缓存的格式（如「缓存 yaml」「未缓存」）
- **测试**：`tests/` 与源码同构，Vitest；数据一律 mock，勿用真实 token

## 数据模型约束

- `ProfileMeta` 描述配置自身：`rules`、`groups`、`localGroups`、`base`、`extra`；规则集统一在全局库维护
- 规则是主体：配置的规则决定自动拉入哪些规则集与策略组，节点永远全量内嵌
- 标准规则的 `noResolve` 是自身默认值：引用进配置时作为规则行初值，之后两边各管各的
- Loon 的 `[Remote Rule]` tag 取 `slug`，no-resolve 变体取 `slug-nr`；同一 tag 出现多次视为冲突，保存时就拦截
- 编辑保存只做轻校验，完整校验在预览与导出（`/mihomo`、`/loon`）时执行，失败用 last-good 兜底

## 认证

- 管理界面：`ADMIN_PASSWORD` 登录 → 签名 Cookie（`SESSION_SECRET` 做 HMAC）+ CSRF + Origin 校验；会话闲置 24h 失效、登录起 7 天绝对上限（剩余不足 23.5h 时重签 session 并顺延 csrf，`issuedAt` 不随续期变化）
- 读接口（`/mihomo`、`/loon`、`/subscription`、`/rules/*`）：D1 里的 API token（`Authorization: Bearer` 或 `?token=`），服务端只存 hash
- 读接口只认 D1 里的 API token，认证为常量时间比较

## Workers 环境坑（务必遵守）

1. **没有全局 `Buffer`**：base64 一律用 `core/parser/base64.ts` 的 `decodeBase64()`
2. **`URL.username` 是 URL 编码值**：解码前先 `decodeURIComponent`
3. **D1 迁移不会自动执行**：Workers Builds 只跑 build + deploy，新增迁移要手动 `pnpm db:migrate`
4. **测速是连通性探测**：Worker 直连节点 `server:port`，不代表真实转发速度；hysteria2 走 UDP，显示 `-`
5. **日志**：Dashboard → Worker → Observability 或 `wrangler tail`；wrangler 没有构建日志命令，构建日志只在 Dashboard 的 Deployments 里
