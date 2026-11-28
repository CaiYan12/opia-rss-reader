/** 橘鸦早报结构化解析器（渲染进程纯函数，DOMParser 实时解析）。
 *  契约与降级规则见 docs/PLAN-20260828.md「解析器契约定稿」与「渲染和降级规则」：
 *  - 返回 null = 整篇降级（关键骨架缺失），由调用方静默回退通用 ReaderView 渲染。
 *  - 部分失配（缺导语/编号/链接）→ 对应字段为 null，不整篇降级。
 *  - 未知节点忽略，不抛错。 */

export interface JuyaImage {
  src: string
  alt: string
  /** 外层 `<a>` 的 href（图片被链接包裹时）；裸图为 null。
   *  #21 / SPEC B5b：图片放大视图**只对裸图生效**，被链接包裹的图必须继续走既有外链分流
   *  （不吞「点图跳原文」）——模板必须能分辨这两种形态。
   *  该字段是**增量**：其余 7 风格不消费，渲染产出零变化；不传时为 `undefined`，与裸图同义。 */
  href?: string | null
}

/** 条目内容流块：按文档顺序交错记录段落与图片（图文混排模板用） */
export type JuyaEntryBlock = { kind: 'p'; text: string } | { kind: 'img'; image: JuyaImage }

export interface JuyaLink {
  text: string
  href: string
}

export interface JuyaOverviewEntry {
  title: string
  href: string | null
  /** 条目编号（code 内 "#N" 的 N）；缺失为 null */
  index: string | null
  /** 页内跳转目标（唯一命中条目的锚点 id）；由 overviewAnchors 注入，未命中为 null */
  anchorId?: string | null
}

export interface JuyaEntry {
  title: string
  /** 条目标题外链；缺失为 null */
  titleLink: string | null
  index: string | null
  /** 导语（blockquote）；缺失为 null */
  lead: string | null
  /** 正文段落文本（不含「相关链接：」引导段与其后的链接列表） */
  paragraphs: string[]
  images: JuyaImage[]
  /** 正文内容流：文档顺序的段落/图片交错块；paragraphs 与 images 是它的扁平投影（兼容旧模板） */
  blocks: JuyaEntryBlock[]
  /** 「相关链接」列表 */
  links: JuyaLink[]
  /** 标题的页内锚点 id；由 overviewAnchors 注入 */
  anchorId?: string
}

export interface JuyaSection {
  heading: string
  entries: JuyaEntry[]
}

export interface JuyaIssueFooter {
  notice: string | null
  links: JuyaLink[]
}

export interface JuyaIssue {
  /** 期头（首个 h1） */
  heading: string
  /** 概览区（<h2>概览</h2> 下的列表项）；无概览时 undefined */
  overview?: JuyaOverviewEntry[]
  /** 全文栏目（概览除外） */
  sections: JuyaSection[]
  footer?: JuyaIssueFooter
}

/** 从 code 元素文本提取编号：'#3' → '3'；无效返回 null */
function extractIndex(el: Element | null): string | null {
  if (!el) return null
  const m = /#?\s*(\d+)/.exec(el.textContent ?? '')
  return m ? m[1] : null
}

/** 解析概览列表项：文本去掉 ↗ 与 code 后为标题，首个外链为 href */
function parseOverviewLi(li: Element): JuyaOverviewEntry {
  const code = li.querySelector('code')
  const index = extractIndex(code)
  const link = li.querySelector('a')
  const cloned = li.cloneNode(true) as Element
  cloned.querySelectorAll('code').forEach((c) => c.remove())
  const title = (cloned.textContent ?? '').replace(/↗/g, '').replace(/\s+/g, ' ').trim()
  return { title, href: link?.getAttribute('href') ?? null, index }
}

/** 解析一个全文条目：h3 标题及其后续兄弟节点（直到下一个 h3/h2） */
function parseEntry(h3: Element): JuyaEntry {
  const headingLink = h3.querySelector('a')
  const code = h3.querySelector('code')
  const clonedH3 = h3.cloneNode(true) as Element
  clonedH3.querySelectorAll('code').forEach((c) => c.remove())
  const title = (clonedH3.textContent ?? '').replace(/\s+/g, ' ').trim()

  const entry: JuyaEntry = {
    title,
    titleLink: headingLink?.getAttribute('href') ?? null,
    index: extractIndex(code),
    lead: null,
    paragraphs: [],
    images: [],
    blocks: [],
    links: []
  }

  let node = h3.nextElementSibling
  let linksStarted = false
  while (node && node.tagName !== 'H3' && node.tagName !== 'H2') {
    const tag = node.tagName
    if (tag === 'BLOCKQUOTE' && entry.lead === null && !linksStarted) {
      entry.lead = (node.textContent ?? '').trim() || null
    } else if (tag === 'P') {
      for (const img of node.querySelectorAll('img')) {
        const image: JuyaImage = {
          src: img.getAttribute('src') ?? '',
          alt: img.getAttribute('alt') ?? '',
          // 链接包裹判定在解析期完成：模板层只拿到结构化模型，看不到原始 HTML 的 `<a>` 包裹关系
          href: img.closest('a')?.getAttribute('href') ?? null
        }
        entry.images.push(image)
        entry.blocks.push({ kind: 'img', image })
      }
      const text = (node.textContent ?? '').trim()
      if (text && node.querySelector('img') === null) {
        if (/^相关链接[：:]?\s*$/.test(text)) {
          linksStarted = true
        } else if (!linksStarted) {
          entry.paragraphs.push(text)
          entry.blocks.push({ kind: 'p', text })
        }
      }
    } else if (tag === 'UL' || tag === 'OL') {
      if (linksStarted) {
        for (const a of node.querySelectorAll('a')) {
          const href = a.getAttribute('href')
          if (href) entry.links.push({ text: (a.textContent ?? '').trim(), href })
        }
      }
    }
    // hr / 未知节点：忽略
    node = node.nextElementSibling
  }
  return entry
}

