# mihomo / Loon / Quantumult X 配置管理与订阅生成服务

基于 Hono + TypeScript + Vue 的 Cloudflare Worker：用一套元数据（策略组、规则集、标准规则、配置）同时渲染出 **mihomo**、**Loon** 与 **qx（Quantumult X）** 三份自包含配置，节点内嵌、规则集按需惰性转换。

## 架构

- **单包**：Worker 与前端同一个仓库，`vite build` 产出 `dist/client` 由 Workers 静态资产托管，`/admin` 是管理界面入口。
- **D1 主存储**：分组、规则集、标准规则、配置、节点源、节点、API token、审计全部在 D1（需要事务与唯一约束）。
- **KV 只做缓存**：规则集转换结果与取源记录（provenance）。缓存可丢，D1 是唯一事实来源。
- **元数据驱动**：配置（profile）只描述"引用了哪些规则/组"，规则依赖会自动把用到的规则集与策略组拉进来。

```
节点源 ──同步──┐
               ├─→ nodes 表 ──┐
手动节点 ──────┘              ├─→ 渲染器 ─→ /mihomo、/loon、/qx、预览
元数据（D1）──────────────────┘
规则集源 ──惰性转换──→ /rules/<slug>.<ext>（KV 缓存 + 取源记录）
```

## 功能

- 节点统一管理：手动节点与节点源节点同构，支持编辑、启停、删除、连通性测速（结果落库）
- 节点源自动识别内容格式（Clash YAML / 逐行分享链接 / base64），无需指定协议
- 分享链接与表单互为逆运算：`vless` / `hysteria2` / `trojan` / `ss`，表单未覆盖的字段原样保留
- 规则集惰性服务：`/rules/<slug>.(yaml|list|qx|mrs|lsr)`，按目标能力自动转换（行级互转、mrs 二进制直供），缓存键含源指纹，改源即失效
- 三端渲染：同一份配置按 target 输出 mihomo YAML、Loon conf 与 Quantumult X conf，规则类型与策略名自动映射（`MATCH` / `FINAL` / `final` 固定末尾）
- no-resolve：配置规则行与标准规则均可开关；Loon / QX 侧通过 `?nr=1` 下发内容变体实现
- Quantumult X：节点内嵌 `[server_local]`、策略组展开到 `[policy]`、规则集走 `[filter_remote]`；QX 不支持的节点（如 tuic）以注释行原样保留并提示，不影响整份配置加载；Hysteria 2 需 Quantumult X 1.9.0（build 965+）
- 管理界面：Vue 单页，移动端优先，全中文；主题浅色/深色

## 快速开始

```bash
pnpm install
pnpm dev                # 本地 wrangler 模拟 Worker
pnpm build:ui           # 构建管理界面到 dist/client
```

### 初始化 Cloudflare 资源

1. **KV**（缓存用）：创建命名空间，把 id 写进 `wrangler.toml` 的 `[[kv_namespaces]]`（binding `SUBSCRIPTION_KV`）
2. **D1**：`npx wrangler d1 create subscription-config`，把返回的 `database_id` 写进 `[[d1_databases]]`（binding `CONFIG_DB`）
3. **执行迁移**：`pnpm db:migrate`（远端）/ `pnpm db:migrate:local`（本地）
4. **设置管理凭据**：

```bash
npx wrangler secret put ADMIN_PASSWORD   # 管理界面登录密码
npx wrangler secret put SESSION_SECRET   # 会话签名密钥，可用 pnpm gen 生成
```

5. **创建 API token**：登录 `/admin`，在「设置」里创建。token 只显示一次，服务端存 hash

登录态是签名 Cookie：`session=<过期时间>.<HMAC-SHA256 签名>`，签名密钥为 `SESSION_SECRET`，不落库、不进前端。轮换它等于强制全体重新登录。

## 使用

管理界面 `/admin` 的菜单顺序：首页、策略组、规则集、标准规则、节点、配置、设置。

### 节点与节点源

- **节点**页把「手动节点」与各节点源分组展示，组头可同步、测速、改源设置。
- 节点源只填 tag 与订阅 URL，内容自动识别；同步按指纹对账：上游同名字段覆盖、手工补充的字段保留、源里消失的节点自动删除。
- 测速是 Worker 直连 `server:port` 的连通性探测（不经过代理隧道，不代表真实转发速度），UDP 协议（hysteria2）显示 `-`。

### 规则集

