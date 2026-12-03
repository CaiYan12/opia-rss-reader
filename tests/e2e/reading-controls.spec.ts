import { expect, test } from '@playwright/test'
import { juyaArticle } from './helpers'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'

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
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: false }))
  })
  await expect(capsule).toBeVisible()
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
