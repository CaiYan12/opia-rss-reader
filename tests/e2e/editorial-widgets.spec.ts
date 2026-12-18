import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_SETTINGS, type Article, type ReadingWidgetSettings } from '../../src/shared/types'
import { getPlatformFontsForSelector } from './platform-fonts'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'

const evidencePath = (...parts: string[]): string =>
  resolve(process.env.OPIA_EDITORIAL_CHECKOUT_ROOT ?? process.cwd(), '.scratch/editorial/evidence', ...parts)

const widgetPanel = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden })

const capsuleButton = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('button', { name: '展开阅读小组件', includeHidden })

const foldButton = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('button', { name: '收起阅读小组件', includeHidden })

const calendarGroup = (panel: Locator): Locator =>
  panel.getByRole('group', { name: /期号日历/ })

const readWeekdayBox = (calendar: Locator, label: string) =>
  calendar.evaluate((root, target) => {
    const weekdays = [...root.querySelectorAll<HTMLElement>('span')]
      .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
    if (new Set(weekdays.map((node) => (node.textContent ?? '').trim())).size !== 7) return null
    const match = weekdays.find((node) => (node.textContent ?? '').trim() === target)
    if (!match) return null
    const rect = match.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }, label)

const expectEditorialOpen = async (reader: Locator): Promise<void> => {
  await expect(widgetPanel(reader, true)).toBeVisible()
  await expect(foldButton(reader)).toBeVisible()
}

const expectEditorialClosed = async (reader: Locator): Promise<void> => {
  await expect(widgetPanel(reader, true)).toBeHidden()
  await expect(capsuleButton(reader)).toBeVisible()
}

const expectEditorialExpanded = async (reader: Locator, expanded: boolean): Promise<void> => {
  await expect(widgetPanel(reader, true)).toHaveAttribute('aria-hidden', String(!expanded))
}

const expectVisualsStable = async (target: Locator, wait = 100): Promise<void> => {
  const before = await target.screenshot()
  await target.evaluate((_node, ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), wait)
  const after = await target.screenshot()
  expect(after.equals(before), '静置期间视觉输出应保持一致').toBe(true)
}

// ResizeObserver 在布局之后派发；等两帧让宽窄判定提交后再做依赖 wide 的交互。
async function settleEditorialLayout(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

function editorialIssue(date: string): Article {
  return {
    guid: `https://daily.juya.uk/issues/${date}/`,
    sourceId: 'juya-daily',
    title: date,
    link: `https://daily.juya.uk/issues/${date}/`,
    contentHtml: readFileSync('tests/e2e/fixtures/juya-content.synthetic.html', 'utf8'),
    pubDate: `${date}T01:00:00Z`,
    cachedAt: `${date}T09:00:00Z`,
    summary: `橘鸦AI早报 ${date}`,
    coverUrl: null
  }
}

const readClockRender = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const root = panel.parentElement!
    const clock = panel.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')!
    const calendar = panel.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
    const capsule = document.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
    const label = [...clock.querySelectorAll('p')].find((node) => node.textContent?.includes('LOCAL TIME'))
    const paper = panel.getBoundingClientRect()
    const frame = root.getBoundingClientRect()
    const codes = [...clock.querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
      .map((node) => (node.textContent ?? '').trim())
      .find((text) => text.length > 0 && /^(?:AM|PM)?\d{0,2}$/.test(text)) ?? null
    return {
      panelWidth: panel.offsetWidth,
      frameWidth: root.offsetWidth,
      paperLeft: paper.left,
      paperRight: paper.right,
      frameRight: frame.right,
      calendar: calendar !== null,
      codes,
      capsuleFont: capsule ? getComputedStyle(capsule).fontFamily : null,
      star: label?.querySelector('svg') !== null
    }
  })

const readEditorialLayout = (page: Page) =>
  page.evaluate(() => {
    const paper = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const clock = paper.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')
    const label = clock
      ? [...clock.querySelectorAll('p')].find((node) => node.textContent?.includes('LOCAL TIME'))
      : null
    const digits = clock?.querySelector<HTMLElement>('time svg[aria-hidden="true"]')
    const calendar = paper.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
    const month = calendar?.querySelector<HTMLElement>('[aria-live="polite"]')
    const weekdays = calendar
      ? [...calendar.querySelectorAll<HTMLElement>('span')]
        .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
      : []
    const days = calendar
      ? [...calendar.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')]
      : []
    const firstDay = days[0]
    const commonAncestor = (nodes: HTMLElement[]) => {
      if (!nodes.length) return null
      let candidate = nodes[0].parentElement
      while (candidate && !nodes.every((node) => candidate!.contains(node))) candidate = candidate.parentElement
      return candidate
    }
    const colorAlpha = (color: string): number => {
      if (!color || color === 'transparent') return 0
      const ordinal = color.match(/^rgba?\(([^)]+)\)$/i)
      if (ordinal) {
        const parts = ordinal[1].split(/[,\s/]+/).filter(Boolean)
        if (parts.length >= 4) {
          const alpha = parts[3]!.endsWith('%') ? Number.parseFloat(parts[3]!) / 100 : Number.parseFloat(parts[3]!)
          return Number.isFinite(alpha) ? alpha : 0
        }
        return 1
      }
      const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)/)
      if (!slash) return 1
      const alpha = Number.parseFloat(slash[1]!) / (slash[2] ? 100 : 1)
      return Number.isFinite(alpha) ? alpha : 0
    }
    const painted = (node: HTMLElement): boolean => {
      let current: HTMLElement | null = node
      while (current) {
        const style = getComputedStyle(current)
        if (style.display === 'none' || style.visibility !== 'visible' || Number.parseFloat(style.opacity) <= 0) return false
        if (current === paper) return true
        current = current.parentElement
      }
      return false
    }
    const lineBox = (left: number, right: number, top: number, bottom: number) => ({
      left, right, top, bottom, width: right - left, height: bottom - top
    })
    const summarizeLines = (lines: ReturnType<typeof lineBox>[]) => {
      if (!lines.length) return null
      const left = Math.min(...lines.map((line) => line.left))
      const right = Math.max(...lines.map((line) => line.right))
      const top = Math.min(...lines.map((line) => line.top))
      const bottom = Math.max(...lines.map((line) => line.bottom))
      return { left, right, top, bottom, width: right - left, height: bottom - top, lines }
    }
    const week = commonAncestor(weekdays)
    const grid = commonAncestor(days)
    const paperRect = paper.getBoundingClientRect()
    const clockRect = clock?.getBoundingClientRect()
    const calendarRect = calendar?.getBoundingClientRect()
    const boundaryDivider = (() => {
      if (!clock || !calendar || !clockRect || !calendarRect) return null
      if (!painted(clock) || !painted(calendar)) return null
      if (clockRect.width <= 100 || calendarRect.width <= 100) return null
      if (clockRect.bottom > calendarRect.top + 0.5) return null
      const clockStyle = getComputedStyle(clock)
      const borderWidth = Number.parseFloat(clockStyle.borderBottomWidth)
      const lines: ReturnType<typeof lineBox>[] = []
      if (clockStyle.borderBottomStyle === 'solid' && borderWidth >= 1 && borderWidth <= 3 &&
        colorAlpha(clockStyle.borderBottomColor) > 0) {
        const line = lineBox(clockRect.left, clockRect.right, clockRect.bottom - borderWidth, clockRect.bottom)
        if (line.width > 100 && line.bottom <= calendarRect.top + 0.5) lines.push(line)
      }
      if (clockStyle.boxShadow !== 'none') {
        for (const shadow of clockStyle.boxShadow.split(/,(?![^(]*\))/).map((part) => part.trim())) {
          const color = shadow.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|transparent/i)?.[0] ?? ''
          if (colorAlpha(color) <= 0) continue
          const lengths = [...shadow.replace(color, '').matchAll(/-?(?:\d+\.?\d*|\.\d+)px/g)]
            .map((match) => Number.parseFloat(match[0]))
          if (lengths.length < 2) continue
          const [offsetX = 0, offsetY = 0, blurRadius = 0, spreadRadius = 0] = lengths
          if (blurRadius > 0.5) continue
          const left = clockRect.left + offsetX - spreadRadius
          const right = clockRect.right + offsetX + spreadRadius
          const shadowBottom = clockRect.bottom + offsetY + spreadRadius
          if (right - left <= 100 || shadowBottom <= clockRect.bottom + 0.25 ||
            shadowBottom > calendarRect.top + 0.5 || shadowBottom - clockRect.bottom > 3) continue
          lines.push(lineBox(left, right, clockRect.bottom, shadowBottom))
        }
      }
      const visible = lines.filter((line) =>
        line.left >= paperRect.left - 0.5 && line.right <= paperRect.right + 0.5 &&
        line.top >= paperRect.top - 0.5 && line.bottom <= paperRect.bottom + 0.5
      )
      return visible.length >= 1 ? summarizeLines(visible) : null
    })()
    const fold = paper.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')
    const foldRect = fold?.getBoundingClientRect()
    const contentTop = foldRect?.bottom ??
      Math.min(clockRect?.top ?? Number.POSITIVE_INFINITY, calendarRect?.top ?? Number.POSITIVE_INFINITY)
    const residualLines: ReturnType<typeof lineBox>[] = []
    const addResidual = (node: HTMLElement, left: number, right: number, top: number, bottom: number): void => {
      const line = lineBox(left, right, top, bottom)
      if (line.width <= 100 || line.height <= 0.25 || line.height > 3.5) return
      if (line.left < paperRect.left - 0.5 || line.right > paperRect.right + 0.5 ||
        line.top < contentTop - 0.5 || line.bottom > paperRect.bottom + 0.5 ||
        line.left < 0 || line.right > window.innerWidth || line.top < 0 || line.bottom > window.innerHeight) return
      if (painted(node)) residualLines.push(line)
    }
    for (const node of paper.querySelectorAll<HTMLElement>('*')) {
      const rect = node.getBoundingClientRect()
      if (node.parentElement === paper && rect.width >= paperRect.width - 3) continue
      if (node === fold || clock?.contains(node) || calendar?.contains(node) || !painted(node)) continue
      const style = getComputedStyle(node)
      if (rect.width > 100 && rect.height >= 0.5 && rect.height <= 3.5 &&
        (colorAlpha(style.backgroundColor) > 0 || style.backgroundImage !== 'none')) {
        addResidual(node, rect.left, rect.right, rect.top, rect.bottom)
      }
      const borderTop = Number.parseFloat(style.borderTopWidth)
      if (style.borderTopStyle === 'solid' && borderTop >= 0.5 && borderTop <= 3.5 &&
        colorAlpha(style.borderTopColor) > 0) {
        addResidual(node, rect.left, rect.right, rect.top, rect.top + borderTop)
      }
      const borderBottom = Number.parseFloat(style.borderBottomWidth)
      if (style.borderBottomStyle === 'solid' && borderBottom >= 0.5 && borderBottom <= 3.5 &&
        colorAlpha(style.borderBottomColor) > 0) {
        addResidual(node, rect.left, rect.right, rect.bottom - borderBottom, rect.bottom)
      }
      if (rect.height <= 6 && style.boxShadow !== 'none') {
        for (const shadow of style.boxShadow.split(/,(?![^(]*\))/).map((part) => part.trim())) {
          if (/inset/i.test(shadow)) continue
          const color = shadow.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|transparent/i)?.[0] ?? ''
          if (colorAlpha(color) <= 0) continue
          const lengths = [...shadow.replace(color, '').matchAll(/-?(?:\d+\.?\d*|\.\d+)px/g)]
            .map((match) => Number.parseFloat(match[0]))
          if (lengths.length < 2) continue
          const [offsetX = 0, offsetY = 0, blurRadius = 0, spreadRadius = 0] = lengths
          if (blurRadius > 0.5) continue
          const left = rect.left + offsetX - spreadRadius
          const right = rect.right + offsetX + spreadRadius
          const shadowTop = rect.top + offsetY - spreadRadius
          const shadowBottom = rect.bottom + offsetY + spreadRadius
          const visibleTop = Math.max(rect.bottom, shadowTop)
          if (shadowBottom > visibleTop + 0.25) addResidual(node, left, right, visibleTop, shadowBottom)
        }
      }
    }
    const divider = boundaryDivider ?? summarizeLines(residualLines)
    const box = (node: HTMLElement | null | undefined) => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    const contentBody = paper.querySelector<HTMLElement>('.issue-widget-editorial-content-body')
    const content = contentBody
      ? (() => {
          const style = getComputedStyle(contentBody)
          return {
            width: contentBody.clientWidth -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight),
            gutter: contentBody.offsetWidth - contentBody.clientWidth,
            scrollbarGutter: style.scrollbarGutter
          }
        })()
      : null
    return {
      paper: box(paper), clock: box(clock), label: box(label), digits: box(digits),
      calendar: box(calendar), month: box(month), week: box(week), grid: box(grid), firstDay: box(firstDay),
      divider, residualLines, content,
      scrollHeight: paper.scrollHeight,
      clientHeight: paper.clientHeight,
      scrollWidth: paper.scrollWidth,
      clientWidth: paper.clientWidth
    }
  })

