#!/usr/bin/env node
// 回归探针：synthwave 阅读小组件的**外发光是否溢出阅读区、压到顶部工具栏**。
//
// 背景（2026-12-10 报障）：面板距阅读区上边界只有 7px，而外发光是四向对称的
// `0 0 30px -8px`，悬停时向上探出约 15px；widget 是 `absolute z-30`、工具栏是
// static 无层叠上下文，于是光晕盖在工具栏上。修法是让阅读区容器在该容器承载
// synthwave 小组件时 `overflow: clip`（见 juya.css「阅读区边界」一节）。
//
// 判定：阅读区上边界（= 工具栏 bottom）**之上**出现任何悬停引起的像素变化即判红。
// 这是用户可见症状本身，不是「有没有那条 CSS」的代理指标。
//
// 实现要点：
//   - 用 CDP `CSS.forcePseudoState` 强制 :hover —— 走仓库真实悬停规则，不重建层列表；
//   - 面板过渡按死为 none —— 隐藏窗口里 CSS 过渡会冻结在 t=0，取到的会是残影；
//   - 只统计边界之上的差异，面板内部的时钟/高亮变化不参与判定。
//
// 用法：node scripts/synthwave-widget-bleed-probe.mjs [--theme=both|light|dark]
// 退出码：0 全绿；1 有主题越界；2 环境/前置失败。需先 `electron-vite build`。
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const require = createRequire(import.meta.url)
const { _electron: electron } = require('@playwright/test')

const OUT = join(ROOT, 'out', 'synthwave-widget-bleed')
const PRODUCT = join(ROOT, 'out', 'main', 'index.js')
const FIXTURE = join(ROOT, 'tests/e2e/fixtures/juya-content.synthetic.html')
/** 面板与阅读区上边界之间的设计内缩（`.issue-widget` 的 `top-2`）。 */
const PANEL_INSET_CSS = 7

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const run = (file, argv, options = {}) => spawnSync(file, argv, { maxBuffer: 1 << 28, ...options })

