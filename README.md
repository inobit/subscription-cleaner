# 订阅节点清洗服务 (Cloudflare Workers 版本)

基于 Hono + TypeScript 的订阅节点清洗服务，部署在 Cloudflare Workers 上，支持静态 Token 认证和多格式订阅解析。

## 功能特性

- 🔐 静态 Token 认证（支持 Header 和 Query 参数）
- 📡 多格式订阅解析（Clash YAML / Trojan / Shadowsocks / Vless Reality / Hysteria2）
- 🧹 节点清洗（去重、过滤无效节点）
- 🏷️ 自动标签前缀
- 📝 手动代理配置（通过 KV 存储配置）
- 🚀 Cloudflare Workers 部署，全球边缘节点加速
- 📊 内置 observability 日志
- 🧪 完整单元测试覆盖

## 快速开始

### 开发环境

```bash
# 安装依赖
pnpm install

# 本地开发（Wrangler 模拟 Workers 环境）
pnpm dev
```

### 配置

Worker 用 D1 存配置、KV 存缓存，需要在 Cloudflare Dashboard 中准备：

1. **创建 KV 命名空间**（缓存用）：在 Cloudflare Dashboard → Workers → KV 中创建
2. **绑定 KV**：在 `wrangler.toml` 中配置 KV 绑定：
   ```toml
   [[kv_namespaces]]
   binding = "SUBSCRIPTION_KV"
   id = "your-kv-namespace-id"
   ```
3. **创建 D1 数据库**：`npx wrangler d1 create subscription-config`，把返回的 `database_id` 写入 `wrangler.toml`，再执行 `pnpm db:migrate` 应用迁移
4. **设置管理凭据**：
   ```bash
   npx wrangler secret put ADMIN_PASSWORD     # 管理界面登录密码
   npx wrangler secret put SESSION_SECRET     # 会话签名密钥，可用 pnpm gen 生成
   ```
5. **创建 API token**：登录管理界面后在「设置」里创建，用于订阅与配置下载（`/mihomo?token=…` 等），服务端只存 hash

### 关于 SESSION_SECRET

管理界面登录成功后下发的是签名 Cookie：`session=<过期时间>.<HMAC-SHA256 签名>`。`SESSION_SECRET` 就是这个 HMAC 的密钥，不落库、不进前端。更换它会让所有已登录会话立即失效（相当于强制全体重新登录），适合怀疑泄露时轮换。

## 部署

### Workers Builds（Git 集成）配置

Cloudflare 会直接调用 wrangler，不会走 `pnpm deploy`：

- **Build command**：`npm run build`（产出 `dist/client`）
- **Deploy command**：`npx wrangler deploy`（生产分支）/ 默认的 `npx wrangler versions upload`（预览分支）
- **数据库迁移不会自动执行**，新增 migration 后需本地跑 `pnpm db:migrate`，或把 Deploy command 改成 `npx wrangler d1 migrations apply CONFIG_DB --remote && npx wrangler deploy`

### Cloudflare Workers Git 集成（推荐）

1. 在 Cloudflare Dashboard → Workers → Pages 中连接 GitHub 仓库
2. 选择 `worker` 分支
3. 配置构建和部署：
   - **构建命令**：`pnpm install`
   - **部署命令**：`npx wrangler deploy`
4. 设置环境变量和 KV 绑定

### 手动部署

```bash
# 登录 Cloudflare
wrangler login

# 部署（注意：pnpm v10 下必须用 run，直接 `pnpm deploy` 是内置 workspace 命令）
pnpm run deploy
```

## API 文档

### 健康检查

```bash
GET /health
```

响应：

```json
{
  "status": "ok",
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

### 获取清洗后的订阅

```bash
GET /subscription
Authorization: Bearer <token>
```

或

```bash
GET /subscription?token=<token>
```

响应：YAML 格式的代理配置（包含手动代理 + 清洗后的订阅节点，手动代理在前）

### 获取原始订阅

```bash
GET /subscription/raw?token=<token>
```

## 项目结构

```
├── src/
│   ├── worker.ts              # Worker 入口
│   ├── config-worker.ts       # Worker 配置
│   ├── core/                  # 核心逻辑（parser, aggregator, cleaner）
│   ├── routes/                # 路由（subscription-worker）
│   ├── services/              # 服务层（subscription-worker, shared）
│   ├── storage/               # KV 存储适配器
│   ├── utils/                 # 工具（logger-worker）
│   └── middleware/            # 中间件（auth-worker, request-log）
├── tests/                     # 单元测试
└── wrangler.toml              # Workers 配置
```

## 配置说明

### 订阅源配置 (KV: config:sources)

通过 KV 存储配置订阅源，键名为 `config:sources`，存储格式为：

```json
{
  "sources": [
    {
      "tag": "订阅A",
      "url": "https://example.com/subscription",
      "protocol": "clash",
      "enabled": true,
      "prefix": "Master",
      "cacheEnabled": true,
      "cacheTtlDays": 30
    },
    {
      "tag": "订阅B",
      "url": "https://example.com/api/v1/client/new",
      "protocol": "vless",
      "enabled": true
    },
    {
      "tag": "订阅C",
      "url": "https://example.com/hy2",
      "protocol": "hysteria2",
      "enabled": true
    }
  ]
}
```

`protocol` 支持：`clash`、`trojan`、`ss`、`vless`、`hysteria2`（`hy2` 为别名）。Hysteria2 订阅可以是一行一条的裸分享链接，也可以是 Base64 编码内容。

### 手动代理配置 (KV: config:proxies)

通过 KV 存储配置手动代理节点，键名为 `config:proxies`。数组元素可以是**节点对象**，也可以直接是**分享链接字符串**（支持 `vless://`、`hysteria2://` / `hy2://`），两种可混排：

