import { test, expect } from '@playwright/test'
import { activeTab, loadApp, openFirstArticle } from './setup'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { juyaArticle } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1560, height: 900 })
  await page.clock.setFixedTime(new Date('2026-08-28T08:58:59'))
  const { clock, calendar } = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'wabi', {
    articles: ['2026-08-28', '2026-08-27', '2026-08-25', '2026-05-01'].map(date => juyaArticle({
      guid: 'https://daily.juya.uk/issues/' + (date.endsWith('25') ? '2026-08-28' : date) + '/',
      title: date,
      link: 'https://daily.juya.uk/issues/' + date + '/',
      pubDate: date + 'T01:31:42.000Z',
      contentHtml: juyaArticle().contentHtml.replace(/<img[^>]*>/g, '').replaceAll('2026-08-28', date)
    })),
    settings: {
      juyaLightStyleId: 'wabi', juyaDarkStyleId: 'wabi', issueWidgetExpanded: true,
      readingWidgets: {
        enabled: true,
        clock: { ...clock, enabled: true, hourCycle: '24h', showSeconds: true },
        calendar: { ...calendar, enabled: true, initialMonth: 'issue' }
      }
    }
  })
  await openFirstArticle(page)
  await expect(activeTab(page).getByRole('button', { name: '收起阅读小组件' })).toBeVisible()
})

test('纸签从右上角收放，反向接续并随减少动效立即停止', async ({ page }) => {
  const reader = activeTab(page)
  const fold = reader.getByRole('button', { name: '收起阅读小组件' })
  const open = reader.getByRole('button', { name: '展开阅读小组件' })
  const paper = reader.locator('.wabi-stock')
  const sample = () => paper.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return [rect.right, rect.top, rect.width, rect.height]
  })
  await paper.evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)))
  const start = await sample()
  await fold.click()
  await expect(open).toBeFocused()
  const middle = await paper.evaluate(node => {
    for (const motion of node.getAnimations()) {
      if (motion.effect?.getTiming().duration !== 220) continue
      motion.pause()
      motion.currentTime = 110
    }
    const rect = node.getBoundingClientRect()
    return [rect.right, rect.top, rect.width, rect.height]
  })
  expect(middle.slice(0, 2)).toEqual(start.slice(0, 2))
  expect(middle[2]).toBeGreaterThan(88)
  await expect(paper.locator('.flecks')).toHaveCSS('height', '32px')
  expect(middle[3]).toBeLessThan(start[3])
  await open.press('Enter')
  const reversed = await paper.evaluate(node => {
    for (const motion of node.getAnimations()) motion.currentTime = 0
    return node.getBoundingClientRect().width
  })
  expect(reversed).toBeCloseTo(middle[2], 0)
  await expect(fold).toBeFocused()
  await expect(reader.locator('.issue-widget-panel')).toHaveCSS('transform', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(sample).toEqual(start)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await fold.press('Escape')
  await expect(open).toBeFocused()
  await expect.poll(sample).toEqual([...start.slice(0, 2), 88, 32])
  await open.press('Enter')
  expect(await paper.evaluate(node => node.getAnimations().map(a => a.effect?.getTiming().duration))).toContain(300)
  await expect.poll(sample).toEqual(start)
  await expect(fold).toBeFocused()
  expect(await page.evaluate(async () => (await window.opia.settingsGet()).issueWidgetExpanded)).toBe(true)
})