const decode = (file) => {
  const probe = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
  if (probe.status !== 0) throw new Error(`ffprobe 失败：${file}`)
  const [w, h] = probe.stdout.toString().trim().split(',').map(Number)
  const raw = run('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  if (raw.status !== 0) throw new Error(`ffmpeg 解得掉帧：${file}`)
  return { w, h, raw: raw.stdout }
}

const describeError = (error) =>
  error instanceof Error ? error.stack ?? error.message : String(error)

function bootstrap(theme) {
  const dir = join(OUT, theme)
  const appDir = join(dir, 'app')
  for (const d of [appDir, join(dir, 'userData'), join(dir, 'sessionData'), join(dir, 'crashDumps')]) {
    mkdirSync(d, { recursive: true })
  }
  writeFileSync(join(appDir, 'main.cjs'), `'use strict'
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const root = process.env.OPIA_PROBE_ROOT
for (const n of ['userData', 'sessionData', 'crashDumps']) app.setPath(n, join(root, n))
BrowserWindow.prototype.show = function () {}
BrowserWindow.prototype.showInactive = function () {}
BrowserWindow.prototype.focus = function () {}
app.on('browser-window-created', (_e, w) => { w.setContentSize(1280, 900); w.webContents.setBackgroundThrottling(false) })
require(${JSON.stringify(PRODUCT)})
app.on('window-all-closed', () => {})
`)
  writeFileSync(join(appDir, 'package.json'), '{"main":"main.cjs"}')

  const contentHtml = readFileSync(FIXTURE, 'utf8')
  const articleCache = {}
  for (const day of ['01', '02', '03', '04', '05', '06', '07', '08', '09']) {
    const guid = `probe-2026-12-${day}`
    articleCache[guid] = {
      guid, sourceId: 'juya-daily', title: `AI 早报 2026-12-${day}`,
      link: `https://daily.juya.uk/2026-12-${day}/`, pubDate: `2026-12-${day}T01:00:00Z`,
      summary: 's', coverUrl: null, cachedAt: `2026-12-${day}T09:00:00Z`, contentHtml
    }
  }
  // 秒数关掉：时钟秒位一跳，逐像素比对会多出一大片无关差异。
  const settings = {
    clickBehavior: 'reader', externalLinkBehavior: 'system', homeContent: 'defaultSource', startupOpen: 'lastSession',
    shortcuts: { closeTab: 'Ctrl+W', nextTab: 'Ctrl+Tab', prevTab: 'Ctrl+Shift+Tab', zoomWheel: 'Ctrl' },
    historyRetentionDays: 30, miniSize: { w: 360, h: 480 },
    layout: { preset: 'grid', gridColumns: 2, fields: { cover: true, summary: true, pubDate: true, source: true } },
    refreshIntervalMin: 0, themeMode: theme, lightThemeId: 'windows-light', darkThemeId: 'windows-dark',
    juyaLightStyleId: 'synthwave', juyaDarkStyleId: 'synthwave', uiZoom: 1, issueWidgetExpanded: true,
    readingWidgets: {
      enabled: true,
      clock: { enabled: true, hourCycle: '24h', showSeconds: false, showZone: false },
      calendar: { enabled: true, weekStartsOn: 'monday', initialMonth: 'issue' }
    }
  }
  writeFileSync(join(dir, 'userData', 'opia-data.json'), JSON.stringify({
    settings,
    sources: [{ id: 'juya-daily', name: 'x', url: 'https://daily.juya.uk/rss.xml', enabled: true, providerId: 'builtin-rss', isDefault: true }],
    history: {}, articleCache,
    session: { tabs: [{ kind: 'reader', guid: 'probe-2026-12-07' }], activeTabIndex: 0 }
  }))
  return dir
}

async function checkTheme(theme, recordProgress) {
  const dir = bootstrap(theme)
  const env = { ...process.env, OPIA_PROBE_ROOT: dir }
  for (const n of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'ELECTRON_CLI_ARGS', 'NODE_OPTIONS']) delete env[n]

  let app
  let operationError
  try {
    app = await electron.launch({ args: [join(dir, 'app')], env })
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator('div.min-h-0.w-full:has(.juya-masthead)').waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(900)
    await page.mouse.move(4, 4)
    await page.addStyleTag({ content: '.issue-widget-synthwave .issue-widget-panel { transition: none !important; }' })
    await page.waitForTimeout(150)

    const geom = await page.evaluate(() => {
      const panel = document.querySelector('.issue-widget-synthwave .issue-widget-panel')
      const rootEl = panel.closest('.issue-widget-synthwave')
      const wrapper = rootEl.parentElement
      const nav = document.querySelector('.view-nav')
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } }
      return {
        variant: rootEl.getAttribute('data-issue-widget-variant'),
        wrapperOverflow: wrapper ? getComputedStyle(wrapper).overflow : null,
        restShadow: getComputedStyle(panel).boxShadow,
        nav: r(nav), wrapper: r(wrapper), panel: r(panel)
      }
    })

    const cdp = await page.context().newCDPSession(page)
    const shoot = async (file) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
          const { data } = await Promise.race([
            cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('cdp timeout')), 15000))
          ])
          writeFileSync(file, Buffer.from(data, 'base64'))
          return
        } catch (e) {
          if (attempt === 3) throw e
          await page.waitForTimeout(400)
        }
      }
    }

    await shoot(join(dir, 'rest.png'))
    recordProgress({ capture: 'rest.png' })
    const rest = decode(join(dir, 'rest.png'))
    const k = rest.w / 1280

    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.issue-widget-synthwave .issue-widget-panel' })
    if (!nodeId) throw new Error(`[${theme}] 找不到 synthwave 面板节点（小组件是否被窄窗判定收起？）`)
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    await page.waitForTimeout(200)
    const hoveredShadow = await page.evaluate(() => getComputedStyle(document.querySelector('.issue-widget-synthwave .issue-widget-panel')).boxShadow)
    await shoot(join(dir, 'hover.png'))
    recordProgress({ capture: 'hover.png' })
    const hover = decode(join(dir, 'hover.png'))

    const boundaryY = Math.round(geom.wrapper.top * k)
    let aboveChanged = 0, aboveMax = 0, topmost = null
    for (let y = 0; y < Math.min(rest.h, boundaryY); y++) {
      for (let x = 0; x < rest.w; x++) {
        const i = (y * rest.w + x) * 3
        const d = Math.max(
          Math.abs(rest.raw[i] - hover.raw[i]),
          Math.abs(rest.raw[i + 1] - hover.raw[i + 1]),
          Math.abs(rest.raw[i + 2] - hover.raw[i + 2])
        )
        if (d <= 2) continue // 取整/压缩噪声
        aboveChanged++
        if (d > aboveMax) aboveMax = d
        if (topmost === null) topmost = y
      }
    }

    return {
      theme,
      variant: geom.variant,
      wrapperOverflow: geom.wrapperOverflow,
      panelInsetCss: +(geom.panel.top - geom.wrapper.top).toFixed(2),
      panelInsetMatchesDesign: Math.abs((geom.panel.top - geom.wrapper.top) - PANEL_INSET_CSS) <= 1,
      restShadow: geom.restShadow ?? null,
      hoveredShadow,
      changedPixelsAboveReadingArea: aboveChanged,
      maxChannelDeltaAbove: aboveMax,
      bleedAbovePxCss: topmost === null ? 0 : +((boundaryY - topmost) / k).toFixed(1),
      red: aboveChanged > 0
    }
  } catch (error) {
    operationError = error
    throw error
  } finally {
    if (app) {
      try {
        await app.close()
      } catch (cleanupError) {
        try {
          recordProgress({ cleanupError: describeError(cleanupError) })
        } catch (progressError) {
          console.error(`[progress] 无法记录 [${theme}] Electron 清理失败：${describeError(progressError)}`)
        }
        if (operationError) {
          console.error(`[cleanup] [${theme}] Electron 关闭失败：${describeError(cleanupError)}`)
        }
      }
    }
  }
}

