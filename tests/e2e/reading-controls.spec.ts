import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { DEFAULT_SETTINGS, type Article } from '../../src/shared/types'
import { juyaArticle } from './helpers'
import { getPlatformFontsForSelector } from './platform-fonts'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'

/** Nocturne 日历/胶囊夹具共用：期号链接同时作 guid，标题与发布日期由同一天派生。 */
function nocturneIssue(date: string): Article {
  return juyaArticle({
    guid: `https://daily.juya.uk/issues/${date}/`,
    link: `https://daily.juya.uk/issues/${date}/`,
    title: date,
    pubDate: `${date}T08:00:00Z`
  })
}

/** 读取 transform 的平移量（`matrix(a, b, c, d, tx, ty)` 的 tx/ty；`none` 视作 0）。
 *
 *  为什么拆开读而不再整串比对：过渡结束的边界上 `getComputedStyle` 会采样到矩阵的
 *  亚像素值（实测 80 次里 5–8 次读到 `0.999998` 这类已到位却非整数的终值），整串相等
 *  会把「已经到了」判成失败。这里只取平移量，判定交给 `expect.poll` + 两位小数取整：
 *  容差 ±0.005px，比 1px 的位移语义小两个数量级，既等得到终态落定，也不会放过错位。 */
const readTranslation = (locator: Locator): Promise<{ x: number; y: number }> =>
  locator.evaluate((el) => {
    const transform = getComputedStyle(el).transform
    if (transform === 'none') return { x: 0, y: 0 }
    const parts = transform.slice(transform.indexOf('(') + 1, -1).split(',').map(Number)
    return { x: parts[4] ?? 0, y: parts[5] ?? 0 }
  })

/** 断言元素稳定停在给定位移上（悬停向影子压 1px、按压再沉 2px）。 */
const expectTranslation = async (locator: Locator, x: number, y: number): Promise<void> => {
  await expect
    .poll(async () => {
      const translation = await readTranslation(locator)
      return `${translation.x.toFixed(2)},${translation.y.toFixed(2)}`
    })
    .toBe(`${x.toFixed(2)},${y.toFixed(2)}`)
}

/** 焦点环外缘是否完整落在面板可视区内。
 *
 *  外扩量按计算样式取（outline-width + outline-offset），不复制样式表取值；面板可视区 =
 *  面板 border box 内缩四边 border（滚动口裁剪到 padding box）。同时记录面板滚动位置，
 *  用来区分「键盘把末行滚进可视区」与「页面恰好排得下」。 */
const readRingFit = (target: Locator): Promise<{
  ring: number
  scrollTop: number
  maxScroll: number
  inside: { left: boolean; right: boolean; top: boolean; bottom: boolean }
  gap: { right: number; bottom: number }
}> =>
  target.evaluate((el) => {
    const panel = el.closest('.issue-widget-panel') as HTMLElement
    const panelBox = panel.getBoundingClientRect()
    const panelStyle = getComputedStyle(panel)
    const keyBox = el.getBoundingClientRect()
    const keyStyle = getComputedStyle(el)
    const ring =
      (Number.parseFloat(keyStyle.outlineWidth) || 0) +
      (Number.parseFloat(keyStyle.outlineOffset) || 0)
    const left = panelBox.left + (Number.parseFloat(panelStyle.borderLeftWidth) || 0)
    const right = panelBox.right - (Number.parseFloat(panelStyle.borderRightWidth) || 0)
    const top = panelBox.top + (Number.parseFloat(panelStyle.borderTopWidth) || 0)
    const bottom = panelBox.bottom - (Number.parseFloat(panelStyle.borderBottomWidth) || 0)
    return {
      ring,
      scrollTop: panel.scrollTop,
      maxScroll: panel.scrollHeight - panel.clientHeight,
      inside: {
        left: keyBox.left - ring >= left,
        right: keyBox.right + ring <= right,
        top: keyBox.top - ring >= top,
        bottom: keyBox.bottom + ring <= bottom
      },
      gap: {
        right: right - (keyBox.right + ring),
        bottom: bottom - (keyBox.bottom + ring)
      }
    }
  })

const cssColorLuminance = (value: string): number => {
  const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (!match) throw new Error(`不是 rgb()/rgba() 值：${value}`)
  const linearizeChannel = (channel: number): number => {
    const normalized = channel / 255
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  }
  return (
    0.2126 * linearizeChannel(Number(match[1])) +
    0.7152 * linearizeChannel(Number(match[2])) +
    0.0722 * linearizeChannel(Number(match[3]))
  )
}

