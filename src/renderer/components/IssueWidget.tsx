import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronDown, ChevronUp, Ellipsis, FoldVertical, Minus } from 'lucide-react'
import type { Article, ReadingWidgetSettings } from '../../shared/types'
import type { JuyaStyleVariantId } from '../juya/juyaStyles'
import { useAppStore } from '../stores/useAppStore'
import { IssueCalendar } from './IssueCalendar'
import { WabiPaper, WabiRubbing } from './WabiPaper'
import { IssueClock } from './IssueClock'
import { EditorialCalendar } from './EditorialCalendar'
import { EditorialClock } from './EditorialClock'
import { EditorialCalendarMark } from './EditorialEngraving'
import {
  REFRACTION_BAND,
  REFRACTION_PLATEAU,
  REFRACTION_SCALE,
  buildSynthwaveRefractionMap,
  refractionFilterId
} from './issueWidgetRefraction'

const WIDTH = 224
const EDITORIAL_WIDTH = 224
const WABI_CLOCK_WIDTHS = {
  zone: 210,
  caption: 192,
  plain: 166
} as const
/** 共享版心基准：`juya.css` 基础 `.juya-issue { max-width: 760px }` 是八风格共用的正文列宽。
 *
 *  **与 juya.css 耦合，改一处必须同步改另一处。** 浮窗判宽只看这条共享正文列；
 *  风格在正文列之外自己加宽的装饰纸边不参与留白计算，否则宽窗下各风格会得到不同的边界。 */
const SHARED_COLUMN_WIDTH = 760
/** 与 juya.css 中 Editorial 面板的 190ms 收起时长保持同步。 */
const EDITORIAL_FOLD_MS = 190
/** 展开最长层（日历 100ms 延迟 + 140ms）结束后清掉临时动效标记。 */
const EDITORIAL_OPEN_MS = 270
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

function wabiClockWidth(clock: ReadingWidgetSettings['clock']): number {
  if (clock.showZone) return WABI_CLOCK_WIDTHS.zone
  if (clock.showSeconds || clock.hourCycle === '12h') return WABI_CLOCK_WIDTHS.caption
  return WABI_CLOCK_WIDTHS.plain
}

/** 走「外壳随内容收拢」的两个变体各需要哪些单开属性。
 *
 *  千禧网页式只有单开时钟的收拢规则（`[data-clock-only]`），波普式两种单开都收拢
 *  （票 03）。属性按变体分别赋值，避免某个风格拿到本不属于它的形态标识。 */