```json
{
  "proxies": [
    {
      "name": "your-server",
      "type": "ss",
      "server": "your-server.com",
      "port": 443,
      "cipher": "aes-256-gcm",
      "password": "your-password"
    },
    "vless://12345678-1234-1234-1234-123456789abc@192.0.2.1:443?encryption=none&security=tls&sni=example.com&type=ws&path=%2Fray#My-WS-Node",
    "hysteria2://password@example.com:443/?obfs=salamander&obfs-password=secret&sni=example.com&insecure=1&alpn=h3#My-HY2-Node"
  ]
}
```

分享链接在聚合时被解析成标准 mihomo 节点对象（输出仍是 YAML 对象，不会出现 `vless://` 字符串）。支持的传输方式与参数：

- 传输：`tcp`（含 `headerType=http` → `network: http`）、`ws`、`grpc`、`http` / `h2`
- 安全：`security=none` / `tls` / `reality`（reality 必须有 `pbk`，否则丢弃该节点）
- 参数：`sni` → `servername`、`fp` → `client-fingerprint`、`flow`（仅在 TLS/REALITY 下生效）、`path` / `host` → `ws-opts`、`serviceName` → `grpc-opts`、`alpn`、`insecure` / `allowInsecure` → `skip-cert-verify`
- 名称取 `#fragment`，解码后作为节点名；缺失时回退为 `vless-<server>-<port>`
- 解析失败的条目跳过并记 `warn` 日志，不影响整体输出

Hysteria2 分享链接字段映射（输出为标准 mihomo 节点对象，Loon 亦可直接读取 Clash YAML 订阅）：

- 认证信息取 `auth@`：`pass` → `password`，`user:pass` 形式透传；无认证服务端省略该字段
- 端口省略时默认 `443`；端口跳变（如 `:443,5000-6000/`）解析为 `port: 443` + `ports: 443,5000-6000`
- `sni` → `sni`、`obfs` / `obfs-password` 同名透传、`alpn` 按逗号拆成数组
- `insecure=1`（或 `allowInsecure=1`）→ `skip-cert-verify: true`、`pinSHA256` → `fingerprint`
- `up` / `down`（含 `upmbps` / `downmbps` 别名）原样透传，未写单位时按 Mbps 处理
- 名称取 `#fragment`（URL 解码），缺失时回退为 `hysteria2-<server>-<port>`

特点：

- 不经过清洗流程（不做 `server:port` 去重）
- 放在订阅节点前面
- 即使订阅源为空也会返回

### wrangler.toml 配置

```toml
name = "subscription-cleaner"
main = "src/worker.ts"
compatibility_date = "2024-04-01"

[[kv_namespaces]]
binding = "SUBSCRIPTION_KV"
id = "your-kv-namespace-id"

[vars]
LOG_LEVEL = "info"

[observability]
enabled = true
head_sampling_rate = 1

# secrets：ADMIN_PASSWORD（管理登录密码）、SESSION_SECRET（会话签名密钥），
# 通过 wrangler secret 或 Dashboard 设置，不要提交到 git
```

> 启用 `[observability]` 后，可在 Dashboard → Worker → Observability 查看调用日志（免费版保留 3 天，20 万条/天）。

## 常用命令

```bash
# 本地开发
pnpm dev

# 部署（注意：pnpm v10 下必须用 run，直接 `pnpm deploy` 是内置 workspace 命令）
pnpm run deploy

# 实时查看日志
npx wrangler tail subscription-cleaner

# 生成 Workers 类型
pnpm cf:typegen

# 测试
pnpm test

# 代码检查
pnpm lint
pnpm lint:fix

# 类型检查
pnpm type-check
```

## 许可证

ISC