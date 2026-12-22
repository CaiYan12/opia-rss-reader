import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'
import { juyaArticle } from './helpers'
import { getPlatformFontsForSelector } from './platform-fonts'
import { DEFAULT_SETTINGS } from '../../src/shared/types'

type Side = 'light' | 'dark'
function currentCandidate(): { commit: string; testedFilesDirty: boolean } {
  const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim()
  return {
    commit: git('rev-parse', 'HEAD'),
    testedFilesDirty: Boolean(git('status', '--porcelain', '--',
      'src/renderer/components/IssueWidget.tsx', 'src/renderer/components/IssueClock.tsx',
      'src/renderer/components/IssueCalendar.tsx', 'src/renderer/components/WabiMonth.tsx',
      'src/renderer/juya/juya.css', 'tests/e2e/wabi-reading-craft.spec.ts'))
  }
}
const REAL_FIXTURE = join(process.cwd(), 'tests', 'fixtures', 'juya-content.html')
const SYNTHETIC_FIXTURE = join(process.cwd(), 'tests', 'e2e', 'fixtures', 'juya-content.synthetic.html')

function getFixtureFingerprint(): { path: string; sha256: string } {
  const path = existsSync(REAL_FIXTURE) ? REAL_FIXTURE : SYNTHETIC_FIXTURE
  return { path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }
}

