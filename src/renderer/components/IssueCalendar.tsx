import { WabiMonth, wabiMonthNames } from './WabiMonth'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { JUYA_SOURCE_ID, type Article, type ReadingWidgetSettings } from '../../shared/types'
import { calendarMonth, issueDateKey, issueDates, localDateKey, monthOfDate } from '../juya/issueCalendar'
import { useAppStore } from '../stores/useAppStore'

function DayStamp({ day }: { day: number }): JSX.Element {
  let seed = day * 117
  const seededRandom = (): number => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  return (
    <svg className="issue-calendar-day-stamp" viewBox="0 0 28 26" aria-hidden="true">
      <path
        d="M2 5.7Q5 1 12 1.7C22 .6 27 5.2 26.7 12.5L26 18Q25.2 24.5 16.4 24.7C10.1 25.4 2.4 22.2 1.7 16.6L1 10Z"
        fill="var(--wash)"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M3.8 7.3Q8 1.7 16.3 3.6M21 4Q26 7 25.2 11M24.4 17Q24 23.7 14 23M8 22Q2.8 20 2.9 12"
        fill="none"
        stroke="currentColor"
        strokeWidth=".7"
      />
      {Array.from({ length: 30 }, (_, i) => {
        const a = seededRandom() * 6.28
        return (
          <circle
            key={i}
            cx={14 + Math.cos(a) * 12}
            cy={13 + Math.sin(a) * 11}
            r={seededRandom() * 0.76}
            fill={i % 2 ? 'var(--slip-paper)' : 'currentColor'}
            opacity=".78"
          />
        )
      })}
    </svg>
  )
}

function TodayLeaf(): JSX.Element {
  return (
    <svg className="issue-calendar-day-leaf" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M1 11Q5 7 3 7Q3 3 11 1C10 7 8 9 4 8L1 11Z"
        stroke="var(--slip-paper)"
        strokeWidth="2.1"
        paintOrder="stroke"
        fill="currentColor"
      />
      <path d="M1 11 8 5" stroke="currentColor" />
    </svg>
  )
}

