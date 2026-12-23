import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JUYA_STYLES } from '../../src/renderer/juya/juyaStyles'
import {
  buildPhaseSamples,
  cycleSeconds,
  extremeTimes
} from '../../scripts/nocturne-aurora-phase.mjs'
import { APP_HIDDEN_ATTR } from '../../src/renderer/visibilityPause'

// juya.css 静态守卫（与 ipcContract 静态守卫同思路，不渲染、纯文本断言）：
// 1) 变体覆盖必须写成复合选择器（[data-juya-variant='x'].jyY…）。
//    空格后代形式要求风格类是 variant 元素的后代，而两者恒挂同一根元素，
//    规则永不匹配（曾致 folio-dark / y2k-dark / nocturne-light 覆盖整体失效的死代码）。
// 2) folio 亮/暗变体的 muted 文本对其出现的两种底色（bg / lead-bg）须达 WCAG AA（≥4.5）。
// 3) y2k 视觉审计守卫组（2026-10-11，建议①-⑦）：中文字体栈、段首缩进、条目标题层级、
//    亮侧铬字对比度（WCAG 实算）、星光瓷砖降噪、地平网格入视口、装饰伪元素 AT 静默 + @supports 回退。

// Windows CI 的 checkout 可能是 CRLF；守卫用 `\n` 字面量匹配规则原文，故先归一化。
const css = readFileSync(join(process.cwd(), 'src/renderer/juya/juya.css'), 'utf-8').replace(
  /\r\n/g,
  '\n'
)

/** 块内某声明的完整右值（`prop: value;` → `value`；找不到返空串）。
 *  提升为模块级供 #5 阅读窗守卫组复用（此前各守卫组内各写一份） */
const decl = (block: string, prop: string): string =>
  block.match(new RegExp(`(?:^|[;{\\s])${prop}:\\s*([^;}]+)`))?.[1]?.trim() ?? ''

/** 声明里的 px 数值列表（`px(rule, prop)` 的便捷签名见 #5 守卫组内 `pxOf`） */
const pxValues = (value: string): number[] =>
  [...value.matchAll(/([\d.]+)px/g)].map((m) => Number.parseFloat(m[1]))

/** 相对亮度（WCAG sRGB 公式） */
const lum = (rgb: number): number => {
  const channels = [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

/** 对比度（1..21） */
const contrast = (a: number, b: number): number => {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

/** source-over alpha 合成：把半透明前景（`0xRRGGBB` + alpha 0..1）叠到不透明底色上，逐通道取整。
 *  WCAG 不定义半透明色，必须先合成再算对比度 —— 这是全文件唯一的合成原语。
 *  各守卫组的 `over` 一律是本原语的**签名适配器**（见各组内一行定义），不再各写一份算法。 */
const alphaOver = (fg: number, alpha: number, bg: number): number => {
  const mix = (shift: number): number =>
    Math.round(alpha * ((fg >> shift) & 0xff) + (1 - alpha) * ((bg >> shift) & 0xff))
  return (mix(16) << 16) | (mix(8) << 8) | mix(0)
}

/** `{ rgb, alpha }` 形态的适配器（#6 排版层级组与 #3 字体语言组同用） */
const overRgba = (fg: { rgb: number; alpha: number }, bg: number): number =>
  alphaOver(fg.rgb, fg.alpha, bg)

/** nocturne 段（「暗夜精修式」段头 → 下一段「杂志编辑式」段头）：新规则必须落在此区间。
 *  提升为模块级供 #6 / #2 两组复用（此前两组内各写一份） */
const noctSection = (): string => css.slice(css.indexOf('暗夜精修式'), css.indexOf('杂志编辑式'))

/** 取变体 token 块（首个 `[data-juya-variant='<variant>'] {` 块） */
const variantBlock = (variant: string): string =>
  css.match(new RegExp(`\\[data-juya-variant='${variant}'\\]\\s*\\{[^}]*\\}`))?.[0] ?? ''

/** 取变体 token 块内 6 位 hex 颜色值 */
const tokenHex = (block: string, name: string): number => {
  const hex = block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? ''
  return Number.parseInt(hex.slice(1), 16)
}

/** 首条形如 `.jyy2k <rest> { … }` 的规则块（行首锚定，排除变体前缀复合选择器同名规则） */
const y2kRule = (rest: string): string =>
  css.match(new RegExp(`(?:^|\\n)\\.jyy2k ${rest} \\{[^}]*\\}`))?.[0] ?? ''

/** 首条形如 `.jypop <rest> { … }` 的规则块（行首锚定，同 y2kRule） */
const popRule = (rest: string): string =>
  css.match(new RegExp(`(?:^|\\n)\\.jypop ${rest} \\{[^}]*\\}`))?.[0] ?? ''

/** 首条形如 `.jynoct <rest> { … }` 的规则块（行首锚定，排除变体前缀复合选择器同名规则）；
 *  nocturne 各守卫组共用（#3 字体、#8 图文回流） */
const noctRule = (rest: string): string =>
  css.match(new RegExp(`(?:^|\\n)\\.jynoct ${rest} \\{[^}]*\\}`))?.[0] ?? ''

/** 取首个匹配 opener 的完整块（花括号配平，可正确处理嵌套规则的媒体查询/支持查询块） */
const extractBlock = (src: string, opener: RegExp): string => {
  const m = src.match(opener)
  if (!m || m.index === undefined) return ''
  let depth = 0
  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') {
      depth--
      if (depth === 0) return src.slice(m.index, i + 1)
    }
  }
  return ''
}

/** 取全部匹配 opener 的完整块（同名媒体查询可能分散多处） */
const extractBlocks = (src: string, opener: RegExp): string[] => {
  const blocks: string[] = []
  let rest = src
  for (;;) {
    const block = extractBlock(rest, opener)
    if (!block) break
    blocks.push(block)
    rest = rest.replace(block, '')
  }
  return blocks
}

/** 按选择器原文取规则块（选择器含 `[` `]` `.` `(` 等正则元字符时不必转义）；找不到返空串 */
const ruleBySelector = (src: string, selector: string): string => {
  const head = `\n${selector} {`
  const i = src.indexOf(head)
  return i < 0 ? '' : extractBlock(src.slice(i + 1), /^[^{]*\{/)
}

describe('juya.css 静态守卫', () => {
  it('变体覆盖不得使用「变体前缀 + 空格 + 风格类」的死形态', () => {
    const dead = css.match(/\[data-juya-variant='[^']+'\]\s+\.jy[\w-]*/g) ?? []
    expect(dead).toEqual([])
  })

  it('folio 亮/暗 muted 文本对 bg 与 lead-bg 的对比度 ≥ 4.5（WCAG AA）', () => {
    for (const variant of ['folio-light', 'folio-dark']) {
      const block = variantBlock(variant)
      const muted = tokenHex(block, '--jy-muted')
      const bg = tokenHex(block, '--jy-bg')
      const leadBg = tokenHex(block, '--jy-lead-bg')
      expect(muted, `${variant} --jy-muted 应为 6 位 hex`).not.toBeNaN()
      expect(bg, `${variant} --jy-bg 应为 6 位 hex`).not.toBeNaN()
      expect(leadBg, `${variant} --jy-lead-bg 应为 6 位 hex`).not.toBeNaN()
      expect(contrast(muted, bg), `${variant} muted/bg`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(muted, leadBg), `${variant} muted/lead-bg`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('editorial 亮暗文本、序号、焦点和滚动条在纸纹合成背景上达标', () => {
    const cases = [
      {
        variant: 'editorial-light',
        base: 0xfbf9f4,
        textureRgb: 0x8c8575,
        alpha: 0.03,
        textureMarker: "0 0 0 0 0.55 0 0 0 0 0.52 0 0 0 0 0.46 0 0 0 0.03 0"
      },
      {
        variant: 'editorial-dark',
        base: 0x131210,
        textureRgb: 0xbfb8a6,
        alpha: 0.04,
        textureMarker: "0 0 0 0 0.75 0 0 0 0 0.72 0 0 0 0 0.65 0 0 0 0.04 0"
      }
    ] as const

    for (const item of cases) {
      const block = variantBlock(item.variant)
      expect(block, `${item.variant} 纸纹来源应保持可审计`).toContain(item.textureMarker)
      const paper = alphaOver(item.textureRgb, item.alpha, item.base)
      const bg = tokenHex(block, '--jy-bg')
      const card = tokenHex(block, '--jy-card')
      const leadBg = tokenHex(block, '--jy-lead-bg')
      const text = tokenHex(block, '--jy-text')
      const muted = tokenHex(block, '--jy-muted')
      const link = tokenHex(block, '--jy-link')
      const accent = tokenHex(block, '--jy-accent')
      const onAccent = tokenHex(block, '--jy-on-accent')
      const focus = tokenHex(block, '--jy-focus')
      expect(contrast(text, paper), `${item.variant} 正文/纸纹合成面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(text, card), `${item.variant} 正文/卡面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(muted, paper), `${item.variant} 日期、摘要、题注与刊尾/纸纹合成面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(muted, leadBg), `${item.variant} 导语次要文字/导语底`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(link, paper), `${item.variant} 文字链接/纸纹合成面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(accent, paper), `${item.variant} 常规字重栏目序号/纸纹合成面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(onAccent, accent), `${item.variant} 12px 徽章文字/徽章底`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(focus, paper), `${item.variant} 焦点环/纸纹合成面`).toBeGreaterThanOrEqual(3)
      expect(contrast(accent, paper), `${item.variant} 滚动条 thumb/纸纹合成面`).toBeGreaterThanOrEqual(3)
      expect(bg, `${item.variant} 基底 token 应存在`).not.toBeNaN()
    }
  })

  it('editorial 首字下沉的选择器只命中模板标记的栏目开篇', () => {
    const editorial = css.slice(css.indexOf('杂志编辑式'), css.indexOf('侘寂日杂式'))
    expect(editorial).toContain('.jyedit .juya-section > .juya-entry:first-of-type .juya-lead::first-letter')
    expect(editorial).not.toMatch(/\.jyedit \.juya-lead::first-letter/)
  })
})

describe('y2k 视觉审计守卫（2026-10-11 建议①-⑦）', () => {
  it('① 中文字体栈落地：正文衬线 SimSun/NSimSun/DengXian、标题黑体 SimHei/雅黑、伪标题栏等宽', () => {
    for (const variant of ['y2k-light', 'y2k-dark']) {
      const block = variantBlock(variant)
      expect(
        block,
        `${variant} --jy-font-body 应为中文衬线栈`
      ).toMatch(/--jy-font-body:\s*'SimSun',\s*'NSimSun',\s*'DengXian',\s*serif/)
      expect(
        block,
        `${variant} --jy-font-heading 应为中文黑体栈`
      ).toMatch(/--jy-font-heading:\s*'SimHei',\s*'Microsoft YaHei',\s*sans-serif/)
      expect(block, `${variant} 不应残留 Noto Sans SC 兜底`).not.toContain('Noto Sans SC')
    }
    expect(
      y2kRule('.juya-masthead::before'),
      '伪标题栏（等宽装饰件）应为 Courier New'
    ).toContain("font-family: 'Courier New', monospace")
  })

  it('② 正文段落段首缩进 2em，且排除「相关链接」标签', () => {
    const rule = y2kRule('\\.juya-entry p:not\\(\\.juya-links-label\\)')
    expect(rule).toBeTruthy()
    expect(rule).toContain('text-indent: 2em')
  })

  it('③ 共享层条目标题改后代形态：EntrySplit 嵌套 h3 恢复 17px（y2k 兜底移除）', () => {
    // `.juya-entry > h3` 子选择器打不中 EntrySplit 的 .juya-entry-row 嵌套
    // （曾致 y2k/nocturne/editorial 阅读页标题丢失样式）；共享层锁定后代形态。
    const shared = css.match(/(?:^|\n)\.juya-entry h3 \{[^}]*\}/)?.[0] ?? ''
    expect(shared, '共享层 .juya-entry h3 应存在且 17px').toContain('font-size: 17px')
    expect(css.match(/(?:^|\n)\.juya-entry h3 a \{[^}]*\}/)?.[0] ?? '', '共享层标题链接应为后代形态').toBeTruthy()
    expect(css, '共享层不得残留 .juya-entry > h3 子选择器死形态').not.toMatch(/(?:^|\n)\.juya-entry > h3/)
    // editorial 同用 EntrySplit，自有覆盖必须同步后代形态
    const edit = css.match(/(?:^|\n)\.jyedit \.juya-entry h3 \{[^}]*\}/)?.[0] ?? ''
    expect(edit, 'editorial 覆盖应为后代形态且 20px').toContain('font-size: 20px')
    expect(css, '共享层修复后 y2k 兜底应已移除').not.toMatch(/(?:^|\n)\.jyy2k \.juya-entry h3 \{/)
  })

  it('④ 亮侧铬面刊头字渐变末端对亮底 ≥ 3:1（大文本 AA），暗侧渐变保持不变', () => {
    // 守卫只锚定共享 `.jyy2k .juya-masthead h1` 规则（亮侧生效档）；暗侧有完整覆盖规则不受影响
    const shared = y2kRule('.juya-masthead h1')
    expect(shared).toBeTruthy()
    const stops = [...shared.matchAll(/#([0-9a-fA-F]{6})/g)].map((m) => Number.parseInt(m[1], 16))
    expect(stops.length, '铬面渐变应有 ≥3 个停靠点').toBeGreaterThanOrEqual(3)
    const end = stops[stops.length - 1]
    const light = variantBlock('y2k-light')
    const card = tokenHex(light, '--jy-card')
    const leadBg = tokenHex(light, '--jy-lead-bg')
    expect(card, 'y2k-light --jy-card 应为 6 位 hex').not.toBeNaN()
    expect(leadBg, 'y2k-light --jy-lead-bg 应为 6 位 hex').not.toBeNaN()
    expect(contrast(end, card), '渐变末端/卡底').toBeGreaterThanOrEqual(3)
    expect(contrast(end, leadBg), '渐变末端/导语底').toBeGreaterThanOrEqual(3)
    // 上白高光 + 下暗描边双影（text-shadow 在 background-clip:text 下会盖住渐变填充，落地用 drop-shadow）
    expect(
      css.match(/\[data-juya-variant='y2k-light'\]\.jyy2k \.juya-masthead h1 \{[^}]*\}/)?.[0] ?? ''
    ).toContain('filter: drop-shadow')
    // 暗侧 3.73:1 已合格，勿破坏：末端深档锁定 #5c77a8
    const darkRule = css.match(/\[data-juya-variant='y2k-dark'\]\.jyy2k \.juya-masthead h1 \{[^}]*\}/)?.[0] ?? ''
    expect(darkRule).toContain('#5c77a8')
  })

  it('⑤ 亮暗两侧使用各自的四芒星纹理，暗侧阅读场景复用订阅页的向下渐变', () => {
    const light = decl(variantBlock('y2k-light'), 'background-image')
    expect(light).toContain("url('./y2k-stars-light.svg')")
    expect(light).not.toContain('data:image/svg+xml')

    const dark = variantBlock('y2k-dark')
    const sky = decl(dark, '--y2k-night-sky')
    expect(sky).toContain("url('./y2k-stars-dark.svg')")
    expect(sky).toContain('linear-gradient(to bottom')
    expect(dark).not.toContain('data:image/svg+xml')
    expect(decl(dark, 'background')).toBe('var(--y2k-night-sky)')
    const scene = css.match(/\[data-juya-variant='y2k-dark'\]\.jyy2k \.juya-scene \{[^}]*\}/)?.[0] ?? ''
    expect(decl(scene, 'background')).toBe('var(--y2k-night-sky)')
  })

  it('⑥ y2k 暗地平网格抬入视口：bottom 136px，网格线透明度 0.28→0.35', () => {
    expect(
      css.match(/\[data-juya-variant='y2k-dark'\]\.jyy2k \.juya-scene-grid \{[^}]*\}/)?.[0] ?? ''
    ).toContain('bottom: 136px')
    expect(css).toContain('--jy-scene-grid-line: rgba(91, 157, 255, 0.35)')
    expect(css, '旧透明度 0.28 不应残留').not.toContain('--jy-scene-grid-line: rgba(91, 157, 255, 0.28)')
  })

  it('⑦ 装饰性伪元素对辅助技术静默（content 空 alt 语法）+ 刊头字 @supports 回退', () => {
    expect(y2kRule('.juya-masthead::before'), '伪标题栏装饰文案应静默').toContain("/ '';")
    expect(css).toContain("content: '×' / '';")
    expect(css).toContain("content: ' ↗' / '';")
    expect(css).toContain("content: '» ' / '';")
    const fallback = css.match(/@supports not \(background-clip: text\) \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(fallback, '应存在铬字 @supports 回退块').toBeTruthy()
    expect(fallback).toContain('.jyy2k .juya-masthead h1')
    expect(fallback).toContain('color: var(--jy-heading)')
  })
})

describe('pop 视觉审计守卫（2026-10-11 建议①a②b③④⑤⑥⑦，用户批准）', () => {
  it('⑦ 暗色减黄：heading 米白 #f2f2ea、border 仍荧光黄 #ffe957，硬阴影暗侧深紫覆盖（三选择器复合形态）', () => {
    const dark = variantBlock('pop-dark')
    expect(dark).toContain('--jy-heading: #f2f2ea')
    expect(dark, 'border 保留荧光黄（减黄只减 heading）').toContain('--jy-border: #ffe957')
    expect(variantBlock('pop-light'), '亮色 heading 不得被误改').toContain('--jy-heading: #141414')
    const override =
      css.match(
        /\[data-juya-variant='pop-dark'\]\.jypop \.juya-entry,\n\[data-juya-variant='pop-dark'\]\.jypop \.juya-masthead,\n\[data-juya-variant='pop-dark'\]\.jypop \.juya-feed-item \{[^}]*\}/
      )?.[0] ?? ''
    expect(override, '暗侧硬阴影覆盖（entry/masthead/feed-item）应存在且为复合选择器').toBeTruthy()
    expect(override).toContain('box-shadow: 6px 6px 0 #4a2d7a')
  })

  it('④ 暗 chip：亮色共享规则保持 #141414，暗侧覆盖米白底 + 深底字且对比 ≥4.5', () => {
    const light = popRule('\\.juya-section:nth-of-type\\(3n \\+ 3\\) > h2')
    expect(light, '亮色 #141414 字节不变').toContain('background: #141414')
    const override =
      css.match(
        /\[data-juya-variant='pop-dark'\]\.jypop \.juya-section:nth-of-type\(3n \+ 3\) > h2 \{[^}]*\}/
      )?.[0] ?? ''
    expect(override, '暗侧覆盖应存在').toBeTruthy()
    expect(override).toContain('background: var(--jy-heading)')
    expect(override).toContain('color: var(--jy-bg)')
    const dark = variantBlock('pop-dark')
    const heading = tokenHex(dark, '--jy-heading')
    const bg = tokenHex(dark, '--jy-bg')
    expect(heading, 'pop-dark --jy-heading 应为 6 位 hex').not.toBeNaN()
    expect(contrast(heading, bg), 'pop-dark chip 米白字对深底').toBeGreaterThanOrEqual(4.5)
  })

  it('③ 爆炸星整体移出 h1 文字盒：left -40px 且 -30px 无残留', () => {
    const star = popRule('\\.juya-masthead h1::before')
    expect(star).toContain('left: -40px')
    expect(css, '旧值 -30px 不应残留').not.toContain('left: -30px')
  })

  it('①a 中文标题印刷感：h1 硬位移 text-shadow；字体栈锁死（①b 未批准，禁改）', () => {
    const h1 = popRule('\\.juya-masthead h1')
    expect(h1).toContain('text-shadow: 3px 3px 0 rgba(0, 0, 0, 0.28)')
    for (const variant of ['pop-light', 'pop-dark']) {
      expect(variantBlock(variant)).toMatch(
        /--jy-font-heading:\s*Impact,\s*'Arial Black',\s*'Noto Sans SC',\s*sans-serif/
      )
    }
  })

  it('⑤ RM 击穿修复：两条 pop hover 规则只存在于 no-preference 媒体内', () => {
    const hoverSelectors = ['.jypop .juya-entry > h3 .juya-index:hover', '.jypop .juya-feed-item:hover']
    const noPrefBlocks = extractBlocks(css, /@media \(prefers-reduced-motion: no-preference\) \{/)
    expect(noPrefBlocks.length, 'no-preference 媒体块应存在').toBeGreaterThan(0)
    const noPrefAll = noPrefBlocks.join('\n')
    for (const sel of hoverSelectors) expect(noPrefAll, `「${sel}」应在媒体块内`).toContain(sel)
    let outside = css
    for (const block of noPrefBlocks) outside = outside.split(block).join('')
    for (const sel of hoverSelectors) {
      expect(outside.includes(sel), `「${sel}」不应存在于媒体块外`).toBe(false)
    }
  })

  it('⑥ 日期贴纸 nowrap + 窄窗降级：主规则 nowrap，≤520px 退化为普通 meta 文本', () => {
    const sticker = popRule('\\.juya-feed-meta > span:not\\(\\[class\\]\\)')
    expect(sticker).toContain('white-space: nowrap')
    const narrow = extractBlocks(css, /@media \(max-width: 520px\) \{/).join('\n')
    expect(narrow, '520px 窄窗媒体块应存在').toBeTruthy()
    const deg = narrow.match(/\.jypop \.juya-feed-meta > span:not\(\[class\]\) \{[^}]*\}/)?.[0] ?? ''
    expect(deg, '贴纸窄窗降级规则应存在').toBeTruthy()
    expect(deg).toContain('white-space: normal')
    expect(deg).toContain('border: 0')
  })

  it('②b 相关链接标签爆炸框化：星形 SVG 底 + 粗体，文字对星底对比 ≥4.5（实算）', () => {
    const label = popRule('\\.juya-links-label')
    expect(label, '应有爆炸星 SVG 背景').toContain('data:image/svg+xml')
    expect(label).toContain('font-weight: 700')
    const fill = Number.parseInt(label.match(/fill='%23([0-9a-fA-F]{6})'/)?.[1] ?? 'zz', 16)
    expect(fill, '星形填充应为 6 位 hex').not.toBeNaN()
    const text = label.match(/color:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? ''
    expect(text, '标签文字应为显式 6 位 hex（不得沿用 muted）').toBeTruthy()
    expect(contrast(fill, Number.parseInt(text.slice(1), 16)), '标签文字/星形底色').toBeGreaterThanOrEqual(4.5)
  })

  it('②b 刊头超大斜置期号：pop.tsx 渲染装饰性期号（aria-hidden + 条件渲染，缺失不塌）', () => {
    const tsx = readFileSync(join(process.cwd(), 'src/renderer/juya/templates/pop.tsx'), 'utf-8')
    expect(tsx).toContain('jypop-issue-no')
    expect(tsx).toContain('aria-hidden="true"')
    expect(tsx, '期号字段缺失时应条件渲染').toMatch(/issueNo\s*&&/)
    // 2026-10-11 刊头拼贴改版：白字对品红底的主体由期号（已入黄面板）改为 h1 标题面板，
    // 断言与数值不变（accent token 仍为两变体刊头品红，白字大文本 ≥3）
    const accent = tokenHex(variantBlock('pop-dark'), '--jy-accent')
    expect(contrast(0xffffff, accent), '白字/品红（大文本）').toBeGreaterThanOrEqual(3)
  })
})

describe('pop 刊头多面板拼贴守卫（2026-10-11 用户指令：刊头由单方块改多色矩形拼贴，不影响正文阅读）', () => {
  const titlePanel = () => popRule('\\.jypop-title-panel')
  const issuePanel = () => popRule('\\.jypop-issue-panel')
  const strip = () => popRule('\\.jypop-strip')
  const masthead = () => popRule('\\.juya-masthead')
  const issueNo = () => popRule('\\.jypop-issue-no')

  it('① 拼贴构成存在：刊头网格容器 + 标题面板/期号面板/色带 ≥3 个新面板选择器（pop.tsx 结构同步）', () => {
    expect(masthead(), '刊头应为网格拼贴容器').toContain('display: grid')
    expect(masthead(), '网格分区应含底缘色带行').toContain("'strip strip'")
    for (const [name, rule] of [
      ['标题面板', titlePanel()],
      ['期号面板', issuePanel()],
      ['色带', strip()]
    ] as const) {
      expect(rule, `${name}规则应存在`).toBeTruthy()
    }
    const tsx = readFileSync(join(process.cwd(), 'src/renderer/juya/templates/pop.tsx'), 'utf-8')
    expect(tsx).toContain('jypop-title-panel')
    expect(tsx).toContain('jypop-issue-panel')
    expect(tsx).toContain('jypop-strip')
  })

  it('② 期号黄面板：#ffe957 底 + 期号黑字对比 ≥4.5（黑/黄波普经典对），暗侧不得改底色', () => {
    const panel = issuePanel()
    expect(panel).toContain('background: #ffe957')
    const no = issueNo()
    expect(no, '期号颜色必须随黄底新配，不得沿用 on-accent 白字').not.toContain('var(--jy-on-accent)')
    const color = Number.parseInt(no.match(/color:\s*(#[0-9a-fA-F]{6})/)?.[1]?.slice(1) ?? 'zz', 16)
    expect(color, '期号颜色应为显式 6 位 hex').not.toBeNaN()
    expect(contrast(color, 0xffe957), '期号黑字/黄面板').toBeGreaterThanOrEqual(4.5)
    const darkOverride =
      css.match(/\[data-juya-variant='pop-dark'\]\.jypop \.jypop-issue-panel \{[^}]*\}/)?.[0] ?? ''
    expect(darkOverride, '暗侧期号面板覆盖应存在（描边改黑防黄边融底）').toBeTruthy()
    expect(darkOverride, '暗侧不得改期号面板底色（换底须重算对比）').not.toContain('background')
  })

  it('③ 标题白字对品红面板（两变体）≥3（大文本 AA）', () => {
    for (const variant of ['pop-light', 'pop-dark']) {
      const accent = tokenHex(variantBlock(variant), '--jy-accent')
      expect(contrast(0xffffff, accent), `${variant} h1 白字/品红面板`).toBeGreaterThanOrEqual(3)
    }
  })

  it('④ 色带：黑底 Ben-Day 白点纹理；暗侧蓝色带覆盖存在（黑带融进暗底不可辨）', () => {
    const band = strip()
    expect(band).toContain('background-color: #141414')
    expect(band, '色带应有 Ben-Day 网点纹理').toContain('radial-gradient')
    const darkBand = css.match(/\[data-juya-variant='pop-dark'\]\.jypop \.jypop-strip \{[^}]*\}/)?.[0] ?? ''
    expect(darkBand, '暗侧蓝色带覆盖应存在').toContain('background-color: #1f4fd8')
  })

  it('⑤ 星形几何自查（基础 + ≤520px 窄窗两上下文）：面板左留白 ≥44px（星 left:-40px 收在标题面板内）+ 顶部 ≥12px；min-width:0 防长标题撑破', () => {
    // 解析 padding 简写（1/2/3/4 值）或显式 padding-left/top
    const padSide = (block: string, side: 'top' | 'left'): number => {
      const explicit = block.match(new RegExp(`padding-${side}:\\s*(-?[\\d.]+)px`))
      if (explicit) return Number.parseFloat(explicit[1])
      const vals = (block.match(/padding:\s*([^;]+);/)?.[1] ?? '')
        .trim()
        .split(/\s+/)
        .map((v) => Number.parseFloat(v))
      if (vals.length === 1) return vals[0]
      if (vals.length === 2) return side === 'top' ? vals[0] : vals[1]
      if (vals.length === 3) return side === 'top' ? vals[0] : vals[1]
      if (vals.length === 4) return side === 'top' ? vals[0] : vals[3]
      return NaN
    }
    const panelBlocks = extractBlocks(css, /(?:^|\n)[ \t]*\.jypop \.jypop-title-panel \{/)
    const h1Blocks = extractBlocks(css, /(?:^|\n)[ \t]*\.jypop \.juya-masthead h1 \{/)
    const narrow = extractBlocks(css, /@media \(max-width: 520px\) \{/).join('\n')
    const inNarrow = (block: string): boolean => narrow.includes(block)
    const maxMargin = (blocks: string[]): number =>
      Math.max(
        0,
        ...blocks
          .map((b) => Number.parseFloat(b.match(/margin-left:\s*(-?[\d.]+)px/)?.[1] ?? 'NaN'))
          .filter(Number.isFinite)
      )
    // 基础上下文：面板 padding-left + 媒体块外 h1 margin-left ≥ 44（星宽外缘 40 + 4px 富余）
    const basePanel = panelBlocks.find((b) => !inNarrow(b)) ?? ''
    expect(basePanel, '基础标题面板规则应存在').toBeTruthy()
    expect(
      padSide(basePanel, 'left') + maxMargin(h1Blocks.filter((b) => !inNarrow(b))),
      '基础面板左留白合计 ≥ 44'
    ).toBeGreaterThanOrEqual(44)
    expect(padSide(basePanel, 'top'), '面板 padding-top ≥ 12（星形 top:-12px 不出面板）').toBeGreaterThanOrEqual(12)
    // 窄窗上下文：520px 块内面板 padding-left + h1 margin-left 同样 ≥ 44
    const narrowPanel = panelBlocks.find((b) => inNarrow(b)) ?? ''
    expect(narrowPanel, '窄窗标题面板补值规则应存在').toBeTruthy()
    expect(
      padSide(narrowPanel, 'left') + maxMargin(h1Blocks.filter((b) => inNarrow(b))),
      '窄窗面板左留白合计 ≥ 44'
    ).toBeGreaterThanOrEqual(44)
    expect(basePanel, 'grid 行内防长标题撑破面板').toContain('min-width: 0')
  })

  it('⑥ 期号面板 padding ≥10px：56px 期号 -7° 斜置角不出黄面板（旋转 bbox 高约 73px > 56px 内容盒）', () => {
    const padding = (issuePanel().match(/padding:\s*([^;]+);/)?.[1] ?? '')
      .trim()
      .split(/\s+/)
      .map((v) => Number.parseFloat(v))
    expect(padding[0], '期号面板 padding-top 覆盖斜置外溢角').toBeGreaterThanOrEqual(10)
  })

  it('⑦ 新面板规则零 animation/transition（静态构成，.juya-root 永无 animation）', () => {
    for (const [name, rule] of [
      ['刊头', masthead()],
      ['标题面板', titlePanel()],
      ['期号面板', issuePanel()],
      ['色带', strip()]
    ] as const) {
      expect(rule, `${name}不得新增动效`).not.toMatch(/animation|transition/)
    }
  })

  it('⑧ 暗侧拼贴：刊头沟槽改暗 + 面板硬阴影随暗侧语言（深紫 #4a2d7a），全部复合选择器形态', () => {
    const darkMasthead =
      css.match(/\[data-juya-variant='pop-dark'\]\.jypop \.juya-masthead \{[^}]*\}/)?.[0] ?? ''
    expect(darkMasthead, '暗侧刊头沟槽覆盖应存在').toContain('background: #141414')
    const darkTitle =
      css.match(/\[data-juya-variant='pop-dark'\]\.jypop \.jypop-title-panel \{[^}]*\}/)?.[0] ?? ''
    expect(darkTitle, '暗侧标题面板阴影应随暗侧硬阴影语言').toContain('box-shadow: 6px 6px 0 #4a2d7a')
  })
})

describe('nocturne 排版层级守卫（2026-10-12，#6；同日合并复核修正 A/B）', () => {
  // 需求：docs/juyathemesworks/nocturne/nocturne-dark.md §6（决策 10 导语高亮窗）+ §7.1（决策 11 栏目 h2 发丝线），仅暗侧。
  // 真值一律从 CSS 规则里 regex 抠出后再断言（注释可自证，规则才是被浏览器消费的东西）；
  // 对比度一律自己按 alpha 合成后实算（tokenHex 读不了 rgba）。
  //
  // 合并复核修掉两处真实缺陷，本组随之改口径：
  //   A) 对比度守卫原断言 **4.80** 面 —— 那是「首层雾覆盖为 0、且不含导语自身 drop-shadow 底面贡献」
  //      的**不可达面**。`.juya-scene` 是 `position: sticky; top: 0`（**视口锚定**，不是文档锚定），
  //      滚动时导语会移到滚动口顶端，正落在顶部锚定的雾层最强处 ⇒ 最坏面出现在「滚动到顶端的窄窗」。
  //      本组⑥ 改为锁**可达最坏面**（真实浏览器实测 + 静态模型复算）。旧 4.80 面不再作为断言面（只在
  //      注释里留作对照：它比可达最坏面高 ≈0.5，正是「用错可达性模型」的量化后果）。
  //   B) 本票两条规则原写作**共享** `.jynoct`，把 nocturne-light 也改了（需求 §0 声明范围仅暗侧、
  //      §9 把「nocturne-light 任何改动」列为不做）。现收窄为
  //      `[data-juya-variant='nocturne-dark'].jynoct …`；本组新增静态守卫锁死该形态。
  //      **交叉引用（#8 的共享形态不违反本条）**：收窄只适用于**样式取值**规则（导语底/内衬、
  //      栏目线、hover、序号微光）。#8 的 `.jynoct .jynoct-overflow-media` 是**模板结构**变化
  //      （`IssueView` 无 variantId 分支 ⇒ 两变体共用骨架），必须共享，否则 nocturne-light 会
  //      渲染出无样式的裸容器。详见「图文回流守卫」组头与 juya.css 该规则头的例外说明。
  const NIGHT = 'nocturne-dark'

  /** 暗侧变体专属复合规则块（缺陷 B 修正后的正确形态）：`[data-juya-variant='nocturne-dark'].jynoct <rest> { … }` */
  const darkRule = (rest: string): string =>
    extractBlock(css, new RegExp(`\\[data-juya-variant='nocturne-dark'\\]\\.jynoct ${rest} \\{`))

  /** 剥掉 CSS 注释（注释里可以自由解释「曾经怎么写、为什么不能那样写」，规则体才是被消费的东西） */
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '')

  /** 暗侧 `.juya-lead` 的两个复合规则块：[0] 底色/内衬、[1] 左侧发光（同选择器两块，按出现顺序） */
  const leadDarkBlocks = (): string[] =>
    extractBlocks(css, /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-lead \{/)

  /** 取 token 块内 rgba() 颜色（alpha 合成实算用；同 #3 守卫） */
  const tokenRgba = (block: string, name: string): { rgb: number; alpha: number } => {
    const m = block.match(
      new RegExp(
        `${name.replace(/-/g, '\\-')}:\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\s*\\)`
      )
    )
    if (!m) return { rgb: Number.NaN, alpha: Number.NaN }
    return { rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]), alpha: Number(m[4]) }
  }

  /** 半透明前景按 alpha 合成到不透明底色之上（模块级 overRgba 的别名，签名不变） */
  const over = overRgba

  /** 声明里的 4 个长度值（padding 简写；2 值简写按 CSS 规则展开为 4 值） */
  const lengths = (value: string): number[] =>
    value
      .split(/\s+/)
      .map((v) => Number.parseFloat(v))
      .filter((n) => !Number.isNaN(n))

  /** 声明里的 px 数值列表 */
  const px = (value: string): number[] =>
    [...value.matchAll(/([\d.]+)px/g)].map((m) => Number.parseFloat(m[1]))

  /** 导语区（暗侧两个复合规则块的合并文本）：发光规则须在此区间内 */
  const leadArea = (): string => leadDarkBlocks().join('\n')

  /** 把渐变里的 `var(--jy-*)` 解析成 rgb 三元组文本（色相来源断言用：token 解析后仍须命中具体通道值）。
   *  只解析本组用到的 6 位 hex token；解析不到的原样保留（断言会因此转红，不会静默放过）。 */
  const resolveGradientHues = (grad: string, token: string): string => {
    let out = grad
    for (const m of grad.matchAll(/var\((--jy-[\w-]+)\)/g)) {
      const hex = tokenHex(token, m[1])
      if (Number.isNaN(hex)) continue
      const rgb = `rgba(${(hex >> 16) & 0xff}, ${(hex >> 8) & 0xff}, ${hex & 0xff})`
      out = out.split(m[0]).join(rgb)
    }
    return out
  }

  it('① 导语底色 alpha 从 4% 白提到 0.08–0.10（从规则抠真值，非注释）', () => {
    // 缺陷 B 修正后导语规则是暗侧复合形态（原共享 `.jynoct` 会把内衬一并施加到 nocturne-light）
    const lead = decl(darkRule('\\.juya-lead'), 'background')
    const leadBg = tokenRgba(variantBlock(NIGHT), '--jy-lead-bg')
    expect(lead, "[data-juya-variant='nocturne-dark'].jynoct .juya-lead 应有 background 声明").toBeTruthy()
    expect(leadBg.alpha, 'nocturne-dark --jy-lead-bg 应为 rgba').not.toBeNaN()
    // 底色可能落在 token 上（background: var(--jy-lead-bg)）或规则内字面 rgba，两条路径都还原成同一个 alpha 真值
    const alpha = /var\(--jy-lead-bg\)/.test(lead)
      ? leadBg.alpha
      : Number.parseFloat(lead.match(/rgba\([^)]*?,\s*([\d.]+)\s*\)/)?.[1] ?? 'NaN')
    expect(alpha, `导语底色 alpha 实测 ${alpha} 应落在 0.08–0.10`).toBeGreaterThanOrEqual(0.08)
    expect(alpha, `导语底色 alpha 实测 ${alpha} 应落在 0.08–0.10`).toBeLessThanOrEqual(0.1)
    expect(alpha, '不得残留近不可见的 4% 白').toBeGreaterThan(0.04)
    // 非文本 UI 门槛：底色块本身是装饰性高亮窗，不承载文字，但须确认它确实提亮（对 --jy-bg 可分辨）
    expect(contrast(over(leadBg, tokenHex(variantBlock(NIGHT), '--jy-bg')), tokenHex(variantBlock(NIGHT), '--jy-bg')),
      '导语底色对 --jy-bg 应可分辨（>1）').toBeGreaterThan(1)
  })

  it('② 导语左侧渐变竖线：3px 进边框区、靛蓝→品红→透明（禁 text-shadow / 禁块级 drop-shadow / 禁外发光）', () => {
    // 2026-10-20 #18 / SPEC 批次 B4：竖线由「单色实线 + 外发光」改为「一条渐变光」，
    // 外发光移除（设计决策：避免渐变竖线与外发光两套光语言；与文字对比度无关）。
    // 方案 (d)：保留 3px 透明边框承载渐变，渐变用 background-image 画进 border 区，
    // origin 与 clip 同为 border-box（绝不用 padding-box —— 那会让竖线上下淡出端露出裸页面底）。
    const rule = darkRule('\\.juya-lead')
    const barRule = leadDarkBlocks().find((b) => /border-left|background-image/.test(b)) ?? ''
    expect(barRule, '导语竖线规则（暗侧复合形态）应存在').toBeTruthy()
    const body = stripComments(barRule)
    // 几何不变：基层 3px 边框宽度保留，只把颜色换成 transparent
    const baseLeft = decl(css.match(/(?:^|\n)\.juya-lead \{[^}]*\}/)?.[0] ?? '', 'border-left')
    expect(px(baseLeft)[0], '基层竖线宽度应保持 3px').toBe(3)
    const left = decl(body, 'border-left')
    expect(left, '暗侧须保留 border-left（几何由边框宽度承载）').toBeTruthy()
    expect(px(left)[0], '竖线宽度应保持 3px').toBe(3)
    expect(left, '边框本体须为 transparent（颜色由渐变绘制）').toContain('transparent')
    // 渐变只占边框条：3px 宽 × 100% 高，贴左上；origin+clip 同 border-box
    const grad = decl(body, 'background-image')
    expect(grad, '竖线渐变应写在 background-image').toContain('linear-gradient')
    expect(grad, '渐变走向应为纵向（to bottom / 180deg）').toMatch(/to bottom|180deg/)
    expect(decl(body, 'background-size'), '渐变尺寸应为 3px × 100%（只占边框条）').toMatch(/3px\s+100%/)
    expect(decl(body, 'background-position'), '渐变应贴左边框外侧').toMatch(/left top|0 0/)
    expect(decl(body, 'background-origin'), '渐变的绘制原点须为 border-box').toBe('border-box')
    expect(
      decl(body, 'background-clip'),
      '渐变的裁剪须为 border-box（底色铺进边框区，上下淡出两端才不会露出裸页面底）'
    ).toBe('border-box')
    expect(css, '绝不得用 padding-box（会让竖线上下淡出两端露出 3px 裸页面底）').not.toMatch(
      /background-(?:clip|origin)\s*:\s*padding-box/
    )
    // 色相来源：靛蓝 --jy-focus #8b97ff = 139,151,255（token 解析后核对）+ 品红字面 rgba(200,90,180,α)
    const hues = resolveGradientHues(grad, variantBlock(NIGHT))
    expect(hues, '渐变须含靛蓝色相来源 139,151,255（--jy-focus）').toContain('139, 151, 255')
    expect(grad, '渐变须含品红粉色相来源字面 rgba(200,90,180,…)').toMatch(
      /rgba\(\s*200\s*,\s*90\s*,\s*180\s*,/
    )
    const magentaAlpha = Number.parseFloat(
      grad.match(/rgba\(\s*200\s*,\s*90\s*,\s*180\s*,\s*([\d.]+)\s*\)/)?.[1] ?? 'NaN'
    )
    expect(Number.isNaN(magentaAlpha), '品红端应为字面 rgba 且带 alpha').toBe(false)
    expect(
      magentaAlpha,
      `品红端 alpha 实测 ${magentaAlpha}：复用色相但不复用 n3 雾记号 0.025（直接用几乎不可见）`
    ).toBeGreaterThanOrEqual(0.5)
    expect(magentaAlpha, '品红端仍须克制（≤0.6，不抢正文）').toBeLessThanOrEqual(0.6)
    // 两端透明：首行/末行回到「8% 白叠底」（= 导语底 token），而非裸页面底
    expect(grad, '渐变须从透明起（首行回到 8% 白叠底）').toMatch(/transparent\s+0%/)
    expect(grad, '渐变须以透明收（末行回到 8% 白叠底）').toMatch(/transparent\s+100%/)
    // 外发光移除：只禁「非 inset」的投影（保留将来加 inset 内顶高光的空间）
    const shadows = [...body.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].map((m) => m[1].trim())
    for (const s of shadows) {
      expect(s, `导语规则体内不得有非 inset 的 box-shadow（实测：${s}）`).toContain('inset')
    }
    // **全量扫描**（2026-10-20 收口修正）：暗侧 `.juya-lead` 不止一条规则（底色/文字色、竖线几何、
    // 内衬各一条）。只查带 `border-left` 的那条，等于「给另一条加外发光不会转红」—— 收口 Spec 评审
    // 抓到的守卫盲区。此处按选择器前缀扫**全部**暗侧导语规则体，任一条出现非 inset 阴影即红。
    const leadBodies = [
      ...css.matchAll(
        /\[data-juya-variant='nocturne-dark'\]\.jynoct[^{}]*\.juya-lead[^{}]*\{([^}]*)\}/g
      )
    ].map((m) => m[1])
    expect(leadBodies.length, '应至少匹配到两条暗侧导语规则').toBeGreaterThanOrEqual(2)
    for (const leadBody of leadBodies) {
      for (const s of [...leadBody.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].map((m) => m[1].trim())) {
        expect(s, `任意暗侧导语规则体内不得有非 inset 的 box-shadow（实测：${s}）`).toContain(
          'inset'
        )
      }
    }
    // 块级 drop-shadow 会按元素 alpha 轮廓（含导语 0.08 半透明底）整片垫在矩形底下 ——
    // 既是「整框泛光」而非票面要的「竖线发光」，也是把 muted 压到 4.4744（<AA 4.5）的唯一分量。
    expect(body, '导语规则体内不得出现 filter: drop-shadow').not.toMatch(/filter\s*:\s*drop-shadow/)
    expect(body, '导语规则体内不得出现 drop-shadow() 调用').not.toMatch(/drop-shadow\(/)
    expect(body, '导语区禁用 text-shadow').not.toMatch(/text-shadow\s*:\s*[^n\s]/)
    // 文字色：本票（#6）不改，但 #13（SPEC 批次 B1）已把暗侧导语提亮到**专用记号** --jy-lead-text，
    // 故断言随之指向新记号，并**明确禁止**再退回 muted —— 那正是 #13 要修的「导语比正文暗一倍」。
    // （口径未放宽：仍锁死一个具体 token，且多一条反向断言。）
    const leadColor = decl(rule, 'color') || decl(css.match(/(?:^|\n)\.juya-lead \{[^}]*\}/)?.[0] ?? '', 'color')
    expect(leadColor, '导语文字色须走专用记号 --jy-lead-text（#13 起）').toContain(
      'var(--jy-lead-text)'
    )
    expect(leadColor, '导语不得再复用 --jy-muted（#13 的验收红线）').not.toContain('var(--jy-muted)')
  })

  it('③ 导语内边距加大：4 边均大于基层 padding: 8px 12px，与正文段落形成层级差', () => {
    const rule = leadDarkBlocks()[0] ?? ''
    const own = lengths(decl(rule, 'padding'))
    expect(own.length, "[data-juya-variant='nocturne-dark'].jynoct .juya-lead 须自带 padding 覆写").toBe(4)
    const [top, right, bottom, left] = own
    // 基层 .juya-lead { padding: 8px 12px } = 8px 12px 8px 12px
    expect(top, '上内边距应大于基层 8px').toBeGreaterThan(8)
    expect(right, '右内边距应大于基层 12px').toBeGreaterThan(12)
    expect(bottom, '下内边距应大于基层 8px').toBeGreaterThan(8)
    expect(left, '左内边距应大于基层 12px（竖线之外再让出呼吸）').toBeGreaterThan(12)
    // 层级差：正文段落是 14.5px/1.8 且零内边距（基层 .juya-entry p:not(.juya-links-label)），
    // 导语自带 ≥12px 四边内衬 + 13.5px 字号 —— 本断言锁住「零内边距」对照面的存在，防上游把段落也加上内衬
    expect(
      css.match(/\.juya-entry p:not\(\.juya-links-label\) \{[^}]*\}/)?.[0] ?? '',
      '正文段落对照面（14.5px/1.8、无 padding）应保持'
    ).toMatch(/font-size:\s*14\.5px/)
  })

  it('④ 栏目 h2：padding-bottom 8px + 1px 渐变发丝线（青白→靛蓝→透明，右端淡出，几何不变）', () => {
    // 2026-10-20 #18 / SPEC 批次 B4：栏目线改为渐变并从右端淡出，与刊头极光呼应。
    // 几何不变：仍是 1px 下边框 + 8px 下内衬（nocturne-geometry.spec 以 borderBottomWidth=1px 为对齐基准）。
    const rule = darkRule('\\.juya-section > h2')
    expect(rule, "[data-juya-variant='nocturne-dark'].jynoct .juya-section > h2 规则应存在").toBeTruthy()
    expect(decl(rule, 'padding-bottom'), 'h2 下内边距应为 8px（几何不变）').toBe('8px')
    const border = decl(rule, 'border-bottom')
    expect(border, 'h2 下边框应为 1px 发丝线').toBeTruthy()
    expect(px(border)[0], '发丝线宽度仍为 1px（几何不变）').toBe(1)
    expect(border, '边框本体透明，颜色由渐变绘制').toContain('transparent')
    // 渐变：只占 1px 边框条（100% × 1px，贴左下），origin+clip 同 border-box
    const body = stripComments(rule)
    const grad = decl(body, 'background-image')
    expect(grad, '栏目线渐变应写在 background-image').toContain('linear-gradient')
    expect(grad, '栏目线为横向渐变').toMatch(/to right|90deg/)
    expect(decl(body, 'background-size'), '渐变尺寸应为 100% × 1px（只占下边框条）').toMatch(
      /100%\s+1px/
    )
    expect(decl(body, 'background-position'), '渐变应贴底边').toMatch(/left bottom|0 100%/)
    expect(decl(body, 'background-origin'), '渐变的绘制原点须为 border-box').toBe('border-box')
    expect(decl(body, 'background-clip'), '渐变的裁剪须为 border-box').toBe('border-box')
    // 色相：青白（刊头极光亮脊 rgba(214,236,255)）→ 靛蓝（--jy-accent 色相 110,123,255）→ 透明
    expect(grad, '起点须为青白色相 rgba(214,236,255,…)').toMatch(
      /rgba\(\s*214\s*,\s*236\s*,\s*255\s*,/
    )
    const startAlpha = Number.parseFloat(
      grad.match(/rgba\(\s*214\s*,\s*236\s*,\s*255\s*,\s*([\d.]+)\s*\)/)?.[1] ?? 'NaN'
    )
    expect(Number.isNaN(startAlpha), '起点 alpha 应可解析').toBe(false)
    expect(startAlpha, `起点 alpha 实测 ${startAlpha}：不得高于现有 0.22（保持发丝感）`).toBeLessThanOrEqual(
      0.22
    )
    expect(grad, '中段须为靛蓝色相 rgba(110,123,255,…)').toMatch(
      /rgba\(\s*110\s*,\s*123\s*,\s*255\s*,/
    )
    expect(grad, '右端须淡出至透明').toMatch(/transparent\s+100%/)
    // h2 不得把背景裁剪到文字形状（否则渐变会被裁成字形而不是一条线）
    expect(stripComments(noctSection()), '栏目 h2 相关规则不得出现 background-clip: text').not.toMatch(
      /juya-section[^{}]*\{[^}]*background-clip:\s*text/
    )
    // 实测留档：起点青白叠 --jy-bg 后仍可见但克制（不是 3:1 分隔件而是装饰发丝线，口径同 §7.1）
    const block = variantBlock(NIGHT)
    const bg = tokenHex(block, '--jy-bg')
    const startStop = { rgb: 0xd6ecff, alpha: startAlpha }
    const startLine = over(startStop, bg)
    const startContrast = contrast(startLine, bg)
    expect(startContrast, `青白起点对 --jy-bg 实测 ${startContrast.toFixed(3)} 应可分辨`).toBeGreaterThan(1)
    expect(
      startContrast,
      '栏目渐变线仍是装饰发丝线（<3:1，需求 §7.1 的克制口径，已留档）'
    ).toBeLessThan(3)
    // 反证：起点青白（0xd6ecff）叠到 --jy-bg 上需 alpha ≈0.40 才够 3:1 —— 那会破坏发丝感，
    // 故把上限锁在 0.22（现取值 1.78:1，与旧 0.22 白线的 1.91:1 同量级、同属装饰分隔件）。
    expect(
      contrast(over({ rgb: 0xd6ecff, alpha: 0.34 }, bg), bg),
      'alpha 0.34 仍 <3（证明 0.22 上限是取舍而非疏漏）'
    ).toBeLessThan(3)
    expect(
      contrast(over({ rgb: 0xd6ecff, alpha: 0.4 }, bg), bg),
      'alpha 0.40 才够 3:1'
    ).toBeGreaterThanOrEqual(3)
  })

  it('⑤ 反证：条目分隔线仍用 --jy-border 0.08，未被一并提到 0.22（票面红线）', () => {
    const entry = noctRule('\\.juya-entry')
    expect(entry, '.jynoct .juya-entry 规则应存在').toBeTruthy()
    expect(decl(entry, 'border-bottom'), '条目分隔线应维持 var(--jy-border)').toBe(
      '1px solid var(--jy-border)'
    )
    // --jy-border token 本身不得被提到 0.22（提了会同时抬高条目线/图边/回流带，与「克制」冲突）
    expect(
      tokenRgba(variantBlock(NIGHT), '--jy-border').alpha,
      '--jy-border 应保持 0.08'
    ).toBeCloseTo(0.08, 3)
    // 整份 css 不得出现把条目分隔线抬到 0.22 的覆写
    expect(css, '不得存在提高条目分隔线 alpha 的覆盖规则').not.toMatch(
      /\.jynoct \.juya-entry \{[^}]*0\.22/
    )
    expect(css, 'nocturne 段不得把 --jy-border 提到 0.22').not.toMatch(
      /\[data-juya-variant='nocturne-(?:dark|light)'\][^{}]*\{[^}]*--jy-border:[^;}]*0\.22/
    )
    // 回流带（#8）用同一条 --jy-border 语言，同样不得被抬
    expect(noctRule('\\.jynoct-overflow-media'), '回流带仍走 --jy-border').toContain(
      'border-top: 1px solid var(--jy-border)'
    )
  })

  it('⑥ 可达最坏面：导语滚到滚动口顶端时 --jy-lead-text 对真实合成底 ≥ 4.5（且留 ≥0.05 余量）', () => {
    // 2026-10-31 星尘夜空重做后，导语行实读 --jy-lead-text（#13 起），muted 只用于元信息；
    // 静态模型仍取「首个雾层峰值 + 导语底 0.08」，与审计脚本 fogAt 同一几何（n1 145%×125% @ 0% 0%）。
    const block = variantBlock(NIGHT)
    const bg = tokenHex(block, '--jy-bg')
    const muted = tokenHex(block, '--jy-muted')
    const leadText = tokenHex(block, '--jy-lead-text')
    const leadBg = tokenRgba(block, '--jy-lead-bg')
    expect(muted, `${NIGHT} --jy-muted 应为 6 位 hex`).not.toBeNaN()
    expect(leadText, `${NIGHT} --jy-lead-text 应为 6 位 hex`).not.toBeNaN()

    // ---- 前提 1：场景层是**视口锚定**（sticky top:0）而非文档锚定 —— 这是「最坏面可达」的根因。
    //      原守卫用文档坐标（y≈45%）论证「导语不被 nebula 覆盖」，前提本身不成立。 ----
    const scene = extractBlock(css, /(?:^|\n)\.juya-scene \{/)
    expect(scene, '.juya-scene 规则应存在').toBeTruthy()
    expect(
      decl(scene, 'position'),
      '根因：.juya-scene 是 sticky（视口锚定）⇒ 滚动到顶端时导语正落在顶部锚定的雾层最强处'
    ).toBe('sticky')
    expect(Number.parseFloat(decl(scene, 'top')), '根因：sticky top: 0（场景盒与滚动口顶端对齐）').toBe(0)
    expect(decl(scene, 'height'), '场景盒 100vh（未扣 128px chrome，见 #2/#1 约定）').toBe('100vh')

    // ---- 前提 2：最上层雾 --jy-nebula-1 锚在场景左上角（0% 0%）：滚动到顶端 + 窄窗时在导语文字左缘最强 ----
    const neb = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{/
    )
    expect(neb, 'nocturne-dark 的 nebula 规则应存在').toBeTruthy()
    const grad = neb.match(
      /radial-gradient\(\s*([\d.]+)%\s+([\d.]+)%\s+at\s+([\d.]+)%\s+([\d.]+)%\s*,\s*var\(--jy-nebula-1\)\s*,\s*transparent\s+([\d.]+)%\s*\)/
    )
    expect(grad, '首层雾应为 var(--jy-nebula-1) 的椭圆径向渐变').toBeTruthy()
    const rxPct = Number(grad![1])
    const ryPct = Number(grad![2])
    expect(Number(grad![3]), '首层雾锚在场景左边缘（x=0%，最坏面即在文字左缘）').toBe(0)
    expect(Number(grad![4]), '首层雾锚在场景顶边（y=0%，滚动到顶端时最强）').toBe(0)
    const stopPct = Number(grad![5])
    const n1 = tokenRgba(neb, '--jy-nebula-1')
    expect(n1.alpha, '--jy-nebula-1 应为 rgba').not.toBeNaN()

    // ---- 前提 3（#18 改写后的防回退断言）：外发光已移除（设计决策：避免渐变竖线与外发光
    //      两套光语言；与文字对比度无关 —— 外阴影按规范只绘在 border-box 之外，从不进入文字背景）。
    //      竖线是一条画进边框区的渐变光；块级 `filter: drop-shadow` 仍禁用（取元素 alpha 轮廓，
    //      会把矩形整片垫在底下被半透明底透出）。 ----
    const leadBody = stripComments(leadArea())
    expect(leadBody, '导语规则体内不得出现 filter: drop-shadow（须走边框区渐变竖线）').not.toMatch(
      /filter\s*:\s*drop-shadow/
    )
    expect(leadBody, '导语规则体内不得出现 drop-shadow() 调用').not.toMatch(/drop-shadow\(/)
    // 只禁「非 inset」的投影：外发光回归会转红，将来加内顶高光（inset 0 1px 0 …）仍可写
    const leadShadows = [...leadBody.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].map((m) => m[1].trim())
    for (const s of leadShadows) {
      expect(s, `导语规则体内不得有非 inset 的 box-shadow（实测：${s}）`).toContain('inset')
    }

    // ---- 可达最坏面几何（浏览器实测口径：六档视口里 vw=700 最坏；导语文字左缘 = 47px，
    //      由 .juya-issue(≤700px 居中 / 24px 内衬) + .juya-entry(2px) + 3px 竖线 + 18px 左内衬 推出）----
    const VW = 700
    const VH = 800
    const TEXT_LEFT = 47
    const r = Math.hypot(TEXT_LEFT / ((rxPct / 100) * VW), 0 / ((ryPct / 100) * VH))
    const cover = Math.max(0, 1 - r / (stopPct / 100))
    const fog = { rgb: n1.rgb, alpha: n1.alpha * cover }
    // 场景雾 → 底色，再叠导语底（source-over 逐层合成，顺序即 CSS 绘制顺序的逆）
    const surface = over(leadBg, over(fog, bg))
    const model = contrast(leadText, surface)

    // 六档视口真实浏览器实测（Playwright；把带导语的条目滚到滚动口顶端、导语文字贴顶；
    // dust 为 1~1.6px 装饰微粒、亮星是稀疏大 tile（6px 中位数滤除），取背景梯度真值；
    // 鼠标移出条目以免 `.juya-entry:hover` 叠加 —— 暗侧 hover 已撤背景微亮）。
    // 2026-10-31 星尘夜空（n1 145%×125% / alpha 0.105 / 停靠 82%）的可达最坏面：
    //   审计脚本（scripts/nocturne-contrast-audit.mjs，700 视口）6.4370；
    //   E2E 栅格化实测（tests/e2e/contrast.spec.ts）6.5257。
    // 旧值（muted 档 4.6567 / 0.055 窄窗 4.6046 / #18192a 合成面）全部过期，不作断言面。
    const MEASURED_WORST = 6.437
    expect(model, `静态模型复算 ${model.toFixed(3)} 不得高于实测（模型应保守）`).toBeLessThanOrEqual(
      MEASURED_WORST + 0.02
    )
    expect(
      MEASURED_WORST - model,
      `静态模型与实测差 ${(MEASURED_WORST - model).toFixed(3)} 应在保守带内（≤0.15）`
    ).toBeLessThan(0.15)
    // 需求 §3.1 的 AA 目标：可达最坏面 ≥ 4.5
    expect(model, `可达最坏面静态复算 ${model.toFixed(3)} 须 ≥ AA 4.5`).toBeGreaterThanOrEqual(4.5)
    expect(
      MEASURED_WORST,
      '可达最坏面实算值（改 n1 alpha/几何或 --jy-lead-bg 会撞这条，须同步复测）须 ≥ 4.5 且留 ≥0.05 余量'
    ).toBeGreaterThanOrEqual(4.55)
    // 同一最坏面上元信息（--jy-muted）也须达标：它是题注/日期的实际字色
    expect(contrast(muted, surface), `同一雾面 muted 实算 ${contrast(muted, surface).toFixed(3)}`).toBeGreaterThanOrEqual(
      4.5
    )
  })

  it('⑦ 范围：nocturne-light 保留 4% 导语底；破晓新增的亮侧导语是独立复合规则，栏目线仍不越界', () => {
    const light = variantBlock('nocturne-light')
    expect(light, 'nocturne-light --jy-lead-bg 应保持 4% 暗' ).toContain(
      '--jy-lead-bg: rgba(15, 15, 24, 0.04);'
    )
    // 2026-10-31 亮侧破晓解冻：导语覆写合法，但必须写成亮侧复合形态。
    expect(
      extractBlock(css, /\[data-juya-variant='nocturne-light'\]\.jynoct \.juya-lead \{/),
      '亮侧导语覆写必须为复合形态'
    ).toBeTruthy()
    expect(css, '不得出现 nocturne-light 的栏目线覆写（破晓不新增栏目线）').not.toMatch(
      /\[data-juya-variant='nocturne-light'\][^{}]*\{[^}]*juya-section/
    )
    // 缺陷 B 静态守卫：本票两条规则必须是**暗侧复合形态**，且不得存在共享 `.jynoct` 版本
    // （共享版会把内衬 / 1px 白线一并施加到 nocturne-light）。
    expect(darkRule('\\.juya-lead'), "导语规则应为 [data-juya-variant='nocturne-dark'].jynoct .juya-lead").toBeTruthy()
    expect(
      darkRule('\\.juya-section > h2'),
      "栏目线规则应为 [data-juya-variant='nocturne-dark'].jynoct .juya-section > h2"
    ).toBeTruthy()
    expect(css, '不得再有共享 .jynoct 的导语规则（会波及亮侧）').not.toMatch(
      /(?:^|\n)\.jynoct \.juya-lead \{/
    )
    expect(css, '不得再有共享 .jynoct 的栏目线规则（会波及亮侧）').not.toMatch(
      /(?:^|\n)\.jynoct \.juya-section > h2 \{/
    )
    // 暗侧观感与数值不得因收窄而改变：内衬 / padding-bottom+线 仍从暗侧复合规则读到（见 ③/④）
    expect(decl(darkRule('\\.juya-section > h2'), 'padding-bottom'), '收窄后暗侧 h2 下内衬仍在').toBe('8px')
    // 新规则只允许挂在 .jynoct 或 [data-juya-variant='nocturne-dark'].jynoct 作用域
    const headers = [...css.matchAll(/([^{}]*\.juya-lead[^{}]*)\{/g)]
      .map((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim())
      .filter((sel) => sel && !sel.startsWith('@'))
    for (const header of headers) {
      for (const part of header.split(',').map((s) => s.trim())) {
        if (!part.includes('.juya-lead')) continue
        expect(
          /^(?:\.[a-z][\w-]*|\[data-juya-variant='[^']+'\]\.jy\w+)/.test(part) ||
            /\.juya-lead$/.test(part),
          `导语规则必须带风格作用域（不得打基层）：${part}`
        ).toBe(true)
      }
    }
  })
})

describe('滚动条风格适配守卫（2026-10-11 用户指令：橘鸦风格激活时内容区滚动条跟随风格色板）', () => {
  // 约束：滚动条伪元素挂在滚动容器（.juya-root 的祖先）上，而 --jy-* 变量定义在 .juya-root（后代）
  // —— CSS 自定义属性只向下继承，滚动容器读不到任何 var(--jy-*)/var(--t-*)，
  // 因此规则形态只能是 .view-scroll:has([data-juya-variant='…'])::-webkit-scrollbar-thumb + 每变体字面色。
  const scrollbarThumbRule = (variant: string): string =>
    extractBlock(
      css,
      new RegExp(
        `(?:^|\\n)\\.view-scroll:has\\(\\[data-juya-variant='${variant}'\\]\\)::-webkit-scrollbar-thumb \\{`
      )
    )
  const editorialInnerScrollbarSelectors = [
    '.issue-widget-editorial .issue-widget-editorial-content-body::-webkit-scrollbar',
    '.issue-widget-editorial .issue-widget-editorial-content-body::-webkit-scrollbar-button',
    '.issue-widget-editorial .issue-widget-editorial-content-body::-webkit-scrollbar-thumb'
  ]
  const wabiScrollbar = ".issue-widget[data-issue-widget-variant^='wabi-'] .issue-widget-panel::-webkit-scrollbar"
  const authorizedScrollbarSelectors = [
    ...JUYA_STYLES.map(
      ({ id }) => `.view-scroll:has([data-juya-variant='${id}'])::-webkit-scrollbar-thumb`
    ),
    ...editorialInnerScrollbarSelectors,
    wabiScrollbar, wabiScrollbar + '-button', wabiScrollbar + '-thumb'
  ]
  const scrollbarRulesIn = (source: string): Array<{ selector: string; body: string }> => {
    const bare = source.replace(/\/\*[\s\S]*?\*\//g, ' ')
    return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((match) => {
      const selector = match[1]!.trim().replace(/\s+/g, ' ')
      return selector.includes('::-webkit-scrollbar')
        ? [{ selector, body: match[2]! }]
        : []
    })
  }

  it('① 变体清单驱动：注册表 16 变体各有一条 .view-scroll:has()::-webkit-scrollbar-thumb 规则（未来加变体自动纳入守卫）', () => {
    // 计数闸门：新增变体时此数须同步 bump，防止静默漏写滚动条规则
    expect(JUYA_STYLES, '注册表应为 16 变体').toHaveLength(16)
    for (const { id } of JUYA_STYLES) {
      expect(scrollbarThumbRule(id), `${id} 滚动条 thumb 规则应存在`).toBeTruthy()
    }
  })

  it('② 每条规则 background 为字面 6 位 hex（:has 容器读不到变量），且不引用任何 var()', () => {
    for (const { id } of JUYA_STYLES) {
      const rule = scrollbarThumbRule(id)
      expect(rule, `${id} background 应为字面 hex`).toMatch(/background:\s*#[0-9a-fA-F]{6}\s*;/)
      expect(rule, `${id} 不得引用 var()（滚动容器读不到 --jy-*/--t-*）`).not.toContain('var(')
    }
  })

  it('③ 仅 Editorial 与 Wabi 题签分别声明 3px、4px 局部槽，其余尺寸继承全局且全文件滚动条规则零动效', () => {
    const editorialInnerScrollbar = extractBlock(
      css,
      /(?:^|\n)\.issue-widget-editorial \.issue-widget-editorial-content-body::-webkit-scrollbar \{/
    )
    expect(editorialInnerScrollbar, 'Editorial 内容体应保留精确 3px 内层滚动槽').not.toBe('')
    expect(decl(editorialInnerScrollbar, 'width'), 'Editorial 内层滚动槽宽应为 3px').toBe('3px')
    expect(decl(editorialInnerScrollbar, 'height'), 'Editorial 内层滚动槽不应占纵向尺寸').toBe('0')
    expect(
      editorialInnerScrollbar
        .replace(/^[^{]*\{|\}$/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      'Editorial 内层滚动槽只允许声明 width: 3px; height: 0;'
    ).toBe('width: 3px; height: 0;')
    const editorialInnerButtons = extractBlock(
      css,
      /(?:^|\n)\.issue-widget-editorial \.issue-widget-editorial-content-body::-webkit-scrollbar-button \{/
    )
    expect(editorialInnerButtons, 'Editorial 内层滚动条按钮规则应存在').not.toBe('')
    expect(decl(editorialInnerButtons, 'display')).toBe('none')
    expect(decl(editorialInnerButtons, 'width')).toBe('0')
    expect(decl(editorialInnerButtons, 'height')).toBe('0')
    const wabiSize = extractBlock(css, /(?:^|\n)\.issue-widget\[data-issue-widget-variant\^='wabi-'\] \.issue-widget-panel::-webkit-scrollbar \{/)
    expect(decl(wabiSize, 'width')).toBe('4px')
    expect(decl(wabiSize, 'height')).toBe('0')
    expect(
      css.replace(editorialInnerScrollbar, '').replace(wabiSize, ''),
      '除 Editorial 与 Wabi 精确内层滚动槽外，不得重复声明 ::-webkit-scrollbar 尺寸规则（width/height 归全局）'
    ).not.toMatch(/::-webkit-scrollbar\s*\{/)
    expect(
      css.replace(/\/\*[\s\S]*?\*\//g, ' '),
      '不得声明 track 规则（track 透明继承全局）'
    ).not.toContain('::-webkit-scrollbar-track')
    const editorialBody = extractBlock(
      css,
      /(?:^|\n)\.issue-widget-editorial\[data-expanded='true'\] \.issue-widget-editorial-content-body \{/
    )
    expect(editorialBody, 'Editorial 内容体规则应存在').not.toBe('')
    expect(decl(editorialBody, 'scrollbar-width'), '覆盖继承的 thin 才能采用 3px 内层槽').toBe('auto')
    expect(decl(editorialBody, 'scrollbar-color'), '覆盖继承的纸面配色才能采用墨色 thumb').toBe('auto')
    expect(decl(editorialBody, 'scrollbar-gutter'), '六周出现滚动条时七列宽度不得跳动').toBe('stable')
    const start = css.indexOf('/* ==== 滚动条风格适配')
    expect(start, '滚动条风格适配区块应存在').toBeGreaterThanOrEqual(0)
    const scrollbarRules = scrollbarRulesIn(css)
    expect(scrollbarRules, '滚动条规则数量应为 16 + 3 + 3').toHaveLength(authorizedScrollbarSelectors.length)
    expect(
      scrollbarRules.map((rule) => rule.selector).sort(),
      '不得新增、遗漏或重复任何未授权 ::-webkit-scrollbar* 规则'
    ).toEqual([...authorizedScrollbarSelectors].sort())
    for (const rule of scrollbarRules) {
      expect(
        rule.body,
        `${rule.selector} 不得声明 animation/transition（含所有 Editorial 内层滚动条规则）`
      ).not.toMatch(/(?:^|[;{\s])(?:-webkit-)?(?:animation|transition)(?:-[a-z-]+)?\s*:/)
    }
  })

  it('④ 全局 index.css 滚动条块字节不动（通用 UI 继续用主题滚动条）', () => {
    const index = readFileSync(join(process.cwd(), 'src/renderer/styles/index.css'), 'utf-8')
    expect(index).toMatch(/::-webkit-scrollbar \{\s*width: 8px;\s*height: 8px;\s*\}/)
    expect(index).toMatch(/::-webkit-scrollbar-thumb \{\s*background: var\(--t-border\);\s*border-radius: 4px;\s*\}/)
    expect(index).toMatch(/::-webkit-scrollbar-track \{\s*background: transparent;\s*\}/)
  })

  it('⑤ view-scroll 挂类：HomeView/ReaderView 滚动容器均挂，MiniView 不在范围（Mini 无橘鸦风格）', () => {
    const home = readFileSync(join(process.cwd(), 'src/renderer/components/HomeView.tsx'), 'utf-8')
    const reader = readFileSync(join(process.cwd(), 'src/renderer/components/ReaderView.tsx'), 'utf-8')
    const mini = readFileSync(join(process.cwd(), 'src/renderer/components/MiniView.tsx'), 'utf-8')
    expect(home, 'HomeView 滚动容器应挂 view-scroll').toMatch(
      /<main className="view-scroll flex-1 overflow-y-auto">/
    )
    expect(reader, 'ReaderView 滚动容器应挂 view-scroll').toMatch(
      /<div\b[^>]*\bclassName="view-scroll flex-1 overflow-y-auto"/
    )
    expect(mini, 'MiniView 不应挂 view-scroll').not.toContain('view-scroll')
  })
})

describe('nocturne 暗侧原生件配色守卫（2026-10-20，#12 / SPEC B5a）', () => {
  // 需求：内容区原生件（滚动条 / 下拉 / 输入框）跟随**内容自身**的亮暗，而非应用主题（根元素）。
  // 结构约束：滚动容器 .view-scroll 是 .juya-root 的**祖先**，故只能 :has() 向上匹配（同滚动条先例）；
  // 变体覆盖按 AGENTS「变体覆盖选择器约定」写复合形式 `[data-juya-variant='nocturne-dark'].jynoct`
  // （变体属性与风格类恒挂同一根元素，带空格的后代形式永不匹配）。
  const RULE_OPEN =
    /(?:^|\n)\.view-scroll:has\(\[data-juya-variant='nocturne-dark'\]\.jynoct\)\s*\{/
  const rule = (): string => extractBlock(css, RULE_OPEN).replace(/^\n/, '')
  /** 剥注释（就地替换为空格）：注释里提到 nocturne-light / color-scheme 不得计入声明面 */
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, ' ')

  it('① 滚动容器声明 color-scheme: dark（滚动条与原生控件取容器的 used color-scheme）', () => {
    expect(rule(), 'nocturne-dark 的 .view-scroll:has() 配色规则应存在').toBeTruthy()
    expect(decl(rule(), 'color-scheme'), '滚动容器应是暗色方案').toBe('dark')
  })

  it('② 作用域限定 nocturne 暗侧：复合形式、亮侧不声明、独此一条', () => {
    expect(RULE_OPEN.test(bare), '必须复合形式（.jynoct 紧贴变体属性，无空格后代）').toBe(true)
    const declarations = [...bare.matchAll(/color-scheme\s*:/g)]
    expect(declarations, 'juya.css 只允许本票这一条 color-scheme 声明').toHaveLength(1)
    const at = declarations[0].index ?? 0
    const host = bare.slice(bare.lastIndexOf('}', at) + 1, at)
    expect(host, '声明的宿主必须带滚动容器选择器（区域级，不写根元素）').toContain(
      ".view-scroll:has([data-juya-variant='nocturne-dark'].jynoct)"
    )
    expect(bare, 'nocturne-light 不得声明配色方案（§9 亮侧不在范围）').not.toMatch(
      /nocturne-light[^{}]*\{[^}]*color-scheme/
    )
  })

  it('③ 不落内容根与根元素，且主题注入链路无变体感知（两套配色互不覆盖）', () => {
    expect(
      extractBlock(bare, /(?:^|\n)\.juya-root\s*\{/),
      '内容根不得声明 color-scheme'
    ).not.toContain('color-scheme')
    expect(bare, 'juya.css 不得给 html/body/:root 声明 color-scheme').not.toMatch(
      /(?:^|\n)(?:html|body|:root)[^{}]*\{[^}]*color-scheme/
    )
    // 主题注入链路保持主题级原样：只写根元素，不感知 juya 变体/滚动容器
    const applyTheme = readFileSync(
      join(process.cwd(), 'src/renderer/theme/applyTheme.ts'),
      'utf-8'
    )
    expect(applyTheme, '主题注入仍写根元素 colorScheme').toContain('root.style.colorScheme')
    expect(applyTheme, '主题注入不得感知 juya 变体（区域级配色只在 juya.css）').not.toMatch(
      /juya|jynoct|view-scroll/
    )
  })
})

describe('nocturne 刊头 neon 守卫（2026-10-12，#4）', () => {
  // 需求：docs/juyathemesworks/nocturne/nocturne-dark.md §4.2（静态辉光近层 .28 / 远层 .12；呼吸 9s alternate，
  // 近层 alpha .22 ↔ .32 摆动；alpha 沿用 --jy-accent #6e7bff）。区间两端以关键帧声明为真值断言。
  // 硬约束（AGENTS.md / §10 红线 2）：background-clip:text 上禁用 text-shadow——它会盖住渐变填充
  // （Chromium 绘制顺序，y2k 已踩坑），辉光只能用 filter: drop-shadow。
  // 结构约束（红线 3）：动画只挂刊头子层，.juya-root 永无 animation。
  const DARK = "\\[data-juya-variant='nocturne-dark'\\]"
  const masthead = `${DARK}\\.jynoct \\.juya-masthead h1`
  /** 基础刊头规则 `.jynoct .juya-masthead h1 { … }`（行首锚定：暗侧变体前缀规则不始于行首故不误命中） */
  const mastheadRule = (): string =>
    extractBlock(css, /(?:^|\n)\.jynoct \.juya-masthead h1 \{/).replace(/^\n/, '')
  /** 决定本条票的暗侧复合选择器规则（辉光 + 呼吸挂载点） */
  const darkRule = (): string =>
    extractBlock(css, new RegExp(`(?:^|\\n)${masthead} \\{`)).replace(/^\n/, '')
  /** 首条形如 `<selector> { … }` 的规则块（行首锚定，避免被变体前缀复合选择器规则包含匹配） */
  const ruleOf = (selector: string): string =>
    extractBlock(css, new RegExp(`(?:^|\\n)${selector} \\{`)).replace(/^\n/, '')
  /** 全部 drop-shadow 的 (半径, alpha) 对 */
  const shadows = (block: string): { radius: number; alpha: number }[] =>
    [...block.matchAll(/drop-shadow\(0 0 ([\d.]+)px rgba\([^)]*?([\d.]+)\)\)/g)].map((m) => ({
      radius: Number.parseFloat(m[1]),
      alpha: Number.parseFloat(m[2])
    }))
  /** 块内是否真有 text-shadow 声明（`text-shadow: none` 是显式解除，不算） */
  const hasTextShadow = (block: string): boolean => /text-shadow:\s*[^n\s]/.test(block)
  const nocturneKeyframes = (): string => extractBlock(css, /@keyframes jy-noct-glow \{/)
  /** 暗侧刊头区块（含前置说明注释 + 规则 + 关键帧及其注释）：供「取色来源 / 摆动区间注释可追溯」断言 */
  const darkArea = (): string => {
    const rule = css.indexOf("\n[data-juya-variant='nocturne-dark'].jynoct .juya-masthead h1 {")
    const from = css.lastIndexOf('/*', rule)
    const keyframes = nocturneKeyframes()
    const to = keyframes ? css.indexOf(keyframes) + keyframes.length : css.length
    return rule < 0 ? '' : css.slice(from, to)
  }
  /** 呼吸关键帧内的数值字面量（用于双色霓虹排除项扫描） */
  const keyframeNumbers = (): number[] => (nocturneKeyframes().match(/[\d.]+/g) ?? []).map(Number)
  /** 单个关键帧声明块（`from` / `to` / `0%` / `100%`） */
  const keyframeStep = (block: string, step: string): string =>
    block.match(new RegExp(`(?:^|[\\s{])${step}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
  /** 声明块内 drop-shadow 的 (半径, alpha) 对（顺序即声明顺序：近层在前、远层在后） */
  const stepGlow = (block: string): { radius: number; alpha: number }[] =>
    [...block.matchAll(/drop-shadow\(0 0 ([\d.]+)px rgba\([^)]*?([\d.]+)\)\)/g)].map((m) => ({
      radius: Number.parseFloat(m[1]),
      alpha: Number.parseFloat(m[2])
    }))
  const rmBlock = (): string =>
    extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/).join('\n')
  const supportsFallbackBlock = (): string =>
    extractBlocks(css, /@supports not \(background-clip: text\) \{/).join('\n')

  it('① 复合选择器规则存在：双层 drop-shadow，半径 18px/40px，alpha .28/.12（accent #6e7bff 同源）', () => {
    const rule = darkRule()
    expect(
      rule,
      "规则 [data-juya-variant='nocturne-dark'].jynoct .juya-masthead h1 应存在（复合选择器形态）"
    ).toBeTruthy()
    const glow = shadows(rule)
    expect(glow.map((s) => s.radius), '辉光应为两层：近层 18px + 远层 40px').toEqual([18, 40])
    expect(glow[0].alpha, '近层 alpha .28').toBeCloseTo(0.28, 5)
    expect(glow[1].alpha, '远层 alpha .12').toBeCloseTo(0.12, 5)
    expect(darkArea(), 'accent 取色来源须可追溯（中文注释 #6e7bff 与 rgba 110,123,255 同值）').toMatch(
      /#6e7bff/
    )
    expect(rule, 'rgba 通道须与 #6e7bff 同值').toContain('rgba(110, 123, 255')
  })

  it('② 禁用 text-shadow：刊头规则与 nocturne 呼吸关键帧均不得出现 text-shadow 声明', () => {
    expect(hasTextShadow(darkRule()), 'background-clip:text 上 text-shadow 会盖住渐变填充').toBe(false)
    expect(nocturneKeyframes(), '呼吸关键帧应存在（@keyframes jy-noct-glow）').toBeTruthy()
    expect(hasTextShadow(nocturneKeyframes()), '关键帧内同样禁用 text-shadow').toBe(false)
  })

  it('③ 呼吸：9s 周期 + alternate，关键帧 from/to 近层 alpha 实测 .22 / .32（下界真值，非注释自证）', () => {
    const rule = darkRule()
    const kf = nocturneKeyframes()
    expect(rule, 'animation 简写应含 9s 周期与 alternate 方向').toMatch(
      /animation:\s*jy-noct-glow 9s[^;]*alternate/
    )
    expect(kf, '呼吸关键帧应存在（@keyframes jy-noct-glow）').toBeTruthy()
    // 从关键帧声明里抠出数值断言，而不是断言「注释里写了 .22↔.32」——注释可自证，关键帧才是被浏览器插值的真值。
    const from = stepGlow(keyframeStep(kf, 'from'))
    const to = stepGlow(keyframeStep(kf, 'to'))
    expect(from.map((s) => s.radius), 'from 两层几何应保持 18px 近层 + 40px 远层').toEqual([18, 40])
    expect(to.map((s) => s.radius), 'to 两层几何应保持 18px 近层 + 40px 远层').toEqual([18, 40])
    // 近层（glow[0]）：区间下界 .22 出在 from、上界 .32 出在 to —— 两端都在声明里、运行期可达
    expect(from[0]?.alpha, 'from 近层 alpha 实测应为下界 .22').toBeCloseTo(0.22, 5)
    expect(to[0]?.alpha, 'to 近层 alpha 实测应为上界 .32').toBeCloseTo(0.32, 5)
    // 远层（glow[1]）：保持 .12 恒定（本区块注释写明不随近层缩放的理由），两端同值
    expect(from[1]?.alpha, 'from 远层 alpha 应恒为 .12').toBeCloseTo(0.12, 5)
    expect(to[1]?.alpha, 'to 远层 alpha 应恒为 .12').toBeCloseTo(0.12, 5)
    // 静态 / 降级态辉光（基础规则的 filter）是与关键帧不同的值：近层 .28（决策 5 原文）
    const stat = shadows(darkRule())
    expect(stat[0]?.alpha, '静态近层 alpha 应为 .28').toBeCloseTo(0.28, 5)
    expect(stat[1]?.alpha, '静态远层 alpha 应为 .12').toBeCloseTo(0.12, 5)
    // 区间语义可追溯（辅助）：注释说明近层 .22↔.32 呼吸、静态 .28；真值断言以上面关键帧为准
    expect(darkArea(), '区块注释应说明近层 .22 ↔ .32 呼吸').toMatch(/\.22\s*↔\s*\.32/)
    // 单色微光排除项：双色霓虹 = 青 rgba(90,160,255) + 品红 rgba(200,90,180)，其一即可判否
    const nums = keyframeNumbers()
    expect(nums, '不得出现双色霓虹青通道 160').not.toContain(160)
    expect(nums, '不得出现双色霓虹品红 R 200').not.toContain(200)
  })

  it('④ reduced-motion：取消动画（animation: none !important）且保留静态辉光', () => {
    const rm = rmBlock()
    expect(rm, 'RM 块应存在').toBeTruthy()
    const cancel = rm.match(new RegExp(`${masthead} \\{[^}]*\\}`))?.[0] ?? ''
    expect(cancel, 'RM 块内应有取消该动画的规则').toBeTruthy()
    expect(cancel, '取消动画用 animation: none !important').toMatch(/animation:\s*none\s*!important/)
    expect(cancel, 'RM 下不得改动 filter（静态辉光须保留）').not.toMatch(/\bfilter\s*:/)
    expect(cancel, 'RM 下不得改动 filter（静态辉光须保留）').not.toMatch(/\bfilter\s*:/)
  })

  it('⑤ @supports not (background-clip: text)：nocturne 刊头退回实色 var(--jy-heading)，无透明字', () => {
    const fallback = supportsFallbackBlock()
    expect(fallback, '@supports not (background-clip: text) 块应存在（审计 F-11）').toBeTruthy()
    const rule =
      fallback.match(/(?:^|\n)[ \t]*\.jynoct \.juya-masthead h1 \{[^}]*\}/)?.[0] ?? ''
    expect(rule, '回退块内应命中 nocturne 刊头（覆盖亮暗两变体）.juya-masthead h1').toBeTruthy()
    expect(rule, '回退用实色标题色').toContain('color: var(--jy-heading)')
    expect(rule, '回退须清掉被裁剪的渐变背景，不得残留 color: transparent').toMatch(
      /background:\s*none/
    )
    expect(rule, '回退块内不得残留 color: transparent').not.toContain('color: transparent')
  })

  it('⑥ .juya-root 全份 css 内无 animation（动画只挂刊头子层，reduced-motion E2E 断言依赖）', () => {
    const start = css.indexOf('.juya-root {')
    expect(start, '.juya-root 规则应存在').toBeGreaterThanOrEqual(0)
    const end = css.indexOf('}', start)
    const root = css.slice(start, end)
    expect(root, '.juya-root 不得出现 animation（含 -webkit- 前缀）').not.toMatch(
      /-?webkit-?animation|animation\s*:/
    )
    expect(darkRule(), '动画确实挂在刊头子层而非 .juya-root').toMatch(/animation:\s*jy-noct-glow/)
  })

  it('⑦ 亮侧刊头规则：墨色渐变 + 破晓细线定位，不继承暗侧辉光/动画', () => {
    const base = mastheadRule()
    expect(
      base,
      "base 规则原文（暗侧辉光挂在此条；亮侧仅覆盖渐变，不重复 background-clip/color）"
    ).toContain(`.jynoct .juya-masthead h1 {
  letter-spacing: -0.02em;
  font-size: 30px;
  background: linear-gradient(180deg, #ffffff, #b9bcc7);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;`)
    const light = ruleOf(`\\[data-juya-variant='nocturne-light'\\]\\.jynoct \\.juya-masthead h1`)
    expect(light, '亮侧刊头覆盖规则应存在').toBeTruthy()
    // 2026-10-31 破晓解冻亮侧：墨色渐变不变，新增 position: relative 作晨光细线包含块。
    expect(light, '亮侧刊头仍为墨色渐变，新增 position 仅作细线包含块').toBe(
      `[data-juya-variant='nocturne-light'].jynoct .juya-masthead h1 {
  background: linear-gradient(180deg, #17181d, #3a3b44);
  -webkit-background-clip: text;
  background-clip: text;
  position: relative;
}`
    )
    expect(light, '亮侧规则不得继承暗侧辉光/动画').not.toMatch(/drop-shadow|animation/)
    // 亮侧原有字面首帧不得被暗侧文案改动
    expect(css, '亮侧 accent 不得被暗侧文案改动').toContain("--jy-accent: #4f5ed8;")
  })
})

describe('nocturne 刊头极光带守卫（2026-10-12，用户指令「头部过于朴素、Vista 极光几乎不存在」）', () => {
  // 本组锁的是**结构安全不变量**，不是观感（观感由 masthead 探针截图人眼判定）。
  // 核心论证（写在 juya.css 极光带注释里）：极光带取 z-index: -1，按 CSS 2.1 附录 E
  // 落在最近堆叠上下文的第 2 步，低于全部内容 —— 故**几何上不可能覆盖文字像素**，
  // 可读性由结构保证而非 alpha 调参。本组即为这条论证的静态闸门。
  // 已用栅格化差分独立验证（同取景、只切极光一变量）：字形核心像素被改写 **0/4372**（1280 视口）
  // 与 **0/13783**（560 视口），内部洗涤率 0.00%（对照：AGENTS.md 记录的 drop-shadow 为 74.2%）。
  const DARK = "\\[data-juya-variant='nocturne-dark'\\]"
  /** **字面选择器**（用于与 CSS 原文精确比对）。刻意与上面的 DARK 区分开：
   *  DARK 是正则片段（供 RegExp 使用），字面比对必须用未转义的原文 ——
   *  否则 `\[data-juya-variant…` 永远匹配不上 CSS 里的 `[data-juya-variant…`。
   *  第二版守卫即踩此坑（8 条假红），教训记于此。 */
  const PREFIX = "[data-juya-variant='nocturne-dark'].jynoct"
  const beforeSel = `${PREFIX} .juya-masthead::before`
  const afterSel = `${PREFIX} .juya-masthead::after`
  /** 本组必须**按精确选择器列表**取规则，不能用 `extractBlock` 的首次匹配：
   *  共用规则的分组头第二行正是 `… ::after {`，行首锚定正则会命中它，
   *  致使原本想取「后层」的调用返回**共用规则**（连带 z-index / mask 一起误判）。
   *  第一版守卫即踩此坑：②的「后层不得覆盖 z-index」与 ⑤/⑥/⑦ 的取值断言全部假红。
   *  教训：像 pop 守卫那样为分组规则单独建精确取用函数，别用「行首锚定 + 首次匹配」偷懒。 */
  const rules = (): { selectors: string[]; body: string }[] => {
    const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    const out: { selectors: string[]; body: string }[] = []
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== '{') continue
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const head = masked.slice(j, i).trim()
      let depth = 0
      let end = i
      for (let k = i; k < masked.length; k++) {
        if (masked[k] === '{') depth++
        else if (masked[k] === '}') {
          depth--
          if (depth === 0) {
            end = k
            break
          }
        }
      }
      out.push({
        selectors: head.split(',').map((s) => s.trim()).filter(Boolean),
        body: css.slice(i, end + 1)
      })
    }
    return out
  }
  /** 精确匹配「无 @ 前缀的规则、选择器列表恰为 sels」的那条（顺序无关，避免误取分组规则） */
  const ruleBy = (...sels: string[]): string => {
    const want = [...sels].sort().join(' || ')
    const hit = rules().find(
      (r) =>
        r.selectors.length === sels.length &&
        !r.selectors.some((s) => s.startsWith('@')) &&
        [...r.selectors].sort().join(' || ') === want
    )
    return hit?.body ?? ''
  }
  const beforeRule = (): string => ruleBy(beforeSel)
  const afterRule = (): string => ruleBy(afterSel)
  /** 两条伪元素共用的定位/mask 规则（分组选择器：::before + ::after） */
  const sharedRule = (): string => ruleBy(beforeSel, afterSel)
  /** 规则体剥注释：判定「是否真的声明了某属性 / 某字面色」时必须用它 ——
   *  否则注释里**提到**的色值会被误判成声明里的色值（⑨ 第一版即因此假红：
   *  h1 规则的注释写了 `--jy-nebula-2 rgba(90,160,255)` 作取色溯源）。
   *  另一条同源教训：把字面选择器拼进 RegExp 时必须转义，否则 `[data-…]` 被当字符类
   *  （⑧ 第一版即此坑）。 */
  const bare = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  it('① 极光带存在且为独立装饰层：两条伪元素规则 + 共用定位/mask 规则', () => {
    expect(beforeRule(), '极光前层规则应存在').toBeTruthy()
    expect(afterRule(), '极光后层规则应存在').toBeTruthy()
    const shared = sharedRule()
    expect(shared, '两条伪元素应有共用的定位/mask 规则').toBeTruthy()
    expect(shared, '装饰层须显式声明 content').toContain("content: ''")
    expect(shared, '装饰层须 absolute 定位').toMatch(/position:\s*absolute/)
    expect(shared, '装饰层绝不可截获点击').toMatch(/pointer-events:\s*none/)
    // 定位上下文：刊头自身须建立包含块，否则 left/right:0 会横跨整个 .juya-issue
    const mast = extractBlock(
      css,
      new RegExp(`(?:^|\\n)${DARK}\\.jynoct \\.juya-masthead \\{`)
    )
    expect(mast, '刊头须为极光提供定位上下文（position: relative）').toMatch(
      /position:\s*relative/
    )
  })

  it('② 分层不变量：极光 z-index 为负（落在全部内容之下），绝不为 0/正数', () => {
    // 这是本组的核心断言。为什么 0 也不行：CSS 2.1 附录 E 中 z-index:0 的定位元素绘于第 6 步，
    // 而**非定位的正文文本**（h1、概览项）在第 5 步 ⇒ z-index:0 的极光会盖在标题字**之上**，
    // 半透明 + blur 将洗淡文字（AGENTS.md 已记录同类陷阱：drop-shadow 洗涤 74.2% 内部像素）。
    const shared = sharedRule()
    const z = decl(bare(shared), 'z-index')
    expect(z, '极光必须显式声明 z-index').toBeTruthy()
    expect(z, `极光 z-index 必须为负数（实得 ${z}）；0 或正数会盖在非定位文本之上`).toMatch(/^-\d/)
    // 反证：极光两条规则自身不得再出现 z-index 覆盖（避免把负值改回去）
    for (const [name, rule] of [['前层', beforeRule()], ['后层', afterRule()]]) {
      expect(rule, `${name}不得覆盖共用规则的 z-index`).not.toMatch(/z-index\s*:/)
    }
  })

  it('③ 零横向溢出：极光不带任何负向左右越界（.juya-issue 无 overflow:hidden，会被滚成横向滚动条）', () => {
    // 已实测：1280 与 560 两档 scrollerScrollWidth === clientWidth（溢出 0px）。
    for (const [name, rule] of [
      ['前层', beforeRule()],
      ['后层', afterRule()],
      ['共用', sharedRule()]
    ]) {
      // left/right 必须是 0（收在刊头内容盒内）；不得出现负值或超 100% 的宽度
      const left = decl(bare(rule), 'left')
      const right = decl(bare(rule), 'right')
      if (left) expect(left, `${name} left 须为 0，不得负向越界`).not.toMatch(/^-/)
      if (right) expect(right, `${name} right 须为 0，不得负向越界`).not.toMatch(/^-/)
      expect(rule, `${name}不得引入 transform: translateX 之类的横向位移`).not.toMatch(
        /translate[XY]?\(/
      )
    }
    const sharedLeft = decl(bare(sharedRule()), 'left')
    const sharedRight = decl(bare(sharedRule()), 'right')
    expect(sharedLeft, '共用规则 left 应为 0').toBe('0')
    expect(sharedRight, '共用规则 right 应为 0').toBe('0')
  })

  it('④ 两端渐隐用 mask（避免弧带被盒边硬切），且停靠点用 black 关键字不引字面色', () => {
    const shared = sharedRule()
    expect(shared, '须有 -webkit- 前缀 mask（Chromium 仍需前缀写法并存）').toMatch(
      /-webkit-mask-image:\s*linear-gradient\(/
    )
    expect(shared, '须有标准 mask-image').toMatch(/[^-]mask-image:\s*linear-gradient\(/)
    expect(shared, '首尾停靠点应为 transparent（两端渐隐）').toMatch(
      /linear-gradient\(90deg,\s*transparent 0%,\s*black/
    )
    // 这条让「共用规则」不进收口守卫组②的构成色登记表：它确实没有字面色值
    expect(bare(shared), '共用规则的 mask 不得用字面色值').not.toMatch(
      /#[0-9a-fA-F]{3,8}\b|rgba?\(/
    )
  })

  it('⑤ 冷暖谱取自既有色（零新增色相）：青白亮脊 + --jy-nebula-2 青蓝 + --jy-accent 靛蓝 + --jy-nebula-3 品红', () => {
    const near = beforeRule()
    const far = afterRule()
    // 青白亮脊（「被极光照亮的白」，由 h1 顶档 #ffffff 向 nebula-2 色相偏移）
    expect(near, '前层须有青白亮脊 rgba(214, 236, 255)').toContain('rgba(214, 236, 255')
    // 青蓝 = 既有 --jy-nebula-2 rgba(90,160,255)（§3.1 表格）
    expect(near, '前层幕帘须用既有青蓝 rgba(90, 160, 255)').toContain('rgba(90, 160, 255')
    // 靛蓝 = 本变体 --jy-accent #6e7bff
    expect(near, '前层底纹须用 accent 靛蓝 rgba(110, 123, 255)').toContain('rgba(110, 123, 255')
    // 品红 = 既有 --jy-nebula-3 rgba(200,90,180)
    expect(far, '后层反相幕帘须用既有品红 rgba(200, 90, 180)').toContain('rgba(200, 90, 180')
    expect(far, '后层须用 accent 靛蓝 rgba(110, 123, 255)').toContain('rgba(110, 123, 255')
    // 零新增色相的反证：不得出现霓虹青/品红的其他变体（双色霓虹排除项，需求 §4.2）
    const both = near + far
    const channels = [...both.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+)/g)].map(
      (m) => `${m[1]},${m[2]},${m[3]}`
    )
    expect(
      [...new Set(channels)].sort(),
      '极光带的色相集合必须恰好是这几个既有色（新增色相即撞红）'
    ).toEqual(['110,123,255', '200,90,180', '214,236,255', '90,160,255'].sort())
  })

  it('⑥ 纵深与不对称：两层不同弧心（后层水平偏心）+ 不同模糊半径，避免读作同心圆环', () => {
    const near = beforeRule()
    const far = afterRule()
    const at = (rule: string): string =>
      rule.match(/radial-gradient\(\s*[\d.]+%\s+[\d.]+%\s+at\s+([\d.]+%)\s+([\d.]+%)/)?.[0] ?? ''
    expect(at(near), '前层弧心应水平居中（50%）').toContain('at 50%')
    expect(at(far), '后层弧心应水平偏心（非 50%），制造不对称纵深').toBeTruthy()
    expect(at(far), '后层弧心不得也是居中（会让两层读作同心圆环）').not.toContain('at 50%')
    const blurOf = (rule: string): number =>
      Number.parseFloat(rule.match(/blur\(([\d.]+)px\)/)?.[1] ?? 'NaN')
    expect(blurOf(near), '前层 blur 可读').not.toBeNaN()
    expect(blurOf(far), '后层 blur 可读').not.toBeNaN()
    expect(blurOf(far), '后层应比前层更模糊（更远）').toBeGreaterThan(blurOf(near))
  })

  it('⑦ 动效：两层交错相位、只动 opacity 不动几何，且各自周期不同', () => {
    const near = beforeRule()
    const far = afterRule()
    const periodOf = (rule: string): number =>
      Number.parseFloat(rule.match(/animation:\s*jy-noct-aurora-\w+ ([\d.]+)s/)?.[1] ?? 'NaN')
    expect(periodOf(near), '前层动画周期可读').not.toBeNaN()
    expect(periodOf(far), '后层动画周期可读').not.toBeNaN()
    expect(periodOf(near), '两层周期须不同（同步会读作整体闪烁）').not.toBe(periodOf(far))
    expect(near, '前层动画须用 alternate').toContain('alternate')
    expect(far, '后层动画须用 alternate').toContain('alternate')
    // 只动 opacity：关键帧块内不得出现任何几何/颜色属性
    for (const name of ['jy-noct-aurora-near', 'jy-noct-aurora-far']) {
      const kf = extractBlock(css, new RegExp(`@keyframes ${name} \\{`))
      expect(kf, `${name} 关键帧应存在`).toBeTruthy()
      const body = kf.replace(/\/\*[\s\S]*?\*\//g, ' ')
      const props = [...body.matchAll(/(?:from|to)\s*\{([^}]*)\}/g)]
        .map((m) => m[1])
        .join(';')
      expect(props, `${name} 只能动 opacity（动几何会带来贴图滑动感，且更贵）`).not.toMatch(
        /transform|filter|background|top|left|height|width/
      )
      expect(props, `${name} 须确实声明 opacity`).toMatch(/opacity\s*:/)
    }
    // 交错相位：前层 from 暗 to 亮，后层 from 亮 to 暗
    const stepAlpha = (kfName: string, step: string): number =>
      Number.parseFloat(
        extractBlock(css, new RegExp(`@keyframes ${kfName} \\{`)).match(
          new RegExp(`(?:^|[\\s{])${step}\\s*\\{[^}]*opacity:\\s*([\\d.]+)`)
        )?.[1] ?? 'NaN'
      )
    expect(
      stepAlpha('jy-noct-aurora-near', 'from'),
      '前层 from 应为暗档'
    ).toBeLessThan(stepAlpha('jy-noct-aurora-near', 'to'))
    expect(
      stepAlpha('jy-noct-aurora-far', 'from'),
      '后层 from 应为亮档（与前层反相才算交错）'
    ).toBeGreaterThan(stepAlpha('jy-noct-aurora-far', 'to'))
  })

  it('⑧ reduced-motion：两层都被显式复位为静态中间档（不是「去掉动画就静止」）', () => {
    const rm = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/).join('\n')
    for (const [name, sel, lo, hi] of [
      ['前层', beforeSel, 0.62, 1],
      ['后层', afterSel, 0.52, 1]
    ] as const) {
      const block = rm.match(new RegExp(`${esc(sel)} \\{[^}]*\\}`))?.[0] ?? ''
      expect(block, `RM 块内应有 ${name} 的复位规则（守卫⑤要求选择器级点名）`).toBeTruthy()
      expect(block, `${name} RM 复位须用 animation: none !important`).toMatch(
        /animation:\s*none\s*!important/
      )
      // 关键：必须显式钉 opacity。关键帧被撤后元素回到「无 opacity 声明」= 1，
      // 而两层都取 1 是设计上的最亮组合，会比动画平均态更亮 —— 故不能只撤动画。
      const op = Number.parseFloat(block.match(/opacity:\s*([\d.]+)/)?.[1] ?? 'NaN')
      expect(op, `${name} RM 须显式声明 opacity（不能只撤动画，否则回到最亮档 1）`).not.toBeNaN()
      expect(op, `${name} RM 的 opacity 须落在其动画区间内`).toBeGreaterThanOrEqual(lo)
      expect(op, `${name} RM 的 opacity 须落在其动画区间内`).toBeLessThanOrEqual(hi)
      expect(op, `${name} RM 的 opacity 不应取区间端点（取中间档，静态观感更接近动画平均态）`).toBeGreaterThan(lo)
      expect(op, `${name} RM 的 opacity 不应取区间端点`).toBeLessThan(hi)
    }
  })

  it('⑨ 取消双色霓虹约束的作用域收窄：h1 辉光仍是单色靛蓝（#4 决策未被本次改动推翻）', () => {
    // 需求 §4.2 原「排除双色霓虹」针对的是「两个独立光源」的硬色对（synthwave 语义）。
    // 本次用户明确要求 Vista 极光，故该排除**仅在极光带上**被取代；
    // 刊头字自身的辉光必须仍是单色靛蓝 —— 守卫①③ 的既有断言即为这条的闸门，
    // 此处额外确保极光带没有把色相渗进 h1 规则。
    // 必须剥注释 + 用精确选择器取规则：h1 规则的说明注释里**提到**了 --jy-nebula-2 的 rgba
    // 作为取色溯源，不剥会把「注释里提到的色」误判成「声明里的色」（第一版守卫即此假红）。
    const h1 = bare(ruleBy(`${PREFIX} .juya-masthead h1`))
    expect(h1, '暗侧 h1 辉光规则应存在').toBeTruthy()
    const glowColors = [...h1.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+)/g)].map(
      (m) => `${m[1]},${m[2]},${m[3]}`
    )
    expect(
      [...new Set(glowColors)],
      'h1 辉光须仍是单一 accent 靛蓝（不得混入青蓝/品红等极光色相）'
    ).toEqual(['110,123,255'])
  })
})

describe('nocturne 极光品红可辨守卫（2026-10-20，#19 T8）', () => {
  // 实测背景（scripts/nocturne-aurora-phase-probe.mjs，**逐层隔离**口径）：
  //   只留远层时 R−G 最大 16（rgb(44,28,52)）、只留近层时 R−G = 0；
  //   联合差分下近层白脊 Δ 远高于远层 ⇒ 刊头整体读作「一片蓝白」，设计里的冷 → 暖层次看不见。
  // 票面只允许抬**远层渐变自身 alpha**（0.36 → 0.5），其余一律锁死：
  //   · 不改 opacity 关键帧下限 —— 实测定论：opacity 相位不是主因（逐层隔离已排除）；
  //   · 不改近层白脊的几何与强度（它是极光唯一的硬信号）；
  //   · 零新增色相：色相仍恰为既有四色；需要非 token alpha 时写**字面 rgba(同色相, 自定 alpha)** 并注明；
  //   · 极光层 z-index 仍为 **-1**（绝不能 0，否则按 CSS 2.1 附录 E 会盖在非定位文本之上）。
  const PREFIX = "[data-juya-variant='nocturne-dark'].jynoct"
  const beforeSel = `${PREFIX} .juya-masthead::before`
  const afterSel = `${PREFIX} .juya-masthead::after`
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  /** 按**精确选择器列表**取规则体。为什么不能用 extractBlock 的首次匹配：
   *  两条伪元素共用的分组规则头第二行正是 `… ::after {`，行首锚定会命中它，
   *  取「后层」时会误得共用规则（连带 z-index / mask 一起错判）。教训见极光组同名注释。 */
  const ruleBy = (...sels: string[]): string => {
    const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    const want = [...sels].sort().join(' || ')
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== '{') continue
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const selectors = masked
        .slice(j, i)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (
        selectors.length !== sels.length ||
        selectors.some((s) => s.startsWith('@')) ||
        [...selectors].sort().join(' || ') !== want
      ) {
        continue
      }
      let depth = 0
      for (let k = i; k < masked.length; k++) {
        if (masked[k] === '{') depth++
        else if (masked[k] === '}') {
          depth--
          if (depth === 0) return css.slice(j, k + 1)
        }
      }
    }
    return ''
  }
  const beforeRule = (): string => ruleBy(beforeSel)
  const afterRule = (): string => ruleBy(afterSel)
  const sharedRule = (): string => ruleBy(beforeSel, afterSel)
  const bare = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ')
  /** 规则体里某色相字面量的 alpha（如 `rgba(200, 90, 180, 0.5)` → 0.5） */
  const alphaOf = (rule: string, rgb: string): number =>
    Number.parseFloat(
      bare(rule).match(new RegExp(`rgba\\(\\s*${rgb}\\s*,\\s*([\\d.]+)\\s*\\)`))?.[1] ?? 'NaN'
    )
  /** 规则体里的色相集合（去掉 alpha，仅 R,G,B） */
  const huesOf = (rule: string): string[] => [
    ...new Set([...bare(rule).matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+)/g)].map((m) => `${m[1]},${m[2]},${m[3]}`))
  ]
  const FAR_MAGENTA = '200,\\s*90,\\s*180'
  const FAR_ACCENT = '110,\\s*123,\\s*255'
  const NEAR_RIDGE = '214,\\s*236,\\s*255'
  const NEAR_CYAN = '90,\\s*160,\\s*255'

  it('① 远层品红端 alpha 已抬到下限 0.5（原 0.36 被近层亮脊压制约 1:5）', () => {
    const far = afterRule()
    expect(far, '远层规则应存在').toBeTruthy()
    const alpha = alphaOf(far, FAR_MAGENTA)
    expect(alpha, '远层品红 alpha 应为字面 rgba 小数（token 的 0.025 不适用）').not.toBeNaN()
    // 保留一个上界：极光是装饰层，继续加大 alpha 会把远层推成独立光源（需求 §4.2 排除双色霓虹）。
    expect(alpha, `远层品红 alpha 须 ≥ 0.5（实得 ${alpha}）；0.36 会被亮脊压成一片蓝白`).toBeGreaterThanOrEqual(0.5)
    expect(alpha, `远层品红 alpha 须 ≤ 0.6（实得 ${alpha}）；再高即越出「克制」装饰口径`).toBeLessThanOrEqual(0.6)
  })

  it('② 不改近层白脊的几何与强度（逐值锁死：停靠点 + alpha + top/height/blur/周期）', () => {
    const near = bare(beforeRule())
    expect(near, '近层规则应存在').toBeTruthy()
    // 亮脊：窄环带（86%→100%）、alpha 0.92，落在盒内 y≈37px
    expect(near, '亮脊青白 rgba(214,236,255) 的 alpha 与停靠点不得改动').toContain(
      'rgba(214, 236, 255, 0.92) 90%'
    )
    // 幕帘 + 底纹两层的 alpha 与停靠点
    for (const lock of [
      'rgba(90, 160, 255, 0.42) 86%',
      'rgba(110, 123, 255, 0.2) 94%',
      'rgba(110, 123, 255, 0.26) 0%',
      'rgba(110, 123, 255, 0.09) 38%',
      'transparent 72%'
    ]) {
      expect(near, `近层强度字面量不得改动：${lock}`).toContain(lock)
    }
    // 几何（伪元素盒与模糊半径）：改动会改变亮脊在刊头坐标里的落点
    expect(near, '近层 top 应保持 -26px').toContain('top: -26px')
    expect(near, '近层 height 应保持 92px').toContain('height: 92px')
    expect(near, '近层 blur 应保持 4px').toContain('blur(4px)')
    expect(near, '近层周期应保持 24s').toContain('jy-noct-aurora-near 24s')
    // 近层弧心几何（178% 118% at 50% 146% 等）不得动
    expect(near, '近层主弧几何不得改动').toContain('178% 118% at 50% 146%')
    expect(near, '近层幕帘弧几何不得改动').toContain('196% 152% at 50% 168%')
  })

  it('③ 远层的几何与尾色零改动：只许动品红端 alpha', () => {
    const far = bare(afterRule())
    expect(far, '远层弧几何应保持（偏心 at 38% 172%）').toContain('205% 140% at 38% 172%')
    expect(far, '远层品红端停靠点应保持 88%').toContain('88%')
    expect(far, '远层 accent 尾色 alpha 应保持 0.18').toContain('rgba(110, 123, 255, 0.18) 95%')
    expect(far, '远层 top 应保持 -40px').toContain('top: -40px')
    expect(far, '远层 height 应保持 104px').toContain('height: 104px')
    expect(far, '远层 blur 应保持 13px').toContain('blur(13px)')
    expect(far, '远层周期应保持 31s').toContain('jy-noct-aurora-far 31s')
  })

  it('④ 零新增色相：两层色相集合不变，且字面 alpha 在注释里注明来源', () => {
    // 色相集合（跨两层）必须恰为这四个既有色 —— 新增任何色相即撞红（同极光组 ⑤）
    const nearHues = huesOf(beforeRule())
    const farHues = huesOf(afterRule())
    expect(nearHues.sort()).toEqual(['110,123,255', '214,236,255', '90,160,255'])
    expect(farHues.sort()).toEqual(['110,123,255', '200,90,180'])
    // 取色来源必须仍是本变体既有 token（色相相同 ⇒ 不是新色相）
    const dark = variantBlock('nocturne-dark')
    expect(decl(dark, '--jy-accent').toLowerCase(), '--jy-accent 应仍是 #6e7bff（110,123,255）').toBe('#6e7bff')
    const nebula3 = bare(extractBlock(css, /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{/))
    expect(nebula3, '--jy-nebula-3 应仍是品红 rgba(200, 90, 180)（远层色相来源）').toContain(
      '--jy-nebula-3: rgba(200, 90, 180'
    )
    expect(nebula3, '--jy-nebula-2 应仍是青蓝 rgba(90, 160, 255)（近层色相来源）').toContain(
      '--jy-nebula-2: rgba(90, 160, 255'
    )
    // 「需要不同 alpha 时写字面 rgba(同色相, 自定 alpha) 并注明」：远层规则前的注释须点到来源且说明 alpha 已自定
    // 必须取**最后一次**出现：共用分组规则的第二行同样以该选择器行首开头（见本组 ruleBy 注释），
    // 用 indexOf 会命中分组头、把共用规则的注释误当成远层规则的前导注释（第一版守卫即此假红）。
    const i = css.lastIndexOf(`\n${afterSel} {`)
    expect(i, '远层规则应以行首形式存在').toBeGreaterThan(0)
    const before = css.slice(0, i)
    const open = before.lastIndexOf('/*')
    const close = before.lastIndexOf('*/')
    const comment = open >= 0 && close > open && before.slice(close + 2).trim() === '' ? before.slice(open, close + 2) : ''
    expect(comment, '远层规则前应有说明注释（取色来源 + alpha 自定）').toBeTruthy()
    expect(comment, '注释须注明色相来源 --jy-nebula-3').toContain('--jy-nebula-3')
    expect(comment, '注释须说明 alpha 是自定字面量（不复用雾记号的 0.025）').toMatch(/alpha/i)
  })

  it('⑤ 分层不变量不因调 alpha 松动：z-index 仍为 -1，两层规则自身不得覆盖它', () => {
    const shared = sharedRule()
    expect(shared, '伪元素共用规则应存在').toBeTruthy()
    expect(decl(bare(shared), 'z-index'), '极光 z-index 必须仍为 -1（0 会盖在非定位文本之上）').toBe('-1')
    for (const [name, rule] of [
      ['前层', beforeRule()],
      ['后层', afterRule()]
    ]) {
      expect(bare(rule), `${name}不得自行覆盖 z-index`).not.toMatch(/z-index\s*:/)
    }
  })

  it('⑥ 不动 opacity 下限：两条关键帧端点与 RM 静态档原样保留', () => {
    const step = (name: string, s: string): number =>
      Number.parseFloat(
        extractBlock(css, new RegExp(`@keyframes ${name} \\{`)).match(
          new RegExp(`(?:^|[\\s{])${s}\\s*\\{[^}]*opacity:\\s*([\\d.]+)`)
        )?.[1] ?? 'NaN'
      )
    expect(step('jy-noct-aurora-near', 'from'), '近层 from 应仍为 0.62').toBe(0.62)
    expect(step('jy-noct-aurora-near', 'to'), '近层 to 应仍为 1').toBe(1)
    expect(step('jy-noct-aurora-far', 'from'), '远层 from 应仍为 1').toBe(1)
    expect(step('jy-noct-aurora-far', 'to'), '远层 to（opacity 下限）应仍为 0.52，不得靠它补品红').toBe(0.52)
    // RM 静态档同样不动（0.81 / 0.76）
    const rm = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/).join('\n')
    for (const [sel, want] of [
      [beforeSel, 0.81],
      [afterSel, 0.76]
    ] as const) {
      const block = rm.match(new RegExp(`${esc(sel)} \\{[^}]*\\}`))?.[0] ?? ''
      expect(Number.parseFloat(block.match(/opacity:\s*([\d.]+)/)?.[1] ?? 'NaN'), `${sel} RM 静态 opacity 应仍为 ${want}`).toBe(
        want
      )
    }
  })

  it('⑦ 相位探针独立新增：按层各自 duration/keyframe 算极端时刻、≥5 采样、不复用归档 FREEZE', () => {
    const probePath = join(process.cwd(), 'scripts/nocturne-aurora-phase-probe.mjs')
    const phasePath = join(process.cwd(), 'scripts/nocturne-aurora-phase.mjs')
    const probe = readFileSync(probePath, 'utf-8')
    const phaseSrc = readFileSync(phasePath, 'utf-8')

    // 独立探针：必须自己 seek 两层，且**不得**复用归档依赖的冻结方案（animation: none）
    expect(probe, '探针应引用纯相位模块').toContain("from './nocturne-aurora-phase.mjs'")
    expect(probe, '探针应逐层按关键帧名 seek').toContain('jy-noct-aurora-near')
    expect(probe, '探针应逐层按关键帧名 seek').toContain('jy-noct-aurora-far')
    expect(probe, '逐层隔离应走 visibility（display:none 会让动画从 getAnimations 消失、无法 seek）').toContain(
      'visibility: hidden'
    )
    // 只对**代码**断言，不对注释断言：脚本头注释里必然会解释「为什么不能用 animation: none」，
    // 不剥注释会把说明文字误判成用法（第一版守卫即此假红）。
    expect(
      probe.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' '),
      '不得退回 walkthrough 的 FREEZE（animation: none 会把两条极光动画从 getAnimations 移除，无法 seek；且归档图依赖它）'
    ).not.toMatch(/animation:\s*none/)
    const walkthrough = readFileSync(
      join(process.cwd(), 'scripts/nocturne-visual-walkthrough.mjs'),
      'utf-8'
    )
    expect(walkthrough, '既有归档 FREEZE 必须原样保留（本票不动它）').toContain(
      'animation: none !important'
    )

    // 相位数学：从 CSS 实读 duration / 关键帧端点，交给纯函数模块
    const durationOf = (name: string): number =>
      Number.parseFloat(css.match(new RegExp(`animation:\\s*${name}\\s+([\\d.]+)s`))?.[1] ?? 'NaN')
    const endpointsOf = (name: string): { from: number; to: number } => ({
      from: Number.parseFloat(
        extractBlock(css, new RegExp(`@keyframes ${name} \\{`)).match(
          /(?:^|[\s{])from\s*\{[^}]*opacity:\s*([\d.]+)/
        )?.[1] ?? 'NaN'
      ),
      to: Number.parseFloat(
        extractBlock(css, new RegExp(`@keyframes ${name} \\{`)).match(
          /(?:^|[\s{])to\s*\{[^}]*opacity:\s*([\d.]+)/
        )?.[1] ?? 'NaN'
      )
    })
    const config = () => ({
      near: { duration: durationOf('jy-noct-aurora-near'), ...endpointsOf('jy-noct-aurora-near') },
      far: { duration: durationOf('jy-noct-aurora-far'), ...endpointsOf('jy-noct-aurora-far') }
    })
    const cfg = config()
    const samples = buildPhaseSamples(cfg)
    expect(samples.length, '相位采样须 ≥ 5 个').toBeGreaterThanOrEqual(5)

    const nearCycle = cycleSeconds(cfg.near)
    const farCycle = cycleSeconds(cfg.far)
    // 每层 seek 时刻都按**自身**周期落在合法区间，且两层数值不同（不存在同一个 -Xs）
    for (const s of samples) {
      expect(s.nearTime, `${s.label}: 近层 seek 时刻须落在其 alternate 周期内`).toBeGreaterThanOrEqual(0)
      expect(s.nearTime, `${s.label}: 近层 seek 时刻须落在其 alternate 周期内`).toBeLessThan(nearCycle)
      expect(s.farTime, `${s.label}: 远层 seek 时刻须落在其 alternate 周期内`).toBeGreaterThanOrEqual(0)
      expect(s.farTime, `${s.label}: 远层 seek 时刻须落在其 alternate 周期内`).toBeLessThan(farCycle)
    }
    // 「不用同一个 -Xs」的正确判据不是「每条采样两层秒数都不同」——极端组合里两层各自的谷/峰值
    // 本来就可能同为 0s（远层峰 = 0s、近层谷 = 0s），那是**按层算出来的巧合**，不是统一施加。
    // 真正的判据：交错相位采样下两层的归一化周期进度相同、而秒数不同（因为 duration 各异）。
    expect(samples.some((s) => s.nearTime !== s.farTime), '两层不得被同一个时刻统一 seek').toBe(true)
    // 极端时刻按层各自 duration + 关键帧方向计算：四个组合全部出现
    const nearEx = extremeTimes(cfg.near)
    const farEx = extremeTimes(cfg.far)
    expect(nearEx.peak, '近层关键帧 0.62→1 为正、峰值应在其 duration 处').toBe(cfg.near.duration)
    expect(farEx.peak, '远层关键帧 1→0.52 为负、峰值应在 0s').toBe(0)
    expect(farEx.floor, '远层谷值应在其 duration 处').toBe(cfg.far.duration)
    for (const [nt, ft] of [
      [nearEx.peak, farEx.peak],
      [nearEx.peak, farEx.floor],
      [nearEx.floor, farEx.peak],
      [nearEx.floor, farEx.floor]
    ]) {
      expect(
        samples.some((s) => s.nearTime === nt && s.farTime === ft),
        `极端组合 近${nt}s / 远${ft}s 应在采样表中`
      ).toBe(true)
    }
    // 「按各自 duration 计算」的直接证据：同一周期进度下两层的秒数不同、但归一化进度相同
    const proportional = samples.filter(
      (s) => s.label.includes('%') && Math.abs(s.nearTime / nearCycle - s.farTime / farCycle) < 1e-9
    )
    expect(proportional.length, '交错相位采样应按各层自身周期换算（同一进度、不同秒数）').toBeGreaterThan(0)
    expect(phaseSrc, '纯相位模块应说明 alternate 的完整周期是 2×duration').toMatch(/2 × duration|2 \* duration/)
  })
})

describe('nocturne 图文回流守卫（2026-10-12，#8：右列限 2 张，其余回流通栏）', () => {
  // **与「排版层级守卫」（#6）的作用域口径差异是有意的，不是不一致**：
  //   #6 把导语/栏目线收窄为 `[data-juya-variant='nocturne-dark'].jynoct …`（§9 把
  //   「nocturne-light 任何改动」列为不做）；#8 却要求共享 `.jynoct` 形态（见 ①）。
  //   原因：#8 是**模板结构**变化而非样式取值变化 —— `NocturneEntrySplit` 由 `IssueView`
  //   渲染，而 `IssueView` 没有 variantId 分支，两变体共用同一骨架，右列同样只取前 2 张、
  //   第 3 张起同样回流。若把容器也收窄到暗侧前缀，nocturne-light 会渲染出**无任何样式**的
  //   `.jynoct-overflow-media`（裸 div 装图）—— 那才是对亮侧的真实布局改动。
  //   §9 的「不做」指样式取值，不指结构。详见 juya.css 内 `.jynoct .jynoct-overflow-media`
  //   规则头的长注释。
  const TSX = () => readFileSync(join(process.cwd(), 'src/renderer/juya/templates/nocturne.tsx'), 'utf-8')
  const overflowRules = () => css.match(/^[^\n]*jynoct-overflow-media[^\n]*\{/gm) ?? []

  it('① 新增通栏容器的样式只写在 jynoct 作用域内（不新增基层/其他变体规则）', () => {
    const rules = overflowRules()
    expect(rules.length, '通栏容器应有基础规则 + 窄窗降级各一条').toBe(2)
    for (const rule of rules) {
      // 共享形态是**要求**（不是遗漏）：见本组头部与 juya.css 的例外说明；#6 的暗侧复合
      // 形态约束的是导语/栏目线等**样式取值**规则，不约束本结构容器。
      expect(rule, `通栏容器规则必须挂 .jynoct 作用域：${rule.trim()}`).toMatch(/^\s*\.jynoct \.jynoct-overflow-media \{/)
    }
    expect(css, '新类名不得出现在变体前缀复合选择器之外的作用域').not.toMatch(
      /\[data-juya-variant='[^']+'\]\s*\.jynoct-overflow-media/
    )
  })

  it('② 通栏带基础规则：发丝上边线（var(--jy-border)）+ 与右列稳定间距，零动效', () => {
    const rule = noctRule('\\.jynoct-overflow-media')
    expect(rule, '通栏带基础规则应存在').toBeTruthy()
    expect(rule).toContain('border-top: 1px solid var(--jy-border)')
    expect(rule).toContain('margin-top: 18px')
    expect(rule, 'padding-top 用于阻断与内层 .juya-media 外边距的合并').toContain('padding-top: 14px')
    expect(rule, '回流带不引入动效').not.toMatch(/animation|transition/)
  })

  it('③ 窄窗降级：≤640px 时去掉发丝线与内衬（此时右列已回落纵排，无左右并置语义）', () => {
    const narrow = extractBlocks(css, /@media \(max-width: 640px\) \{/).find((b) =>
      b.includes('jynoct-overflow-media')
    )
    expect(narrow, '应存在含通栏容器的窄窗降级媒体块').toBeTruthy()
    expect(narrow).toContain('border-top: none')
    expect(narrow).toContain('padding-top: 0')
  })

  it('④ 模板接线：nocturne.tsx 自写骨架（不再引用共享 EntrySplit），保留既有基类与新类名', () => {
    const tsx = TSX()
    expect(tsx, '零共享层改动：不得从 parts 导入共享 EntrySplit').not.toMatch(
      /import \{[^}]*\bEntrySplit\b[^}]*\} from '\.\/parts'/
    )
    expect(tsx, '零共享层改动：不得渲染共享 EntrySplit').not.toContain('<EntrySplit')
    for (const cls of ['juya-entry juya-entry-split', 'juya-entry-row', 'juya-entry-body', 'juya-entry-figure']) {
      expect(tsx, `应保留既有基类 ${cls}`).toContain(cls)
    }
    expect(tsx, '通栏容器类名应与 CSS 同步').toContain('jynoct-overflow-media')
    // 只断言类名字符串形态（注释里可以提到该基类名，那不影响渲染）
    expect(tsx, '纪律签名：永不把 juya-entry-alt 挂上 className（图恒在右不交替）').not.toMatch(
      /className=[^\n]*juya-entry-alt/
    )
  })
})

describe('nocturne 概览目录守卫（2026-10-12，#7：序号 accent 微光 + 发丝线 + hover 整行微亮）', () => {
  // 需求：docs/juyathemesworks/nocturne/nocturne-dark.md §7.2（决策 10）。真值一律从 juya.css 规则里
  // regex 抠出后**自行 alpha 合成再实算**——tokenHex 读不了 rgba，本票相关 token 全是 rgba 字面量。
  // 底色口径（2026-10-31 星尘夜空）：概览区在页顶；`.juya-scene` 是 sticky ⇒ 概览滚到滚动口顶端时
  // y=0。n1 是 145%×125% 的大雾（覆盖中心与右下），内容盒内最亮处在内容列左缘 x=24（700 视口）；
  // 该点即审计脚本实算的 accent 最坏面 #181730 / 4.9334。旧「三层全重叠 #18192a」不可达，已废弃。

  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  /** 以字面量选择器取规则块（extractBlock 收 regex，此处转义字面量，避免手写转义漂移） */
  const ruleOf = (opener: string): string => extractBlock(css, new RegExp(esc(opener)))
  /** 取紧贴在规则之前的注释块（两者之间只允许空白，否则视为无关注释） */
  const leadingComment = (selector: string): string => {
    const i = css.indexOf(selector)
    if (i < 0) return ''
    const before = css.slice(0, i)
    const open = before.lastIndexOf('/*')
    if (open < 0) return ''
    const close = before.indexOf('*/', open)
    if (close < 0 || before.slice(close + 2).trim() !== '') return ''
    return before.slice(open, close + 2)
  }
  /** source-over alpha 合成（模块级 alphaOver 的别名，签名不变） */
  const over = alphaOver
  /** 从规则里抠出 `background: rgba(r, g, b, α)` 的实参（本文件 rgba 一律用 0..1 小数 alpha） */
  const rgbaOf = (rule: string, prop: string): { color: number; alpha: number } => {
    const m = rule.match(
      new RegExp(`${prop}:\\s*rgba\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*\\)`)
    )
    expect(m, `${prop} 应为 rgba() 字面量（实值可从规则抠出）：${rule.trim()}`).toBeTruthy()
    return {
      color: (Number(m![1]) << 16) | (Number(m![2]) << 8) | Number(m![3]),
      alpha: Number(m![4])
    }
  }
  /** 首个雾层（--jy-nebula-1）的几何与 rgba 实值：新设计的主雾，覆盖中心/右下 */
  const n1Of = (): { rgba: { color: number; alpha: number }; rx: number; ry: number; cx: number; cy: number; stop: number } => {
    const neb = ruleOf("[data-juya-variant='nocturne-dark'].jynoct .juya-scene-nebula {")
    expect(neb, 'nocturne 的 nebula 覆盖规则应存在（依赖 #2 已接线）').toBeTruthy()
    const m = neb.match(
      /radial-gradient\(\s*([\d.]+)%\s+([\d.]+)%\s+at\s*([\d.]+)%\s+([\d.]+)%\s*,\s*var\(--jy-nebula-1\)\s*,\s*transparent\s+([\d.]+)%\s*\)/
    )
    expect(m, '首层雾应为 var(--jy-nebula-1) 的椭圆径向渐变').toBeTruthy()
    return {
      rgba: rgbaOf(neb, '--jy-nebula-1'),
      rx: Number(m![1]),
      ry: Number(m![2]),
      cx: Number(m![3]),
      cy: Number(m![4]),
      stop: Number(m![5])
    }
  }
  /** 可达最亮场景面：视口 700×800、内容列左缘 x=24、y=0（sticky 场景 ⇒ 概览滚到滚动口顶端）。
   *  n2（右上）/ n3（左下）在该点的支撑域为零，故单层 n1 即最坏合成面。 */
  const brightestSceneBase = (): number => {
    const l = n1Of()
    const VW = 700
    const VH = 800
    const X = 24
    const r = Math.hypot(X / ((l.rx / 100) * VW), 0 / ((l.ry / 100) * VH))
    const cover = Math.max(0, 1 - r / (l.stop / 100))
    return over(
      l.rgba.color,
      l.rgba.alpha * cover,
      tokenHex(variantBlock('nocturne-dark'), '--jy-bg')
    )
  }

  const INDEX_RULE = "[data-juya-variant='nocturne-dark'].jynoct .juya-overview .juya-index {"
  const ROW_RULE = "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li {"
  // 2026-10-25 概览统一两列适配：分隔线选择器从 li + li 改为行首条目（两列）/除首条外（≤640 单列）
  const SEP_RULE = "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:nth-child(2n + 3)::after {"
  const SEP_RULE_NARROW =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:nth-child(n + 2)::after {"
  const HOVER_RULE = "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:hover {"

  it('① 序号微光的作用域收窄到概览条目；条目标题序号徽章的既有规则零改动（反证）', () => {
    const glow = ruleOf(INDEX_RULE)
    expect(glow, '概览序号微光规则应存在').toBeTruthy()
    expect(glow, '作用域必须带 .juya-overview 中缀').toContain('.juya-overview')

    // 反证：全文件里「jynoct + juya-index」同现的规则，除既有那条无中缀的 `.jynoct .juya-index`
    //（条目内序号徽章重置）外，都必须带 .juya-overview —— 不得新增无中缀规则去连带命中条目标题。
    // #13 起条目标题编号有了**显式后代形态**规则（`.juya-entry h3 .juya-index`，票面要求），它同样
    // 不带 .juya-overview 中缀。本断言改为**精确列举**这两条（仍不容忍任何第三条），守卫原意不变。
    const heads = (css.match(/^[^\n{}]*jynoct[^\n{}]*juya-index[^\n{}]*\{/gm) ?? []).map((h) => h.trim())
    const plainHeads = heads.filter((h) => !h.includes('.juya-overview'))
    expect(plainHeads).toEqual([
      '.jynoct .juya-index {',
      "[data-juya-variant='nocturne-dark'].jynoct .juya-entry h3 .juya-index {"
    ])
    expect(
      plainHeads.filter((h) => h !== '.jynoct .juya-index {'),
      '无中缀规则只允许那一条后代形态的条目标题编号规则（不得出现 `>` 子选择器死形态）'
    ).toEqual(["[data-juya-variant='nocturne-dark'].jynoct .juya-entry h3 .juya-index {"])

    // 既有徽章规则逐字未改：仍是 muted 灰、无辉光/无 accent/无 filter（条目标题序号带 # 的小字上下文）
    const badge = noctRule('\\.juya-index')
    expect(badge, '条目标题序号既有规则应存在').toContain('color: var(--jy-muted)')
    expect(badge, '条目标题序号不得被概览微光连带点亮').not.toMatch(/drop-shadow|text-shadow|--jy-accent|filter/)

    // 全仓口径：jynoct 作用域内零 text-shadow（辉光一律 filter: drop-shadow）
    expect(css.match(/^[^\n{}]*jynoct[^\n{}]*\{[^}]*text-shadow/gm) ?? []).toEqual([])
  })

  it('② 序号色走本变体 --jy-accent、辉光为 filter: drop-shadow 且单层克制、零动效、无 text-shadow', () => {
    const glow = ruleOf(INDEX_RULE)
    expect(glow).toContain('color: var(--jy-accent)')
    expect(glow, '禁用 text-shadow（background-clip:text 绘制顺序陷阱，本仓口径）').not.toContain('text-shadow')
    expect(glow, '辉光只能写成 filter: drop-shadow').toMatch(/filter:\s*drop-shadow\(/)
    expect(glow, '静态微光：不起动画/过渡').not.toMatch(/animation|transition/)
    // 克制标定：单层、半径远小于刊头近层（18px）——12px 小字上等强度会糊成一团抢正文
    const radii = [...glow.matchAll(/drop-shadow\(0 0 (\d+)px/g)].map((m) => Number(m[1]))
    expect(radii, '应为单层 drop-shadow').toHaveLength(1)
    expect(radii[0], '半径须明显小于刊头近层 18px').toBeLessThanOrEqual(8)
    expect(glow, 'accent 色值取自 token，不得硬编码 hex').not.toMatch(/#6e7bff/i)
  })

  it('③ 条目间发丝线：绝对定位落在既有 6px 行距内（零占位、无 border 叠加）、alpha 明显低于 #6 栏目线决策值 0.22', () => {
    const sep = ruleOf(SEP_RULE)
    expect(sep, '概览条目分隔线规则应存在').toBeTruthy()
    expect(sep, '须用零占位绝对定位').toContain('position: absolute')
    expect(sep, '线落在行距正中（-(6px/2) - 1px/2）').toMatch(/top:\s*-3\.5px/)
    expect(sep, '不得用 border 直接叠在行距上（线上下各半格 → 双倍间距错觉）').not.toMatch(
      /border-(top|bottom)/
    )
    // 单列回落规则与宽屏规则同体（≤640 基类回落单列后恢复逐条上线语义）
    const narrow = ruleOf(SEP_RULE_NARROW)
    expect(narrow, '≤640 单列回落分隔线规则应存在').toBeTruthy()
    const flat = (r: string): string => r.slice(r.indexOf('{')).replace(/\s+/g, ' ')
    expect(flat(narrow), '回落规则与宽屏规则同一套线值（仅选择器不同）').toBe(flat(sep))
    // 首条无上线、无末条下线；不用 :first-child/:last-child 兜
    expect(css).not.toMatch(/jynoct[^\n{}]*\.juya-overview[^\n{}]*:(first|last)-child/)
    // 极淡：抠 alpha 实值。上界两条——①本仓 --jy-border 档 0.08（超过就不叫极淡）；
    // ②#6 栏目线的决策值 0.22（两张票的线值不得互相打架）
    const { alpha } = rgbaOf(sep, 'background')
    expect(alpha).toBeGreaterThan(0)
    expect(alpha, '「极淡」不得强过基层 --jy-border 的 0.08 档').toBeLessThanOrEqual(0.08)
    expect(alpha, '必须明显低于 #6 栏目线决策值 0.22').toBeLessThan(0.22)
    const note = leadingComment(SEP_RULE)
    expect(note, '构成色硬编码必须带注释').toBeTruthy()
    expect(note, '注释须注明取色来源').toMatch(/--jy-border|--jy-accent|110, 123, 255|255, 255, 255/)
    expect(note, '注释须给出对该底色的 WCAG 实算值').toMatch(/\d+\.\d+:1/)
  })

  it('④ hover 整行微亮：li:hover 背景存在 + 带注释与对比度实算，叠加后目录正文仍 ≥ 4.5', () => {
    const row = ruleOf(ROW_RULE)
    expect(row, '概览条目行规则应存在（承载行内衬与定位上下文）').toBeTruthy()
    expect(row, '分隔线绝对定位需要 li 作定位上下文').toContain('position: relative')

    const hover = ruleOf(HOVER_RULE)
    expect(hover, 'hover 整行背景规则应存在（底层已有下划线，本票只补底色）').toBeTruthy()
    const { alpha } = rgbaOf(hover, 'background')
    expect(alpha).toBeGreaterThan(0)
    expect(alpha, '微亮不得亮成色块（克制）').toBeLessThanOrEqual(0.1)
    const note = leadingComment(HOVER_RULE)
    expect(note, 'hover 背景色必须带注释（取色来源）').toMatch(/--jy-accent|#6e7bff/)
    expect(note, '注释须给出对该底色的对比度实算').toMatch(/\d+\.\d+:1/)

    // 实算：hover 底色 = accent @alpha 叠在可达最亮雾面上，其上 --jy-text 不得跌破 4.5
    const block = variantBlock('nocturne-dark')
    const hoverBg = over(tokenHex(block, '--jy-accent'), alpha, brightestSceneBase())
    expect(contrast(tokenHex(block, '--jy-text'), hoverBg), 'hover 态目录正文对比度').toBeGreaterThanOrEqual(4.5)
  })

  it('⑤ 目录区文本对「叠加 nebula 后」底色 ≥ 4.5（自写几何合成，不经 tokenHex 读 rgba）', () => {
    const base = brightestSceneBase()
    expect(base, '可达最亮面（700 视口、内容列左缘、n1 单层峰值）= #181730（与审计脚本噪声面一致）').toBe(
      0x181730
    )
    const block = variantBlock('nocturne-dark')
    // 概览条目文本继承 .juya-root 的 --jy-text（.juya-overview a 只写 color: inherit）
    expect(css, '概览文本色应继承 --jy-text').toMatch(/\.juya-root \{[\s\S]*?color: var\(--jy-text\)/)
    expect(contrast(tokenHex(block, '--jy-text'), base), '目录正文/合成底').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokenHex(block, '--jy-text'), base), '目录正文实算值（1e-4 容差）').toBeCloseTo(
      10.1369,
      3
    )
    // 序号是承载目录序号的**文本**，同按 4.5 门槛；accent 在这一面最紧（新设计 4.9334）
    expect(contrast(tokenHex(block, '--jy-accent'), base), '概览序号/合成底').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokenHex(block, '--jy-accent'), base), '概览序号实算值（1e-4 容差）').toBeCloseTo(
      4.9334,
      3
    )
    // 设计记录的 n1 峰值面（x=0）：accent 4.9004，仍 ≥4.5；锁住「大雾抬底后序号仍可读」
    const l = n1Of()
    const peak = over(l.rgba.color, l.rgba.alpha, tokenHex(block, '--jy-bg'))
    expect(peak, 'n1 设计峰值合成底 = #181830（设计事实）').toBe(0x181830)
    expect(contrast(tokenHex(block, '--jy-accent'), peak), 'n1 峰值面 accent').toBeGreaterThanOrEqual(4.5)
  })

  it('⑥ 窄窗（≤520px）退化：撤掉横向外扩 + 微光收一档（该断点 .juya-issue 内边距仅 14px）', () => {
    const narrow = extractBlocks(css, /@media \(max-width: 520px\) \{/).find(
      (b) => b.includes('nocturne-dark') && b.includes('.juya-overview')
    )
    expect(narrow, '应存在含概览目录的 nocturne ≤520px 退化媒体块').toBeTruthy()
    expect(narrow, '撤掉负向外扩，线/高亮块留在文字列内').toMatch(/\.juya-overview li \{[^}]*margin: 0/)
    const narrowGlow = extractBlock(narrow!, new RegExp(esc(INDEX_RULE)))
    expect(narrowGlow, '窄窗须覆写序号微光强度').toBeTruthy()
    const baseRadius = Number(ruleOf(INDEX_RULE).match(/drop-shadow\(0 0 (\d+)px/)?.[1])
    const narrowRadius = Number(narrowGlow.match(/drop-shadow\(0 0 (\d+)px/)?.[1])
    expect(narrowRadius, '窄列里同半径占更大视觉比重，须收一档').toBeLessThan(baseRadius)
  })
})

describe('nocturne 导语提亮与编号 accent 守卫（2026-10-20，#13 / SPEC 批次 B1）', () => {
  // issue #13 两条验收：
  //  ① 导语文字改用**专用**记号 --jy-lead-text（不得再复用次要文字记号 --jy-muted）：
  //     2026-10-31 星尘夜空抬底后（--jy-bg #0e0c18 / muted #9a9ba6），该记号在「n1 峰值 + 导语底」
  //     的保守合成面上为 6.4272；可达最坏面（脚本 6.4370 @700 / E2E 6.5257）仍 ≥4.5 并高于 muted。
  //  ② 条目标题编号 `#N` 取 --jy-accent，**无微光、不降 alpha**，选择器必须是**后代形态**
  //     `.jynoct .juya-entry h3 .juya-index`（EntrySplit 把 h3 嵌在 `.juya-entry-row > .juya-entry-body`，
  //     子选择器打不中 —— 本仓已记录过两次的老坑）；概览序号的既有颜色/微光零改动。
  const NIGHT = 'nocturne-dark'
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  /** 最亮雾面：n1 的 145%×125% 大雾覆盖中心与右下，其**自身锚点 (0,0)** 处 n2/n3 支撑域为零，
   *  故「逐层单独 source-over 后取亮度最大者」在该点等于真实合成（可达最亮面 #181830）。
   *  旧「三对支撑域两两不相交」前提已随 2026-10-31 设计废弃 —— 三层允许重叠，可达面由几何决定。 */
  const nebulaPeak = (): number => {
    const neb =
      css.match(
        /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula\s*\{[^}]*\}/
      )?.[0] ?? ''
    expect(neb, 'nocturne 的 nebula 覆盖规则应存在（依赖 #2 已接线）').toBeTruthy()
    const bg = tokenHex(variantBlock(NIGHT), '--jy-bg')
    const faces = [1, 2, 3].map((n) => {
      const m = neb.match(
        new RegExp(
          `--jy-nebula-${n}:\\s*rgba\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*([\\d.]+)\\s*\\)`
        )
      )
      expect(m, `--jy-nebula-${n} 应为 rgba() 字面量`).toBeTruthy()
      const rgb = (Number(m![1]) << 16) | (Number(m![2]) << 8) | Number(m![3])
      return alphaOver(rgb, Number(m![4]), bg)
    })
    return faces.reduce((a, b) => (lum(b) > lum(a) ? b : a))
  }

  /** 导语块自身的合成底 = 页面底（取最亮雾层）+ 导语底 8% 白（SPEC 明写的计算面） */
  const leadSurface = (): number => {
    const m = variantBlock(NIGHT).match(
      /--jy-lead-bg:\s*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)/
    )
    expect(m, '--jy-lead-bg 应为 8% 白底 rgba（本守卫合成层之一）').toBeTruthy()
    return alphaOver(0xffffff, Number(m![1]), nebulaPeak())
  }

  it('① 新增专用记号 --jy-lead-text：对「雾峰 + 导语底」合成面 ≥6.4（高于 muted、明显低于正文）', () => {
    const block = variantBlock(NIGHT)
    const leadText = tokenHex(block, '--jy-lead-text')
    const muted = tokenHex(block, '--jy-muted')
    const text = tokenHex(block, '--jy-text')
    expect(leadText, 'nocturne-dark 变体块须声明 --jy-lead-text（6 位 hex）').not.toBeNaN()
    const surface = leadSurface()
    const rLead = contrast(leadText, surface)
    // 2026-10-31：抬底后目标从旧 ≈7:1 下调到「保守模型 ≥6.4」——审计脚本可达最坏面 6.4370、
    // E2E 6.5257；下限 6.4 只比保守模型低 0.027，任何降色/提雾都会撞红。
    expect(
      rLead,
      `--jy-lead-text 对合成面实算 ${rLead.toFixed(4)} 须 ≥6.4（保守模型下限）`
    ).toBeGreaterThanOrEqual(6.4)
    expect(rLead, `实算 ${rLead.toFixed(4)} 不得越过可达最坏面量级（≤6.5）`).toBeLessThanOrEqual(6.5)
    // 「高于现状」：同一合成面上须强于 muted 档（muted 已从 #8a8b94 提亮到 #9a9ba6，档差收窄到 ≈1.37）
    expect(
      rLead - contrast(muted, surface),
      `须强于同面 muted 档（${contrast(muted, surface).toFixed(4)}）`
    ).toBeGreaterThan(1.3)
    expect(contrast(muted, surface), 'muted 同面仍须过 AA').toBeGreaterThanOrEqual(4.5)
    // 「明显低于正文」：与 --jy-text 保持一档层级差
    expect(
      contrast(text, surface) - rLead,
      `须明显低于正文档 --jy-text（${contrast(text, surface).toFixed(4)}）`
    ).toBeGreaterThan(1.5)
    // 专用记号：不得退化成复用现有两档之一
    expect([muted, text], '--jy-lead-text 不得等于 muted 或 text').not.toContain(leadText)
    // 声明点：暗/亮两个变体块各一处（2026-10-31 亮侧破晓解冻后新增亮侧专用档）
    expect(
      (css.match(/--jy-lead-text:/g) ?? []).length,
      '--jy-lead-text 只允许暗/亮两个变体块各一个声明点'
    ).toBe(2)
    expect(variantBlock('nocturne-dark'), '暗侧 token 块声明 lead-text').toContain('--jy-lead-text:')
    expect(variantBlock('nocturne-light'), '亮侧 token 块声明 lead-text').toContain('--jy-lead-text:')
  })

  it('② 暗侧导语规则用新记号取色；基层（非 nocturne 的亮侧路径）仍走 --jy-muted', () => {
    const dark = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-lead \{/
    )
    expect(dark, "暗侧导语规则 [data-juya-variant='nocturne-dark'].jynoct .juya-lead 应存在").toBeTruthy()
    expect(decl(dark, 'color'), '暗侧导语文字色须走 var(--jy-lead-text)').toBe('var(--jy-lead-text)')
    expect(dark, '暗侧导语不得再复用 --jy-muted').not.toContain('var(--jy-muted)')
    // 基层 .juya-lead 是未接线风格的路径：保持 muted，不得被动跟随
    const base = css.match(/(?:^|\n)\.juya-lead \{[^}]*\}/)?.[0] ?? ''
    expect(base, '基层 .juya-lead 规则应存在（未接线风格走它）').toBeTruthy()
    expect(decl(base, 'color'), '基层导语色须保持 var(--jy-muted)').toBe('var(--jy-muted)')
    // 2026-10-31 亮侧破晓：nocturne-light 自己的导语覆写存在，且消费亮侧专用记号。
    const light = extractBlock(
      css,
      /\[data-juya-variant='nocturne-light'\]\.jynoct \.juya-lead \{/
    )
    expect(light, '亮侧导语规则应存在（破晓解冻后）').toBeTruthy()
    expect(decl(light, 'color'), '亮侧导语须走亮侧 --jy-lead-text').toBe('var(--jy-lead-text)')
  })

  it('③ 条目标题编号 #N：accent 取色、后代形态（严禁 `>`）、无微光、不降 alpha、对页面底 ≥4.5', () => {
    const BADGE = "[data-juya-variant='nocturne-dark'].jynoct .juya-entry h3 .juya-index {"
    const rule = extractBlock(css, new RegExp(esc(BADGE)))
    expect(rule, `条目标题编号规则应为后代形态：${BADGE}`).toBeTruthy()
    const head = rule.slice(0, rule.indexOf('{'))
    expect(head, '选择器须含后代链 .juya-entry h3 .juya-index').toContain(
      '.juya-entry h3 .juya-index'
    )
    expect(head, '严禁子选择器（EntrySplit 把 h3 嵌进 .juya-entry-body，`>` 打不中）').not.toMatch(
      /\.juya-entry\s*>\s*h3/
    )
    const body = rule.slice(rule.indexOf('{'))
    expect(body, '编号色须走 var(--jy-accent)（强调色相，零新增色）').toContain('color: var(--jy-accent)')
    // 「不加微光」：两个序号角色靠有无微光区分（辉光唯一合法写法是 filter: drop-shadow，本仓禁 text-shadow）
    expect(body, '条目标题编号不得加微光（filter / drop-shadow）').not.toMatch(/filter|drop-shadow/)
    expect(body, '全仓禁 text-shadow').not.toContain('text-shadow')
    // 「不降 alpha」：既不得用 rgba 字面量，也不得叠 opacity
    expect(body, '不得降 alpha（rgba 字面量会掉出 AA）').not.toMatch(/rgba?\(/)
    expect(body, '不得用 opacity 降透明度').not.toMatch(/opacity\s*:/)
    expect(body, '静态样式：零 animation / transition').not.toMatch(/animation|transition/)
    // 对页面底 ≥4.5（含最亮雾层的合成面也须过）
    const block = variantBlock(NIGHT)
    const accent = tokenHex(block, '--jy-accent')
    expect(contrast(accent, tokenHex(block, '--jy-bg')), '编号 accent 对 --jy-bg').toBeGreaterThanOrEqual(4.5)
    expect(contrast(accent, nebulaPeak()), '编号 accent 对最亮雾层合成面').toBeGreaterThanOrEqual(4.5)
  })

  it('④ 既有 `.jynoct .juya-index` 与概览序号规则零改动（反证：两种序号角色仍可区分）', () => {
    const badge = noctRule('\\.juya-index')
    expect(badge, '条目标题序号既有规则应存在').toContain('color: var(--jy-muted)')
    expect(badge, '既有规则不得被本票改写（新规则是独立的后代形态覆盖）').not.toMatch(
      /--jy-accent|drop-shadow|filter/
    )
    const overview =
      css.match(
        /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-overview \.juya-index\s*\{[^}]*\}/
      )?.[0] ?? ''
    expect(overview, '概览序号规则应存在').toContain('color: var(--jy-accent)')
    expect(overview, '概览序号的微光须保留（有无微光才是两个角色的区分手段）').toMatch(
      /filter:\s*drop-shadow\(/
    )
    // 全文件不得出现「jynoct + .juya-entry > h3 + juya-index」的死形态
    expect(css, '不得用子选择器打条目标题编号').not.toMatch(
      /jynoct[^\n{}]*\.juya-entry\s*>\s*h3[^\n{}]*\.juya-index/
    )
  })
})

describe('nocturne 阅读页图片压暗与发丝描边守卫（2026-10-20，#14 / SPEC 批次 B2）', () => {
  // 需求：SPEC #10「批次 B2：图片与发丝描边」——
  //   ① 阅读页图片统一 `filter: brightness(.88)`（色彩略偏移属已接受取舍，图表类有取舍）；
  //   ② 图片加 1px 发丝描边 + 极淡 accent 外发光，**不占布局**（右列 / 满宽回流带的既有几何不变）；
  //   ③ 光强必须明显低于导语左侧竖线（#13 的 box-shadow alpha 0.35）；
  //   ④ 不做 --jy-card 衬边；outline 留给焦点环；圆角走统一自定义属性、不改共享 --jy-radius。
  // 命名：这套处理叫**发丝描边**，不叫「装裱」——后者是 folio / editorial 带衬底与题注装框的概念。
  // 前置检查（本票实做，不只是引文档结论）：
  //   ① 图片自身是否烘焙圆角：下载线上当期 5 张正文图 + 1 张封面（assets.juya.uk）逐张读像素通道，
  //      全部 RGBA 但 alpha 恒 255（min = max = 255，零半透明像素）⇒ **没有**烘焙圆角或透明角，
  //      发丝描边贴 border-box 与图形边缘几何一致；测试图源同为满幅 SVG rect（方角）。
  //   ② 祖先是否 overflow: hidden 裁掉光晕：全文件仅 3 处 overflow: hidden（.juya-feed-summary /
  //      .juya-feed-item / .juya-scene），均不在阅读页图片祖先链上；最近的裁剪者是滚动容器
  //      .view-scroll（overflow-y: auto），而图落在 .juya-issue 24px 内衬之内、外发光 ≤ 8px ⇒ 不被切。
  const DARK = "[data-juya-variant='nocturne-dark'].jynoct"
  const esc2 = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, ' ')

  /** 暗侧复合形态规则块：`[data-juya-variant='nocturne-dark'].jynoct <rest> { … }` */
  const darkBlock = (rest: string): string =>
    extractBlock(css, new RegExp(`(?:^|\\n)${esc2(DARK)} ${esc2(rest)} \\{`))

  /** 顶格逗号拆分（括号内不拆）：box-shadow 的多层就是顶层逗号 */
  const splitTop = (value: string): string[] => {
    const out: string[] = []
    let depth = 0
    let cur = ''
    for (const ch of value) {
      if (ch === '(') depth++
      else if (ch === ')') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    if (cur.trim()) out.push(cur.trim())
    return out
  }

  const rgbaOf = (layer: string): { rgb: number; alpha: number } => {
    const m = layer.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/)
    return m
      ? { rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]), alpha: Number(m[4]) }
      : { rgb: Number.NaN, alpha: Number.NaN }
  }

  const IMG_RULE = `${DARK} .juya-issue img`
  const imgRule = (): string => darkBlock('.juya-issue img')

  it('① 阅读页图片统一压暗 brightness(.88)：暗侧复合形态、只作用于阅读页', () => {
    const rule = imgRule()
    expect(rule, `图片规则应为复合形态 ${IMG_RULE}（变体属性与 .jynoct 恒挂同一根元素）`).toBeTruthy()
    expect(decl(strip(rule), 'filter'), '压暗值须为 brightness(.88)（SPEC B2 明写）').toMatch(
      /^brightness\(\.?0?88\)$/
    )
    // 只覆盖阅读页（.juya-issue 内）；订阅页封面走 .juya-feed-*，不得被压暗（归档须逐字节不变）
    expect(rule.slice(0, rule.indexOf('{')), '不得把订阅页封面一并压暗').not.toContain('juya-feed')
    // 亮侧不在本票范围（§9：nocturne-light 任何改动不做）
    expect(css, '亮侧不得出现图片压暗规则').not.toMatch(
      /\[data-juya-variant='nocturne-light'\][^{}]*\{[^}]*brightness/
    )
    // 反证：压暗必须落在规则上而不是 token 块（token 块声明会波及全变体）
    for (const v of ['nocturne-dark', 'nocturne-light']) {
      expect(variantBlock(v), `${v} token 块不得承载 filter`).not.toMatch(/filter\s*:/)
    }
  })

  it('② 发丝描边 = 1px box-shadow + 极淡 accent 外发光；outline 留给焦点环', () => {
    const body = strip(imgRule())
    const shadow = decl(body, 'box-shadow')
    expect(shadow, '描边与发光必须走 box-shadow（不占布局）').toBeTruthy()
    const layers = splitTop(shadow)
    expect(layers.length, '两层：1px 发丝环 + 极淡外发光').toBe(2)
    expect(layers[0], '发丝环须为 0 0 0 1px var(--jy-border)（SPEC B2 明写）').toBe(
      '0 0 0 1px var(--jy-border)'
    )
    // 外发光：同 accent 色相、无方向偏移（外发光而非投影）
    const glow = rgbaOf(layers[1])
    expect(glow.rgb, '外发光取色须为本变体 --jy-accent（零新增色相）').toBe(
      tokenHex(variantBlock('nocturne-dark'), '--jy-accent')
    )
    // 偏移量允许写成无单位 0（`0 0 8px`），故按空白切 token 而不是只认 px
    const glowParts = layers[1].trim().split(/\s+/)
    expect(Number.parseFloat(glowParts[0]), '外发光不得带 x 方向偏移').toBe(0)
    expect(Number.parseFloat(glowParts[1]), '外发光不得带 y 方向偏移').toBe(0)
    expect(body, 'outline 留给焦点环，描边不得占用该属性').not.toMatch(/(?:^|[;\s])outline\s*:/)
    expect(body, '不得用 border 简写追加第二条线（会与发丝环叠成 2px）').not.toMatch(
      /(?:^|[;\s])border\s*:/
    )
  })

  it('③ 外发光克制：图片 0.16 < 0.2；导语侧已无外发光（#18 起不再拿 0.35 当参照物）', () => {
    // 2026-10-20 #18：导语竖线改为边框区渐变光，其外发光被移除（避免两套光语言）。
    // 因此「图片发光强度低于导语竖线」的旧参照物已不存在；改为两条结构 + 数值断言：
    //  ① 导语侧确实没有外发光（光只落在 3px 边框条内，不形成整框泛光）；
    //  ② 图片外发光保持在既有克制带宽（0.16，< 0.2）。
    const leadBar =
      extractBlocks(css, /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-lead \{/).find((b) =>
        b.includes('background-image')
      ) ?? ''
    expect(leadBar, '导语渐变竖线规则应存在（#18 实现）').toBeTruthy()
    expect(leadBar, '导语侧不得再有外发光 box-shadow（#18 已移除）').not.toContain('box-shadow')
    expect(decl(strip(leadBar), 'background-size'), '导语的光只占 3px 边框条').toMatch(/3px\s+100%/)

    const glowLayer = splitTop(decl(strip(imgRule()), 'box-shadow'))[1]
    const glowAlpha = rgbaOf(glowLayer).alpha
    expect(glowAlpha, '图片外发光必须有可感知强度').toBeGreaterThan(0)
    expect(glowAlpha, 'SPEC B2 决策值 0.16（改动须同步本守卫）').toBeCloseTo(0.16, 2)
    expect(glowAlpha, '光强须保持克制（<0.2）').toBeLessThan(0.2)
    expect(pxValues(glowLayer)[0], '发光半径 ≤8px（克制）').toBeLessThanOrEqual(8)
    // filter: brightness 会把元素自身的 box-shadow 一并压暗 12% ⇒ 有效光强更低（记录，不另取参数）
    expect(glowAlpha * 0.88, '压暗后的有效光强仍须 <0.2').toBeLessThan(0.2)
  })

  it('④ 描边不参与盒模型：只画在边框盒之外，既有 1px 边框的占位保留', () => {
    const body = strip(imgRule())
    for (const prop of [
      'padding',
      'width',
      'min-width',
      'height',
      'min-height',
      'margin',
      'top',
      'right',
      'bottom',
      'left',
      'position',
      'transform',
      'border-width',
      'border-style'
    ]) {
      expect(body, `描边不得参与盒模型：禁止 ${prop}`).not.toMatch(
        new RegExp(`(?:^|[;\\s])${esc2(prop)}\\s*:`)
      )
    }
    // 既有基层 1px 边框**保留占位**（border-box 下改它会改变图片内容宽度 = 几何变化），只把绘制置透明
    expect(
      decl(body, 'border-color'),
      '既有 1px 边框只置透明绘色、保留占位 ⇒ 图片内容宽度逐像素不变'
    ).toBe('transparent')
    const base = css.match(/(?:^|\n)\.juya-media img \{[\s\S]*?\}/)?.[0] ?? ''
    expect(base, '基层 .juya-media img 规则须保持原样（几何来源）').toContain(
      'border: 1px solid var(--jy-border)'
    )
    // 反证：阅读页图片描边规则唯一（两条会叠成 2px，破坏「1 像素细线」）
    expect(extractBlocks(css, /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-issue img \{/)).toHaveLength(1)
  })

  it('⑤ 圆角用统一自定义属性表达，不改共享 --jy-radius', () => {
    const tokenRule =
      extractBlocks(css, /(?:^|\n)\.jynoct \{/).find((b) => b.includes('--jy-media-radius')) ?? ''
    expect(tokenRule, '统一圆角记号 --jy-media-radius 须声明在共享 .jynoct 作用域').toBeTruthy()
    expect(decl(strip(tokenRule), '--jy-media-radius'), '统一圆角值（与既有图版圆角一致）').toBe('8px')
    expect((css.match(/--jy-media-radius\s*:/g) ?? []).length, '该记号只允许一处声明').toBe(1)

    expect(decl(strip(imgRule()), 'border-radius'), '新规则须消费统一记号').toBe(
      'var(--jy-media-radius)'
    )
    const figure = css.match(/(?:^|\n)\.jynoct \.juya-entry-figure img \{[^}]*\}/)?.[0] ?? ''
    expect(figure, '既有图版圆角须同源到统一记号（计算值仍 8px，亮侧渲染不变）').toContain(
      'border-radius: var(--jy-media-radius)'
    )
    expect(imgRule(), '不得改共享 --jy-radius（改它会波及全部风格）').not.toContain('var(--jy-radius')
    for (const v of ['nocturne-light', 'nocturne-dark']) {
      expect(variantBlock(v), `${v} 的共享圆角记号须保持不变`).toContain('--jy-radius: 12px')
    }
  })

  it('⑥ 不做 --jy-card 衬边、不加背景（右列与正文 20px 呼吸间隙不得被吃掉）', () => {
    const body = strip(imgRule())
    expect(body, '不得给图片加衬底').not.toMatch(/(?:^|[;\s])background/)
    expect(body, '不得引用 --jy-card').not.toContain('--jy-card')
    expect(body, '衬边必然要内衬，本规则不得出现 padding').not.toMatch(
      /(?:^|[;\s])padding(?:-[a-z]+)?\s*:/
    )
  })

  it('⑦ lightbox（T10 / #21 已落地接棒）：放大图 filter: none + object-fit: contain，暗侧复合作用域，正文压暗不得命中', () => {
    // 守卫交棒说明（不是放宽）：本组 ⑦ 原为 T3（#14）的**范围守卫** —— 断言「本票不建 lightbox，
    // 只留 filter: none 的注释义务」。T10（#21）已按 SPEC 批次 B5b 落地 lightbox，故该断言的前提
    // 消失；此处把它换成对**同一义务**的代码级断言（注释义务 → 实现契约），并保留原「注释须点名
    // lightbox / filter: none」两条（改成代码面），断言强度只增不减：
    //   ① 放大图规则必须存在且为暗侧复合作用域（§9 亮侧不做）；
    //   ② 放大图 filter 必须恰为 `none`（T3 义务的最终落点）；
    //   ③ 放大图 object-fit: contain（按比例完整可见，不裁切）；
    //   ④ 正文流压暗规则仍只选择 `.juya-issue` 子树、不得扩到 lightbox（放大图不压暗的结构依据）；
    //   ⑤ 遮罩为暗色半透明（::backdrop 有 rgba 且 alpha 落在 0.6–0.95）。
    const code = noctSection().replace(/\/\*[\s\S]*?\*\//g, ' ')
    const bigImg =
      extractBlock(code, /\[data-juya-variant='nocturne-dark'\]\.jynoct-lightbox img \{/) ?? ''
    expect(bigImg, '放大图规则应为暗侧复合作用域 [data-juya-variant="nocturne-dark"].jynoct-lightbox img').toBeTruthy()
    expect(decl(strip(bigImg), 'filter'), 'T3 义务：放大图必须 filter: none').toBe('none')
    expect(decl(strip(bigImg), 'object-fit'), '按比例完整可见（不裁切）').toBe('contain')

    const backdrop =
      extractBlock(code, /\[data-juya-variant='nocturne-dark'\]\.jynoct-lightbox::backdrop \{/) ?? ''
    expect(backdrop, '遮罩规则应存在').toBeTruthy()
    const mask = rgbaOf(decl(strip(backdrop), 'background'))
    expect(mask.alpha, '遮罩须为暗色半透明（alpha 0.6–0.95）').toBeGreaterThanOrEqual(0.6)
    expect(mask.alpha, '遮罩须为暗色半透明（alpha 0.6–0.95）').toBeLessThanOrEqual(0.95)

    // 正文压暗不得命中放大图：压暗规则的选择器仍必须是 .juya-issue 子树
    expect(imgRule(), '正文压暗规则应保持 .juya-issue 作用域').toBeTruthy()
    expect(strip(imgRule()), '正文压暗规则不得扩到 lightbox').not.toMatch(/lightbox/i)
    // 反证：放大图规则里也确实带了 filter: none（不是靠祖先链「打不中」的巧合）
    expect(code, '全份 CSS 不得给 lightbox 大图任何 brightness 压暗').not.toMatch(
      /jynoct-lightbox[^{]*\{[^}]*brightness\(/
    )
  })
})

describe('nocturne 字体语言守卫（2026-10-12，#3）', () => {
  // 需求：docs/juyathemesworks/nocturne/nocturne-dark.md §2 —— 三档无衬线分工（零衬线），仅暗侧。
  // 本机实测（Fonts 注册表 596 条）：Inter / SF Pro Text / SF Pro Display 均未安装，
  // 原栈整体落回 Segoe UI + Noto Sans SC = 与应用 UI 字体无差别，风格识别度归零。
  // 可用中文黑体只有 Segoe UI / Noto Sans SC / 微软雅黑 / SimHei / DengXian，故首选必须在其中。
  const NIGHT = 'nocturne-dark'

  /** 去掉 CSS 注释：注释里可以提到被淘汰的字体名，断言只应针对声明本身 */
  const noComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '')

  /** 取 token 块内 rgba() 颜色（alpha 合成实算用） */
  const tokenRgba = (block: string, name: string): { rgb: number; alpha: number } => {
    const m = block.match(
      new RegExp(`${name.replace(/-/g, '\\-')}:\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\s*\\)`)
    )
    if (!m) return { rgb: Number.NaN, alpha: Number.NaN }
    return { rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]), alpha: Number(m[4]) }
  }

  /** 半透明前景按 alpha 合成到不透明底色之上（模块级 overRgba 的别名，签名不变） */
  const over = overRgba

  /** 正文可能落在其上的半透明环境层：变体 background-image 全部 rgba + --jy-lead-bg */
  const ambientLayers = (block: string): Array<{ rgb: number; alpha: number }> => {
    // 局部变量名避开模块级 `decl` 助手，防止遮蔽（此处要的是声明文本本身，不是取值）
    const bgImageDecl = block.match(/background-image:[^;]*/)?.[0] ?? ''
    const layers = [...bgImageDecl.matchAll(/rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/g)].map((m) => ({
      rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
      alpha: Number(m[4])
    }))
    const lead = tokenRgba(block, '--jy-lead-bg')
    if (!Number.isNaN(lead.alpha)) layers.push(lead)
    return layers
  }

  it('① 标题（h1/h2/h3）栈以 DengXian 为 CJK 首选，正文栈以 Noto Sans SC 为 CJK 首选', () => {
    // 2026-10-20（#17 / SPEC B3）追加「拉丁在前、CJK 在后」：拉丁族 'Segoe UI' 提到两个 CJK 族之前，
    // 否则拉丁字母/数字由 CJK 族自带的拉丁字形绘制（=本票要避免的回退）。CJK 面别**未变**：
    // 标题仍是 DengXian、正文仍是 Noto Sans SC，只是让位给拉丁族先接拉丁字符。
    const block = variantBlock(NIGHT)
    expect(block, `${NIGHT} --jy-font-heading 应为「拉丁在前 + 等线 CJK」的三档无衬线栈`).toMatch(
      /--jy-font-heading:\s*'Segoe UI',\s*'DengXian',\s*'Noto Sans SC',\s*sans-serif/
    )
    expect(block, `${NIGHT} --jy-font-body 应为「拉丁在前 + Noto Sans SC」的正文栈`).toMatch(
      /--jy-font-body:\s*'Segoe UI',\s*'Noto Sans SC',\s*sans-serif/
    )
  })

  it('② 不引入本机未安装字体作首选：块内无 Inter / SF Pro，且两栈均以通用族 sans-serif 收尾（零衬线）', () => {
    const block = noComments(variantBlock(NIGHT))
    expect(block, `${NIGHT} 不应残留未安装的 Inter`).not.toContain('Inter')
    expect(block, `${NIGHT} 不应残留未安装的 SF Pro`).not.toContain('SF Pro')
    // 循环变量名避开模块级 `decl` 助手（此处是 token 名，不是取值函数）
    for (const token of ['--jy-font-heading', '--jy-font-body']) {
      const declText = block.match(new RegExp(`${token}:[^;]*`))?.[0] ?? ''
      expect(declText, `${token} 须以通用族 sans-serif 收尾`).toMatch(/sans-serif$/)
      expect(declText.replace(/sans-serif/g, ''), `${token} 不得含衬线族（零衬线）`).not.toContain('serif')
    }
  })

  it('③ 元信息/序号维持既有等宽栈（JetBrains Mono 首选），未被标题/正文档次污染', () => {
    for (const rest of ['\\.juya-feed-meta', '\\.juya-plate figcaption', '\\.juya-index']) {
      const rule = noctRule(rest)
      expect(rule, `.jynoct ${rest} 规则应存在`).toBeTruthy()
      expect(rule, `.jynoct ${rest} 应维持 JetBrains Mono 首选等宽栈`).toContain(
        "font-family: 'JetBrains Mono', 'SF Mono', Consolas, 'Noto Sans SC', monospace"
      )
    }
  })

  it('④ 变量被真实消费：h1/h2/h3 走 --jy-font-heading，正文根走 --jy-font-body', () => {
    expect(css, '.juya-root 正文应消费 --jy-font-body').toMatch(
      /\.juya-root \{[^}]*font-family: var\(--jy-font-body/
    )
    expect(css, 'h1 应消费 --jy-font-heading').toMatch(
      /\.juya-masthead h1 \{[^}]*font-family: var\(--jy-font-heading/
    )
    expect(css, 'h2 应消费 --jy-font-heading').toMatch(
      /\.juya-section > h2 \{[^}]*font-family: var\(--jy-font-heading/
    )
    expect(css, 'h3 应消费 --jy-font-heading').toMatch(
      /\.juya-entry h3 \{[^}]*font-family: var\(--jy-font-heading/
    )
  })

  it('⑤ 范围未越界：nocturne-light 字体栈字节不变（本轮仅暗侧）', () => {
    const light = variantBlock('nocturne-light')
    expect(light, `${'nocturne-light'} --jy-font-body 应保持原 Inter 栈`).toMatch(
      /--jy-font-body:\s*Inter,\s*'SF Pro Text',\s*'Segoe UI',\s*'Noto Sans SC',\s*sans-serif/
    )
    expect(light, `${'nocturne-light'} --jy-font-heading 应保持原 Inter 栈`).toMatch(
      /--jy-font-heading:\s*Inter,\s*'SF Pro Display',\s*'Segoe UI',\s*'Noto Sans SC',\s*sans-serif/
    )
  })

  it('⑥ 正文色对正文底 / 导语底 / 条目 hover 底（alpha 合成实算）均 ≥ 4.5', () => {
    const block = variantBlock(NIGHT)
    const text = tokenHex(block, '--jy-text')
    const bg = tokenHex(block, '--jy-bg')
    const lead = tokenRgba(block, '--jy-lead-bg')
    expect(text, `${NIGHT} --jy-text 应为 6 位 hex`).not.toBeNaN()
    expect(bg, `${NIGHT} --jy-bg 应为 6 位 hex`).not.toBeNaN()
    expect(lead.alpha, `${NIGHT} --jy-lead-bg 应为 rgba`).not.toBeNaN()
    expect(contrast(text, bg), 'text/bg').toBeGreaterThanOrEqual(4.5)
    const leadOverBg = over(lead, bg)
    expect(contrast(text, leadOverBg), 'text/lead-bg（合成到底色之上）').toBeGreaterThanOrEqual(4.5)
    // 条目 hover 底色（共享规则走 --jy-lead-bg，亮侧在用）：
    // 注意 #9 G-1 修复后**暗侧由变体专属规则覆写为 background: none**（见收口守卫组 G-1 断言），
    // 故此处的共享形态断言只覆盖亮侧路径；正文对「单层导语底」的对比度仍须达标。
    expect(noctRule('\\.juya-entry:hover'), '条目 hover 共享规则底色应走 --jy-lead-bg（亮侧）').toContain(
      'background: var(--jy-lead-bg)'
    )
    expect(contrast(text, leadOverBg), 'text/条目 hover 底（合成）').toBeGreaterThanOrEqual(4.5)
  })

  it('⑦ 叠加态：全部半透明环境层（background-image rgba + 导语底）全强度叠加后正文仍 ≥ 4.5', () => {
    const block = variantBlock(NIGHT)
    const text = tokenHex(block, '--jy-text')
    const bg = tokenHex(block, '--jy-bg')
    const layers = ambientLayers(block)
    expect(layers.length, '至少应有 --jy-lead-bg 一层可实算环境层').toBeGreaterThan(0)
    const stacked = layers.reduce((acc, layer) => over(layer, acc), bg)
    expect(contrast(text, stacked), 'text/环境层全叠加（最坏情形）').toBeGreaterThanOrEqual(4.5)
  })
})

describe('Scene 预设守卫（2026-10-12，#1）', () => {
  // 共享层预置票：Scene 新增 dust（尘埃级微粒）/ nebula（静态渐层雾）两个氛围预设，
  // 但本票**不做任何风格接线**（隔离爆炸半径：#2 才把 Scene 挂到 nocturne-dark）。
  const templatesDir = join(process.cwd(), 'src/renderer/juya/templates')
  const partsTsx = readFileSync(join(templatesDir, 'parts.tsx'), 'utf-8')
  // 不用花括号配平取 Scene（`({ … }: { … })` 的解构 `}` 先于类型 `{` 闭合，配平会截断）：
  // 以组件起点到下一个顶层导出的区间为准，同样不依赖行号
  const sceneSrc = (): string => {
    const start = partsTsx.indexOf('export function Scene(')
    const end = partsTsx.indexOf('export interface FeedGates')
    return start >= 0 && end > start ? partsTsx.slice(start, end) : ''
  }
  const dustRule = (): string => extractBlock(css, /(?:^|\n)\.juya-scene-dust \{/)
  const nebulaRule = (): string => extractBlock(css, /(?:^|\n)\.juya-scene-nebula \{/)
  /** 场景固定层区块（「场景固定层」段头 → 下一段「暗夜精修式」段头）：新规则必须落在此区间 */
  const sceneSection = (): string =>
    css.slice(css.indexOf('场景固定层（.juya-scene）'), css.indexOf('暗夜精修式'))
  /** 选择器所在的规则头文本（精确选择器比行号抗漂移；先剥注释，注释里的示例选择器不参与判定） */
  const selectorHeaders = (keyword: RegExp): string[] =>
    [...css.matchAll(/([^{}]+)\{/g)]
      .map((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim())
      .filter((sel) => keyword.test(sel))

  it('① dust / nebula 为可选预设（同 sun/grid/stars 机制），四者全假仍返回 null', () => {
    const scene = sceneSrc()
    expect(scene, 'Scene 组件应可提取').toBeTruthy()
    expect(scene, 'dust 应为可选 boolean 预设').toMatch(/dust\?:\s*boolean/)
    expect(scene, 'nebula 应为可选 boolean 预设').toMatch(/nebula\?:\s*boolean/)
    expect(scene, 'dust 默认关闭').toMatch(/dust = false/)
    expect(scene, 'nebula 默认关闭').toMatch(/nebula = false/)
    // falsy 门槛必须把既有三个与新增两个 prop 全部纳入（漏一个就会渲染空的场景容器）
    const gate = scene.match(/if \([^\n]*\) return null/)?.[0] ?? ''
    expect(gate, 'Scene 应有 falsy 门槛行').toBeTruthy()
    for (const prop of ['!sun', '!grid', '!stars', '!dust', '!nebula']) {
      expect(gate, `falsy 门槛应含 ${prop}`).toContain(prop)
    }
    // 各渲染一个 .juya-scene-* 子层（不是根层）
    expect(scene, 'dust 应渲染 .juya-scene-dust 子层').toMatch(
      /<div className="juya-scene-dust"[^>]*\/>/
    )
    expect(scene, 'nebula 应渲染 .juya-scene-nebula 子层').toMatch(
      /<div className="juya-scene-nebula"[^>]*\/>/
    )
  })

  it('② 两条新子层规则存在且落在场景层区块内；选择器一律场景层限定（不新增命中既有风格的通用选择器）', () => {
    expect(dustRule(), '.juya-scene-dust 规则应存在').toBeTruthy()
    expect(nebulaRule(), '.juya-scene-nebula 规则应存在').toBeTruthy()
    const section = sceneSection()
    expect(section, '场景固定层区块应可定位').toBeTruthy()
    expect(section, 'dust 基础规则应落在场景层区块内').toContain(dustRule())
    expect(section, 'nebula 基础规则应落在场景层区块内').toContain(nebulaRule())
    // 选择器白名单：只允许 .juya-scene-dust/nebula 本体 + 变体复合前缀（[data-juya-variant='…'] / .jy<abbr>）+
    // 组合子；其余任何东西（.juya-entry/.juya-feed/.jyxxx 裸类等通用选择器）都视为越界
    const headers = selectorHeaders(/juya-scene-(?:dust|nebula)/)
    expect(headers.length, '应至少两条新规则头').toBeGreaterThanOrEqual(2)
    for (const header of headers) {
      // 只校验确实涉及新子层的选择器分片（同一选择器列表里的既有 sun/stars 等不重判）
      const parts = header
        .split(',')
        .map((s) => s.trim())
        .filter((p) => /juya-scene-(?:dust|nebula)/.test(p))
      for (const part of parts) {
        const remainder = part
          .replace(/\.juya-scene-(?:dust|nebula)/g, '')
          .replace(/\[data-juya-variant='[^']*'\]/g, '')
          // 允许 `[data-app-hidden]` 状态门（#22 页面不可见暂停规则）：它挂在文档根元素上、
          // 不是内容选择器，也不命中场景层以外的元素；逐条锁定见「不可见暂停动画守卫」组
          .replace(/\[data-app-hidden\]/g, '')
          .replace(/\.jy[\w-]*/g, '')
          // 2026-10-31 破晓：亮侧晨雾挂在 `.juya-scene-dust::after` —— 仍是场景层自身伪元素，
          // 不引入场景层以外的选择器；伪元素不承载独立元素，故从残余中移除。
          .replace(/::(?:after|before)/g, '')
          .replace(/[\s>+~]/g, '')
        expect(remainder, `「${part}」不得引入场景层以外的选择器`).toBe('')
      }
    }
  })

  it('③ dust：平铺 radial-gradient 点阵达一两千点量级（非 DOM 节点）+ 极低透明度 + 极慢漂浮/呼吸', () => {
    const rule = dustRule()
    expect(rule, '点阵应为平铺 radial-gradient').toContain('radial-gradient')
    expect(rule, '点数量级靠 background-size 平铺').toContain('background-size')
    // 点数量级实算（独立几何，不依赖实现）：1280×800 参考视口下 Σ 瓦片数 × 每瓦片停靠点
    const sizes = (rule.match(/background-size:\s*([^;]+);/)?.[1] ?? '')
      .split(',')
      .map((s) => s.trim().split(/\s+/).map((v) => Number.parseFloat(v)))
    const stops = [...rule.matchAll(/radial-gradient\(/g)].length
    expect(stops, '应有多层点阵').toBeGreaterThanOrEqual(2)
    expect(sizes, '每个 radial-gradient 停靠点应有对应 background-size').toHaveLength(stops)
    const points = sizes.reduce((sum, [w, h]) => sum + (1280 / w) * (800 / h), 0)
    expect(points, '1280×800 下尘埃点数应为一两千点量级').toBeGreaterThanOrEqual(1000)
    expect(points, '不得堆到万点量级（会抢正文）').toBeLessThanOrEqual(2500)
    // 极低透明度：点色 alpha ≤ 0.2
    const alpha = Number.parseFloat(rule.match(/rgba\([^)]*?,\s*([\d.]+)\)/)?.[1] ?? 'NaN')
    expect(alpha, '尘埃点色应为极低 alpha').toBeLessThanOrEqual(0.2)
    // 极慢漂浮/呼吸，动画挂子层自身
    const anim = rule.match(/animation:\s*([^;]+);/)?.[1] ?? ''
    expect(anim, 'dust 动画应挂 .juya-scene-dust 子层').toContain('jy-dust')
    expect(anim, '极慢：单周期 ≥ 60s').toContain('96s')
    expect(Number.parseFloat(anim.match(/([\d.]+)s/)?.[1] ?? 'NaN')).toBeGreaterThanOrEqual(60)
    expect(anim, '应为往复呼吸（alternate + infinite）').toContain('infinite')
    expect(extractBlock(css, /@keyframes jy-dust[\w-]* \{/), 'dust 关键帧应存在').toBeTruthy()
    // 不造 DOM 节点：模板只有一个空子层 div，且无数量类 prop（点数量级由 CSS 平铺承担）
    expect(sceneSrc(), 'dust 子层应为单个空 div').toMatch(/<div className="juya-scene-dust"\s*\/>/)
    expect(sceneSrc(), 'dust 不应引入数量/节点类 prop').not.toMatch(/dustCount|dustNodes|dustQuantity/)
  })

  it('④ prefers-reduced-motion: reduce 下 dust 动画完全停止（并入既有场景 RM 块），nebula 不受影响', () => {
    const rmBlocks = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/)
    const sceneRm = rmBlocks.find((b) => b.includes('.juya-scene-sun')) ?? ''
    expect(sceneRm, '既有场景 RM 块（sun/grid-persp/stars）应存在').toBeTruthy()
    expect(sceneRm, 'dust 应并入既有场景 RM 块').toContain('.juya-scene-dust')
    expect(sceneRm, 'dust 在 RM 下须完全停动画').toContain('animation: none')
    // nebula 本无动画，且不得被 RM 隐藏/改写（视觉不受影响）
    expect(css, 'nebula 不得声明 animation').not.toMatch(/\.juya-scene-nebula[^{}]*\{[^{}]*animation/)
    expect(css, 'nebula 不得声明 transition').not.toMatch(/\.juya-scene-nebula[^{}]*\{[^{}]*transition/)
    for (const block of rmBlocks) {
      expect(block, 'nebula 不应出现在任何 reduce 媒体块内（视觉不受影响）').not.toContain(
        '.juya-scene-nebula'
      )
    }
  })

  it('⑤ 动画只挂场景子层：整份 css 中 .juya-root 自身选择器无 animation 声明', () => {
    // 排除 `.juya-root *`（既有 reduce 块的全局动画时长压制，通配符不是 root 自身）
    const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, sel]) => /\.juya-root(?![\w-])/.test(sel) && !sel.includes('*'))
      .filter(([, body]) => /(?:^|[\s;])animation(?:-[\w]+)?\s*:/.test(body))
      .map(([, sel]) => sel.trim())
    expect(offenders, '.juya-root 永无 animation（reduced-motion 断言的结构保证）').toEqual([])
    expect(dustRule(), 'dust 动画须确实挂在子层').toMatch(/animation:\s*jy-dust/)
  })

  it('⑥ 其余风格回归（静态面）：模板目录内除 parts.tsx 与 nocturne.tsx（#2 接线）外零 dust/nebula 引用', () => {
    // #1 时本守卫锁的是「除定义处外零引用」（预置不接线）；#2 把 nocturne-dark 接上后必然变红，
    // 故按票面收窄为「除 parts.tsx / nocturne.tsx 外零引用」—— 守卫的价值是「其余六风格零影响」。
    const files = readdirSync(templatesDir).filter((f) => f.endsWith('.tsx'))
    expect(files.length, '模板目录应含全部风格模板').toBeGreaterThanOrEqual(10)
    const wired = new Set(['parts.tsx', 'nocturne.tsx'])
    for (const f of files) {
      if (wired.has(f)) continue
      const src = readFileSync(join(templatesDir, f), 'utf-8')
      expect(src, `${f} 不应引用 dust/nebula（接线仅限 nocturne-dark）`).not.toMatch(
        /\b(dust|nebula)\b/
      )
    }
  })

  it('⑦ 128px chrome 抬升：共享 .juya-scene 高度不改，根因与「段内抬升」约定显式记录，y2k 缓解保留', () => {
    expect(
      extractBlock(css, /(?:^|\n)\.juya-scene \{/),
      '共享 .juya-scene 高度不得改动（会波及 synthwave/y2k 的既有观感）'
    ).toContain('height: 100vh')
    const section = sceneSection()
    expect(section, '须显式记录 128px chrome 未扣的根因').toContain('128px')
    expect(section, '须记录「各风格段内抬升」的处置约定').toContain('段内抬升')
    expect(section, 'y2k 既有段内缓解须保留').toContain('bottom: 136px')
    expect(
      css,
      '变体专属覆盖不得用带空格的后代形式（永不匹配）'
    ).not.toMatch(/\[data-juya-variant='[^']+'\]\s+\.juya-scene-/)
  })

  it('⑧ nebula 三层为 CSS 自定义属性（中性默认）；叠加到 nocturne-dark bg 后 muted 仍 ≥ 4.5（WCAG 实算）', () => {
    const rule = nebulaRule()
    const layers = [1, 2, 3].map((n) => {
      const m = rule.match(
        new RegExp(`--jy-nebula-${n}:\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\s*\\)`)
      )
      expect(m, `--jy-nebula-${n} 应为 rgba 字面值（供变体覆盖的单一入口）`).toBeTruthy()
      return { r: Number(m?.[1]), g: Number(m?.[2]), b: Number(m?.[3]), a: Number(m?.[4]) }
    })
    layers.forEach((l, i) => {
      expect(l.r, `--jy-nebula-${i + 1} 应为中性灰（不预设任何变体色相，避免与其余五风格撞色）`).toBe(l.g)
      expect(l.g, `--jy-nebula-${i + 1} 应为中性灰`).toBe(l.b)
      expect(l.a, `--jy-nebula-${i + 1} 中性默认 alpha 应浅（≤0.1）`).toBeLessThanOrEqual(0.1)
    })
    // 独立实算：三层按 CSS 绘制顺序（下层→上层）source-over 合成到 nocturne-dark bg 上
    const dark = variantBlock('nocturne-dark')
    const bg = tokenHex(dark, '--jy-bg')
    const muted = tokenHex(dark, '--jy-muted')
    expect(bg, 'nocturne-dark --jy-bg 应为 6 位 hex').not.toBeNaN()
    expect(muted, 'nocturne-dark --jy-muted 应为 6 位 hex').not.toBeNaN()
    let channels = [(bg >> 16) & 0xff, (bg >> 8) & 0xff, bg & 0xff]
    for (const l of [...layers].reverse()) {
      channels = channels.map((c, i) => Math.round(c * (1 - l.a) + [l.r, l.g, l.b][i] * l.a))
    }
    const composited = (channels[0] << 16) | (channels[1] << 8) | channels[2]
    expect(contrast(muted, composited), 'nebula 叠加后 muted/合成底 ≥ AA 4.5').toBeGreaterThanOrEqual(4.5)
  })

  it('⑨ 新增构成色硬编码带注释：dust / nebula 规则前须注明取色来源与对比度', () => {
    for (const [name, rule] of [
      ['dust', dustRule()],
      ['nebula', nebulaRule()]
    ] as const) {
      const idx = css.indexOf(rule)
      expect(idx, `${name} 规则应存在`).toBeGreaterThanOrEqual(0)
      const preceding = css.slice(Math.max(0, idx - 1200), idx)
      expect(preceding, `${name} 硬编码色须注明取色来源与 WCAG 对比度`).toMatch(/WCAG/)
      expect(preceding, `${name} 硬编码色须给出对比度数值`).toMatch(/对比度|:1/)
    }
  })
})

describe('nocturne 场景接线守卫（2026-10-12，#2）', () => {
  // #2 把 #1 预置的 dust（尘埃微粒）/ nebula（静态渐层雾）接到 nocturne-dark 阅读页。
  // 断言面全部是独立可复算的量：源码顺序、规则实值（regex 抠取，不读注释文字）、
  // 中心区零覆盖的椭圆几何推导、叠加态 WCAG 实算、窄窗退化、reduced-motion 分流。
  const templatesDir = join(process.cwd(), 'src/renderer/juya/templates')
  const nocturneTsx = readFileSync(join(templatesDir, 'nocturne.tsx'), 'utf-8')
  /** nocturne-dark 的变体作用域 nebula 覆盖（复合选择器形态；首个匹配即基础规则，窄窗规则在其后） */
  const nebulaOverride = (): string =>
    extractBlock(css, /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{/)
  /** 抠出覆盖规则里 --jy-nebula-N 的 rgba 实值（断言实现值，不读注释） */
  const nebulaLayers = (rule: string): { r: number; g: number; b: number; a: number }[] =>
    [1, 2, 3].map((n) => {
      const m = rule.match(
        new RegExp(`--jy-nebula-${n}:\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\s*\\)`)
      )
      return { r: Number(m?.[1]), g: Number(m?.[2]), b: Number(m?.[3]), a: Number(m?.[4]) }
    })
  /** 三层雾的定位参数（椭圆半径 / 中心 / transparent 停靠点）。
   *  y 中心有两种写法：百分比（`0%`）或**贴底像素锚**（`calc(100% - 136px)`，2026-10-12 Spec 轴
   *  修正后 n3 用后者按 y2k 约定抬升）。此处两种都解析：`cy` 仅在百分比写法下有值，
   *  `cyPx` 仅在像素锚写法下有值（缺省为 undefined），调用方按需选用。 */
  const nebulaEllipses = (
    rule: string
  ): { rx: number; ry: number; cx: number; cy: number; cyPx?: number; stop: number; token: string }[] =>
    [
      ...rule.matchAll(
        /radial-gradient\(\s*([\d.]+)%\s+([\d.]+)%\s+at\s+([\d.]+)%\s+(?:([\d.]+)%|calc\(100%\s*-\s*([\d.]+)px\))\s*,\s*var\((--jy-nebula-\d)\)\s*,\s*transparent\s+([\d.]+)%\s*\)/g
      )
    ].map((m) => ({
      rx: Number(m[1]),
      ry: Number(m[2]),
      cx: Number(m[3]),
      cy: m[4] === undefined ? Number.NaN : Number(m[4]),
      ...(m[5] === undefined ? {} : { cyPx: Number(m[5]) }),
      token: m[6],
      stop: Number(m[7])
    }))
  /** 把 rgba 层按自下而上顺序 source-over 合成到纯色底上（返回 0xRRGGBB）
   *  逐层调用模块级 alphaOver，与各守卫组同一套取整口径 */
  const over = (bg: number, layers: { r: number; g: number; b: number; a: number }[]): number =>
    layers.reduce((acc, l) => alphaOver((l.r << 16) | (l.g << 8) | l.b, l.a, acc), bg)

  it('① 模板接线：IssueView 挂 <Scene dust nebula />，源码顺序在 .juya-issue 之前（与 y2k/synthwave 同位）', () => {
    const partsImport = nocturneTsx.match(/^import \{([^}]*)\} from '\.\/parts'$/m)?.[1] ?? ''
    expect(partsImport, 'Scene 须从共享层 ./parts 引入').toMatch(/\bScene\b/)
    const tag = nocturneTsx.match(/<Scene\b[^>]*\/>/)?.[0] ?? ''
    expect(tag, 'IssueView 须挂载 Scene').toBeTruthy()
    expect(tag, 'dust 预设须开启').toMatch(/\bdust\b/)
    expect(tag, 'nebula 预设须开启').toMatch(/\bnebula\b/)
    const issueView = nocturneTsx.slice(
      nocturneTsx.indexOf('function IssueView'),
      nocturneTsx.indexOf('function FeedList')
    )
    expect(issueView, 'Scene 须落在 IssueView 内（订阅页不挂场景）').toContain('<Scene')
    const sceneIdx = nocturneTsx.indexOf('<Scene')
    const issueIdx = nocturneTsx.indexOf('className="juya-issue"')
    expect(issueIdx, '.juya-issue 容器须存在').toBeGreaterThan(-1)
    expect(sceneIdx, 'Scene 须在 .juya-issue 之前（场景在内容之下，z-index 0）').toBeLessThan(issueIdx)
  })

  it('② 三层 alpha = 0.105 / 0.05 / 0.03（星尘夜空）、色相沿用需求 §3.1 左列，且覆盖写复合选择器', () => {
    const rule = nebulaOverride()
    expect(
      rule,
      "须有 [data-juya-variant='nocturne-dark'].jynoct .juya-scene-nebula 覆盖规则"
    ).toBeTruthy()
    // 死形态（变体前缀 + 空格 + 风格类）永不匹配：nocturne-dark 覆盖不得依赖它
    expect(css, 'nocturne-dark 覆盖不得写带空格的后代形态').not.toMatch(
      /\[data-juya-variant='nocturne-dark'\]\s+\.jynoct/
    )
    const layers = nebulaLayers(rule)
    expect(layers.map((l) => [l.r, l.g, l.b]), '色相沿用需求 §3.1 左列').toEqual([
      [110, 123, 255],
      [90, 160, 255],
      [200, 90, 180]
    ])
    // 2026-10-31：n1 从 0.07 抬到 0.105（让整页离开纯黑），n2/n3 微调；旧「减半 0.07/0.04/0.025」过期
    expect(layers.map((l) => l.a), '三层 alpha 须为新设计值 0.105 / 0.05 / 0.03').toEqual([
      0.105, 0.05, 0.03
    ])
  })

  it('③ 可达最亮面实算：n1 峰值 / 内容左缘上 muted、text、lead 均 ≥4.5；n1 抬到 0.175 即跌破（锁禁用上界）', () => {
    const dark = variantBlock('nocturne-dark')
    const bg = tokenHex(dark, '--jy-bg')
    const muted = tokenHex(dark, '--jy-muted')
    const text = tokenHex(dark, '--jy-text')
    const leadText = tokenHex(dark, '--jy-lead-text')
    const accent = tokenHex(dark, '--jy-accent')
    expect(bg, 'nocturne-dark --jy-bg 应为 6 位 hex').not.toBeNaN()
    expect(muted, 'nocturne-dark --jy-muted 应为 6 位 hex').not.toBeNaN()
    const [n1] = nebulaLayers(nebulaOverride())
    // 设计峰值面（n1 锚点 0%,0%）：三层可重叠，但该点只有 n1 有贡献
    const peak = alphaOver((n1.r << 16) | (n1.g << 8) | n1.b, n1.a, bg)
    expect(peak, 'n1 峰值合成底 = #181830（与审计脚本/设计记录一致）').toBe(0x181830)
    expect(contrast(muted, peak), 'n1 峰值面 muted').toBeGreaterThanOrEqual(4.5)
    expect(contrast(text, peak), 'n1 峰值面正文').toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(leadText, alphaOver(0xffffff, 0.08, peak)),
      'n1 峰值 + 导语底 0.08 面'
    ).toBeGreaterThanOrEqual(4.5)

    // 可见区最亮处（700 视口内容列左缘 x=24）：accent 是本设计最紧的文本值（4.9334）
    const cover = 1 - (24 / (1.45 * 700)) / 0.82
    const contentEdge = alphaOver((n1.r << 16) | (n1.g << 8) | n1.b, n1.a * cover, bg)
    expect(contrast(accent, contentEdge), '内容左缘 accent').toBeGreaterThanOrEqual(4.5)
    // 反证（锁 alpha 上界）：n1 抬到 0.175 时同一面 accent 只有 4.49 < 4.5 —— 现行 0.105 不是随手值
    const raised = alphaOver((n1.r << 16) | (n1.g << 8) | n1.b, 0.175 * cover, bg)
    expect(contrast(accent, raised), 'n1 alpha 0.175 必须跌破 AA —— 该取值禁止').toBeLessThan(4.5)
  })

  it('④ 三层重叠是新设计：n1 覆盖中心、n2/n3 锚在右上/左下，几何逐值锁死', () => {
    const ellipses = nebulaEllipses(nebulaOverride())
    expect(ellipses, '三层雾应各为一条定位 radial-gradient').toHaveLength(3)
    expect(ellipses.map((e) => e.token)).toEqual([
      '--jy-nebula-1',
      '--jy-nebula-2',
      '--jy-nebula-3'
    ])
    // 几何（设计已认可）：n1 145%×125% 左上大雾；n2 85%×95% 右上；n3 75%×80% 左下（抬升 136px）
    expect(
      ellipses.map((e) => [e.rx, e.ry, e.cx, e.cy, e.cyPx, e.stop]),
      '三层半径 / 圆心 / 停靠点须为新设计值'
    ).toEqual([
      [145, 125, 0, 0, undefined, 82],
      [85, 95, 100, 0, undefined, 78],
      [75, 80, 0, Number.NaN, 136, 80]
    ])
    // 中心带被 n1 覆盖（旧「中心 35–65% 零覆盖」不变量已废弃）：50%/50% 处 n1 alpha > 0
    const [n1] = nebulaEllipses(nebulaOverride())
    const centerT = Math.hypot(0.5 / (n1.rx / 100), 0.5 / (n1.ry / 100))
    expect(centerT, 'n1 在画面中心仍在支撑域内（新设计允许并刻意覆盖中心）').toBeLessThan(n1.stop / 100)
    // 重叠：右上角 n1 与 n2 同时 >0；左下 n1 与 n3 同时 >0
    const contributions = (x: number, y: number): number =>
      ellipses.filter((e) => {
        const cy = Number.isNaN(e.cy) ? 1 - e.cyPx! / 800 : e.cy / 100
        return Math.hypot((x - e.cx / 100) / (e.rx / 100), (y - cy) / (e.ry / 100)) < e.stop / 100
      }).length
    expect(contributions(1, 0), '右上角应由 n1 + n2 重叠覆盖').toBeGreaterThanOrEqual(2)
    expect(contributions(0, 0.95), '左下应由 n1 + n3 重叠覆盖').toBeGreaterThanOrEqual(2)
  })

  it('⑤ 窄窗（≤520px）退化：收束为单条顶部窄带（140%×46% @50% 0%，alpha 0.08）', () => {
    const blocks = extractBlocks(css, /@media \(max-width: 520px\) \{/)
    const scoped = blocks.filter((b) =>
      b.includes("[data-juya-variant='nocturne-dark'].jynoct .juya-scene-nebula")
    )
    expect(scoped, '≤520px 须有 nocturne-dark 专属的 nebula 退化规则').toHaveLength(1)
    const rule = extractBlock(
      scoped[0],
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{/
    )
    expect(rule, '退化规则体应可提取').toBeTruthy()
    const ellipses = nebulaEllipses(rule)
    expect(ellipses, '收束为单条顶带（左右两条边缘雾全部撤除）').toHaveLength(1)
    const [band] = ellipses
    expect(
      [band.rx, band.ry, band.cx, band.cy, band.stop],
      '顶部窄带几何须为新设计值（140% 宽 / 46% 高 / 水平居中 / 贴顶 / 停靠 80%）'
    ).toEqual([140, 46, 50, 0, 80])
    const [n1] = nebulaLayers(rule)
    expect(n1.a, '窄窗峰值 alpha = 0.08（旧 0.055 过期）').toBe(0.08)
    // 水平支撑 140% × 80% = 112% ⇒ 整条视口宽（窄窗正文撑满，无侧边可锚），如实锁住
    expect(band.rx * (band.stop / 100), '窄带横向覆盖整条视口（设计取舍）').toBeGreaterThanOrEqual(100)
    expect(rule, '不得引入贴底偏移').not.toMatch(/(?:^|[;\s])bottom\s*:/)
  })

  it('⑥ 128px chrome：n3 已按约定抬升 136px（正向断言），共享高度与 y2k 缓解均不动', () => {
    // 2026-10-12 Spec 轴修正：原断言是「变体场景规则里不存在 bottom: 声明」—— 那是在**锁一个假前提**
    // （「nebula 无贴底装饰 ⇒ 无需抬升」）。事实上 n3 锚在 0% 100%，是贴底装饰，不抬升时其设计峰值
    // 全落在被裁的 128px 里（可见区仅 53.4% 强度）。故改为**正向断言 n3 已抬升**。
    const neb = nebulaOverride()
    expect(neb, 'nocturne-dark 的 nebula 覆盖规则应存在').toBeTruthy()
    const ellipses = nebulaEllipses(neb)
    expect(ellipses, '三层雾应各为一条定位 radial-gradient').toHaveLength(3)
    const n3 = ellipses[2]
    expect(n3.token, '第三层应为 --jy-nebula-3').toBe('--jy-nebula-3')
    // 正向断言：n3 的 y 锚点必须写成贴底像素锚 calc(100% - 136px)（≈128px chrome + 8px 余量，同 y2k 约定）
    expect(n3.cyPx, 'n3 须按 y2k 约定抬升 136px（at 0% calc(100% - 136px)）').toBe(136)
    expect(Number.isNaN(n3.cy), 'n3 的 y 锚点不应再是裸百分比（裸 100% 即未抬升的旧形态）').toBe(true)
    // 抬升只改这一个位置值：半径 / 停靠点 / alpha 一律不动（改任一项都要撞本组 ②/③）
    expect([n3.rx, n3.ry, n3.stop], 'n3 的半径与 transparent 停靠点不得随抬升改动').toEqual([75, 80, 80])
    expect(
      nebulaLayers(neb)[2].a,
      'n3 的 alpha 不得随抬升改动（仍为星尘夜空设计峰值 0.03）'
    ).toBe(0.03)
    // 另两层仍是顶部锚（未被误改）
    expect(
      ellipses.slice(0, 2).map((e) => [e.cx, e.cy]),
      'n1/n2 仍锚在左右上角（本次只改 n3）'
    ).toEqual([
      [0, 0],
      [100, 0]
    ])
    const section = noctSection()
    expect(section, '修正后的抬升判断须写在 nocturne 段内').toContain('原判断建立在假前提上')
    expect(section, '须给出 128px chrome 依据').toContain('128px')
    expect(section, '须记录实测量化：可见区峰值仅设计峰值的 53.4%').toContain('53.4%')
    expect(section, '须记录上抬后恢复 100%').toContain('100%')
    expect(section, '须记录上抬对导语对比度零影响（逐档相同）').toContain('逐档相同')
    expect(extractBlock(css, /(?:^|\n)\.juya-scene \{/), '共享场景高度不改').toContain(
      'height: 100vh'
    )
    expect(extractBlock(css, /(?:^|\n)\.juya-scene-nebula \{/), 'nebula 铺满场景盒').toContain(
      'inset: 0'
    )
    expect(extractBlock(css, /(?:^|\n)\.juya-scene-dust \{/), 'dust 铺满场景盒').toContain('inset: 0')
    expect(css, 'y2k 段内缓解须保留').toContain('bottom: 136px')
  })

  it('⑦ RM 分流：dust 在 reduce 块内 animation:none，nebula 保留（本无动画，不得被一并取消）', () => {
    const rmBlocks = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/)
    const sceneRm = rmBlocks.find((b) => b.includes('.juya-scene-dust')) ?? ''
    expect(sceneRm, 'dust 须并入既有场景 RM 块').toBeTruthy()
    const dustRuleRm = sceneRm.match(/\{[^{}]*\.juya-scene-dust[^{}]*\{[^{}]*\}/)?.[0] ?? ''
    expect(dustRuleRm, 'dust 在 RM 下须整条 animation 关闭（含 animation-name）').toContain(
      'animation: none'
    )
    for (const block of rmBlocks) {
      expect(block, 'nebula 本无动画 ⇒ 不得出现在任何 reduce 块内（静态雾保留）').not.toContain(
        '.juya-scene-nebula'
      )
    }
    expect(nebulaOverride(), 'nebula 覆盖规则不得引入动画/过渡').not.toMatch(
      /\b(?:animation|transition)\s*:/
    )
  })

  it('⑧ 共享 --jy-scene-dust token 仍唯一；暗侧星尘改用自有 --jy-noct-dust-* 记号', () => {
    // 剥注释后判定：注释里引用选择器形态（写作规范示例）不算实现
    const cssCode = css.replace(/\/\*[\s\S]*?\*\//g, '')
    // 2026-10-31 星尘夜空起，暗侧 dust 有两条规则：①主覆写（十层星尘 + 动画 + 遮罩）；
    // ②RM 块内的 animation:none 复位（nocturne 覆写特异性 0,3,0 压过全局 RM，必须同特异性再撤一次）。
    // 暂停规则（只声明 animation-play-state）单独归「不可见暂停动画守卫」组。
    const dustRules = [...cssCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
      ([, sel, body]) =>
        sel.includes("data-juya-variant='nocturne-dark'") &&
        sel.includes('.juya-scene-dust') &&
        !/(?:^|[;\s])animation-play-state\s*:/.test(body)
    )
    expect(dustRules.length, '暗侧 dust 规则恰好两条（星尘主覆写 + RM 复位）').toBe(2)
    for (const [, , body] of dustRules) expect(body, '不得覆写共享 dust 点色 token').not.toContain('--jy-scene-dust')
    const [main, reset] = dustRules.map(([, , body]) => body)
    expect(main, '主覆写须定义 nocturne 自有冷白星尘记号').toContain('--jy-noct-dust-1')
    expect(main, '主覆写须自带星尘漂移动画').toContain('animation: jy-noct-dust-drift')
    expect(reset, 'RM 复位只撤动画').toMatch(/animation:\s*none\s*!important/)
    // 更强的一层：整份 css 里 `--jy-scene-dust:` 只出现一次（共享层声明），任何选择器都不得覆写它
    const tokenDecls = cssCode.match(/--jy-scene-dust\s*:/g) ?? []
    expect(tokenDecls, '--jy-scene-dust 只在共享层声明一次').toHaveLength(1)
    const rule = extractBlock(css, /(?:^|\n)\.juya-scene-dust \{/)
    const alpha = Number.parseFloat(
      rule.match(/--jy-scene-dust:\s*rgba\([^)]*?,\s*([\d.]+)\)/)?.[1] ?? 'NaN'
    )
    expect(alpha, '尘埃点色 alpha 应极低（≤0.2）').toBeLessThanOrEqual(0.2)
    expect(noctSection(), '星尘设计依据须在 nocturne 段内留痕').toContain('--jy-noct-dust-1')
  })
})

/**
 * #5 正文阅读窗守卫（2026-10-12）：收窄列（680–720px，变体作用域覆写）+ 左右渐隐遮罩（20–30px / alpha 0.3）。
 * 断言面全部是从规则体 regex 抠出的**实值**（注释只是留痕，不读注释文字）：
 * 复合选择器形态 + max-width 落值 / 遮罩 alpha 与宽度 / 100% 停靠点使内缘 alpha 归零（文本区零衰减的
 * 几何证明）/ 叠加 nebula 后的 WCAG 实算（tokenHex 只读 hex ⇒ rgba 自写 alpha 合成）/
 * 遮罩不引入横向溢出面与越界定位。构成色与两条实现路径的取舍依据见实现处注释。
 */
describe('nocturne 阅读窗守卫（2026-10-12，#5）', () => {
  /** 剥注释后的代码视图：注释里出现的 `{` `}` `,` `%` 会破坏结构抠取与色标扫描（#2 守卫⑧同思路） */
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const ISSUE_SEL = "[data-juya-variant='nocturne-dark'].jynoct .juya-issue"
  const MASK_VAR = '--jy-window-mask'
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  /** 取某选择器**独占规则头**（行首、选择器后直接跟 `{`）的规则块：
   *  ① 排除缩进的媒体查询内规则；② 排除分组规则头里的同名分片（如共用规则 `X::before,\nX::after {`） */
  const blk = (selector: string): string => {
    const re = new RegExp(`(?:^|\\n)${esc(selector)}(?=[ \\t]*\\{)`)
    return re.test(code) ? extractBlock(code, re) : ''
  }
  const pxOf = (block: string, prop: string): number => pxValues(decl(block, prop))[0] ?? Number.NaN

  /** 某选择器在**每个**匹配位置的完整规则块（同一选择器可先出现在分组规则头、再作为独立规则头） */
  const blocks = (selector: string): string[] => {
    const re = new RegExp(`(?:^|\\n)${esc(selector)}(?=[ \\t]*\\{)`, 'g')
    const out: string[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(code)) !== null) {
      const from = m.index + (m[0].startsWith('\n') ? 1 : 0)
      const end = code.indexOf('}', from)
      if (end > from) out.push(code.slice(from, end + 1))
    }
    return out
  }
  /** 取某选择器的**行为规则**块：分组规则头里只有共享声明（定位/宽度/深度），
   *  行为声明（background / left / right）落在紧随其后的独立规则头里 ⇒ 优先取含该声明的块 */
  const behavior = (selector: string, probe: RegExp): string =>
    blocks(selector).find((b) => probe.test(b)) ?? ''

  const issueRule = (): string => blk(ISSUE_SEL)
  /** 两侧遮罩的共用规则（分组选择器 `X::before,\nX::after {`） */
  const maskCommon = (): string =>
    extractBlock(
      code,
      new RegExp(`(?:^|\\n)${esc(ISSUE_SEL)}::before,[\\s\\S]*?${esc(ISSUE_SEL)}::after[ \\t]*\\{`)
    )
  /** 左右两条渐变规则（各自的 background/left|right）；须跳过分组规则头里的同名分片 */
  const maskSide = (side: 'before' | 'after'): string =>
    behavior(`${ISSUE_SEL}::${side}`, /linear-gradient\(/)
  /** 规则的 `background` 声明值（`background-repeat` 是另一条声明，故按「background + 可选空白 + :」精确取） */
  const bgOf = (rule: string): string =>
    rule.replace(/\/\*[\s\S]*?\*\//g, '').match(/(?:^|[;{\s])background[ \t]*:[ \t]*([^;}]+)/)?.[1]?.trim() ??
    ''

  /** 抠 linear-gradient 的方向与色标（色标一律写成「色词 偏移%」；深度档引用共用 token） */
  const gradientOf = (rule: string): { dir: string; stops: { color: string; off: number }[] } => {
    const value = bgOf(rule)
    const dir = value.match(/linear-gradient\(\s*([^,]+),/)?.[1]?.trim() ?? ''
    const stops = [
      ...value.matchAll(/(var\(--[\w-]+\)|rgba?\([^)]*\)|transparent)\s+([\d.]+)%/g)
    ].map((m) => ({ color: m[1], off: Number(m[2]) }))
    return { dir, stops }
  }

  /** 抠规则里某个自定义属性的 rgba 实值（tokenHex 读不了 rgba） */
  const rgbaOf = (block: string, name: string): [number, number, number, number] => {
    const m = block.match(
      new RegExp(
        `${name.replace(/-/g, '\\-')}:\\s*rgba\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*([\\d.]+)\\s*\\)`
      )
    )
    if (!m) throw new Error(`${name} 未解析到 rgba`)
    return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  }

  /** source-over 合成半透明层到不透明底色（模块级 alphaOver 的适配器：[r,g,b,a] 元组形态） */
  const over = (layer: [number, number, number, number], base: number): number =>
    alphaOver(layer[0], layer[3], base)
  const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`

  it('① 收窄列：变体作用域复合选择器覆写 max-width，实值落 680–720 且仍居中', () => {
    const rule = issueRule()
    expect(rule, `须有 ${ISSUE_SEL} 收窄规则`).toBeTruthy()
    // 基层 760px 是八风格共享（改它会波及其余 7 风格与订阅页）⇒ 必须仍在，收窄只能靠变体覆写
    expect(extractBlock(css, /(?:^|\n)\.juya-issue \{/), '基层 .juya-issue 不得被改').toContain(
      'max-width: 760px'
    )
    const maxWidth = pxOf(rule, 'max-width')
    expect(Number.isNaN(maxWidth), 'max-width 须写成 px 绝对值').toBe(false)
    expect(maxWidth, '收窄列实值须落 680–720px').toBeGreaterThanOrEqual(680)
    expect(maxWidth, '收窄列实值须落 680–720px').toBeLessThanOrEqual(720)
    expect(decl(rule, 'margin'), '收窄后仍须居中').toMatch(/\bauto\b/)
    // 死形态（变体前缀 + 空格 + 风格类）永不匹配
    expect(code, 'nocturne-dark 覆写不得写带空格的后代形态').not.toMatch(
      /\[data-juya-variant='nocturne-dark'\]\s+\.jynoct/
    )
    // 回归红线：宽度覆写不得动高度链（zoom.spec 断 zoom2 下 .juya-issue 高度 >1.5×；feed.spec 断 .juya-root 高度 ≥ 滚动容器）
    expect(rule, '宽度覆写不得引入高度/溢出声明').not.toMatch(
      /(?:^|[;\s])(?:height|max-height|min-height|overflow[\w-]*)\s*:/
    )
  })

  it('② 遮罩深度实值 = alpha 0.3（票面锁定）；0.4 与 0.2 均不得出现', () => {
    const common = maskCommon()
    expect(common, '两侧遮罩须有共用规则（定位/宽度/深度）').toBeTruthy()
    // 深度只允许有一处字面 rgba ⇒ 两侧必然同深（改深度只能改这一处）。
    // 2026-10-31：遮罩色 RGB 跟随新 --jy-bg #0e0c18（只做渐隐、不染色），不是旧 #0a0a0c。
    const bg = tokenHex(variantBlock('nocturne-dark'), '--jy-bg')
    const bgLiterals = `rgba(${(bg >> 16) & 0xff},${(bg >> 8) & 0xff},${bg & 0xff},0.3)`
    const literals = [...code.matchAll(new RegExp(`${MASK_VAR}:\\s*(rgba\\([^)]*\\))`, 'g'))].map(
      (m) => m[1].replace(/\s+/g, '')
    )
    expect(literals, '深度 token 须全份唯一（避免两侧深度漂移），且 RGB = --jy-bg').toEqual([bgLiterals])
    const depth = rgbaOf(common, MASK_VAR)
    expect(depth[3], '遮罩最深处 alpha 须取票面决策值 0.3').toBe(0.3)
    const seen = [common, maskSide('before'), maskSide('after')]
    expect(seen.filter(Boolean), '共用规则 + 左右两条渐变规则须齐备').toHaveLength(3)
    for (const rule of seen) {
      const alphas = [...rule.matchAll(/rgba\([^)]*?,\s*([\d.]+)\s*\)/g)].map((m) =>
        Number.parseFloat(m[1])
      )
      for (const a of alphas) expect(a, '规则内 rgba 深度只允许 0.3').toBe(0.3)
      expect(rule, '0.4 会致正文 4.63:1 逼近 AA 底线 —— 禁止').not.toMatch(/,\s*0\.4\s*\)/)
      expect(rule, '0.2 存在感弱于决策值 —— 不得取代').not.toMatch(/,\s*0\.2\s*\)/)
    }
    for (const side of ['before', 'after'] as const) {
      const rule = maskSide(side)
      expect(bgOf(rule), `${side} 须引用共用深度 token`).toContain(`var(${MASK_VAR})`)
      // 单条渐变恰好铺满 24px 宽的遮罩盒；显式 no-repeat 不依赖 background-size 退化行为
      expect(decl(rule, 'background-repeat'), `${side} 渐变不得平铺`).toBe('no-repeat')
    }
  })

  it('③ 遮罩宽度 20–30px，且止于文字列缘（不压字）—— 范围受 .juya-issue 内边距约束', () => {
    const rule = issueRule()
    // padding 简写按 CSS 展开：1 值=四边同；2 值=上下/水平；3 值=上/水平/下；4 值=上/右/下/左
    const pad = decl(rule, 'padding')
      .split(/\s+/)
      .map((v) => Number.parseFloat(v))
    expect(pad.length, '收窄规则须显式写 padding（守卫据此算正文列缘）').toBeGreaterThanOrEqual(3)
    expect(pad.every((n) => !Number.isNaN(n)), 'padding 须为 px 数值').toBe(true)
    const padX = pad.length === 4 ? pad[3] : pad.length === 2 ? pad[0] : pad[1]
    expect(padX, '收窄规则的水平内边距须等于基层 24px').toBe(24)
    const common = maskCommon()
    const w = pxOf(common, 'width')
    expect(Number.isNaN(w), '遮罩须用 width 显式定宽').toBe(false)
    expect(w, '遮罩宽度须落 20–30px').toBeGreaterThanOrEqual(20)
    expect(w, '遮罩宽度须落 20–30px').toBeLessThanOrEqual(30)
    // 宽度 = 水平内边距 ⇒ 内缘恰好停在文字列缘：文字像素处遮罩 alpha 恒为 0（不削减正文对比度）
    expect(w, '遮罩内缘须止于文字列缘（不侵入正文）').toBeLessThanOrEqual(padX)
    expect(decl(common, 'position'), '遮罩须绝对定位于 .juya-issue 内').toBe('absolute')
    expect(decl(common, 'pointer-events'), '遮罩不得拦截正文点击').toBe('none')
    expect(decl(common, 'top'), '纵向贴齐 .juya-issue').toBe('0')
    expect(decl(common, 'bottom'), '纵向贴齐 .juya-issue').toBe('0')
  })

  it('④ 渐隐方向：外缘（贴边）为最深处 0%，内缘停在 transparent 100%（alpha 归零）', () => {
    const sides = [
      { side: 'before' as const, edge: 'left', deg: '90deg' },
      { side: 'after' as const, edge: 'right', deg: '270deg' }
    ]
    for (const { side, edge, deg } of sides) {
      const rule = maskSide(side)
      expect(rule, `${side} 规则须存在`).toBeTruthy()
      // top/bottom 已贴齐，故 0%/100% 两停靠点即横跨整条遮罩宽度
      expect(decl(rule, edge), `遮罩须贴 ${edge} 缘`).toBe('0')
      const { dir, stops } = gradientOf(rule)
      expect(stops, '遮罩应为两端色标（深度 0% → transparent 100%）').toHaveLength(2)
      expect(stops[0].color, '最深处须引用共用深度 token').toBe(`var(${MASK_VAR})`)
      expect(stops[0].off, '0% 处即最深处（贴边）').toBe(0)
      expect(stops[1].color, '内缘须渐隐到 transparent ⇒ alpha 0').toBe('transparent')
      expect(stops[1].off, '停靠点须覆盖整条遮罩宽度').toBe(100)
      // 双位置写法 `transparent 100% 100%`：末档把「100% 及其后」显式钉为全透明，
      // 不依赖单位置色标的隐式延续（语义更强，等价于几何上「内缘起 alpha 恒 0」）
      expect(bgOf(rule), '内缘全透明须显式到尾（100% 100%）').toMatch(/transparent\s+100%\s+100%/)
      expect(dir, `渐隐方向须自${edge === 'left' ? '左' : '右'}缘指向列内`).toBe(deg)
    }
    expect(gradientOf(maskSide('before')).dir, '两侧方向须互为镜像').not.toBe(
      gradientOf(maskSide('after')).dir
    )
  })

  it('⑤ 叠加 nebula 后正文对比度 ≥ 4.5（自写几何合成；同时反证遮罩 0.4 失效侧）', () => {
    const dark = variantBlock('nocturne-dark')
    const bg = tokenHex(dark, '--jy-bg')
    const text = tokenHex(dark, '--jy-text')
    const muted = tokenHex(dark, '--jy-muted')
    for (const [label, v] of [
      ['--jy-bg', bg],
      ['--jy-text', text],
      ['--jy-muted', muted]
    ] as const) {
      expect(v, `nocturne-dark ${label} 应为 6 位 hex`).not.toBeNaN()
    }
    // 遮罩色相须取自本变体 --jy-bg（只做渐隐不做染色）
    const mask = rgbaOf(maskCommon(), MASK_VAR)
    const bgRgb = [(bg >> 16) & 0xff, (bg >> 8) & 0xff, bg & 0xff]
    /** rgba 抠出的是 [r,g,b,a] 通道数组；合成函数吃 0xRRGGBB ⇒ 打包成 [rgb, r, g, a] */
    const layerOf = (rgba: number[], alpha = rgba[3]): [number, number, number, number] => [
      (rgba[0] << 16) | (rgba[1] << 8) | rgba[2],
      rgba[0],
      rgba[1],
      alpha
    ]
    expect([mask[0], mask[1], mask[2]], '遮罩色相须等于 --jy-bg').toEqual(bgRgb)

    // 三层 nebula alpha/色相抠自 #2 落地的变体覆写规则（行首顶条，非窄窗态）。
    // 2026-10-31 星尘夜空允许三层重叠，可达最亮面由 n1 的大雾决定：700 视口内容列左缘 (24,0)
    // 的合成底为 #181730（审计脚本实算）；n1 峰值 (0,0) 为 #181830。
    const nebulaRules = [
      ...code.matchAll(
        /(?:^|\n)\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{[^}]*\}/g
      )
    ].map((m) => m[0])
    const nebulaRule = nebulaRules.find((r) => r.includes('--jy-nebula-1')) ?? ''
    expect(nebulaRule, '须能抠到 #2 的三层 nebula 取值').toBeTruthy()
    const n1 = rgbaOf(nebulaRule, '--jy-nebula-1')
    const n1Layer = layerOf(n1)
    const peak = over(n1Layer, bg)
    const cover = 1 - (24 / (1.45 * 700)) / 0.82
    const contentEdge = over(layerOf([n1[0], n1[1], n1[2], n1[3] * cover]), bg)
    expect(hex(peak), 'n1 峰值合成底 = #181830').toBe('#181830')
    expect(hex(contentEdge), '700 视口内容列左缘合成底 = #181730（审计脚本最坏面）').toBe('#181730')

    // 文本像素处遮罩 alpha = 0（几何闭环见 ③④：遮罩宽度 = 水平内边距）⇒ 正文对比度即下式。
    expect(contrast(text, bg), '裸 --jy-bg 上的正文对比度（未叠雾的基线）').toBeGreaterThan(
      contrast(text, contentEdge)
    )
    expect(contrast(text, contentEdge), '正文 --jy-text 对可达最亮雾面').toBeGreaterThanOrEqual(4.5)
    expect(contrast(text, contentEdge), '正文实测值应显著高于门槛（锁住当前真值）').toBeGreaterThan(9)
    expect(contrast(text, contentEdge), '正文实测值（1e-4 容差，防止注释数值漂移）').toBeCloseTo(
      10.1369,
      3
    )
    expect(
      contrast(muted, contentEdge),
      '栏内 muted 文本（元信息）对同一合成底亦须 ≥ 4.5'
    ).toBeGreaterThanOrEqual(4.5)
    expect(contrast(muted, contentEdge), 'muted 实测值（1e-4 容差）').toBeCloseTo(6.3228, 3)
    // 导语专用记号在同一最亮面上同样达标（n1 峰值 + 导语底 0.08 = 6.4272）
    expect(
      contrast(tokenHex(dark, '--jy-lead-text'), over(layerOf([255, 255, 255, 0.08]), peak)),
      '导语 --jy-lead-text 对 n1 峰值 + 导语底'
    ).toBeGreaterThanOrEqual(4.5)

    // 反证：票面 §5「遮罩越深 → 对比度越低，0.4 逼近 AA 底线、不得采用」的失败侧。
    // 口径：把「文字像素处戴着 alpha 深的遮罩」合成为最终字色，再对最亮合成底计对比度
    // （遮罩色 = --jy-bg，即向底色衰减）。实测 0.3 仍有余量、0.4 跌破 4.5 —— 与票面判定同侧
    //（本票几何使文字像素 alpha 恒为 0，故此式只是失败侧的反证，不代表本实现的实际字色）。
    const fade = (a: number): number => contrast(over(layerOf(bgRgb, a), text), contentEdge)
    expect(fade(0.3), 'alpha 0.3 在最亮合成底上仍须达标').toBeGreaterThanOrEqual(4.5)
    expect(fade(0.4), 'alpha 0.4 必须跌破 4.5（票面「不得采用」的失败侧）').toBeLessThan(4.5)
    expect(fade(0.4), '0.4 必须明显劣于 0.3').toBeLessThan(fade(0.3))
    // muted 文本同口径更早跌破：这正是本票选「遮罩内缘止于文字列缘、文字零衰减」几何的原因
    expect(
      contrast(over(layerOf(bgRgb, 0.3), muted), contentEdge),
      'muted 若同深衰减会跌破 AA'
    ).toBeLessThan(4.5)
  })

  it('⑥ 遮罩不得产生横向滚动条：无 overflow 声明、无越界定位、不脱离 .juya-issue 盒', () => {
    const common = maskCommon()
    expect(common, '两侧遮罩共用规则须可抠取').toBeTruthy()
    expect(decl(common, 'position'), '遮罩须绝对定位（不参与布局计算）').toBe('absolute')
    for (const rule of [common, maskSide('before'), maskSide('after')]) {
      expect(rule, '遮罩不得引入任何 overflow 面（480px 横向滚动条红线）').not.toMatch(
        /(?:^|[;\s])overflow(?:-x|-y)?\s*:/
      )
      expect(rule, '不得用 transform 参与定位（会把遮罩推出 .juya-issue 盒）').not.toMatch(
        /(?:^|[;\s])transform\s*:/
      )
      expect(rule, '遮罩不得用 fixed/sticky 逃出 issue 盒').not.toMatch(
        /(?:^|[;\s])position\s*:\s*(?:fixed|sticky)/
      )
      for (const prop of ['left', 'right', 'margin', 'margin-left', 'margin-right']) {
        expect(decl(rule, prop), `遮罩 ${prop} 不得取负值/越界值`).not.toMatch(/^-/)
      }
    }
    const rule = issueRule()
    // .juya-issue 自身不得设 width/min-width（会与 auto 居中冲突并撑出溢出）
    expect(rule, '收窄规则不得出现 width/min-width').not.toMatch(/(?:^|[;\s])(?:width|min-width)\s*:/)
    // 遮罩的绝对定位包含块 = .juya-issue（position: relative 由共享层提供，本票不得撤）
    expect(
      css,
      '.juya-issue / .juya-feed 的 position: relative 包含块须保留'
    ).toContain('.juya-issue,\n.juya-feed {\n  position: relative;')
  })

  it('⑦ 窄窗（≤520px）退化自成一块：遮罩按该断点内边距收窄，仍不侵入正文；与 #2 窄窗退化不互斥', () => {
    const blocks = extractBlocks(code, /@media \(max-width: 520px\) \{/)
    const scoped = blocks.filter((b) => b.includes(`${ISSUE_SEL}::before`))
    expect(scoped, '≤520px 须有 nocturne-dark 专属遮罩退化块（自成一块）').toHaveLength(1)
    const narrow = extractBlock(
      scoped[0],
      new RegExp(`${esc(ISSUE_SEL)}::before,[\\s\\S]*?\\{`)
    )
    expect(narrow, '退化块体应可提取（须同时覆盖 ::before/::after）').toBeTruthy()
    expect(narrow, '退化须同时覆盖右缘遮罩').toContain(`${ISSUE_SEL}::after`)
    const narrowW = pxOf(narrow, 'width')
    expect(Number.isNaN(narrowW), '退化宽度须写成 px').toBe(false)
    // 该断点共享层把 .juya-issue 内边距收到 20px 14px 48px（既有规则）⇒ 遮罩同步收到 14px
    const narrowIssue = extractBlock(blocks.find((b) => b.includes('padding: 20px 14px 48px')) ?? '', /\.[\w-]*juya-issue \{/)
    expect(narrowIssue, '≤520px 基层 .juya-issue 收紧 padding 须保留').toContain(
      'padding: 20px 14px 48px'
    )
    expect(narrowW, '窄窗遮罩不得超出该断点水平内边距 14px').toBeLessThanOrEqual(14)
    expect(narrowW, '窄窗遮罩仍须可见（非归零）').toBeGreaterThan(0)
    // #2 的 nebula 窄窗退化（收束为顶部单带、左右边缘雾全撤）须保留：两者不在同一像素叠加
    const nebulaNarrow = extractBlock(
      blocks.find((b) => b.includes('.juya-scene-nebula')) ?? '',
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula \{/
    )
    expect(nebulaNarrow, '#2 的 nebula 窄窗退化须保留（本票不退它）').toBeTruthy()
    expect(nebulaNarrow, '窄窗下 nebula 左右边缘雾仍须全撤（遮罩与雾互斥面为零）').not.toMatch(
      /at\s+100%\s/
    )
    // 窄窗下遮罩同样只作用于内边距带 ⇒ 与雾零叠加
    expect(narrowW, '窄窗遮罩内缘仍止于文字列缘').toBeLessThanOrEqual(14)
  })
})

describe('nocturne 收口守卫组（2026-10-12，#9：全段扫描式回归网）', () => {
  // 本组是收口票 #9 的静态回归网：前八票各自锁「自己那几条规则」，本组做**全段扫描**——
  // 断言面覆盖整个 nocturne 段（「暗夜精修式」token 块 → 「杂志编辑式」段头），
  // 目的是让**以后任何人往这个风格里加东西**都必须满足同一套不变量：
  //   ① 变体覆盖只能是复合形态（带空格的后代形态永不匹配）
  //   ② 任何字面构成色都必须带「取色来源 + 对比度」注释（逐条登记、计数）
  //   ③ 字体栈只有三档落点，且不得回退到本机未安装的 Inter / SF Pro
  //   ④ 零 text-shadow（background-clip:text 绘制顺序陷阱）
  //   ⑤ animation 只挂子层，且每个动画承载选择器都必须在 reduced-motion 块内被显式复位
  // 与既有组的分工：①④ 是此前只拦 `.jy*` 形态 / 只查刊头单条规则的**放宽版**；
  // ②③⑤ 是此前没有的**全段面**。

  /** 剥注释但**保持字符位置**（空格替换）⇒ 同一套索引既能扫代码，也能回查原文注释 */
  const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
  /** 就地剥注释（用于「规则体内是否出现某声明」这类判定） */
  const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, ' ')

  /** 紧贴在 pos 之前的注释块（两者之间只允许空白，否则视为无关注释） */
  const leadingCommentAt = (pos: number): string => {
    const before = css.slice(0, pos)
    const open = before.lastIndexOf('/*')
    if (open < 0) return ''
    const close = before.indexOf('*/', open)
    if (close < 0 || before.slice(close + 2).trim() !== '') return ''
    return before.slice(open, close + 2)
  }

  interface CssRule {
    head: string
    /** 分组规则头按 `,` 拆开、各自 trim（空串剔除） */
    selectors: string[]
    /** 规则头首字符在 css 中的位置（用于回查紧邻上文注释） */
    start: number
    /** `{` 的位置 */
    open: number
    /** 剥注释后的规则体（用于「是否含某声明」判定） */
    body: string
    /** 原文规则体（含注释，用于「构成色是否带注释」判定） */
    rawBody: string
    leading: string
  }

  /** 全份规则扫描：对每个 `{` 向前回退到最近的 `{` / `}` / `;`（声明不可能含花括号），
   *  故媒体查询内的嵌套规则与关键帧内的 from/to 都能取到；body 用花括号配平截取。 */
  const allRules: CssRule[] = (() => {
    const out: CssRule[] = []
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== '{') continue
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const raw = masked.slice(j, i)
      const head = raw.trim()
      const start = j + (raw.length - raw.trimStart().length)
      let depth = 0
      let end = i
      for (let k = i; k < masked.length; k++) {
        if (masked[k] === '{') depth++
        else if (masked[k] === '}') {
          depth--
          if (depth === 0) {
            end = k
            break
          }
        }
      }
      out.push({
        head,
        selectors: head
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        start,
        open: i,
        body: masked.slice(i, end + 1),
        rawBody: css.slice(i, end + 1),
        leading: leadingCommentAt(start)
      })
    }
    return out
  })()

  /** nocturne 段边界：亮侧 token 块（段首）→ 杂志编辑式 token 块（段尾，紧邻的下一风格） */
  const SEG_START = css.indexOf("[data-juya-variant='nocturne-light'] {")
  const SEG_END = css.indexOf("[data-juya-variant='editorial-light'] {")
  const NOCT = "data-juya-variant='nocturne-"
  const isKeyframeStep = (r: CssRule): boolean =>
    r.selectors.length > 0 && r.selectors.every((s) => /^(?:from|to|[\d.]+%)$/.test(s))
  /** 只装规则的容器型 @ 规则（@media / @supports / …）；@keyframes 是**叶子单元**，不在此列
   *  （关键帧里的取色同样是构成色，必须一并纳入注释网） */
  const isContainerAtRule = (r: CssRule): boolean =>
    r.selectors.every((s) => /^@(?:media|supports|layer|container)\b/.test(s))
  const segmentRules = (): CssRule[] =>
    allRules.filter((r) => r.start >= SEG_START && r.start < SEG_END)

  it('① 变体专属覆盖形态：段内（全份）所有 nocturne 前缀规则都必须紧跟 .jynoct，不得带空格后代', () => {
    expect(SEG_START, 'nocturne-light token 块应存在').toBeGreaterThan(0)
    expect(SEG_END, '杂志编辑式 token 块应存在').toBeGreaterThan(SEG_START)

    // 从「选择器开头」出现的变体前缀：抠出选择器头里的每一片，逐个检查残余部分
    const prefixed: string[] = []
    for (const r of allRules) {
      for (const sel of r.selectors) if (sel.startsWith(`[${NOCT}`)) prefixed.push(sel)
    }
    expect(
      prefixed.length,
      '扫描面非空：nocturne 段的变体专属规则数量（未来若整体删空会撞红）'
    ).toBeGreaterThanOrEqual(20)
    for (const sel of prefixed) {
      const tail = sel.replace(/^\[data-juya-variant='nocturne-(?:light|dark)'\]/, '')
      expect(
        tail === '' || tail.startsWith('.jynoct'),
        `变体专属覆盖必须写复合形态（.jynoct 紧贴选择器，无空格后代）：${sel}`
      ).toBe(true)
      // 死形态的具体形态：`[data-juya-variant='x'] .jy…`（文档记载的三次静默失效根因）
      expect(sel, `不得写带空格的后代形态：${sel}`).not.toMatch(
        /^\[data-juya-variant='nocturne-(?:light|dark)'\]\s+\.jy/
      )
    }

    // 变体前缀的**非选择器开头**出现处：只允许三种已登记形态——
    //   ① 滚动条 :has() 规则（各自列在滚动条守卫组里）；
    //   ② #12 的配色方案 :has() 规则（列在「暗侧原生件配色守卫」组里）；
    //   ③ #22 的不可见暂停规则（暗侧 8 条 + 2026-10-31 破晓亮侧 2 条：晨雾 ::after / 卡片入场；
    //      `[data-app-hidden] [data-juya-variant='nocturne-*'].jynoct …`，祖先先行是为把状态门挂在
    //      文档根元素上；变体前缀与 .jynoct 仍是紧贴的复合形态，列在「不可见暂停动画守卫」组里）。
    //      该弹坑是既有死形态守卫拦不住的（`[data-juya-variant='x'] .view-scroll` 不以 .jy 开头）
    const occurrences = (masked.match(new RegExp(`\\[${NOCT}`, 'g')) ?? []).length
    expect(
      occurrences - prefixed.length,
      '非选择器开头处只允许 :has() 滚动条规则 / #12 配色规则 / 不可见暂停规则（改这里须同步对应守卫组）'
    ).toBe(13)
  })

  /** 规则体内的字面色值（剔除注释；含自定义属性声明——`--x: rgba()` 同样是构成色） */
  const literalColors = (rule: CssRule): string[] =>
    strip(rule.body).match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []

  it('② 构成色硬编码注释：段内每条含字面色值的规则都必须带「取色来源 + 对比度」，逐条登记计数', () => {
    // 范围口径（两条，均在此明写，避免「漏检」与「越界」两种误读）：
    //  · 亮侧作用域规则（选择器含 nocturne-light）不在本组范围内 —— 需求 §9 明写
    //    「nocturne-light 任何改动」不做，本组不要求（也不允许）为亮侧补注释；
    //  · 关键帧的 from/to 不是规则（其色值归属 @keyframes 块本身，整块一个证据面）。
    const scoped = segmentRules().filter(
      (r) =>
        !isContainerAtRule(r) &&
        !isKeyframeStep(r) &&
        !r.selectors.some((s) => s.includes('nocturne-light')) &&
        literalColors(r).length > 0
    )
    const unannotated = scoped
      .filter((r) => {
        // 证据面 = 紧邻上文注释 + **原文**规则体（规则体内的行内注释同样算数）
        const evidence = r.leading + r.rawBody
        return !evidence.includes('取色来源') || !evidence.includes('对比度')
      })
      .map((r) => r.head.replace(/\s+/g, ' '))

    const registry = scoped.map((r) => r.head.replace(/\s+/g, ' '))
    expect(registry.length, '构成色登记表不得为空（空 = 扫描面失效）').toBeGreaterThanOrEqual(12)
    expect(
      unannotated,
      '以下规则的硬编码构成色缺「取色来源」或「对比度」注释（本守卫即为「以后加色必须带注释」的闸门）'
    ).toEqual([])

    // 逐条登记（改色/加色会让本表变化 ⇒ 必须同步补注释并更新登记，属预期）。
    // 不含字面色值的规则（如 .juya-lead 的 padding/底色规则 —— 全走 var()）不在表内。
    // #9 G-1/G-2 修复新增两条字面色规则，故本表由 13 → 15 条：
    //  · 第二条 .juya-scene-nebula = ≤520px 窄窗退化规则（峰值 alpha 单独收到 0.055 字面值）；
    //  · [data-juya-variant='nocturne-dark'].jynoct .juya-entry:hover = 暗侧撤掉背景微亮、
    //    改走 border-bottom-color rgba(255,255,255,0.22)（发丝线提亮，不参与文字背景合成）。
    // 刊头极光带（2026-10-12 用户指令「头部过于朴素」）再新增两条，故 15 → 17 条：
    //  · ::before（前层幕帘）/ ::after（后层反相幕帘）—— 承载多层 radial/linear 渐变的字面 rgba。
    //    同批新增的另两条**不在表内**，因为确无字面色值（说明见各自注释，避免被误认为登记遗漏）：
    //      – `.jynoct .juya-masthead { position: relative }`：纯定位；
    //      – `::before, ::after` 共用的定位/mask 规则：mask 停靠点用 `black` 关键字而非字面色；
    //      – 两条 @keyframes jy-noct-aurora-*：只动 opacity，无任何色值。
    // #14 阅读页图片发丝描边（2026-10-20，SPEC B2）再新增一条，故 17 → 18 条：
    //  · .juya-issue img = 1px 发丝环（var(--jy-border)）+ 外发光 rgba(110,123,255,0.16)；
    //    同批的 `.jynoct { --jy-media-radius: 8px }` 与改写的 `.jynoct .juya-entry-figure img`
    //    无任何字面色值（纯 token 消费），故不入表。
    // #20 概览焦点整行高亮（2026-10-20，SPEC B5）再新增一条，故 18 → 19 条：
    //  · li:has(a:focus-visible) = 与 hover 同底色 rgba(110,123,255,0.06)；
    //    同批的焦点环规则 `a:focus-visible` 只写 outline 简写（var(--jy-focus)）无字面色值，不入表。
    // #21 图片放大视图（2026-10-20，SPEC B5b）再新增一条，故 19 → 20 条：
    //  · ::backdrop = 暗色半透明遮罩 rgba(10,10,12,0.82)（--jy-bg 的 82% alpha 字面）；
    //    同批的 `.jynoct-lightbox`（面板底 var(--jy-bg)/描边 var(--jy-border)）与
    //    `.jynoct-lightbox img`（filter/object-fit/几何）全走 token 或无字面色值，不入表。
    // #77 头版极光带静帧（2026-10-24）再新增四条，故 20 → 24 条：
    //  · .jynoct .jynoct-feed-masthead = 底边渐变发丝线（青白 .22 → 靛蓝 .40 → transparent）；
    //  · ::before / ::after = 极光带静帧两层（青白亮脊 / 青蓝幕帘 / 靛蓝底纹 / 品红反相幕帘）；
    //  · .jynoct .jynoct-feed-masthead h1 = 双层冷辉光静帧（accent 靛蓝 .28/.12）。
    //    同批新增的共用定位/mask 规则不在表内（mask 停靠点用 black 关键字，无字面色）；
    //    全部为无变体前缀的共享形态（签名件亮暗两变体同值），故亮侧反证清单不变。
    // 概览统一两列（2026-10-25 用户指令）：分隔线选择器 li + li 改行首条目 nth-child(2n+3)，
    // 并新增 ≤640 单列回落 nth-child(n+2)（与宽屏同体），故 24 → 25 条。
    // 2026-10-31 星尘夜空再新增四条，故 25 → 29 条：
    //  · dust 主覆写（--jy-noct-dust-1/2/3 + 十层冷白星尘）；
    //  · stars 主层与 ::after 远层（--jy-noct-star-* 四记号 + 大 tile 亮点）；
    //  · 订阅页卡片毛玻璃（rgba(20,19,28,0.68) + backdrop blur 18px）。
    expect(registry).toEqual([
      "[data-juya-variant='nocturne-dark']",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-nebula",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-dust",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-stars",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-stars::after",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-nebula",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-issue::before, [data-juya-variant='nocturne-dark'].jynoct .juya-issue::after",
      '.jynoct .juya-masthead h1',
      "[data-juya-variant='nocturne-dark'].jynoct .juya-masthead h1",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-masthead::before",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-masthead::after",
      '@keyframes jy-noct-glow',
      "[data-juya-variant='nocturne-dark'].jynoct .juya-entry:hover",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-lead",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-section > h2",
      '.jynoct .juya-feed-item:hover',
      "[data-juya-variant='nocturne-dark'].jynoct .juya-feed-item",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-issue img",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview .juya-index",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:nth-child(2n + 3)::after",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:nth-child(n + 2)::after",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:hover",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:has(a:focus-visible)",
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview .juya-index",
      "[data-juya-variant='nocturne-dark'].jynoct-lightbox::backdrop",
      '.jynoct .jynoct-feed-masthead',
      '.jynoct .jynoct-feed-masthead::before',
      '.jynoct .jynoct-feed-masthead::after',
      '.jynoct .jynoct-feed-masthead h1'
    ])

    // 反证（范围闸门）：段内亮侧作用域的字面色规则恰好是既有两条；新增亮侧规则会撞红本断言
    const lightScoped = segmentRules()
      .filter(
        (r) =>
          !isContainerAtRule(r) &&
          !isKeyframeStep(r) &&
          r.selectors.some((s) => s.includes('nocturne-light')) &&
          literalColors(r).length > 0
      )
      .map((r) => r.head.replace(/\s+/g, ' '))
    expect(
      lightScoped,
      '亮侧字面色规则清单（2026-10-31 破晓：token / H1 细线 / 导语 / 场景 / veil；每色须带取色来源与对比度）'
    ).toEqual([
      "[data-juya-variant='nocturne-light']",
      "[data-juya-variant='nocturne-light'].jynoct .juya-masthead h1",
      "[data-juya-variant='nocturne-light'].jynoct .juya-masthead h1::after",
      "[data-juya-variant='nocturne-light'].jynoct .juya-lead",
      "[data-juya-variant='nocturne-light'].jynoct .juya-scene-nebula",
      "[data-juya-variant='nocturne-light'].jynoct .juya-scene-stars",
      "[data-juya-variant='nocturne-light'].jynoct .juya-scene-dust",
      "[data-juya-variant='nocturne-light'].jynoct .juya-scene-dust::after",
      "[data-juya-variant='nocturne-light'].jynoct .juya-issue::before",
      "[data-juya-variant='nocturne-light'].jynoct .juya-feed-item:hover",
      "[data-juya-variant='nocturne-light'].jynoct .juya-feed-item",
      // @supports 回落块内的同一选择器（半透明白 0.9）
      "[data-juya-variant='nocturne-light'].jynoct .juya-feed-item",
      "[data-juya-variant='nocturne-light'].jynoct .jynoct-feed-masthead",
      "[data-juya-variant='nocturne-light'].jynoct .jynoct-feed-masthead::before",
      "[data-juya-variant='nocturne-light'].jynoct .jynoct-feed-masthead::after"
    ])
  })

  it('③ 字体栈落点：暗侧三档声明齐全、段内 font-family 无 Inter / SF Pro、token 无中段覆写', () => {
    const dark = variantBlock('nocturne-dark')
    // 2026-10-20（#17 / SPEC B3）追加「拉丁在前、CJK 在后」：拉丁族 'Segoe UI' 排到最前，
    // CJK 面别不变（标题仍 DengXian、正文仍 Noto Sans SC）。断言同样严格，只是把顺序写死。
    expect(decl(dark, '--jy-font-heading'), '标题档：拉丁族在前、等线为 CJK 首选').toMatch(
      /^'Segoe UI', 'DengXian'/
    )
    expect(decl(dark, '--jy-font-body'), '正文档：拉丁族在前、Noto Sans SC 为 CJK 首选').toMatch(
      /^'Segoe UI', 'Noto Sans SC'/
    )

    // 段内能命中暗侧的每个 font-family 声明：只允许三档（heading token / body token / 等宽元信息档）
    const families = segmentRules()
      .filter(
        (r) =>
          !isContainerAtRule(r) &&
          !isKeyframeStep(r) &&
          !r.selectors.some((s) => s.includes('nocturne-light'))
      )
      .map((r) => ({ head: r.head.trim(), value: decl(strip(r.body), 'font-family') }))
      .filter((x) => x.value !== '')
    expect(families.length, '段内等宽档落点数量（元信息 / 题注 / 序号）').toBeGreaterThanOrEqual(3)
    for (const { head, value } of families) {
      expect(value, `${head} 不得回退到本机未安装的 Inter / SF Pro`).not.toMatch(/Inter|SF Pro/)
      expect(
        /^'JetBrains Mono'/.test(value) ||
          /^var\(--jy-font-(?:heading|body)\)/.test(value),
        `${head} 的字体必须是三档之一（等宽元信息档或两条 token），实得：${value}`
      ).toBe(true)
    }

    // 两条 token 在段内的**声明点**只能各有一处（暗侧不得被中段覆写；亮侧那两处是既有形态）
    for (const name of ['--jy-font-heading', '--jy-font-body']) {
      const owners = segmentRules()
        .filter((r) => new RegExp(`${name}:`).test(strip(r.body)))
        .map((r) => r.selectors.join(', '))
      expect(owners, `${name} 的声明点应恰好是亮/暗两个 token 块`).toEqual([
        "[data-juya-variant='nocturne-light']",
        "[data-juya-variant='nocturne-dark']"
      ])
    }
    // 亮侧栈保持原样（本轮仅暗侧；需求 §9）
    expect(variantBlock('nocturne-light'), '亮侧字体栈不得改动').toContain(
      "--jy-font-heading: Inter, 'SF Pro Display'"
    )
  })

  it('④ 辉光禁用 text-shadow：段内零 text-shadow 声明，也不与 background-clip: text 同规则共现', () => {
    const seg = segmentRules().filter((r) => !isContainerAtRule(r))
    const shadows = seg
      .filter((r) => /(?:^|[;{\s])text-shadow\s*:/.test(strip(r.body)))
      .map((r) => r.head.replace(/\s+/g, ' '))
    expect(
      shadows,
      'text-shadow 在 background-clip:text 的渐变字上会盖住填充（Chromium 绘制顺序，y2k 已踩坑）'
    ).toEqual([])

    // 反证（非空断言）：段内确实有渐变字规则，否则「没有 text-shadow」毫无意义。
    // 暗侧刊头**不重复**声明 clip（继承共享 `.jynoct .juya-masthead h1`），故段内是 2 条（共享 + 亮侧）。
    const clipped = seg.filter((r) => /background-clip:\s*text/.test(strip(r.body)))
    expect(clipped.length, '段内渐变字规则数（共享刊头 + 亮侧覆盖）').toBeGreaterThanOrEqual(2)
    for (const r of clipped) {
      expect(strip(r.body), `${r.head} 渐变字不得叠 text-shadow`).not.toMatch(/text-shadow\s*:/)
    }
    // 辉光的唯一合法写法：filter: drop-shadow（暗侧刊头现为双层）
    const glow = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-masthead h1 \{/
    )
    expect(glow, '暗侧刊头辉光规则应存在').toBeTruthy()
    expect(glow, '辉光只能写成 filter: drop-shadow').toMatch(/filter:\s*drop-shadow\(/)
  })

  it('⑤ 动画只挂子层，且每个动画承载选择器都在 reduced-motion 块内被显式复位（不靠 duration 兜底）', () => {
    // 段内动画：必须是子元素/子层（含后代组合符），不得是 .juya-root / .jynoct 自身
    const segAnim = segmentRules()
      .filter((r) => /(?:^|[;{\s])animation\s*:/.test(strip(r.body)))
      .flatMap((r) => r.selectors)
    expect(segAnim.length, '段内应有动画承载选择器（刊头呼吸）').toBeGreaterThanOrEqual(1)
    for (const sel of segAnim) {
      expect(sel, '动画不得挂根元素').not.toMatch(/^\.juya-root$|^\.jynoct$/)
      expect(sel, '动画必须挂子层/子元素（后代组合）').toMatch(/\s/)
    }

    // 全份结构保证：任何以 .juya-root 自身结尾的选择器都不得带 animation 声明
    const rootAnim = allRules
      .filter((r) => r.selectors.some((s) => /^\.juya-root$/.test(s)))
      .filter((r) => /(?:^|[;{\s])animation\s*:/.test(strip(r.body)))
    expect(rootAnim.map((r) => r.head), '.juya-root 永无 animation（RM 断言的结构保证）').toEqual([])

    // RM 覆盖：全份每个动画承载选择器都必须在某个 reduce 块里被 animation: none 显式关掉。
    // 注意基层 `.juya-root *` 只压 duration / iteration-count（!important），**不重置 animation-name**，
    // 故它不能替代复位 —— 本断言要求选择器自己的名字出现在 RM 块里。
    const rmBlocks = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/)
    expect(rmBlocks.length, 'RM 块（基层 / 场景层 / 刊头）应齐备').toBeGreaterThanOrEqual(2)
    const rmText = rmBlocks.map(strip).join('\n')
    const baseBlk = rmBlocks.find((b) => b.includes('.juya-root *')) ?? ''
    expect(baseBlk, '基层 RM 块仍须有 .juya-root * 的全量兜底').toContain('.juya-root *')
    // 兜底规则只压 duration / iteration-count（!important），**不重置 animation-name** ⇒
    // 它不能替代「选择器级 animation: none」；把兜底规则单独抠出来验这一点。
    const fallback = extractBlock(
      strip(baseBlk),
      /\.juya-root \* \{/
    )
    expect(fallback, '.juya-root * 兜底规则应可抠取').toBeTruthy()
    expect(fallback, '兜底只压 duration').toContain('animation-duration')
    expect(fallback, '兜底不得重置 animation-name').not.toMatch(/animation-name/)
    expect(fallback, '兜底不得写成 animation 简写（那才会重置 name）').not.toMatch(
      /(?:^|[;{\s])animation\s*:/
    )

    // `animation: none` 是「显式撤掉动画」而非载体（亮侧用 0,3,0 覆写关掉共享 preset），
    // 它不产生 Animation 对象，故不要求 RM 复位。
    const carriers = allRules
      .filter((r) => /(?:^|[;{\s])animation\s*:\s*(?!\s*none\b)/.test(strip(r.body)))
      // 票 07：视差覆盖层（`.issue-widget-parallax`）没有动画声明，不参与复位清单
      .filter((r) => !r.selectors.some((sel) => sel.includes('.issue-widget-parallax')))
      .filter((r) => !isKeyframeStep(r) && !isContainerAtRule(r))
      .flatMap((r) => r.selectors.filter((s) => !s.includes('*')))
    expect(carriers.length, '全份动画承载选择器数量').toBeGreaterThanOrEqual(6)
    for (const sel of carriers) {
      // 票 07：天空动画的复位点写在 `not(.issue-widget-nocturne-light)` / `.issue-widget-nocturne-light` 两条上
      if (sel === '.issue-widget-nocturne .issue-widget-sky::before') {
        expect(rmText, '天空动画须在 RM 块内显式复位').toContain('.issue-widget-nocturne .issue-widget-sky::before')
        expect(rmText, '天空动画须在 RM 块内显式复位').toContain('.issue-widget-nocturne .issue-widget-capsule-sky')
        continue
      }
      const esc2 = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // 分组选择器头（`.juya-scene-sun,\n.juya-scene-grid-persp, … {`）也要认：允许逗号后再跟选择器
      const reset = extractBlocks(rmText, new RegExp(`${esc2}\\s*(?:,[^{}]*)?\\{`))
      expect(
        reset.some((b) => /animation:\s*none/.test(b)),
        `RM 下必须显式复位：${sel}（只靠 duration 兜底不算）`
      ).toBe(true)
    }
  })

  // ---- G-1 / G-2 回归锁（2026-10-12 收口审计量出的两个可达 AA 缺口，已修）----
  it('⑥ G-1 防耦合回归：暗侧条目 hover 不得再叠背景微亮（与导语底共用 --jy-lead-bg 会叠两层）', () => {
    // 病根：`.juya-entry:hover` 与 `.juya-lead` 同用 --jy-lead-bg ⇒ 悬停时导语像素叠两层 0.08 白，
    // --jy-muted 掉到 3.53–3.82（8/8 视口档 < AA 4.5）。实测**任何正 alpha 都不可行**（底色近黑时
    // 微亮成比例放大对比度分母，连 0.005 都把 vw=480 压到 4.4967），故暗侧撤掉背景、改走发丝线提亮。
    const darkHover = css.match(
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-entry:hover\s*\{[^}]*\}/
    )?.[0] ?? ''
    expect(darkHover, '暗侧条目 hover 覆盖规则应存在（G-1 修复的落点）').toBeTruthy()
    expect(decl(strip(darkHover), 'background'), '暗侧 hover 背景必须为 none').toMatch(/^none$/)
    expect(darkHover, '不得引用 --jy-lead-bg（耦合回归即撞红）').not.toContain('var(--jy-lead-bg)')
    // 替代线索：边框提亮（不参与文字的背景合成，故与文字对比度无关）
    expect(decl(strip(darkHover), 'border-bottom-color'), '改用边框提亮作为 hover 线索').toBeTruthy()
    // 亮侧不受影响（§9：nocturne-light 本轮不动）——共享规则仍保留原背景
    const shared = css.match(/(?:^|\n)\.jynoct \.juya-entry:hover\s*\{[^}]*\}/)?.[0] ?? ''
    expect(shared, '共享规则（亮侧路径）仍走 --jy-lead-bg').toContain('background: var(--jy-lead-bg)')
  })

  it('⑦ G-2 回归锁：≤520px 窄窗雾峰值 alpha 单独收紧（视口锚定 ⇒ 导语滚顶会落进峰值）', () => {
    // 窄窗退化带同样 sticky 视口锚定；原 0.07 时 vw=480 导语 --jy-muted 只有 4.4915 < 4.5。
    const narrowNeb = (() => {
      let rest = css
      for (;;) {
        const b = extractBlock(rest, /@media \(max-width: 520px\) \{/)
        if (!b) return ''
        if (b.includes('.juya-scene-nebula')) {
          return b.match(/\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula\s*\{[^}]*\}/)?.[0] ?? ''
        }
        rest = rest.replace(b, '')
      }
    })()
    expect(narrowNeb, '窄窗 nebula 退化规则应存在').toBeTruthy()
    /** 就地抠 rgba（本组无 tokenRgba，自备） */
    const rgbaAt = (src: string, name: string): { rgb: number; alpha: number } => {
      const m = decl(strip(src), name).match(
        /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/
      )
      return m
        ? { rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]), alpha: Number(m[4]) }
        : { rgb: NaN, alpha: NaN }
    }
    const narrowN1 = rgbaAt(narrowNeb, '--jy-nebula-1')
    // 主规则（>520px 的三层雾覆写）里才有 --jy-nebula-1 的峰值，**不在 token 块**里
    const mainNeb = css.match(
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula\s*\{[^}]*\}/
    )?.[0] ?? ''
    expect(mainNeb, '主规则 .juya-scene-nebula 覆写应存在').toBeTruthy()
    const mainN1 = rgbaAt(mainNeb, '--jy-nebula-1')
    expect(narrowN1.alpha, '窄窗须单独覆写 --jy-nebula-1 峰值').not.toBeNaN()
    expect(mainN1.alpha, '主规则 --jy-nebula-1 应为 rgba').not.toBeNaN()
    expect(narrowN1.alpha, '窄窗峰值必须低于主规则峰值（收一档）').toBeLessThan(mainN1.alpha)
    // 实算：窄窗峰值叠 --jy-bg 后，导语 muted 须 ≥4.5 且留 ≥0.05 余量（与审计脚本同口径）
    const bg = tokenHex(variantBlock('nocturne-dark'), '--jy-bg')
    const mix = (fg: number, alpha: number, base: number): number =>
      [16, 8, 0].reduce(
        (acc, s) =>
          acc |
          (Math.round(((fg >> s) & 0xff) * alpha + ((base >> s) & 0xff) * (1 - alpha)) << s),
        0
      )
    const fog = mix(narrowN1.rgb, narrowN1.alpha, bg)
    const leadA = rgbaAt(variantBlock('nocturne-dark'), '--jy-lead-bg').alpha
    const leadOver = mix(0xffffff, leadA, fog)
    const muted = tokenHex(variantBlock('nocturne-dark'), '--jy-muted')
    expect(
      contrast(muted, leadOver),
      '窄窗峰值下导语 muted 对合成底须 ≥4.5 且留 ≥0.05 余量'
    ).toBeGreaterThanOrEqual(4.55)
  })
})

describe('nocturne 窄窗单列回落图宽守卫（2026-10-20，#15 / SPEC 批次 B2 附）', () => {
  // 病根（票面已 git blame 查证）：`.jynoct .juya-entry-row .juya-entry-figure { width: 200px }`
  // 来自 `3e8b9e9`，提交信息只写「图文并排」、从未涉及窄窗；基层在 ≤640px 把 `.juya-entry-row`
  // 改纵排时写的是 `.juya-entry-row .juya-entry-figure { width: 100% }`（特异性 0,2,0），
  // 输给 200px 那条（0,3,0）⇒ 断点处只换了排布方向、没重置宽度，单列里图仍占 200px，
  // 同屏与满宽回流带并置出两种图宽。判定为布局模式切换后的残留，无设计意图。
  // 本组锁三件事：宽屏 200px 一字节不动、断点内确有暗侧复合形态的复位、复位值严格等于 100%
  // （不放宽成「任意非 auto 值」——那会放过 width: 320px 这类新的错误取值）。
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const FIG = 'juya-entry-row .juya-entry-figure'
  /** 暗侧窄窗复位选择器的字面量（复合形式：AGENTS「变体覆盖选择器约定」硬形态） */
  const DARK_RESET = `[data-juya-variant='nocturne-dark'].jynoct .${FIG}`
  /** 全部 ≤640px 媒体块（按花括号配平提取，剥注释；同名媒体查询可能分散多处） */
  const narrowBlocks = (): string[] =>
    extractBlocks(css, /@media \(max-width: 640px\) \{/).map(stripComments)
  /** 含 nocturne 图宽复位的那个窄窗媒体块 */
  const resetBlock = (): string =>
    narrowBlocks().find((b) => b.includes('.jynoct') && b.includes(FIG)) ?? ''
  /** 从块内抠出指定选择器的完整规则块 */
  const ruleOf = (block: string, selector: string): string =>
    block.match(new RegExp(`${esc(selector)}\\s*\\{[^}]*\\}`))?.[0] ?? ''

  it('① 宽屏并排宽度不变：`.jynoct` 图列仍是 200px，且只有这一条声明（无旁路覆写）', () => {
    const wide = css.match(/(?:^|\n)\.jynoct \.juya-entry-row \.juya-entry-figure \{([^}]*)\}/) ?? []
    expect(wide[1], '宽屏（>640px）图恒在右的 200px 列宽应原样保留').toBeTruthy()
    expect(decl(wide[1], 'width'), '宽屏图列必须是 200px（本票不得改宽屏行为）').toBe('200px')
    // 复位只允许出现在媒体块内：媒体块之外不得再出现 figure 宽度的变体覆写
    let outside = css
    for (const b of extractBlocks(css, /@media \(max-width: 640px\) \{/)) outside = outside.split(b).join('\n')
    outside = stripComments(outside)
    outside = outside.replace(/(?:^|\n)\.jynoct \.juya-entry-row \.juya-entry-figure \{[^}]*\}/, '\n')
    expect(
      outside,
      '媒体块之外不得有 [data-juya-variant=…].jynoct 的 figure 宽度覆写（宽屏几何零变化）'
    ).not.toMatch(/\[data-juya-variant='[^']+'\]\.jynoct \.juya-entry-row \.juya-entry-figure\s*\{/)
  })

  it('② 断点内存在暗侧复合形态的复位规则（不是空格后代死形态）', () => {
    const block = resetBlock()
    expect(block, '≤640px 媒体块内应有 nocturne 图宽复位').toBeTruthy()
    expect(ruleOf(block, DARK_RESET), `断点内应有规则：${DARK_RESET}`).toBeTruthy()
    // 复位必须只挂暗侧：块内不得出现共享 `.jynoct` 形态（那会把 nocturne-light 一并改掉，§9 不做）
    expect(block, '块内不得出现共享 `.jynoct` 图宽复位（亮侧不在本票范围）').not.toMatch(
      /(?:^|[;{}\s])\.jynoct \.juya-entry-row \.juya-entry-figure\s*\{/
    )
    // 非死形态：变体前缀与风格类必须复合（空格后代形式永不匹配，见 AGENTS 约定）
    expect(css, '不得写 [data-juya-variant=…] 后带空格再接 .jynoct 的死形态').not.toMatch(
      /\[data-juya-variant='nocturne-dark'\]\s+\.jynoct \.juya-entry-row/
    )
  })

  it('③ 复位值严格等于 100%（不放宽成任意值），特异性高于宽屏 200px 那条', () => {
    const block = resetBlock()
    const reset = ruleOf(block, DARK_RESET)
    expect(reset, '复位规则应存在').toBeTruthy()
    const body = reset.slice(reset.indexOf('{') + 1)
    // 严格相等：既拦「没写 / auto」，也拦 width: 320px 这类新的错误取值
    expect(decl(body, 'width'), '单列回落的图宽必须严格是 100%').toBe('100%')
    expect(body, '复位不得夹带 px 定宽（那等于把残留换成另一个定宽）').not.toMatch(/\d+px/)
    // 特异性对照：复位选择器含 4 个类/属性记号（0,4,0），宽屏那条是 3 个（0,3,0）
    const weight = (sel: string): number => (sel.match(/\[[^\]]+\]|\.[\w-]+/g) ?? []).length
    expect(weight(DARK_RESET), '复位特异性（类/属性记号数）须高于宽屏规则').toBeGreaterThan(
      weight(`.jynoct .${FIG}`)
    )
    expect(ruleOf(block, DARK_RESET)).toMatch(/width:\s*100%/m)
  })

  it('④ 图本体也铺满：暗侧窄窗内图列 img 宽度严格 100%（只命中图列，不波及回流带）', () => {
    // 为什么图也要管：固有宽（480px）在 560 视口下**小于**内容列（实测 508px），而基层只给
    // `.juya-root img { max-width: 100% }`（上限而非填充）⇒ 仅复位 figure 仍会在右侧留 26px 空白。
    const block = resetBlock()
    const DARK_IMG = `[data-juya-variant='nocturne-dark'].jynoct .juya-entry-figure img`
    const rule = ruleOf(block, DARK_IMG)
    expect(rule, `断点内应有规则：${DARK_IMG}`).toBeTruthy()
    expect(decl(rule.slice(rule.indexOf('{') + 1), 'width'), '图宽必须严格是 100%').toBe('100%')
    // 回流带 / 通用图（.juya-media img / .jynoct .juya-entry-figure img）不得被这条窄窗规则连带改掉
    expect(rule, '选择器只允许锚在图列上（不得写到 .juya-media 或裸 img）').not.toMatch(
      /\.juya-media\s+img|(?:^|[^.\w-])img\s*\{$/
    )
  })

  it('⑤ 复位块只锁暗侧窄窗：媒体查询必须是 max-width: 640px，与基层断点同档', () => {
    const narrow = narrowBlocks()
    expect(narrow.length, '既有基层 ≤640px 块应仍在（断点不得被本票挪动）').toBeGreaterThan(0)
    expect(css, '基层断点保持 640px 未改').toMatch(/@media \(max-width: 640px\) \{/)
    const block = resetBlock()
    // 复位块本身是 ≤640px 块（由 narrowBlocks 提取，天然满足）；此处锁「块内不再夹带第二个
    // 媒体/支持查询条件」——把复位藏进嵌套条件会让上面三条静态断言脱离真实生效语境
    const inner = block.replace(/^@media \(max-width: 640px\) \{/, '')
    expect(inner, '复位块不得夹带 prefers-reduced-motion 等额外条件').not.toMatch(/@media|@supports/)
  })
})


describe('nocturne 右边缘对齐记号守卫（2026-10-20，#16 / SPEC 批次 B2b）', () => {
  // 票面要求：概览的「负外边距 / 内衬 / 分隔线左右内缩」由**同一个自定义记号**驱动，
  // 改一处不会漂移；基准是栏目 h2 横线右缘（= 正文文字右缘），不是 issue 外缘。
  // 条目容器的水平内衬（`4px 2px 18px` 的 2px，来自 `3e8b9e9`）在暗侧置 0 —— 已查证不承载
  // 任何 hover 效果（暗侧 hover 走 border-bottom-color 提亮、border-radius 已置 0）。
  // 本组只锁暗侧复合形态（AGENTS「变体覆盖选择器约定」），亮侧取值一字不动。
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const ruleOf = (selector: string): string => extractBlock(css, new RegExp(esc(selector)))
  const DARK = "[data-juya-variant='nocturne-dark'].jynoct"
  const TOKEN_RULE = `${DARK} .juya-overview {`
  const ROW_RULE = `${DARK} .juya-overview li {`
  // 2026-10-25 概览统一两列适配：分隔线选择器改行首条目（宽屏两列）；单列回落见 ③'
  const SEP_RULE = `${DARK} .juya-overview li:nth-child(2n + 3)::after {`
  const ENTRY_RULE = `${DARK} .juya-entry {`
  const body = (rule: string): string => rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}'))

  it('① 概览三处由同一记号 --jy-ov-bleed 驱动，且三处都不再写字面 8px', () => {
    const token = body(ruleOf(TOKEN_RULE))
    expect(token, '概览记号的声明规则应存在').toBeTruthy()
    expect(decl(token, '--jy-ov-bleed'), '记号取值应为 8px（SPEC B2b）').toBe('8px')

    const row = body(ruleOf(ROW_RULE))
    expect(row, '概览条目行规则应存在').toBeTruthy()
    // li 内衬与负外边距必须吃同一个记号：内衬 = +bleed，margin = -bleed（两者等量 ⇒ 行宽不变）
    expect(decl(row, 'padding'), 'li 内衬须由记号驱动').toContain('var(--jy-ov-bleed)')
    expect(decl(row, 'margin'), 'li 负外边距须由同一记号驱动（等量负值）').toContain(
      'calc(-1 * var(--jy-ov-bleed))'
    )

    const sep = body(ruleOf(SEP_RULE))
    expect(sep, '概览分隔线规则应存在').toBeTruthy()
    expect(decl(sep, 'left'), '分隔线左内缩须由同一记号驱动').toBe('var(--jy-ov-bleed)')
    expect(decl(sep, 'right'), '分隔线右内缩须由同一记号驱动').toBe('var(--jy-ov-bleed)')

    // 漂移防线：三处的**横向**数值不得再写字面量（否则改记号时这些数值会被落下）。
    // 纵向 2px 内衬是既有形态、与本记号无关，不在漂移面内。
    for (const [name, value] of [
      ['margin', decl(row, 'margin')],
      ['left', decl(sep, 'left')],
      ['right', decl(sep, 'right')]
    ] as const) {
      expect(value, `${name} 不得写字面 px（须全部走 --jy-ov-bleed）`).not.toMatch(/\d+px/)
    }
    expect(decl(row, 'padding'), 'padding 的横向分量不得写字面 8px').not.toMatch(/-?8px/)
  })

  it('② 条目容器水平内衬在暗侧置 0，亮侧与基层一字不改', () => {
    const entry = body(ruleOf(ENTRY_RULE))
    expect(entry, "[data-juya-variant='nocturne-dark'].jynoct .juya-entry 覆写应存在").toBeTruthy()
    expect(decl(entry, 'padding'), '暗侧条目内衬应为 4px 0 18px（水平 0）').toBe('4px 0 18px')

    // 基层（共享）那条仍是 2px：它是亮侧 / 其他分支的取值，本票不碰
    const base = extractBlock(css, /(?:^|\n)\.jynoct \.juya-entry \{/).replace(/^\n/, '')
    expect(decl(body(base), 'padding'), '既有共享 .jynoct .juya-entry 内衬应保持 4px 2px 18px').toBe(
      '4px 2px 18px'
    )
    // 亮侧不得出现条目内衬覆写（§9：nocturne-light 任何改动都不做）
    expect(css, '不得出现 nocturne-light 的 .juya-entry 内衬覆写').not.toMatch(
      /\[data-juya-variant='nocturne-light'\]\.jynoct \.juya-entry\s*\{/
    )
    // 也不得新增共享形态的条目内衬覆写（那会连带改亮侧）
    expect(css, '不得新增共享 .jynoct .juya-entry 的第二条覆写').not.toMatch(
      /(?:^|\n)\.jynoct \.juya-entry \{[^}]*padding:[^;}]*\b0\b/
    )
  })

  it('③ 窄窗退化保留：同一记号收到 0，既有 li 退化为零外扩', () => {
    const narrow = extractBlocks(css, /@media \(max-width: 520px\) \{/)
      .map(stripComments)
      .find((b) => b.includes('nocturne-dark') && b.includes('.juya-overview'))
    expect(narrow, '应存在含概览目录的 nocturne ≤520px 退化媒体块').toBeTruthy()
    // 退化 = 把记号本身收到 0 ⇒ 三处（内衬 / 负外边距 / 分隔线内缩）同时归零，仍「改一处不漂移」
    expect(decl(narrow!, '--jy-ov-bleed'), '窄窗须把同一记号收到 0').toBe('0px')
    // 既有退化规则（li padding 2px 0 / margin 0）保留，避免窄窗出现横向外扩贴屏边
    expect(narrow, '既有窄窗 li 退化规则应保留').toMatch(/\.juya-overview li \{[^}]*margin: 0/)
    expect(narrow, '既有窄窗 li 退化规则应保留（padding 2px 0）').toMatch(
      /\.juya-overview li \{[^}]*padding: 2px 0/
    )
  })

  it('④ 分隔线内缩方向为正、hover 底色仍由 li 盒外溢（「底色比线宽」形态）', () => {
    const token = body(ruleOf(TOKEN_RULE))
    expect(Number.parseFloat(decl(token, '--jy-ov-bleed')), '记号必须是正值（负值会反向溢出）').toBeGreaterThan(0)
    const sep = body(ruleOf(SEP_RULE))
    // 分隔线内缩不可能是负值：必须使用记号本身，而不是 calc(-1 * …)
    expect(decl(sep, 'left'), '分隔线左缘朝内').not.toContain('-1 *')
    expect(decl(sep, 'right'), '分隔线右缘朝内').not.toContain('-1 *')
    // li 仍是 hover 底色承载者（底色外溢 8px 的交互反馈保留）
    const hover = ruleOf(`${DARK} .juya-overview li:hover {`)
    expect(hover, 'hover 整行底色规则应保留').toBeTruthy()
    expect(decl(body(hover), 'background'), 'hover 底色应存在').toBeTruthy()
  })
})

describe('nocturne 排印补齐守卫（2026-10-20，#17 / SPEC 批次 B3：避孤字 / 中西文间距 / 等宽数字）', () => {
  // 需求（issue #17 / SPEC B3）：
  //   ① 导语试 `text-wrap: pretty`（可与 `balance` 对比后择一）；正文暂不启用。
  //   ② `line-break: strict` 以实测决定 —— 本票实测 156 组断行样本 + 5 视口 × 3 段落零差异，故**不启用**。
  //   ③ `text-autospace` 作用于条目标题 / 概览项 / 正文段落；**h1 不单独排除**，但须实测不变。
  //   ④ 字体栈拉丁在前、CJK 在后；日期与序号 `tabular-nums`。
  // 全部只动暗侧，选择器一律复合形态（AGENTS「变体覆盖选择器约定」：变体属性与风格类恒挂同一根元素）。
  const DARK = "[data-juya-variant='nocturne-dark'].jynoct"
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  /** 取全部形如 `<selector> { … }` 的规则块（同一选择器可能被拆成多条，例如导语区两条） */
  const blocksOf = (selector: string): string[] =>
    extractBlocks(css, new RegExp(`(?:^|\\n)${escape(selector)} \\{`)).map(stripComments)
  /** 是否存在「该选择器的某条规则里 decl(prop) === value」 */
  const hasDecl = (selector: string, prop: string, value: string): boolean =>
    blocksOf(selector).some((b) => decl(b, prop) === value)

  it('① 导语 text-wrap: pretty（暗侧专属）；正文段落不启用；全仓不得出现 balance', () => {
    expect(hasDecl(`${DARK} .juya-lead`, 'text-wrap', 'pretty'), '暗侧导语应 text-wrap: pretty').toBe(true)
    // 实测对比（脚本 scripts/nocturne-typography-probe.mjs）：pretty 把末行只有 1 字的样本全部消除（三档各 2 组 → 0），
    // 总行数不变、改动只落在末尾 4 行窗口内；balance 会重排近乎全部的段落（60 组样本里 54~57 组断行变化），
    // 是标题级短块的算法，正文导语不取。
    expect(stripComments(css), '全仓不得落 text-wrap: balance（本票实测后弃用的候选）').not.toMatch(
      /text-wrap:\s*balance/
    )
    // 正文暂不启用（票面明写）：段落选择器上不得出现 text-wrap 声明
    expect(stripComments(css), '正文段落不得启用 text-wrap（票面：正文暂不启用）').not.toMatch(
      /\.juya-entry p[^{]*\{[^}]*text-wrap/
    )
  })

  it('② text-autospace 落在阅读页文本根 .juya-issue：一处作用域覆盖三类目标，且不单独排除 h1', () => {
    expect(hasDecl(`${DARK} .juya-issue`, 'text-autospace', 'normal'), '暗侧阅读页文本根应启用自动中西文间距').toBe(true)
    const rule = blocksOf(`${DARK} .juya-issue`).find((b) => b.includes('text-autospace'))
    expect(rule, 'text-autospace 规则块应存在').toBeTruthy()
    // 「h1 不得单独排除」：作用域内不得出现任何 :not(…) 排除形态
    expect(rule!, '不得用 :not(…) 把刊头/h1 排除在自动间距之外').not.toContain(':not(')
    // 也不得反向把 h1 的自动间距关掉
    expect(stripComments(css), '不得出现把 text-autospace 关掉的声明').not.toMatch(
      /text-autospace:\s*no-autospace/
    )
    // 三类目标都在 .juya-issue 子树内（结构断言，防模板改名后静默失效）：
    // 刊头与条目标题由 nocturne.tsx 直接渲染，概览项走共享原子层 OverviewItems（.juya-overview 在 shared.tsx）
    const nocturneTsx = readFileSync(join(process.cwd(), 'src/renderer/juya/templates/nocturne.tsx'), 'utf-8')
    const sharedTsx = readFileSync(join(process.cwd(), 'src/renderer/juya/templates/shared.tsx'), 'utf-8')
    for (const anchor of ['juya-masthead', 'juya-issue', 'OverviewItems', 'NocturneEntrySplit']) {
      expect(nocturneTsx, `模板应仍在阅读页内渲染 ${anchor}`).toContain(anchor)
    }
    expect(sharedTsx, '概览项类名应仍由共享原子层渲染').toContain('juya-overview')
  })

  it('③ 字体栈拉丁在前、CJK 在后（避免拉丁字符回退到 CJK 字体）', () => {
    const block = stripComments(variantBlock('nocturne-dark'))
    const heading = decl(block, '--jy-font-heading')
    const body = decl(block, '--jy-font-body')
    // 精确形态：拉丁族（Segoe UI）必须排在两个 CJK 族之前；DengXian 仍是标题的 CJK 首选（#3 的风格身份）
    expect(heading, '--jy-font-heading 应为「拉丁在前 + 等线 CJK」').toBe(
      "'Segoe UI', 'DengXian', 'Noto Sans SC', sans-serif"
    )
    expect(body, '--jy-font-body 应为「拉丁在前 + Noto Sans SC」').toBe(
      "'Segoe UI', 'Noto Sans SC', sans-serif"
    )
    for (const [name, stack] of [
      ['--jy-font-heading', heading],
      ['--jy-font-body', body]
    ] as const) {
      expect(stack.indexOf('Segoe UI'), `${name} 的拉丁族应排在 CJK 族之前`).toBeLessThan(
        stack.indexOf("'Noto Sans SC'")
      )
      expect(stack, `${name} 仍须以通用族 sans-serif 收尾（零衬线）`).toMatch(/sans-serif$/)
    }
    expect(heading.indexOf('Segoe UI'), '标题栈拉丁族应排在 DengXian 之前').toBeLessThan(
      heading.indexOf('DengXian')
    )
    // 等宽三档（元信息 / 序号 / 题注）本来就是拉丁在前：JetBrains Mono > … > Noto Sans SC
    for (const sel of ['\\.juya-feed-meta', '\\.juya-index', '\\.juya-plate figcaption']) {
      const mono = decl(noctRule(sel), 'font-family')
      expect(mono, `${sel} 等宽栈应保持 JetBrains Mono 首选`).toContain("'JetBrains Mono'")
      expect(mono.indexOf('JetBrains Mono'), `${sel} 拉丁等宽族应排在 Noto Sans SC 之前`).toBeLessThan(
        mono.indexOf('Noto Sans SC')
      )
    }
  })

  it('④ 日期与序号等宽数字：订阅页日期 / 序号徽章 / 刊头日期行均声明 tabular-nums', () => {
    // 订阅页日期（.juya-feed-meta）与序号（.juya-index，概览序号与条目 #N 徽章共用同一个类）
    expect(decl(noctRule('\\.juya-feed-meta'), 'font-variant-numeric'), '订阅页日期应等宽数字').toBe(
      'tabular-nums'
    )
    expect(decl(noctRule('\\.juya-index'), 'font-variant-numeric'), '序号应等宽数字').toBe('tabular-nums')
    // 阅读页日期承载在刊头 h1（形如「AI 早报 2026-10-12」），暗侧补声明；
    // 实测三档字体（DengXian / Segoe UI / Noto Sans SC）默认数字即等宽 ⇒ 该声明是**零像素变化**的意图锁死
    expect(
      hasDecl(`${DARK} .juya-masthead h1`, 'font-variant-numeric', 'tabular-nums'),
      '暗侧刊头日期应声明 tabular-nums'
    ).toBe(true)
  })

  it('⑤ line-break: strict 不启用（实测决定，2026-10-20）', () => {
    // 实测口径：Chromium 150 目标内核支持该值（探针 CSS.supports = true），但
    // 5 档视口（560/700/900/1280/1920）× 3 段含「」（）【】；：、——% 的简体中文，
    // 加不加 strict 的**每行字数与断点完全相同**；再把样本按长度切片扫 156 组，差异仍为 0 组。
    // 结论：默认标点禁则已覆盖简体中文，加规则只增加内核分支与误伤风险 ⇒ 不落声明。
    expect(stripComments(noctSection()), 'nocturne 段不得出现 line-break 声明').not.toMatch(/line-break:/)
  })

  it('⑥ 范围未越界：三条新声明均不出现在 nocturne-light（本轮仅暗侧）', () => {
    const light = stripComments(css)
    expect(light, '不得给 nocturne-light 加 text-wrap / text-autospace').not.toMatch(
      /\[data-juya-variant='nocturne-light'\][^{]*\{[^}]*text-(wrap|autospace)/
    )
    expect(light, '不得给 nocturne-light 加 line-break').not.toMatch(
      /\[data-juya-variant='nocturne-light'\][^{]*\{[^}]*line-break/
    )
  })
})

/**
 * #20 / SPEC 批次 B5（2026-10-20）：星尘破除点阵 + 概览焦点环。
 * 断言面全部取自**剥注释后的代码视图**（注释里复述选择器/尺寸会污染结构抠取）：
 *  · 暗侧 dust 只覆写 background-size（共享预设 44/132 与 keyframe 一字节不改）；
 *  · 六层尺寸互不相同，任意两层之比距最近整数 ≥ 0.1（票面判据，脚本搜索所得值）；
 *  · 焦点环写完整 outline 简写（只写 outline-color 在 Chromium 下不生效），取 --jy-focus；
 *  · 行高亮用 `li:has(a:focus-visible)` 且与 hover 同底色，全文件禁用 `:focus-within`；
 *  · 概览容器/行/issue 均无 overflow 裁剪，分隔线 ::after 的负 top 与焦点行底色分层正确。
 */
describe('nocturne 星尘破除点阵与概览焦点环守卫（2026-10-20，#20 / SPEC 批次 B5）', () => {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const sel = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const ruleOf = (selector: string): string =>
    extractBlock(code, new RegExp(`${sel(selector)}\\s*\\{`))
  const DUST_OVERRIDE =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-dust"
  const FOCUS_LINK =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-overview a:focus-visible"
  const FOCUS_ROW =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:has(a:focus-visible)"
  const HOVER_ROW =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:hover"
  const SEP_ROW =
    "[data-juya-variant='nocturne-dark'].jynoct .juya-overview li:nth-child(2n + 3)::after"
  const bodyOf = (rule: string): string => rule.match(/\{([^}]*)\}/)?.[1] ?? ''
  const sizesOf = (rule: string): Array<[number, number]> =>
    (decl(bodyOf(rule), 'background-size') ?? '')
      .split(',')
      .map((s) => s.trim().split(/\s+/).map((v) => Number.parseFloat(v)) as [number, number])

  it('① 星尘夜空 dust：共享预设 44/132 与 jy-dust-drift 一字节不改，暗侧覆写成十层冷白星尘', () => {
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-dust \{/)
    expect(shared, '共享 dust 预设应存在').toBeTruthy()
    // 共享层是 y2k 也在用的预置：本设计**不得**改它（隔离验证由归档逐字节比对兜底）
    expect(decl(shared, 'background-size'), '共享 dust 尺寸必须保持 3×44 + 3×132').toBe(
      '44px 44px, 44px 44px, 44px 44px, 132px 132px, 132px 132px, 132px 132px'
    )
    expect(decl(shared, 'animation'), '共享 dust 的 96s 往复动画不改').toContain(
      '96s ease-in-out infinite alternate'
    )

    const override = ruleOf(DUST_OVERRIDE)
    expect(override, '暗侧 dust 覆写规则应存在').toBeTruthy()
    expect(override.split('{')[0].trim(), '必须写复合形态（变体属性与 .jynoct 同根、无空格）').toBe(
      DUST_OVERRIDE
    )
    const body = bodyOf(override)
    // 2026-10-31：不再只改 background-size，而是整套 nocturne 星尘（自有冷白记号 + 十层 + 动画 + 遮罩）
    expect(body.match(/radial-gradient\(/g) ?? [], '暗侧 dust 应为十层点阵').toHaveLength(10)
    expect(body, '冷白点色记号 1（--jy-heading 派生）').toContain(
      '--jy-noct-dust-1: rgba(220, 228, 255, 0.22)'
    )
    expect(body, '亮白点色记号 2').toContain('--jy-noct-dust-2: rgba(232, 238, 255, 0.34)')
    expect(body, '极光亮脊冷青记号 3').toContain('--jy-noct-dust-3: rgba(214, 236, 255, 0.26)')
    expect(decl(body, 'animation'), '暗侧星尘使用自有漂移关键帧').toBe(
      'jy-noct-dust-drift 96s ease-in-out infinite alternate'
    )
    const mask =
      'linear-gradient(135deg, black 0%, black 24%, rgba(0, 0, 0, 0.6) 58%, transparent 96%)'
    expect(decl(body, '-webkit-mask-image'), '左上→右下密度递减遮罩（标准属性同步写）').toBe(mask)
    expect(decl(body, 'mask-image'), '左上→右下密度递减遮罩').toBe(mask)
    expect(override, '不得覆写共享层点色 token（沿用共享默认的语义仍在）').not.toContain(
      '--jy-scene-dust'
    )
  })

  it('② 十层尺寸两两比值距最近整数 ≥0.1（脚本搜索值），点数约 1461，关键帧只动位移/整体透明度', () => {
    const sizes = sizesOf(ruleOf(DUST_OVERRIDE))
    expect(sizes, '十层各一个 background-size').toHaveLength(10)
    const values = sizes.map(([w, h]) => {
      expect(w, '平铺单元应为正方形（与共享层一致）').toBe(h)
      return w
    })
    expect(new Set(values).size, '每层必须各用不同尺寸（同尺寸只是同格点的偏移拷贝）').toBe(10)
    expect([...values].sort((a, b) => a - b), '锁定脚本搜索结果（防随手改）').toEqual([
      46, 55, 70, 83, 104, 122, 157, 175, 194, 258
    ])
    let minDistance = Number.POSITIVE_INFINITY
    for (let i = 0; i < values.length; i++) {
      for (let j = i + 1; j < values.length; j++) {
        const ratio = Math.max(values[i], values[j]) / Math.min(values[i], values[j])
        const distance = Math.abs(ratio - Math.round(ratio))
        minDistance = Math.min(minDistance, distance)
        expect(distance, `${Math.max(values[i], values[j])}/${Math.min(values[i], values[j])} = ${ratio.toFixed(4)} 距最近整数`).toBeGreaterThanOrEqual(0.1)
      }
    }
    // 设计记录的最小余量 0.1084（83/157）：锁住「不是随手填的整数比」
    expect(minDistance, '两两比值的最小余量（脚本搜索值）').toBeCloseTo(0.1084, 3)
    // 点数密度（1280×800）：脚本记录 1461，接近改造前 1604
    const points = sizes.reduce((sum, [w, h]) => sum + (1280 / w) * (800 / h), 0)
    expect(points, '1280×800 下星尘点数').toBeCloseTo(1461.11, 1)
    expect(points, '不得堆到万点量级').toBeLessThanOrEqual(2500)

    // 新关键帧：十层位移 + 整体透明度 0.68↔0.94；共享 jy-dust-drift 一字节不改
    const kf = extractBlock(css, /@keyframes jy-noct-dust-drift \{/)
    expect(kf, 'nocturne 星尘漂移关键帧应存在').toBeTruthy()
    expect(kf, 'from 位移全零、透明度 0.68').toMatch(/from\s*\{[\s\S]* opacity:\s*0\.68/)
    expect(kf, 'to 为十层不同位移、透明度 0.94').toMatch(
      /to\s*\{[\s\S]*46px -92px[\s\S]*258px 129px[\s\S]*opacity:\s*0\.94/
    )
    const sharedKf = extractBlock(css, /@keyframes jy-dust-drift \{/)
    expect(sharedKf, '共享漂移关键帧不改').toContain(
      'background-position: 44px -88px, -22px 44px, 33px 22px, 132px -66px, -66px 132px, 44px 44px'
    )
  })

  it('③ 亮星两层：6 + 5 层大 tile、11s/14s 错相慢闪、同一 135deg 遮罩、RM 钉 0.86/0.74', () => {
    const STARS = "[data-juya-variant='nocturne-dark'].jynoct .juya-scene-stars"
    const AFTER = `${STARS}::after`
    const stars = ruleOf(STARS)
    const after = ruleOf(AFTER)
    expect(stars, '亮星主层规则应存在').toBeTruthy()
    expect(after, '亮星远层 ::after 规则应存在').toBeTruthy()
    expect(stars.split('{')[0].trim()).toBe(STARS)
    expect(after.split('{')[0].trim()).toBe(AFTER)
    expect(bodyOf(stars).match(/radial-gradient\(/g) ?? [], '主层 6 个亮点').toHaveLength(6)
    expect(bodyOf(after).match(/radial-gradient\(/g) ?? [], '远层 5 个亮点').toHaveLength(5)
    expect(sizesOf(stars).flat(), '主层大 tile 尺寸').toEqual([
      640, 610, 830, 760, 980, 910, 1120, 1040, 1310, 1190, 1490, 1360
    ])
    expect(sizesOf(after).flat(), '远层大 tile 尺寸').toEqual([
      710, 670, 900, 840, 1060, 990, 1210, 1140, 1400, 1310
    ])
    expect(decl(bodyOf(stars), 'animation'), '主层 11s 慢闪').toBe(
      'jy-noct-stars-a 11s ease-in-out infinite alternate'
    )
    expect(decl(bodyOf(after), 'animation'), '远层 14s 反相慢闪').toBe(
      'jy-noct-stars-b 14s ease-in-out infinite alternate'
    )
    const mask =
      'linear-gradient(135deg, black 0%, black 26%, rgba(0, 0, 0, 0.58) 60%, transparent 96%)'
    for (const [name, body] of [
      ['主层', bodyOf(stars)],
      ['远层', bodyOf(after)]
    ] as const) {
      expect(decl(body, 'mask-image'), `${name} 与 dust 同角同走向遮罩`).toBe(mask)
      expect(decl(body, '-webkit-mask-image'), `${name} 标准属性同步写`).toBe(mask)
    }
    // 两处关键帧只动 opacity
    expect(extractBlock(css, /@keyframes jy-noct-stars-a \{/)).toMatch(/opacity:\s*0\.62/)
    expect(extractBlock(css, /@keyframes jy-noct-stars-b \{/)).toMatch(/opacity:\s*0\.56/)
    // RM：两层显式钉静态档（默认 1 是动画最亮端，会比平均态更抢眼）；dust 同特异性再撤动画
    const rm = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/).find(
      (b) => b.includes(DUST_OVERRIDE)
    )
    expect(rm, 'nocturne 星尘 RM 块应存在').toBeTruthy()
    const rmStars = extractBlock(rm!, new RegExp(`${sel(STARS)}\\s*\\{`))
    const rmAfter = extractBlock(rm!, new RegExp(`${sel(AFTER)}\\s*\\{`))
    expect(decl(rmStars, 'opacity'), '主层 RM 静态档 0.86').toBe('0.86')
    expect(decl(rmAfter, 'opacity'), '远层 RM 静态档 0.74').toBe('0.74')
    expect(rmStars, '主层 RM 撤动画').toMatch(/animation:\s*none\s*!important/)
    expect(rmAfter, '远层 RM 撤动画').toMatch(/animation:\s*none\s*!important/)
    expect(extractBlock(rm!, new RegExp(`${sel(DUST_OVERRIDE)}\\s*\\{`)), 'dust RM 同特异性撤销').toMatch(
      /animation:\s*none\s*!important/
    )
    // 共享 .juya-scene-stars 预设（y2k 星野）一字节不改
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-stars \{/)
    expect(shared, '共享星野预设不改').toContain('animation: jy-twinkle 5s ease-in-out infinite alternate')
    expect(shared, '共享星野尺寸不改').toContain('background-size: 260px 260px, 180px 180px, 340px 340px')
  })

  it('③ 焦点环是完整声明（2px solid var(--jy-focus)）：只写 outline-color 在 Chromium 下不生效', () => {
    const rule = ruleOf(FOCUS_LINK)
    expect(rule, '概览链接焦点环规则应存在').toBeTruthy()
    expect(rule.split('{')[0].trim(), '必须写暗侧复合形态').toBe(FOCUS_LINK)
    // Chromium UA 的 auto focus 圈忽略作者 outline-color ⇒ 必须写含样式的简写
    expect(decl(bodyOf(rule), 'outline'), '完整 outline 简写（宽度 + 样式 + 取色）').toBe(
      '2px solid var(--jy-focus)'
    )
    expect(decl(bodyOf(rule), 'outline-offset'), '与底座留 2px 间隙，不压字').toBe('2px')
    expect(bodyOf(rule), '不得退化成 outline: auto / none').not.toMatch(
      /outline\s*:\s*(?:auto|none)\b/
    )
    expect(bodyOf(rule), '不得只改 outline-color（UA auto 圈不读它）').not.toMatch(/outline-color/)
    // 2026-10-31 亮侧破晓解冻：亮侧也有同名完整焦点环（见「nocturne-light 破晓守卫」③）
    expect(
      ruleOf("[data-juya-variant='nocturne-light'].jynoct .juya-overview a:focus-visible"),
      '亮侧概览焦点环应存在'
    ).toBeTruthy()
  })

  it('④ 行高亮用 li:has(a:focus-visible)，与 hover 同底色；全文件严禁 :focus-within', () => {
    const row = ruleOf(FOCUS_ROW)
    const hover = ruleOf(HOVER_ROW)
    expect(row, '焦点行高亮规则应存在').toBeTruthy()
    expect(hover, '既有 hover 行高亮规则应存在').toBeTruthy()
    expect(decl(bodyOf(row), 'background'), '焦点态与 hover 必须同底色').toBe(
      decl(bodyOf(hover), 'background')
    )
    expect(row.split('{')[0]).not.toContain(':focus-within')
    expect(code, ':focus-within 会被鼠标点击触发，全文件禁用').not.toContain(':focus-within')
    // 概览区所有 focus 相关选择器都必须用 :focus-visible（而不是 :focus）
    const focusHeads = [...code.matchAll(/([^{}]+)\{/g)]
      .map((m) => m[1].trim())
      .filter((h) => h.includes('.juya-overview') && h.includes(':focus'))
    expect(focusHeads.length, '概览区应恰有三条焦点规则（暗侧链接/暗侧行/亮侧链接）').toBe(3)
    for (const h of focusHeads) expect(h, `焦点规则必须用 :focus-visible：${h}`).toContain(':focus-visible')
  })

  it('⑤ 焦点环不被裁切：概览容器/行/issue 无 overflow；分隔线 ::after 与焦点行底色分层正确', () => {
    const rules = [...code.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => ({
      sel: s.trim(),
      body: b
    }))
    const clippers = rules.filter(
      (r) =>
        /\.juya-overview\b|\.juya-issue\b/.test(r.sel) &&
        /(?:^|[;\s])overflow(?:-[xy])?\s*:/.test(r.body)
    )
    expect(clippers.map((r) => r.sel), '概览列表/行/issue 不得有 overflow 裁剪（会切掉 2px+2px 焦点环）').toEqual([])

    const sep = ruleOf(SEP_ROW)
    expect(sep, '既有条目间发丝线规则应保留').toBeTruthy()
    expect(decl(bodyOf(sep), 'top'), '发丝线落在 6px 间隙中点（行盒之外）').toBe('-3.5px')
    expect(decl(bodyOf(sep), 'left'), '线与内容栏同界（#16 记号）').toBe('var(--jy-ov-bleed)')
    expect(decl(bodyOf(sep), 'background'), '线色不改').toBe('rgba(255, 255, 255, 0.05)')
    // 叠层：焦点行底色画在 li 的 background 层，发丝线是 li 的 ::after（更上层），
    // 且 top 为负 ⇒ 线在行盒之外，不会被行底色覆盖；焦点规则不得另画/隐藏分隔线。
    expect(ruleOf(FOCUS_ROW), '焦点行规则不得触碰分隔线伪元素').not.toContain('::after')
    expect(ruleOf(FOCUS_ROW), '焦点行规则不得改用 outline 之外的元素做环').not.toContain('outline')
  })
})

describe('nocturne 不可见暂停动画守卫（2026-10-20，#22 / SPEC 批次 B6）', () => {
  // 剥注释后的 CSS 代码（注释里引用选择器形态/属性名不算实现）
  const cssCode = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const HIDDEN = `[${APP_HIDDEN_ATTR}]`
  const DARK = "[data-juya-variant='nocturne-dark'].jynoct"
  const LIGHT = "[data-juya-variant='nocturne-light'].jynoct"

  /** 本变体全部动画承载者（含伪元素）—— 逐一列举；新增动画必须同步加入本清单。
   *  · `.juya-scene-dust`：Scene 的 dust 预设（jy-noct-dust-drift，96s 星尘漂移）；
   *  · `.juya-scene-stars` / `::after`：亮星两层（jy-noct-stars-a/b，11s / 14s；伪元素必须单独选中）；
   *  · `.juya-masthead h1`：刊头呼吸（9s）；
   *  · `.juya-masthead::before` / `::after`：极光幕帘两层（24s / 31s，伪元素必须单独选中）；
   *  · `.juya-feed-item`：订阅页入场（220ms，共享规则但本变体订阅页同样命中）；
   *  · `.jynoct-lightbox img`：放大视图入场（160ms，dialog portal 到 body，变体标记挂 dialog 自身）。 */
  const CARRIERS = [
    `${DARK} .juya-scene-dust`,
    `${DARK} .juya-scene-stars`,
    `${DARK} .juya-scene-stars::after`,
    `${DARK} .juya-masthead h1`,
    `${DARK} .juya-masthead::before`,
    `${DARK} .juya-masthead::after`,
    `${DARK} .juya-feed-item`,
    "[data-juya-variant='nocturne-dark'].jynoct-lightbox img"
  ]
  /** 2026-10-31 破晓亮侧：晨雾 ::after（120s）与订阅卡入场。 */
  const LIGHT_CARRIERS = [`${LIGHT} .juya-scene-dust::after`, `${LIGHT} .juya-feed-item`]


  /** 非 nocturne 场景层（太阳/透视网格只有 synthwave 渲染，本变体模板不渲染）。
   *  透视网格自 #36 起用双类选择器（.juya-scene-grid.juya-scene-grid-persp）压过地平网格规则；
   *  #44 起网格动画挂在纹理层伪元素上，载体是 `…-persp::after`。
   *  注意：`.juya-scene-stars` 自 2026-10-31 起也是 nocturne 的载体，**不再**列在这里。 */
  const FOREIGN_SCENE = [
    '.juya-scene-sun',
    '.juya-scene-grid.juya-scene-grid-persp',
    '.juya-scene-grid.juya-scene-grid-persp::after'
  ]

  /** 全 css 的叶规则（花括号内的声明块；媒体查询/@keyframes 外壳天然不匹配） */
  const rules = [...cssCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => ({
    sels: s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    body: b
  }))
  const pauseRules = rules.filter((r) =>
    /(?:^|[;\s])animation-play-state\s*:\s*paused/.test(r.body)
  )
  const pausedSels = pauseRules.flatMap((r) => r.sels)

  it('① 暂停规则逐一选中全部动画载体（含 ::before / ::after），且只声明 animation-play-state', () => {
    // 2026-10-22（#36）：synthwave 也进入暂停清单，全文件不再只有一条暂停规则块；
    // 本组只校验 nocturne 暗侧那一条，逐块声明与选择器集合仍完整覆盖其载体。
    const noctPauseRules = pauseRules.filter((r) =>
      r.sels.every((s) => s.includes("data-juya-variant='nocturne-dark'"))
    )
    expect(noctPauseRules.length, 'nocturne 暗侧应恰有一条不可见暂停规则块').toBe(1)
    const declarations = noctPauseRules[0]!.body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
    expect(declarations, '暂停态只能改动画播放状态，不得夹带 opacity/filter/animation 等可见属性').toEqual([
      'animation-play-state: paused'
    ])
    expect([...noctPauseRules[0]!.sels].sort(), '暂停选择器集合须与载体清单逐一对应').toEqual(
      CARRIERS.map((c) => `${HIDDEN} ${c}`).sort()
    )
    // 2026-10-31 破晓亮侧暂停块：与暗侧分块列名，同样只声明 animation-play-state。
    const lightPauseRules = pauseRules.filter((r) =>
      r.sels.every((s) => s.includes("data-juya-variant='nocturne-light'"))
    )
    expect(lightPauseRules.length, 'nocturne-light 应恰有一条不可见暂停规则块').toBe(1)
    expect(
      lightPauseRules[0]!.body
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean),
      '亮侧暂停态只能改动画播放状态'
    ).toEqual(['animation-play-state: paused'])
    expect([...lightPauseRules[0]!.sels].sort(), '亮侧暂停选择器集合须与载体清单逐一对应').toEqual(
      LIGHT_CARRIERS.map((c) => `${HIDDEN} ${c}`).sort()
    )
  })

  it('② 完整性：本变体可出现的每一条 animation 声明都被暂停规则覆盖（漏一个即红，并报出漏项）', () => {
    // `animation: none` 是「不是载体」的显式声明（亮侧用 0,3,0 覆写撤掉共享 preset 的动画），
    // 不产生 Animation 对象，故不要求暂停覆盖。
    const animationRules = rules.filter((r) =>
      /(?:^|[;\s])animation\s*:\s*(?!\s*none\b)/.test(r.body) &&
      !r.sels.some((sel) => sel.includes('.issue-widget-parallax'))
    )
    const pausedSet = new Set(pausedSels)
    const covered = (sel: string): boolean => {
      if (sel.startsWith('.issue-widget-nocturne ')) return pausedSet.has(`${HIDDEN} ${sel}`)
      if (sel.startsWith('.issue-widget-nocturne-light')) {
        // 亮侧载体必须被同名的亮侧暂停规则点名（不能靠暗侧基规则顺带覆盖），删掉即报
        return pausedSet.has(`${HIDDEN} ${sel}`)
      }
      if (FOREIGN_SCENE.some((f) => sel === f || sel.endsWith(` ${f}`))) return true
      // 亮侧复合形态（2026-10-31 破晓）：在亮侧暂停块里逐一列名
      if (sel.includes("data-juya-variant='nocturne-light'")) {
        return pausedSet.has(`${HIDDEN} ${sel}`)
      }
      // 暗侧复合形态直接用；共享类名（.juya-scene-dust / .juya-feed-item）必须挂上暗侧作用域
      const scoped = sel.includes("data-juya-variant='nocturne-dark'") ? sel : `${DARK} ${sel}`
      return pausedSet.has(`${HIDDEN} ${scoped}`)
    }
    expect(pausedSels.some((sel) => sel.replace(/'/g, '') === '.issue-widget-nocturne:not([data-active=true]) .issue-widget-sky::before'), '非活跃天空须暂停').toBe(true)
    for (const pseudo of ['::before', '::after']) {
      expect(pausedSels, `星点 ${pseudo} 须被隐藏门点名`).toContain(`[data-app-hidden] .issue-widget-nocturne .issue-widget-stars${pseudo}`)
    }
    expect(pausedSels, '隐藏天空须暂停').toContain('[data-app-hidden] .issue-widget-nocturne .issue-widget-sky::before')
    expect(pausedSels, '亮侧天空须暂停').toContain('[data-app-hidden] .issue-widget-nocturne-light .issue-widget-sky::before')
    const uncovered = animationRules.flatMap((r) => r.sels).filter((s) => !covered(s) && !pausedSet.has(`${HIDDEN} ${s}`))
    expect(uncovered, '动画载体必须逐一暂停（animation-play-state 不继承）——上面列出漏项').toEqual(
      []
    )
    // 扫描面非空：dust + 呼吸 + 两条极光 + 订阅页入场 + 放大视图入场
    expect(animationRules.length, 'animation 声明扫描面非空').toBeGreaterThanOrEqual(5)
  })

  it('②a 票 07 静态天空：隐藏时被逐选择器暂停，减少动效时用 animation:none 而不是只暂停', () => {
    const skyCarriers = [
      '.issue-widget-nocturne .issue-widget-sky::before',
      '.issue-widget-nocturne-light .issue-widget-sky::before',
      '.issue-widget-nocturne .issue-widget-capsule-sky'
    ]
    for (const carrier of skyCarriers) {
      expect(pausedSels, `隐藏时须逐选择器暂停：${HIDDEN} ${carrier}`).toContain(`${HIDDEN} ${carrier}`)
    }
    const code = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
    const rmStart = code.indexOf('@media (prefers-reduced-motion: reduce)', code.indexOf('.issue-widget-nocturne .issue-widget-sky,') - 1)
    expect(rmStart, '票 07 段之后的减少动效块应存在').toBeGreaterThan(0)
    const rmOpen = code.indexOf('{', rmStart)
    let depth = 0
    let rmClose = rmOpen
    for (let i = rmOpen; i < code.length; i++) {
      if (code[i] === '{') depth++
      else if (code[i] === '}' && --depth === 0) {
        rmClose = i
        break
      }
    }
    const rm = code.slice(rmStart, rmClose)
    expect(rm, '减少动效块应存在').toContain('.issue-widget-sky::before')
    const ruleBody = (selector: string): string => {
      const at = rm.indexOf(selector)
      if (at < 0) return ''
      const open = rm.indexOf('{', at)
      const close = rm.indexOf('}', open)
      return close > open ? rm.slice(open + 1, close) : ''
    }
    for (const carrier of skyCarriers) {
      const body = ruleBody(carrier)
      expect(body, `减少动效时 ${carrier} 规则须存在`).not.toBe('')
      expect(decl(body, 'animation'), `减少动效时 ${carrier} 须 animation:none（只用 paused 不算）`).toBe('none !important')
    }
    expect(rm, '减少动效块不得用 animation-play-state 代替撤动画').not.toMatch(/animation-play-state/)
  })

  it('③ 状态标记挂 documentElement，不挂内容根容器（.juya-root 的结构不变量）', () => {
    const hook = readFileSync(join(process.cwd(), 'src/renderer/visibilityPause.ts'), 'utf-8')
    const hookCode = hook.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(hookCode, '只在文档根元素上置/清标记').toContain('document.documentElement')
    expect(hookCode, '属性名必须与守卫同源').toContain(`APP_HIDDEN_ATTR = '${APP_HIDDEN_ATTR}'`)
    expect(hookCode, '必须监听 visibilitychange').toContain('visibilitychange')
    expect(hookCode, '只做 document.hidden 判据').toContain('document.hidden')
    expect(hookCode, '不得把标记挂到内容根容器（.juya-root）上').not.toContain('.juya-root')
    expect(noctSection(), '暂停规则必须落在 nocturne 段内（不改共享层）').toContain(HIDDEN)
    for (const s of pausedSels) {
      expect(s, '暂停选择器不得命中内容根容器本身').not.toContain('.juya-root')
      // 2026-10-31 破晓解冻亮侧：nocturne 的暂停选择器只允许暗/亮两个变体作用域。
      if (s.includes("data-juya-variant='nocturne-")) {
        expect(s, 'nocturne 暂停选择器必须是暗/亮变体作用域').toMatch(
          /^\[data-app-hidden\] \[data-juya-variant='nocturne-(?:dark|light)'\]\.jynoct/
        )
      }
    }
  })

  it('④ 项目文档写明「不做动画 filter→opacity 重构」及其理由', () => {
    // 2026-10-21 /retro 后：施工历史下沉到 docs/STYLE-WORKLOG.md，AGENTS.md 只留导航指针。
    // 故断言改为「两份文档合起来必须有」，而不是钉死在哪一个文件里 —— 否则每次重组文档都会误报。
    const agents = readFileSync(join(process.cwd(), 'AGENTS.md'), 'utf-8')
    const worklog = readFileSync(join(process.cwd(), 'docs/STYLE-WORKLOG.md'), 'utf-8')
    const docs = `${agents}\n${worklog}`
    expect(docs, '项目文档须记录本次不做该重构').toContain('`filter`→`opacity` 重构')
    expect(docs, '须写明理由：无实测数据').toContain('无实测数据')
  })
})

describe('newsprint90s 旧纸面守卫（#27：纸纹最不利行 AA，链接墨色）', () => {
  // 实测（本文件实算，纹理全叠的保守上界）：亮 muted 纸 5.09 / 卡片 5.79 / 导语 4.55；
  // 暗 5.65 / 5.66 / 4.98。先前提交信息里写的 5.02/4.52、5.86/5.13 是初版写错的数字，以此处为准。
  // 本票已确认的取值集合（grilling 结论，SPEC 2026-10-21 §「字体与颜色」）。
  // 断言取值而非规则文本：改色必须同步改这里，避免纸面被静默改回纯色。
  const EXPECTED = {
    'newsprint90s-light': {
      bg: 0xece2c6,
      card: 0xf0e7cf,
      text: 0x33301f,
      heading: 0x211d14,
      muted: 0x5f5747,
      link: 0x2b2620,
      accent: 0x8b1a1a,
      leadAlpha: 0.07
    },
    'newsprint90s-dark': {
      bg: 0x1e1913,
      card: 0x262019,
      text: 0xd6cbb2,
      heading: 0xefe6cf,
      muted: 0xa2997b,
      link: 0x9fb4e8,
      accent: 0xd05555,
      leadAlpha: 0.12
    }
  } as const

  /** 变体块背景层里的全部 rgba() 纹理层（纤维噪点 / 暗角 / 3px 横纹） */
  const textureLayers = (block: string): { rgb: number; alpha: number }[] =>
    [...decl(block, 'background-image').matchAll(/rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/g)].map(
      (m) => ({
        rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
        alpha: Number(m[4])
      })
    )

  /** 「最不利纸纹行」：所有纹理层叠到纸底色上（各层可同处一行，取上界；比单层更保守）。
   *  WCAG 不定义半透明色，故先按 source-over 合成再算对比度。 */
  const worstPaper = (variant: keyof typeof EXPECTED): number => {
    const block = variantBlock(variant)
    return textureLayers(block).reduce(
      (surface, layer) => alphaOver(layer.rgb, layer.alpha, surface),
      EXPECTED[variant].bg
    )
  }

  it('rgba 纹理层解析 helper 自身可用（颜色 + alpha 逐个还原）', () => {
    const layers = textureLayers(
      "[data-juya-variant='x'] { background-image: repeating-linear-gradient(0deg, rgba(120, 100, 60, 0.035) 0 1px, transparent 1px 3px); }"
    )
    expect(layers).toEqual([{ rgb: 0x78643c, alpha: 0.035 }])
  })

  it('纸色 / 卡片 / 正文 / 标题 / 次要文字 / 链接 / accent 均取本轮决定的集合', () => {
    for (const [variant, want] of Object.entries(EXPECTED)) {
      const block = variantBlock(variant)
      expect(tokenHex(block, '--jy-bg'), `${variant} --jy-bg`).toBe(want.bg)
      expect(tokenHex(block, '--jy-card'), `${variant} --jy-card`).toBe(want.card)
      expect(tokenHex(block, '--jy-text'), `${variant} --jy-text`).toBe(want.text)
      expect(tokenHex(block, '--jy-heading'), `${variant} --jy-heading`).toBe(want.heading)
      expect(tokenHex(block, '--jy-muted'), `${variant} --jy-muted`).toBe(want.muted)
      expect(tokenHex(block, '--jy-link'), `${variant} --jy-link`).toBe(want.link)
      expect(tokenHex(block, '--jy-accent'), `${variant} --jy-accent`).toBe(want.accent)
    }
  })

  it('链接为墨色而非 Web 蓝（亮侧 #1a3c8b 已退役）', () => {
    const light = variantBlock('newsprint90s-light')
    expect(tokenHex(light, '--jy-link'), '亮侧链接应改墨色').toBe(0x2b2620)
    expect(light, '旧 Web 蓝 #1a3c8b 不应残留').not.toContain('#1a3c8b')
    // 墨色：R>G>B 且彩度（max-min）≤ 0x20，排除任何高饱和蓝
    const link = tokenHex(light, '--jy-link')
    const [r, g, b] = [(link >> 16) & 0xff, (link >> 8) & 0xff, link & 0xff]
    expect(Math.max(r, g, b) - Math.min(r, g, b), '墨色彩度应很低').toBeLessThanOrEqual(0x20)
    expect(tokenHex(variantBlock('newsprint90s-dark'), '--jy-link'), '暗侧灯下链接').toBe(0x9fb4e8)
  })

  it('次要文字对纸纹最不利行 / 卡片 / 导语底均 ≥ 4.5（两变体）', () => {
    for (const [variant, want] of Object.entries(EXPECTED)) {
      const block = variantBlock(variant)
      const paper = worstPaper(variant as keyof typeof EXPECTED)
      const leadSurface = alphaOver(want.accent, want.leadAlpha, paper)
      expect(contrast(want.muted, paper), `${variant} muted/纸纹最不利行`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(want.muted, want.card), `${variant} muted/卡片`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(want.muted, leadSurface), `${variant} muted/导语底`).toBeGreaterThanOrEqual(4.5)
      // 正文与标题不得低于次要文字（层级不倒挂）
      expect(contrast(want.text, paper), `${variant} text/纸纹`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(want.heading, paper), `${variant} heading/纸纹`).toBeGreaterThanOrEqual(4.5)
      // 导语底必须是 accent 的同色相半透明层，而不是另一种灰
      const lead = decl(block, '--jy-lead-bg')
      expect(lead, `${variant} --jy-lead-bg 应为 accent 色相`).toContain(
        `rgba(${(want.accent >> 16) & 0xff}, ${(want.accent >> 8) & 0xff}, ${want.accent & 0xff}, ${want.leadAlpha})`
      )
    }
  })

  it('订阅页 hover 面（#32）：中性微层叠加纸纹后 muted / 正文 / 标题仍 ≥4.5', () => {
    for (const [variant, want] of Object.entries(EXPECTED)) {
      const block = variantBlock(variant)
      const hover = decl(block, '--jy-feed-hover')
      const m = hover.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/)
      expect(m, `${variant} --jy-feed-hover 应为 rgba 中性层`).not.toBeNull()
      const fg = (Number(m![1]) << 16) | (Number(m![2]) << 8) | Number(m![3])
      // 中性：低彩度（不是 accent 色相），避免 hover 微亮带红
      const channels = [(fg >> 16) & 0xff, (fg >> 8) & 0xff, fg & 0xff]
      expect(Math.max(...channels) - Math.min(...channels), `${variant} hover 微层应为中性`).toBeLessThanOrEqual(
        0x20
      )
      const surface = alphaOver(fg, Number(m![4]), worstPaper(variant as keyof typeof EXPECTED))
      expect(contrast(want.muted, surface), `${variant} muted/订阅页 hover 面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(want.text, surface), `${variant} text/订阅页 hover 面`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(want.heading, surface), `${variant} heading/订阅页 hover 面`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('纸纹只存在于背景层：3px 横纹 + 纤维噪点 + 暗角，零 filter、零动画', () => {
    for (const variant of Object.keys(EXPECTED)) {
      const block = variantBlock(variant)
      const image = decl(block, 'background-image')
      expect(image, `${variant} 须保留 3px 横纹`).toMatch(/repeating-linear-gradient\(\s*0deg/)
      expect(image, `${variant} 横纹仍为 3px 周期`).toContain('transparent 3px')
      expect(image, `${variant} 须叠加纤维噪点/暗角（radial-gradient）`).toContain('radial-gradient')
      expect(textureLayers(block).length, `${variant} 纹理层数 ≥ 3`).toBeGreaterThanOrEqual(3)
      expect(block, `${variant} 不得用 filter 作用于文字`).not.toContain('filter:')
      expect(block, `${variant} 不新增动画`).not.toMatch(/animation|@keyframes/)
    }
  })

  it('滚动条字面 thumb 色注释按新纸色更新（亮 7.19 / 暗 4.25，均 ≥3）', () => {
    // 用 indexOf 切片取规则块：选择器含 `::`/`-` 与 `:has()`，正则转义易错且无收益
    const thumb = (variant: string): string => {
      const at = css.indexOf(`[data-juya-variant='${variant}'])::-webkit-scrollbar-thumb`)
      return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
    }
    expect(thumb('newsprint90s-light'), '亮侧注释须引用新纸色').toContain('#ece2c6')
    expect(thumb('newsprint90s-light'), '亮侧旧纸色注释应退役').not.toContain('#f2ecd9')
    expect(thumb('newsprint90s-dark'), '暗侧注释须引用新纸色').toContain('#1e1913')
    expect(thumb('newsprint90s-dark'), '暗侧旧纸色注释应退役').not.toContain('#221f19')
    // 字面色本身不变，仍对纯纸底 ≥3（非文本件）
    expect(contrast(0x8b1a1a, 0xece2c6), '亮 thumb/纸').toBeGreaterThanOrEqual(3)
    expect(contrast(0xd05555, 0x1e1913), '暗 thumb/纸').toBeGreaterThanOrEqual(3)
  })
})

describe('newsprint90s 条目版式守卫（#28：字体栈 / 方角徽章 / 2em 缩进 / 资料条）', () => {
  // 只锁 #28 票面的印刷记号：字体栈顺序、方角徽章、2em 首行缩进与收紧段距、
  // 导语上下细线、相关链接上沿细线 + 常驻下划线、1px 栏线。不锁规则文本之外的实现细节。
  const newsSection = (): string =>
    css.slice(css.indexOf('90 年代报刊式'), css.indexOf('蒸汽梦核式'))
  /** 首条形如 `.jynews <rest> { … }` 的规则块（行首锚定，同 y2kRule） */
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\\n)\\.jynews ${rest} \\{[^}]*\\}`))?.[0] ?? ''

  it('字体 token：正文宋体优先（SimSun），标题黑体优先（SimHei），刊头楷体优先（KaiTi）', () => {
    for (const variant of ['newsprint90s-light', 'newsprint90s-dark']) {
      const block = variantBlock(variant)
      expect(decl(block, '--jy-font-body'), `${variant} 正文宋体优先`).toContain('SimSun')
      expect(decl(block, '--jy-font-heading'), `${variant} 标题黑体优先`).toContain('SimHei')
      expect(decl(block, '--jy-font-masthead'), `${variant} 刊头楷体优先`).toContain('KaiTi')
    }
    // 关键规则消费 token，而不是各自复制字面字体栈（#32 收敛）
    expect(decl(newsRule('\\.juya-masthead'), 'font-family'), '刊头应使用刊头字体 token').toBe(
      'var(--jy-font-masthead)'
    )
    expect(decl(newsRule('\\.juya-masthead h1'), 'font-family'), '期号标题应使用刊头字体 token').toBe(
      'var(--jy-font-masthead)'
    )
    for (const [rest, label] of [
      ['\\.juya-section > h2', '栏目条'],
      ['\\.juya-links-label', '相关链接小标'],
      ['\\.juya-feed-grid \\.juya-feed-title', '订阅页网格标题'],
      ['\\.juya-feed-featured \\.juya-feed-title', '订阅页首条标题']
    ] as const) {
      expect(decl(newsRule(rest), 'font-family'), `${label}应使用标题字体 token`).toBe(
        'var(--jy-font-heading)'
      )
    }
  })

  it('序号徽章方角：标题色底、纸色字，且 newsprint 段不再出现 999px 胶囊', () => {
    const badge = newsRule('\\.juya-index')
    expect(badge, '徽章规则应存在（概览与条目标题共用 .juya-index）').toBeTruthy()
    expect(decl(badge, 'border-radius'), '徽章必须方角').toBe('0')
    expect(decl(badge, 'background'), '徽章底改为标题色').toBe('var(--jy-heading)')
    expect(decl(badge, 'color'), '徽章字改为纸色').toBe('var(--jy-bg)')
    expect(newsSection(), '段内不得残留 999px 胶囊').not.toContain('999px')
  })

  it('正文 2em 首行缩进、段距收紧（不靠空行），且保留两端对齐', () => {
    const para = newsRule('\\.juya-entry p:not\\(\\.juya-links-label\\)')
    expect(para, '正文段落规则应存在').toBeTruthy()
    expect(decl(para, 'text-indent'), '首行缩进 2em').toBe('2em')
    expect(decl(para, 'margin'), '段距应比基类 10px 收紧').toBe('0 0 6px')
    expect(decl(para, 'text-align'), '正文仍两端对齐').toBe('justify')
  })

  it('导语保留上下 1px 细线与浅底、文字走 --jy-muted', () => {
    const lead = newsRule('\\.juya-lead')
    expect(decl(lead, 'border-top')).toBe('1px solid var(--jy-border)')
    expect(decl(lead, 'border-bottom')).toBe('1px solid var(--jy-border)')
    expect(decl(lead, 'background')).toBe('var(--jy-lead-bg)')
    expect(decl(lead, 'color'), '导语文字用次要文字色').toBe('var(--jy-muted)')
  })

  it('相关链接：上沿 1px 细线 + 小标 + 墨色常驻下划线', () => {
    const label = newsRule('\\.juya-links-label')
    expect(label, '相关链接小标规则应存在').toBeTruthy()
    expect(decl(label, 'border-top'), '资料条上沿细线').toBe('1px solid var(--jy-border)')
    const link = newsRule('\\.juya-links a')
    expect(decl(link, 'color'), '链接走墨色 token').toBe('var(--jy-link)')
    expect(decl(link, 'text-decoration'), '相关链接常驻下划线').toContain('underline')
  })

  it('1px 栏线保持（双栏与条目分隔）', () => {
    const columns = css.match(/\.jynews \.juya-entry-columns \{[^}]*\}/)?.[0] ?? ''
    expect(decl(columns, 'column-rule'), '双栏 1px 栏线不回退').toBe('1px solid var(--jy-border)')
    const entry = newsRule('\\.juya-entry')
    expect(decl(entry, 'border-bottom'), '条目分隔线仍为 1px').toBe('1px solid var(--jy-border)')
  })
})

describe('newsprint90s 框线导读守卫（#29：概览上下框线 / 单列 / 不新增色值）', () => {
  // 只锁 #29 的样式面：概览块上下 1px 框线、单列（沿用基类 flex column），且框线与字色
  // 全部走现有 token（本段不得出现字面颜色）。「导读」真实 DOM 由 reader E2E 覆盖
  // （#32 删除了读模板源码 + 正则锁 JSX 的脆弱守卫）。
  const newsSection = (): string =>
    css.slice(css.indexOf('90 年代报刊式'), css.indexOf('蒸汽梦核式'))
  /** 行首锚定的 `.jynews-overview… { … }` 规则块 */
  const overviewRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\n)\\.jynews-overview${rest} \\{[^}]*\\}`))?.[0] ?? ''

  it('概览块上下各 1px 框线，颜色走 --jy-border token', () => {
    const box = overviewRule('')
    expect(box, '概览框线块规则应存在').toBeTruthy()
    expect(decl(box, 'border-top'), '上框线').toBe('1px solid var(--jy-border)')
    expect(decl(box, 'border-bottom'), '下框线').toBe('1px solid var(--jy-border)')
  })

  it('「导读」小标与栏目条同字体（标题 token），并为真实块级元素', () => {
    const label = overviewRule('-label')
    expect(label, '导读小标规则应存在').toBeTruthy()
    expect(decl(label, 'font-family')).toBe('var(--jy-font-heading)')
    expect(decl(label, 'display'), '小标需自成一行且可被定位').toBe('inline-block')
  })

  it('概览随基类两列（2026-10-25 用户统一指令）：基类 grid 两列 + ≤640 单列回落，newsprint 段不另写列规则', () => {
    const base = css.match(/(?:^|\n)\.juya-overview \{[^}]*\}/)?.[0] ?? ''
    expect(decl(base, 'display')).toBe('grid')
    expect(decl(base, 'grid-template-columns')).toBe('repeat(2, minmax(0, 1fr))')
    const narrow = css.match(/@media \(max-width: 640px\) \{[^@]*?\.juya-overview \{[^}]*\}/)?.[0] ?? ''
    expect(decl(narrow, 'grid-template-columns'), '窄窗回落单列').toBe('minmax(0, 1fr)')
    const code = newsSection().replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code, 'newsprint 段不得把概览改成多列或网格（随基类即可）').not.toMatch(
      /\.jynews-overview[^{]*\{[^}]*(?:column-count|grid-template-columns)/
    )
  })

  it('「导读」不得由伪元素生成，且概览框线/小标不新增字面颜色', () => {
    const code = newsSection().replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code, '不得用 ::before/::after 生成导读小标').not.toMatch(
      /\.jynews-overview(?:-label)?::(?:before|after)/
    )
    expect(code, '不得用 content 写死「导读」').not.toMatch(/content:\s*['"]导读['"]/)
    for (const rest of ['', '-label']) {
      const rule = overviewRule(rest)
      expect(rule, `概览规则 ${rest || '(块)'} 不得出现字面颜色`).not.toMatch(
        /#[0-9a-fA-F]{3,8}|rgba?\(/
      )
    }
  })
})

describe('newsprint90s 订阅页头版守卫（#30：160×4:3 图版 / 18px 黑体 / 去卡片 / 无胶囊 / 无上浮）', () => {
  // 只锁 #30 票面的 card/grid 两态：图版尺寸、标题字号与字体栈、去卡片化与细线分隔、
  // hover 无上浮、来源无框、未读点方形、窄窗回落。compact / magazine / 空态归 #31，不在本组。
  const newsSection = (): string => css.slice(css.indexOf('90 年代报刊式'), css.indexOf('蒸汽梦核式'))
  /** 首条形如 `.jynews <rest> { … }` 的规则块（行首锚定） */
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\n)\.jynews ${rest} \{[^}]*\}`))?.[0] ?? ''

  it('card/grid 图版 160px × 4:3、直角、不参与 flex 伸缩', () => {
    const cover = newsRule('\.juya-feed-grid \.juya-feed-cover')
    expect(cover, '图版规则应存在').toBeTruthy()
    expect(decl(cover, 'width')).toBe('160px')
    expect(decl(cover, 'aspect-ratio'), '图版必须 4:3').toBe('4 / 3')
    expect(decl(cover, 'border-radius'), '图版必须直角').toBe('0')
    expect(decl(cover, 'flex'), '图版不得被正文挤压').toBe('none')
  })

  it('期号标题 18px + 标题字体 token，摘要 13px', () => {
    const title = newsRule('\.juya-feed-grid \.juya-feed-title')
    expect(title, '标题规则应存在').toBeTruthy()
    expect(decl(title, 'font-size'), '标题第一视觉 18px').toBe('18px')
    expect(decl(title, 'font-family')).toBe('var(--jy-font-heading)')
    const summary = newsRule('\.juya-feed-grid \.juya-feed-summary')
    expect(decl(summary, 'font-size')).toBe('13px')
  })

  it('去卡片化：无底色 / 无阴影 / 直角，条目之间以 1px 细线分隔', () => {
    const item = newsRule('\.juya-feed-grid \.juya-feed-item')
    expect(item, '条目规则应存在').toBeTruthy()
    expect(decl(item, 'border'), '卡片边框退役').toBe('0')
    expect(decl(item, 'border-bottom'), '细线分隔保留').toBe('1px solid var(--jy-border)')
    expect(decl(item, 'background'), '卡片底色退役').toBe('transparent')
    expect(decl(item, 'box-shadow')).toBe('none')
    expect(decl(item, 'border-radius')).toBe('0')
  })

  it('hover 不再上浮：transform: none，且 newsprint 段内无 translateY 位移', () => {
    const hover = newsRule('\.juya-feed-grid \.juya-feed-item:hover')
    expect(hover, 'hover 覆盖规则应存在').toBeTruthy()
    expect(decl(hover, 'transform'), 'hover 不得产生位移').toBe('none')
    // 只扫声明，注释里提到基础层的 translateY 不算（避免守卫因说明文字误报）
    expect(newsSection().replace(/\/\*[\s\S]*?\*\//g, ''), 'newsprint 段不得再出现上浮位移').not.toMatch(
      /translateY/
    )
  })

  it('三处订阅页 hover 都用中性 --jy-feed-hover（#32 不再借导语底做微亮）', () => {
    for (const rest of [
      '\\.juya-feed-grid \\.juya-feed-item:hover',
      '\\.juya-feed-compact \\.juya-feed-item:hover',
      '\\.juya-feed-featured:hover'
    ]) {
      expect(decl(newsRule(rest), 'background'), `${rest} 应使用 --jy-feed-hover`).toBe(
        'var(--jy-feed-hover)'
      )
    }
  })

  it('来源无框小字、未读点 4px 方形，且不使用 999px 胶囊', () => {
    const source = newsRule('\.juya-feed-grid \.juya-feed-source')
    expect(decl(source, 'border'), '来源无边框').toBe('0')
    expect(decl(source, 'border-radius'), '来源不得是胶囊').toBe('0')
    expect(decl(source, 'background'), '来源无底色').toBe('none')
    expect(decl(source, 'padding'), '来源无内衬').toBe('0')
    const dot = newsRule('\.juya-feed-grid \.juya-feed-read-dot')
    expect(decl(dot, 'width')).toBe('4px')
    expect(decl(dot, 'height')).toBe('4px')
    expect(decl(dot, 'border-radius'), '未读点必须方角').toBe('0')
    expect(newsSection(), '段内不得出现 999px 胶囊').not.toContain('999px')
  })

  it('窄窗（≤560）图版回落纵向堆叠，避免固定 160px 图版撑破网格单元格', () => {
    const at = css.indexOf('@media (max-width: 560px)')
    expect(at, '560px 媒体块应存在').toBeGreaterThan(0)
    const block = css.slice(at, css.indexOf('蒸汽梦核式', at))
    expect(block, '窄窗覆盖必须在 newsprint 段内').toContain('.jynews .juya-feed-grid .juya-feed-item')
    expect(block).toContain('flex-direction: column')
  })
})

describe('newsprint90s 订阅页 compact 态守卫（#31：72×40 直角缩略图 / 14px 标题 / 元信息同 #30）', () => {
  // #30 的订阅页规则只接 .juya-feed-grid；compact 是另一条 DOM 路径
  // （.juya-feed-compact 容器、无网格），故本态的形状与元信息必须自成一套声明。
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\n)\.jynews ${rest} \{[^}]*\}`))?.[0] ?? ''

  it('compact 缩略图保留 72 × 40 且必须直角', () => {
    const cover = newsRule('\.juya-feed-compact \.juya-feed-cover')
    expect(cover, 'compact 缩略图规则应存在').toBeTruthy()
    expect(decl(cover, 'width'), '小缩略图尺寸不缩水').toBe('72px')
    expect(decl(cover, 'height')).toBe('40px')
    expect(decl(cover, 'border-radius'), '缩略图必须直角').toBe('0')
  })

  it('compact 标题 14px，条目与 #30 同样去卡片化', () => {
    const title = newsRule('\.juya-feed-compact \.juya-feed-title')
    expect(decl(title, 'font-size'), '行式标题 14px').toBe('14px')
    const item = newsRule('\.juya-feed-compact \.juya-feed-item')
    expect(decl(item, 'border'), '卡片边框退役').toBe('0')
    expect(decl(item, 'border-bottom'), '细线分隔保留').toBe('1px solid var(--jy-border)')
    expect(decl(item, 'background')).toBe('transparent')
    expect(decl(item, 'box-shadow')).toBe('none')
  })

  it('compact 来源无框（非 999px 胶囊）、未读点方形', () => {
    const source = newsRule('\.juya-feed-compact \.juya-feed-source')
    expect(decl(source, 'border')).toBe('0')
    expect(decl(source, 'border-radius'), '来源不得是胶囊').toBe('0')
    expect(decl(source, 'background')).toBe('none')
    expect(decl(source, 'padding')).toBe('0')
    const dot = newsRule('\.juya-feed-compact \.juya-feed-read-dot')
    expect(decl(dot, 'width')).toBe('4px')
    expect(decl(dot, 'height')).toBe('4px')
    expect(decl(dot, 'border-radius'), '未读点必须方角').toBe('0')
  })
})

describe('newsprint90s 订阅页 magazine 态守卫（#31：首条 3:2 / 26px）', () => {
  // magazine 首条（.juya-feed-featured）是 .juya-feed 的直接子元素、不经 .juya-feed-grid，
  // 故 #30 的网格规则接不到它；其余条目复用网格，继续由 #30 守卫。
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\n)\.jynews ${rest} \{[^}]*\}`))?.[0] ?? ''

  it('首条封面 3:2 直角（基础层 21:9 必须被覆盖）', () => {
    const cover = newsRule('\.juya-feed-featured \.juya-feed-cover')
    expect(cover, 'magazine 首条图版规则应存在').toBeTruthy()
    expect(decl(cover, 'aspect-ratio'), '首条封面 3:2').toBe('3 / 2')
    expect(decl(cover, 'border-radius'), '首条封面直角').toBe('0')
  })

  it('首条标题 26px + 标题字体 token', () => {
    const title = newsRule('\.juya-feed-featured \.juya-feed-title')
    expect(title, 'magazine 首条标题规则应存在').toBeTruthy()
    expect(decl(title, 'font-size'), '首条标题 26px').toBe('26px')
    expect(decl(title, 'font-family')).toBe('var(--jy-font-heading)')
  })

  it('首条来源无框（非胶囊）、未读点方形，与 #30 一致', () => {
    const source = newsRule('\.juya-feed-featured \.juya-feed-source')
    expect(source, '首条来源覆盖规则应存在').toBeTruthy()
    expect(decl(source, 'border')).toBe('0')
    expect(decl(source, 'border-radius'), '来源不得是胶囊').toBe('0')
    expect(decl(source, 'background')).toBe('none')
    expect(decl(source, 'padding')).toBe('0')
    const dot = newsRule('\.juya-feed-featured \.juya-feed-read-dot')
    expect(dot, '首条未读点覆盖规则应存在').toBeTruthy()
    expect(decl(dot, 'width')).toBe('4px')
    expect(decl(dot, 'height')).toBe('4px')
    expect(decl(dot, 'border-radius'), '未读点必须方角').toBe('0')
  })
})

describe('newsprint90s 空态守卫（#32：上下 1px 细线的通栏公告框 + 两级公告文案）', () => {
  // 空态的 strong/span 由本风格模板自渲染（共享骨架未拆），本组只锁框线与两级排印的取值。
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\n)\.jynews ${rest} \{[^}]*\}`))?.[0] ?? ''

  it('公告框上下各 1px 细线、居中', () => {
    const empty = newsRule('\.juya-feed-empty')
    expect(empty, '空态公告规则应存在').toBeTruthy()
    expect(decl(empty, 'border-top'), '上沿细线').toBe('1px solid var(--jy-border)')
    expect(decl(empty, 'border-bottom'), '下沿细线').toBe('1px solid var(--jy-border)')
    expect(decl(empty, 'text-align'), '居中公告').toBe('center')
  })

  it('公告文案两级：标题 15px 标题字体 token、提示 12px 次要文字色', () => {
    const strong = newsRule('\.juya-feed-empty strong')
    expect(strong, '公告标题规则应存在').toBeTruthy()
    expect(decl(strong, 'display'), '标题为块级').toBe('block')
    expect(decl(strong, 'font-family'), '标题走标题字体 token').toBe('var(--jy-font-heading)')
    expect(decl(strong, 'font-size')).toBe('15px')
    const span = newsRule('\.juya-feed-empty span')
    expect(span, '公告提示规则应存在').toBeTruthy()
    expect(decl(span, 'display'), '提示为块级').toBe('block')
    expect(decl(span, 'margin-top'), '两级公告间距 4px').toBe('4px')
    expect(decl(span, 'font-size')).toBe('12px')
    expect(decl(span, 'color'), '提示走次要文字色').toBe('var(--jy-muted)')
  })

  it('公告框在 grid 预设下通栏，不被挤进第一列', () => {
    const empty = newsRule('\.juya-feed-empty')
    expect(decl(empty, 'grid-column'), '公告框须横跨所有列').toBe('1 / -1')
  })
})

describe('synthwave 场景守卫（2026-10-22，#36）', () => {
  /** 变体 + 风格类的复合形态规则（约定：两者恒挂同一根元素）。
   *  用字符类代替反斜杠转义，避免模板字面量把转义吃掉。 */
  const synthRule = (rest: string): string =>
    extractBlock(css, new RegExp(`[[]data-juya-variant='synthwave-dark'].jysynth ${rest} {`))

  it('① 透视网格抬回视口：height 95vh / bottom 136px / rotateX 52deg / perspective 1600px', () => {
    const grid = (extractBlocks(css, new RegExp('[.]juya-scene-grid-persp [{]')).find((b) => b.includes('perspective(')) ?? '')
    expect(grid, '透视网格规则必须存在').not.toBe('')
    expect(decl(grid, 'height')).toBe('95vh')
    expect(decl(grid, 'bottom'), '底边需抬到窗口 chrome 之上').toBe('136px')
    expect(decl(grid, 'transform')).toContain('perspective(1600px)')
    expect(decl(grid, 'transform')).toContain('rotateX(52deg)')
  })

  it('② 网格平面自带地面底色，否则地平线以下是透空的', () => {
    const grid = (extractBlocks(css, new RegExp('[.]juya-scene-grid-persp [{]')).find((b) => b.includes('perspective(')) ?? '')
    expect(decl(grid, 'background-color')).toBe('#170a2a')
  })

  it('③ 落日：直径 min(52vh, 480px) 且 10 道条纹', () => {
    const sun = (extractBlocks(css, new RegExp('[.]juya-scene-sun [{]')).find((b) => b.includes('mask-image')) ?? '')
    expect(decl(sun, 'width')).toBe('min(52vh, 480px)')
    const mask = decl(sun, '-webkit-mask-image')
    const bands = (mask.match(/#000/g) ?? []).length
    expect(bands, '条纹数量决定落日的识别度').toBe(10)
  })

  it('④ 夜空渐变与扫描线挂在场景层（随内容固定），不在内容根上', () => {
    const scene = synthRule('.juya-scene')
    expect(scene, 'synthwave 场景层规则必须存在').not.toBe('')
    expect(decl(scene, 'background-image')).toContain('linear-gradient(180deg')
    expect(decl(scene, 'background-image')).toContain('#24103f')
    expect(decl(scene, 'background-image')).toContain('#ff8a4c')
    expect(decl(scene, 'background-image'), '扫描线 1px 线 / 3px 间隔').toContain('0 1px, transparent 1px 4px')
    expect(decl(scene, 'background-image'), '扫描线透明度 0.10').toContain('rgba(0, 0, 0, 0.1)')
  })

  it('⑤ 窗口不可见时暂停落日与网格（此前只有 nocturne 在暂停清单里）', () => {
    expect(css, '落日需进入暂停清单').toContain(
      "[data-app-hidden] [data-juya-variant='synthwave-dark'].jysynth .juya-scene-sun {"
    )
    // #44：网格动画载体已迁到纹理层伪元素，暂停必须指向 ::after（父层没有动画可暂停）
    expect(css, '网格需进入暂停清单').toContain(
      "[data-app-hidden] [data-juya-variant='synthwave-dark'].jysynth .juya-scene-grid-persp::after {"
    )
    const sunPause = extractBlock(css, new RegExp('[.]juya-scene-sun [{]'))
    expect(decl(sunPause, 'animation-play-state')).toBe('paused')
    const gridPause = ruleBySelector(
      css,
      "[data-app-hidden] [data-juya-variant='synthwave-dark'].jysynth .juya-scene-grid-persp::after"
    )
    expect(decl(gridPause, 'animation-play-state')).toBe('paused')
  })
})

describe('synthwave 字体守卫（2026-10-22，#37）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：字体规则与两条回退必须落在此区间，
   *  否则「回退限定在 synthwave 作用域」只是选择器上的字面承诺。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 变体块内某 token 的完整右值 */
  const tok = (block: string, name: string): string =>
    block.match(new RegExp(`${name}:\\s*([^;}]+)`))?.[1]?.trim() ?? ''

  /** 段内 `.jysynth .juya-masthead h1` 规则块 */
  const masthead = (src: string): string =>
    extractBlock(src, /(?:^|\n)\.jysynth \.juya-masthead h1 \{/)

  it('① 暗侧变体补两条字体 token：标题落黑体栈，刊头落等宽栈', () => {
    const block = variantBlock('synthwave-dark')
    expect(tok(block, '--jy-font-heading'), '标题字族').toBe(
      "'Noto Sans SC', 'Microsoft YaHei', sans-serif"
    )
    expect(tok(block, '--jy-font-masthead'), '刊头字族').toBe(
      "'JetBrains Mono', 'Consolas', 'Noto Sans SC', sans-serif"
    )
  })

  it('② 刊头标题 28px、字距 0.02em、消费刊头字体 token', () => {
    const rule = masthead(synthSection())
    expect(rule, 'synthwave 刊头标题规则必须存在').not.toBe('')
    expect(decl(rule, 'font-size')).toBe('28px')
    expect(decl(rule, 'letter-spacing')).toBe('0.02em')
    expect(decl(rule, 'font-family'), '刊头走独立字族，不退到标题 token').toContain(
      'var(--jy-font-masthead'
    )
  })

  it('③ 保留 heading→accent 横向渐变（1px 描边改由分变体规则承担，见 ⑦）', () => {
    const rule = masthead(synthSection())
    const fill = decl(rule, 'background-image') || decl(rule, 'background')
    expect(fill, '渐变填充').toContain('linear-gradient(90deg')
    expect(fill, '渐变起点为标题色').toContain('var(--jy-heading)')
    expect(fill, '渐变终点为强调色').toContain('var(--jy-accent)')
    expect(decl(rule, 'background-clip'), '文字裁切').toBe('text')
    expect(decl(rule, '-webkit-text-stroke'), '基础规则不得再写单色描边').toBe('')
  })

  it('④ 不做任何倾斜或斜体（中文 skew 会让笔画失真）', () => {
    const rule = masthead(synthSection())
    expect(decl(rule, 'transform')).not.toContain('skew')
    expect(decl(rule, 'font-style')).not.toBe('italic')
    expect(synthSection(), '段内不得出现斜体声明').not.toMatch(/font-style:\s*italic/)
  })

  it('⑤ 不支持 background-clip:text 的引擎退回实色标题，且只在 synthwave 作用域', () => {
    const blocks = extractBlocks(synthSection(), /@supports not \(background-clip: text\) \{/)
    expect(blocks.length, '段内恰有一条 @supports 回退').toBe(1)
    const block = blocks[0]
    expect(block, '回退须限定在 .jysynth 作用域').toContain('.jysynth .juya-masthead h1')
    expect(decl(block, 'background'), '去掉渐变').toBe('none')
    expect(decl(block, 'color'), '退回实色标题').toBe('var(--jy-heading)')
  })

  it('⑥ 高对比模式退回系统色，不留透明字', () => {
    const blocks = extractBlocks(synthSection(), /@media \(forced-colors: active\) \{/)
    expect(blocks.length, '段内恰有一条 forced-colors 回退').toBe(1)
    const block = blocks[0]
    expect(block, '回退须限定在 .jysynth 作用域').toContain('.jysynth .juya-masthead h1')
    expect(decl(block, 'background'), '去掉渐变').toBe('none')
    expect(decl(block, 'color'), '退回系统前景色').toBe('CanvasText')
  })

  it('⑦ 1px 描边分亮/暗两套，且各自与 --jy-heading 同源（#34 review）', () => {
    /** `1px rgba(r, g, b, a)` → { rgb, alpha } */
    const stroke = (value: string): { rgb: number; alpha: number } => {
      const m = value.match(/^1px\s+rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/)
      if (!m) throw new Error(`不是 1px rgba() 描边：${value}`)
      return {
        rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
        alpha: m[4] === undefined ? 1 : Number(m[4])
      }
    }
    const strokeRule = (variant: string): string =>
      extractBlock(
        synthSection(),
        new RegExp(
          `(?:^|\\n)\\[data-juya-variant='${variant}'\\]\\.jysynth \\.juya-masthead h1 \\{`
        )
      )
    // 亮暗各一条，且都写在复合形态选择器上（带空格的后代形式永不匹配）
    const rules = [...synthSection().matchAll(/(?:^|\n)([^\n{}]*\.juya-masthead h1[^\n{}]*)\{([^}]*)\}/g)].map(
      (m) => ({ selector: m[1].trim(), block: m[2] })
    )
    const withStroke = rules.filter((r) => decl(r.block, '-webkit-text-stroke') !== '')
    expect(withStroke.map((r) => r.selector).sort()).toEqual(
      [
        "[data-juya-variant='synthwave-dark'].jysynth .juya-masthead h1",
        "[data-juya-variant='synthwave-light'].jysynth .juya-masthead h1"
      ].sort()
    )

    for (const [variant, alpha] of [
      ['synthwave-dark', 0.45],
      ['synthwave-light', 0.28]
    ] as const) {
      const rule = strokeRule(variant)
      expect(rule, `${variant} 描边规则必须存在`).not.toBe('')
      const s = stroke(decl(rule, '-webkit-text-stroke'))
      expect(s.rgb, `${variant} 描边 RGB 须与 --jy-heading 同源`).toBe(
        tokenHex(variantBlock(variant), '--jy-heading')
      )
      expect(s.alpha, `${variant} 描边 alpha`).toBe(alpha)
    }
    // 暗侧近白紫（#ffe6ff）压在白卡上等于没有描边：两色必须真的不同源
    expect(
      tokenHex(variantBlock('synthwave-dark'), '--jy-heading'),
      '亮暗标题色必须不同，描边才可能分变体'
    ).not.toBe(tokenHex(variantBlock('synthwave-light'), '--jy-heading'))
  })
})

describe('synthwave 链接箭头守卫（2026-10-22，#38）', () => {
  /** 全文件所有 `.juya-links a::after` 规则（选择器与块体成对）；选择器限单行（本仓库书写约定）。 */
  const arrowRules = [...css.matchAll(/(?:^|\n)([^\n{}]*\.juya-links a::after[^\n{}]*)\{([^}]*)\}/g)].map((m) => ({
    selector: m[1].trim(),
    block: m[2]
  }))

  it('① 基础层文本箭头保留（未传图标的七个风格观感不变）', () => {
    const base = arrowRules.find((r) => r.selector === '.juya-links a::after')
    expect(base, '基础 ::after 箭头规则必须存在').toBeTruthy()
    expect(decl(base!.block, 'content')).toContain('↗')
  })

  it('② synthwave 亮/暗双侧在作用域内关闭基础文本箭头，避免与 SVG 并存', () => {
    for (const variant of ['synthwave-light', 'synthwave-dark']) {
      const selector = `[data-juya-variant='${variant}'].jysynth .juya-links a::after`
      const rule = arrowRules.find((r) => r.selector === selector)
      expect(rule, `${variant} 必须关闭基础文本箭头`).toBeTruthy()
      expect(decl(rule!.block, 'content')).toBe('none')
    }
  })

  it('③ 关闭文本箭头的规则不外溢到其它变体', () => {
    const nulled = arrowRules.filter((r) => /^(none|normal)$/.test(decl(r.block, 'content')))
    for (const rule of nulled) {
      expect(rule.selector, '置空箭头必须限定在 synthwave 作用域').toContain(
        "[data-juya-variant='synthwave-"
      )
    }
    expect(nulled.length, '亮暗两侧各一条').toBe(2)
  })
})

describe('synthwave 暗侧卡面守卫（2026-10-22，#39）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：卡面规则必须落在此区间，
   *  否则「只改 synthwave」只是选择器上的字面承诺，其它七个风格随时被顺手波及。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 段内首条匹配 opener 的规则块（opener 自带 `{`，与 #36 组同一写法） */
  const synthRule = (opener: RegExp): string => extractBlock(synthSection(), opener)

  /** 变体块内某 token 的完整右值 */
  const tok = (block: string, name: string): string =>
    block.match(new RegExp(`${name}:\\s*([^;}]+)`))?.[1]?.trim() ?? ''

  /** `rgba(r, g, b, a)` / `rgb(r, g, b)` → `{ rgb, alpha }`（tokenHex 读不了 rgba，故自行解析） */
  const rgba = (value: string): { rgb: number; alpha: number } => {
    const m = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/)
    if (!m) throw new Error(`不是 rgb()/rgba() 字面量：${value}`)
    return {
      rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
      alpha: m[4] === undefined ? 1 : Number(m[4])
    }
  }

  /** 落日最亮处 #ff9a3c（场景渐变 88% 停靠的 #ff8a4c 与其下沉到地平线前的峰）。
   *  0.62 卡面压在这里时合成底最亮，是次要文字的最不利场景。 */
  const SUN_PEAK = 0xff9a3c

  it('① 暗侧卡面 = rgba(20, 8, 38, 0.62)', () => {
    const card = rgba(tok(variantBlock('synthwave-dark'), '--jy-card'))
    expect(card.rgb, '卡面底色').toBe(0x140826)
    expect(card.alpha, '卡面 alpha 决定毛玻璃强度与文字对比').toBe(0.62)
  })

  it('② 刊头与条目：blur(18px) saturate(1.15)', () => {
    const rule = synthRule(/(?:^|\n)\.jysynth \.juya-entry,/)
    expect(rule, '刊头 + 条目共用一条卡面规则').not.toBe('')
    expect(rule, '刊头必须与条目同一套外观').toContain('.jysynth .juya-masthead')
    expect(decl(rule, 'backdrop-filter')).toBe('blur(18px) saturate(1.15)')
  })

  it('③ 订阅页条目同强度毛玻璃', () => {
    const rule = synthRule(/(?:^|\n)\.jysynth \.juya-feed-item \{/)
    expect(rule, '订阅页条目规则必须存在').not.toBe('')
    expect(decl(rule, 'backdrop-filter')).toBe('blur(18px) saturate(1.15)')
  })

  it('④ 概览底板与卡片同源：四项声明 + 同强度毛玻璃，且不动条目字号/行高', () => {
    const rule = synthRule(/(?:^|\n)\.jysynth \.juya-overview \{/)
    expect(rule, '概览底板规则必须存在').not.toBe('')
    expect(decl(rule, 'background')).toBe('var(--jy-card)')
    expect(decl(rule, 'border')).toBe('1px solid var(--jy-border)')
    expect(decl(rule, 'border-radius')).toBe('var(--jy-radius)')
    expect(decl(rule, 'padding')).toBe('12px 16px')
    expect(decl(rule, 'backdrop-filter'), '与卡片同强度').toBe('blur(18px) saturate(1.15)')
    expect(decl(rule, 'font-size'), '概览条目字号由基类决定').toBe('')
    expect(decl(rule, 'line-height'), '概览条目行高由基类决定').toBe('')
  })

  it('⑤ 配图：1px 品红描边走 token，并降饱和到 0.92', () => {
    const rule = synthRule(/(?:^|\n)\.jysynth \.juya-media img \{/)
    expect(rule, '配图规则必须存在').not.toBe('')
    const border = decl(rule, 'border')
    expect(border, '描边宽度').toContain('1px')
    expect(border, '描边走 token，不写死新色值').toContain('var(--jy-')
    expect(decl(rule, 'filter')).toBe('saturate(0.92)')
  })

  it('⑥ 悬停取消基础层的 −2px 上浮，只保留加深的外发光', () => {
    const rule = synthRule(/(?:^|\n)\.jysynth \.juya-feed-item:hover \{/)
    expect(rule, '悬停规则必须存在').not.toBe('')
    expect(decl(rule, 'transform')).toBe('none')
    expect(decl(rule, 'box-shadow'), '外发光需比常态更深').toContain('22px')
  })

  it('⑦ 实算：0.62 卡面压在落日最亮处的合成底上，次要文字 ≥ 4.5', () => {
    const block = variantBlock('synthwave-dark')
    const card = rgba(tok(block, '--jy-card'))
    const base = alphaOver(card.rgb, card.alpha, SUN_PEAK)
    expect(base, '合成底应落在 rgb(109, 63, 46) 附近').toEqual(0x6d3f2e)
    expect(contrast(tokenHex(block, '--jy-muted'), base), '次要文字 / 最不利合成底').toBeGreaterThanOrEqual(
      4.5
    )
  })
})

describe('synthwave 订阅页场景守卫（2026-10-22，#40）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：订阅页场景补偿规则必须落在此区间。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 段内订阅页网格补偿规则 */
  const feedGrid = (): string =>
    extractBlock(synthSection(), /(?:^|\n)\.jysynth:has\(> \.juya-feed\) \.juya-scene-grid-persp \{/)

  /** 全文件所有 `.juya-scene-grid-persp` 规则（选择器与块体成对），用于确认覆盖不外溢。 */
  const gridRules = [...css.matchAll(/(?:^|\n)([^\n{}]*\.juya-scene-grid-persp[^\n{}]*)\{([^}]*)\}/g)].map(
    (m) => ({ selector: m[1].trim(), block: m[2] })
  )

  it('① 订阅页把网格底边补到可视区下缘：只有 .jysynth + :has(> .juya-feed) 作用域内的一条规则', () => {
    const rule = feedGrid()
    expect(rule, '订阅页网格补偿规则必须存在，且落在蒸汽梦核式段内').not.toBe('')
    expect(decl(rule, 'bottom'), '订阅页 chrome 80px + 8px 余量').toBe('88px')
  })

  it('② 网格底边覆盖只出现在 .jysynth 作用域内，共享网格规则仍为 136px', () => {
    const withBottom = gridRules.filter((r) => decl(r.block, 'bottom') !== '')
    expect(withBottom.map((r) => r.selector).sort()).toEqual(
      ['.juya-scene-grid.juya-scene-grid-persp', '.jysynth:has(> .juya-feed) .juya-scene-grid-persp'].sort()
    )
    const shared = withBottom.find((r) => r.selector === '.juya-scene-grid.juya-scene-grid-persp')!
    expect(decl(shared.block, 'bottom'), '共享规则的阅读页补偿值不得改动').toBe('136px')
    for (const rule of withBottom) {
      if (rule.selector === '.juya-scene-grid.juya-scene-grid-persp') continue
      expect(rule.selector, '订阅页补偿必须限定在 .jysynth 作用域').toContain('.jysynth')
    }
  })
})

describe('synthwave 亮侧守卫（2026-10-22，#41）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：亮侧规则必须落在此区间，
   *  否则「只改 synthwave」只是选择器上的字面承诺。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 变体块内某 token 的完整右值 */
  const tok = (block: string, name: string): string =>
    block.match(new RegExp(`${name}:\\s*([^;}]+)`))?.[1]?.trim() ?? ''

  /** `rgba(r, g, b, a)` / `rgb(r, g, b)` → `{ rgb, alpha }`（tokenHex 读不了 rgba） */
  const rgba = (value: string): { rgb: number; alpha: number } => {
    const m = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/)
    if (!m) throw new Error(`不是 rgb()/rgba() 字面量：${value}`)
    return {
      rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
      alpha: m[4] === undefined ? 1 : Number(m[4])
    }
  }

  /** 亮侧场景最亮停靠 #ffd6e8（0%）与最深停靠 #ffb27a（82%）：0.62 白卡压在其上的两种合成底。 */
  const SKY_TOP = 0xffd6e8
  const SKY_DEEP = 0xffb27a
  /** 亮侧地面（#41）：共享网格面的 #170a2a 是暗侧地面，亮侧在段内覆盖为浅粉，
   *  否则卡片压在网格区时合成底变 #a7a2ae、次要文字掉到 2.78。 */
  const GROUND = 0xffcadb

  it('① 亮侧 token：洋红橙日间版取代旧淡紫（底/卡/边/字/强调/导语/场景）', () => {
    expect(synthSection(), '亮侧变体块必须落在蒸汽梦核式段内').toContain(
      "[data-juya-variant='synthwave-light'] {"
    )
    const block = variantBlock('synthwave-light')
    expect(block, '亮侧变体块必须存在').not.toBe('')
    // 场景会覆盖底色，--jy-bg 只是兜底（加载瞬间 / 无场景时）
    expect(tok(block, '--jy-bg'), '兜底底色').toBe('#ffe6cc')
    const card = rgba(tok(block, '--jy-card'))
    expect(card.rgb, '亮侧卡面为白').toBe(0xffffff)
    expect(card.alpha, '亮侧卡面与暗侧同 alpha（0.62 毛玻璃）').toBe(0.62)
    expect(tok(block, '--jy-border')).toBe('rgba(224, 0, 110, 0.30)')
    expect(tok(block, '--jy-heading')).toBe('#4a0736')
    expect(tok(block, '--jy-text')).toBe('#3d0a2c')
    expect(tok(block, '--jy-muted')).toBe('#8c3f6a')
    expect(tok(block, '--jy-accent')).toBe('#e0006e')
    expect(tok(block, '--jy-on-accent')).toBe('#ffffff')
    expect(tok(block, '--jy-link')).toBe('#b0005a')
    expect(tok(block, '--jy-lead-bg')).toBe('rgba(224, 0, 110, 0.12)')
    expect(tok(block, '--jy-focus'), '焦点环与暗侧同值').toBe('#7c4dff')
    expect(tok(block, '--jy-radius'), '圆角统一 16px').toBe('16px')
    // 字体 token 两侧同值：亮侧不再退到兜底栈
    expect(tok(block, '--jy-font-heading')).toBe("'Noto Sans SC', 'Microsoft YaHei', sans-serif")
    expect(tok(block, '--jy-font-masthead')).toBe(
      "'JetBrains Mono', 'Consolas', 'Noto Sans SC', sans-serif"
    )
    // 场景 token：日轮黄 → 品红，网格线比暗侧淡（0.55 → 0.35）
    expect(tok(block, '--jy-scene-sun-1')).toBe('#fff04d')
    expect(tok(block, '--jy-scene-sun-2')).toBe('#ff2d95')
    expect(tok(block, '--jy-scene-grid-line')).toBe('rgba(255, 45, 149, 0.35)')
    expect(tok(block, '--jy-scene-horizon')).toBe('rgba(255, 120, 60, 0.85)')
  })

  it('② 日间天空四段渐变 + 更淡的扫描线，规则限定在亮侧作用域', () => {
    const scene = extractBlock(
      synthSection(),
      /(?:^|\n)\[data-juya-variant='synthwave-light'\]\.jysynth \.juya-scene \{/
    )
    expect(scene, '亮侧场景层规则必须存在').not.toBe('')
    const bg = decl(scene, 'background-image')
    for (const stop of ['#ffd6e8', '#ffc4d8', '#ffb27a', '#ffe6cc']) {
      expect(bg, `渐变停靠 ${stop}`).toContain(stop)
    }
    expect(bg, '顶部 0% → 底部 100% 的垂直渐变').toContain('linear-gradient(180deg')
    expect(bg, '扫描线比暗侧更淡（0.06 vs 0.10）').toContain(
      'rgba(0, 0, 0, 0.06) 0 1px, transparent 1px 4px'
    )
    // 场景层规则只允许亮/暗两条：亮侧不得写成无变体限定的裸 .juya-scene（会在暗侧/其它风格上叠加）
    const sceneRules = [...css.matchAll(/(?:^|\n)([^\n{}]*\.jysynth \.juya-scene)\s*\{/g)].map((m) =>
      m[1].trim()
    )
    expect(sceneRules.sort()).toEqual(
      [
        "[data-juya-variant='synthwave-dark'].jysynth .juya-scene",
        "[data-juya-variant='synthwave-light'].jysynth .juya-scene"
      ].sort()
    )
  })

  it('③ 亮侧落日与网格也纳入「窗口不可见时暂停」，暂停规则不落到无变体限定的选择器上', () => {
    // #44：网格的动画载体是纹理层伪元素，暂停选择器必须带 ::after
    for (const [name, selector] of [
      [
        '落日',
        "[data-app-hidden] [data-juya-variant='synthwave-light'].jysynth .juya-scene-sun"
      ],
      [
        '网格',
        "[data-app-hidden] [data-juya-variant='synthwave-light'].jysynth .juya-scene-grid-persp::after"
      ]
    ] as const) {
      expect(css, `${name}需进入亮侧暂停清单`).toContain(`${selector} {`)
      const rule = ruleBySelector(css, selector)
      expect(decl(rule, 'animation-play-state'), `${name}在窗口不可见时暂停`).toBe('paused')
    }
    // 亮暗两侧各两条，共四条；每条都必须带变体限定（裸选择器会波及 y2k / nocturne 的动画载体）
    const pauseRules = [
      ...css.matchAll(/(?:^|\n)([^\n{}]*\[data-app-hidden\][^\n{}]*\.juya-scene-(?:sun|grid-persp)[^\n{}]*)\{([^}]*)\}/g)
    ].map((m) => m[1].trim())
    expect(pauseRules, '落日与网格各两条（亮/暗）').toHaveLength(4)
    for (const selector of pauseRules) {
      expect(selector, '暂停规则必须限定在具体变体').toMatch(
        /\[data-juya-variant='synthwave-(light|dark)'\]/
      )
    }
  })

  it('④ 实算：0.62 白卡叠天空顶与亮侧地面两种合成底，正文/次要/链接 ≥ 4.5，accent ≥ 3（非文本件）', () => {
    const block = variantBlock('synthwave-light')
    const card = rgba(tok(block, '--jy-card'))
    // 亮侧卡片实际压过的两种底：天空顶 #ffd6e8，以及地面（已改浅色 #ffcadb）——
    // 后者此前是共享的 #170a2a，合成底 #a7a2ae 上次要文字只有 2.78（#41 修掉的那条）。
    const bases = [
      { name: '天空顶 #ffd6e8', color: SKY_TOP, expect: 0xffeff6 },
      { name: '地面 #ffcadb', color: GROUND, expect: 0xffebf1 }
    ]
    for (const b of bases) {
      const base = alphaOver(card.rgb, card.alpha, b.color)
      expect(base, `${b.name} 的合成底`).toBe(b.expect)
      expect(contrast(tokenHex(block, '--jy-heading'), base), `标题 / ${b.name}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokenHex(block, '--jy-text'), base), `正文 / ${b.name}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokenHex(block, '--jy-muted'), base), `次要文字 / ${b.name}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokenHex(block, '--jy-link'), base), `链接 / ${b.name}`).toBeGreaterThanOrEqual(4.5)
      // accent #e0006e 在亮侧的用途全为非文本件（1px 边框、栏目条、徽章底、滚动条 thumb）与
      // 28px 粗体刊头渐变的末端 —— 分别按非文本 3:1 / 大字 3:1 的门槛。
      // 若将来把 accent 用作小字号正文，本断言须收紧到 4.5（届时需换更深的品红）。
      expect(contrast(tokenHex(block, '--jy-accent'), base), `accent / ${b.name}（非文本件）`).toBeGreaterThanOrEqual(3)
    }

    // 天空最深的一段（#ffb27a 82%）合成底更暗：正文与次要文字仍须过 AA
    const deep = alphaOver(card.rgb, card.alpha, SKY_DEEP)
    expect(deep, '合成底应落在 #ffe2cc').toBe(0xffe2cc)
    expect(contrast(tokenHex(block, '--jy-text'), deep), '正文 / 天空最深段').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokenHex(block, '--jy-muted'), deep), '次要文字 / 天空最深段').toBeGreaterThanOrEqual(4.5)
  })

  it('⑤ 亮侧地面改浅色：只覆盖 background-color 且限定亮侧作用域，共享地面与暗侧仍为 #170a2a', () => {
    const lightGround = extractBlock(
      synthSection(),
      /(?:^|\n)\[data-juya-variant='synthwave-light'\]\.jysynth \.juya-scene-grid-persp \{/
    )
    expect(lightGround, '亮侧地面覆盖规则必须存在，且落在蒸汽梦核式段内').not.toBe('')
    expect(decl(lightGround, 'background-color'), '亮侧地面色').toBe('#ffcadb')
    // 只改颜色：几何（bottom / height / transform）仍归共享规则与 #40 的订阅页补偿
    for (const prop of ['bottom', 'height', 'transform', 'background-image']) {
      expect(decl(lightGround, prop), `地面色覆盖不得顺手改 ${prop}`).toBe('')
    }

    // 共享规则（暗侧地面）仍是 #170a2a —— 亮侧覆盖不得上移到裸选择器
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-grid\.juya-scene-grid-persp \{/)
    expect(decl(shared, 'background-color'), '暗侧地面维持现状').toBe('#170a2a')

    // 全文件只有两条规则给网格平面设地面色：共享一条，亮侧一条
    const groundRules = [
      ...css.matchAll(/(?:^|\n)([^\n{}]*\.juya-scene-grid-persp[^\n{}]*)\s*\{([^}]*)\}/g)
    ]
      .map((m) => ({ selector: m[1].trim(), block: m[2] }))
      .filter((r) => decl(r.block, 'background-color') !== '')
    expect(groundRules.map((r) => r.selector).sort()).toEqual(
      [
        '.juya-scene-grid.juya-scene-grid-persp',
        "[data-juya-variant='synthwave-light'].jysynth .juya-scene-grid-persp"
      ].sort()
    )
  })
})

describe('synthwave 网格合成层守卫（2026-10-22，#44）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：网格规则必须落在此区间。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 剥注释后的段内代码：注释里叙述旧实现（background-position）不算实现 */
  const code = (): string => synthSection().replace(/\/\*[\s\S]*?\*\//g, '')

  /** 父层：几何 / mask / 地面底色 */
  const plane = (): string =>
    extractBlock(css, /(?:^|\n)\.juya-scene-grid\.juya-scene-grid-persp \{/)

  /** 纹理层：周期网格 + 位移动画 */
  const texture = (): string =>
    extractBlock(css, /(?:^|\n)\.juya-scene-grid\.juya-scene-grid-persp::after \{/)

  it('① 父层不再承担动画：无 animation / will-change / 背景纹理', () => {
    expect(plane(), '父层规则必须存在').not.toBe('')
    expect(decl(plane(), 'animation'), '父层动画须迁到纹理层').toBe('')
    expect(decl(plane(), 'will-change'), '父层不得再声明 will-change').toBe('')
    // 网格作用域的规则一律不得再碰 background-position（段内的 dust 是另一个预设，不在本条范围）
    const gridBg = [...code().matchAll(/([^{}]*\.juya-scene-grid[^{}]*)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /background-position/.test(body))
      .map(([, selector]) => selector.trim())
    expect(gridBg, '网格规则不得再用 background-position 做动画').toEqual([])
    // 基础 .juya-scene-grid（y2k 地平网格）自带 background-image；父层不显式清空会漏出
    // 那套 1px / 44px 纹理，与纹理层叠加成双网格（实施时实测到过，故立此守卫）
    expect(decl(plane(), 'background-image'), '基础网格纹理必须显式清掉').toBe('none')
    // 几何 / mask / 地面底色仍归父层
    expect(decl(plane(), 'height')).toBe('95vh')
    expect(decl(plane(), 'bottom')).toBe('136px')
    expect(decl(plane(), 'background-color')).toBe('#170a2a')
    expect(decl(plane(), 'mask-image')).toContain('linear-gradient(180deg')
  })

  it('② 纹理层：多留一个周期的高度、两条渐变，位移全程不露底', () => {
    const t = texture()
    expect(t, '纹理层规则必须存在').not.toBe('')
    expect(decl(t, 'position')).toBe('absolute')
    expect(decl(t, 'top'), '整体上移一个周期').toBe('-56px')
    expect(decl(t, 'height'), '高度多一个周期，translateY 到 56px 时底边仍有料').toBe(
      'calc(100% + 56px)'
    )
    expect(decl(t, 'left')).toBe('0')
    expect(decl(t, 'right')).toBe('0')
    const bg = decl(t, 'background-image')
    expect(bg, '竖线周期 72px').toContain('repeating-linear-gradient(90deg')
    expect(bg, '横线周期 56px').toContain('repeating-linear-gradient(0deg')
    expect(bg.match(/72px/g), '竖线周期只出现一次').toHaveLength(1)
    expect(bg.match(/56px/g), '横线周期只出现一次').toHaveLength(1)
    expect(bg, '线色走变体 token（亮侧 0.35 / 暗侧 0.55）').toContain('var(--jy-scene-grid-line)')
  })

  it('③ 关键帧只动 transform、周期 56px / 3.2s linear infinite，will-change 挂在纹理层', () => {
    const t = texture()
    expect(decl(t, 'animation')).toBe('jy-grid-scroll 3.2s linear infinite')
    expect(decl(t, 'will-change'), 'will-change 必须在纹理层').toBe('transform')
    const kf = extractBlock(css, /(?:^|\n)@keyframes jy-grid-scroll \{/)
    expect(kf, '网格关键帧必须存在').not.toBe('')
    expect(kf, '关键帧不得再动 background-position').not.toContain('background-position')
    const decls = [...kf.matchAll(/([a-z-]+)\s*:\s*([^;}]+)/g)].map(([, p, v]) => [p, v.trim()] as const)
    expect(decls.map(([p]) => p), '关键帧只允许 transform').toEqual(['transform', 'transform'])
    expect(decls[0]![1]).toBe('translateY(0)')
    expect(decls[1]![1], '位移量 = 横向网格周期').toBe('translateY(56px)')
  })

  it('④ 地平线 ::before 仍压在纹理层之上', () => {
    const before = extractBlock(css, /(?:^|\n)\.juya-scene-grid-persp::before \{/)
    expect(before, '地平线伪元素必须存在').not.toBe('')
    const z = (block: string): number => Number.parseInt(decl(block, 'z-index'), 10)
    expect(Number.isNaN(z(before)), '地平线必须显式声明 z-index').toBe(false)
    expect(Number.isNaN(z(texture())), '纹理层必须显式声明 z-index').toBe(false)
    expect(z(before), '纹理层伪元素在树序上靠后，只能靠 z-index 让地平线压住它').toBeGreaterThan(
      z(texture())
    )
  })

  it('⑤ 不可见暂停与 reduced-motion 也指向纹理层（父层已无动画可暂停）', () => {
    for (const variant of ['synthwave-dark', 'synthwave-light']) {
      const selector = `[data-app-hidden] [data-juya-variant='${variant}'].jysynth .juya-scene-grid-persp::after`
      const rule = ruleBySelector(css, selector)
      expect(rule, `${variant} 的网格暂停规则必须选中纹理层`).not.toBe('')
      expect(decl(rule, 'animation-play-state')).toBe('paused')
    }
    const rm = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/).find((b) =>
      b.includes('.juya-scene-sun')
    )
    expect(rm, '场景 reduced-motion 块必须存在').toBeTruthy()
    expect(rm, '网格静止必须选中纹理层').toContain(
      '.juya-scene-grid.juya-scene-grid-persp::after'
    )
  })
})

describe('synthwave 暗侧调色板守卫（2026-10-22，#34 review）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：调色板规则必须落在此区间，
   *  否则「只改 synthwave」只是选择器上的字面承诺。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  /** 变体块内某 token 的完整右值 */
  const tok = (block: string, name: string): string =>
    block.match(new RegExp(`${name}:\\s*([^;}]+)`))?.[1]?.trim() ?? ''

  /** `rgba(r, g, b, a)` / `rgb(r, g, b)` → `{ rgb, alpha }` */
  const rgba = (value: string): { rgb: number; alpha: number } => {
    const m = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/)
    if (!m) throw new Error(`不是 rgb()/rgba() 字面量：${value}`)
    return {
      rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]),
      alpha: m[4] === undefined ? 1 : Number(m[4])
    }
  }

  /** 段内首条匹配 opener 的规则块 */
  const synthRule = (opener: RegExp): string => extractBlock(synthSection(), opener)

  it('① 暗侧 token 与 SPEC「卡片与文字」逐项对齐（梦核紫残留清零）', () => {
    const block = variantBlock('synthwave-dark')
    expect(block, '暗侧变体块必须存在').not.toBe('')
    expect(tok(block, '--jy-heading'), '标题').toBe('#ffe6ff')
    expect(tok(block, '--jy-text'), '正文').toBe('#f0dcff')
    expect(tok(block, '--jy-muted'), '次要文字（#39 上调值，4.72 仍成立）').toBe('#c9b7e0')
    expect(tok(block, '--jy-accent'), '强调色').toBe('#ff2d95')
    expect(tok(block, '--jy-on-accent'), 'accent 上文字').toBe('#1a0010')
    expect(tok(block, '--jy-link'), '链接').toBe('#ff8ad0')
    expect(tok(block, '--jy-lead-bg'), '导语底色 = accent 12%').toBe('rgba(255, 45, 149, 0.12)')
    expect(tok(block, '--jy-radius')).toBe('16px')
    expect(tok(block, '--jy-bg')).toBe('#0b0918')
    const card = rgba(tok(block, '--jy-card'))
    expect(card.rgb, '卡面底色（#39 定值，不动）').toBe(0x140826)
    expect(card.alpha).toBe(0.62)
    // 边框与导语底色必须与 accent 同色相：换个紫就会立刻和新调色板异色
    const accent = tokenHex(block, '--jy-accent')
    expect(rgba(tok(block, '--jy-border')).rgb, '边框与 accent 同色相').toBe(accent)
    expect(rgba(tok(block, '--jy-border')).alpha, '边框 1px 半透明').toBe(0.32)
    expect(rgba(tok(block, '--jy-lead-bg')).rgb, '导语底色与 accent 同色相').toBe(accent)
  })

  it('② 焦点色刻意未随迁移改动（SPEC 未规定，属待裁决的设计决策）', () => {
    // 锁死「不要顺手改」：改它需要单独裁决，不属于本轮 review 修复
    expect(tok(variantBlock('synthwave-dark'), '--jy-focus')).toBe('#b89aff')
    expect(tok(variantBlock('synthwave-light'), '--jy-focus')).toBe('#7c4dff')
  })

  it('③ 段内不再有梦核紫字面值（外发光 / 边框 / 链接一起迁移）', () => {
    const section = synthSection()
    for (const purple of [
      '#8f63ff',
      '#c3a9ff',
      '#e6dcff',
      'rgba(124, 92, 255',
      'rgba(158, 132, 255',
      'rgba(143, 99, 255'
    ]) {
      expect(section, `段内不得残留 ${purple}`).not.toContain(purple)
    }
  })

  it('④ 三处外发光字面色为品红，悬停只加深（0.12 → 0.28）', () => {
    // 取色来源：暗侧 --jy-accent #ff2d95（亮侧 #e0006e 同色相）；两条共享规则故字面值统一
    const cards = synthRule(/(?:^|\n)\.jysynth \.juya-entry,/)
    expect(decl(cards, 'box-shadow')).toBe('0 0 18px rgba(255, 45, 149, 0.12)')
    const feedItem = synthRule(/(?:^|\n)\.jysynth \.juya-feed-item \{/)
    expect(decl(feedItem, 'box-shadow')).toBe('0 0 14px rgba(255, 45, 149, 0.12)')
    const hover = synthRule(/(?:^|\n)\.jysynth \.juya-feed-item:hover \{/)
    const shadow = rgba(decl(hover, 'box-shadow').replace(/^0 0 22px\s+/, ''))
    expect(shadow.rgb, '悬停发光与常态同色相').toBe(0xff2d95)
    expect(shadow.alpha, '悬停加深').toBe(0.28)
  })

  it('⑤ 悬停补上「边框亮度」：border-color 走分变体 token，alpha 由 .32/.30 提到 .55', () => {
    const hover = synthRule(/(?:^|\n)\.jysynth \.juya-feed-item:hover \{/)
    expect(decl(hover, 'transform'), '仍不上浮').toBe('none')
    expect(decl(hover, 'border-color'), '边框提亮走 token，不写死字面色').toBe(
      'var(--jy-border-hover)'
    )
    for (const [variant, accent, base] of [
      ['synthwave-dark', 0xff2d95, 0.32],
      ['synthwave-light', 0xe0006e, 0.3]
    ] as const) {
      const block = variantBlock(variant)
      const normal = rgba(tok(block, '--jy-border'))
      const hoverB = rgba(tok(block, '--jy-border-hover'))
      expect(normal.rgb, `${variant} 常态边框与 accent 同色相`).toBe(accent)
      expect(normal.alpha, `${variant} 常态边框 alpha`).toBe(base)
      expect(hoverB.rgb, `${variant} 悬停边框同色相`).toBe(accent)
      expect(hoverB.alpha, `${variant} 悬停边框提亮`).toBe(0.55)
      expect(hoverB.alpha, `${variant} 悬停只提亮，不得反向变淡`).toBeGreaterThan(normal.alpha)
    }
  })

  it('⑥ 落日三色（#ffe14d → #ff9a3c → #ff2d95）：中段色站补在共享径向渐变里', () => {
    const sun = extractBlock(css, /(?:^|\n)\.juya-scene-sun \{/)
    expect(sun, '落日规则必须存在').not.toBe('')
    const bg = decl(sun, 'background').replace(/\s+/g, ' ')
    expect(bg, '三站按黄 → 橙 → 品红排列').toContain(
      'var(--jy-scene-sun-1) 0%, var(--jy-scene-sun-mid) 34%, var(--jy-scene-sun-2) 62%'
    )
    // 两侧 token 与 SPEC 色带一致；中段亮暗同值（日间版只把最高光调亮）
    expect(tok(variantBlock('synthwave-dark'), '--jy-scene-sun-1')).toBe('#ffe14d')
    expect(tok(variantBlock('synthwave-dark'), '--jy-scene-sun-mid')).toBe('#ff9a3c')
    expect(tok(variantBlock('synthwave-dark'), '--jy-scene-sun-2')).toBe('#ff2d95')
    expect(tok(variantBlock('synthwave-light'), '--jy-scene-sun-mid')).toBe('#ff9a3c')
    // 中段必须落在两侧停靠点之间，否则橙带会被前/后一站盖掉
    const at = (token: string): number => bg.indexOf(token)
    expect(at('var(--jy-scene-sun-1)'), '首站存在').toBeGreaterThanOrEqual(0)
    expect(at('var(--jy-scene-sun-mid)')).toBeGreaterThan(at('var(--jy-scene-sun-1)'))
    expect(at('var(--jy-scene-sun-2)')).toBeGreaterThan(at('var(--jy-scene-sun-mid)'))
  })

  it('⑦ 滚动条 thumb 与 accent 同步：暗侧 #ff2d95，对 #0b0918 ≥ 3', () => {
    const rule = extractBlock(
      css,
      /(?:^|\n)\.view-scroll:has\(\[data-juya-variant='synthwave-dark'\]\)::-webkit-scrollbar-thumb \{/
    )
    expect(rule, '暗侧 thumb 规则必须存在').not.toBe('')
    expect(decl(rule, 'background'), 'thumb 取 accent 字面色').toBe('#ff2d95')
    const ratio = contrast(0xff2d95, 0x0b0918)
    expect(ratio, 'thumb 对滚动槽底（暗紫夜）须 ≥ 3').toBeGreaterThanOrEqual(3)
    expect(ratio, '实算 5.68').toBeCloseTo(5.68, 2)
  })

  it('⑧ 实算：accent 上的文字 ≥ 4.5，标题/正文/次要文字在最不利合成底上 ≥ 4.5', () => {
    const block = variantBlock('synthwave-dark')
    expect(
      contrast(tokenHex(block, '--jy-on-accent'), tokenHex(block, '--jy-accent')),
      'accent 上的文字（on-accent）'
    ).toBeGreaterThanOrEqual(4.5)
    // 最不利合成底：0.62 卡面压落日峰 #ff9a3c → #6d3f2e（模块级 alphaOver 合成原语）
    const card = rgba(tok(block, '--jy-card'))
    const base = alphaOver(card.rgb, card.alpha, 0xff9a3c)
    for (const name of ['--jy-heading', '--jy-text', '--jy-muted']) {
      expect(contrast(tokenHex(block, name), base), `${name} / 最不利合成底`).toBeGreaterThanOrEqual(
        4.5
      )
    }
  })
})

describe('nocturne 订阅页头版极光带守卫（2026-10-24，#77：阅读页签名件极光带静帧搬入）', () => {
  // #77 把阅读页刊头极光带以「静帧」搬进订阅页头版：容器双伪元素 + RM 钉定透明度
  // （前层 0.81 / 后层 0.76）、底边升级为渐变发丝线、h1 补双层冷辉光静帧。
  // 本组锁**结构与静帧纪律**（观感由 tests/e2e/nocturne-feed-masthead.spec.ts 截图人眼判定）。
  // 核心不变量与阅读页极光组同源：极光 z-index 必须 **-1** —— CSS 2.1 附录 E 中
  // z-index:0 的定位元素绘于第 6 步，而非定位的正文文本（kicker/h1/domain）在第 5 步，
  // z-index:0 的极光会盖在文字之上、半透明 + blur 洗淡字形（仓库已踩过的坑）。
  // 头版与阅读页的结构差异：头版容器没有现成的堆叠上下文祖先（.juya-root 无 position /
  // z-index），故容器自身 position: relative + z-index: 0 建立上下文给 -1 当「地板」——
  // 否则 -1 落到更外层上下文的第 2 步，被 .juya-root 的不透明 --jy-bg 背景（同上下文
  // 第 3 步）整个盖掉，极光不可见。上下文建立后：容器自身背景（含发丝线）第 1 步、
  // 极光第 2 步、头版文字第 3/5 步，可读性由结构保证。
  // 亮暗两变体共享：全部新规则都是无变体前缀的 `.jynoct …` 形态（签名件双变体同值）。

  const PREFIX = '.jynoct .jynoct-feed-masthead'
  const beforeSel = `${PREFIX}::before`
  const afterSel = `${PREFIX}::after`

  /** 精确选择器取规则（剥注释保持位号）：分组头按 ',' 拆开精确匹配，不能用「行首锚定 +
   *  首次匹配」——共用规则的分组头第二行正是 `… ::after {`，会误取（阅读页极光组同款教训）。 */
  const rules = (): { selectors: string[]; body: string }[] => {
    const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    const out: { selectors: string[]; body: string }[] = []
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== '{') continue
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const head = masked.slice(j, i).trim()
      let depth = 0
      let end = i
      for (let k = i; k < masked.length; k++) {
        if (masked[k] === '{') depth++
        else if (masked[k] === '}') {
          depth--
          if (depth === 0) {
            end = k
            break
          }
        }
      }
      out.push({
        selectors: head.split(',').map((s) => s.trim()).filter(Boolean),
        body: css.slice(i, end + 1)
      })
    }
    return out
  }
  /** 精确匹配「无 @ 前缀的规则、选择器列表恰为 sels」的那条（顺序无关，避免误取分组规则） */
  const ruleBy = (...sels: string[]): string => {
    const want = [...sels].sort().join(' || ')
    const hit = rules().find(
      (r) =>
        r.selectors.length === sels.length &&
        !r.selectors.some((s) => s.startsWith('@')) &&
        [...r.selectors].sort().join(' || ') === want
    )
    return hit?.body ?? ''
  }
  const beforeRule = (): string => ruleBy(beforeSel)
  const afterRule = (): string => ruleBy(afterSel)
  /** 两条伪元素共用的定位/mask 规则（分组选择器：::before + ::after） */
  const sharedRule = (): string => ruleBy(beforeSel, afterSel)
  const containerRule = (): string => ruleBy(PREFIX)
  const h1Rule = (): string => ruleBy(`${PREFIX} h1`)
  /** 规则体剥注释：判定「是否真的声明了某属性 / 某字面色」必须剥注释，
   *  否则注释里**提到**的色值会被误判成声明里的色值（阅读页极光组 ⑨ 同款教训）。 */
  const bare = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, ' ')

  it('① 极光带存在且为独立装饰层：双伪元素 + 共用定位/mask 规则 + 容器建立堆叠上下文', () => {
    expect(beforeRule(), '极光前层规则应存在').toBeTruthy()
    expect(afterRule(), '极光后层规则应存在').toBeTruthy()
    const shared = sharedRule()
    expect(shared, '双伪元素应有共用的定位/mask 规则').toBeTruthy()
    expect(shared, '装饰层须显式声明 content').toContain("content: ''")
    expect(shared, '装饰层须 absolute 定位').toMatch(/position:\s*absolute/)
    expect(shared, '装饰层绝不可截获点击').toMatch(/pointer-events:\s*none/)
    const container = containerRule()
    expect(container, '头版容器规则应存在').toBeTruthy()
    expect(container, '容器须为极光提供包含块（position: relative）').toMatch(
      /position:\s*relative/
    )
    expect(
      bare(container),
      '容器须自建堆叠上下文（z-index: 0 是极光 -1 的地板；没有它 -1 落回外层、被 --jy-bg 背景盖没）'
    ).toMatch(/(?:^|[;{\s])z-index:\s*0\s*[;}]/)
  })

  it('② 分层不变量：极光 z-index 显式 -1（绝不为 0/正数），各层不得覆写', () => {
    // 核心断言（论证见组头注释）：0 或正数都会把极光画到文字之上、洗淡字形。
    const z = decl(bare(sharedRule()), 'z-index')
    expect(z, '极光必须显式声明 z-index').toBe('-1')
    for (const [name, rule] of [
      ['前层', beforeRule()],
      ['后层', afterRule()]
    ] as const) {
      expect(rule, `${name}不得覆写共用规则的 z-index`).not.toMatch(/z-index\s*:/)
    }
  })

  it('③ 静帧纪律：全部新规则零 animation/transition；新增关键帧只来自 dust / stars 场景层', () => {
    for (const [name, rule] of [
      ['共用', sharedRule()],
      ['前层', beforeRule()],
      ['后层', afterRule()],
      ['容器', containerRule()],
      ['h1', h1Rule()]
    ] as const) {
      expect(rule, `${name} 规则应存在（空转绿防护）`).toBeTruthy()
      expect(
        bare(rule),
        `${name} 不得新增动效（V2 静帧纪律：签名件取阅读页动画的静帧值，不搬动画）`
      ).not.toMatch(/(?:^|[;{\s])(?:animation|transition)\s*:/)
    }
    // 2026-10-31 星尘夜空：段内关键帧新增 dust 漂移与亮星两层（它们是 Scene 子层，不属于头版）；
    // 2026-10-31 破晓再新增亮侧晨雾 120s（同为 Scene 子层，头版自身仍零关键帧、零 animation）。
    const kfs = [...noctSection().matchAll(/@keyframes ([\w-]+) \{/g)].map((m) => m[1]).sort()
    expect(
      kfs,
      'nocturne 段关键帧集合 = 四个旧件 + 三个星尘夜空件 + 一个破晓晨雾件（头版自身仍零关键帧）'
    ).toEqual([
      'jy-noct-aurora-far',
      'jy-noct-aurora-near',
      'jy-noct-dust-drift',
      'jy-noct-glow',
      'jy-noct-light-mist',
      'jy-noct-lightbox-in',
      'jy-noct-stars-a',
      'jy-noct-stars-b'
    ])
  })

  it('④ 静帧透明度 = 阅读页 RM 钉定值（前 0.81 / 后 0.76），取值单一来源不得漂移', () => {
    // 阅读页两层动画区间（0.62↔1 / 1↔0.52）在 reduced-motion 下显式钉定的中间档，
    // 静帧直接取这两个值（票面口径），不写关键帧。
    expect(Number.parseFloat(decl(bare(beforeRule()), 'opacity')), '前层静帧 opacity').toBe(0.81)
    expect(Number.parseFloat(decl(bare(afterRule()), 'opacity')), '后层静帧 opacity').toBe(0.76)
  })

  it('⑤ 色相集合（零新增色相）：极光两层 + 底边发丝线恰好四色，h1 辉光单色 accent 靛蓝', () => {
    const channels = [...(bare(beforeRule()) + bare(afterRule()) + bare(containerRule())).matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+)/g)].map(
      (m) => `${m[1]},${m[2]},${m[3]}`
    )
    expect(
      [...new Set(channels)].sort(),
      '头版签名件的色相集合必须恰好是既有极光四色（新增色相即撞红）'
    ).toEqual(['110,123,255', '200,90,180', '214,236,255', '90,160,255'].sort())
    const glow = [...bare(h1Rule()).matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+)/g)].map(
      (m) => `${m[1]},${m[2]},${m[3]}`
    )
    expect([...new Set(glow)], 'h1 辉光须是单色 accent 靛蓝（不得混入青蓝/品红等极光色相）').toEqual(
      ['110,123,255']
    )
  })

  it('⑥ 两端渐隐 mask + 零横向溢出：mask 双写、black 关键字停靠，left/right 严格 0', () => {
    const shared = sharedRule()
    expect(shared, '须有 -webkit- 前缀 mask（Chromium 前缀写法并存）').toMatch(
      /-webkit-mask-image:\s*linear-gradient\(90deg,\s*transparent 0%,\s*black 16%,\s*black 84%,\s*transparent 100%\)/
    )
    expect(shared, '须有标准 mask-image').toMatch(
      /[^-]mask-image:\s*linear-gradient\(90deg,\s*transparent 0%,\s*black 16%,\s*black 84%,\s*transparent 100%\)/
    )
    // black 关键字写法 ⇒ 共用规则无字面色（不进收口组②的构成色登记表，同阅读页口径）
    expect(bare(shared), '共用规则不得用字面色值').not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    for (const [name, rule] of [
      ['前层', beforeRule()],
      ['后层', afterRule()]
    ] as const) {
      expect(decl(bare(rule), 'left'), `${name} 不得覆写 left（由共用规则给 0）`).toBe('')
      expect(decl(bare(rule), 'right'), `${name} 不得覆写 right（由共用规则给 0）`).toBe('')
      expect(rule, `${name}不得引入 transform: translateX 之类的横向位移`).not.toMatch(
        /translate[XY]?\(/
      )
    }
    expect(decl(bare(shared), 'left'), '共用 left 应为 0（收在头版内容盒内，零横向溢出）').toBe('0')
    expect(decl(bare(shared), 'right'), '共用 right 应为 0').toBe('0')
  })

  it('⑦ 底边渐变发丝线：边框本体透明 + 背景层画进 1px 边框条（阅读页栏目条 h2 同一技法）', () => {
    const container = bare(containerRule())
    expect(decl(container, 'border-bottom'), '底边框本体透明').toBe('1px solid transparent')
    expect(decl(container, 'background-size'), '渐变只画 1px 高（不会在内容后铺色）').toBe('100% 1px')
    expect(decl(container, 'background-position')).toBe('left bottom')
    expect(decl(container, 'background-origin')).toBe('border-box')
    expect(decl(container, 'background-clip')).toBe('border-box')
    const grad = decl(container, 'background-image').replace(/\s+/g, ' ')
    expect(grad, '青白起点 0.22（与阅读页栏目条逐值一致）').toContain('rgba(214, 236, 255, 0.22) 0%')
    expect(grad, '靛蓝中段 0.40').toContain('rgba(110, 123, 255, 0.4) 42%')
    expect(grad, '右端淡出').toContain('transparent 100%')
  })

  it('⑧ 纵深与不对称照搬阅读页：前层 blur 4 < 后层 blur 13，前层弧心居中、后层偏心', () => {
    const blurOf = (rule: string): number =>
      Number.parseFloat(rule.match(/blur\(([\d.]+)px\)/)?.[1] ?? 'NaN')
    const near = blurOf(beforeRule())
    const far = blurOf(afterRule())
    expect(near, '前层 blur 可读').not.toBeNaN()
    expect(far, '后层 blur 可读').not.toBeNaN()
    expect(far, '后层应比前层更模糊（更远）').toBeGreaterThan(near)
    const at = (rule: string): string =>
      rule.match(/radial-gradient\(\s*[\d.]+%\s+[\d.]+%\s+at\s+([\d.]+%)\s+([\d.]+%)/)?.[0] ?? ''
    expect(at(beforeRule()), '前层弧心应水平居中（50%）').toContain('at 50%')
    expect(at(afterRule()), '后层弧心应偏心（非 50%），制造不对称纵深').toBeTruthy()
    expect(at(afterRule()), '后层弧心不得也是居中（会让两层读作同心圆环）').not.toContain('at 50%')
  })

  it('⑨ h1 双层冷辉光静帧：filter: drop-shadow 双层（18px/.28 + 40px/.12），零 text-shadow', () => {
    const h1 = bare(h1Rule())
    expect(h1, '头版 h1 规则应存在').toBeTruthy()
    expect(h1, '辉光只能写成 filter: drop-shadow（background-clip:text 陷阱）').toMatch(
      /filter:\s*drop-shadow\(/
    )
    expect(h1, '渐变字不得叠 text-shadow（Chromium 绘制顺序会盖住填充）').not.toMatch(
      /text-shadow\s*:/
    )
    const layers = [...h1.matchAll(/drop-shadow\(([^)]+)\)/g)].map((m) => m[1])
    expect(layers.length, '双层辉光（近层定轮廓 + 远层铺晕）').toBe(2)
    expect(layers[0], '近层 18px / 0.28（阅读页呼吸的既有静态基准档）').toContain('18px')
    expect(layers[0]).toContain('0.28')
    expect(layers[1], '远层 40px / 0.12').toContain('40px')
    expect(layers[1]).toContain('0.12')
  })
})

describe('y2k 订阅页头版窗口标题栏守卫（2026-10-24，#76：真实 DOM 标题栏与三钮）', () => {
  // #76 把订阅页头版升级成拟真系统窗口：顶部标题栏以真实订阅源名为窗口标题
  // （`◆ <源名>.EXE — 运行中`，与阅读页伪标题栏同语法），右端 _ □ × 三钮。
  // 与阅读页的本质差异：标题栏必须是**真实 DOM 元素**（伪元素 content 无法承载逐订阅源
  // 动态源名），整体 aria-hidden 对辅助技术静默（aria 语义由 e2e 断言，本组锁 CSS 面）。
  // 不变量：× 与阅读页关闭钮同款（18×16 / 1px 边 / 12px 700 / on-accent 底 accent 色），
  // _ □ 呈 muted 未激活态；零新增字面色（全走既有 token）、零新增 animation/transition；
  // 不加状态栏。V1 的铬字渐变 h1、2px 浮雕边、inset 高光、硬影、monospace domain 全部保留。

  const barRule = (): string => y2kRule('\\.jyy2k-feed-masthead-titlebar')
  const titleRule = (): string => y2kRule('\\.jyy2k-feed-masthead-titlebar-title')
  const btnRule = (): string => y2kRule('\\.jyy2k-feed-masthead-titlebar-btn')
  const closeRule = (): string => y2kRule('\\.jyy2k-feed-masthead-titlebar-btn-close')

  it('① 标题栏为真实 DOM 容器（非伪元素）：absolute + 不截获交互，窗口标题单行 ellipsis', () => {
    const bar = barRule()
    expect(bar, '标题栏容器规则应存在').toBeTruthy()
    expect(
      bar,
      '标题栏不得用 content 伪元素承载（逐订阅源动态源名必须走真实 DOM 文本）'
    ).not.toMatch(/(?:^|[;{\s])content\s*:/)
    expect(decl(bar, 'position'), '标题栏 absolute 定位在 plaque 顶部').toBe('absolute')
    expect(decl(bar, 'pointer-events'), '装饰栏不截获点击').toBe('none')
    const title = titleRule()
    expect(title, '窗口标题规则应存在').toBeTruthy()
    expect(decl(title, 'flex'), '标题为弹性主项，可被三钮压缩').toBe('1 1 auto')
    expect(decl(title, 'min-width'), 'flex 子项收窄前提（缺它 ellipsis 失效）').toBe('0')
    expect(decl(title, 'overflow')).toBe('hidden')
    expect(decl(title, 'white-space')).toBe('nowrap')
    expect(decl(title, 'text-overflow')).toBe('ellipsis')
  })

  it('② × 与阅读页关闭钮同款（18×16 / 1px 边 / 12px 700 / on-accent 底 accent 色），_ □ 未激活 muted', () => {
    const btn = btnRule()
    const close = closeRule()
    expect(btn, '三钮基础规则应存在').toBeTruthy()
    expect(decl(btn, 'width')).toBe('18px')
    expect(decl(btn, 'height')).toBe('16px')
    expect(decl(btn, 'font-size')).toBe('12px')
    expect(decl(btn, 'color'), '未激活钮呈 muted 字色').toBe('var(--jy-muted)')
    expect(decl(btn, 'background'), '未激活钮无底色（视觉静默）').toBe('')
    expect(close, '× 钮覆盖规则应存在').toBeTruthy()
    expect(decl(close, 'font-weight')).toBe('700')
    expect(decl(close, 'color')).toBe('var(--jy-on-accent)')
    expect(decl(close, 'background')).toBe('var(--jy-accent)')
    expect(decl(close, 'border'), '× 与阅读页关闭钮同款 1px 边').toBe('1px solid var(--jy-border)')
    expect(close, '× 钮零新增字面色（on-accent/accent/border 全走 token）').not.toMatch(
      /#[0-9a-fA-F]{3,8}\b|rgba?\(/
    )
  })

  it('③ 静帧纪律：标题栏全部新规则零 animation/transition；标题 muted 对 plaque 两端 ≥4.5', () => {
    for (const [name, rule] of [
      ['容器', barRule()],
      ['标题', titleRule()],
      ['三钮', btnRule()],
      ['×', closeRule()]
    ] as const) {
      expect(rule, `${name} 规则应存在（空转绿防护）`).toBeTruthy()
      expect(rule, `${name} 不得新增动效（V2 静帧纪律）`).not.toMatch(
        /(?:^|[;{\s])(?:animation|transition)\s*:/
      )
    }
    // muted 窗口标题与 domain 行同 token 同口径：对 plaque 渐变两端（card / lead-bg）实算，
    // 亮 5.28:1 / 4.87:1、暗 5.53:1 / 5.43:1（小文本 ≥4.5 过线；改 token 即撞红须复核）。
    for (const variant of ['y2k-light', 'y2k-dark']) {
      const block = variantBlock(variant)
      const card = tokenHex(block, '--jy-card')
      const leadBg = tokenHex(block, '--jy-lead-bg')
      const muted = tokenHex(block, '--jy-muted')
      expect(contrast(muted, card), `${variant} 标题 muted 对 card ≥4.5`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(muted, leadBg), `${variant} 标题 muted 对 lead-bg ≥4.5`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('④ 阅读页窗口化刊头不受影响：伪标题栏文案与 AT 静默语法原样保留', () => {
    const pseudoTitle = y2kRule('\\.juya-masthead::before')
    expect(pseudoTitle, '阅读页伪标题栏规则应存在').toBeTruthy()
    expect(pseudoTitle, '阅读页伪标题栏静态文案与空 alt 语法不得改动').toContain(
      "content: '◆ AI_DAILY.EXE — 运行中' / '';"
    )
    const pseudoClose = y2kRule('\\.juya-masthead::after')
    expect(pseudoClose, '阅读页关闭钮伪元素应存在').toBeTruthy()
    expect(pseudoClose).toContain("content: '×' / '';")
  })
})

describe('editorial 订阅页头版裁切角标与题注化守卫（2026-10-24，#78）', () => {
  // #78 把阅读页 .juya-issue::before/::after 的 L 形裁切角标（24×24 / 内缩 8px / 1px 发丝）
  // 以「现值搬运」落进订阅页头版容器，并把 host 行对齐阅读页题注语汇（uppercase + 0.08em，
  // .juya-plate figcaption 同款）——前置 24px 发丝短线。刻意不搬阅读页栏目序号
  // （counter(jysec, decimal-leading-zero)）：订阅源无真实序号语义，编号即造假信息，
  // 本组与 e2e 双面锁「头版零序号」。与 #76 同理：容器 ::before 已被 V1 第二条上缘发丝线
  // 占用，双角标只能落真实 DOM span（模板 aria-hidden；aria 语义由 e2e 断言，本组锁 CSS 面）。
  // 不变量：V1 双发丝上缘（border-top 1px + ::before top 3px）与 3px double 收底、
  // 衬线 h1、kicker accent 全部不动；零新增 animation/transition、零新增字面色
  // （角标与短线全走 --jy-border 发丝 token，同 nocturne 头版 kicker 收尾线词汇）。

  /** 首条形如 `.jyedit <rest> { … }` 的规则块（行首锚定，同 y2kRule / noctRule 口径） */
  const editRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\\n)\\.jyedit ${rest} \\{[^}]*\\}`))?.[0] ?? ''

  const cornerRule = (): string => editRule('\\.jyedit-feed-masthead-corner')
  const tlRule = (): string => editRule('\\.jyedit-feed-masthead-corner-tl')
  const brRule = (): string => editRule('\\.jyedit-feed-masthead-corner-br')
  const domainRule = (): string => editRule('\\.jyedit-feed-masthead-domain')
  const domainBeforeRule = (): string => editRule('\\.jyedit-feed-masthead-domain::before')
  const containerRule = (): string => editRule('\\.jyedit-feed-masthead')

  const NO_EFFECT = /(?:^|[;{\s])(?:animation|transition)\s*:/
  const LITERAL_COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(/

  it('① 双角标为真实 DOM（非伪元素承载）：24×24 绝对定位、内缩 8px、L 边走发丝 token、pointer-events none', () => {
    const corner = cornerRule()
    expect(corner, '角标共用规则应存在（空转绿防护）').toBeTruthy()
    expect(
      corner,
      '角标不得用 content 伪元素承载（容器 ::before 已被 V1 第二条上缘发丝线占用）'
    ).not.toMatch(/(?:^|[;{\s])content\s*:/)
    expect(decl(corner, 'position')).toBe('absolute')
    expect(decl(corner, 'width')).toBe('24px')
    expect(decl(corner, 'height')).toBe('24px')
    expect(decl(corner, 'pointer-events'), '装饰角标不拦截点击与选择').toBe('none')
    const tl = tlRule()
    expect(tl, '左上角规则应存在').toBeTruthy()
    expect(decl(tl, 'top')).toBe('8px')
    expect(decl(tl, 'left')).toBe('8px')
    expect(decl(tl, 'border-top'), 'L 上边（阅读页 .juya-issue::before 现值）').toBe(
      '1px solid var(--jy-border)'
    )
    expect(decl(tl, 'border-left')).toBe('1px solid var(--jy-border)')
    const br = brRule()
    expect(br, '右下角规则应存在').toBeTruthy()
    expect(decl(br, 'right')).toBe('8px')
    expect(decl(br, 'bottom')).toBe('8px')
    expect(decl(br, 'border-right'), 'L 右边（阅读页 .juya-issue::after 现值）').toBe(
      '1px solid var(--jy-border)'
    )
    expect(decl(br, 'border-bottom')).toBe('1px solid var(--jy-border)')
    for (const [name, rule] of [
      ['共用', corner],
      ['左上', tl],
      ['右下', br]
    ] as const) {
      expect(rule, `${name}角标零新增字面色（全走 --jy-border token）`).not.toMatch(LITERAL_COLOR)
      expect(rule, `${name}角标零新增动效（V2 静帧纪律）`).not.toMatch(NO_EFFECT)
    }
  })

  it('② host 行题注化：24px 发丝短线前置 + 0.08em uppercase，muted 对 bg 两变体 ≥4.5', () => {
    const domain = domainRule()
    expect(domain, 'domain 规则应存在（空转绿防护）').toBeTruthy()
    expect(decl(domain, 'display'), 'flex 承载前置短线').toBe('flex')
    expect(decl(domain, 'align-items')).toBe('center')
    expect(decl(domain, 'gap')).toBe('8px')
    expect(decl(domain, 'font-size')).toBe('11px')
    expect(decl(domain, 'letter-spacing'), '字距对齐阅读页题注语汇 0.08em').toBe('0.08em')
    expect(decl(domain, 'text-transform')).toBe('uppercase')
    expect(decl(domain, 'color')).toBe('var(--jy-muted)')
    const before = domainBeforeRule()
    expect(before, 'host 前置短线规则应存在').toBeTruthy()
    expect(decl(before, 'width')).toBe('24px')
    expect(decl(before, 'height')).toBe('1px')
    expect(decl(before, 'background')).toBe('var(--jy-border)')
    expect(decl(before, 'flex'), '短线不被压缩').toBe('none')
    for (const [name, rule] of [
      ['host 行', domain],
      ['短线', before]
    ] as const) {
      expect(rule, `${name}零新增字面色`).not.toMatch(LITERAL_COLOR)
      expect(rule, `${name}零新增动效`).not.toMatch(NO_EFFECT)
    }
    // muted 对 bg 实算（题注语义文字 ≥4.5；纸纹合成面口径由既有 editorial 审计组覆盖）
    for (const variant of ['editorial-light', 'editorial-dark']) {
      const block = variantBlock(variant)
      expect(
        contrast(tokenHex(block, '--jy-muted'), tokenHex(block, '--jy-bg')),
        `${variant} host muted 对 bg ≥4.5`
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('③ V1 骨架不动：双发丝上缘（含 ::before 第二条 top 3px）与 3px double 收底、衬线 h1、kicker accent', () => {
    const container = containerRule()
    expect(container, '头版容器规则应存在（空转绿防护）').toBeTruthy()
    expect(decl(container, 'max-width')).toBe('1040px')
    expect(decl(container, 'padding')).toBe('44px 24px 18px')
    expect(decl(container, 'border-top'), '上缘第一条发丝线').toBe('1px solid var(--jy-border)')
    expect(decl(container, 'border-bottom'), '3px double 收底').toBe('3px double var(--jy-border)')
    expect(decl(container, 'position')).toBe('relative')
    const secondHairline = editRule('\\.jyedit-feed-masthead::before')
    expect(secondHairline, '第二条上缘发丝线规则应存在').toBeTruthy()
    expect(decl(secondHairline, 'top')).toBe('3px')
    expect(decl(secondHairline, 'border-top')).toBe('1px solid var(--jy-border)')
    const h1 = editRule('\\.jyedit-feed-masthead h1')
    expect(h1, 'h1 规则应存在').toBeTruthy()
    expect(decl(h1, 'font-family'), '衬线标题族不动').toBe('var(--jy-font-heading)')
    expect(decl(h1, 'letter-spacing')).toBe('-0.02em')
    const kicker = editRule('\\.jyedit-feed-masthead-kicker')
    expect(kicker, 'kicker 规则应存在').toBeTruthy()
    expect(decl(kicker, 'font-size')).toBe('11px')
    expect(decl(kicker, 'letter-spacing')).toBe('0.3em')
    expect(decl(kicker, 'color')).toBe('var(--jy-accent)')
  })

  it('④ 头版零序号、整段零动效：masthead 段无 counter 体系；阅读页栏目序号原样保留', () => {
    // masthead 分节（容器规则起点 → 「侘寂日杂式」段头；剥注释保持扫描面干净）
    const from = css.indexOf('.jyedit .jyedit-feed-masthead')
    const to = css.indexOf('侘寂日杂式')
    expect(from, 'masthead 段起点应存在').toBeGreaterThan(0)
    expect(to, '下一段段头应存在').toBeGreaterThan(from)
    const bare = css.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, ' ')
    expect(
      bare,
      'masthead 段不得引入 counter 体系（刻意不搬阅读页栏目序号：订阅源无真实序号语义）'
    ).not.toMatch(/counter(?:-reset|-increment|-set)?\s*:/)
    expect(bare, 'masthead 段零 animation/transition（V2 静帧纪律）').not.toMatch(NO_EFFECT)
    // 反证：阅读页栏目序号（counter jysec）仍在阅读页段，未被本票波及
    const readingSection = css.slice(css.indexOf('杂志编辑式'), css.indexOf('侘寂日杂式'))
    expect(readingSection).toContain('decimal-leading-zero')
  })
})

describe('newsprint90s 订阅页头版三栏报头守卫（2026-10-24，#79：阅读页三栏报头语汇搬入头版）', () => {
  // #79 把头版从 V1 居中堆叠改为阅读页同构的三栏报头：左「订阅源」引导词 / 中楷体源名 /
  // 右 host，align-items end 底对齐；上沿 1px 细线与 4px double 收底保留，无日期入头版。
  // 设计裁定偏差记录（相对裁定原文 `minmax(0,1fr) auto minmax(0,1fr)`）：阅读页中栏 auto
  // 依靠期号标题短；头版源名任意长，auto 中栏的 max-content 会把两侧 minmax(0,1fr) 轨道
  // 挤到 ~0（浏览器原型实测：55 字源名下引导词被压成竖排单字栈、host 与标题末行争位），
  // 违背票内「长源名在中栏自然折行不破格」。故中栏取 fit-content(66%)——短名时与 auto
  // 同值（fit-content = min(max-content, 66%)，两侧 1fr 等分，中栏仍正中），长名时给两侧
  // 各留 ≥17% 轨道，host 在自己轨道内 overflow-wrap 折行，三格框内互不侵犯。
  // 楷体字距向阅读页报头 38px/6px（≈0.158em）量级看齐：clamp(4px, 0.15em, 6px) 随
  // clamp(32px,5vw,48px) 实际字号收放，48px 上限钳到与阅读页同量的 6px、32px 下限 4.8px。
  // 窄窗回落与阅读页刊头同一断点 ≤899px：单列居中堆叠。零新增 animation/transition、
  // 零新增字面色；三栏化后 V1 的堆叠 margin-top 失去语义，随布局一并移除（margin: 0）。

  /** 首条形如 `.jynews <rest> { … }` 的规则块（行首锚定，同 #28 组内同名局部助手） */
  const newsRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\\n)\\.jynews ${rest} \\{[^}]*\\}`))?.[0] ?? ''

  const containerRule = (): string => newsRule('\\.jynews-feed-masthead')
  const kickerRule = (): string => newsRule('\\.jynews-feed-masthead-kicker')
  const h1Rule = (): string => newsRule('\\.jynews-feed-masthead h1')
  const domainRule = (): string => newsRule('\\.jynews-feed-masthead-domain')

  const NO_EFFECT = /(?:^|[;{\s])(?:animation|transition)\s*:/
  const LITERAL_COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(/

  it('① 容器三栏底对齐：minmax(0,1fr) fit-content(66%) minmax(0,1fr) + align-items end；V1 框线与版心两档不动', () => {
    const container = containerRule()
    expect(container, '头版容器规则应存在（空转绿防护）').toBeTruthy()
    expect(decl(container, 'display')).toBe('grid')
    expect(decl(container, 'grid-template-columns'), '中栏 fit-content 上限防两侧轨道被长名挤瘪').toBe(
      'minmax(0, 1fr) fit-content(66%) minmax(0, 1fr)'
    )
    expect(decl(container, 'align-items'), '三信息项底对齐').toBe('end')
    expect(decl(container, 'column-gap')).toBe('12px')
    expect(decl(container, 'text-align')).toBe('center')
    expect(decl(container, 'max-width')).toBe('760px')
    expect(decl(container, 'padding')).toBe('32px 24px 20px')
    expect(decl(container, 'border-top'), '上沿 1px 细线（V1 保留）').toBe('1px solid var(--jy-border)')
    expect(decl(container, 'border-bottom'), '下沿 4px double（V1 保留）').toBe('4px double var(--jy-border)')
    const wideRule =
      css.match(/(?:^|\n)\.jynews \.jynews-feed-masthead:has\(\+ \.juya-feed-grid\) \{[^}]*\}/)?.[0] ?? ''
    expect(wideRule, 'grid 预设加宽规则应存在').toBeTruthy()
    expect(decl(wideRule, 'max-width')).toBe('1120px')
    expect(container, '容器零新增字面色').not.toMatch(LITERAL_COLOR)
    expect(container, '容器零新增动效（V2 静帧纪律）').not.toMatch(NO_EFFECT)
  })

  it('② 左栏 kicker 靠左、右栏 host 靠右各归其位；host 超出侧轨时在自己轨道内折行', () => {
    const kicker = kickerRule()
    expect(kicker, 'kicker 规则应存在').toBeTruthy()
    expect(decl(kicker, 'justify-self')).toBe('start')
    expect(decl(kicker, 'text-align')).toBe('left')
    expect(decl(kicker, 'font-family'), '引导词沿用宋体家具字（同阅读页日期/星期行）').toBe('var(--jy-font-body)')
    expect(decl(kicker, 'font-size')).toBe('11px')
    expect(decl(kicker, 'letter-spacing')).toBe('1px')
    expect(decl(kicker, 'color')).toBe('var(--jy-muted)')
    const domain = domainRule()
    expect(domain, 'domain 规则应存在').toBeTruthy()
    expect(decl(domain, 'justify-self')).toBe('end')
    expect(decl(domain, 'text-align')).toBe('right')
    expect(decl(domain, 'overflow-wrap'), 'host 长时在自己轨道内折行，不与标题争位').toBe('anywhere')
    expect(decl(domain, 'font-family')).toBe('var(--jy-font-body)')
    expect(decl(domain, 'font-size')).toBe('11px')
    expect(decl(domain, 'letter-spacing')).toBe('1px')
    expect(decl(domain, 'color')).toBe('var(--jy-muted)')
    for (const [name, rule] of [
      ['kicker', kicker],
      ['domain', domain]
    ] as const) {
      expect(rule, `${name} 零新增字面色`).not.toMatch(LITERAL_COLOR)
      expect(rule, `${name} 零新增动效`).not.toMatch(NO_EFFECT)
    }
    // muted 对 bg 实算（引导词/host 语义文字 ≥4.5；纸纹合成面口径由 #27 旧纸面组覆盖）
    for (const variant of ['newsprint90s-light', 'newsprint90s-dark']) {
      const block = variantBlock(variant)
      expect(
        contrast(tokenHex(block, '--jy-muted'), tokenHex(block, '--jy-bg')),
        `${variant} kicker/host muted 对 bg ≥4.5`
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('③ 中栏楷体源名：刊头 token 字族、clamp 字号、字距向阅读页报头 6px 量级看齐、堆叠 margin 移除', () => {
    const h1 = h1Rule()
    expect(h1, 'h1 规则应存在').toBeTruthy()
    expect(decl(h1, 'font-family'), '楷体刊头 token 不动').toBe('var(--jy-font-masthead)')
    expect(decl(h1, 'font-size')).toBe('clamp(32px, 5vw, 48px)')
    expect(decl(h1, 'letter-spacing'), '随字号收放（0.15em≈阅读页 38px/6px），上限钳 6px 同量级').toBe(
      'clamp(4px, 0.15em, 6px)'
    )
    expect(decl(h1, 'overflow-wrap'), '长源名自然折行').toBe('anywhere')
    expect(decl(h1, 'margin'), '三栏化后 V1 堆叠 margin-top 失去语义').toBe('0')
    expect(decl(h1, 'font-weight')).toBe('700')
    expect(decl(h1, 'color')).toBe('var(--jy-heading)')
    expect(decl(h1, 'line-height')).toBe('1.3')
    expect(h1, 'h1 零新增字面色').not.toMatch(LITERAL_COLOR)
    expect(h1, 'h1 零新增动效').not.toMatch(NO_EFFECT)
  })

  it('④ ≤899px 与阅读页刊头同断点回落单列居中堆叠；阅读页三栏报头与段级零动效不被波及', () => {
    const media = extractBlocks(css, /@media \(max-width: 899px\)/).find((block) =>
      block.includes('.jynews .jynews-feed-masthead')
    )
    expect(media, '头版窄窗回落媒体查询规则应存在').toBeTruthy()
    expect(decl(media!, 'grid-template-columns'), '回落单列').toBe('minmax(0, 1fr)')
    expect(decl(media!, 'row-gap')).toBe('4px')
    const centeredRule = media!.match(/\.jynews \.jynews-feed-masthead-kicker,[\s\S]*?\{[^}]*\}/)?.[0] ?? ''
    expect(centeredRule, 'kicker/domain 回落居中规则应存在').toBeTruthy()
    expect(decl(centeredRule, 'justify-self')).toBe('center')
    expect(decl(centeredRule, 'text-align')).toBe('center')
    // 反证一：阅读页三栏报头仍是 auto 中栏，未被头版改造波及
    expect(decl(newsRule('\\.juya-masthead'), 'grid-template-columns')).toBe(
      'minmax(0, 1fr) auto minmax(0, 1fr)'
    )
    // 反证二：头版 masthead 分节（容器规则起点 → 「蒸汽梦核式」段头）零 animation/transition
    const from = css.indexOf('.jynews .jynews-feed-masthead')
    const to = css.indexOf('蒸汽梦核式')
    expect(from, 'masthead 段起点应存在').toBeGreaterThan(0)
    expect(to, '下一段段头应存在').toBeGreaterThan(from)
    const bare = css.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, ' ')
    expect(bare, 'masthead 段零 animation/transition（V2 静帧纪律）').not.toMatch(NO_EFFECT)
  })
})

describe('folio 订阅页头版印章水印与朱丝栏守卫（2026-10-24，#80：阅读页印章与朱丝栏静帧搬入头版）', () => {
  // #80 把阅读页两件语汇以「现值搬运」落进订阅页头版：印章水印（.juya-issue::after 72×72 SVG
  // data URI 圆角方框+笔画块、rotate -8deg、opacity 0.12、mix-blend multiply）与朱丝栏
  // （.juya-issue 两侧 linear-gradient 硬停靠 1px 绯色竖线）。落位裁决：
  // - 印章走容器 ::after——::before 已被 V1 文武线 2px 朱线占用、::after 空闲，零 DOM 变更；
  //   content '' 对辅助技术静默（不进朗读树、不进焦点顺序），pointer-events none 不改命中区域。
  // - 头版是静帧：刻意不搬阅读页 hover 0.24 与 transition 300ms；暗变体取阅读页暗侧现值
  //   （%23d0714f / opacity 0.1 / mix-blend screen，与亮侧 multiply 不同源）。
  // - 朱丝栏走容器 background-image，内缩 10px 落在 24px 内衬带里，不与居中文字接触。
  // 构成色只用阅读页既有值并带注释。不变量：V1 居中排法、文武线、朱菱花押、衬线 h1 不动；
  // 阅读页印章（含 hover/transition）与朱丝栏原样保留。

  /** 首条形如 `.jyfolio <rest> { … }` 的规则块（行首锚定，同 y2kRule / newsRule 口径） */
  const folioRule = (rest: string): string =>
    css.match(new RegExp(`(?:^|\\n)\\.jyfolio ${rest} \\{[^}]*\\}`))?.[0] ?? ''

  /** 首条形如 `[data-juya-variant='folio-dark'].jyfolio <rest> { … }` 的复合变体规则
   *  （正则本身强制复合形式：变体属性紧贴 .jyfolio，无空格后代） */
  const folioDarkRule = (rest: string): string =>
    css.match(
      new RegExp(`(?:^|\\n)\\[data-juya-variant='folio-dark'\\]\\.jyfolio ${rest} \\{[^}]*\\}`)
    )?.[0] ?? ''

  const NO_EFFECT = /(?:^|[;{\s])(?:animation|transition)\s*:/

  it('① 印章走容器 ::after 静帧搬入：72×72 / rotate -8deg / opacity 0.12 / multiply / pointer-events none，零 hover 零 transition', () => {
    const seal = folioRule('\\.jyfolio-feed-masthead::after')
    expect(seal, '印章 ::after 规则应存在（空转绿防护）').toBeTruthy()
    expect(
      decl(seal, 'content'),
      '伪元素承载（::before 被 V1 文武线占用、::after 空闲），空内容对 AT 静默'
    ).toBe("''")
    expect(decl(seal, 'position')).toBe('absolute')
    expect(decl(seal, 'top'), '阅读页现值 top 20px').toBe('20px')
    expect(decl(seal, 'right'), '头版右侧落位，阅读页现值 right 20px').toBe('20px')
    expect(decl(seal, 'width'), '阅读页现值 72×72').toBe('72px')
    expect(decl(seal, 'height')).toBe('72px')
    expect(decl(seal, 'rotate'), '阅读页现值 rotate -8deg').toBe('-8deg')
    expect(decl(seal, 'opacity'), '头版静帧取 0.12').toBe('0.12')
    expect(decl(seal, 'mix-blend-mode'), '亮侧 multiply（阅读页现值）').toBe('multiply')
    expect(decl(seal, 'pointer-events'), '水印不拦截点击与选择').toBe('none')
    expect(seal, '头版静帧：不搬阅读页 transition 300ms').not.toMatch(NO_EFFECT)
    expect(seal, '印章为阅读页同款 SVG data URI（圆角方框+笔画块）').toContain('data:image/svg+xml')
    expect(seal, '亮侧印章朱砂 #b3452e（阅读页现值）').toContain('%23b3452e')
    expect(
      css.match(/\.jyfolio \.jyfolio-feed-masthead:hover::after/),
      '头版静帧：不搬阅读页 hover 0.24'
    ).toBeNull()
  })

  it('② 暗变体印章为复合选择器覆盖：阅读页暗侧现值 %23d0714f / opacity 0.1 / screen', () => {
    const sealDark = folioDarkRule('\\.jyfolio-feed-masthead::after')
    expect(
      sealDark,
      '暗变体印章规则应存在，且必须复合形式（变体属性紧贴 .jyfolio，无空格后代）'
    ).toBeTruthy()
    expect(decl(sealDark, 'opacity'), '阅读页暗侧现值 0.1').toBe('0.1')
    expect(decl(sealDark, 'mix-blend-mode'), '阅读页暗侧现值 screen').toBe('screen')
    expect(sealDark, '暗侧印章暖赭 #d0714f（阅读页现值）').toContain('%23d0714f')
    expect(sealDark, '暗变体零动效').not.toMatch(NO_EFFECT)
  })

  it('③ 朱丝栏竖线：容器 background-image hard-stop 1px 绯线，暗变体取阅读页暗侧色值', () => {
    const masthead = folioRule('\\.jyfolio-feed-masthead')
    expect(masthead, '头版容器规则应存在（空转绿防护）').toBeTruthy()
    // 渐变按阅读页多行原格式书写，逐 token 断言（不假设单行）
    const grad = decl(masthead, 'background-image')
    expect(grad, '朱丝栏为 90deg hard-stop 渐变（阅读页 .juya-issue 技法）').toContain(
      'linear-gradient('
    )
    expect(grad, '渐变沿水平轴（两侧竖线）').toContain('90deg')
    expect(grad, '亮侧绯色 rgba(179, 69, 46, 0.28)（阅读页现值）').toContain(
      'rgba(179, 69, 46, 0.28)'
    )
    expect(grad, '1px 线宽 = 10px 11px 硬停靠（阅读页现值）').toContain('10px 11px')
    const mastheadDark = folioDarkRule('\\.jyfolio-feed-masthead')
    expect(mastheadDark, '暗变体朱丝栏覆盖应存在（复合形式）').toBeTruthy()
    const gradDark = decl(mastheadDark, 'background-image')
    expect(gradDark, '暗侧 rgba(208, 113, 79, 0.3)（阅读页暗侧现值）').toContain(
      'rgba(208, 113, 79, 0.3)'
    )
    expect(gradDark, '暗侧同为 1px 硬停靠').toContain('10px 11px')
  })

  it('④ V1 骨架不动：居中排法、文武线（细线 + ::before 2px 朱线 top 3px）、朱菱花押、衬线 h1、kicker/domain', () => {
    const masthead = folioRule('\\.jyfolio-feed-masthead')
    expect(decl(masthead, 'max-width')).toBe('1120px')
    expect(decl(masthead, 'padding')).toBe('40px 24px 24px')
    expect(decl(masthead, 'text-align')).toBe('center')
    expect(decl(masthead, 'border-top')).toBe('1px solid var(--jy-border)')
    expect(decl(masthead, 'border-bottom')).toBe('1px solid var(--jy-border)')
    expect(decl(masthead, 'position')).toBe('relative')
    const wenwu = folioRule('\\.jyfolio-feed-masthead::before')
    expect(wenwu, '文武线粗线规则应存在').toBeTruthy()
    expect(decl(wenwu, 'top')).toBe('3px')
    expect(decl(wenwu, 'border-top')).toBe('2px solid var(--jy-accent)')
    const h1 = folioRule('\\.jyfolio-feed-masthead h1')
    expect(decl(h1, 'font-family'), '衬线标题族不动').toBe('var(--jy-font-heading)')
    expect(decl(h1, 'font-size')).toBe('clamp(40px, 7vw, 76px)')
    expect(decl(folioRule('\\.jyfolio-feed-masthead-kicker'), 'color')).toBe('var(--jy-accent)')
    expect(decl(folioRule('\\.jyfolio-feed-masthead-domain'), 'color')).toBe('var(--jy-muted)')
    expect(folioRule('\\.jyfolio-feed-masthead \\.jyfolio-divider'), '朱菱花押复用规则不动').toBeTruthy()
  })

  it('⑤ 头版段构成色只用阅读页既有值、零动效；≤520px 印章随阅读页同断点隐没；阅读页两件语汇原样保留', () => {
    const from = css.indexOf('.jyfolio .jyfolio-feed-masthead')
    const to = css.indexOf('千禧网页式')
    expect(from, '头版段起点应存在').toBeGreaterThan(0)
    expect(to, '下一段段头应存在').toBeGreaterThan(from)
    const bare = css.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, ' ')
    expect(bare, '头版段零 animation/transition（V2 静帧纪律）').not.toMatch(NO_EFFECT)
    // 构成色白名单：印章 SVG 内 %23 编码 hex + 朱丝栏 rgba，全部为阅读页既有值
    const found = [...bare.matchAll(/%23[0-9a-fA-F]{6}|rgba?\([^)]*\)/g)].map((m) => m[0])
    const allowed = new Set([
      '%23b3452e',
      '%23d0714f',
      'rgba(179, 69, 46, 0.28)',
      'rgba(208, 113, 79, 0.3)'
    ])
    const stray = [...new Set(found)].filter((color) => !allowed.has(color))
    expect(stray, `头版段出现白名单外色值：${stray.join(', ')}`).toEqual([])
    // 窄窗让位：≤520px 与阅读页印章同断点隐没（复用既有媒体查询块）
    const narrow = extractBlock(bare, /@media \(max-width: 520px\) \{/)
    expect(narrow, '≤520px 媒体查询块应存在').toBeTruthy()
    expect(
      narrow.match(/\.jyfolio \.jyfolio-feed-masthead::after \{[^}]*\}/)?.[0] ?? '',
      '头版印章窄窗隐没'
    ).toContain('display: none')
    // 反证：阅读页印章（transition 300ms + hover 0.24）与朱丝栏原样保留，未被头版改造波及
    expect(decl(folioRule('\\.juya-issue::after'), 'transition'), '阅读页印章 transition 保留').toContain(
      'opacity 300ms'
    )
    expect(
      css.match(/\.jyfolio \.juya-issue:hover::after \{[^}]*\}/)?.[0] ?? '',
      '阅读页 hover 0.24 保留'
    ).toContain('0.24')
    expect(
      decl(folioRule('\\.juya-issue'), 'background-image'),
      '阅读页朱丝栏保留'
    ).toContain('rgba(179, 69, 46, 0.28)')
  })
})

describe('synthwave 订阅页头版卡内 CRT 质感守卫（2026-10-24，#81：扫描线静纹 + 霓虹辉光细线）', () => {
  // #81 把两件阅读页 CRT 语汇以静帧搬进毛玻璃卡面：扫描线静纹（场景层 .juya-scene 首层
  // 1px/4px repeating 技法，alpha 同值：暗 0.10 / 亮 0.06，#41 同一裁决）与霓虹辉光细线
  // （场景地平线 .juya-scene-grid-persp::before 的 2px + 0 0 18px 4px + --jy-scene-horizon，
  // 量级照搬）。落位裁决：
  // - 扫描线走卡面 background-image 首层（多背景首层绘制在最上层），卡底色拆成
  //   background-color：backdrop-filter 作用于元素背后的内容，与自身背景层互不干扰，
  //   18px 毛玻璃照旧，卡内文字可读性以②的真实对比度实算兜底。
  // - 辉光细线走卡面 ::after 常规流收尾：有 host 时即紧随 domain（host 行之下）；
  //   空 URL 派生不出 hostname 时细线随卡片照常收尾 —— 它是卡面的地平线，不依附 host
  //   行存在。content '' 对 AT 静默。静帧：零 animation / 零 transition。
  // - 共享场景层零改动：太阳/网格/场景扫描线/场景地平线辉光原值原位，卡内纹理不要求
  //   场景层任何配合（④负证）。

  /** 头版段（synthwave 段内 #73 段头注释（从注释开标记起切，供⑤剥注释）→ 下一道 ===== 场景层分隔线）：
   *  本票全部改动必须落在此区间 */
  const feedSection = (): string => {
    const synthStart = css.indexOf('蒸汽梦核式')
    const from = css.indexOf('/* ---- 订阅页头版 nameplate', synthStart)
    const to = css.indexOf('/* ==========================================================================', from)
    return css.slice(from, to)
  }

  /** 段内首条匹配 opener 的规则块（与 #39 组同一写法） */
  const feedRule = (opener: RegExp): string => extractBlock(feedSection(), opener)

  const NO_EFFECT = /(?:^|[;{\s])(?:animation|transition)\s*:/

  it('① 卡内扫描线静纹：卡面 background 拆层（image 首层 + color 底），分变体同场景 alpha（暗 0.10 / 亮 0.06），毛玻璃与既有卡面声明不被改写', () => {
    const base = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead \{/)
    expect(base, '头版卡面基础规则应存在（空转绿防护）').not.toBe('')
    expect(decl(base, 'background-color'), '卡底色仍走 --jy-card（拆层不换值）').toBe(
      'var(--jy-card)'
    )
    expect(decl(base, 'background-image'), '基础规则不带扫描线，分变体声明').toBe('')
    expect(decl(base, 'backdrop-filter'), '毛玻璃照旧（扫描线在自身背景层，不碰 backdrop）').toBe(
      'blur(18px) saturate(1.15)'
    )
    expect(decl(base, 'box-shadow'), '既有品红外发光不动').toBe('0 0 18px var(--jy-lead-bg)')
    const dark = feedRule(
      /(?:^|\n)\[data-juya-variant='synthwave-dark'\]\.jysynth \.jysynth-feed-masthead \{/
    )
    expect(dark, '暗侧扫描线规则应存在，且为复合选择器形式（变体属性紧贴 .jysynth）').not.toBe('')
    // 渐变允许多行书写（与 folio 朱丝栏同一口径）：归一空白与括号邻接空白后逐 token 断言
    const flat = (value: string): string =>
      value
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        .replace(/\s+/g, ' ')
    const darkImage = flat(decl(dark, 'background-image'))
    expect(darkImage, '1px/4px repeating（场景层同技法）').toContain('repeating-linear-gradient(180deg')
    expect(darkImage, '暗侧 alpha 与场景扫描线同值 0.10').toContain('rgba(0, 0, 0, 0.1) 0 1px')
    expect(darkImage, '1px 线 / 4px 周期').toContain('transparent 1px 4px')
    const light = feedRule(
      /(?:^|\n)\[data-juya-variant='synthwave-light'\]\.jysynth \.jysynth-feed-masthead \{/
    )
    expect(light, '亮侧扫描线规则应存在，且为复合选择器形式').not.toBe('')
    const lightImage = flat(decl(light, 'background-image'))
    expect(lightImage, '亮侧 alpha 与场景扫描线同值 0.06（白天压暗减半）').toContain(
      'rgba(0, 0, 0, 0.06) 0 1px'
    )
    expect(lightImage).toContain('transparent 1px 4px')
  })

  it('② 真实对比度取证：扫描线最暗行上 kicker/h1/domain 仍过 AA（亮侧新最不利 = 扫描线行；暗侧最不利仍是透明行）', () => {
    // 亮侧：暗字对「更暗的底」对比度更低，扫描线行是新最不利 ——
    // 0.62 白卡压 sun-2 #ff2d95（#73 既有最不利口径，合成 #ffafd7，既有实测 8.99/9.67）
    // 再叠 rgba(0,0,0,0.06)（实测约 7.9/8.5，仍过 AA 4.5 且余量充足）。
    const lightBase = overRgba({ rgb: 0xffffff, alpha: 0.62 }, 0xff2d95)
    const lightScanRow = alphaOver(0x000000, 0.06, lightBase)
    expect(lightScanRow, '扫描线行确实比透明行更暗（纹理方向正确）').toBeLessThan(lightBase)
    const lightBlock = variantBlock('synthwave-light')
    expect(
      contrast(tokenHex(lightBlock, '--jy-heading'), lightScanRow),
      'h1（实色 --jy-heading）/ 扫描线最暗行 ≥ AA'
    ).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(tokenHex(lightBlock, '--jy-text'), lightScanRow),
      'kicker/domain（--jy-text）/ 扫描线最暗行 ≥ AA'
    ).toBeGreaterThanOrEqual(4.5)
    // 暗侧：亮字对「更暗的底」对比度更高，扫描线只帮忙；最不利仍是透明行
    // （#73 口径：0.62 卡压 sun-1 #ffe14d = #6d5a35，既有 5.69 / 5.18）。
    const darkBase = overRgba({ rgb: 0x140826, alpha: 0.62 }, 0xffe14d)
    const darkBlock = variantBlock('synthwave-dark')
    expect(
      contrast(tokenHex(darkBlock, '--jy-heading'), darkBase),
      'h1 / 暗侧最不利透明行 ≥ AA（扫描线不改写该口径）'
    ).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(tokenHex(darkBlock, '--jy-text'), darkBase),
      'kicker/domain / 暗侧最不利透明行 ≥ AA'
    ).toBeGreaterThanOrEqual(4.5)
    expect(
      alphaOver(0x000000, 0.1, darkBase),
      '暗侧扫描线行比透明行更暗 → 对亮字对比度只增不减'
    ).toBeLessThan(darkBase)
  })

  it('③ 霓虹辉光细线：卡面 ::after 静帧 echo 场景地平线（2px + 0 0 18px 4px + --jy-scene-horizon），AT 静默、零动效', () => {
    const line = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead::after \{/)
    expect(line, '辉光细线规则应存在（空转绿防护）').not.toBe('')
    expect(decl(line, 'content'), "伪元素承载，content '' 对 AT 静默").toBe("''")
    expect(decl(line, 'display'), '常规流收尾（有 host 时紧随 host 行，无 host 时随卡收尾）').toBe(
      'block'
    )
    expect(decl(line, 'height'), '场景地平线同值 2px').toBe('2px')
    expect(decl(line, 'background'), '色取既有场景 token，不新增字面色').toBe(
      'var(--jy-scene-horizon)'
    )
    expect(decl(line, 'box-shadow'), '辉光量级照搬场景地平线 0 0 18px 4px').toBe(
      '0 0 18px 4px var(--jy-scene-horizon)'
    )
    expect(line, '静帧：零 animation / 零 transition').not.toMatch(NO_EFFECT)
  })

  it('④ 共享场景层零改动：地平线辉光源规则、场景扫描线（暗 0.10 / 亮 0.06）与订阅页网格补偿原值原位', () => {
    const horizon = extractBlock(css, /(?:^|\n)\.juya-scene-grid-persp::before \{/)
    expect(horizon, '场景地平线规则应存在').not.toBe('')
    expect(decl(horizon, 'height'), 'echo 源未被顺手改写').toBe('2px')
    expect(decl(horizon, 'background')).toBe('var(--jy-scene-horizon)')
    expect(decl(horizon, 'box-shadow')).toBe('0 0 18px 4px var(--jy-scene-horizon)')
    const sceneDark = extractBlock(
      css,
      /(?:^|\n)\[data-juya-variant='synthwave-dark'\]\.jysynth \.juya-scene \{/
    )
    expect(decl(sceneDark, 'background-image'), '场景暗侧扫描线原样').toContain(
      'rgba(0, 0, 0, 0.1) 0 1px'
    )
    const sceneLight = extractBlock(
      css,
      /(?:^|\n)\[data-juya-variant='synthwave-light'\]\.jysynth \.juya-scene \{/
    )
    expect(decl(sceneLight, 'background-image'), '场景亮侧扫描线原样').toContain(
      'rgba(0, 0, 0, 0.06) 0 1px'
    )
    expect(
      decl(
        extractBlock(css, /(?:^|\n)\.jysynth:has\(> \.juya-feed\) \.juya-scene-grid-persp \{/),
        'bottom'
      ),
      '订阅页网格补偿（#40）原样'
    ).toBe('88px')
  })

  it('⑤ 头版段构成色只用既有值；全段零动画零过渡；V1 骨架（kicker/h1/domain 排法与字体）不动', () => {
    const bare = feedSection().replace(/\/\*[\s\S]*?\*\//g, ' ')
    expect(bare, '头版段零 animation/transition（V2 静帧纪律）').not.toMatch(NO_EFFECT)
    // 构成色白名单：本票只引入场景扫描线既有 alpha，其余为 V1 既有值
    const found = [...bare.matchAll(/%23[0-9a-fA-F]{6}|rgba?\([^)]*\)/g)].map((m) => m[0])
    const allowed = new Set([
      'rgba(0, 0, 0, 0.1)', // 场景暗侧扫描线既有值（#36）
      'rgba(0, 0, 0, 0.06)', // 场景亮侧扫描线既有值（#41）
      'rgba(255, 230, 255, 0.45)', // V1 h1 暗侧描边（既有）
      'rgba(74, 7, 54, 0.28)' // V1 h1 亮侧描边（既有）
    ])
    const stray = [...new Set(found)].filter((color) => !allowed.has(color))
    expect(stray, `头版段出现白名单外色值：${stray.join(', ')}`).toEqual([])
    const base = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead \{/)
    expect(decl(base, 'padding'), 'V1 卡面内衬不动').toBe('40px 24px 28px')
    expect(decl(base, 'border'), '1px 边不动（毛玻璃卡面轮廓照旧）').toBe('1px solid var(--jy-border)')
    const kicker = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead-kicker \{/)
    expect(decl(kicker, 'font-size')).toBe('11px')
    expect(decl(kicker, 'color')).toBe('var(--jy-text)')
    const h1 = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead h1 \{/)
    expect(decl(h1, 'font-size')).toBe('clamp(40px, 7vw, 72px)')
    expect(decl(h1, 'color')).toBe('var(--jy-heading)')
    const domain = feedRule(/(?:^|\n)\.jysynth \.jysynth-feed-masthead-domain \{/)
    expect(decl(domain, 'font-size')).toBe('11px')
    expect(decl(domain, 'color')).toBe('var(--jy-text)')
  })
})

describe('pop 订阅页头版印刷硬影与爆炸星守卫（2026-10-24，#82：阅读页 h1 硬影与爆炸星静帧搬入标题面板）', () => {
  // #82 把阅读页刊头两件波普语汇以「现值搬运」落进订阅页头版标题面板：
  // - 印刷硬影：h1 text-shadow 3px 3px 0 rgba(0,0,0,.28)（阅读页刊头 h1 同值）。头版 h1 是
  //   白字实色（var(--jy-on-accent)，非 background-clip:text），text-shadow 可用——仓库硬约束
  //   只禁「渐变字」用 text-shadow（y2k/nocturne 已踩坑的 Chromium 绘制顺序陷阱）。
  // - 爆炸星：h1::before 36px 白色星形 SVG data URI（与阅读页 .jypop .juya-masthead h1::before
  //   逐字节同源）、left -40px top -12px rotate(-8deg)。落位沿用阅读页「h1 左移留白 + ::before
  //   负偏移」技法：头版标题面板 padding-left 24px + h1 margin-left 16px = 40px 左留白 ≥ 36px
  //   星形，星形盒（h1 局部 -40..-4）整体收在文字盒外，不压字；kicker 在 h1 上方 12px 沟槽处，
  //   星形顶缘贴沟槽起线，与 2° 斜置贴纸的下沉角（在贴纸右端）不相交。空 content 对辅助技术
  //   静默（不进朗读树、不进焦点顺序）；头版静帧，零 hover 零动画零 transition。
  // 不变量：V1 面板拼贴（品红标题面板/host 面板/Ben-Day 色带/贴纸 kicker/斜置 h1）不动；
  // 阅读页爆炸星与 h1 硬影原样保留。

  const NO_EFFECT = /(?:^|[;{\s])(?:animation|transition)\s*:/

  /** 头版段（.jypop .jypop-feed-masthead 首条规则 → 下一段「90 年代报刊式」段头） */
  const feedSection = (): string => {
    const from = css.indexOf('.jypop .jypop-feed-masthead {')
    const to = css.indexOf('90 年代报刊式')
    expect(from, '头版段起点应存在').toBeGreaterThan(0)
    expect(to, '下一段段头应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }

  it('① h1 印刷硬影：3px 3px 0 rgba(0,0,0,.28) 与阅读页刊头 h1 同值；h1 白字实色可安全用 text-shadow', () => {
    const h1 = popRule('\\.jypop-feed-masthead h1')
    expect(h1, '头版 h1 规则应存在（空转绿防护）').toBeTruthy()
    expect(decl(h1, 'text-shadow'), '硬影与阅读页刊头 h1 同值').toBe(
      '3px 3px 0 rgba(0, 0, 0, 0.28)'
    )
    expect(decl(h1, 'color'), '白字实色（非 background-clip:text，text-shadow 安全）').toBe(
      'var(--jy-on-accent)'
    )
    expect(
      h1,
      '硬影不得伴随 background-clip（仓库硬约束：渐变字禁 text-shadow，Chromium 绘制顺序）'
    ).not.toContain('background-clip')
    // 同值来源：阅读页刊头 h1 硬影原样保留，未被头版搬运波及
    expect(decl(popRule('\\.juya-masthead h1'), 'text-shadow')).toBe(
      '3px 3px 0 rgba(0, 0, 0, 0.28)'
    )
  })

  it('② 爆炸星静帧搬入：h1::before 36px 白色星形 SVG、left -40px top -12px rotate -8deg，AT 静默零动效', () => {
    const star = popRule('\\.jypop-feed-masthead h1::before')
    expect(star, '爆炸星 ::before 规则应存在（空转绿防护）').toBeTruthy()
    expect(decl(star, 'content'), '伪元素承载，空 content 对 AT 静默').toBe("''")
    expect(decl(star, 'position')).toBe('absolute')
    expect(decl(star, 'left'), '阅读页现值 left -40px').toBe('-40px')
    expect(decl(star, 'top'), '阅读页现值 top -12px').toBe('-12px')
    expect(decl(star, 'width'), '阅读页现值 36×36').toBe('36px')
    expect(decl(star, 'height')).toBe('36px')
    expect(decl(star, 'transform'), '阅读页现值 rotate(-8deg)').toBe('rotate(-8deg)')
    expect(star, '星形为阅读页同款 SVG data URI').toContain('data:image/svg+xml')
    expect(star, '白色填充沿用阅读页现值 %23ffffff').toContain('%23ffffff')
    expect(star, '头版静帧：零 animation / 零 transition').not.toMatch(NO_EFFECT)
  })

  it('③ 落位不压字：面板内衬 24px + h1 左缩进 16px = 40px 留白 ≥ 36px 星形，星形右缘收在文字盒外', () => {
    const h1 = popRule('\\.jypop-feed-masthead h1')
    expect(decl(h1, 'position'), '星形定位参照（阅读页同技法）').toBe('relative')
    const marginLeft = Number.parseFloat(decl(h1, 'margin-left'))
    expect(Number.isNaN(marginLeft), 'h1 左缩进应可解析').toBe(false)
    const panel = popRule('\\.jypop-feed-masthead-panel')
    const panelPaddingLeft = Number.parseFloat(decl(panel, 'padding').split(/\s+/)[3] ?? '')
    expect(
      panelPaddingLeft + marginLeft,
      '面板内衬 + h1 左缩进 ≥ 星形宽（星形整体收在面板左留白内）'
    ).toBeGreaterThanOrEqual(36)
    const star = popRule('\\.jypop-feed-masthead h1::before')
    const starRight = Number.parseFloat(decl(star, 'left')) + Number.parseFloat(decl(star, 'width'))
    expect(starRight, '星形右缘 ≤ 0，整体在 h1 文字盒外（不压字）').toBeLessThanOrEqual(0)
  })

  it('④ V1 面板拼贴零回归：标题面板/host 面板/贴纸 kicker/斜置 h1/色带关键声明不动；全段零动效、构成色只用既有值', () => {
    const bare = feedSection().replace(/\/\*[\s\S]*?\*\//g, ' ')
    expect(bare, '头版段零 animation/transition（V2 静帧纪律）').not.toMatch(NO_EFFECT)
    // 构成色白名单：#82 只引入阅读页既有两值（星形白填充 + h1 硬影黑影），其余头版段零字面色
    const found = [...bare.matchAll(/%23[0-9a-fA-F]{6}|rgba?\([^)]*\)/g)].map((m) => m[0])
    const allowed = new Set(['%23ffffff', 'rgba(0, 0, 0, 0.28)'])
    const stray = [...new Set(found)].filter((color) => !allowed.has(color))
    expect(stray, `头版段出现白名单外色值：${stray.join(', ')}`).toEqual([])
    const panel = popRule('\\.jypop-feed-masthead-panel')
    expect(decl(panel, 'background'), '标题面板品红底不动').toBe('var(--jy-accent)')
    expect(decl(panel, 'border')).toBe('3px solid var(--jy-border)')
    expect(decl(panel, 'box-shadow'), '蓝色硬位移影不动').toBe('6px 6px 0 var(--jy-link)')
    const kicker = popRule('\\.jypop-feed-masthead-kicker')
    expect(decl(kicker, 'background'), '贴纸反白底不动').toBe('var(--jy-heading)')
    expect(decl(kicker, 'color')).toBe('var(--jy-bg)')
    expect(decl(kicker, 'transform'), '贴纸 +2° 斜置不动').toBe('rotate(2deg)')
    const h1 = popRule('\\.jypop-feed-masthead h1')
    expect(decl(h1, 'font-size'), '大字档位不动').toBe('clamp(40px, 6.5vw, 68px)')
    expect(decl(h1, 'transform'), 'h1 -1.5° 斜置不动').toBe('rotate(-1.5deg)')
    const side = popRule('\\.jypop-feed-masthead-side')
    expect(decl(side, 'background'), 'host 面板奶油底不动').toBe('var(--jy-card)')
    expect(decl(side, 'box-shadow')).toBe('6px 6px 0 var(--jy-link)')
    const strip = popRule('\\.jypop-feed-masthead-strip')
    expect(decl(strip, 'height'), 'Ben-Day 色带高度不动').toBe('22px')
    expect(decl(strip, 'pointer-events'), '色带不进指针路径不动').toBe('none')
  })
})

describe('nocturne-light 破晓守卫（2026-10-31，设计稿 nocturne-light.md）', () => {
  // 需求来源：docs/juyathemesworks/nocturne/nocturne-light.md
  //   范围仅 nocturne-light；暗侧封版零改动；共享 Scene / 订阅页头版只允许加亮侧覆写；
  //   字体本轮不改；muted 4.32 必须修到 AA；导语专用文字档、概览焦点环按现有门槛。
  const LIGHT = 'nocturne-light'
  const PREFIX = "[data-juya-variant='nocturne-light'].jynoct"
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const lightRule = (rest: string): string =>
    extractBlock(css, new RegExp(`${esc(`${PREFIX} ${rest}`)}\\s*\\{`))
  const rgbaAt = (src: string, name: string): { rgb: number; alpha: number } => {
    const m = decl(src, name).match(
      /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/
    )
    return m
      ? { rgb: (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]), alpha: Number(m[4]) }
      : { rgb: Number.NaN, alpha: Number.NaN }
  }
  const lightBlock = (): string => variantBlock(LIGHT)

  it('① 亮侧 token：muted 修到 AA，新增导语专用 --jy-lead-text；字体栈本轮不动', () => {
    const block = lightBlock()
    expect(block, 'nocturne-light token 块应存在').toBeTruthy()
    const bg = tokenHex(block, '--jy-bg')
    const muted = tokenHex(block, '--jy-muted')
    const leadText = tokenHex(block, '--jy-lead-text')
    const leadBg = rgbaAt(block, '--jy-lead-bg')
    const text = tokenHex(block, '--jy-text')
    const accent = tokenHex(block, '--jy-accent')
    const focus = tokenHex(block, '--jy-focus')
    expect(bg, '--jy-bg 应保持 #fbfbfc').toBe(0xfbfbfc)
    expect(muted, 'muted AA 校准后应为 #5f6069（设计稿候选 #66676f 在晨霞最暗面上差 0.03）').toBe(0x5f6069)
    expect(leadText, '亮侧须新增 --jy-lead-text（专用记账）').not.toBeNaN()
    expect([muted, text], '--jy-lead-text 不得退化成复用 muted/text').not.toContain(leadText)
    expect(accent, 'accent 保持靛蓝 #4f5ed8').toBe(0x4f5ed8)
    expect(focus, 'focus 保持靛蓝 #4f5ed8').toBe(0x4f5ed8)
    expect(leadBg.alpha, '导语底保持 4% 暗层').toBeCloseTo(0.04, 4)
    expect(leadBg.rgb, '导语底色相保持 #0f0f18').toBe(0x0f0f18)

    // 计算面：页面底 + 4% 导语底；hover 再叠同值层（共享 .jynoct .juya-entry:hover）
    const leadSurface = alphaOver(leadBg.rgb, leadBg.alpha, bg)
    const hoverSurface = alphaOver(leadBg.rgb, leadBg.alpha, leadSurface)
    expect(contrast(muted, leadSurface), 'muted 对导语底须 ≥ AA 4.5').toBeGreaterThanOrEqual(4.5)
    expect(contrast(muted, hoverSurface), 'muted 对 hover∩导语仍须 ≥ AA 4.5').toBeGreaterThanOrEqual(4.5)
    expect(contrast(leadText, leadSurface), '导语专用档对导语底须 ≥ AA 4.5').toBeGreaterThanOrEqual(4.5)
    expect(contrast(leadText, hoverSurface), '导语专用档对 hover∩导语仍须 ≥ AA 4.5').toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(text, leadSurface) - contrast(leadText, leadSurface),
      '导语档应低于正文一档（层级不靠压暗到 AA 以下）'
    ).toBeGreaterThan(0.5)

    // 设计稿 §7/§8：字体本轮不改（仍是本机未安装的 Inter/SF Pro 栈）
    expect(block, '--jy-font-heading 保持原 Inter 栈').toContain(
      "--jy-font-heading: Inter, 'SF Pro Display'"
    )
    expect(block, '--jy-font-body 保持原 Inter 栈').toContain(
      "--jy-font-body: Inter, 'SF Pro Text'"
    )
  })

  it('② 亮侧导语：专用文字档 + 晨光/青绿渐变竖线，opaque 峰值对导语底 ≥3；无外发光', () => {
    const rule = lightRule('.juya-lead')
    expect(rule, "亮侧导语规则 [data-juya-variant='nocturne-light'].jynoct .juya-lead 应存在").toBeTruthy()
    expect(decl(rule, 'color'), '导语文字须走专用记号').toBe('var(--jy-lead-text)')
    expect(decl(rule, 'border-left'), '竖线保留 3px 几何占位并置透明').toBe('3px solid transparent')
    const gradient = decl(rule, 'background-image')
    expect(gradient, '竖线应为晨光→青绿渐变').toMatch(/linear-gradient\(\s*to bottom/)
    const stops = [...gradient.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0])
    expect(stops, '渐变须恰有两个不透明色标（晨光→青绿）').toHaveLength(2)
    expect(stops, '晨光端应为 AA 校准后的深珊瑚 #c24d36').toContain('#c24d36')
    expect(stops, '青绿端应为 #2f7f78').toContain('#2f7f78')
    expect(decl(rule, 'background-size'), '渐变只落在 3px 边框条上').toBe('3px 100%')
    expect(decl(rule, 'background-origin'), '与 clip 同为 border-box（避免透出裸页面底）').toBe('border-box')
    expect(decl(rule, 'background-clip')).toBe('border-box')
    expect(rule, '不得引入外发光（text-shadow/box-shadow 均禁）').not.toMatch(
      /text-shadow|box-shadow/
    )
    expect(rule, '亮侧新规则零 animation/transition').not.toMatch(/\b(?:animation|transition)\b/)

    const block = lightBlock()
    const leadBg = rgbaAt(block, '--jy-lead-bg')
    const surface = alphaOver(leadBg.rgb, leadBg.alpha, tokenHex(block, '--jy-bg'))
    for (const stop of stops) {
      expect(
        contrast(Number.parseInt(stop.slice(1), 16), surface),
        `${stop} 对导语底须 ≥ 非文本 UI 3:1`
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('③ 亮侧概览焦点环：完整 outline 简写 + 2px 间隙，对页面底 ≥3', () => {
    const rule = lightRule('.juya-overview a:focus-visible')
    expect(rule, '亮侧概览焦点环规则应存在').toBeTruthy()
    expect(decl(rule, 'outline'), '必须是含宽度/样式/取色的完整简写（UA auto 不读 outline-color）').toBe(
      '2px solid var(--jy-focus)'
    )
    expect(decl(rule, 'outline-offset'), '与底座留 2px 间隙').toBe('2px')
    expect(rule, '不得退化成 outline: auto / none').not.toMatch(/outline\s*:\s*(?:auto|none)\b/)
    expect(rule, '不得只改 outline-color').not.toMatch(/outline-color/)
    const block = lightBlock()
    expect(
      contrast(tokenHex(block, '--jy-focus'), tokenHex(block, '--jy-bg')),
      '焦点环对页面底 ≥ 非文本 UI 3:1'
    ).toBeGreaterThanOrEqual(3)
  })

  it('④ 亮侧 H1：深墨字保持不变，新增晨光/青绿细线；不做整条晨霞渐变大字', () => {
    // 既有亮侧 H1 规则保持逐字节不变（仍是墨色渐变）
    const h1 = lightRule('.juya-masthead h1')
    expect(h1, '亮侧 H1 规则应存在').toContain(
      'background: linear-gradient(180deg, #17181d, #3a3b44);'
    )
    expect(h1, 'H1 不得改成整条晨霞渐变大字').not.toContain('#ff8a6b')
    expect(h1, 'H1 不得继承暗侧辉光').not.toMatch(/drop-shadow|animation/)

    const line = lightRule('.juya-masthead h1::after')
    expect(line, 'H1 晨光细线规则应存在').toBeTruthy()
    expect(line, '细线为装饰伪元素').toContain("content: ''")
    expect(line, '细线绝对定位、不参与布局').toMatch(/position:\s*absolute/)
    expect(decl(line, 'height'), '细线高度 2px').toBe('2px')
    expect(decl(line, 'width'), '细线宽度 84px').toBe('84px')
    const gradient = decl(line, 'background')
    expect(gradient, '细线为晨光→晨金→青绿渐变').toMatch(
      /linear-gradient\(90deg,\s*#ff8a6b\s+0%,\s*#ffd27a\s+44%,\s*#2f7f78\s+100%\)/
    )
    // 定位上下文：h1 自身 relative（不改 masthead 布局）
    expect(h1, 'H1 须为细线提供定位上下文').toMatch(/position:\s*relative/)
  })

  it('⑤ 暗侧封版负对照：token、导语、焦点环取值一字节不动', () => {
    const dark = variantBlock('nocturne-dark')
    expect(dark, '--jy-bg 仍为深靛蓝黑 #0e0c18').toContain('--jy-bg: #0e0c18;')
    expect(dark, '--jy-muted 仍为 #9a9ba6').toContain('--jy-muted: #9a9ba6;')
    expect(dark, '--jy-lead-text 仍为 #adb0b8').toContain('--jy-lead-text: #adb0b8;')
    expect(dark, '--jy-accent 仍为 #6e7bff').toContain('--jy-accent: #6e7bff;')
    const darkLead = css.match(
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-lead\s*\{[^}]*\}/
    )?.[0] ?? ''
    expect(darkLead, '暗侧导语规则仍存在').toBeTruthy()
    expect(darkLead, '暗侧导语仍消费 --jy-lead-text').toContain('color: var(--jy-lead-text)')
    expect(darkLead, '暗侧导语底色仍走 --jy-lead-bg').toContain('background: var(--jy-lead-bg)')
    expect(css, '暗侧概览焦点环仍为 2px solid var(--jy-focus)').toContain(
      "[data-juya-variant='nocturne-dark'].jynoct .juya-overview a:focus-visible {\n  outline: 2px solid var(--jy-focus);"
    )
  })

  it('⑥ 破晓雾场：亮侧 nebula 为晨霞/冷底九层渐变，静态；暗侧三层与共享预设不动', () => {
    const rule = lightRule('.juya-scene-nebula')
    expect(rule, '亮侧 nebula 覆写应存在').toBeTruthy()
    expect(rule.slice(0, rule.indexOf('{')).trim(), '必须写亮侧复合形态').toBe(
      `${PREFIX} .juya-scene-nebula`
    )
    // 九层：左下晨霞（珊瑚/杏/蜜桃/晨金/玫瑰）+ 右上冷底（青瓷/青绿/长春花/薰衣草）
    expect(rule, '晨霞珊瑚 token').toContain('--jy-dawn-coral: rgba(255, 138, 107, 0.4);')
    expect(rule, '晨霞杏 token').toContain('--jy-dawn-apricot: rgba(255, 178, 122, 0.36);')
    expect(rule, '晨霞蜜桃 token').toContain('--jy-dawn-peach: rgba(255, 208, 176, 0.44);')
    expect(rule, '晨金 token').toContain('--jy-dawn-gold: rgba(255, 210, 122, 0.32);')
    expect(rule, '玫瑰过渡 token').toContain('--jy-dawn-rose: rgba(243, 166, 184, 0.34);')
    expect(rule, '青瓷 token').toContain('--jy-dawn-celadon: rgba(167, 200, 182, 0.36);')
    expect(rule, '青绿 token').toContain('--jy-dawn-teal: rgba(47, 127, 120, 0.16);')
    expect(rule, '冷底长春花 token').toContain('--jy-dawn-peri: rgba(238, 240, 251, 0.86);')
    expect(rule, '冷底薰衣草 token').toContain('--jy-dawn-cold: rgba(233, 235, 255, 0.72);')
    expect((rule.match(/radial-gradient\(/g) ?? []).length, '九层径向渐变').toBe(9)
    expect(rule, '曲线是结构、晨雾才动：nebula 本体零 animation 声明').not.toMatch(
      /(?:^|[;{\s])animation\s*:/
    )
    // 暗侧封版：三层取值一字节不动
    const dark = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-nebula\s*\{[^}]*\}/
    )
    expect(dark, '暗侧 n1 仍为 0.105').toContain('--jy-nebula-1: rgba(110, 123, 255, 0.105);')
    expect(dark, '暗侧 n2 仍为 0.05').toContain('--jy-nebula-2: rgba(90, 160, 255, 0.05);')
    expect(dark, '暗侧 n3 仍为 0.03').toContain('--jy-nebula-3: rgba(200, 90, 180, 0.03);')
    // 共享预设中性默认不动
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-nebula\s*\{/)
    expect(shared, '共享 nebula 默认 alpha 不改').toContain('--jy-nebula-1: rgba(255, 255, 255, 0.045);')
    expect(shared, '共享 nebula 默认 alpha 不改').toContain('--jy-nebula-2: rgba(255, 255, 255, 0.028);')
    expect(shared, '共享 nebula 默认 alpha 不改').toContain('--jy-nebula-3: rgba(255, 255, 255, 0.018);')
  })

  it('⑦ 晨光弧/流云带/等高线：亮侧 stars 改为静态细节层，不再 twinkle；共享星野不动', () => {
    const rule = lightRule('.juya-scene-stars')
    expect(rule, '亮侧 stars 覆写应存在').toBeTruthy()
    expect(rule, '亮侧不再使用共享 twinkle').toMatch(/(?:^|[;{\s])animation:\s*none\s*;/)
    expect(rule, '晨光弧（蜜桃→珊瑚窄环带）').toContain(
      'rgba(255, 208, 176, 0.5) 64%'
    )
    expect(rule, '等高线为沿弧走向的 repeating-radial-gradient').toContain('repeating-radial-gradient')
    expect((rule.match(/repeating-radial-gradient\(/g) ?? []).length, '两组等高线').toBe(2)
    expect(rule, '青绿等高线').toContain('rgba(47, 127, 120, 0.13)')
    expect(rule, '晨光等高线').toContain('rgba(255, 138, 107, 0.12)')
    expect(rule, '正文列中心最低的横向 mask').toMatch(
      /-webkit-mask-image:\s*linear-gradient\(\s*90deg/
    )
    expect(rule, '标准 mask 同步').toMatch(/(?:^|[;{\s])mask-image:\s*linear-gradient\(\s*90deg/)
    // 共享星野（y2k）一字节不动
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-stars\s*\{/)
    expect(shared, '共享星野 twinkle 不改').toContain('animation: jy-twinkle 5s ease-in-out infinite alternate')
    expect(shared, '共享星野尺寸不改').toContain('background-size: 260px 260px, 180px 180px, 340px 340px')
    // 暗侧亮星两层不动
    const darkStars = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-stars\s*\{[^}]*\}/
    )
    expect(darkStars, '暗侧亮星 11s 慢闪不改').toContain('animation: jy-noct-stars-a 11s')
    const darkStarsAfter = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-scene-stars::after\s*\{[^}]*\}/
    )
    expect(darkStarsAfter, '暗侧远层 14s 慢闪不改').toContain('animation: jy-noct-stars-b 14s')
  })

  it('⑧ 晨露 + 120s 晨雾漂移：只动 transform；RM 显式复位；共享 dust 预设不动', () => {
    const rule = lightRule('.juya-scene-dust')
    expect(rule, '亮侧 dust 覆写应存在').toBeTruthy()
    expect(rule, '亮侧 dust 本体必须是静态晨露（覆盖共享 96s 漂移）').toMatch(
      /(?:^|[;{\s])animation:\s*none\s*;/
    )
    expect(rule, '晨露青绿点色').toContain('--jy-dawn-dew: rgba(47, 127, 120, 0.18);')
    expect(rule, '晨露晨光点色').toContain('--jy-dawn-dew-warm: rgba(194, 77, 54, 0.16);')
    expect(rule, '晨露按六层平铺').toMatch(/background-size:\s*52px 52px, 76px 76px, 108px 108px/)

    const mist = lightRule('.juya-scene-dust::after')
    expect(mist, '晨雾漂移层应挂在 ::after').toBeTruthy()
    expect(decl(mist, 'animation'), '约 120s 极慢漂移').toBe(
      'jy-noct-light-mist 120s ease-in-out infinite alternate'
    )
    expect(mist, '不写 will-change（避免 RM/冻结档常驻层栅格噪声；transform 已由合成器处理）').not.toMatch(/will-changes*:/)
    const kf = extractBlock(css, /@keyframes jy-noct-light-mist\s*\{/)
    expect(kf, '晨雾关键帧应存在').toBeTruthy()
    expect(kf, '关键帧只动 transform').not.toMatch(/\b(?:opacity|background-position|filter)\s*:/)
    expect(kf, '位移幅度克制').toContain('translate3d(-1.6%, 0.8%, 0) scale(1.03)')
    expect(kf).toContain('translate3d(1.6%, -0.8%, 0) scale(1.06)')
    // RM：特异性高于共享 RM 块 ⇒ 必须显式再撤一次
    const rm = extractBlocks(css, /@media \(prefers-reduced-motion: reduce\) \{/)
      .map((b) => b.replace(/\/\*[\s\S]*?\*\//g, ' '))
      .find((b) => b.includes(`${PREFIX} .juya-scene-dust::after`)) ?? ''
    expect(rm, '亮侧晨雾必须有 RM 复位').toMatch(/animation:\s*none\s*!important/)
    // 共享 dust 预设一字节不动
    const shared = extractBlock(css, /(?:^|\n)\.juya-scene-dust\s*\{/)
    expect(shared, '共享 dust 96s 漂移不改').toContain('animation: jy-dust-drift 96s ease-in-out infinite alternate')
    expect(shared, '共享 dust 尺寸不改').toContain(
      'background-size: 44px 44px, 44px 44px, 44px 44px, 132px 132px, 132px 132px, 132px 132px'
    )
  })

  it('⑨ 正文列 veil：亮侧 issue 伪元素在文字之下、不拦截交互、中心雾白可读面', () => {
    const rule = lightRule('.juya-issue::before')
    expect(rule, '亮侧正文 veil 应存在').toBeTruthy()
    expect(rule, '装饰层须显式 content').toContain("content: ''")
    expect(rule, 'absolute 覆盖正文列').toMatch(/position:\s*absolute/)
    expect(decl(rule, 'inset'), '覆盖整个 issue 盒').toBe('0')
    expect(decl(rule, 'z-index'), '必须在文字之下（负值，场景之上）').toBe('-1')
    expect(decl(rule, 'pointer-events'), '不得拦截交互').toBe('none')
    const bg = decl(rule, 'background')
    expect(bg, '中心雾白 0.74 可读面').toContain('rgba(251, 251, 252, 0.74) 50%')
    expect(bg, '顶部薰衣草冷雾').toContain('rgba(238, 240, 251, 0.32)')
    expect(bg, '底部晨光暖雾').toContain('rgba(255, 208, 176, 0.12)')
    // 不得引入 overflow:hidden 裁掉焦点环/极光
    const issueRules = [...css.matchAll(/\[data-juya-variant='nocturne-light'\]\.jynoct \.juya-issue[^{]*\{[^}]*\}/g)]
      .map((m) => m[0])
      .join('\n')
    expect(issueRules, '亮侧 issue 规则不得裁剪溢出').not.toMatch(/(?:^|[;\s])overflow(?:-[xy])?\s*:/)
  })

  it('⑩ 不可见暂停：亮侧晨雾与卡片入场必须进暂停清单', () => {
    // 精确取亮侧暂停块（文件前部还有 synthwave / 暗侧 nocturne 的 [data-app-hidden] 块）
    const pause = extractBlock(
      css,
      /\[data-app-hidden\] \[data-juya-variant='nocturne-light'\]\.jynoct \.juya-scene-dust::after,/
    )
    expect(pause, 'nocturne-light 不可见暂停块应存在').toBeTruthy()
    expect(pause, '只声明 animation-play-state').toContain('animation-play-state: paused')
    expect(pause, '亮侧晨雾 ::after 必须在暂停清单').toContain(
      `[data-app-hidden] ${PREFIX} .juya-scene-dust::after`
    )
    expect(pause, '亮侧卡片入场必须在暂停清单').toContain(
      `[data-app-hidden] ${PREFIX} .juya-feed-item`
    )
    expect(pause, '暂停不得改成 animation: none（会丢动画对象）').not.toContain('animation: none')
  })

  it('⑪ 亮侧场景规则全部为复合形态；.juya-root 永无 animation', () => {
    const lightScene = [
      `${PREFIX} .juya-scene-nebula`,
      `${PREFIX} .juya-scene-stars`,
      `${PREFIX} .juya-scene-dust`,
      `${PREFIX} .juya-scene-dust::after`
    ]
    for (const selector of lightScene) {
      expect(ruleBySelector(css, selector), `亮侧场景规则应存在：${selector}`).toBeTruthy()
    }
    expect(css, '不得写变体前缀 + 空格 + .jynoct 的死形态').not.toMatch(
      /\[data-juya-variant='nocturne-light'\]\s+\.jynoct/
    )
    const root = css.slice(css.indexOf('.juya-root {'), css.indexOf('}', css.indexOf('.juya-root {')))
    expect(root, '.juya-root 永无 animation').not.toMatch(/animation\s*:/)
  })

  it('⑫ 亮侧订阅卡：晨雾白 0.7 + blur 14px；不支持模糊时回落半透明白；暗侧卡面不动', () => {
    const rule = lightRule('.juya-feed-item')
    expect(rule, '亮侧订阅卡规则应存在').toBeTruthy()
    expect(decl(rule, 'background'), '晨雾白 0.7').toBe('rgba(255, 255, 255, 0.7)')
    expect(decl(rule, '-webkit-backdrop-filter'), '毛玻璃模糊 14px（设计稿只要求模糊）').toBe(
      'blur(14px)'
    )
    expect(decl(rule, 'backdrop-filter'), '标准属性同步写').toBe('blur(14px)')
    // 不支持 backdrop-filter 的引擎：退回更实的半透明白（仍能透出晨光，但不糊）
    const supports = css.match(/@supports not \(backdrop-filter: blur\(1px\)\) \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(supports, '必须有不支持模糊的回落块').toBeTruthy()
    expect(supports, '回落块内选择器仍为亮侧复合形态').toContain(`${PREFIX} .juya-feed-item`)
    expect(
      supports,
      '回落外观为半透明白 0.9（不是纯白、也不是 0.7 的无模糊版）'
    ).toContain('background: rgba(255, 255, 255, 0.9);')
    // 暗侧卡面（2026-10-31 封版）一字节不动
    const dark = extractBlock(
      css,
      /\[data-juya-variant='nocturne-dark'\]\.jynoct \.juya-feed-item\s*\{[^}]*\}/
    )
    expect(dark, '暗侧卡面仍为 rgba(20,19,28,0.68)').toContain(
      'background: rgba(20, 19, 28, 0.68);'
    )
    expect(dark, '暗侧毛玻璃 18px/125% 不动').toContain('blur(18px) saturate(125%)')
  })

  it('⑬ 亮侧订阅页头版：晨光弧/云端带只覆写亮侧；暗侧极光正本不动', () => {
    const container = lightRule('.jynoct-feed-masthead')
    expect(container, '亮侧头版容器底边线覆写应存在').toBeTruthy()
    const line = decl(container, 'background-image')
    expect(line, '底边线为晨光→晨金→青绿渐变').toContain('rgba(255, 138, 107, 0.5)')
    expect(line, '底边线青绿端').toContain('rgba(47, 127, 120, 0.4)')
    expect(line, '文字白雾为径向渐隐（不是硬边满盒白板）').toContain('radial-gradient(')
    expect(line, '白雾在 88% 处透明').toContain('transparent 88%')
    // 底边线几何仍由共享规则承担；亮侧另加一层文字可读白雾（两层尺寸/位置显式写出）
    expect(container, '不得改边框/定位').not.toMatch(/(?:^|[;{\s])(?:border|position)\s*:/)
    expect(decl(container, 'background-size'), '底边线 1px + 文字白雾满盒').toBe(
      '100% 1px, 100% 100%'
    )
    expect(decl(container, 'background-position'), '线贴底、白雾铺满').toBe(
      'left bottom, left top'
    )

    const before = lightRule('.jynoct-feed-masthead::before')
    expect(before, '亮侧前层晨光弧应存在').toBeTruthy()
    expect(before, '前层晨光珊瑚').toContain('rgba(255, 138, 107, 0.62)')
    expect(before, '前层晨金').toContain('rgba(255, 210, 122, 0.4)')
    expect(before, '前层文字可读白雾（kicker/h1 区 0.82）').toContain('rgba(251, 251, 252, 0.82) 45%')
    expect(before, '顶部保留晨光带可见度').toContain('rgba(251, 251, 252, 0.18) 0%')
    expect(before, '亮侧头版零动效').not.toMatch(/\b(?:animation|transition)\b/)
    expect(before, '不得覆盖共享分层的 z-index').not.toMatch(/z-index\s*:/)
    const after = lightRule('.jynoct-feed-masthead::after')
    expect(after, '亮侧后层青瓷/青绿云端带应存在').toBeTruthy()
    expect(after, '后层青瓷').toContain('rgba(167, 200, 182, 0.42)')
    expect(after, '后层青绿').toContain('rgba(47, 127, 120, 0.22)')
    expect(after, '亮侧头版零动效').not.toMatch(/\b(?:animation|transition)\b/)

    // 暗侧共享极光正本：几何/色值不动（无变体前缀的共享规则仍是暗侧取值）
    const sharedBefore = extractBlock(css, /(?:^|\n)\.jynoct \.jynoct-feed-masthead::before\s*\{/)
    expect(sharedBefore, '共享前层亮脊仍为 rgba(214,236,255,0.92)').toContain(
      'rgba(214, 236, 255, 0.92)'
    )
    expect(sharedBefore, '共享前层青蓝幕帘仍为 rgba(90,160,255,0.42)').toContain(
      'rgba(90, 160, 255, 0.42)'
    )
    expect(sharedBefore, '共享前层静帧 opacity 仍为 0.81').toContain('opacity: 0.81')
    // 注意：共享的 `::before, ::after` 分组定位规则（第二行正是 `…::after {`）会先命中，
    // 故按「含背景色的那条」精确取后层专属规则。
    const sharedAfter = extractBlocks(css, /(?:^|\n)\.jynoct \.jynoct-feed-masthead::after\s*\{/)
      .find((b) => b.includes('rgba(200, 90, 180')) ?? ''
    expect(sharedAfter, '共享后层品红仍为 rgba(200,90,180,0.5)').toContain(
      'rgba(200, 90, 180, 0.5)'
    )
    expect(sharedAfter, '共享后层静帧 opacity 仍为 0.76').toContain('opacity: 0.76')
    const sharedLine = extractBlock(css, /(?:^|\n)\.jynoct \.jynoct-feed-masthead\s*\{/)
    expect(sharedLine, '共享底边线仍为青白→靛蓝').toContain('rgba(214, 236, 255, 0.22)')
    expect(sharedLine, '共享底边线靛蓝段').toContain('rgba(110, 123, 255, 0.4)')
    // 亮侧 H1 仍为墨色渐变
    const h1 = extractBlock(
      css,
      /\[data-juya-variant='nocturne-light'\]\.jynoct \.jynoct-feed-masthead h1\s*\{[^}]*\}/
    )
    expect(h1, '亮侧头版 H1 仍为墨色渐变').toContain(
      'background: linear-gradient(180deg, var(--jy-heading), var(--jy-text));'
    )
    expect(h1, '亮侧头版 H1 不继承暗侧靛蓝辉光').toContain('filter: none;')
    // 2026-10-31 AA 校准：kicker 用既有 --jy-link 靛蓝（accent token 不动）
    const kicker = lightRule('.jynoct-feed-masthead-kicker')
    expect(kicker, '亮侧头版 kicker AA 校准规则应存在').toBeTruthy()
    expect(decl(kicker, 'color'), 'kicker 用既有 link 靛蓝，不改 accent token').toBe(
      'var(--jy-link)'
    )
    const domain = lightRule('.jynoct-feed-masthead-domain')
    expect(domain, '亮侧头版 host AA 校准规则应存在').toBeTruthy()
    expect(decl(domain, 'color'), 'host 用正文墨色抬到 AA 以上').toBe('var(--jy-text)')
    // 设计稿 §5：概览序号补回 accent（不加微光）
    const overviewIndex = lightRule('.juya-overview .juya-index')
    expect(overviewIndex, '亮侧概览序号规则应存在').toBeTruthy()
    expect(decl(overviewIndex, 'color'), '概览序号取更深靛蓝 --jy-link（AA 校准）').toBe('var(--jy-link)')
    expect(overviewIndex, '不加微光（与暗侧角色区分语义一致）').not.toMatch(/filter|drop-shadow/)
  })

  it('⑭ 亮侧字面色规则均带「取色来源 + 对比度」注释（设计稿 §3.2 的强制纪律）', () => {
    // 与暗侧收口组同一口径：剥注释后扫描亮侧选择器；证据面 = 紧邻上文注释 + 原文规则体。
    const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    const rules: Array<{ head: string; start: number; body: string; rawBody: string }> = []
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== '{') continue
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const raw = masked.slice(j, i)
      const head = raw.trim()
      if (!head.startsWith("[data-juya-variant='nocturne-light']")) continue
      // 规则头首字符的真实位置（跳过被注释占位空格），才能回查紧邻上文注释
      const start = j + (raw.length - raw.trimStart().length)
      let depth = 0
      let end = i
      for (let k = i; k < masked.length; k++) {
        if (masked[k] === '{') depth++
        else if (masked[k] === '}') {
          depth--
          if (depth === 0) {
            end = k
            break
          }
        }
      }
      rules.push({
        head: head.replace(/\s+/g, ' '),
        start,
        body: masked.slice(i, end + 1),
        rawBody: css.slice(i, end + 1)
      })
    }
    const leading = (pos: number): string => {
      const before = css.slice(0, pos)
      const open = before.lastIndexOf('/*')
      if (open < 0) return ''
      const close = before.indexOf('*/', open)
      if (close < 0 || before.slice(close + 2).trim() !== '') return ''
      return before.slice(open, close + 2)
    }
    const withColors = rules.filter((r) => /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/.test(r.body))
    expect(withColors.length, '亮侧字面色规则扫描面非空').toBeGreaterThanOrEqual(10)
    const unannotated = withColors
      .filter((r) => {
        const evidence = leading(r.start) + r.rawBody
        return !evidence.includes('取色来源') || !evidence.includes('对比度')
      })
      .map((r) => r.head)
    expect(unannotated, '亮侧新增色必须带取色来源与对比度（设计稿 §3.2）').toEqual([])
  })
})

describe('pop 阅读小组件守卫（2026-12-06，SPEC-2026-12-06-pop-reading-widgets / 票 01）', () => {
  /** 波普小组件段：从段头注释到订阅页头版段起点之前。 */
  const widgetSection = (): string => {
    const from = css.indexOf('阅读小组件（波普艺术式，2026-12-06')
    const to = css.indexOf('.jypop .jypop-feed-masthead {')
    expect(from, '波普小组件段起点应存在').toBeGreaterThan(0)
    expect(to, '订阅页头版段起点应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }

  it('① 规则只落在波普小组件段内，且该段排在订阅页头版段之前（不被头版守卫扫到）', () => {
    const section = widgetSection()
    expect(section).toContain('.issue-widget-pop')
    // 段内不得出现订阅页头版选择器（否则 feedSection 的 indexOf 会提前命中）
    expect(section, '小组件段内不得出现订阅页头版选择器的完整字面').not.toContain('.jypop .jypop-feed-masthead {')
  })

  it('② 错位色版与硬影并存：两层实色 box-shadow，不靠几何区分', () => {
    const panel = css.match(/(?:^|\n)\.issue-widget-pop \.issue-widget-panel \{[^}]*\}/)?.[0] ?? ''
    expect(panel, '标贴面板规则应存在').not.toBe('')
    expect(panel, '错位底版 6px').toContain('6px 6px 0 0 var(--jypop-w-magenta)')
    expect(panel, '硬影 12px').toContain('12px 12px 0 0 var(--jypop-w-cast)')
    expect(panel, '零圆角').toContain('border-radius: 0')
  })

  it('③ 网点只落在无文字装饰层：铺点的选择器不得与可见文字同层', () => {
    const section = widgetSection()
    // 事实来源（IssueWidget.tsx）：`<div class="issue-widget-controls">` 里装着
    // `<span>阅读小组件</span>` 与收起键 `<button>` —— 它是**有文字**的元素。
    // 旧守卫只校验「铺点的选择器是 .issue-widget-controls」就放行，等于把它当成无文字面，
    // 于是「网点与标题同层」这个缺陷从眼皮下过去了（票 04 实测：亮侧 20 个网点中心落进
    // 字符框、12 个被笔画三面以上夹住；暗侧 5 / 3）。这条改为校验铺点的**必须是装饰层**。
    const dotted = extractBlocks(section, /(?:^|\n)\s*[^\n{]*\{/).filter((b) =>
      /background-image:\s*radial-gradient/.test(b)
    )
    expect(dotted.length, '网点层应存在（不许靠整体删掉网点来通过）').toBeGreaterThan(0)

    for (const block of dotted) {
      const head = block.slice(0, block.indexOf('{')).trim()
      // (a) 必须落在伪元素装饰层上。实时元素（票根头本体、标题、按钮）都承载可见文字。
      expect(
        /::(?:before|after)$/.test(head),
        `铺网点的选择器必须是不含文字的伪元素装饰层，实际：${head}`
      ).toBe(true)
      // (b) 装饰层不许注入文字（content 必须为空串），也不进指针路径
      expect(decl(block, 'content'), `${head} 的 content 必须为空串，不许借伪元素塞字`).toMatch(
        /^''$|^""$/
      )
      expect(decl(block, 'pointer-events'), `${head} 必须是 pointer-events: none`).toBe('none')
      // (c) 装饰层压在文字之下：z-index 显式为 0
      expect(decl(block, 'z-index'), `${head} 必须显式 z-index: 0`).toBe('0')
    }

    // 票根头本体不得再自己铺点——这正是缺陷 1 的形态（网点与标题同元素）
    const band = ruleBySelector(section, '.issue-widget-pop .issue-widget-controls')
    expect(band, '票根头规则应存在').not.toBe('')
    expect(decl(band, 'background-image'), '票根头本体不得铺网点（会与标题同层）').toBe('')

    // 文字与键必须各自带「与带底同色」的实底，并浮在网点层之上（纯色垫底）
    for (const textSel of [
      '.issue-widget-pop .issue-widget-controls > span',
      '.issue-widget-pop .issue-widget-controls button'
    ]) {
      const rule = ruleBySelector(section, textSel)
      expect(rule, `${textSel} 规则应存在`).not.toBe('')
      expect(
        [decl(rule, 'background'), decl(rule, 'background-color')].join(' '),
        `${textSel} 必须用与带底同色的实底压住网点（纯色垫底）`
      ).toContain('var(--jypop-w-ink)')
      expect(decl(rule, 'position'), `${textSel} 必须是定位元素才能压在装饰层之上`).toBe('relative')
      expect(
        Number(decl(rule, 'z-index')),
        `${textSel} 的 z-index 必须高于装饰层的 0`
      ).toBeGreaterThan(0)
    }

    // 时钟块与日历区必须是纯色底
    expect(section).toMatch(/\.issue-widget-pop \.issue-clock \{[^}]*background-color: var\(--jypop-w-yellow\)/)
    expect(section).toMatch(
      /\.issue-widget-pop \.issue-widget-panel > \.issue-calendar \{[^}]*background-color: var\(--jypop-w-paper\)/
    )
  })

  it('④ 撕口只在底缘收口带，且收口带为指针穿透的装饰层', () => {
    const band = css.match(/(?:^|\n)\.issue-widget-pop \.issue-widget-panel::after \{[^}]*\}/)?.[0] ?? ''
    expect(band, '收口带规则应存在').not.toBe('')
    expect(band, '收口带在底缘').toContain('inset-block-end: 0')
    expect(band, '收口带品红').toContain('background-color: var(--jypop-w-magenta)')
    expect(band, '撕口用 mask 挖在收口带上').toContain('mask-image: radial-gradient')
    expect(band, '装饰层不进指针路径').toContain('pointer-events: none')
  })

  it('⑤ 悬停只改 transform 与 box-shadow，且全部落在 no-preference 内', () => {
    const section = widgetSection()
    const noPref = extractBlocks(section, /@media \(prefers-reduced-motion: no-preference\) \{/)
    expect(noPref.length, 'no-preference 块应存在').toBeGreaterThan(0)
    const noPrefAll = noPref.join('\n')
    expect(noPrefAll, '票根胶囊悬停应在媒体块内').toContain('.issue-widget-pop .issue-widget-capsule:enabled:hover')
    // 媒体块外不得出现 hover 变体
    let outside = section
    for (const block of noPref) outside = outside.split(block).join('')
    expect(outside.includes(':hover'), '媒体块外不得出现 hover 规则').toBe(false)
    // 悬停只用 transform / box-shadow / transition
    const hoverRules = extractBlocks(noPrefAll, /[^\n{]*:hover[^\n{]*\{/)
    for (const rule of hoverRules) {
      const props = [...rule.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:/g)].map((m) => m[1])
      for (const prop of props) {
        expect(
          ['transform', 'box-shadow', 'transition', 'background-color', 'color'].includes(prop),
          `悬停规则不得改布局属性，发现：${prop}`
        ).toBe(true)
      }
    }
  })

  it('⑦ 月份横带与翻月键：横带品红、翻月键严格方形、两端贴齐七列网格', () => {
    const section = widgetSection()
    const header = section.match(/(?:^|\n)\.issue-widget-pop \.issue-calendar-header \{[^}]*\}/)?.[0] ?? ''
    expect(header, '月份横带规则应存在').not.toBe('')
    expect(header, '横带是品红实底').toContain('background-color: var(--jypop-w-magenta)')
    expect(header, '横带高度定死，翻月键据此做方形').toContain('block-size: 26px')
    // 横带不得用负外边距外扩：会与七列网格错开左右边界
    expect(header, '横带不得外扩出日历区内衬').not.toMatch(/margin:\s*0\s+-\d/)

    const nav = section.match(/(?:^|\n)\.issue-widget-pop \.issue-calendar-nav \{[^}]*\}/)?.[0] ?? ''
    expect(nav, '翻月键规则应存在').not.toBe('')
    expect(nav, '翻月键宽高同为 26px（严格方形）').toMatch(/inline-size:\s*26px/)
    expect(nav).toMatch(/block-size:\s*26px/)
    expect(nav, '零圆角').toContain('border-radius: 0')
    // 禁用态看得出来是到头，不是隐形
    const disabled =
      section.match(/(?:^|\n)\.issue-widget-pop \.issue-calendar-nav:disabled \{[^}]*\}/)?.[0] ?? ''
    expect(disabled, '禁用态规则应存在').not.toBe('')
    expect(disabled, '禁用态用 0.38 不透明度').toContain('opacity: 0.38')
    expect(disabled, '禁用态不得把字做成全透明').not.toMatch(/opacity:\s*0(\.0+)?;/)
  })

  it('⑧ 四种日期状态可辨：可切换有细边+硬影，无期号无键形且是定位上下文，当前期号用 clock-ink', () => {
    const section = widgetSection()
    const key =
      section.match(/(?:^|\n)\.issue-widget-pop \.issue-calendar-pop button\.issue-calendar-day \{[^}]*\}/)?.[0] ?? ''
    expect(key, '可切换日期键规则应存在').not.toBe('')
    expect(key, '带 2px 细边').toMatch(/border:\s*2px solid var\(--jypop-w-key-line\)/)
    expect(key, '零圆角').toContain('border-radius: 0')
    expect(key, '有硬影（悬停缩短的参照）').toMatch(/box-shadow:\s*2px 2px 0 0 var\(--jypop-w-clock-ink\)/)

    const blank =
      section.match(/(?:^|\n)\.issue-widget-pop \.issue-calendar-pop span\.issue-calendar-day \{[^}]*\}/)?.[0] ?? ''
    expect(blank, '无期号日期规则应存在').not.toBe('')
    expect(blank, '无期号无键形：透明边框').toContain('border: 2px solid transparent')
    expect(blank, '无期号无底色').toContain('background: transparent')
    // 无期号日期是 <span>，今天角旗是它的 ::before —— 必须是定位上下文，否则角旗逃到面板上
    expect(blank, '无期号日期必须是 position: relative（今天角旗锚点）').toContain('position: relative')

    const current =
      section.match(
        /(?:^|\n)\.issue-widget-pop \.issue-calendar-pop button\.issue-calendar-day\[aria-pressed='true'\] \{[^}]*\}/
      )?.[0] ?? ''
    expect(current, '当前期号规则应存在').not.toBe('')
    expect(current, '反相格是品红实底').toContain('background-color: var(--jypop-w-magenta)')
    // 字色必须走变体 token，不能写死白：白对亮侧 #e0245e 是 4.58:1（刚过线），
    // 对暗侧 #ff2e74 只有 3.56:1——14px 常规字重不适用大字门槛，暗侧必须换近黑 5.17:1。
    expect(current, '反相格字色走变体 token').toContain('color: var(--jypop-w-on-magenta)')
    expect(current, '反相格不得写死白字（暗侧 3.56:1 不达标）').not.toContain('color: #ffffff')
    expect(current, '字号提到 14px 以跨过反白格的下限').toMatch(/font-size:\s*14px/)
    expect(current, '格位加高').toMatch(/height:\s*26px/)
    // 关键：边框与硬影用 clock-ink，不能用 --jypop-w-ink（暗侧它是荧光黄）
    expect(current, '边框用 clock-ink').toContain('border-color: var(--jypop-w-clock-ink)')
    expect(current, '硬影用 clock-ink').toContain('box-shadow: 2px 2px 0 0 var(--jypop-w-clock-ink)')
    expect(current, '不得用 --jypop-w-ink 作边框/硬影').not.toContain('var(--jypop-w-ink)')

    // 今天：::before 方角旗，带 clip-path，且不与当前期号同色叠同色
    const flag =
      section.match(
        /(?:^|\n)\.issue-widget-pop \.issue-calendar-pop \.issue-calendar-day\[aria-current='date'\]::before \{[^}]*\}/
      )?.[0] ?? ''
    expect(flag, '今天角旗规则应存在').not.toBe('')
    expect(flag).toContain('position: absolute')
    expect(flag, '角旗是切角方旗').toContain('clip-path: polygon(')
    expect(flag, '角旗用变体 token（暗侧换浅色）').toContain('background-color: var(--jypop-w-flag)')
    const overlap =
      section.match(
        /(?:^|\n)\.issue-widget-pop \.issue-calendar button\.issue-calendar-day\[aria-pressed='true'\]\[aria-current='date'\]::before \{[^}]*\}/
      )?.[0] ?? ''
    expect(overlap, '重合态规则应存在').not.toBe('')
    expect(overlap, '重合时角旗不与反相格同色').toContain('background-color: #ffffff')
  })

  it('⑨ 焦点环自足：小组件读不到 --jy-focus，必须自带变体焦点 token', () => {
    // 小组件渲染在 .juya-root 之外，[data-juya-variant] 上的 --jy-focus 解析为空，
    // 直接用 var(--jy-focus) 会让整条 outline 声明失效（实测 outline-style 回落 none）。
    const focusRule = css.match(/(?:^|\n)\.issue-widget-pop button:enabled:focus-visible \{[^}]*\}/)?.[0] ?? ''
    expect(focusRule, '焦点环规则应存在').not.toBe('')
    expect(focusRule, '必须用小组件自带的焦点 token').toContain('var(--jypop-w-focus)')
    expect(focusRule, '不得直接用正文根的 --jy-focus').not.toContain('var(--jy-focus)')
    expect(focusRule, '2px 实线').toMatch(/outline:\s*2px solid/)
    const offset = Number(focusRule.match(/outline-offset:\s*(\d+)px/)?.[1] ?? '0')
    expect(offset, '偏移要大于日期键 2px 硬影').toBeGreaterThan(2)
    // 两个变体各带一份
    for (const variant of ['pop-light', 'pop-dark']) {
      const tokens =
        css.match(new RegExp(`\\.issue-widget-pop\\[data-issue-widget-variant='${variant}'\\] \\{[^}]*\\}`))?.[0] ?? ''
      expect(tokens, `${variant} token 块应存在`).not.toBe('')
      expect(tokens, `${variant} 应自带焦点色`).toMatch(/--jypop-w-focus:\s*#[0-9a-f]{6}/)
      expect(tokens, `${variant} 应自带角旗色`).toMatch(/--jypop-w-flag:\s*#[0-9a-f]{6}/)
    }
  })

  it('⑩ 悬停/按压只用 transform 与 box-shadow，且各自都在正确的作用域', () => {
    const section = widgetSection()
    const noPref = extractBlocks(section, /@media \(prefers-reduced-motion: no-preference\) \{/).join('\n')
    expect(noPref, '悬停规则必须在 no-preference 内').toContain(
      '.issue-widget-pop .issue-calendar button.issue-calendar-day:enabled:not([aria-pressed=\'true\']):hover'
    )
    expect(noPref, '悬停把影收到 1px').toContain('box-shadow: 1px 1px 0 0 var(--jypop-w-clock-ink)')
    expect(noPref, '悬停向影子方向压 1px').toContain('transform: translate(1px, 1px)')

    const active =
      section.match(
        /(?:^|\n)\.issue-widget-pop \.issue-calendar button\.issue-calendar-day:enabled:not\(\[aria-pressed='true'\]\):active \{[^}]*\}/
      )?.[0] ?? ''
    expect(active, '按压规则应存在').not.toBe('')
    expect(active, '按压影收尽').toContain('box-shadow: 0 0 0 0 var(--jypop-w-clock-ink)')
    expect(active, '按压沉底 2px').toContain('transform: translate(2px, 2px)')
    // 悬停/按压都不得改布局属性
    for (const rule of [noPref, active]) {
      expect(rule).not.toMatch(/(?:^|[;{\s])(?:width|height|margin|padding|font-size)\s*:/m)
    }
    // 当前期号不参与悬停/按压，避免把「已选中」误读成「即将按下」
    expect(noPref).toContain(':not([aria-pressed=\'true\']):hover')
    expect(active).toContain(':not([aria-pressed=\'true\']):active')
    // 段内不得新增动画（过渡允许）
    expect(section).not.toMatch(/(?:^|[;{\s])animation\s*:/m)
  })

  it('⑥ 时钟块墨色与描边色分离：暗侧描边为荧光黄时不把字也染成荧光黄', () => {
    // 小组件的变体 token 挂在根节点的 data-issue-widget-variant 上（渲染在正文根之外，
    // 读不到 data-juya-variant），故不能用 variantBlock()。
    const darkTokens =
      css.match(/\.issue-widget-pop\[data-issue-widget-variant='pop-dark'\] \{[^}]*\}/)?.[0] ?? ''
    expect(darkTokens, '暗侧 token 块应存在').not.toBe('')
    expect(darkTokens, '暗侧描边为荧光黄').toContain('--jypop-w-ink: #ffe957')
    expect(darkTokens, '暗侧时钟块墨色为近黑').toContain('--jypop-w-clock-ink: #141414')
    const lightTokens =
      css.match(/\.issue-widget-pop\[data-issue-widget-variant='pop-light'\] \{[^}]*\}/)?.[0] ?? ''
    expect(lightTokens, '亮侧时钟块墨色为近黑').toContain('--jypop-w-clock-ink: #141414')
    const section = widgetSection()
    // 时钟块内的文字规则只能取 clock-ink，不能取 ink
    const clockRules = extractBlocks(section, /(?:^|\n)\.issue-widget-pop \.issue-clock[^\n{]*\{/)
    for (const rule of clockRules) {
      expect(
        /color:\s*var\(--jypop-w-ink\)/.test(rule),
        '时钟块内不得用 --jypop-w-ink 作字色（暗侧它是荧光黄）'
      ).toBe(false)
    }
  })

  it('⑪ 非 pop 变体的时钟可访问文本保持 01:04 形态：拆段结构必须在 pop 条件分支内', () => {
    // S2 + P1（2026-12-06 双轴评审，同源）。时分拆成「时 / 冒号 / 分」三段时，冒号段带
    // aria-hidden —— 这是 pop 用两枚方形实块替换冒号字形的手段。若拆段对所有风格生效，
    // 辅助技术读到的可访问文本会从 `01:04` 退化成 `0104`。票 04 的实测快照即为该形态：
    //   folio-expanded.aria.yml   → `- time: 0104 :05 PM`
    //   generic-expanded.aria.yml → `- time: 0104:05 PM`
    // 静态守卫锁住的不变量是：拆段只出现在 pop 分支里，非 pop 分支回落成单段 `{text}`。
    // 这条不渲染，读的是 IssueClock.tsx 源码结构；修复后的实际可访问文本由本轮 AX 快照
    // 复核（`out/pop-reading-widgets/fix-review/ax/`：folio 与 generic 均恢复 `01:04`）。
    const clock = readFileSync(
      join(process.cwd(), 'src/renderer/components/IssueClock.tsx'),
      'utf-8'
    )

    // 只扫「时分容器」内部：`<span className="issue-clock-digits">…{seconds && …}`。
    // 该容器紧接在秒数之前闭合，限定区间可避免别处的三元或同名类干扰判据。
    const digitsOpen = clock.indexOf('className="issue-clock-digits"')
    expect(digitsOpen, '`.issue-clock-digits` 时分容器应存在').toBeGreaterThan(0)
    const secondsIdx = clock.indexOf('{seconds &&', digitsOpen)
    expect(secondsIdx, '时分容器之后应紧跟秒数段').toBeGreaterThan(digitsOpen)
    const region = clock.slice(digitsOpen, secondsIdx)

    // (a) 拆段必须由 `pop ?` 条件开启。把三段改回无条件渲染时这一条先红：
    //     注入后源码里不再有 `{pop ? (`，popIdx = -1。
    const popIdx = region.indexOf('{pop ? (')
    expect(popIdx, '拆段必须由 pop 条件开启（missing `{pop ? (`）').toBeGreaterThan(0)

    // (b) 冒号分隔段必须落在 pop 分支内、且带有 aria-hidden（这正是它会从可访问文本里
    //     消失的原因）。把拆段挪到三元之外时这一条红：sepIdx < popIdx。
    const sepIdx = region.indexOf('issue-clock-separator')
    expect(sepIdx, '拆段结构（含冒号分隔段）应存在').toBeGreaterThan(popIdx)
    expect(
      region.slice(sepIdx, sepIdx + 120),
      '冒号段必须带 aria-hidden（pop 的方形冒号靠伪元素画，字形本身要静音）'
    ).toContain('aria-hidden="true"')

    // (c) pop 分支之后必须有回落分支，且回落成单段 `{text}` —— 非 pop 风格的可访问文本
    //     靠它保持 `01:04`。若回落分支被改成别的写法（或整段被删），这一条红。
    const elseIdx = region.indexOf(') : (', popIdx)
    expect(elseIdx, 'pop 分支之后应跟非 pop 的回落分支').toBeGreaterThan(sepIdx)
    const fallback = region.slice(elseIdx)
    expect(
      fallback,
      '非 pop 分支必须回落成单段 `{text}`（否则 folio / 通用阅读读屏读不到冒号）'
    ).toContain('<span className="issue-clock-hours">{text}</span>')
    // (d) 拆段的零件不得泄漏到回落分支：时/分两段若也在非 pop 路径上渲染，
    //     可访问文本同样会退化成 `0104`。
    for (const part of ['issue-clock-hour-part', 'issue-clock-minute-part', 'issue-clock-separator']) {
      expect(fallback, `非 pop 分支不得渲染拆段零件：${part}`).not.toContain(part)
    }
  })
})

describe('pop 阅读小组件单开收拢守卫（2026-12-06，SPEC-2026-12-06-pop-reading-widgets / 票 03）', () => {
  /** 波普小组件段：从段头注释到订阅页头版段起点之前（与票 01 组同口径）。 */
  const widgetSection = (): string => {
    const from = css.indexOf('阅读小组件（波普艺术式，2026-12-06')
    const to = css.indexOf('.jypop .jypop-feed-masthead {')
    expect(from, '波普小组件段起点应存在').toBeGreaterThan(0)
    expect(to, '订阅页头版段起点应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }

  /** 单开形态的收拢规则（`[data-clock-only]` / `[data-calendar-only]` 复合形态）。
   *
   *  2026-12-06 双轴评审 S3：两条规则体此前逐字重复，已合并成一条选择器列表。因此不能再按
   *  「选择器 + 空格 + `{`」整串匹配，改为把规则头按逗号切分后逐项比对——这样无论两种单开
   *  各占一条规则、还是合在一条选择器列表里，取到的都是**那条规则本身**。
   *  规则头前紧邻的注释会混进切分结果，故扫描用剥掉注释的副本，取块仍回到原文。 */
  const fitRule = (only: 'clock-only' | 'calendar-only'): string => {
    const target = `.issue-widget-pop[data-${only}] .issue-widget-panel`
    const section = widgetSection()
    const masked = section.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length))
    for (let i = masked.indexOf('{'); i >= 0; i = masked.indexOf('{', i + 1)) {
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j--
      const selectors = masked.slice(j, i).split(',').map((selector) => selector.trim())
      if (selectors.includes(target)) return extractBlock(section.slice(j), /^[^{]*\{/)
    }
    return ''
  }

  it('① 单开时钟与单开日历都让外壳随内容收拢，且不写死宽度', () => {
    for (const only of ['clock-only', 'calendar-only'] as const) {
      const rule = fitRule(only)
      expect(rule, `[data-${only}] 收拢规则应存在`).not.toBe('')
      expect(rule, '用 fit-content 收拢').toContain('width: fit-content')
      expect(rule, '不得越出根宽度').toContain('max-width: 100%')
      expect(rule, '靠右贴住阅读列').toContain('margin-inline-start: auto')
      expect(rule, '不得写死像素宽度').not.toMatch(/[^-]width:\s*\d+px/)
    }
    // S3：两种单开的规则体逐字相同，必须共用同一条规则（合并成选择器列表），
    // 不得为了通过本条而把单开形态拆回两条各自维护的规则。
    expect(fitRule('clock-only'), '单开时钟与单开日历共用同一条收拢规则').toBe(
      fitRule('calendar-only')
    )
    // 单开日历另有一条网格下限兜住可点面积，合并时不得连带丢掉
    expect(
      widgetSection(),
      '[data-calendar-only] 的网格下限必须保留（7×24 + 6×2 = 180）'
    ).toMatch(
      /\.issue-widget-pop\[data-calendar-only\] \.issue-calendar-grid \{[^}]*min-inline-size: 180px/
    )
  })

  it('② 收拢规则只改宽度与对齐，不隐藏票根头与收口带', () => {
    for (const only of ['clock-only', 'calendar-only'] as const) {
      const rule = fitRule(only)
      expect(rule, '不得隐藏任何子块').not.toContain('display: none')
      expect(rule, '不得改可见性').not.toContain('visibility')
      expect(rule, '不得改高度').not.toMatch(/(?:^|[;{\s])height\s*:/m)
      expect(rule, '不得动收口带').not.toContain('::after')
      // 收拢只允许宽度与对齐输入
      const props = [...rule.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:/g)].map((m) => m[1])
      for (const prop of props) {
        expect(
          ['width', 'max-width', 'margin-inline-start'].includes(prop),
          `收拢规则只改宽度与对齐，发现：${prop}`
        ).toBe(true)
      }
    }
    // 票根头与收口带的主规则仍无条件存在（单开时读作同一张票被撕短）
    const section = widgetSection()
    expect(section).toMatch(/(?:^|\n)\.issue-widget-pop \.issue-widget-controls \{/)
    expect(section).toMatch(/(?:^|\n)\.issue-widget-pop \.issue-widget-panel::after \{/)
  })

  it('③ 时钟主读数与收起票根取小组件自带字体 token，不依赖正文根上的 --jy-font-heading', () => {    const section = widgetSection()
    const clockTime = section.match(/(?:^|\n)\.issue-widget-pop \.issue-clock-time \{([^}]*)\}/)?.[1] ?? ''
    expect(clockTime, '时钟主读数规则应存在').not.toBe('')
    expect(clockTime, '时钟主读数用小组件字体').toContain('var(--jypop-w-font-heading)')
    expect(clockTime, '不得依赖读不到的 --jy-font-heading').not.toContain('var(--jy-font-heading)')
    const capsuleTime =
      section.match(/(?:^|\n)\.issue-widget-pop \.issue-widget-capsule time \{([^}]*)\}/)?.[1] ?? ''
    expect(capsuleTime, '票根胶囊时间规则应存在').not.toBe('')
    expect(capsuleTime, '票根时分用小组件字体').toContain('var(--jypop-w-font-heading)')
    expect(capsuleTime, '不得依赖读不到的 --jy-font-heading').not.toContain('var(--jy-font-heading)')
    // 两变体各带一份标题字体 token（亮暗都要用同一族超粗无衬线）
    for (const variant of ['pop-light', 'pop-dark']) {
      const tokens =
        css.match(new RegExp(`\\.issue-widget-pop\\[data-issue-widget-variant='${variant}'\\] \\{[^}]*\\}`))?.[0] ??
        ''
      expect(tokens, `${variant} 应自带标题字体 token`).toMatch(/--jypop-w-font-heading:\s*Impact/)
    }
  })
})

describe('pop 小组件 unslop 打磨守卫（2026-12-07，四项局部改动）', () => {
  /** 波普小组件段：从段头注释到订阅页头版段起点之前（与票 01 / 03 组同口径）。 */
  const widgetSection = (): string => {
    const from = css.indexOf('阅读小组件（波普艺术式，2026-12-06')
    const to = css.indexOf('.jypop .jypop-feed-masthead {')
    expect(from, '波普小组件段起点应存在').toBeGreaterThan(0)
    expect(to, '订阅页头版段起点应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }
  const tokensOf = (variant: string): string =>
    css.match(
      new RegExp(`\\.issue-widget-pop\\[data-issue-widget-variant='${variant}'\\] \\{[^}]*\\}`)
    )?.[0] ?? ''
  const hexOf = (block: string, name: string): number =>
    Number.parseInt(block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`))?.[1] ?? '0', 16)

  it('① 品红面上的字色按侧分：亮白 4.58、暗近黑 5.17，都过普通文字 4.5', () => {
    // 白字压在暗侧鲜品红 #ff2e74 上只有 3.56:1；月份带的「月」「年」是 11px 小字、
    // 当前期号是 14px 常规字重，都不适用大字 3:1 门槛，故必须分侧给值。
    for (const variant of ['pop-light', 'pop-dark']) {
      const tokens = tokensOf(variant)
      expect(tokens, `${variant} 应自带品红面字色 token`).toMatch(
        /--jypop-w-on-magenta:\s*#[0-9a-f]{6}/
      )
      const on = hexOf(tokens, '--jypop-w-on-magenta')
      const magenta = hexOf(tokens, '--jypop-w-magenta')
      expect(on, `${variant} 未取到 on-magenta`).not.toBeNaN()
      expect(
        contrast(on, magenta),
        `${variant} 品红面字色对横带未达普通文字 4.5`
      ).toBeGreaterThanOrEqual(4.5)
    }
    // 亮暗必须真的不同值：写死同一个白是这条要防的形态
    const light = hexOf(tokensOf('pop-light'), '--jypop-w-on-magenta')
    const dark = hexOf(tokensOf('pop-dark'), '--jypop-w-on-magenta')
    expect(light, '亮暗的品红面字色应分侧').not.toBe(dark)

    // 规则里不得再写死 #ffffff
    const section = widgetSection()
    for (const selector of [
      '.issue-widget-pop .issue-calendar-header',
      '.issue-widget-pop .issue-calendar-month',
      '.issue-widget-pop .issue-calendar-month-number',
      '.issue-widget-pop .issue-calendar-month-unit',
      '.issue-widget-pop .issue-calendar-year',
      '.issue-widget-pop .issue-calendar-nav',
      '.issue-widget-pop .issue-calendar-nav:disabled',
      ".issue-widget-pop .issue-calendar-pop button.issue-calendar-day[aria-pressed='true']"
    ]) {
      const rule = ruleBySelector(section, selector)
      expect(rule, `${selector} 规则应存在`).not.toBe('')
      expect(rule, `${selector} 不得写死白字（暗侧 3.56:1 不达标）`).not.toContain('color: #ffffff')
      expect(rule, `${selector} 应取变体 token`).toContain('var(--jypop-w-on-magenta)')
    }
  })

  it('② 翻月键静止态就有独立键面：与横带差 ≥1.2:1，且带上的字色在键面上仍达 4.5', () => {
    for (const variant of ['pop-light', 'pop-dark']) {
      const tokens = tokensOf(variant)
      expect(tokens, `${variant} 应自带键面 token`).toMatch(/--jypop-w-key-face:\s*#[0-9a-f]{6}/)
      const face = hexOf(tokens, '--jypop-w-key-face')
      const magenta = hexOf(tokens, '--jypop-w-magenta')
      const on = hexOf(tokens, '--jypop-w-on-magenta')
      // 键面要看得出来是独立的一块，但不能抢过箭头
      expect(contrast(face, magenta), `${variant} 键面与横带太接近，读不出独立键面`).toBeGreaterThan(
        1.2
      )
      expect(contrast(face, magenta), `${variant} 键面与横带反差过大，会抢过箭头`).toBeLessThan(2.2)
      // 箭头用的墨色必须在键面上也达标
      expect(contrast(on, face), `${variant} 箭头墨色在键面上未达 4.5`).toBeGreaterThanOrEqual(4.5)
    }
    // 规则必须真的用上键面，而不是只在 token 里挂着
    const nav = ruleBySelector(widgetSection(), '.issue-widget-pop .issue-calendar-nav')
    expect(nav, '翻月键应有键面底色').toContain('background-color: var(--jypop-w-key-face)')
    expect(nav, '键面不得写成 transparent').not.toMatch(/background(-color)?:\s*transparent/)
    // 禁用态仍要压暗但不得隐形
    const disabled = ruleBySelector(widgetSection(), '.issue-widget-pop .issue-calendar-nav:disabled')
    expect(disabled, '禁用态应压到 0.38').toContain('opacity: 0.38')
  })

  it('③ 秒数与时制并成一列辅助区：结构必须在 pop 分支内，且整列对读屏静默', () => {
    // 第 2 条：秒数与 AM/PM 此前挤在同一基线上，秒数紧贴分钟、时制单独悬在右上，
    // 超粗时分没有断点。改成一列「上时制、下秒数」的辅助区。
    const clock = readFileSync(
      join(process.cwd(), 'src/renderer/components/IssueClock.tsx'),
      'utf-8'
    )
    // (a) 新结构必须由 pop 条件开启，不得对全部风格生效
    const popIdx = clock.indexOf('{pop ? (')
    expect(popIdx, '辅助区必须由 pop 条件开启').toBeGreaterThan(0)
    const codesIdx = clock.indexOf('issue-clock-codes"')
    expect(codesIdx, '辅助区结构应存在').toBeGreaterThan(popIdx)
    // (b) 整列必须 aria-hidden（视觉顺序 ≠ DOM 顺序时必须静默，否则读屏读到「PM 07」）
    const codesTag = clock.slice(codesIdx - 120, codesIdx + 60)
    expect(codesTag, '辅助区整列必须 aria-hidden').toContain('aria-hidden="true"')
    // (c) 必须有 sr-only 兜住朗读串，且带真实冒号
    expect(clock, '辅助区应配 sr-only 朗读串').toContain('className="sr-only"')
    expect(clock, '朗读串应带真实冒号').toMatch(/sr-only">\{`\$\{seconds \? `:\$\{seconds\}`/)
    // (d) 非 pop 分支不得出现新结构（folio / 通用阅读的可访问文本保持 01:04 形态）。
    //     回落分支必须从**辅助区之后**开始找：文件里在它之前还有时分拆段的三元，
    //     从 popIdx 起找会命中那个更早的 `) : (`（本条守卫第一版即栽在这里）。
    const elseIdx = clock.indexOf(') : (', codesIdx)
    expect(elseIdx, 'pop 分支之后应跟非 pop 回落').toBeGreaterThan(codesIdx)
    const fallback = clock.slice(elseIdx, clock.indexOf('</time>', elseIdx))
    for (const part of ['issue-clock-codes', 'issue-clock-codes-period', 'issue-clock-codes-seconds']) {
      expect(fallback, `非 pop 分支不得渲染辅助区零件：${part}`).not.toContain(part)
    }
    // (e) 旧的单行秒数段不得再无条件渲染（那正是「挤在同一行」的形态）
    expect(clock, '旧的单行秒数段应由 !pop 门控').toContain('{seconds && !pop &&')

    // CSS 侧：辅助区是一列两行的网格，且上排时制、下排秒数
    const section = widgetSection()
    const codes = ruleBySelector(section, '.issue-widget-pop .issue-clock-codes')
    expect(codes, '辅助区规则应存在').not.toBe('')
    expect(codes, '辅助区是两行网格').toMatch(/grid-template-rows:\s*auto auto/)
    expect(codes, '整列右对齐').toContain('justify-items: end')
    for (const part of [
      '.issue-widget-pop .issue-clock-codes-period',
      '.issue-widget-pop .issue-clock-codes-seconds'
    ]) {
      const rule = ruleBySelector(section, part)
      expect(rule, `${part} 规则应存在`).not.toBe('')
    }
    // 时制字号必须小于主读数（40px），秒数字号也必须小于主读数
    const periodPx = Number(
      ruleBySelector(section, '.issue-widget-pop .issue-clock-codes-period').match(
        /font-size:\s*(\d+)px/
      )?.[1] ?? '0'
    )
    const secondsPx = Number(
      ruleBySelector(section, '.issue-widget-pop .issue-clock-codes-seconds').match(
        /font-size:\s*(\d+)px/
      )?.[1] ?? '0'
    )
    expect(periodPx, '时制应降号').toBeGreaterThan(0)
    expect(periodPx, '时制不得大于主读数').toBeLessThan(40)
    expect(secondsPx, '秒数应降号').toBeGreaterThan(0)
    expect(secondsPx, '秒数不得大于主读数').toBeLessThan(40)
  })

  it('④ 末行日期到齿孔的净空收紧，且仍容得下焦点环与齿孔', () => {
    // 第 4 条：票 04 实测 29.07px 的净空读作日历与齿孔之间空了一大块。
    // 硬下限 = 日期键焦点环外扩（2 线 + 7 偏移 = 9）+ 齿孔向上切（4）= 13。
    const section = widgetSection()
    const cal = ruleBySelector(section, '.issue-widget-pop .issue-widget-panel > .issue-calendar')
    expect(cal, '日历区规则应存在').not.toBe('')
    const pad = cal.match(/padding:\s*\d+px \d+px (\d+)(?:px)?/)
    expect(pad, '日历区应写三段式 padding').not.toBeNull()
    const padBottom = Number(pad![1])
    expect(padBottom, '下内衬应已收紧').toBeLessThan(22)

    // 净空 = 下内衬 + 面板下内衬 − 收口带高
    const panel = ruleBySelector(section, '.issue-widget-pop .issue-widget-panel')
    const panelPad = panel.match(/padding:\s*0 0 (\d+)px/)
    expect(panelPad, '面板应有下内衬').not.toBeNull()
    const panelBottom = Number(panelPad![1])
    const band = ruleBySelector(section, '.issue-widget-pop .issue-widget-panel::after')
    const bandH = Number(band.match(/block-size:\s*(\d+)px/)?.[1] ?? '0')
    expect(bandH, '收口带应有高度').toBeGreaterThan(0)

    const clearance = padBottom + panelBottom - bandH
    // 焦点环外扩量必须与焦点环规则一致，不能两处各写一份
    const focusRule = css.match(/(?:^|\n)\.issue-widget-pop button:enabled:focus-visible \{[^}]*\}/)?.[0] ?? ''
    const offset = Number(focusRule.match(/outline-offset:\s*(\d+)px/)?.[1] ?? '0')
    const width = Number(focusRule.match(/outline:\s*(\d+)px solid/)?.[1] ?? '0')
    expect(offset, '焦点环偏移应存在').toBeGreaterThan(0)
    const ringOuter = offset + width
    // 齿孔深度：mask 的 circle 半径 4px，圆心在带顶 → 向上切 4px
    const holeDepth = Number(band.match(/circle (\d+)px at 50% 0/)?.[1] ?? '0')
    expect(holeDepth, '齿孔深度应可读').toBeGreaterThan(0)

    expect(
      clearance - (ringOuter + holeDepth),
      `净空 ${clearance} 扣掉焦点环 ${ringOuter} 与齿孔 ${holeDepth} 后不得为负`
    ).toBeGreaterThan(0)
    // 收紧要真的发生：净空应小于原值 28（22 + 20 − 14）
    expect(clearance, '净空应比原先收紧').toBeLessThan(28)
  })
})

describe('CSS 注释与实现一致性守卫（2026-12-07 retro 第 1 条）', () => {
  // 本轮实证：juya.css 里三处注释与实现相悖——「两层同向同量」实际是 6px 与 12px
  // 不同量；「纯装饰，无文字」的元素正承载标题；齿孔注释写「下缘、向外开口」实际挖在
  // 上缘。这三处都是人工评审发现的，而既有守卫在 juyaCssGuard.test.ts:514 明写
  // 「注释可自证，规则才是被浏览器消费的东西」——刻意剥注释，等于放弃了对注释正确性
  // 的任何约束。本组把「注释可机械校验的子集」重新纳入闸门。

  /** 取某选择器规则块之前最近的一段注释（块之前、且中间只有空白） */
  const leadingComment = (selector: string, src: string): string => {
    const idx = src.indexOf(selector)
    if (idx < 0) return ''
    const before = src.slice(0, idx)
    const m = before.match(/\/\*([\s\S]*?)\*\/\s*$/)
    return m ? m[1] : ''
  }

  it('① 注释声明的硬影偏移量必须与相邻规则的实际 box-shadow 一致', () => {
    // 判据：注释里出现「Npx Npx」这种两个相同数字的偏移描述，且同一注释块谈及硬影/阴影，
    // 则紧邻规则的实际 box-shadow 里必须出现该偏移量；注释写「同向同量」时还要求
    // 规则的各层偏移量彼此相等（同量 = 各层 x/y 相同）。
    const offenders: string[] = []
    const ruleRe = /\/\*([\s\S]*?)\*\/\s*([^{}]+)\{([^}]*)\}/g
    let m: RegExpExecArray | null
    while ((m = ruleRe.exec(css)) !== null) {
      const [, comment, selectorRaw, body] = m
      if (!/box-shadow/.test(body)) continue
      const decl = body.match(/box-shadow:\s*([^;]+);/)?.[1] ?? ''
      if (!decl) continue
      const selector = selectorRaw.trim().split('\n').pop()?.trim() ?? ''

      // 规则的实际偏移量集合：形如 `12px 12px 0 0 var(...)` 或 `inset 1px 1px var(...)`
      const offsets = [...decl.matchAll(/(?:^|,)\s*(?:inset\s+)?(-?\d+)px\s+(-?\d+)px/g)]
        .map((o) => `${o[1]}px ${o[2]}px`)
      if (offsets.length === 0) continue

      // (a) 注释声明「同向同量」→ 各层偏移必须相同。
      //     例外：注释同时明写「不同量 / 两档 / 错开 / 两层」等否定或区分表述时，说明它
      //     讲的是「其中一层与某个外部参照同量」，不是「两层彼此同量」——本轮 2478 行的
      //     注释即此形态（第一层 6px 与页面硬影同量，两层之间不同量）。
      const distinguishes = /不同量|两档|错开|后一层|两层\*\*不同|各层/.test(comment)
      if (/同向同量|两层同向同量/.test(comment) && !distinguishes) {
        const uniq = new Set(offsets)
        if (uniq.size > 1) {
          offenders.push(`${selector}：注释称「同向同量」，实际各层偏移 ${[...uniq].join(' / ')}`)
        }
      }

      // (b) 注释里明确写出的「Npx Npx」必须能在实际偏移里找到（注释≥规则的情形）
      for (const lit of comment.matchAll(/(\d+)px\s+(\d+)px/g)) {
        const asWritten = `${lit[1]}px ${lit[2]}px`
        // 只校验「注释把这个偏移当作本规则的偏移来讲」的情形：注释里该数字出现
        // 且注释不含「滚动条」「内缩」等描述别的量的词
        if (/滚动条|内缩|格子|格距|边距|内衬|留白|宽|高|齿孔|网点/.test(comment)) continue
        if (!offsets.includes(asWritten)) {
          offenders.push(`${selector}：注释写「${asWritten}」，实际偏移 ${offsets.join(' / ')}`)
        }
      }
    }
    expect(offenders, `注释与 box-shadow 实际值不一致：\n${offenders.join('\n')}`).toEqual([])
  })

  it('② 注释称「无文字」的元素，不得在模板里承载可见文本', () => {
    // 本轮实证：`.issue-widget-controls` 的注释写「纯装饰，无文字」，实际装着
    // 「阅读小组件」标题与收起键。判据：注释含「无文字」，则取该注释所属的选择器，
    // 到三个小组件模板里找同名类，若该元素的直接子级含文本节点，则报错。
    const templates = [
      readFileSync(join(process.cwd(), 'src/renderer/components/IssueWidget.tsx'), 'utf-8'),
      readFileSync(join(process.cwd(), 'src/renderer/components/IssueClock.tsx'), 'utf-8'),
      readFileSync(join(process.cwd(), 'src/renderer/components/IssueCalendar.tsx'), 'utf-8')
    ].join('\n')

    const offenders: string[] = []
    const ruleRe = /\/\*([\s\S]*?)\*\/\s*([^{}]+)\{([^}]*)\}/g
    let m: RegExpExecArray | null
    while ((m = ruleRe.exec(css)) !== null) {
      const [, comment, selectorRaw] = m
      if (!/无文字|不含文字/.test(comment)) continue
      const selector = selectorRaw.trim().split('\n').pop()?.trim() ?? ''
      // 取选择器里最后一个类名，到模板里找该 class 的 JSX 元素
      const cls = [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].pop()?.[1]
      if (!cls) continue
      // 模板里该 class 的元素若在同一 JSX 标签内或紧邻子级出现中文文本，即为「有文字」
      const usage = new RegExp(`className=[{"\`][^>]*\\b${cls}\\b[^>]*>\\s*[\\s\\S]{0,200}?[\\u4e00-\\u9fa5]`, 'g')
      if (usage.test(templates)) {
        offenders.push(`${selector}：注释称「无文字」，但模板里该元素承载中文文本`)
      }
    }
    expect(offenders, `注释称无文字但实际承载文本：\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('newsprint90s 阅读小组件守卫（2026-12-07，SPEC-2026-12-07-newsprint90s-reading-widgets / 票 02）', () => {
  /** 报刊式小组件段：从本组段头注释到订阅页头版（#30）段头之前。
   *
   *  落位要求：段必须落在 newsprint 页面段内、且排在报刊式订阅页头版容器之前，这样既不落入
   *  波普头版守卫的零动效切片（波普头版首条规则 → 「90 年代报刊式」段头），也不落入报刊式
   *  头版守卫的零动效切片（报刊式头版容器 → 下一风格段头）。段内注释因此不得出现这两个选择器
   *  的完整字面。 */
  const HEAD = '阅读小组件（newsprint90s，2026-12-07'
  const widgetSection = (): string => {
    const from = css.indexOf(HEAD)
    const to = css.indexOf('订阅页头版（#30）')
    expect(from, '报刊式小组件段起点应存在').toBeGreaterThan(0)
    expect(to, '订阅页头版段起点应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }

  it('① 落位：段在 newsprint 页面段内，且在两处零动效切片之外', () => {
    const at = css.indexOf(HEAD)
    expect(at, '段起点应存在').toBeGreaterThan(css.indexOf('90 年代报刊式'))
    expect(at, '不得落入报刊式头版守卫的零动效切片').toBeLessThan(
      css.indexOf('.jynews .jynews-feed-masthead')
    )
    expect(at, '不得落入波普头版守卫的零动效切片').toBeGreaterThan(
      css.indexOf('.jypop .jypop-feed-masthead {')
    )
    const section = widgetSection()
    expect(section, '段内不得出现波普头版选择器的完整字面').not.toContain(
      '.jypop .jypop-feed-masthead {'
    )
    expect(section, '段内不得出现报刊式头版选择器的完整字面').not.toContain(
      '.jynews .jynews-feed-masthead'
    )
    expect(section, '段内不得残留胶囊圆角').not.toContain('999px')
  })

  it('② 作用域限定：段内每条规则都挂在 .issue-widget-newsprint 下，且不读正文根 token', () => {
    const section = widgetSection()
    const masked = section.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length))
    const heads: string[] = []
    for (let i = masked.indexOf('{'); i >= 0; i = masked.indexOf('{', i + 1)) {
      let j = i
      while (j > 0 && !'{};'.includes(masked[j - 1])) j -= 1
      const head = masked.slice(j, i).trim()
      if (head.startsWith('@media')) continue
      heads.push(head)
    }
    expect(heads.length, '段内应有规则').toBeGreaterThan(0)
    for (const head of heads) {
      for (const selector of head.split(',').map((s) => s.trim()).filter(Boolean)) {
        expect(selector, `规则必须限定在报刊式小组件作用域内：${selector}`).toContain(
          '.issue-widget-newsprint'
        )
      }
    }
    // 小组件渲染在 .juya-root 之外：读不到 [data-juya-variant] 上的 --jy-*，也挂不到该属性
    expect(section, '不得读正文根上的 --jy-* token').not.toMatch(/var\(--jy-/)
    expect(section, '不得挂正文根的变体属性').not.toContain('[data-juya-variant=')
  })

  it('③ 复合选择器：变体覆盖写成紧贴的复合形态，两变体各带一份 token', () => {
    const section = widgetSection()
    expect(section, '不得出现「变体属性 + 空格 + 风格类」的死形态').not.toMatch(
      /\[data-issue-widget-variant='[^']+'\]\s+\./
    )
    for (const variant of ['newsprint90s-light', 'newsprint90s-dark']) {
      const tokens =
        section.match(
          new RegExp(`\\.issue-widget-newsprint\\[data-issue-widget-variant='${variant}'\\] \\{[^}]*\\}`)
        )?.[0] ?? ''
      expect(tokens, `${variant} 应自带 token 块`).not.toBe('')
      expect(tokens, `${variant} 应自带纸面 token`).toMatch(/--jynews-w-paper:\s*#[0-9a-f]{6}/)
      expect(tokens, `${variant} 应自带墨线 token`).toMatch(/--jynews-w-ink:\s*#[0-9a-f]{6}/)
      expect(tokens, `${variant} 应自带焦点 token`).toMatch(/--jynews-w-focus:\s*#[0-9a-f]{6}/)
      // 宋体正文 token（票 09）：两变体都要有，否则缺一侧时 var() 会静默退回继承字体。
      expect(tokens, `${variant} 应自带宋体正文 token`).toMatch(/--jynews-w-font-body:/)
    }
  })

  it('④ 纸纹只落在装饰层，承载文字的块各自带纯色垫底', () => {
    const section = widgetSection()
    const blocks = extractBlocks(section, /(?:^|\n)\s*[^\n{]*\{/)
    const textured = blocks.filter((block) => /background-image:\s*[^;]*gradient/.test(block))
    expect(textured.length, '纸纹层应存在（不许靠删掉纹理来通过）').toBeGreaterThan(0)
    for (const block of textured) {
      const head = block.slice(0, block.indexOf('{')).trim()
      expect(/::(?:before|after)$/.test(head), `纸纹必须落在伪元素装饰层：${head}`).toBe(true)
      expect(decl(block, 'content'), `${head} 的 content 必须为空串`).toMatch(/^''$|^""$/)
      expect(decl(block, 'pointer-events'), `${head} 必须 pointer-events: none`).toBe('none')
      expect(decl(block, 'z-index'), `${head} 必须显式 z-index: 0`).toBe('0')
      expect(block, `${head} 不得用 filter（会参与文字抗锯齿）`).not.toContain('filter:')
    }
    // 承载文字的三个块：浮在纹理之上（position + z-index）并自带纯色垫底，纹理让位
    for (const cls of ['.issue-widget-controls', '.issue-clock', '.issue-calendar']) {
      const own = blocks.filter((block) => block.slice(0, block.indexOf('{')).includes(cls))
      expect(own.length, `${cls} 应有规则`).toBeGreaterThan(0)
      const backing = own.find((block) =>
        decl(block, 'background-color').includes('var(--jynews-w-paper)')
      )
      expect(backing, `${cls} 必须自带纯色垫底（纹理让位）`).toBeTruthy()
      expect(decl(backing!, 'position'), `${cls} 必须是定位元素才能压在纹理之上`).toBe('relative')
      expect(Number(decl(backing!, 'z-index')), `${cls} 的 z-index 必须高于纹理层的 0`).toBeGreaterThan(0)
    }
  })

  it('⑤ 动效纪律：过渡只在无偏好块内，悬停终态两种偏好都生效，减少动效块显式复位过渡，按钮保持原位', () => {
    const section = widgetSection()
    const noPref = extractBlocks(section, /@media \(prefers-reduced-motion: no-preference\) \{/)
    expect(noPref.length, '无偏好媒体块应存在').toBeGreaterThan(0)
    expect(noPref.join('\n'), '过渡应声明在无偏好块内').toMatch(/transition:\s*background-color/)
    const reduce = extractBlocks(section, /@media \(prefers-reduced-motion: reduce\) \{/)
    expect(reduce.length, '减少动效块应存在（不许靠通用兜底）').toBeGreaterThan(0)
    const reduceText = reduce.join('\n')
    expect(reduceText, '减少动效块须显式复位过渡').toMatch(/transition:\s*none/)
    expect(reduceText, '减少动效块不得再复位悬停外观').not.toContain(':hover')

    // 悬停终态写在两个媒体块之外，因此两种动效偏好下都生效（反白＝墨底纸字）。
    let outside = section
    for (const block of [...noPref, ...reduce]) outside = outside.split(block).join('')
    const outsideCode = outside.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const selector of [
      '.issue-widget-newsprint .issue-widget-controls button:enabled:hover',
      '.issue-widget-newsprint .issue-widget-capsule:enabled:hover'
    ]) {
      const rule = ruleBySelector(outsideCode, selector)
      expect(rule, `悬停终态应写在媒体块外：${selector}`).not.toBe('')
      expect(decl(rule, 'background-color'), `${selector} 悬停应为墨底`).toBe(
        'var(--jynews-w-ink)'
      )
      expect(decl(rule, 'color'), `${selector} 悬停应为纸色字（反白）`).toBe(
        'var(--jynews-w-paper)'
      )
    }

    // 票 04：翻月键与日期键的悬停终态同样写在媒体块外，减少动效下仍是静态的墨线内框。
    for (const selector of [
      '.issue-widget-newsprint .issue-calendar-nav:enabled:hover',
      ".issue-widget-newsprint button.issue-calendar-day:enabled:hover:not([aria-pressed='true'])"
    ]) {
      const rule = ruleBySelector(outsideCode, selector)
      expect(rule, `悬停终态应写在媒体块外：${selector}`).not.toBe('')
      expect(decl(rule, 'box-shadow'), `${selector} 悬停应为墨线内框`).toContain('inset')
      expect(decl(rule, 'color'), `${selector} 悬停应回到墨色`).toBe('var(--jynews-w-ink)')
    }

    // 过渡只允许出现在无偏好块内；其余位置（含减少动效块）只能显式 transition: none。
    let rest = section
    for (const block of noPref) rest = rest.split(block).join('')
    const transitions = [...rest.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/transition:\s*([^;}]+)/g)].map(
      (match) => match[1]!.trim()
    )
    expect(
      transitions.filter((value) => value !== 'none'),
      '过渡只允许声明在无偏好块内'
    ).toEqual([])

    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code, '按钮保持原位：段内不得出现位移').not.toMatch(/transform|translate/)
    expect(code, '段内不得新增动画').not.toMatch(/(?:^|[;{\s])animation\s*:/m)
  })

  it('⑥ 时钟读数：数字字体只在作用域内消费，辅助信息走报刊墨色，表格数字锁定字位', () => {
    const section = widgetSection()
    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')
    const time = ruleBySelector(code, '.issue-widget-newsprint .issue-clock-time')
    expect(time, '时钟读数应有独立规则').not.toBe('')
    expect(decl(time, 'font-family'), '数字字体应经票 01 的作用域变量取得').toBe(
      'var(--issue-widget-digits-font)'
    )
    expect(decl(time, 'font-variant-numeric'), '时分须用表格数字').toContain('tabular-nums')
    expect(code, 'juya.css 不得直接写随包字体族名（只在 fonts.css 的作用域内出现）').not.toContain(
      'Archivo'
    )
    for (const selector of [
      '.issue-widget-newsprint .issue-clock-seconds',
      '.issue-widget-newsprint .issue-clock-period',
      '.issue-widget-newsprint .issue-clock > p.issue-clock-zone'
    ]) {
      const rule = ruleBySelector(code, selector)
      expect(rule, `${selector} 应有规则`).not.toBe('')
      expect(decl(rule, 'color'), `${selector} 应走报刊次要墨色，不得留用应用主题色`).toBe(
        'var(--jynews-w-muted)'
      )
    }
    // 时制显式沿用数字字体：font-display 的块期内整行同步出现，不只剩时制可见。
    const period = ruleBySelector(code, '.issue-widget-newsprint .issue-clock-period')
    expect(decl(period, 'font-family'), '时制须跟随主读数的数字字体').toBe(
      'var(--issue-widget-digits-font)'
    )
    // 时区题注不得低于本页既有的小字口径（.jynews .juya-date-line 与 .juya-masthead-weekday 均为 11px）：
    // 只锁下限，不钉具体取值，避免复制样式表实现值。
    const zone = ruleBySelector(code, '.issue-widget-newsprint .issue-clock > p.issue-clock-zone')
    expect(
      Number.parseFloat(decl(zone, 'font-size')),
      '时区题注字号不得低于页面小字口径 11px'
    ).toBeGreaterThanOrEqual(11)
  })

  it('⑦ 数字字体回退链不依赖正文根 token（小组件渲染在正文根之外）', () => {
    const fontCss = readFileSync(join(process.cwd(), 'src/renderer/styles/fonts.css'), 'utf-8')
    const scope = fontCss.match(/\[data-issue-widget-variant\^='newsprint90s'\]\s*\{[^}]*\}/)?.[0] ?? ''
    expect(scope, '报刊式小组件作用域应存在').not.toBe('')
    expect(scope, '不得依赖正文根上的 --jy-* token').not.toContain('--jy-')
    const stack = decl(scope, '--issue-widget-digits-font')
    expect(stack, '数字字体栈应以随包字体开头').toContain("'Archivo Variable'")
    expect(stack, '回退与报刊式的黑体一侧同族').toContain('SimHei')
  })

  it('⑧ 日历日期状态：刊期行、索引短划、浅墨、反白墨块、红印圈记与按下反白', () => {
    const section = widgetSection()
    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')

    // 年月是一行宋体刊期（与页面正文同族），星期列名用黑体。
    const month = ruleBySelector(code, '.issue-widget-newsprint .issue-calendar-month')
    expect(month, '刊期行应有独立规则').not.toBe('')
    // 宋体栈只经小组件 token 取得（票 09 收敛）：不写字面量，也不复制 token 取值。
    expect(decl(month, 'font-family'), '刊期行须经小组件宋体 token 取得').toBe(
      'var(--jynews-w-font-body)'
    )
    const weekday = ruleBySelector(code, '.issue-widget-newsprint .issue-calendar-weekday')
    expect(decl(weekday, 'font-family'), '星期列名用黑体').toBe('var(--jynews-w-font-heading)')
    // 日期格与空月旁注共用同一份宋体 token，不再各自写死衬线栈。
    const day = ruleBySelector(code, '.issue-widget-newsprint .issue-calendar-day')
    expect(day, '日期格应有独立规则').not.toBe('')
    expect(decl(day, 'font-family'), '日期格须经同一宋体 token 取得').toBe(
      'var(--jynews-w-font-body)'
    )
    const empty = ruleBySelector(
      code,
      '.issue-widget-newsprint .issue-calendar > p.issue-calendar-empty'
    )
    expect(empty, '空月旁注应有独立规则').not.toBe('')
    expect(decl(empty, 'font-family'), '空月旁注须经同一宋体 token 取得').toBe(
      'var(--jynews-w-font-body)'
    )

    // 可打开的期号：墨色索引条目 + 一道墨色短划。
    const openable = ruleBySelector(
      code,
      ".issue-widget-newsprint button.issue-calendar-day:not([aria-pressed='true'])"
    )
    expect(openable, '可打开期号应有独立规则').not.toBe('')
    expect(decl(openable, 'color'), '可打开期号用墨色').toBe('var(--jynews-w-ink)')
    const dash = ruleBySelector(
      code,
      ".issue-widget-newsprint button.issue-calendar-day:not([aria-pressed='true'])::after"
    )
    expect(dash, '可打开期号应带墨色短划').not.toBe('')
    expect(decl(dash, 'content'), '短划必须是纯装饰层').toMatch(/^''$|^""$/)
    expect(decl(dash, 'background-color'), '短划用墨色').toBe('var(--jynews-w-ink)')

    // 无期号日期：清楚的浅墨，不冒充可操作条目。
    const blank = ruleBySelector(code, '.issue-widget-newsprint span.issue-calendar-day')
    expect(blank, '无期号日期应有独立规则').not.toBe('')
    expect(decl(blank, 'color'), '无期号日期用清楚的浅墨').toBe('var(--jynews-w-muted)')

    // 当前期号：反白墨块（纸色字压墨底），墨块内缩一圈留给今天与焦点。
    const current = ruleBySelector(
      code,
      ".issue-widget-newsprint button.issue-calendar-day[aria-pressed='true']"
    )
    expect(current, '当前期号应有独立规则').not.toBe('')
    expect(decl(current, 'background-color'), '当前期号是反白墨块').toBe('var(--jynews-w-ink)')
    expect(decl(current, 'color'), '当前期号用纸色字').toBe('var(--jynews-w-paper)')
    expect(decl(current, 'background-clip'), '墨块内缩，四周露出纸面').toBe('content-box')

    // 今天：编辑红印圈记，只作非文本标记（暗侧编辑红对纸面不足 4.5:1）。
    const today = ruleBySelector(
      code,
      ".issue-widget-newsprint .issue-calendar-day[aria-current='date']::before"
    )
    expect(today, '今天应有红印圈记').not.toBe('')
    expect(decl(today, 'content'), '圈记必须是纯装饰层').toMatch(/^''$|^""$/)
    expect(decl(today, 'pointer-events'), '圈记不进指针路径').toBe('none')
    expect(today, '圈记用编辑红').toContain('var(--jynews-w-accent)')
    expect(decl(today, 'color'), '编辑红不得作文字色（只作圈线）').toBe('')
    expect(today, '圈记须是线条而非实心块（边框圈线或 mask 描边）').toMatch(/border:|mask-image:/)

    // 按下：整块反白，明显强于悬停的一圈墨线内框。
    const hover = ruleBySelector(
      code,
      ".issue-widget-newsprint button.issue-calendar-day:enabled:hover:not([aria-pressed='true'])"
    )
    expect(decl(hover, 'box-shadow'), '悬停是一圈墨线内框').toContain('inset')
    expect(decl(hover, 'background-color'), '悬停不得与当前期号的反白块同形').not.toBe(
      'var(--jynews-w-ink)'
    )
    const active = ruleBySelector(
      code,
      ".issue-widget-newsprint button.issue-calendar-day:enabled:active:not([aria-pressed='true'])"
    )
    expect(active, '按下应有独立规则').not.toBe('')
    expect(decl(active, 'background-color'), '按下整块反白').toBe('var(--jynews-w-ink)')
    expect(decl(active, 'color'), '按下用纸色字').toBe('var(--jynews-w-paper)')

    // 翻月键静止态即有矩形墨线外框（2026-12-07 用户裁决，推翻「静止态无外框」）。
    const nav = ruleBySelector(code, '.issue-widget-newsprint .issue-calendar-nav')
    expect(nav, '翻月键应有独立规则').not.toBe('')
    expect(decl(nav, 'border'), '翻月键静止态应有 1px 矩形外框').toContain('1px')
    expect(decl(nav, 'border'), '翻月键外框用墨色').toContain('var(--jynews-w-ink)')

    // 禁用的翻月符号以淡墨留在原位。
    const disabledNav = ruleBySelector(code, '.issue-widget-newsprint .issue-calendar-nav:disabled')
    expect(disabledNav, '禁用翻月键应有独立规则').not.toBe('')
    expect(decl(disabledNav, 'color'), '禁用翻月键用淡墨').toBe('var(--jynews-w-muted)')
    expect(decl(disabledNav, 'border-color'), '禁用翻月键外框用淡墨').toBe('var(--jynews-w-muted)')
    expect(decl(disabledNav, 'opacity'), '禁用翻月键不得淡出到看不见').toBe('1')
  })

  it('⑨ 空月旁注：作用域限定、文字色达标、字号达标，且不占日期格位', () => {
    const section = widgetSection()
    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')
    const noteRules = [...code.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .map((match) => ({ head: match[1]!.trim(), body: match[2]! }))
      .filter((rule) => rule.head.includes('.issue-calendar-empty'))
    expect(noteRules.length, '空月旁注应有样式规则').toBeGreaterThan(0)
    for (const rule of noteRules) {
      expect(rule.head, '旁注规则必须限定在报刊式小组件作用域内').toContain(
        '.issue-widget-newsprint'
      )
      const color = decl(rule.body, 'color')
      expect(color, '旁注文字色不得是编辑红（暗侧对纸面不足 4.5:1）').not.toBe(
        'var(--jynews-w-accent)'
      )
      expect(
        ['var(--jynews-w-muted)', 'var(--jynews-w-text)'],
        '旁注文字色应取达标的墨色 token'
      ).toContain(color)
      expect(
        Number.parseFloat(decl(rule.body, 'font-size')),
        '旁注字号不得低于页面小字口径 11px'
      ).toBeGreaterThanOrEqual(11)
      expect(decl(rule.body, 'grid-column'), '旁注不得占用日期格位').toBe('')
      expect(decl(rule.body, 'grid-row'), '旁注不得占用日期格位').toBe('')
    }
    // 旁注是日期网格的块级兄弟节点，不得写成网格的后代选择器。
    expect(code, '旁注不得写成日期网格的后代').not.toMatch(
      /\.issue-calendar-grid[^{},]*\.issue-calendar-empty/
    )
  })

  it('⑩ 面板滚动：含日历时预留对称滚动条槽，末行焦点有滚动净空，面板不被放开', () => {
    const section = widgetSection()
    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')

    // 六周月份出现滚动条时两侧各预留一份槽，内容盒宽度不随「有／无溢出」变化。
    const gutterSelector = '.issue-widget-newsprint .issue-widget-panel:has(> .issue-calendar)'
    const gutterRule = ruleBySelector(code, gutterSelector)
    expect(gutterRule, '带日历的面板应预留滚动条槽').not.toBe('')
    expect(decl(gutterRule, 'scrollbar-gutter'), '滚动条槽须稳定预留').toContain('stable')
    expect(decl(gutterRule, 'scrollbar-gutter'), '滚动条槽须两侧对称').toContain('both-edges')
    // 槽占用的宽度必须由内衬补偿；无日历的单开面板不预留槽，沿用基础内衬。
    expect(decl(gutterRule, 'padding-inline'), '预留槽时须同步收窄横向内衬').not.toBe('')

    // 只在含日历时生效：基础面板规则不得预留槽（单开时钟不额外吃宽度）。
    const panelRule = ruleBySelector(code, '.issue-widget-newsprint .issue-widget-panel')
    expect(panelRule, '面板基础规则应存在').not.toBe('')
    expect(decl(panelRule, 'scrollbar-gutter'), '面板基础规则不应预留滚动条槽').toBe('')

    // 末行焦点净空：键盘把日期键滚进可视区时，滚动口底部要留出环外扩之外的距离。
    expect(decl(panelRule, 'scroll-padding-bottom'), '末行焦点需要滚动净空').not.toBe('')
    expect(
      Number.parseFloat(decl(panelRule, 'scroll-padding-bottom')),
      '滚动净空必须是正数'
    ).toBeGreaterThan(0)

    // 不得放开共享层的高度与滚动约束（max-height: 100% / overflow-y: auto）。
    for (const match of code.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const head = match[1]!.trim()
      if (!head.includes('.issue-widget-panel')) continue
      const body = match[2]!
      expect(decl(body, 'max-height'), `面板不得放开高度：${head}`).not.toBe('none')
      expect(decl(body, 'overflow'), `面板不得放开滚动：${head}`).not.toBe('visible')
      expect(decl(body, 'overflow-y'), `面板不得放开滚动：${head}`).not.toBe('visible')
    }
  })

  it('⑪ 单开收拢与收起短签：两种单开都收拢、网格下限保住可点面积、短签无圆角无外阴影', () => {
    const section = widgetSection()
    const code = section.replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = [...code.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      head: match[1]!.trim(),
      body: match[2]!
    }))
    const panelRules = rules.filter((rule) => rule.head.includes('.issue-widget-panel'))

    // 两种单开各有一条收拢规则：宽度收到内容、右缘不动（margin-inline-start: auto），
    // 且限定在报刊式作用域内。高度与滚动仍由共享层负责，收拢不得放开。
    for (const attr of ['[data-clock-only]', '[data-calendar-only]']) {
      const collapse = panelRules.find(
        (rule) => rule.head.includes(attr) && decl(rule.body, 'width') === 'fit-content'
      )
      expect(collapse, `${attr} 单开应有收拢规则`).toBeTruthy()
      expect(collapse!.head, `${attr} 收拢规则必须限定在报刊式作用域内`).toContain(
        '.issue-widget-newsprint'
      )
      expect(decl(collapse!.body, 'max-width'), `${attr} 收拢不得越过根宽`).toBe('100%')
      expect(decl(collapse!.body, 'margin-inline-start'), `${attr} 右缘应不动`).toBe('auto')
      expect(decl(collapse!.body, 'max-height'), `${attr} 不得放开面板高度`).not.toBe('none')
      expect(decl(collapse!.body, 'overflow'), `${attr} 不得放开滚动`).not.toBe('visible')
      expect(decl(collapse!.body, 'overflow-y'), `${attr} 不得放开滚动`).not.toBe('visible')
    }

    // 单开日历时七列仍须是可点目标：网格下限不低于 7 × 24px（列距为 0）。
    const gridFloor = rules.find(
      (rule) =>
        rule.head.includes('[data-calendar-only]') && rule.head.includes('.issue-calendar-grid')
    )
    expect(gridFloor, '单开日历应有网格下限').toBeTruthy()
    expect(
      Number.parseFloat(decl(gridFloor!.body, 'min-inline-size')),
      '单开日历的网格下限不得低于 7 × 24px'
    ).toBeGreaterThanOrEqual(168)

    // 收起短签沿用票 02 的直角栏框与纸面：不得出现非 0 圆角或外阴影
    // （悬停的内框 box-shadow: inset … 不是投影，允许）。
    const capsule = ruleBySelector(code, '.issue-widget-newsprint .issue-widget-capsule')
    expect(capsule, '收起短签应有独立规则').not.toBe('')
    expect(decl(capsule, 'border-radius'), '收起短签不得有圆角').toBe('0')
    expect(decl(capsule, 'box-shadow'), '收起短签不得有阴影').toBe('none')
    for (const rule of rules) {
      for (const match of rule.body.matchAll(/border-radius:\s*([^;]+)/g)) {
        expect(match[1]!.trim(), `段内不得出现非 0 圆角：${rule.head}`).toBe('0')
      }
      for (const match of rule.body.matchAll(/box-shadow:\s*([^;]+)/g)) {
        const value = match[1]!.trim()
        expect(
          value === 'none' || value.startsWith('inset'),
          `段内不得出现外阴影：${rule.head}（${value}）`
        ).toBe(true)
      }
    }
  })
})

describe('synthwave 期号日历守卫（票 04）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头） */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))

  it('① 七列网格固定轨道，列宽不随五周/六周重排', () => {
    const grid = ruleBySelector(synthSection(), '.issue-widget-synthwave .issue-calendar-grid')
    expect(grid, '七列网格规则必须存在').not.toBe('')
    expect(decl(grid, 'grid-template-columns')).toBe('repeat(7, minmax(0, 1fr))')
  })

  it('② 边界禁用键只退暗、不改尺寸：opacity 而非 display / 尺寸', () => {
    const disabled = ruleBySelector(synthSection(), '.issue-widget-synthwave .issue-calendar-nav:disabled')
    expect(disabled, '禁用态规则必须存在').not.toBe('')
    expect(decl(disabled, 'opacity')).not.toBe('')
    expect(decl(disabled, 'display'), '禁用键不得被隐藏').toBe('')
    expect(decl(disabled, 'width'), '禁用键不得改宽').toBe('')
    expect(decl(disabled, 'height'), '禁用键不得改高').toBe('')
    // 基础键位尺寸仍写在非禁用规则里，两态共用同一尺寸来源。
    const base = ruleBySelector(synthSection(), '.issue-widget-synthwave .issue-calendar-nav')
    expect(base, '翻月键基础规则必须存在').not.toBe('')
    expect(decl(base, 'width')).toMatch(/^[\d.]+rem$/)
    expect(decl(base, 'height')).toBe(decl(base, 'width'))
  })

  it('③ 当前期号与今天各自有独立标记规则，同格叠加时互不覆盖', () => {
    const section = synthSection()
    const pressed = ruleBySelector(section, ".issue-widget-synthwave button.issue-calendar-day-synth[aria-pressed='true']")
    expect(pressed, 'aria-pressed 主题色键面必须存在').not.toBe('')
    expect(decl(pressed, 'background-color')).toBe('var(--jysw-w-cal-current)')
    expect(decl(pressed, 'color')).toBe('var(--jysw-w-cal-current-ink)')

    const today = ruleBySelector(section, ".issue-widget-synthwave .issue-calendar-day-synth[aria-current='date']::before")
    expect(today, '今天折角必须存在').not.toBe('')
    expect(decl(today, 'background-color')).toBe('var(--jysw-w-cal-today)')
    // 折角必须顶到格子外缘并被斜切：退回「内侧小方块」就会重新读成一枚贴上去的标志
    // （2026-12-09 用户验收指出两侧未选中态都突兀）。
    expect(decl(today, 'top'), '折角须盖住 1px 边框、顶到格子外缘').toBe('-1px')
    expect(decl(today, 'right'), '折角须盖住 1px 边框、顶到格子外缘').toBe('-1px')
    expect(decl(today, 'clip-path'), '折角须斜切掉左下').toContain('polygon')
    expect(decl(today, 'border-radius'), '折角右上圆角须与格子同半径').toContain('5px')

    // 未选中的今天整格描边：折角靠它连成一体；当前期号保留自己的实色键面，不参与。
    const todayFrame = ruleBySelector(
      section,
      ".issue-widget-synthwave .issue-calendar-day-synth[aria-current='date']:not([aria-pressed='true'])"
    )
    expect(todayFrame, '未选中的今天须有整格描边').not.toBe('')
    expect(decl(todayFrame, 'border-color')).toBe('var(--jysw-w-cal-today)')
    // 悬停/按下只换键面，今天的描边不跟着退（否则指针一移上去「今天」就消失）。
    for (const state of [':hover', ':active']) {
      const kept = ruleBySelector(
        section,
        `.issue-widget-synthwave button.issue-calendar-day-synth[aria-current='date']:not([aria-pressed='true'])${state}`
      )
      expect(kept, `${state} 态须保住今天的描边`).not.toBe('')
      expect(decl(kept, 'border-color')).toBe('var(--jysw-w-cal-today)')
    }

    const dark = ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark']"
    const selected = `${dark} button.issue-calendar-day-synth[aria-pressed='true']`
    expect(decl(ruleBySelector(section, selected), 'background-image')).toContain('linear-gradient')
    expect(ruleBySelector(section, `${selected}[aria-current='date']`)).toBe('')

    // 有期号键面的装饰层（底部短刻痕）只挂在 button 上，无期号 span 没有
    expect(css).toMatch(/\.issue-widget-synthwave button\.issue-calendar-day-synth::after \{/)
  })

  it('④ 无期号格不用容器 opacity 压暗，今天折角不会被连带压暗（复审 M2）', () => {
    const blank = ruleBySelector(synthSection(), '.issue-widget-synthwave .issue-calendar-day-synth:not(button)')
    expect(blank, '无期号格规则必须存在').not.toBe('')
    expect(decl(blank, 'opacity'), '容器 opacity 会连带压暗 ::before 折角，必须为默认值').toBe('')
    expect(decl(blank, 'color'), '压暗改由 color 的 alpha 承担').toContain('--jysw-w-cal-blank')
    // 今天折角色与叠加态专用色都必须是独立 token（可分别调，且暗侧另有一套）。
    // 注意取的是小组件段自己的变体块（.issue-widget-synthwave[data-issue-widget-variant=…]），
    // 不是页面级 [data-juya-variant=…] 块。
    for (const variant of ['synthwave-light', 'synthwave-dark']) {
      const block = ruleBySelector(
        synthSection(),
        `.issue-widget-synthwave[data-issue-widget-variant='${variant}']`
      )
      expect(block, `${variant} 小组件 token 块必须存在`).not.toBe('')
      expect(block, `${variant} 必须定义 --jysw-w-cal-blank`).toContain('--jysw-w-cal-blank:')
      expect(block, `${variant} 必须定义 --jysw-w-cal-today-on-key`).toContain('--jysw-w-cal-today-on-key:')
    }
  })

  it('⑤ 焦点外框与日期状态标记独立（outline，不靠背景/折角）', () => {
    const focus = ruleBySelector(synthSection(), '.issue-widget-synthwave .issue-calendar-day-synth:focus-visible')
    expect(focus, '键盘焦点规则必须存在').not.toBe('')
    expect(decl(focus, 'outline')).not.toBe('')
    expect(decl(focus, 'outline-offset')).not.toBe('')
  })

  it('⑥ 日历规则全部限定在 synthwave 作用域，不泄漏到其它风格', () => {
    const section = synthSection()
    const heads = [...section.matchAll(/([^{}]+)\{/g)]
      .map((m) => m[1]!.trim())
      .filter((head) => head.includes('.issue-calendar') && !head.startsWith('@'))
    expect(heads.length, '日历规则必须落在蒸汽梦核式段内').toBeGreaterThan(0)
    for (const head of heads) {
      expect(head, `日历规则必须限定 synthwave 作用域：${head}`).toContain('.issue-widget-synthwave')
    }
  })
})

describe('nocturne 阅读小组件天空与氛围守卫（票 07）', () => {
  const skyStart = css.indexOf('\n.issue-widget-nocturne .issue-widget-sky,')
  const sky = css.slice(skyStart, css.indexOf('/* ==== 滚动条风格适配', skyStart)).replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...sky.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    head: m[1]!.trim().replace(/\s+/g, ' '),
    sels: m[1]!.split(',').map((sel) => sel.trim().replace(/["']/g, '')).filter(Boolean),
    body: m[2]!
  }))
  const animated = rules.filter((rule) => /animation(?:-name)?:\s*jy-noct-sky/.test(rule.body))

  it('天空动画载体逐选择器暂停，减少动效复位，且不被冻结规则改写', () => {
    expect(skyStart, '天空段应存在').toBeGreaterThan(0)
    expect(animated.length, '应至少有条目中的天空动画承载规则').toBeGreaterThan(0)
    for (const rule of animated) {
      expect(rule.head, '天空动画须限定在小组件内').not.toMatch(/juya-scene|jynoct/)
      expect(rule.head, '动画载体是天空层而非面板').not.toMatch(/\.issue-widget-panel/)
    }
    expect(rules.some((rule) => rule.sels.includes('.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-sky::before')), '暗侧天空动画载体应存在').toBe(true)
    expect(rules.some((rule) => rule.sels.includes('.issue-widget-nocturne-light .issue-widget-sky::before')), '亮侧天空动画载体应存在').toBe(true)
    expect(rules.some((rule) => rule.sels.includes('.issue-widget-nocturne .issue-widget-capsule-sky')), '胶囊天空动画载体应存在').toBe(true)
    const pause = rules.find((rule) => rule.body.includes('animation-play-state: paused') && rule.sels.some((sel) => sel.startsWith('[data-app-hidden]')))
    expect(pause, '逐选择器带 data-app-hidden 的暂停规则应存在').toBeTruthy()
    expect(pause!.sels, '隐藏暂停须逐选择器带 data-app-hidden 前缀').toEqual(
      expect.arrayContaining([
        '[data-app-hidden] .issue-widget-nocturne .issue-widget-sky::before',
        '[data-app-hidden] .issue-widget-nocturne .issue-widget-capsule-sky'
      ])
    )
    const pausedSels = rules.filter((rule) => /animation-play-state:\s*paused/.test(rule.body)).flatMap((rule) => rule.sels)
    for (const selector of [
      '.issue-widget-nocturne:not([data-active=true]) .issue-widget-sky::before',
      '.issue-widget.issue-widget-nocturne[data-expanded=false] .issue-widget-sky::before',
      '.issue-widget-nocturne[data-sky=still] .issue-widget-sky::before',
      '.issue-widget-nocturne[data-sky=still] .issue-widget-capsule-sky'
    ]) expect(pausedSels, `${selector} 须暂停`).toContain(selector)
    const reduced = [...sky.slice(sky.indexOf('@media (prefers-reduced-motion: reduce)')).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    const still = reduced.find((m) => m[1]!.includes('.issue-widget-nocturne .issue-widget-sky::before'))
    expect(decl(still?.[2] ?? '', 'animation'), '减少动效须显式 animation:none !important').toBe('none !important')
    expect(decl(still?.[2] ?? '', 'transform'), '减少动效须复位晨雾漂移').toBe('none !important')
    expect(still?.[1] ?? '', '减少动效须同时点名胶囊').toContain('.issue-widget-nocturne .issue-widget-capsule-sky')
    expect(reduced.some((m) => m[2]!.includes('display: none') && (m[1]?.includes('.issue-widget-parallax') ?? false)), '减少动效须撤掉视差覆盖层').toBe(true)
  })

  it('指针只冻帧不改天空：载体 background 永不被冻结规则改写，冻结态视差归零', () => {
    const layer = rules.find((rule) => rule.sels[0] === '.issue-widget-nocturne .issue-widget-sky' && rule.sels[1] === '.issue-widget-nocturne .issue-widget-capsule-sky')
    expect(decl(layer?.body ?? '', 'pointer-events'), '装饰层不接收指针').toBe('none')
    expect(decl(layer?.body ?? '', 'position'), '天空层须绝对定位在面板内').toBe('absolute')
    expect(sky, '天空不得挂回既有面板 ::before/::after').not.toMatch(/\.issue-widget-panel::(?:before|after)/)
    for (const rule of rules) {
      if (!rule.sels.some((sel) => /issue-widget-sky::before$|capsule-sky$/.test(sel))) continue
      if (!/pause|still|hidden|active|expanded/.test(rule.head)) continue
      expect(rule.body, `冻结规则不得改写天空背景（${rule.head}）`).not.toMatch(/(?:^|;)\s*(?:animation|background(?:-image)?|opacity|filter|visibility|display)\s*:/)
    }
    const parallax = rules.find((rule) => rule.sels.includes('.issue-widget-nocturne .issue-widget-parallax'))
    expect(parallax, '视差覆盖层规则应存在').toBeTruthy()
    expect(decl(parallax!.body, 'position'), '视差层绝对定位').toBe('absolute')
    expect(decl(parallax!.body, 'pointer-events'), '视差层不拦截输入').toBe('none')
    expect(decl(parallax!.body, 'translate'), '视差只平移覆盖层').toMatch(/--nocturne-sky-dx/)
    expect(parallax!.body, '视差不得用 transform/定位位移').not.toMatch(/transform\b|rotate|\bleft\s*:|\btop\s*:/)
    const freeze = rules.find((rule) => rule.body.includes('--nocturne-sky-dx: 0px') && rule.sels.some((sel) => sel.includes('[data-sky=still]')))
    expect(freeze, '冻结态须把视差位移钉回 0').toBeTruthy()
    for (const token of ['--nocturne-sky-dx: 0px', '--nocturne-sky-dy: 0px', '--nocturne-edge-x: 0px', '--nocturne-edge-y: 0px']) {
      expect(freeze!.body, `冻结态复位 ${token}`).toContain(token)
    }
    for (const extra of [`[data-app-hidden]`, `:not([data-active='true'])`, `[data-expanded='false']`]) {
      const key = extra.replace(/'/g, '')
      expect(freeze!.sels.some((sel) => sel.replace(/'/g, '').includes(key)), `冻结态 ${extra} 也须复位视差`).toBe(true)
    }
    for (const rule of rules) {
      for (const match of rule.body.matchAll(/radial-gradient\(([^;]*)\)/g)) {
        expect(match[1], `${rule.head} 的 radial-gradient 须带合法位置`).toMatch(/\bat\b/)
      }
      expect(rule.body, `${rule.head} 不得使用 anchor() 定位渐变（Chromium 不支持，背景会退化为 none）`).not.toMatch(/anchor\(/)
    }
  })
})

describe('nocturne 评审修复守卫（第 7 步 S1 / S3 / R1）', () => {
  const source = readFileSync(join(process.cwd(), 'src/renderer/components/IssueWidget.tsx'), 'utf-8')
  const rules = cssRules()
  const ruleFor = (selector: string) => rules.find((rule) => rule.text === selector)

  it('S1：风格条件由变体集合派生，各集合与改动前逐项等价', () => {
    const sets = widgetVariantSets(source)
    const collapsible = ['editorial-light', 'editorial-dark', 'y2k-light', 'y2k-dark', 'pop-light', 'pop-dark', 'newsprint90s-light', 'newsprint90s-dark', 'synthwave-light', 'synthwave-dark', 'nocturne-light', 'nocturne-dark']
    expect(sets.styleIds.sort()).toEqual(['folio', 'newsprint90s', 'nocturne', 'pop', 'synthwave', 'y2k'])
    for (const [style, ids] of Object.entries(sets.variants)) expect([...ids].sort(), style).toEqual([`${style}-light`, `${style}-dark`].sort())
    expect(sets.y2k).toEqual(['y2k-light', 'y2k-dark'])
    expect(sets.collapsible.sort()).toEqual([...collapsible].sort())
    expect(sets.clockOnly.sort()).toEqual([...collapsible].sort())
    expect(sets.calendarOnly.sort()).toEqual(collapsible.filter((id) => !id.startsWith('y2k-')).sort())
    expect(sets.y2kClass).toBe('issue-widget-y2k')
    expect(sets.nocturneLightClass).toBe('issue-widget-nocturne-light')
    expect(sets.clockOnly, '单开时钟集合不得另起一份清单').toEqual(sets.collapsible)
    expect(source.split(/\r?\n/).filter((line) => /variantId === '[^']+-light' \|\| variantId === '[^']+-dark'/.test(line))).toEqual([])
  })

  it('S3：星点仍在独立层，不继承视差父层的 0.3 / 负 inset；无旧 cursor，指针不触发重渲染', () => {
    expect(ruleFor('.issue-widget-nocturne .issue-widget-stars'), '星点独立父层存在').toBeTruthy()
    expect(decl(ruleFor('.issue-widget-nocturne .issue-widget-stars')?.body ?? '', 'inset'), '星点层不从负 inset 取样').toBe('0')
    expect(decl(ruleFor('.issue-widget-nocturne .issue-widget-stars')?.body ?? '', 'opacity'), '容器自身不继承 0.3').toBe('1')
    expect(css, '旧 cursor CSS 已清除').not.toContain('issue-widget-sky-cursor')
    expect(source, '不再渲染 cursor 元素或状态').not.toMatch(/issue-widget-sky-cursor|setPointerSky|data-sky-pointer/)
  })

  it('R1：两颗星在独立层原位置各自明灭，错相、克制；极光另用一组关键帧', () => {
    const base = ruleFor('.issue-widget-nocturne .issue-widget-stars')
    const a = ruleFor('.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-stars::before')
    const b = ruleFor('.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-stars::after')
    expect(decl(a?.body ?? '', 'background'), '第一颗星保持 22%/16%').toContain('at 22% 16%')
    expect(decl(b?.body ?? '', 'background'), '第二颗星保持 71%/12%').toContain('at 71% 12%')
    const timing = (body: string) => decl(body, 'animation').split(/\s+/)
    const ta = timing(a?.body ?? '')
    const tb = timing(b?.body ?? '')
    expect(ta[0], '第一颗星独立动画').toBe('jy-noct-sky-star-a')
    expect(tb[0], '第二颗星独立动画').toBe('jy-noct-sky-star-b')
    expect(Number.parseFloat(ta[1] ?? ''), '两颗星时长各自独立且不等').not.toBe(Number.parseFloat(tb[1] ?? ''))
    expect(Number.parseFloat(ta[3] ?? ''), '两颗星各自负延迟，相位错开').not.toBe(Number.parseFloat(tb[3] ?? ''))
    expect(decl(base?.body ?? '', 'opacity'), '容器不继承视差父层的 0.3').toBe('1')
    for (const body of [a?.body ?? '', b?.body ?? '']) {
      expect(body, '星点不随视差位移').not.toMatch(/\b(?:translate|transform)\s*:/)
      for (const value of body.matchAll(/opacity:\s*([\d.]+)/g)) expect(Number.parseFloat(value[1])).toBeLessThanOrEqual(0.78)
    }
    for (const rule of rules) {
      if (!/^\.issue-widget-nocturne:not\(\.issue-widget-nocturne-light\)[^{]*\.issue-widget-parallax::(?:before|after)$/.test(rule.text)) continue
      expect(decl(rule.body, 'background'), `视差伪元素不得挂星点：${rule.text}`).not.toContain('radial-gradient')
    }
    expect(rules.filter((rule) => decl(rule.body, 'animation').startsWith('jy-noct-sky-aurora')).length, '极光独立明灭').toBe(1)
  })

  it('R1：独立星点层自身明灭，视差父层不得整体压暗三成', () => {
    const stars = rules.find((rule) => rule.text === '.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-stars')
    expect(stars?.body ?? '', '星点容器不共享帧').not.toMatch(/\banimation\s*:/)
    expect(decl(ruleFor('.issue-widget-nocturne .issue-widget-stars')?.body ?? '', 'opacity'), '容器不得整体压暗').toBe('1')
    for (const [name, from, to] of [['jy-noct-sky-star-a', '0.34', '0.66'], ['jy-noct-sky-star-b', '0.46', '0.6']]) {
      const start = css.indexOf(`@keyframes ${name}`)
      const frames = css.slice(start, css.indexOf('\n}', css.indexOf('\n}', start) + 1))
      expect(frames.match(/\bfrom\s*\{[^}]*opacity:\s*([\d.]+)/)?.[1], `${name} 起始明度`).toBe(from)
      expect(frames.match(/\bto\s*\{[^}]*opacity:\s*([\d.]+)/)?.[1], `${name} 峰值明度`).toBe(to)
      expect([from, to].every((value) => Number.parseFloat(value) <= 0.78), `${name} 峰值克制`).toBe(true)
    }
    const parallax = ruleFor('.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-parallax')
    expect(decl(parallax?.body ?? '', 'opacity'), '视差层 opacity 1 不放大背景').toBe('1')
    for (const rule of rules) {
      if (!/^\.issue-widget-nocturne:not\(\.issue-widget-nocturne-light\) \.issue-widget-parallax$/.test(rule.text)) continue
      expect(decl(rule.body, 'background'), '视差层不再承载星点').not.toContain('at 22% 16%')
      expect(decl(rule.body, 'background'), '视差层不再承载星点').not.toContain('at 71% 12%')
    }
  })

  it('R1：减少动效静态可见；隐藏、收起、非活跃两层星点均暂停', () => {
    const reduced = rules.filter((rule) => /@media \(prefers-reduced-motion: reduce\)$/.test(rule.context))
    for (const [pseudo, opacity] of [['::before', '0.52'], ['::after', '0.54']]) {
      const target = `.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-stars${pseudo}`
      const grouped = reduced.find((rule) => rule.text.split(',').map((text) => text.trim()).includes(target))
      expect(grouped, `reduce 停帧点名 ${pseudo}`).toBeTruthy()
      expect(decl(grouped?.body ?? '', 'animation'), `${pseudo} 减少动效停帧`).toBe('none !important')
      const found = reduced.find((rule) => rule.text === target)
      expect(found, `reduce 保留 ${pseudo} 静态明度`).toBeTruthy()
      expect(decl(found?.body ?? '', 'opacity'), `${pseudo} 静态可见`).toBe(opacity)
    }
    const paused = rules.filter((rule) => decl(rule.body, 'animation') === 'none !important' || decl(rule.body, 'animation-play-state') === 'paused').flatMap((rule) => rule.text.split(',').map((text) => text.trim()))
    for (const state of ['[data-app-hidden]', `[data-sky='still']`, `:not([data-active='true'])`, `[data-expanded='false']`]) {
      for (const pseudo of ['::before', '::after']) {
        expect(paused.some((text) => text.includes(state) && text.endsWith(`.issue-widget-stars${pseudo}`)), `${state} ${pseudo} 暂停`).toBe(true)
      }
    }
    expect(rules.some((rule) => /@media \(prefers-reduced-motion: reduce\)$/.test(rule.context) && rule.text === '.issue-widget-nocturne .issue-widget-parallax' && decl(rule.body, 'display') === 'none'), '减少动效隐藏视差层').toBe(true)
  })

  it('R1：暗侧视差父层离开归零，不遗留 0.3×位移的边框', () => {
    const reset = rules.filter((rule) => decl(rule.body, '--nocturne-sky-dx') === '0px' && decl(rule.body, '--nocturne-sky-dy') === '0px')
    const resetSelectors = reset.flatMap((rule) => rule.text.split(',').map((text) => text.trim()))
    for (const selector of ['[data-app-hidden]', '[data-sky=\'still\']', ':not([data-active=\'true\'])', '[data-expanded=\'false\']']) {
      expect(resetSelectors.filter((text) => text.includes(selector)).length, `${selector} 有物理归零规则`).toBeGreaterThan(0)
    }
    expect(reset.some((rule) => rule.text.includes('.issue-widget-parallax') && rule.text.includes('[data-app-hidden]')), '隐藏时视差层本身归零').toBe(true)
    const effect = rules.find((rule) => rule.text === '.issue-widget-nocturne:not(.issue-widget-nocturne-light) .issue-widget-parallax')
    expect(decl(effect?.body ?? '', 'overflow'), '视差放大 0.165 后不得溢出边框').toBe('hidden')
  })

  function cssRules(src = css): Array<{ text: string; body: string; context: string }> {
    const clean = src.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    const out: Array<{ text: string; body: string; context: string }> = []
    const stack: string[] = []
    let start = 0
    for (let i = 0; i < clean.length; i++) {
      if (clean[i] === '{') {
        const head = clean.slice(start, i).trim().replace(/\s+/g, ' ')
        if (head.startsWith('@')) stack.push(head)
        else {
          let depth = 1
          let end = i + 1
          for (; end < clean.length && depth; end++) {
            if (clean[end] === '{') depth++
            else if (clean[end] === '}') depth--
          }
          out.push({ text: head, body: clean.slice(i + 1, end - 1), context: stack.join(' > ') })
          i = end - 1
        }
        start = i + 1
      } else if (clean[i] === '}') {
        stack.pop()
        start = i + 1
      } else if (clean[i] === ';') start = i + 1
    }
    return out
  }

  function widgetVariantSets(src: string): {
    styleIds: string[]
    variants: Record<string, string[]>
    y2k: string[]
    collapsible: string[]
    clockOnly: string[]
    calendarOnly: string[]
    y2kClass: string
    nocturneLightClass: string
  } {
    const values = (name: string): string[] => {
      const declaration = new RegExp(`const ${name}[^=\\n]* = \\[`).exec(src)
      const open = declaration ? declaration.index : -1
      if (open < 0) return []
      const close = src.indexOf('\n]', open)
      return [...src.slice(open, close).matchAll(/'([a-z0-9-]+)'/g)].map((match) => match[1]!)
    }
    const table = src.slice(src.indexOf('const styleVariants'), src.indexOf('\n}', src.indexOf('const styleVariants')))
    const variants = Object.fromEntries([...table.matchAll(/^\s{2}(\w+): \[([^\]]*)\]/gm)].map((match) => [
      match[1]!,
      [...match[2]!.matchAll(/'([a-z0-9-]+)'/g)].map((id) => id[1]!)
    ]))
    return {
      styleIds: Object.keys(variants),
      variants,
      y2k: variants.y2k ?? [],
      collapsible: values('collapsibleIds'),
      clockOnly: values('collapsibleIds'),
      calendarOnly: values('singleOpenCalendarIds'),
      y2kClass: src.match(/y2k: '(issue-widget-y2k)'/)?.[1] ?? '',
      nocturneLightClass: src.match(/nocturneLight: '(issue-widget-nocturne-light)'/)?.[1] ?? ''
    }
  }
})

describe('synthwave 亮侧 A+B 日期键守卫（2026-12-10）', () => {
  const widgetSynthSection = (): string => {
    const from = css.indexOf('/* ---- 蒸汽梦核式阅读小组件')
    const to = css.indexOf('/* 夜空 + 扫描线')
    expect(from, '小组件段头应存在').toBeGreaterThan(0)
    expect(to, '小组件段结束标记应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }
  const rule = (selector: string): string =>
    extractBlock(
      widgetSynthSection(),
      new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`)
    )
  const light = ".issue-widget-synthwave[data-issue-widget-variant='synthwave-light']"
  const dateKey = `${light} button.issue-calendar-day-synth:not([aria-pressed='true'])`
  const datePress = `${dateKey}:active`
  const monthBand = `${light} .issue-calendar-header`
  const monthNav = `${light} .issue-calendar-nav`
  it('① A 日期键是独立磨砂面：左上暖白反光、右下浅粉，边缘和薄底边分别成形', () => {
    const face = rule(dateKey)
    expect(face, '亮侧未选中日期键规则必须存在').not.toBe('')
    expect(decl(face, 'background-image'), '反光中心在左上，浅粉渐变落在右下').toContain(
      'radial-gradient(ellipse at 16% -12%'
    )
    expect(decl(face, 'background-image')).toContain(
      'linear-gradient(153deg'
    )
    expect(decl(face, 'background-image'), '暖白反光走亮侧 token').toContain(
      'var(--jysw-w-cal-reflect)'
    )
    expect(decl(face, 'background-image'), '右下浅粉走亮侧 token').toContain(
      'var(--jysw-w-cal-key-rose)'
    )
    expect(decl(face, 'backdrop-filter')).toBe('blur(7px) saturate(1.08)')
    expect(decl(face, 'background-color')).toBe('transparent')
    expect(decl(face, 'border-radius')).toBe('7px')
    expect(decl(face, 'box-shadow'), '白内高光').toContain('var(--jysw-w-cal-key-highlight)')
    expect(decl(face, 'box-shadow'), '薄底边').toContain('0 2px 0')
    expect(decl(face, 'box-shadow'), '右下柔和落影').toContain('var(--jysw-w-cal-key-cast)')
  })

  it('② 按下下沉 1px，仍用按压底色与内阴影；边界不是容器裁切', () => {
    const pressed = rule(datePress)
    expect(pressed, '亮侧日期键按下规则必须存在').not.toBe('')
    expect(decl(pressed, 'transform')).toBe('translateY(1px)')
    expect(decl(pressed, 'background-color')).toBe('var(--jysw-w-cal-key-press)')
    expect(rule(dateKey + ':hover:where(:not(:active))'), '悬停阴影不得覆盖按下阴影').not.toBe('')
    expect(rule(dateKey + ':hover')).toBe('')
    expect(decl(pressed, 'box-shadow')).toContain('var(--jysw-w-cal-key-press-shade)')
  })

  it('③ 亮侧日期键 token 继续在亮侧变体声明', () => {
    const lightTokens = rule(light)
    for (const token of [
      '--jysw-w-cal-reflect',
      '--jysw-w-cal-key-rose',
      '--jysw-w-cal-key-highlight',
      '--jysw-w-cal-key-cast',
      '--jysw-w-cal-key-press',
      '--jysw-w-cal-key-press-shade'
    ]) expect(lightTokens, `亮侧必须声明 ${token}`).toContain(`${token}:`)
    expect(css, '新 token 不得落到暗侧').not.toContain(
      "--jysw-w-cal-reflect: rgba(94, 34, 66"
    )
  })

  it('④ B 月份栏把年月与两枚翻月键连成一条受光横条，端头是带槽的同组键', () => {
    const band = rule(monthBand)
    expect(decl(band, 'background-image')).toContain('linear-gradient(150deg')
    expect(decl(band, 'border')).toContain('var(--jysw-w-cal-band-edge)')
    expect(decl(band, 'border-radius')).toBe('22px')
    expect(decl(band, 'backdrop-filter')).toBe('blur(8px) saturate(1.16)')
    expect(decl(band, 'padding')).toBe('2px')
    expect(decl(band, 'box-shadow')).toContain('var(--jysw-w-cal-band-cast)')

    const nav = rule(monthNav)
    expect(decl(nav, 'border-radius')).toBe('18px')
    expect(decl(nav, 'border-color')).toContain('var(--jysw-w-cal-band-key-rule)')
    expect(decl(nav, 'box-shadow')).toContain('inset')
    expect(widgetSynthSection()).not.toContain(monthNav + ':first-child::before')
    expect(widgetSynthSection()).not.toContain(monthNav + ':last-child::before')
  })

  it('⑤ 亮侧月份栏专用 token 与暗侧独立', () => {
    const dark = rule(".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark']")
    expect(dark).not.toContain('--jysw-w-cal-band-edge:')
  })
})

describe('synthwave 浅凹键与局部反馈守卫（票 05）', () => {
  /** 小组件段（精确段头「蒸汽梦核式阅读小组件」→ 紧随其后的场景段头「夜空 + 扫描线」）。
   *  票 04 复审可延后项 4 指出旧切片起点落在页面级段头，会把页面规则一并算进来；
   *  这里改用小组件段自己的段头，并对**段内每一条**规则做作用域断言。 */
  const widgetSynthSection = (): string => {
    const from = css.indexOf('/* ---- 蒸汽梦核式阅读小组件')
    const to = css.indexOf('/* 夜空 + 扫描线')
    expect(from, '小组件段头应存在').toBeGreaterThan(0)
    expect(to, '小组件段结束标记应存在').toBeGreaterThan(from)
    return css.slice(from, to)
  }
  /** 段内叶规则（剥注释后按花括号取值；媒体查询与 @keyframes 外壳不算叶规则） */
  const widgetSynthRules = (): Array<{ head: string; body: string }> =>
    [...widgetSynthSection().replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map(([, head, body]) => ({ head: head!.trim(), body: body! }))
      .filter(({ head }) => !head.startsWith('@') && !/^(?:from|to|\d+%)$/.test(head))
  /** 空白容忍的按选择器取规则（段内规则可能缩进在媒体块里） */
  const widgetSynthRule = (selector: string, src = widgetSynthSection()): string =>
    extractBlock(
      src,
      new RegExp(`(?:^|\\n)[ \\t]*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`)
    )
  const noPrefBlocks = (): string[] =>
    extractBlocks(widgetSynthSection(), /@media \(prefers-reduced-motion: no-preference\) \{/)
  const reduceBlocks = (): string[] =>
    extractBlocks(widgetSynthSection(), /@media \(prefers-reduced-motion: reduce\) \{/)
  /** 去掉两个动效媒体块后的段内代码：用来看「终态是否写在块外（两种偏好都生效）」 */
  const outsideMotionBlocks = (): string => {
    let rest = widgetSynthSection()
    for (const block of [...noPrefBlocks(), ...reduceBlocks()]) rest = rest.split(block).join('')
    return rest.replace(/\/\*[\s\S]*?\*\//g, '')
  }
  const KEY_TOKENS = [
    '--jysw-w-key-face',
    '--jysw-w-key-edge',
    '--jysw-w-key-shade',
    '--jysw-w-key-hover',
    '--jysw-w-key-hover-edge',
    '--jysw-w-key-hover-light',
    '--jysw-w-key-hover-shade',
    '--jysw-w-key-press'
  ]

  it('① 键槽 token 两侧齐备且亮暗各有取值（浅凹键的材质来源，不锁具体 RGB）', () => {
    for (const variant of ['synthwave-light', 'synthwave-dark']) {
      const block = ruleBySelector(
        widgetSynthSection(),
        `.issue-widget-synthwave[data-issue-widget-variant='${variant}']`
      )
      expect(block, `${variant} 小组件 token 块必须存在`).not.toBe('')
      for (const token of KEY_TOKENS) {
        expect(block, `${variant} 必须定义 ${token}`).toContain(`${token}:`)
      }
    }
    // 亮侧「接到日光」与暗侧「留有细反光」是两套取值：同名 token 不得两侧同值
    const light = ruleBySelector(
      widgetSynthSection(),
      ".issue-widget-synthwave[data-issue-widget-variant='synthwave-light']"
    )
    const dark = ruleBySelector(
      widgetSynthSection(),
      ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark']"
    )
    for (const token of KEY_TOKENS) {
      expect(
        decl(light, token) === decl(dark, token),
        `${token} 亮暗必须分别取值（同一 token 两侧同值会让两种材质读成一块）`
      ).toBe(false)
    }
  })

  it('② 翻月键是浅凹键：键面/内缘高光/内缘暗缝都落在基础规则，禁用只退暗', () => {
    const base = widgetSynthRule('.issue-widget-synthwave .issue-calendar-nav')
    expect(base, '翻月键基础规则必须存在').not.toBe('')
    expect(decl(base, 'background-color'), '键面走键槽 token').toContain('--jysw-w-key-face')
    const shadow = decl(base, 'box-shadow')
    expect(shadow, '浅凹键形由内阴影给出（外阴影会读出凸起）').toContain('inset')
    expect(shadow, '上缘高光走 token').toContain('--jysw-w-key-edge')
    expect(shadow, '下缘暗缝走 token').toContain('--jysw-w-key-shade')
    // 禁用：只退暗，不改尺寸/显示（与票 04 同口径，本票不得回退）
    const disabled = widgetSynthRule('.issue-widget-synthwave .issue-calendar-nav:disabled')
    expect(decl(disabled, 'opacity')).not.toBe('')
    for (const prop of ['display', 'visibility', 'width', 'height']) {
      expect(decl(disabled, prop), `禁用键不得改 ${prop}`).toBe('')
    }
  })

  it('③ 悬停终态写在两个动效媒体块之外，且不命中禁用键与当前期号键', () => {
    const outside = outsideMotionBlocks()
    const navHover = widgetSynthRule(
      '.issue-widget-synthwave .issue-calendar-nav:not(:disabled):hover',
      outside
    )
    expect(navHover, '翻月键悬停终态必须写在媒体块外（减少动效下仍是静态可辨）').not.toBe('')
    expect(decl(navHover, 'background-color'), '悬停必须自己给键面，不能只改字色').toContain(
      '--jysw-w-key-hover'
    )
    const dayHover = widgetSynthRule(
      ".issue-widget-synthwave button.issue-calendar-day-synth:hover:not([aria-pressed='true'])",
      outside
    )
    expect(dayHover, '可操作日期键悬停终态必须写在媒体块外').not.toBe('')
    expect(decl(dayHover, 'background-color')).toContain('--jysw-w-key-hover')
    // 禁用键在悬停里不得被命中（禁用键 hover 掉键面正是票 04 复审记下的缺陷）
    const hoverHeads = widgetSynthRules()
      .filter((rule) => rule.head.includes(':hover'))
      .map((rule) => rule.head)
    expect(hoverHeads.length).toBeGreaterThan(0)
    for (const head of hoverHeads) {
      if (!head.includes('.issue-calendar-nav')) continue
      expect(head, `翻月键悬停必须排除禁用态：${head}`).toContain(':not(:disabled)')
    }
  })

  it('④ 按下态存在且不含位移：外壳与日期列保持稳定', () => {
    const active = widgetSynthRule('.issue-widget-synthwave .issue-calendar-nav:not(:disabled):active')
    expect(active, '翻月键按下态必须存在').not.toBe('')
    expect(decl(active, 'background-color'), '按下时键面下沉（换成按压色）').toContain(
      '--jysw-w-key-press'
    )
    expect(decl(active, 'box-shadow'), '下沉感由内阴影加深给出').toContain('inset')
    const dayActive = widgetSynthRule(
      ".issue-widget-synthwave button.issue-calendar-day-synth:not([aria-pressed='true']):active"
    )
    expect(dayActive, '日期键按下态必须存在').not.toBe('')
    expect(decl(dayActive, 'background-color')).toContain('--jysw-w-key-press')
    // 局部反馈：反馈相关规则不得出现位移/缩放，否则外壳与日期列会跟着动。
    // 只扫按键与日期格（玻璃面纹理层的 rotate 是静态装饰，不在反馈路径上）。
    for (const selector of [
      '.issue-widget-synthwave .issue-calendar-nav',
      '.issue-widget-synthwave .issue-widget-collapse-synth',
      '.issue-widget-synthwave button.issue-calendar-day-synth'
    ]) {
      const rule = widgetSynthRule(selector)
      expect(rule, `按键规则必须存在：${selector}`).not.toBe('')
      expect(rule, `按键反馈不得用 transform（外壳与日期列必须保持稳定）：${selector}`).not.toMatch(
        /transform:\s*(?:translate|scale|rotate)/
      )
    }
  })

  it('⑤ 焦点只用 :focus-visible，键面不因焦点改色', () => {
    const navFocus = widgetSynthRule('.issue-widget-synthwave .issue-calendar-nav:focus-visible')
    expect(navFocus, '翻月键键盘焦点必须存在').not.toBe('')
    expect(decl(navFocus, 'outline')).not.toBe('')
    expect(decl(navFocus, 'outline-offset')).not.toBe('')
    expect(decl(navFocus, 'background-color'), '焦点不得改键面（与悬停/按下分离）').toBe('')
    const collapseFocus = widgetSynthRule(
      '.issue-widget-synthwave .issue-widget-controls button:focus-visible'
    )
    expect(collapseFocus, '收起键键盘焦点必须存在').not.toBe('')
    expect(decl(collapseFocus, 'outline')).not.toBe('')
    const section = widgetSynthSection().replace(/\/\*[\s\S]*?\*\//g, '')
    expect(section, '不得使用 :focus（只有 :focus-visible 才代表键盘焦点）').not.toMatch(
      /:focus(?!-visible)/
    )
  })

  it('⑥ 减少动效段齐备：显式复位过渡，月份读数不靠动画（换月后立即可操作）', () => {
    const noPref = noPrefBlocks()
    expect(noPref.length, '无偏好媒体块必须存在（过渡只在这里声明）').toBeGreaterThan(0)
    const noPrefText = noPref.join('\n')
    expect(noPrefText, '过渡应声明在无偏好块内').toMatch(/transition:\s*background-color/)
    expect(noPrefText, '按下态的过渡也在无偏好块内').toMatch(/transition:[^;]*box-shadow/)

    const reduce = reduceBlocks()
    expect(reduce.length, '减少动效块必须存在（不许只靠通用兜底）').toBeGreaterThan(0)
    const reduceText = reduce.join('\n')
    expect(reduceText, '减少动效块须显式复位过渡').toMatch(/transition:\s*none/)
    expect(reduceText, '减少动效块不得再复位悬停/按下外观').not.toMatch(/:hover|:active/)

    // 月份读数不做换挡动画（本票选择「直接换版」）：它必须零 animation / 零 transition，
    // 换月后立刻可继续操作，也不可能出现「动画未跑完就点不动」的窗口。
    const imprint = widgetSynthSection().replace(/\/\*[\s\S]*?\*\//g, '')
    for (const selector of [
      '.issue-widget-synthwave .issue-calendar-month',
      '.issue-widget-synthwave .issue-calendar-month-imprint'
    ]) {
      const rule = widgetSynthRule(selector, imprint)
      expect(rule, `月份读数规则必须存在：${selector}`).not.toBe('')
      expect(rule, `月份读数不得声明 animation：${selector}`).not.toMatch(/(?:^|[;{\s])animation\s*:/)
      expect(rule, `月份读数不得声明 transition：${selector}`).not.toMatch(/(?:^|[;{\s])transition\s*:/)
    }

    // 段内其余位置的过渡声明必须为空（避免再次出现「靠全局 !important 兜住」的隐性依赖）
    let outside = widgetSynthSection()
    for (const block of [...noPref, ...reduce]) outside = outside.split(block).join('')
    const outsideCode = outside.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(outsideCode, '两个动效媒体块之外不得有 transition 声明').not.toMatch(
      /(?:^|[;{\s])transition\s*:/
    )
  })

  it('⑦ 收起键是外壳上缘的横向键：宽高不等、与翻月键键位尺寸不同', () => {
    const collapse = widgetSynthRule('.issue-widget-synthwave .issue-widget-collapse-synth')
    expect(collapse, '收起键规则必须存在').not.toBe('')
    const width = Number.parseFloat(decl(collapse, 'width'))
    const height = Number.parseFloat(decl(collapse, 'height'))
    expect(Number.isFinite(width) && Number.isFinite(height), '收起键须给出明确键位尺寸').toBe(true)
    expect(width, '收起键读作横向键：宽必须明显大于高').toBeGreaterThan(height * 1.4)
    // 与翻月键的方形键位区分：两者尺寸不得相同（形状 + 位置共同区分用途）
    const nav = widgetSynthRule('.issue-widget-synthwave .issue-calendar-nav')
    const navWidth = Number.parseFloat(decl(nav, 'width'))
    const navHeight = Number.parseFloat(decl(nav, 'height'))
    expect(navWidth, '翻月键保持方形键位').toBe(navHeight)
    expect(
      width === navWidth && height === navHeight,
      '收起键与翻月键不得共用同一键位尺寸'
    ).toBe(false)
    // 横向符号：图标被压成一条横线（水平方向明显长于竖直）
    const icon = widgetSynthRule('.issue-widget-synthwave .issue-widget-collapse-synth svg')
    expect(icon, '收起键图标规则必须存在（横向符号）').not.toBe('')
    expect(decl(icon, 'stroke-width'), '横线要读得出，笔画加粗').not.toBe('')
  })

  it('⑨ 悬停是「槽里接光」：键面微亮 + 上缘受光 + 内暗缝，描边不转黑也不消失（2026-12-09 验收）', () => {
    const outside = outsideMotionBlocks()
    for (const selector of [
      '.issue-widget-synthwave .issue-calendar-nav:not(:disabled):hover',
      ".issue-widget-synthwave button.issue-calendar-day-synth:hover:not([aria-pressed='true'])",
      '.issue-widget-synthwave .issue-widget-collapse-synth:hover'
    ]) {
      const rule = widgetSynthRule(selector, outside)
      expect(rule, `悬停规则必须存在：${selector}`).not.toBe('')
      expect(decl(rule, 'box-shadow'), `悬停须保留内阴影（浅凹身份）：${selector}`).toContain('inset')
      expect(decl(rule, 'box-shadow'), `悬停上缘受光走专用 token：${selector}`).toContain(
        '--jysw-w-key-hover-light'
      )
      expect(decl(rule, 'box-shadow'), `悬停下缘暗缝走 hover-shade token：${selector}`).toContain(
        '--jysw-w-key-hover-shade'
      )
      // 旧版把描边换成近黑 key-shade：亮侧读成「亮键面 + 深描边 = 凸起」，暗侧把轮廓直接擦掉。
      expect(decl(rule, 'border-color'), `悬停描边不得换成 key-shade：${selector}`).not.toBe(
        'var(--jysw-w-key-shade)'
      )
      expect(decl(rule, 'border-color'), `悬停描边走 hover-edge token：${selector}`).toContain(
        '--jysw-w-key-hover-edge'
      )
      expect(decl(rule, 'background-color')).toBe('var(--jysw-w-key-hover)')
    }
    // 过渡：180ms + 与外壳开合同族的 ease-out（120ms 配小幅色差看不出过程）
    const noPref = noPrefBlocks().join('\n')
    expect(noPref, '悬停过渡须 220ms + 标准缓动').toContain('220ms cubic-bezier(0.4, 0, 0.2, 1)')
    // --ease-out 在头 50ms 走完八成，实测读作突变（2026-12-09 两轮验收），不得回到它。
    // 只看按键那一段（同块里 optics 的 160ms 淡出用 --ease-out 是另一条规则）。
    const keyTransition = noPref.slice(noPref.indexOf('.issue-widget-synthwave .issue-calendar-nav,'))
    expect(keyTransition, '悬停过渡不得用 --ease-out（前倾过强）').not.toContain(
      'var(--ease-out, ease-out)'
    )
  })

  it('⑩ 外发光改由独立层承担：面板悬停不再改 box-shadow，渐变只在 .issue-widget-glow 里（2026-12-10 用户验收）', () => {
    const section = widgetSynthSection()
    // 顶层逗号切层（rgba() 内的逗号不算）；注释里的「inset」字样不参与计数
    const layers = (value: string): string[] =>
      value
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/,(?![^(]*\))/)
        .map((s) => s.trim())
        .filter(Boolean)

    // 面板本体只剩内阴影。外发光一旦写回 box-shadow，就会退化成「每层一个色」的叠色：
    // 实测上下色相差只有 9°（亮）/ 6°（暗），而读得出渐变要 ≥25° —— 这正是本次改造的动机。
    for (const [variant, selector, insetCount] of [
      ['synthwave-light', '.issue-widget-synthwave .issue-widget-panel', 5],
      [
        'synthwave-dark',
        ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-panel",
        3
      ]
    ] as const) {
      const body = widgetSynthRule(selector, section)
      expect(body, `${variant} 面板阴影必须存在`).not.toBe('')
      const list = layers(decl(body, 'box-shadow'))
      expect(
        list.filter((layer) => !layer.includes('inset')),
        `${variant} 面板自身不得再画外发光`
      ).toEqual([])
      expect(list.length, `${variant} 内阴影层数`).toBe(insetCount)
    }
    // 悬停不得改面板阴影（Tailwind hover:shadow-md 的旧坑：内阴影被整体换成外阴影）。
    // 只认「选择器以 .issue-widget-panel:hover 结尾」的规则 —— :has(> …:hover) 触发器不算。
    const panelHoverRules = widgetSynthRules()
      .flatMap((rule) => rule.head.split(',').map((sel) => sel.trim()))
      .filter((sel) => sel.endsWith('.issue-widget-panel:hover'))
    expect(panelHoverRules, 'synthwave 面板不得再有 :hover 阴影规则').toEqual([])

    // 外发光层：真渐变 + 挖空 + 上缘收在 7px
    const ring = widgetSynthRule('.issue-widget-synthwave .issue-widget-glow::before', section)
    expect(ring, '外发光层规则必须存在').not.toBe('')
    expect(decl(ring, 'background-image'), '外发光须是真渐变').toContain('linear-gradient')
    expect(decl(ring, 'mask-composite'), '环带须挖掉面板内部').toBe('exclude')
    expect(decl(ring, 'opacity'), '静止态不显示').toBe('0')
    expect(decl(ring, 'inset'), '上缘必须收在阅读区边界内（7px）').toMatch(/^-7px\b/)
    // 模糊必须挂在**父层**而不是 ::before 上：mask 在 filter 之后应用，会把模糊的尾巴
    // 裁进伪元素自己的盒子里（实测 3px 芯只剩 3px 光、峰值 Δ 仅 11，读作色带不是发光）。
    expect(decl(ring, 'filter'), '::before 不得自带模糊（会被 mask 裁掉）').toBe('')

    // 两层结构：近层薄而亮（小半径）+ 远层厚而淡（大半径）。
    // 单层做不到「既亮又有剖面」—— 峰值强度 ≈ 芯厚/模糊半径，想亮就得加厚芯，
    // 芯一厚平台段就回来（2026-12-10 用户验收：那是色带不是光）。
    const nearLayer = widgetSynthRule('.issue-widget-synthwave .issue-widget-glow-near', section)
    const farLayer = widgetSynthRule('.issue-widget-synthwave .issue-widget-glow', section)
    expect(farLayer, '远层规则必须存在').not.toBe('')
    expect(nearLayer, '近层规则必须存在').not.toBe('')
    const blurOf = (body: string): number =>
      Number.parseFloat(decl(body, 'filter').match(/blur\(([\d.]+)px\)/)?.[1] ?? 'NaN')
    expect(Number.isFinite(blurOf(farLayer)), '远层须有 blur 半径').toBe(true)
    expect(Number.isFinite(blurOf(nearLayer)), '近层须有 blur 半径').toBe(true)
    expect(blurOf(farLayer), '远层模糊必须明显大于近层（剖面才单调递减）').toBeGreaterThan(
      blurOf(nearLayer) * 2
    )
    const nearRing = widgetSynthRule('.issue-widget-synthwave .issue-widget-glow-near::before', section)
    expect(nearRing, '近层环带规则必须存在').not.toBe('')
    expect(decl(nearRing, 'mask-composite'), '近层同样挖空面板内部').toBe('exclude')

    // 暗侧同族梯度：亮暗两套渐变都存在且不同
    const darkRing = widgetSynthRule(
      ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-glow::before",
      section
    )
    expect(darkRing, '暗侧外发光规则必须存在').not.toBe('')
    expect(
      decl(darkRing, 'background-image'),
      '暗侧须有自己的紫色梯度'
    ).not.toBe(decl(ring, 'background-image'))

    // 悬停触发器 + 220ms 过渡
    const trigger = widgetSynthRule(
      '.issue-widget-synthwave:has(> .issue-widget-panel:hover) .issue-widget-glow::before',
      section
    )
    expect(trigger, '触发器须挂在面板上（装饰层 pointer-events: none）').not.toBe('')
    expect(decl(trigger, 'opacity'), '悬停须点亮').toBe('1')
    const noPref = noPrefBlocks().join('\n')
    expect(noPref, '外发光过渡须 220ms 标准缓动').toMatch(
      /\.issue-widget-synthwave \.issue-widget-glow::before \{[^}]*opacity 220ms cubic-bezier\(0\.4, 0, 0\.2, 1\)/
    )

    // 收起态必须跟着面板一起消失（面板本身是 opacity:0/visibility:hidden，可见的是短签）
    const collapsed = widgetSynthRule(
      ".issue-widget-synthwave[data-expanded='false'] .issue-widget-glow",
      section
    )
    expect(collapsed, '收起态须隐藏外发光层').not.toBe('')
    expect(decl(collapsed, 'visibility')).toBe('hidden')
  })

  it('⑧ 段内每条规则都限定在 synthwave 作用域（含媒体块内的规则）', () => {
    const rules = widgetSynthRules()
    expect(rules.length, '小组件段叶规则数量').toBeGreaterThan(30)
    for (const { head } of rules) {
      for (const selector of head.split(',').map((s) => s.trim()).filter(Boolean)) {
        expect(selector, `小组件段规则必须限定 synthwave 作用域：${selector}`).toContain(
          '.issue-widget-synthwave'
        )
      }
    }
  })

  it('⑪ 阅读区边界：面板的对称外发光不得越过页面上边界（2026-12-10 报障）', () => {
    // 面板距阅读区上边界只有 7px，而外发光是四向对称的 0 0 30px -8px：
    // 悬停时向上探出约 15px，压到 static 定位、无层叠上下文的顶部工具栏上。
    const section = widgetSynthSection()
    const rule = widgetSynthRule('.reading-stage:has(> .issue-widget-synthwave)', section)
    expect(rule, '阅读区裁剪规则必须存在（否则外发光会盖住顶部工具栏）').not.toBe('')
    // clip 而不是 hidden：不建立滚动容器，不给阅读区引入额外的滚动语义
    expect(decl(rule, 'overflow'), '须用 overflow: clip').toBe('clip')
    // 只在该容器承载 synthwave 小组件时裁剪；无条件裁剪会波及其它风格的外影
    expect(section, '不得对 .reading-stage 无条件裁剪').not.toMatch(/(?:^|\n)\.reading-stage\s*\{/)
  })
})

describe('synthwave 阅读小组件单开与收起守卫（票 06）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：单开与收起规则必须落在此区间。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))
  /** 剥注释后的段内代码：注释里叙述旧实现不算实现。 */
  const code = (): string => synthSection().replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = (): Array<{ head: string; body: string }> =>
    [...code().matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      head: match[1]!.trim(),
      body: match[2]!
    }))

  it('① 两种单开都随内容收拢：宽度收到内容、右缘不动，且不放开高度与滚动', () => {
    const panelRules = rules().filter((rule) => rule.head.includes('.issue-widget-panel'))
    for (const attr of ['[data-clock-only]', '[data-calendar-only]']) {
      const collapse = panelRules.find(
        (rule) => rule.head.includes(attr) && decl(rule.body, 'width') === 'fit-content'
      )
      expect(collapse, `${attr} 单开应有收拢规则`).toBeTruthy()
      expect(collapse!.head, `${attr} 收拢规则必须限定在蒸汽梦核式作用域内`).toContain(
        '.issue-widget-synthwave'
      )
      expect(decl(collapse!.body, 'max-width'), `${attr} 收拢不得越过根宽`).toBe('100%')
      expect(decl(collapse!.body, 'margin-inline-start'), `${attr} 右缘应不动`).toBe('auto')
      expect(decl(collapse!.body, 'max-height'), `${attr} 不得放开面板高度`).not.toBe('none')
      expect(decl(collapse!.body, 'overflow'), `${attr} 不得放开滚动`).not.toBe('visible')
      expect(decl(collapse!.body, 'overflow-y'), `${attr} 不得放开滚动`).not.toBe('visible')
    }
    // 单开时钟按内容舒展，但仍给一道低于双开宽度的下限：纯 fit-content 会收到约 108px，
    // 主读数顶满内衬；下限只保证读数两侧有呼吸位，不得回到双开的 224。
    const clockOnlyPanel = rules().find(
      (rule) =>
        rule.head.includes('[data-clock-only]') &&
        rule.head.includes('.issue-widget-panel') &&
        decl(rule.body, 'min-inline-size') !== ''
    )
    expect(clockOnlyPanel, '单开时钟应有宽度下限').toBeTruthy()
    const clockFloor = Number.parseFloat(decl(clockOnlyPanel!.body, 'min-inline-size'))
    expect(clockFloor, '单开时钟下限应低于双开根宽').toBeLessThan(224)
    expect(clockFloor, '单开时钟下限应明显窄于双开（至少窄 32px）').toBeLessThanOrEqual(192)
  })

  it('② 单开日历保住七列可点面积：网格下限 ≥ 7 × 24px，面板下限容得下网格与内衬', () => {
    const section = rules()
    const gridFloor = section.find(
      (rule) =>
        rule.head.includes('[data-calendar-only]') && rule.head.includes('.issue-calendar-grid')
    )
    expect(gridFloor, '单开日历应有网格下限').toBeTruthy()
    expect(
      Number.parseFloat(decl(gridFloor!.body, 'min-inline-size')),
      '七列日期格下限不得低于 7 × 24px'
    ).toBeGreaterThanOrEqual(168)

    const panelFloor = section.find(
      (rule) =>
        rule.head.includes('[data-calendar-only]') &&
        rule.head.includes('.issue-widget-panel') &&
        decl(rule.body, 'min-inline-size') !== ''
    )
    expect(panelFloor, '单开日历面板应有下限').toBeTruthy()
    const floor = decl(panelFloor!.body, 'min-inline-size')
    expect(floor, '面板下限应写成网格下限加内衬的 calc').toContain('calc(')
    expect(floor, '面板下限必须引用七列下限 168px').toContain('168px')
  })

  it('③ 收起入口沿用嵌入玻璃的材质：透明底 + 同族渐变 + 内描边，无外投影', () => {
    const capsule = ruleBySelector(code(), '.issue-widget-synthwave .issue-widget-capsule')
    expect(capsule, '收起入口应有独立规则').not.toBe('')
    expect(decl(capsule, 'background-color'), '玻璃底必须透明，不能退回实色卡面').toBe('transparent')
    expect(decl(capsule, 'background-image'), '玻璃染色沿用面板同族渐变').toContain('linear-gradient')
    expect(decl(capsule, 'border-color'), '接缝与面板同一枚 token').toContain('--jysw-w-seam')
    const shadow = decl(capsule, 'box-shadow')
    expect(shadow, '玻璃边缘用内描边').toContain('inset')
    expect(shadow, '收纳入口不得带外投影').not.toMatch(/(?:^|,)\s*0\s+\d+px/)

    // 暗侧的折射高光与内描边另有覆盖，不能只有亮侧一套
    const dark = ruleBySelector(
      code(),
      ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-capsule"
    )
    expect(dark, '暗侧收起入口应有材质覆盖').not.toBe('')
    expect(decl(dark, 'background-image')).toContain('linear-gradient')

    // 收起读数沿用仪表数字字体（只经 token，不写死字族）
    const capsuleTime = ruleBySelector(code(), '.issue-widget-synthwave .issue-widget-capsule time')
    expect(capsuleTime, '收起读数应有字体规则').not.toBe('')
    expect(decl(capsuleTime, 'font-family'), '收起读数沿用仪表数字 token').toContain(
      '--jysw-w-clock-digits'
    )
  })

  it('④ 新增规则全部限定在蒸汽梦核式作用域，不泄漏到其它风格与通用阅读', () => {
    const heads = [...code().matchAll(/([^{}]+)\{/g)]
      .map((match) => match[1]!.trim())
      .filter((head) => head.includes('.issue-widget-capsule') && !head.startsWith('@'))
    expect(heads.length, '收起入口规则必须落在蒸汽梦核式段内').toBeGreaterThan(0)
    for (const head of heads) {
      for (const selector of head.split(',').map((part) => part.trim()).filter(Boolean)) {
        expect(selector, `收起入口规则必须限定 synthwave 作用域：${selector}`).toContain(
          '.issue-widget-synthwave'
        )
      }
    }
  })
})

describe('synthwave 阅读小组件占用与焦点边界守卫（票 07）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）：新规则必须落在此区间。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))
  /** 剥注释后的段内代码：注释里叙述旧实现不算实现。 */
  const code = (): string => synthSection().replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = (): Array<{ head: string; body: string }> =>
    [...code().matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      head: match[1]!.trim(),
      body: match[2]!
    }))

  it('① 面板不得预留滚动条槽、也不得画占位滚动条：染色层铺 padding box，槽会让染色够不到 border（票 07 修订）', () => {
    // 票 07 曾用 `scrollbar-gutter: stable both-edges` 消除五／六周切换的 8px 跳变
    // （未预留时：六周溢出 gutter 7.86px／网格 180.57px，五周 gutter −0.14px／网格 188.57px）。
    // 2026-12-09 用户验收指出两处缺陷：槽落在边框与 padding box 之间，而染色层 ::before
    // 定位在 padding box 上，面板左右因此各露出一条约 8px 未染色竖带，右侧还画出滚动条轨道。
    // 改为 `scrollbar-width: none` 后不再有占位滚动条，内容盒宽度恒定，
    // 票 07 要防的跳变由「根本不出现滚动条」保证，不再需要靠预留槽。
    const panelRule = rules().find(
      (rule) => rule.head === '.issue-widget-synthwave .issue-widget-panel'
    )
    expect(panelRule, '蒸汽梦核式面板基础规则应存在').toBeTruthy()
    expect(decl(panelRule!.body, 'scrollbar-width'), '面板不得画占位滚动条').toBe('none')

    const gutterRules = rules().filter(
      (rule) =>
        rule.head.includes('.issue-widget-panel') && decl(rule.body, 'scrollbar-gutter') !== ''
    )
    expect(
      gutterRules.map((rule) => rule.head),
      '蒸汽梦核式面板不得再预留滚动条槽'
    ).toEqual([])

    // 槽原先占的宽度必须交还给内衬，否则七列可点面积被槽吃掉一半
    const calendarPanel = rules().find(
      (rule) =>
        rule.head.includes('.issue-widget-panel') &&
        rule.head.includes(':has(') &&
        decl(rule.body, 'padding-inline') !== ''
    )
    expect(calendarPanel, '含日历的面板须显式给横向内衬').toBeTruthy()
    expect(
      decl(calendarPanel!.body, 'padding-inline'),
      '内衬须把原先由槽占掉的 8px 补回来，内容盒宽度才与改动前一致'
    ).toContain('8px')
  })

  it('② 末行焦点滚动净空：面板底部留出比焦点环更宽的距离（票 07 实测 481px 高窗口被裁 2.08px）', () => {
    // 真实 Electron 实测（481px 视口、六周 2026-08）：键盘聚焦 8/31 时面板滚到 scrollTop 9.71
    // （max 23），键底 + 环外扩仍超出面板 padding box 底部 2.08px。焦点环 2px + offset 1px
    // 在 CSS zoom / DPR 1.75 下折成约 1.71px + 0.57px；净空必须大于该外扩量。
    // 分享同一枚 scroll-padding-bottom 的做法在报刊式已有先例。
    const padRule = rules().find(
      (rule) =>
        rule.head.includes('.issue-widget-panel') &&
        decl(rule.body, 'scroll-padding-bottom') !== ''
    )
    expect(padRule, '面板须给末行焦点留滚动净空').toBeTruthy()
    const pad = Number.parseFloat(decl(padRule!.body, 'scroll-padding-bottom'))
    expect(Number.isFinite(pad), '滚动净空必须是可解析的正数').toBe(true)
    // 实测裁切量 2.08px + 环外扩 2.29px ⇒ 净空至少 4px 才能整圈可见；取 ≥ 6px 留亚像素余量
    expect(pad, '滚动净空须覆盖实测裁切量（至少 6px）').toBeGreaterThanOrEqual(6)
    expect(decl(padRule!.body, 'scroll-padding-bottom'), '净空用 px 而非比例').toContain('px')
    expect(padRule!.head, '净空规则须限定在蒸汽梦核式作用域').toContain('.issue-widget-synthwave')
  })

  it('③ 新规则不放开共享层的高度与滚动约束', () => {
    for (const rule of rules()) {
      if (!rule.head.includes('.issue-widget-panel')) continue
      expect(decl(rule.body, 'max-height'), `面板不得放开高度：${rule.head}`).not.toBe('none')
      expect(decl(rule.body, 'overflow'), `面板不得放开滚动：${rule.head}`).not.toBe('visible')
      expect(decl(rule.body, 'overflow-y'), `面板不得放开滚动：${rule.head}`).not.toBe('visible')
    }
  })

  it('④ Editorial 改动不得向 Synthwave 面板注入滚动留白（T07 范围回收）', () => {
    const panel = rules().find(
      (rule) => rule.head === '.issue-widget-synthwave .issue-widget-panel'
    )
    expect(panel, '蒸汽梦核式面板基础规则应存在').toBeTruthy()
    expect(
      decl(panel!.body, 'scroll-padding-block-start'),
      '不得向 Synthwave 面板添加 scroll-padding-block-start'
    ).toBe('')
    expect(
      decl(panel!.body, 'scroll-padding-block-end'),
      '不得向 Synthwave 面板添加 scroll-padding-block-end'
    ).toBe('')
  })
})

describe('editorial 评审修复守卫（T07）', () => {
  const editorialRules = () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
    return [...code.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      head: match[1]!.trim().replace(/\s+/g, ' '),
      body: match[2]!
    }))
  }

  it('面板只在内容体内部滚动，避免覆盖纸张名字的通用滚动属性', () => {
    const panel = editorialRules().find(
      (rule) => rule.head === '.issue-widget-editorial .issue-widget-panel'
    )
    expect(panel, 'Editorial 面板基础规则应存在').toBeTruthy()
    expect(decl(panel!.body, 'overflow-y'), '面板不形成第二层滚动').not.toMatch(
      /^(?:auto|scroll)$/
    )
  })

  it('翻月、日期、收起与胶囊的键盘焦点环使用局部 --ed-focus，不读取小组件外部的 --jy-focus', () => {
    const focus = editorialRules().find(
      (rule) => rule.head === '.issue-widget-editorial .issue-calendar-editorial-nav button:focus-visible'
    )
    expect(focus, '翻月按钮焦点规则应存在').toBeTruthy()
    expect(focus!.body, '焦点环应使用局部 --ed-focus').not.toContain('var(--jy-focus)')
    expect(focus!.body, '焦点环应使用局部 --ed-focus').toContain('2px solid var(--ed-focus)')

    for (const selector of [
      '.issue-widget-editorial .issue-widget-editorial-fold:focus-visible',
      '.issue-widget-editorial .issue-calendar-editorial-day:focus-visible',
      '.issue-widget-editorial .issue-widget-capsule:focus-visible'
    ]) {
      const rule = editorialRules().find((candidate) => candidate.head === selector)
      expect(rule, `${selector} 焦点规则应存在`).toBeTruthy()
      expect(rule!.body, `${selector} 使用原型 A 的 2px 焦点线`).toContain('2px solid var(--ed-focus)')
      expect(rule!.body, `${selector} 不读取全局焦点 token`).not.toContain('var(--jy-focus)')
    }
  })

  it('减少动态效果取消胶囊、红线、角标与翻月过渡，悬停不形变且保留强调色', () => {
    const start = css.lastIndexOf('@media (prefers-reduced-motion: reduce) {')
    const end = css.indexOf('\n}\n', start)
    expect(start, '减少动效规则应存在').toBeGreaterThanOrEqual(0)
    const reduced = css.slice(start, end)
    expect(reduced, '胶囊不得缩放').not.toContain('transform: scale(.994)')
    expect(reduced, '胶囊不得位移').not.toContain('translateY(1px)')
    expect(reduced, '胶囊、第二线与角标取消过渡').toMatch(
      /\.issue-widget-editorial \.issue-widget-capsule,\s*\.issue-widget-editorial \.issue-widget-editorial-capsule-line,\s*\.issue-widget-editorial \.issue-widget-editorial-capsule-corner\s*\{[^}]*transition:\s*none\s*!important/
    )
    expect(reduced, '减少动效下悬停角标不形变').toMatch(
      /\.issue-widget-editorial \.issue-widget-capsule:hover \.issue-widget-editorial-capsule-corner\s*\{[^}]*transform:\s*none/
    )
    expect(reduced, '日期格与翻月键取消过渡').toMatch(
      /\.issue-widget-editorial \.issue-calendar-editorial-nav button,\s*\.issue-widget-editorial \.issue-calendar-editorial-day\s*\{[^}]*transition:\s*none\s*!important/
    )
    expect(reduced, '减少动效下翻月按压不形变并保留强调色').toMatch(
      /\.issue-widget-editorial \.issue-calendar-editorial-nav button:enabled:active\s*\{[^}]*transform:\s*none[^}]*color:\s*var\(--ed-red\)/
    )
    const editorial = css.slice(css.indexOf('/* ---- 阅读小组件（杂志编辑式'))
    expect(editorial, '原型 A 胶囊不做按压缩放').not.toMatch(
      /\.issue-widget-editorial \.issue-widget-capsule:active\b[^}]*transform/
    )
  })

  it('Editorial 不保留指向共享控件壳的死焦点选择器', () => {
    const dead = editorialRules().filter((candidate) =>
      candidate.head.includes('.issue-widget-editorial') &&
      candidate.head.includes('.issue-widget-controls')
    )
    expect(dead, JSON.stringify(dead, null, 2)).toEqual([])
  })

  it('中心格黑色只落局部 CSS，共享组件不保留 Editorial 内联静态样式', () => {
    const center = editorialRules().find(
      (rule) => rule.head === '.issue-widget-editorial .issue-widget-editorial-calendar-mark-center'
    )
    expect(center, '日历图记中心格应由 Editorial 局部规则着色').toBeTruthy()
    expect(decl(center!.body, 'fill')).toBe('var(--ed-calendar-center)')

    const tokens = editorialRules().find((rule) => rule.head === '.issue-widget.issue-widget-editorial')
    expect(tokens, 'Editorial 根规则须以复合选择器压过共享 .issue-widget 高度').toBeTruthy()
    expect(decl(tokens!.body, '--ed-calendar-center')).toBe('#000')
    expect(decl(tokens!.body, 'height'), 'Editorial 根高度由局部规则承担').toBe('fit-content')

    const engraving = readFileSync(
      join(process.cwd(), 'src/renderer/components/EditorialEngraving.tsx'),
      'utf-8'
    )
    expect(engraving, '组件不得内联硬编码颜色').not.toMatch(
      /fill=\{[^}]*['"]black['"]/
    )
    expect(engraving, '中心格以局部类名交 CSS 着色').toContain(
      "index === 4 ? 'issue-widget-editorial-calendar-mark-center'"
    )

    const widget = readFileSync(
      join(process.cwd(), 'src/renderer/components/IssueWidget.tsx'),
      'utf-8'
    )
    expect(widget, '共享根不得保留 Editorial 内联高度').not.toMatch(
      /height:\s*editorial\s*\?/
    )
    expect(widget, '共享胶囊外框不得保留 Editorial 内联定位').not.toMatch(
      /style=\{editorial\s*\?\s*\{\s*position:\s*['"]absolute['"]/
    )
  })
})

describe('synthwave 四层玻璃与真实折射守卫（票 02）', () => {
  /** 蒸汽梦核式段（段头 → 下一段「暗夜精修式」段头）。 */
  const synthSection = (): string => css.slice(css.indexOf('蒸汽梦核式'), css.indexOf('暗夜精修式'))
  const code = (): string => synthSection().replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = (): Array<{ head: string; body: string }> =>
    [...code().matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      head: match[1]!.trim(),
      body: match[2]!
    }))
  const ruleBy = (selector: string): string =>
    rules().find((rule) => rule.head === selector)?.body ?? ''

  it('① optics 承担背景折射，两侧 A+B 日历表面允许局部模糊', () => {
    // 日历只模糊键面后的像素。页面背景折射仍由第 0 层承担，读数和图标不参与位移。
    const optics = ruleBy('.issue-widget-synthwave .issue-widget-optics')
    expect(optics, 'optics 层规则必须存在').not.toBe('')
    expect(decl(optics, 'position'), 'optics 层须绝对定位在面板布局框内').toBe('absolute')
    expect(decl(optics, 'pointer-events'), 'optics 层不得拦截指针').toBe('none')
    expect(decl(optics, 'z-index'), 'optics 层位于栈底').toBe('0')

    // 收起态：optics 的尺寸是内联写死的展开面板 border-box，且是 z-index: 0 的定位元素；
    // 面板收起后转 absolute + visibility: hidden，短签回到根节点顶部，定位元素画在静态流之上 ——
    // 不隐藏就会整片盖住短签（2026-12-09 用户验收指出，亮暗两侧都有）。
    const collapsed = ruleBy(".issue-widget-synthwave[data-expanded='false'] .issue-widget-optics")
    expect(collapsed, '收起态必须有 optics 层的隐藏规则').not.toBe('')
    expect(decl(collapsed, 'visibility'), '收起态 optics 须 visibility: hidden').toBe('hidden')
    expect(decl(collapsed, 'opacity'), '收起态 optics 须淡出到 0').toBe('0')

    const light = ".issue-widget-synthwave[data-issue-widget-variant='synthwave-light']"
    const dark = ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark']"
    const localBlur = new Map([light, dark].flatMap<[string, string]>(prefix => [
      [prefix + ' .issue-calendar-header', 'blur(8px) saturate(1.16)'],
      [prefix + " button.issue-calendar-day-synth:not([aria-pressed='true'])", 'blur(7px) saturate(1.08)']
    ]))
    for (const rule of rules()) {
      if (rule.head.startsWith('@')) continue
      if (!rule.head.includes('.issue-widget')) continue
      if (rule.head.includes('.issue-widget-optics')) continue
      const bf = decl(rule.body, 'backdrop-filter')
      expect(bf, `局部模糊只允许出现在 A+B 日历表面：${rule.head}`).toBe(localBlur.get(rule.head) ?? '')
      const filter = decl(rule.body, 'filter')
      expect(filter.startsWith('url('), `不得对自身像素套 url() 滤镜：${rule.head}`).toBe(false)
    }
  })

  it('② 染色已从面板 background-image 拆到 ::before，且环带处做半透明遮罩', () => {
    // 票 02 的核心结构改造：面板自身 background-image 必须是 none，染色落在 ::before，
    // 否则位移会被 alpha .91 的静态染色连同估计一起吃掉（实测环带只剩 0.4–1.3 CSS px）。
    const panelRules = rules().filter((rule) => rule.head === '.issue-widget-synthwave .issue-widget-panel')
    expect(panelRules.length, '面板基础规则必须存在').toBeGreaterThan(0)
    const panelBody = ruleBy('.issue-widget-synthwave .issue-widget-panel')
    expect(decl(panelBody, 'background-image'), '面板自身不再画染色').toBe('none')
    expect(decl(panelBody, 'isolation'), '面板仍是后景根，optics 才必须是兄弟').toBe('isolate')

    const tint = ruleBy('.issue-widget-synthwave .issue-widget-panel::before')
    expect(tint, '染色层 ::before 规则必须存在').not.toBe('')
    expect(decl(tint, 'background-image'), '染色落在独立的 ::before 层').toContain('linear-gradient')
    expect(decl(tint, 'pointer-events'), '染色层不得拦截指针').toBe('none')
    expect(decl(tint, 'mix-blend-mode'), '染色层不得用混合模式（会与 optics 采样相争）').toBe('')

    // 亮侧（基础规则）：**不做环带遮罩**，整片均匀半透明。环带是内缩的矩形 alpha 台阶，
    // 2026-12-09 用户两轮验收都指出它读作「主矩形里套了个子矩形」而不是高光；
    // 玻璃边缘改由迎光边的镜面高光与 optics 层的位移表达。
    expect(decl(tint, 'mask-image'), '亮侧不得做环带遮罩').toBe('none')
    const lightOpacity = Number.parseFloat(decl(tint, 'opacity'))
    expect(lightOpacity, '亮侧染色须整片半透明，位移才透得出来').toBeGreaterThan(0.4)
    expect(lightOpacity, '亮侧染色须够实，读数区底色才稳定').toBeLessThan(0.9)

    // 暗侧：保持 2026-12-09 用户已认可的「面心透明、四周 64px 染色」，两条遮罩分变体写
    const darkTintMask = ruleBy(
      ".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-panel::before"
    )
    const darkMask =
      decl(darkTintMask, 'mask-image') || decl(darkTintMask, '-webkit-mask-image')
    expect(darkMask, '暗侧染色层须有环带遮罩').toContain('linear-gradient')
    for (const axis of darkMask.split('linear-gradient').slice(1)) {
      const stops = axis.slice(axis.indexOf('('))
      expect(stops, '暗侧面心必须透明').toContain('transparent')
      expect(
        Math.max(...pxValues(stops)),
        '暗侧边缘染色的过渡坡须 ≥ 40px，避免硬边界'
      ).toBeGreaterThanOrEqual(40)
    }
  })

  it('③ 暗侧同样成立（染色与遮罩分变体），并保留票 01 的深缝与内高光', () => {
    const darkTint = ruleBy(".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-panel::before")
    expect(darkTint, '暗侧染色层规则必须存在').not.toBe('')
    expect(decl(darkTint, 'background-image'), '暗侧染色同样落在 ::before').toContain('linear-gradient')
    const darkPanel = ruleBy(".issue-widget-synthwave[data-issue-widget-variant='synthwave-dark'] .issue-widget-panel")
    expect(decl(darkPanel, 'background-image'), '暗侧面板同样不再画染色').toBe('none')
    // 票 01 材质语言：深色内嵌接缝 + 内侧高光仍在面板本身上。
    // 接缝写在亮侧基础规则里（暗侧只换 --jysw-w-seam 这枚 token 并覆盖 box-shadow），
    // 所以两条规则各断言它负责的那一半，而不是要求每条都写全。
    const lightPanel = ruleBy('.issue-widget-synthwave .issue-widget-panel')
    expect(decl(lightPanel, 'border'), '接缝须保留在面板自身').toContain('var(--jysw-w-seam)')
    expect(decl(lightPanel, 'box-shadow'), '亮侧内侧高光须保留').toContain('inset')
    expect(decl(darkPanel, 'box-shadow'), '暗侧内侧高光须保留').toContain('inset')
    // 暗侧接缝靠 token 分变体：两套 --jysw-w-seam 都必须存在且不同
    const lightSeam = css.match(/\.issue-widget-synthwave\[data-issue-widget-variant='synthwave-light'\] \{[^}]*--jysw-w-seam:\s*([^;]+);/)?.[1]
    const darkSeam = css.match(/\.issue-widget-synthwave\[data-issue-widget-variant='synthwave-dark'\] \{[^}]*--jysw-w-seam:\s*([^;]+);/)?.[1]
    expect(lightSeam, '亮侧接缝 token 必须存在').toBeTruthy()
    expect(darkSeam, '暗侧接缝 token 必须存在').toBeTruthy()
    expect(lightSeam).not.toBe(darkSeam)
  })

  it('④ 内容层高于 shine 与 tint：读数和图标不进入滤镜', () => {
    const clock = ruleBy('.issue-widget-synthwave .issue-clock[data-synthwave-clock]')
    const calendar = ruleBy('.issue-widget-synthwave .issue-calendar')
    for (const [name, body] of [['时钟', clock], ['日历', calendar]] as const) {
      expect(body, `${name}规则必须存在`).not.toBe('')
      expect(Number.parseInt(decl(body, 'z-index') || '0', 10), `${name}须压在染色与高光之上`).toBeGreaterThan(0)
      expect(decl(body, 'backdrop-filter'), `${name}不得进入 backdrop-filter`).toBe('')
    }
  })

  it('⑤ 引擎不支持 url() 滤镜时有纯 blur + 染色的回落', () => {
    const fallback = rules().find((rule) => rule.head.includes('@supports not (backdrop-filter: url('))
    expect(fallback, '须提供 @supports 回落').toBeTruthy()
    // 回落里把遮罩去掉，环带读作实色厚玻璃边，而不是「一块没渲染完的洞」
    expect(fallback!.body, '回落须取消环带遮罩').toContain('mask-image: none')
  })
})

describe('Editorial 原型 A 视觉契约（T07 收口）', () => {
  const editorialStart = css.indexOf('/* ---- 阅读小组件（杂志编辑式')
  const editorialSource = css.slice(editorialStart)
  const editorialCode = editorialSource.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const editorialRules = (): Array<{ head: string; body: string }> =>
    [...editorialCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
      head: match[1]!.trim().replace(/\s+/g, ' '),
      body: match[2]!
    }))
  const rule = (head: string): string =>
    editorialRules().find((candidate) => candidate.head === head)?.body ?? ''
  const token = (selector: string, name: string): string => decl(rule(selector), name)

  it('亮暗纸色、墨色、朱红与焦点均取原型 A，暗侧焦点独立于强调色', () => {
    expect(editorialStart, 'Editorial 小组件段应存在').toBeGreaterThan(0)
    const light = '.issue-widget.issue-widget-editorial'
    expect(token(light, '--ed-paper')).toBe('#fbf9f4')
    expect(token(light, '--ed-card')).toBe('#fff')
    expect(token(light, '--ed-rule')).toBe('#d8d2c4')
    expect(token(light, '--ed-ink')).toBe('#14120e')
    expect(token(light, '--ed-quiet')).toBe('#6e6a5e')
    expect(token(light, '--ed-red')).toBe('#8a2f2b')
    expect(token(light, '--ed-on-accent')).toBe('#faf6ee')
    expect(token(light, '--ed-focus')).toBe('#8a2f2b')

    const dark = ".issue-widget-editorial[data-issue-widget-variant='editorial-dark']"
    expect(token(dark, '--ed-paper')).toBe('#131210')
    expect(token(dark, '--ed-card')).toBe('#1c1a17')
    expect(token(dark, '--ed-rule')).toBe('#35312a')
    expect(token(dark, '--ed-ink')).toBe('#ede8dd')
    expect(token(dark, '--ed-quiet')).toBe('#8b8577')
    expect(token(dark, '--ed-red')).toBe('#c86b5f')
    expect(token(dark, '--ed-on-accent')).toBe('#161310')
    expect(token(dark, '--ed-focus')).toBe('#d08a7d')
    expect(token(dark, '--ed-focus'), '暗侧焦点不得被强调色吞并')
      .not.toBe(token(dark, '--ed-red'))
  })

  it('阅读纸面的装饰外扩不改变共享判宽基准：基层 760，Editorial 纸面 860', () => {
    // IssueWidget.tsx 的 SHARED_COLUMN_WIDTH 镜像基层 .juya-issue；Editorial 的 860 纸面只比共享版心
    // 每侧多 50px 装饰纸边，浮窗判宽时按差值归一化回共享基准。两处任一改动都要同步。
    expect(extractBlock(css, /(?:^|\n)\.juya-issue \{/), '基层 .juya-issue 是共享判宽基准').toContain(
      'max-width: 760px'
    )
    const readingPaper = extractBlocks(css.replace(/\/\*[\s\S]*?\*\//g, ' '), /\.jyedit \.juya-issue \{/)
      .find((block) => decl(block, 'max-width') !== '')
    expect(decl(readingPaper ?? '', 'max-width'), 'Editorial 纸面外扩宽度须为 860px').toBe('860px')
  })

  it('224px 外框包住 222px 纸面，书眉、双线与收起键按 A 收敛', () => {
    const panel = rule('.issue-widget-editorial .issue-widget-panel')
    expect(decl(panel, 'width')).toBe('224px')
    expect(decl(panel, 'padding')).toBe('0')
    expect(decl(panel, 'border')).toBe('0')
    expect(decl(panel, 'background')).toBe('none')

    const sheet = rule('.issue-widget-editorial .issue-widget-editorial-sheet')
    expect(decl(sheet, 'margin')).toBe('6px 2px 8px 0')
    expect(decl(sheet, 'border')).toBe('1px solid var(--ed-rule)')
    expect(decl(sheet, 'background')).toBe('var(--ed-card)')
    expect(decl(sheet, 'background-image')).toContain('data:image/svg+xml')
    expect(decl(sheet, 'box-shadow')).toContain('0 5px 10px')
    expect(decl(rule('.issue-widget-editorial .issue-widget-editorial-content-body'), 'padding'))
      .toBe('20px 8px 12px 11px')

    const rules = rule('.issue-widget-editorial .issue-widget-editorial-rules')
    expect(decl(rules, 'top')).toBe('7px')
    expect(decl(rules, 'left')).toBe('11px')
    expect(decl(rules, 'right')).toBe('11px')
    expect(decl(rules, 'height')).toBe('6px')
    expect(decl(rules, 'border-top')).toBe('2px solid var(--ed-rule)')
    expect(decl(rules, 'border-bottom')).toBe('1px solid var(--ed-rule)')

    const fold = rule('.issue-widget-editorial .issue-widget-editorial-fold')
    expect(decl(fold, 'width')).toBe('27px')
    expect(decl(fold, 'height')).toBe('26px')
    expect(decl(fold, 'top')).toBe('13px')
    expect(decl(fold, 'right')).toBe('8px')
    const foldLine = rule('.issue-widget-editorial .issue-widget-editorial-fold span')
    expect(decl(foldLine, 'width')).toBe('13px')
    expect(decl(foldLine, 'border-top')).toBe('1.5px solid currentColor')

    const end = rule('.issue-widget-editorial .issue-widget-editorial-end')
    expect(decl(end, 'width')).toBe('14px')
    expect(decl(end, 'height')).toBe('14px')
    expect(decl(end, 'right')).toBe('6px')
    expect(decl(end, 'bottom')).toBe('5px')
  })

  it('时钟 59/47、日历 29/25×26 与空月 9px 星号沿用 A 的尺寸链', () => {
    const time = rule('.issue-widget-editorial .issue-clock-editorial-time')
    expect(decl(time, 'height')).toBe('59px')
    expect(decl(time, 'gap')).toBe('2px')
    expect(decl(rule('.issue-widget-editorial .issue-clock-editorial-numerals'), 'height')).toBe('47px')
    const codes = rule('.issue-widget-editorial .issue-clock-editorial-codes')
    expect(decl(codes, 'line-height'), '辅助列须保留 A 的 1.5 自然行高').toBe('1.5')
    const period = rule('.issue-widget-editorial .issue-clock-editorial-codes b')
    expect(decl(period, 'font'), 'AM/PM 不得再用 font 简写锁死 /1 行高').toBe('')
    expect(decl(period, 'font-size')).toBe('8px')
    expect(decl(period, 'font-weight')).toBe('600')
    expect(decl(period, 'letter-spacing')).toBe('.1em')
    const seconds = rule('.issue-widget-editorial .issue-clock-editorial-codes em')
    expect(decl(seconds, 'font'), '秒数不得再用 font 简写锁死 /1 行高').toBe('')
    expect(decl(seconds, 'font-size')).toBe('13px')
    expect(decl(seconds, 'font-style')).toBe('normal')
    expect(decl(seconds, 'font-variant-numeric')).toBe('tabular-nums')
    expect(decl(rule('.issue-widget-editorial .issue-clock-editorial-meta'), 'font')).toContain('10px/1.2')

    expect(decl(rule('.issue-widget-editorial .issue-calendar-editorial'), 'margin-top')).toBe('12px')
    expect(decl(rule('.issue-widget-editorial .issue-calendar-editorial-header'), 'height')).toBe('51px')
    const week = rule('.issue-widget-editorial .issue-calendar-editorial-week')
    expect(decl(week, 'height')).toBe('21px')
    expect(decl(week, 'font')).toBe("600 9px/1 'Helvetica Neue', Arial, 'Microsoft YaHei', sans-serif")
    expect(decl(week, 'font'), '星期须显式命中 A 的 Windows 中文平台字族').toContain(
      "'Microsoft YaHei'"
    )
    expect(decl(week, 'font'), '星期不得借用含 Noto Sans SC 的通用标签字族').not.toContain(
      'Noto Sans SC'
    )
    const monthNumber = rule('.issue-widget-editorial .issue-calendar-editorial-number')
    expect(decl(monthNumber, 'font')).toBe('italic 38px/.9 var(--ed-serif)')
    expect(
      decl(monthNumber, 'font-synthesis'),
      '原型 A 在 :root 禁用字体合成，月份斜体声明不得在 Windows 上合成斜切'
    ).toBe('none')
    expect(decl(monthNumber, 'letter-spacing')).toBe('-.07em')
    const monthSlash = rule('.issue-widget-editorial .issue-calendar-editorial-slash')
    expect(decl(monthSlash, 'width')).toBe('8px')
    expect(decl(monthSlash, 'height')).toBe('26px')
    const grid = rule('.issue-widget-editorial .issue-calendar-editorial-grid')
    expect(decl(grid, 'grid-auto-rows')).toBe('29px')
    expect(decl(grid, 'row-gap')).toBe('1px')
    const day = rule('.issue-widget-editorial .issue-calendar-editorial-day')
    expect(decl(day, 'width')).toBe('25px')
    expect(decl(day, 'height')).toBe('26px')
    expect(decl(day, 'font')).toContain('14px')
    expect(decl(
      rule('.issue-widget-editorial .issue-calendar-editorial-empty .issue-clock-star'),
      'width'
    )).toBe('9px')
  })

  it('三档胶囊 72/52/28×28，悬停第二线缩到 68% 且不改阴影', () => {
    const capsule = rule('.issue-widget-editorial .issue-widget-capsule')
    expect(decl(capsule, 'width')).toBe('72px')
    expect(decl(capsule, 'height')).toBe('28px')
    expect(decl(capsule, 'padding')).toBe('2px 4px')
    expect(decl(capsule, 'border')).toBe('1px solid var(--ed-rule)')
    expect(decl(capsule, 'border-radius')).toBe('1px')
    expect(decl(capsule, 'background')).toBe('var(--ed-card)')
    expect(decl(capsule, 'background-image')).toBe('none')
    expect(decl(capsule, 'box-shadow')).toContain('inset 2px 0 0 var(--ed-red)')
    expect(decl(capsule, 'box-shadow')).toContain('0 2px 5px')

    const clockOnly = rule(".issue-widget-editorial[data-clock-only='true'] .issue-widget-capsule")
    expect(decl(clockOnly, 'width')).toBe('52px')
    expect(decl(clockOnly, 'gap')).toBe('1px')
    expect(decl(clockOnly, 'padding-inline')).toBe('3px')
    expect(decl(
      rule(".issue-widget-editorial[data-clock-only='true'] .issue-clock-editorial-compact-time .issue-clock-star"),
      'width'
    )).toBe('6px')
    const calendarOnly = rule(".issue-widget-editorial[data-calendar-only='true'] .issue-widget-capsule")
    expect(decl(calendarOnly, 'width')).toBe('28px')
    expect(decl(calendarOnly, 'gap')).toBe('0')
    expect(decl(calendarOnly, 'padding')).toBe('3px')

    const mini = rule('.issue-widget-editorial .issue-editorial-mini-digits')
    expect(decl(mini, 'font-size')).toBe('13px')
    expect(decl(mini, 'line-height')).toBe('.95')
    expect(decl(mini, 'letter-spacing')).toBe('-.04em')

    const line = rule('.issue-widget-editorial .issue-widget-editorial-capsule-line')
    expect(decl(line, 'top')).toBe('3px')
    expect(decl(line, 'left')).toBe('8px')
    expect(decl(line, 'width')).toBe('5px')
    expect(decl(line, 'height'), '胶囊双线须由父线与流内伪线自然叠成 2px').toBe('')
    expect(decl(line, 'transition')).toContain('width 180ms')
    const after = rule('.issue-widget-editorial .issue-widget-editorial-capsule-line::after')
    expect(decl(after, 'position')).toBe('')
    expect(decl(after, 'top')).toBe('')
    expect(decl(after, 'display')).toBe('block')
    expect(decl(after, 'width')).toBe('100%')
    expect(decl(after, 'border-top')).toBe('1px solid var(--ed-red)')

    expect(decl(
      rule('.issue-widget-editorial .issue-widget-capsule:hover .issue-widget-editorial-capsule-line::after'),
      'width'
    )).toBe('68%')
    const hoverRules = editorialRules().filter((candidate) => candidate.head.includes('.issue-widget-capsule:hover'))
    expect(hoverRules, '悬停不得覆盖胶囊阴影').not.toEqual(
      expect.arrayContaining([expect.objectContaining({ body: expect.stringMatching(/box-shadow\s*:/) })])
    )

    const corner = rule('.issue-widget-editorial .issue-widget-editorial-capsule-corner')
    expect(decl(corner, 'width')).toBe('5px')
    expect(decl(corner, 'height')).toBe('5px')
    expect(decl(
      rule('.issue-widget-editorial .issue-widget-capsule:hover .issue-widget-editorial-capsule-corner'),
      'transform'
    )).toContain('rotate(-45deg) scale(.76)')
  })
})
