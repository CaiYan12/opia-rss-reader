import { defineConfig } from '@playwright/test'
import base from './playwright.config'

/** 远端 CI 核心回归：主流程、导航、设置、标签、缩放、Mini、图片放大与字体随包。
 *  按钮/色阶/小组件细节与逐风格视觉 E2E 见 playwright.extended.config.ts；本地 npm run verify 仍跑全量。 */
export default defineConfig({
  ...base,
  testMatch: [
    'reader.spec.ts',
    'feed.spec.ts',
    'tabs.spec.ts',
    'settings.spec.ts',
    'zoom.spec.ts',
    'mini.spec.ts',
    'overview-jump.spec.ts',
    'nocturne-lightbox.spec.ts',
    'bundled-font.spec.ts'
  ]
})
