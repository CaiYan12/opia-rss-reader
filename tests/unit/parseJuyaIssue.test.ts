import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJuyaIssue } from '../../src/renderer/juya/parseJuyaIssue'

// 解析器契约测试（TDD 先行，实现见 src/renderer/juya/parseJuyaIssue.ts）。
// 结构断言均对照 2026-08-28 期真实样本的脱敏夹具。
// 夹具已入库（.gitignore 例外，2026-10-25 政策）；skipIf 兜底保留——极端缺文件时跳过这些
// 结构断言，而不是让 npm test 在解析阶段整体失败。
const FIXTURE_PATH = join(process.cwd(), 'tests/fixtures/juya-content.html')
const hasFixture = existsSync(FIXTURE_PATH)
const fixtureHtml = hasFixture ? readFileSync(FIXTURE_PATH, 'utf-8') : ''

describe('parseJuyaIssue — 期号页脚', () => {
  it.each([
    { day: '2026-11-28', paragraphs: ['分隔线前的正文。', '分隔线后的正文。'], links: [] },
    {
      day: '2026-11-27',
      paragraphs: ['含来源链接的正文。'],
      links: [{ text: '新闻自己的来源', href: 'https://example.com/source' }]
    }
  ])('$day 的末条新闻只含自己的正文和相关链接', ({ day, paragraphs, links }) => {
    const html = readFileSync(join(process.cwd(), `tests/e2e/fixtures/juya-footer-${day}.html`), 'utf-8')
    const issue = parseJuyaIssue(html)
    expect(issue?.sections[0].entries[0]).toMatchObject({
      paragraphs,
      blocks: paragraphs.map((text) => ({ kind: 'p', text })),
      links
    })
    expect(issue?.footer).toEqual({
      notice: '提示：内容由AI辅助创作，可能存在幻觉和错误。',
      links: [
        { text: '查看网页全文', href: `https://daily.juya.uk/issues/${day}/` },
        { text: '查看 Markdown', href: `https://daily.juya.uk/markdown/${day}.md` }
      ]
    })
  })

  it('无页脚时保留新闻内部 hr 后的正文', () => {
    const issue = parseJuyaIssue('<h2>栏目</h2><h3>新闻</h3><p>前段</p><hr><p>后段</p>')
    expect(issue?.footer).toBeUndefined()
    expect(issue?.sections[0].entries[0].paragraphs).toEqual(['前段', '后段'])
  })

  it('末条新闻所在容器后有空栏目时仍然提取页脚', () => {
    const html = readFileSync(
      join(process.cwd(), 'tests/e2e/fixtures/juya-footer-2026-11-28.html'), 'utf-8'
    )
    const issue = parseJuyaIssue(html + '<div><h2>空栏目</h2></div>')
    expect(issue?.sections.map(({ heading }) => heading)).toEqual(['产品应用'])
    expect(issue?.footer?.links).toHaveLength(2)
  })

  it('期末链接保留源地址中的大小写和查询参数，且允许省略 AI 提示', () => {
    const issue = parseJuyaIssue(
      '<h2>栏目</h2><h3>新闻</h3><p>正文</p><hr><p><strong>提示</strong>：这是新闻自己的说明。</p>' +
      '<hr><p><a href="https://example.com/Issue/?a=1&amp;b=%2f">查看网页全文</a> · ' +
      '<a href="http://example.com/Issue.md">查看 Markdown</a></p>'
    )
    expect(issue?.sections[0].entries[0].paragraphs).toEqual(['正文', '提示：这是新闻自己的说明。'])
    expect(issue?.footer?.notice).toBeNull()
    expect(issue?.footer?.links.map(({ href }) => href)).toEqual([
      'https://example.com/Issue/?a=1&b=%2f',
      'http://example.com/Issue.md'
    ])
  })

  it.each(['/relative', 'javascript:alert(1)', 'https://'])('页脚地址 %s 不是有效 HTTP(S) URL', (href) => {
    const issue = parseJuyaIssue(
      '<h2>栏目</h2><h3>新闻</h3><p>正文</p><hr>' +
      `<p><a href="${href}">查看网页全文</a> · <a href="https://example.com/issue.md">查看 Markdown</a></p>`
    )
    expect(issue?.footer).toBeUndefined()
    expect(issue?.sections[0].entries[0].paragraphs).toEqual(['正文', '查看网页全文 · 查看 Markdown'])
  })

  it('页脚样式的段落包含新闻图片时保留图片', () => {
    const img = '<img src="https://example.com/news.png" alt="新闻图片">'
    const links =
      '<a href="https://example.com/issue/">查看网页全文</a> · ' +
      '<a href="https://example.com/issue.md">查看 Markdown</a>'
    const issue = parseJuyaIssue(`<h2>栏目</h2><h3>新闻</h3><hr><p>${img}${links}</p>`)
    expect(issue?.footer).toBeUndefined()
    expect(issue?.sections[0].entries[0].images).toHaveLength(1)

    const withNotice = parseJuyaIssue(
      '<h2>栏目</h2><h3>新闻</h3><hr>' +
      `<p><strong>提示</strong>：内容由AI辅助创作。${img}</p><hr><p>${links}</p>`
    )
    expect(withNotice?.footer?.notice).toBeNull()
    expect(withNotice?.sections[0].entries[0].images).toHaveLength(1)
  })
})