test.describe('Y2K 仅时钟', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  test('液晶读数跨秒稳定，亮暗侧都有完整的控制和读数', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 800 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T07:30:00Z') })
    await page.clock.pauseAt(new Date('2026-08-28T07:34:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'y2k',
        juyaDarkStyleId: 'y2k',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
          calendar: { ...widgets.calendar, enabled: false }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const clock = panel.getByRole('group', { name: '本地时钟' })
    const readout = clock.getByRole('time')
    const mainDigits = readout.locator('.issue-clock-lcd-main')
    const seconds = readout.locator('.issue-clock-lcd-seconds')
    await expect(clock).toBeVisible()
    await expect(readout).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
    await expect(clock.getByText(/^Asia\/(Kolkata|Calcutta)$/)).toBeVisible()
    await expect(clock.getByText('UTC+5:30', { exact: true })).toBeVisible()
    await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
    await expect(mainDigits).toBeVisible()
    await expect(seconds).toBeVisible()
    const panelBox = (await panel.boundingBox())!
    const digitsBox = (await mainDigits.boundingBox())!
    expect(digitsBox.height).toBeGreaterThan((await seconds.boundingBox())!.height)
    expect(digitsBox.y).toBeGreaterThan((await collapse.boundingBox())!.y)

    const litSegment = mainDigits.locator('[data-lit]').first()
    const unlitSegment = mainDigits.locator('.issue-clock-lcd-segment:not([data-lit])').first()
    const lightInk = await litSegment.evaluate((element) => getComputedStyle(element).backgroundColor)
    expect(lightInk).not.toBe(await unlitSegment.evaluate((element) => getComputedStyle(element).backgroundColor))
    await page.clock.runFor(1_000)
    await expect(readout).toMatchAriaSnapshot(`- time: 01:04:06 PM`)
    expect(await mainDigits.boundingBox()).toEqual(digitsBox)
    expect(await panel.boundingBox()).toEqual(panelBox)

    // 翻转系统主题到暗侧（测试钩子）。
    // 53140ccc 曾把这里换成「在设置里把亮、暗风格都切到蒸汽梦核式」，但那段从没跑通：
    // 它没先打开设置面板（触发器不在 DOM 里，click 等到超时），而且把两种风格都切走后，
    // 下一行的 `[data-juya-variant="y2k-dark"]` 断言必然对不上 —— 本用例验的是同一套 Y2K
    // 小组件在暗侧的读数与键态，不是换风格（2026-12-09 复现并还原）。
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="y2k-dark"]')).toBeVisible()
    await expect(litSegment).not.toHaveCSS('background-color', lightInk)
    await expect(readout).toMatchAriaSnapshot(`- time: 01:04:06 PM`)

    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await collapse.press('Enter')
    await expect(capsule).toBeFocused()
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')
    await expect(capsule.getByRole('time').locator('.issue-clock-lcd-task')).toBeVisible()
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await expect(collapse).toHaveCSS('outline-style', 'solid')
  })

  test('24 小时制仅显示时分时，窗口随内容收窄', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 800 })
    await page.clock.setFixedTime(new Date('2026-08-28T07:34:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        juyaLightStyleId: 'y2k',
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
    await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 13:04`)
    await expect(clock.locator('.issue-clock-lcd-seconds')).toHaveCount(0)
    await expect(clock.getByText(/UTC/)).toHaveCount(0)
    const { panelWidth, frameWidth, rightGap } = await panel.evaluate((element) => {
      const panelBounds = element.getBoundingClientRect()
      const frameBounds = element.parentElement!.getBoundingClientRect()
      return {
        panelWidth: panelBounds.width,
        frameWidth: frameBounds.width,
        rightGap: frameBounds.right - panelBounds.right
      }
    })
    expect(panelWidth).toBeLessThan(frameWidth)
    expect(rightGap).toBeCloseTo(0)
  })
})

for (const themeMode of ['light', 'dark'] as const) {
  test(`Y2K 方键日历在 ${themeMode} 侧区分按键、当前期号、今天与焦点`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 850 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), earlier],
      settings: {
        themeMode,
        juyaLightStyleId: 'y2k',
        juyaDarkStyleId: 'y2k',
        readingWidgets: { ...widgets, clock: { ...widgets.clock, enabled: false } }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    await expect(reader.locator(`[data-juya-variant="y2k-${themeMode}"]`)).toBeVisible()
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const grid = calendar.locator('.issue-calendar-grid')
    const current = calendar.getByRole('button', { name: '2026年8月28日' })
    const earlierKey = calendar.getByRole('button', { name: '2026年8月27日' })
    const blank = calendar.getByTitle('2026年8月29日 · 无期号')

    await expect(prev).toBeDisabled()
    await expect(next).toBeDisabled()
    await expect(panel.getByRole('time')).toHaveCount(0)
    await expect(earlierKey).toHaveCSS('border-radius', '0px')
    await expect(prev).toHaveCSS('border-radius', '0px')
    const gridBox = (await grid.boundingBox())!
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    const monthBox = (await calendar.locator('.issue-calendar-month').boundingBox())!
    const collapseBox = (await collapse.boundingBox())!
    expect(prevBox.x).toBeCloseTo(gridBox.x)
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)
    expect(monthBox.x + monthBox.width / 2).toBeCloseTo(gridBox.x + gridBox.width / 2)
    expect(prevBox.y).toBeGreaterThan(collapseBox.y + collapseBox.height)

    const readSurface = (day: Element) => {
      const { color, backgroundImage, boxShadow } = getComputedStyle(day)
      const mark = getComputedStyle(day, '::after')
      return {
        color,
        backgroundImage,
        boxShadow,
        mark: mark.content !== 'none' && parseFloat(mark.width) >= 4 ? mark.backgroundColor : null
      }
    }
    const raised = await earlierKey.evaluate(readSurface)
    const held = await current.evaluate(readSurface)
    const flat = await blank.evaluate(readSurface)
    expect(raised.backgroundImage).toContain('linear-gradient')
    expect(raised.boxShadow).toContain('inset')
    expect(held.backgroundImage).not.toBe(raised.backgroundImage)
    expect(held.boxShadow).not.toBe(raised.boxShadow)
    expect(held.mark).toEqual(expect.any(String))
    expect(raised.mark).toBeNull()
    expect(flat).toMatchObject({ backgroundImage: 'none', boxShadow: 'none', mark: null })
    expect(flat.color).not.toBe(raised.color)
    await expect(prev).not.toHaveCSS('box-shadow', raised.boxShadow)
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).toHaveAttribute('aria-current', 'date')

    await collapse.press('Tab')
    await expect(earlierKey).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(current).toBeFocused()
    await expect(current).toHaveCSS('outline-style', 'solid')
    await expect(current).toHaveCSS('outline-width', '2px')
    await expect(current).not.toHaveCSS('outline-color', held.mark!)
    expect(await current.evaluate(readSurface)).toEqual(held)

    await earlierKey.hover()
    const hovered = await earlierKey.evaluate(readSurface)
    expect(hovered.backgroundImage).not.toBe(raised.backgroundImage)
    await page.mouse.down()
    expect(await earlierKey.evaluate((key) => key.matches(':active'))).toBe(true)
    expect((await earlierKey.evaluate(readSurface)).boxShadow).not.toBe(hovered.boxShadow)
    await page.mouse.up()
    await expect(earlierKey).toHaveAttribute('aria-pressed', 'true')
    expect(await earlierKey.evaluate(readSurface)).toEqual({ ...held, mark: null })
    await expect(current).toHaveAttribute('aria-current', 'date')
    await expect(current).toHaveAttribute('aria-pressed', 'false')
    expect((await current.evaluate(readSurface)).mark).toEqual(expect.any(String))

    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(blank).toHaveAttribute('aria-current', 'date')
    expect(await blank.evaluate(readSurface)).toEqual({ ...flat, mark: expect.any(String) })
    expect(await blank.ariaSnapshot()).toContain('2026年8月29日，今天，无期号')
    await expect(calendar.getByRole('button', { name: '2026年8月29日' })).toHaveCount(0)

    await collapse.press('Enter')
    await expect(capsule).toBeFocused()
    await expect(capsule).toHaveAccessibleDescription('展开期号日历')
    await expect(capsule.locator('svg')).toHaveCount(1)
    expect(await capsule.evaluate((button) => getComputedStyle(button, '::after').content)).toBe('none')
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
  })
}

// Match the width-consuming scrollbars in Electron while keeping this test headless.
const testWithScrollbars = test.extend({
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] }
})

testWithScrollbars('Y2K 方键日历按设置翻月，换期保留阅读位置与移出缓存的当前期号', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 560 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
  const september = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-09-02/',
    link: 'https://daily.juya.uk/issues/2026-09-02/',
    title: '2026-09-02',
    pubDate: '2026-09-02T08:00:00Z'
  })
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [september, juyaArticle(), earlier],
    settings: {
      juyaLightStyleId: 'y2k',
      readingWidgets: {
        ...widgets,
        calendar: { ...widgets.calendar, initialMonth: 'today', weekStartsOn: 'sunday' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const scroller = reader.locator('.view-scroll')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  const calendar = panel.getByRole('group', { name: /期号日历/ })
  const prev = calendar.getByRole('button', { name: '上个月' })
  const next = calendar.getByRole('button', { name: '下个月' })
  const grid = calendar.locator('.issue-calendar-grid')
  const weekdays = grid.locator('.issue-calendar-weekday')
  const augustIssue = calendar.getByRole('button', { name: '2026年8月28日' })
  const septemberIssue = calendar.getByRole('button', { name: '2026年9月2日' })

  await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
  await expect(prev).toBeDisabled()
  await expect(next).toBeEnabled()
  await expect(weekdays).toHaveText(['日', '一', '二', '三', '四', '五', '六'])
  const firstRow = await weekdays.evaluateAll((days) => days.map((day) => day.getBoundingClientRect().toJSON()))
  const firstDate = (await calendar.getByTitle('2026年8月1日 · 无期号').boundingBox())!
  expect(firstDate.x).toBeCloseTo(firstRow[6].x)
  const clockBox = (await clock.boundingBox())!
  const collapseBox = (await collapse.boundingBox())!
  const prevBox = (await prev.boundingBox())!
  const nextBox = (await next.boundingBox())!
  const augustGrid = (await grid.boundingBox())!
  const augustOverflow = await panel.evaluate((element) => element.scrollHeight - element.clientHeight)
  expect(augustOverflow).toBeGreaterThan(0)
  const raised = await next.evaluate((key) => getComputedStyle(key).backgroundImage)
  await next.hover()
  const hovered = await next.evaluate((key) => getComputedStyle(key).backgroundImage)
  expect(hovered).not.toBe(raised)
  const hoveredShadow = await next.evaluate((key) => getComputedStyle(key).boxShadow)
  await page.mouse.down()
  expect(await next.evaluate((key) => key.matches(':active'))).toBe(true)
  await expect(next).not.toHaveCSS('box-shadow', hoveredShadow)
  await page.mouse.up()

  await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
  await expect(calendar.locator('[aria-live="polite"]').getByText('2026年9月', { exact: true })).toBeAttached()
  await expect(next).toBeDisabled()
  await expect(next).toHaveCSS('background-image', 'none')
  await expect(prev).toBeEnabled()
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
  const septemberOverflow = await panel.evaluate((element) => element.scrollHeight - element.clientHeight)
  expect(septemberOverflow).toBe(0)
  expect(await clock.boundingBox()).toEqual(clockBox)
  expect(await collapse.boundingBox()).toEqual(collapseBox)
  expect(await prev.boundingBox()).toEqual(prevBox)
  expect(await next.boundingBox()).toEqual(nextBox)
  expect(await weekdays.evaluateAll((days) => days.map((day) => day.getBoundingClientRect().toJSON()))).toEqual(firstRow)
  const septemberGrid = (await grid.boundingBox())!
  const panelBox = (await panel.boundingBox())!
  expect(septemberGrid.height).toBeLessThan(augustGrid.height)
  expect(septemberGrid.x + septemberGrid.width / 2).toBeCloseTo(panelBox.x + panelBox.width / 2)

  await scroller.evaluate((element) => { element.scrollTop = 220 })
  await prev.press('Enter')
  await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
  await augustIssue.press('Enter')
  await expect(augustIssue).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0)
  await next.press('Enter')
  await septemberIssue.press('Enter')
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)

  await page.evaluate((removed) => {
    const readCache = window.opia.feedList
    window.opia.feedList = async (sourceId) => (await readCache(sourceId)).filter((article) => !removed.includes(article.guid))
  }, [september.guid, earlier.guid])
  await page.getByRole('banner').getByTitle('刷新').click()
  await prev.press('Enter')
  await expect(calendar.getByTitle('2026年8月27日 · 无期号')).toBeVisible()
  await next.press('Enter')
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
})

test('Y2K 方键日历也可从当前期号月份开始，以周一为每周首列', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 850 })
  await page.clock.setFixedTime(new Date(2026, 8, 2, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      juyaLightStyleId: 'y2k',
      readingWidgets: {
        ...widgets,
        calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
      }
    }
  })
  await openFirstArticle(page)
  const calendar = activeTab(page).getByRole('group', { name: '期号日历 2026年8月' })
  await expect(calendar.locator('.issue-calendar-weekday')).toHaveText(['一', '二', '三', '四', '五', '六', '日'])
  await expect(calendar.getByRole('button', { name: '2026年8月28日' })).toHaveAttribute('aria-pressed', 'true')
  await expect(calendar.getByRole('button', { name: '下个月' })).toBeEnabled()
})

test('Y2K 根据时钟单开和双开的实际宽度决定是否常驻', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      juyaLightStyleId: 'y2k',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const settings = page.getByRole('switch', { name: '期号日历' })
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const column = reader.locator('.juya-issue')

  await expect(panel).toBeVisible()
  const clockOnly = (await panel.boundingBox())!
  const columnBox = (await column.boundingBox())!
  expect(clockOnly.x).toBeGreaterThan(columnBox.x + columnBox.width)
  await collapse.press('Enter')
  await expect(capsule).toBeFocused()
  await expect(capsule).toHaveAttribute('title', '展开本地时钟')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()

  await openSettings(page)
  await settings.check()
  await readerTab.click()
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  const combined = (await panel.boundingBox())!
  expect(combined.width).toBeGreaterThan(clockOnly.width)
  expect(combined.x + combined.width).toBeCloseTo(clockOnly.x + clockOnly.width)
  const clock = (await panel.getByRole('group', { name: '本地时钟' }).boundingBox())!
  const calendar = (await panel.getByRole('group', { name: /期号日历/ }).boundingBox())!
  expect(clock.y + clock.height).toBeLessThanOrEqual(calendar.y)

  await collapse.press('Escape')
  await expect(capsule).toBeFocused()
  await page.setViewportSize({ width: 1600, height: 800 })
  await expect(collapse).toBeFocused()
  await page.setViewportSize({ width: 1180, height: 800 })
  await expect(capsule).toBeFocused()

  await page.setViewportSize({ width: 1300, height: 800 })
  await expect(collapse).toBeFocused()
  const zoomIn = page.getByTitle('放大')
  await zoomIn.click()
  await zoomIn.click()
  await expect(capsule).toBeVisible()
  await page.getByTitle('重置为 100%').click()
  await expect(panel).toBeVisible()
})

test('Y2K 短窄窗可操作第六周，换期及再次展开后焦点可见', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 31, 13, 4, 5))
  const augustEnd = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-31/',
    link: 'https://daily.juya.uk/issues/2026-08-31/',
    title: '2026-08-31',
    pubDate: '2026-08-31T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), augustEnd],
    settings: {
      juyaLightStyleId: 'y2k',
      readingWidgets: {
        ...widgets,
        calendar: { ...widgets.calendar, weekStartsOn: 'monday' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const endOfMonth = panel.getByRole('button', { name: '2026年8月31日' })
  const zoomIn = page.getByTitle('放大')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(panel).toHaveCSS('transition-duration', '0s')

  const width = (await panel.boundingBox())!.width
  await zoomIn.click()
  await expect(capsule).toBeVisible()
  await expect(zoomIn).toBeFocused()
  await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('105%')
  await capsule.press('Enter')
  expect((await panel.boundingBox())!.width).toBeCloseTo(width)
  await expect(endOfMonth).toHaveAttribute('aria-current', 'date')
  await endOfMonth.scrollIntoViewIfNeeded()
  await expect(endOfMonth).toBeInViewport({ ratio: 1 })
  await endOfMonth.click()
  await expect(capsule).toBeFocused()
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(collapse).toBeInViewport({ ratio: 1 })
  await expect(endOfMonth).toHaveAttribute('aria-pressed', 'true')
  await collapse.press('Escape')
  await expect(capsule).toBeFocused()

  const bodyLink = reader.locator('.juya-links').getByRole('link').first()
  const href = await bodyLink.getAttribute('href')
  await bodyLink.click()
  await reader.getByTitle('在浏览器打开原文').click()
  expect(await page.evaluate(() => window.__stubCalls.filter(([kind]) => kind === 'openExternal'))).toEqual([
    ['openExternal', href],
    ['openExternal', augustEnd.link]
  ])
})

test('Y2K 总开关及两个分项独立控制浮窗，并保留常驻开合偏好', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await loadApp(page, 'default', {
    settings: { juyaLightStyleId: 'y2k', issueWidgetExpanded: false }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const master = page.getByRole('switch', { name: '启用阅读小组件' })
  const clock = page.getByRole('switch', { name: '本地时钟' })
  const calendar = page.getByRole('switch', { name: '期号日历' })
  const seconds = page.getByRole('switch', { name: '显示秒数' })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })

  await expect(capsule).toBeVisible()
  await expect(panel).toHaveCount(1)
  await openSettings(page)
  await seconds.uncheck()
  await master.uncheck()
  await readerTab.click()
  await expect(panel).toHaveCount(0)
  await expect(capsule).toHaveCount(0)

  await openSettings(page)
  await master.check()
  await expect(seconds).not.toBeChecked()
  await clock.uncheck()
  await readerTab.click()
  await expect(capsule).toHaveAttribute('title', '展开期号日历')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(panel.getByRole('group', { name: /期号日历/ })).toBeVisible()
  await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(0)
  await collapse.press('Enter')

  await openSettings(page)
  await calendar.uncheck()
  await readerTab.click()
  await expect(panel).toHaveCount(0)
  await expect(capsule).toHaveCount(0)
  await openSettings(page)
  await clock.check()
  await calendar.check()
  await expect(seconds).not.toBeChecked()
  await readerTab.click()
  await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')
})

test('Y2K 浮窗随实际阅读风格切换，并在切回时恢复硬壳', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await loadApp(page, 'default', { settings: { juyaLightStyleId: 'y2k' } })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const styleTrigger = page.getByText('亮色风格', { exact: true }).locator('xpath=..').getByRole('button').first()
  const menu = page.locator('.menu-pop')
  const selectStyle = async (name: string): Promise<void> => {
    await openSettings(page)
    await styleTrigger.click()
    await menu.getByText(name, { exact: true }).click()
    await expect(menu).toBeHidden()
    await readerTab.click()
  }

  await expect(panel).toHaveCSS('border-radius', '0px')
  const y2kSurface = await panel.evaluate((element) => getComputedStyle(element).backgroundImage)
  expect(y2kSurface).toContain('linear-gradient')
  await selectStyle('纸感精读式')
  await expect(reader.locator('[data-juya-variant="folio-light"]')).toBeVisible()
  await expect(panel).toHaveCSS('border-bottom-right-radius', '12px')

  await selectStyle('波普艺术式')
  await expect(reader.locator('[data-juya-variant="pop-light"]')).toBeVisible()
  // 波普艺术式有自己的表面（2026-12-06，SPEC-2026-12-06-pop-reading-widgets / 票 01）：
  // 此前这里断言 background-image: none，语义是「波普式没有自己的小组件表面」。
  // 改为断言它确实有自己的表面，并带上专属类与变体标识。
  const popPanel = reader.locator('.issue-widget-pop .issue-widget-panel')
  await expect(popPanel).toBeVisible()
  expect(await popPanel.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(reader.locator('.issue-widget[data-issue-widget-variant="pop-light"]')).toBeVisible()
  await selectStyle('关闭（使用通用样式）')
  await expect(reader.locator('.reader-body')).toBeVisible()
  await expect(panel).toHaveCSS('background-image', 'none')

  await selectStyle('千禧网页式')
  await expect(reader.locator('[data-juya-variant="y2k-light"]')).toBeVisible()
  await expect(panel).toHaveCSS('background-image', y2kSurface)
})

for (const themeMode of ['light', 'dark'] as const) {
  test(`蒸汽梦核式 ${themeMode} 侧玻璃浮窗随风格生效，键盘开合保留焦点与 Tab 边界`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      settings: { themeMode, juyaLightStyleId: 'synthwave', juyaDarkStyleId: 'synthwave' }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    const variant = `synthwave-${themeMode}`
    const root = reader.locator('.issue-widget-synthwave')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const panelElement = root.locator('.issue-widget-panel')
    const collapse = root.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    await expect(reader.locator(`[data-juya-variant="${variant}"]`).first()).toBeVisible()
    await expect(root).toHaveAttribute('data-issue-widget-variant', variant)
    await expect(panel).toHaveCSS('border-top-width', '1px')
    // 票 02 四层架构：染色从面板 background-image 拆到面板 ::before（tint 层），
    // 面板自身 background-image 置 none，才能让下方 optics 层的位移透出来。
    await expect(panel).toHaveCSS('background-image', 'none')
    await expect
      .poll(() => panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
      .toMatch(/linear-gradient/)
    // 票 02：optics 层必须与面板**布局框**同尺寸同位置。尺寸由 ResizeObserver 从
    // offsetWidth/offsetHeight 重建 —— 曾用 rAF 去抖，隐藏窗口里 rAF 不推进，
    // optics 停在挂载首帧的 308px 而面板稳定在 293px，环带整段落在玻璃之外。
    await expect
      .poll(() => panel.evaluate((element) => {
        const optics = element.parentElement!.querySelector('.issue-widget-optics') as HTMLElement
        if (!optics) return null
        const a = optics.getBoundingClientRect()
        const b = element.getBoundingClientRect()
        return `${Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5 && Math.abs(a.top - b.top) < 0.5}`
      }))
      .toBe('true')
    // 三处硬约束（上一轮就死在这里，必须写死）
    const filterDef = await panel.evaluate((element) => {
      const def = document.querySelector('.issue-widget-refraction-definition filter')
      if (!def) return null
      return {
        filterUnits: def.getAttribute('filterUnits'),
        colorInterpolation: def.getAttribute('color-interpolation-filters'),
        hrefIsDataUrl: /^data:image\/png;base64,/.test(def.querySelector('feImage')?.getAttribute('href') ?? ''),
        opticsIsPanelSibling: element.parentElement!.querySelector('.issue-widget-optics')!.parentElement === element.parentElement
      }
    })
    expect(filterDef, '位移滤镜定义必须存在').not.toBeNull()
    expect(filterDef!.filterUnits, 'filterUnits 必须是 objectBoundingBox（userSpaceOnUse + 100% 会静默失效）').toBe('objectBoundingBox')
    expect(filterDef!.colorInterpolation, '必须显式 sRGB，否则 128 中性点漂移').toBe('sRGB')
    expect(filterDef!.hrefIsDataUrl, 'feImage 必须内联 data URL（外部 / DOM 引用式会静默失效）').toBe(true)
    expect(filterDef!.opticsIsPanelSibling, 'optics 必须是面板的兄弟（面板是后景根，子节点采样不到背景）').toBe(true)
    // 滤镜定义 SVG 被 portal 到 document.body，**不得占布局**：SVG 不写宽高属性时按默认 300×150
    // 排在 #root 之后，把文档撑高 150px —— 窗口多出一条外层滚动条，滚到底时标题栏与标签栏被
    // 一起滚出视口（2026-12-09 用户前台验收指出）。样式在 styles/index.css。
    const definitionBox = await page.evaluate(() => {
      const svg = document.querySelector('.issue-widget-refraction-definition')
      const box = svg?.getBoundingClientRect()
      const de = document.documentElement
      return {
        found: Boolean(svg),
        width: box?.width ?? -1,
        height: box?.height ?? -1,
        docOverflow: de.scrollHeight - de.clientHeight
      }
    })
    expect(definitionBox.found, '滤镜定义 SVG 必须存在').toBe(true)
    expect(definitionBox.width, '滤镜定义不得占宽度').toBe(0)
    expect(definitionBox.height, '滤镜定义不得占高度').toBe(0)
    expect(definitionBox.docOverflow, '窗口不得出现外层滚动（标题栏与标签栏会被滚出视口）').toBeLessThanOrEqual(0)
    await expect(panel.locator('.issue-widget-glass-surface')).toHaveCSS('background-image', /linear-gradient/)
    await page.screenshot({ path: testInfo.outputPath(`${themeMode}-page.png`), fullPage: true })
    await panel.screenshot({ path: testInfo.outputPath(`${themeMode}-panel.png`) })
    const synthwaveSurface = await panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage)

    const currentIssue = panel.getByRole('button', { name: '2026年8月28日' })
    await currentIssue.focus()
    await expect(currentIssue).toBeFocused()
    await currentIssue.press('Escape')
    await expect(capsule).toBeFocused()
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()

    await collapse.click()
    await expect(capsule).toBeFocused()
    await expect(panel).toHaveCount(0)
    await expect(panelElement).toHaveAttribute('inert', '')
    await expect(panelElement).toHaveAttribute('aria-hidden', 'true')
    expect(await panelElement.evaluate((element) => element.matches(':focus-within'))).toBe(false)
    await page.keyboard.press('Tab')
    await expect(capsule).not.toBeFocused()
    expect(await page.evaluate(() => (document.activeElement as HTMLElement).closest('.issue-widget-panel') === null)).toBe(true)
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).not.toBe('收起阅读小组件')
    await capsule.click()
    await expect(collapse).toBeFocused()

    const styleTrigger = page.getByText(`${themeMode === 'light' ? '亮色' : '暗色'}风格`, { exact: true }).locator('xpath=..').getByRole('button').first()
    const choose = async (name: string): Promise<void> => {
      await openSettings(page)
      await styleTrigger.click()
      await page.locator('.menu-pop').getByText(name, { exact: true }).click()
      await expect(page.locator('.menu-pop')).toBeHidden()
      await readerTab.click()
    }
    await choose(themeMode === 'light' ? '纸感精读式' : '暗夜精修式')
    await expect(root).toHaveCount(0)
    await expect
      .poll(() => panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
      .not.toBe(synthwaveSurface)
    await choose('关闭（使用通用样式）')
    await expect(reader.locator('.reader-body')).toBeVisible()
    await expect(root).toHaveCount(0)
    await expect(panel).toHaveCSS('background-image', 'none')
    await choose('蒸汽梦核式')
    await expect(root).toHaveAttribute('data-issue-widget-variant', variant)
    await expect
      .poll(() => panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
      .toBe(synthwaveSurface)
  })
}

test('回顶作用于当前阅读区，退场时移出键盘路径', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await loadApp(page, 'default')
  await openFirstArticle(page)
  const reader = activeTab(page)
  const scroller = reader.locator('.view-scroll')
  const backToTop = reader.getByRole('button', { name: '返回顶部' })
  await expect(backToTop).toHaveCount(0)
  await scroller.evaluate((element) => { element.scrollTop = element.clientHeight + 10 })
  await expect(backToTop).toBeVisible()
  await backToTop.press('Enter')
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0)
  await expect(backToTop).toHaveCount(0)
  await expect(scroller).toBeFocused()
})

test('窄窗日历跨月换期并恢复进度，收起后显示本地时钟', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 520 })
  await page.clock.setFixedTime(new Date(2026, 8, 2, 13, 4, 5))
  const september = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-09-02/',
    link: 'https://daily.juya.uk/issues/2026-09-02/',
    title: '2026-09-02',
    pubDate: '2026-09-02T08:00:00Z'
  })
  await loadApp(page, 'default', { articles: [september, juyaArticle()] })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const scroller = reader.locator('.view-scroll')
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const calendar = reader.getByRole('group', { name: /期号日历/ })
  await expect(capsule).toContainText('01:04')
  await scroller.evaluate((element) => { element.scrollTop = 220 })
  await capsule.press('Enter')
  await expect(reader.getByRole('button', { name: '收起阅读小组件' })).toBeFocused()
  await expect(calendar.getByRole('button', { name: '2026年9月2日' })).toHaveAttribute('aria-pressed', 'true')
  await expect(calendar.getByRole('button', { name: '2026年9月3日' })).toHaveCount(0)
  await calendar.getByRole('button', { name: '上个月' }).click()
  await calendar.getByRole('button', { name: '2026年8月28日' }).click()
  await expect(capsule).toBeFocused()
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0)
  await capsule.press('Enter')
  await expect(calendar.getByRole('button', { name: '2026年8月28日' })).toHaveAttribute('aria-pressed', 'true')
  await calendar.getByRole('button', { name: '下个月' }).click()
  await calendar.getByRole('button', { name: '2026年9月2日' }).click()
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
  await expect(page.evaluate(async () => (await window.opia.historyGet())['https://daily.juya.uk/issues/2026-08-28/']?.read)).resolves.toBe(true)
})

test('关闭小组件折叠设置，重新开启保留分项偏好', async ({ page }) => {
  await loadApp(page, 'default')
  await openSettings(page)
  const master = page.getByRole('switch', { name: '启用阅读小组件' })
  const clock = page.getByRole('switch', { name: '本地时钟' })
  const seconds = page.getByRole('switch', { name: '显示秒数' })
  await seconds.uncheck()
  await clock.uncheck()
  await expect(seconds).toHaveCount(0)
  await master.uncheck()
  await expect(clock).toHaveCount(0)
  await master.check()
  await expect(clock).not.toBeChecked()
  await clock.check()
  await expect(seconds).not.toBeChecked()
})

test('正文放大挤占右侧留白时自动收起，恢复缩放后重新展开', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await loadApp(page, 'default')
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(panel).toBeVisible()
  await page.getByRole('group', { name: '内容缩放' }).evaluate((element) => {
    for (let index = 0; index < 20; index += 1) {
      element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }))
    }
  })
  await expect(capsule).toBeVisible()
  await capsule.press('Enter')
  await expect(panel).toBeVisible()
  await page.getByTitle('放大').press('Escape')
  await expect(capsule).toBeFocused()
  await page.getByTitle('重置为 100%').click()
  await expect(panel).toBeVisible()
})

test('系统主题替换当前阅读模板后，按新正文宽度重新决定浮窗开合', async ({ page }) => {
  await page.setViewportSize({ width: 1232, height: 800 })
  await loadApp(page, 'default', { settings: { themeMode: 'system' } })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  await expect(reader.locator('[data-juya-variant="folio-light"]')).toBeVisible()
  await expect(capsule).toBeVisible()
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
  })
  await expect(reader.locator('[data-juya-variant="nocturne-dark"]')).toBeVisible()
  await expect(panel).toBeVisible()
  await expect(panel).toHaveCSS('background-image', 'none')
  await expect
    .poll(() => panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
    .toMatch(/radial-gradient/)
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: false }))
  })
  await expect(capsule).toBeVisible()
})

for (const nocturne of ['light', 'dark'] as const) {
  test(`暗夜精修式 ${nocturne} 侧展开为一片连续玻璃薄面，读正文仍是视觉中心`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      settings: { themeMode: nocturne, juyaLightStyleId: 'nocturne', juyaDarkStyleId: 'nocturne' }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const variant = `nocturne-${nocturne}`
    const root = reader.locator('.issue-widget-nocturne')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const collapse = root.getByRole('button', { name: '收起阅读小组件' })

    await expect(reader.locator(`[data-juya-variant="${variant}"]`).first()).toBeVisible()
    await expect(root).toHaveCount(1)
    await expect(root).toHaveAttribute('data-issue-widget-variant', variant)
    await expect(panel).toHaveCount(1)
    await expect(root.locator('.issue-widget-glass-surface')).toHaveCount(0)
    await expect
      .poll(() => panel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
      .toMatch(/radial-gradient/)
    const shell = await panel.evaluate((element) => {
      const style = getComputedStyle(element)
      const before = getComputedStyle(element, '::before')
      return {
        image: style.backgroundImage,
        blur: style.backdropFilter,
        inset: before.boxShadow
      }
    })
    // 半透明玻璃：面板自身不铺实心图，正文仍在背后经模糊可读；细微分隔与受光内描边挂在玻璃层上。
    expect(shell.image).toBe('none')
    expect(shell.blur).toMatch(/blur\(/)
    expect(shell.inset).toMatch(/inset/)
    // 控件、读数和可访问名称原样保留 —— 连续表面只是外观，不改变共享行为。
    await expect(collapse).toBeVisible()
    await expect(panel.getByText('阅读小组件', { exact: true })).toHaveCount(0)
    await expect(panel.getByRole('group', { name: /^期号日历 2026年8月$/ })).toBeVisible()
    const readout = panel.locator('time.issue-clock-time')
    await expect(readout).toBeVisible()
    // 与其他变体同一条语义：面板内的时分读数是一枚 time（视觉排布 aria-hidden，
    // 朗读串在同级 sr-only），不因换表面退化成普通 span。
    await expect(readout).toHaveAttribute('aria-hidden', 'true')
    await expect(readout).toHaveAttribute('dateTime', /.+/)
    await expect(readout).toHaveCount(1)
    // 默认设置为 12 小时制 + 秒数：读数仍按设置完整呈现，只是换了表面。
    await expect(readout).toContainText('01:04:05')
    await expect(readout).toContainText('PM')
    const clock = await readout.boundingBox()
    const calendar = await panel.getByRole('group', { name: /^期号日历/ }).boundingBox()
    expect(clock).not.toBeNull()
    expect(calendar).not.toBeNull()
    expect(calendar!.y).toBeGreaterThan(clock!.y + clock!.height - 1)
    const panelWidth = await panel.evaluate((element) => element.getBoundingClientRect().width)
    expect(panelWidth).toBeCloseTo(224)

    await panel.screenshot({ path: testInfo.outputPath(`${variant}-panel.png`) })
  })
}

for (const nocturne of ['light', 'dark'] as const) {
  test(`暗夜精修式 ${nocturne} 侧悬停只保留玻璃内阴影，收起键不离开右上角`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      settings: { themeMode: nocturne, juyaLightStyleId: 'nocturne', juyaDarkStyleId: 'nocturne' }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
    const shadow = (): Promise<string> =>
      panel.evaluate((element) => getComputedStyle(element).boxShadow)

    const resting = await shadow()
    expect(resting).toMatch(/inset/)
    await panel.hover()
    await expect.poll(shadow).toBe(resting)
    expect(await shadow()).toMatch(/inset/)

    const panelBox = await panel.boundingBox()
    const keyBox = await collapse.boundingBox()
    expect(panelBox).not.toBeNull()
    expect(keyBox).not.toBeNull()
    const gap = await panel.evaluate((element) => {
      const style = getComputedStyle(element)
      const border = Number.parseFloat(style.borderRightWidth) || 0
      const padding = Number.parseFloat(style.paddingRight) || 0
      return element.getBoundingClientRect().right - border - padding
    })
    expect(keyBox!.x + keyBox!.width).toBeCloseTo(gap, 1)
    expect(keyBox!.x).toBeGreaterThan(panelBox!.x + panelBox!.width / 2)
  })
}

test.describe('暗夜精修式期号日历 Nocturne04', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  const loaded = async (page: Page, nocturne: 'light' | 'dark', articles = [juyaArticle(), nocturneIssue('2026-08-27'), nocturneIssue('2026-09-02')]) => {
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles,
      settings: {
        themeMode: nocturne,
        juyaLightStyleId: 'nocturne',
        juyaDarkStyleId: 'nocturne',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'sunday', initialMonth: 'device' },
          clock: { ...widgets.clock, enabled: false }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    return { panel, calendar: panel.getByRole('group', { name: /期号日历/ }) }
  }

  for (const nocturne of ['light', 'dark'] as const) {
    test(`${nocturne} 侧日历为圆键七列网格，当前期号聚光方键、今天四芒星与焦点外环各自可辨`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const { panel, calendar } = await loaded(page, nocturne, [juyaArticle(), nocturneIssue('2026-09-27'), nocturneIssue('2026-08-27')])
      const grid = calendar.locator('.issue-calendar-grid')
      const prev = calendar.getByRole('button', { name: '上个月' })
      const next = calendar.getByRole('button', { name: '下个月' })
      const current = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      const available = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
      const blank = calendar.getByTitle('2026年8月29日 · 无期号')

      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      await expect(calendar.locator('.issue-calendar-weekday')).toHaveText(['日', '一', '二', '三', '四', '五', '六'])
      const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      expect(columns).toBe(7)

      const nav = await prev.evaluate((el) => getComputedStyle(el).borderRadius)
      expect(nav).toMatch(/(50%|9999px)/)
      const navBox = (await prev.boundingBox())!
      expect(navBox.width).toBeCloseTo(navBox.height, 0)
      const gridBox = (await grid.boundingBox())!
      expect(navBox.x).toBeCloseTo(gridBox.x, 0)
      const nextBox = (await next.boundingBox())!
      expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width, 0)
      await expect(calendar.locator('.issue-calendar-month')).toHaveCSS('text-align', 'center')

      const availableRadius = await available.evaluate((el) => getComputedStyle(el).borderRadius)
      expect(availableRadius).toMatch(/(50%|9999px)/)

      const shape = await current.evaluate((el) => {
        const style = getComputedStyle(el)
        const today = getComputedStyle(el, '::after')
        return {
          radius: style.borderRadius,
          background: style.backgroundImage,
          todayContent: today.content,
          todayShape: today.clipPath + today.maskImage,
          inset: style.boxShadow
        }
      })
      expect(shape.radius).not.toMatch(/(50%|9999px)/)
      expect(shape.background).toMatch(/gradient/)
      expect(shape.inset).toMatch(/inset/)
      expect(shape.todayContent).not.toBe('none')
      expect(shape.todayShape).toMatch(/polygon|url/)

      const blankState = await blank.evaluate((el) => {
        const alpha = (value: string): number => Number(value.match(/[\d.]+/g)?.[3] ?? 1)
        const cell = getComputedStyle(el)
        return { cell: alpha(cell.color), blank: cell.clipPath === 'none' }
      })
      expect(blankState.blank).toBe(true)
      expect(blankState.cell).toBeLessThan(0.4)
      expect(blankState.cell).toBeGreaterThan(0)

      await available.focus()
      const focus = await available.evaluate((el) => {
        const style = getComputedStyle(el)
        return { width: style.outlineWidth, style: style.outlineStyle }
      })
      expect(Number.parseFloat(focus.width)).toBeGreaterThanOrEqual(1)
      expect(focus.style).not.toBe('none')
      const currentOutline = await current.evaluate((el) => {
        const style = getComputedStyle(el)
        return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor }
      })
      expect(currentOutline.style).not.toBe('none')
      expect(currentOutline).not.toEqual(focus)

      await panel.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-calendar-panel.png`) })
      await grid.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-calendar-grid.png`) })
    })
  }

  test('今天无期号时有星无键，空月保留日期网格与旁注，六周月份完整且翻月换期恢复阅读位置', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const { panel, calendar } = await loaded(page, 'dark', [juyaArticle(), nocturneIssue('2026-08-27'), nocturneIssue('2026-10-02')])
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const scroller = activeTab(page).locator('.view-scroll')

    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const todayBlank = calendar.getByTitle('2026年8月29日 · 无期号')
    const todayStar = await todayBlank.evaluate((el) => {
      const star = getComputedStyle(el, '::after')
      return { content: star.content, shape: star.clipPath }
    })
    expect(todayStar.content).not.toBe('none')
    expect(todayStar.shape).toMatch(/polygon|url/)
    expect(await todayBlank.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
    expect(await todayBlank.evaluate((el) => el.tagName)).toBe('SPAN')

    await next.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(calendar.locator('.issue-calendar-empty')).toHaveText('本月无期号')
    await expect(calendar.locator('.issue-calendar-grid')).toBeVisible()
    expect(await calendar.locator('.issue-calendar-grid .issue-calendar-day').count()).toBe(30)
    await next.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    await expect(calendar.locator('.issue-calendar-empty')).toHaveCount(0)
    await expect(next).toBeDisabled()

    await scroller.evaluate((el) => { el.scrollTop = 240 })
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(240)
    await calendar.getByRole('button', { name: '2026年10月2日', exact: true }).press('Enter')
    await expect(calendar.getByRole('button', { name: '2026年10月2日', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
    await prev.press('Enter')
    await prev.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await calendar.getByRole('button', { name: '2026年8月28日', exact: true }).press('Enter')
    await expect(calendar.getByRole('button', { name: '2026年8月28日', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(240)
    await expect(panel).toBeVisible()
  })
})


test.describe('暗夜精修式日历反馈 Nocturne05', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  const loaded = async (page: Page, nocturne: 'light' | 'dark', reducedMotion: 'reduce' | 'no-preference') => {
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      articles: [juyaArticle(), nocturneIssue('2026-08-27'), nocturneIssue('2026-09-27'), nocturneIssue('2026-10-02'), nocturneIssue('2026-12-02')],
      settings: {
        themeMode: nocturne,
        juyaLightStyleId: 'nocturne',
        juyaDarkStyleId: 'nocturne',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'sunday', initialMonth: 'device' },
          clock: { ...widgets.clock, enabled: false }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    return { panel, calendar: panel.getByRole('group', { name: /期号日历/ }) }
  }

  for (const nocturne of ['light', 'dark'] as const) {
    test(`${nocturne} 侧日期阴影与邻键反光双向渐变`, async ({ page }) => {
      const { calendar } = await loaded(page, nocturne, 'no-preference')
      const day = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
      const current = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      await day.waitFor()
      await page.evaluate(() => document.fonts.ready)
      await calendar.hover()
      await page.mouse.move(0, 0)
      await calendar.evaluate(element => {
        element.addEventListener('transitionend', event => {
          if (!(event instanceof TransitionEvent) || !(event.target instanceof HTMLElement)) return
          if (event.propertyName === 'box-shadow' || (event.pseudoElement === '::before' && event.propertyName === 'opacity')) {
            event.target.dataset.lastTransition = event.propertyName
          }
        })
      })
      for (const [target, adjacent] of [[day, current], [current, day]] as const) {
        await target.hover()
        await expect(target).toHaveAttribute('data-last-transition', 'box-shadow')
        await expect(adjacent).toHaveAttribute('data-last-transition', 'opacity')
        await calendar.evaluate(element => {
          element.querySelectorAll('[data-last-transition]').forEach(key => key.removeAttribute('data-last-transition'))
        })
        await page.mouse.move(0, 0)
        await expect(target).toHaveAttribute('data-last-transition', 'box-shadow')
        await expect(adjacent).toHaveAttribute('data-last-transition', 'opacity')
      }
    })

    test(`${nocturne} 侧翻月沿方向短滑、导航不动，连点停在最后月份`, async ({ page }, testInfo) => {
      const { panel, calendar } = await loaded(page, nocturne, 'no-preference')
      const grid = calendar.locator('.issue-calendar-grid')
      const next = calendar.getByRole('button', { name: '下个月' })
      const prev = calendar.getByRole('button', { name: '上个月' })

      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      await expect(panel).toHaveCSS('transform', 'none')
      const navBox = (await next.boundingBox())!
      const panelBox = (await panel.boundingBox())!
      expect((await grid.evaluate((el) => el.getAnimations())).length).toBe(0)

      const turn = (button: Locator) => button.evaluate(async (element) => {
        const host = element.closest('.issue-calendar')!
        ;(element as HTMLButtonElement).click()
        await Promise.resolve()
        const animations = host.querySelector('.issue-calendar-grid')!.getAnimations()
        const effect = animations[0]?.effect as KeyframeEffect
        return { count: animations.length, start: effect.getKeyframes()[0].transform, duration: effect.getTiming().duration }
      })
      const forward = await turn(next)
      expect(forward.start).toMatch(/translateX\(7px\)/)
      expect(Number(forward.duration)).toBeLessThan(400)
      await expect(next).toHaveCSS('transform', 'none')
      expect((await next.boundingBox())!.x).toBeCloseTo(navBox.x, 0)

      await turn(next)
      await turn(next)
      const reverse = await turn(prev)
      await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
      expect(reverse.count).toBe(1)
      expect(reverse.start).toMatch(/translateX\(-7px\)/)
      expect((await grid.evaluate((el) => el.getAnimations())).length).toBeLessThanOrEqual(1)
      await expect.poll(() => grid.evaluate((el) => el.getAnimations().length)).toBe(0)
      expect(await grid.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
      expect(await calendar.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
      expect((await panel.boundingBox())!.x).toBeCloseTo(panelBox.x, 0)
      expect((await panel.boundingBox())!.y).toBeCloseTo(panelBox.y, 0)
      await expect(calendar).toBeVisible()
      await panel.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-calendar-settled.png`) })
    })
  }

  test('悬停受光、按下面内陷不移位、禁用键无反馈，四芒星与当前键叠合、焦点可辨', async ({ page }, testInfo) => {
    const { calendar } = await loaded(page, 'dark', 'no-preference')
    const key = (name: string): Locator => calendar.getByRole('button', { name, exact: true })
    const current = key('2026年8月28日')
    const neighbor = key('2026年8月27日')
    const read = (locator: Locator): Promise<{ shadow: string; transform: string; outline: string }> =>
      locator.evaluate((el) => {
        const style = getComputedStyle(el)
        return { shadow: style.boxShadow, transform: style.transform, outline: style.outlineStyle }
      })

    const rest = await read(neighbor)
    await neighbor.hover()
    const settle = (key: Locator) => key.evaluate(async element => {
      await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
    })
    await settle(neighbor)
    const hover = await read(neighbor)
    expect(hover.shadow).not.toBe(rest.shadow)
    expect(hover.transform).toBe('none')
    expect((await read(current)).shadow).not.toBe(hover.shadow)
    await calendar.screenshot({ path: testInfo.outputPath('nocturne-dark-calendar-hover.png') })

    const before = (await current.boundingBox())!
    await current.hover()
    await expect.poll(async () => (await read(current)).shadow).toBe(hover.shadow)
    await page.mouse.down()
    await settle(current)
    const down = await read(current)
    expect(down.shadow.match(/inset/g)).toHaveLength(2)
    expect(down.shadow).not.toBe(hover.shadow)
    expect(down.transform).toBe('none')
    expect((await current.boundingBox())!.x).toBeCloseTo(before.x, 0)
    await page.mouse.move(0, 0)
    await page.mouse.up()
    expect((await current.boundingBox())!.x).toBeCloseTo(before.x, 0)
    await expect(current).toHaveAttribute('aria-pressed', 'true')

    const prev = calendar.getByRole('button', { name: '上个月' })
    await expect(prev).toBeDisabled()
    const disabledShadow = await prev.evaluate(element => getComputedStyle(element).boxShadow)
    await prev.hover({ force: true, position: { x: 2, y: 2 } })
    await page.mouse.down()
    await expect(prev).toHaveCSS('transform', 'none')
    await expect(prev).toHaveCSS('box-shadow', disabledShadow)
    await page.mouse.up()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')

    await page.keyboard.press('Tab')
    await neighbor.focus()
    expect(await neighbor.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
    const focus = await read(neighbor)
    expect(focus.outline).toBe('solid')

    await current.focus()
    const pair = await current.evaluate((el) => {
      const star = getComputedStyle(el, '::after')
      return { content: star.content, shape: star.clipPath, outline: getComputedStyle(el).outlineStyle }
    })
    expect(pair.content).not.toBe('none')
    expect(pair.shape).toMatch(/polygon|url/)
    expect(pair.outline).toBe('solid')
    expect(await current.evaluate((el) => getComputedStyle(el).borderRadius)).not.toMatch(/50%/)
    expect(await neighbor.evaluate((el) => getComputedStyle(el).borderRadius)).toMatch(/50%/)
    await calendar.screenshot({ path: testInfo.outputPath('nocturne-dark-calendar-focus.png') })
  })

  test('减少动效时翻月无滑动，月份与按键反馈仍可用', async ({ page }) => {
    const { calendar } = await loaded(page, 'dark', 'reduce')
    const next = calendar.getByRole('button', { name: '下个月' })
    const key = calendar.getByRole('button', { name: '2026年8月27日', exact: true })

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    const grid = calendar.locator('.issue-calendar-grid')
    expect(await grid.evaluate((el) => el.getAnimations().length)).toBe(0)
    expect(await grid.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
    await calendar.getByRole('button', { name: '上个月' }).click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await key.focus()
    await expect(key).toHaveCSS('outline-style', 'solid')
    const resting = await key.evaluate((el) => getComputedStyle(el).boxShadow)
    await key.hover()
    expect(await key.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(resting)
    await expect(key).toHaveCSS('transform', 'none')
  })
})

test.describe('暗夜精修式胶囊与窄窗 Nocturne06', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  const loaded = async (page: Page, width: number, clock: boolean, calendar: boolean, expanded = true, themeMode: 'light' | 'dark' = 'dark') => {
    await page.setViewportSize({ width, height: width < 1200 ? 560 : 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), nocturneIssue('2026-08-27'), nocturneIssue('2026-09-02')],
      settings: {
        themeMode,
        juyaLightStyleId: 'nocturne',
        juyaDarkStyleId: 'nocturne',
        issueWidgetExpanded: expanded,
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'sunday', initialMonth: 'device', enabled: calendar },
          clock: { ...widgets.clock, enabled: clock }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    return {
      reader,
      root: reader.locator('.issue-widget-nocturne'),
      panel: reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true }),
      capsule: reader.getByRole('button', { name: '展开阅读小组件' }),
      collapse: reader.getByRole('button', { name: '收起阅读小组件' })
    }
  }

  for (const [clock, calendar] of [[true, true], [true, false], [false, true]] as const) {
    test(`启用时钟=${clock} 日历=${calendar} 时不保留禁用区，胶囊随内容收窄`, async ({ page }, testInfo) => {
      const { reader, root, panel, capsule } = await loaded(page, 1600, clock, calendar)
      const calendarRegion = panel.getByRole('group', { name: /期号日历/ })
      await expect(root).toHaveAttribute('data-expanded', 'true')
      await expect(panel.locator('.issue-clock-nocturne')).toHaveCount(clock ? 1 : 0)
      await expect(calendarRegion).toHaveCount(calendar ? 1 : 0)
      const panelBox = (await panel.boundingBox())!
      const clockBox = clock ? await panel.locator('.issue-clock-nocturne').boundingBox() : null
      const calendarBox = calendar ? await calendarRegion.boundingBox() : null
      expect(panelBox.width).toBeCloseTo(224)
      if (clockBox && calendarBox) expect(clockBox.y + clockBox.height).toBeLessThanOrEqual(calendarBox.y)
      else expect(clockBox ?? calendarBox).not.toBeNull()

      await expect(panel).toHaveCSS('transition-duration', '0s')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await reader.getByRole('button', { name: '收起阅读小组件' }).click()
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(reader.locator('.issue-widget-panel')).toHaveCSS('transform', 'none')
      await expect(reader.locator('.issue-widget-panel')).toHaveCSS('visibility', 'hidden')
      await expect(capsule).toBeVisible()
      await expect(capsule.locator('time')).toHaveCount(clock ? 1 : 0)
      await expect(capsule.locator('svg')).toHaveCount(calendar ? 1 : 0)
      if (clock) await expect(capsule.locator('time')).toHaveText(/^01:04\s*PM$/)
      await expect(capsule).toHaveCSS('height', '28px')
      expect(await capsule.evaluate(button => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight)).toBe(true)
      expect((await capsule.boundingBox())!.width).toBe(clock ? (calendar ? 72 : 52) : 28)
      await capsule.screenshot({ path: testInfo.outputPath(`nocturne06-capsule-${Number(clock)}${Number(calendar)}.png`) })

      await capsule.click()
      await expect(root).toHaveAttribute('data-expanded', 'true')
      if (calendar) await expect(calendarRegion).toHaveAccessibleName('期号日历 2026年8月')
      await reader.locator('.issue-widget-panel').screenshot({ path: testInfo.outputPath(`nocturne06-panel-${Number(clock)}${Number(calendar)}.png`) })
    })
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`${theme} 鼠标收起面板到胶囊并移走焦点时，外圈不会闪现文字色`, { tag: '@shared-widget' }, async ({ page }) => {
      const { root, capsule, collapse } = await loaded(page, 1600, true, true, true, theme)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const outlines = await root.locator('.issue-widget-capsule').evaluateHandle(button => {
        const colors: string[] = []
        button.addEventListener('transitionrun', event => {
          if (event instanceof TransitionEvent && event.target === button && event.propertyName === 'outline-color') {
            colors.push(getComputedStyle(button).outlineColor)
          }
        })
        return colors
      })
      await collapse.click()
      await expect(capsule).toBeFocused()
      await expect(root).not.toHaveAttribute('data-pointer-fold')
      await expect(capsule).toHaveCSS('outline-style', 'none')
      await capsule.blur()
      await expect(capsule).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
      expect(await outlines.jsonValue()).toEqual([])
    })

    test(`${theme} 胶囊高光沿玻璃内缘跟随指针并淡入淡出，读数与热区不动`, async ({ page }) => {
      const { capsule, collapse } = await loaded(page, 1000, true, true, false, theme)
      await expect(capsule).toBeVisible()
      const box = (await capsule.boundingBox())!
      const time = await capsule.locator('time').boundingBox()
      const rim = capsule.locator('.issue-widget-capsule-rim')
      await expect(rim).toHaveCSS('mask-composite', 'exclude, exclude')
      await expect(rim).toHaveCSS('mask-clip', 'content-box, border-box')
      await expect(rim).toHaveCSS('padding', '2px')
      await expect(rim).toHaveCSS('pointer-events', 'none')
      const shine = () => rim.evaluate(element => {
        const style = getComputedStyle(element, '::before')
        const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform)
        return { opacity: Number(style.opacity), x: matrix.m41, y: matrix.m42, duration: style.transitionDuration }
      })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.mouse.move(box.x + 12, box.y + 9)
      await expect.poll(async () => (await shine()).opacity).toBe(0.5)
      expect((await shine()).duration).not.toBe('0s')
      await expect.poll(async () => (await shine()).x).toBeLessThan(-20)
      await expect.poll(async () => (await shine()).y).toBeLessThan(-4)
      await page.mouse.move(box.x + box.width - 12, box.y + box.height - 9)
      await expect.poll(async () => (await shine()).x).toBeGreaterThan(20)
      await expect.poll(async () => (await shine()).y).toBeGreaterThan(4)
      expect(await capsule.evaluate(button => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight)).toBe(true)
      expect(await capsule.boundingBox()).toEqual(box)
      expect(await capsule.locator('time').boundingBox()).toEqual(time)
      await page.mouse.move(box.x - 20, box.y)
      await expect.poll(shine).toMatchObject({ opacity: 0, x: 0, y: 0 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await capsule.hover({ position: { x: 12, y: 9 } })
      expect(await shine()).toMatchObject({ opacity: 0.5, x: 0, y: 0, duration: '0s' })
      await capsule.click()
      await collapse.click()
      await expect(capsule).toHaveCSS('outline-style', 'none')
      await capsule.press('Enter')
      await page.keyboard.press('Escape')
      await expect(capsule).toBeFocused()
      await expect(capsule).toHaveCSS('outline-style', 'solid')
      await expect(capsule).toHaveCSS('outline-offset', '2px')
    })

    test(`${theme} 开合中段只显示连续的玻璃外壳，反向操作从当前轮廓接续`, async ({ page }) => {
      const { root, capsule, collapse } = await loaded(page, 1000, true, true, false, theme)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await expect(capsule).toBeVisible()
      const sample = async (opening: boolean, progress: number) => root.evaluate((element, args) => {
        const surface = element.querySelector<HTMLElement>('.issue-widget-panel')!
        const compact = element.querySelector<HTMLElement>('.issue-widget-capsule-wrap')!
        const toggle = element.querySelector<HTMLElement>(args.opening ? '.issue-widget-capsule' : '.issue-widget-collapse-nocturne')!
        const before = getComputedStyle(surface).clipPath
        toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
        return Promise.resolve().then(() => {
          const animations = element.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSTransition)
          const shape = animations.find(animation => animation.transitionProperty === 'clip-path')!
          const duration = Number(shape.effect!.getComputedTiming().duration)
          for (const animation of animations) {
            animation.pause()
            animation.currentTime = 0
          }
          const start = getComputedStyle(surface).clipPath
          for (const animation of animations) animation.currentTime = duration * args.progress
          const opacity = (node: Element) => Number(getComputedStyle(node).opacity)
          return {
            before, start, clip: getComputedStyle(surface).clipPath, glass: opacity(surface),
            capsule: opacity(compact), clock: opacity(surface.querySelector('.issue-clock-nocturne')!),
            dates: opacity(surface.querySelector('.issue-calendar-nocturne')!)
          }
        })
      }, { opening, progress })
      const opening = await sample(true, 0.25)
      expect(opening.clip).not.toEqual(opening.start)
      expect(opening.glass).toBeGreaterThan(0.9)
      expect([opening.clock, opening.dates, opening.capsule]).toEqual([0, 0, 0])
      const reverse = await sample(false, 0.5)
      expect(reverse.start).toEqual(reverse.before)
      expect(reverse.clip).not.toEqual(reverse.start)
      const settle = () => root.evaluate(element => {
        for (const animation of element.getAnimations({ subtree: true })) {
          if (animation instanceof CSSTransition) animation.finish()
        }
      })
      await settle()
      await expect(capsule).toBeFocused()
      await capsule.click()
      await settle()
      await expect(collapse).toBeFocused()
      const closing = await sample(false, 0.5)
      expect(closing.glass).toBeGreaterThan(0.9)
      expect([closing.clock, closing.dates, closing.capsule]).toEqual([0, 0, 0])
      await settle()
      await capsule.press('Enter')
      await expect(collapse).toBeFocused()
      expect(await root.locator('.issue-widget-panel').evaluate(node => node.getAnimations().length)).toBe(0)
    })
  }

  test('窄窗临时展开以外部点击与换期收起，Esc 回胶囊，宽窗偏好与浏览月份保留', async ({ page }) => {
    const { reader, root, panel, capsule } = await loaded(page, 1000, true, true)
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()

    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(reader.getByRole('button', { name: '收起阅读小组件' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    await capsule.press('Enter')
    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await page.mouse.click(20, 300)
    await expect(root).toHaveAttribute('data-expanded', 'false')

    await capsule.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await calendar.getByRole('button', { name: '2026年9月2日', exact: true }).press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(reader.locator('.issue-widget-panel')).toHaveCSS('transition', 'none')
  })

  test('全部关闭时浮窗与胶囊都不出现', async ({ page }) => {
    await loaded(page, 1000, false, false)
    await expect(activeTab(page).locator('.issue-widget-nocturne')).toHaveCount(0)
    await expect(activeTab(page).getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  })
})


test.describe('暗夜精修式天空与氛围 Nocturne07', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 四边与四角视差不撑开滚动区，收起后天空贴合胶囊`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await loadApp(page, 'default', {
        articles: [juyaArticle()],
        settings: { themeMode, juyaLightStyleId: 'nocturne', juyaDarkStyleId: 'nocturne' }
      })
      await openFirstArticle(page)
      const root = activeTab(page).locator('.issue-widget-nocturne')
      const panel = root.locator('.issue-widget-panel')
      await expect(root).toHaveAttribute('data-sky', 'animated')
      await panel.hover()
      await page.evaluate(() => document.fonts.ready)
      const size = () => panel.evaluate(element => [
        element.clientWidth, element.clientHeight, element.scrollWidth, element.scrollHeight
      ])
      const baseline = await size()
      expect(baseline.slice(0, 2)).toEqual(baseline.slice(2))
      const restingShadow = await panel.evaluate(element => getComputedStyle(element).boxShadow)
      const box = (await panel.boundingBox())!
      for (const horizontal of [0.08, 0.5, 0.92]) {
        for (const vertical of [0.08, 0.5, 0.92]) {
          if (horizontal === 0.5 && vertical === 0.5) continue
          await panel.hover({ position: { x: box.width * horizontal, y: box.height * vertical } })
          await expect(panel.locator('.issue-widget-parallax')).not.toHaveCSS('translate', '0px')
          expect(await size()).toEqual(baseline)
        }
      }
      if (themeMode === 'dark') {
        const glow = await panel.locator('.issue-widget-sky').evaluate(element => {
          const style = getComputedStyle(element, '::after')
          return { opacity: Number(style.opacity), image: style.backgroundImage }
        })
        expect(glow.opacity).toBeGreaterThan(0)
        expect(glow.opacity).toBeLessThanOrEqual(0.2)
        expect(glow.image).toContain('linear-gradient')
      } else {
        const haze = panel.locator('.issue-widget-parallax')
        await expect(haze).toHaveCSS('transition-property', 'translate')
        await haze.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
        await expect(panel).toHaveCSS('box-shadow', restingShadow)
        expect(await panel.locator('.issue-widget-sky').evaluate(element =>
          getComputedStyle(element, '::after').backgroundImage
        )).toBe('none')
        await page.mouse.move(0, 0)
        await expect(haze).toHaveCSS('translate', '0px')
      }
      await root.getByRole('button', { name: '收起阅读小组件' }).click()
      const capsuleSky = root.locator('.issue-widget-capsule-sky')
      await expect(capsuleSky).toBeVisible()
      expect(await capsuleSky.evaluate(element =>
        parseFloat(getComputedStyle(element).borderRadius) >= element.clientHeight / 2
      )).toBe(true)
    })
  }

  const skyStyle = async (sky: Locator) => sky.evaluate((el) => {
    const layer = el.querySelector<HTMLElement>('.issue-widget-sky')!
    const after = getComputedStyle(layer, '::before')
    return {
      background: after.backgroundImage,
      position: getComputedStyle(layer).position,
      pointerEvents: getComputedStyle(layer).pointerEvents,
      playState: after.animationPlayState,
      animation: after.animationName,
      transform: after.transform
    }
  })
  const skyPaint = async (sky: Locator) => {
    const shot = await sky.screenshot()
    const box = (await sky.boundingBox())!
    return { bytes: shot.length, height: box.height, width: box.width }
  }
  /** 指针每次移动都触发一帧的整棵浮窗重渲染：在面板、天空层、视差层各插一支不承载视觉的探针，
   *  并记录视差层的 `translate`。只写 CSS 变量时探针保留、位移持续改变；若 pointermove 回到 setState，
   *  React 会以新的 DOM 抹掉探针。 */
  type PointerTrace = HTMLElement & {
    moveTrace?: { count: number; parallax: string[]; keeps: boolean[] }
  }
  const tracePointerMoves = (sky: Locator) => sky.evaluate((element) => {
    const host = element as PointerTrace
    const parallax = element.querySelector<HTMLElement>('.issue-widget-parallax')!
    const trace = host.moveTrace = { count: 0, parallax: [], keeps: [] }
    host.addEventListener('pointermove', () => {
      trace.count += 1
      trace.parallax.push(getComputedStyle(parallax).translate)
      trace.keeps.push(element.hasAttribute('data-probe') && parallax.isConnected)
    })
    element.setAttribute('data-probe', '')
    parallax.setAttribute('data-probe', '')
  })
  const readPointerTrace = async (sky: Locator, label: string) => {
    const trace = await sky.evaluate((element) => (element as PointerTrace).moveTrace)
    expect(trace?.count ?? 0, `${label} 确有 pointermove 生效`).toBeGreaterThan(1)
    expect(trace!.keeps.every(Boolean), `${label} 指针移动不得替换浮窗 DOM（不得 setState 重渲染）`).toBe(true)
    expect(new Set(trace!.parallax).size, `${label} 视差随指针连续改变`).toBeGreaterThan(1)
    expect(await sky.evaluate((element) => element.hasAttribute('data-probe')), `${label} 面板探针仍在`).toBe(true)
  }

  test('天空在滚动前后都可见，收起、隐藏与非活跃时暂停，减少动效时指针不再产生位移', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 700 })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), juyaArticle({ guid: 'https://daily.juya.uk/issues/2026-08-27/', link: 'https://daily.juya.uk/issues/2026-08-27/', title: '2026-08-27', pubDate: '2026-08-27T08:00:00Z' })],
      settings: { themeMode: 'dark', juyaDarkStyleId: 'nocturne', readingWidgets: { ...widgets, calendar: { ...widgets.calendar, enabled: true } } }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-nocturne')
    const sky = root.locator('.issue-widget-panel')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(root).toHaveAttribute('data-active', 'true')

    // 无头页的 document.hidden 为真，应用启动即挂 data-app-hidden；先模拟可见，再按真实交互逐步验证暂停门。
    const setHidden = (hidden: boolean) => page.evaluate((next) => {
      const root = document.documentElement
      if (next) root.setAttribute('data-app-hidden', '')
      else root.removeAttribute('data-app-hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await setHidden(false)

    const assertSkyVisible = async (label: string) => {
      const style = await skyStyle(sky)
      expect(style.background, `${label} 天空背景应立即绘制`).not.toBe('none')
      expect(style.background, `${label} 天空须是本变体的渐变`).toContain('radial-gradient')
      expect(style.position, `${label} 天空层应是面板内固定层`).toBe('absolute')
      expect(style.pointerEvents, `${label} 装饰不拦截输入`).toBe('none')
      const paint = await skyPaint(sky)
      expect(paint.bytes, `${label} 面板实际绘制出像素`).toBeGreaterThan(2000)
      expect(paint.height, `${label} 面板有可绘制面积`).toBeGreaterThan(120)
      return style
    }
    const before = await assertSkyVisible('滚动前')
    expect(before.animation).toContain('jy-noct-sky-')
    await sky.screenshot({ path: testInfo.outputPath('nocturne07-sky-before-scroll.png') })

    const scroller = reader.locator('.view-scroll').first()
    await scroller.evaluate((el) => { el.scrollTop = 700 })
    await expect.poll(() => scroller.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(200)
    const after = await assertSkyVisible('滚动后')
    expect(after.animation, '滚动不改变天空动画').toBe(before.animation)
    expect(after.background, '滚动不改变天空背景').toBe(before.background)
    await sky.screenshot({ path: testInfo.outputPath('nocturne07-sky-after-scroll.png') })
    await scroller.evaluate((el) => { el.scrollTop = 0 })

    const staticSky = (await skyStyle(sky)).background
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const calm = await skyStyle(sky)
    expect(calm.animation, '减少动效时撤掉天空动画').toBe('none')
    expect(calm.transform, '减少动效时晨雾漂移复位').toBe('none')
    expect(calm.background, '减少动效保留静态天空').toBe(staticSky)
    const layerBox = async () => (await root.locator('.issue-widget-sky').boundingBox())!
    const beforePointer = await layerBox()
    await sky.evaluate((el) => {
      const box = el.getBoundingClientRect()
      el.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + 12, clientY: box.top + 8, bubbles: true }))
      el.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width - 12, clientY: box.top + box.height - 8, bubbles: true }))
    })
    expect(await sky.evaluate((el) => el.querySelectorAll('.issue-widget-sky-cursor').length), '减少动效时不挂指针光点').toBe(0)
    expect((await skyStyle(sky)).background, '减少动效时指针不改变天空').toBe(staticSky)
    const afterPointer = await layerBox()
    expect(afterPointer.x, '指针视差不动面板与文字').toBeCloseTo(beforePointer.x, 1)
    expect(afterPointer.y, '指针视差不动面板与文字').toBeCloseTo(beforePointer.y, 1)

    // 指针进入面板：视差只挪背景位置，不得把 ::after 的动画与背景一起撤掉。
    const skyDetail = async (label: string) => {
      const state = await sky.evaluate((el) => {
        const layer = el.querySelector<HTMLElement>('.issue-widget-sky')!
        const after = getComputedStyle(layer, '::before')
        const parallax = el.querySelector<HTMLElement>('.issue-widget-parallax')
        return {
          background: after.backgroundImage,
          animation: after.animationName,
          dx: getComputedStyle(el).getPropertyValue('--nocturne-sky-dx').trim(),
          dy: getComputedStyle(el).getPropertyValue('--nocturne-sky-dy').trim(),
          translate: parallax ? getComputedStyle(parallax).translate : '',
          bytes: 0
        }
      })
      state.bytes = (await sky.screenshot()).length
      expect(state.background, `${label} 指针下天空背景仍在`).not.toBe('none')
      expect(state.background, `${label} 指针下仍绘制渐变`).toContain('gradient')
      expect(state.bytes, `${label} 天空仍画出像素`).toBeGreaterThan(2000)
      return state
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await setHidden(false)
    const restSky = await skyDetail('指针离开时')
    const panelBox = (await sky.boundingBox())!
    const skyLayer = root.locator('.issue-widget-sky')
    await skyLayer.evaluate(element => {
      element.addEventListener('transitionend', event => {
        if (event.target === element && (event as TransitionEvent).propertyName === '--nocturne-sky-dy') {
          element.setAttribute('data-test-moves', String(Number(element.getAttribute('data-test-moves')) + 1))
        }
      })
    })
    await page.mouse.move(panelBox.x + panelBox.width / 4, panelBox.y + 40)
    await expect(skyLayer, '移入时视差和顶光渐进跟随').toHaveAttribute('data-test-moves', '1')
    await expect.poll(async () => sky.evaluate((el) => getComputedStyle(el).getPropertyValue('--nocturne-sky-dx').trim())).not.toBe(restSky.dx)
    await tracePointerMoves(sky)
    const pointerEntry = await skyStyle(sky)
    for (let step = 1; step <= 6; step++) {
      await page.mouse.move(panelBox.x + panelBox.width * (0.25 + step * 0.05), panelBox.y + 40, { steps: 2 })
    }
    await readPointerTrace(sky, '指针连续移动后')
    const hoverSky = await skyDetail('指针进入时')
    expect(hoverSky.dx, '指针进入后视差位移随指针改变').not.toBe(restSky.dx)
    expect(hoverSky.translate, '视差层位置随指针移动，而非指针进入时的初值').not.toBe(pointerEntry.translate)
    expect(hoverSky.translate, '视差层位置随指针移动').not.toBe(restSky.translate)
    expect(hoverSky.animation, '指针视差不得撤掉天空动画载体').toContain('jy-noct-sky-')
    expect(hoverSky.background, '指针视差不得改变天空渐变').toBe(restSky.background)
    await page.mouse.move(4, 4)
    await expect(skyLayer, '移出时视差和顶光渐进复位').toHaveAttribute('data-test-moves', '2')
    const leftSky = await skyDetail('指针离开后')
    expect(leftSky.dx, '指针离开后视差归零').toBe(restSky.dx)
    const px = (v: string) => (v.match(/-?[\d.]+px/g) ?? ['0px']).map((n) => Number.parseFloat(n))
    expect(px(leftSky.translate).every((n) => n === 0), '指针离开后视差层回到静止位置').toBe(true)
    expect(leftSky.background).toBe(restSky.background)

    // 运行中切到减少动效：先在指针进入状态（dx 已偏移），再切换，位移须立即归零，之后指针移动不再生效。
    await page.mouse.move(panelBox.x + panelBox.width / 4, panelBox.y + 40)
    await expect.poll(async () => sky.evaluate((el) => getComputedStyle(el).getPropertyValue('--nocturne-sky-dx').trim())).not.toBe('0px')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(async () => sky.evaluate((el) => getComputedStyle(el).getPropertyValue('--nocturne-sky-dx').trim())).toBe('0px')
    await expect.poll(async () => sky.evaluate((el) => getComputedStyle(el).getPropertyValue('--nocturne-sky-dy').trim())).toBe('0px')
    const stillPos = '0px'
    await page.mouse.move(panelBox.x + 24, panelBox.y + 24)
    await page.mouse.move(panelBox.x + panelBox.width - 24, panelBox.y + panelBox.height - 24, { steps: 4 })
    expect(await sky.evaluate((el) => getComputedStyle(el).getPropertyValue('--nocturne-sky-dx').trim()), '冻结态指针位置不变').toBe(stillPos)
    expect(await sky.evaluate((el) => el.querySelectorAll('.issue-widget-parallax').length), '减少动效不渲染视差层').toBe(0)
    await page.mouse.move(4, 4)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await setHidden(false)

    await root.getByRole('button', { name: '收起阅读小组件' }).click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const collapsed = await skyStyle(sky)
    expect(collapsed.playState, '收起后天空暂停').toBe('paused')
    expect(collapsed.background, '收起后静态天空仍在').not.toBe('none')
    await root.locator('.issue-widget-capsule').screenshot({ path: testInfo.outputPath('nocturne07-sky-collapsed.png') })
    expect(await root.locator('.issue-widget-capsule-sky').evaluate((el) => getComputedStyle(el).background), '胶囊保留一角天空').toContain('gradient')
    await root.getByRole('button', { name: '展开阅读小组件' }).click()
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // 阅读标签不活跃：React 的 data-active 是来源；直接改写它验证 CSS 暂停门（切标签交互由 Nocturne06 覆盖）。
    await root.evaluate((el) => el.setAttribute('data-active', 'false'))
    const inactive = await skyStyle(sky)
    expect(inactive.playState, '阅读标签不活跃时天空暂停').toBe('paused')
    expect(inactive.background, '非活跃时静态天空仍在').not.toBe('none')
    await root.evaluate((el) => el.setAttribute('data-active', 'true'))

    // 应用在 visibilitychange 时按 document.hidden 同步该标记；页面可见时立即清掉。
    // 这里仅验证「标记存在时的 CSS 暂停门」，故置标后不再派发会触发应用同步的事件。
    await page.evaluate(() => document.documentElement.setAttribute('data-app-hidden', ''))
    const hiddenState = await skyStyle(sky)
    expect(hiddenState.playState, '窗口不可见时天空暂停（data-app-hidden 前缀）').toBe('paused')
    expect(hiddenState.background, '隐藏时保留静态天空').not.toBe('none')
    await sky.screenshot({ path: testInfo.outputPath('nocturne07-sky-hidden.png') })
    await setHidden(false)

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const bright = await skyStyle(sky)
    expect(bright.background, '冻结后恢复仍保留天空').not.toBe('none')
    await root.dispatchEvent('pointermove', { clientX: 10, clientY: 10, bubbles: true })
    expect((await skyStyle(sky)).background, '指针受光不会把天空刷掉').not.toBe('none')
    const textBox = (await reader.locator('.juya-issue').first().boundingBox())!
    await sky.evaluate((el) => {
      const box = el.getBoundingClientRect()
      el.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width - 20, clientY: box.top + 30, bubbles: true }))
    })
    expect((await reader.locator('.juya-issue').first().boundingBox())!.x, '指针光影不移动正文').toBeCloseTo(textBox.x, 1)
    await expect(root).toHaveAttribute('data-active', 'true')
    await expect(root).toHaveAttribute('data-expanded', 'true')
  })
})

test.describe('暗夜精修式本地时钟 Nocturne02', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('时分、星期题注、时区圆点与 42px 月食列按设备时间排布，设置收整后不留空位', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T13:04:05Z') })
    await page.clock.pauseAt(new Date('2026-08-28T13:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'dark',
        juyaDarkStyleId: 'nocturne',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const clock = panel.locator('.issue-clock-nocturne')
    const readout = panel.getByRole('group', { name: '本地时钟', exact: true })

    await page.evaluate(() => document.fonts.ready)
    await expect(readout).toMatchAriaSnapshot(`
      - group "本地时钟":
        - paragraph: 星期五
        - text: 09:04:05 PM
        - paragraph: Asia/Shanghai UTC+8
    `)
    await expect(clock).toHaveCount(1)
    await expect(clock.locator('.issue-clock-weekday')).toHaveText('星期五')
    await expect(clock.locator('.issue-clock-time')).toHaveAttribute('aria-hidden', 'true')
    await expect(clock.locator('.issue-clock-digit')).toHaveText(['0', '9', ':', '0', '4'])
    await expect(clock.locator('.issue-clock-seconds')).toHaveText(':05')
    await expect(clock.locator('.issue-clock-period')).toHaveAttribute('aria-hidden', 'true')
    await expect(clock.locator('.issue-clock-period')).toHaveText('PM')
    await expect(clock.locator('.issue-clock-period')).toHaveCount(1)
    await expect(clock.locator('.issue-clock-zone')).toContainText('Asia/Shanghai')
    await expect(clock.locator('.issue-clock-zone')).toContainText('UTC+8')
    await expect(clock.locator('.issue-clock-zone-dot')).toHaveCount(1)
    await expect(clock.locator('.issue-clock-zone-dot')).toHaveCSS('width', '4px')

    const layout = await clock.evaluate((element) => {
      const clockStyle = getComputedStyle(element)
      const timeStyle = getComputedStyle(element.querySelector('.issue-clock-time')!)
      const panelBox = (element.closest('.issue-widget-panel') as HTMLElement).getBoundingClientRect()
      const columns = clockStyle.gridTemplateColumns.split(' ').map(Number.parseFloat)
      const columnsRight = element.getBoundingClientRect().right
      const textRight = Math.max(
        ...[...element.querySelectorAll('.issue-clock-time, .issue-clock-zone')]
          .map((node) => node.getBoundingClientRect().right)
      )
      return {
        columns,
        clockRight: columnsRight,
        textRight,
        panelWidth: panelBox.width,
        timeFamily: timeStyle.fontFamily,
        tabular: timeStyle.fontVariantNumeric,
        zoneLeft: element.querySelector('.issue-clock-zone')!.getBoundingClientRect().left,
        timeLeft: element.querySelector('.issue-clock-time')!.getBoundingClientRect().left
      }
    })
    expect(layout.panelWidth).toBeCloseTo(224)
    expect(layout.columns).toHaveLength(2)
    expect(layout.columns[1]).toBeCloseTo(42, 1)
    expect(layout.clockRight - layout.textRight).toBeGreaterThanOrEqual(42)
    expect(layout.timeFamily).toContain('Inter Variable')
    expect(layout.tabular).toContain('tabular-nums')
    expect(layout.zoneLeft).toBeCloseTo(layout.timeLeft, 0)

    const fonts = await getPlatformFontsForSelector(page, '.issue-widget-nocturne .issue-clock-digit')
    writeFileSync(testInfo.outputPath('platform-fonts.json'), JSON.stringify(fonts, null, 2), 'utf8')
    expect(fonts).toContainEqual(expect.objectContaining({ familyName: 'Inter Variable', isCustomFont: true }))
    await panel.screenshot({ path: testInfo.outputPath('nocturne-dark-clock-panel.png') })
    await clock.screenshot({ path: testInfo.outputPath('nocturne-dark-clock.png') })

    await page.clock.runFor(1_000)
    await page.clock.runFor(1_000)
    await expect(clock.locator('.issue-clock-seconds')).toHaveText(':07')
    await clock.locator('.issue-clock-digit').evaluateAll((nodes) => nodes.forEach((node) => node.setAttribute('data-mark', 'seen')))
    await page.clock.runFor(58_000)
    await expect(readout.locator('.issue-clock-digit')).toHaveText(['0', '9', ':', '0', '5'])
    await expect(readout.locator('.issue-clock-digit:not([data-mark])')).toHaveCount(1)
    expect(await readout.locator('.issue-clock-digit:not([data-mark])').evaluate((node) => node.textContent)).toBe('5')
    const secondsAnimated = await clock.locator('.issue-clock-seconds').evaluate((node) => node.getAnimations().length)
    expect(secondsAnimated).toBe(0)

    await openSettings(page)
    await page.getByRole('radio', { name: '24 小时制' }).check()
    await page.getByRole('switch', { name: '显示秒数' }).uncheck()
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(readout).toMatchAriaSnapshot(`
      - group "本地时钟":
        - paragraph: 星期五
        - text: 21:05
    `)
    await expect(clock.locator('.issue-clock-period')).toHaveCount(0)
    await expect(clock.locator('.issue-clock-seconds')).toHaveCount(0)
    await expect(clock.locator('.issue-clock-zone')).toHaveCount(0)
    const compact = await clock.evaluate((element) => {
      const columns = getComputedStyle(element).gridTemplateColumns.split(' ').map(Number.parseFloat)
      return { columns, caption: element.querySelector('.issue-clock-weekday') !== null }
    })
    expect(compact.columns).toHaveLength(2)
    expect(compact.columns[1]).toBeCloseTo(42, 1)
    expect(compact.caption).toBe(true)
    await clock.screenshot({ path: testInfo.outputPath('nocturne-dark-clock-compact.png') })
  })

})

// 长时区名（真实 IANA 名称，比夹具里的 America/North_Dakota/New_Salem 更长）：
// 读数按 SPEC「换字、长时区名和设置变更均不得使读数与月食相撞」必须收缩省略。
test.describe('暗夜精修式长时区名 Nocturne02b', () => {
  test.use({ timezoneId: 'America/Argentina/Buenos_Aires' })

  test('长时区名在时钟列内省略，不画到月食图标下面', { tag: '@shared-widget' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T13:04:05Z') })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'nocturne',
        readingWidgets: { ...widgets, clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true } }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const clock = panel.locator('.issue-clock-nocturne')
    const place = clock.locator('.issue-clock-zone-place')
    await expect(place).not.toHaveText('America/North_Dakota/New_Salem')
    // Chromium 会把 IANA 链接名归一成规范名（America/Argentina/Buenos_Aires → America/Buenos_Aires）。
    await expect(place).toHaveText(/^America\/Buenos_Aires$/)
    await page.evaluate(() => document.fonts.ready)
    const facts = await clock.evaluate((element) => {
      const place = element.querySelector('.issue-clock-zone-place') as HTMLElement
      const zone = element.querySelector('.issue-clock-zone') as HTMLElement
      const eclipse = element.querySelector('.issue-clock-eclipse') as HTMLElement
      return {
        placeClient: place.clientWidth,
        placeScroll: place.scrollWidth,
        zoneRight: zone.getBoundingClientRect().right,
        eclipseLeft: eclipse.getBoundingClientRect().left,
        clockRight: element.getBoundingClientRect().right
      }
    })
    expect(facts.zoneRight).toBeLessThanOrEqual(facts.clockRight - 42 + 0.5)
    expect(facts.zoneRight).toBeLessThan(facts.eclipseLeft)
    expect(facts.placeScroll, '较长时区名应被省略而不是完整铺开').toBeGreaterThan(facts.placeClient)
    await clock.screenshot({ path: testInfo.outputPath('nocturne-light-clock-long-zone.png') })
  })
})

test.describe('暗夜精修式月食装饰 Nocturne03', () => {
  test.use({ timezoneId: 'America/North_Dakota/New_Salem' })

  for (const nocturne of ['light', 'dark'] as const) {
    test(`${nocturne} 侧月食同形、弧光不压长时区读数，并在整页中保持静态`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const time = new Date('2026-08-28T13:04:05Z')
      await page.clock.install({ time })
      await page.clock.pauseAt(time)
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'default', {
        settings: {
          themeMode: nocturne,
          juyaLightStyleId: 'nocturne',
          juyaDarkStyleId: 'nocturne',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
          }
        }
      })
      await openFirstArticle(page)
      const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
      const clock = panel.locator('.issue-clock-nocturne')
      const eclipse = clock.locator('.issue-clock-eclipse')

      await expect(eclipse).toHaveCount(1)
      await expect(eclipse).toHaveAttribute('aria-hidden', 'true')
      await expect(clock.locator('.issue-clock-zone-place')).toHaveText('America/North_Dakota/New_Salem')
      expect(await clock.locator('.issue-clock-zone-place').evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
      await expect(page.locator('.issue-widget-nocturne')).toHaveAttribute('data-issue-widget-variant', `nocturne-${nocturne}`)

      const geometry = await eclipse.evaluate((element) => {
        const svg = element as SVGSVGElement
        const box = (node: Element): DOMRect => node.getBoundingClientRect()
        const moon = svg.querySelector('circle[r="15.55"]')!
        const arc = svg.querySelectorAll('path')
        const clock = svg.closest('.issue-clock-nocturne')!
        const texts = ['.issue-clock-time', '.issue-clock-zone'].map((s) => clock.querySelector(s)!)
        const ids = [...svg.querySelectorAll('[id]')].map((node) => node.id)
        const refs = [...svg.querySelectorAll('[fill^="url("], [stroke^="url("], [filter^="url("]')]
          .flatMap((node) => ['fill', 'stroke', 'filter'].map((a) => node.getAttribute(a) ?? ''))
          .filter((value) => value.startsWith('url('))
        return {
          svg: box(svg),
          moon: box(moon),
          arcs: [...arc].map((node) => ({ d: node.getAttribute('d'), stroke: node.getAttribute('stroke'), width: box(node).width })),
          textsRight: Math.max(...texts.map((node) => box(node).right)),
          ids,
          missingRefs: refs.filter((ref) => !ids.includes(ref.slice(5, -1))),
          style: getComputedStyle(clock.querySelector('.issue-clock-eclipse stop')!),
          moonFill: getComputedStyle(moon).fill,
          pointerEvents: getComputedStyle(svg).pointerEvents,
          hours: clock.querySelector('.issue-clock-time')!.textContent
        }
      })
      expect(geometry.missingRefs).toEqual([])
      expect(new Set(geometry.ids).size).toBe(geometry.ids.length)
      expect(geometry.ids.every((id) => id.startsWith('eclipse-'))).toBe(true)
      expect(geometry.svg.width).toBeCloseTo(42)
      expect(geometry.svg.height).toBeCloseTo(42)
      const moonR = await eclipse.locator('circle[r="15.55"]').getAttribute('r')
      expect(Number(moonR)).toBeCloseTo(15.55)
      expect(geometry.arcs).toHaveLength(3)
      for (const arc of geometry.arcs) expect(arc.d).toBe('M8.1 34.8 A17.15 17.15 0 0 1 35.7 12.3')
      expect(geometry.textsRight).toBeLessThanOrEqual(geometry.svg.left)
      expect(geometry.pointerEvents).toBe('none')
      expect(geometry.moonFill).toContain('url(')

      const palette = await clock.locator('svg > circle[r="20"]').first().evaluate((node) => {
        const svg = node.closest('svg')!
        const stops = [...svg.querySelectorAll('svg > defs radialGradient')].find((g) => g.id.endsWith('-core'))!
        const colors = [...stops.children].map((s) => getComputedStyle(s).stopColor)
        return { corona: getComputedStyle(node).fill, core: colors }
      })
      expect(palette.core).toEqual(nocturne === 'light' ? ['rgb(244, 240, 237)', 'rgb(228, 220, 224)', 'rgb(201, 191, 203)'] : ['rgb(37, 42, 61)', 'rgb(21, 26, 44)', 'rgb(9, 13, 25)'])

      await panel.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-eclipse-panel.png`) })
      await eclipse.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-eclipse.png`) })
      await page.screenshot({ path: testInfo.outputPath(`nocturne-${nocturne}-reading.png`) })

      await page.clock.runFor(90_000)
      await expect(clock.locator('.issue-clock-eclipse')).toHaveCount(1)
      expect(await eclipse.evaluate((node) => node.getAnimations().length)).toBe(0)
      const after = await eclipse.evaluate((node) => {
        const svg = node as SVGSVGElement
        return [...svg.querySelectorAll('[id]')].map((n) => n.id)
      })
      expect(after).toEqual(geometry.ids)
    })
  }
})

test('暗夜精修式玻璃薄面只在对应变体生效，切到其他风格或通用阅读时表面与专属类一起退场', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await loadApp(page, 'default', {
    settings: { themeMode: 'dark', juyaDarkStyleId: 'nocturne' }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const readonlyPanel = reader.locator('.issue-widget-panel')
  const nocturneRoot = reader.locator('.issue-widget-nocturne')
  await expect(nocturneRoot).toHaveCount(1)
  const nocturneSurface = await readonlyPanel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage)
  expect(nocturneSurface).toMatch(/radial-gradient/)
  await expect(panel).toBeVisible()

  const styleTrigger = page.getByText('暗色风格', { exact: true }).locator('xpath=..').getByRole('button').first()
  const menu = page.locator('.menu-pop')
  const choose = async (name: string): Promise<void> => {
    await openSettings(page)
    await styleTrigger.click()
    await menu.getByText(name, { exact: true }).click()
    await expect(menu).toBeHidden()
    await readerTab.click()
  }

  await choose('纸感精读式')
  await expect(reader.locator('[data-juya-variant="folio-dark"]')).toBeVisible()
  await expect(nocturneRoot).toHaveCount(0)
  await expect(panel.locator('.issue-clock-eclipse')).toHaveCount(0)
  await expect(readonlyPanel).toBeVisible()
  await expect
    .poll(() => readonlyPanel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
    .not.toBe(nocturneSurface)

  await choose('关闭（使用通用样式）')
  await expect(reader.locator('.reader-body')).toBeVisible()
  await expect(nocturneRoot).toHaveCount(0)
  await expect(readonlyPanel).toBeVisible()
  await expect(readonlyPanel).toHaveCSS('background-image', 'none')

  await choose('暗夜精修式')
  await expect(reader.locator('[data-juya-variant="nocturne-dark"]')).toBeVisible()
  await expect(nocturneRoot).toHaveCount(1)
  await expect
    .poll(() => readonlyPanel.evaluate((element) => getComputedStyle(element, '::before').backgroundImage))
    .toBe(nocturneSurface)
})

test('Folio 书目式读数突出小时分钟，跨秒不位移，纸面随亮暗侧切换', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date(2026, 7, 28, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'system',
      juyaDarkStyleId: 'folio',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
      }
    }
  })
  await openFirstArticle(page)
  const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
  const hours = panel.getByText('01:04', { exact: true })
  const seconds = panel.getByText(':05', { exact: true })
  const period = panel.getByText('PM', { exact: true })
  const zone = panel.getByText(/ · UTC/)
  await expect(hours).toBeVisible()
  await expect(seconds).toBeVisible()
  await expect(period).toBeVisible()
  await expect(zone).toBeVisible()
  const fontSize = (element: Element): number => parseFloat(getComputedStyle(element).fontSize)
  const mainSize = await hours.evaluate(fontSize)
  for (const detail of [seconds, period, zone]) {
    expect(await detail.evaluate(fontSize)).toBeLessThan(mainSize)
  }
  const hoursBefore = await hours.boundingBox()
  const periodBefore = await period.boundingBox()
  await page.clock.runFor(1000)
  await expect(panel.getByText(':06', { exact: true })).toBeVisible()
  expect(await hours.boundingBox()).toEqual(hoursBefore)
  expect(await period.boundingBox()).toEqual(periodBefore)

  const month = panel.locator('.issue-calendar-month-number')
  const next = panel.getByRole('button', { name: '下个月' })
  const nextRight = await next.evaluate((element) => element.getBoundingClientRect().right)
  const gridRight = await panel.locator('.issue-calendar-grid').evaluate((element) => element.getBoundingClientRect().right)
  expect(nextRight).toBeCloseTo(gridRight)
  await expect(month).toHaveCSS('color', 'rgb(179, 69, 46)')
  await expect(panel.locator('.issue-calendar-weekday').first()).toHaveCSS('font-size', '12px')
  await expect(panel).toHaveCSS('background-color', 'rgb(255, 253, 246)')
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
  })
  await expect(panel).toHaveCSS('background-color', 'rgb(32, 27, 20)')
  await expect(month).toHaveCSS('color', 'rgb(208, 113, 79)')
  await expect(hours).toBeVisible()
})

test('Folio 仅显示小时分钟时，小笺在右侧随内容收窄', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
  const hours = panel.getByText('13:04', { exact: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  await expect(hours).toBeVisible()
  const bounds = await panel.evaluate((element) => {
    const panelRect = element.getBoundingClientRect()
    const frameRect = element.parentElement!.getBoundingClientRect()
    return { panelWidth: panelRect.width, frameWidth: frameRect.width, rightGap: frameRect.right - panelRect.right }
  })
  expect(bounds.panelWidth).toBeLessThan(bounds.frameWidth)
  expect(bounds.rightGap).toBeCloseTo(0)
  const timeRight = await hours.evaluate((element) => element.getBoundingClientRect().right)
  const collapseLeft = await collapse.evaluate((element) => element.getBoundingClientRect().left)
  expect(timeRight).toBeLessThan(collapseLeft)
})

test('Folio 窄窗仅开启期号日历，纸签可展开并区分今天与正在阅读的期号', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 520 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), earlier],
    settings: { readingWidgets: { ...widgets, clock: { ...widgets.clock, enabled: false } } }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const transparent = 'rgba(0, 0, 0, 0)'
  const focusColor = (button: Element): string => getComputedStyle(button).outlineColor
  const readDatePaint = (day: Element): { fill: string; ink: string; mark: string | null } => {
    const { backgroundColor: fill, color: ink } = getComputedStyle(day)
    const mark = getComputedStyle(day, '::after')
    const visibleMark = !['none', 'normal'].includes(mark.content) && mark.visibility === 'visible'
      && parseFloat(mark.width) > 0 && parseFloat(mark.height) > 0 && parseFloat(mark.opacity) > 0
    return { fill, ink, mark: visibleMark ? mark.backgroundColor : null }
  }
  await expect(capsule).toHaveAccessibleDescription('展开期号日历')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(collapse).toHaveCSS('outline-style', 'solid')
  const paper = await panel.evaluate((element) => getComputedStyle(element).backgroundColor)
  const collapseFocus = await collapse.evaluate(focusColor)
  expect(collapseFocus).not.toBe(transparent)
  expect(collapseFocus).not.toBe(paper)
  await expect(panel.locator('time')).toHaveCount(0)
  const calendar = panel.getByRole('group', { name: /期号日历/ })
  const nextMonth = calendar.getByRole('button', { name: '下个月' })
  const nextMonthBounds = (await nextMonth.boundingBox())!
  const collapseBounds = (await collapse.boundingBox())!
  const gridBounds = (await calendar.locator('.issue-calendar-grid').boundingBox())!
  expect(nextMonthBounds.x + nextMonthBounds.width).toBeCloseTo(gridBounds.x + gridBounds.width)
  expect(nextMonthBounds.y).toBeGreaterThan(collapseBounds.y + collapseBounds.height)
  const current = calendar.getByRole('button', { name: '2026年8月28日' })
  const backIssue = calendar.getByRole('button', { name: '2026年8月27日' })
  await expect(current).toHaveAttribute('aria-current', 'date')
  await expect(current).toHaveAttribute('aria-pressed', 'true')
  await expect(backIssue).toHaveAttribute('aria-pressed', 'false')
  const todaySelected = await current.evaluate(readDatePaint)
  const available = await backIssue.evaluate(readDatePaint)
  await expect(current).toHaveCSS('border-block-start-color', collapseFocus)
  expect(todaySelected.fill).toBe(collapseFocus)
  expect(todaySelected.ink).toBe(todaySelected.mark)
  expect(available.ink).toBe(collapseFocus)
  await expect(current).toHaveCSS('font-weight', await backIssue.evaluate((day) => getComputedStyle(day).fontWeight))
  const monthInk = await calendar.locator('.issue-calendar-month-number').evaluate((month) => getComputedStyle(month).color)
  expect(monthInk).toBe(collapseFocus)
  expect(todaySelected.fill).not.toBe(transparent)
  expect(todaySelected.fill).not.toBe(available.fill)
  expect(todaySelected.mark).toEqual(expect.any(String))
  expect(todaySelected.mark).not.toBe(transparent)
  expect(todaySelected.mark).not.toBe(todaySelected.fill)
  expect(available.mark).toBeNull()
  await backIssue.press('Tab')
  await expect(current).toBeFocused()
  await expect(current).toHaveCSS('outline-style', 'solid')
  const selectedFocus = await current.evaluate(focusColor)
  expect(selectedFocus).not.toBe(transparent)
  expect(selectedFocus).not.toBe(paper)
  await backIssue.click()
  await expect(capsule).toBeFocused()
  await capsule.press('Enter')
  await expect(backIssue).toHaveAttribute('aria-pressed', 'true')
  await expect(current).toHaveAttribute('aria-current', 'date')
  await expect(current).toHaveAttribute('aria-pressed', 'false')
  expect(await backIssue.evaluate(readDatePaint)).toEqual({ ...todaySelected, mark: null })
  const today = await current.evaluate(readDatePaint)
  expect(today.fill).not.toBe(available.fill)
  expect(today.ink).toBe(collapseFocus)
  expect(today.mark).toBe(collapseFocus)

  await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const todayWithoutIssue = calendar.getByTitle('2026年8月29日 · 无期号')
  await expect(todayWithoutIssue).toHaveAttribute('aria-current', 'date')
  await expect(todayWithoutIssue).toHaveCSS('opacity', '1')
  await expect(todayWithoutIssue).toHaveCSS('box-shadow', 'none')
  const todayWithoutIssuePaint = await todayWithoutIssue.evaluate(readDatePaint)
  expect(todayWithoutIssuePaint).toEqual({ ...today, ink: expect.any(String) })
  expect(todayWithoutIssuePaint.ink).not.toBe(available.ink)
  const missingIssue = calendar.getByTitle('2026年8月30日 · 无期号')
  const missingIssuePaint = await missingIssue.evaluate(readDatePaint)
  expect(missingIssuePaint.fill).toBe(transparent)
  expect(missingIssuePaint.mark).toBeNull()
  expect(missingIssuePaint.ink).not.toBe(available.ink)
  await expect(calendar.getByRole('button', { name: '2026年8月29日' })).toHaveCount(0)
  await collapse.press('Escape')
  await expect(capsule).toBeFocused()
})

test('Folio 折页随鼠标开合，键盘与减少动效直接切换', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 520 })
  await page.clock.setFixedTime(new Date(2026, 8, 2, 13, 4))
  await loadApp(page, 'default')
  await openFirstArticle(page)

  const reader = activeTab(page)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })

  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(panel).not.toHaveCSS('transition-property', /(?:opacity|transform)/)
  await collapse.press('Escape')
  await expect(capsule).toBeFocused()

  const panelElement = reader.locator('.issue-widget-panel')
  await panelElement.evaluate((element) => {
    element.addEventListener('transitionrun', (event) => {
      if ((event as TransitionEvent).propertyName === 'transform') {
        element.setAttribute('data-test-fold-transition', 'running')
      }
    })
  })
  await capsule.click()
  await expect(panelElement).toHaveAttribute('data-test-fold-transition', 'running')
  const previous = panel.getByRole('button', { name: '上个月' })
  await expect(previous).toBeEnabled()
  await previous.hover()
  await page.mouse.down()
  await expect(previous.locator('svg')).not.toHaveCSS('transform', 'none')
  await page.mouse.up()

  const august = panel.getByRole('group', { name: '期号日历 2026年8月', exact: true })
  await expect(august).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(panel).toHaveCSS('transition-property', 'none')
  const next = august.getByRole('button', { name: '下个月' })
  await expect(next).toBeEnabled()
  await next.hover()
  await page.mouse.down()
  await expect(next.locator('svg')).toHaveCSS('transform', 'none')
  await page.mouse.up()
})

test('Folio 纸面悬停静止，按钮和纸签进出悬停时平滑回应', { tag: '@shared-widget' }, async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await loadApp(page, 'default')
  await openFirstArticle(page)
  await page.mouse.move(4, 4)

  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const shadow = (element: Element): string => getComputedStyle(element).boxShadow
  const paperEdges = (value: string): string[] => value.split(/,\s*(?=(?:rgba?|color)\()/).slice(0, 2)
  const track = (element: Element): void => {
    element.addEventListener('transitionrun', (event) => {
      if (event.target !== element) return
      const property = (event as TransitionEvent).propertyName
      const count = Number(element.getAttribute('data-hover-' + property) ?? '0')
      element.setAttribute('data-hover-' + property, String(count + 1))
    })
  }

  const panelShadow = await panel.evaluate(shadow)
  await panel.hover({ position: { x: 4, y: 4 } })
  await expect(panel).toHaveCSS('transition-property', 'none')
  await expect(panel).toHaveCSS('box-shadow', panelShadow)

  const close = panel.getByRole('button', { name: '收起阅读小组件' })
  await close.evaluate(track)
  await close.hover()
  await expect(close).toHaveAttribute('data-hover-background-color', '1')
  await expect(close).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await close.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  await page.mouse.move(4, 4)
  await expect(close).toHaveAttribute('data-hover-background-color', '2')
  await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(panel).toHaveCSS('box-shadow', panelShadow)

  await page.setViewportSize({ width: 720, height: 520 })
  await expect(capsule).toBeVisible()
  await capsule.evaluate(track)
  const capsuleShadow = await capsule.evaluate(shadow)
  await capsule.hover()
  await expect(capsule).toHaveAttribute('data-hover-box-shadow', '1')
  await expect(capsule).toHaveAttribute('data-hover-background-color', '1')
  await capsule.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  expect(paperEdges(await capsule.evaluate(shadow))).toEqual(paperEdges(capsuleShadow))
  await page.mouse.move(4, 4)
  await expect(capsule).toHaveAttribute('data-hover-box-shadow', '2')
  await expect(capsule).toHaveAttribute('data-hover-background-color', '2')
  await expect.poll(() => capsule.evaluate(shadow)).toBe(capsuleShadow)
})

test('快速更改时钟设置和缩放时，较早的 IPC 响应保留其他控件的新值', async ({ page }) => {
  await loadApp(page, 'default')
  await openSettings(page)
  await page.evaluate(() => {
    const save = window.opia.settingsSet
    const release = new Promise<void>((resolve) => {
      document.addEventListener('opia-test-release-settings', () => resolve(), { once: true })
    })
    window.opia.settingsSet = async (patch) => {
      const result = await save(patch)
      if (patch.readingWidgets) await release
      return result
    }
  })
  const seconds = page.getByRole('switch', { name: '显示秒数' })
  const zone = page.getByRole('switch', { name: '显示地区与 UTC 偏移' })
  const zoom = page.getByRole('group', { name: '内容缩放' })
  await seconds.evaluate((input) => input.click())
  await seconds.evaluate((input) => input.click())
  await zone.evaluate((input) => input.click())
  await zoom.dispatchEvent('wheel', { deltaY: -100 })
  await expect(zoom).toContainText('105%')
  await page.evaluate(() => document.dispatchEvent(new Event('opia-test-release-settings')))
  await expect(zone).not.toBeChecked()
  await expect(seconds).toBeChecked()
  await expect(zoom).toContainText('105%')
  const persisted = await page.evaluate(() => window.opia.settingsGet())
  expect(persisted.readingWidgets.clock).toMatchObject({ showSeconds: true, showZone: false })
  expect(persisted.uiZoom).toBe(1.05)
})

test('波普艺术式标贴有错位色版与荧光黄时钟，跨秒主读数不位移，收起后仍是票根', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date(2026, 7, 28, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'system',
      juyaLightStyleId: 'pop',
      juyaDarkStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })

  // 专属钩子：pop 拿到自己的类与变体标识（此前两者都没有，只会退到通用外观）
  await expect(root).toBeVisible()
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'pop-light')

  // 错位色版：第一层实色 + 第二层硬影，两层都在；与描边同向
  const shadow = (element: Element): string => getComputedStyle(element).boxShadow
  const shadowValue = await panel.evaluate(shadow)
  expect(shadowValue).toContain('6px 6px 0px 0px')
  expect(shadowValue).toContain('12px 12px 0px 0px')

  // 票根头：黑底 + 网点。网点在 ::before 装饰层上，不与标题/收起键同层
  // （2026-12-06，票 05：网点周期 9px < 小号中文字符框高约 13.7px，同层必穿字）
  const controls = panel.locator('.issue-widget-controls')
  expect(
    await controls.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)
  ).toContain('radial-gradient')
  expect(await controls.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none')

  // 时钟块：荧光黄实底
  const clock = panel.locator('.issue-clock')
  await expect(clock).toHaveCSS('background-color', 'rgb(255, 233, 87)')

  // 方形冒号：分隔段可见，且两块方块是伪元素画的（文字本身透明）
  const separator = panel.locator('.issue-clock-separator')
  await expect(separator).toBeVisible()
  expect(await separator.evaluate((el) => getComputedStyle(el).color)).toBe('rgba(0, 0, 0, 0)')
  const blockWidth = await separator.evaluate((el) => {
    const after = getComputedStyle(el, '::after')
    return parseFloat(after.width)
  })
  expect(blockWidth).toBeGreaterThan(0)

  // 主读数优先：时分字号大于秒数与十
  const hours = panel.locator('.issue-clock-hours')
  const hoursBefore = await hours.boundingBox()
  await page.clock.runFor(1000)
  // 秒数现在独立成一列小印码（第 2 条：秒数与 AM/PM 并成一列辅助区），
  // 视觉上不再带冒号前缀——冒号只留给读屏（sr-only）。故断言落在秒数文本本身。
  await expect(panel.locator('.issue-clock-codes-seconds')).toHaveText('06')
  expect(await hours.boundingBox()).toEqual(hoursBefore)

  // 底缘收口带：伪元素存在且为品红
  const bandColor = await panel.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)
  expect(bandColor).toBe('rgb(224, 36, 94)')

  // ---- 第 2 条：秒数与 AM/PM 并成一列辅助区，给超粗时分留出断点 ----
  const codes = panel.locator('.issue-clock-codes')
  await expect(codes).toBeVisible()
  // 整列对读屏静默（DOM 顺序 = 视觉顺序 = 时制在上、秒数在下，故必须静默，
  // 否则读屏会按 DOM 读到「PM 07」），朗读串由同级的 sr-only 给出。
  await expect(codes).toHaveAttribute('aria-hidden', 'true')
  await expect(panel.locator('.issue-clock-codes + .sr-only')).toHaveText(/^:\d{2} (AM|PM)$/)
  // 上排时制、下排秒数：两者的 y 坐标必须真正分两行，且都靠到时分右侧
  const stack = await panel.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const period = r('.issue-clock-codes-period')
    const secs = r('.issue-clock-codes-seconds')
    const hrs = r('.issue-clock-hours')
    const codesBox = r('.issue-clock-codes')
    return {
      periodTop: period.top, periodBottom: period.bottom,
      secsTop: secs.top, secsBottom: secs.bottom,
      hoursRight: hrs.right, codesLeft: codesBox.left,
      hoursFontSize: parseFloat(getComputedStyle(document.querySelector('.issue-clock-hours')!).fontSize),
      periodFontSize: parseFloat(getComputedStyle(document.querySelector('.issue-clock-codes-period')!).fontSize),
      secsFontSize: parseFloat(getComputedStyle(document.querySelector('.issue-clock-codes-seconds')!).fontSize)
    }
  })
  // 时制在上、秒数在下（两行不重叠）
  expect(stack.periodBottom).toBeLessThanOrEqual(stack.secsTop + 0.5)
  // 整列在时分右侧，不压在分钟上
  expect(stack.codesLeft).toBeGreaterThanOrEqual(stack.hoursRight)
  // 辅助区两枚都小于主读数
  expect(stack.periodFontSize).toBeLessThan(stack.hoursFontSize)
  expect(stack.secsFontSize).toBeLessThan(stack.hoursFontSize)

  // 暗侧：日历区换成深底浅字，时钟块仍是荧光黄
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
  })
  await expect(reader.locator('[data-juya-variant="pop-dark"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'pop-dark')
  await expect(clock).toHaveCSS('background-color', 'rgb(255, 233, 87)')
  const calendar = panel.locator('.issue-calendar')
  await expect(calendar).toHaveCSS('background-color', 'rgb(31, 31, 40)')

  // 收起态：票根胶囊，仍可读出时分
  await panel.getByRole('button', { name: '收起阅读小组件' }).click()
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveCSS('border-left-width', '8px')
  await expect(capsule.locator('time')).toHaveText(/01:04/)
})

test('波普艺术式展开态时钟有可访问分组，纸感精读式与通用阅读不因此多出分组', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    settings: { themeMode: 'light', juyaLightStyleId: 'pop' }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const menu = page.locator('.menu-pop')
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const styleTrigger = page.getByText('亮色风格', { exact: true }).locator('xpath=..').getByRole('button').first()
  const selectStyle = async (name: string): Promise<void> => {
    await openSettings(page)
    await styleTrigger.click()
    await menu.getByText(name, { exact: true }).click()
    await expect(menu).toBeHidden()
    await settingsTab.click()
  }
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const clockGroup = reader.getByRole('group', { name: '本地时钟', exact: true })
  // 展开态时钟根：pop 是 `.issue-clock`，folio 与通用阅读也是同一个根（三侧共用组件）
  const clockRoot = panel.locator('.issue-clock')

  // ---- 波普艺术式展开：时钟有可访问分组，分组内仍能读到时分与时区（规格用户故事 27）
  await expect(clockGroup).toHaveCount(1)
  await expect(clockGroup).toBeVisible()
  await expect(clockGroup.getByRole('time')).toBeVisible()
  // 时区与偏移像印在面板下缘的一行小字，必须与时钟同处一个分组里（同一段「Asia/Shanghai · UTC+8」）
  await expect(clockGroup.getByText(/UTC[+−-]\d/)).toBeVisible()
  await expect(clockRoot).toHaveAttribute('role', 'group')
  await expect(clockRoot).toHaveAttribute('aria-label', '本地时钟')

  // ---- 纸感精读式：外观切换过去，但展开态不多出「本地时钟」分组
  await selectStyle('纸感精读式')
  await expect(reader.locator('[data-juya-variant="folio-light"]')).toBeVisible()
  await expect(panel).toBeVisible()
  await expect(panel.locator('.issue-clock-time')).toBeVisible()
  await expect(clockGroup).toHaveCount(0)
  await expect(clockRoot).not.toHaveAttribute('role', /.*/)
  await expect(clockRoot).not.toHaveAttribute('aria-label', /.*/)

  // ---- 通用阅读：关掉橘鸦风格，浮窗仍在，同样没有该分组
  await selectStyle('关闭（使用通用样式）')
  await expect(reader.locator('.reader-body')).toBeVisible()
  await expect(panel).toBeVisible()
  await expect(panel.locator('.issue-clock-time')).toBeVisible()
  await expect(clockGroup).toHaveCount(0)
  await expect(clockRoot).not.toHaveAttribute('role', /.*/)
  await expect(clockRoot).not.toHaveAttribute('aria-label', /.*/)

  // ---- 切回波普艺术式：分组恢复
  await selectStyle('波普艺术式')
  await expect(reader.locator('[data-juya-variant="pop-light"]')).toBeVisible()
  await expect(clockGroup).toHaveCount(1)

  // ---- 收起态：票根胶囊的读屏文本不变——只有时分，没有分组标签叠加
  await panel.getByRole('button', { name: '收起阅读小组件' }).click()
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toBeVisible()
  await expect(clockGroup).toHaveCount(0)
  await expect(capsule.locator('time')).toHaveText(/01:04/)
  await expect(capsule).toHaveAccessibleName('展开阅读小组件')
  expect(await reader.locator('.issue-widget').ariaSnapshot()).toBe(
    `- button "展开阅读小组件":\n  - time: 01:04 PM`
  )
})

for (const themeMode of ['light', 'dark'] as const) {
  test(`波普艺术式日历在 ${themeMode} 侧：品红月份横带、方形翻月键与四种日期状态`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // 今天 = 2026-08-31（周一，无期号日）；当前期号 = 2026-08-28，两者分开。
    await page.clock.install({ time: new Date(2026, 7, 31, 13) })
    await page.clock.pauseAt(new Date(2026, 7, 31, 13, 4, 5))
    // 夹具只含一个期号月，故两个翻月方向都到头 —— 这是「范围到头」的真实样本。
    // 夹具默认只含 8/28 一个期号日期；补一条 8/27 作为「可切换但非当前」的日期键样本。
    const earlierArticle = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), earlierArticle],
      settings: {
        themeMode,
        juyaLightStyleId: 'pop',
        juyaDarkStyleId: 'pop',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    await expect(reader.locator(`[data-juya-variant="pop-${themeMode}"]`)).toBeVisible()
    const root = reader.locator('.issue-widget-pop')
    await expect(root).toHaveAttribute('data-issue-widget-variant', `pop-${themeMode}`)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
    const band = calendar.locator('.issue-calendar-header')
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const current = calendar.getByRole('button', { name: '2026年8月28日' })
    const today = calendar.getByTitle('2026年8月31日 · 无期号')

    // ① 月份是品红横带 + 带上的字，读作印上去的标签
    const magenta = themeMode === 'light' ? 'rgb(224, 36, 94)' : 'rgb(255, 46, 116)'
    // 带上的字色按侧分：白压暗侧鲜品红只有 3.56:1，故暗侧换近黑 5.17:1。
    const onMagenta = themeMode === 'light' ? 'rgb(255, 255, 255)' : 'rgb(20, 20, 20)'
    await expect(band).toHaveCSS('background-color', magenta)
    await expect(calendar.locator('.issue-calendar-month')).toHaveCSS('color', onMagenta)

    // ① 两枚翻月键是严格 26×26 方形，且与七列网格两端逐像素对齐
    const geometry = await calendar.evaluate((el) => {
      const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
      const navs = [...el.querySelectorAll('.issue-calendar-nav')]
      return {
        gridLeft: box('.issue-calendar-grid').left,
        gridRight: box('.issue-calendar-grid').right,
        bandLeft: box('.issue-calendar-header').left,
        bandRight: box('.issue-calendar-header').right,
        navWidths: navs.map((nav) => nav.getBoundingClientRect().width),
        navHeights: navs.map((nav) => nav.getBoundingClientRect().height),
        firstLeft: navs[0].getBoundingClientRect().left,
        lastRight: navs[navs.length - 1].getBoundingClientRect().right
      }
    })
    expect(geometry.navWidths).toHaveLength(2)
    // 方形：宽高相等（与横带同高同宽），不是竖条也不是胶囊
    expect(geometry.navWidths[0]).toBeCloseTo(geometry.navHeights[0], 0)
    // 面积够按（≥24px 见方），且两枚一致
    expect(geometry.navWidths[0]).toBeGreaterThanOrEqual(24)
    expect(geometry.navWidths[1]).toBeCloseTo(geometry.navWidths[0], 0)
    // 两端贴齐七列网格两端，横带也共用同一条左右边界
    expect(geometry.firstLeft).toBeCloseTo(geometry.gridLeft, 0)
    expect(geometry.lastRight).toBeCloseTo(geometry.gridRight, 0)
    expect(geometry.bandLeft).toBeCloseTo(geometry.gridLeft, 0)
    expect(geometry.bandRight).toBeCloseTo(geometry.gridRight, 0)

    // ① 翻月键在静止态就有一块独立键面：明度与横带差一档，可用态不只靠箭头和不透明度。
    //    键面取「带色朝字色反方向挪一档」，于是带上的墨色在键面上继续成立。
    const keyFace = themeMode === 'light' ? 'rgb(173, 23, 69)' : 'rgb(255, 133, 171)'
    await expect(prev).toHaveCSS('background-color', keyFace)
    await expect(next).toHaveCSS('background-color', keyFace)
    // 键面必须与横带不同色（否则「独立键面」名存实亡）
    expect(keyFace).not.toBe(magenta)

    // ① 到头的那一侧看得出来是到头（0.38），不是隐形
    await expect(prev).toBeDisabled()
    await expect(next).toBeDisabled()
    await expect(prev).toHaveCSS('opacity', '0.38')
    await expect(prev).toHaveCSS('color', onMagenta)

    // ② 可切换日期：带 2px 细边的奶油白方键，0 圆角，带硬影（悬停「影变短」的参照）
    const earlier = calendar.getByRole('button', { name: '2026年8月27日' })
    const paper = themeMode === 'light' ? 'rgb(255, 253, 240)' : 'rgb(31, 31, 40)'
    await expect(earlier).toHaveCSS('background-color', paper)
    await expect(earlier).toHaveCSS('border-top-width', '2px')
    await expect(earlier).toHaveCSS('border-top-left-radius', '0px')
    await expect(earlier).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
    await expect(earlier).toHaveCSS('box-shadow', 'rgb(20, 20, 20) 2px 2px 0px 0px')

    // ② 无期号日期：只剩浅灰字，没有键的形（透明边框、无影、无底色）
    const blank = calendar.getByTitle('2026年8月30日 · 无期号')
    await expect(blank).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
    await expect(blank).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(blank).toHaveCSS('box-shadow', 'none')
    const blankColor = themeMode === 'light' ? 'rgb(90, 90, 90)' : 'rgb(154, 154, 164)'
    await expect(blank).toHaveCSS('color', blankColor)

    // ② 当前期号：品红实底反相格 + 近黑硬影，格位加高、字号提一档
    await expect(current).toHaveCSS('background-color', magenta)
    // 与月份带同源的带面字色：亮白 4.58:1 / 暗近黑 5.17:1（白在暗侧只有 3.56:1）
    await expect(current).toHaveCSS('color', onMagenta)
    await expect(current).toHaveCSS('border-top-color', 'rgb(20, 20, 20)')
    await expect(current).toHaveCSS('box-shadow', 'rgb(20, 20, 20) 2px 2px 0px 0px')
    await expect(current).toHaveCSS('font-size', '14px')
    const heights = await calendar.evaluate((el) => {
      const currentBtn = el.querySelector('button.issue-calendar-day[aria-pressed="true"]')!
      const plainBtn = el.querySelector('button.issue-calendar-day:not([aria-pressed="true"])')!
      return { current: currentBtn.getBoundingClientRect().height, plain: plainBtn.getBoundingClientRect().height }
    })
    expect(heights.current).toBeGreaterThan(heights.plain)
    await expect(current).toHaveAttribute('aria-pressed', 'true')

    // ③ 今天：独立方角旗贴在格右上角；今天无期号时角旗仍落在那一格
    await expect(today).toHaveCount(1)
    const flag = await today.evaluate((el) => {
      const pseudo = getComputedStyle(el, '::before')
      const host = el.getBoundingClientRect()
      const flagBox = el.getBoundingClientRect()
      return {
        hostPosition: getComputedStyle(el).position,
        content: pseudo.content,
        width: parseFloat(pseudo.width),
        background: pseudo.backgroundColor,
        clipPath: pseudo.clipPath,
        host: { x: host.x, y: host.y, width: host.width, height: host.height },
        flagged: flagBox.width > 0
      }
    })
    expect(flag.content).not.toBe('none')
    expect(flag.width).toBeGreaterThanOrEqual(6)
    expect(flag.clipPath).toContain('polygon')
    // 角旗必须锚在这一格（宿主是 relative），不能逃到面板上
    expect(flag.hostPosition).toBe('relative')
    const flagColor = themeMode === 'light' ? 'rgb(20, 20, 20)' : 'rgb(242, 242, 234)'
    expect(flag.background).toBe(flagColor)
    // 两者分开：当前期号那格不带角旗
    expect(await current.evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none')

    // ③ 月份变化时辅助技术仍取得到月份名；日期键保留日期标签、今天标记与选中态语义
    await expect(calendar.locator('.issue-calendar-month[aria-live="polite"] .sr-only')).toHaveText('2026年8月')
    await expect(earlier).toHaveAccessibleName('2026年8月27日')
    await expect(current).toHaveAccessibleName('2026年8月28日')
    await expect(today).toHaveAccessibleName('2026年8月31日，无期号')
    await expect(today).toHaveAttribute('aria-current', 'date')

    // ⑥ 焦点环独立外扩：2px 实线，偏移 7px 大于日期的 2px 硬影
    await panel.getByRole('button', { name: '收起阅读小组件' }).focus()
    await page.keyboard.press('Tab')
    await expect(earlier).toBeFocused()
    const focusColor = themeMode === 'light' ? 'rgb(216, 27, 96)' : 'rgb(255, 128, 171)'
    await expect(earlier).toHaveCSS('outline-style', 'solid')
    await expect(earlier).toHaveCSS('outline-width', '2px')
    await expect(earlier).toHaveCSS('outline-color', focusColor)
    await expect(earlier).toHaveCSS('outline-offset', '7px')

    // ⑦ 末行日期到齿孔的净空收紧，但仍容得下焦点环与齿孔（第 4 条）。
    //    硬下限 = 焦点环外扩 2 + 7 = 9，齿孔向上切 4，共 13。实测断言而非只看 CSS 算式：
    //    让**全月最靠下的可聚焦键**真正获得焦点，量它的焦环最外缘到收口带顶的距离。
    //    注意不能只取「最后一行」：夹具里末行可能全是无期号 span（不可聚焦），
    //    此时真正下探最深的是上一行的日期键 —— 那才是净空的约束。
    const clearance = await calendar.evaluate((el) => {
      const px = (v: string): number => Number.parseFloat(v) || 0
      const panelEl = el.closest('.issue-widget-panel')!
      const panelBox = panelEl.getBoundingClientRect()
      const bandH = px(getComputedStyle(panelEl, '::after').blockSize)
      const bandTop = panelBox.bottom - bandH

      const days = [...el.querySelectorAll('.issue-calendar-day')]
      const lastBottom = Math.max(...days.map((c) => c.getBoundingClientRect().bottom))

      // 所有日期键里，矩形最靠下的那个
      const buttons = [...el.querySelectorAll<HTMLElement>('button.issue-calendar-day')]
      const target = buttons.sort(
        (a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom
      )[0]
      if (!target) return null
      target.focus({ focusVisible: true })
      const cs = getComputedStyle(target)
      const r = target.getBoundingClientRect()
      const outer = r.bottom + px(cs.outlineOffset) + px(cs.outlineWidth)
      const label = target.getAttribute('aria-label')
      target.blur()
      return {
        label,
        ringWidth: px(cs.outlineWidth),
        ringOffset: px(cs.outlineOffset),
        contentToBand: bandTop - lastBottom,
        ringToBand: bandTop - outer,
        keyBottom: r.bottom
      }
    })
    expect(clearance, '应有可聚焦日期键').not.toBeNull()
    // 收口带紧贴末行（原 29.07 → 收紧到 21 左右）
    expect(clearance!.contentToBand).toBeLessThan(28)
    expect(clearance!.contentToBand).toBeGreaterThan(0)
    // 焦环仍在带外，且扣掉齿孔深度 4 后仍有余量
    expect(clearance!.ringToBand).toBeGreaterThan(4)
    expect(clearance!.ringToBand - 4, '焦环外缘扣掉齿孔后不得贴住').toBeGreaterThan(0)

    // ⑥ 悬停影变短、按压影收尽：只用 transform 与 box-shadow
    const readKey = (): Promise<{ transform: string; shadow: string }> =>
      earlier.evaluate((el) => {
        const style = getComputedStyle(el)
        return { transform: style.transform, shadow: style.boxShadow }
      })
    const rest = await readKey()
    expect(rest.transform).toBe('none')
    expect(rest.shadow).toBe('rgb(20, 20, 20) 2px 2px 0px 0px')
    // 悬停：影从 2px 收到 1px，键向影子方向压 1px。过渡 100ms，故等到终态再读。
    // 影与位移同属一条过渡；影的轮询到位不等于位移的采样点也在终态（边界上实测读到过
    // 0.999998 这类亚像素值），所以位移单独走一次轮询 + 容差。
    await earlier.hover()
    await expect.poll(async () => (await readKey()).shadow).toBe('rgb(20, 20, 20) 1px 1px 0px 0px')
    await expectTranslation(earlier, 1, 1)
    // 按压：影收尽、整体再沉 2px
    await page.mouse.down()
    expect(await earlier.evaluate((el) => el.matches(':active'))).toBe(true)
    await expect.poll(async () => (await readKey()).shadow).toBe('rgb(20, 20, 20) 0px 0px 0px 0px')
    await expectTranslation(earlier, 2, 2)
    // 释放：回到静止态（既回到原位，也把影长回来）
    await page.mouse.up()
    await expect.poll(async () => (await readKey()).transform).toBe('none')
    expect((await readKey()).shadow).toBe(rest.shadow)
  })
}

test('波普艺术式六周月份不裁切，今天与当前期号重合时角旗与反相格都还在', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // 2026 年 8 月以周一为首列恰好六周（8/1 周六起，8/31 周一收在第 6 行）。
  await page.clock.install({ time: new Date(2026, 7, 28, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 28, 13, 4, 5))
  const earlierArticle = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), earlierArticle],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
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
  const current = calendar.getByRole('button', { name: '2026年8月28日' })

  // 硬性实测：六行日期全部在日历区内，日历区整体在面板可视范围内，收口带没有压住最后一行
  const fit = await calendar.evaluate((el) => {
    const days = [...el.querySelectorAll('.issue-calendar-day')]
    const rows = new Set(days.map((day) => Math.round(day.getBoundingClientRect().top)))
    const panelEl = el.closest('.issue-widget-panel')!
    const panelBox = panelEl.getBoundingClientRect()
    const panelStyle = getComputedStyle(panelEl)
    const borderBottom = parseFloat(panelStyle.borderBottomWidth)
    // 收口带上缘 = 面板内容盒底 − 收口带高度（14px）
    const stripTop = panelBox.bottom - borderBottom - 14
    const gridBox = el.querySelector('.issue-calendar-grid')!.getBoundingClientRect()
    const lastBottom = Math.max(...days.map((day) => day.getBoundingClientRect().bottom))
    const currentBox = el.querySelector('button.issue-calendar-day[aria-pressed="true"]')!.getBoundingClientRect()
    return {
      rows: rows.size,
      gridBottom: gridBox.bottom,
      lastBottom,
      stripTop,
      panelBottom: panelBox.bottom,
      currentBottom: currentBox.bottom,
      currentTop: currentBox.top,
      overflow: panelEl.scrollHeight - panelEl.clientHeight,
      stripHeight: parseFloat(getComputedStyle(panelEl, '::after').blockSize || '0')
    }
  })
  expect(fit.rows, '该月应为六周').toBe(6)
  expect(fit.lastBottom, '最后一行应在收口带之上').toBeLessThan(fit.stripTop)
  expect(fit.gridBottom).toBeLessThan(fit.stripTop)
  expect(fit.overflow, '六周月份不应把面板撑出滚动条').toBe(0)
  expect(fit.currentBottom, '加高后的当前期号格仍完整在面板内').toBeLessThan(fit.stripTop)
  expect(fit.currentTop).toBeGreaterThan(0)

  // 重叠样本：今天就是当前期号，角旗与反相格同时可见且分得清
  await expect(current).toHaveAttribute('aria-current', 'date')
  await expect(current).toHaveAttribute('aria-pressed', 'true')
  const overlap = await current.evaluate((el) => {
    const pseudo = getComputedStyle(el, '::before')
    return {
      content: pseudo.content,
      width: parseFloat(pseudo.width),
      background: pseudo.backgroundColor,
      clipPath: pseudo.clipPath,
      ownBackground: getComputedStyle(el).backgroundColor,
      ownBorder: getComputedStyle(el).borderTopColor
    }
  })
  expect(overlap.content).not.toBe('none')
  expect(overlap.width).toBeGreaterThanOrEqual(6)
  expect(overlap.clipPath).toContain('polygon')
  expect(overlap.ownBackground).toBe('rgb(224, 36, 94)')
  expect(overlap.ownBorder).toBe('rgb(20, 20, 20)')
  // 角旗白 + 近黑描边：在品红反相格上仍与格面分开（不是同色叠同色）
  expect(overlap.background).toBe('rgb(255, 255, 255)')

  // 减少动效：悬停不产生过渡，按压的终态位移仍保留。
  // transform 一律经 expectTranslation 读（轮询 + 两位小数），与带动效的用例同一口径。
  const earlier = calendar.getByRole('button', { name: '2026年8月27日' })
  await expect(earlier).toHaveCSS('transition-duration', '0s')
  await earlier.hover()
  await expectTranslation(earlier, 0, 0)
  await page.mouse.down()
  expect(await earlier.evaluate((el) => el.matches(':active'))).toBe(true)
  await expectTranslation(earlier, 2, 2)
  await page.mouse.up()
})

test('波普艺术式单开时外壳随内容收拢，且两种单开与双开都留着票根头', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date(2026, 7, 28, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 28, 13, 4, 5))
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), earlier],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: true },
        calendar: { ...widgets.calendar, initialMonth: 'issue' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.locator('.issue-clock')
  const controls = panel.locator('.issue-widget-controls')
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
  const calendarSwitch = page.getByRole('switch', { name: '期号日历' })

  // ---- 双开：面板用满根宽度，票根头在顶、时钟在上、日历在下
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await expect(root).not.toHaveAttribute('data-clock-only')
  await expect(root).not.toHaveAttribute('data-calendar-only')
  const combined = (await panel.boundingBox())!
  const bandColor = await panel.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)
  expect(bandColor).toBe('rgb(224, 36, 94)')
  const combinedControls = (await controls.boundingBox())!
  const combinedClock = (await clock.boundingBox())!
  const combinedCalendar = (await panel.getByRole('group', { name: /期号日历/ }).boundingBox())!
  expect(combinedControls.y + combinedControls.height).toBeLessThanOrEqual(combinedClock.y + 1)
  expect(combinedClock.y + combinedClock.height).toBeLessThanOrEqual(combinedCalendar.y + 1)

  // ---- 单开时钟：收拢到读数宽度，右缘不动，票根头与收口带都在
  await openSettings(page)
  await calendarSwitch.uncheck()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  await expect(root).not.toHaveAttribute('data-calendar-only')
  await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
  const clockOnly = (await panel.boundingBox())!
  expect(clockOnly.width).toBeLessThan(combined.width - 20)
  expect(clockOnly.x + clockOnly.width).toBeCloseTo(combined.x + combined.width, 0)
  await expect(controls).toBeVisible()
  await expect(clock).toBeVisible()
  expect(await panel.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe(bandColor)
  // 票根头：黑底 + 网点（网点在 ::before 装饰层，单开时仍在）
  expect(
    await controls.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)
  ).toContain('radial-gradient')
  // 内容没有被裁：时钟块整块在面板内
  const clockOnlyClock = (await clock.boundingBox())!
  expect(clockOnlyClock.x).toBeGreaterThanOrEqual(clockOnly.x)
  expect(clockOnlyClock.x + clockOnlyClock.width).toBeLessThanOrEqual(clockOnly.x + clockOnly.width + 1)

  // ---- 单开日历：同样收拢，票根头留着，时钟块消失，七列仍是七列
  await openSettings(page)
  await clockSwitch.uncheck()
  await calendarSwitch.check()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-calendar-only', 'true')
  await expect(root).not.toHaveAttribute('data-clock-only')
  await expect(clock).toHaveCount(0)
  const calendarOnly = (await panel.boundingBox())!
  expect(calendarOnly.width).toBeLessThan(combined.width - 10)
  expect(calendarOnly.x + calendarOnly.width).toBeCloseTo(combined.x + combined.width, 0)
  await expect(controls).toBeVisible()
  const grid = panel.locator('.issue-calendar-grid')
  expect(await grid.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(180)
  // 每列仍有可点面积：相邻两个日期键的 x 差 ≥ 24
  const pitch = await grid.evaluate((el) => {
    const days = [...el.querySelectorAll('button.issue-calendar-day')].slice(0, 2)
    return days[1].getBoundingClientRect().x - days[0].getBoundingClientRect().x
  })
  expect(pitch).toBeGreaterThanOrEqual(24)
  expect(await panel.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe(bandColor)

  // ---- 收起：只开日历时是日历符号，不读出时分
  await collapse.click()
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveAttribute('title', '展开期号日历')
  await expect(capsule.locator('svg')).toHaveCount(1)
  await expect(capsule.getByRole('time')).toHaveCount(0)

  // ---- 双开收起后仍读出加粗时分，胶囊以时钟为描述目标
  await capsule.click()
  await expect(collapse).toBeFocused()
  await openSettings(page)
  await clockSwitch.check()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await expect(root).not.toHaveAttribute('data-calendar-only')
  await collapse.click()
  await expect(capsule.getByRole('time')).toHaveText(/13:04/)
  await expect(capsule).toHaveAccessibleDescription('13:04')
})

test('波普艺术式宽窗按实测面板宽度与正文留白常驻，缩放与窗口改变后重新判断', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: true },
        calendar: { ...widgets.calendar, initialMonth: 'issue' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })

  /** 阅读页自己的滚动口右缘到正文列右缘的余量，以及面板的左缘与实测宽度。 */
  const geometry = (): Promise<{ room: number; panelLeft: number; colRight: number; panelWidth: number }> =>
    page.evaluate(() => {
      const readerEl = [...document.querySelectorAll('div.min-h-0.w-full')].find((el) => el.querySelector('.juya-masthead'))!
      const view = readerEl.querySelector('.view-scroll')!.getBoundingClientRect()
      const col = readerEl.querySelector('.juya-issue')!.getBoundingClientRect()
      const pane = readerEl.querySelector('.issue-widget-panel')!.getBoundingClientRect()
      return { room: view.right - col.right, panelLeft: pane.left, colRight: col.right, panelWidth: pane.width }
    })

  // 宽窗常驻：面板整个落在正文列右缘之外，留白足够放下面板 + 内缩 + 沟槽
  await expect(root).toHaveAttribute('data-expanded', 'true')
  const wide = await geometry()
  expect(wide.panelLeft).toBeGreaterThanOrEqual(wide.colRight)
  expect(wide.room).toBeGreaterThanOrEqual(wide.panelWidth + 12 + 16)

  // 放大到 125%：正文列变宽挤占右侧留白，常驻展开让位给票根胶囊
  const zoomIn = page.getByTitle('放大')
  for (let step = 0; step < 5; step += 1) await zoomIn.click()
  await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('125%')
  await expect(capsule).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'false')

  // 复位缩放：回到宽窗，已保存的常驻偏好仍是展开
  await page.getByTitle('重置为 100%').click()
  await expect(panel).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'true')

  // 窗口收窄到 1200：双开面板放不下 → 胶囊；常驻偏好没被改写。
  // 焦点在面板里时收窄，焦点随形态转到胶囊（不变量 3）。
  await panel.getByRole('button', { name: '收起阅读小组件' }).focus()
  await page.setViewportSize({ width: 1200, height: 900 })
  await expect(capsule).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeFocused()

  // 同一窗口下只开时钟：实测面板窄得多，同样的留白就够常驻了
  await openSettings(page)
  await page.getByRole('switch', { name: '期号日历' }).uncheck()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  await expect(panel).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'true')
  const clockOnly = await geometry()
  expect(clockOnly.panelWidth).toBeLessThan(wide.panelWidth)
  expect(clockOnly.room).toBeGreaterThanOrEqual(clockOnly.panelWidth + 12 + 16)

  // 重新打开日历：面板变宽，同一窗口下又放不下 → 胶囊
  await openSettings(page)
  await page.getByRole('switch', { name: '期号日历' }).check()
  await settingsTab.click()
  await expect(root).not.toHaveAttribute('data-clock-only')
  await expect(capsule).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'false')

  // 回到宽窗：常驻展开恢复。焦点在胶囊上时，变宽 + 偏好展开 → 焦点进面板的收起键（不变量 3）
  await capsule.focus()
  await page.setViewportSize({ width: 1600, height: 900 })
  await expect(panel).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await expect(panel.getByRole('button', { name: '收起阅读小组件' })).toBeFocused()
  await expect(panel.getByRole('button', { name: '收起阅读小组件' })).toBeInViewport({ ratio: 1 })
})

test('波普艺术式窄窗临时展开后，换期、点击外部与 Esc 都收回到票根', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 560 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date(2026, 7, 28, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 28, 13, 4, 5))
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), earlier],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: true },
        calendar: { ...widgets.calendar, initialMonth: 'issue' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

  // 窄窗默认是票根胶囊：读出时分，不常驻
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeVisible()
  await expect(capsule.getByRole('time')).toHaveText(/13:04/)

  // 入口临时展开：焦点进面板，面板整个在视口内
  await capsule.press('Enter')
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await expect(collapse).toBeFocused()
  await expect(panel).toBeInViewport({ ratio: 1 })

  // Esc 收起：焦点回胶囊
  await collapse.press('Escape')
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeFocused()

  // 再次展开后点击外部：收起，不回抢焦点
  await capsule.press('Enter')
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await reader.locator('.juya-masthead h1').click()
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeVisible()

  // 再次展开后换期：换期成功即收起，焦点回胶囊
  await capsule.press('Enter')
  await expect(root).toHaveAttribute('data-expanded', 'true')
  await panel.getByRole('button', { name: '2026年8月27日' }).click()
  await expect(root).toHaveAttribute('data-expanded', 'false')
  await expect(capsule).toBeFocused()
  // 换期真的换了：该阅读标签的标题变成 8/27，8/28 不再是当前标签
  await expect(page.getByRole('button', { name: '2026-08-27（当前标签）' })).toBeVisible()
  await expect(page.getByRole('button', { name: '2026-08-28', exact: true })).toHaveCount(0)

  // 缩放到 105% 后临时展开：面板仍整个在视口内，正文链接与阅读工具都还能用
  await page.getByTitle('放大').click()
  await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('105%')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(panel).toBeInViewport({ ratio: 1 })
  await collapse.press('Escape')
  await expect(capsule).toBeFocused()
  const bodyLink = reader.locator('.juya-links').getByRole('link').first()
  const href = await bodyLink.getAttribute('href')
  await page.evaluate(() => { window.__stubCalls.length = 0 })
  await bodyLink.click()
  await reader.getByTitle('在浏览器打开原文').click()
  // 正文链接与工具栏「原文」各自走 openExternal：前者是条目外链，后者是换期后的当前期
  expect(await page.evaluate(() => window.__stubCalls.filter(([kind]) => kind === 'openExternal'))).toEqual([
    ['openExternal', href],
    ['openExternal', earlier.link]
  ])
})

test('波普艺术式在亮暗两侧都保留标贴与单开收拢，切到其他风格再切回时外观恢复', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'system',
      juyaLightStyleId: 'pop',
      juyaDarkStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: true },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const menu = page.locator('.menu-pop')
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const styleTrigger = (label: '亮色风格' | '暗色风格') =>
    page.getByText(label, { exact: true }).locator('xpath=..').getByRole('button').first()
  const selectStyle = async (label: '亮色风格' | '暗色风格', name: string): Promise<void> => {
    await openSettings(page)
    await styleTrigger(label).click()
    await menu.getByText(name, { exact: true }).click()
    await expect(menu).toBeHidden()
    await settingsTab.click()
  }
  const fontOf = (selector: string): Promise<string> =>
    panel.locator(selector).evaluate((el) => getComputedStyle(el).fontFamily)

  // ---- 亮侧：单开时钟收拢，读数用小组件自带的超粗无衬线（不是正文的 Segoe UI）
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'pop-light')
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  await expect(root).toHaveAttribute('data-expanded', 'true')
  const lightWidth = (await panel.boundingBox())!.width
  expect(lightWidth).toBeLessThan(224 - 20)
  expect(await fontOf('.issue-clock-time')).toContain('Impact')
  expect(await panel.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('6px 6px 0px 0px')

  // ---- 暗侧：同一副外壳与同一收拢宽度，时钟块仍是荧光黄
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
  })
  await expect(reader.locator('[data-juya-variant="pop-dark"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'pop-dark')
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  expect((await panel.boundingBox())!.width).toBeCloseTo(lightWidth, 0)
  await expect(panel.locator('.issue-clock')).toHaveCSS('background-color', 'rgb(255, 233, 87)')
  await expect(panel).toHaveCSS('border-top-color', 'rgb(255, 233, 87)')

  // 回到亮侧再切风格：亮色风格下拉只对亮侧生效
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: false }))
  })
  await expect(reader.locator('[data-juya-variant="pop-light"]')).toBeVisible()

  // ---- 纸感精读式：pop 的专属类与单开属性一起摘掉，外观交给 folio
  await selectStyle('亮色风格', '纸感精读式')
  await expect(reader.locator('[data-juya-variant="folio-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-pop')).toHaveCount(0)
  const folioPanel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  await expect(folioPanel).toHaveCSS('border-bottom-right-radius', '12px')

  // ---- 切回波普式：标贴、单开收拢与字体都恢复
  await selectStyle('亮色风格', '波普艺术式')
  await expect(reader.locator('[data-juya-variant="pop-light"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  expect((await panel.boundingBox())!.width).toBeCloseTo(lightWidth, 0)
  expect(await panel.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('6px 6px 0px 0px')
  expect(await fontOf('.issue-clock-time')).toContain('Impact')

  // ---- 千禧网页式与通用阅读各自显示对应外观，pop 的形状不外溢
  await selectStyle('亮色风格', '千禧网页式')
  await expect(reader.locator('[data-juya-variant="y2k-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-pop')).toHaveCount(0)
  const y2kPanel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  expect(await y2kPanel.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('linear-gradient')
  // 其余风格之一（90 年代报刊式）：同样没有 pop 的专属类与标贴硬影
  await selectStyle('亮色风格', '90 年代报刊式')
  await expect(reader.locator('[data-juya-variant="newsprint90s-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-pop')).toHaveCount(0)
  expect(await reader.getByRole('group', { name: '阅读小组件', exact: true })
    .evaluate((el) => getComputedStyle(el).boxShadow)).not.toContain('6px 6px 0px 0px')

  await selectStyle('亮色风格', '关闭（使用通用样式）')
  await expect(reader.locator('.reader-body')).toBeVisible()
  await expect(reader.locator('.issue-widget-pop')).toHaveCount(0)
  await expect(reader.getByRole('group', { name: '阅读小组件', exact: true })).toHaveCSS('background-image', 'none')
})

test('波普艺术式总开关与两个分项独立控制浮窗，重新启用后单开形态仍在', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    settings: { themeMode: 'light', juyaLightStyleId: 'pop', issueWidgetExpanded: false }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-pop')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const master = page.getByRole('switch', { name: '启用阅读小组件' })
  const clock = page.getByRole('switch', { name: '本地时钟' })
  const calendar = page.getByRole('switch', { name: '期号日历' })

  // 偏好是收起：宽窗下也先给票根
  await expect(capsule).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'false')

  // 总开关关：浮窗与入口一起消失
  await openSettings(page)
  await master.uncheck()
  await settingsTab.click()
  await expect(reader.locator('.issue-widget')).toHaveCount(0)

  // 重新启用：偏好仍是收起，分项设置没被改动
  await openSettings(page)
  await master.check()
  await settingsTab.click()
  await expect(capsule).toBeVisible()
  await expect(root).toHaveAttribute('data-expanded', 'false')

  // 只开时钟：单开形态带 data-clock-only
  await openSettings(page)
  await calendar.uncheck()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-clock-only', 'true')
  await expect(root).not.toHaveAttribute('data-calendar-only')
  await capsule.click()
  await expect(panel).toBeVisible()
  await expect(panel.locator('.issue-clock')).toBeVisible()

  // 只开日历：属性换成 data-calendar-only；收起后胶囊换成日历符号
  await openSettings(page)
  await clock.uncheck()
  await calendar.check()
  await settingsTab.click()
  await expect(root).toHaveAttribute('data-calendar-only', 'true')
  await expect(root).not.toHaveAttribute('data-clock-only')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: '收起阅读小组件' }).click()
  await expect(capsule).toHaveAttribute('title', '展开期号日历')
  await expect(capsule.getByRole('time')).toHaveCount(0)

  // 两项都关：浮窗与入口隐藏
  await openSettings(page)
  await calendar.uncheck()
  await settingsTab.click()
  await expect(reader.locator('.issue-widget')).toHaveCount(0)

  // 重新打开两项：单开形态回到双开
  await openSettings(page)
  await clock.check()
  await calendar.check()
  await settingsTab.click()
  await expect(root).not.toHaveAttribute('data-clock-only')
  await expect(root).not.toHaveAttribute('data-calendar-only')
})

test('波普艺术式减少动效时开合与焦点仍可辨，终态位移保留', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [juyaArticle(), earlier],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: true },
        calendar: { ...widgets.calendar, initialMonth: 'issue' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const key = panel.getByRole('button', { name: '2026年8月27日' })

  // 减少动效：没有过渡，但按压的终态位移还在（同一 readTranslation/容差口径）
  await expect(key).toHaveCSS('transition-duration', '0s')
  await key.hover()
  await expectTranslation(key, 0, 0)
  const box = (await key.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  expect(await key.evaluate((el) => el.matches(':active'))).toBe(true)
  await expectTranslation(key, 2, 2)
  await page.mouse.up()

  // 收起：焦点到胶囊，胶囊外观仍可辨（品红竖条 + 黑描边）
  await collapse.press('Enter')
  await expect(capsule).toBeFocused()
  await expect(capsule).toHaveCSS('border-left-width', '8px')
  await expect(capsule).toHaveCSS('border-top-color', 'rgb(20, 20, 20)')

  // 展开：焦点回面板的收起键，焦点环可见
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()
  await expect(collapse).toHaveCSS('outline-style', 'solid')
  await expect(reader.locator('.issue-widget-pop')).toHaveAttribute('data-expanded', 'true')
})

test('波普艺术式日历按设置翻月换期并恢复阅读位置，当前期号移出缓存后仍保持当前态', { tag: '@shared-widget' }, async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date(2026, 7, 29, 13) })
  await page.clock.pauseAt(new Date(2026, 7, 29, 13, 4, 5))
  const september = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-09-02/',
    link: 'https://daily.juya.uk/issues/2026-09-02/',
    title: '2026-09-02',
    pubDate: '2026-09-02T08:00:00Z'
  })
  const earlier = juyaArticle({
    guid: 'https://daily.juya.uk/issues/2026-08-27/',
    link: 'https://daily.juya.uk/issues/2026-08-27/',
    title: '2026-08-27',
    pubDate: '2026-08-27T08:00:00Z'
  })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    articles: [september, juyaArticle(), earlier],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'pop',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, enabled: false },
        // 初始月份取设备月份（8 月），每周以周日为首列 —— 覆盖两条日历设置
        calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'sunday' }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const scroller = reader.locator('.view-scroll')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  // 翻月后会更换可访问名，故日历用正则定位，不用固定月份名。
  const calendar = panel.getByRole('group', { name: /期号日历/ })
  const prev = calendar.getByRole('button', { name: '上个月' })
  const next = calendar.getByRole('button', { name: '下个月' })
  const augustIssue = calendar.getByRole('button', { name: '2026年8月28日' })
  const septemberIssue = calendar.getByRole('button', { name: '2026年9月2日' })

  // ⑤ 初始月份与每周起始日按设置：设备月 8 月、周日为首列
  await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
  await expect(calendar.locator('.issue-calendar-weekday')).toHaveText(['日', '一', '二', '三', '四', '五', '六'])
  await expect(prev).toBeDisabled()
  await expect(next).toBeEnabled()

  // ① 有可翻方向时翻月键是启用态（不透明度回到 1），且仍是方形
  await expect(next).toHaveCSS('opacity', '1')
  const navBox = (await next.boundingBox())!
  expect(navBox.width).toBeGreaterThanOrEqual(24)
  expect(navBox.width).toBeCloseTo(navBox.height, 0)

  // ⑤ 翻到下个月：横带品红不变，月份名随之更新，辅助技术能取到新月份
  await next.press('Enter')
  await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
  await expect(calendar.locator('.issue-calendar-month[aria-live="polite"] .sr-only')).toHaveText('2026年9月')
  await expect(calendar.locator('.issue-calendar-header')).toHaveCSS('background-color', 'rgb(224, 36, 94)')
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')

  // ⑤ 在当前标签内换期后返回，恢复该期阅读位置
  await scroller.evaluate((el) => { el.scrollTop = 220 })
  await prev.press('Enter')
  await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
  await augustIssue.press('Enter')
  await expect(augustIssue).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
  await next.press('Enter')
  await septemberIssue.press('Enter')
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(220)

  // ② 当前期号移出缓存：仍显示当前态（反相格 + 硬影），不因缓存变化丢失位置感
  await page.evaluate((guids) => {
    const readCache = window.opia.feedList
    window.opia.feedList = async (sourceId) => (await readCache(sourceId)).filter((a) => !guids.includes(a.guid))
  }, [september.guid, earlier.guid])
  await page.getByRole('banner').getByTitle('刷新').click()
  await prev.press('Enter')
  await expect(calendar.getByTitle('2026年8月27日 · 无期号')).toBeVisible()
  await next.press('Enter')
  await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
  await expect(septemberIssue).toHaveCSS('background-color', 'rgb(224, 36, 94)')
  await expect(septemberIssue).toHaveCSS('box-shadow', 'rgb(20, 20, 20) 2px 2px 0px 0px')
})

test('90 年代报刊式浮窗是直角栏框与暖纸面，亮暗两侧各读成自己的纸面，收起入口的名称与关系不变', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'system',
      juyaLightStyleId: 'newsprint90s',
      juyaDarkStyleId: 'newsprint90s',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const root = reader.locator('.issue-widget-newsprint')
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })

  // 钩子：报刊式第一次拿到自己的类与变体标识（此前两者都没有，只会退到通用外观）
  await expect(root).toBeVisible()
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'newsprint90s-light')
  // 票 01 预置的随包字体作用域被这个标识命中（读数排版归票 03）
  expect(
    await root.evaluate((el) => getComputedStyle(el).getPropertyValue('--issue-widget-digits-font'))
  ).toContain('Archivo Variable')

  // 直角栏框 + 粗细两级墨线：外框 2px，标题行下沿 1px
  for (const corner of [
    'border-top-left-radius',
    'border-top-right-radius',
    'border-bottom-left-radius',
    'border-bottom-right-radius'
  ] as const) {
    await expect(panel).toHaveCSS(corner, '0px')
  }
  await expect(panel).toHaveCSS('border-top-width', '2px')
  await expect(panel).toHaveCSS('border-top-style', 'solid')
  await expect(panel).toHaveCSS('border-top-color', 'rgb(47, 42, 32)')
  const controls = panel.locator('.issue-widget-controls')
  await expect(controls).toHaveCSS('border-bottom-width', '1px')

  // 亮侧纸面：暖黄旧报纸
  await expect(panel).toHaveCSS('background-color', 'rgb(240, 231, 207)')

  // 纸纹只在装饰层：面板自身不铺纹理，读数与小字各自带纯色垫底
  expect(await panel.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)).toContain(
    'gradient'
  )
  expect(await panel.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none')
  for (const selector of ['.issue-widget-controls', '.issue-clock', '.issue-calendar']) {
    await expect(panel.locator(selector)).toHaveCSS('background-color', 'rgb(240, 231, 207)')
  }

  // 标题行：黑体小标；收起键是方角墨线键，可访问名称与关系不变
  const label = controls.locator('span', { hasText: '阅读小组件' })
  await expect(label).toBeVisible()
  expect(await label.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('SimHei')
  const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
  const panelId = await panel.getAttribute('id')
  await expect(collapse).toHaveCSS('border-top-left-radius', '0px')
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')
  expect(await collapse.getAttribute('aria-controls')).toBe(panelId)

  // 减少动效（本用例 emulate reducedMotion: 'reduce'）下悬停仍有可见变化：反白＝墨底纸字
  await collapse.hover()
  await expect(collapse).toHaveCSS('background-color', 'rgb(47, 42, 32)')
  await expect(collapse).toHaveCSS('color', 'rgb(240, 231, 207)')

  // 收起入口：名称、aria-controls / aria-expanded / aria-describedby 关系与焦点转移都不变
  await collapse.press('Enter')
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toBeFocused()
  await expect(capsule).toHaveAttribute('aria-expanded', 'false')
  expect(await capsule.getAttribute('aria-controls')).toBe(panelId)
  await expect(capsule).toHaveAccessibleDescription('01:04 PM')
  await capsule.press('Enter')
  await expect(collapse).toBeFocused()

  // 暗侧：灯下的深暖纸，同一副直角栏框与墨线层级
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
  })
  await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
  await expect(root).toHaveAttribute('data-issue-widget-variant', 'newsprint90s-dark')
  await expect(panel).toHaveCSS('background-color', 'rgb(38, 32, 25)')
  await expect(panel).toHaveCSS('border-top-color', 'rgb(201, 191, 164)')
  await expect(panel).toHaveCSS('border-top-left-radius', '0px')
  await expect(panel).toHaveCSS('border-top-width', '2px')
  await expect(controls).toHaveCSS('border-bottom-width', '1px')
  await expect(panel.locator('.issue-clock')).toHaveCSS('background-color', 'rgb(38, 32, 25)')
})

test.describe('90 年代报刊式期号日历', () => {
  test('刊期行与四种日期状态在亮暗两侧可辨，今天、当前期号与焦点重合时仍可分别辨认', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    // 订阅页按数组顺序渲染，8/28 放首位以保证 openFirstArticle 打开的是当前期号；
    // 9/2 仍在缓存里，给翻月提供下一个月。
    const currentArticle = juyaArticle()
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [currentArticle, earlier, september],
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'sunday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    // 月份写进 locator 名字会在翻月后失效；月份一律用 toHaveAccessibleName 断言。
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const earlierKey = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
    const current = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    const blank = calendar.getByTitle('2026年8月29日 · 无期号')

    const LIGHT = { ink: 'rgb(47, 42, 32)', paper: 'rgb(240, 231, 207)', muted: 'rgb(95, 87, 71)', accent: 'rgb(139, 26, 26)' }
    const DARK = { ink: 'rgb(201, 191, 164)', paper: 'rgb(38, 32, 25)', muted: 'rgb(162, 153, 123)', accent: 'rgb(208, 85, 85)', focus: 'rgb(232, 180, 180)' }
    const readDay = (day: Locator): Promise<{
      color: string
      background: string
      clip: string
      dash: string | null
      ring: string | null
    }> =>
      day.evaluate((el) => {
        const style = getComputedStyle(el)
        const dash = getComputedStyle(el, '::after')
        const ring = getComputedStyle(el, '::before')
        const ringBorder = Number.parseFloat(ring.borderTopWidth) >= 1
        const ringMask =
          ring.getPropertyValue('mask-image') !== 'none' ||
          ring.getPropertyValue('-webkit-mask-image') !== 'none'
        return {
          color: style.color,
          background: style.backgroundColor,
          clip: style.backgroundClip,
          dash:
            dash.content !== 'none' && Number.parseFloat(dash.width) >= 4
              ? dash.backgroundColor
              : null,
          // 今天圈记可以是边框圈线，也可以是 mask 描出的手绘笔迹；两者都取其颜色。
          ring:
            ring.content !== 'none' && (ringBorder || ringMask)
              ? (ringBorder ? ring.borderTopColor : ring.backgroundColor)
              : null
        }
      })

    // 刊期行：年月读作一行宋体刊期；月份播报与每周起始日设置都不变
    expect(await calendar.locator('.issue-calendar-month').evaluate((el) => getComputedStyle(el).fontFamily))
      .toContain('SimSun')
    expect(await grid.locator('.issue-calendar-weekday').first().evaluate((el) => getComputedStyle(el).fontFamily))
      .toContain('SimHei')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(calendar.locator('[aria-live="polite"]').getByText('2026年8月', { exact: true })).toBeAttached()
    await expect(grid.locator('.issue-calendar-weekday')).toHaveText(['日', '一', '二', '三', '四', '五', '六'])
    const firstDate = (await calendar.getByTitle('2026年8月1日 · 无期号').boundingBox())!
    const weekdayBoxes = await grid.locator('.issue-calendar-weekday')
      .evaluateAll((days) => days.map((day) => day.getBoundingClientRect().toJSON()))
    expect(firstDate.x).toBeCloseTo(weekdayBoxes[6].x)

    // 翻月符号与七列日期表两端对齐；面板内容 196px 内不产生横向溢出
    const gridBox = (await grid.boundingBox())!
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    expect(gridBox.width).toBeCloseTo(196)
    expect(prevBox.x).toBeCloseTo(gridBox.x)
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    // 禁用的翻月符号以淡墨留在原位
    await expect(prev).toBeDisabled()
    await expect(prev).toBeVisible()
    await expect(prev).toHaveCSS('color', LIGHT.muted)
    await expect(prev).toHaveCSS('opacity', '1')
    // 翻月键静止态即有矩形墨线外框；禁用时外框与符号都换成淡墨（2026-12-07 用户裁决）
    await expect(next).toHaveCSS('border-top-width', '1px')
    await expect(next).toHaveCSS('border-top-style', 'solid')
    await expect(next).toHaveCSS('border-top-color', LIGHT.ink)
    await expect(prev).toHaveCSS('border-top-color', LIGHT.muted)

    // 四种角色：可打开期号（墨色短划）、无期号（浅墨）、当前期号（反白墨块）、今天（红印圈记）
    expect(await readDay(earlierKey)).toEqual({
      color: LIGHT.ink,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: LIGHT.ink,
      ring: null
    })
    expect(await readDay(blank)).toEqual({
      color: LIGHT.muted,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: null,
      ring: null
    })
    const currentLight = await readDay(current)
    expect(currentLight).toEqual({
      color: LIGHT.paper,
      background: LIGHT.ink,
      clip: 'content-box',
      dash: null,
      ring: LIGHT.accent
    })
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).toHaveAttribute('aria-current', 'date')
    await expect(blank).not.toHaveAttribute('aria-current', 'date')
    // 无期号日期仍是不可操作的普通格子，不冒充按钮
    await expect(calendar.getByRole('button', { name: '2026年8月29日' })).toHaveCount(0)

    // 今天 + 当前期号 + 键盘焦点三者重合：墨块、圈记、焦点外框各自留下位置
    await collapse.press('Tab')
    await expect(next).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(earlierKey).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(current).toBeFocused()
    await expect(current).toHaveCSS('outline-style', 'solid')
    await expect(current).toHaveCSS('outline-width', '2px')
    await expect(current).toHaveCSS('outline-offset', '3px')
    await expect(current).toHaveCSS('outline-color', LIGHT.accent)
    expect(await readDay(current)).toEqual(currentLight)
    await panel.screenshot({ path: '.scratch/newsprint90s-reading-widgets/04-calendar-focus-light.png' })

    // 暗侧：四种角色换成暗纸取值；焦点色换成暗侧焦点 token，圈记仍是编辑红
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
    await expect(current).toBeFocused()
    await expect(current).toHaveCSS('outline-color', DARK.focus)
    expect(await readDay(earlierKey)).toEqual({
      color: DARK.ink,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: DARK.ink,
      ring: null
    })
    expect(await readDay(blank)).toEqual({
      color: DARK.muted,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: null,
      ring: null
    })
    expect(await readDay(current)).toEqual({
      color: DARK.paper,
      background: DARK.ink,
      clip: 'content-box',
      dash: null,
      ring: DARK.accent
    })
    await expect(prev).toHaveCSS('color', DARK.muted)
    await panel.screenshot({ path: '.scratch/newsprint90s-reading-widgets/04-calendar-focus-dark.png' })

    // 减少动效下的悬停是一圈墨线内框，按下才整块反白：两者静态可辨
    await earlierKey.hover()
    expect(await earlierKey.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset')
    await expect(earlierKey).toHaveCSS('color', DARK.ink)
    await page.mouse.down()
    expect(await earlierKey.evaluate((el) => el.matches(':active'))).toBe(true)
    await expect(earlierKey).toHaveCSS('background-color', DARK.ink)
    await expect(earlierKey).toHaveCSS('color', DARK.paper)
    await page.mouse.move(0, 0)
    await page.mouse.up()

    await next.hover()
    expect(await next.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset')
    await page.mouse.down()
    expect(await next.evaluate((el) => el.matches(':active'))).toBe(true)
    await expect(next).toHaveCSS('background-color', DARK.ink)
    await expect(next).toHaveCSS('color', DARK.paper)
    await page.mouse.move(0, 0)
    await page.mouse.up()

    // 今天与当前期号分开：今天落在可打开的 8/27 上，当前期号 8/28 仍是反白墨块且没有圈记
    await page.clock.setFixedTime(new Date(2026, 7, 27, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(earlierKey).toHaveAttribute('aria-current', 'date')
    await expect(earlierKey).toHaveAttribute('aria-pressed', 'false')
    expect(await readDay(earlierKey)).toEqual({
      color: DARK.ink,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: DARK.ink,
      ring: DARK.accent
    })
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    expect(await readDay(current)).toEqual({
      color: DARK.paper,
      background: DARK.ink,
      clip: 'content-box',
      dash: null,
      ring: null
    })

    // 当前期号已移出缓存：仍显示当前态，失去缓存的 8/27 退成无期号日期
    await page.evaluate((guids) => {
      const readCache = window.opia.feedList
      window.opia.feedList = async (sourceId) =>
        (await readCache(sourceId)).filter((article) => !guids.includes(article.guid))
    }, [earlier.guid, currentArticle.guid])
    await page.getByRole('banner').getByTitle('刷新').click()
    await expect(calendar.getByRole('button', { name: '2026年8月28日', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')
    await expect(calendar.getByTitle('2026年8月27日 · 无期号')).toBeVisible()

    // 初始月份按阅读页期号（issue）而不是设备日期；今天移出当前月后不误留圈记
    await page.clock.setFixedTime(new Date(2026, 8, 5, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(calendar.locator('[aria-current="date"]')).toHaveCount(0)

    // 翻月：月份播报更新，9/5 作为今天无期号的浅墨 + 圈记，先到的方向以淡墨禁用
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(calendar.locator('[aria-live="polite"]').getByText('2026年9月', { exact: true })).toBeAttached()
    const septemberToday = calendar.getByTitle('2026年9月5日 · 无期号')
    await expect(septemberToday).toHaveAttribute('aria-current', 'date')
    expect(await readDay(septemberToday)).toEqual({
      color: DARK.muted,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: null,
      ring: DARK.accent
    })
    // 非 y2k 分支的「今天」一直由 aria-current 表达，可访问名称只报日期与无期号；
    // 这里锁住既有语义，不新增播报措辞。
    await expect(septemberToday).toHaveAccessibleName('2026年9月5日，无期号')
    await expect(next).toBeDisabled()
    await expect(next).toBeVisible()
    await expect(next).toHaveCSS('color', DARK.muted)
    await expect(next).toHaveCSS('opacity', '1')

    // 今天落在可打开的 9/2 上：圈记与索引短划同时存在，当前期号不在这张月历上
    const septemberIssue = calendar.getByRole('button', { name: '2026年9月2日', exact: true })
    await expect(septemberIssue).not.toHaveAttribute('aria-current', 'date')
    await page.clock.setFixedTime(new Date(2026, 8, 2, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(septemberIssue).toHaveAttribute('aria-current', 'date')
    await expect(septemberIssue).toHaveAttribute('aria-pressed', 'false')
    expect(await readDay(septemberIssue)).toEqual({
      color: DARK.ink,
      background: 'rgba(0, 0, 0, 0)',
      clip: 'border-box',
      dash: DARK.ink,
      ring: DARK.accent
    })
  })

  test('缺口月显示「本月无期号」旁注，不占日期格位也不另加播报', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const currentArticle = juyaArticle()
    const october = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-10-02/',
      link: 'https://daily.juya.uk/issues/2026-10-02/',
      title: '2026-10-02',
      pubDate: '2026-10-02T08:00:00Z'
    })
    await loadApp(page, 'default', {
      articles: [currentArticle, earlier, october],
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s'
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const note = calendar.locator('.issue-calendar-empty')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    // 有期号的 8 月：不出现旁注
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(note).toHaveCount(0)

    // 翻到缺口月 9 月：旁注作为普通静态文本出现，日期格与星期列照旧全部渲染
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(note).toHaveText('本月无期号')
    await expect(note).toBeVisible()
    expect(await note.getAttribute('aria-live')).toBeNull()
    expect(await note.getAttribute('role')).toBeNull()
    await expect(grid.locator('.issue-calendar-weekday')).toHaveCount(7)
    await expect(grid.locator('.issue-calendar-day')).toHaveCount(30)
    await expect(grid.locator('.issue-calendar-empty')).toHaveCount(0)

    // 翻月键与七列日期表两端对齐；面板没有横向溢出；旁注不占日期格位
    const gridBox = (await grid.boundingBox())!
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    expect(gridBox.width).toBeCloseTo(196)
    expect(prevBox.x).toBeCloseTo(gridBox.x)
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)

    // 月份播报沿用原有方式：aria-live 里的月份与分组名称不变，旁注不重复朗读月份
    await expect(calendar.locator('[aria-live="polite"]').getByText('2026年9月', { exact: true }))
      .toBeAttached()
    expect(await note.textContent()).toBe('本月无期号')

    // 亮侧：次要墨色、页面小字口径
    await expect(note).toHaveCSS('color', 'rgb(95, 87, 71)')
    await expect(note).toHaveCSS('font-size', '11px')
    await panel.screenshot({ path: '.scratch/newsprint90s-reading-widgets/05-empty-month-light.png' })

    // 暗侧：同一句旁注换成暗纸次要墨色，月份播报不变
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
    await expect(note).toHaveCSS('color', 'rgb(162, 153, 123)')
    await expect(note).toHaveText('本月无期号')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await panel.screenshot({ path: '.scratch/newsprint90s-reading-widgets/05-empty-month-dark.png' })

    // 有期号的 10 月：旁注消失
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    await expect(note).toHaveCount(0)
    await expect(calendar.locator('[aria-live="polite"]').getByText('2026年10月', { exact: true }))
      .toBeAttached()
  })

  test('当月只有今天而没有期号时也是空月，旁注与今天圈记同时成立', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 11, 5, 13, 4, 5))
    const currentArticle = juyaArticle()
    const october = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-10-02/',
      link: 'https://daily.juya.uk/issues/2026-10-02/',
      title: '2026-10-02',
      pubDate: '2026-10-02T08:00:00Z'
    })
    await loadApp(page, 'default', {
      articles: [currentArticle, october],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s'
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const note = calendar.locator('.issue-calendar-empty')

    // 初始月 = 设备月 2026-12；可翻范围到 12 月为止，本月只有今天而没有期号
    await expect(calendar).toHaveAccessibleName('期号日历 2026年12月')
    await expect(note).toHaveText('本月无期号')
    await expect(grid.locator('.issue-calendar-day')).toHaveCount(31)
    await expect(grid.locator('.issue-calendar-empty')).toHaveCount(0)

    // 今天圈记仍在：今天是无期号日期，aria-current 与红笔圈记都不因旁注消失
    const today = calendar.locator('[aria-current="date"]')
    await expect(today).toHaveCount(1)
    await expect(today).toHaveAttribute('title', '2026年12月5日 · 无期号')
    const ring = await today.evaluate((el) => {
      const style = getComputedStyle(el, '::before')
      return {
        content: style.content,
        mask:
          style.getPropertyValue('mask-image') !== 'none' ||
          style.getPropertyValue('-webkit-mask-image') !== 'none'
      }
    })
    expect(ring.content).not.toBe('none')
    expect(ring.mask).toBe(true)

    // 播报不变：分组名称与 aria-live 月份仍是 2026年12月，旁注文本不含月份名
    await expect(calendar.locator('[aria-live="polite"]').getByText('2026年12月', { exact: true }))
      .toBeAttached()
    expect(await note.textContent()).toBe('本月无期号')

    // 可翻方向：前可翻、后已到头（今天月是范围末端）
    await expect(calendar.getByRole('button', { name: '上个月' })).toBeEnabled()
    await expect(calendar.getByRole('button', { name: '下个月' })).toBeDisabled()
    await panel.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/05-empty-month-today-light.png'
    })
  })

  test('非报刊式风格不渲染空月旁注', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const currentArticle = juyaArticle()
    const october = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-10-02/',
      link: 'https://daily.juya.uk/issues/2026-10-02/',
      title: '2026-10-02',
      pubDate: '2026-10-02T08:00:00Z'
    })
    await loadApp(page, 'default', {
      articles: [currentArticle, earlier, october],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'y2k',
        juyaDarkStyleId: 'y2k'
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    // 9 月同样没有期号，但空月旁注只是报刊式小组件的形态
    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(reader.locator('.issue-calendar-empty')).toHaveCount(0)
    await expect(reader.getByText('本月无期号')).toHaveCount(0)
  })

  /** 六周月份样本：2026-08 以周一为首列（8/1 周六起，8/31 收在第 6 行），
   *  8/31 是末行的可聚焦期号；9 月以 9/2 提供下一个月。 */
  const loadSixWeekAugust = async (page: Page, height: number, zoom = 1): Promise<void> => {
    await page.setViewportSize({ width: 1600, height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const endOfMonth = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-31/',
      link: 'https://daily.juya.uk/issues/2026-08-31/',
      title: '2026-08-31',
      pubDate: '2026-08-31T08:00:00Z'
    })
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), endOfMonth, september],
      settings: {
        // system 让 opia-test-system-theme 事件能切到暗侧（票 04 同一夹具口径）。
        themeMode: 'system',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        uiZoom: zoom,
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
  }

  const readCalendarRows = (grid: Locator): Promise<number> =>
    grid.locator('.issue-calendar-day').evaluateAll(
      (days) => new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size
    )

  const readGridLayout = (panel: Locator): Promise<{
    gutter: number
    gutterRule: string
    overflowX: number
    overflowY: number
    paddingLeft: number
    paddingRight: number
    gridLeft: number
    gridRight: number
    gridWidth: number
    centerOffset: number
  }> =>
    panel.evaluate((el) => {
      const style = getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0
      const borderRight = Number.parseFloat(style.borderRightWidth) || 0
      const gutter = el.offsetWidth - el.clientWidth - borderLeft - borderRight
      // both-edges 下两侧各占一半；以此还原滚动口（不含槽）的左缘。
      const contentLeft = rect.left + borderLeft + gutter / 2
      const grid = el.querySelector('.issue-calendar-grid')!.getBoundingClientRect()
      return {
        gutter,
        gutterRule: style.scrollbarGutter,
        overflowX: el.scrollWidth - el.clientWidth,
        overflowY: el.scrollHeight - el.clientHeight,
        paddingLeft: Number.parseFloat(style.paddingLeft) || 0,
        paddingRight: Number.parseFloat(style.paddingRight) || 0,
        gridLeft: grid.left - contentLeft,
        gridRight: contentLeft + el.clientWidth - grid.right,
        gridWidth: grid.width,
        centerOffset: grid.left + grid.width / 2 - (contentLeft + el.clientWidth / 2)
      }
    })

  test('六周月份完整不裁切，六周与五周之间栏线、翻月键、时钟与收起键不跳位', async ({ page }) => {
    await loadSixWeekAugust(page, 520)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const weekdays = grid.locator('.issue-calendar-weekday')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    // 报刊式时钟不是独立分组（role 只在 y2k / pop 分支下发），用类名取几何。
    const clock = panel.locator('.issue-clock')
    const lastKey = calendar.getByRole('button', { name: '2026年8月31日', exact: true })

    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(weekdays).toHaveText(['一', '二', '三', '四', '五', '六', '日'])
    expect(await readCalendarRows(grid), '2026-08 应为六周').toBe(6)
    expect(await lastKey.isVisible(), '末行应有可聚焦期号 8/31').toBe(true)

    // 日历区自身不裁切：六个日期行的底边都在网格盒内（行数随月份自然变化）。
    const fit = await grid.evaluate((el) => {
      const gridBox = el.getBoundingClientRect()
      const days = [...el.querySelectorAll('.issue-calendar-day')].map((day) =>
        day.getBoundingClientRect()
      )
      return {
        rows: new Set(days.map((day) => Math.round(day.top))).size,
        lastBottom: Math.max(...days.map((day) => day.bottom)),
        gridBottom: gridBox.bottom
      }
    })
    expect(fit.rows).toBe(6)
    expect(fit.lastBottom, '第六行不得被网格裁切').toBeLessThanOrEqual(fit.gridBottom + 0.5)

    // 六周月份让面板出现滚动，但面板本身仍完整落在视口内。
    expect(
      await panel.evaluate((el) => el.scrollHeight - el.clientHeight),
      '六周月份应出现面板滚动'
    ).toBeGreaterThan(0)
    await expect(panel).toBeInViewport({ ratio: 1 })

    // 网格水平居中，翻月键与网格两端对齐。
    const gridBox = (await grid.boundingBox())!
    const panelBox = (await panel.boundingBox())!
    expect(gridBox.x + gridBox.width / 2).toBeCloseTo(panelBox.x + panelBox.width / 2)
    expect((await prev.boundingBox())!.x).toBeCloseTo(gridBox.x)
    const nextBox = (await next.boundingBox())!
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)

    // 栏线与列位不跳位：记录六周月的几何，翻到五周月后逐项对比。
    const weekdayBoxes = await weekdays.evaluateAll((days) =>
      days.map((day) => day.getBoundingClientRect().toJSON())
    )
    const clockBox = (await clock.boundingBox())!
    const collapseBox = (await collapse.boundingBox())!
    const prevBox = (await prev.boundingBox())!

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await readCalendarRows(grid), '2026-09 应为五周').toBe(5)
    expect(
      await panel.evaluate((el) => el.scrollHeight - el.clientHeight),
      '五周月份不应再让面板滚动'
    ).toBe(0)
    expect(await clock.boundingBox()).toEqual(clockBox)
    expect(await collapse.boundingBox()).toEqual(collapseBox)
    expect(
      await weekdays.evaluateAll((days) =>
        days.map((day) => day.getBoundingClientRect().toJSON())
      ),
      '星期列的栏线与列位不得跳动'
    ).toEqual(weekdayBoxes)
    expect(await prev.boundingBox()).toEqual(prevBox)
    expect(await next.boundingBox()).toEqual(nextBox)
    const septemberBox = (await grid.boundingBox())!
    expect(septemberBox.x).toBeCloseTo(gridBox.x)
    expect(septemberBox.width).toBeCloseTo(gridBox.width)
    expect(septemberBox.x + septemberBox.width / 2).toBeCloseTo(
      panelBox.x + panelBox.width / 2
    )
    await expect(panel).toBeInViewport({ ratio: 1 })
  })

  testWithScrollbars('面板出现滚动条时预留对称槽，六周与五周之间网格不横向位移', async ({ page }) => {
    await loadSixWeekAugust(page, 520)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const next = calendar.getByRole('button', { name: '下个月' })
    const grid = calendar.locator('.issue-calendar-grid')

    const august = await readGridLayout(panel)
    expect(august.gutterRule, '带日历的面板应预留对称滚动条槽').toBe('stable both-edges')
    expect(august.gutter, '占宽滚动条下应实际预留槽').toBeGreaterThan(0)
    expect(august.overflowY, '六周月份应出现面板滚动').toBeGreaterThan(0)
    expect(august.overflowX, '面板不得横向溢出').toBeLessThanOrEqual(0)
    expect(august.gridLeft, '网格左缘相对滚动口的偏移应等于内衬').toBeCloseTo(
      august.paddingLeft
    )
    expect(august.gridRight, '网格右缘相对滚动口的偏移应等于内衬').toBeCloseTo(
      august.paddingRight
    )
    expect(august.centerOffset, '网格应水平居中').toBeCloseTo(0)
    const augustGridBox = (await grid.boundingBox())!

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    const september = await readGridLayout(panel)
    expect(september.overflowY, '五周月份不应再让面板滚动').toBe(0)
    expect(september.overflowX, '面板不得横向溢出').toBeLessThanOrEqual(0)
    expect(september.gutter, '滚动条出现／消失时槽宽不得变化').toBe(august.gutter)
    expect(september.gridLeft, '五周月网格左缘不得横向位移').toBeCloseTo(august.gridLeft)
    expect(september.gridRight, '五周月网格右缘不得横向位移').toBeCloseTo(august.gridRight)
    expect(september.gridWidth, '五周月网格宽度不得变化').toBeCloseTo(august.gridWidth)
    expect(september.centerOffset, '五周月网格仍应居中').toBeCloseTo(0)
    expect((await grid.boundingBox())!.x).toBeCloseTo(augustGridBox.x)
  })

  test('六周末行日期键用键盘聚焦时，焦点环完整落在面板可视区内', async ({ page }) => {
    await loadSixWeekAugust(page, 520)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const lastKey = calendar.getByRole('button', { name: '2026年8月31日', exact: true })

    await panel.evaluate((el) => { el.scrollTop = 0 })
    // 真实键盘：收起键 → 下个月 → 8/28 → 8/31（禁用且不可聚焦的上个月被跳过）。
    await collapse.focus()
    await page.keyboard.press('Tab')
    await expect(next).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(calendar.getByRole('button', { name: '2026年8月28日', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(lastKey).toBeFocused()
    expect(await lastKey.evaluate((el) => el.matches(':focus-visible')), '应为可见焦点').toBe(true)
    await expect(lastKey).toHaveCSS('outline-style', 'solid')
    await expect(lastKey).toHaveCSS('outline-width', '2px')
    await expect(lastKey).toHaveCSS('outline-offset', '3px')

    const light = await readRingFit(lastKey)
    expect(light.scrollTop, '键盘应把末行滚进面板可视区').toBeGreaterThan(0)
    expect(light.inside, `亮侧焦点环外缘应在面板可视区内（外扩 ${light.ring}px）`).toEqual({
      left: true,
      right: true,
      top: true,
      bottom: true
    })
    expect(light.gap.bottom, '环外缘下方应有纸隙').toBeGreaterThanOrEqual(0)

    // 面板滚到底也同样成立（底部内衬本身就是净空的一部分）。
    await panel.evaluate((el) => { el.scrollTop = el.scrollHeight })
    const bottom = await readRingFit(lastKey)
    expect(bottom.inside.bottom, '滚到底时环外缘仍在可视区内').toBe(true)

    // 暗侧复测一次：几何与侧无关，但配色切换后焦点仍须保持在同一个日期键上。
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
    await expect(lastKey).toBeFocused()
    const dark = await readRingFit(lastKey)
    expect(dark.inside, '暗侧焦点环外缘应在面板可视区内').toEqual({
      left: true,
      right: true,
      top: true,
      bottom: true
    })
    const screenshot = await panel.boundingBox()
    if (screenshot) {
      await page.screenshot({
        path: '.scratch/newsprint90s-reading-widgets/06-last-row-focus-dark.png',
        clip: screenshot
      })
    }
  })

  test('空月旁注与六周月份共存：旁注可见、不压网格、不占日期格位', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 4, 15, 13, 4, 5))
    const april = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-04-30/',
      link: 'https://daily.juya.uk/issues/2026-04-30/',
      title: '2026-04-30',
      pubDate: '2026-04-30T08:00:00Z'
    })
    const june = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-06-02/',
      link: 'https://daily.juya.uk/issues/2026-06-02/',
      title: '2026-06-02',
      pubDate: '2026-06-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [april, june],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'sunday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const note = calendar.locator('.issue-calendar-empty')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    // 以当前期号月（4 月）为初始月；5 月是 4 月与 6 月之间的缺口月。
    await expect(calendar).toHaveAccessibleName('期号日历 2026年4月')
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年5月')
    // 2026-05 以周日为首列是六周（5/1 周五起，5/31 周日收在第 6 行）。
    expect(await readCalendarRows(grid), '2026-05 应为六周').toBe(6)
    await expect(grid.locator('.issue-calendar-day')).toHaveCount(31)
    await expect(note).toHaveText('本月无期号')
    await expect(note).toBeVisible()
    await expect(grid.locator('.issue-calendar-empty')).toHaveCount(0)

    const gridBox = (await grid.boundingBox())!
    const noteBox = (await note.boundingBox())!
    expect(noteBox.y, '旁注不得与六周网格相交').toBeGreaterThanOrEqual(gridBox.y + gridBox.height)
    expect(
      noteBox.y - (gridBox.y + gridBox.height),
      '旁注与网格下沿 1px 细线之间应有间距'
    ).toBeGreaterThanOrEqual(4)
    await expect(note).toBeInViewport({ ratio: 1 })

    // 翻月键与网格两端对齐、网格居中、面板无横向溢出。
    expect((await prev.boundingBox())!.x).toBeCloseTo(gridBox.x)
    const nextBox = (await next.boundingBox())!
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)
    const panelBox = (await panel.boundingBox())!
    expect(gridBox.x + gridBox.width / 2).toBeCloseTo(panelBox.x + panelBox.width / 2)
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/06-empty-six-week-light.png',
      clip: panelBox
    })
  })

  test('窄窗临时展开时面板不撑出视口，末行焦点环完整可见', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const endOfMonth = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-31/',
      link: 'https://daily.juya.uk/issues/2026-08-31/',
      title: '2026-08-31',
      pubDate: '2026-08-31T08:00:00Z'
    })
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), endOfMonth, september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const lastKey = calendar.getByRole('button', { name: '2026年8月31日', exact: true })

    await expect(capsule).toBeVisible()
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await expect(panel).toBeInViewport({ ratio: 1 })
    expect(await readCalendarRows(calendar.locator('.issue-calendar-grid'))).toBe(6)
    expect(
      await panel.evaluate((el) => el.scrollHeight - el.clientHeight),
      '窄窗六周月份应可滚动'
    ).toBeGreaterThan(0)

    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(lastKey).toBeFocused()
    const fit = await readRingFit(lastKey)
    expect(fit.inside, '窄窗末行焦点环应完整可见').toEqual({
      left: true,
      right: true,
      top: true,
      bottom: true
    })
    await expect(panel).toBeInViewport({ ratio: 1 })
  })

  for (const zoom of [1.2, 2] as const) {
    test(`内容区缩放 ${zoom * 100}% 时面板完整在视口内，末行焦点环完整可见`, async ({ page }) => {
      await loadSixWeekAugust(page, 520, zoom)
      const reader = activeTab(page)
      expect(
        await reader.locator('.view-scroll > div').first().evaluate((el) => getComputedStyle(el).zoom)
      ).toBe(String(zoom))
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
      const lastKey = calendar.getByRole('button', { name: '2026年8月31日', exact: true })

      if (await capsule.isVisible().catch(() => false)) {
        await capsule.press('Enter')
        await expect(collapse).toBeFocused()
      }
      await expect(panel).toBeInViewport({ ratio: 1 })
      expect(
        await panel.evaluate((el) => el.scrollHeight - el.clientHeight),
        '缩放后六周月份仍应可滚动'
      ).toBeGreaterThan(0)

      await collapse.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(lastKey).toBeFocused()
      const fit = await readRingFit(lastKey)
      expect(fit.inside, '缩放后末行焦点环应完整可见').toEqual({
        left: true,
        right: true,
        top: true,
        bottom: true
      })
      await expect(panel).toBeInViewport({ ratio: 1 })
    })
  }

  test('纸纹装饰层随面板内容滚动（实测结论：绝对定位层随滚动位移）', async ({ page }) => {
    await loadSixWeekAugust(page, 520)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    await expect(panel).toBeVisible()
    await panel.evaluate((el) => { el.scrollTop = 0 })
    const box = (await panel.boundingBox())!
    // 左侧只有「滚动条槽 + 4px 内衬」：槽内不铺纹理，采样 4px 内衬里靠近栏框的一侧；
    // 正文块从内衬之右开始，这条窄带只含纸面与纸纹。
    const clip = {
      x: Math.round(box.x + 11),
      y: Math.round(box.y + 100),
      width: 2,
      height: 40
    }
    const before = await page.screenshot({ clip })
    await panel.evaluate((el) => { el.scrollTop = 13 })
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(13)
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    )
    const after = await page.screenshot({ clip })
    await page.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/06-texture-scroll-before.png',
      clip
    })
    await page.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/06-texture-scroll-after.png',
      clip
    })
    expect(
      before.equals(after),
      '纸纹层随滚动位移时，同一屏幕采样带的像素应发生变化'
    ).toBe(false)
  })

  test('两种单开都随内容收拢且右缘不动，亮暗两侧仍是同一副栏框与纸面', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
          calendar: { ...widgets.calendar, initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const controls = panel.locator('.issue-widget-controls')
    const clock = panel.locator('.issue-clock')
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })

    // 双开基准：面板用满 224px 根宽
    const combined = (await panel.boundingBox())!
    expect(combined.width).toBeCloseTo(224)
    await expect(root).not.toHaveAttribute('data-clock-only')
    await expect(root).not.toHaveAttribute('data-calendar-only')

    // 单开时钟（亮侧）：收拢，右缘不动，2px 直角栏框、纸面与标题行仍在
    await openSettings(page)
    await calendarSwitch.uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    await expect(root).not.toHaveAttribute('data-calendar-only')
    await expect(calendar).toHaveCount(0)
    const clockOnlyLight = (await panel.boundingBox())!
    expect(clockOnlyLight.width).toBeLessThan(combined.width - 10)
    expect(clockOnlyLight.x + clockOnlyLight.width).toBeCloseTo(combined.x + combined.width, 0)
    await expect(controls).toBeVisible()
    await expect(clock).toBeVisible()
    await expect(panel).toHaveCSS('border-top-width', '2px')
    await expect(panel).toHaveCSS('border-top-left-radius', '0px')
    await expect(panel).toHaveCSS('background-color', 'rgb(240, 231, 207)')
    // 无日历：不预留滚动条槽，保留基础 12px 横向内衬
    expect(await panel.evaluate((el) => getComputedStyle(el).scrollbarGutter)).toBe('auto')
    expect(await panel.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe('12px')
    await panel.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/07-clock-only-light.png'
    })

    // 暗侧：同一收拢宽度，纸面与墨线换成暗侧 token
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
    await expect(root).toHaveAttribute('data-issue-widget-variant', 'newsprint90s-dark')
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    const clockOnlyDark = (await panel.boundingBox())!
    expect(clockOnlyDark.width).toBeCloseTo(clockOnlyLight.width, 0)
    expect(clockOnlyDark.x).toBeCloseTo(clockOnlyLight.x, 0)
    await expect(panel).toHaveCSS('background-color', 'rgb(38, 32, 25)')
    await expect(panel).toHaveCSS('border-top-color', 'rgb(201, 191, 164)')
    await expect(controls).toBeVisible()

    // 单开日历（暗侧）：收拢，右缘不动，含日历的槽与内衬判定仍生效
    await openSettings(page)
    await clockSwitch.uncheck()
    await calendarSwitch.check()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    await expect(root).not.toHaveAttribute('data-clock-only')
    await expect(clock).toHaveCount(0)
    const calendarOnlyDark = (await panel.boundingBox())!
    expect(calendarOnlyDark.width).toBeLessThan(combined.width - 10)
    expect(calendarOnlyDark.x + calendarOnlyDark.width).toBeCloseTo(combined.x + combined.width, 0)
    expect(
      await panel.evaluate((el) => getComputedStyle(el).scrollbarGutter),
      '含日历的面板仍须预留对称滚动条槽'
    ).toBe('stable both-edges')
    expect(await panel.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe('4px')
    await expect(controls).toBeVisible()

    // 亮侧：同一收拢宽度与栏框，纸面换回亮侧
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: false }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-light"]')).toBeVisible()
    await expect(root).toHaveAttribute('data-issue-widget-variant', 'newsprint90s-light')
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    const calendarOnlyLight = (await panel.boundingBox())!
    expect(calendarOnlyLight.width).toBeCloseTo(calendarOnlyDark.width, 0)
    expect(calendarOnlyLight.x).toBeCloseTo(calendarOnlyDark.x, 0)
    await expect(panel).toHaveCSS('background-color', 'rgb(240, 231, 207)')
    await expect(panel).toHaveCSS('border-top-color', 'rgb(47, 42, 32)')
    await panel.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/07-calendar-only-light.png'
    })
  })

  test('单开日历收拢后七列完整、翻月键与网格两端对齐、无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    // 收拢下限：7 × 24 的网格（列距 0）＋ 对称槽 16 ＋ 横向内衬 8 ＋ 栏框 4
    expect((await panel.boundingBox())!.width).toBeCloseTo(196, 0)
    await expect(grid.locator('.issue-calendar-weekday')).toHaveCount(7)
    const gridBox = (await grid.boundingBox())!
    expect(gridBox.width).toBeGreaterThanOrEqual(168)

    // 七列都是可点目标：相邻日期键的 x 差不低于 24px
    const pitch = await grid.evaluate((el) => {
      const days = [...el.querySelectorAll('.issue-calendar-day')].slice(0, 2)
      return days[1]!.getBoundingClientRect().x - days[0]!.getBoundingClientRect().x
    })
    expect(pitch).toBeGreaterThanOrEqual(24)
    // 日期列按网格均分（列距为 0）；翻月键保持 28px、不随列宽收缩，
    // 但外缘仍与七列网格两端对齐（票 07 裁决：接受两者不同宽，保住翻月目标尺寸）。
    const columnWidth = gridBox.width / 7
    expect(columnWidth).toBeGreaterThanOrEqual(24)
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    expect(prevBox.width).toBeCloseTo(28)
    expect(nextBox.width).toBeCloseTo(28)
    expect(prevBox.width).toBeGreaterThan(columnWidth)
    expect(prevBox.x).toBeCloseTo(gridBox.x)
    expect(nextBox.x + nextBox.width).toBeCloseTo(gridBox.x + gridBox.width)

    // 刊期行是 nowrap：收拢过窄不得把面板撑出横向溢出
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)

    // 收拢后翻月仍在原位工作，月份播报不变，也不产生横向溢出
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  })

  test('收起短签反映已开启的内容：双开读数加日历符号，单开只留对应读数或符号', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const panelId = await panel.getAttribute('id')
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })

    // 双开收起：时分读数 + 一枚小月历符号；可访问关系与描述不变
    await collapse.press('Enter')
    await expect(capsule).toBeFocused()
    await expect(capsule).toHaveAttribute('aria-expanded', 'false')
    expect(await capsule.getAttribute('aria-controls')).toBe(panelId)
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')
    await expect(capsule.getByRole('time')).toHaveText(/01:04/)
    await expect(capsule.locator('svg')).toHaveCount(1)
    await expect(capsule.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    // 短签仍是 2px 直角栏框 + 纸面，不带外阴影
    await expect(capsule).toHaveCSS('border-top-width', '2px')
    await expect(capsule).toHaveCSS('border-top-left-radius', '0px')
    await expect(capsule).toHaveCSS('background-color', 'rgb(240, 231, 207)')
    expect(await capsule.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none')
    await capsule.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/07-capsule-double-light.png'
    })

    // 单开时钟收起：只留读数，没有日历符号
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await openSettings(page)
    await calendarSwitch.uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    await collapse.press('Enter')
    await expect(capsule).toBeVisible()
    await expect(capsule.getByRole('time')).toHaveText(/01:04/)
    await expect(capsule.locator('svg')).toHaveCount(0)
    await capsule.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/07-capsule-clock-only-light.png'
    })

    // 单开日历收起：只留日历符号，不读出时分
    await capsule.press('Enter')
    await openSettings(page)
    await clockSwitch.uncheck()
    await calendarSwitch.check()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    await collapse.press('Enter')
    await expect(capsule).toBeVisible()
    await expect(capsule.getByRole('time')).toHaveCount(0)
    await expect(capsule.locator('svg')).toHaveCount(1)
    await expect(capsule.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(await capsule.getAttribute('aria-describedby')).toBeNull()
    await capsule.screenshot({
      path: '.scratch/newsprint90s-reading-widgets/07-capsule-calendar-only-light.png'
    })

    // 展开入口的可访问名称不随短签内容改变
    await expect(capsule).toHaveAccessibleName('展开阅读小组件')
  })

  test('重新展开保留翻到的月份，展开后滚动位置回到顶部', async ({ page }) => {
    await loadSixWeekAugust(page, 420)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    // 六周月份让面板出现滚动：把面板滚到日期键阵中间，收起再展开
    expect(await readCalendarRows(grid)).toBe(6)
    const maxScroll = await panel.evaluate((el) => el.scrollHeight - el.clientHeight)
    expect(maxScroll).toBeGreaterThan(24)
    await panel.evaluate((el) => { el.scrollTop = 24 })
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(24)
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    expect(await panel.evaluate((el) => el.scrollTop), '展开后不得停在日期键阵中间').toBe(0)

    // 翻到 9 月 → 收起 → 再展开：仍是 9 月（浏览月份没有被卸载重置）
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('窄窗临时展开后，换期、点击外部与 Esc 都收回到短签', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 560 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), earlier],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: { ...widgets, calendar: { ...widgets.calendar, initialMonth: 'issue' } }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    // 窄窗默认是短签：读出时分，不常驻
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')

    // 入口临时展开：焦点进面板，面板整个在视口内
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    await expect(panel).toBeInViewport({ ratio: 1 })

    // Esc 收起：焦点回短签
    await collapse.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    // 再次展开后点击外部：收起，不回抢焦点
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await reader.locator('.juya-masthead h1').click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()

    // 再次展开后换期：换期成功即收起，焦点回短签
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await panel.getByRole('button', { name: '2026年8月27日', exact: true }).click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-08-27（当前标签）' })).toBeVisible()
  })

  /** 小组件常驻判定的几何读数（口径按验证指南「截图、焦点与几何」分别标明）：
   *  - room 与 IssueWidget.measure() 同源：`.view-scroll` 右缘（border box，含滚动条占位）
   *    减正文列右缘；两者都是 getBoundingClientRect 的视口坐标；
   *  - scrollbar 是滚动条实际占用的布局宽（offsetWidth − clientWidth）。headless 用覆盖式
   *    滚动条（恒 0），真实 Electron 为 8px，两种环境的 room 不可互相外推；
   *  - panelWidth 是面板实际布局宽（offsetWidth，含 2px 栏框）。收起态的 scale(0.96)
   *    只缩放绘制盒，offsetWidth 仍是布局宽；panelRectWidth 是绘制盒（会小于布局宽）。 */
  const readWidgetFit = (reader: Locator): Promise<{
    viewportWidth: number
    devicePixelRatio: number
    viewRight: number
    scrollbar: number
    scrollPortRight: number
    columnRight: number
    room: number
    panelWidth: number
    panelRectWidth: number
    panelLeft: number
    panelRight: number
    panelOverflowX: number
    expanded: boolean
    variant: string | null
  }> =>
    reader.evaluate((el) => {
      const view = el.querySelector('.view-scroll') as HTMLElement
      const column = el.querySelector('.juya-issue, .reader-body') as HTMLElement
      const panel = el.querySelector('.issue-widget-panel') as HTMLElement
      const root = panel.closest('.issue-widget') as HTMLElement
      const viewBox = view.getBoundingClientRect()
      const columnBox = column.getBoundingClientRect()
      const panelBox = panel.getBoundingClientRect()
      const scrollbar = view.offsetWidth - view.clientWidth
      return {
        viewportWidth: window.innerWidth,
        devicePixelRatio: window.devicePixelRatio,
        viewRight: viewBox.right,
        scrollbar,
        scrollPortRight: viewBox.right - scrollbar,
        columnRight: columnBox.right,
        room: viewBox.right - columnBox.right,
        panelWidth: panel.offsetWidth,
        panelRectWidth: panelBox.width,
        panelLeft: panelBox.left,
        panelRight: panelBox.right,
        panelOverflowX: panel.scrollWidth - panel.clientWidth,
        expanded: root.getAttribute('data-expanded') === 'true',
        variant: root.getAttribute('data-issue-widget-variant')
      }
    })

  test('1280 宽窗按面板实际占用判定：双开临时展开，两种单开常驻且不压正文列', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })

    // ---- 双开：224px 的实际占用在 1280 窗里放不下 → 临时展开（阈值与定位同用 INSET 12）
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()
    const combined = await readWidgetFit(reader)
    expect(combined.viewportWidth).toBe(1280)
    expect(combined.panelWidth, '双开面板实际占用应为 224px').toBe(224)
    expect(
      combined.room,
      '正文列右缘到滚动口右缘的余量'
    ).toBeLessThan(combined.panelWidth + 12 + 16)
    // 收起态仍有布局盒：offsetWidth 就是实际占用（scale 只缩绘制盒）
    expect(combined.panelRectWidth).toBeLessThan(combined.panelWidth)

    // 临时展开可读期号；右缘仍在滚动口内侧，面板无横向溢出
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    const combinedOpen = await readWidgetFit(reader)
    expect(combinedOpen.panelRectWidth).toBeCloseTo(combinedOpen.panelWidth, 0)
    expect(combinedOpen.panelRight).toBeLessThanOrEqual(combinedOpen.scrollPortRight - 12 + 0.5)
    expect(combinedOpen.panelOverflowX).toBeLessThanOrEqual(0)
    // 放不下时的临时展开是覆盖式（与其余风格的窄窗语义一致），这也是不能常驻的原因
    expect(combinedOpen.panelLeft).toBeLessThan(combinedOpen.columnRight + 16)
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    // ---- 单开日历：196px 放得下 → 常驻；左缘留 GUTTER、右缘留 INSET
    await openSettings(page)
    await clockSwitch.uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    const calendarOnly = await readWidgetFit(reader)
    expect(calendarOnly.panelWidth, '单开日历面板实际占用应为 196px').toBe(196)
    expect(calendarOnly.room).toBeGreaterThanOrEqual(calendarOnly.panelWidth + 12 + 16)
    expect(calendarOnly.panelRectWidth).toBeCloseTo(calendarOnly.panelWidth, 0)
    expect(calendarOnly.panelLeft).toBeGreaterThanOrEqual(calendarOnly.columnRight + 16)
    expect(calendarOnly.panelRight).toBeLessThanOrEqual(calendarOnly.scrollPortRight - 12 + 0.5)
    expect(calendarOnly.panelOverflowX).toBeLessThanOrEqual(0)
    // 收起态同样按 196px 的实际占用判定（不是双开的 224）
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const calendarCollapsed = await readWidgetFit(reader)
    expect(calendarCollapsed.panelWidth).toBe(196)
    expect(calendarCollapsed.variant).toBe('newsprint90s-light')
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // ---- 单开时钟：面板随内容收拢，实际宽度明显窄于双开，同样够常驻
    await openSettings(page)
    await clockSwitch.check()
    await calendarSwitch.uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    const clockOnly = await readWidgetFit(reader)
    expect(clockOnly.panelWidth).toBeLessThan(224 - 10)
    expect(clockOnly.room).toBeGreaterThanOrEqual(clockOnly.panelWidth + 12 + 16)
    expect(clockOnly.panelLeft).toBeGreaterThanOrEqual(clockOnly.columnRight + 16)
    expect(clockOnly.panelRight).toBeLessThanOrEqual(clockOnly.scrollPortRight - 12 + 0.5)
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const clockCollapsed = await readWidgetFit(reader)
    expect(clockCollapsed.panelWidth, '收起态的实际占用应与展开态一致').toBe(clockOnly.panelWidth)
  })

  test('1280 宽窗内容区放大到 120%：双开退为临时展开，浮窗不压正文列与滚动口', { tag: '@shared-widget' }, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        uiZoom: 1.2,
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    expect(
      await reader.locator('.view-scroll > div').first().evaluate((el) => getComputedStyle(el).zoom)
    ).toBe('1.2')
    // 正文列被放大后右缘右移：224px 的浮窗更放不下，判定必须是临时展开
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const zoomed = await readWidgetFit(reader)
    expect(zoomed.panelWidth, '浮窗在 zoom 容器外，自身不随内容缩放').toBe(224)
    expect(zoomed.room).toBeLessThan(zoomed.panelWidth + 12 + 16)
    // 默认短签在右缘，不压正文列
    const capsuleBox = (await capsule.boundingBox())!
    expect(capsuleBox.x).toBeGreaterThanOrEqual(zoomed.columnRight + 16)

    // 临时展开：可浏览，右缘不越滚动口，面板无横向溢出，尺寸仍不受内容缩放影响
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    const opened = await readWidgetFit(reader)
    expect(opened.panelWidth).toBe(224)
    expect(opened.panelRectWidth).toBeCloseTo(224, 0)
    expect(opened.panelRight).toBeLessThanOrEqual(opened.scrollPortRight - 12 + 0.5)
    expect(opened.panelOverflowX).toBeLessThanOrEqual(0)
    expect(await panel.evaluate((el) => getComputedStyle(el).zoom)).toBe('1')
  })

  test('窗口尺寸、内容缩放、单开与变体变化后重新判定；宽窗开合写偏好，窄窗只改临时状态', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    const menu = page.locator('.menu-pop')
    const styleTrigger = page.getByText('亮色风格', { exact: true }).locator('xpath=..').getByRole('button').first()
    const selectLightStyle = async (name: string): Promise<void> => {
      await openSettings(page)
      await styleTrigger.click()
      await menu.getByText(name, { exact: true }).click()
      await expect(menu).toBeHidden()
      await settingsTab.click()
    }
    /** 读取浮窗开合写进常驻偏好的值（窄窗的临时开合不应出现新记录）。 */
    const expandWrites = (): Promise<boolean[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
          .filter(([kind]) => kind === 'settingsSet')
          .map(([, patch]) => patch.issueWidgetExpanded)
          .filter((value): value is boolean => typeof value === 'boolean')
      )

    // 宽窗 1600：双开常驻
    await expect(root).toHaveAttribute('data-expanded', 'true')
    const wide = await readWidgetFit(reader)
    expect(wide.room).toBeGreaterThanOrEqual(wide.panelWidth + 12 + 16)
    expect(wide.panelLeft).toBeGreaterThanOrEqual(wide.columnRight + 16)

    // 宽窗开合写入常驻偏好
    await page.evaluate(() => {
      (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
    })
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect.poll(expandWrites).toEqual([false])
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect.poll(expandWrites).toEqual([false, true])

    // 收窄到 1180：判定随之转为临时；窄窗开合只改临时状态，不写偏好
    await page.evaluate(() => {
      (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
    })
    await page.setViewportSize({ width: 1180, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeVisible()
    const narrow = await readWidgetFit(reader)
    expect(narrow.room).toBeLessThan(narrow.panelWidth + 12 + 16)
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    await collapse.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    expect(await expandWrites(), '窄窗开合不得写入常驻偏好').toEqual([])

    // 回到宽窗：已保存的常驻偏好仍是展开
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // 单开时钟：1280 窗 100% 时按实测宽度常驻，放大到 120% 后退为临时，复位后恢复
    await page.setViewportSize({ width: 1280, height: 900 })
    await openSettings(page)
    await page.getByRole('switch', { name: '期号日历' }).uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    const clockWide = await readWidgetFit(reader)
    expect(clockWide.panelWidth).toBeLessThan(224 - 10)
    expect(clockWide.room).toBeGreaterThanOrEqual(clockWide.panelWidth + 12 + 16)
    for (let step = 0; step < 4; step += 1) await page.getByTitle('放大').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('120%')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const clockZoomed = await readWidgetFit(reader)
    expect(clockZoomed.room).toBeLessThan(clockZoomed.panelWidth + 12 + 16)
    await page.getByTitle('重置为 100%').click()
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // 变体切换：同一 1280 窗下，报刊式双开放不下，通用阅读按共享宽度判定放得下
    await openSettings(page)
    await page.getByRole('switch', { name: '期号日历' }).check()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await selectLightStyle('关闭（使用通用样式）')
    await expect(reader.locator('.issue-widget-newsprint')).toHaveCount(0)
    const genericRoot = reader.locator('.issue-widget')
    await expect(genericRoot).not.toHaveAttribute('data-issue-widget-variant')
    await expect(genericRoot).toHaveAttribute('data-expanded', 'true')
    const generic = await readWidgetFit(reader)
    expect(generic.panelWidth).toBe(224)
    expect(generic.room).toBeGreaterThanOrEqual(generic.panelWidth + 12 + 16)
    // 切回报刊式：重新按报刊式的实际占用判定，回到临时展开
    await selectLightStyle('90 年代报刊式')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const back = await readWidgetFit(reader)
    expect(back.variant).toBe('newsprint90s-light')
    expect(back.panelWidth).toBe(224)
  })

  test('窄窗临时展开后可翻月浏览期号，并按原规则收回', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 560 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-newsprint')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const next = calendar.getByRole('button', { name: '下个月' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    // 窄窗按实际宽度判定：224px 放不下
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const facts = await readWidgetFit(reader)
    expect(facts.panelWidth).toBe(224)
    expect(facts.room).toBeLessThan(facts.panelWidth + 12 + 16)

    // 临时展开后可翻月浏览期号
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')

    // Esc 收回，焦点回短签
    await page.keyboard.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    // 再展开后点击外部：收回
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await reader.locator('.juya-masthead h1').click()
    await expect(root).toHaveAttribute('data-expanded', 'false')

    // 再展开后换期：月份保留，换期成功即收起，焦点回短签
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await calendar.getByRole('button', { name: '2026年9月2日', exact: true }).click()
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-09-02（当前标签）' })).toBeVisible()
  })
})

test.describe('90 年代报刊式时钟读数', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('窄体印刷数字同行读数，跨秒字位稳定，辅助信息按设置收紧', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T05:04:00Z') })
    await page.clock.pauseAt(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'newsprint90s',
        juyaDarkStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const clock = panel.locator('.issue-clock')
    const time = clock.getByRole('time')
    const digits = clock.locator('.issue-clock-digits')
    const hours = clock.locator('.issue-clock-hours')
    const seconds = clock.locator('.issue-clock-seconds')
    const period = clock.locator('.issue-clock-period')
    const zone = clock.locator('.issue-clock-zone')

    await page.evaluate(() => document.fonts.ready)
    // 可访问文本与朗读顺序不变：时分 + 秒 + 时制仍按序落在同一个 time 里
    await expect(time).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
    await expect(zone).toHaveText('Asia/Shanghai · UTC+8')

    // 实际字形：平台字体报告证实时分由随包 Archivo 绘制，不是字体声明或可用性检查
    const platformFonts = await getPlatformFontsForSelector(
      page,
      '.issue-widget-newsprint .issue-clock-hours'
    )
    expect(platformFonts.length).toBeGreaterThan(0)
    expect(platformFonts.every((font) => font.isCustomFont)).toBe(true)
    expect(platformFonts.map((font) => font.familyName).join(' ')).toMatch(/archivo/i)

    // 秒数与时制跟随主读数在同一行；时区在下一行作小题注
    const line = await panel.evaluate(() => {
      const r = (selector: string): { top: number; bottom: number; left: number; right: number } => {
        const box = document.querySelector(selector)!.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
      }
      return {
        time: r('.issue-clock-time'),
        hours: r('.issue-clock-hours'),
        seconds: r('.issue-clock-seconds'),
        period: r('.issue-clock-period'),
        zone: r('.issue-clock-zone')
      }
    })
    expect(line.seconds.top).toBeLessThan(line.time.bottom)
    expect(line.seconds.bottom).toBeGreaterThan(line.time.top)
    expect(line.period.top).toBeLessThan(line.time.bottom)
    expect(line.seconds.left).toBeGreaterThanOrEqual(line.hours.right - 0.5)
    expect(line.period.left).toBeGreaterThanOrEqual(line.seconds.right - 0.5)
    expect(line.zone.top).toBeGreaterThanOrEqual(line.time.bottom + 4)

    // 辅助信息走报刊次要墨色（不是应用主题的蓝灰）
    await expect(seconds).toHaveCSS('color', 'rgb(95, 87, 71)')
    await expect(period).toHaveCSS('color', 'rgb(95, 87, 71)')
    await expect(zone).toHaveCSS('color', 'rgb(95, 87, 71)')
    await expect(clock).toHaveCSS('background-color', 'rgb(240, 231, 207)')

    // 跨秒：主读数首字符左缘不动，秒位宽度不变（表格数字）
    const hoursBox = (await hours.boundingBox())!
    const secondsBox = (await seconds.boundingBox())!
    await page.clock.runFor(1_000)
    await expect(time).toMatchAriaSnapshot(`- time: 01:04:06 PM`)
    expect(await hours.boundingBox()).toEqual(hoursBox)
    expect((await seconds.boundingBox())!.width).toBeCloseTo(secondsBox.width, 1)
    await page.clock.runFor(4_000)
    await expect(time).toMatchAriaSnapshot(`- time: 01:04:10 PM`)
    expect(await hours.boundingBox()).toEqual(hoursBox)
    expect((await seconds.boundingBox())!.width).toBeCloseTo(secondsBox.width, 1)

    // 暗侧：读数与小题注换成暗纸墨色，纸面仍是小组件自己的 token
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="newsprint90s-dark"]')).toBeVisible()
    await expect(hours).toHaveCSS('color', 'rgb(201, 191, 164)')
    await expect(seconds).toHaveCSS('color', 'rgb(162, 153, 123)')
    await expect(zone).toHaveCSS('color', 'rgb(162, 153, 123)')
    await expect(clock).toHaveCSS('background-color', 'rgb(38, 32, 25)')

    // 关闭秒数：秒位消失、读数收紧（不残留预留宽度）
    const clockHeight = (await clock.boundingBox())!.height
    const digitsWidth = (await digits.boundingBox())!.width
    await openSettings(page)
    await page.getByRole('switch', { name: '显示秒数' }).uncheck()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(clock.locator('.issue-clock-seconds')).toHaveCount(0)
    await expect(time).toMatchAriaSnapshot(`- time: 01:04 PM`)
    expect(
      (await clock.locator('.issue-clock-digits').boundingBox())!.width
    ).toBeLessThan(digitsWidth)

    // 再关闭时区：小题注消失、时钟收短、底部不残留空位
    await openSettings(page)
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(clock.locator('.issue-clock-zone')).toHaveCount(0)
    const tightened = await panel.evaluate(() => {
      const r = (selector: string): { top: number; bottom: number; left: number; right: number; height: number; width: number } => {
        const box = document.querySelector(selector)!.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height, width: box.width }
      }
      return { clock: r('.issue-clock'), time: r('.issue-clock-time') }
    })
    expect(tightened.clock.height).toBeLessThan(clockHeight)
    expect(tightened.clock.bottom - tightened.time.bottom).toBeLessThanOrEqual(2)

    // 收起态仍只读时分（行为不变）
    await panel.getByRole('button', { name: '收起阅读小组件' }).click()
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')
  })

  test('24 小时制只显示时分时按设置呈现', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T05:04:00Z') })
    await page.clock.pauseAt(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'newsprint90s',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const time = panel.locator('.issue-clock').getByRole('time')
    await page.evaluate(() => document.fonts.ready)
    await expect(time).toMatchAriaSnapshot(`- time: 13:04`)
    await expect(panel.locator('.issue-clock-seconds')).toHaveCount(0)
    await expect(panel.locator('.issue-clock-period')).toHaveCount(0)
    await expect(panel.locator('.issue-clock-zone')).toHaveCount(0)
    const platformFonts = await getPlatformFontsForSelector(
      page,
      '.issue-widget-newsprint .issue-clock-hours'
    )
    expect(platformFonts.length).toBeGreaterThan(0)
    expect(platformFonts.every((font) => font.isCustomFont)).toBe(true)
    expect(platformFonts.map((font) => font.familyName).join(' ')).toMatch(/archivo/i)
    await panel.getByRole('button', { name: '收起阅读小组件' }).click()
    await expect(reader.getByRole('button', { name: '展开阅读小组件' }))
      .toHaveAccessibleDescription('13:04')
  })
})

test.describe('蒸汽梦核式本地时钟仪表', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('亮侧固定时刻先读时分，跨秒稳定，辅助信息按设置收整', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-08-28T05:04:00Z') })
    await page.clock.pauseAt(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const clock = panel.locator('.issue-clock')
    const readout = panel.getByRole('group', { name: '本地时钟', exact: true })

    await page.evaluate(() => document.fonts.ready)
    await expect(clock).toHaveAttribute('data-synthwave-clock', 'true')
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 01:04:05 PM Asia/Shanghai UTC+8`)
    await expect(readout).toHaveAccessibleName('本地时钟')
    await expect(clock.locator('.issue-clock-face')).toHaveAttribute('aria-hidden', 'true')
    await expect(clock.locator('.issue-clock-zone')).toHaveText('Asia/Shanghai · UTC+8')
    await expect(clock.locator('.issue-clock-hours')).toHaveText('01:04')
    await expect(clock.locator('.issue-clock-side')).toHaveText(':05 PM')
    await expect(clock.locator('.issue-clock-time')).toHaveCount(1)
    await expect(clock.locator('.issue-clock-hours')).toHaveCSS('color', 'rgb(77, 11, 57)')
    await expect(clock.locator('.issue-clock-zone')).toHaveCSS('color', 'rgb(119, 53, 89)')

    const actualFonts = await getPlatformFontsForSelector(page, '.issue-widget-synthwave .issue-clock-hours')
    writeFileSync(testInfo.outputPath('platform-fonts.json'), JSON.stringify(actualFonts, null, 2), 'utf8')
    expect(actualFonts).toContainEqual(expect.objectContaining({
      familyName: 'Bahnschrift',
      postScriptName: 'Bahnschrift-Bold-SemiCondensed',
      isCustomFont: false
    }))

    const layout = await clock.evaluate((element) => {
      const box = (selector: string) => {
        const rect = element.querySelector(selector)!.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
      }
      return {
        face: box('.issue-clock-face'),
        time: box('.issue-clock-time'),
        clock: element.getBoundingClientRect().width,
        hours: box('.issue-clock-hours'),
        side: box('.issue-clock-side'),
        seconds: box('.issue-clock-seconds'),
        period: box('.issue-clock-period'),
        zone: box('.issue-clock-zone')
      }
    })
    expect(layout.clock).toBe(layout.face.width)
    expect(layout.hours.width / layout.clock).toBeGreaterThan(0.45)
    expect(layout.side.left).toBeGreaterThanOrEqual(layout.hours.right - 0.5)
    expect(layout.seconds.left).toBeGreaterThanOrEqual(layout.side.left - 0.5)
    expect(layout.period.left).toBeGreaterThanOrEqual(layout.seconds.right - 0.5)
    expect(layout.period.right).toBeLessThanOrEqual(layout.face.right)
    expect(layout.seconds.top).toBeLessThan(layout.hours.bottom)
    expect(layout.seconds.bottom).toBeGreaterThan(layout.hours.top)
    expect(layout.period.top).toBeLessThan(layout.hours.bottom)
    expect(layout.period.bottom).toBeGreaterThan(layout.hours.top)
    expect(layout.zone.left).toBeCloseTo(layout.hours.left, 0)
    expect(layout.zone.top).toBeGreaterThanOrEqual(layout.hours.bottom + 2)
    expect(layout.zone.bottom).toBeLessThanOrEqual(layout.face.bottom)

    await page.screenshot({ path: testInfo.outputPath('synthwave-light-page.png') })
    await panel.screenshot({ path: testInfo.outputPath('synthwave-light-panel.png') })
    await clock.screenshot({ path: testInfo.outputPath('synthwave-light-clock.png') })

    await page.clock.runFor(1_000)
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 01:04:06 PM Asia/Shanghai UTC+8`)
    const second = await clock.evaluate((element) => {
      const rect = element.querySelector('.issue-clock-hours')!.getBoundingClientRect()
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    })
    expect(second).toEqual({ left: layout.hours.left, top: layout.hours.top, width: layout.hours.width, height: layout.hours.height })
    await page.clock.runFor(9_000)
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 01:04:15 PM Asia/Shanghai UTC+8`)
    expect(await clock.evaluate((element) => {
      const rect = element.querySelector('.issue-clock-hours')!.getBoundingClientRect()
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    })).toEqual(second)

    await openSettings(page)
    await page.getByRole('radio', { name: '24 小时制' }).check()
    await page.getByRole('switch', { name: '显示秒数' }).uncheck()
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 13:04`)
    await expect(clock.locator('.issue-clock-hours')).toHaveText('13:04')
    await expect(clock.locator('.issue-clock-side')).toHaveCount(0)
    await expect(clock.locator('.issue-clock-zone')).toHaveCount(0)
    await expect(readout).not.toHaveAttribute('aria-describedby')
    await expect(clock).toHaveAccessibleName('本地时钟')
    const compact = await clock.evaluate((element) => {
      const face = element.querySelector('.issue-clock-face')!.getBoundingClientRect()
      const time = element.querySelector('.issue-clock-time')!.getBoundingClientRect()
      return {
        gap: face.bottom - time.bottom,
        trailingCell: element.querySelector('.issue-clock-side') !== null || element.querySelector('.issue-clock-zone') !== null
      }
    })
    expect(compact.gap).toBeLessThan(layout.face.bottom - layout.hours.bottom)
    expect(compact.trailingCell).toBe(false)

    await openSettings(page)
    await page.getByRole('switch', { name: '显示秒数' }).check()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 13:04:15`)
    await expect(clock.locator('.issue-clock-side')).toHaveText(':15')
    await expect(clock.locator('.issue-clock-period')).toHaveCount(0)

    await panel.screenshot({ path: testInfo.outputPath('synthwave-light-settings-panel.png') })
    await clock.screenshot({ path: testInfo.outputPath('synthwave-light-settings-clock.png') })
  })

  test('暗侧直接以蒸汽梦核式加载，淡紫白读数与仪表各栏完整', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'synthwave',
        juyaDarkStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const clock = panel.locator('.issue-clock')
    const readout = panel.getByRole('group', { name: '本地时钟', exact: true })
    await expect(reader.locator('[data-juya-variant="synthwave-dark"]')).toBeVisible()
    await expect(readout).toMatchAriaSnapshot(`- group "本地时钟": 01:04:05 PM Asia/Shanghai UTC+8`)
    await expect(clock.locator('.issue-clock-face')).toHaveAttribute('aria-hidden', 'true')
    await expect(clock.locator('.issue-clock-hours')).toHaveCSS('color', 'rgb(248, 233, 255)')
    await expect(clock.locator('.issue-clock-side')).toHaveText(':05 PM')
    await expect(clock.locator('.issue-clock-zone')).toHaveText('Asia/Shanghai · UTC+8')
    await page.evaluate(() => document.fonts.ready)
    const fonts = await getPlatformFontsForSelector(page, '.issue-widget-synthwave .issue-clock-hours')
    writeFileSync(testInfo.outputPath('platform-fonts-dark.json'), JSON.stringify(fonts, null, 2), 'utf8')
    expect(fonts).toContainEqual(expect.objectContaining({
      familyName: 'Bahnschrift',
      postScriptName: 'Bahnschrift-Bold-SemiCondensed',
      isCustomFont: false
    }))
    const layout = await clock.evaluate((element) => {
      const rect = (selector: string) => {
        const box = element.querySelector(selector)!.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
      }
      return {
        face: rect('.issue-clock-face'),
        hours: rect('.issue-clock-hours'),
        side: rect('.issue-clock-side'),
        zone: rect('.issue-clock-zone')
      }
    })
    expect(layout.side.left).toBeGreaterThanOrEqual(layout.hours.right - 0.5)
    expect(layout.side.right).toBeLessThanOrEqual(layout.face.right)
    expect(layout.zone.left).toBeCloseTo(layout.hours.left, 0)
    expect(layout.zone.top).toBeGreaterThanOrEqual(layout.hours.bottom + 2)
    expect(layout.zone.bottom).toBeLessThanOrEqual(layout.face.bottom)
    await page.screenshot({ path: testInfo.outputPath('synthwave-dark-page.png') })
    await panel.screenshot({ path: testInfo.outputPath('synthwave-dark-panel.png') })
    await clock.screenshot({ path: testInfo.outputPath('synthwave-dark-clock.png') })
  })
})

