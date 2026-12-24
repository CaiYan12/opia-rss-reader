import { expect, test, type Page } from '@playwright/test'
import { activeTab, loadApp, openFirstArticle } from './setup'
import { juyaArticle } from './helpers'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
type Side = 'light' | 'dark' | 'system'

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

test.describe('Wabi short window', () => {
  test.use({ timezoneId: 'America/North_Dakota/New_Salem' })

  function shortWindowIssue(date: string): ReturnType<typeof juyaArticle> {
    return juyaArticle({
      guid: 'https://daily.juya.uk/issues/' + date + '/',
      link: 'https://daily.juya.uk/issues/' + date + '/',
      title: date,
      pubDate: date + 'T13:31:42.000Z',
      contentHtml: juyaArticle().contentHtml.replace(/AI 早报 2026-08-28/g, 'AI 早报 ' + date)
    })
  }

  async function loadShortWindow(page: Page, side: Side, mode: 'both' | 'calendar'): Promise<void> {
    await page.setViewportSize({ width: 1500, height: 360 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2027-08-02T13:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [
        shortWindowIssue('2027-08-02'),
        shortWindowIssue('2027-08-08'),
        shortWindowIssue('2027-08-30'),
        shortWindowIssue('2027-08-31'),
        shortWindowIssue('2027-09-01'),
        shortWindowIssue('2027-02-01'),
        shortWindowIssue('2026-12-01')
      ],
      settings: {
        themeMode: side,
        juyaLightStyleId: 'wabi',
        juyaDarkStyleId: 'wabi',
        issueWidgetExpanded: true,
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: mode === 'both', hourCycle: '24h', showSeconds: false, showZone: true },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    await expect(activeTab(page).locator('.juya-root[data-juya-variant="wabi-' + (side === 'system' ? 'light' : side) + '"]')).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => true))
  }

  test('长时区短窗在减少动效下切换亮暗，保留今天与当前期号并可到达第六周', async ({ page }, testInfo) => {
    await loadShortWindow(page, 'system', 'both')
    const tab = activeTab(page)
    const panel = tab.locator('.issue-widget-panel')
    const today = panel.getByRole('button', { name: '2027年8月2日，今天，可读，当前期号' })
    const last = panel.getByRole('button', { name: '2027年8月31日，可读' })
    for (const side of ['dark', 'light']) {
      await page.evaluate(dark => {
        window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: dark }))
      }, side === 'dark')
      await expect(tab.locator('[data-juya-variant="wabi-' + side + '"]')).toBeVisible()
      await expect(panel).toContainText('America/North_Dakota/New_Salem')
      await expect(today).toHaveAttribute('aria-current', 'date')
      await expect(today).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Tab')
      await today.focus()
      await expect(today).toBeFocused()
      await expect(today).toHaveCSS('outline-style', 'solid')
      expect(await panel.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
      await page.screenshot({ path: testInfo.outputPath(side + '-today.png') })
      await today.press('Tab')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(last).toBeFocused()
      await expect(last).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: testInfo.outputPath(side + '-last.png') })
    }
  })

  for (const side of ['light', 'dark'] as const) {
    for (const mode of ['both', 'calendar'] as const) {
      test('keeps ' + mode + ' independently scrollable and keyboard reachable in ' + side, async ({ page }) => {
        await loadShortWindow(page, side, mode)
        const tab = activeTab(page)
        const root = tab.locator('.issue-widget')
        const panel = tab.locator('.issue-widget-panel')
        const calendar = panel.getByRole('group', { name: '期号日历 2027年8月' })
        const collapse = panel.getByRole('button', { name: '收起阅读小组件' })
        const lastDay = calendar.getByRole('button', { name: '2027年8月31日，可读', exact: true })
        const scroller = tab.locator('.view-scroll')
        const backToTop = tab.locator('[aria-label="返回顶部"]')

        await expect(root).toHaveAttribute('data-expanded', 'true')
        await expect(calendar).toBeVisible()
        await expect(lastDay).toBeVisible()
        await expect(panel).toHaveCSS('overflow-y', 'auto')

        if (mode === 'both') await expect(panel.locator('.issue-clock-wabi-zone')).toContainText('America/North_Dakota/New_Salem')
        await scroller.evaluate(node => { node.scrollTop = 820 })
        await expect(backToTop).toHaveAttribute('data-visible', 'true')
        const geometry = () => panel.evaluate(node => {
          const box = node.getBoundingClientRect()
          const grid = node.querySelector('.issue-calendar-grid')!.getBoundingClientRect()
          return {
            gutter: node.offsetWidth - node.clientWidth - 2,
            overflow: node.scrollHeight - node.clientHeight,
            width: grid.width,
            rightGap: box.right - grid.right,
            leftGap: grid.left - box.left,
            clearance: node.closest('.reading-stage')!.parentElement!.querySelector('.reader-back-to-top')!.getBoundingClientRect().top - box.bottom
          }
        })
        const initial = await geometry()
        expect(initial.gutter).toBe(4)
        expect(initial.width).toBe(194)
        expect(initial.rightGap).toBe(initial.leftGap)
        expect(initial.rightGap).toBe(15)
        await expect(backToTop).toBeInViewport({ ratio: 1 })
        expect(initial.clearance).toBeGreaterThan(6)
        expect(initial.overflow).toBeGreaterThan(0)
        const top = () => panel.evaluate(node => node.scrollTop)
        const thumb = () => panel.evaluate(node => getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor)
        await page.mouse.move(10, 10)
        const idle = await thumb()
        await panel.hover()
        await expect.poll(thumb).not.toBe(idle)
        const active = await thumb()
        await page.mouse.wheel(0, 800)
        await expect.poll(top).toBe(initial.overflow)
        await page.mouse.move(10, 10)
        expect(await thumb()).toBe(active)
        await expect.poll(thumb).toBe(idle)
        await panel.hover()
        await page.mouse.wheel(0, -800)
        await expect.poll(top).toBe(0)
        await page.mouse.move(10, 10)
        await expect.poll(thumb).toBe(idle)
        await collapse.focus()
        expect(await thumb()).toBe(active)

        const prev = panel.getByRole('button', { name: '上个月' })
        const next = panel.getByRole('button', { name: '下个月' })
        const days = ['2日，今天，可读，当前期号', '8日，可读', '30日，可读'].map(label =>
          calendar.getByRole('button', { name: '2027年8月' + label, exact: true }))
        const order = [collapse, prev, next, ...days, lastDay]
        for (const key of ['Tab', 'Shift+Tab']) {
          const path = key === 'Tab' ? order.slice(1) : order.slice(0, -1).reverse()
          for (const control of path) {
            await page.keyboard.press(key)
            await expect(control).toBeFocused()
            const frame = await control.evaluate(node => {
              const box = node.getBoundingClientRect()
              const surface = node.closest('.issue-widget-panel')!
              const area = surface.getBoundingClientRect()
              const style = getComputedStyle(node)
              const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
              const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
              return {
                name: node.ariaLabel, visible: node.matches(':focus-visible'), outline: style.outlineStyle,
                fits: box.left - ring >= area.left + surface.clientLeft && box.top - ring >= area.top + surface.clientTop &&
                  box.right + ring <= area.left + surface.clientLeft + surface.clientWidth &&
                  box.bottom + ring <= area.top + surface.clientTop + surface.clientHeight,
                hit: node.contains(hit)
              }
            })
            expect(frame, frame.name ?? key).toMatchObject({ visible: true, outline: 'solid', fits: true, hit: true })
          }
          if (key === 'Tab') expect(await top()).toBeGreaterThan(0)
        }
        expect(await top()).toBe(0)
        expect(await scroller.evaluate(node => node.scrollTop)).toBe(820)
        const columns = () => panel.locator('.issue-calendar-weekday').evaluateAll(nodes => nodes.map(node => {
          const box = node.getBoundingClientRect()
          return box.left + box.width / 2
        }))
        const before = await columns()
        const six = await calendar.locator('.issue-calendar-grid').boundingBox()
        for (const [steps, month, rows] of [[6, '2027年2月', 4], [2, '2026年12月', 5]] as const) {
          for (let i = 0; i < steps; i++) await prev.click()
          const group = panel.getByRole('group', { name: '期号日历 ' + month })
          await expect(group).toBeVisible()
          expect(await columns()).toEqual(before)
          const grid = await group.locator('.issue-calendar-grid').boundingBox()
          expect(six!.height - grid!.height).toBe((6 - rows) * 30)
        }
        await next.focus()
        await panel.hover()
        await page.mouse.wheel(0, 800)
        await expect.poll(top).toBeGreaterThan(0)
        await page.keyboard.press('Escape')
        const capsule = tab.getByRole('button', { name: '展开阅读小组件' })
        await expect(capsule).toBeFocused()
        await expect(capsule).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
        await expect(tab.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
        await expect(panel).toHaveAttribute('inert', '')
        await page.keyboard.press('Enter')
        await expect(collapse).toBeFocused()
        await expect(capsule).toHaveCount(0)
        await expect(panel.getByRole('group', { name: '期号日历 2026年12月' })).toBeVisible()
        expect(await top()).toBe(0)
        await collapse.hover()
        await page.mouse.down()
        await page.mouse.up()
        await expect(capsule).toBeFocused()
        expect(await capsule.evaluate(node => getComputedStyle(node).outlineColor)).toBe('rgba(0, 0, 0, 0)')
        await page.mouse.move(10, 10)
        await expect(capsule).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
        await capsule.click()
        expect(await scroller.evaluate(node => node.scrollTop)).toBe(820)
        await backToTop.click({ trial: true })
        await page.setViewportSize({ width: 1500, height: 760 })
        await expect.poll(async () => (await geometry()).overflow).toBe(0)
        expect(await columns()).toEqual(before)
        expect(await scroller.evaluate(node => node.scrollTop)).toBe(820)
        await backToTop.click()
        await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBe(0)
      })
    }
  }
})
