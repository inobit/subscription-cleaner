import { describe, expect, it } from 'vitest';
import { clientIp } from '../../src/services/read-log.ts';

const ctx = (headers: Record<string, string | undefined>) => ({ req: { header: (name: string) => headers[name] } });

describe('clientIp', () => {
  it('优先取 cf-connecting-ip', () => {
    expect(clientIp(ctx({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' }))).toBe('1.2.3.4');
  });

  it('没有 cf 头时取 x-forwarded-for 的第一段', () => {
    expect(clientIp(ctx({ 'x-forwarded-for': '5.6.7.8, 9.9.9.9' }))).toBe('5.6.7.8');
  });

  it('两者都缺或为空时返回空串', () => {
    expect(clientIp(ctx({}))).toBe('');
    expect(clientIp(ctx({ 'cf-connecting-ip': ' ', 'x-forwarded-for': '' }))).toBe('');
  });
});
