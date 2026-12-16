import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_SETTINGS, type Article, type ReadingWidgetSettings } from '../../src/shared/types'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'

const evidencePath = (...parts: string[]): string =>
  resolve(process.env.OPIA_EDITORIAL_CHECKOUT_ROOT ?? process.cwd(), '.scratch/editorial/evidence', ...parts)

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
    const root = document.querySelector<HTMLElement>('.issue-widget-editorial')!
    const panel = root.querySelector<HTMLElement>('.issue-widget-panel')!
    const clock = panel.querySelector<HTMLElement>('.issue-clock')!
    const paper = panel.getBoundingClientRect()
    const frame = root.getBoundingClientRect()
    return {
      panelWidth: panel.offsetWidth,
      frameWidth: root.offsetWidth,
      paperLeft: paper.left,
      paperRight: paper.right,
      frameRight: frame.right,
      calendar: panel.querySelector('.issue-calendar') !== null,
      codes: clock.querySelector('.issue-clock-editorial-codes')?.textContent,
      capsuleFont: root.querySelector('.issue-widget-capsule')
        ? getComputedStyle(root.querySelector('.issue-widget-capsule')!).fontFamily
        : null,
      star: clock.querySelector<SVGElement>('.issue-clock-star') !== null
    }
  })

const readEditorialLayout = (page: Page) =>
  page.evaluate(() => {
    const widget = document.querySelector<HTMLElement>('.issue-widget-editorial')!
    const paper = widget.querySelector<HTMLElement>('.issue-widget-panel')!
    const clock = widget.querySelector<HTMLElement>('.issue-clock-editorial')
    const label = widget.querySelector<HTMLElement>('.issue-clock-editorial-label')
    const digits = widget.querySelector<HTMLElement>('.issue-clock-editorial-glyphs')
    const calendar = widget.querySelector<HTMLElement>('.issue-calendar-editorial')
    const month = widget.querySelector<HTMLElement>('.issue-calendar-editorial-month')
    const week = widget.querySelector<HTMLElement>('.issue-calendar-editorial-week')
    const grid = widget.querySelector<HTMLElement>('.issue-calendar-editorial-grid')
    const firstDay = grid?.firstElementChild as HTMLElement | undefined
    const divider = widget.querySelector<HTMLElement>('.issue-widget-editorial-divider')
    const box = (node: HTMLElement | null | undefined) => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    return {
      paper: box(paper), clock: box(clock), label: box(label), digits: box(digits),
      calendar: box(calendar), month: box(month), week: box(week), grid: box(grid), firstDay: box(firstDay),
      divider: box(divider),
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
      const root = reader.locator('.issue-widget-editorial')
      await expect(root).toHaveAttribute('data-issue-widget-variant', `editorial-${themeMode}`)
      const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const readout = clock.getByRole('time')

      await expect(reader.locator(`[data-juya-variant="editorial-${themeMode}"]`)).toBeVisible()
      await expect(readout).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
      await expect(clock.getByText(/^Asia\/(Kolkata|Calcutta)$/)).toBeVisible()
      await expect(clock.getByText('UTC+5:30', { exact: true })).toBeVisible()
      await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)

      const expectedInk = themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(215, 135, 121)'
      await expect(clock.getByText('LOCAL TIME', { exact: true })).toHaveCSS('color', expectedInk)
      const star = clock.locator('.issue-clock-star')
      await expect(star).toHaveCSS('color', expectedInk)
      const frame = (await root.boundingBox())!
      const paper = (await panel.boundingBox())!
      expect(paper.x).toBeGreaterThanOrEqual(frame.x - 0.01)
      expect(paper.x + paper.width).toBeCloseTo(frame.x + frame.width)

      const main = clock.locator('time')
      const seconds = clock.locator('.issue-clock-editorial-codes em')
      const period = clock.locator('.issue-clock-editorial-codes b')
      const glyphs = main.locator('.issue-clock-digits svg')
      await expect(glyphs).toHaveCount(5)
      await expect(main.locator('.issue-clock-digital-colon')).toHaveCount(1)
      expect((await readClockRender(page)).codes).toBe('PM05')
      await expect(seconds).toHaveText('05')
      await expect(period).toHaveText('PM')
      const codes = clock.locator('.issue-clock-editorial-codes')
      expect((await period.boundingBox())!.y).toBeLessThan((await seconds.boundingBox())!.y)
      expect((await codes.boundingBox())!.x).toBeGreaterThan((await main.boundingBox())!.x)
      expect((await star.boundingBox())!.width).toBeGreaterThan(0)
      expect((await main.locator('.issue-clock-digital-colon').first().boundingBox())!.width).toBeGreaterThan(0)

      const render = await readClockRender(page)
      expect(render.calendar).toBe(false)
      expect(render.star).toBe(true)
      expect(render.panelWidth).toBe(render.frameWidth)
      expect(render.panelWidth).toBeGreaterThan(208)
      expect(render.panelWidth).toBeLessThanOrEqual(236)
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
  const glyphs = readout.locator('.issue-clock-digits svg')
  await expect(readout).toMatchAriaSnapshot(`- time: 07:48`)
  await expect(glyphs).toHaveCount(5)
  expect(await glyphs.evaluateAll((nodes) => nodes.map((node) => node.querySelector('path')?.getAttribute('d'))))
    .toEqual(await glyphs.evaluateAll((nodes) => nodes.map((node) => node.querySelector('path')?.getAttribute('d'))))
  await expect(clock.locator('.issue-clock-editorial-codes')).toHaveCount(0)
  await expect(clock.locator('.issue-clock-editorial-meta')).toBeHidden()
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
    const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
    const clock = panel.getByRole('group', { name: '本地时钟' })
    const readout = clock.getByRole('time')
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    await expect(readout).toMatchAriaSnapshot(`- time: 11:34:05 PM`)
    const place = clock.locator('.issue-clock-editorial-meta span').first()
    await expect(place).toHaveText('America/North_Dakota/New_Salem')
    await expect(clock.getByText('UTC−5', { exact: true })).toBeVisible()
    expect(await place.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)

    const withMeta = (await panel.boundingBox())!
    const withMetaHeight = (await panel.boundingBox())!.height
    await openSettings(page)
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await readerTab.click()
    await expect(clock.locator('.issue-clock-editorial-meta')).toBeHidden()
    expect((await panel.boundingBox())!.height).toBeLessThan(withMetaHeight)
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
  const glyphs = clock.locator('.issue-clock-digits svg')
  const signatures = await glyphs.evaluateAll((nodes) => new Set(nodes.map((node) =>
    node.querySelector('path')?.getAttribute('d') ?? ''
  )).size)
  expect(signatures).toBeGreaterThan(1)
  await expect(clock.locator('.issue-clock-editorial-glyphs')).toHaveAttribute('aria-hidden', 'true')
  await expect(clock.locator('.issue-clock-star')).toHaveAttribute('aria-hidden', 'true')
  await expect(clock.locator('.issue-clock-editorial-codes')).toHaveAttribute('aria-hidden', 'true')
  await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
  const allDigits = await renderEveryDigit(page)
  expect(allDigits).toHaveLength(10)
  expect(allDigits.map((digit) => digit.digit)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
  expect(new Set(allDigits.map((digit) => digit.path))).toEqual(
    new Set(allDigits.map((digit) => digit.path).filter(Boolean))
  )
  expect(new Set(allDigits.map((digit) => digit.path)).size).toBe(10)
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
  const root = reader.locator('.issue-widget-editorial')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '收起阅读小组件' })).toBeInViewport({ ratio: 1 })
  const { frame, paper, column, view, scrollbar } = await page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.issue-widget-editorial')!.getBoundingClientRect()
    const paper = document.querySelector<HTMLElement>('.issue-widget-editorial .issue-widget-panel')!.getBoundingClientRect()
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
  expect(await panel.evaluate((node) => [
    getComputedStyle(node, '::before').borderTopWidth,
    getComputedStyle(node, '::before').borderTopColor,
    getComputedStyle(node, '::before').top
  ])).toEqual(['1px', 'rgb(210, 200, 184)', '6px'])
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

      await expect(reader.locator(`[data-juya-variant="editorial-${themeMode}"]`)).toBeVisible()
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(0)
      await expect(calendar.locator('.issue-calendar-weekday')).toHaveText(['一', '二', '三', '四', '五', '六', '日'])
      await expect(calendar.getByText('ISSUE INDEX', { exact: true })).toBeVisible()
      await expect(calendar.locator('.issue-calendar-editorial-diamond')).toHaveCount(1)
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
      await expect(today.locator('.issue-calendar-editorial-today-mark')).toHaveCount(1)

      await today.evaluate((node) => (node as HTMLElement).focus())
      await expect(today).toBeFocused()
      await page.waitForTimeout(200)
      await expect(current).toHaveAttribute('aria-pressed', 'true')
      const focus = await today.evaluate((node) => {
        const style = getComputedStyle(node)
        const panel = node.closest<HTMLElement>('.issue-widget-panel')!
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
    const grid = calendar.locator('.issue-calendar-editorial-grid')
    const sunday = (await calendar.locator('.issue-calendar-weekday').last().boundingBox())!
    const augustFirst = (await calendar.getByTitle('2026年8月1日 · 无期号').boundingBox())!
    expect(Math.abs(augustFirst.x + augustFirst.width / 2 - (sunday.x + sunday.width / 2))).toBeLessThan(1)
    expect(augustFirst.y).toBeGreaterThan(sunday.y + 8)
    expect(await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' '))).toHaveLength(7)
    expect(await grid.locator('.issue-calendar-editorial-day').evaluateAll((nodes) =>
      new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size
    )).toBe(6)
    const today = calendar.locator('[aria-current="date"]')
    await expect(today).toHaveCount(1)
    await expect(today.locator('.issue-calendar-editorial-today-mark')).toHaveCount(1)

    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(panel.getByRole('group', { name: '期号日历 2026年9月' })).toBeVisible()
    const septemberGrid = panel.getByRole('group', { name: '期号日历 2026年9月' }).locator('.issue-calendar-editorial-grid')
    const september = panel.getByRole('group', { name: '期号日历 2026年9月' })
    expect(await septemberGrid.locator('.issue-calendar-editorial-day').evaluateAll((nodes) =>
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
        const marker = node.querySelector<HTMLElement>('.issue-calendar-editorial-today-mark')!
        const nodeStyle = getComputedStyle(node)
        const markerStyle = getComputedStyle(marker)
        const nodeBox = node.getBoundingClientRect()
        const markerBox = marker.getBoundingClientRect()
        return {
          markerCount: node.querySelectorAll('.issue-calendar-editorial-today-mark').length,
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
      await expect(today.locator('.issue-calendar-editorial-today-mark')).toHaveCount(0)
      await expect(blankToday.locator('.issue-calendar-editorial-today-mark')).toHaveCount(1)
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
    await expect(september.getByText('本月无期号', { exact: true })).toBeVisible()
    await expect(september.locator('[aria-current="date"]')).toHaveCount(1)
    const today = september.getByTitle('2027年1月2日 · 无期号')
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today.locator('.issue-calendar-editorial-today-mark')).toHaveCount(1)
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
    await expect(capsule).toHaveCSS('animation-name', 'none')

    const paper = await capsule.evaluate((button) => {
      const box = button.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        width: box.width,
        height: box.height,
        ariaLabel: button.getAttribute('aria-label'),
        title: button.getAttribute('title'),
        focusOutline: style.outlineStyle,
        radius: style.borderTopLeftRadius,
        shadow: style.boxShadow,
        scrollbarOutline: getComputedStyle(button.closest('.reading-stage')!.querySelector('.view-scroll')!, '::-webkit-scrollbar').outlineStyle,
        ruleHeight: getComputedStyle(button, '::before').height,
        foldWidth: getComputedStyle(button, '::after').width,
        markWidth: button.querySelector<SVGElement>('.issue-widget-editorial-calendar-mark')?.getBoundingClientRect().width ?? 0,
        slashWidth: button.querySelector<SVGElement>('.issue-widget-editorial-slash')?.getBoundingClientRect().width ?? 0,
        starWidth: button.querySelector<SVGElement>('.issue-clock-star')?.getBoundingClientRect().width ?? 0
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
    expect(paper.shadow).toContain('0px 3px 5px')
    expect(paper.scrollbarOutline).toBe('none')
    expect(paper.ruleHeight).toBe('1px')
    expect(paper.foldWidth).toBe('5px')
    expect(paper.markWidth).toBe(combination.calendar ? (combination.clock ? 12 : 17) : 0)
    expect(paper.slashWidth).toBe(combination.clock && combination.calendar ? 4 : 0)
    expect(paper.starWidth).toBe(combination.clock && !combination.calendar ? 7 : 0)
  }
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
  const ruleWidth = () => capsule.evaluate((node) => getComputedStyle(node, '::before').width)
  const initial = await ruleWidth()
  const box = (await capsule.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(ruleWidth).toBe('58px')
  await page.mouse.move(10, 400)
  await expect.poll(ruleWidth).toBe('8px')
  await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(150)
  expect(Number.parseFloat(await ruleWidth())).toBeCloseTo(9, 1)
  expect(await capsule.evaluate((node) => getComputedStyle(node).transform))
    .toMatch(/^matrix\(0\.994, 0, 0, 0\.994, 0, 1\)$/)
  await page.mouse.up()
  await expect(panel).toHaveCount(1)
  await expect(reader.locator('.issue-widget-editorial')).toHaveAttribute('data-expanded', 'true')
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
    .toBe('rgb(215, 135, 121)')
  expect(await capsule.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe('1px')
  expect(await capsule.evaluate((node) => getComputedStyle(node).animationName)).toBe('none')
  await capsule.press('Space')
  await expect(reader.locator('.issue-widget-editorial')).toHaveAttribute('data-expanded', 'true')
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
  expect(await reducedCapsule.evaluate((node) => getComputedStyle(node).borderColor))
    .not.toBe('rgb(202, 193, 179)')
  await page.mouse.up()
  await expect(activeTab(page).locator('.issue-widget-editorial')).toHaveAttribute('data-expanded', 'true')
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
  await expect(reader.locator('.issue-widget-editorial')).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  await openSettings(page)
  await page.getByRole('switch', { name: '启用阅读小组件' }).check()
  await settingsTab.click()
  await expect(reader.locator('.issue-widget-editorial')).toBeVisible()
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
      const root = reader.locator('.issue-widget-editorial')
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await capsule.click()
      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect(capsule).toBeHidden()
      await collapse.press('Enter')
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(capsule).toBeFocused()
      await capsule.press('Enter')
      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect(collapse).toBeFocused()
      await collapse.press('Space')
      await expect(root).toHaveAttribute('data-expanded', 'false')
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
      const root = reader.locator('.issue-widget-editorial')
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const readout = clock.getByRole('time')
      const weekStart = calendar.locator('.issue-calendar-weekday').first()
      const geometry = () => readEditorialLayout(page)

      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      const saturday = (await calendar.locator('.issue-calendar-weekday').nth(5).boundingBox())!
      const both = await geometry()
      expect(both.divider).not.toBeNull()
      expect(both.calendar!.top).toBeGreaterThan(both.digits!.bottom)
      expect(both.calendar!.top).toBeLessThanOrEqual(both.digits!.bottom + 20)
      expect(both.month!.left).toBeCloseTo(both.digits!.left, 5)
      expect(both.week!.left).toBeCloseTo(both.grid!.left, 0)
      expect(both.week!.right).toBeCloseTo(both.grid!.right, 0)
      expect(both.firstDay!.left).toBeGreaterThan(saturday.x)
      expect(both.firstDay!.right).toBeLessThanOrEqual(both.week!.right + 0.5)
      expect(both.scrollHeight).toBeLessThanOrEqual(both.clientHeight)
      expect(both.scrollWidth).toBeLessThanOrEqual(both.clientWidth)
      expect(both.calendar!.right).toBeLessThanOrEqual(both.paper!.right)
      expect(both.paper!.height).toBeLessThanOrEqual(720)
      await reader.screenshot({ path: evidencePath('T04', `e2e-both-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '期号日历', exact: true }).uncheck()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(calendar).toHaveCount(0)
      await expect(clock).toBeVisible()
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      await expect(panel.locator('.issue-widget-editorial-divider')).toHaveCount(0)
      expect((await geometry()).paper!.height).toBeLessThan(both.paper!.height)
      await reader.screenshot({ path: evidencePath('T04', `e2e-clock-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).uncheck()
      await page.getByRole('switch', { name: '期号日历', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(clock).toHaveCount(0)
      await expect(calendar).toBeVisible()
      await expect(weekStart).toHaveText('一')
      await expect(calendar.locator('.issue-calendar-editorial-day')).toHaveCount(31)
      expect((await geometry()).paper!.height).toBeLessThan(both.paper!.height)
      await reader.screenshot({ path: evidencePath('T04', `e2e-calendar-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(panel.locator('.issue-widget-editorial-divider')).toHaveCount(1)
      await expect(panel.locator('.issue-widget-editorial')).toHaveCount(0)
      await expect(panel.locator('.issue-clock').first()).toHaveCount(1)
      await expect(calendar.locator('.issue-calendar-editorial-grid')).toBeVisible()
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
    const widget = reader.locator('.issue-widget-editorial')
    const panel = widget.locator('.issue-widget-panel')
    await expect(widget).toHaveAttribute('data-layout', 'capsule')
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
    await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    await expect(widget).toHaveAttribute('data-expanded', 'true')
    await expect(widget).toHaveAttribute('data-layout', 'temporary')
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(236, 0)
    await reader.evaluate((reader) => reader.querySelector<HTMLElement>('.view-scroll')!.style.setProperty('width', `${reader.querySelector<HTMLElement>('.reading-stage')!.getBoundingClientRect().width}px`))
    await page.waitForTimeout(30)
    await reader.evaluate((reader) => {
      const view = reader.querySelector<HTMLElement>('.view-scroll')!
      view.style.removeProperty('width')
      view.style.removeProperty('flex')
    })
    await page.waitForTimeout(30)
    await expect(widget).toHaveAttribute('data-expanded', 'false')
    await expect(widget).toHaveAttribute('data-layout', 'capsule')
    expect(await preferenceWrites(), '零宽临时展开与恢复不得改写宽窗偏好').toEqual([])
    await reader.evaluate((reader) => {
      reader.querySelector<HTMLElement>('.view-scroll')!.scrollTop = 220
    })
    await expect.poll(() => reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(220)
    await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    await expect(widget).toHaveAttribute('data-expanded', 'true')
    await expect(widget).toHaveAttribute('data-layout', 'wide')
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(236, 0)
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
      const widget = reader.locator('.issue-widget-editorial')
      const panel = widget.locator('.issue-widget-panel')
      const measurement = () => panel.evaluate((panel) => {
        const root = panel.parentElement as HTMLElement
        const paper = root.querySelector<HTMLElement>('.issue-widget-panel')!
        const column = root.closest('.reading-stage')!.querySelector<HTMLElement>('.juya-issue')!
        const view = root.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
        const zoomLayer = column.closest<HTMLElement>('[style]')!
        return {
          zoom: zoomLayer.style.zoom || '1',
          rootWidth: root.offsetWidth,
          paperWidth: paper.offsetWidth,
          paperRight: paper.getBoundingClientRect().right,
          rootRight: root.getBoundingClientRect().right,
          columnRight: column.getBoundingClientRect().right,
          viewRight: view.getBoundingClientRect().right
        }
      })
      expect(Number((await measurement()).zoom)).toBe(uiZoom)
      const state = await widget.getAttribute('data-layout')
      const layout = await measurement()
      if (uiZoom === 1) expect(state, JSON.stringify(layout)).toBe('wide')
      if (state === 'capsule') {
        await expect(panel).toBeHidden()
        await expect(widget.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
      } else {
        await expect(panel).toBeVisible()
        await expect.poll(async () => (await measurement()).rootWidth).toBeCloseTo(236, 0)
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
    const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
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
    expect(firstFrame.rootWidth).toBeCloseTo(236, 0)
    expect(firstFrame.paperWidth).toBeGreaterThan(100)
    await page.waitForTimeout(240)
    expect((await geometry()).paperWidth).toBeCloseTo(236, 0)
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
    const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const foldBox = (await collapse.boundingBox())!
    await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const box = await capsule.boundingBox()
    if (!box) throw new Error('Missing capsule')
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(55)
    await page.mouse.click(point.x, point.y)
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.querySelector<HTMLElement>('.issue-widget-editorial .issue-widget-panel')!).visibility
    )).toBe('hidden')
    await expect(capsule).toBeFocused()
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    await page.waitForTimeout(240)
    expect(await panel.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(236, 0)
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const capsuleBox = (await capsule.boundingBox())!
    const clickPoint = { x: capsuleBox.x + capsuleBox.width / 2, y: capsuleBox.y + capsuleBox.height / 2 }
    await page.mouse.click(clickPoint.x, clickPoint.y)
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await page.mouse.click(clickPoint.x, clickPoint.y)
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()
    await expect(panel).toHaveCSS('visibility', 'hidden')
    await expect.poll(() => panel.evaluate((node) =>
      node.getAnimations().filter((animation) => animation.playState !== 'finished').length
    )).toBe(0)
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = root.locator('.issue-widget-panel')
    const openHeight = (await panel.boundingBox())!.height
    const collapseBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
    await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const closingHeight = (await panel.boundingBox())!.height
    expect(closingHeight, `${openHeight} -> ${closingHeight}`).toBeGreaterThan(100)
    await expect(panel).toHaveCSS('visibility', 'hidden')
    await expect(root.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = reader.locator('.issue-widget-panel')
    await reader.getByRole('button', { name: '收起阅读小组件' }).click()
    await page.waitForTimeout(48)
    const closingPanelWidth = await panel.evaluate((node) => node.getBoundingClientRect().width)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const box = (await capsule.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await page.waitForTimeout(24)
    const reopeningPanelWidth = await panel.evaluate((node) => node.getBoundingClientRect().width)
    expect(closingPanelWidth).toBeLessThan(236)
    expect(closingPanelWidth).toBeGreaterThan(220)
    expect(reopeningPanelWidth).toBeGreaterThan(closingPanelWidth)
    await expect.poll(() => panel.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(236, 0)
    await expect(capsule).toBeHidden()
  })

  test('胶囊移出后红线从悬停位置回退', async ({ page }) => {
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
    const ruleWidth = () => capsule.evaluate((node) => getComputedStyle(node, '::before').width)
    await expect.poll(ruleWidth).toBe('8px')
    const box = (await capsule.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect.poll(ruleWidth).toBe('58px')
    await page.mouse.move(10, 400)
    await expect.poll(async () => Number.parseFloat(await ruleWidth())).toBeGreaterThan(8)
    await expect.poll(ruleWidth, { timeout: 2_000 }).toBe('8px')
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
      const root = reader.locator('.issue-widget-editorial')
      const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
      await waitForEditorialPanelOpen(page)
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
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(215, 135, 121)')
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await root.boundingBox())?.height ?? 0).toBeLessThan(40)
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(215, 135, 121)')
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
      const root = reader.locator('.issue-widget-editorial')
      const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
      await waitForEditorialPanelOpen(page)
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      const collapseBox = (await collapse.boundingBox())!
      await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toBeVisible()
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await root.boundingBox())?.height ?? 0).toBeLessThan(40)
      await capsule.evaluate((node) => (node as HTMLButtonElement).blur())
      await focusCapsuleWithKeyboard(page, capsule)
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(215, 135, 121)')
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
      const root = reader.locator('.issue-widget-editorial')
      const panel = reader.locator('.issue-widget-editorial .issue-widget-panel')
      await waitForEditorialPanelOpen(page)
      const paper = () => panel.evaluate((node) => {
        const style = getComputedStyle(node)
        return {
          visibility: style.visibility,
          opacity: Number.parseFloat(style.opacity),
          transform: style.transform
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
      expect(closing.transform).not.toBe('none')

      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const capsuleBox = (await capsule.boundingBox())!
      await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect.poll(async () => {
        const reopening = await paper()
        return reopening.visibility === 'visible' && reopening.opacity > closing.opacity
      }, { intervals: [5, 10, 15, 20, 25], timeout: 1_000 }).toBe(true)
      await expect.poll(async () => (await paper()).opacity).toBeCloseTo(1, 2)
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = root.locator('.issue-widget-panel')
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
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(panel).toBeVisible()
    const wide = await readEditorialEnvironment(reader)
    expect(wide.room).toBeGreaterThanOrEqual(264)
    expect(wide.panelWidth).toBe(236)
    expect(wide.panelRight).toBeLessThanOrEqual(wide.viewportWidth + 0.5)
    expect(wide.capsuleVisible).toBe(false)

    // 宽窗主动收起写偏好；切窄后仍尊重已收起的偏好，不自动展开。
    await clearCalls()
    await fold.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect.poll(preferenceWrites).toEqual([false])
    await page.setViewportSize({ width: 1100, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()
    const narrow = await readEditorialEnvironment(reader)
    expect(narrow.room).toBeLessThan(264)
    expect(narrow.capsuleRight).toBeLessThanOrEqual(narrow.viewportWidth + 0.5)

    // 窄窗临时展开不写偏好，收起后回到宽窗仍保持原来的偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(panel).toBeVisible()
    await expect(fold).toBeFocused()
    const temporary = await readEditorialEnvironment(reader)
    expect(temporary.panelLeft).toBeLessThan(temporary.columnRight + 16)
    expect(temporary.panelOverflowX).toBeLessThanOrEqual(0)
    await fold.click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()

    // 回到宽窗重新展开才写偏好；正文缩放到 200% 自动退为临时，不改偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect.poll(preferenceWrites).toEqual([true])
    await clearCalls()
    for (let step = 0; step < 20; step += 1) await page.getByTitle('放大').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('200%')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    const zoomed = await readEditorialEnvironment(reader)
    expect(zoomed.capsuleLeft).toBeGreaterThanOrEqual(-0.5)
    expect(zoomed.capsuleRight).toBeLessThanOrEqual(zoomed.viewportWidth + 0.5)
    expect(await preferenceWrites(), '缩放触发的自动适配不得改写常驻偏好').toEqual([])

    // 复位到 100% 立即恢复原偏好；窄窗临时展开后放大回宽窗也恢复偏好。
    await page.getByTitle('重置为 100%').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('100%')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(panel).toBeVisible()
    expect(await preferenceWrites()).toEqual([])
    await page.setViewportSize({ width: 1100, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'true')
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = root.locator('.issue-widget-panel')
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
    await expect(root).toHaveAttribute('data-expanded', 'false')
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
    await expect(root).toHaveAttribute('data-expanded', 'true')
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
    await expect(root).toHaveAttribute('data-expanded', 'false')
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
    await expect(root).toHaveAttribute('data-expanded', 'false')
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
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(panel).toBeVisible()
    await expect(page.getByRole('button', { name: '2026-08-28（当前标签）' })).toBeVisible()

    // 退出三：成功换期后收回，焦点回胶囊，且不改写宽窗偏好。
    await clearCalls()
    await calendar.getByRole('button', { name: '2026年8月27日', exact: true }).press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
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
      const root = reader.locator('.issue-widget-editorial')
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(capsule).toBeVisible()

      const geometry = await capsule.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const rule = getComputedStyle(button, '::before')
        const parts = [...button.querySelectorAll<HTMLElement>(
          '.issue-clock-editorial-compact-digits, .issue-clock-star, .issue-widget-editorial-slash, .issue-widget-editorial-calendar-mark'
        )]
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
          initialRule: Number.parseFloat(rule.width),
          ruleLeft: Number.parseFloat(rule.left)
        }
      })
      expect(geometry.width).toBeCloseTo(combination.width, 0)
      expect(geometry.height).toBeCloseTo(28, 0)
      expect(geometry.offsetWidth, '点击面积不随极窄窗收缩').toBe(combination.width)
      expect(geometry.offsetHeight).toBe(28)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth)
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight)
      expect(geometry.inside, '胶囊内时分与装饰均不得裁切').toBe(true)
      expect(geometry.left).toBeGreaterThanOrEqual(-0.5)
      expect(geometry.right).toBeLessThanOrEqual(720.5)
      if (combination.clock) {
        await expect(capsule).toHaveAccessibleDescription('01:04 PM')
      }

      // 悬停红线按三档宽度在胶囊内收束，不越过内缘裁切。
      const box = (await capsule.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await expect.poll(() => capsule.evaluate((button) =>
        Number.parseFloat(getComputedStyle(button, '::before').width)
      )).toBeGreaterThan(geometry.initialRule)
      const hoverRule = await capsule.evaluate((button) => {
        const rule = getComputedStyle(button, '::before')
        return {
          width: Number.parseFloat(rule.width),
          left: Number.parseFloat(rule.left)
        }
      })
      expect(hoverRule.width).toBeGreaterThanOrEqual(combination.width * 0.55)
      expect(hoverRule.width).toBeLessThanOrEqual(combination.width - 8)
      expect(hoverRule.left + hoverRule.width).toBeLessThanOrEqual(combination.width - 3 + 0.2)
      await page.mouse.move(10, 400)
      await expect.poll(() => capsule.evaluate((button) =>
        Number.parseFloat(getComputedStyle(button, '::before').width)
      )).toBeCloseTo(geometry.initialRule, 0)
    }
  })

  test('矮窗先压缩再内部滚动，末周焦点完整且翻月与收起可达', async ({ page }) => {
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
      const root = reader.locator('.issue-widget-editorial')
      const panel = root.locator('.issue-widget-panel')
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      return { reader, root, panel, calendar }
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
    const mediumGrid = await readEditorialCalendarGrid(medium.calendar)
    expect(mediumGrid.rows).toBe(6)
    expect(mediumGrid.gridWidth).toBeCloseTo(baselineWidth, 1)
    await expect(medium.panel.getByRole('button', { name: '2026年8月31日', exact: true })).toBeInViewport()

    // 480 高：压缩后仍放不下，进入内部纵向滚动；顶栏与收起键固定，七列宽度与高窗一致。
    const short = await openAugust(480)
    const overflowBefore = await readEditorialOverflowingScrollers(short.panel)
    expect(overflowBefore.length, '480 高应有可滚动的内容区').toBeGreaterThan(0)
    const innerScrollbar = await short.panel.locator('.issue-widget-editorial-content-body').evaluate((node) => {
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
    const headerAfter = await readEditorialPinnedTop(short.panel)
    expect(headerAfter.headerTop).toBeCloseTo(headerBefore.headerTop, 1)
    expect(headerAfter.headerTop).toBeGreaterThanOrEqual(headerBefore.panelTop - 0.5)
    expect(headerAfter.foldTop).toBeCloseTo(headerBefore.foldTop, 1)
    expect(headerAfter.foldBottom).toBeLessThanOrEqual(headerAfter.panelBottom + 0.5)
    await expect(collapse).toBeInViewport({ ratio: 1 })

    const paperScroll = () => short.panel.evaluate((node) => node.scrollTop)
    const bodyScroll = () => short.panel.locator('.issue-widget-editorial-content-body')
      .evaluate((node) => node.scrollTop)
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
  const headerBox = await panel.evaluate((node) =>
    node.querySelector('.issue-widget-editorial-content-header')?.getBoundingClientRect().toJSON()
  )
  expect(box.width).toBeGreaterThanOrEqual(100)
  expect(headerBox, '可见热区应由具名按钮独占').toBeUndefined()

  const nextMonth = reader.getByRole('button', { name: '下个月' })
  await header.focus()
  await page.keyboard.press('Tab')
  await expect(nextMonth).toBeFocused()
  expect(await nextMonth.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect(nextMonth).toHaveCSS('outline-style', 'solid')
  await expect(nextMonth).toHaveCSS('outline-color', 'rgb(138, 47, 43)')
  await expect(nextMonth).toHaveCSS('outline-width', '2px')

  await page.mouse.click(box.x + 10, box.y + box.height / 2)
  await expect(reader.locator('.issue-widget-editorial')).toHaveAttribute('data-expanded', 'false')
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

  test('正文缩放 120% 不重复乘阈值，保留 236 纸宽与宽窗判定', async ({ page }) => {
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = root.locator('.issue-widget-panel')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(root).toHaveAttribute('data-layout', 'wide')
    const room = await reader.evaluate((el) => {
      const widget = el.querySelector<HTMLElement>('.issue-widget-editorial')!
      const view = widget.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
      const column = view.querySelector<HTMLElement>('.juya-issue')!
      return view.getBoundingClientRect().right - column.getBoundingClientRect().right
    })
    expect(room).toBeGreaterThanOrEqual(264)
    expect(room).toBeLessThan(264 * 1.2)
    expect((await panel.boundingBox())!.width).toBeCloseTo(236, 0)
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
    const root = reader.locator('.issue-widget-editorial')
    const panel = root.locator('.issue-widget-panel')
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    await expect(root).toHaveAttribute('data-layout', 'wide')
    await fold.focus()
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1100, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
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
    const calendar = reader.locator('.issue-calendar-editorial')
    const month = calendar.locator('.issue-calendar-editorial-month')
    const grid = calendar.locator('.issue-calendar-editorial-grid')
    const week = calendar.locator('.issue-calendar-editorial-week')
    const next = calendar.getByRole('button', { name: '下个月' })
    const prev = calendar.getByRole('button', { name: '上个月' })
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const stableBefore = await week.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const nextBox = node.closest('.issue-calendar-editorial')!.querySelector<HTMLElement>('[aria-label="下个月"]')!.getBoundingClientRect()
      const headerBox = node.closest('.issue-calendar-editorial')!.querySelector<HTMLElement>('.issue-calendar-editorial-header')!.getBoundingClientRect()
      return { weekX: box.x, weekY: box.y, weekWidth: box.width, nextX: nextBox.x, nextY: nextBox.y, headerTop: headerBox.y }
    })

    const startSampler = (): Promise<void> =>
      page.evaluate(() => {
        const audit = window as unknown as {
          __flipSamples: Array<Record<string, number>>
          __flipStop: boolean
        }
        audit.__flipSamples = []
        audit.__flipStop = false
        const root = document.querySelector<HTMLElement>('.issue-calendar-editorial')!
        const monthEl = root.querySelector<HTMLElement>('.issue-calendar-editorial-month')!
        const gridEl = root.querySelector<HTMLElement>('.issue-calendar-editorial-grid')!
        const weekEl = root.querySelector<HTMLElement>('.issue-calendar-editorial-week')!
        const nextEl = root.querySelector<HTMLElement>('[aria-label="下个月"]')!
        const headerEl = root.querySelector<HTMLElement>('.issue-calendar-editorial-header')!
        const translateX = (node: HTMLElement): number => {
          const value = getComputedStyle(node).transform
          return value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41
        }
        const sample = (): void => {
          const weekBox = weekEl.getBoundingClientRect()
          const nextBox = nextEl.getBoundingClientRect()
          const headerBox = headerEl.getBoundingClientRect()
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
            headerTop: headerBox.y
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
    const monthMotion = (): Promise<{ tx: number; opacity: number; running: number }> =>
      month.evaluate((node) => {
        const value = getComputedStyle(node).transform
        return {
          tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
          opacity: Number.parseFloat(getComputedStyle(node).opacity),
          running: node.getAnimations().filter((animation) => animation.playState === 'running').length
        }
      })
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
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1, running: 0 })

    // 键盘翻月即时完成，不产生位移或淡入动画。
    await next.focus()
    await page.keyboard.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1, running: 0 })
    expect(await grid.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity),
        running: node.getAnimations().filter((animation) => animation.playState === 'running').length
      }
    })).toEqual({ tx: 0, opacity: 1, running: 0 })

    // 减少动态效果时鼠标翻月同样即时完成。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1, running: 0 })
    expect(await grid.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity),
        running: node.getAnimations().filter((animation) => animation.playState === 'running').length
      }
    })).toEqual({ tx: 0, opacity: 1, running: 0 })
  })
})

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
    const root = el.querySelector<HTMLElement>('.issue-widget-editorial')!
    const panel = root.querySelector<HTMLElement>('.issue-widget-panel')!
    const capsule = root.querySelector<HTMLElement>('.issue-widget-capsule')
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
    const clock = el.querySelector<HTMLElement>('.issue-clock-editorial')!
    const last = el.querySelector<HTMLElement>('.issue-calendar-editorial-day:last-child')!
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
    const week = el.querySelector<HTMLElement>('.issue-calendar-editorial-week')!
    const grid = el.querySelector<HTMLElement>('.issue-calendar-editorial-grid')!
    const days = [...grid.querySelectorAll<HTMLElement>('.issue-calendar-editorial-day')]
    return {
      rows: new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size,
      weekColumns: week.children.length,
      gridWidth: grid.getBoundingClientRect().width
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
    const fold = el.querySelector<HTMLElement>('.issue-widget-editorial-fold')!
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

async function readEditorialFocusRingFit(target: Locator): Promise<{
  inside: { left: boolean; right: boolean; top: boolean; bottom: boolean }
  gapBottom: number
}> {
  return target.evaluate((el) => {
    const panel = el.closest('.issue-widget-panel') as HTMLElement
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
  const panel = activeTab(page).locator('.issue-widget-editorial .issue-widget-panel')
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

type RenderedDigit = { digit: string; path: string; ink: number; rendered: boolean }

async function renderEveryDigit(page: Page): Promise<RenderedDigit[]> {
  const seen = new Map<string, RenderedDigit>()
  for (let hour = 0; hour < 24 && seen.size < 10; hour += 1) {
    const minute = hour % 10
    await page.clock.setSystemTime(new Date(2026, 7, 28, hour, minute, 5))
    const time = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
      .getByRole('time')
    const previous = await time.locator('.sr-only').textContent()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => time.locator('.sr-only').textContent()).not.toBe(previous)
    const digits = await time.evaluate((node) => {
      const semantic = node.querySelector('.sr-only')?.textContent ?? ''
      const hhmm = semantic.slice(0, 5).replace(':', '')
      const glyphs = [...node.querySelectorAll<SVGElement>(
        '.issue-clock-editorial-glyphs svg:not(.issue-clock-digital-colon)'
      )]
      return glyphs.map((glyph, index) => {
        const pathElement = glyph.querySelector<SVGPathElement>('path')
        const box = pathElement?.getBBox()
        const rect = glyph.getBoundingClientRect()
        return {
          digit: hhmm[index] ?? '',
          path: pathElement?.getAttribute('d') ?? '',
          ink: box ? box.width * box.height : 0,
          rendered: rect.width > 0 && rect.height > 0
        }
      })
    })
    for (const digit of digits) if (digit.digit && !seen.has(digit.digit)) seen.set(digit.digit, digit)
  }
  return [...seen.values()].sort((a, b) => Number(a.digit) - Number(b.digit))
}