test('连续翻月保留最新方向和版画，减少动效清除旧位移', async ({ page }) => {
  const reader = activeTab(page)
  const prev = reader.getByRole('button', { name: '上个月' })
  const next = reader.getByRole('button', { name: '下个月' })
  const grid = reader.locator('.issue-calendar-grid')
  await prev.click()
  const frames = await grid.evaluate(node => node.getAnimations().map(animation => ({
    duration: animation.effect?.getTiming().duration,
    start: (animation.effect as KeyframeEffect).getKeyframes()[0].transform
  })))
  expect(frames).toContainEqual({ duration: 210, start: 'translateX(-6px)' })
  await prev.press('Enter')
  const offset = (time: number) => grid.evaluate((node, time) => {
    const motion = node.getAnimations()[0]
    motion.playbackRate = 0
    motion.currentTime = time
    return new DOMMatrix(getComputedStyle(node).transform).m41
  }, time)
  const mid = await offset(105)
  expect(mid).toBeGreaterThan(-6)
  expect(mid).toBeLessThan(0)
  await next.press('Enter')
  expect(await offset(0)).toBeCloseTo(mid, 2)
  await expect(reader.getByRole('group', { name: /期号日历 2026年7月/ })).toBeVisible()
  expect(await reader.locator('.month-cut').evaluate(node =>
    node.getAnimations({ subtree: true }).map(a => a.effect?.getTiming().duration)
  )).toEqual(expect.arrayContaining([180, 212]))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(grid).toHaveCSS('transform', 'none')
  await expect(reader.locator('.month-cut .motif')).toHaveCSS('fill-opacity', '1')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await prev.press('Enter')
  await next.press('Enter')
  await expect(next).toBeFocused()
  await expect(grid).toHaveCSS('transform', 'none')
  await expect(reader.getByRole('group', { name: /期号日历 2026年7月/ })).toBeVisible()
})
test('跨分钟与整点只换印变化字位，秒与胶囊直接更新', async ({ page }) => {
  const reader = activeTab(page)
  const tick = async (time: string) => {
    await page.clock.setFixedTime(new Date((time === '00:00:00' ? '2026-08-29T' : '2026-08-28T') + time))
    return reader.evaluate(async node => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(requestAnimationFrame)
      return [...node.querySelectorAll('.issue-clock-wabi-time svg')].flatMap((svg, index) =>
        svg.getAnimations().map(a => [index, a.effect?.getTiming().duration]))
    })
  }
  expect(await tick('01:11:00')).toEqual([[1, 140], [3, 140], [4, 140]])
  expect(await tick('11:10:00')).toEqual([[0, 140], [4, 140]])
  await tick('08:58:59')
  expect(await tick('08:59:00')).toEqual([[4, 140]])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await tick('08:59:59')).toEqual([])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await tick('09:00:00')).toEqual([[1, 140], [3, 140], [4, 140]])
  await expect(reader.locator('.issue-clock-wabi-aux')).toContainText('00')
  await tick('23:59:59')
  expect(await tick('00:00:00')).toEqual([[0, 140], [1, 140], [3, 140], [4, 140]])
  await reader.getByRole('button', { name: '收起阅读小组件' }).click()
  await tick('09:01:00')
  const time = reader.locator('.issue-clock-wabi-capsule-time')
  await expect(time).toHaveAttribute('title', /09:01/)
  expect(await time.locator('.issue-clock-wabi-figures').evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0)
})

test('陶印按压、移出与失败不误选，成功后保持焦点', async ({ page }) => {
  const reader = activeTab(page)
  const day = reader.getByRole('button', { name: /8月27日/ })
  const failed = reader.getByRole('button', { name: /8月25日/ })
  const stamp = day.locator('.issue-calendar-day-stamp')
  await day.hover()
  await expect(stamp).toHaveCSS('opacity', '0.32')
  await expect(reader.locator('.wabi-stock .flecks')).toHaveCSS('opacity', '0.88')
  await page.mouse.down()
  expect(await stamp.evaluate(node => node.getAnimations().map(a => a.effect?.getTiming().duration))).toContain(150)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(stamp).toHaveCSS('opacity', '0.72')
  await expect(stamp).toHaveCSS('transform', 'none')
  expect(await reader.locator('.wabi-stock .flecks').evaluate(node => node.getAnimations().length)).toBe(0)
  await page.mouse.move(10, 10)
  await page.mouse.up()
  await expect(stamp).toHaveCSS('opacity', '0')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await failed.press('Enter')
  await expect(failed).toBeFocused()
  await expect(failed).toHaveAttribute('aria-pressed', 'false')
  await expect(reader.getByRole('button', { name: /8月28日/ })).toHaveAttribute('aria-pressed', 'true')
  await day.click()
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await expect(stamp).toHaveCSS('opacity', '1')
  await expect(day).toBeFocused()
})
