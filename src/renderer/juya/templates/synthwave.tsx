import { EntryTitle, ImageGrid, Lead, LinksBlock, IssueFooter, OverviewItems, Paragraphs } from './shared'
import { DefaultFeedItem, FeedShell, Scene } from './parts'
import { SynthwaveFeedMasthead } from './synthwave-feed-craft'
import type { JuyaTemplate, JuyaIssueProps, JuyaFeedProps } from '../templateTypes'
import { useAppStore } from '../../stores/useAppStore'

const VARIANT_CLASS = 'jysynth'

/** 蒸汽梦核式（styleId `synthwave`，2026-10-22 由 `dreamcore` 更名，界面名不变）：
 *  synthwave 场景（条纹太阳 + 透视霓虹网格，Scene 固定层），
 *  条目首图通栏 21/9 + 其余两列子网格（hero 媒体），毛玻璃卡片即文字遮罩。 */
function IssueView({ article, issue, onOpenLink, variantId }: JuyaIssueProps): JSX.Element {
  return (
    <div className={`juya-root ${VARIANT_CLASS}`} data-juya-variant={variantId}>
      <Scene sun grid="persp" />
      <div className="juya-issue">
        <header className="juya-masthead">
          <h1>{issue.heading || article.title}</h1>
        </header>
        {issue.overview && <OverviewItems overview={issue.overview} onOpenLink={onOpenLink} />}
        {issue.sections.map((section) => (
          <section className="juya-section" key={section.heading}>
            <h2>{section.heading}</h2>
            {section.entries.map((entry, i) => (
              <article className="juya-entry" key={i}>
                <EntryTitle entry={entry} onOpenLink={onOpenLink} />
                {entry.lead && <Lead lead={entry.lead} />}
                <Paragraphs paragraphs={entry.paragraphs} />
                {entry.images.length > 0 && <ImageGrid images={entry.images} mode="hero" />}
                <LinksBlock links={entry.links} onOpenLink={onOpenLink} icon />
              </article>
            ))}
          </section>
        ))}
        <IssueFooter footer={issue.footer} onOpenLink={onOpenLink} />
      </div>
    </div>
  )
}

function FeedList({ articles, variantId, layout }: JuyaFeedProps): JSX.Element {
  const { openArticle, sources, activeSourceId } = useAppStore()
  const activeSource = sources.find((source) => source.id === activeSourceId)
  return (
    <FeedShell
      articles={articles}
      variantId={variantId}
      variantClass={VARIANT_CLASS}
      layout={layout}
      scene={
        <>
          {/* 共存组合（#73，grilling 裁决）：场景在前、头版在后。场景的 100vh 流高被自身
              -100vh margin 抵消，头版被拉回流顶并占据真实流高把列表下推；若反序，场景的
              自然流位会下移一个头版高度，sticky 下落日/网格整体下坠，破坏既有「网格贴底」几何。 */}
          <Scene sun grid="persp" />
          <SynthwaveFeedMasthead
            sourceName={activeSource?.name ?? ''}
            sourceUrl={activeSource?.url ?? ''}
          />
        </>
      }
      renderItem={(a, _i, mode, gates, delay) => (
        <DefaultFeedItem
          a={a}
          mode={mode}
          gates={gates}
          delay={delay}
          metaIcons
          onOpen={() => void openArticle(a)}
        />
      )}
    />
  )
}

export const synthwaveTemplate: JuyaTemplate = { IssueView, FeedList }