/** 只移出末条新闻所在容器末尾的期号页脚，保留条目内部的分隔线和正文。 */
function extractIssueFooter(lastEntry: Element): JuyaIssueFooter | undefined {
  const paragraph = lastEntry.parentElement?.lastElementChild
  const divider = paragraph?.previousElementSibling
  if (paragraph?.tagName !== 'P' || divider?.tagName !== 'HR' || paragraph.querySelector('img')) return

  const links = [...paragraph.querySelectorAll(':scope > a[href]')].map((anchor) => ({
    text: (anchor.textContent ?? '').trim(),
    href: anchor.getAttribute('href') ?? ''
  }))
  if (
    links.length !== 2 ||
    links[0].text !== '查看网页全文' ||
    links[1].text !== '查看 Markdown' ||
    !/^查看网页全文\s*·\s*查看 Markdown$/.test(paragraph.textContent?.trim() ?? '') ||
    links.some(({ href }) => !/^https?:\/\//i.test(href) || !URL.canParse(href))
  ) {
    return
  }

  const previous = divider.previousElementSibling
  const noticeLabel = previous?.firstElementChild
  const noticeText = previous?.textContent?.trim() ?? ''
  const notice =
    previous?.tagName === 'P' &&
    previous.previousElementSibling?.tagName === 'HR' &&
    !previous.querySelector('img') &&
    noticeLabel?.tagName === 'STRONG' &&
    noticeLabel.textContent?.trim() === '提示' &&
    /^提示\s*[：:]\s*内容由\s*AI\s*辅助创作/.test(noticeText)
      ? previous
      : null

  paragraph.remove()
  notice?.remove()
  return { notice: notice ? noticeText : null, links }
}

/** 解析橘鸦 content:encoded 为结构化语义模型；骨架缺失返回 null（整篇降级）。 */
export function parseJuyaIssue(html: string): JuyaIssue | null {
  if (!html || !html.trim()) return null
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(html, 'text/html')
  } catch {
    return null
  }

  const body = doc.body
  const h1 = body.querySelector('h1')
  const heading = (h1?.textContent ?? '').trim()

  const sections: JuyaSection[] = []
  let overview: JuyaOverviewEntry[] | undefined

  // 按文档顺序遍历 h2/h3，把 h3 条目归入其前方最近的 h2 栏目
  const headings = [...body.querySelectorAll('h2, h3')]
  let current: JuyaSection | null = null
  let pendingEntry: { heading: Element; section: JuyaSection } | undefined

  for (const h of headings) {
    if (h.tagName === 'H2') {
      const title = (h.textContent ?? '').trim()
      if (title === '概览') {
        current = null
        // 概览：该 h2 后、下一个 h2 前的所有列表项（概览内部用 h3 分组，需跨过）
        const entries: JuyaOverviewEntry[] = []
        let node = h.nextElementSibling
        while (node && node.tagName !== 'H2') {
          if (node.tagName === 'UL' || node.tagName === 'OL') {
            for (const li of node.querySelectorAll('li')) entries.push(parseOverviewLi(li))
          }
          node = node.nextElementSibling
        }
        if (entries.length > 0) overview = entries
      } else {
        current = { heading: title, entries: [] }
        sections.push(current)
      }
    } else if (current) {
      // 保留末条新闻，循环结束后先提取页脚，再解析该条正文
      if (pendingEntry) pendingEntry.section.entries.push(parseEntry(pendingEntry.heading))
      pendingEntry = { heading: h, section: current }
    }
  }

  if (!pendingEntry) return null
  const footer = extractIssueFooter(pendingEntry.heading)
  pendingEntry.section.entries.push(parseEntry(pendingEntry.heading))

  const issue: JuyaIssue = { heading, sections: sections.filter((s) => s.entries.length > 0) }
  if (overview) issue.overview = overview
  if (footer) issue.footer = footer
  return issue
}