test.describe('@editorial-t01 杂志编辑式时钟单开', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 时钟独立成版，稳定衬线读数与本地时间完整可读`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 800 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T07:34:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
            calendar: { ...widgets.calendar, enabled: false }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const readout = clock.getByRole('time')

      await expect(readout).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
      await expect(clock.getByText(/^Asia\/(Kolkata|Calcutta)$/)).toBeVisible()
      await expect(clock.getByText('UTC+5:30', { exact: true })).toBeVisible()
      await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)

      const expectedQuiet = themeMode === 'light' ? 'rgb(110, 106, 94)' : 'rgb(139, 133, 119)'
      const expectedAccent = themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(200, 107, 95)'
      const expectedInk = themeMode === 'light' ? 'rgb(20, 18, 14)' : 'rgb(237, 232, 221)'
      await expect(clock.getByText('LOCAL TIME', { exact: true })).toHaveCSS('color', expectedQuiet)
      const star = clock.getByText('LOCAL TIME', { exact: true }).locator('svg')
      await expect(star).toHaveCSS('color', expectedAccent)
      await expect(star).toHaveCSS('fill', expectedAccent)
      await expect(star.locator('path').first()).toHaveCSS('fill', expectedAccent)
      const paper = (await panel.boundingBox())!
      const render = await readClockRender(page)
      expect(paper.x + paper.width).toBeCloseTo(render.frameRight, 0)

      const main = readout
      const seconds = clock.locator('[aria-hidden="true"] em')
      const period = clock.locator('[aria-hidden="true"] b')
      const glyphs = main.locator('svg[aria-hidden="true"]')
      await expect(glyphs).toHaveCount(1)
      await expect(glyphs).toHaveAttribute('viewBox', '-1 -1 152 48')
      const paths = glyphs.locator('path')
      await expect(paths).toHaveCount(5)
      const colon = paths.nth(2)
      await expect(colon).toHaveCSS('fill', expectedInk)
      await expect(seconds).toHaveText('05')
      await expect(period).toHaveText('PM')
      expect((await main.boundingBox())!.height).toBe(59)
      expect((await glyphs.boundingBox())!.height).toBe(47)
      const periodBox = (await period.boundingBox())!
      const secondsBox = (await seconds.boundingBox())!
      expect(periodBox.y).toBeLessThan(secondsBox.y)
      expect(periodBox.height, 'AM/PM 应使用自然行高 12px').toBeCloseTo(12, 1)
      expect(secondsBox.height, '秒数应使用自然行高 19.5px').toBeCloseTo(19.5, 1)
      expect((await clock.locator('.issue-clock-editorial-codes').boundingBox())!.height)
        .toBeCloseTo(38.5, 1)
      expect((await period.boundingBox())!.x).toBeGreaterThan((await main.boundingBox())!.x)
      expect((await star.boundingBox())!.width).toBeGreaterThan(0)
      expect((await colon.boundingBox())!.width).toBeGreaterThan(0)

      expect(render.calendar).toBe(false)
      expect(render.star).toBe(true)
      expect(render.panelWidth).toBe(render.frameWidth)
      expect(render.panelWidth).toBeGreaterThan(208)
      expect(render.panelWidth).toBeLessThanOrEqual(224)
      expect(render.paperLeft).toBeGreaterThanOrEqual(render.paperRight - render.panelWidth - 0.01)
      expect(render.paperRight).toBeCloseTo(render.frameRight)

      const before = await main.boundingBox()
      const panelBefore = await panel.boundingBox()
      await page.clock.setSystemTime(new Date('2026-08-28T07:34:06Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 01:04:06 PM`)
      expect(await main.boundingBox()).toEqual(before)
      expect(await panel.boundingBox()).toEqual(panelBefore)

      await page.clock.setSystemTime(new Date('2026-08-28T18:30:08Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.clock.setSystemTime(new Date('2026-08-28T18:31:08Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 12:01:08 AM`)
      await expect(seconds).toHaveText('08')
      expect(await main.boundingBox()).toEqual(before)
      expect((await panel.boundingBox())!.x).toBeCloseTo(panelBefore!.x)
    })
  }
})

test('@editorial-t01 二十四小时制、秒与时区关闭时无残留控件', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-08-28T23:48:15Z'))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  const readout = clock.getByRole('time')
  const glyphs = readout.locator('svg[aria-hidden="true"]')
  await expect(readout).toMatchAriaSnapshot(`- time: 07:48`)
  await expect(glyphs).toHaveCount(1)
  const glyphPaths = await glyphs.locator('path').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('d') ?? '')
  )
  expect(glyphPaths).toHaveLength(5)
  expect(glyphPaths.every(Boolean)).toBe(true)
  await expect(clock.getByText(/^(AM|PM|\d{2})$/)).toHaveCount(0)
  await expect(clock.getByText(/^UTC[+−-]/)).toBeHidden()
})

test.describe('@editorial-t01 长时区与上午读数', () => {
  test.use({ timezoneId: 'America/North_Dakota/New_Salem' })

  test('名称省略但完整 UTC 偏移保留，辅助信息关闭时纸面自然收拢', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T04:34:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const settings = {
      themeMode: 'light' as const,
      juyaLightStyleId: 'editorial' as const,
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h' as const, showSeconds: true, showZone: true },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
    await loadApp(page, 'default', { settings })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const clock = panel.getByRole('group', { name: '本地时钟' })
    const readout = clock.getByRole('time')
    const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    await expect(readout).toMatchAriaSnapshot(`- time: 11:34:05 PM`)
    const place = clock.getByText('America/North_Dakota/New_Salem', { exact: true })
    await expect(place).toHaveText('America/North_Dakota/New_Salem')
    const utc = clock.getByText('UTC−5', { exact: true })
    await expect(utc).toBeVisible()
    expect(await place.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)

    const withMeta = (await panel.boundingBox())!
    const withMetaHeight = withMeta.height
    const clockWithMeta = (await clock.boundingBox())!
    const readoutWithMeta = (await readout.boundingBox())!
    const placeBox = (await place.boundingBox())!
    const utcBox = (await utc.boundingBox())!
    expect(
      Math.abs((placeBox.y + placeBox.height / 2) - (utcBox.y + utcBox.height / 2)),
      '时区名称与 UTC 偏移应在同一行'
    ).toBeLessThanOrEqual(1)
    expect(placeBox.x, '时区名称应贴左对齐').toBeCloseTo(clockWithMeta.x, 0)
    expect(utcBox.x, 'UTC 偏移应位于名称右侧').toBeGreaterThanOrEqual(placeBox.x + placeBox.width - 0.5)
    expect(
      utcBox.x + utcBox.width,
      '完整 UTC 偏移应贴右对齐且不被裁切'
    ).toBeCloseTo(clockWithMeta.x + clockWithMeta.width, 0)
    expect(await utc.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(
      Math.min(placeBox.y, utcBox.y),
      '时区应独立成行并位于主读数下方'
    ).toBeGreaterThanOrEqual(readoutWithMeta.y + readoutWithMeta.height - 0.5)

    await openSettings(page)
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await readerTab.click()
    await expect(place).toBeHidden()
    await expect(utc).toBeHidden()
    expect((await panel.boundingBox())!.height).toBeLessThan(withMetaHeight)
    const clockWithoutMeta = (await clock.boundingBox())!
    const readoutWithoutMeta = (await readout.boundingBox())!
    expect(
      clockWithoutMeta.y + clockWithoutMeta.height - (readoutWithoutMeta.y + readoutWithoutMeta.height),
      '关闭时区后应连同行距一并移除'
    ).toBeLessThanOrEqual(
      clockWithMeta.y + clockWithMeta.height - (readoutWithMeta.y + readoutWithMeta.height) - 6
    )
    const withoutMeta = (await panel.boundingBox())!
    expect(withoutMeta.width).toBeLessThanOrEqual(withMeta.width)
  })
})

test('@editorial-t01 十个艺术数字都有完整字形，装饰不进朗读', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const clock = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    .getByRole('group', { name: '本地时钟' })
  const readout = clock.getByRole('time')
  const numeralSvg = readout.locator('svg[aria-hidden="true"]')
  await expect(numeralSvg).toHaveCount(1)
  await expect(numeralSvg.locator('path')).toHaveCount(5)
  expect(await readout.locator('svg').evaluateAll((nodes) => nodes.every((node) => node.getAttribute('aria-hidden') === 'true'))).toBe(true)
  await expect(clock.getByText('LOCAL TIME', { exact: true }).locator('svg')).toHaveAttribute('aria-hidden', 'true')
  await expect(clock.locator('[aria-hidden="true"]').filter({ hasText: 'PM' })).not.toHaveCount(0)
  await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
  const allDigits = await renderEveryDigit(page)
  expect(allDigits).toHaveLength(10)
  expect(allDigits.map((digit) => digit.digit)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
  expect(new Set(allDigits.map((digit) => digit.path))).toEqual(
    new Set(allDigits.map((digit) => digit.path).filter(Boolean))
  )
  expect(new Set(allDigits.map((digit) => `${digit.path}@${digit.transform}`)).size).toBe(10)
  expect(allDigits.every((digit) => digit.ink > 0 && digit.rendered)).toBe(true)
  await page.clock.setSystemTime(new Date(2026, 7, 28, 13, 4, 5))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
  const capsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toHaveCount(0)
  await panelCollapse(page)
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveAccessibleDescription('01:04 PM')
})

test('@editorial-t01 时钟单开纸面只占内容宽度，键盘焦点落在右侧留白', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light', juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h' },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  await expectEditorialExpanded(reader, true)
  await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '收起阅读小组件' })).toBeInViewport({ ratio: 1 })
  const { frame, paper, column, view, scrollbar } = await page.evaluate(() => {
    const paperNode = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const frame = paperNode.parentElement!.getBoundingClientRect()
    const paper = paperNode.getBoundingClientRect()
    const column = document.querySelector<HTMLElement>('.juya-issue')!.getBoundingClientRect()
    const viewport = document.querySelector<HTMLElement>('.view-scroll')!
    const view = viewport.getBoundingClientRect()
    return {
      frame: frame.toJSON(), paper: paper.toJSON(), column: column.toJSON(), view: view.toJSON(),
      scrollbar: viewport.offsetWidth - viewport.clientWidth
    }
  })
  expect(paper.x).toBeGreaterThan(column.right)
  expect(paper.right).toBeCloseTo(frame.right)
  expect(scrollbar, 'headless Chromium does not reserve the real Electron scrollbar width').toBeGreaterThanOrEqual(0)
  expect(await panel.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0)
  expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  expect((await clock.boundingBox())!.width).toBeLessThanOrEqual((await panel.boundingBox())!.width)
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
  await page.keyboard.press('Tab')
  for (let step = 0; step < 60; step += 1) {
    if (await collapse.evaluate((node) => node === document.activeElement)) break
    await page.keyboard.press('Tab')
  }
  await expect(collapse).toBeFocused()
  await expect(panel).toHaveCSS('outline-style', 'none')
  expect(await collapse.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect(collapse).toHaveCSS('outline-style', 'solid')
  await expect(collapse).toHaveCSS('outline-color', 'rgb(138, 47, 43)')
  expect(await collapse.evaluate((node) => {
    const sheet = node.parentElement!.getBoundingClientRect()
    const root = node.parentElement!.parentElement!.getBoundingClientRect()
    return { rightInset: root.right - sheet.right, width: sheet.width }
  })).toEqual({ rightInset: 2, width: 222 })
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  ))
  await page.screenshot({
    path: evidencePath('T01', 'focus-closeout', 'focus-headless-final.png')
  })
})

test('@editorial-t01 鼠标收起展开入口不出现键盘焦点框', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light', juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
  const collapseBox = (await collapse.boundingBox())!
  await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
  expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
})

test.describe('@editorial-t02 杂志编辑式期号日历单开', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 月份刊头、七列索引、日期状态与翻月换期`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        articles: [
          editorialIssue('2026-08-31'),
          editorialIssue('2026-08-28'),
          editorialIssue('2026-08-27'),
          editorialIssue('2026-08-26'),
          editorialIssue('2026-09-02')
        ],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: false },
            calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
      const scroller = reader.locator('.view-scroll')

      await expect(calendar.getByText('ISSUE INDEX', { exact: true })).toHaveCSS(
        'color', themeMode === 'dark' ? 'rgb(139, 133, 119)' : 'rgb(110, 106, 94)'
      )
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(0)
      const weekdays = calendar.locator('span').filter({ hasText: /^[一二三四五六日]$/ })
      await expect(weekdays).toHaveText(['一', '二', '三', '四', '五', '六', '日'])
      await expect(calendar.getByText('ISSUE INDEX', { exact: true })).toBeVisible()
      await expect(calendar.getByText('ISSUE INDEX', { exact: true }).locator('i')).toHaveCount(1)
      const legendStyle = await calendar.locator('.issue-calendar-editorial-legend').evaluate((node) => {
        const style = getComputedStyle(node)
        return { borderBottomWidth: style.borderBottomWidth, textDecorationLine: style.textDecorationLine }
      })
      expect(legendStyle, 'A 的 ISSUE INDEX 本身没有下划线').toEqual({
        borderBottomWidth: '0px',
        textDecorationLine: 'none'
      })
      const weekdayStyle = await weekdays.first().evaluate((node) => {
        const style = getComputedStyle(node)
        return {
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight
        }
      })
      expect(weekdayStyle).toMatchObject({ fontSize: '9px', fontWeight: '600', lineHeight: '9px' })
      expect(weekdayStyle.fontFamily, '星期沿用 A 的字族而非通用标签字族').toContain('Helvetica Neue')
      expect(weekdayStyle.fontFamily).toContain('Arial')
      expect(weekdayStyle.fontFamily, '星期须显式命中 A 的 Windows 中文平台字族').toContain(
        'Microsoft YaHei'
      )
      expect(weekdayStyle.fontFamily).not.toContain('Noto Sans SC')
      const weekdayFonts = await getPlatformFontsForSelector(
        page,
        '.issue-widget-editorial .issue-calendar-editorial-week span'
      )
      expect(weekdayFonts.reduce((count, font) => count + font.glyphCount, 0)).toBeGreaterThan(0)
      expect(weekdayFonts, '星期实际平台字形应与原型 A 一致').toContainEqual(
        expect.objectContaining({
          familyName: 'Microsoft YaHei',
          postScriptName: 'MicrosoftYaHei-Bold',
          isCustomFont: false
        })
      )
      const monthFonts = await getPlatformFontsForSelector(
        page,
        '.issue-widget-editorial .issue-calendar-editorial-number'
      )
      expect(monthFonts.reduce((count, font) => count + font.glyphCount, 0)).toBeGreaterThan(0)
      expect(monthFonts, '月份实际平台字形应与原型 A 一致').toContainEqual(
        expect.objectContaining({
          familyName: 'Noto Serif SC',
          postScriptName: 'Noto-Serif-SC',
          isCustomFont: false
        })
      )
      const monthTypography = await calendar.evaluate((root) => {
        const number = root.querySelector<HTMLElement>('.issue-calendar-editorial-number')!
        const slash = root.querySelector<SVGElement>('.issue-calendar-editorial-slash')!
        const numberStyle = getComputedStyle(number)
        const numberBox = number.getBoundingClientRect()
        const slashBox = slash.getBoundingClientRect()
        return {
          fontStyle: numberStyle.fontStyle,
          fontSynthesis: numberStyle.fontSynthesis,
          fontSize: numberStyle.fontSize,
          lineHeight: numberStyle.lineHeight,
          letterSpacing: numberStyle.letterSpacing,
          numberWidth: numberBox.width,
          numberHeight: numberBox.height,
          slashWidth: slashBox.width,
          slashHeight: slashBox.height,
          slashPath: slash.querySelector('path')?.getAttribute('d') ?? null
        }
      })
      expect(monthTypography).toMatchObject({
        fontStyle: 'italic',
        fontSynthesis: 'none',
        fontSize: '38px',
        lineHeight: '34.2px',
        slashWidth: 8,
        slashHeight: 26,
        slashPath: 'M9 0h1L1 26H0Z'
      })
      expect(monthTypography.numberWidth).toBeCloseTo(37.06, 1)
      expect(monthTypography.numberHeight).toBeCloseTo(34.19, 1)
      expect(Number.parseFloat(monthTypography.letterSpacing)).toBeCloseTo(-2.66, 1)
      await expect(calendar.getByText('AUGUST', { exact: true })).toBeVisible()
      await expect(calendar.getByText('2026', { exact: true })).toBeVisible()
      await expect(calendar.locator('[aria-live="polite"]').getByText('2026年8月', { exact: true })).toBeAttached()

      const previous = calendar.getByRole('button', { name: '上个月' })
      const next = calendar.getByRole('button', { name: '下个月' })
      await expect(previous).toBeDisabled()
      await expect(next).toBeEnabled()
      const current = calendar.getByRole('button', { name: '2026年8月31日', exact: true })
      const blank = calendar.getByTitle('2026年8月29日 · 无期号')
      await expect(blank).toHaveCount(1)
      await expect(blank).toHaveAccessibleName('2026年8月29日，无期号')
      await expect(current).toHaveAttribute('aria-pressed', 'true')
      const today = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      await expect(today).toHaveAttribute('aria-current', 'date')
      await expect(today.locator('[aria-hidden="true"]')).toHaveCount(1)

      await today.evaluate((node) => (node as HTMLElement).focus())
      await expect(today).toBeFocused()
      await page.waitForTimeout(200)
      await expect(current).toHaveAttribute('aria-pressed', 'true')
      const focus = await today.evaluate((node) => {
        const style = getComputedStyle(node)
        const panel = node.closest<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
        const box = node.getBoundingClientRect()
        const view = panel.getBoundingClientRect()
        return {
          outline: style.outlineStyle,
          width: style.outlineWidth,
          gap: style.outlineOffset,
          visible: box.top >= view.top && box.bottom <= view.bottom
        }
      })
      expect(focus.outline).toBe('solid')
      expect(Number.parseFloat(focus.width)).toBeGreaterThanOrEqual(1)
      expect(Number.parseFloat(focus.gap)).toBeGreaterThan(0)
      expect(focus.visible).toBe(true)
      expect(await panel.evaluate((node) => node.scrollLeft)).toBe(0)
      await scroller.evaluate((element) => { element.scrollTop = 220 })
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      await page.mouse.move(10, 10)
      await page.waitForTimeout(100)
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      const collapseForPosition = reader.getByRole('button', { name: '收起阅读小组件' })
      await collapseForPosition.press('Enter')
      const capsuleForPosition = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsuleForPosition).toBeFocused()
      await capsuleForPosition.press('Enter')
      await expect(collapseForPosition).toBeFocused()
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      expect(await panel.evaluate((node) => node.scrollLeft)).toBe(0)

    })
  }

  test('设备月、周日起始与四至六周收边', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-09-02')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'sunday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
    const dayCells = calendar.locator('button[aria-pressed], [title$="无期号"]')
    const saturday = (await readWeekdayBox(calendar, '六'))!
    const augustFirst = (await calendar.getByTitle('2026年8月1日 · 无期号').boundingBox())!
    expect(Math.abs(augustFirst.x + augustFirst.width / 2 - (saturday.x + saturday.width / 2))).toBeLessThan(1)
    expect(augustFirst.y).toBeGreaterThan(saturday.y + 8)
    expect(await dayCells.evaluateAll((nodes) =>
      new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size
    )).toBe(6)
    const today = calendar.locator('[aria-current="date"]')
    await expect(today).toHaveCount(1)
    await expect(today.locator('[aria-hidden="true"]')).toHaveCount(1)

    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(panel.getByRole('group', { name: '期号日历 2026年9月' })).toBeVisible()
    const september = panel.getByRole('group', { name: '期号日历 2026年9月' })
    expect(await september.locator('button[aria-pressed], [title$="无期号"]').evaluateAll((nodes) =>
      new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size
    )).toBe(5)
    await expect(september.getByRole('button', { name: '2026年9月2日', exact: true })).toBeVisible()
    expect(await september.locator('[aria-current="date"]').count()).toBe(0)
    await september.getByRole('button', { name: '上个月' }).click()
    const august = panel.getByRole('group', { name: '期号日历 2026年8月' })
    await expect(august.getByText('本月无期号', { exact: true })).toHaveCount(0)
  })

  test('月份范围跨年、空月与双向翻月', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 0, 2, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'dark', {
      articles: [editorialIssue('2025-12-31')],
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'editorial',
        juyaDarkStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'sunday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    let calendar = panel.getByRole('group', { name: '期号日历 2025年12月' })
    await expect(calendar.getByText('DECEMBER', { exact: true })).toBeVisible()
    await expect(calendar.getByText('2025', { exact: true })).toBeVisible()
    await expect(calendar.getByText('本月无期号', { exact: true })).toHaveCount(0)
    await expect(calendar.getByRole('button', { name: '2025年12月31日', exact: true })).toBeVisible()
    await expect(calendar.getByRole('button', { name: '上个月' })).toBeDisabled()
    await expect(calendar.getByRole('button', { name: '下个月' })).toBeEnabled()
  })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 今天无期号、今天与当前重合时的状态叠加`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: false },
            calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
          }
        }
      })
      await openFirstArticle(page)
      const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
      const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
      const today = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      await expect(today).toHaveAttribute('aria-current', 'date')
      await expect(today).toHaveAttribute('aria-pressed', 'true')
      const combined = await today.evaluate((node) => {
        const marker = node.querySelector<HTMLElement>('[aria-hidden="true"]')!
        const nodeStyle = getComputedStyle(node)
        const markerStyle = getComputedStyle(marker)
        const nodeBox = node.getBoundingClientRect()
        const markerBox = marker.getBoundingClientRect()
        return {
          markerCount: node.querySelectorAll('[aria-hidden="true"]').length,
          background: nodeStyle.backgroundColor,
          color: nodeStyle.color,
          foreground: markerStyle.backgroundColor,
          markerInside: markerBox.left >= nodeBox.left && markerBox.right <= nodeBox.right,
          markerGap: markerBox.top - nodeBox.bottom
        }
      })
      expect(combined.markerCount).toBe(1)
      expect(combined.background).not.toBe('rgba(0, 0, 0, 0)')
      expect(combined.markerInside).toBe(true)

      const blankToday = calendar.getByTitle('2026年8月29日 · 无期号')
      await expect(blankToday).not.toHaveAttribute('aria-current', 'date')

      await page.clock.setSystemTime(new Date(2026, 7, 29, 13, 4, 5))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(today).not.toHaveAttribute('aria-current', 'date')
      await expect(blankToday).toHaveAttribute('aria-current', 'date')
      expect(await blankToday.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
      await expect(today.locator('[aria-hidden="true"]')).toHaveCount(0)
      await expect(blankToday.locator('[aria-hidden="true"]')).toHaveCount(1)
    })
  }

  test('今天无期号、当前期中位置与同月空月保留各自语义', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2027, 0, 2, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'dark', {
      articles: [editorialIssue('2026-12-31')],
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'editorial',
        juyaDarkStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年12月' })
    const current = calendar.getByRole('button', { name: '2026年12月31日', exact: true })
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).not.toHaveAttribute('aria-current', 'date')
    await calendar.getByRole('button', { name: '下个月' }).click()
    const september = panel.getByRole('group', { name: '期号日历 2027年1月' })
    const emptyNote = september.getByText('本月无期号', { exact: true })
    await expect(emptyNote).toBeVisible()
    const emptyStar = emptyNote.locator('svg')
    await expect(emptyStar.locator('path')).toHaveCount(4)
    await expect(emptyStar).toHaveCSS('color', 'rgb(200, 107, 95)')
    expect((await emptyStar.boundingBox())!.width).toBe(9)
    await expect(september.locator('[aria-current="date"]')).toHaveCount(1)
    const today = september.getByTitle('2027年1月2日 · 无期号')
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today.locator('[aria-hidden="true"]')).toHaveCount(1)
    expect(await today.evaluate((node) => node.tagName)).toBe('SPAN')
    await september.getByRole('button', { name: '上个月' }).click()
    await expect(calendar).toBeVisible()

    const currentBox = (await current.boundingBox())!
    expect(currentBox.width).toBeGreaterThan(20)
  })
})

test('@editorial-t03 三档胶囊按启用组合显示微型书眉与月历', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  const combinations = [
    { clock: true, calendar: true, width: 72 },
    { clock: true, calendar: false, width: 52 },
    { clock: false, calendar: true, width: 28 }
  ]

  for (const combination of combinations) {
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: combination.clock },
          calendar: { ...widgets.calendar, enabled: combination.calendar }
        }
      }
    })
    await openFirstArticle(page)
    await panelCollapse(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    await expectVisualsStable(capsule)

    const paper = await capsule.evaluate((button) => {
      const box = button.getBoundingClientRect()
      const style = getComputedStyle(button)
      const [line, corner] = [...button.querySelectorAll<HTMLElement>(':scope > i')]
      const mini = button.querySelector<HTMLElement>('time > span[aria-hidden="true"]')
      return {
        width: box.width,
        height: box.height,
        ariaLabel: button.getAttribute('aria-label'),
        title: button.getAttribute('title'),
        focusOutline: style.outlineStyle,
        radius: style.borderTopLeftRadius,
        shadow: style.boxShadow,
        scrollbarOutline: getComputedStyle(button.closest('.reading-stage')!.querySelector('.view-scroll')!, '::-webkit-scrollbar').outlineStyle,
        lineHeight: line ? getComputedStyle(line).height : null,
        cornerWidth: corner ? getComputedStyle(corner).width : null,
        miniFontSize: mini ? getComputedStyle(mini).fontSize : null,
        miniColor: mini ? getComputedStyle(mini).color : null,
        iconWidths: [...button.querySelectorAll<SVGElement>('svg')]
          .map((node) => Math.round(node.getBoundingClientRect().width)),
        markFills: [...button.querySelectorAll<SVGRectElement>('.issue-widget-editorial-calendar-mark rect')]
          .map((rect) => getComputedStyle(rect).fill)
      }
    })
    expect(paper.width).toBe(combination.width)
    expect(paper.height).toBe(28)
    expect(paper.ariaLabel).toBe('展开阅读小组件')
    expect(paper.title).toBe(combination.clock && combination.calendar
      ? '展开本地时钟和期号日历'
      : combination.clock ? '展开本地时钟' : '展开期号日历')
    expect(paper.radius).toBe('1px')
    expect(paper.shadow).toMatch(/^rgb\([^)]*\) 2px 0px 0px 0px inset/)
    expect(paper.shadow).toContain('0px 2px 5px')
    expect(paper.scrollbarOutline).toBe('none')
    expect(paper.lineHeight, '胶囊双线应由两条相邻 1px 红线组成').toBe('2px')
    expect(paper.cornerWidth).toBe('5px')
    expect(paper.miniFontSize).toBe(combination.clock ? '13px' : null)
    expect(paper.miniColor).toBe(combination.clock ? 'rgb(20, 18, 14)' : null)
    expect(paper.iconWidths).toEqual(combination.clock && combination.calendar
      ? [4, 12]
      : combination.clock ? [6] : [12])
    expect(paper.markFills, '日历图标九格与原型 A 一致').toHaveLength(combination.calendar ? 9 : 0)
    if (combination.calendar) {
      expect(paper.markFills[4], '原型 A 的 var(--red) 未定义，中心格随根 svg 默认渲染为黑色').toBe('rgb(0, 0, 0)')
      expect(paper.markFills.filter((_, index) => index !== 4)).toEqual(Array(8).fill('rgb(20, 18, 14)'))
    }
  }

  await loadApp(page, 'default', {
    settings: {
      themeMode: 'dark',
      juyaLightStyleId: 'editorial',
      juyaDarkStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: widgets
    }
  })
  await openFirstArticle(page)
  await panelCollapse(page)
  const darkCapsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(darkCapsule).toBeVisible()
  const darkMarkFills = await darkCapsule.evaluate((button) => (
    [...button.querySelectorAll<SVGRectElement>('.issue-widget-editorial-calendar-mark rect')]
      .map((rect) => getComputedStyle(rect).fill)
  ))
  expect(darkMarkFills).toHaveLength(9)
  expect(darkMarkFills[4], '暗侧中心格同样保持原型 A 的黑色').toBe('rgb(0, 0, 0)')
  expect(darkMarkFills.filter((_, index) => index !== 4)).toEqual(Array(8).fill('rgb(237, 232, 221)'))
})

test('@editorial-t03 鼠标移入回退、按压不移动、键盘与减少动态效果仍可开合', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'dark',
      juyaLightStyleId: 'editorial',
      juyaDarkStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: widgets
    }
  })
  await openFirstArticle(page)
  await expect(activeTab(page).getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  const collapse = activeTab(page).getByRole('button', { name: '收起阅读小组件' })
  await collapse.click()
  const reader = activeTab(page)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
  await expect(capsule).toBeVisible()
  const secondLineWidth = () => capsule.evaluate((node) => {
    const line = node.querySelector<HTMLElement>(':scope > i')!
    return Number.parseFloat(getComputedStyle(line, '::after').width)
  })
  const initial = await secondLineWidth()
  expect(initial).toBe(5)
  const box = (await capsule.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(secondLineWidth).toBeCloseTo(3.4, 1)
  await page.mouse.move(10, 400)
  await expect.poll(secondLineWidth).toBe(5)
  await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')

  const shadow = await capsule.evaluate((node) => getComputedStyle(node).boxShadow)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(150)
  expect(await secondLineWidth()).toBeCloseTo(3.4, 1)
  expect(await capsule.evaluate((node) => getComputedStyle(node).transform)).toBe('none')
  expect(await capsule.evaluate((node) => getComputedStyle(node).boxShadow)).toBe(shadow)
  await page.mouse.up()
  await expect(panel).toHaveCount(1)
  await expectEditorialOpen(reader)
  const panelShadow = () => panel.evaluate((node) => getComputedStyle(node).boxShadow)
  expect(await panelShadow()).toBe('none')
  const panelBox = (await panel.boundingBox())!
  await page.mouse.move(panelBox.x + 8, panelBox.y + 100)
  await page.waitForTimeout(220)
  expect(await panelShadow()).toBe('none')

  await collapse.press('Enter')
  await expect(capsule).toBeFocused()
  expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle))
    .toBe('solid')
  expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
    .toBe('rgb(208, 138, 125)')
  expect(await capsule.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe('2px')
  expect(await capsule.evaluate((node) => getComputedStyle(node).animationName)).toBe('none')
  await capsule.press('Space')
  await expectEditorialOpen(reader)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reducedCollapse = activeTab(page).getByRole('button', { name: '收起阅读小组件' })
  await reducedCollapse.press('Enter')
  const reducedCapsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(reducedCapsule).toBeFocused()
  await expect(reducedCapsule).toHaveCSS('transition-duration', '0s')
  const reducedBox = (await reducedCapsule.boundingBox())!
  await page.mouse.move(reducedBox.x + reducedBox.width / 2, reducedBox.y + reducedBox.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(150)
  expect(await reducedCapsule.evaluate((node) => getComputedStyle(node).transform)).toBe('none')
  expect(await reducedCapsule.evaluate((node) => {
    const corner = [...node.querySelectorAll<HTMLElement>(':scope > i')][1]!
    return getComputedStyle(corner).transform
  })).toBe('none')
  await page.mouse.up()
  await expectEditorialOpen(activeTab(page))
})

test('@editorial-t03 全关不出现胶囊，恢复后保留三种组合', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: { ...widgets, enabled: true }
    }
  })
  await openFirstArticle(page)
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  await openSettings(page)
  await page.getByRole('switch', { name: '启用阅读小组件' }).uncheck()
  await settingsTab.click()
  const reader = activeTab(page)
  await expect(widgetPanel(reader, true)).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  await openSettings(page)
  await page.getByRole('switch', { name: '启用阅读小组件' }).check()
  await settingsTab.click()
  await expectEditorialOpen(reader)
  const config = await page.evaluate(() =>
    (window as unknown as { __stubCalls: Array<[string, { readingWidgets?: typeof widgets }]> }).__stubCalls
      .filter(([kind]) => kind === 'settingsSet')
      .map(([, patch]) => patch.readingWidgets?.enabled)
      .filter((value): value is boolean => typeof value === 'boolean')
  )
  expect(config).toEqual([false, true])
})

test.describe('@editorial-t03 亮暗开合序列', () => {
  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 同一入口连续收起、反向、失焦与键盘打开`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: false,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      await expectEditorialClosed(reader)
      await capsule.click()
      await expectEditorialOpen(reader)
      await expect(capsule).toBeHidden()
      await collapse.press('Enter')
      await expectEditorialClosed(reader)
      await expect(capsule).toBeFocused()
      await capsule.press('Enter')
      await expectEditorialOpen(reader)
      await expect(collapse).toBeFocused()
      await collapse.press('Space')
      await expectEditorialClosed(reader)
      await expect(capsule).toBeFocused()
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.screenshot({
        path: evidencePath('T03', `e2e-sequence-${themeMode}.png`)
      })
    })
  }
})

