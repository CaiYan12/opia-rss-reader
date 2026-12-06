import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { CalendarDays, ChevronDown, Ellipsis, FoldVertical, Minus } from 'lucide-react'
import type { Article, ReadingWidgetSettings } from '../../shared/types'
import type { JuyaStyleVariantId } from '../juya/juyaStyles'
import { useAppStore } from '../stores/useAppStore'
import { IssueCalendar } from './IssueCalendar'
import { IssueClock } from './IssueClock'

const WIDTH = 224
const INSET = 12
const GUTTER = 16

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
  const expanded = wide ? preferred : temporary
  const folio = variantId === 'folio-light' || variantId === 'folio-dark'
  const y2k = variantId === 'y2k-light' || variantId === 'y2k-dark'
  const pop = variantId === 'pop-light' || variantId === 'pop-dark'
  let capsuleTitle = (folio || y2k) && !widgets.clock.enabled ? '展开期号日历' : '展开阅读小组件'
  if (y2k && widgets.clock.enabled) {
    capsuleTitle = widgets.calendar.enabled ? '展开本地时钟和期号日历' : '展开本地时钟'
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
      const panelWidth = y2k ? surface.offsetWidth : WIDTH
      const fits = room >= panelWidth + INSET + GUTTER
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
    if (y2k) resize.observe(surface, { box: 'border-box' })
    return () => resize.disconnect()
  }, [active, article.guid, preferred, scroller, temporary, variantId, y2k, zoom])

  useLayoutEffect(() => {
    if (!active || !focusTarget.current) return
    const target = expanded ? collapse : capsule
    if ((expanded ? 'panel' : 'capsule') === focusTarget.current) {
      if (y2k && expanded && panel.current) panel.current.scrollTop = 0
      target.current?.focus({ preventScroll: true })
      focusTarget.current = null
    }
  }, [active, expanded, y2k])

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
    <div
      ref={root}
      className={`issue-widget absolute top-2 z-30${folio ? ' issue-widget-folio' : ''}${y2k ? ' issue-widget-y2k' : ''}${pop ? ' issue-widget-pop' : ''}`}
      style={{ right: INSET, width: WIDTH }}
      data-expanded={expanded}
      data-pointer-fold={folio && pointerFold ? true : undefined}
      data-issue-widget-variant={folio || y2k || pop ? variantId : undefined}
      data-clock-only={y2k && widgets.clock.enabled && !widgets.calendar.enabled ? true : undefined}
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
          (folio || y2k ? '' : ' shadow-sm hover:shadow-md')
        }
      >
        <div className="issue-widget-controls mb-1 flex items-center justify-between gap-2">
          {!folio && <span className="text-xs font-medium text-text-secondary">阅读小组件</span>}
          <button ref={collapse} type="button" aria-label="收起阅读小组件" title="收起阅读小组件"
            aria-controls={panelId} aria-expanded={true}
            className="grid size-7 place-items-center rounded-full hover:bg-chip" onClick={(event) => setExpanded(false, event.detail > 0)}>
            {folio ? <FoldVertical size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
          </button>
        </div>
        {widgets.clock.enabled && (
          <IssueClock settings={widgets.clock} active={active && expanded} compact={false} y2k={y2k} />
        )}
        {widgets.clock.enabled && widgets.calendar.enabled && <hr className="issue-widget-rule my-2 border-border" />}
        {widgets.calendar.enabled && (
          <IssueCalendar article={article} settings={widgets.calendar} active={active} folio={folio} y2k={y2k} pop={pop}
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
            (folio || y2k ? '' : ' shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none')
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
          ) : y2k ? (
            !widgets.clock.enabled && <CalendarDays size={16} aria-hidden="true" />
          ) : <Ellipsis size={16} aria-hidden="true" />}
        </button>
      )}
    </div>
  )
}
