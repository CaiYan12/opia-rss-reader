import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'
import { getPlatformFontsForSelector } from './platform-fonts'

type Side = 'light' | 'dark'
function currentCandidate(): { commit: string; testedFilesDirty: boolean } {
  const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim()
  return {
    commit: git('rev-parse', 'HEAD'),
    testedFilesDirty: Boolean(git('status', '--porcelain', '--', 'src/renderer/components/IssueWidget.tsx', 'src/renderer/juya/juya.css', 'tests/e2e/wabi-reading-craft.spec.ts'))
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
  articleOverride: { title?: string; pubDate?: string; contentHtml?: string } = {}
): Promise<void> {
  await loadApp(page, 'wabi')
  await routeFixtureImages(page)
  await page.addInitScript(
    ({ selectedSide, selectedZoom, articleOverride }) => {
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
      if (Object.keys(articleOverride).length > 0) {
        data.articles[0] = { ...data.articles[0], ...articleOverride }
      }
    },
    { selectedSide: side, selectedZoom: zoom, articleOverride }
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
    await expect(widget.locator('.issue-clock-hours')).toHaveText(/\d+:\d\d/)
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
      fonts: await getPlatformFontsForSelector(page, name === 'mini' ? '.issue-widget-capsule span' : '.issue-clock-hours')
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
  await expect(open.locator('svg')).toHaveCSS('width', '16px')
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
