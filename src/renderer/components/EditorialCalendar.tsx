import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Article, ReadingWidgetSettings } from '../../shared/types'
import { JUYA_SOURCE_ID } from '../../shared/types'
import { calendarMonth, issueDateKey, issueDates, localDateKey, monthOfDate } from '../juya/issueCalendar'
import { useAppStore } from '../stores/useAppStore'

const MONTHS = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER'
]

function Diamond({ className = '' }: { className?: string }): JSX.Element {
  return <i className={`issue-calendar-editorial-diamond${className ? ` ${className}` : ''}`} aria-hidden="true" />
}

function Arrow({ back }: { back: boolean }): JSX.Element {
  return (
    <svg className="issue-calendar-editorial-arrow" viewBox="0 0 20 14" fill="currentColor"
      aria-hidden="true" focusable="false">
      <path transform={back ? 'rotate(180 10 7)' : undefined}
        d="M1 6.4H15Q12 4 11 1L12 1Q15 5.2 19.5 7Q15 8.8 12 13H11Q12 10 15 7.6H1Z" />
    </svg>
  )
}

export function EditorialCalendar({ article, settings, active, onOpen }: {
  article: Article
  settings: ReadingWidgetSettings['calendar']
  active: boolean
  onOpen: (article: Article) => boolean
}): JSX.Element {
  const section = useRef<HTMLElement>(null)
  const monthImprint = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const pendingFlip = useRef<{
    delta: number
    month: { tx: number; opacity: number }
    grid: { tx: number; opacity: number }
  } | null>(null)
  const articles = useAppStore((state) => state.articles[JUYA_SOURCE_ID])
  const currentDate = issueDateKey(article)
  const [entryDate] = useState(currentDate)
  const [today, setToday] = useState(() => localDateKey(new Date()))
  const [browsedMonth, setBrowsedMonth] = useState<number | null>(null)
  const [calendarSwitch, setCalendarSwitch] = useState<'instant' | 'animated' | null>(null)
  const switchTimer = useRef<number | undefined>(undefined)
  const issues = useMemo(() => {
    const dates = issueDates(articles ?? [])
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

  useEffect(() => () => window.clearTimeout(switchTimer.current), [])

  const markSwitch = (instant: boolean): void => {
    window.clearTimeout(switchTimer.current)
    setCalendarSwitch(instant ? 'instant' : 'animated')
    switchTimer.current = window.setTimeout(() => setCalendarSwitch(null), instant ? 80 : 200)
  }

  const todayMonth = monthOfDate(today)
  const initial = settings.initialMonth === 'issue' && entryDate ? monthOfDate(entryDate) : todayMonth
  const month = calendarMonth(browsedMonth ?? initial, todayMonth, issues, settings.weekStartsOn === 'sunday')
  const emptyMonth = !month.days.some((key) => issues.has(key))
  const monthName = MONTHS[month.monthNumber - 1]

  const readMotion = (node: HTMLElement | null): { tx: number; opacity: number } => {
    if (!node) return { tx: 0, opacity: 1 }
    const style = getComputedStyle(node)
    return {
      tx: style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).m41,
      opacity: Number.parseFloat(style.opacity)
    }
  }

  useLayoutEffect(() => {
    const pending = pendingFlip.current
    pendingFlip.current = null
    const parts = [
      { node: monthImprint.current, captured: pending?.month },
      { node: grid.current, captured: pending?.grid }
    ]
    for (const part of parts) {
      for (const animation of part.node?.getAnimations() ?? []) {
        if (animation.id === 'editorial-month-flip') animation.cancel()
      }
    }
    if (!pending || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const part of parts) {
      if (!part.node) continue
      const captured = part.captured ?? { tx: 0, opacity: 1 }
      const fromRest = Math.abs(captured.tx) < 0.05 && captured.opacity > 0.995
      const from = fromRest
        ? { tx: pending.delta * 5, opacity: 0.35 }
        : captured
      const easing = getComputedStyle(part.node).getPropertyValue('--ease-out').trim() ||
        'cubic-bezier(.22, .8, .28, 1)'
      const animation = part.node.animate(
        [
          { opacity: from.opacity, transform: `translateX(${from.tx}px)` },
          { opacity: 1, transform: 'translateX(0px)' }
        ],
        { duration: 170, easing, fill: 'none' }
      )
      animation.id = 'editorial-month-flip'
    }
  }, [month.month])

  const stepMonth = (delta: number, pointer: boolean): void => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    pendingFlip.current = pointer && !reduceMotion
      ? { delta, month: readMotion(monthImprint.current), grid: readMotion(grid.current) }
      : null
    setBrowsedMonth(month.month + delta)
  }

  return (
    <section ref={section} role="group" aria-label={`期号日历 ${month.label}`}
      className={`issue-calendar-editorial issue-widget-editorial-index${calendarSwitch ? ` issue-calendar-editorial-${calendarSwitch}` : ''}`}>
      <div className="issue-calendar-editorial-legend" aria-hidden="true">
        <Diamond />
        ISSUE INDEX
      </div>
      <div className="issue-calendar-editorial-header">
        <div ref={monthImprint} className="issue-calendar-editorial-month issue-calendar-month" aria-live="polite">
          <span className="sr-only">{month.label}</span>
          <span className="issue-calendar-editorial-number" aria-hidden="true">
            {String(month.monthNumber).padStart(2, '0')}
          </span>
          <i className="issue-calendar-editorial-slash" aria-hidden="true" />
          <span className="issue-calendar-editorial-name" aria-hidden="true">
            <b>{monthName}</b>
            <span>{month.year}</span>
          </span>
        </div>
        <div className="issue-calendar-editorial-nav">
          <button type="button" aria-label="上个月" disabled={!month.canPrev}
            onClick={(event) => stepMonth(-1, event.detail > 0)}><Arrow back /></button>
          <button type="button" aria-label="下个月" disabled={!month.canNext}
            onClick={(event) => stepMonth(1, event.detail > 0)}><Arrow back={false} /></button>
        </div>
      </div>
      <div className="issue-calendar-editorial-week">
        {month.headings.map((day) => <span className="issue-calendar-weekday" key={day}>{day}</span>)}
      </div>
      <div ref={grid} className="issue-calendar-editorial-grid">
        {month.days.map((key, index) => {
          const day = index + 1
          const label = `${month.label}${day}日`
          const target = issues.get(key)
          const isToday = key === today
          const current = key === currentDate
          const style = index === 0 ? { gridColumnStart: month.startColumn } : undefined
          const currentClass = current ? ' issue-calendar-editorial-current' : ''
          const todayMark = isToday ? <i className="issue-calendar-editorial-today-mark" aria-hidden="true" /> : null
          if (!target) {
            return (
              <span key={key} style={style} title={`${label} · 无期号`}
                aria-label={`${label}，无期号`}
                aria-current={isToday ? 'date' : undefined}
                className={`issue-calendar-editorial-day issue-calendar-editorial-blank${isToday ? ' issue-calendar-editorial-today' : ''}${currentClass}`}>
                {day}{todayMark}
              </span>
            )
          }
          return (
            <button key={key} type="button" style={style}
              className={`issue-calendar-editorial-day${isToday ? ' issue-calendar-editorial-today' : ''}${currentClass}`}
              aria-label={label} aria-current={isToday ? 'date' : undefined}
              aria-pressed={current}
              onClick={(event) => {
                if (current) return
                markSwitch(event.detail === 0)
                onOpen(target)
              }}>
              {day}{todayMark}
            </button>
          )
        })}
      </div>
      {emptyMonth && (
        <p className="issue-calendar-editorial-empty">
          <Diamond />
          本月无期号
        </p>
      )}
    </section>
  )
}
