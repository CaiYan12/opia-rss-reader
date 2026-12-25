import { defineConfig } from '@playwright/test'

// 用例中的本地时间构造与显式 Asia/Shanghai 上下文共用此时区；CI 的 Node 进程为 UTC。
process.env.TZ = 'Asia/Shanghai'

/** Playwright 仅覆盖渲染层行为（驱动 out/renderer 构建产物 + window.opia 桩）。
 *  Electron IPC / 持久化 / 原生窗口由用户真机验收（见 docs/PLAN-20260828.md 阶段 9）。
 *  运行前先 `npm run build:dir` 产出 out/renderer。
 */

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './scripts/e2e-preview.mjs',
  timeout: 30000,
  // CI 的共享 runner 偶发帧率抖动；只给 CI 一次重试，本地仍为 0。
  retries: process.env.CI ? 1 : 0,
  // CI 核心集使用满 4 个 vCPU；本地仍交给 Playwright 自动选择。
  workers: process.env.CI ? 4 : undefined,
  use: {
    viewport: { width: 1280, height: 800 },
    actionTimeout: 8000,
    timezoneId: 'Asia/Shanghai'
  }
})
