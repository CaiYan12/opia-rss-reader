import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronDown, Ellipsis, FoldVertical, Minus } from 'lucide-react'
import type { Article, ReadingWidgetSettings } from '../../shared/types'
import type { JuyaStyleVariantId } from '../juya/juyaStyles'
import { useAppStore } from '../stores/useAppStore'
import { IssueCalendar } from './IssueCalendar'
import { IssueClock } from './IssueClock'
import {
  REFRACTION_BAND,
  REFRACTION_PLATEAU,
  REFRACTION_SCALE,
  buildSynthwaveRefractionMap,
  refractionFilterId
} from './issueWidgetRefraction'

const WIDTH = 224
const INSET = 12
const GUTTER = 16
/** 波普式的额外汇量：整块标贴再往左让一格硬影的宽度再加 2px 净空（12 + 10 = 22）。
 *
 *  **这块数字与 juya.css 耦合，改一处必须同步改另一处。**
 *   `.issue-widget-pop .issue-widget-panel` 的两层 box-shadow 里，墨色硬影是
 *  `12px 12px 0 0 var(--jypop-w-cast)`，故面板的绘制范围**向右伸 12px**（blur=0、
 *  spread=0，右伸量就是 x 偏移 12）。`INSET = 12` 原本只是给柔和阴影留的呼吸位，
 *  正好被这 12px 吃满：面板右缘 1268 + 12 = 1280，压住 1272–1280 这 8px 的滚动条
 *  （宽度见 `src/renderer/styles/index.css` 的 `::-webkit-scrollbar { width: 8px }`），
 *  且右半截被视口裁掉。让出 10px 后硬影最右落在 1270，比滚动条左缘 1272 还留 2px。
 *
 *  为什么是 10 而不是 12 或 8：让开量 k 的可行区间只有 `8 < k < 12`。k ≤ 8 时硬影压住
 *  这 8px 滚动条（k = 8 净空正好 0，贴着走）；k ≥ 12 时判定阈值升到 `224 + 24 + 16 = 264`，
 *  而 1280 视口下 `room` 实测 263.99994（正文列右缘落在子像素上），差 0.00006px 就退回
 *  票根胶囊 —— 1280 是最常见的窗口宽度，这个退化不能接受。把「净空至少 2px」定成验收线
 *  后，10 是同时满足「1280 常驻」（阈值 262，余量约 2px）与「净空 ≥ 2px」（硬影最右 1270
 *  对滚动条左缘 1272）的最小取值。
 *
 *  只影响波普式：y2k（3px 硬影）/ folio（左侧错位）/ 通用阅读（柔和阴影）仍用 INSET。
 *  WIDTH 不在本项内改动 —— 浮窗宽度不变，只是整体左移。 */
const POP_INSET = INSET + 10

/** 走「外壳随内容收拢」的两个变体各需要哪些单开属性。
 *
 *  千禧网页式只有单开时钟的收拢规则（`[data-clock-only]`），波普式两种单开都收拢
 *  （票 03）。属性按变体分别赋值，避免某个风格拿到本不属于它的形态标识。 */
