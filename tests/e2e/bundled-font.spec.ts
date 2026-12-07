import { expect, test } from '@playwright/test'
import { getPlatformFontsForSelector } from './platform-fonts'

/** 随包字体在页面内容安全策略下以同源方式加载，且只在报刊式小组件作用域内暴露
 *  （newsprint90s 阅读小组件 · 票 01）。
 *
 *  不走 setup.ts 的 loadApp：那个入口会剥掉 CSP meta，证不了「同源加载」这条硬边界。
 *  这里直接取 vite preview 提供的真实 index.html，并停掉应用脚本 —— 因此产品不渲染。
 *
 *  作用域探针是合成的：票 02 给报刊式小组件挂上变体标识，票 03 起时钟读数真正消费该字体；
 *  但本文件停掉了应用脚本、产品不渲染，所以这里仍只能用带该属性的临时元素验证作用域变量
 *  的解析结果。「产品真的带着这个标识渲染出报刊式小组件、并由平台字体报告证实实际字形」
 *  由 tests/e2e/reading-controls.spec.ts 覆盖，本文件只做资源边界检查。 */
test('随包字体同源加载，且只在报刊式小组件作用域内可用', async ({ page }) => {
  const fontResponses: { url: string; status: number; contentType: string | null }[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'font') {
      fontResponses.push({
        url: response.url(),
        status: response.status(),
        contentType: response.headers()['content-type'] ?? null
      })
    }
  })
  await page.route('**/*', (route) => {
    if (route.request().resourceType() === 'script') return route.abort()
    return route.continue()
  })
  await page.goto('/')

  // 声明已注册但本页没有任何元素使用它：本文件停掉了应用脚本、产品不渲染，字体保持未加载。
  // 这是本页面的资源边界状态，不是「产品未使用该字体」的断言（产品用法见上）。
  const declared = await page.evaluate(() =>
    [...document.fonts]
      .filter((face) => face.family.includes('Archivo'))
      .map((face) => ({ family: face.family.replace(/['"]/g, ''), status: face.status }))
  )
  expect(declared.length).toBeGreaterThan(0)
  expect(declared.every((face) => face.status === 'unloaded')).toBe(true)

  // 作用域变量：只有带报刊式变体标识的容器里才解析到随包字体。
  const scoped = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.innerHTML = [
      '<span id="font-probe-in" data-issue-widget-variant="newsprint90s-light"',
      ' style="font-family: var(--issue-widget-digits-font)">0123456789:AM</span>',
      '<span id="font-probe-out" style="font-family: var(--issue-widget-digits-font)">0123456789:AM</span>'
    ].join('')
    document.body.append(probe)
    return {
      inside: getComputedStyle(document.getElementById('font-probe-in')!).fontFamily,
      outside: getComputedStyle(document.getElementById('font-probe-out')!).fontFamily
    }
  })
  expect(scoped.inside).toContain('Archivo Variable')
  expect(scoped.outside).not.toContain('Archivo Variable')

  const loaded = await page.evaluate(async () => {
    const faces = await document.fonts.load('16px "Archivo Variable"')
    return faces.map((face) => ({ family: face.family.replace(/['"]/g, ''), status: face.status }))
  })
  expect(loaded.length).toBeGreaterThan(0)
  expect(loaded.every((face) => face.status === 'loaded')).toBe(true)

  expect(fontResponses.length).toBeGreaterThan(0)
  for (const response of fontResponses) {
    expect(new URL(response.url).origin, `字体必须同源：${response.url}`).toBe(new URL(page.url()).origin)
    expect(response.status).toBe(200)
  }

  // 实际字形以平台字体信息为证：作用域内用随包字体，作用域外不用。
  const inside = await getPlatformFontsForSelector(page, '#font-probe-in')
  expect(inside.length).toBeGreaterThan(0)
  expect(inside.every((font) => font.isCustomFont)).toBe(true)
  expect(inside.map((font) => font.familyName).join(' ')).toMatch(/archivo/i)

  const outside = await getPlatformFontsForSelector(page, '#font-probe-out')
  expect(outside.length).toBeGreaterThan(0)
  expect(outside.every((font) => !font.isCustomFont)).toBe(true)
})
