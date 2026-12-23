import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

/** 随包字体的静态守卫（newsprint90s 阅读小组件 · 票 01）。
 *
 *  锁三件事：字体与许可在仓库里可核对（含来源记录与实际文件一致）、@font-face 只用同源
 *  相对 URL、字体族名只在报刊式小组件作用域内被引用。第三件是「其余七种风格、通用阅读与
 *  Mini 不受影响」的静态保证：全仓没有第二处规则引用该族名。产品是否真的渲染出报刊式
 *  小组件由票 02 的钩子决定，本文件不证明。
 *
 *  不锁具体选择器或变量名：只要求每处引用都落在提到 newsprint 的规则里（或 @font-face 自身）。 */

const root = join(__dirname, '../..')
const fontCss = join(root, 'src/renderer/styles/fonts.css')
const fontDir = join(root, 'src/renderer/assets/fonts')
const licenseFile = join(root, 'resources/licenses/archivo-OFL.txt')
function sourceFiles(directory = join(root, 'src')): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : []
  })
}

/** 某处引用所在的「最内层规则头」：从最近的前一个 `{` 往前退到上一个 `{`/`}`/`;`。 */
function innermostSelector(text: string, index: number): string {
  const open = text.lastIndexOf('{', index)
  if (open < 0) return ''
  let start = open - 1
  while (start >= 0 && !'{;}'.includes(text[start])) start -= 1
  return text.slice(start + 1, open)
}

