import { defineConfig } from 'vitest/config';

/** 与 vite.config.ts 分离：vite 的 root 指向 web/，测试仍在仓库根的 tests/。 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