export function IssueCalendar({ article, settings, active, folio, y2k, pop = false, newsprint = false, synthwave = false, nocturne = false, wabi = false, onOpen }: {
  article: Article
  settings: ReadingWidgetSettings['calendar']
  active: boolean
  folio: boolean
  y2k: boolean
  pop?: boolean
  newsprint?: boolean
  synthwave?: boolean
  nocturne?: boolean
  wabi?: boolean
  onOpen: (article: Article) => void
}): JSX.Element {
  const articles = useAppStore((state) => state.articles[JUYA_SOURCE_ID])
  const currentDate = issueDateKey(article)
  const [entryDate] = useState(currentDate)
  const [today, setToday] = useState(() => localDateKey(new Date()))
  const [browsedMonth, setBrowsedMonth] = useState<number | null>(null)
  const [slide, setSlide] = useState(0)
  const issues = useMemo(() => {
    const dates = issueDates(articles ?? [])
    // 仍打开的期号可能已在缓存清理时移除。
    if (currentDate && !dates.has(currentDate)) dates.set(currentDate, article)
    return dates
  }, [articles, article, currentDate])

  useEffect(() => {
    if (!active) return
    let timer: number | undefined
    const update = (): void => {
      window.clearTimeout(timer)
      const now = new Date()
      setToday(localDateKey(now))
      const midnight = new Date(now)
      midnight.setHours(24, 0, 0, 0)
      timer = window.setTimeout(update, midnight.getTime() - now.getTime())
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [active])

  const todayMonth = monthOfDate(today)
  const initial = settings.initialMonth === 'issue' && entryDate ? monthOfDate(entryDate) : todayMonth
  const month = calendarMonth(browsedMonth ?? initial, todayMonth, issues, settings.weekStartsOn === 'sunday')
  const calendar = useRef<HTMLDivElement>(null)
  const interrupted = useRef<Keyframe | null>(null)
  const previousMonth = useRef(month.month)
  useLayoutEffect(() => {
    const direction = Math.sign(month.month - previousMonth.current)
    previousMonth.current = month.month
    const start = interrupted.current
    interrupted.current = null
    if (!wabi || !direction || !calendar.current) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (media.matches) return
    const grid = calendar.current.querySelector('.issue-calendar-grid')!
    const animations = [grid.animate([
      start ?? { opacity: .48, transform: 'translateX(' + direction * 6 + 'px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 210, easing: 'cubic-bezier(.2, .72, .3, 1)' })]
    for (const part of calendar.current.querySelectorAll('.month-cut .silhouette, .month-cut .motif')) {
      animations.push(part.animate([{ fillOpacity: .1 }, { fillOpacity: 1 }], {
        duration: part.matches('.motif') ? 212 : 180, easing: 'ease-out'
      }))
    }
    const cancel = (): void => animations.forEach(animation => animation.cancel())
    media.addEventListener('change', cancel, { once: true })
    return () => {
      // 在 React 切换月份时接续尚未走完的位移，不把上一页直接跳到另一侧。
      if (animations[0].playState === 'running' && !media.matches) {
        const { opacity, transform } = getComputedStyle(grid)
        interrupted.current = { opacity, transform }
      }
      media.removeEventListener('change', cancel)
      cancel()
    }
  }, [wabi, month.month])
  // 空月（票 05）：跟随实际显示月与同一份 issues Map —— 今天不算期号，缺口月与「只有今天」都是空月；
  // 当前期号所在月因 issues 里恒有当天而不可能为空。旁注只是额外文本，不替换日期格。
  const motif = wabi ? wabiMonthNames[month.monthNumber - 1] : undefined
  const emptyMonth = !month.days.some((key) => issues.has(key))
  const custom = folio || y2k || pop || newsprint
  // 蒸汽梦核式复用定制排版分支（月份数字/年份印记、无 Tailwind 主题类），
  // 但保留独立钩子类，既有七套风格取值不变。
  const synthwaveCal = synthwave || custom
  const stepMonth = (delta: number): void => {
    if (nocturne) setSlide(delta)
    if (!wabi) {
      setBrowsedMonth(month.month + delta)
      return
    }
    // 缓存刷新可能收窄范围。先回到可见月份，再逐次累加同批输入。
    const clamp = (value: number) => Math.min(month.last, Math.max(month.first, value))
    setBrowsedMonth(current => clamp(clamp(current ?? initial) + delta))
  }
  // 票 05：蒸汽梦核式的键态由 juya.css 全权定义。共享的 hover:bg-chip / disabled:hover:bg-transparent
  // 是 Tailwind 工具类，在产物里排在 juya.css 之后：启用键悬停被刷成中性灰，禁用键悬停时键面
  // 直接变 transparent（票 04 复审可延后项 1）。这里让 synthwave 也走「不挂工具类」的分支，
  // 与四套定制风格同口径，键态只留一个来源。
  const navClass = 'issue-calendar-nav grid size-7 place-items-center' +
    (custom || synthwave || nocturne || wabi ? '' : ' rounded-full hover:bg-chip disabled:opacity-40 disabled:hover:bg-transparent') +
    (synthwave ? ' issue-calendar-nav-synth' : '') +
    (nocturne ? ' issue-calendar-nav-nocturne' : '')
  const quiet = synthwaveCal || nocturne

  return (
    <div ref={wabi ? calendar : undefined} role="group" aria-label={`期号日历 ${month.label}`} style={nocturne ? ({ '--nocturne-slide': slide } as CSSProperties) : undefined}
      className={`issue-calendar${y2k ? ' issue-calendar-y2k' : quiet ? '' : ' space-y-1'}${pop ? ' issue-calendar-pop' : ''}${synthwave ? ' issue-calendar-synthwave' : ''}${nocturne ? ' issue-calendar-nocturne' : ''}`}>
      <div className="issue-calendar-header flex items-center justify-between">
        <button type="button" className={navClass} aria-label="上个月" disabled={!month.canPrev}
          onClick={() => stepMonth(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className={`issue-calendar-month text-sm font-medium${nocturne ? ' issue-calendar-month-nocturne' : ''}`} aria-live="polite"
          aria-atomic={wabi || undefined} title={wabi ? `${month.label} · ${motif}` : undefined}>
          {wabi ? (
            <>
              <span className="sr-only">{month.label}，{motif}版画</span>
              <WabiMonth month={month.monthNumber} />
              <span className="issue-calendar-month-unit" aria-hidden="true"><span>月</span><span>{month.year}</span></span>
            </>
          ) : synthwaveCal ? (
            <>
              <span className="sr-only">{month.label}</span>
              <span className="issue-calendar-month-imprint" aria-hidden="true">
                <span>
                  <span className="issue-calendar-month-number">{month.monthNumber}</span>
                  <span className="issue-calendar-month-unit">月</span>
                </span>
                <span className="issue-calendar-year">{month.year} 年</span>
              </span>
            </>
          ) : month.label}
        </span>
        <button type="button" className={navClass} aria-label="下个月" disabled={!month.canNext}
          onClick={() => stepMonth(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div key={nocturne ? month.month : undefined} className={`issue-calendar-grid grid grid-cols-7 text-center text-xs tabular-nums${nocturne ? ' issue-calendar-grid-nocturne' : ' gap-y-1'}${nocturne && slide !== 0 ? ' issue-calendar-grid-nocturne-sliding' : ''}`}>
        {month.headings.map((day) => <span key={day} className={`issue-calendar-weekday${nocturne ? '' : ' text-text-secondary'}`}>{day}</span>)}
        {month.days.map((key, index) => {
          const day = index + 1
          const label = `${month.label}${day}日`
          const target = issues.get(key)
          const isToday = key === today
          const current = key === currentDate
          const style = index === 0 ? { gridColumnStart: month.startColumn } : undefined
          const cellClass = 'issue-calendar-day grid place-items-center' + (y2k || quiet ? '' : ' h-6 rounded') +
            (synthwave ? ' issue-calendar-day-synth' : '') +
            (nocturne ? ` issue-calendar-day-nocturne${target ? '' : ' issue-calendar-day-blank'}` : '')
          if (wabi) {
            const date = label + (isToday ? '，今天' : '')
            const number = <span className="issue-calendar-day-number" aria-hidden="true">{day}</span>
            if (!target) return (
              <span key={key} style={style} className="issue-calendar-day" title={label + ' · 无期号'}
                role="img" aria-label={date + '，无期号'} aria-current={isToday ? 'date' : undefined}>
                {number}
                {isToday && <TodayLeaf />}
              </span>
            )
            return (
              <button key={key} type="button" style={style} className="issue-calendar-day"
                aria-label={date + '，可读' + (current ? '，当前期号' : '')}
                aria-current={isToday ? 'date' : undefined} aria-pressed={current}
                onClick={() => { if (!current) onOpen(target) }}>
                {number}
                <DayStamp day={day} />
                {!current && <span aria-hidden="true" className="issue-calendar-day-dot" />}
                {isToday && <TodayLeaf />}
              </button>
            )
          }
          if (!target) return (
            <span key={key} style={style} title={`${label} · 无期号`}
              aria-label={y2k ? undefined : `${label}，无期号`}
              aria-current={isToday ? 'date' : undefined}
              className={cellClass + (quiet ? '' : ` text-text-secondary ${isToday ? 'ring-1 ring-inset ring-accent' : 'opacity-60'}`)}>
              {y2k ? (
                <>
                  <span aria-hidden="true">{day}</span>
                  <span className="sr-only">{label}{isToday ? '，今天' : ''}，无期号</span>
                </>
              ) : day}
            </span>
          )
          const themeClass = current ? 'bg-accent text-on-accent' : 'text-text hover:bg-chip'
          const todayClass = isToday ? ' ring-1 ring-inset ring-accent font-bold' : ''
          return (
            <button key={key} type="button" style={style} className={cellClass + (quiet ? '' : ' ' + themeClass + todayClass)}
              aria-label={label} aria-current={isToday ? 'date' : undefined}
              aria-pressed={current} onClick={() => { if (!current) onOpen(target) }}>
              {day}
            </button>
          )
        })}
      </div>
      {wabi && emptyMonth && <p role="status" className="issue-calendar-empty">本月暂无可读期号</p>}
      {newsprint && emptyMonth && <p className="issue-calendar-empty">本月无期号</p>}
      {synthwave && emptyMonth && <p className="issue-calendar-empty issue-calendar-empty-synth">本月无期号</p>}
      {nocturne && emptyMonth && <p className="issue-calendar-empty">本月无期号</p>}
    </div>
  )
}