async function routeFixtureImages(page: Page): Promise<void> {
  await page.route('https://assets.example.com/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const palette = ['#b99872', '#89947b', '#8d7770', '#bfaa8e', '#737f78']
    const paletteIndex = [...path].reduce((sum, char) => sum + char.charCodeAt(0), 0) % palette.length
    const fill = palette[paletteIndex]
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="${fill}"/><path d="M0 270 C110 226 180 310 300 248 S500 288 640 220 V360 H0Z" fill="#37332b" fill-opacity=".22"/><path d="M0 294 C130 265 216 327 348 281 S520 313 640 270" fill="none" stroke="#f3f0e8" stroke-opacity=".45" stroke-width="3"/></svg>`
    })
  })
}

async function loadWabiReader(
  page: Page,
  side: Side,
  zoom: number,
  articleOverride: { title?: string; pubDate?: string; contentHtml?: string } = {},
  clockOnly?: { hourCycle: '12h' | '24h'; showSeconds: boolean; showZone: boolean }
): Promise<void> {
  await loadApp(page, 'wabi')
  await routeFixtureImages(page)
  await page.addInitScript(
    ({ selectedSide, selectedZoom, articleOverride, clockOnly }) => {
      const data = (window as unknown as {
        __stubData: {
          settings: {
            themeMode: string
            juyaLightStyleId: string
            juyaDarkStyleId: string
            uiZoom: number
          }
          articles: Array<{ title: string; pubDate: string; contentHtml: string }>
        }
      }).__stubData
      data.settings.themeMode = selectedSide
      data.settings.juyaLightStyleId = 'wabi'
      data.settings.juyaDarkStyleId = 'wabi'
      data.settings.uiZoom = selectedZoom
      if (clockOnly) Object.assign(data.settings, {
        readingWidgets: {
          enabled: true, clock: { enabled: true, ...clockOnly },
          calendar: { enabled: false, initialMonth: 'issue', weekStartsOn: 'sunday' }
        }
      })
      if (Object.keys(articleOverride).length > 0) {
        data.articles[0] = { ...data.articles[0], ...articleOverride }
      }
    },
    { selectedSide: side, selectedZoom: zoom, articleOverride, clockOnly }
  )
  await page.reload()
  await page.getByRole('banner').getByTitle('设置').waitFor({ state: 'visible' })
  await openFirstArticle(page)
  await page.evaluate(() => document.fonts.ready.then(() => true))
  await page.mouse.move(0, 0)
  await expect(activeTab(page).locator(`.juya-root[data-juya-variant="wabi-${side}"]`)).toBeVisible()
}

async function saveScreenEvidence(page: Page, side: Side, width: number, zoom: number): Promise<Array<{ familyName: string; glyphCount: number; isCustomFont: boolean }>> {
  const phase = process.env.WABI_EVIDENCE_PHASE ?? 'run'
  const evidenceDir = join(process.cwd(), 'out', 'wabi-art-implementation-2026-10-24', '64', phase)
  mkdirSync(evidenceDir, { recursive: true })
  const path = join(evidenceDir, `reader-${side}-${width}-${Math.round(zoom * 100)}.png`)
  await page.screenshot({ path, fullPage: false })

  const root = activeTab(page).locator('.juya-root')
  const facts = await root.evaluate((element) => {
    const bounds = (node: Element | null) => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom }
    }
    const header = element.querySelector('.juya-masthead')
    const title = header?.querySelector('h1') ?? null
    const date = header?.querySelector('time') ?? null
    const scroller = element.closest('.view-scroll')
    return {
      variant: element.getAttribute('data-juya-variant'),
      heading: title?.textContent ?? null,
      date: date?.textContent ?? null,
      dateTime: date?.getAttribute('datetime') ?? null,
      header: bounds(header),
      title: bounds(title),
      dateBounds: bounds(date),
      fontFamily: title ? getComputedStyle(title).fontFamily : null,
      scrollWidth: scroller?.scrollWidth ?? null,
      clientWidth: scroller?.clientWidth ?? null
    }
  })
  const renderedTitleFonts = (await getPlatformFontsForSelector(page, '.wabi-reading-craft-title')).map(
    ({ familyName, glyphCount, isCustomFont }) => ({ familyName, glyphCount, isCustomFont })
  )
  console.log(`[wabi reading title fonts] ${JSON.stringify({ side, width, zoom, renderedTitleFonts })}`)
  writeFileSync(
    join(evidenceDir, `reader-${side}-${width}-${Math.round(zoom * 100)}.json`),
    JSON.stringify({ path, fixture: getFixtureFingerprint(), imageRoute: 'assets.example.com -> deterministic SVG by URL path', facts, renderedTitleFonts }, null, 2),
    'utf8'
  )
  return renderedTitleFonts
}

for (const side of ['light', 'dark'] as const) {
  for (const sample of [
    { width: 1280, height: 900, zoom: 1, label: 'wide' },
    { width: 560, height: 800, zoom: 1.2, label: 'narrow-120' }
  ]) {
    test(`wabi ${side} reader craft masthead composes correctly at ${sample.label}`, async ({ page }) => {
      await page.setViewportSize({ width: sample.width, height: sample.height })
      await loadWabiReader(page, side, sample.zoom)
      const root = activeTab(page).locator('.juya-root')
      const renderedTitleFonts = await saveScreenEvidence(page, side, sample.width, sample.zoom)

      await expect(root).toHaveClass(/wabi-reading-craft/)
      const masthead = root.locator('.wabi-reading-craft-masthead')
      await expect(masthead).toBeVisible()
      await expect(masthead.locator('h1')).toHaveCount(1)
      await expect(masthead.locator('h1')).toHaveText('AI 早报 2026-08-28')
      const titleStyle = await masthead.locator('h1').evaluate((element) => {
        const style = getComputedStyle(element)
        return { family: style.fontFamily, fontSize: Number.parseFloat(style.fontSize), fontWeight: style.fontWeight }
      })
      expect(titleStyle.family).toContain('华文行楷')
      expect(titleStyle.fontSize).toBeGreaterThan(sample.width === 1280 ? 50 : 30)
      expect(titleStyle.fontWeight).toBe('400')
      expect(renderedTitleFonts.some((font) => font.glyphCount > 0)).toBe(true)

      const date = masthead.locator('time.wabi-reading-craft-date')
      await expect(date).toHaveAttribute('datetime', '2026-08-28T01:31:42.000Z')
      await expect(date).toHaveText('2026年8月28日')
      const geometry = await masthead.evaluate((element) => {
        const title = element.querySelector('h1')!
        const date = element.querySelector('time')!
        const titleBox = title.getBoundingClientRect()
        const dateBox = date.getBoundingClientRect()
        const headerBox = element.getBoundingClientRect()
        const style = getComputedStyle(date)
        const range = document.createRange()
        range.selectNodeContents(title)
        return {
          titleRight: titleBox.right,
          dateLeft: dateBox.left,
          dateRight: dateBox.right,
          headerLeft: headerBox.left,
          headerRight: headerBox.right,
          textRects: [...range.getClientRects()].map((rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })),
          writingMode: style.writingMode,
          scrollWidth: (title as HTMLElement).scrollWidth,
          clientWidth: (title as HTMLElement).clientWidth
        }
      })
      expect(geometry.dateLeft).toBeGreaterThan(geometry.titleRight - 1)
      expect(geometry.dateRight).toBeLessThanOrEqual(geometry.headerRight + 1)
      expect(geometry.textRects.length).toBeGreaterThan(0)
      expect(geometry.textRects.every((rect) => rect.left >= geometry.headerLeft - 1 && rect.right <= geometry.dateLeft + 1)).toBe(true)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1)
      expect(geometry.writingMode).toBe('vertical-rl')
      await expect(masthead.locator('.wabi-reading-craft-rubbing[aria-hidden="true"]')).toBeVisible()
      await expect(masthead.locator('svg[tabindex]')).toHaveCount(0)
      expect(await masthead.locator('.wabi-reading-craft-rubbing').evaluate((node) => getComputedStyle(node).pointerEvents)).toBe('none')
      expect(await root.locator('.juya-entry p:not(.juya-links-label)').first().evaluate((node) => {
        const style = getComputedStyle(node)
        return { fontSize: style.fontSize, lineHeight: Number.parseFloat(style.lineHeight) / Number.parseFloat(style.fontSize) }
      })).toEqual({ fontSize: '16px', lineHeight: 1.85 })
    })
  }
}

test('wabi reader falls back to the article title and omits unavailable dates and numbers', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await loadWabiReader(page, 'light', 1, {
    title: 'Article title fallback',
    pubDate: 'not-a-date',
    contentHtml: '<div><h2>Section without a number</h2><h3>Entry without an index</h3><p>Readable body text remains.</p></div>'
  })

  const root = activeTab(page).locator('.juya-root')
  await expect(root).toHaveClass(/wabi-reading-craft/)
  await expect(root.locator('.wabi-reading-craft-title')).toHaveText('Article title fallback')
  await expect(root.locator('.wabi-reading-craft-date')).toHaveCount(0)
  await expect(root.locator('.juya-index')).toHaveCount(0)
  await expect(root.locator('p').filter({ hasText: 'Readable body text remains.' })).toBeVisible()
})

test('wabi display title remains readable when both handwritten font names are unavailable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await loadWabiReader(page, 'light', 1)
  const title = activeTab(page).locator('.wabi-reading-craft-title')
  await title.evaluate((element) => {
    ;(element as HTMLElement).style.fontFamily =
      '"__MissingWabiHandwriting__", "__MissingSTXingkai__", "KaiTi", "楷体", "Noto Serif SC", serif'
  })
  await page.evaluate(() => document.fonts.ready.then(() => true))

  const renderedFonts = (await getPlatformFontsForSelector(page, '.wabi-reading-craft-title')).map(
    ({ familyName, glyphCount, isCustomFont }) => ({ familyName, glyphCount, isCustomFont })
  )
  const declaredFallback = await title.evaluate((element) => getComputedStyle(element).fontFamily)
  // 回退链的实际命中随环境字体集而变：本机（中文语言包）命中 KaiTi/楷体，CI 的 Windows runner
  // 实测命中 SimSun（2026-10-25 取证：fonts.check 对系统族按注册名恒真、不反映字形覆盖，不可作探测）。
  // 命名族命中不做断言——本测试的契约是「手写字体缺席时标题仍可读」，由「字形已渲染」保证；
  // 实际命中族记入证据 JSON 与控制台留痕，供环境差异排查。
  const evidenceDir = join(process.cwd(), 'out', 'wabi-art-implementation-2026-10-24', '64', 'verify')
  mkdirSync(evidenceDir, { recursive: true })
  writeFileSync(
    join(evidenceDir, 'font-fallback.json'),
    JSON.stringify({ declaredFallback, renderedFonts }, null, 2),
    'utf8'
  )
  console.log(`[wabi display fallback fonts] ${JSON.stringify({ declaredFallback, renderedFonts })}`)

  expect(renderedFonts.some((font) => font.glyphCount > 0)).toBe(true)
})

test('wabi reader wraps a long issue heading beside its vertical date at 120% zoom', async ({ page }) => {
  const longHeading = `秋日器物与和纸：${'UnbrokenWabiCraft'.repeat(4)}工艺封面长标题折行样本`
  await page.setViewportSize({ width: 480, height: 780 })
  await loadWabiReader(page, 'dark', 1.2, {
    pubDate: '2026-08-28T01:31:42.000Z',
    contentHtml: `<div><h1>${longHeading}</h1><h2>长标题栏目</h2><h3>正文条目</h3><p>正文在刊头之后继续沿同一轴线阅读。</p></div>`
  })

  const root = activeTab(page).locator('.juya-root')
  const masthead = root.locator('.wabi-reading-craft-masthead')
  const title = masthead.locator('.wabi-reading-craft-title')
  const date = masthead.locator('.wabi-reading-craft-date')
  await expect(title).toHaveText(longHeading)
  await expect(date).toHaveText('2026年8月28日')
  const renderedTitleFonts = await saveScreenEvidence(page, 'dark', 480, 1.2)
  expect(renderedTitleFonts.some((font) => font.glyphCount > 0)).toBe(true)

  const geometry = await masthead.evaluate((element) => {
    const title = element.querySelector('h1')!
    const date = element.querySelector('time')!
    const titleBox = title.getBoundingClientRect()
    const dateBox = date.getBoundingClientRect()
    const headerBox = element.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(title)
    const textRects = [...range.getClientRects()].map((rect) => ({ left: rect.left, right: rect.right }))
    const scroller = element.closest('.juya-root')?.closest('.view-scroll') as HTMLElement | null
    return {
      titleTextRects: textRects,
      titleRight: titleBox.right,
      dateLeft: dateBox.left,
      dateRight: dateBox.right,
      headerLeft: headerBox.left,
      headerRight: headerBox.right,
      scrollWidth: scroller?.scrollWidth ?? 0,
      clientWidth: scroller?.clientWidth ?? 0
    }
  })
  expect(geometry.titleTextRects.length).toBeGreaterThan(1)
  expect(
    geometry.titleTextRects.every((rect) => rect.left >= geometry.headerLeft - 1 && rect.right <= geometry.dateLeft + 1)
  ).toBe(true)
  expect(geometry.dateRight).toBeLessThanOrEqual(geometry.headerRight + 1)
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1)
})

for (const side of ['light', 'dark'] as const) {
  test(`wabi ${side} page materials preserve keyboard link focus`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await loadWabiReader(page, side, 1)
    const root = activeTab(page).locator('.juya-root')
    const firstLink = root.locator('.juya-overview a').first()
    await firstLink.focus()
    await page.keyboard.press('Tab')

    const expectedOutlineColor = side === 'light' ? 'rgb(165, 101, 74)' : 'rgb(201, 154, 125)'
    const focusProbe = {
      variant: `wabi-${side}`,
      expectedColor: expectedOutlineColor
    }
    const focusState = await page.evaluate((variant) => {
      const active = document.activeElement
      const root = active?.closest('.juya-root')
      const style = active ? getComputedStyle(active) : null
      return {
        variant: root?.getAttribute('data-juya-variant') ?? null,
        activeTag: active?.tagName ?? null,
        activeHref: active instanceof HTMLAnchorElement ? active.getAttribute('href') : null,
        activeText: active?.textContent ?? null,
        activeInsideRoot: Boolean(root && active && root.contains(active)),
        focusVisible: Boolean(active?.matches(':focus-visible')),
        focusToken: root ? getComputedStyle(root).getPropertyValue('--jy-focus').trim() : null,
        outlineColor: style?.outlineColor ?? null,
        outlineWidth: style?.outlineWidth ?? null,
        outlineStyle: style?.outlineStyle ?? null
      }
    }, focusProbe.variant)
    console.log(`[wabi keyboard focus state] ${JSON.stringify({ side, focusState })}`)
    const resolvedFocusIsStable = ({ variant, expectedColor }: typeof focusProbe) => {
      const active = document.activeElement
      const root = active?.closest('.juya-root')
      return Boolean(
        root &&
          root.getAttribute('data-juya-variant') === variant &&
          root.classList.contains('wabi-reading-craft') &&
        active &&
          root.contains(active) &&
          active instanceof HTMLAnchorElement &&
          active.matches(':focus-visible') &&
          getComputedStyle(active).outlineColor === expectedColor
      )
    }
    await page.waitForFunction(resolvedFocusIsStable, focusProbe, { timeout: 5000 })
    await page.waitForFunction(resolvedFocusIsStable, focusProbe, { timeout: 5000 })

    const focusedLink = root.locator('.juya-overview a:focus-visible').first()
    await expect(focusedLink).toBeVisible()
    const focusFacts = await focusedLink.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        outlineColor: style.outlineColor,
        // 外链图标链接的命中点是内部 svg/path：只要仍在链接内，点击就会激活该链接
        hitTargetIsLink: hit === element || (hit !== null && element.contains(hit))
      }
    })
    console.log(`[wabi keyboard focus settled] ${JSON.stringify({ side, focusFacts })}`)
    expect(focusFacts).toEqual({
      outlineStyle: 'solid',
      outlineWidth: '2px',
      outlineOffset: '2px',
      outlineColor: expectedOutlineColor,
      hitTargetIsLink: true
    })
  })
}

for (const side of ['light', 'dark'] as const) {
  test('Wabi entry ' + side, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 960 })
    await loadWabiReader(page, side, 1)
    const tab = activeTab(page)
    const widget = tab.locator('.issue-widget')
    await expect(widget).toHaveCSS('width', '224px', { timeout: 2000 })
    await expect(widget).toHaveCSS('top', '14px')
    await expect(widget).toHaveCSS('right', '12px')
    await expect(widget.locator('.issue-clock-wabi')).toHaveCount(1)
    await expect(widget.locator('.issue-clock-wabi-figures > svg')).toHaveCount(5)
    await expect(widget.locator('.issue-calendar-weekday')).toHaveCount(7)
    await expect(widget.locator('.issue-widget-panel')).toHaveCSS('transform', 'none')
    const clock = await widget.locator('.issue-clock').boundingBox()
    const month = await widget.locator('.issue-calendar-header').boundingBox()
    const dates = await widget.locator('.issue-calendar-grid').boundingBox()
    expect(month!.width).toBe(56)
    expect(month!.x - clock!.x - clock!.width).toBeCloseTo(6)
    expect(dates!.y).toBeGreaterThan(month!.y + month!.height)
    await page.screenshot({ path: '.scratch/wabi-reading-widgets/wabi01-' + side + '.png' })
    await widget.getByRole('button', {name:'收起阅读小组件'}).click()
    const expand = widget.getByRole('button', { name: '展开阅读小组件' })
    await expect(expand).toBeFocused()
    await expect(widget.getByRole('button', { name: '上个月' })).toHaveCount(0)
    await expand.press('Enter')
    await expect(widget.getByRole('button', {name:'上个月'})).toBeVisible()
  })
}

test('Wabi entry follows system theme and individual switches', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 })
  await loadApp(page, 'default', { settings: { themeMode: 'system', juyaLightStyleId: 'wabi', juyaDarkStyleId: 'off' } })
  await openFirstArticle(page)
  const tab = activeTab(page)
  const paper = tab.getByRole('group', { name: '阅读小组件', exact: true })
  const theme = (dark: boolean) => page.evaluate(value => {
    window.dispatchEvent(new CustomEvent('opia-test-system-theme', { detail: value }))
  }, dark)
  await expect(paper).toHaveCSS('grid-template-columns', / 56px$/)
  await theme(true)
  await expect(paper).toHaveCSS('display', 'block')
  await theme(false)
  await expect(paper).toHaveCSS('column-gap', '6px')
  for (const [name, clock, calendar] of [
    ['本地时钟', false, true], ['期号日历', false, false],
    ['本地时钟', true, false], ['期号日历', true, true],
    ['启用阅读小组件', false, false], ['启用阅读小组件', true, true]
  ] as const) {
    await openSettings(page)
    await page.getByRole('switch', { name, exact: true }).click()
    await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
    await expect(paper).toHaveCount(Number(clock || calendar))
    await expect(paper.locator('time')).toHaveCount(Number(clock))
    await expect(paper.getByRole('button', { name: '上个月' })).toHaveCount(Number(calendar))
  }
})

for (const scenario of ['broken', 'other'] as const) {
  test('Wabi entry fallback ' + scenario, async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 900 })
    await loadApp(page, scenario, { settings: { juyaLightStyleId: 'wabi' } })
    if (scenario === 'other') {
      await openFirstArticle(page)
      await expect(activeTab(page).locator('.juya-root')).toBeVisible()
      await page.getByTitle('新开主页标签').click()
      await page.getByTitle('切换订阅源').last().click()
      await page.locator('.menu-pop').getByText('其他源', { exact: true }).click()
      await page.getByText('其他源文章', { exact: true }).filter({ visible: true }).first().click()
    } else await openFirstArticle(page)
    const tab = activeTab(page)
    await expect(tab.locator('.article-content')).toBeVisible()
    const panel = tab.getByRole('group', { name: '阅读小组件', exact: true })
    if (scenario === 'broken') await expect(panel).toHaveCSS('display', 'block')
    else {
      await expect(tab.locator('.issue-widget')).toHaveCount(0)
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(tab.locator('.juya-root')).toBeVisible()
      await expect(panel).toHaveCSS('column-gap', '6px')
      await page.getByRole('button', { name: '其他源文章', exact: true }).click()
      await expect(tab.locator('.article-content')).toBeVisible()
      await expect(tab.locator('.issue-widget')).toHaveCount(0)
    }
  })
}

test('Wabi fit boundary and focus', async ({ page }) => {
  await loadWabiReader(page, 'light', 1)
  const tab = activeTab(page)
  const paper = tab.locator('.juya-issue')
  const room = () => paper.evaluate(el =>
    el.closest('.view-scroll')!.getBoundingClientRect().right - el.getBoundingClientRect().right)
  const resize = async (width: number) => page.setViewportSize({ width, height: 800 })
  const open = tab.getByRole('button', { name: '展开阅读小组件' })
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  await resize(1311)
  await expect.poll(room).toBe(251.5)
  await expect(open).toHaveAccessibleDescription(/\d{1,2}:\d{2}/)
  await expect(open).toHaveCSS('width', '88px')
  await expect(open).toHaveCSS('height', '32px')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(fold).toBeFocused()
  await expect.poll(() => fold.evaluate(el => el.matches(':focus-visible') &&
    getComputedStyle(el).outlineColor !== 'rgba(0, 0, 0, 0)')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await expect.poll(() => open.evaluate(el => el.matches(':focus-visible') &&
    getComputedStyle(el).outlineColor !== 'rgba(0, 0, 0, 0)')).toBe(true)
  await resize(1312)
  await expect.poll(room).toBe(252)
  await expect(fold).toBeFocused()
  const panel = tab.locator('.issue-widget-panel')
  await expect(panel).toHaveCSS('transform', 'none')
  const panelBox = await panel.boundingBox()
  const paperBox = await paper.boundingBox()
  const gap = panelBox && paperBox ? panelBox.x - (paperBox.x + paperBox.width) : -1
  expect(gap).toBeGreaterThanOrEqual(16)
})

test('Wabi fit observes stable panel even when folded', async ({ page }) => {
  await page.setViewportSize({ width: 1312, height: 800 })
  await loadWabiReader(page, 'light', 1)
  const fold = activeTab(page).getByRole('button', { name: '收起阅读小组件' })
  await expect(fold).toBeVisible()
  const panel = activeTab(page).locator('.issue-widget-panel')
  await expect(panel).toHaveCSS('transform', 'none')
  const style = await page.addStyleTag({ content: '.issue-widget-panel { width: 225px !important }' })
  await expect(activeTab(page).getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
  await expect(panel).toHaveCSS('visibility', 'hidden')
  expect(await panel.evaluate(el => el.offsetWidth)).toBe(225)
  await style.evaluate(el => el.remove())
  await expect(fold).toBeVisible()
  await expect(panel).toHaveCSS('transform', 'none')
  // A painted width below 224 must not lower the threshold during a transition.
  await panel.evaluate(el => {
    const animation = el.animate([{ transform: 'scale(0.96)' }, { transform: 'scale(1)' }], 1000)
    animation.pause()
    animation.currentTime = 500
  })
  expect(await panel.evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(224)
  await page.setViewportSize({ width: 1311, height: 800 })
  await expect(activeTab(page).getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
})

for (const deviceScaleFactor of [1, 1.75]) {
  test.describe('DPR ' + deviceScaleFactor, () => {
    test.use({ deviceScaleFactor })
    test('Wabi fit renderer zoom and overflow', async ({ page }) => {
      test.setTimeout(60000)
      mkdirSync('.scratch/wabi-reading-widgets', { recursive: true })
      const candidate = currentCandidate()
      const path = '.scratch/wabi-reading-widgets/wabi02-geometry-' + deviceScaleFactor + '.json'
      const evidence: Array<Record<string, unknown>> = []
      for (const zoom of [0.7, 0.95, 1, 1.15, 1.5]) {
        await loadWabiReader(page, 'light', zoom)
        const tab = activeTab(page)
        const paper = tab.locator('.juya-issue')
        const panel = tab.locator('.issue-widget-panel')
        for (const overflow of ['hidden', 'scroll']) {
          const style = await page.addStyleTag({ content:
            '.view-scroll { overflow-y: ' + overflow + ' !important }' })
          const facts = await paper.evaluate(el => {
            const view = el.closest('.view-scroll')!
            return {
              room: view.getBoundingClientRect().right - el.getBoundingClientRect().right,
              overflowY: getComputedStyle(view).overflowY,
              paperRight: el.getBoundingClientRect().right,
              scrollHeight: view.scrollHeight,
              clientHeight: view.clientHeight,
              dpr: devicePixelRatio
            }
          })
          const panelWidth = await panel.evaluate(el => el.offsetWidth)
          expect(panelWidth).toBe(224)
          expect(facts.dpr).toBe(deviceScaleFactor)
          expect(facts.overflowY).toBe(overflow)
          expect(facts.scrollHeight).toBeGreaterThan(facts.clientHeight)
          const fits = facts.room >= panelWidth + 28
          let gap: number | null = null
          if (fits) {
            await expect(tab.getByRole('button', { name: '收起阅读小组件' })).toBeVisible()
            await expect(panel).toHaveCSS('transform', 'none')
            gap = await panel.evaluate(el => el.getBoundingClientRect().left) - facts.paperRight
            expect(gap).toBeGreaterThanOrEqual(16)
          } else {
            await expect(tab.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
          }
          evidence.push({ zoom, panelWidth, fits, gap, ...facts })
          writeFileSync(path, JSON.stringify({
            candidate, fixture: getFixtureFingerprint(), viewport: page.viewportSize(),
            created: new Date().toISOString(), source: 'Playwright renderer', evidence
          }, null, 2))
          await style.evaluate(element => element.remove())
        }
      }
    })
  })
}

test('Wabi fit preference round trips and dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 850 })
  await loadWabiReader(page, 'dark', 1)
  const tab = activeTab(page)
  const open = tab.getByRole('button', { name: '展开阅读小组件' })
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  const link = tab.locator('.juya-issue a').first()
  const resize = (width: number) => page.setViewportSize({ width, height: 850 })
  await expect(fold).toBeVisible()
  await link.focus()
  await page.keyboard.press('Escape')
  await expect(fold).toBeVisible()
  await resize(1280)
  await expect(open).toBeVisible()
  await expect(link).toBeFocused()
  await open.click({ position: { x: 3, y: 15 } })
  await tab.getByRole('button', { name: '上个月' }).click()
  await expect(fold).toBeVisible()
  await resize(1600)
  await expect(fold).toBeVisible()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await fold.focus()
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await openSettings(page)
  await resize(1280)
  await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
  await expect(open).toBeVisible()
  await open.click()
  await fold.click()
  await expect(open).toBeFocused()
  await open.click()
  await page.getByTitle('放大').click()
  await expect(page.getByTitle('放大')).toBeFocused()
  await expect(open).toBeVisible()
  await open.click()
  await resize(1600)
  await expect(open).toBeVisible()
  await open.click()
  await expect(fold).toBeFocused()
  const zoomOut = page.getByTitle('缩小')
  await zoomOut.click()
  await expect(zoomOut).toBeFocused()
  await expect(fold).toBeVisible()
  expect(await page.evaluate(() =>
    (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
      .filter(([kind]) => kind === 'settingsSet')
      .map(([, patch]) => patch.issueWidgetExpanded)
      .filter(value => typeof value === 'boolean')
  )).toEqual([false, true])
})

test('Wabi fit rejected preference leaves focus with the reader', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await loadWabiReader(page, 'light', 1)
  const tab = activeTab(page)
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  await page.evaluate(() => {
    const save = window.opia.settingsSet
    window.opia.settingsSet = async patch => {
      if (patch.issueWidgetExpanded !== undefined) throw new Error('fit rejected')
      return save(patch)
    }
  })
  const rejected = page.waitForEvent('console', msg => msg.text().includes('fit rejected'))
  await fold.click()
  await rejected
  await expect(fold).toBeVisible()
  const link = tab.locator('.juya-issue a').first()
  await link.focus()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(tab.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
  await expect(link).toBeFocused()
})

for (const side of ['light', 'dark'] as const) {
  test('Wabi capsule keeps its lower rubbing inside both widths ' + side, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1275, height: 900 })
    for (const width of [64, 88]) {
      const clockOnly = width === 64 ? { hourCycle: '12h' as const, showSeconds: true, showZone: true } : undefined
      await loadWabiReader(page, side, 1, {}, clockOnly)
      const capsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toHaveCSS('width', width + 'px')
      await expect(capsule).toHaveCSS('height', '32px')
      expect(await capsule.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none')
      const rubbing = capsule.locator('.issue-clock-wabi-rubbing-art')
      await expect(rubbing).toBeVisible()
      await expect(rubbing).toHaveCSS('pointer-events', 'none')
      const bounds = await rubbing.evaluate(el => {
        const button = el.closest('button')!
        const box = button.getBoundingClientRect()
        const art = el.getBoundingClientRect()
        return {
          left: art.left - box.left - button.clientLeft,
          bottom: box.top + button.clientTop + button.clientHeight - art.bottom,
          width: art.width,
          height: art.height
        }
      })
      expect(bounds).toEqual({ left: 1, bottom: 0, width: 37, height: 7 })
    }
  })
}

test('Wabi fit active tab restores saved fold and remeasures', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 850 })
  await loadWabiReader(page, 'light', 1)
  const tab = activeTab(page)
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  const open = tab.getByRole('button', { name: '展开阅读小组件' })
  const panel = tab.locator('.issue-widget-panel')
  const capture = async (name: string) => {
    await page.mouse.move(0, 0)
    const path = '.scratch/wabi-reading-widgets/wabi02-' + name + '.png'
    await page.screenshot({ path, animations: 'disabled' })
    const context = await tab.locator('.juya-issue').evaluate(el => ({
      scrollTop: el.closest('.view-scroll')!.scrollTop,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      focus: document.activeElement?.getAttribute('aria-label'),
      focusVisible: document.activeElement?.matches(':focus-visible'),
      dpr: devicePixelRatio
    }))
    writeFileSync(path + '.json', JSON.stringify({
      candidate: currentCandidate(), created: new Date().toISOString(), viewport: page.viewportSize(),
      fixture: getFixtureFingerprint(), phase: name, source: 'Playwright renderer', theme: 'light',
      zoom: 1, animations: 'disabled for screenshot', ...context,
      fonts: await getPlatformFontsForSelector(page, name === 'mini' ? '.issue-widget-capsule span' : '.issue-clock-wabi-readout')
    }, null, 2))
  }
  await expect(panel).toHaveCSS('transform', 'none')
  await capture('wide')
  await fold.click()
  await expect(open).toBeFocused()
  await openSettings(page)
  const back = page.getByRole('button', { name: '2026-08-28', exact: true })
  await back.click()
  await expect(open).toBeVisible()
  await open.click()
  await expect(fold).toBeFocused()
  await openSettings(page)
  await page.setViewportSize({ width: 1280, height: 850 })
  await back.click()
  await expect(open).toBeVisible()
  await expect(open.locator('svg[width="16"][height="16"]')).toHaveCount(1)
  await expect(open.locator('svg[width="16"][height="16"]')).toHaveCSS('width', '16px')
  await capture('mini')
  await open.click()
  await expect(panel).toHaveCSS('transform', 'none')
  await capture('temporary')
  await fold.evaluate(el => el.addEventListener('keydown', e => e.preventDefault(), { once: true }))
  await fold.press('Escape')
  await expect(fold).toBeVisible()
  await fold.press('Escape')
  await expect(open).toBeFocused()
  const link = tab.locator('.juya-issue a').first()
  await expect(panel).toHaveCSS('pointer-events', 'none')
  const scrollTop = () => link.evaluate(el => el.closest('.view-scroll')!.scrollTop)
  const before = await scrollTop()
  await link.click()
  await expect.poll(scrollTop).toBeGreaterThan(before)
})

test('Wabi fit respects consumed Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 })
  await loadWabiReader(page, 'dark', 1)
  const tab = activeTab(page)
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  await fold.evaluate(el => el.addEventListener('keydown', e => e.preventDefault(), { once: true }))
  await fold.press('Escape')
  await expect(fold).toBeVisible()
})

test('Wabi fit narrow outside click dismisses and restores preference on widen', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 })
  await loadWabiReader(page, 'light', 1)
  const tab = activeTab(page)
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  const open = tab.getByRole('button', { name: '展开阅读小组件' })
  await fold.click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(open).toBeVisible()
  await open.click()
  await expect(fold).toBeVisible()
  const target = page.getByTitle('放大')
  await target.click()
  await expect(target).toBeFocused()
  await expect(open).toBeVisible()
  await page.setViewportSize({ width: 1500, height: 800 })
  await expect(open).toBeVisible()
})

test('Wabi fit temporary opening restores an expanded preference after widening', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 })
  await loadWabiReader(page, 'light', 1)
  const tab = activeTab(page)
  const fold = tab.getByRole('button', { name: '收起阅读小组件' })
  const open = tab.getByRole('button', { name: '展开阅读小组件' })
  await fold.click()
  await open.click()
  await expect(fold).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(open).toBeVisible()
  await open.click()
  await expect(fold).toBeVisible()
  await page.setViewportSize({ width: 1500, height: 800 })
  await openSettings(page)
  await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
  await expect(fold).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(open).toBeVisible()
  expect(await page.evaluate(() =>
    (window as unknown as { __stubCalls: Array<[string, Record<string, unknown>]> }).__stubCalls
      .filter(([kind]) => kind === 'settingsSet')
      .map(([, patch]) => patch.issueWidgetExpanded)
      .filter(value => typeof value === 'boolean')
  )).toEqual([false, true])
})

for (const [width, required, hourCycle, showSeconds, showZone] of [
  [210, 238, '12h', true, true],
  [192, 220, '12h', false, false],
  [192, 220, '24h', true, false],
  [166, 194, '24h', false, false]
] as const) {
  test('Wabi clock single ' + width + ' ' + hourCycle, async ({ page }) => {
    await loadWabiReader(page, 'light', 1, {}, { hourCycle, showSeconds, showZone })
    const tab = activeTab(page)
    const panel = tab.locator('.issue-widget-panel')
    const open = tab.getByRole('button', { name: '展开阅读小组件' })
    const paper = tab.locator('.juya-issue')
    const prefix = '.scratch/wabi-reading-widgets/03-' + width + '-' + hourCycle
    for (const delta of [-1, 0, 1]) {
      await page.setViewportSize({ width: 808 + 2 * required + delta, height: 850 })
      await expect.poll(() => paper.evaluate(el =>
        el.closest('.view-scroll')!.getBoundingClientRect().right - el.getBoundingClientRect().right
      )).toBe(required + delta / 2)
      await expect(panel).toHaveCSS('width', width + 'px')
      if (delta < 0) {
        await expect(open).toHaveCSS('width', '64px')
        await expect(open).toHaveCSS('height', '32px')
        await expect(open).toHaveAccessibleDescription(/^[0-9]{2}:[0-9]{2}( [AP]M)?$/)
        await expect(open.locator('.issue-clock-wabi-figures')).toHaveCSS('width', '42.5px')
        await expect(open.locator('svg').first()).toHaveCSS('height', '15px')
        await open.screenshot({ path: prefix + '-mini.png' })
      } else {
        const clock = tab.getByRole('group', { name: '本地时钟' })
        await expect(clock).toBeVisible()
        await expect(panel).toHaveCSS('transform', 'none')
        await expect(clock.locator('svg').first()).toHaveCSS('width', '26px')
        await expect(clock.locator('svg').first()).toHaveCSS('height', '44px')
        await expect(clock.locator('.issue-clock-wabi-aux')).toHaveCount(Number(showSeconds || hourCycle === '12h'))
        await expect(clock.locator('.issue-clock-wabi-aux b')).toHaveCount(Number(hourCycle === '12h'))
        await expect(clock.locator('.issue-clock-wabi-aux > span')).toHaveCount(Number(showSeconds))
        const aux = clock.locator('.issue-clock-wabi-aux')
        if (showSeconds && hourCycle === '12h') {
          const period = (await aux.locator('b').boundingBox())!
          expect(period.y + period.height).toBeLessThan((await aux.locator('span').boundingBox())!.y)
        } else if (showSeconds || hourCycle === '12h') {
          const column = (await aux.boundingBox())!
          const caption = (await aux.locator(':scope > *').boundingBox())!
          expect(caption.y + caption.height / 2).toBeCloseTo(column.y + column.height / 2, 0)
        }
        const body = (await paper.boundingBox())!
        expect((await panel.boundingBox())!.x - body.x - body.width).toBeGreaterThanOrEqual(16)
        if (!delta) await panel.screenshot({ path: prefix + '.png' })
      }
    }
  })
}

test.describe('Wabi clock fixed readings', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  for (const sample of [
    { label: '01:11', instant: '2026-08-27T17:11:00Z', settings: { hourCycle: '12h' as const, showSeconds: false, showZone: false }, expected: '01:11 AM' },
    { label: '08:08', instant: '2026-08-28T00:08:00Z', settings: { hourCycle: '12h' as const, showSeconds: false, showZone: false }, expected: '08:08 AM' },
    { label: '23:59', instant: '2026-08-28T15:59:00Z', settings: { hourCycle: '24h' as const, showSeconds: false, showZone: false }, expected: '23:59' },
    { label: '11:59:59 PM', instant: '2026-08-28T15:59:59Z', settings: { hourCycle: '12h' as const, showSeconds: true, showZone: false }, expected: '11:59:59 PM' }
  ]) {
    test('shows ' + sample.label + ' through the reading tab', async ({ page }) => {
      await page.clock.setFixedTime(new Date(sample.instant))
      await loadWabiReader(page, 'light', 1, {}, sample.settings)
      const clock = activeTab(page).getByRole('group', { name: '本地时钟' })
      const readout = clock.locator('.issue-clock-wabi-readout')
      await expect(readout).toHaveText(sample.expected)
      expect((await clock.ariaSnapshot()).split(sample.expected)).toHaveLength(2)
      await expect(clock.locator('time')).toHaveAttribute('aria-hidden', 'true')
      await expect(clock.locator('.sr-only')).toHaveCount(1)
    })
  }

  test('folded clock ticks by minute and catches up on focus after sleep', async ({ page }) => {
    const start = new Date('2026-08-28T00:08:58Z')
    await page.clock.install({ time: start })
    await page.clock.pauseAt(start)
    await page.setViewportSize({ width: 1100, height: 850 })
    await loadWabiReader(page, 'light', 1, {}, { hourCycle: '24h', showSeconds: true, showZone: true })
    const time = activeTab(page).locator('.issue-clock-wabi-capsule-time')
    await expect(time).toHaveText('08:08')
    await page.clock.runFor(1000)
    await expect(time).toHaveAttribute('datetime', start.toISOString())
    await page.clock.runFor(1000)
    await expect(time).toHaveText('08:09')
    await page.clock.setSystemTime(new Date('2026-08-28T04:11:05Z'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(time).toHaveText('12:11')
  })

  test('device midnight updates today while retaining the manually selected month', async ({ page }) => {
    const start = new Date('2026-09-28T15:59:59Z')
    await page.clock.install({ time: start })
    await page.clock.pauseAt(start)
    await page.setViewportSize({ width: 1500, height: 850 })
    await loadWabiReader(page, 'light', 1)
    const panel = activeTab(page).locator('.issue-widget-panel')
    const today = panel.locator('[aria-current="date"]')
    await expect(today).toHaveText('28')
    await panel.getByLabel('上个月').click()
    await expect(panel.locator('.issue-calendar')).toHaveAttribute('aria-label', /8月/)
    await page.clock.runFor(1100)
    await expect(panel.locator('.issue-calendar')).toHaveAttribute('aria-label', /8月/)
    await panel.getByLabel('下个月').click()
    await expect(today).toHaveText('29')
  })

  test('refreshes at midnight, pauses while the tab is inactive, and catches up on reactivation', async ({ page }) => {
    const beforeMidnight = new Date('2026-08-28T15:59:59Z')
    await page.clock.install({ time: beforeMidnight })
    await page.clock.pauseAt(beforeMidnight)
    await loadWabiReader(page, 'light', 1, {}, { hourCycle: '12h', showSeconds: false, showZone: false })
    const widget = activeTab(page).locator('.issue-widget')
    const readout = page.locator('.issue-clock-wabi-readout').first()
    await expect(readout).toHaveText('11:59 PM')

    await page.clock.runFor(1_000)
    await expect(readout).toHaveText('12:00 AM')

    const beforeInactive = await readout.textContent()
    await page.getByTitle('新开主页标签').click()
    await expect(widget).toBeHidden()
    await page.clock.runFor(61_000)
    await expect(readout).toHaveText(beforeInactive ?? '')

    await page.locator('[data-tab-id][title="2026-08-28"]').click()
    await expect(widget).toBeVisible()
    await expect.poll(() => activeTab(page).locator('.issue-clock-wabi-readout').textContent()).toBe('12:01 AM')
  })
})

test.describe('Wabi UTC+5:45 clock', () => {
  test.use({ timezoneId: 'Asia/Kathmandu' })

  test('shows UTC+5:45 in the single clock', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 850 })
    await page.clock.setFixedTime(new Date('2026-08-28T02:26:05Z'))
    await loadWabiReader(page, 'dark', 1, {}, { hourCycle: '12h', showSeconds: true, showZone: true })
    const panel = activeTab(page).locator('.issue-widget-panel')
    const clock = panel.getByRole('group', { name: '本地时钟' })
    await panel.screenshot({ path: '.scratch/wabi-reading-widgets/03-nepal.png' })
    await expect(clock.locator('.issue-clock-wabi-readout')).toHaveText(/08:11:05 AM.*UTC\+5:45/)
    await expect(clock.locator('.issue-clock-wabi-zone')).toContainText('UTC+5:45')
    await expect(panel).toHaveCSS('width', '210px')
    await expect(clock.locator('.issue-clock-wabi-figures > svg')).toHaveCount(5)
    await expect(clock.locator('.issue-clock-wabi-colon circle')).toHaveCount(2)
  })

})

test.describe('Wabi negative-offset clock', () => {
  test.use({ timezoneId: 'America/North_Dakota/New_Salem' })

  test('keeps the month rail fixed with a long negative-offset zone in double-open mode', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 850 })
    await page.clock.setFixedTime(new Date('2026-08-29T04:59:59Z'))
    await loadWabiReader(page, 'light', 1)
    const panel = activeTab(page).locator('.issue-widget-panel')
    const clock = panel.getByRole('group', { name: '本地时钟' })
    await expect(clock).toBeVisible()
    await expect(clock.locator('.issue-clock-wabi-readout')).toHaveText(/11:59:59 PM.*UTC−5/)
    await expect(clock.locator('.issue-clock-wabi-zone')).toContainText('America/North_Dakota/New_Salem')
    await expect(clock.locator('.issue-clock-wabi-zone')).toContainText('UTC−5')
    await expect(panel).toHaveCSS('width', '224px')
    await expect(panel).toHaveCSS('transform', 'none')
    await expect(clock.locator('.issue-clock-wabi-figures svg').first()).toHaveCSS('width', '21px')
    await expect(clock.locator('.issue-clock-wabi-figures svg').first()).toHaveCSS('height', '36px')
    const panelBox = (await panel.boundingBox())!
    const clockBox = (await clock.boundingBox())!
    const monthBox = (await panel.locator('.issue-calendar-header').boundingBox())!
    const calendarBox = (await panel.locator('.issue-calendar-grid').boundingBox())!
    await panel.screenshot({ path: '.scratch/wabi-reading-widgets/03-long.png' })
    expect(monthBox.width).toBeCloseTo(56, 1)
    expect(monthBox.x - clockBox.x - clockBox.width).toBeCloseTo(6, 1)
    expect(calendarBox.x).toBeGreaterThanOrEqual(panelBox.x - 1)
  })
})

test.describe('Wabi digit coverage', () => {
  test.use({ timezoneId: 'UTC' })

  test('renders all ten custom numeral paths through the reading UI', async ({ page }) => {
    const paths = new Set<string>()
    for (let hour = 0; hour < 10; hour += 1) {
      await page.clock.setFixedTime(new Date('2026-08-28T' + String(hour).padStart(2, '0') + ':00:00Z'))
      await loadWabiReader(page, 'light', 1, {}, { hourCycle: '24h', showSeconds: false, showZone: false })
      const rendered = await activeTab(page).getByRole('group', { name: '本地时钟' })
        .locator('.issue-clock-wabi-figures svg:not(.issue-clock-wabi-colon) path').evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('d')).filter((value): value is string => value !== null)
        )
      rendered.forEach((path) => paths.add(path))
    }
    expect(paths.size).toBe(10)
  })
})

test.describe('Wabi calendar ticket 04', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  function calendarIssue(date: string): ReturnType<typeof juyaArticle> {
    return juyaArticle({
      guid: `https://daily.juya.uk/issues/${date}/`,
      link: `https://daily.juya.uk/issues/${date}/`,
      title: date,
      pubDate: `${date}T01:31:42.000Z`
    })
  }

  async function loadCalendar(
    page: Page,
    side: Side,
    options: {
      articles?: ReturnType<typeof juyaArticle>[]
      initialMonth?: 'device' | 'issue'
      weekStartsOn?: 'monday' | 'sunday'
      clock?: boolean
    } = {}
  ): Promise<void> {
    const articles = options.articles ?? [calendarIssue('2026-08-28'), calendarIssue('2026-08-27')]
    await loadApp(page, 'wabi', {
      articles,
      settings: {
        themeMode: side,
        juyaLightStyleId: 'wabi',
        juyaDarkStyleId: 'wabi',
        readingWidgets: {
          enabled: true,
          clock: { enabled: options.clock ?? false, hourCycle: '24h', showSeconds: false, showZone: false },
          calendar: {
            enabled: true,
            initialMonth: options.initialMonth ?? 'issue',
            weekStartsOn: options.weekStartsOn ?? 'monday'
          }
        }
      }
    })
    await openFirstArticle(page)
    await expect(activeTab(page).locator(`.juya-root[data-juya-variant="wabi-${side}"]`)).toBeVisible()
    await page.evaluate(() => document.fonts.ready.then(() => true))
  }

  for (const side of ['light', 'dark'] as const) {
    test('calendar-only capsule and fit boundary ' + side, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 1311, height: 850 })
      await loadCalendar(page, side)
      const tab = activeTab(page)
      const capsule = tab.getByRole('button', { name: '展开阅读小组件' })
      const room = () => tab.locator('.juya-issue').evaluate(el =>
        el.closest('.view-scroll')!.getBoundingClientRect().right - el.getBoundingClientRect().right)
      await expect.poll(room).toBe(251.5)
      await expect(capsule).toHaveCSS('width', '44px')
      await expect(capsule).toHaveCSS('height', '32px')
      const bounds = await capsule.evaluate(button => {
        const box = button.getBoundingClientRect()
        return Array.from(button.querySelectorAll('svg'), svg => {
          const rect = svg.getBoundingClientRect()
          return {
            width: rect.width, height: rect.height,
            left: rect.left - box.left - button.clientLeft,
            bottom: box.top + button.clientTop + button.clientHeight - rect.bottom,
            pointer: getComputedStyle(svg).pointerEvents
          }
        })
      })
      expect(bounds).toEqual([
        { width: 22, height: 7, left: 1, bottom: 1, pointer: 'none' },
        expect.objectContaining({ width: 19, height: 19, pointer: 'none' })
      ])
      expect(await capsule.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none')
      for (const width of [1312, 1313]) {
        await page.setViewportSize({ width, height: 850 })
        await expect.poll(room).toBe(width === 1312 ? 252 : 252.5)
        const panel = tab.locator('.issue-widget-panel')
        await expect(panel).toBeVisible()
        await expect(panel).toHaveCSS('width', '224px')
        const centers = await panel.evaluate(el => {
          const center = (node: Element) => {
            const rect = node.getBoundingClientRect()
            return rect.left + rect.width / 2
          }
          return {
            controls: Array.from(el.querySelectorAll('.issue-calendar-header > *'), center),
            columns: Array.from(el.querySelectorAll('.issue-calendar-weekday'), center)
          }
        })
        for (const [i, col] of [0, 3, 6].entries()) {
          expect(Math.abs(centers.controls[i] - centers.columns[col])).toBeLessThan(0.1)
        }
      }
    })

    test('seasonal prints, year crossing and stable columns ' + side, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 1500, height: 900 })
      await page.clock.setFixedTime(new Date('2027-03-15T04:00:00Z'))
      const articles = ['2026-12-01', ...Array.from({ length: 12 }, (_, i) =>
        `2027-${String(i + 1).padStart(2, '0')}-01`)].map(calendarIssue)
      const monday = side === 'light'
      await loadCalendar(page, side, { articles, clock: !monday, weekStartsOn: monday ? 'monday' : 'sunday' })
      const tab = activeTab(page)
      const prev = tab.getByRole('button', { name: '上个月' })
      const next = tab.getByRole('button', { name: '下个月' })
      await expect(prev).toBeDisabled()
      const motifs = ['初雪', '寒梅', '融雪嫩芽', '樱花', '鲤鱼鳞纹', '梅雨', '风铃', '涟漪', '稻穗', '秋月', '枫叶枯枝', '冬松']
      let columns: number[] | undefined
      for (let i = 0; i <= 12; i++) {
        const label = i ? `2027年${i}月` : '2026年12月'
        const calendar = tab.getByRole('group', { name: '期号日历 ' + label })
        const live = calendar.locator('[aria-live="polite"]').first()
        await expect(live).toContainText(label + '，' + motifs[(i || 12) - 1] + '版画')
        await expect(live.locator('svg')).toHaveCSS('height', '33px')
        await expect(live.locator('.issue-calendar-month-unit')).toHaveText(i ? '月2027' : '月2026')
        for (const control of [prev, next]) {
          await expect(control).toHaveCSS('width', '28px')
          await expect(control).toHaveCSS('height', '28px')
        }
        await expect(calendar.getByRole('button', { name: label + '1日' })).toHaveCSS('height', '28px')
        const headings = calendar.locator('.issue-calendar-weekday')
        await expect(headings.first()).toHaveText(monday ? '一' : '日')
        const centers = await headings.evaluateAll(nodes => nodes.map(node => {
          const box = node.getBoundingClientRect()
          return box.left + box.width / 2
        }))
        columns ??= centers
        expect(centers).toEqual(columns)
        const days = calendar.locator('.issue-calendar-day')
        await expect(days.first()).toHaveCSS('font-size', '14px')
        const rows = await days.evaluateAll(nodes => [...new Set(nodes.map(node => node.getBoundingClientRect().top))])
        expect(rows[1] - rows[0]).toBe(30)
        if (i === 0 || i === 2 || i === 8) {
          expect(rows.length).toBe(i === 0 ? 5 : monday ? (i === 2 ? 4 : 6) : 5)
          const first = (await days.first().boundingBox())!
          const col = i === 0 ? (monday ? 1 : 2) : i === 2 ? (monday ? 0 : 1) : (monday ? 6 : 0)
          expect(first.x + first.width / 2).toBeCloseTo(centers[col], 1)
        }
        if (i < 12) await next.click()
      }
      await expect(next).toBeDisabled()
      for (let i = 0; i < 4; i++) await prev.dispatchEvent('click')
      const august = tab.getByRole('group', { name: '期号日历 2027年8月' })
      await expect(august).toBeVisible()
      await tab.getByRole('button', { name: '收起阅读小组件' }).click()
      await tab.getByRole('button', { name: '展开阅读小组件' }).click()
      await expect(august).toBeVisible()
    })
  }

  test('retains the open issue outside the refreshed cache and keeps navigation in place', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2027-03-15T04:00:00Z'))
    const articles = ['2026-12-01', '2026-12-02', '2027-01-01'].map(calendarIssue)
    await loadCalendar(page, 'light', { articles })
    const tab = activeTab(page)
    const prev = tab.getByRole('button', { name: '上个月' })
    const next = tab.getByRole('button', { name: '下个月' })
    await expect(prev).toBeDisabled()
    await page.evaluate(guids => {
      const readCache = window.opia.feedList
      window.opia.feedList = async sourceId => (await readCache(sourceId)).filter(a => !guids.includes(a.guid))
    }, articles.slice(0, 2).map(a => a.guid))
    await page.getByRole('banner').getByTitle('刷新').click()
    await expect(tab.getByTitle('2026年12月2日 · 无期号')).toBeVisible()
    await expect(tab.getByRole('button', { name: '2026年12月1日' })).toHaveAttribute('aria-pressed', 'true')
    const box = await next.boundingBox()
    expect(box).toMatchObject({ width: 28, height: 28 })
    await next.hover()
    expect(await next.evaluate(el => getComputedStyle(el, '::before').width)).toBe('22px')
    for (let i = 0; i < 3; i++) await next.press('Enter')
    await expect(next).toBeDisabled()
    expect(await next.boundingBox()).toEqual(box)
    for (let i = 0; i < 3; i++) await prev.press('Enter')
    await expect(prev).toBeDisabled()
    await expect(tab.getByRole('group', { name: '期号日历 2026年12月' })).toBeVisible()
    await next.dispatchEvent('click')
    await next.dispatchEvent('click')
    await next.dispatchEvent('click')
    await expect(tab.getByRole('group', { name: '期号日历 2027年3月' })).toBeVisible()
  })

  test('steps from the visible month when a refresh narrows the range', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.clock.setFixedTime(new Date('2027-02-15T04:00:00Z'))
    const articles = ['2026-12-01', '2027-04-01'].map(calendarIssue)
    await loadCalendar(page, 'light', { articles })
    const tab = activeTab(page)
    const next = tab.getByRole('button', { name: '下个月' })
    await next.evaluate(button => {
      for (let i = 0; i < 4; i++) (button as HTMLButtonElement).click()
    })
    await expect(tab.getByRole('group', { name: '期号日历 2027年4月' })).toBeVisible()
    await page.evaluate(guid => {
      const readCache = window.opia.feedList
      window.opia.feedList = async sourceId => (await readCache(sourceId)).filter(a => a.guid !== guid)
    }, articles[1].guid)
    await page.getByRole('banner').getByTitle('刷新').click()
    await expect(tab.getByRole('group', { name: '期号日历 2027年2月' })).toBeVisible()
    await tab.getByRole('button', { name: '上个月' }).click()
    await expect(tab.getByRole('group', { name: '期号日历 2027年1月' })).toBeVisible()
  })

  for (const initialMonth of ['device', 'issue'] as const) {
    test('device month and invalid issue fallback ' + initialMonth, async ({ page }) => {
      await page.setViewportSize({ width: 1500, height: 850 })
      await page.clock.setFixedTime(new Date('2027-03-15T04:00:00Z'))
      const first = calendarIssue('2026-12-01')
      const invalid = { ...first, title: '2026-02-30', link: 'https://daily.juya.uk/issues/2026-02-30/' }
      await loadCalendar(page, 'light', { initialMonth, articles: [initialMonth === 'issue' ? invalid : first, calendarIssue('2026-11-01')] })
      const calendar = activeTab(page).getByRole('group', { name: '期号日历 2027年3月' })
      await expect(calendar.getByRole('button', { name: '下个月' })).toBeDisabled()
      await expect(calendar.getByRole('button', { name: '上个月' })).toBeEnabled()
    })
  }
})

