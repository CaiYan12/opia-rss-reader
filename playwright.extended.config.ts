import { defineConfig } from '@playwright/test'
import base from './playwright.config'

/** 本地细节与视觉回归：按钮/色阶/小组件交互、Wabi/Editorial 排印与各风格报头几何。
 *  远端 CI 只跑 playwright.core.config.ts；发布前本地 npm run verify 会跑全量。 */
export default defineConfig({
  ...base,
  testMatch: [
    'reading-controls.spec.ts',
    'contrast.spec.ts',
    'editorial-widgets.spec.ts',
    'editorial-feed-masthead.spec.ts',
    'feed-masthead-presets.spec.ts',
    'folio-feed-masthead.spec.ts',
    'newsprint90s-feed-masthead.spec.ts',
    'nocturne-feed-masthead.spec.ts',
    'pop-feed-masthead.spec.ts',
    'synthwave-feed-masthead.spec.ts',
    'y2k-feed-masthead.spec.ts',
    'nocturne-geometry.spec.ts',
    'nocturne-pause.spec.ts',
    'wabi-figures.spec.ts',
    'wabi-feed.spec.ts',
    'wabi-motion.spec.ts',
    'wabi-overview.spec.ts',
    'wabi-paper.spec.ts',
    'wabi-reading-craft.spec.ts',
    'wabi-short-window.spec.ts',
    'wabi-slip.spec.ts'
  ]
})
