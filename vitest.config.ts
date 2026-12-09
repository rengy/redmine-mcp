import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    reporters: ['default'],
    // 传输测试要起子进程 / 真端口
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
  },
});