const themes = (() => {
  const t = arg('theme', 'both')
  return t === 'both' ? ['light', 'dark'] : [t]
})()

if (!existsSync(PRODUCT)) {
  console.error('[fatal] 缺少 out/main/index.js，请先跑：./node_modules/.bin/electron-vite build')
  process.exit(2)
}
for (const bin of ['ffmpeg', 'ffprobe']) {
  if (run(bin, ['-version']).status !== 0) {
    console.error(`[fatal] 缺少 ${bin}（像素证据需要它做截图解码）`)
    process.exit(2)
  }
}

mkdirSync(OUT, { recursive: true })
const results = []
const failures = []
const progressPath = join(OUT, 'bleed-progress.json')
const progress = {
  startedAt: new Date().toISOString(),
  requestedThemes: themes,
  themes: {}
}
const writeProgress = () => writeFileSync(progressPath, JSON.stringify(progress, null, 2))

writeProgress()
for (const theme of themes) {
  const themeProgress = {
    status: 'running',
    startedAt: new Date().toISOString(),
    captures: [],
    cleanupErrors: []
  }
  progress.themes[theme] = themeProgress
  writeProgress()

  try {
    const result = await checkTheme(theme, (update) => {
      if (update.capture) themeProgress.captures.push(update.capture)
      if (update.cleanupError) themeProgress.cleanupErrors.push(update.cleanupError)
      writeProgress()
    })
    results.push(result)
    writeFileSync(join(OUT, 'bleed.json'), JSON.stringify(results, null, 2))
    themeProgress.status = themeProgress.cleanupErrors.length > 0 ? 'failed' : 'completed'
    if (themeProgress.cleanupErrors.length > 0) {
      failures.push({ theme, cleanupErrors: themeProgress.cleanupErrors })
    }
  } catch (error) {
    themeProgress.status = 'failed'
    themeProgress.error = describeError(error)
    failures.push({ theme, error: themeProgress.error })
  } finally {
    themeProgress.finishedAt = new Date().toISOString()
    writeProgress()
  }
}

progress.finishedAt = new Date().toISOString()
progress.status = failures.length > 0 ? 'failed' : 'completed'
progress.failures = failures
writeProgress()
if (results.length > 0) writeFileSync(join(OUT, 'bleed.json'), JSON.stringify(results, null, 2))
const red = results.filter((r) => r.red)
console.log(JSON.stringify(results, null, 2))
if (failures.length > 0) {
  console.error(`[fatal] 有主题采集或 Electron 清理失败：${failures.map((failure) => failure.theme).join(' / ')}`)
  console.error(JSON.stringify(failures, null, 2))
  process.exitCode = 2
} else if (red.length) {
  console.error(`[red] 外发光越过阅读区上边界：${red.map((r) => `${r.theme} ${r.bleedAbovePxCss}px`).join(' / ')}`)
  process.exitCode = 1
} else if (failures.length === 0) {
  console.log('[green] 两个主题的悬停变化都留在阅读区之内')
}
