/**
 * Workers 环境变量类型
 */
export interface WorkerEnv {
  SUBSCRIPTION_KV: KVNamespace;
  CONFIG_DB: D1Database;
  /** 机器客户端使用的 API token（兼容旧静态 token） */
  AUTH_TOKEN: string;
  /** 管理 UI 登录密码与会话签名密钥（wrangler secret） */
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  /** 可选：反向代理前的公开基址，用于跨代理同源校验 */
  PUBLIC_BASE_URL?: string;
  LOG_LEVEL?: string;
  [key: string]: unknown;
}

// 导出兼容 Hono 的 Env 类型
export type Env = WorkerEnv;