test('其余风格与通用阅读的小组件不因报刊式钩子改变，切回报刊式后恢复', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'system',
      juyaLightStyleId: 'newsprint90s',
      juyaDarkStyleId: 'newsprint90s'
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const widgetRoot = reader.locator('.issue-widget')
  const menu = page.locator('.menu-pop')
  const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  const styleTrigger = page.getByText('亮色风格', { exact: true }).locator('xpath=..').getByRole('button').first()
  const selectStyle = async (name: string): Promise<void> => {
    await openSettings(page)
    await styleTrigger.click()
    await menu.getByText(name, { exact: true }).click()
    await expect(menu).toBeHidden()
    await readerTab.click()
  }
  // 报刊式时钟的数字字体不得泄漏到其他风格（作用域静态守卫之外的行为回归）
  const clockFont = (): Promise<string> =>
    reader.locator('.issue-clock-hours').evaluate((el) => getComputedStyle(el).fontFamily)

  await expect(reader.locator('.issue-widget-newsprint')).toBeVisible()

  // 纸感精读式：没有报刊式的类，变体标识仍是它自己的，折角小笺照旧
  await selectStyle('纸感精读式')
  await expect(reader.locator('[data-juya-variant="folio-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-newsprint')).toHaveCount(0)
  await expect(widgetRoot).toHaveAttribute('data-issue-widget-variant', 'folio-light')
  await expect(reader.getByRole('group', { name: '阅读小组件', exact: true }))
    .toHaveCSS('border-bottom-right-radius', '12px')
  expect(await clockFont()).not.toContain('Archivo Variable')

  // 千禧网页式：液晶读数由 CSS 段块绘制，没有文本数字可被字体泄漏影响
  await selectStyle('千禧网页式')
  await expect(reader.locator('[data-juya-variant="y2k-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-newsprint')).toHaveCount(0)
  await expect(widgetRoot).toHaveAttribute('data-issue-widget-variant', 'y2k-light')

  // 波普艺术式：标贴硬影照旧
  await selectStyle('波普艺术式')
  await expect(reader.locator('[data-juya-variant="pop-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-newsprint')).toHaveCount(0)
  await expect(widgetRoot).toHaveAttribute('data-issue-widget-variant', 'pop-light')
  expect(
    await reader.getByRole('group', { name: '阅读小组件', exact: true })
      .evaluate((el) => getComputedStyle(el).boxShadow)
  ).toContain('6px 6px 0px 0px')
  expect(await clockFont()).not.toContain('Archivo Variable')

  // 通用阅读：钩子默认关闭，没有类也没有变体标识，面板没有报刊式表面
  await selectStyle('关闭（使用通用样式）')
  await expect(reader.locator('.reader-body')).toBeVisible()
  await expect(reader.locator('.issue-widget-newsprint')).toHaveCount(0)
  expect(await widgetRoot.getAttribute('data-issue-widget-variant')).toBeNull()
  await expect(reader.getByRole('group', { name: '阅读小组件', exact: true }))
    .toHaveCSS('background-image', 'none')
  expect(await clockFont()).not.toContain('Archivo Variable')
  // 通用阅读的日历仍是应用主题强调色的圆角反相格：报刊式日期状态不得泄漏到作用域外。
  const genericCurrent = reader
    .getByRole('group', { name: /期号日历/ })
    .getByRole('button', { name: '2026年8月28日', exact: true })
  await expect(genericCurrent).toHaveAttribute('aria-pressed', 'true')
  await expect(genericCurrent).toHaveCSS('background-color', 'rgb(0, 103, 192)')
  await expect(genericCurrent).not.toHaveCSS('border-top-left-radius', '0px')

  // 切回报刊式：直角栏框与纸面恢复
  await selectStyle('90 年代报刊式')
  await expect(reader.locator('[data-juya-variant="newsprint90s-light"]')).toBeVisible()
  await expect(reader.locator('.issue-widget-newsprint')).toBeVisible()
  await expect(widgetRoot).toHaveAttribute('data-issue-widget-variant', 'newsprint90s-light')
  await expect(reader.getByRole('group', { name: '阅读小组件', exact: true }))
    .toHaveCSS('background-color', 'rgb(240, 231, 207)')
})