export function IssueWidget({ article, widgets, scroller, active, zoom, variantId, onOpen }: {
  article: Article
  widgets: ReadingWidgetSettings
  scroller: RefObject<HTMLDivElement | null>
  active: boolean
  zoom: number
  variantId: JuyaStyleVariantId | undefined
  onOpen: (article: Article) => boolean
}): JSX.Element {
  const preferred = useAppStore((state) => state.settings?.issueWidgetExpanded ?? true)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [wide, setWide] = useState(false)
  const [temporary, setTemporary] = useState(false)
  const [pointerFold, setPointerFold] = useState(false)
  const panelId = useId()
  const clockId = useId()
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const capsule = useRef<HTMLButtonElement>(null)
  const collapse = useRef<HTMLButtonElement>(null)
  const focusTarget = useRef<'panel' | 'capsule' | null>(null)
  // 票 02 四层架构：optics 层的位移贴图与几何随面板实测尺寸重建。
  const [refractionMap, setRefractionMap] = useState('')
  const [refractionSize, setRefractionSize] = useState<{ width: number; height: number; radius: number } | null>(null)
  const rawId = useId()
  const refractFilterId = useMemo(() => refractionFilterId(rawId), [rawId])
  const expanded = wide ? preferred : temporary
  const folio = variantId === 'folio-light' || variantId === 'folio-dark'
  const y2k = variantId === 'y2k-light' || variantId === 'y2k-dark'
  const pop = variantId === 'pop-light' || variantId === 'pop-dark'
  // 90 年代报刊式（票 02）：钩子可选且默认关闭 —— 只有实际生效的报刊式变体才追加专属类与
  // 变体标识；其余七种风格与通用阅读（variantId 为 undefined）拿不到任何报刊式样式。
  const newsprint = variantId === 'newsprint90s-light' || variantId === 'newsprint90s-dark'
  const synthwave = variantId === 'synthwave-light' || variantId === 'synthwave-dark'
  // 单开：外壳随内容收拢，但票根头留着（读作同一张票被撕短）。
  const clockOnly = widgets.clock.enabled && !widgets.calendar.enabled
  const calendarOnly = !widgets.clock.enabled && widgets.calendar.enabled
  let capsuleTitle = (folio || y2k || pop) && !widgets.clock.enabled ? '展开期号日历' : '展开阅读小组件'
  if (y2k && widgets.clock.enabled) {
    capsuleTitle = widgets.calendar.enabled ? '展开本地时钟和期号日历' : '展开本地时钟'
  }
  // 蒸汽梦核式（票 06）：短签按已开启的内容收窄，悬停标题跟着说明展开后能看到什么；
  // 可访问名称仍走 aria-label「展开阅读小组件」，只有 title 随形态变化。
  if (synthwave) {
    if (widgets.clock.enabled) {
      capsuleTitle = widgets.calendar.enabled ? '展开本地时钟和期号日历' : '展开本地时钟'
    } else {
      capsuleTitle = '展开期号日历'
    }
  }

  useLayoutEffect(() => {
    const view = scroller.current
    const surface = panel.current
    if (!active || !view || !surface) return
    const column = view.querySelector('.juya-issue, .reader-body')
    if (!column) return
    const measure = (): void => {
      if (!column.isConnected) return
      const room = view.getBoundingClientRect().right - column.getBoundingClientRect().right
      // The collapsed panel still has a layout box. Its transition scales only the painted box.
      // 千禧网页式、波普式、90 年代报刊式与蒸汽梦核式的面板都会随单开收拢，实测宽度必须同口径
      // 纳入判断（报刊式三种形态：双开 224 / 单开日历 196 / 单开时钟随内容，票 08；
      // 蒸汽梦核式双开 224 / 单开日历 194 / 单开时钟随内容，票 06）；
      // 其余变体仍按共享常量判宽，保持原有行为。
      const panelWidth = y2k || pop || newsprint || synthwave ? surface.offsetWidth : WIDTH
      // 内缩量与下方根节点 style 的 `right` 必须是同一个值：这里判宽、那里定位，
      // 两处不同步会让判定结果与实际位置错开一格硬影的宽度。见 POP_INSET 的注释。
      const fits = room >= panelWidth + (pop ? POP_INSET : INSET) + GUTTER
      if (root.current?.contains(document.activeElement)) {
        if (!fits && !temporary) focusTarget.current = 'capsule'
        if (fits && preferred && document.activeElement === capsule.current) focusTarget.current = 'panel'
        if (fits && !preferred) focusTarget.current = 'capsule'
      }
      setWide(fits)
      if (fits) setTemporary(false)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(view)
    resize.observe(column)
    // 报刊式与蒸汽梦核式的单开／双开切换与设置变化会改变面板实际宽度（surface），必须一并
    // 观察，否则收起态下不会重新判定（报刊式票 08；蒸汽梦核式票 06）。
    if (y2k || pop || newsprint || synthwave) resize.observe(surface, { box: 'border-box' })
    return () => resize.disconnect()
  }, [active, article.guid, preferred, scroller, temporary, variantId, y2k, pop, newsprint, synthwave, zoom])

  // 票 02 四层架构的 optics 层：位移贴图必须随面板**实际尺寸**重建。
  //
  // 固定尺寸贴图会让环带在宽窄形态间各向异性变形（单开 160px / 双开 224px 的环带比例不同，
  // 角部圆角也不一样），实测表现为「胖端头、细长边」。这里用 ResizeObserver 监听面板
  // border-box，从 offsetWidth / offsetHeight 与计算后的 border-radius 重建 PNG。
  //
  // 只在 synthwave 挂；收起态面板 `visibility: hidden` 但仍有布局框，贴图尺寸因此不必在此提前算，
  // 展开时 ResizeObserver 会按实测尺寸重建。收起态下 optics 层**仍挂载**，由 juya.css 的
  // `[data-expanded='false']` 规则与面板同步隐藏 —— 它是内联写死展开尺寸的定位元素，
  // 不隐藏会整片盖住收起后的短签。
  useEffect(() => {
    if (!synthwave) {
      setRefractionMap('')
      setRefractionSize(null)
      return
    }
    const surface = panel.current
    if (!surface) return
    // 尺寸一律取**布局框**（offsetWidth/offsetHeight），不能用 getBoundingClientRect：
    // 收起态面板带 `transform: scale(0.96)`，getBoundingClientRect 会返回缩放后的绘制框，
    // 实测把 224×293 读成 215.04×295.6，于是位移贴图与 optics 层都比面板小一圈，
    // 环带整段落空。offset* 不含 transform，正是滤镜坐标空间（元素局部坐标）。
    //
    // **不做 rAF 去抖**：隐藏窗口里 rAF 会被节流甚至不推进，实测 optics 层停在挂载首帧的
    // 308px 高（面板稳定值 293），环带整段落在玻璃之外。ResizeObserver 回调本身已脱离布局
    // 阶段，同步重建不会有读写抖动；面板每次尺寸变化只多发一次 setState（同值不重渲染）。
    const rebuild = (): void => {
      const width = surface.offsetWidth
      const height = surface.offsetHeight
      if (width < 12 || height < 12) return
      const radius = Number.parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 16
      setRefractionSize((prev) =>
        prev && prev.width === width && prev.height === height && prev.radius === radius
          ? prev
          : { width, height, radius }
      )
      setRefractionMap(buildSynthwaveRefractionMap(width, height, radius, REFRACTION_BAND, REFRACTION_PLATEAU))
    }
    rebuild()
    const observer = new ResizeObserver(rebuild)
    observer.observe(surface, { box: 'border-box' })
    return () => observer.disconnect()
  }, [synthwave, variantId, expanded, widgets.clock.enabled, widgets.calendar.enabled])

  useLayoutEffect(() => {
    if (!active || !focusTarget.current) return
    const target = expanded ? collapse : capsule
    const expected = expanded ? 'panel' : 'capsule'
    if (expected === focusTarget.current) {
      // 展开后回到面板顶部：波普式、报刊式与蒸汽梦核式的单开收拢会改变面板高度，收起时的
      // 滚动位置在再展开后可能落在日期键阵中间；复位避免展开后先看到半截日历。
      if (expanded && (y2k || pop || newsprint || synthwave) && panel.current) panel.current.scrollTop = 0
      target.current?.focus({ preventScroll: true })
      focusTarget.current = null
    }
  }, [active, expanded, y2k, pop, newsprint, synthwave])

  useEffect(() => {
    if (!active || wide || !expanded) return
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setPointerFold(false)
        setTemporary(false)
      }
    }
    const dismissOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      focusTarget.current = 'capsule'
      setPointerFold(false)
      setTemporary(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [active, expanded, wide])

  const setExpanded = (value: boolean, pointer = false): void => {
    setPointerFold(folio && pointer)
    focusTarget.current = value ? 'panel' : 'capsule'
    if (wide) {
      void updateSettings({ issueWidgetExpanded: value }).catch((error: unknown) => {
        focusTarget.current = null
        console.error('[reader] 保存浮窗开合偏好失败', error)
      })
    } else {
      setTemporary(value)
    }
  }

  return (
    <>
      {/* 票 02 四层架构 —— 位移滤镜定义。
          `url(#…)` 是文档级片段引用，定义必须与浮窗 DOM 位置解耦；id 由 useId 派生，
          多 Tab 同时挂载时各自一份、互不覆盖。

          **三处必须写死，缺一不可（上一轮就死在这里）：**
          ① `filterUnits="objectBoundingBox"` —— 写 `userSpaceOnUse` 配 `width/height="100%"`
             会把滤镜区域算成空集，滤镜静默不生效（不染色、位移恒 0、截图逐字节相同）；
          ② `color-interpolation-filters="sRGB"` —— 线性 RGB 会让 128 漂移，整个背景滑动；
          ③ `feImage` 用内联 data-URL PNG —— 外部 href / DOM 引用式 href 静默失效。 */}
      {synthwave && refractionMap &&
        createPortal(
          <svg className="issue-widget-refraction-definition" aria-hidden="true" focusable="false">
            <filter
              id={refractFilterId}
              x="0"
              y="0"
              width="100%"
              height="100%"
              filterUnits="objectBoundingBox"
              primitiveUnits="userSpaceOnUse"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                href={refractionMap}
                x="0"
                y="0"
                width={refractionSize ? refractionSize.width : '100%'}
                height={refractionSize ? refractionSize.height : '100%'}
                preserveAspectRatio="none"
                result="map"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="map"
                scale={REFRACTION_SCALE}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </svg>,
          document.body
        )}
      <div
      ref={root}
      className={`issue-widget absolute top-2 z-30${folio ? ' issue-widget-folio' : ''}${y2k ? ' issue-widget-y2k' : ''}${pop ? ' issue-widget-pop' : ''}${newsprint ? ' issue-widget-newsprint' : ''}${synthwave ? ' issue-widget-synthwave' : ''}`}
      style={{ right: pop ? POP_INSET : INSET, width: WIDTH }}
      data-expanded={expanded}
      data-pointer-fold={folio && pointerFold ? true : undefined}
      data-issue-widget-variant={folio || y2k || pop || newsprint || synthwave ? variantId : undefined}
      data-clock-only={(y2k || pop || newsprint || synthwave) && clockOnly ? true : undefined}
      data-calendar-only={(pop || newsprint || synthwave) && calendarOnly ? true : undefined}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          focusTarget.current = null
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !wide || !expanded) return
        event.stopPropagation()
        setExpanded(false)
      }}
    >
      {/* 票 02 四层架构（z 序自下而上：optics 0 → tint 1 → shine 2 → content 3）。
          **optics 必须是面板的兄弟，不能是子节点**：面板自带 `isolation: isolate`，
          是独立的后景根，它的后代采样不到阅读背景（02c step1c 实测：面板子节点三种写法
          全为 0.00 CSS px，同一贴图放兄弟位置读到满值）。 */}
      {synthwave && refractionMap && refractionSize && (
        <span
          aria-hidden="true"
          className="issue-widget-optics"
          data-issue-widget-variant={variantId}
          style={{
            width: refractionSize.width,
            height: refractionSize.height,
            backdropFilter: `url(#${refractFilterId}) blur(2px) saturate(1.15)`,
            WebkitBackdropFilter: `url(#${refractFilterId}) blur(2px) saturate(1.15)`
          }}
        />
      )}
      {/* 外发光层（2026-12-10）：尺寸取面板实测布局框（与 optics 同一套测量），绝对定位在
          根节点右上角以贴合面板右缘。它是**装饰层**，不参与布局 —— 面板的 `max-height: 100%` 仍按根节点
          （height: calc(100% - 4rem)）解析；换成真 wrapper 会把这条百分比的基准变成 auto
          高度，clamp 失效、内部滚动跟着坏。三种形态下尺寸由 ResizeObserver 跟随。 */}
      {synthwave && refractionSize && (
        <span
          aria-hidden="true"
          className="issue-widget-glow"
          style={{ width: refractionSize.width, height: refractionSize.height }}
        />
      )}
      {/* 近缘亮芯：与远层同一支渐变，但要自己的模糊半径（远层 18px / 近层 4px），
          所以必须是独立元素 —— 同一父层的 filter 只能有一个半径。 */}
      {synthwave && refractionSize && (
        <span
          aria-hidden="true"
          className="issue-widget-glow-near"
          style={{ width: refractionSize.width, height: refractionSize.height }}
        />
      )}
      <div
        ref={panel}
        id={panelId}
        role="group"
        aria-label="阅读小组件"
        aria-hidden={!expanded}
        inert={!expanded}
        onTransitionEnd={(event) => {
          if (pointerFold && event.target === event.currentTarget && event.propertyName === 'opacity') {
            setPointerFold(false)
          }
        }}
        className={
          'issue-widget-panel rounded-card border border-border bg-card p-2.5 text-text' +
          // 蒸汽梦核式不挂这组工具类：面板的 box-shadow 由 juya.css 定义（暗缝 + 四边内高光 + 底缘内影），
          // 而 hover:shadow-md 在产物里排在 juya.css 之后、特异性又相同 —— 悬停时会把整套内阴影
          // 整体换成 Tailwind 的外阴影（2026-12-09 用户验收：面板悬停「内阴影变外阴影、突变」）。
          (folio || y2k || newsprint || synthwave ? '' : ' shadow-sm hover:shadow-md')
        }
      >
        {synthwave && <span aria-hidden="true" className="issue-widget-glass-surface" />}
        <div className="issue-widget-controls mb-1 flex items-center justify-between gap-2">
          {!folio && <span className="text-xs font-medium text-text-secondary">阅读小组件</span>}
          {/* 票 05：蒸汽梦核式收起键是外壳上缘的横向键，键位与键态都由 juya.css 定义；
              共享的 rounded-full hover:bg-chip 是 Tailwind 工具类，产物里排在 juya.css 之后，
              会把键面刷成中性灰，故该变体不挂它（与翻月键同一口径）。 */}
          <button ref={collapse} type="button" aria-label="收起阅读小组件" title="收起阅读小组件"
            aria-controls={panelId} aria-expanded={true}
            className={
              'grid place-items-center' + (synthwave ? ' issue-widget-collapse-synth' : ' size-7 rounded-full hover:bg-chip')
            }
            onClick={(event) => setExpanded(false, event.detail > 0)}>
            {folio ? <FoldVertical size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
          </button>
        </div>
        {widgets.clock.enabled && (
          <IssueClock settings={widgets.clock} active={active && expanded} compact={false} y2k={y2k} pop={pop} synthwave={synthwave} />
        )}
        {widgets.clock.enabled && widgets.calendar.enabled && <hr className="issue-widget-rule my-2 border-border" />}
        {widgets.calendar.enabled && (
          <IssueCalendar article={article} settings={widgets.calendar} active={active} folio={folio} y2k={y2k} pop={pop} newsprint={newsprint} synthwave={synthwave}
            onOpen={(next) => {
              if (onOpen(next) && !wide) setExpanded(false)
            }} />
        )}
      </div>
      {!expanded && (
        <button
          ref={capsule}
          type="button"
          aria-label="展开阅读小组件"
          aria-controls={panelId}
          aria-describedby={widgets.clock.enabled ? clockId : undefined}
          aria-expanded={false}
          title={capsuleTitle}
          className={
            'issue-widget-capsule pointer-events-auto ml-auto flex h-8 items-center gap-2 rounded-full border border-border bg-card px-2.5 text-xs tabular-nums text-text' +
            (folio || y2k || newsprint || synthwave ? '' : ' shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none')
          }
          onClick={(event) => setExpanded(true, event.detail > 0)}
        >
          {widgets.clock.enabled && (
            <span id={clockId}><IssueClock settings={widgets.clock} active={active} compact y2k={y2k} /></span>
          )}
          {folio ? (
            <>
              {!widgets.clock.enabled && <CalendarDays size={16} aria-hidden="true" />}
              <ChevronDown size={16} aria-hidden="true" />
            </>
          ) : newsprint ? (
            // 90 年代报刊式（票 07）：短签反映已开启的内容——双开是时分（上面的 compact
            // 时钟读数）加小月历符号，单开时钟只留读数，单开日历只留符号；符号纯装饰。
            widgets.calendar.enabled && <CalendarDays size={16} aria-hidden="true" />
          ) : synthwave ? (
            // 蒸汽梦核式（票 06）：短签沿用同一片玻璃——双开是时分（上面的 compact 读数）
            // 加小月历符号，单开时钟只留读数，单开日历只留符号，与报刊式同一条语义。
            widgets.calendar.enabled && <CalendarDays size={16} aria-hidden="true" />
          ) : y2k || pop ? (
            // 波普式的票根在只开日历时换成日历符号（DESIGN.md「波普艺术式 · pop」的
            // 「收起与单开」）；千禧网页式本就是这个行为，两者共用同一条分支。
            !widgets.clock.enabled && <CalendarDays size={16} aria-hidden="true" />
          ) : <Ellipsis size={16} aria-hidden="true" />}
        </button>
      )}
      </div>
    </>
  )
}