test.describe('@editorial-t04 双开共享刊纸', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 时钟与索引共享左版心，单开切换无残留`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const readout = clock.getByRole('time')
      const weekStart = calendar.locator('span').filter({ hasText: /^一$/ })
      const geometry = () => readEditorialLayout(page)

      await expectEditorialOpen(reader)
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      const saturday = (await readWeekdayBox(calendar, '六'))!
      const both = await geometry()
      expect(both.divider, JSON.stringify(both)).not.toBeNull()
      expect(both.residualLines, JSON.stringify(both)).toEqual([])
      expect(both.divider!.lines.length).toBeGreaterThanOrEqual(1)
      for (const line of both.divider!.lines) {
        expect(line.width).toBeGreaterThan(100)
        expect(line.height).toBeGreaterThan(0.5)
        expect(line.height).toBeLessThanOrEqual(3)
        expect(line.top).toBeGreaterThanOrEqual(both.clock!.bottom - 3)
        expect(line.bottom).toBeLessThanOrEqual(both.calendar!.top)
      }
      expect(both.calendar!.top).toBeGreaterThan(both.digits!.bottom)
      expect(both.calendar!.top).toBeCloseTo(both.clock!.bottom + 12, 0)
      expect(both.month!.left).toBeCloseTo(both.digits!.left, 5)
      expect(both.week!.left).toBeCloseTo(both.grid!.left, 0)
      expect(both.week!.right).toBeCloseTo(both.grid!.right, 0)
      expect(both.firstDay!.left).toBeGreaterThan(saturday.x)
      expect(both.firstDay!.right).toBeLessThanOrEqual(both.week!.right + 0.5)
      expect(both.scrollHeight).toBeLessThanOrEqual(both.clientHeight)
      expect(both.scrollWidth).toBeLessThanOrEqual(both.clientWidth)
      expect(both.calendar!.right).toBeLessThanOrEqual(both.paper!.right)
      expect(both.paper!.height).toBeLessThanOrEqual(720)
      expect(both.content, '198px 内宽与 3px 稳定滚动槽须同时成立').toMatchObject({
        width: 198,
        gutter: 3,
        scrollbarGutter: 'stable'
      })
      await reader.screenshot({ path: evidencePath('T04', `e2e-both-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '期号日历', exact: true }).uncheck()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(calendar).toHaveCount(0)
      await expect(clock).toBeVisible()
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      const clockOnly = await geometry()
      expect(clockOnly.divider).toBeNull()
      expect(clockOnly.residualLines, JSON.stringify(clockOnly)).toEqual([])
      expect(clockOnly.paper!.height).toBeLessThan(both.paper!.height)
      expect(clockOnly.content).toEqual(both.content)
      await reader.screenshot({ path: evidencePath('T04', `e2e-clock-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).uncheck()
      await page.getByRole('switch', { name: '期号日历', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(clock).toHaveCount(0)
      await expect(calendar).toBeVisible()
      await expect(weekStart).toHaveText('一')
      await expect(calendar.locator('button[aria-pressed], [title$="无期号"]')).toHaveCount(31)
      const calendarOnly = await geometry()
      expect(calendarOnly.divider).toBeNull()
      expect(calendarOnly.residualLines, JSON.stringify(calendarOnly)).toEqual([])
      expect(calendarOnly.paper!.height).toBeLessThan(both.paper!.height)
      expect(calendarOnly.content).toEqual(both.content)
      await reader.screenshot({ path: evidencePath('T04', `e2e-calendar-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      const bothAgain = await geometry()
      expect(bothAgain.divider, JSON.stringify(bothAgain)).not.toBeNull()
      expect(bothAgain.residualLines, JSON.stringify(bothAgain)).toEqual([])
      expect(bothAgain.divider!.lines.length).toBeGreaterThanOrEqual(1)
      for (const line of bothAgain.divider!.lines) {
        expect(line.width).toBeGreaterThan(100)
        expect(line.height).toBeGreaterThan(0.5)
        expect(line.height).toBeLessThanOrEqual(3)
        expect(line.top).toBeGreaterThanOrEqual(bothAgain.clock!.bottom - 3)
        expect(line.bottom).toBeLessThanOrEqual(bothAgain.calendar!.top)
      }
      expect(bothAgain.calendar!.top).toBeGreaterThan(bothAgain.digits!.bottom)
      expect(bothAgain.calendar!.top).toBeCloseTo(bothAgain.clock!.bottom + 12, 0)
      await expect(panel.getByRole('group', { name: '阅读小组件', exact: true })).toHaveCount(0)
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(1)
      await expect(calendar.getByTitle(/2026年8月31日/)).toBeVisible()
    })
  }
})