test.describe('蒸汽梦核式期号日历', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  /** 日期格的可辨识几何：刻痕与角点都是伪元素，按「是否成形 + 尺寸」判定，
   *  不看类名也不看色值 —— 颜色归打样（SPEC「测试决定」），形状与可操作状态才是行为。 */
  const readDayMarkers = (day: Locator): Promise<{
    tag: string
    notch: { width: number; height: number; bottom: number } | null
    corner: { width: number; height: number; top: number; right: number } | null
    cornerColor: string
    borderColor: string
    background: string
    color: string
    opacity: string
  }> =>
    day.evaluate((el) => {
      const style = getComputedStyle(el)
      const notch = getComputedStyle(el, '::after')
      const corner = getComputedStyle(el, '::before')
      const px = (value: string): number => Number.parseFloat(value) || 0
      // 折角定位读 top/right（作者写的是 -1px，盖住 1px 边框顶到外缘）
      const cornerTop = px(corner.top)
      const cornerRight = px(corner.right)
      return {
        tag: el.tagName.toLowerCase(),
        notch:
          notch.content !== 'none' && px(notch.height) >= 1 && px(notch.width) >= 4
            ? { width: px(notch.width), height: px(notch.height), bottom: px(notch.bottom) }
            : null,
        corner:
          corner.content !== 'none' && px(corner.width) >= 3 && px(corner.height) >= 3
            ? { width: px(corner.width), height: px(corner.height), top: cornerTop, right: cornerRight }
            : null,
        cornerColor: corner.backgroundColor,
        borderColor: style.borderTopColor,
        background: style.backgroundColor,
        color: style.color,
        opacity: style.opacity
      }
    })

  /** 七列轨道 + 每个日期格的实测宽高（五周/六周对比用同一份读数） */
  const readGrid = (grid: Locator): Promise<{ tracks: string[]; cellWidths: number[]; cellHeights: number[] }> =>
    grid.evaluate((el) => {
      const cells = [...el.querySelectorAll('.issue-calendar-day')] as HTMLElement[]
      return {
        tracks: getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean),
        cellWidths: cells.map((cell) => cell.getBoundingClientRect().width),
        cellHeights: cells.map((cell) => cell.getBoundingClientRect().height)
      }
    })

  /** CSS 颜色字面量 → 0xRRGGBB（只用于「两种底色必须不同」这类语义比较，不锁定具体值） */
  const cssColorToRgb = (value: string): number => {
    const m = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
    if (!m) throw new Error(`不是 rgb()/rgba() 值：${value}`)
    return (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3])
  }

  /** 最小 PNG 解码（8-bit、非隔行、RGB/RGBA）。
   *  为什么需要它：今天角点压在玻璃面板的渐变背景上，衬底颜色无法从计算样式推出，
   *  只有真实像素能给出合成后的对比度 —— 这是验收阈值，不是样式锁定。 */
  const decodePng = (buffer: Buffer): { width: number; height: number; pixels: Uint8Array; channels: number } => {
    if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
    let offset = 8
    let width = 0
    let height = 0
    let channels = 4
    const idat: Buffer[] = []
    while (offset < buffer.length) {
      const length = buffer.readUInt32BE(offset)
      const type = buffer.toString('ascii', offset + 4, offset + 8)
      const data = buffer.subarray(offset + 8, offset + 8 + length)
      if (type === 'IHDR') {
        width = data.readUInt32BE(0)
        height = data.readUInt32BE(4)
        const colorType = data[9]
        channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0
        if (data[8] !== 8 || data[12] !== 0 || !channels) {
          throw new Error(`不支持的 PNG：depth=${data[8]} color=${colorType} interlace=${data[12]}`)
        }
      } else if (type === 'IDAT') {
        idat.push(data)
      } else if (type === 'IEND') {
        break
      }
      offset += 12 + length
    }
    const raw = inflateSync(Buffer.concat(idat))
    const stride = width * channels
    const out = new Uint8Array(width * height * channels)
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)]!
      const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
      const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride)
      const cur = out.subarray(y * stride, (y + 1) * stride)
      for (let x = 0; x < stride; x++) {
        const a = x >= channels ? cur[x - channels]! : 0
        const b = prev[x]!
        const c = x >= channels ? prev[x - channels]! : 0
        const v = line[x]!
        let value: number
        switch (filter) {
          case 0: value = v; break
          case 1: value = v + a; break
          case 2: value = v + b; break
          case 3: value = v + ((a + b) >> 1); break
          case 4: {
            const p = a + b - c
            const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c)
            value = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
            break
          }
          default: throw new Error(`未知 PNG filter ${filter}`)
        }
        cur[x] = value & 0xff
      }
    }
    return { width, height, pixels: out, channels }
  }

  /** WCAG 对比度 */
  const contrastRatio = (a: number, b: number): number => {
    const lum = (rgb: number): number => {
      const ch = [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff].map((c) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!
    }
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x)
    return (l1! + 0.05) / (l2! + 0.05)
  }

  /** 从元素截图里取「今天角点中心像素」与其「格底像素」，返回实测对比度。
   *  折角固定在右上角（顶到外缘、11×11），刻痕在底部中间，两者不重叠，
   *  在左下侧取样，避开圆角、内描边、居中的日期数字和刻痕。 */
  const sampleCornerContrast = async (
    page: Page,
    day: Locator
  ): Promise<{ corner: string; base: string; ratio: number }> => {
    const box = (await day.boundingBox())!
    const png = decodePng(await page.screenshot({ clip: box }))
    const at = (x: number, y: number): number => {
      const i = (Math.round(y) * png.width + Math.round(x)) * png.channels
      return (png.pixels[i]! << 16) | (png.pixels[i + 1]! << 8) | png.pixels[i + 2]!
    }
    const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`
    const corner = at(png.width - 4, 4)
    const base = at(6, png.height - 7)
    return { corner: hex(corner), base: hex(base), ratio: contrastRatio(corner, base) }
  }

  test('七列等宽不随周数重排，四类日期标记按形状与可操作状态各自可辨', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // 今天 8/27（有期号）、当前期号 8/28（非今天）、8/29（无期号）三种角色在同一月内分开。
    await page.clock.setFixedTime(new Date(2026, 7, 27, 13, 4, 5))
    const currentArticle = juyaArticle()
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    // 9/2 提供下一个月，使 8 月（六周）与 9 月（五周）都能翻到并在同一面板宽度下比较列宽。
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [currentArticle, earlier, september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    await expect(calendar).toBeVisible()
    await expect(calendar).toHaveClass(/issue-calendar-synthwave/)
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(grid.locator('.issue-calendar-weekday')).toHaveText(['一', '二', '三', '四', '五', '六', '日'])

    const august = await readGrid(grid)
    expect(august.tracks, '8 月（六周）必须是七条轨道').toHaveLength(7)
    // 七列等宽：浏览器把余数摊到个别列上（实测 26.8125 / 26.8281，差 0.0156px），
    // 所以按极差断言，不按字符串相等 —— 真正的重排会差一个数量级以上。
    const spread = (widths: number[]): number => Math.max(...widths) - Math.min(...widths)
    expect(spread(august.cellWidths), '七列日期格等宽（极差 < 0.1px）').toBeLessThan(0.1)
    for (const [index, height] of august.cellHeights.entries()) {
      expect(august.cellWidths[index]! / height).toBeCloseTo(1.07, 2)
    }

    // B 玻璃栏与网格同宽，两枚键在栏内对称内嵌。
    const gridBox = (await grid.boundingBox())!
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    const band = calendar.locator('.issue-calendar-header')
    const bandBox = (await band.boundingBox())!
    expect(bandBox.x).toBeCloseTo(gridBox.x, 1)
    expect(bandBox.width).toBeCloseTo(gridBox.width, 1)
    expect(bandBox.y + bandBox.height).toBeLessThan(gridBox.y)
    expect(prevBox.x - bandBox.x).toBeCloseTo(3, 1)
    expect(bandBox.x + bandBox.width - nextBox.x - nextBox.width).toBeCloseTo(3, 1)
    await expect(band).toHaveCSS('backdrop-filter', 'blur(8px) saturate(1.16)')
    for (const key of [prev, next]) {
      const reflection = await key.evaluate(el => {
        const style = getComputedStyle(el, '::before')
        return { content: style.content, image: style.backgroundImage, opacity: style.opacity }
      })
      expect(reflection.content).toBe('""')
      expect(reflection.image).toContain('linear-gradient')
      expect(reflection.opacity).toBe((await key.isDisabled()) ? '0' : '1')
    }
    // 禁用键只退暗、不消失：本用例起点即首月（prev 禁用）
    await expect(prev).toBeDisabled()
    expect(await prev.evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThan(0)

    const current = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    const today = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
    const blank = calendar.locator('.issue-calendar-day').filter({ hasText: /^29$/ })

    // ① 当前期号：aria-pressed、键面与外框可点，有底部刻痕，无今天角点
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).not.toHaveAttribute('aria-current', 'date')
    const currentMarkers = await readDayMarkers(current)
    expect(currentMarkers.tag).toBe('button')
    expect(currentMarkers.notch, '当前期号应有底部短刻痕').not.toBeNull()
    expect(currentMarkers.notch!.height).toBeCloseTo(1, 1)
    expect(currentMarkers.notch!.width).toBeGreaterThanOrEqual(4)
    expect(currentMarkers.notch!.bottom).toBeCloseTo(2, 1)
    expect(currentMarkers.corner, '当前期号自身不是今天，不应有角点').toBeNull()

    // ② 今天（可打开）：aria-current、刻痕 + 右上折角
    await expect(today).toHaveAttribute('aria-pressed', 'false')
    await expect(today).toHaveAttribute('aria-current', 'date')
    const todayMarkers = await readDayMarkers(today)
    expect(todayMarkers.tag).toBe('button')
    expect(todayMarkers.notch, '可打开的今天同样有刻痕').not.toBeNull()
    expect(todayMarkers.corner, '今天应有顶到外缘的右上折角').toEqual({
      width: 11,
      height: 11,
      top: -1,
      right: -1
    })
    expect(todayMarkers.borderColor, '未选中的今天整格描边取今天色').toBe(todayMarkers.cornerColor)

    // 真实指针按住时同时匹配 hover 和 active，检查凸起阴影确实被按压态替换。
    await expect(today).toHaveCSS('backdrop-filter', 'blur(7px) saturate(1.08)')
    await today.hover()
    await expect(today).toHaveCSS('border-color', todayMarkers.cornerColor)
    const hoverShadow = await today.evaluate(el => getComputedStyle(el).boxShadow)
    await page.mouse.down()
    try {
      await expectTranslation(today, 0, 1)
      const downShadow = await today.evaluate(el => getComputedStyle(el).boxShadow)
      expect(downShadow).not.toBe(hoverShadow)
      expect(downShadow).toMatch(/0px 2px 4px 0px inset/)
      expect(await today.evaluate(el => getComputedStyle(el).borderColor)).toBe(todayMarkers.cornerColor)
    } finally {
      await page.mouse.move(0, 0)
      await page.mouse.up()
    }
    await expectTranslation(today, 0, 0)
    await expect(current).toHaveAttribute('aria-pressed', 'true')

    // ③ 无期号：普通 span、不可操作、无刻痕无角点、字色比可打开的格更淡（语义，不钉色值）
    await expect(blank).toHaveCount(1)
    const blankMarkers = await readDayMarkers(blank)
    expect(blankMarkers.tag).toBe('span')
    expect(blankMarkers.notch).toBeNull()
    expect(blankMarkers.corner).toBeNull()
    expect(Number.parseFloat(blankMarkers.opacity), '无期号格不再用容器 opacity 压暗（M2）').toBe(1)
    expect(blankMarkers.color, '无期号实字应比可打开的格淡').not.toBe(currentMarkers.color)
    await expect(calendar.getByRole('button', { name: '2026年8月29日' })).toHaveCount(0)

    // ④ 当前期号键面必须区别于无期号格底色（不钉具体 RGB）
    expect(cssColorToRgb(currentMarkers.background)).not.toBe(0x000000)
    expect(currentMarkers.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(blankMarkers.background).toBe('rgba(0, 0, 0, 0)')

    // ⑤ 今天与当前期号落在同一格：键面、刻痕、折角三者叠加，折角仍有实体
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(current).toHaveAttribute('aria-current', 'date')
    const combined = await readDayMarkers(current)
    expect(combined.background).toBe(currentMarkers.background)
    expect(combined.notch, '叠加后刻痕仍在').not.toBeNull()
    expect(combined.corner, '叠加后折角仍在').toEqual({ width: 11, height: 11, top: -1, right: -1 })
    await expect(current).toHaveCSS('box-shadow', 'none')

    // ⑥ 今天无期号：span 也带 aria-current 与角点（票面第 2 条点名的样本）
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const blankToday = calendar.locator('.issue-calendar-day[aria-current="date"]')
    await expect(blankToday).toHaveCount(1)
    await expect(blankToday).toHaveAttribute('aria-label', '2026年8月29日，无期号')
    const blankTodayMarkers = await readDayMarkers(blankToday)
    expect(blankTodayMarkers.tag, '无期号的今天仍是不可操作的 span').toBe('span')
    expect(blankTodayMarkers.corner, '无期号的今天也要有折角').toEqual({
      width: 11,
      height: 11,
      top: -1,
      right: -1
    })
    expect(blankTodayMarkers.notch, '无期号没有刻痕').toBeNull()

    // ⑦ 当前期号移出缓存：仍保持当前态（照既有驱逐手法替换 feedList 后刷新）
    await page.clock.setFixedTime(new Date(2026, 7, 27, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.evaluate((guids) => {
      const readCache = window.opia.feedList
      window.opia.feedList = async (sourceId) => (await readCache(sourceId)).filter((a) => !guids.includes(a.guid))
    }, [earlier.guid])
    await page.getByRole('banner').getByTitle('刷新').click()
    await expect(calendar.getByTitle('2026年8月27日 · 无期号')).toBeVisible()
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    expect(await readDayMarkers(current)).toEqual(currentMarkers)

    await panel.screenshot({ path: '.scratch/evidence/04/calendar-seven-columns-light.png' })
  })

  test('周日为首列时表头与首日列位正确，换期与返回恢复阅读位置', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      // 9/2 在首位，openFirstArticle 打开的是当前期号所在月的代表期号
      articles: [september, juyaArticle(), earlier],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          // 初始月份取设备月份（8 月），每周以周日为首列 —— 覆盖两条日历设置
          calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'sunday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const scroller = reader.locator('.view-scroll')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    // ① 周日为首列：表头首列「日」，八周 1 日是周六 → 落在第 7 列
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(grid.locator('.issue-calendar-weekday')).toHaveText(['日', '一', '二', '三', '四', '五', '六'])
    const firstDay = grid.locator('.issue-calendar-day').first()
    expect(
      await firstDay.evaluate((el) => getComputedStyle(el).gridColumnStart),
      '8 月 1 日在周日起始下应落在第 7 列'
    ).toBe('7')
    const sundayFirst = await readGrid(grid)
    expect(sundayFirst.tracks).toHaveLength(7)

    // ② 换期与返回：9/2 → 8/28 → 9/2，阅读位置 220 → 0 → 220
    const augustIssue = calendar.getByRole('button', { name: '2026年8月28日' })
    const septemberIssue = calendar.getByRole('button', { name: '2026年9月2日' })
    // 初始月份是设备月（8 月）：当前期号 9/2 在下一页，先翻过去。
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
    await scroller.evaluate((el) => { el.scrollTop = 220 })
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await augustIssue.click()
    await expect(augustIssue).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
    await next.click()
    await septemberIssue.click()
    await expect(septemberIssue).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(220)

    // ③ 翻月本身不动正文位置（浏览月份不改当前期号；翻到别的月后九月格子不在 DOM 里，
    //    所以这里只断言位置不动，不回头断言 9/2 的 aria-pressed）
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(220)
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(220)

    await panel.screenshot({ path: '.scratch/evidence/04/calendar-sunday-first-light.png' })
  })

  test('两种叠加态的今天标记在亮暗两侧都达 3:1，空月旁注落在网格之外', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // 今天 8/29 是无期号；8/28 是当前期号。10/1 提供末月，9 月因此是空月。
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const october = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-10-01/',
      link: 'https://daily.juya.uk/issues/2026-10-01/',
      title: '2026-10-01',
      pubDate: '2026-10-01T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), october],
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'synthwave',
        juyaDarkStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })

    // ① 今天无期号（亮侧）：角点必须 ≥3:1
    const blankToday = calendar.locator('.issue-calendar-day[aria-current="date"]')
    await expect(blankToday).toHaveCount(1)
    const lightBlank = await sampleCornerContrast(page, blankToday)
    expect(
      lightBlank.ratio,
      `今天无期号（亮侧）角点 ${lightBlank.corner} 对格底 ${lightBlank.base} = ${lightBlank.ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(3)

    // ② 今天∩当前期号（亮侧）：8/28 既是当前期号又是今天
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const current = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).toHaveAttribute('aria-current', 'date')
    const lightBoth = await sampleCornerContrast(page, current)
    expect(
      lightBoth.ratio,
      `今天∩当前期号（亮侧）角点 ${lightBoth.corner} 对键面 ${lightBoth.base} = ${lightBoth.ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(3)

    // ③ 暗侧同样两组门槛
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="synthwave-dark"]')).toBeVisible()
    const darkSelection = await current.evaluate((el) => {
      const face = getComputedStyle(el)
      return { image: face.backgroundImage, shadow: face.boxShadow, ink: face.color }
    })
    expect(darkSelection.image).toContain('linear-gradient')
    expect(darkSelection.shadow).not.toMatch(/0px 0px 0px [1-9]\d*px inset/)
    expect(darkSelection.ink).toBe('rgb(26, 6, 32)')
    const darkBoth = await sampleCornerContrast(page, current)
    expect(
      darkBoth.ratio,
      `今天∩当前期号（暗侧）角点 ${darkBoth.corner} 对键面 ${darkBoth.base} = ${darkBoth.ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(3)
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const darkBlank = await sampleCornerContrast(page, blankToday)
    expect(
      darkBlank.ratio,
      `今天无期号（暗侧）角点 ${darkBlank.corner} 对格底 ${darkBlank.base} = ${darkBlank.ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(3)

    // ④ 空月旁注落在网格之外，边界禁用键只退暗不消失
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(prev).toBeDisabled()
    const disabledPrev = await prev.evaluate((el) => ({
      width: (el as HTMLElement).offsetWidth,
      height: (el as HTMLElement).offsetHeight,
      opacity: getComputedStyle(el).opacity,
      visibility: getComputedStyle(el).visibility
    }))
    expect(disabledPrev.width, '禁用的翻月键仍占位').toBeGreaterThan(0)
    expect(disabledPrev.height).toBeGreaterThan(0)
    expect(disabledPrev.visibility).toBe('visible')
    expect(Number.parseFloat(disabledPrev.opacity)).toBeLessThan(1)
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    const note = calendar.locator('.issue-calendar-empty-synth')
    await expect(note).toHaveText('本月无期号')
    await expect(grid.locator('.issue-calendar-empty-synth')).toHaveCount(0)
    const noteBox = (await note.boundingBox())!
    const gridBox = (await grid.boundingBox())!
    expect(noteBox.y, '旁注必须落在网格之外（下方）').toBeGreaterThanOrEqual(gridBox.y + gridBox.height)

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    await expect(next).toBeDisabled()
    await expect(prev).toBeEnabled()
    expect(await next.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(disabledPrev.width)

    await panel.screenshot({ path: '.scratch/evidence/04/calendar-dark.png' })
    await panel.screenshot({ path: '.scratch/evidence/04/calendar-empty-month-light.png' })
  })
})

test.describe('蒸汽梦核式单开、收起与占用测量（票 06）', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  /** 四种形态的实测占用（口径按验证指南「截图、焦点与几何」）：
   *  - width/height 一律取布局值 `offsetWidth` / `offsetHeight`：收起态的
   *    `transform: scale(0.96)` 只缩放绘制盒，`getBoundingClientRect()` 的绘制宽
   *    会停在起点或被过渡中断，不能当布局宽；
   *  - anchorRight 是面板布局右缘（相对视口）：根节点没有 transform，
   *    用 `rootRect.right` 反推面板布局右缘，避免读到缩放后的绘制盒；
   *  - threshold 是 IssueWidget.measure() 的判定式：面板布局宽 + INSET 12 + GUTTER 16。
   *    这是票 07 算常驻阈值要用的数。 */
  const readOccupancy = (reader: Locator): Promise<{
    form: string
    content: string
    variant: string | null
    expanded: boolean
    width: number
    height: number
    decisionWidth: number
    rootWidth: number
    anchorRight: number
    panelLeft: number
    panelScrollOverflow: number
    gridTracks: number
    threshold: number
    inset: number
    gutter: number
  }> =>
    reader.evaluate((el) => {
      const root = el.querySelector('.issue-widget') as HTMLElement
      const panel = el.querySelector('.issue-widget-panel') as HTMLElement
      const grid = el.querySelector('.issue-calendar-grid') as HTMLElement | null
      const caps = el.querySelector('.issue-widget-capsule') as HTMLElement | null
      const rootStyle = getComputedStyle(root)
      const rootRect = root.getBoundingClientRect()
      const inset = Number.parseFloat(rootStyle.right) || 0
      const gutter = 16
      const expanded = root.getAttribute('data-expanded') === 'true'
      const clockOnly = root.getAttribute('data-clock-only') === 'true'
      const calendarOnly = root.getAttribute('data-calendar-only') === 'true'
      // 面板的 offsetParent 就是根节点（根为 absolute），故布局右缘可由根布局盒反推。
      const layoutRight = rootRect.left + panel.offsetLeft + panel.offsetWidth
      const collapsed = !expanded && caps !== null
      // 收起态：可见占用是胶囊本身；常驻判定用的仍是面板布局宽（收起只是把绘制盒
      // scale 掉，布局盒不动），两个数分开报，票 07 各取所需。
      const visibleWidth = collapsed ? caps!.offsetWidth : panel.offsetWidth
      const visibleHeight = collapsed ? caps!.offsetHeight : panel.offsetHeight
      return {
        form: collapsed ? 'capsule' : clockOnly ? 'clock-only' : calendarOnly ? 'calendar-only' : 'combined',
        content: clockOnly ? 'clock' : calendarOnly ? 'calendar' : 'both',
        variant: root.getAttribute('data-issue-widget-variant'),
        expanded,
        width: visibleWidth,
        height: visibleHeight,
        decisionWidth: panel.offsetWidth,
        rootWidth: root.offsetWidth,
        anchorRight: Math.round(layoutRight * 100) / 100,
        panelLeft: Math.round((rootRect.left + panel.offsetLeft) * 100) / 100,
        panelScrollOverflow: panel.scrollWidth - panel.clientWidth,
        gridTracks: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        threshold: panel.offsetWidth + inset + gutter,
        inset,
        gutter
      }
    })

  const evidenceDir = '.scratch/evidence/06'

  for (const themeMode of ['light', 'dark'] as const) {
    test(`蒸汽梦核式 ${themeMode} 侧四种形态占用实测，外壳收拢而右缘不动`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'synthwave',
          juyaDarkStyleId: 'synthwave',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
            calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const variant = `synthwave-${themeMode}`
      const root = reader.locator('.issue-widget-synthwave')
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const grid = calendar.locator('.issue-calendar-grid')
      const prev = calendar.getByRole('button', { name: '上个月' })
      const next = calendar.getByRole('button', { name: '下个月' })
      const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
      const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
      const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
      const expectOpticsAligned = async (): Promise<void> => {
        const geometry = await panel.evaluate(async (el) => {
          const readOffsets = (): Array<{
            name: string
            left: number
            right: number
            top: number
            bottom: number
          }> => {
            const panelBox = el.getBoundingClientRect()
            const layers = el.parentElement!.querySelectorAll<HTMLElement>(
              '.issue-widget-optics, .issue-widget-glow, .issue-widget-glow-near'
            )
            return Array.from(layers, (layer) => {
              const box = layer.getBoundingClientRect()
              return {
                name: layer.className,
                left: box.left - panelBox.left,
                right: box.right - panelBox.right,
                top: box.top - panelBox.top,
                bottom: box.bottom - panelBox.bottom
              }
            })
          }

          let offsets = readOffsets()
          let previousGeometry = ''
          let stableAlignedFrames = 0
          const deadline = performance.now() + 3000
          while (performance.now() < deadline) {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
            offsets = readOffsets()
            const aligned = offsets.length === 3 && offsets.every((offset) =>
              [offset.left, offset.right, offset.top, offset.bottom].every((value) => Math.abs(value) <= 0.5)
            )
            const geometryKey = JSON.stringify(offsets.map((offset) =>
              [offset.left, offset.right, offset.top, offset.bottom].map((value) => value.toFixed(2))
            ))
            stableAlignedFrames = aligned && geometryKey === previousGeometry ? stableAlignedFrames + 1 : aligned ? 1 : 0
            if (stableAlignedFrames >= 3) return { stable: true, offsets }
            previousGeometry = geometryKey
          }
          return { stable: false, offsets }
        })
        expect(geometry.stable, `光学层几何须连续三帧稳定并与面板对齐：${JSON.stringify(geometry.offsets)}`).toBe(true)
        const offsets = geometry.offsets
        expect(offsets, '折射与两层光晕都应随玻璃面板收拢').toHaveLength(3)
        for (const offset of offsets) {
          expect(offset.left, `${offset.name} 左缘应贴合面板`).toBeCloseTo(0, 0)
          expect(offset.right, `${offset.name} 右缘应贴合面板`).toBeCloseTo(0, 0)
          expect(offset.top, `${offset.name} 上缘应贴合面板`).toBeCloseTo(0, 0)
          expect(offset.bottom, `${offset.name} 下缘应贴合面板`).toBeCloseTo(0, 0)
        }
      }

      mkdirSync(evidenceDir, { recursive: true })
      const report: Array<Record<string, unknown>> = []

      // ---- 双开基准：224px 根宽，亮暗同属一片玻璃
      await expect(root).toHaveAttribute('data-issue-widget-variant', variant)
      await expect(root).not.toHaveAttribute('data-clock-only')
      await expect(root).not.toHaveAttribute('data-calendar-only')
      const combined = await readOccupancy(reader)
      expect(combined.form).toBe('combined')
      expect(combined.width).toBe(224)
      expect(combined.decisionWidth).toBe(224)
      expect(combined.gridTracks).toBe(7)
      await expectOpticsAligned()
      report.push(combined)
      await panel.screenshot({ path: `${evidenceDir}/${themeMode}-combined.png` })

      // ---- 单开时钟：外壳随读数收拢，右缘不动，主读数仍舒展排得开
      await openSettings(page)
      await calendarSwitch.uncheck()
      await settingsTab.click()
      await expect(root).toHaveAttribute('data-clock-only', 'true')
      await expect(root).not.toHaveAttribute('data-calendar-only')
      await expect(calendar).toHaveCount(0)
      await expectOpticsAligned()
      const clockOnly = await readOccupancy(reader)
      expect(clockOnly.form).toBe('clock-only')
      expect(clockOnly.width, '单开时钟应明显窄于双开').toBeLessThan(224)
      expect(clockOnly.width, '单开时钟仍容得下 2.25rem 主读数与钟面内衬').toBeGreaterThan(150)
      expect(clockOnly.anchorRight, '收拢后右缘不动').toBeCloseTo(combined.anchorRight, 0)
      expect(clockOnly.panelScrollOverflow, '单开时钟不得横向溢出').toBeLessThanOrEqual(0)
      // 主读数的实际排版宽仍是单行，没有被换行挤成两段
      const readoutLines = await panel.locator('.issue-clock-hours').evaluate((el) => {
        const style = getComputedStyle(el)
        return { height: el.getBoundingClientRect().height, fontSize: Number.parseFloat(style.fontSize) }
      })
      expect(readoutLines.height, '主读数应仍是单行（行高不超过 1.6 倍字号）').toBeLessThan(
        readoutLines.fontSize * 1.6
      )
      report.push(clockOnly)
      await panel.screenshot({ path: `${evidenceDir}/${themeMode}-clock-only.png` })

      // 单开时钟收起：短签只剩时分（没有月历符号），占用单独记一笔
      await collapse.press('Enter')
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(capsule.getByRole('time')).toHaveText(/13:04/)
      await expect(capsule.locator('svg')).toHaveCount(0)
      const capsuleClockOnly = await readOccupancy(reader)
      expect(capsuleClockOnly.form).toBe('capsule')
      expect(capsuleClockOnly.width, '单开时钟的短签窄于双开短签').toBeLessThan(62)
      report.push(capsuleClockOnly)
      await capsule.screenshot({ path: `${evidenceDir}/${themeMode}-capsule-clock-only.png` })
      await capsule.press('Enter')
      await expect(collapse).toBeFocused()

      // ---- 单开日历：容得下完整七列与翻月键，网格有下限
      await openSettings(page)
      await clockSwitch.uncheck()
      await calendarSwitch.check()
      await settingsTab.click()
      await expect(root).toHaveAttribute('data-calendar-only', 'true')
      await expectOpticsAligned()
      const calendarOnly = await readOccupancy(reader)
      expect(calendarOnly.form).toBe('calendar-only')
      expect(calendarOnly.width, '单开日历不得宽于双开').toBeLessThanOrEqual(224)
      expect(calendarOnly.gridTracks).toBe(7)
      const gridBox = (await grid.boundingBox())!
      expect(gridBox.width, '七列网格下限 168px').toBeGreaterThanOrEqual(168)
      const columnWidth = gridBox.width / 7
      expect(columnWidth, '每列可点面积不小于 24px').toBeGreaterThanOrEqual(24)
      const prevBox = (await prev.boundingBox())!
      const nextBox = (await next.boundingBox())!
      const navInset = 3
      expect(prevBox.x - gridBox.x).toBeCloseTo(navInset, 1)
      expect(gridBox.x + gridBox.width - nextBox.x - nextBox.width).toBeCloseTo(navInset, 1)
      expect(calendarOnly.panelScrollOverflow, '单开日历不得横向溢出').toBeLessThanOrEqual(0)
      expect(calendarOnly.anchorRight).toBeCloseTo(combined.anchorRight, 0)
      report.push(calendarOnly)
      await panel.screenshot({ path: `${evidenceDir}/${themeMode}-calendar-only.png` })

      // 单开日历收起：短签只剩月历符号，不读时分
      await collapse.press('Enter')
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(capsule.getByRole('time')).toHaveCount(0)
      await expect(capsule.locator('svg')).toHaveCount(1)
      const capsuleCalendarOnly = await readOccupancy(reader)
      expect(capsuleCalendarOnly.form).toBe('capsule')
      expect(capsuleCalendarOnly.width).toBeLessThan(62)
      report.push(capsuleCalendarOnly)
      await capsule.screenshot({ path: `${evidenceDir}/${themeMode}-capsule-calendar-only.png` })
      await capsule.press('Enter')
      await expect(collapse).toBeFocused()

      // ---- 收起胶囊：保留玻璃入口，双开＝时分 + 小月历符号
      await openSettings(page)
      await clockSwitch.check()
      await settingsTab.click()
      await expect(root).toHaveAttribute('data-issue-widget-variant', variant)
      await collapse.press('Enter')
      await expect(root).toHaveAttribute('data-expanded', 'false')
      await expect(capsule).toBeFocused()
      await expect(capsule).toHaveAttribute('aria-expanded', 'false')
      await expect(capsule).toHaveAccessibleName('展开阅读小组件')
      await expect(capsule.getByRole('time')).toHaveText(/13:04/)
      await expect(capsule.locator('svg')).toHaveCount(1)
      await expect(capsule.locator('svg')).toHaveAttribute('aria-hidden', 'true')
      // 玻璃入口：透明底 + 同族渐变 + 内描边，不是实心胶囊
      expect(await capsule.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)'
      )
      expect(await capsule.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain(
        'linear-gradient'
      )
      const capsuleShadow = await capsule.evaluate((el) => getComputedStyle(el).boxShadow)
      expect(capsuleShadow).toContain('inset')
      // 收起态面板退出 Tab 路径
      await page.keyboard.press('Tab')
      await expect(capsule).not.toBeFocused()
      expect(
        await page.evaluate(() => document.activeElement?.closest('.issue-widget-panel') === null)
      ).toBe(true)
      const capsuleOccupancy = await readOccupancy(reader)
      expect(capsuleOccupancy.form).toBe('capsule')
      expect(capsuleOccupancy.width, '收起态可见占用是胶囊本身，不是整块面板').toBeLessThan(224)
      expect(capsuleOccupancy.height).toBeLessThan(combined.height)
      expect(capsuleOccupancy.anchorRight, '胶囊右缘仍钉在同一处').toBeCloseTo(combined.anchorRight, 0)
      expect(
        capsuleOccupancy.decisionWidth,
        '常驻判定读的仍是面板布局宽（收起只缩绘制盒）'
      ).toBe(224)
      report.push(capsuleOccupancy)
      await capsule.screenshot({ path: `${evidenceDir}/${themeMode}-capsule.png` })

      writeFileSync(
        `${evidenceDir}/${themeMode}-occupancy.json`,
        JSON.stringify(report, null, 2),
        'utf-8'
      )
    })
  }

  test('收起入口按已开启内容收窄，可访问名称清楚，重新展开保留已翻月份', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-synthwave')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    const panelId = await panel.getAttribute('id')

    // 双开收起：时分 + 小月历符号，aria 关系不变
    await collapse.press('Enter')
    await expect(capsule).toBeFocused()
    expect(await capsule.getAttribute('aria-controls')).toBe(panelId)
    await expect(capsule).toHaveAccessibleName('展开阅读小组件')
    await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')
    await expect(capsule.getByRole('time')).toHaveText(/13:04/)
    await expect(capsule.locator('svg')).toHaveCount(1)

    // 单开时钟收起：只留时分，没有月历符号，标题说明只看时钟
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await openSettings(page)
    await calendarSwitch.uncheck()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-clock-only', 'true')
    await collapse.press('Enter')
    await expect(capsule).toBeVisible()
    await expect(capsule.getByRole('time')).toHaveText(/13:04/)
    await expect(capsule.locator('svg')).toHaveCount(0)
    await expect(capsule).toHaveAttribute('title', '展开本地时钟')

    // 单开日历收起：只留符号，不读出时分，标题说明只看日历
    await capsule.press('Enter')
    await openSettings(page)
    await clockSwitch.uncheck()
    await calendarSwitch.check()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    await collapse.press('Enter')
    await expect(capsule).toBeVisible()
    await expect(capsule.getByRole('time')).toHaveCount(0)
    await expect(capsule.locator('svg')).toHaveCount(1)
    expect(await capsule.getAttribute('aria-describedby')).toBeNull()
    await expect(capsule).toHaveAttribute('title', '展开期号日历')
    await expect(capsule).toHaveAccessibleName('展开阅读小组件')

    // 重新展开保留已翻月份：翻到 9 月 → 收起 → 再展开仍是 9 月，焦点回到收起键
    await capsule.press('Enter')
    await openSettings(page)
    await clockSwitch.check()
    await settingsTab.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    await capsule.press('Enter')
    await expect(collapse).toBeFocused()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
  })

  test('总开关与分项开关作用于对应内容，重新启用保留已有偏好', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...DEFAULT_SETTINGS.readingWidgets,
          clock: { ...DEFAULT_SETTINGS.readingWidgets.clock, hourCycle: '12h', showSeconds: true, showZone: false }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const master = page.getByRole('switch', { name: '启用阅读小组件' })
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const clock = panel.getByRole('group', { name: '本地时钟' })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })

    // 总开关关闭：浮窗整体退出，收起入口一并消失
    await openSettings(page)
    await master.uncheck()
    await settingsTab.click()
    await expect(panel).toHaveCount(0)
    await expect(capsule).toHaveCount(0)

    // 重新启用：时钟偏好（12 小时制 + 秒数）仍在
    await openSettings(page)
    await master.check()
    await settingsTab.click()
    await expect(panel).toBeVisible()
    await expect(clock).toBeVisible()
    await expect(calendar).toBeVisible()
    await expect(panel.getByText('PM', { exact: true })).toBeVisible()

    // 分项开关：关掉时钟只剩日历，时钟的分项偏好仍在设置里
    await openSettings(page)
    await clockSwitch.uncheck()
    await settingsTab.click()
    await expect(clock).toHaveCount(0)
    await expect(calendar).toBeVisible()
    await expect(reader.locator('.issue-widget-synthwave')).toHaveAttribute('data-calendar-only', 'true')
    // 重新启用时钟：12 小时制与秒数一起回来（分项偏好没被关掉开关重置）
    await openSettings(page)
    await clockSwitch.check()
    await settingsTab.click()
    await expect(clock).toBeVisible()
    await expect(panel.getByText('PM', { exact: true })).toBeVisible()
    await expect(panel.locator('.issue-clock-seconds')).toBeVisible()
    await openSettings(page)
    await expect(page.getByRole('switch', { name: '显示秒数' })).toBeChecked()

    // 两个分项都关：浮窗整体退出（与共享契约一致），重新启用后形态回双开
    await openSettings(page)
    await clockSwitch.uncheck()
    await calendarSwitch.uncheck()
    await settingsTab.click()
    await expect(panel).toHaveCount(0)
    await expect(reader.locator('.issue-widget-synthwave')).toHaveCount(0)
    await openSettings(page)
    await clockSwitch.check()
    await calendarSwitch.check()
    await settingsTab.click()
    await expect(reader.locator('.issue-widget-synthwave')).toHaveAttribute(
      'data-issue-widget-variant',
      'synthwave-light'
    )
    await expect(calendar).toBeVisible()
  })
})

test.describe('蒸汽梦核式浅凹键与局部反馈', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  /** 键面读数：只取「可见行为」用得到的几项（键面、内阴影、字色、焦点外框、键位尺寸）。
   *  颜色只做关系/阈值比较（相等/不等、非透明、对比度），不钉具体 RGB —— SPEC「测试决定」把
   *  配色留给打样，本票复审 M3 也把票 04 的色值等值断言换成了语义断言。 */
  const readKey = (key: Locator): Promise<{
    background: string
    boxShadow: string
    color: string
    borderColor: string
    outlineStyle: string
    outlineWidth: number
    outlineOffset: number
    width: number
    height: number
    opacity: number
    visibility: string
    transitionDuration: string
  }> =>
    key.evaluate((el) => {
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      const px = (value: string): number => Number.parseFloat(value) || 0
      return {
        background: style.backgroundColor,
        boxShadow: style.boxShadow,
        color: style.color,
        borderColor: style.borderColor,
        outlineStyle: style.outlineStyle,
        outlineWidth: px(style.outlineWidth),
        outlineOffset: px(style.outlineOffset),
        width: box.width,
        height: box.height,
        opacity: Number.parseFloat(style.opacity),
        visibility: style.visibility,
        transitionDuration: style.transitionDuration
      }
    })

  /** 外壳与日期列的稳定基线：面板外框、七条轨道宽、每格位置。
   *  反馈只许改控件自身，这份读数在悬停/按下前后必须逐字节相等。 */
  const readShellStability = (panel: Locator, grid: Locator): Promise<{
    panel: { x: number; y: number; width: number; height: number }
    tracks: string
    cells: string
  }> =>
    panel.evaluate((panelEl) => {
      const gridEl = panelEl.querySelector('.issue-calendar-grid') as HTMLElement
      const panelBox = panelEl.getBoundingClientRect()
      return {
        panel: {
          x: panelBox.x,
          y: panelBox.y,
          width: panelBox.width,
          height: panelBox.height
        },
        tracks: getComputedStyle(gridEl).gridTemplateColumns,
        cells: [...gridEl.querySelectorAll('.issue-calendar-day')]
          .map((cell) => {
            const box = cell.getBoundingClientRect()
            return `${box.x.toFixed(2)},${box.y.toFixed(2)},${box.width.toFixed(2)},${box.height.toFixed(2)}`
          })
          .join('|')
      }
    })

  /** 等键面换色落定。两道等待缺一不可：
   *  ① 先等 `:hover`/`:active` 真的命中（指针事件是异步派发的，只按固定时长等会撞上
   *     「hover() 已返回但元素还没进入悬停态」的竞态 —— 本票实测过这种偶发失败）；
   *  ② 再等过渡跑完：本票的过渡是 220ms，过渡期间 getComputedStyle 返回插值。
   *  减少动效用例里过渡为 0s，② 只是多睡一会儿，不影响结论。 */
  const settledKey = async (
    key: Locator,
    state: ':hover' | ':active' = ':hover'
  ): Promise<Awaited<ReturnType<typeof readKey>>> => {
    await expect.poll(() => key.evaluate((el, s) => el.matches(s), state)).toBe(true)
    await key.page().waitForTimeout(320)
    return readKey(key)
  }

  /** 把指针移出小组件并等过渡落定，再读「静止态」。
   *  click() 之后指针仍停在键上，直接读会把 hover 值当成静止值（本次 RED 的根因）。 */
  const restKey = async (key: Locator): Promise<Awaited<ReturnType<typeof readKey>>> => {
    await key.page().mouse.move(0, 0)
    await key.page().waitForTimeout(320)
    await expect.poll(() => key.evaluate(el =>
      el.getAnimations().some(animation => animation.pending || animation.playState === 'running')
    )).toBe(false)
    return readKey(key)
  }

  /** 释放一次「按下检查」而不产生点击：在按键上 mouse.up 会派发 click，
   *  收起键会把面板收掉、翻月键会多翻一个月。指针先移出键位再松开，click 因目标不同被取消。 */
  const releaseWithoutClick = async (page: Page, box: { x: number; y: number; width: number; height: number }): Promise<void> => {
    await page.mouse.move(box.x + box.width / 2, box.y - 40)
    await page.mouse.up()
  }

  /** 带三月的夹具：八/九/十三个月，九月两侧翻月键都启用（边界禁用只出现在首末月）。 */
  const threeMonths = (): ReturnType<typeof juyaArticle>[] => [
    juyaArticle(),
    juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    }),
    juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    }),
    juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-10-01/',
      link: 'https://daily.juya.uk/issues/2026-10-01/',
      title: '2026-10-01',
      pubDate: '2026-10-01T08:00:00Z'
    })
  ]

  test('亮侧连体玻璃翻月键：悬停/按下/焦点三态可辨，外壳与日期列不动，禁用键 hover 仍留键面', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: threeMonths(),
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'today', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })

    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    // 八月是首月：prev 禁用；先翻到九月，让两侧翻月键都启用（本票要验的是「启用键」的反馈）
    await expect(prev).toBeDisabled()
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(prev).toBeEnabled()
    await expect(next).toBeEnabled()

    // ① 静止键面借连体栏透光，渐变与内阴影描出轮廓。
    const rest = await restKey(next)
    const readReflection = (key: Locator) => key.evaluate(el => {
      const style = getComputedStyle(el, '::before')
      return { gradient: style.backgroundImage, opacity: style.opacity }
    })
    const restReflection = await readReflection(next)
    expect(restReflection.gradient).toMatch(/linear-gradient/)
    expect(restReflection.opacity).toBe('1')
    expect(rest.background).toBe('rgba(0, 0, 0, 0)')
    expect(rest.boxShadow, '浅凹必须用内阴影').toContain('inset')
    // 亮侧「接到日光」：键面读作受光面（近白）。面板底是渐变，无法直接比，
    // 故用键面自身亮度作受光判据，暗侧用例再用同一函数反证「留在暗处」。
    // ② 外壳与日期列的稳定基线
    const shellBefore = await readShellStability(panel, grid)

    // ③ 悬停：只有指针所及的那一枚键换键面；另一枚与外壳、日期列一律不动
    const prevRest = await restKey(prev)
    const hoverShadowTrace = await next.evaluateHandle((el) => ({
      samples: new Promise<string[]>((resolve) => {
        const samples: string[] = []
        const sample = (start: number, time: number): void => {
          samples.push(getComputedStyle(el).boxShadow)
          if (time - start < 280) {
            requestAnimationFrame((nextTime) => sample(start, nextTime))
          } else {
            resolve(samples)
          }
        }
        el.addEventListener(
          'pointerenter',
          () => requestAnimationFrame((time) => sample(time, time)),
          { once: true }
        )
      })
    }))
    await next.hover()
    const hoverShadowFrames = await hoverShadowTrace.evaluate((trace) => trace.samples)
    await hoverShadowTrace.dispose()
    const splitShadows = (value: string): string[] => {
      const shadows: string[] = []
      let depth = 0
      let start = 0
      for (let index = 0; index < value.length; index += 1) {
        if (value[index] === '(') depth += 1
        if (value[index] === ')') depth -= 1
        if (value[index] === ',' && depth === 0) {
          shadows.push(value.slice(start, index).trim())
          start = index + 1
        }
      }
      shadows.push(value.slice(start).trim())
      return shadows
    }
    const bottomShadowFrames = hoverShadowFrames.map((shadow) => splitShadows(shadow)[1])
    const shadowGeometry = (shadow: string): string => {
      const match = shadow.match(
        /-?\d+(?:\.\d+)?px\s+-?\d+(?:\.\d+)?px\s+-?\d+(?:\.\d+)?px\s+-?\d+(?:\.\d+)?px\s+inset$/
      )
      if (!match) throw new Error(`无法读取下缘阴影几何：${shadow}`)
      return match[0]
    }
    const bottomShadowGeometry = bottomShadowFrames.map(shadowGeometry)
    expect(hoverShadowFrames.length, '悬停入场应覆盖完整过渡').toBeGreaterThan(8)
    expect(
      new Set(bottomShadowGeometry).size,
      `悬停入场期间下缘阴影几何必须保持稳定：${bottomShadowGeometry.join(' | ')}`
    ).toBe(1)
    expect(bottomShadowGeometry[0]).toBe('0px -1px 0px 0px inset')
    const hovered = await settledKey(next)
    expect(
      hovered.background,
      `悬停必须自己给键面（不能被工具类刷成中性灰/透明）：rest=${rest.background} hover=${hovered.background} shadow=${hovered.boxShadow}`
    ).not.toBe(rest.background)
    expect(hovered.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(hovered.boxShadow, '悬停保留内阴影（浅凹身份不变）').toContain('inset')
    // 2026-12-09 验收：悬停是「槽里接光」，不是「键面推到纯白 + 深描边」——后者读成浮起的贴片。
    expect(cssColorLuminance(hovered.background), '悬停键面只微亮，不得推到纯白').toBeLessThan(0.99)
    // 120ms 配这种小幅色差看不出过程，读作瞬间跳变；时长与外壳开合同族。
    expect(hovered.transitionDuration, '悬停过渡须 220ms（曲线标准缓动，半程约 55%）').toContain('0.22s')
    expect(
      (await readKey(prev)).background,
      '未指到的另一枚键不得跟着变'
    ).toBe(prevRest.background)
    expect(await readShellStability(panel, grid), '悬停不得移动外壳或日期列').toEqual(shellBefore)

    // ④ 按下：键面再变一档（比悬停更深/更实），仍不移动任何盒子
    const box = (await next.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const bottomHighlight = await next.evaluateHandle(el => ({
      samples: new Promise<number[]>(resolve => {
        const samples = [Number(getComputedStyle(el, '::after').opacity)]
        el.addEventListener('pointerdown', () => {
          const sample = (start: number, time: number) => {
            samples.push(Number(getComputedStyle(el, '::after').opacity))
            if (time - start < 320) requestAnimationFrame(nextTime => sample(start, nextTime))
            else resolve(samples)
          }
          requestAnimationFrame(time => sample(time, time))
        }, { once: true })
      })
    }))
    await page.mouse.down()
    expect(await next.evaluate((el) => el.matches(':active')), '应为按下态').toBe(true)
    const pressed = await settledKey(next, ':active')
    expect(pressed.background, '按下键面必须与悬停不同（读得出下沉）').not.toBe(hovered.background)
    expect(pressed.boxShadow).not.toBe(hovered.boxShadow)
    expect(await readReflection(next)).toEqual(restReflection)
    const highlight = await bottomHighlight.evaluate(trace => trace.samples)
    await bottomHighlight.dispose()
    expect(highlight[0], '悬停时无底部白线').toBe(0)
    expect(highlight.some(opacity => opacity > 0 && opacity < 1), '底部白线应渐显').toBe(true)
    expect(highlight.every((opacity, index) => index === 0 || opacity >= highlight[index - 1]!),
      `一直按住时底部白线不得回暗：${highlight}`).toBe(true)
    expect(highlight.at(-1), '按住后白线应保持亮起').toBeGreaterThan(0.999)
    expect(await readShellStability(panel, grid), '按下不得移动外壳或日期列').toEqual(shellBefore)
    await releaseWithoutClick(page, box)
    // 按下检查不产生点击（否则按下本身就会翻月，别的断言都跟着移位）——月份必须停住
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    // 换月后网格与按键仍对齐（本票第 3 条）：这里用一次真实点击翻到十月
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    const octoberGrid = (await grid.boundingBox())!
    const octoberPrev = (await prev.boundingBox())!
    const octoberNext = (await next.boundingBox())!
    expect(octoberPrev.x - octoberGrid.x).toBeCloseTo(3, 1)
    expect(octoberGrid.x + octoberGrid.width - octoberNext.x - octoberNext.width).toBeCloseTo(3, 1)
    expect(octoberPrev.width, '翻月后键位宽度不变').toBeCloseTo(rest.width, 1)
    expect(octoberPrev.height).toBeCloseTo(rest.height, 1)
    // 换月后立刻可继续操作（没有「等动画跑完」的窗口）
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')

    // ⑤ 键盘焦点：外框独立于键面，Tab 到位后键面不变
    // 指针残留会改键面（playwright 陷阱）：先把指针泊开，等过渡回到静止键面，
    // 否则这里读到的是悬停/过渡中的键面，验的就不是「焦点不改键面」。
    await page.mouse.move(4, 4)
    await expect.poll(async () => (await readKey(prev)).background).toBe(prevRest.background)
    // 直接从面板头把焦点送到翻月键：日历里第一枚可聚焦元素就是 prev
    await collapse.focus()
    await collapse.press('Tab')
    await expect(prev).toBeFocused()
    expect(await prev.evaluate((el) => el.matches(':focus-visible')), '应为可见焦点').toBe(true)
    const focused = await readKey(prev)
    expect(focused.outlineStyle, '焦点必须用实线外框').toBe('solid')
    expect(focused.outlineWidth, '焦点外框至少 2px').toBeGreaterThanOrEqual(2)
    expect(focused.outlineOffset).toBeGreaterThan(0)
    expect(focused.background, '焦点不改键面（与悬停/按下分离）').toBe(prevRest.background)

    // ⑥ 禁用键 hover 后键面仍在（票 04 复审可延后项 1 的行为回归锁）
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    await expect(next).toBeDisabled()
    await expect(next).toHaveCSS('transition-property', /\bopacity\b/)
    const disabledRest = await restKey(next)
    await expect.poll(() => readReflection(next)).toEqual({ ...restReflection, opacity: '0' })
    expect(disabledRest.background, '禁用键静止时仍有键面').not.toBe('rgba(0, 0, 0, 0)')
    expect(disabledRest.opacity, '禁用键只退暗').toBeLessThan(1)
    const disabledBox = (await next.boundingBox())!
    await page.mouse.move(disabledBox.x + disabledBox.width / 2, disabledBox.y + disabledBox.height / 2)
    // 指针从上一枚键移过来，上一枚键的回退过渡仍在跑；禁用键自身的读数必须等落定。
    await expect.poll(async () => (await readKey(next)).background).toBe(disabledRest.background)
    const disabledHover = await readKey(next)
    expect(disabledHover.background, '禁用键 hover 时键面不得消失').not.toBe('rgba(0, 0, 0, 0)')
    expect(disabledHover.background, '禁用键 hover 不得改键面').toBe(disabledRest.background)
    expect(disabledHover.visibility).toBe('visible')
    expect(disabledHover.width, '禁用键 hover 后仍占原位').toBeCloseTo(disabledRest.width, 1)
    expect(disabledHover.height).toBeCloseTo(disabledRest.height, 1)
    await page.mouse.move(0, 0)

    // ⑦ 收起键：外壳上缘的横向键，键位形状与翻月键不同，三态同样可辨
    const collapseRest = await restKey(collapse)
    expect(collapseRest.width, '收起键读作横向键：宽大于高').toBeGreaterThan(collapseRest.height * 1.4)
    expect(
      collapseRest.width === rest.width && collapseRest.height === rest.height,
      '收起键与翻月键不得共用同一键位'
    ).toBe(false)
    const collapseBox = (await collapse.boundingBox())!
    const navBox = (await prev.boundingBox())!
    expect(collapseBox.y + collapseBox.height, '收起键在翻月键之上（外壳上缘）').toBeLessThanOrEqual(navBox.y)
    const shellAtOctober = await readShellStability(panel, grid)
    await collapse.hover()
    const collapseHovered = await settledKey(collapse)
    expect(collapseHovered.background, '收起键悬停可辨').not.toBe(collapseRest.background)
    await page.mouse.down()
    expect(await collapse.evaluate((el) => el.matches(':active'))).toBe(true)
    const collapsePressed = await settledKey(collapse, ':active')
    expect(collapsePressed.background, '收起键按下可辨').not.toBe(collapseHovered.background)
    await releaseWithoutClick(page, collapseBox)
    expect(await readShellStability(panel, grid), '收起键的反馈不得移动外壳').toEqual(shellAtOctober)

    // ⑧ 最小可操作面积：翻月键与收起键都不小于 18px 方（键盘/指针都能命中）
    expect(rest.width).toBeGreaterThanOrEqual(18)
    expect(rest.height).toBeGreaterThanOrEqual(18)
    expect(collapseRest.width).toBeGreaterThanOrEqual(18)
    expect(collapseRest.height).toBeGreaterThanOrEqual(16)

    // ⑨ 存证：亮侧悬停、焦点与按下的操作画面。
    //    拍之前先翻回九月 —— 十月是末月，右键禁用；证据要的是**启用键**的反馈。
    await page.mouse.move(0, 0)
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await next.hover()
    await settledKey(next)
    await panel.screenshot({ path: '.scratch/evidence/05/keys-light-hover.png' })
    await page.mouse.move(0, 0)
    // 焦点环只认键盘路径：程序 focus() 不一定命中 :focus-visible，从收起键 Tab 过去
    await collapse.focus()
    await collapse.press('Tab')
    await expect(prev).toBeFocused()
    await expect(prev).toHaveCSS('outline-style', 'solid')
    await panel.screenshot({ path: '.scratch/evidence/05/keys-light-focus.png' })
    const prevBoxForShot = (await prev.boundingBox())!
    await prev.hover()
    await page.mouse.down()
    await expect(prev).toHaveCSS('background-color', pressed.background)
    await panel.screenshot({ path: '.scratch/evidence/05/keys-light-press.png' })
    await releaseWithoutClick(page, prevBoxForShot)
    await panel.screenshot({ path: testInfo.outputPath('synthwave-light-keys-panel.png') })
  })

  test('暗侧 A+B：翻月键嵌在共用玻璃栏内，三态可辨且外壳不动', { tag: '@shared-widget' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: threeMonths(),
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'synthwave',
        juyaDarkStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'today', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    await expect(reader.locator('[data-juya-variant="synthwave-dark"]')).toBeVisible()
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await expect(prev).toBeEnabled()
    await expect(next).toBeEnabled()

    const rest = await restKey(next)
    expect(rest.background).toBe('rgba(0, 0, 0, 0)')
    const readReflection = (key: Locator) => key.evaluate(el => {
      const reflection = getComputedStyle(el, '::before')
      return { gradient: reflection.backgroundImage, opacity: reflection.opacity }
    })
    const restReflection = await readReflection(next)
    expect(restReflection.gradient).toMatch(/linear-gradient/)
    expect(restReflection.opacity).toBe('1')
    await expect(calendar.locator('.issue-calendar-header')).toHaveCSS('backdrop-filter', 'blur(8px) saturate(1.16)')
    expect(rest.boxShadow, '暗侧同样用内阴影给出浅凹').toContain('inset')
    // 暗侧悬停用粉紫亮边，按下用内影。
    const shellBefore = await readShellStability(panel, grid)
    await next.hover()
    const hovered = await settledKey(next)
    expect(hovered.background, '暗侧悬停可辨').not.toBe(rest.background)
    expect(hovered.background).not.toBe('rgba(0, 0, 0, 0)')
    // 2026-12-09 验收：暗侧悬停把描边「点亮」。旧版换成近黑 key-shade，在暗玻璃上等于擦掉轮廓。
    const rgbOf = (value: string): number[] => value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)!.slice(1, 4).map(Number)
    const alphaOf = (value: string): number => {
      const m = value.match(/rgba\([^)]*,\s*([\d.]+)\)/)
      return m ? Number(m[1]) : 1
    }
    expect(cssColorLuminance(hovered.borderColor), '暗侧悬停描边不得转黑（轮廓会消失）').toBeGreaterThan(0.5)
    expect(alphaOf(hovered.borderColor), '暗侧悬停描边须比常态更实').toBeGreaterThan(alphaOf(rest.borderColor))
    expect(rgbOf(hovered.borderColor).every((c, i) => c >= rgbOf(rest.borderColor)[i]! - 24), '悬停描边不得整体转暗').toBe(true)
    expect(hovered.boxShadow, '暗侧悬停保留内阴影（浅凹身份不变）').toContain('inset')
    expect(hovered.transitionDuration, '悬停过渡须 220ms（曲线标准缓动，半程约 55%）').toContain('0.22s')
    expect(await readShellStability(panel, grid), '暗侧悬停不得移动外壳或日期列').toEqual(shellBefore)

    const box = (await next.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    expect(await next.evaluate((el) => el.matches(':active'))).toBe(true)
    const pressed = await settledKey(next)
    expect(pressed.background, '暗侧按下与悬停可辨').not.toBe(hovered.background)
    expect(pressed.color, '按下时符号反白/转深，与悬停不同').not.toBe(hovered.color)
    await expect.poll(() => readReflection(next)).toEqual({ ...restReflection, opacity: '0' })
    await releaseWithoutClick(page, box)

    // 焦点：外框可见且不改键面
    await collapse.focus()
    await collapse.press('Tab')
    await expect(prev).toBeFocused()
    expect(await prev.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
    const focused = await readKey(prev)
    expect(focused.outlineStyle).toBe('solid')
    expect(focused.outlineWidth).toBeGreaterThanOrEqual(2)

    // 禁用键：暗侧 hover 后键面同样不得消失。翻到末月（十月）让 next 禁用
    await expect(next).toBeEnabled()
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年10月')
    await expect(next).toBeDisabled()
    const disabledRest = await restKey(next)
    const disabledBox = (await next.boundingBox())!
    await page.mouse.move(disabledBox.x + disabledBox.width / 2, disabledBox.y + disabledBox.height / 2)
    // 过渡 220ms：读数必须等上一位键的回退过渡落定
    await expect
      .poll(async () => (await readKey(next)).background, { message: '暗侧禁用键 hover 后键面仍在' })
      .toBe(disabledRest.background)
    expect(disabledRest.opacity).toBeLessThan(1)
    expect(await readReflection(next)).toEqual({ ...restReflection, opacity: '0' })
    await expect(next).toHaveCSS('transition-property', /\bopacity\b/)
    await page.mouse.move(0, 0)

    // 收起键：横向形状 + 三态
    const collapseRest = await restKey(collapse)
    expect(collapseRest.width).toBeGreaterThan(collapseRest.height * 1.4)
    await collapse.hover()
    expect((await settledKey(collapse)).background, '暗侧收起键悬停可辨').not.toBe(
      collapseRest.background
    )

    // 存证：暗侧悬停与按下画面（十月：prev 启用、next 禁用，禁用键的退暗也在画面里）
    await expect(prev).toBeEnabled()
    const prevBoxDark = (await prev.boundingBox())!
    await prev.hover()
    await settledKey(prev)
    await panel.screenshot({ path: '.scratch/evidence/05/keys-dark-hover.png' })
    await page.mouse.down()
    await settledKey(prev, ':active')
    await panel.screenshot({ path: '.scratch/evidence/05/keys-dark-press.png' })
    await releaseWithoutClick(page, prevBoxDark)
    await page.mouse.move(0, 0)
    await panel.screenshot({ path: testInfo.outputPath('synthwave-dark-keys-panel.png') })
  })

  test('减少动效时静态终态仍可辨，换月后立即继续操作且网格按键保持对齐', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: threeMonths(),
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'today', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const grid = calendar.locator('.issue-calendar-grid')
    const prev = calendar.getByRole('button', { name: '上个月' })
    const next = calendar.getByRole('button', { name: '下个月' })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const month = calendar.locator('.issue-calendar-month')

    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')

    // ① 本票自己的减少动效断言：三个键位对象都显式 transition: none（不是靠全局 !important 兜住）
    for (const key of [prev, next, collapse]) {
      const face = await readKey(key)
      expect(face.transitionDuration, '减少动效时键位不得有过渡时长').toBe('0s')
    }
    // ② 月份读数不做换挡动画：换月是直接换版，没有「等动画跑完才可点」的窗口
    const monthMotion = await month.evaluate((el) => ({
      animationName: getComputedStyle(el).animationName,
      transitionDuration: getComputedStyle(el).transitionDuration
    }))
    expect(monthMotion.animationName, '月份读数不得有换挡动画').toBe('none')
    expect(monthMotion.transitionDuration, '月份读数不得有过渡').toBe('0s')

    // ③ 静态终态：没有过渡，但悬停仍换键面（静态可辨），按下仍再变一档
    const rest = await restKey(next)
    await next.hover()
    const hovered = await settledKey(next)
    expect(hovered.background, '减少动效时悬停的静态终态仍可辨').not.toBe(rest.background)
    expect(hovered.transitionDuration).toBe('0s')
    const box = (await next.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    expect(await next.evaluate((el) => el.matches(':active'))).toBe(true)
    expect((await settledKey(next, ':active')).background, '减少动效时按下仍可辨').not.toBe(hovered.background)
    await releaseWithoutClick(page, box)
    await page.mouse.move(0, 0)

    // ④ 键盘路径完整：焦点环在减少动效下同样可见，且 Enter 仍能换月
    await collapse.focus()
    await collapse.press('Tab')
    await expect(prev).toBeFocused()
    const focused = await readKey(prev)
    expect(focused.outlineStyle, '减少动效时焦点外框仍为实线').toBe('solid')
    expect(focused.outlineWidth).toBeGreaterThanOrEqual(2)
    expect(focused.transitionDuration).toBe('0s')
    await prev.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    // ⑤ 换月后立即可以继续操作（无阻塞）：八月已是首月，prev 因此禁用；右键仍可用
    await expect(prev).toBeDisabled()
    await expect(next).toBeEnabled()
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    // ⑥ 网格与按键对齐在换月前后都成立
    const gridBox = (await grid.boundingBox())!
    const prevBox = (await prev.boundingBox())!
    const nextBox = (await next.boundingBox())!
    expect(prevBox.x - gridBox.x).toBeCloseTo(3, 1)
    expect(gridBox.x + gridBox.width - nextBox.x - nextBox.width).toBeCloseTo(3, 1)
    expect(prevBox.width).toBeCloseTo(nextBox.width, 1)

    // ⑦ 存证：减少动效下的静态终态（悬停 + 焦点）—— 与亮侧启用键同一套键态
    await page.mouse.move(0, 0)
    await next.hover()
    await settledKey(next)
    await panel.screenshot({ path: '.scratch/evidence/05/keys-reduce-hover.png' })
    await page.mouse.move(0, 0)
    await collapse.focus()
    await collapse.press('Tab')
    await expect(prev).toBeFocused()
    await panel.screenshot({ path: testInfo.outputPath('synthwave-reduce-focus-panel.png') })
  })

  // 2026-12-09 用户验收：面板悬停时「内阴影与外阴影没有任何 transition」。
  // 根因是面板挂着 Tailwind 的 hover:shadow-md（产物里排在 juya.css 之后、特异性相同），
  // 悬停把整套内阴影整体换成外阴影，且没有自己的过渡。这里锁住：内阴影层原样保留、
  // 只点亮外发光，且面板阴影过渡走 220ms 标准缓动。
  test('面板悬停只点亮外发光，内阴影层原样保留且走 220ms 过渡', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle()],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
    await expect(panel).toBeVisible()

    const readPanel = (): Promise<{ shadow: string; transition: string }> =>
      panel.evaluate((el) => {
        const cs = getComputedStyle(el)
        return { shadow: cs.boxShadow, transition: cs.transitionDuration }
      })

    await page.mouse.move(4, 4)
    await expect.poll(async () => (await readPanel()).transition).toContain('0.22s')
    const rest = await readPanel()
    expect(
      (rest.shadow.match(/inset/g) ?? []).length,
      '静止态面板是五层内阴影（外发光已移出 box-shadow）'
    ).toBe(5)
    // 外发光自 2026-12-10 起是独立装饰层：面板自身不再有外发光层，悬停也不改面板阴影。
    const panelGlow = (shadow: string): string[] =>
      shadow
        .split(/,(?![^(]*\))/)
        .map((layer) => layer.trim())
        .filter((layer) => layer !== '' && !layer.includes('inset'))
    expect(panelGlow(rest.shadow), '面板自身不得再画外发光').toEqual([])

    const glow = reader.locator('.issue-widget-glow')
    await expect(glow, '外发光层必须存在').toHaveCount(1)
    const readGlow = (): Promise<{
      opacity: string
      transition: string
      box: { left: number; top: number; right: number; bottom: number }
    }> =>
      glow.evaluate((el) => {
        const cs = getComputedStyle(el, '::before')
        const r = el.getBoundingClientRect()
        return {
          opacity: cs.opacity,
          transition: cs.transitionDuration,
          box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
        }
      })
    expect((await readGlow()).opacity, '静止态外发光不可见').toBe('0')

    const panelBox = (await panel.boundingBox())!
    await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + panelBox.height / 2)
    await expect.poll(async () => (await readGlow()).opacity, { timeout: 3000 }).toBe('1')
    await page.waitForTimeout(320)
    const hovered = await readPanel()
    expect(hovered.shadow, '悬停不得改面板阴影').toBe(rest.shadow)
    // 装饰层与面板等大（尺寸取面板实测布局框），环带才贴得住四边。
    // 两个框必须在同一次 evaluate 里取 —— boundingBox() 与 getBoundingClientRect()
    // 混用会因坐标系不同产生近 9px 的假差异（实测过，不是真错位）。
    const boxes = await reader.evaluate((el) => {
      const panelEl = el.querySelector('.issue-widget-synthwave .issue-widget-panel')!
      const glowEl = el.querySelector('.issue-widget-synthwave .issue-widget-glow')!
      const box = (node: Element): { left: number; top: number; right: number; bottom: number } => {
        const b = node.getBoundingClientRect()
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }
      }
      return { panel: box(panelEl), glow: box(glowEl) }
    })
    expect(boxes.glow.left, '外发光层左缘应与面板对齐').toBeCloseTo(boxes.panel.left, 0)
    expect(boxes.glow.top, '外发光层上缘应与面板对齐').toBeCloseTo(boxes.panel.top, 0)
    expect(boxes.glow.right, '外发光层右缘应与面板对齐').toBeCloseTo(boxes.panel.right, 0)
    expect(boxes.glow.bottom, '外发光层下缘应与面板对齐').toBeCloseTo(boxes.panel.bottom, 0)
    expect((await readGlow()).transition, '外发光过渡须 220ms').toContain('0.22s')
    await page.mouse.move(0, 0)
  })
})

test.describe('蒸汽梦核式常驻、窄窗与缩放边界（票 07）', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  /** 小组件常驻判定的几何读数（口径按验证指南「截图、焦点与几何」逐项标明）：
   *  - `room` 与 `IssueWidget.measure()` 同源：`.view-scroll` 右缘（border box）减正文列右缘；
   *  - `scrollbar` 是滚动条实际占用的布局宽（`offsetWidth − clientWidth`）。headless 用覆盖式
   *    滚动条（恒 0），真实 Electron 为 8px —— 两个环境的 `room` 不可互相外推，本组只证明
   *    渲染层判定与遮挡关系，真实几何以 `.scratch/.../evidence/07` 的隐藏 Electron 记录为准；
   *  - `panelWidth` 是面板布局宽（`offsetWidth`，含边框），收起态的 `scale(0.96)` 只缩绘制盒。 */
  const readFit = (reader: Locator): Promise<{
    viewportWidth: number
    scrollbar: number
    viewRight: number
    scrollPortRight: number
    columnRight: number
    room: number
    panelWidth: number
    panelLeft: number
    panelRight: number
    panelRectWidth: number
    threshold: number
    expanded: boolean
    variant: string | null
    coversScrollbar: boolean
    gapPort: number
    capsuleWidth: number | null
    capsuleInViewport: boolean | null
    panelScrollOverflowX: number
    padInline: [string, string]
    scrollbarGutter: string
    scrollPaddingBottom: string
  }> =>
    reader.evaluate((el) => {
      const view = el.querySelector('.view-scroll') as HTMLElement
      const column = el.querySelector('.juya-issue, .reader-body') as HTMLElement
      const panel = el.querySelector('.issue-widget-panel') as HTMLElement
      const root = panel.closest('.issue-widget') as HTMLElement
      const capsule = el.querySelector('.issue-widget-capsule') as HTMLElement | null
      const num = (value: string): number => Number.parseFloat(value) || 0
      const viewBox = view.getBoundingClientRect()
      const columnBox = column.getBoundingClientRect()
      const rootBox = root.getBoundingClientRect()
      const style = getComputedStyle(panel)
      const inset = num(getComputedStyle(root).right)
      const scrollbar = view.offsetWidth - view.clientWidth
      const scrollPortRight = viewBox.right - scrollbar
      const panelWidth = panel.offsetWidth
      const panelLeft = rootBox.left + panel.offsetLeft
      const panelRight = panelLeft + panelWidth
      const capsuleBox = capsule ? capsule.getBoundingClientRect() : null
      return {
        viewportWidth: innerWidth,
        scrollbar,
        viewRight: viewBox.right,
        scrollPortRight,
        columnRight: columnBox.right,
        room: viewBox.right - columnBox.right,
        panelWidth,
        panelLeft,
        panelRight,
        panelRectWidth: panel.getBoundingClientRect().width,
        threshold: panelWidth + inset + 16,
        expanded: root.getAttribute('data-expanded') === 'true',
        variant: root.getAttribute('data-issue-widget-variant'),
        coversScrollbar: panelRight > scrollPortRight + 0.01,
        gapPort: scrollPortRight - panelRight,
        capsuleWidth: capsule ? capsule.offsetWidth : null,
        capsuleInViewport: capsuleBox
          ? capsuleBox.left >= -0.01 && capsuleBox.right <= innerWidth + 0.01 &&
            capsuleBox.top >= -0.01 && capsuleBox.bottom <= innerHeight + 0.01
          : null,
        panelScrollOverflowX: panel.scrollWidth - panel.clientWidth,
        padInline: [style.paddingLeft, style.paddingRight],
        scrollbarGutter: style.scrollbarGutter,
        scrollPaddingBottom: style.scrollPaddingBottom
      }
    })

  /** 日历的横向几何：网格与翻月键相对面板滚动口（已扣两侧滚动条槽）的位置。 */
  const readCalendarGeometry = (panel: Locator): Promise<{
    gridWidth: number
    gridLeft: number
    gridRight: number
    gutter: number
    minCell: number
    tracks: number
    rows: number
    prevLeft: number
    nextRight: number
    scrolls: boolean
    leftOffset: number
  }> =>
    panel.evaluate((el) => {
      const grid = el.querySelector('.issue-calendar-grid') as HTMLElement
      const days = [...grid.querySelectorAll('.issue-calendar-day')] as HTMLElement[]
      const navs = [...el.querySelectorAll('.issue-calendar-nav')] as HTMLElement[]
      const num = (value: string): number => Number.parseFloat(value) || 0
      const style = getComputedStyle(el)
      const border = num(style.borderLeftWidth)
      const box = el.getBoundingClientRect()
      const gutter = el.offsetWidth - el.clientWidth - 2 * border
      const contentLeft = box.left + border + gutter / 2
      const gridBox = grid.getBoundingClientRect()
      return {
        gridWidth: gridBox.width,
        gridLeft: gridBox.left,
        gridRight: gridBox.right,
        gutter,
        minCell: Math.min(...days.map((day) => day.getBoundingClientRect().width)),
        tracks: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
        rows: new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size,
        prevLeft: navs[0]!.getBoundingClientRect().left,
        nextRight: navs[1]!.getBoundingClientRect().right,
        scrolls: el.scrollHeight > el.clientHeight,
        // 网格左缘相对滚动口内沿的偏移，翻月键左缘应与之同轴
        leftOffset: gridBox.left - contentLeft
      }
    })

  const evidenceDir = '.scratch/evidence/07'

  test('常驻阈值两侧样本与 measure() 判定一致：常驻时给正文与滚动口留出空间', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
          calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-synthwave')
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    mkdirSync(evidenceDir, { recursive: true })
    const report: Array<Record<string, unknown>> = []

    // 宽窗：判定成立 → 常驻；面板整体在正文列右缘之外，且不压滚动口
    const wide = await readFit(reader)
    expect(wide.variant).toBe('synthwave-light')
    expect(wide.expanded, '宽窗应常驻').toBe(true)
    expect(wide.panelWidth).toBe(224)
    expect(wide.room).toBeGreaterThanOrEqual(wide.threshold)
    expect(wide.gapPort, '面板右缘与滚动口之间应有 INSET 净空').toBeGreaterThanOrEqual(11.5)
    expect(wide.coversScrollbar, '常驻面板不得压住滚动条').toBe(false)
    expect(wide.panelScrollOverflowX, '常驻面板不得横向溢出').toBeLessThanOrEqual(0)
    report.push({ sample: 'wide-1600', ...wide })

    // 逐级收窄到阈值以下：判定转为临时，胶囊出现、仍在视口内
    const samples: Array<{ width: number; fit: typeof wide }> = []
    for (const width of [1400, 1320, 1280, 1260, 1240, 1180]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(220)
      const fit = await readFit(reader)
      samples.push({ width, fit })
      report.push({ sample: `width-${width}`, ...fit })
      // 判定与实测余量必须一致：room >= threshold ⇔ 常驻
      expect(fit.room >= fit.threshold, `width=${width} 的判定应与实测余量一致`).toBe(fit.expanded)
      // 常驻与临时两种状态下，面板右缘都不得压住滚动口，也不得越出视口
      expect(fit.coversScrollbar, `width=${width} 面板不得压住滚动条`).toBe(false)
      expect(fit.panelRight, `width=${width} 面板不得越出视口`).toBeLessThanOrEqual(
        fit.viewportWidth + 0.5
      )
    }
    // 阈值两侧都取到样本：至少一个常驻、至少一个临时
    expect(samples.some((s) => s.fit.expanded), '应有常驻样本').toBe(true)
    expect(samples.some((s) => !s.fit.expanded), '应有临时展开样本').toBe(true)
    // 临时的样本里胶囊必须完整在视口内（入口可点）
    for (const sample of samples.filter((s) => !s.fit.expanded)) {
      expect(sample.fit.capsuleInViewport, `width=${sample.width} 收起入口应在视口内`).toBe(true)
    }
    await expect(capsule).toBeVisible()
    writeFileSync(
      `${evidenceDir}/headless-threshold.json`,
      JSON.stringify(report, null, 2),
      'utf-8'
    )
  })

  test('窗口尺寸、内容缩放与单开形态变化后重新判定，窄窗开合只改临时状态', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-synthwave')
    const collapse = reader
      .getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
      .getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    const clockSwitch = page.getByRole('switch', { name: '本地时钟' })
    const expandWrites = (): Promise<boolean[]> =>
      page.evaluate(() =>
        (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
          .filter(([kind]) => kind === 'settingsSet')
          .map(([, patch]) => patch.issueWidgetExpanded)
          .filter((value): value is boolean => typeof value === 'boolean')
      )

    // 宽窗常驻；窗口收窄 → 临时；放大内容区 → 更早退为临时；复位后恢复常驻
    const wide = await readFit(reader)
    expect(wide.expanded).toBe(true)
    expect(wide.room).toBeGreaterThanOrEqual(wide.threshold)

    await page.setViewportSize({ width: 1180, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const narrow = await readFit(reader)
    expect(narrow.room).toBeLessThan(narrow.threshold)
    expect(narrow.capsuleInViewport).toBe(true)

    // 窄窗开合只改临时状态：不写常驻偏好
    await page.evaluate(() => {
      (window as unknown as { __stubCalls: unknown[][] }).__stubCalls.length = 0
    })
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    await collapse.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    expect(await expandWrites(), '窄窗开合不得写入常驻偏好').toEqual([])

    // 回到宽窗恢复常驻（已保存偏好仍是展开）
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // 内容区缩放到 200%：正文列变宽挤占右侧留白 → 退为临时；复位后恢复常驻
    for (let step = 0; step < 20; step += 1) await page.getByTitle('放大').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('200%')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const zoomed = await readFit(reader)
    expect(zoomed.room).toBeLessThan(zoomed.threshold)
    await page.getByTitle('重置为 100%').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('100%')
    await expect(root).toHaveAttribute('data-expanded', 'true')

    // 单开时钟在 1280 窗按实测 160px 常驻；切到单开日历按实测 210px 重新判定
    await page.setViewportSize({ width: 1280, height: 900 })
    await openSettings(page)
    await clockSwitch.uncheck()
    const calendarSwitch = page.getByRole('switch', { name: '期号日历' })
    await calendarSwitch.check()
    await settingsTab.click()
    await expect(root).toHaveAttribute('data-calendar-only', 'true')
    const calendarOnly = await readFit(reader)
    expect(calendarOnly.panelWidth, '单开日历面板宽度应随内衬口径收拢').toBeLessThan(224)
    expect(calendarOnly.room >= calendarOnly.threshold).toBe(calendarOnly.expanded)
    expect(calendarOnly.coversScrollbar).toBe(false)
  })

  test('窄窗临时展开可覆盖正文，入口与面板在视口内，正文滚动条仍可用', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 721 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    // 8/27 必须是可打开的期号（换期触发收起的样本），故显式给出这篇文章。
    const earlier = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-27/',
      link: 'https://daily.juya.uk/issues/2026-08-27/',
      title: '2026-08-27',
      pubDate: '2026-08-27T08:00:00Z'
    })
    await loadApp(page, 'default', {
      articles: [juyaArticle(), earlier],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-synthwave')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    // 窄窗默认收起，入口在视口内
    const base = await readFit(reader)
    expect(base.expanded).toBe(false)
    expect(base.capsuleInViewport, '窄窗收起入口应在可用视口内').toBe(true)

    // 临时展开：允许覆盖正文，面板整体仍在视口内、不压滚动条
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(collapse).toBeFocused()
    const open = await readFit(reader)
    expect(open.panelLeft, '窄窗临时展开允许覆盖正文').toBeLessThan(open.columnRight + 16)
    expect(open.coversScrollbar, '临时展开也不得压住正文滚动条').toBe(false)
    expect(open.panelRight).toBeLessThanOrEqual(open.viewportWidth + 0.5)
    await expect(panel).toBeInViewport({ ratio: 1 })

    // 面板覆盖正文时正文仍可滚动（滚动条占位真实、scrollTop 可推进）
    const body = await reader.evaluate((el) => {
      const view = el.querySelector('.view-scroll') as HTMLElement
      const before = view.scrollTop
      view.scrollTop = before + 420
      return {
        before,
        after: view.scrollTop,
        range: view.scrollHeight - view.clientHeight,
        scrollbarWidth: view.offsetWidth - view.clientWidth
      }
    })
    expect(body.range, '正文应有可滚动范围').toBeGreaterThan(0)
    expect(body.after, '面板覆盖时正文滚动条仍可用').toBeGreaterThan(body.before)

    // Esc 收起并交回焦点
    await page.keyboard.press('Escape')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()

    // 点击外部落起
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await reader.locator('.juya-masthead h1').click({ force: true })
    await expect(root).toHaveAttribute('data-expanded', 'false')

    // 换期后收起，焦点回入口
    await capsule.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await panel.getByRole('button', { name: '2026年8月27日', exact: true }).press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
  })

  test('较矮窗口浏览六周月：键盘可滚至最后一个可聚焦日期并完整看见焦点外框', { tag: '@shared-widget' }, async ({ page }) => {
    // 窗口高度取产品最小高（480）附近。六周 2026-08 在此时面板产生纵向溢出，
    // 末行焦点环必须整圈落在面板可视区内（真实 Electron 实测曾裁掉 2.08px，票 07 已修）。
    // 8/31 必须是可打开的期号（末行可聚焦样本），故显式给出这篇文章。
    const endOfAugust = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-31/',
      link: 'https://daily.juya.uk/issues/2026-08-31/',
      title: '2026-08-31',
      pubDate: '2026-08-31T08:00:00Z'
    })
    for (const height of [520, 481, 460]) {
      await page.setViewportSize({ width: 1600, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'default', {
        articles: [juyaArticle(), endOfAugust],
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'synthwave',
          juyaDarkStyleId: 'synthwave',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
            calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const root = reader.locator('.issue-widget-synthwave')
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const grid = calendar.locator('.issue-calendar-grid')
      const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
      const lastKey = calendar.getByRole('button', { name: '2026年8月31日', exact: true })

      if ((await root.getAttribute('data-expanded')) === 'false') {
        await reader.getByRole('button', { name: '展开阅读小组件' }).press('Enter')
        await expect(collapse).toBeFocused()
      }
      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      expect(
        await grid.locator('.issue-calendar-day').evaluateAll(
          (days) => new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size
        ),
        '2026-08 应为六周'
      ).toBe(6)

      // 真实键盘：收起键 → 下个月 → 8/28 → 8/31（禁用/无期号的日子被跳过）
      await panel.evaluate((el) => {
        el.scrollTop = 0
      })
      await collapse.focus()
      for (let step = 0; step < 8; step += 1) {
        await page.keyboard.press('Tab')
        if (await lastKey.evaluate((el) => el === document.activeElement)) break
      }
      await expect(lastKey).toBeFocused()
      expect(await lastKey.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
      await expect(lastKey).toHaveCSS('outline-style', 'solid')

      const fit = await readRingFit(lastKey)
      expect(fit.inside, `height=${height} 末行焦点环应整圈在面板可视区内`).toEqual({
        left: true,
        right: true,
        top: true,
        bottom: true
      })
      expect(fit.gap.bottom, `height=${height} 环外缘下方应有滚动净空`).toBeGreaterThanOrEqual(0)
      await expect(panel).toBeInViewport({ ratio: 1 })
    }
  })

  test('六周与五周月份相互翻动时日期列不横向位移（面板不画滚动条，故无槽可跳）', { tag: '@shared-widget' }, async ({ page }) => {
    // 六周月份溢出、五周月份不溢出：面板宽度恒定，若面板画占位滚动条，网格宽会随
    // 「是否出现滚动条」跳一个滚动条宽（渲染层 headless 覆盖式滚动条恒 0，看不到跳变；
    // 真实 Electron 经典 8px 滚动条下实测跳 8px）。
    // 2026-12-09 起面板改为 `scrollbar-width: none`：不再有占位滚动条，也不再预留槽
    // （槽落在边框与 padding box 之间，会让铺在 padding box 上的染色层够不到 border，
    // 面板左右露出未染色竖带）。跳变由「根本不出现滚动条」保证。
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const september = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-09-02/',
      link: 'https://daily.juya.uk/issues/2026-09-02/',
      title: '2026-09-02',
      pubDate: '2026-09-02T08:00:00Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [juyaArticle(), september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'synthwave',
        readingWidgets: { ...widgets, calendar: { ...widgets.calendar, weekStartsOn: 'monday' } }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const calendar = panel.getByRole('group', { name: /期号日历/ })

    const august = await readCalendarGeometry(panel)
    expect(august.rows, '2026-08 应为六周').toBe(6)
    expect(august.tracks, '七列').toBe(7)

    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    const sep = await readCalendarGeometry(panel)
    expect(sep.rows, '2026-09 应为五周').toBe(5)

    // 网格宽度、左缘与翻月键位置都不随月份周数变化
    expect(sep.gridWidth, '五周月网格宽度不得变化').toBeCloseTo(august.gridWidth, 1)
    expect(sep.gridLeft, '五周月网格左缘不得位移').toBeCloseTo(august.gridLeft, 1)
    expect(sep.prevLeft, '翻月键左缘不得位移').toBeCloseTo(august.prevLeft, 1)
    expect(sep.nextRight, '翻月键右缘不得位移').toBeCloseTo(august.nextRight, 1)
    // 不预留槽：两侧对称，且不因是否溢出而变
    expect(sep.gutter, '滚动条槽宽不得随溢出变化').toBeCloseTo(august.gutter, 1)
    // 面板既不预留槽、也不画占位滚动条 —— 染色层因此能铺满 padding box 一直到 border
    expect(
      await panel.evaluate((el) => getComputedStyle(el).scrollbarGutter),
      '含日历的面板不得预留滚动条槽'
    ).toBe('auto')
    expect(
      await panel.evaluate((el) => getComputedStyle(el).scrollbarWidth),
      '面板不得画占位滚动条'
    ).toBe('none')
    expect(august.gutter, '无槽时 padding box 应一直铺到 border 内缘').toBeCloseTo(0, 1)

    // 翻回八月：几何复原
    await calendar.getByRole('button', { name: '上个月' }).click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const back = await readCalendarGeometry(panel)
    expect(back.gridWidth).toBeCloseTo(august.gridWidth, 1)
    expect(back.gridLeft).toBeCloseTo(august.gridLeft, 1)
    expect(back.nextRight).toBeCloseTo(august.nextRight, 1)
    // 翻月前后，两端翻月键都保持内嵌且对称。
    for (const month of [august, sep]) {
      expect(month.prevLeft - month.gridLeft).toBeCloseTo(3, 1)
      expect(month.gridRight - month.nextRight).toBeCloseTo(3, 1)
    }
    expect(august.minCell, '七列可点面积不得低于 24px').toBeGreaterThanOrEqual(24)
  })

  test('暗侧与亮侧外壳占用一致；收起与展开的判定口径同一', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'system',
        juyaLightStyleId: 'synthwave',
        juyaDarkStyleId: 'synthwave',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
          calendar: { ...widgets.calendar, weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget-synthwave')
    const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
    const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })

    const light = await readFit(reader)
    expect(light.variant).toBe('synthwave-light')
    const lightCal = await readCalendarGeometry(panel)

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: true }))
    })
    await expect(reader.locator('[data-juya-variant="synthwave-dark"]')).toBeVisible()
    const dark = await readFit(reader)
    expect(dark.variant).toBe('synthwave-dark')
    const darkCal = await readCalendarGeometry(panel)

    // 亮暗日历采用相同的键间距和内衬，网格与外壳占用对齐。
    expect(dark.panelWidth).toBe(light.panelWidth)
    expect(dark.room).toBe(light.room)
    expect(dark.threshold).toBe(light.threshold)
    expect(dark.expanded).toBe(light.expanded)
    expect(darkCal.gridWidth).toBeCloseTo(lightCal.gridWidth, 1)
    expect(darkCal.gutter).toBeCloseTo(lightCal.gutter, 1)

    // 收起态：判定仍读面板布局宽（scale 只缩绘制盒），可见占用换成胶囊
    await collapse.press('Enter')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    const collapsed = await readFit(reader)
    expect(collapsed.panelWidth, '收起态判定宽仍是面板布局宽').toBe(light.panelWidth)
    expect(collapsed.panelRectWidth, '绘制盒被 scale(0.96) 缩小').toBeLessThan(collapsed.panelWidth)
    expect(collapsed.capsuleWidth, '可见占用是胶囊本身').toBeLessThan(light.panelWidth)
    await expect(capsule).toBeVisible()
  })
})