function familyReferences(path: string, family: string): { selector: string; line: number }[] {
  // 注释里的族名不是引用（provenance 说明常提到字体名），先剥掉再找。
  const text = readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(/(^|\s)\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '))
  const references: { selector: string; line: number }[] = []
  for (let index = text.indexOf(family); index >= 0; index = text.indexOf(family, index + family.length)) {
    references.push({
      selector: innermostSelector(text, index).trim(),
      line: text.slice(0, index).split('\n').length
    })
  }
  return references
}

describe('随包字体', () => {
  const FAMILY = 'Archivo Variable'

  it('字体文件与许可文本都在仓库里，许可可核对', () => {
    const fonts = existsSync(fontDir) ? readdirSync(fontDir).filter((name) => name.endsWith('.woff2')) : []
    expect(fonts.sort()).toEqual(['archivo-latin-standard-normal.woff2', 'inter-variable-latin-normal.woff2'])
    const bytes = readFileSync(join(fontDir, 'archivo-latin-standard-normal.woff2'))
    expect(bytes.byteLength).toBeGreaterThan(0)

    // fonts.css 头部记录的字节数与 SHA-256 必须与实际文件一致，来源记录才不会悄悄漂移。
    const css = readFileSync(fontCss, 'utf8')
    expect(Number(css.match(/(\d+) 字节/)?.[1]), 'fonts.css 记录的字节数与实际文件不一致').toBe(bytes.byteLength)
    expect(css.match(/SHA-256 ([0-9A-F]{64})/)?.[1], 'fonts.css 记录的 SHA-256 与实际文件不一致')
      .toBe(createHash('sha256').update(bytes).digest('hex').toUpperCase())

    const license = readFileSync(licenseFile, 'utf8')
    expect(license).toContain('SIL Open Font License, Version 1.1')
    expect(license).toContain('The Archivo Project Authors')
  })

  it('@font-face 只用同源相对 URL，且指向仓库里存在的字体文件', () => {
    const css = readFileSync(fontCss, 'utf8')
    expect(css).toContain('@font-face')
    const urls = [...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((match) => match[2])
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) {
      expect(url, `远程或内联字体不可用：${url}`).not.toMatch(/^(?:[a-z]+:)?\/\//i)
      expect(url, `绝对路径在 file:// 下不可用：${url}`).not.toMatch(/^\//)
      expect(existsSync(join(dirname(fontCss), url)), `字体文件缺失：${url}`).toBe(true)
    }
  })

  it('字体族名只在 @font-face 与报刊式作用域内被引用', () => {
    const outsideScope = sourceFiles().flatMap((path) =>
      familyReferences(path, FAMILY)
        .filter(({ selector }) => selector !== '@font-face' && !/newsprint/.test(selector))
        .map(({ selector, line }) => `${relative(root, path)}:${line}（规则头：${selector || '无'}）`)
    )
    expect(outsideScope).toEqual([])

    const scoped = familyReferences(fontCss, FAMILY).filter(({ selector }) => /newsprint/.test(selector))
    expect(scoped.length, '字体必须在报刊式小组件作用域内可用').toBeGreaterThan(0)
  })
})

describe('随包字体 · Inter Variable（暗夜精修式小组件）', () => {
  const interFile = join(fontDir, 'inter-variable-latin-normal.woff2')
  const interLicense = join(root, 'resources/licenses/inter-OFL.txt')
  const FAMILY = 'Inter Variable'
  const scope = '.issue-widget-nocturne'

  it('字体文件与 Inter 项目许可随包，fonts.css 记录的字节数与 SHA-256 可核对', () => {
    expect(existsSync(interFile), 'Inter Variable 字体文件缺失').toBe(true)
    const bytes = readFileSync(interFile)
    const css = readFileSync(fontCss, 'utf8')
    expect(css, 'fonts.css 记录的字节数与实际文件不一致').toContain(`${bytes.byteLength} 字节`)
    expect(css.match(/Inter Variable[\s\S]{0,400}?SHA-256 ([0-9A-F]{64})/)?.[1], 'fonts.css 记录的 SHA-256 与实际文件不一致')
      .toBe(createHash('sha256').update(bytes).digest('hex').toUpperCase())
    const license = readFileSync(interLicense, 'utf8')
    expect(license).toContain('SIL Open Font License, Version 1.1')
    expect(license).toContain('The Inter Project Authors')
  })

  it('Inter Variable 只在 @font-face 与暗夜精修式小组件作用域内被引用', () => {
    const outsideScope = sourceFiles().flatMap((path) =>
      familyReferences(path, FAMILY)
        .filter(({ selector }) => selector !== '@font-face' && !selector.startsWith(`${scope} `))
        .map(({ selector, line }) => `${relative(root, path)}:${line}（规则头：${selector || '无'}）`)
    )
    expect(outsideScope).toEqual([])
    expect(familyReferences(join(root, 'src/renderer/juya/juya.css'), FAMILY).some(({ selector }) => selector.startsWith(`${scope} `)))
      .toBe(true)
  })
})

describe('Wabi 纸签离线字体', () => {
  const family = 'WabiSlipBook'
  const css = join(root, 'src/renderer/juya/juya.css')

  it('只在本地声明字体并在 Wabi 小组件使用，许可与字形可追溯', () => {
    const face = readFileSync(css, 'utf8').match(/@font-face\s*\{[^}]*WabiSlipBook[^}]*\}/g)
    expect(face).toHaveLength(1)
    const urls = [...face![0].matchAll(/url\(['"]?([^'")]+)['"]?\)/g)].map(match => match[1])
    expect(urls).toHaveLength(1)
    expect(urls[0]).toMatch(/^\.\//)
    const ledger = readFileSync(join(root, 'docs/WABI-SLIP-ASSETS.md'), 'utf8')
    for (const file of [join(dirname(css), urls[0]), join(root, 'resources/licenses/source-serif-4-OFL.txt')]) {
      expect(ledger).toContain(createHash('sha256').update(readFileSync(file)).digest('hex'))
    }
    const uses = sourceFiles().flatMap(path => familyReferences(path, family)
      .filter(({ selector }) => selector !== '@font-face')
      .map(({ selector }) => selector))
    expect(uses.length).toBeGreaterThan(0)
    for (const selector of uses) expect(selector).toMatch(/\.issue-widget.*wabi-/)
  })
})
