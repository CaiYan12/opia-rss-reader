import { test, expect } from '@playwright/test'
import { activeTab, loadApp, openFirstArticle } from './setup'
import { getPlatformFontsForSelector } from './platform-fonts'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { juyaArticle } from './helpers'

for (const side of ['light', 'dark'] as const) {
  for (const mode of ['both', 'calendar', 'clock', 'missing'] as const) {
    test('Wabi slip ' + side + ' ' + mode, async ({ page }, info) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 1560, height: 900 })
      await page.clock.setFixedTime(new Date('2026-08-28T08:08:05'))
      const external: string[] = []
      const missing = mode === 'missing'
      const plates: string[] = []
      let fontRequested = false
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      const { clock, calendar } = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'wabi', {
        articles: ['2026-08-28', '2026-08-27'].map(date => juyaArticle({
          guid: 'https://daily.juya.uk/issues/' + date + '/',
          title: date,
          link: 'https://daily.juya.uk/issues/' + date + '/',
          pubDate: date + 'T01:31:42.000Z',
          contentHtml: juyaArticle().contentHtml.replace(/<img[^>]*>/g, '').replaceAll('2026-08-28', date)
        })),
        settings: {
          themeMode: side, juyaLightStyleId: 'wabi', juyaDarkStyleId: 'wabi', issueWidgetExpanded: true,
          readingWidgets: {
            enabled: true,
            clock: { ...clock, enabled: mode !== 'calendar', showSeconds: true },
            calendar: { ...calendar, enabled: mode !== 'clock', initialMonth: 'issue' }
          }
        }
      })
      await page.route('**/*', async route => {
        const url = new URL(route.request().url())
        if (/^https?:/.test(url.protocol) && !['localhost', '127.0.0.1'].includes(url.hostname)) {
          external.push(url.href)
          return route.abort()
        }
        if (url.pathname.includes('SourceSerif4-latin')) {
          fontRequested = true
          await gate
        }
        if (/kozo|sumi/.test(url.pathname)) plates.push(url.pathname)
        if (missing && /kozo|sumi|porous/.test(url.pathname)) return route.abort()
        return route.continue()
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      await expect(reader.locator('.juya-root[data-juya-variant="wabi-' + side + '"]')).toBeVisible()
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(mode === 'calendar' ? 0 : 1)
      const day = panel.locator('button[aria-pressed="true"]')
      const target = mode === 'clock' ? panel.getByRole('button', { name: '收起阅读小组件' }) : day
      await page.keyboard.press('Tab')
      await target.focus()
      await expect(target).toBeFocused()
      await expect(target).toHaveCSS('outline-style', 'solid')
      const before = await panel.boundingBox()
      const cell = await target.boundingBox()
      await expect.poll(() => fontRequested).toBe(true)
      await expect.poll(() => plates.length).toBeGreaterThan(0)
      expect(plates.every(path => path.includes(side === 'light' ? 'kozo' : 'sumi'))).toBe(true)
      // Playwright 截图会等待字体，CDP 能在请求挂起时记录真实回退画面。
      const session = await page.context().newCDPSession(page)
      const fallback = await session.send('Page.captureScreenshot')
      await session.detach()
      await info.attach('fallback', { body: Buffer.from(fallback.data, 'base64'), contentType: 'image/png' })
      if (missing) {
        await panel.getByRole('button', { name: /8月27日/ }).press('Enter')
        await expect(day).toHaveAccessibleName(/8月27日/)
      }
      release()
      await page.evaluate(async () => { await document.fonts.ready })
      expect(await panel.boundingBox()).toEqual(before)
      if (!missing) expect(await target.boundingBox()).toEqual(cell)
      const digits = mode === 'clock' ? '.issue-clock-wabi-aux' : '.issue-calendar-day[aria-pressed="true"]'
      const fonts = await getPlatformFontsForSelector(page, digits)
      expect(fonts.some(f => f.isCustomFont && f.glyphCount && f.familyName === 'Source Serif 4')).toBeTruthy()
      if (!missing) await expect(target).toBeFocused()
      await page.screenshot({ path: info.outputPath('panel.png') })
      await panel.getByRole('button', { name: '收起阅读小组件' }).click()
      await expect(reader.getByRole('button', { name: /展开阅读小组件/ })).toBeVisible()
      await page.mouse.move(0, 0)
      await page.screenshot({ path: info.outputPath('capsule.png') })
      expect(external).toEqual([])
    })
  }
}
import { test, expect } from '@playwright/test'
import { activeTab, loadApp, openFirstArticle } from './setup'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { juyaArticle } from './helpers'
for(const side of ['light','dark'] as const)for(const mode of ['both','calendar','clock'] as const)for(const open of [true,false]){
 test('12 基本画面 '+side+' '+mode+' '+(open?'panel':'capsule'),async({page},info)=>{
  await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:1560,height:900});await page.clock.setFixedTime(new Date('2026-08-28T08:08:05'))
  const {clock,calendar}=DEFAULT_SETTINGS.readingWidgets
  await loadApp(page,'wabi',{articles:[juyaArticle({contentHtml:juyaArticle().contentHtml.replace(/<img[^>]*>/g,'')})],settings:{themeMode:side,juyaLightStyleId:'wabi',juyaDarkStyleId:'wabi',issueWidgetExpanded:open,readingWidgets:{enabled:true,clock:{...clock,enabled:mode!=='calendar'},calendar:{...calendar,enabled:mode!=='clock',initialMonth:'issue'}}}})
  await openFirstArticle(page)
  const reader=activeTab(page),root=reader.locator('.issue-widget[data-issue-widget-variant="wabi-'+side+'"]')
  await expect(root).toBeVisible();await expect(root).toHaveAttribute('data-expanded',open?'true':'false')
  if(open)await expect(root.locator('.issue-widget-panel')).toBeVisible()
  else await expect(root.getByRole('button',{name:'展开阅读小组件'})).toBeVisible()
  await expect.poll(()=>page.evaluate(()=>document.fonts.ready.then(()=>true))).toBe(true)
  const b=await root.boundingBox(),r=await root.locator('.wabi-stock').boundingBox()
  expect(r).toMatchObject({width:b!.width,height:b!.height})
  if(mode!=='clock')expect(await root.getByRole('group',{name:/期号日历/}).count()).toBe(1)
  const path=info.outputPath('frame.png');await page.screenshot({path});const png=await import('node:fs/promises').then(fs=>fs.readFile(path));await info.attach('verified-layout-'+side+'-'+mode+'-'+open,{body:png,contentType:'image/png'})
 })
}

