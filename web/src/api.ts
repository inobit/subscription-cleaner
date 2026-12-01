function cookie(name: string): string {
  return document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}

export interface ApiFieldIssue {
  fieldPath: string;
  rowIndex?: number;
  reason: string;
}

export class ApiError extends Error {
  problems: string[];
  warnings: string[];
  issues: ApiFieldIssue[];
  constructor(message: string, problems: string[] = [], warnings: string[] = [], issues: ApiFieldIssue[] = []) {
    super(message);
    this.name = 'ApiError';
    this.problems = problems;
    this.warnings = warnings;
    this.issues = issues;
  }
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> ?? {}) };
  if (!['GET', 'HEAD'].includes(method)) headers['X-CSRF-Token'] = cookie('csrf');
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  // 管理数据（provenance / meta）必须每次拿最新，禁止浏览器缓存
  const res = await fetch(`/api${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const message = data?.error ?? `HTTP ${res.status}`;
    throw new ApiError(
      message,
      Array.isArray(data?.problems) ? data.problems : [],
      Array.isArray(data?.warnings) ? data.warnings : [],
      Array.isArray(data?.issues) ? data.issues : [],
    );
  }
  return data as T;
}

export const post = <T = any>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const put = <T = any>(path: string, body: unknown) =>
  api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

export interface TokenInfo {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

export const listTokens = () => api<{ tokens: TokenInfo[] }>('/tokens');
export const createToken = (label: string, lifetime: string) =>
  post<{ id: string; token: string; expiresAt: string | null }>('/tokens', { label, lifetime });
export const revokeApiToken = (id: string) => del(`/tokens/${encodeURIComponent(id)}`);
