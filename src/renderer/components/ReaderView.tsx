import { useId, useLayoutEffect, useMemo, useRef } from 'react'
import DOMPurify from 'dompurify'
import { ExternalLink, Star } from 'lucide-react'
import type { Article } from '../../shared/types'
import { JUYA_SOURCE_ID } from '../../shared/types'
import { useAppStore } from '../stores/useAppStore'
import { parseJuyaIssue } from '../juya/parseJuyaIssue'
import { attachOverviewAnchors } from '../juya/overviewAnchors'
import { issueDateKey, issueDates } from '../juya/issueCalendar'
import { resolveJuyaVariant } from '../juya/effectiveJuyaStyle'
import { JUYA_TEMPLATES } from '../juya/templates'
import { BackToTop } from './BackToTop'
import { IssueWidget } from './IssueWidget'

interface Props {
  article: Article
  tabId: string
  active: boolean
}

export function ReaderView({ article, tabId, active }: Props): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  const { toggleFavorite, history, openExternalSmart, openReaderIssue, settings, systemDark } = useAppStore()
  const favorite = history[article.guid]?.favorite ?? false
  // keep-alive 下多个阅读页同时在 DOM：锚点 id 加实例前缀，避免文档级重复 id
  const anchorPrefix = `juya-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  // 内容区缩放系数：只作用于正文（工具栏在 zoom 容器外，保持固定尺寸）
  const uiZoom = settings?.uiZoom ?? 1
  const widgets = settings?.readingWidgets
  const cachedArticles = useAppStore((state) => state.articles[JUYA_SOURCE_ID])

  useLayoutEffect(() => {
    const view = scroller.current
    if (!view) return
    view.scrollTop = positions.current.get(article.guid) ?? 0
  }, [article.guid])

  const switchIssue = (next: Article): boolean => {
    if (next.guid === article.guid) return false
    const currentPosition = scroller.current?.scrollTop ?? 0
    positions.current.set(article.guid, currentPosition)
    if (!openReaderIssue(tabId, next)) {
      if (scroller.current) scroller.current.scrollTop = currentPosition
      return false
    }
    return true
  }
  const openCachedIssue = (target: Article): boolean =>
    issueDates(cachedArticles ?? []).get(issueDateKey(target) ?? '')?.guid === target.guid
      ? switchIssue(target)
      : false

  const cleanHtml = useMemo(
    () =>
      DOMPurify.sanitize(article.contentHtml, {
        USE_PROFILES: { html: true },
        FORBID_TAGS: ['script', 'iframe', 'form', 'input', 'style'],
        FORBID_ATTR: ['style', 'onerror', 'onload']
      }),
    [article.contentHtml]
  )

  // 橘鸦定制路径：源身份判据 + 风格开启 + 结构化解析成功；任一不满足 → 静默回退通用渲染
  const juya = useMemo(() => {
    if (article.sourceId !== JUYA_SOURCE_ID || !settings) return null
    const variant = resolveJuyaVariant(settings, systemDark)
    if (!variant) return null
    const issue = parseJuyaIssue(article.contentHtml)
    if (!issue) return null
    // 概览标题跳页内条目所需的锚点/目标解析（纯函数：匹配规则见 overviewAnchors）
    return { variant, issue: attachOverviewAnchors(issue, anchorPrefix), template: JUYA_TEMPLATES[variant.styleId] }
  }, [article, settings, systemDark, anchorPrefix])
  const CachedIssueView = juya?.template.IssueView

  /** 拦截正文内链点击：按设置分流（系统浏览器 / 内置浏览器页），禁止窗口内原地导航 */
  const onContentClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const anchor = (e.target as HTMLElement).closest('a')
    if (!anchor) return
    const href = anchor.getAttribute('href')
    if (!href || !/^https?:\/\//i.test(href)) return
    e.preventDefault()
    void openExternalSmart(href)
  }
  const issueView = juya && CachedIssueView ? (
    <CachedIssueView
      article={article}
      issue={juya.issue}
      variantId={juya.variant.id}
      onOpenLink={(href) => void openExternalSmart(href)}
    />
  ) : null
  const genericView = !juya ? (
    <div className="reader-body mx-auto max-w-3xl px-6 py-8">
      <h1 className="mb-6 font-heading text-3xl font-bold leading-tight text-accent">
        {article.title}
      </h1>
      <div
        className="article-content leading-relaxed"
        onClick={onContentClick}
        dangerouslySetInnerHTML={{ __html: cleanHtml }}
      />
    </div>
  ) : null

  const toolbar = (
    <div className="view-nav flex items-center justify-end gap-2 border-b border-border bg-surface px-4 py-2.5">
      <button
        title={favorite ? '取消收藏' : '收藏'}
        onClick={() => void toggleFavorite(article.guid)}
        className={`rounded-card p-2 transition-colors hover:bg-chip ${
          favorite ? 'text-accent' : 'text-text-secondary'
        }`}
      >
        <Star size={17} fill={favorite ? 'currentColor' : 'none'} />
      </button>
      <button
        title="在浏览器打开原文"
        onClick={() => void window.opia.openExternal(article.link)}
        className="flex items-center gap-1 rounded-card px-2 py-1.5 text-sm text-text-secondary transition-colors hover:bg-chip"
      >
        <ExternalLink size={16} /> 原文
      </button>
    </div>
  )

  return (
    <div className="relative flex h-full flex-col">
      {toolbar}
      <div className="reading-stage relative flex min-h-0 flex-1">
        {/* view-scroll 供 juya.css 按所属阅读风格适配滚动条。 */}
        <div ref={scroller} tabIndex={-1} className="view-scroll flex-1 overflow-y-auto">
          {/* 正文独立缩放，工具栏与浮动控件保持固定尺寸。短期号的纸面仍铺满视口。 */}
          <div
            key={article.guid}
            style={
              juya
                ? { zoom: uiZoom, minHeight: '100%', display: 'flex', flexDirection: 'column' }
                : { zoom: uiZoom }
            }
          >
            {issueView}
            {genericView}
          </div>
        </div>
        {article.sourceId === JUYA_SOURCE_ID && widgets?.enabled && (widgets.clock.enabled || widgets.calendar.enabled) && (
          <IssueWidget article={article} widgets={widgets} scroller={scroller} active={active}
            zoom={uiZoom} variantId={juya?.variant.id} onOpen={openCachedIssue} />
        )}
      </div>
      <BackToTop scroller={scroller} />
    </div>
  )
}
