import { describe, expect, it } from 'vitest';
import { publicOrigin } from '../../src/utils/origin.ts';

function ctx(headers: Record<string, string>, env: Record<string, unknown> = {}, url = 'http://127.0.0.1:8787/mihomo') {
  return {
    env,
    req: { url, header: (name: string) => headers[name.toLowerCase()] },
  };
}

describe('publicOrigin', () => {
  it('PUBLIC_BASE_URL 优先', () => {
    expect(publicOrigin(ctx({ host: 'internal:8787' }, { PUBLIC_BASE_URL: 'https://public.example.com' })))
      .toBe('https://public.example.com');
  });

  it('代理追加的 x-forwarded-host 取最后一个值并配合 proto', () => {
    expect(publicOrigin(ctx({
      host: '127.0.0.1:8787',
      'x-forwarded-host': 'internal.example, public.example.com',
      'x-forwarded-proto': 'http, https',
    }))).toBe('https://public.example.com');
  });

  it('没有转发头时用 Host', () => {
    expect(publicOrigin(ctx({ host: 'public.example.com' }))).toBe('http://public.example.com');
  });

  it('最后才回退 Worker 内部 URL', () => {
    expect(publicOrigin(ctx({}, {}, 'https://worker.internal/mihomo'))).toBe('https://worker.internal');
  });
});