test.describe('Wabi calendar ticket 05', () => {
  test.use({ timezoneId: 'UTC' })

  test.fixme('calendar day marks keep dot, current stamp, today leaf and focus independently', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.clock.setFixedTime(new Date('2026-08-28T13:04:05Z'))
    const issue = (date: string, hour = '01', minute = '31', releaseDate = date) => juyaArticle({
      guid: `https://daily.juya.uk/issues/${date}/`,
      link: `https://daily.juya.uk/issues/${date}/`,
      title: date,
      pubDate: `${releaseDate}T${releaseDate === date ? hour : '00'}:${minute}:42.000Z`,
      contentHtml: juyaArticle().contentHtml.replace(/AI 早报 2026-08-28/g, `AI 早报 ${date}`)
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [issue('2026-08-28'), issue('2026-08-27')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'wabi',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const tab = activeTab(page)
    const calendar = tab.getByRole('group', { name: /期号日历 2026年8月/ })
    const today = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    const earlier = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
    const later = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await expect(today).toHaveAttribute('aria-pressed', 'true')
    await expect(today).toHaveAttribute('data-issue-current', 'true')
    await expect(today).toHaveAttribute('data-issue-today', 'true')
    await expect(today.locator('.issue-calendar-day-dot')).toHaveCount(0)
    await expect(later.locator('.issue-calendar-day-stamp')).toHaveCount(1)
    await expect(later.locator('.issue-calendar-day-leaf')).toHaveCount(1)
    await expect(later.locator('.issue-calendar-day-dot')).toHaveCount(0)
    const laterTarget = later
    await expect(laterTarget.locator('.issue-calendar-day-stamp')).toHaveCount(1)
    await expect(laterTarget.locator('.issue-calendar-day-dot')).toHaveCount(0)
    await laterTarget.evaluate((element: HTMLButtonElement) => element.click())
    const reopened = tab.getByRole('button', { name: '2026年8月28日，可读，当前期号' })
    await expect(reopened.locator('.issue-calendar-day-stamp')).toHaveCount(1)
    await expect(reopened.locator('.issue-calendar-day-dot')).toHaveCount(0)
    await reopened.focus()
    const focusLayers = await reopened.evaluate((button) => {
      const stamp = button.querySelector('.issue-calendar-day-stamp')
      const box = button.getBoundingClientRect()
      const ring = getComputedStyle(button)
      return {
        stamp: stamp !== null,
        outline: ring.outlineStyle,
        stampInside: stamp ? (() => { const r = stamp.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom })() : false
      }
    })
    expect(focusLayers).toEqual({ stamp: true, outline: 'solid', stampInside: true })
    await earlier.focus()
    await expect(earlier).toHaveCSS('outline-style', 'solid')
    await today.focus()
    await expect(today).toMatchAriaSnapshot(`- button "2026年8月28日 今天 可读 当前期号" [pressed]`)
    const layers = await today.evaluate((button) => {
      const layers = [...button.querySelectorAll('.issue-calendar-day-stamp, .issue-calendar-day-leaf')]
      return layers.map((layer) => {
        const box = layer.getBoundingClientRect()
        const ring = button.getBoundingClientRect()
        const style = getComputedStyle(layer)
        return { className: layer.className, width: box.width, height: box.height, inside: box.left >= ring.left && box.right <= ring.right && box.top >= ring.top && box.bottom <= ring.bottom, pointer: style.pointerEvents }
      })
    })
    expect(layers).toHaveLength(2)
    for (const layer of layers) {
      expect(layer.width).toBeGreaterThan(0)
      expect(layer.height).toBeGreaterThan(0)
      expect(layer.inside).toBe(true)
      expect(layer.pointer).toBe('none')
    }
  })

  test('empty month keeps every date, today and the no-issue notice', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.clock.setFixedTime(new Date('2026-09-15T13:04:05Z'))
    const issue = juyaArticle({
      guid: 'https://daily.juya.uk/issues/2026-08-28/',
      link: 'https://daily.juya.uk/issues/2026-08-28/',
      title: '2026-08-28',
      pubDate: '2026-08-28T01:31:42.000Z'
    })
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [issue],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'wabi',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'device', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const calendar = activeTab(page).getByRole('group', { name: '期号日历 2026年9月' })
    await expect(calendar.locator('.issue-calendar-day')).toHaveCount(30)
    await expect(calendar.getByTitle('2026年9月15日 · 无期号')).toHaveCount(1)
    await expect(calendar.getByRole('button')).toHaveCount(2)
    await expect(calendar.locator('.issue-calendar-empty')).toHaveText('本月暂无可读期号')
    await expect(calendar.locator('.issue-calendar-empty')).toBeVisible()
    await expect(calendar).toHaveAccessibleDescription('本月暂无可读期号')
  })

  test('opens only the newest same-day issue after failed and current-day attempts', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T13:04:05Z'))
    const duplicate = (date: string, newest: boolean, heading = date) => juyaArticle({
      guid: `https://daily.juya.uk/issues/${date}/${newest ? 'late' : 'early'}`,
      link: `https://daily.juya.uk/issues/${date}/`,
      title: date,
      pubDate: `${date}T${newest ? '12' : '01'}:${newest ? '42' : '31'}:00.000Z`,
      contentHtml: juyaArticle().contentHtml.replace(/AI 早报 2026-08-28/g, heading)
    })
    const current = duplicate('2026-08-28', false, 'AI 早报 2026-08-28（早刊）')
    const newestCurrent = duplicate('2026-08-28', true, 'AI 早报 2026-08-28（晚刊）')
    const earlierEarly = duplicate('2026-08-27', false, 'AI 早报 2026-08-27（早刊）')
    const earlierLate = duplicate('2026-08-27', true, 'AI 早报 2026-08-27（晚刊）')
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [current, newestCurrent, earlierEarly, earlierLate],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'wabi',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const tabId = await page.locator('div[data-tab-id]').evaluateAll(nodes => (nodes.at(-1) as HTMLElement).dataset.tabId!)
    const currentDayTab = page.locator(`[data-tab-id="${tabId}"]`)
    await expect(currentDayTab).toContainText('2026-08-28')
    const currentHeading = () => activeTab(page).locator('.reading-stage .wabi-reading-craft-title')
    await expect(currentHeading()).toHaveText('AI 早报 2026-08-28（早刊）')
    expect(await currentHeading().textContent()).not.toContain('晚刊')
    const openedHeadings: string[] = []
    const openedCalendar = reader.getByRole('group', { name: '阅读小组件', exact: true })
    if (!await reader.getByRole('button', { name: '收起阅读小组件' }).isVisible()) {
      await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    }
    await expect(currentHeading()).toHaveText('AI 早报 2026-08-28（早刊）')
    openedHeadings.push(await currentHeading().textContent() ?? '')
    await reader.getByRole('button', { name: '2026年8月28日', exact: true }).click()
    await expect(currentDayTab).toContainText('2026-08-28')
    await expect(openedCalendar).toBeVisible()
    await reader.getByRole('button', { name: '2026年8月27日', exact: true }).click()
    await expect(currentHeading()).toHaveText('AI 早报 2026-08-27（晚刊）')
    await expect(currentDayTab).toContainText('2026-08-27')
    openedHeadings.push(await currentHeading().textContent() ?? '')
    if (!await reader.getByRole('button', { name: '收起阅读小组件' }).isVisible()) {
      await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    }
    await reader.getByRole('button', { name: '2026年8月28日', exact: true }).click()
    await expect(currentHeading()).toHaveText('AI 早报 2026-08-28（晚刊）')
    openedHeadings.push(await currentHeading().textContent() ?? '')
    expect(openedHeadings).toEqual(['AI 早报 2026-08-28（早刊）', 'AI 早报 2026-08-27（晚刊）', 'AI 早报 2026-08-28（晚刊）'])
    await expect(currentDayTab).toContainText('2026-08-28')
  })

  test.fixme('a marked date opens its mapped target', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.clock.setFixedTime(new Date('2026-08-28T13:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [juyaArticle()],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'wabi',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'device', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const cachedTarget = reader.getByRole('button', { name: '2026年8月28日' })
    if (!await cachedTarget.isVisible()) {
      await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    }
    await reader.getByRole('button', { name: '2026年8月28日' }).click()
    await expect(activeTab(page).locator('.reading-stage .wabi-reading-craft-title')).toHaveText('AI 早报 2026-08-28')
    await reader.getByRole('button', { name: '2026年8月28日' }).click()
    await expect(activeTab(page).locator('.reading-stage .wabi-reading-craft-title')).toHaveText('AI 早报 2026-08-27')
  })

  test.fixme('switches in the active tab, restores each article position, and keeps failed or current switches intact', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 620 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T13:04:05Z'))
    const edition = (date: string) => juyaArticle({
      guid: `https://daily.juya.uk/issues/${date}/`,
      link: `https://daily.juya.uk/issues/${date}/`,
      title: date,
      pubDate: `${date}T01:31:42.000Z`,
      contentHtml: juyaArticle().contentHtml.replace(/AI 早报 2026-08-28/g, `AI 早报 ${date}`)
    })
    const current = edition('2026-08-28')
    const earlier = edition('2026-08-27')
    const september = { ...edition('2026-09-02'), pubDate: '2026-08-27T08:31:42.000Z' }
    const foreign = { ...september, sourceId: 'src-not-juya' }
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'wabi', {
      articles: [current, earlier, september],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'wabi',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, enabled: true, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      },
      articles: [current, earlier, september, foreign]
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const root = reader.locator('.issue-widget')
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const scroller = reader.locator('.view-scroll')
    const id = await page.locator('div[data-tab-id]').evaluateAll((nodes) => (nodes.at(-1) as HTMLElement).dataset.tabId!)
    expect(id).not.toBeNull()
    const tabId = id!

    await expect(root).toHaveAttribute('data-expanded', 'false')
    const heading = reader.locator('.reading-stage .wabi-reading-craft-title')
    await expect(heading).toHaveText('AI 早报 2026-08-28')
    await scroller.evaluate(el => { el.scrollTop = 320 })
    const currentPosition = await scroller.evaluate(el => el.scrollTop)
    expect(currentPosition).toBeGreaterThan(0)
    await capsule.press('Enter')
    await reader.getByRole('button', { name: '2026年8月27日', exact: true }).click()
    await expect(heading).toHaveText('AI 早报 2026-08-27')
    await expect(root).toHaveAttribute('data-expanded', 'false')
    await expect(capsule).toBeFocused()
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0)
    await scroller.evaluate(el => { el.scrollTop = 210 })
    expect(await scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0)

    await page.evaluate(() => {
      const read = window.opia.feedList
      window.opia.feedList = async sourceId => (await read(sourceId)).filter(article => article.guid !== 'https://daily.juya.uk/issues/2026-08-28/')
      window.opia.feedRefresh = async () => ({ added: 0 })
    })
    await page.getByRole('banner').getByTitle('刷新').click()
    await expect(heading).toHaveText('AI 早报 2026-08-27')
    await expect(page.locator('div[data-tab-id][title="2026-08-27"]')).toBeVisible()
    await expect(reader.getByRole('button', { name: '2026年8月28日', exact: true })).toHaveCount(0)
    await capsule.press('Enter')
    await reader.getByRole('button', { name: '下个月' }).click()
    const failedTarget = reader.getByRole('button', { name: '2026年9月2日', exact: true })
    await expect(failedTarget).toBeVisible()
    await page.evaluate((articles) => {
      (window as unknown as { __stubData: { articles: Array<Record<string, unknown>> } }).__stubData.articles = articles
    }, [foreign])
    await page.evaluate(() => {
      window.opia.feedRefresh = async () => ({ added: 0 })
    })
    const beforeFailedSwitch = await scroller.evaluate(el => el.scrollTop)
    await expect(failedTarget).toBeVisible()
    await failedTarget.click()
    await expect(heading).toHaveText('AI 早报 2026-08-27')
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(beforeFailedSwitch)
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(failedTarget).toBeFocused()

    await reader.getByRole('button', { name: '上个月' }).click()
    await expect(reader.getByRole('button', { name: '2026年8月28日', exact: true })).toHaveCount(0)
    const nowMissingTarget = reader.getByTitle('2026年8月28日 · 无期号')
    await expect(nowMissingTarget).toBeVisible()
    await nowMissingTarget.click()
    await expect(heading).toHaveText('AI 早报 2026-08-27')
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(beforeFailedSwitch)

    await page.evaluate((articles) => {
      (window as unknown as { __stubData: { articles: Array<Record<string, unknown>> } }).__stubData.articles = articles
    }, [current, earlier, september, foreign])
    await page.getByRole('banner').getByTitle('刷新').click()
    if (!await reader.getByRole('button', { name: '收起阅读小组件' }).isVisible()) {
      await reader.getByRole('button', { name: '展开阅读小组件' }).click()
    }
    await expect(reader.getByRole('group', { name: '期号日历 2026年8月' })).toBeVisible()
    await expect(page.locator('div[data-tab-id][title="2026-08-27"]')).toBeVisible()
    await expect(root).toHaveAttribute('data-expanded', 'true')
    await expect(reader.getByRole('button', { name: '2026年8月27日', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })
})