describe.skipIf(!hasFixture)('parseJuyaIssue — 完整结构', () => {
  const issue = parseJuyaIssue(fixtureHtml)

  it('解析成功（非 null）', () => {
    expect(issue).not.toBeNull()
  })

  it('期头来自首个 h1', () => {
    expect(issue?.heading).toBe('AI 早报 2026-08-28')
  })

  it('概览区独立提取，含编号与链接；无链接条目 titleLink 为 null', () => {
    const ov = issue?.overview
    expect(ov).toBeDefined()
    expect(ov).toHaveLength(5)
    expect(ov?.[0]).toMatchObject({
      title: '示例要闻标题一',
      href: 'https://example.com/news/1',
      index: '1'
    })
    expect(ov?.[4]).toMatchObject({ title: '示例产品应用标题二（无链接占位）', index: '5' })
    expect(ov?.[4]?.href).toBeNull()
  })

  it('概览不计入 sections；栏目顺序与真实样本一致', () => {
    expect(issue?.sections.map((s) => s.heading)).toEqual(['要闻', '模型发布', '产品应用'])
  })

  it('条目骨架：标题 / 标题链接 / 编号 / 导语 / 段落 / 图片 / 相关链接', () => {
    const entry = issue?.sections[0]?.entries[0]
    expect(entry).toMatchObject({
      title: '示例要闻标题一',
      titleLink: 'https://example.com/news/1',
      index: '1',
      lead: '示例导语一：一句话摘要占位文本。'
    })
    expect(entry?.paragraphs).toEqual([
      '示例正文段一占位文本，描述该要闻的详细内容。',
      '示例正文段二占位文本，补充说明。'
    ])
    expect(entry?.images.map((i) => i.src)).toEqual([
      'https://assets.example.com/imagehub/aidaily/aaaa/m001_1111.gif',
      'https://assets.example.com/imagehub/aidaily/aaaa/m002_2222.gif',
      'https://assets.example.com/imagehub/aidaily/aaaa/m003_3333.png'
    ])
    expect(entry?.links).toEqual([
      { text: 'https://example.com/news/1', href: 'https://example.com/news/1' },
      { text: 'https://example.com/news/1-extra', href: 'https://example.com/news/1-extra' }
    ])
  })

  it('无图条目：images 为空数组而非缺省', () => {
    const entry = issue?.sections[0]?.entries[1]
    expect(entry?.title).toBe('示例要闻标题二')
    expect(entry?.images).toEqual([])
  })

  it('内容流 blocks：段落与图片按文档顺序交错，且与 paragraphs/images 扁平投影一致', () => {
    const entry = issue?.sections[0]?.entries[0]
    // 夹具条目一：两段正文后连排三图（图片原位保留，不再丢失交错信息）
    expect(entry?.blocks.map((b) => b.kind)).toEqual(['p', 'p', 'img', 'img', 'img'])
    expect(entry?.blocks.flatMap((b) => (b.kind === 'p' ? [b.text] : []))).toEqual(entry?.paragraphs)
    expect(entry?.blocks.flatMap((b) => (b.kind === 'img' ? [b.image.src] : []))).toEqual(
      entry?.images.map((i) => i.src)
    )
  })

  it('无图条目：blocks 全为段落块', () => {
    const entry = issue?.sections[0]?.entries[1]
    expect(entry?.blocks.every((b) => b.kind === 'p')).toBe(true)
    expect(entry?.blocks.length).toBeGreaterThan(0)
  })

  it('各栏目条目数正确', () => {
    expect(issue?.sections[0]?.entries).toHaveLength(2)
    expect(issue?.sections[1]?.entries).toHaveLength(1)
    expect(issue?.sections[2]?.entries).toHaveLength(2)
  })
})