- 规则集由全局库统一管理（配置不再有私有规则集）。
- 每个规则集按 target 打 tag（`mihomo` / `loon` / `qx`），保存时校验目标可用性；含文本源即可供 QX，`mrs` 只供 mihomo、`lsr` 只供 Loon。
- 实际转换只发生在请求 `/rules/<slug>.<ext>` 时，结果写 KV 缓存并在卡片上记录取源信息（时间、源 URL、源格式、转换方式、保留/丢弃计数）。
- 缓存按「规则集 × 下发格式 × 源指纹」分别存放（`yaml`、`list`、Loon 的 `list:nr`、`qx`、`qx:nr`、`mrs`、`lsr`），列表徽章显示实际已缓存了哪些格式；缓存时长按规则集配置（1 / 6 / 24 小时，默认 24 小时），上游内容变化不会自动失效，可用抽屉里的「清除缓存」或 `?refresh=1` 强制刷新。

### 配置

- 规则是主体：配置只写规则行，规则决定自动拉入哪些规则集与策略组，节点全量内嵌。
- 一份下载链接 = 一份配置（`/<配置名>`）；名称必须是 slug 形态（小写字母、数字、`-`、`_`、`.`）且全局唯一，因为它就是链接路径段；一个 target 可以有多份配置。`MATCH`（mihomo）/ `FINAL`（Loon）/ `final`（Quantumult X）固定末尾，不可拖动删除。
- Quantumult X 的平台差异：本地规则（`[filter_local]`）永远优先于远程规则集（`[filter_remote]`），书写顺序与匹配顺序可能不一致，交错时会提示。
- 编辑保存只做轻校验，完整校验在预览与导出时执行，失败时用 last-good 兜底。

## API

所有读取接口认证用 `Authorization: Bearer <token>` 或 `?token=<token>`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查 |
| GET | `/<配置名>?token=…`、`/<配置名>.conf?token=…` | 该配置的全文（target 由配置决定；`.conf` 便于 QX 从 URL 导入） |
| GET | `/subscription?token=…` | 节点 YAML（仅 proxies） |
| GET | `/subscription/raw?token=…` | 第一个启用节点源的原始内容 |
| GET | `/rules/<slug>.(yaml\|list\|qx\|mrs\|lsr)?token=…` | 规则集转换结果，`?nr=1` 为 no-resolve 变体，`?refresh=1` 跳过缓存读取 |
| GET | `/api/meta` 等 | 管理 API，Cookie 会话 + CSRF 或 API token |

管理 API 覆盖：`/api/meta`、`/api/impact`、`/api/sources`、`/api/nodes`、`/api/nodes/sync`、`/api/nodes/:id/test`、`/api/tokens`、`/api/rulesets/provenance`、`/api/preview`、`/api/latency`。

## 部署

Workers Builds（Git 集成）：

- **Build command**：`git fetch --tags origin || true && pnpm build`（CF clone 不带 tag 引用，先补拉才能注入版本号；拉取失败回退短 hash）
- **Deploy command**：`npm run deploy:cf`（经 `--define` 把构建版本注入 Worker，`/health` 与设置页版本同源；裸 `npx wrangler deploy` 会回退 package.json 版本）
- **迁移已含在 `deploy:cf` 里**（先 `db:migrate` 再部署）；迁移本身不会自动执行，新增 migration 后靠这一路带上，手工部署用 `pnpm run deploy` 同样包含。

手动部署：

```bash
pnpm deploy   # = build:ui + db:migrate + wrangler deploy
```

注意：pnpm v10 下直接 `pnpm deploy` 是内置命令，必须写成 `pnpm run deploy`。

## 项目结构

```
├── src/
│   ├── worker.ts              # 入口与路由挂载
│   ├── config-worker.ts       # 环境与绑定类型
│   ├── core/
│   │   ├── parser/            # 订阅与分享链接解析（auto 自动识别、vless、hysteria2、trojan、ss、clash）
│   │   ├── render/            # mihomo / loon / qx 发射器、规则转换、分享链接发射
│   │   └── meta/              # 元数据类型、target 能力、校验、影响面
│   ├── routes/                # admin-worker、config-worker、rules-worker、subscription-worker
│   ├── services/              # 聚合、节点同步、日志
│   ├── storage/               # D1 存储实现
│   ├── middleware/            # 管理会话、读接口认证、请求日志
│   └── utils/
├── web/src/                   # Vue 管理界面（组件、样式、API 封装）
├── migrations/                # D1 迁移
├── tests/                     # Vitest
└── wrangler.toml
```

## 常用命令

```bash
pnpm dev                  # 本地开发
pnpm build:ui             # 构建管理界面
pnpm test                 # 单元测试
pnpm type-check           # tsc + vue-tsc
pnpm lint                 # ESLint
pnpm db:migrate           # 远端 D1 迁移
pnpm db:migrate:local     # 本地 D1 迁移
pnpm gen                  # 生成随机密钥
pnpm deploy               # 构建 + 迁移 + 部署
npx wrangler tail subscription-cleaner   # 实时日志
```

## 许可

ISC