const styleVariants: Record<'folio' | 'y2k' | 'pop' | 'newsprint90s' | 'synthwave' | 'nocturne', readonly JuyaStyleVariantId[]> = {
  folio: ['folio-light', 'folio-dark'],
  y2k: ['y2k-light', 'y2k-dark'],
  pop: ['pop-light', 'pop-dark'],
  newsprint90s: ['newsprint90s-light', 'newsprint90s-dark'],
  synthwave: ['synthwave-light', 'synthwave-dark'],
  nocturne: ['nocturne-light', 'nocturne-dark']
}
type StyleId = keyof typeof styleVariants
const wabiIds: readonly JuyaStyleVariantId[] = ['wabi-light', 'wabi-dark']
const editorialIds: readonly JuyaStyleVariantId[] = ['editorial-light', 'editorial-dark']
const collapsibleIds: readonly JuyaStyleVariantId[] = [
  'editorial-light',
  'editorial-dark',
  'y2k-light',
  'y2k-dark',
  'pop-light',
  'pop-dark',
  'newsprint90s-light',
  'newsprint90s-dark',
  'synthwave-light',
  'synthwave-dark',
  'nocturne-light',
  'nocturne-dark'
]
const singleOpenCalendarIds: readonly JuyaStyleVariantId[] = [
  ...wabiIds,
  'editorial-light',
  'editorial-dark',
  'pop-light',
  'pop-dark',
  'newsprint90s-light',
  'newsprint90s-dark',
  'synthwave-light',
  'synthwave-dark',
  'nocturne-light',
  'nocturne-dark'
]
const variantClass: Record<StyleId | 'nocturneLight', string> = {
  folio: 'issue-widget-folio',
  y2k: 'issue-widget-y2k',
  pop: 'issue-widget-pop',
  newsprint90s: 'issue-widget-newsprint',
  synthwave: 'issue-widget-synthwave',
  nocturne: 'issue-widget-nocturne',
  nocturneLight: 'issue-widget-nocturne-light'
}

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
  const [editorialMotion, setEditorialMotion] = useState<'opening' | 'closing' | null>(null)
  const panelId = useId()
  const clockId = useId()
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const capsule = useRef<HTMLButtonElement>(null)
  const collapse = useRef<HTMLButtonElement>(null)
  const fold = useRef<HTMLButtonElement>(null)
  const focusTarget = useRef<'panel' | 'capsule' | null>(null)
  const issueSwitchPointer = useRef(false)
  // 票 02 四层架构：optics 层的位移贴图与几何随面板实测尺寸重建。
  const [refractionMap, setRefractionMap] = useState('')
  const [refractionSize, setRefractionSize] = useState<{ width: number; height: number; radius: number } | null>(null)
  const [calmMotion, setCalmMotion] = useState(false)
  const rawId = useId()
  const refractFilterId = useMemo(() => refractionFilterId(rawId), [rawId])
  const expanded = wide ? preferred : temporary
  const previousExpanded = useRef(expanded)
  const styles = (Object.keys(styleVariants) as StyleId[]).filter((style) =>
    variantId !== undefined && styleVariants[style].includes(variantId)
  )
  const folio = styles.includes('folio')
  const y2k = styles.includes('y2k')
  const pop = styles.includes('pop')
  // 90 年代报刊式（票 02）：钩子可选且默认关闭 —— 只有实际生效的报刊式变体才追加专属类与
  // 变体标识；其余七种风格与通用阅读（variantId 为 undefined）拿不到任何报刊式样式。
  const newsprint = styles.includes('newsprint90s')
  const synthwave = styles.includes('synthwave')
  const nocturne = styles.includes('nocturne')
  const wabi = variantId !== undefined && wabiIds.includes(variantId)
  const editorial = variantId !== undefined && editorialIds.includes(variantId)
  const editorialOpening = editorial && expanded && editorialMotion === 'opening'
  const capsulePointerAvailable = !expanded || editorialOpening
  const capsuleSemanticAvailable = !expanded
  const collapsible = variantId !== undefined && collapsibleIds.includes(variantId)
  const customShadow = wabi || folio || y2k || newsprint || synthwave || nocturne
  // 单开：外壳随内容收拢，但票根头留着（读作同一张票被撕短）。
  const clockOnly = widgets.clock.enabled && !widgets.calendar.enabled
  const calendarOnly = !widgets.clock.enabled && widgets.calendar.enabled
  const widgetWidth = editorial
    ? EDITORIAL_WIDTH
    : wabi && clockOnly
      ? wabiClockWidth(widgets.clock)
      : WIDTH
  let capsuleTitle = (wabi || folio || y2k || pop || editorial) && !widgets.clock.enabled ? '展开期号日历' : '展开阅读小组件'
  // 千禧网页式、蒸汽梦核式与暗夜精修式：短签按已开启的内容收窄，悬停标题跟着说明展开后能看到什么；
  // 可访问名称仍走 aria-label「展开阅读小组件」，只有 title 随形态变化。
  if (y2k || synthwave || nocturne || editorial) {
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
    const stage = view.closest<HTMLElement>('.reading-stage')
    if (editorial && !stage) return
    const tool = wabi ? stage?.parentElement?.querySelector<HTMLElement>(':scope > .reader-back-to-top') : null
    const measure = (): void => {
      if (!column.isConnected) return
      const paper = column.getBoundingClientRect()
      // Editorial 的纸面（`.jyedit .juya-issue { max-width: 860px }`）比共享版心每侧多出 50px，
      // 那圈纸边是装饰外扩：判宽时归一化回共享正文列，Editorial 才与其余风格共用同一条展开/收起边界。
      const decorativeOverhang = editorial
        ? Math.max(0, paper.width - SHARED_COLUMN_WIDTH * zoom) / 2
        : 0
      const room = view.getBoundingClientRect().right - paper.right + decorativeOverhang
      if (editorial) {
        root.current?.style.setProperty('--reading-stage-height', `${stage!.getBoundingClientRect().height}px`)
      }
      if (wabi && stage && root.current) {
        // 回顶键隐藏时有位移。取同一阅读标签内的布局位置，预留纸边与焦点间距。
        const top = root.current.getBoundingClientRect().top
        const bottom = tool?.offsetParent
          ? tool.offsetParent.getBoundingClientRect().top + tool.offsetTop
          : stage.getBoundingClientRect().bottom
        root.current.style.setProperty('--wabi-panel-max-height', Math.max(0, bottom - top - 8) + 'px')
      }
      // The collapsed panel still has a layout box. Its transition scales only the painted box.
      // 千禧网页式、波普式、90 年代报刊式与蒸汽梦核式的面板都会随单开收拢，实测宽度必须同口径
      // 纳入判断（报刊式三种形态：双开 224 / 单开日历 196 / 单开时钟随内容，票 08；
      // 蒸汽梦核式双开 224 / 单开日历 194 / 单开时钟随内容，票 06）；
      // 其余变体仍按共享常量判宽，保持原有行为。
      const panelWidth = collapsible || wabi ? surface.offsetWidth : WIDTH
      const fits = room >= panelWidth + (pop ? POP_INSET : INSET) + GUTTER
      if (nocturne) root.current?.style.setProperty('--nocturne-surface-height', `${surface.offsetHeight}px`)
      // 内缩量与下方根节点 style 的 `right` 必须是同一个值：这里判宽、那里定位，
      // 两处不同步会让判定结果与实际位置错开一格硬影的宽度。见 POP_INSET 的注释。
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
    if (tool) resize.observe(tool)
    resize.observe(view)
    resize.observe(column)
    // 报刊式与蒸汽梦核式的单开／双开切换与设置变化会改变面板实际宽度（surface），必须一并
    // 观察，否则收起态下不会重新判定（报刊式票 08；蒸汽梦核式票 06）。
    if (collapsible || wabi) resize.observe(surface, { box: 'border-box' })
    return () => {
      resize.disconnect()
      if (nocturne) root.current?.style.removeProperty('--nocturne-surface-height')
      if (editorial) root.current?.style.removeProperty('--reading-stage-height')
      if (wabi) root.current?.style.removeProperty('--wabi-panel-max-height')
    }
  }, [active, article.guid, preferred, scroller, temporary, variantId, collapsible, pop, nocturne, zoom, editorial, wabi, widgets.clock.enabled, widgets.calendar.enabled])

  useLayoutEffect(() => {
    const surface = panel.current
    if (!wabi || !expanded || !surface) return
    surface.scrollTop = 0
    let timer: number
    const clear = (): void => surface.removeAttribute('data-scrolling')
    const mark = (): void => {
      surface.toggleAttribute('data-scrolling', true)
      window.clearTimeout(timer)
      timer = window.setTimeout(clear, 550)
    }
    surface.addEventListener('scroll', mark)
    return () => {
      surface.removeEventListener('scroll', mark)
      window.clearTimeout(timer)
      clear()
    }
  }, [wabi, expanded])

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
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const subscribe = (event: MediaQueryListEvent): void => setCalmMotion(event.matches)
    setCalmMotion(media.matches)
    media.addEventListener('change', subscribe)
    return () => media.removeEventListener('change', subscribe)
  }, [])

  useEffect(() => {
    const skyRoot = panel.current?.closest<HTMLElement>('.issue-widget-nocturne')
    if (!skyRoot) return
    skyRoot.style.setProperty('--nocturne-sky-dx', '0px')
    skyRoot.style.setProperty('--nocturne-sky-dy', '0px')
  }, [calmMotion, expanded, active])

  // 指针视差只写 CSS 变量：pointermove 不再 setState，避免每次移动都重渲染整棵浮窗与时钟/日历。
  useEffect(() => {
    if (!nocturne || !active || calmMotion) return
    const surface = panel.current
    if (!surface) return
    let live = expanded
    const skyRoot = surface.closest<HTMLElement>('.issue-widget-nocturne')
    if (skyRoot) {
      for (const name of ['--nocturne-sky-dx', '--nocturne-sky-dy']) {
        try {
          CSS.registerProperty({ name, syntax: '<length>', inherits: true, initialValue: '0px' })
        } catch {
          if (!CSS.supports('background', `radial-gradient(calc(1px + var(${name})) 1px at 1px 1px, red, transparent)`)) return
        }
      }
      skyRoot.style.setProperty('--nocturne-sky-dx', '0px')
      skyRoot.style.setProperty('--nocturne-sky-dy', '0px')
    }
    const setOffset = (x: number, y: number): void => {
      skyRoot?.style.setProperty('--nocturne-sky-dx', `${x.toFixed(1)}px`)
      skyRoot?.style.setProperty('--nocturne-sky-dy', `${y.toFixed(1)}px`)
    }
    const track = (event: PointerEvent): void => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setOffset(0, 0)
        return
      }
      if (!live || (event.target instanceof Node && !surface.contains(event.target))) {
        if (live) setOffset(0, 0)
        return
      }
      const box = surface.getBoundingClientRect()
      if (!box.width || !box.height) return
      setOffset(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2)
    }
    const follow = (): void => {
      live = expanded
      setOffset(0, 0)
    }
    follow()
    surface.addEventListener('pointermove', track)
    surface.addEventListener('pointerleave', follow)
    return () => {
      surface.removeEventListener('pointermove', track)
      surface.removeEventListener('pointerleave', follow)
    }
  }, [nocturne, active, calmMotion, expanded, article.guid])

  // 尺寸必须在**提交阶段同步重建**，并随 `active` 重跑：隐藏标签是 `display: none`，在隐藏
  // 期间改形态只能保留旧尺寸；回到阅读标签的那一次提交里若还等 ResizeObserver 回调再改，
  // 首帧就按旧宽绘制（实测面板 160、三层 224，左缘多出 64px）。rebuild 直接读 offset*，
  // 放在 layout 阶段即可在绘制前拿到真实布局宽；隐藏态宽度读 0，由下方 `width < 12` 提前返回。
  useLayoutEffect(() => {
    if (!synthwave) {
      setRefractionMap('')
      setRefractionSize(null)
      return
    }
    if (!active) return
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
  }, [synthwave, active, variantId, expanded, widgets.clock.enabled, widgets.calendar.enabled])

  // Editorial 的胶囊现在始终挂载以便指针淡出；展开后把焦点从已隐藏的胶囊移走，
  // 避免焦点停在被 aria-hidden / inert 的入口上。
  useLayoutEffect(() => {
    if (!editorial || !expanded) return
    if (document.activeElement === capsule.current) capsule.current?.blur()
  }, [editorial, expanded])

  useLayoutEffect(() => {
    if (!active || !focusTarget.current) return
    if (editorial && panel.current?.contains(document.activeElement)) {
      ;(document.activeElement as HTMLElement).blur()
    }
    const target = expanded ? collapse : capsule
    const expected = expanded ? 'panel' : 'capsule'
    if (expected === focusTarget.current) {
      // 展开后回到面板顶部：波普式、报刊式与蒸汽梦核式的单开收拢会改变面板高度，收起时的
      // 滚动位置在再展开后可能落在日期键阵中间；复位避免展开后先看到半截日历。
      if (expanded && collapsible && panel.current) panel.current.scrollTop = 0
      if ((nocturne || wabi) && !expanded && document.activeElement !== capsule.current) {
        capsule.current?.toggleAttribute('data-pointer-focus', pointerFold)
      }
      target.current?.focus({ preventScroll: true })
      if (editorial) {
        if (expected === 'panel') fold.current?.focus({ preventScroll: true })
        else if (!pointerFold) capsule.current?.focus({ preventScroll: true })
      }
      focusTarget.current = null
    }
  }, [active, expanded, collapsible, nocturne, wabi, pointerFold, editorial])

  useLayoutEffect(() => {
    if (!editorial || !expanded || !panel.current) return
    panel.current.scrollLeft = 0
    panel.current.querySelector<HTMLElement>('.issue-widget-editorial-content-body')!.scrollTop = 0
  }, [editorial, expanded])

  useEffect(() => {
    if (!active || wide || !expanded) return
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        if (editorial) {
          const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
          focusTarget.current = null
          setPointerFold(!reduceMotion)
          setEditorialMotion(reduceMotion ? null : 'closing')
        } else {
          setPointerFold(nocturne)
        }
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
  }, [active, expanded, wide, nocturne, editorial])

  useEffect(() => {
    if (!editorial || !pointerFold || expanded) return
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : EDITORIAL_FOLD_MS + 20
    const timer = window.setTimeout(() => setPointerFold(false), delay)
    return () => window.clearTimeout(timer)
  }, [editorial, expanded, pointerFold])

  useEffect(() => {
    if (!editorial || !editorialMotion) return
    const delay = editorialMotion === 'opening' ? EDITORIAL_OPEN_MS : EDITORIAL_FOLD_MS + 30
    const timer = window.setTimeout(() => setEditorialMotion(null), delay)
    return () => window.clearTimeout(timer)
  }, [editorial, editorialMotion])

  useEffect(() => {
    if (editorial && calmMotion) {
      setEditorialMotion(null)
      setPointerFold(false)
    }
  }, [editorial, calmMotion])

  useLayoutEffect(() => {
    if (!editorial) {
      previousExpanded.current = expanded
      return
    }
    if (editorialMotion !== null && previousExpanded.current !== expanded) {
      const target = editorialMotion === 'opening'
      if (expanded !== target) setEditorialMotion(null)
    }
    previousExpanded.current = expanded
  }, [editorial, expanded, editorialMotion])

  const setExpanded = (value: boolean, pointer = false): void => {
    const pointerDriven = (folio || nocturne || editorial || wabi) && pointer
    const reduceMotion = editorial && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setPointerFold(editorial ? !value && pointerDriven && !reduceMotion : pointerDriven)
    if (editorial) {
      setEditorialMotion(pointerDriven && !reduceMotion ? (value ? 'opening' : 'closing') : null)
    }
    focusTarget.current = value ? (editorial && pointer ? null : 'panel') : 'capsule'
    if (wide) {
      void updateSettings({ issueWidgetExpanded: value }).catch((error: unknown) => {
        focusTarget.current = null
        if (editorial) {
          setPointerFold(false)
          setEditorialMotion(null)
        }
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
      className={`issue-widget absolute top-2 z-30${styles.map((style) => ` ${variantClass[style]}`).join('')}${editorial ? ' issue-widget-editorial' : ''}${variantId === 'nocturne-light' ? ` ${variantClass.nocturneLight}` : ''}`}
      style={{ right: pop ? POP_INSET : INSET, width: widgetWidth }}
      data-expanded={expanded}
      data-layout={editorial ? (temporary ? 'temporary' : expanded ? 'wide' : 'capsule') : undefined}
      data-pointer-fold={(folio || nocturne || editorial) && pointerFold ? true : undefined}
      data-editorial-motion={editorial && editorialMotion ? editorialMotion : undefined}
      data-issue-widget-variant={folio || y2k || pop || newsprint || synthwave || nocturne || editorial || wabi ? variantId : undefined}
      data-active={nocturne ? active : undefined}
      data-sky={nocturne ? (calmMotion ? 'still' : 'animated') : undefined}
      data-clock-only={(collapsible || wabi) && clockOnly ? true : undefined}
      data-calendar-only={(variantId !== undefined && singleOpenCalendarIds.includes(variantId) && calendarOnly) ? true : undefined}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
          focusTarget.current = null
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || (wabi && event.defaultPrevented) || !wide || !expanded) return
        event.stopPropagation()
        setExpanded(false)
      }}
    >
      {wabi && <WabiPaper dark={variantId === 'wabi-dark'} mini={!expanded} />}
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
        // 指针收起保留纸面尺寸播放退场，收起后隐藏的纸框不能继续承托焦点或日历的滚动位置。
        inert={!expanded}
        onTransitionEnd={(event) => {
          if (pointerFold && event.target === event.currentTarget && event.propertyName === (nocturne ? 'clip-path' : 'opacity')) {
            setPointerFold(false)
          }
        }}
        className={
          editorial
            ? 'issue-widget-panel text-text'
            : 'issue-widget-panel rounded-card border border-border p-2.5 text-text' +
              (nocturne ? '' : ' bg-card') +
              // 蒸汽梦核式不挂这组工具类：面板的 box-shadow 由 juya.css 定义（暗缝 + 四边内高光 + 底缘内影），
              // 而 hover:shadow-md 在产物里排在 juya.css 之后、特异性又相同 —— 悬停时会把整套内阴影
              // 整体换成 Tailwind 的外阴影（2026-12-09 用户验收：面板悬停「内阴影变外阴影、突变」）。
              (customShadow ? '' : ' shadow-sm hover:shadow-md')
        }
      >
        {nocturne && (
          <span aria-hidden="true" className="issue-widget-sky">
            <span className="issue-widget-stars" />
            {!calmMotion && <span className="issue-widget-parallax" />}
          </span>
        )}
        {synthwave && <span aria-hidden="true" className="issue-widget-glass-surface" />}
        {editorial
          ? <div className="issue-widget-editorial-sheet">
              <span aria-hidden="true" className="issue-widget-editorial-rules" />
              <button ref={fold} className="issue-widget-editorial-fold" type="button"
                aria-label="收起阅读小组件" aria-controls={panelId} aria-expanded={true}
                tabIndex={0}
                onClick={event => setExpanded(false, event.detail > 0)}>
                <span aria-hidden="true" />
              </button>
              <div className="issue-widget-editorial-content-body"
                onClickCapture={(event) => { issueSwitchPointer.current = event.detail > 0 }}>
                {widgets.clock.enabled && <EditorialClock settings={widgets.clock} active={active && expanded} />}
                {widgets.clock.enabled && widgets.calendar.enabled && <div className="issue-widget-editorial-divider" aria-hidden="true" />}
                {widgets.calendar.enabled && <EditorialCalendar article={article} settings={widgets.calendar} active={active} onOpen={(next) => {
                  const pointer = issueSwitchPointer.current
                  issueSwitchPointer.current = false
                  const opened = onOpen(next)
                  if (opened && !wide) setExpanded(false, pointer)
                  return opened
                }} />}
              </div>
              <span className="issue-widget-editorial-end" aria-hidden="true" />
            </div>
          : <>
        <div className={`issue-widget-controls mb-1 flex items-center gap-2 ${nocturne ? 'justify-end' : 'justify-between'}`}>
          {!folio && !nocturne && !wabi && <span className="text-xs font-medium text-text-secondary">阅读小组件</span>}
          {/* 票 05：蒸汽梦核式收起键是外壳上缘的横向键，键位与键态都由 juya.css 定义；
              共享的 rounded-full hover:bg-chip 是 Tailwind 工具类，产物里排在 juya.css 之后，
              会把键面刷成中性灰，故该变体不挂它（与翻月键同一口径）。 */}
          <button ref={collapse} type="button" aria-label="收起阅读小组件" title="收起阅读小组件"
            aria-controls={panelId} aria-expanded={true}
            className={
              'grid place-items-center' + (synthwave ? ' issue-widget-collapse-synth' : nocturne ? ' issue-widget-collapse-nocturne' : ' size-7 rounded-full hover:bg-chip')
            }
            onClick={(event) => setExpanded(false, event.detail > 0)}>
            {wabi ? <ChevronUp size={15} aria-hidden="true" /> :
              folio ? <FoldVertical size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
          </button>
        </div>
        {widgets.clock.enabled && (
          <IssueClock settings={widgets.clock} active={active && expanded} compact={false} y2k={y2k} pop={pop} synthwave={synthwave} nocturne={nocturne} wabi={wabi} />
        )}
        {wabi && widgets.calendar.enabled && <WabiRubbing />}
        {!wabi && widgets.clock.enabled && widgets.calendar.enabled && (
          <hr className="issue-widget-rule my-2 border-border" />
        )}
        {widgets.calendar.enabled && (
          <IssueCalendar wabi={wabi} article={article} settings={widgets.calendar} active={active} folio={folio} y2k={y2k} pop={pop} newsprint={newsprint} synthwave={synthwave} nocturne={nocturne}
            onOpen={(next) => {
              if (onOpen(next) && !wide) setExpanded(false)
            }} />
        )}
          </>}
      </div>
      {(!expanded || nocturne || editorial || wabi) && (
        <span className={nocturne ? 'issue-widget-capsule-wrap' : editorial ? 'issue-widget-editorial-capsule-wrap' : undefined}
          inert={!capsulePointerAvailable}
          aria-hidden={!capsuleSemanticAvailable || undefined}>
          {nocturne && <span aria-hidden="true" className="issue-widget-capsule-sky" />}
          <button
            ref={capsule}
            onBlur={nocturne || wabi ? event => event.currentTarget.removeAttribute('data-pointer-focus') : undefined}
            onKeyDown={nocturne || wabi ? event => event.currentTarget.removeAttribute('data-pointer-focus') : undefined}
            type="button"
            aria-label="展开阅读小组件"
            aria-controls={panelId}
            aria-describedby={widgets.clock.enabled ? clockId : undefined}
            aria-expanded={editorial ? expanded : false}
            tabIndex={editorial && !capsuleSemanticAvailable ? -1 : undefined}
            title={capsuleTitle}
            className={
              editorial
                ? 'issue-widget-capsule issue-widget-editorial-capsule'
                : 'issue-widget-capsule pointer-events-auto ml-auto flex h-8 items-center gap-2 border border-border bg-card text-xs tabular-nums text-text rounded-full px-2.5' +
                  (customShadow ? '' : ' shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none')
            }
            onPointerMove={nocturne && active && !expanded ? (event) => {
              if (event.pointerType === 'touch' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
              const button = event.currentTarget
              const box = button.getBoundingClientRect()
              button.style.setProperty('--glint-x', `${((event.clientX - box.left) / box.width - 0.5) * 50}%`)
              button.style.setProperty('--glint-y', `${((event.clientY - box.top) / box.height - 0.5) * 50}%`)
            } : undefined}
            onClick={(event) => setExpanded(!expanded, event.detail > 0)}
          >
            {editorial ? (
              <>
                <i className="issue-widget-editorial-capsule-line" aria-hidden="true" />
                {widgets.clock.enabled && (
                  <span id={clockId} className="issue-widget-editorial-capsule-clock">
                    <EditorialClock settings={widgets.clock} active={active} compact
                      showCapsuleSlash={widgets.calendar.enabled}
                      showCapsuleStar={!widgets.calendar.enabled} />
                  </span>
                )}
                {widgets.calendar.enabled && (
                  <EditorialCalendarMark className="issue-widget-editorial-calendar-mark" />
                )}
                <i className="issue-widget-editorial-capsule-corner" aria-hidden="true" />
              </>
            ) : (
              <>
                {nocturne && <span className="issue-widget-capsule-rim" aria-hidden="true" />}
                {widgets.clock.enabled && (
                  <span id={clockId}><IssueClock settings={widgets.clock} active={active && !expanded} compact y2k={y2k} wabi={wabi} /></span>
                )}
                {folio ? (
            <>
              {!widgets.clock.enabled && <CalendarDays size={16} aria-hidden="true" />}
              <ChevronDown size={16} aria-hidden="true" />
            </>
            ) : wabi ? (
              widgets.calendar.enabled && (
                <>
                  {calendarOnly && <WabiRubbing />}
                  <svg className="calcut" width="16" height="16" viewBox="0 0 22 22" aria-hidden="true">
                    <path d="M2 4.7 19.9 4l-.3 15.2-17.1.4ZM2.6 9.1 19.9 9M6.8 2l-.1 4.5M15.4 1.8l.3 4.3"
                      stroke="currentColor" fill="none" strokeWidth="1.7" />
                    <path d="M2.8 5.2 19 4.9 19.3 8 2.6 8.3Z" fill="var(--slip-clay)" />
                    <path stroke="currentColor" strokeWidth="2" strokeDasharray="2 2" d="M6 12.2h10m-10 3.6h6" />
                  </svg>
                </>
              )
            ) : newsprint ? (
              // 90 年代报刊式（票 07）：短签反映已开启的内容——双开是时分（上面的 compact
              // 时钟读数）加小月历符号，单开时钟只留读数，单开日历只留符号；符号纯装饰。
              widgets.calendar.enabled && <CalendarDays size={16} aria-hidden="true" />
            ) : newsprint || synthwave || nocturne ? (
              // 蒸汽梦核式（票 06）：短签沿用同一片玻璃——双开是时分（上面的 compact 读数）
              // 加小月历符号，单开时钟只留读数，单开日历只留符号，与报刊式同一条语义。
              widgets.calendar.enabled && <CalendarDays size={16} aria-hidden="true" />
            ) : y2k || pop ? (
              // 波普式的票根在只开日历时换成日历符号（DESIGN.md「波普艺术式 · pop」的
              // 「收起与单开」）；千禧网页式本就是这个行为，两者共用同一条分支。
              !widgets.clock.enabled && <CalendarDays size={16} aria-hidden="true" />
            ) : <Ellipsis size={16} aria-hidden="true" />}
              </>
            )}
          </button>
        </span>
      )}
      </div>
    </>
  )
}