describe.skipIf(!hasFixture)('parseJuyaIssue — 部分失配（不整篇降级）', () => {
  it('条目缺导语 → lead 为 null，其余字段照常', () => {
    const entry = parseJuyaIssue(fixtureHtml)?.sections[2]?.entries[1]
    expect(entry?.title).toBe('示例产品应用标题二（无链接无导语占位）')
    expect(entry?.lead).toBeNull()
    expect(entry?.titleLink).toBeNull()
    expect(entry?.index).toBe('5')
    expect(entry?.paragraphs).toHaveLength(1)
  })

  it('条目 h3 无编号 code → index 为 null', () => {
    const html = '<h1>X</h1><h2>栏目</h2><h3>无编号条目</h3><p>正文</p>'
    const entry = parseJuyaIssue(html)?.sections[0]?.entries[0]
    expect(entry?.index).toBeNull()
    expect(entry?.title).toBe('无编号条目')
  })
})

describe('parseJuyaIssue — 整篇降级判据（返回 null）', () => {
  it('空字符串', () => {
    expect(parseJuyaIssue('')).toBeNull()
  })

  it('纯文本无结构', () => {
    expect(parseJuyaIssue('只是一段纯文本，没有任何标签。')).toBeNull()
  })

  it('只有 h1 与段落、无栏目条目', () => {
    expect(parseJuyaIssue('<h1>期名</h1><p>段落一</p><p>段落二</p>')).toBeNull()
  })

  it('有 h2 栏目但无任何 h3 条目', () => {
    expect(parseJuyaIssue('<h1>期名</h1><h2>要闻</h2><p>只有段落</p>')).toBeNull()
  })

  it('仅概览区（h2+ul）但无全文栏目条目', () => {
    const html =
      '<h1>期名</h1><h2>概览</h2><ul><li>条目 <a href="https://example.com/a">↗</a> <code>#1</code></li></ul>'
    expect(parseJuyaIssue(html)).toBeNull()
  })
})

describe('parseJuyaIssue — 未知节点与异常 HTML（忽略，不抛错）', () => {
  it('混入未知元素不抛错且不进入模型', () => {
    const html =
      '<h1>期名</h1><h2>栏目</h2><table><tr><td>干扰</td></tr></table><figure><img src="x"></figure>' +
      '<h3><a href="https://example.com/a">条目一</a> <code>#1</code></h3><blockquote>导语</blockquote><p>正文</p>'
    const issue = parseJuyaIssue(html)
    expect(issue).not.toBeNull()
    expect(issue?.sections[0]?.entries).toHaveLength(1)
    expect(issue?.sections[0]?.entries[0]?.paragraphs).toEqual(['正文'])
  })

  it('破损标签不抛错', () => {
    expect(() => parseJuyaIssue('<h1>期名<h2>栏目<h3><a href="u">条</a><code>#1</code><p>正文')).not.toThrow()
  })
})
