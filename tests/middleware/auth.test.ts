import { describe, expect, it } from 'vitest';
import { safeEqual } from '../../src/middleware/auth-worker';

describe('safeEqual', () => {
  it('相同字符串返回 true', async () => {
    expect(await safeEqual('token-abc', 'token-abc')).toBe(true);
  });

  it('不同字符串返回 false', async () => {
    expect(await safeEqual('token-abc', 'token-abd')).toBe(false);
  });

  it('前缀相同但长度不同也返回 false', async () => {
    expect(await safeEqual('token-abc', 'token-abcd')).toBe(false);
  });

  it('空字符串与任意值不相等', async () => {
    expect(await safeEqual('', 'x')).toBe(false);
    expect(await safeEqual('', '')).toBe(true);
  });
});