test.describe('@editorial-t05 刊纸开合', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('滚动口临时收窄继承通用判定，恢复宽窗后保持偏好与正文滚动位置', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = capsuleButton(reader)
    await expectEditorialClosed(reader)
    const preferenceWrites = (): Promise<boolean[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
          .filter(([kind]) => kind === 'settingsSet')
          .map(([, patch]) => patch.issueWidgetExpanded)
          .filter((value): value is boolean => typeof value === 'boolean')
      )
    await page.evaluate(() => {
      (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
    })
    const stageWidth = await reader.evaluate((reader) => reader.querySelector<HTMLElement>('.reading-stage')!.getBoundingClientRect().width)
    await reader.evaluate((reader) => {
      const view = reader.querySelector<HTMLElement>('.view-scroll')!
      view.style.width = '0px'
      view.style.flex = 'none'
    })
    await page.waitForTimeout(30)
    await capsule.click()
    await expectEditorialOpen(reader)
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    await reader.evaluate((reader) => reader.querySelector<HTMLElement>('.view-scroll')!.style.setProperty('width', `${reader.querySelector<HTMLElement>('.reading-stage')!.getBoundingClientRect().width}px`))
    await page.waitForTimeout(30)
    await reader.evaluate((reader) => {
      const view = reader.querySelector<HTMLElement>('.view-scroll')!
      view.style.removeProperty('width')
      view.style.removeProperty('flex')
    })
    await page.waitForTimeout(30)
    await expectEditorialClosed(reader)
    expect(await preferenceWrites(), '零宽临时展开与恢复不得改写宽窗偏好').toEqual([])
    await reader.evaluate((reader) => {
      reader.querySelector<HTMLElement>('.view-scroll')!.scrollTop = 220
    })
    await expect.poll(() => reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(220)
    await capsule.click()
    await expectEditorialOpen(reader)
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    expect(stageWidth).toBeGreaterThan(1000)
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expect.poll(() => reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(220)
    await expect.poll(preferenceWrites).toEqual([true])
  })

  test('整纸随内容缩放，不把根容器当正文列', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    for (const uiZoom of [1, 1.2, 2] as const) {
      await loadApp(page, 'default', {
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          uiZoom,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const capsule = capsuleButton(reader)
      const measurement = () => panel.evaluate((panel) => {
        const root = panel.parentElement as HTMLElement
        const column = root.closest('.reading-stage')!.querySelector<HTMLElement>('.juya-issue')!
        const view = root.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
        const zoomLayer = column.closest<HTMLElement>('[style]')!
        return {
          zoom: zoomLayer.style.zoom || '1',
          rootWidth: root.offsetWidth,
          paperWidth: panel.offsetWidth,
          paperRight: panel.getBoundingClientRect().right,
          rootRight: root.getBoundingClientRect().right,
          columnRight: column.getBoundingClientRect().right,
          viewRight: view.getBoundingClientRect().right
        }
      })
      expect(Number((await measurement()).zoom)).toBe(uiZoom)
      const layout = await measurement()
      const expanded = await panel.isVisible()
      if (uiZoom === 1) expect(expanded, JSON.stringify(layout)).toBe(true)
      if (!expanded) {
        await expect(capsule).toBeVisible()
      } else {
        await expect(panel).toBeVisible()
        await expect.poll(async () => (await measurement()).rootWidth).toBeCloseTo(224, 0)
        expect(layout.paperRight - layout.rootRight, JSON.stringify(layout)).toBeCloseTo(0, 0)
        expect(layout.paperRight - layout.viewRight, JSON.stringify(layout)).toBeLessThanOrEqual(0)
        expect(layout.paperRight).toBeGreaterThan(layout.columnRight)
        await expect(panel.getByRole('group', { name: '期号日历 2026年8月' })).toBeVisible()
        expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      }
    }
  })

  test('指针展开与收起保留完整刊纸，首帧不显示键盘焦点', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const foldBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
    await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
    const capsuleBox = (await capsule.boundingBox())!
    const geometry = () => panel.evaluate((node) => {
      const root = node.parentElement!
      const box = node.getBoundingClientRect()
      return {
        rootWidth: root.getBoundingClientRect().width,
        paperWidth: box.width,
        focusVisible: document.activeElement?.matches(':focus-visible') ?? false
      }
    })
    await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
    await page.waitForTimeout(32)
    const firstFrame = await geometry()
    expect(firstFrame.focusVisible).toBe(false)
    expect(firstFrame.rootWidth).toBeCloseTo(224, 0)
    expect(firstFrame.paperWidth).toBeGreaterThan(100)
    await page.waitForTimeout(240)
    expect((await geometry()).paperWidth).toBeCloseTo(224, 0)
  })

  test('固定入口连续反向，最终服从最后一次输入', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const foldBox = (await collapse.boundingBox())!
    await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
    await expectEditorialExpanded(reader, false)
    const box = await capsule.boundingBox()
    if (!box) throw new Error('Missing capsule')
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(55)
    await page.mouse.click(point.x, point.y)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toHaveCSS('visibility', 'hidden')
    await expect(capsule).toBeFocused()
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(collapse).toBeFocused()
    await page.waitForTimeout(240)
    expect(await panel.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(224, 0)
    await expect(capsule).toBeHidden()
  })

  test('展开中途反向点击固定入口，纸面从当前画面接续收起', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const capsuleBox = (await capsule.boundingBox())!
    const clickPoint = { x: capsuleBox.x + capsuleBox.width / 2, y: capsuleBox.y + capsuleBox.height / 2 }
    await page.mouse.click(clickPoint.x, clickPoint.y)
    await expectEditorialExpanded(reader, true)
    await page.mouse.click(clickPoint.x, clickPoint.y)
    await expectEditorialExpanded(reader, false)
    await expect(capsule).toBeVisible()
    await expect(panel).toHaveCSS('visibility', 'hidden')
    await expectVisualsStable(capsule, 200)
  })

  test('鼠标收起过程中刊纸保持当前布局，完成后再承接胶囊', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const openHeight = (await panel.boundingBox())!.height
    const collapseBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
    await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
    await expectEditorialExpanded(reader, false)
    const closingHeight = (await panel.boundingBox())!.height
    expect(closingHeight, `${openHeight} -> ${closingHeight}`).toBeGreaterThan(100)
    await expect(panel).toHaveCSS('visibility', 'hidden')
    await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
  })

  test('收起后立即反向，纸面与胶囊从当前画面接续', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const paper = () => panel.evaluate((node) => {
      const style = getComputedStyle(node)
      const values = style.clipPath === 'none'
        ? [0, 0, 0, 0]
        : [...style.clipPath.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
      return {
        visibility: style.visibility,
        opacity: Number.parseFloat(style.opacity),
        transform: style.transform,
        clipBottom: values[2] ?? 0,
        clipLeft: values[3] ?? 0
      }
    })
    await reader.getByRole('button', { name: '收起阅读小组件' }).click()
    await page.waitForTimeout(48)
    const closing = await paper()
    expect(closing.visibility).toBe('visible')
    expect(closing.transform, '收起不得缩放整张纸面或文字').toBe('none')
    expect(closing.opacity).toBeLessThan(0.99)
    expect(closing.opacity).toBeGreaterThan(0)
    expect(closing.clipBottom).toBeGreaterThan(0)
    expect(closing.clipLeft).toBeGreaterThan(0)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const box = (await capsule.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expectEditorialExpanded(reader, true)
    await expect.poll(async () => {
      const reopening = await paper()
      return reopening.visibility === 'visible' &&
        reopening.transform === 'none' &&
        reopening.opacity > closing.opacity &&
        reopening.clipBottom < closing.clipBottom &&
        reopening.clipBottom > 0 &&
        reopening.clipLeft < closing.clipLeft &&
        reopening.clipLeft > 0
    }, { intervals: [5, 10, 15, 20, 25], timeout: 1_000 }).toBe(true)
    await expect.poll(async () => (await paper()).opacity).toBeCloseTo(1, 2)
    await expect.poll(async () => (await paper()).clipLeft).toBeCloseTo(0, 0)
    await expect.poll(async () => (await paper()).clipBottom).toBeCloseTo(0, 0)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    await expect(capsule).toBeHidden()
  })

  test('胶囊移出后第二线从悬停值恢复', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const capsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    const ruleWidth = () => capsule.evaluate((node) => {
      const line = node.querySelector<HTMLElement>(':scope > i')!
      return Number.parseFloat(getComputedStyle(line, '::after').width)
    })
    await expect.poll(ruleWidth).toBe(5)
    const box = (await capsule.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect.poll(ruleWidth).toBeCloseTo(3.4, 1)
    await page.mouse.move(10, 400)
    await expect.poll(ruleWidth, { timeout: 2_000 }).toBe(5)
  })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 鼠标收起中失焦后首次键盘进入胶囊显示焦点框，动画结束不滞留纸框`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      await waitForEditorialPanelOpen(page)
      const hitProbe = await installEditorialHitProbe(page, panel)
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      const collapseBox = (await collapse.boundingBox())!
      await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toBeVisible()
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
      await capsule.evaluate((node) => (node as HTMLButtonElement).blur())
      await focusCapsuleWithKeyboard(page, capsule)
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      const effectiveOpacity = await capsule.evaluate((node) => {
        let opacity = 1
        for (let current: Element | null = node; current; current = current.parentElement) {
          opacity *= Number.parseFloat(getComputedStyle(current).opacity)
        }
        return opacity
      })
      expect(effectiveOpacity, '键盘焦点进入胶囊后须立即完全可见').toBe(1)
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await readEditorialRootBox(reader)).height).toBeLessThan(40)
      await expect.poll(async () => (await capsule.boundingBox())?.height ?? 0).toBeLessThan(40)
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expectCollapsedEditorialHitProbe(page, hitProbe)
    })

    test(`${themeMode} 减少动态效果时鼠标收起后键盘进入立即显示焦点框`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      await waitForEditorialPanelOpen(page)
      const hitProbe = await installEditorialHitProbe(page, panel)
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      const collapseBox = (await collapse.boundingBox())!
      await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toBeVisible()
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await readEditorialRootBox(reader)).height).toBeLessThan(40)
      await expect.poll(async () => (await capsule.boundingBox())?.height ?? 0).toBeLessThan(40)
      await capsule.evaluate((node) => (node as HTMLButtonElement).blur())
      await focusCapsuleWithKeyboard(page, capsule)
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expectCollapsedEditorialHitProbe(page, hitProbe)
    })

    test(`${themeMode} 鼠标收起连续收拢纸面，中途反向从当前画面接续`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      await waitForEditorialPanelOpen(page)
      const paper = () => panel.evaluate((node) => {
        const style = getComputedStyle(node)
        const values = style.clipPath === 'none'
          ? [0, 0, 0, 0]
          : [...style.clipPath.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
        return {
          visibility: style.visibility,
          opacity: Number.parseFloat(style.opacity),
          transform: style.transform,
          clipBottom: values[2] ?? 0,
          clipLeft: values[3] ?? 0
        }
      })
      const foldBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
      await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
      let closing = await paper()
      for (let sample = 0; sample < 20 && !(closing.visibility === 'visible' && closing.opacity < 0.98); sample += 1) {
        await page.waitForTimeout(5)
        closing = await paper()
      }
      expect(closing.visibility).toBe('visible')
      expect(closing.opacity).toBeLessThan(0.98)
      expect(closing.opacity).toBeGreaterThan(0)
      expect(closing.transform, '收起不得缩放整张纸面或文字').toBe('none')
      expect(closing.clipBottom).toBeGreaterThan(0)
      expect(closing.clipLeft).toBeGreaterThan(0)

      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const capsuleBox = (await capsule.boundingBox())!
      await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
      await expectEditorialExpanded(reader, true)
      await expect.poll(async () => {
        const reopening = await paper()
        return reopening.visibility === 'visible' &&
          reopening.transform === 'none' &&
          reopening.opacity > closing.opacity &&
          reopening.clipBottom < closing.clipBottom &&
          reopening.clipLeft < closing.clipLeft
      }, { intervals: [5, 10, 15, 20, 25], timeout: 1_000 }).toBe(true)
      await expect.poll(async () => (await paper()).opacity).toBeCloseTo(1, 2)
      await expect.poll(async () => (await paper()).clipLeft).toBeCloseTo(0, 0)
    })
  }
})

test.describe('@editorial-t06 窄窗、矮窗与阅读环境适配', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('宽窗偏好与窄窗临时展开不串写，正文缩放跨阈值即时恢复', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: widgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const preferenceWrites = (): Promise<boolean[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
          .filter(([kind]) => kind === 'settingsSet')
          .map(([, patch]) => patch.issueWidgetExpanded)
          .filter((value): value is boolean => typeof value === 'boolean')
      )
    const clearCalls = (): Promise<void> =>
      page.evaluate(() => {
        (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
      })

    // 宽窗按偏好常驻，正文列与滚动口之间留出净空，胶囊不参与可见布局。
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    const wide = await readEditorialEnvironment(reader)
    expect(wide.room).toBeGreaterThanOrEqual(264)
    expect(wide.panelWidth).toBe(224)
    expect(wide.panelRight).toBeLessThanOrEqual(wide.viewportWidth + 0.5)
    expect(wide.capsuleVisible).toBe(false)

    // 宽窗主动收起写偏好；切窄后仍尊重已收起的偏好，不自动展开。
    await clearCalls()
    await fold.press('Enter')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect.poll(preferenceWrites).toEqual([false])
    await page.setViewportSize({ width: 1100, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    const narrow = await readEditorialEnvironment(reader)
    expect(narrow.room).toBeLessThan(264)
    expect(narrow.capsuleRight).toBeLessThanOrEqual(narrow.viewportWidth + 0.5)

    // 窄窗临时展开不写偏好，收起后回到宽窗仍保持原来的偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(fold).toBeFocused()
    const temporary = await readEditorialEnvironment(reader)
    expect(temporary.panelLeft).toBeLessThan(temporary.columnRight + 16)
    expect(temporary.panelOverflowX).toBeLessThanOrEqual(0)
    await fold.click()
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
    await page.setViewportSize({ width: 1600, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()

    // 回到宽窗重新展开才写偏好；正文缩放到 200% 自动退为临时，不改偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect.poll(preferenceWrites).toEqual([true])
    await clearCalls()
    for (let step = 0; step < 20; step += 1) await page.getByTitle('放大').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('200%')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    const zoomed = await readEditorialEnvironment(reader)
    expect(zoomed.capsuleLeft).toBeGreaterThanOrEqual(-0.5)
    expect(zoomed.capsuleRight).toBeLessThanOrEqual(zoomed.viewportWidth + 0.5)
    expect(await preferenceWrites(), '缩放触发的自动适配不得改写常驻偏好').toEqual([])

    // 复位到 100% 立即恢复原偏好；窄窗临时展开后放大回宽窗也恢复偏好。
    await page.getByTitle('重置为 100%').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('100%')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
    await page.setViewportSize({ width: 1100, height: 900 })
    await expectEditorialExpanded(reader, false)
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1600, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
  })

  test('窄窗三种退出、当前期不重开与正文链接可操作', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 720 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: widgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const preferenceWrites = (): Promise<boolean[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
          .filter(([kind]) => kind === 'settingsSet')
          .map(([, patch]) => patch.issueWidgetExpanded)
          .filter((value): value is boolean => typeof value === 'boolean')
      )
    const externalCalls = (): Promise<string[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, unknown]> }).__stubCalls
          .filter(([kind]) => kind === 'openExternal')
          .map(([, url]) => String(url))
      )
    const clearCalls = (): Promise<void> =>
      page.evaluate(() => {
        (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
      })

    // 窄窗即使偏好展开也只显示胶囊；隐藏面板不可聚焦、不可点击、不进可访问树。
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(panel).toHaveAttribute('aria-hidden', 'true')
    expect(await panel.evaluate((node) => (node as HTMLElement).inert)).toBe(true)
    await expect(capsule).toBeVisible()
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')
    const hiddenCanFocus = await panel.evaluate((node) => {
      const button = node.querySelector<HTMLButtonElement>('button')
      button?.focus()
      return Boolean(button && document.activeElement === button)
    })
    expect(hiddenCanFocus, '收起后的隐藏面板不能接收焦点').toBe(false)
    expect(await panel.getByRole('button', { name: '下个月' }).count(), '隐藏面板不应出现在可访问树').toBe(0)
    const baseline = await readEditorialEnvironment(reader)

    // 入口临时展开：焦点进入面板，收起键可操作，正文列不跳动。
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('aria-hidden', 'false')
    expect(await panel.evaluate((node) => (node as HTMLElement).inert)).toBe(false)
    await expect(fold).toBeFocused()
    await expect(capsule).toBeHidden()
    const opened = await readEditorialEnvironment(reader)
    expect(opened.columnX).toBeCloseTo(baseline.columnX, 0)
    expect(opened.columnWidth).toBeCloseTo(baseline.columnWidth, 0)
    expect(opened.scrollTop).toBe(baseline.scrollTop)
    expect(opened.panelOverflowX).toBeLessThanOrEqual(0)

    // 退出一：Esc 收回并把焦点交回胶囊，不写偏好。
    await page.keyboard.press('Escape')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeFocused()
    expect(await preferenceWrites()).toEqual([])

    // 退出二：点击外部正文链接收回，同时链接仍然可操作；正文位置不跳动。
    await capsule.press('Enter')
    await expect(panel).toBeVisible()
    const link = reader.locator('a[href="https://example.com/news/1"]').first()
    await expect(link).toBeVisible()
    const linkBox = (await link.boundingBox())!
    const beforeLink = await readEditorialEnvironment(reader)
    expect(linkBox.x, '测试链接应位于面板外侧的正文区').toBeLessThan(beforeLink.panelLeft)
    await clearCalls()
    await link.click()
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect.poll(externalCalls).toContain('https://example.com/news/1')
    expect(await preferenceWrites()).toEqual([])
    const afterOutside = await readEditorialEnvironment(reader)
    expect(afterOutside.columnX).toBeCloseTo(baseline.columnX, 0)
    expect(afterOutside.scrollTop).toBe(baseline.scrollTop)

    // 当前期不重开：点当前期号保持展开，不切换文章。
    await capsule.press('Enter')
    await expect(panel).toBeVisible()
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const currentIssue = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await expect(currentIssue).toHaveAttribute('aria-pressed', 'true')
    await currentIssue.click()
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(page.getByRole('button', { name: '2026-08-28（当前标签）' })).toBeVisible()

    // 退出三：成功换期后收回，焦点回胶囊，且不改写宽窗偏好。
    await clearCalls()
    await calendar.getByRole('button', { name: '2026年8月27日', exact: true }).press('Enter')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-08-27（当前标签）' })).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
  })

  test('极窄窗三档胶囊保持固定点击面积、完整时分与受限悬停红线', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 720 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const combinations = [
      { clock: true, calendar: true, width: 72 },
      { clock: true, calendar: false, width: 52 },
      { clock: false, calendar: true, width: 28 }
    ]

    for (const combination of combinations) {
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28')],
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: combination.clock, hourCycle: '12h', showSeconds: false, showZone: false },
            calendar: { ...widgets.calendar, enabled: combination.calendar }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expectEditorialExpanded(reader, false)
      await expect(capsule).toBeVisible()

      const geometry = await capsule.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const line = button.querySelector<HTMLElement>(':scope > i')
        if (!line) throw new Error('Missing capsule rule')
        const lineBox = line.getBoundingClientRect()
        const parts = [...button.querySelectorAll<HTMLElement>(
          '[aria-hidden="true"], [aria-hidden="true"] *'
        )].filter((part) => part.getBoundingClientRect().width > 1)
        const inside = parts.every((part) => {
          const partBox = part.getBoundingClientRect()
          return partBox.left >= box.left - 0.1 && partBox.right <= box.right + 0.1 &&
            partBox.top >= box.top - 0.1 && partBox.bottom <= box.bottom + 0.1
        })
        return {
          width: box.width,
          height: box.height,
          offsetWidth: button.offsetWidth,
          offsetHeight: button.offsetHeight,
          left: box.left,
          right: box.right,
          clientWidth: button.clientWidth,
          scrollWidth: button.scrollWidth,
          clientHeight: button.clientHeight,
          scrollHeight: button.scrollHeight,
          inside,
          initialRule: Number.parseFloat(getComputedStyle(line, '::after').width),
          ruleInside: lineBox.left >= box.left && lineBox.right <= box.right,
          shadow: getComputedStyle(button).boxShadow
        }
      })
      expect(geometry.width).toBeCloseTo(combination.width, 0)
      expect(geometry.height).toBeCloseTo(28, 0)
      expect(geometry.offsetWidth, '点击面积不随极窄窗收缩').toBe(combination.width)
      expect(geometry.offsetHeight).toBe(28)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth)
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight)
      expect(geometry.inside, '胶囊内时分与装饰均不得裁切').toBe(true)
      expect(geometry.initialRule).toBe(5)
      expect(geometry.ruleInside, '胶囊红线应留在按键框内').toBe(true)
      expect(geometry.left).toBeGreaterThanOrEqual(-0.5)
      expect(geometry.right).toBeLessThanOrEqual(720.5)
      if (combination.clock) {
        await expect(capsule).toHaveAccessibleDescription('01:04 PM')
      }

      // A 的悬停第二线由 5px 缩至约 3.4px；按键面积与静置阴影不变。
      const box = (await capsule.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      const hoverRule = () => capsule.evaluate((button) => {
        const line = button.querySelector<HTMLElement>(':scope > i')!
        const lineBox = line.getBoundingClientRect()
        const box = button.getBoundingClientRect()
        return {
          width: Number.parseFloat(getComputedStyle(line, '::after').width),
          inside: lineBox.left >= box.left && lineBox.right <= box.right,
          shadow: getComputedStyle(button).boxShadow
        }
      })
      await expect.poll(async () => (await hoverRule()).width).toBeCloseTo(3.4, 1)
      expect((await hoverRule()).inside).toBe(true)
      expect((await hoverRule()).shadow).toBe(geometry.shadow)
      await page.mouse.move(10, 400)
      await expect.poll(async () => (await hoverRule()).width).toBeCloseTo(geometry.initialRule, 0)
    }
  })

  test('矮窗先压缩再内部滚动，滚动内容在固定书眉下遮住且末周焦点、翻月与收起可达', async ({ page }) => {
    const openAugust = async (height: number) => {
      await page.setViewportSize({ width: 1600, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-31'), editorialIssue('2026-09-02')],
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: {
            ...widgets,
            calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      await expectEditorialExpanded(reader, true)
      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      return { reader, panel, calendar }
    }

    // 高窗基线：六周月完整排布，记录纵向占幅与七列宽度。
    const tall = await openAugust(900)
    const tallVertical = await readEditorialVerticalFacts(tall.panel)
    const tallGrid = await readEditorialCalendarGrid(tall.calendar)
    expect(tallGrid.rows).toBe(6)
    expect(tallGrid.weekColumns).toBe(7)
    const baselineWidth = tallGrid.gridWidth

    // 520 高：先压缩纵向留白，六周完整落在面板内而不产生内部滚动。
    const medium = await openAugust(520)
    const mediumVertical = await readEditorialVerticalFacts(medium.panel)
    expect(mediumVertical.span, '矮窗应明显压缩纵向留白').toBeLessThanOrEqual(tallVertical.span - 25)
    expect(await readEditorialOverflowingScrollers(medium.panel), '520 高压缩后不应仍需滚动').toHaveLength(0)
    const mediumCover = await readEditorialScrollCover(medium.panel)
    expect(mediumCover.overflowing).toBe(false)
    expect(mediumCover.visible, '520 高无内部滚动时不启用滚动遮罩').toBe(false)
    const mediumGrid = await readEditorialCalendarGrid(medium.calendar)
    expect(mediumGrid.rows).toBe(6)
    expect(mediumGrid.gridWidth).toBeCloseTo(baselineWidth, 1)
    await expect(medium.panel.getByRole('button', { name: '2026年8月31日', exact: true })).toBeInViewport()

    // 480 高：压缩后仍放不下，进入内部纵向滚动；顶栏与收起键固定，七列宽度与高窗一致。
    const short = await openAugust(480)
    const overflowBefore = await readEditorialOverflowingScrollers(short.panel)
    expect(overflowBefore.length, '480 高应有可滚动的内容区').toBeGreaterThan(0)
    const topCover = await readEditorialScrollCover(short.panel)
    expect(topCover.overflowing).toBe(true)
    expect(topCover.scrollTop).toBe(0)
    expect(topCover.visible, '480 高初始顶部保持原型 A 完整书眉').toBe(false)
    const innerScrollbar = await short.panel.evaluate((panel) => {
      const node = [...panel.querySelectorAll<HTMLElement>('*')].find((candidate) => {
        const overflow = getComputedStyle(candidate).overflowY
        return ['auto', 'scroll'].includes(overflow) && candidate.scrollHeight > candidate.clientHeight + 0.5
      })!
      const style = getComputedStyle(node, '::-webkit-scrollbar')
      return {
        width: style.width,
        height: style.height,
        gutter: node.offsetWidth - node.clientWidth
      }
    })
    expect(innerScrollbar.width, '内层滚动槽应为细窄 3px，而非全局 8px').toBe('3px')
    expect(innerScrollbar.height).toBe('0px')
    expect(innerScrollbar.gutter, '细窄滚动槽不得挤占七列').toBeLessThanOrEqual(4)
    const shortGrid = await readEditorialCalendarGrid(short.calendar)
    expect(shortGrid.rows).toBe(6)
    expect(shortGrid.gridWidth, '出现滚动后七列宽度不得挤动').toBeCloseTo(baselineWidth, 1)
    const headerBefore = await readEditorialPinnedTop(short.panel)
    const lastKey = short.calendar.getByRole('button', { name: '2026年8月31日', exact: true })
    const collapse = short.panel.getByRole('button', { name: '收起阅读小组件' })

    // 真实键盘走到六周月末：焦点环整圈落在面板可视区内，顶栏与收起键不随滚动移走。
    await collapse.focus()
    for (let step = 0; step < 28; step += 1) {
      await page.keyboard.press('Tab')
      if (await lastKey.evaluate((node) => node === document.activeElement)) break
    }
    await expect(lastKey).toBeFocused()
    expect(await lastKey.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
    const ringFit = await readEditorialFocusRingFit(lastKey)
    expect(ringFit.inside).toEqual({ left: true, right: true, top: true, bottom: true })
    expect(ringFit.gapBottom).toBeGreaterThanOrEqual(0)
    await expect.poll(async () => (await readEditorialScrollCover(short.panel)).visible).toBe(true)
    const scrolledCover = await readEditorialScrollCover(short.panel)
    expect(scrolledCover.scrollTop).toBeGreaterThan(0)
    expect(scrolledCover.visible, '内部滚动后应在固定双线下遮住滚动内容').toBe(true)
    expect(scrolledCover.guard.position).toBe('sticky')
    expect(scrolledCover.guard.top, '粘性遮罩须贴齐滚动视口顶部，不能落在内边距内').toBeCloseTo(-scrolledCover.paddingTop, 1)
    expect(scrolledCover.guard.height).toBeGreaterThanOrEqual(scrolledCover.ruleBottomOffset - 0.5)
    expect(scrolledCover.guard.backgroundColor).toBe(scrolledCover.surfaceBackground)
    expect(scrolledCover.guard.zIndex).toBeGreaterThan(0)
    expect(scrolledCover.guard.zIndex).toBeLessThan(scrolledCover.ruleZIndex)
    expect(scrolledCover.guard.zIndex).toBeLessThan(scrolledCover.foldZIndex)
    expect(scrolledCover.guard.pointerEvents).toBe('none')
    const headerAfter = await readEditorialPinnedTop(short.panel)
    expect(headerAfter.headerTop).toBeCloseTo(headerBefore.headerTop, 1)
    expect(headerAfter.headerTop).toBeGreaterThanOrEqual(headerBefore.panelTop - 0.5)
    expect(headerAfter.foldTop).toBeCloseTo(headerBefore.foldTop, 1)
    expect(headerAfter.foldBottom).toBeLessThanOrEqual(headerAfter.panelBottom + 0.5)
    await expect(collapse).toBeInViewport({ ratio: 1 })

    const paperScroll = () => short.panel.evaluate((node) => node.scrollTop)
    const bodyScroll = () => readEditorialContentScroll(short.panel)
    await short.reader.locator('.view-scroll').evaluate((node) => { node.scrollTop = 180 })
    await expect.poll(() => short.reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(180)
    await expect.poll(bodyScroll).toBeGreaterThan(0)
    await collapse.press('Enter')
    const shortCapsule = short.reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(shortCapsule).toBeVisible()
    await shortCapsule.press('Enter')
    await expect(short.panel.getByRole('button', { name: '收起阅读小组件' })).toBeFocused()
    await expect.poll(bodyScroll).toBe(0)
    expect(await paperScroll()).toBe(0)
    expect(await short.reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(180)
    await expect.poll(async () => (await readEditorialScrollCover(short.panel)).visible).toBe(false)
    const reopenedCover = await readEditorialScrollCover(short.panel)
    expect(reopenedCover.scrollTop).toBe(0)
    expect(reopenedCover.visible, '收起再展开复位顶部后不保留滚动遮罩').toBe(false)
    const reopenedGrid = await readEditorialCalendarGrid(short.calendar)
    expect(reopenedGrid.rows).toBe(6)
    expect(reopenedGrid.gridWidth).toBeCloseTo(baselineWidth, 1)
    const headerReopened = await readEditorialPinnedTop(short.panel)
    expect(headerReopened.headerTop).toBeCloseTo(headerBefore.headerTop, 1)
    expect(headerReopened.foldTop).toBeCloseTo(headerBefore.foldTop, 1)

    // 翻月操作仍可到达：滚动回顶部点击下个月，五周月仍保持七列宽度不跳。
    const next = short.calendar.getByRole('button', { name: '下个月' })
    await next.scrollIntoViewIfNeeded()
    await expect(next).toBeInViewport({ ratio: 1 })
    await next.focus()
    const navFocus = await next.evaluate((node) => {
      const style = getComputedStyle(node)
      return {
        visible: node.matches(':focus-visible'),
        style: style.outlineStyle,
        color: style.outlineColor,
        width: style.outlineWidth
      }
    })
    expect(navFocus).toMatchObject({ visible: true, style: 'solid', width: '2px' })
    expect(navFocus.color).toBe('rgb(138, 47, 43)')
    await next.click()
    await expect(short.calendar).toHaveAccessibleName('期号日历 2026年9月')
    const septemberGrid = await readEditorialCalendarGrid(short.calendar)
    expect(septemberGrid.rows).toBe(5)
    expect(septemberGrid.gridWidth, '六周与五周切换时七列宽度不跳').toBeCloseTo(baselineWidth, 1)
    await expect(collapse).toBeInViewport({ ratio: 1 })
  })
})

test('@editorial-t07 书眉只用具名收起按钮承接整条点击热区，翻月焦点取局部强调色', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27'), editorialIssue('2026-09-02')],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: DEFAULT_SETTINGS.readingWidgets
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const header = reader.getByRole('button', { name: '收起阅读小组件' })
  const box = (await header.boundingBox())!
  expect(box.width).toBe(27)
  expect(box.height).toBe(26)

  const nextMonth = reader.getByRole('button', { name: '下个月' })
  await header.focus()
  await page.keyboard.press('Tab')
  await expect(nextMonth).toBeFocused()
  expect(await nextMonth.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect(nextMonth).toHaveCSS('outline-style', 'solid')
  await expect(nextMonth).toHaveCSS('outline-color', 'rgb(138, 47, 43)')
  await expect(nextMonth).toHaveCSS('outline-width', '2px')

  await page.mouse.click(box.x + 10, box.y + box.height / 2)
  await expectEditorialExpanded(reader, false)
  await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()

  await page.setViewportSize({ width: 640, height: 900 })
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.view-scroll')!
    view.style.width = '0px'
    view.style.flex = 'none'
  })
  await page.waitForTimeout(30)
  expect(await reader.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
})

test.describe('@editorial-t07 收起判定继承通用测量', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('正文缩放 120% 不重复乘阈值，保留 224 纸宽与宽窗判定', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        uiZoom: 1.2,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    const room = await reader.evaluate((el) => {
      const widget = el.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const view = widget.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
      const column = view.querySelector<HTMLElement>('.juya-issue')!
      return view.getBoundingClientRect().right - column.getBoundingClientRect().right
    })
    expect(room).toBeGreaterThanOrEqual(264)
    expect(room).toBeLessThan(264 * 1.2)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  })

  test('变窄时按通用判定收起并把焦点交给胶囊', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    await expect(panel).toBeVisible()
    await fold.focus()
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1100, height: 900 })
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
  })
})

test.describe('@editorial-t07 时钟辅助列单项居中', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('仅 AM/PM 或仅秒数时与主读数垂直居中', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const cases = [
      { name: '仅 AM/PM', hourCycle: '12h' as const, showSeconds: false, selector: 'b', text: 'PM' },
      { name: '仅秒数', hourCycle: '24h' as const, showSeconds: true, selector: 'em', text: '05' }
    ]

    for (const current of cases) {
      await loadApp(page, 'default', {
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: {
              ...widgets.clock,
              hourCycle: current.hourCycle,
              showSeconds: current.showSeconds,
              showZone: false
            },
            calendar: { ...widgets.calendar, enabled: false }
          }
        }
      })
      await openFirstArticle(page)
      const panel = widgetPanel(activeTab(page), true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const readout = clock.getByRole('time')
      const item = clock.locator(`[aria-hidden="true"] ${current.selector}`)
      const other = clock.locator(`[aria-hidden="true"] ${current.selector === 'b' ? 'em' : 'b'}`)
      await expect(item).toHaveCount(1)
      await expect(item).toHaveText(current.text)
      await expect(other).toHaveCount(0)

      const timeBox = (await readout.boundingBox())!
      const itemBox = (await item.boundingBox())!
      const numeralsBox = (await readout.locator('svg[aria-hidden="true"]').boundingBox())!
      const timeCenter = timeBox.y + timeBox.height / 2
      const itemCenter = itemBox.y + itemBox.height / 2
      expect(
        Math.abs(itemCenter - timeCenter),
        `${current.name} 应与主读数垂直居中`
      ).toBeLessThanOrEqual(2)
      expect(itemBox.x).toBeGreaterThanOrEqual(numeralsBox.x + numeralsBox.width - 0.5)
      expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(timeBox.x + timeBox.width + 0.5)
    }
  })
})

test.describe('@editorial-t07 矮窗刊纸避让缩放胶囊', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('双开刊纸底边随可用高度连续让开缩放胶囊且时钟仍完整可见', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))

    for (const themeMode of ['light', 'dark'] as const) {
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-31')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const zoom = page.getByRole('group', { name: '内容缩放' })

      for (const height of [480, 519, 520, 521, 550, 560, 561, 569, 600, 720]) {
        await page.setViewportSize({ width: 1600, height })
        await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height)
        await page.evaluate(() => new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        }))

        await expect(panel).toBeVisible()
        await expect(clock).toBeInViewport({ ratio: 1 })
        await expect(zoom).toBeVisible()
        const [panelBox, zoomBox] = await Promise.all([panel.boundingBox(), zoom.boundingBox()])
        expect(panelBox).not.toBeNull()
        expect(zoomBox).not.toBeNull()

        const gap = zoomBox!.y - (panelBox!.y + panelBox!.height)
        expect(
          gap,
          `${themeMode} ${height} 高刊纸底边应给缩放胶囊留出净空：panel=${JSON.stringify(panelBox)} zoom=${JSON.stringify(zoomBox)}`
        ).toBeGreaterThanOrEqual(8)
      }
    }
  })
})

test.describe('@editorial-t07 Editorial 动效与输入', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('鼠标双向翻月轻移淡入，星期与翻月键稳定，反向接续且键盘和减少动态即时', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-07-15'), editorialIssue('2026-08-28'), editorialIssue('2026-09-02')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    await waitForEditorialPanelOpen(page)
    const reader = activeTab(page)
    const calendar = calendarGroup(widgetPanel(reader))
    const month = calendar.locator('[aria-live="polite"]')
    const next = calendar.getByRole('button', { name: '下个月' })
    const prev = calendar.getByRole('button', { name: '上个月' })
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const stableBefore = await calendar.evaluate((root) => {
      const weekdays = [...root.querySelectorAll<HTMLElement>('span')]
        .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
      const rects = weekdays.map((node) => node.getBoundingClientRect())
      const nextBox = root.querySelector<HTMLElement>('[aria-label="下个月"]')!.getBoundingClientRect()
      return {
        weekX: Math.min(...rects.map((rect) => rect.left)),
        weekY: Math.min(...rects.map((rect) => rect.top)),
        weekWidth: Math.max(...rects.map((rect) => rect.right)) - Math.min(...rects.map((rect) => rect.left)),
        nextX: nextBox.x, nextY: nextBox.y, headerTop: nextBox.y
      }
    })

    const startSampler = (): Promise<void> =>
      page.evaluate(() => {
        const audit = window as unknown as {
          __flipSamples: Array<Record<string, number>>
          __flipStop: boolean
        }
        audit.__flipSamples = []
        audit.__flipStop = false
        const root = document.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')!
        const monthEl = root.querySelector<HTMLElement>('[aria-live="polite"]')!
        const gridEl = root.querySelector<HTMLElement>('*:has(> button[aria-pressed], > [title$="无期号"])')!
        const weekEls = [...root.querySelectorAll<HTMLElement>('span')]
          .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
        const nextEl = root.querySelector<HTMLElement>('[aria-label="下个月"]')!
        const translateX = (node: HTMLElement): number => {
          const value = getComputedStyle(node).transform
          return value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41
        }
        const sample = (): void => {
          const weekRects = weekEls.map((node) => node.getBoundingClientRect())
          const weekBox = {
            x: Math.min(...weekRects.map((rect) => rect.left)),
            y: Math.min(...weekRects.map((rect) => rect.top)),
            width: Math.max(...weekRects.map((rect) => rect.right)) - Math.min(...weekRects.map((rect) => rect.left))
          }
          const nextBox = nextEl.getBoundingClientRect()
          audit.__flipSamples.push({
            monthTx: translateX(monthEl),
            monthOpacity: Number.parseFloat(getComputedStyle(monthEl).opacity),
            gridTx: translateX(gridEl),
            gridOpacity: Number.parseFloat(getComputedStyle(gridEl).opacity),
            weekX: weekBox.x,
            weekY: weekBox.y,
            weekWidth: weekBox.width,
            nextX: nextBox.x,
            nextY: nextBox.y,
            headerTop: nextBox.y
          })
          if (!audit.__flipStop) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
    const readSamples = (): Promise<Array<Record<string, number>>> =>
      page.evaluate(() => {
        const audit = window as unknown as {
          __flipSamples: Array<Record<string, number>>
          __flipStop: boolean
        }
        audit.__flipStop = true
        return audit.__flipSamples
      })
    const monthMotion = (): Promise<{ tx: number; opacity: number }> =>
      month.evaluate((node) => {
        const value = getComputedStyle(node).transform
        return {
          tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
          opacity: Number.parseFloat(getComputedStyle(node).opacity)
        }
      })
    const calendarContent = calendar.locator('*:has(> button[aria-pressed], > [title$="无期号"])')
    const expectCalendarContentStable = (): Promise<void> =>
      Promise.all([
        expectVisualsStable(month, 120),
        expectVisualsStable(calendarContent, 120)
      ]).then(() => undefined)
    const expectStableChrome = (samples: Array<Record<string, number>>): void => {
      for (const sample of samples) {
        expect(sample.weekX!).toBeCloseTo(stableBefore.weekX, 1)
        expect(sample.weekY!).toBeCloseTo(stableBefore.weekY, 1)
        expect(sample.weekWidth!).toBeCloseTo(stableBefore.weekWidth, 1)
        expect(sample.nextX!).toBeCloseTo(stableBefore.nextX, 1)
        expect(sample.nextY!).toBeCloseTo(stableBefore.nextY, 1)
        expect(sample.headerTop!).toBeCloseTo(stableBefore.headerTop, 1)
      }
    }

    // 下一月：从右轻移约 4–6px，月份与日期网格同步淡入，星期、按钮与框顶稳定。
    await startSampler()
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await page.waitForTimeout(280)
    const nextSamples = await readSamples()
    expect(
      nextSamples.some((sample) => sample.monthTx! >= 3.5 && sample.monthTx! <= 6.5 && sample.monthOpacity! < 0.9),
      JSON.stringify(nextSamples)
    ).toBe(true)
    expect(
      nextSamples.some((sample) => sample.gridTx! >= 3.5 && sample.gridTx! <= 6.5 && sample.gridOpacity! < 0.9),
      JSON.stringify(nextSamples)
    ).toBe(true)
    expectStableChrome(nextSamples)
    expect(nextSamples.at(-1)!.monthTx!).toBeCloseTo(0, 1)
    expect(nextSamples.at(-1)!.monthOpacity!).toBeCloseTo(1, 2)

    // 上一月：从左轻移约 4–6px。
    await startSampler()
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await page.waitForTimeout(280)
    const prevSamples = await readSamples()
    expect(
      prevSamples.some((sample) => sample.monthTx! <= -3.5 && sample.monthTx! >= -6.5 && sample.monthOpacity! < 0.9),
      JSON.stringify(prevSamples)
    ).toBe(true)
    expect(
      prevSamples.some((sample) => sample.gridTx! <= -3.5 && sample.gridTx! >= -6.5 && sample.gridOpacity! < 0.9),
      JSON.stringify(prevSamples)
    ).toBe(true)
    expectStableChrome(prevSamples)
    expect(prevSamples.at(-1)!.monthTx!).toBeCloseTo(0, 1)

    // 翻月中途反向：从当前画面接续，不跳到另一侧起点，最终状态服从最后一次输入。
    const prevBox = (await prev.boundingBox())!
    const prevPoint = { x: prevBox.x + prevBox.width / 2, y: prevBox.y + prevBox.height / 2 }
    await next.click()
    await page.waitForTimeout(35)
    const beforeReverse = await monthMotion()
    expect(beforeReverse.tx).toBeGreaterThan(0)
    await page.mouse.click(prevPoint.x, prevPoint.y)
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const afterReverse = await monthMotion()
    expect(afterReverse.tx, '反向应读取当前位移接续，而不是跳到 -5px').toBeGreaterThan(-1)
    await page.waitForTimeout(260)
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    await expectVisualsStable(calendar, 120)

    // 键盘翻月即时完成，不产生位移或淡入动画。
    await next.focus()
    await page.keyboard.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    expect(await calendarContent.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity)
      }
    })).toEqual({ tx: 0, opacity: 1 })
    await expectCalendarContentStable()

    // 减少动态效果时鼠标翻月同样即时完成。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    expect(await calendarContent.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity)
      }
    })).toEqual({ tx: 0, opacity: 1 })
    await expectCalendarContentStable()
  })

  test('鼠标换期约 150ms 淡出旧标记并同步出现新块与反白，今天与焦点独立，反向接续且键盘和减少动态即时', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      articles: [editorialIssue('2026-08-31'), editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      expanded: true,
      calendar: { initialMonth: 'issue', weekStartsOn: 'monday' }
    })
    await waitForEditorialPanelOpen(page)
    const reader = activeTab(page)
    const calendar = calendarGroup(widgetPanel(reader))
    const cell = (date: string) => calendar.getByRole('button', { name: date, exact: true })
    const oldCurrent = cell('2026年8月31日')
    const newCurrent = cell('2026年8月27日')
    const today = cell('2026年8月28日')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(oldCurrent).toHaveAttribute('aria-pressed', 'true')
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()
    const targetPoint = await centerOf(newCurrent)
    await page.mouse.move(10, 500)
    await page.mouse.move(targetPoint.x, targetPoint.y)
    await expect.poll(() => newCurrent.evaluate((node) => getComputedStyle(node).transitionDuration))
      .toBe('0.12s, 0.12s')
    await expect.poll(() => newCurrent.evaluate((node) => getComputedStyle(node).backgroundColor))
      .toBe('rgb(244, 240, 230)')
    await page.mouse.move(10, 500)
    await expect.poll(() => newCurrent.evaluate((node) => getComputedStyle(node).backgroundColor))
      .toBe('rgba(0, 0, 0, 0)')
    await page.evaluate(() => {
      const audit = window as unknown as {
        __bgRuns: Array<{ start: number; end: number | null }>
      }
      audit.__bgRuns = []
      const oldEl = document.querySelector<HTMLElement>('button[aria-label="2026年8月31日"]')!
      let run: { start: number; end: number | null } | null = null
      oldEl.addEventListener('transitionrun', (event) => {
        if (event.propertyName !== 'background-color') return
        run = { start: performance.now(), end: null }
        audit.__bgRuns.push(run)
      })
      oldEl.addEventListener('transitionend', (event) => {
        if (event.propertyName !== 'background-color' || !run) return
        run.end = performance.now()
      })
    })

    const startSwitchSampler = (oldDate: string, newDate: string): Promise<void> =>
      page.evaluate(({ oldDate, newDate }) => {
        const audit = window as unknown as {
          __switchSamples: Array<Record<string, unknown>>
          __switchStop: boolean
        }
        audit.__switchSamples = []
        audit.__switchStop = false
        const calendarEl = document.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')!
        const oldEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${oldDate}"]`)!
        const newEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${newDate}"]`)!
        const todayEl = calendarEl.querySelector<HTMLElement>('button[aria-label="2026年8月28日"]')!
        const sample = (): void => {
          const oldStyle = getComputedStyle(oldEl)
          const newStyle = getComputedStyle(newEl)
          const mark = todayEl.querySelector<HTMLElement>('[aria-hidden="true"]')
          const active = document.activeElement
          audit.__switchSamples.push({
            at: performance.now(),
            oldBg: oldStyle.backgroundColor,
            oldColor: oldStyle.color,
            newBg: newStyle.backgroundColor,
            newColor: newStyle.color,
            todayMark: mark ? getComputedStyle(mark).visibility : null,
            todayCurrent: todayEl.getAttribute('aria-current'),
            activeLabel: active?.getAttribute('aria-label') ?? null,
            panelExpanded: document.querySelector('[role="group"][aria-label="阅读小组件"]')?.getAttribute('aria-hidden') === 'false'
          })
          if (!audit.__switchStop) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }, { oldDate, newDate })
    const readSwitchSamples = (): Promise<Array<Record<string, unknown>>> =>
      page.evaluate(() => {
        const audit = window as unknown as {
          __switchSamples: Array<Record<string, unknown>>
          __switchStop: boolean
        }
        audit.__switchStop = true
        return audit.__switchSamples
      })
    const alphaOf = (color: string): number => {
      const match = /rgba?\(([^)]+)\)/.exec(color)
      if (!match) return 0
      const parts = match[1]!.split(/[,/\s]+/).filter(Boolean).map(Number)
      return parts.length >= 4 ? parts[3]! : 1
    }
    const styleOf = (locator: Locator): Promise<{ bg: string; color: string }> =>
      locator.evaluate((node) => {
        const style = getComputedStyle(node)
        return { bg: style.backgroundColor, color: style.color }
      })
    type MidReverseSample = {
      at: number
      oldBg: string
      oldColor: string
      newBg: string
      newColor: string
      afterReverse: boolean
    }
    const startMidReverseAudit = (oldDate: string, newDate: string, reverseDate: string): Promise<void> =>
      page.evaluate(({ oldDate, newDate, reverseDate }) => {
        const audit = window as unknown as {
          __midReverseSamples: MidReverseSample[]
          __midReverseStop: boolean
          __midReverseClickBg: string | null
          __midReverseProgress: Promise<number>
        }
        const calendarEl = document.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')!
        const oldEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${oldDate}"]`)!
        const newEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${newDate}"]`)!
        const reverseEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${reverseDate}"]`)!
        const alpha = (color: string): number => {
          const match = /rgba?\(([^)]+)\)/.exec(color)
          if (!match) return 0
          const parts = match[1]!.split(/[,/\s]+/).filter(Boolean).map(Number)
          return parts.length >= 4 ? parts[3]! : 1
        }
        audit.__midReverseSamples = []
        audit.__midReverseStop = false
        audit.__midReverseClickBg = null
        reverseEl.addEventListener('click', () => {
          audit.__midReverseClickBg = getComputedStyle(oldEl).backgroundColor
        }, { capture: true, once: true })
        audit.__midReverseProgress = new Promise<number>((resolve, reject) => {
          const started = performance.now()
          const inspect = (): void => {
            const value = alpha(getComputedStyle(oldEl).backgroundColor)
            if (value > 0.05 && value < 0.95) {
              resolve(value)
              return
            }
            if (performance.now() - started > 2_000) {
              reject(new Error('Editorial mid-reverse progress did not enter visible band'))
              return
            }
            requestAnimationFrame(inspect)
          }
          requestAnimationFrame(inspect)
        })
        const sample = (): void => {
          const oldStyle = getComputedStyle(oldEl)
          const newStyle = getComputedStyle(newEl)
          audit.__midReverseSamples.push({
            at: performance.now(),
            oldBg: oldStyle.backgroundColor,
            oldColor: oldStyle.color,
            newBg: newStyle.backgroundColor,
            newColor: newStyle.color,
            afterReverse: audit.__midReverseClickBg !== null
          })
          if (!audit.__midReverseStop) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }, { oldDate, newDate, reverseDate })
    const readMidReverseAudit = (): Promise<{ clickBg: string | null; samples: MidReverseSample[] }> =>
      page.evaluate(() => {
        const audit = window as unknown as {
          __midReverseSamples: MidReverseSample[]
          __midReverseStop: boolean
          __midReverseClickBg: string | null
        }
        audit.__midReverseStop = true
        return { clickBg: audit.__midReverseClickBg, samples: audit.__midReverseSamples }
      })
    const expectSwitchSettled = (): Promise<void> => expectVisualsStable(calendar, 160)

    // 鼠标换期：旧红块淡出、新红块与反白数字同步出现，约 140–160ms；今天标记和面板状态独立保留。
    await startSwitchSampler('2026年8月31日', '2026年8月27日')
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    await expect(oldCurrent).not.toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(260)
    const samples = await readSwitchSamples()
    const bgRuns = await page.evaluate(() =>
      (window as unknown as { __bgRuns: Array<{ start: number; end: number | null }> }).__bgRuns
    )
    const completed = bgRuns.find((run) => run.end !== null)
    expect(completed, JSON.stringify(bgRuns)).toBeTruthy()
    const duration = completed!.end! - completed!.start
    expect(duration, `换期过渡实测 ${duration.toFixed(1)}ms`).toBeGreaterThanOrEqual(130)
    expect(duration, `换期过渡实测 ${duration.toFixed(1)}ms`).toBeLessThanOrEqual(180)
    const firstChange = samples.findIndex((sample) =>
      alphaOf(String(sample.oldBg)) < 0.999
    )
    expect(firstChange, JSON.stringify(samples)).toBeGreaterThanOrEqual(0)
    const settled = samples.findIndex((sample, index) =>
      index >= firstChange && alphaOf(String(sample.oldBg)) <= 0.0005
    )
    expect(settled, JSON.stringify(samples)).toBeGreaterThan(firstChange)
    expect(samples.some((sample) =>
      alphaOf(String(sample.oldBg)) > 0.05 && alphaOf(String(sample.oldBg)) < 0.95 &&
      sample.newBg !== 'rgb(138, 47, 43)' && sample.newColor !== 'rgb(250, 246, 238)'
    ), '旧块与新块应在同一过渡中同步消长').toBe(true)
    for (const sample of samples) {
      expect(sample.todayMark).toBe('visible')
      expect(sample.todayCurrent).toBe('date')
      expect(sample.panelExpanded).toBe(true)
    }
    expect(samples.at(-1)!.activeLabel).toBe('2026年8月27日')
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    await expectEditorialExpanded(reader, true)
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()

    // 今天同时是旧当前期号时，换期只淡出红块，今天下划线不随之消失。
    const todayPoint = await centerOf(today)
    await page.mouse.click(todayPoint.x, todayPoint.y)
    await expect(today).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(240)
    await startSwitchSampler('2026年8月28日', '2026年8月27日')
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today).not.toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(240)
    const todaySamples = await readSwitchSamples()
    for (const sample of todaySamples) {
      expect(sample.todayMark, '今天下划线不得随旧当前块淡出').toBe('visible')
      expect(sample.todayCurrent).toBe('date')
    }
    expect(await styleOf(today)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()

    // 换期中途反向：从当前色块进度接续，最终状态服从最后一次输入。
    const oldPoint = await centerOf(oldCurrent)
    const currentPoint = targetPoint
    await startMidReverseAudit('2026年8月31日', '2026年8月27日', '2026年8月27日')
    await page.mouse.click(oldPoint.x, oldPoint.y)
    await page.mouse.move(currentPoint.x, currentPoint.y)
    const forwardProgress = await page.evaluate(() =>
      (window as unknown as { __midReverseProgress: Promise<number> }).__midReverseProgress
    )
    expect(forwardProgress).toBeGreaterThan(0.02)
    expect(forwardProgress).toBeLessThan(0.995)
    await page.mouse.down()
    await page.mouse.up()
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(240)
    const reverseAudit = await readMidReverseAudit()
    expect(reverseAudit.clickBg, JSON.stringify(reverseAudit)).not.toBeNull()
    const clickAlpha = alphaOf(reverseAudit.clickBg!)
    expect(clickAlpha, JSON.stringify(reverseAudit)).toBeGreaterThan(0.02)
    expect(clickAlpha, JSON.stringify(reverseAudit)).toBeLessThan(0.995)
    const afterReverse = reverseAudit.samples.filter((sample) => sample.afterReverse)
    expect(afterReverse.length, JSON.stringify(reverseAudit.samples)).toBeGreaterThan(0)
    expect(alphaOf(afterReverse[0]!.oldBg), JSON.stringify(afterReverse)).toBeLessThanOrEqual(clickAlpha + 0.02)
    const visibleReverse = afterReverse.filter((sample) => {
      const value = alphaOf(sample.oldBg)
      return value > 0.02 && value < 0.995
    })
    expect(visibleReverse.length, JSON.stringify(afterReverse)).toBeGreaterThan(0)
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    await expectSwitchSettled()

    // 键盘换期即时完成，不留下过渡中间值。
    await page.mouse.move(10, 500)
    await page.waitForTimeout(220)
    await oldCurrent.focus()
    await page.keyboard.press('Enter')
    await expect(oldCurrent).toHaveAttribute('aria-pressed', 'true')
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgb(138, 47, 43)', color: 'rgb(250, 246, 238)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expectSwitchSettled()
    expect(await oldCurrent.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 减少动态效果时鼠标换期同样即时完成。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expectSwitchSettled()
  })

  test('鼠标展开分层：胶囊淡出、双线左伸、纸面向左下展开、时钟与日历依次显现，无文字缩放', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      clock: { enabled: true, hourCycle: '12h', showSeconds: true, showZone: true },
      calendar: { enabled: true, weekStartsOn: 'monday', initialMonth: 'issue' }
    })
    await installEditorialMotionProbe(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expectEditorialExpanded(reader, false)
    await expect(capsule).toBeVisible()
    const baseline = await readEditorialRootBox(reader)
    const capsulePoint = await centerOf(capsule)
    await page.mouse.move(capsulePoint.x, capsulePoint.y)
    await expect.poll(() => capsule.evaluate((node) => {
      const line = node.querySelector<HTMLElement>(':scope > i')!
      return Number.parseFloat(getComputedStyle(line, '::after').width)
    })).toBeCloseTo(3.4, 1)
    await startEditorialMotionSampler(page)
    await page.mouse.down()
    await page.mouse.up()
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(380)
    const samples = await readEditorialMotionSamples(page)
    const opening = samples.filter((sample) => sample.expanded === 'true')
    expect(opening.length).toBeGreaterThan(5)
    expectEditorialScaleLocked(opening, baseline, '展开')
    expect(opening.some((sample) => sample.panel.clipLeft > 5 && sample.panel.clipLeft < 95 &&
      sample.panel.clipBottom > 5 && sample.panel.clipBottom < 99), '纸面应从右上角向左下展开').toBe(true)
    expect(opening.some((sample) => sample.panel.opacity > 0.05 && sample.panel.opacity < 0.95)).toBe(true)
    expect(opening.some((sample) => sample.rules.sx > 0.13 && sample.rules.sx < 0.95),
      '双线应从缩短状态向左伸展').toBe(true)
    const finalRules = opening.at(-1)!.rules
    expect(finalRules.sx).toBeCloseTo(1, 2)
    expect(opening.every((sample) => Math.abs(sample.rules.right - finalRules.right) < 1),
      `双线伸展时右缘固定：${JSON.stringify(opening.map((sample) => sample.rules))}`).toBe(true)
    expect(opening.some((sample) => sample.rules.width > 0 && sample.rules.width < finalRules.width - 10)).toBe(true)
    expect(opening.some((sample) => sample.capsule.opacity > 0.05 && sample.capsule.opacity < 0.95),
      '微型读数应在开合初段淡出').toBe(true)
    const clockStart = opening.findIndex((sample) => (sample.clock?.opacity ?? 0) > 0.02)
    const calendarStart = opening.findIndex((sample) => (sample.calendar?.opacity ?? 0) > 0.02)
    expect(clockStart, JSON.stringify(opening)).toBeGreaterThanOrEqual(0)
    expect(calendarStart, JSON.stringify(opening)).toBeGreaterThan(clockStart)
    const settled = opening.at(-1)!
    expect(settled.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(settled.rules.sx).toBeCloseTo(1, 2)
    expect(settled.clock?.opacity).toBeCloseTo(1, 2)
    expect(settled.clock?.ty).toBeCloseTo(0, 1)
    expect(settled.calendar?.opacity).toBeCloseTo(1, 2)
    expect(settled.calendar?.ty).toBeCloseTo(0, 1)
    expect(settled.capsule.visibility).toBe('hidden')
    expect(settled.capsule.display).toBe('none')
    await expectVisualsStable(widgetPanel(reader, true), 100)
  })

  test('鼠标收起分层：文字先退、纸面向右上收拢、胶囊末段衔接，无文字缩放', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      expanded: true,
      clock: { enabled: true, hourCycle: '12h', showSeconds: true, showZone: true },
      calendar: { enabled: true, weekStartsOn: 'monday', initialMonth: 'issue' }
    })
    await waitForEditorialPanelOpen(page)
    await installEditorialMotionProbe(page)
    const reader = activeTab(page)
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const baseline = await readEditorialRootBox(reader)
    const foldPoint = await centerOf(fold)
    await page.mouse.move(foldPoint.x, foldPoint.y)
    await startEditorialMotionSampler(page)
    await page.mouse.down()
    await page.mouse.up()
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(380)
    const samples = await readEditorialMotionSamples(page)
    const closing = samples.filter((sample) => sample.expanded === 'false')
    expect(closing.length).toBeGreaterThan(5)
    expectEditorialScaleLocked(closing, baseline, '收起')
    expect(closing.some((sample) => sample.panel.opacity > 0.05 && sample.panel.opacity < 0.95),
      '纸面应连续淡出').toBe(true)
    expect(closing.some((sample) => sample.panel.clipLeft > 5 && sample.panel.clipBottom > 5),
      '纸面应向右上角收拢').toBe(true)
    expect(closing.some((sample) => (sample.clock?.opacity ?? 1) < 0.05 &&
      (sample.calendar?.opacity ?? 1) < 0.05 && sample.panel.visibility === 'visible' &&
      sample.panel.opacity > 0.05), '时钟与日历应先于纸面退场').toBe(true)
    expect(closing[0]!.capsule.opacity, '胶囊不应在收起首帧抢出').toBeLessThan(0.5)
    expect(closing.some((sample) => sample.capsule.opacity > 0.05 && sample.capsule.opacity < 0.95),
      '胶囊应在收起末段淡入').toBe(true)
    const settled = closing.at(-1)!
    expect(settled.panel.visibility).toBe('hidden')
    expect(settled.panel.opacity).toBeCloseTo(0, 2)
    expect(settled.panel.clipLeft).toBeGreaterThanOrEqual(70)
    expect(settled.panel.clipBottom).toBeGreaterThanOrEqual(90)
    expect(settled.capsule).toMatchObject({ visibility: 'visible', display: 'flex', pointerEvents: 'auto' })
    expect(settled.capsule.opacity).toBeCloseTo(1, 2)
    expect(settled.root.height).toBeLessThan(40)
    await expectVisualsStable(capsule, 100)
    await expect(capsule).toBeVisible()
  })

  test('开合中途反向从当前画面接续，不跳到首尾', async ({ page }) => {
    await loadEditorialMotionPage(page)
    await installEditorialMotionProbe(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsulePoint = await centerOf(capsule)

    // 先正常展开测量收起键位置，再收回到起始态，避免动画中途读取运动中的几何。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(360)
    const foldPoint = await centerOf(fold)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(360)

    // 展开中途反向：纸面与层应从当前进度接续收拢，而不是从全开或全收重新开始。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(70)
    const midOpen = await readEditorialMotionFacts(page)
    expect(midOpen.panel.opacity, JSON.stringify(midOpen)).toBeGreaterThan(0.05)
    expect(midOpen.panel.opacity, JSON.stringify(midOpen)).toBeLessThan(0.995)
    expect(midOpen.panel.clipLeft).toBeGreaterThan(2)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    const afterOpenReverse = await readEditorialMotionFacts(page)
    expect(afterOpenReverse.panel.visibility).toBe('visible')
    expect(afterOpenReverse.panel.opacity).toBeGreaterThan(0)
    expect(afterOpenReverse.panel.opacity).toBeLessThanOrEqual(midOpen.panel.opacity + 0.1)
    expect(afterOpenReverse.panel.clipLeft).toBeGreaterThan(0.5)
    expect(afterOpenReverse.panel.clipLeft).toBeLessThan(70)
    expect(afterOpenReverse.panel.transform).toBe('none')
    expect(afterOpenReverse.glyphScale.sx).toBeCloseTo(1, 2)
    await page.waitForTimeout(360)
    const closed = await readEditorialMotionFacts(page)
    expect(closed.panel.visibility).toBe('hidden')
    expect(closed.capsule).toMatchObject({ visibility: 'visible', display: 'flex' })
    expect(closed.capsule.opacity).toBeCloseTo(1, 2)
    await expectVisualsStable(capsule, 100)

    // 收起中途反向：从当前收拢进度接续展开，而不是从全收重新开始。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(360)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(60)
    const midClose = await readEditorialMotionFacts(page)
    expect(midClose.panel.opacity, JSON.stringify(midClose)).toBeGreaterThan(0.05)
    expect(midClose.panel.opacity, JSON.stringify(midClose)).toBeLessThan(0.995)
    expect(midClose.panel.clipLeft).toBeGreaterThan(2)
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    const afterCloseReverse = await readEditorialMotionFacts(page)
    expect(afterCloseReverse.panel.visibility).toBe('visible')
    expect(afterCloseReverse.panel.opacity).toBeGreaterThanOrEqual(midClose.panel.opacity - 0.1)
    expect(afterCloseReverse.panel.opacity).toBeLessThan(0.995)
    expect(afterCloseReverse.panel.clipLeft).toBeGreaterThan(0)
    expect(afterCloseReverse.panel.clipLeft).toBeLessThan(77)
    expect(afterCloseReverse.panel.transform).toBe('none')
    await page.waitForTimeout(360)
    const reopened = await readEditorialMotionFacts(page)
    expect(reopened.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(reopened.capsule.visibility).toBe('hidden')
    expect(reopened.capsule.display).toBe('none')
    await expectVisualsStable(widgetPanel(reader), 100)
  })

  test('键盘开合即时且焦点唯一，减少动态效果取消位移、形变与分层延迟', async ({ page }) => {
    await loadEditorialMotionPage(page)
    await installEditorialMotionProbe(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })

    // 键盘展开：立即到达终态，不产生中间帧；焦点落在收起键且可见。
    await capsule.focus()
    await focusCapsuleWithKeyboard(page, capsule)
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, true)
    const keyboardOpen = await readEditorialMotionFacts(page)
    await waitForAnimationFrames(page)
    const keyboardOpenAfter = await readEditorialMotionFacts(page)
    expect(keyboardOpenAfter.panel).toEqual(keyboardOpen.panel)
    expect(keyboardOpenAfter.clock).toEqual(keyboardOpen.clock)
    expect(keyboardOpenAfter.calendar).toEqual(keyboardOpen.calendar)
    expect(keyboardOpen.panel).toMatchObject({ visibility: 'visible', opacity: 1, transform: 'none', clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(keyboardOpen.clock?.opacity).toBeCloseTo(1, 2)
    expect(keyboardOpen.calendar?.opacity).toBeCloseTo(1, 2)
    expect(keyboardOpen.clock?.ty).toBeCloseTo(0, 1)
    expect(keyboardOpen.calendar?.ty).toBeCloseTo(0, 1)
    expect(keyboardOpen.capsule.display).toBe('none')
    expect(keyboardOpen.active).toMatchObject({ label: '收起阅读小组件', focusVisible: true })
    expect(await fold.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 键盘收起：立即到达终态，焦点回到胶囊且可见。
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, false)
    const keyboardClose = await readEditorialMotionFacts(page)
    await waitForAnimationFrames(page)
    const keyboardCloseAfter = await readEditorialMotionFacts(page)
    expect(keyboardCloseAfter.panel).toEqual(keyboardClose.panel)
    expect(keyboardCloseAfter.capsule).toEqual(keyboardClose.capsule)
    expect(keyboardClose.panel.visibility).toBe('hidden')
    expect(keyboardClose.panel.opacity).toBeCloseTo(0, 2)
    expect(keyboardClose.capsule).toMatchObject({ visibility: 'visible', display: 'flex', opacity: 1 })
    expect(keyboardClose.active).toMatchObject({ label: '展开阅读小组件', focusVisible: true })
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 减少动态效果：鼠标开合同样即时，保留静态颜色与焦点反馈，取消位移与分层延迟。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const capsulePoint = await centerOf(capsule)
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    const reducedOpen = await readEditorialMotionFacts(page)
    await waitForAnimationFrames(page)
    expect((await readEditorialMotionFacts(page)).panel).toEqual(reducedOpen.panel)
    expect(reducedOpen.panel).toMatchObject({ visibility: 'visible', opacity: 1, transform: 'none', clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(reducedOpen.clock?.opacity).toBeCloseTo(1, 2)
    expect(reducedOpen.calendar?.opacity).toBeCloseTo(1, 2)
    expect(reducedOpen.clock?.ty).toBe(0)
    expect(reducedOpen.calendar?.ty).toBe(0)
    expect(reducedOpen.rules.sx).toBeCloseTo(1, 2)
    expect(reducedOpen.capsule.display).toBe('none')
    const foldPoint = await centerOf(fold)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    const reducedClose = await readEditorialMotionFacts(page)
    await waitForAnimationFrames(page)
    expect((await readEditorialMotionFacts(page)).capsule).toEqual(reducedClose.capsule)
    expect(reducedClose.panel.visibility).toBe('hidden')
    expect(reducedClose.capsule).toMatchObject({ visibility: 'visible', display: 'flex', opacity: 1 })
  })

  test('单开时跳过缺席层：仅时钟或仅日历各自完成分层显现', async ({ page }) => {
    for (const mode of ['clock', 'calendar'] as const) {
      await loadEditorialMotionPage(page, {
        clock: { enabled: mode === 'clock' },
        calendar: { enabled: mode === 'calendar', weekStartsOn: 'monday', initialMonth: 'issue' }
      })
      await installEditorialMotionProbe(page)
      const reader = activeTab(page)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const capsulePoint = await centerOf(capsule)
      await startEditorialMotionSampler(page)
      await page.mouse.click(capsulePoint.x, capsulePoint.y)
      await expectEditorialExpanded(reader, true)
      await page.waitForTimeout(380)
      const samples = (await readEditorialMotionSamples(page)).filter((sample) => sample.expanded === 'true')
      const present = samples.filter((sample) => mode === 'clock' ? sample.clock : sample.calendar)
      expect(present.length).toBeGreaterThan(5)
      expect(present.some((sample) => {
        const layer = mode === 'clock' ? sample.clock : sample.calendar
        return layer !== null && layer.opacity > 0.02 && layer.opacity < 0.98
      }), `${mode} 单开应显现当前层`).toBe(true)
      for (const sample of samples) {
        if (mode === 'clock') expect(sample.calendar).toBeNull()
        else expect(sample.clock).toBeNull()
        expect(sample.panel.transform).toBe('none')
        expect(sample.panel.sx).toBeCloseTo(1, 2)
      }
      const settled = samples.at(-1)!
      expect(settled.panel.opacity).toBeCloseTo(1, 2)
      expect(mode === 'clock' ? settled.clock?.opacity : settled.calendar?.opacity).toBeCloseTo(1, 2)
      await expectVisualsStable(widgetPanel(reader), 80)
      await reader.getByRole('button', { name: '收起阅读小组件' }).press('Enter')
      await expectEditorialExpanded(reader, false)
    }
  })

  test('@editorial-t07 书眉收起键键盘焦点环完整落在纸面内', async ({ page }) => {
    for (const themeMode of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const fold = reader.getByRole('button', { name: '收起阅读小组件' })
      await waitForEditorialPanelOpen(page)
      await page.keyboard.press('Shift')
      await fold.focus()
      await expect(fold).toBeFocused()
      expect(await fold.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

      const ring = await fold.evaluate((node) => {
        const clip = node.closest<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
        const clipBox = clip.getBoundingClientRect()
        const box = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        const reach = (Number.parseFloat(style.outlineWidth) || 0) +
          (Number.parseFloat(style.outlineOffset) || 0)
        return {
          style: style.outlineStyle,
          color: style.outlineColor,
          inside: {
            left: box.left - reach >= clipBox.left - 0.5,
            right: box.right + reach <= clipBox.right + 0.5,
            top: box.top - reach >= clipBox.top - 0.5,
            bottom: box.bottom + reach <= clipBox.bottom + 0.5
          }
        }
      })
      expect(ring.style).toBe('solid')
      expect(ring.color).toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      expect(ring.inside).toEqual({ left: true, right: true, top: true, bottom: true })
    }
  })

  test('@editorial-t07 展开动画中胶囊只保留原位反向指针，语义与焦点唯一', async ({ page }) => {
    await loadEditorialMotionPage(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = capsuleButton(reader)
    const capsuleBox = (await capsule.boundingBox())!
    const point = {
      x: capsuleBox.x + capsuleBox.width / 2,
      y: capsuleBox.y + capsuleBox.height / 2
    }

    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(50)

    const opening = await reader.evaluate(() => {
      const root = document.querySelector<HTMLElement>('.issue-widget-editorial')!
      const widgetPanel = root.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const capsule = root.querySelector<HTMLButtonElement>('button[aria-label="展开阅读小组件"]')!
      const wrapper = capsule.parentElement!
      const panelStyle = getComputedStyle(widgetPanel)
      const focused = document.activeElement
      return {
        motion: root.dataset.editorialMotion,
        panelHidden: widgetPanel.getAttribute('aria-hidden'),
        panelInert: widgetPanel.inert,
        panelVisibility: panelStyle.visibility,
        panelPointerEvents: panelStyle.pointerEvents,
        wrapperAriaHidden: wrapper.getAttribute('aria-hidden'),
        wrapperInert: wrapper.inert,
        tabIndex: capsule.tabIndex,
        expanded: capsule.getAttribute('aria-expanded'),
        focused: focused === capsule || (focused instanceof Node && wrapper.contains(focused))
      }
    })

    expect(opening).toMatchObject({
      motion: 'opening',
      panelHidden: 'false',
      panelInert: false,
      panelVisibility: 'visible',
      panelPointerEvents: 'auto',
      wrapperAriaHidden: 'true',
      wrapperInert: false,
      tabIndex: -1,
      expanded: 'true',
      focused: false
    })
    expect(await capsuleButton(reader).count(), '面板可用时胶囊不得进入可访问树').toBe(0)
    expect(await foldButton(reader).count(), '面板可用时只保留一个开合入口').toBe(1)

    const panelTail = await reader.evaluate(() => {
      const root = document.querySelector<HTMLElement>('.issue-widget-editorial')!
      const widgetPanel = root.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const last = [...widgetPanel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')]
        .filter((element) => {
          const style = getComputedStyle(element)
          return element.tabIndex >= 0 &&
            !element.hasAttribute('disabled') &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            element.getClientRects().length > 0 &&
            element.closest('[inert], [aria-hidden="true"]') === null
        })
        .at(-1)
      last?.focus()
      return {
        motion: root.dataset.editorialMotion,
        focused: document.activeElement === last,
        label: last?.getAttribute('aria-label') ?? last?.textContent?.trim().slice(0, 30) ?? null
      }
    })
    expect(panelTail).toMatchObject({ motion: 'opening', focused: true })
    expect(panelTail.label).toBeTruthy()

    await page.keyboard.press('Tab')
    const afterTab = await reader.evaluate(() => {
      const root = document.querySelector<HTMLElement>('.issue-widget-editorial')!
      const capsule = root.querySelector<HTMLButtonElement>('button[aria-label="展开阅读小组件"]')!
      const active = document.activeElement
      return {
        motion: root.dataset.editorialMotion,
        capsuleFocused: active === capsule,
        insideWidget: active instanceof Node && root.contains(active)
      }
    })
    expect(afterTab, 'Tab 必须跳过仍可原位反向的胶囊').toMatchObject({
      motion: 'opening',
      capsuleFocused: false,
      insideWidget: false
    })

    await page.mouse.click(point.x, point.y)
    await expectEditorialExpanded(reader, false)
    await expect(capsule).toBeVisible()
    await expect(capsule).toHaveAttribute('aria-expanded', 'false')
    expect(await capsule.evaluate((node) => (node as HTMLButtonElement).tabIndex)).toBe(0)
    expect(await foldButton(reader).count(), '面板收起后不再暴露收起入口').toBe(0)
  })

  test('@editorial-t07 窄窗外部点击与鼠标换期沿用指针收合并可反向，键盘和减少动态即时', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27'), editorialIssue('2026-08-26')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const calendar = calendarGroup(panel)
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)

    const paper = () => panel.evaluate((node) => {
      const style = getComputedStyle(node)
      const clip = style.clipPath === 'none'
        ? [0, 0, 0, 0]
        : [...style.clipPath.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
      return {
        visibility: style.visibility,
        opacity: Number.parseFloat(style.opacity),
        clipBottom: clip[2] ?? 0,
        clipLeft: clip[3] ?? 0
      }
    })
    const openTemporary = async (): Promise<void> => {
      const box = (await capsule.boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expectEditorialExpanded(reader, true)
    }
    const reverseClose = async (): Promise<void> => {
      const box = (await capsule.boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expectEditorialExpanded(reader, true)
    }

    await page.evaluate(() => {
      const probe = document.createElement('button')
      probe.id = 'editorial-outside-focus-probe'
      probe.type = 'button'
      probe.textContent = '外部焦点'
      probe.style.cssText = 'position:fixed;left:8px;top:420px;z-index:50'
      document.body.appendChild(probe)
    })
    const outside = page.locator('#editorial-outside-focus-probe')

    // 点外部：纸面保留 190ms 收起过程，外部目标保持焦点；中途点胶囊从当前画面反向。
    await openTemporary()
    await waitForEditorialPanelOpen(page)
    await outside.click()
    await page.waitForTimeout(40)
    const closingOutside = await paper()
    expect(closingOutside.visibility).toBe('visible')
    expect(closingOutside.opacity).toBeGreaterThan(0)
    expect(closingOutside.opacity).toBeLessThan(0.99)
    expect(closingOutside.clipBottom).toBeGreaterThan(0)
    expect(closingOutside.clipLeft).toBeGreaterThan(0)
    await expect(outside).toBeFocused()
    await reverseClose()
    await page.waitForTimeout(24)
    const reopeningOutside = await paper()
    expect(reopeningOutside.visibility).toBe('visible')
    expect(reopeningOutside.opacity).toBeGreaterThan(closingOutside.opacity)
    expect(reopeningOutside.clipBottom).toBeLessThan(closingOutside.clipBottom)
    expect(reopeningOutside.clipLeft).toBeLessThan(closingOutside.clipLeft)
    await waitForEditorialPanelOpen(page)

    // 外部点击走完整个收起后也不把焦点抢回胶囊。
    await outside.click()
    await page.waitForTimeout(230)
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(outside).toBeFocused()

    // 鼠标成功换期：旧期号已切换，同时沿用指针收起与反向。
    await openTemporary()
    await waitForEditorialPanelOpen(page)
    const nextIssue = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
    await nextIssue.click()
    await page.waitForTimeout(40)
    const closingSwitch = await paper()
    expect(closingSwitch.visibility).toBe('visible')
    expect(closingSwitch.opacity).toBeGreaterThan(0)
    expect(closingSwitch.opacity).toBeLessThan(0.99)
    expect(closingSwitch.clipBottom).toBeGreaterThan(0)
    expect(closingSwitch.clipLeft).toBeGreaterThan(0)
    await reverseClose()
    await page.waitForTimeout(24)
    const reopeningSwitch = await paper()
    expect(reopeningSwitch.visibility).toBe('visible')
    expect(reopeningSwitch.opacity).toBeGreaterThan(closingSwitch.opacity)
    expect(reopeningSwitch.clipBottom).toBeLessThan(closingSwitch.clipBottom)
    expect(reopeningSwitch.clipLeft).toBeLessThan(closingSwitch.clipLeft)
    await waitForEditorialPanelOpen(page)
    await expect(calendar.getByRole('button', { name: '2026年8月27日', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')

    // 键盘换期即时收起并交回胶囊焦点。
    const keyboardIssue = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await keyboardIssue.focus()
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-08-28（当前标签）' })).toBeVisible()

    // 减少动态效果时，鼠标点外部同样即时收起。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openTemporary()
    await outside.click()
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(outside).toBeFocused()
  })
})

async function loadEditorialMotionPage(page: Page, options: {
  articles?: Article[]
  expanded?: boolean
  calendar?: Partial<ReadingWidgetSettings['calendar']>
  clock?: Partial<ReadingWidgetSettings['clock']>
} = {}): Promise<void> {
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    articles: options.articles ?? [editorialIssue('2026-08-28')],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: options.expanded ?? false,
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, ...(options.clock ?? {}) },
        calendar: { ...widgets.calendar, ...(options.calendar ?? {}) }
      }
    }
  })
  await openFirstArticle(page)
}

async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

type EditorialHitProbe = {
  probe: Locator
  points: Array<{ x: number; y: number }>
  clickPoint: { x: number; y: number }
}

async function installEditorialHitProbe(page: Page, panel: Locator): Promise<EditorialHitProbe> {
  await expect(panel).toBeVisible()
  const panelBox = (await panel.boundingBox())!
  const probeBox = {
    x: panelBox.x + 6,
    y: panelBox.y + 6,
    width: panelBox.width - 12,
    height: panelBox.height - 12
  }
  const points = [
    { x: probeBox.x + 8, y: probeBox.y + 8 },
    { x: probeBox.x + probeBox.width / 2, y: probeBox.y + probeBox.height / 2 },
    { x: probeBox.x + probeBox.width - 8, y: probeBox.y + probeBox.height / 2 },
    { x: probeBox.x + probeBox.width / 2, y: probeBox.y + probeBox.height - 8 }
  ]
  await page.evaluate(({ x, y, width, height }) => {
    const probe = document.createElement('button')
    probe.type = 'button'
    probe.tabIndex = -1
    probe.textContent = '收起后正文点击探针'
    probe.setAttribute('aria-label', '收起后正文点击探针')
    probe.setAttribute('aria-pressed', 'false')
    Object.assign(probe.style, {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
      padding: '0',
      margin: '0',
      border: '0',
      zIndex: '29',
      boxSizing: 'border-box'
    })
    probe.addEventListener('click', () => probe.setAttribute('aria-pressed', 'true'))
    document.body.appendChild(probe)
  }, probeBox)
  const covered = await panel.evaluate((node, targets) => targets.map(({ x, y }) => {
    const hit = document.elementFromPoint(x, y)
    return Boolean(hit && node.contains(hit))
  }), points)
  expect(covered).toEqual(points.map(() => true))
  return {
    probe: page.getByRole('button', { name: '收起后正文点击探针', exact: true }),
    points,
    clickPoint: points[1]!
  }
}

async function expectCollapsedEditorialHitProbe(page: Page, hit: EditorialHitProbe): Promise<void> {
  const hits = await hit.probe.evaluate((node, targets) => targets.map(({ x, y }) => {
    const target = document.elementFromPoint(x, y)
    return Boolean(target && (target === node || node.contains(target)))
  }), hit.points)
  expect(hits, JSON.stringify(hit.points)).toEqual(hit.points.map(() => true))
  await expect(hit.probe).toHaveAttribute('aria-pressed', 'false')
  await page.mouse.click(hit.clickPoint.x, hit.clickPoint.y)
  await expect(hit.probe).toHaveAttribute('aria-pressed', 'true')
}

async function readEditorialRootBox(reader: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return widgetPanel(reader, true).evaluate((panel) => {
    const box = panel.parentElement!.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  })
}

async function readEditorialContentScroll(panel: Locator): Promise<number> {
  return panel.evaluate((root) => {
    const scroller = [...root.querySelectorAll<HTMLElement>('*')].find((node) => {
      const overflow = getComputedStyle(node).overflowY
      return ['auto', 'scroll'].includes(overflow) && node.scrollHeight > node.clientHeight + 0.5
    })
    return scroller?.scrollTop ?? 0
  })
}

async function waitForAnimationFrames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

function expectEditorialScaleLocked(
  samples: EditorialMotionFacts[],
  baseline: { x: number; y: number; width: number },
  action: string
): void {
  for (const sample of samples) {
    expect(sample.panel.transform, `纸面${action}不得整体缩放`).toBe('none')
    expect(sample.panel.sx).toBeCloseTo(1, 2)
    expect(sample.panel.sy).toBeCloseTo(1, 2)
    expect(sample.glyphScale.sx, `${action}时读数不得缩放`).toBeCloseTo(1, 2)
    expect(sample.glyphScale.sy, `${action}时读数不得缩放`).toBeCloseTo(1, 2)
    expect(sample.dayScale.sx, `${action}时日期格不得缩放`).toBeCloseTo(1, 2)
    expect(sample.dayScale.sy, `${action}时日期格不得缩放`).toBeCloseTo(1, 2)
    expect(sample.root.top).toBeCloseTo(baseline.y, 1)
    expect(sample.root.right).toBeCloseTo(baseline.x + baseline.width, 1)
  }
}

type EditorialMotionFacts = {
  expanded: string | null
  root: { top: number; right: number; height: number }
  panel: {
    visibility: string
    opacity: number
    transform: string
    sx: number
    sy: number
    clipTop: number
    clipBottom: number
    clipLeft: number
  }
  rules: { sx: number; right: number; width: number }
  clock: { opacity: number; ty: number } | null
  calendar: { opacity: number; ty: number } | null
  capsule: { opacity: number; visibility: string; pointerEvents: string; display: string }
  glyphScale: { sx: number; sy: number }
  dayScale: { sx: number; sy: number }
  active: { label: string | null; focusVisible: boolean } | null
}

async function installEditorialMotionProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const clipValues = (value: string): number[] => value === 'none'
      ? [0, 0, 0, 0]
      : [...value.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
    const matrix = (node: HTMLElement | null) => {
      if (!node) return { sx: 1, sy: 1, tx: 0, ty: 0, transform: 'none' }
      const transform = getComputedStyle(node).transform
      if (!transform || transform === 'none') return { sx: 1, sy: 1, tx: 0, ty: 0, transform: 'none' }
      const parsed = new DOMMatrixReadOnly(transform)
      return {
        sx: Math.hypot(parsed.a, parsed.b),
        sy: Math.hypot(parsed.c, parsed.d),
        tx: parsed.m41,
        ty: parsed.m42,
        transform
      }
    }
    const facts = () => {
      const panel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')
      if (!panel) throw new Error('Missing editorial widget')
      const root = panel.parentElement!
      const fold = panel.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')!
      const rules = [...panel.querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
        .map((node) => ({ node, box: node.getBoundingClientRect() }))
        .filter(({ node, box }) => node.offsetWidth > 100 && box.height > 0 && box.height <= 10)
        .sort((left, right) => left.box.top - right.box.top)[0]?.node ?? null
      const clock = panel.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')
      const calendar = panel.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
      const capsule = document.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
      const capsuleWrap = capsule?.parentElement
      const glyphs = panel.querySelector<HTMLElement>('time [aria-hidden="true"]:has(svg)')
      const day = panel.querySelector<HTMLElement>('button[aria-pressed], [title$="无期号"]')
      const rootBox = root.getBoundingClientRect()
      const panelStyle = getComputedStyle(panel)
      const clip = clipValues(panelStyle.clipPath)
      const panelMatrix = matrix(panel)
      const rulesMatrix = matrix(rules)
      const rulesBox = rules?.getBoundingClientRect()
      const clockMatrix = matrix(clock)
      const calendarMatrix = matrix(calendar)
      const glyphMatrix = matrix(glyphs)
      const dayMatrix = matrix(day)
      const capsuleStyle = capsule ? getComputedStyle(capsule) : null
      const wrapStyle = capsuleWrap ? getComputedStyle(capsuleWrap) : null
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      return {
        expanded: panel.getAttribute('aria-hidden') === 'false' ? 'true' : 'false',
        root: { top: rootBox.top, right: rootBox.right, height: rootBox.height },
        panel: {
          visibility: panelStyle.visibility,
          opacity: Number.parseFloat(panelStyle.opacity),
          transform: panelMatrix.transform,
          sx: panelMatrix.sx,
          sy: panelMatrix.sy,
          clipTop: clip[0] ?? 0,
          clipBottom: clip[2] ?? 0,
          clipLeft: clip[3] ?? 0
        },
        rules: {
          sx: rulesMatrix.sx,
          right: rulesBox?.right ?? 0,
          width: rulesBox?.width ?? 0
        },
        clock: clock ? {
          opacity: Number.parseFloat(getComputedStyle(clock).opacity),
          ty: clockMatrix.ty
        } : null,
        calendar: calendar ? {
          opacity: Number.parseFloat(getComputedStyle(calendar).opacity),
          ty: calendarMatrix.ty
        } : null,
        capsule: {
          opacity: wrapStyle ? Number.parseFloat(wrapStyle.opacity) : 0,
          visibility: wrapStyle?.visibility ?? 'hidden',
          pointerEvents: wrapStyle?.pointerEvents ?? 'none',
          display: capsuleStyle?.display ?? 'none'
        },
        glyphScale: { sx: glyphMatrix.sx, sy: glyphMatrix.sy },
        dayScale: { sx: dayMatrix.sx, sy: dayMatrix.sy },
        active: active ? {
          label: active.getAttribute('aria-label'),
          focusVisible: active.matches(':focus-visible')
        } : null
      }
    }
    ;(window as unknown as { __edMotionFacts: typeof facts }).__edMotionFacts = facts
  })
}

async function startEditorialMotionSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const audit = window as unknown as {
      __edMotionFacts: () => EditorialMotionFacts
      __edMotionSamples: EditorialMotionFacts[]
      __edMotionStop: boolean
    }
    audit.__edMotionSamples = []
    audit.__edMotionStop = false
    const sample = (): void => {
      audit.__edMotionSamples.push(audit.__edMotionFacts())
      if (!audit.__edMotionStop) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

async function readEditorialMotionSamples(page: Page): Promise<EditorialMotionFacts[]> {
  return page.evaluate(() => {
    const audit = window as unknown as {
      __edMotionSamples: EditorialMotionFacts[]
      __edMotionStop: boolean
    }
    audit.__edMotionStop = true
    return audit.__edMotionSamples
  })
}

async function readEditorialMotionFacts(page: Page): Promise<EditorialMotionFacts> {
  return page.evaluate(() => {
    const audit = window as unknown as {
      __edMotionFacts: () => EditorialMotionFacts
    }
    return audit.__edMotionFacts()
  })
}

type EditorialEnvironment = {
  room: number
  panelWidth: number
  panelLeft: number
  panelRight: number
  panelOverflowX: number
  capsuleVisible: boolean
  capsuleLeft: number
  capsuleRight: number
  viewportWidth: number
  columnX: number
  columnWidth: number
  columnRight: number
  scrollTop: number
}

async function readEditorialEnvironment(reader: Locator): Promise<EditorialEnvironment> {
  return reader.evaluate((el) => {
    const panel = el.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const root = panel.parentElement!
    const capsule = root.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
    const stage = root.closest<HTMLElement>('.reading-stage')!
    const column = stage.querySelector<HTMLElement>('.juya-issue')!
    const view = stage.querySelector<HTMLElement>('.view-scroll')!
    const viewBox = view.getBoundingClientRect()
    const columnBox = column.getBoundingClientRect()
    const panelBox = panel.getBoundingClientRect()
    const capsuleBox = capsule?.getBoundingClientRect() ?? null
    return {
      room: viewBox.right - columnBox.right,
      panelWidth: panel.offsetWidth,
      panelLeft: panelBox.left,
      panelRight: panelBox.right,
      panelOverflowX: panel.scrollWidth - panel.clientWidth,
      capsuleVisible: Boolean(capsuleBox && getComputedStyle(capsule!).display !== 'none'),
      capsuleLeft: capsuleBox?.left ?? 0,
      capsuleRight: capsuleBox?.right ?? 0,
      viewportWidth: window.innerWidth,
      columnX: columnBox.x,
      columnWidth: columnBox.width,
      columnRight: columnBox.right,
      scrollTop: view.scrollTop
    }
  })
}

async function readEditorialVerticalFacts(panel: Locator): Promise<{ span: number }> {
  return panel.evaluate((el) => {
    const clock = el.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')!
    const days = el.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')
    const last = days[days.length - 1]!
    const clockBox = clock.getBoundingClientRect()
    const lastBox = last.getBoundingClientRect()
    return { span: lastBox.bottom - clockBox.top }
  })
}

async function readEditorialOverflowingScrollers(panel: Locator): Promise<Array<{
  scrollHeight: number
  clientHeight: number
  gutter: number
  scrollTop: number
}>> {
  return panel.evaluate((el) => {
    const nodes = [el, ...el.querySelectorAll<HTMLElement>('*')]
    return nodes.flatMap((node) => {
      const style = getComputedStyle(node)
      if (!['auto', 'scroll'].includes(style.overflowY)) return []
      if (node.scrollHeight <= node.clientHeight + 0.5) return []
      const border = (Number.parseFloat(style.borderLeftWidth) || 0) +
        (Number.parseFloat(style.borderRightWidth) || 0)
      return [{
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        gutter: node.offsetWidth - node.clientWidth - border,
        scrollTop: node.scrollTop
      }]
    })
  })
}

async function readEditorialCalendarGrid(calendar: Locator): Promise<{
  rows: number
  weekColumns: number
  gridWidth: number
}> {
  return calendar.evaluate((el) => {
    const week = [...el.querySelectorAll<HTMLElement>('span')]
      .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
    const days = [...el.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')]
    const grid = (() => {
      if (!days.length) return null
      let candidate = days[0].parentElement
      while (candidate && !days.every((node) => candidate!.contains(node))) candidate = candidate.parentElement
      return candidate
    })()
    return {
      rows: new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size,
      weekColumns: week.length,
      gridWidth: grid?.getBoundingClientRect().width ?? 0
    }
  })
}

async function readEditorialPinnedTop(panel: Locator): Promise<{
  panelTop: number
  panelBottom: number
  headerTop: number
  foldTop: number
  foldBottom: number
}> {
  return panel.evaluate((el) => {
    const fold = el.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')!
    const panelBox = el.getBoundingClientRect()
    const foldBox = fold.getBoundingClientRect()
    return {
      panelTop: panelBox.top,
      panelBottom: panelBox.bottom,
      headerTop: foldBox.top,
      foldTop: foldBox.top,
      foldBottom: foldBox.bottom
    }
  })
}

async function readEditorialScrollCover(panel: Locator): Promise<{
  overflowing: boolean
  scrollTop: number
  visible: boolean
  guard: {
    position: string
    top: number
    height: number
    backgroundColor: string
    zIndex: number
    pointerEvents: string
  }
  paddingTop: number
  ruleBottomOffset: number
  ruleZIndex: number
  foldZIndex: number
  surfaceBackground: string
}> {
  return panel.evaluate((el) => {
    const scroller = [...el.querySelectorAll<HTMLElement>('*')]
      .find((candidate) => ['auto', 'scroll'].includes(getComputedStyle(candidate).overflowY))!
    const guard = getComputedStyle(scroller, '::before')
    const rule = [...el.querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
      .find((candidate) => {
        const style = getComputedStyle(candidate)
        return Number.parseFloat(style.borderTopWidth) === 2 &&
          style.borderBottomStyle === 'solid' &&
          Number.parseFloat(style.borderBottomWidth) === 1
      })!
    const fold = el.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')!
    const surface = scroller.parentElement!
    const scrollerBox = scroller.getBoundingClientRect()
    const ruleBox = rule.getBoundingClientRect()
    const content = guard.content
    return {
      overflowing: scroller.scrollHeight > scroller.clientHeight + 0.5,
      scrollTop: scroller.scrollTop,
      visible: content !== 'none' && content !== 'normal' &&
        guard.display !== 'none' && Number.parseFloat(guard.opacity) > 0,
      guard: {
        position: guard.position,
        top: Number.parseFloat(guard.top) || 0,
        height: Number.parseFloat(guard.height) || 0,
        backgroundColor: guard.backgroundColor,
        zIndex: Number.parseInt(guard.zIndex, 10) || 0,
        pointerEvents: guard.pointerEvents
      },
      paddingTop: Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0,
      ruleBottomOffset: ruleBox.bottom - scrollerBox.top,
      ruleZIndex: Number.parseInt(getComputedStyle(rule).zIndex, 10) || 0,
      foldZIndex: Number.parseInt(getComputedStyle(fold).zIndex, 10) || 0,
      surfaceBackground: getComputedStyle(surface).backgroundColor
    }
  })
}

async function readEditorialFocusRingFit(target: Locator): Promise<{
  inside: { left: boolean; right: boolean; top: boolean; bottom: boolean }
  gapBottom: number
}> {
  return target.evaluate((el) => {
    const panel = el.closest('[role="group"][aria-label="阅读小组件"]') as HTMLElement
    const panelBox = panel.getBoundingClientRect()
    const panelStyle = getComputedStyle(panel)
    const keyBox = el.getBoundingClientRect()
    const keyStyle = getComputedStyle(el)
    const ring = (Number.parseFloat(keyStyle.outlineWidth) || 0) +
      (Number.parseFloat(keyStyle.outlineOffset) || 0)
    const left = panelBox.left + (Number.parseFloat(panelStyle.borderLeftWidth) || 0)
    const right = panelBox.right - (Number.parseFloat(panelStyle.borderRightWidth) || 0)
    const top = panelBox.top + (Number.parseFloat(panelStyle.borderTopWidth) || 0)
    const bottom = panelBox.bottom - (Number.parseFloat(panelStyle.borderBottomWidth) || 0)
    return {
      inside: {
        left: keyBox.left - ring >= left,
        right: keyBox.right + ring <= right,
        top: keyBox.top - ring >= top,
        bottom: keyBox.bottom + ring <= bottom
      },
      gapBottom: bottom - (keyBox.bottom + ring)
    }
  })
}
async function panelCollapse(page: import('@playwright/test').Page): Promise<void> {
  await activeTab(page).getByRole('button', { name: '收起阅读小组件' }).press('Enter')
}

async function waitForEditorialPanelOpen(page: Page): Promise<void> {
  const panel = widgetPanel(activeTab(page))
  await expect.poll(
    () => panel.evaluate((node) => getComputedStyle(node).opacity),
    { timeout: 2_000 }
  ).toBe('1')
}

async function focusCapsuleWithKeyboard(page: Page, capsule: Locator): Promise<void> {
  for (const key of ['Shift+Tab', 'Tab']) {
    await page.keyboard.press(key)
    if (await capsule.evaluate((node) => node === document.activeElement)) return
  }
  throw new Error('Keyboard traversal did not reach the editorial capsule')
}

type RenderedDigit = { digit: string; path: string; transform: string; ink: number; rendered: boolean }

async function renderEveryDigit(page: Page): Promise<RenderedDigit[]> {
  const seen = new Map<string, RenderedDigit>()
  for (let hour = 0; hour < 24 && seen.size < 10; hour += 1) {
    const minute = hour % 10
    await page.clock.setSystemTime(new Date(2026, 7, 28, hour, minute, 5))
    const time = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
      .getByRole('time')
    const previous = await time.getAttribute('datetime')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => time.getAttribute('datetime')).not.toBe(previous)
    const displayHour = hour % 12 || 12
    const hhmm = `${String(displayHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    const digits = await time.evaluate((node, expected) => {
      const glyph = node.querySelector<SVGSVGElement>('svg[aria-hidden="true"]')
      if (!glyph) return []
      return [...glyph.querySelectorAll<SVGPathElement>('path')].map((pathElement, index) => {
        const digit = expected[index] ?? ''
        const box = pathElement.getBBox()
        const rect = pathElement.getBoundingClientRect()
        return {
          digit: /^\d$/.test(digit) ? digit : '',
          path: pathElement.getAttribute('d') ?? '',
          transform: pathElement.getAttribute('transform') ?? '',
          ink: box.width * box.height,
          rendered: rect.width > 0 && rect.height > 0
        }
      })
    }, hhmm)
    for (const digit of digits) if (digit.digit && !seen.has(digit.digit)) seen.set(digit.digit, digit)
  }
  return [...seen.values()].sort((a, b) => Number(a.digit) - Number(b.digit))
}
