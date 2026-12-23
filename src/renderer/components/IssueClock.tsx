import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'
import { WabiRubbing } from './WabiPaper'

const LCD_SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
const LCD_DIGITS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg'
}

const WABI_DIGITS = [
  'M13 1C4.2 1 .9 10.7 .9 22.2S4.6 43 13 43c8.6 0 12-10.1 12-21.2C25 10.5 21.3 1 13 1ZM13 3.6c4.7 0 6.1 8 6.1 18.4 0 11.6-1.6 18.3-6.1 18.3S6.9 33 6.9 22 8.4 3.6 13 3.6Z',
  'M3.4 7.3 14.7 1H16v35c0 2.8 1 3.5 7.1 4.1V42H3.9v-1.9c5.9-.5 6.8-1.5 6.8-4.1V7.9L4 9.5Z',
  'M1.6 42v-3.4C7 33 18.5 20.8 18.5 12c0-5.5-2.7-8.2-6.8-8.2C9.2 3.8 7 5 6.3 6.6c.4 2.6 1.4 7.3-2.5 7.3-2 0-2.9-1.5-2.6-3.7C2 4.6 7.6 1 13.2 1 20 1 24 4.8 24 11.6c0 9.1-12.3 19-18.2 25.2h12.7c3.2 0 3.7-1 4.8-5.3H25L24 42Z',
  'M2 9.9C3.2 3.9 8.1 1 13.7 1 20 1 24 4.6 24 10.3c0 5.4-3.9 8.8-8.6 10.4v.4C21 22 25 25.9 25 31.7 25 39 19 43 12.4 43 6.1 43 1 39.3 1 35.2c0-4.5 5.9-4.2 5.9.6 0 .8-.1 1.5-.1 2.3 1 1.4 3.1 2.2 5.5 2.2 4.9 0 7.1-3.6 7.1-9 0-6.3-3.1-8.9-10.8-8.6v-2.9c6.6 0 9.8-3.3 9.8-9.1 0-4-2-7-6-7-2.3 0-4 1.1-5 2.5C8.8 15.4 1 14.6 2 9.9Z',
  'M15.7 1H20V27H25.5V31H20V36C20 39 20.5 39.5 24 40V42H9.5V40Q15 39.7 15 36V31H.3V27ZM15 7.5 3.6 27H15Z',
  'M5 2H23L22 7H7L5.8 18.8C14.7 14.2 25 18.3 25 29.3 25 37.1 20 43 12 43 5.6 43 1 39.2 1 35.5c0-4.4 5.7-4.4 5.7.5l-.2 2.1c1 1.4 3 2.3 5.2 2.3 5.4 0 7.6-4.8 7.6-10.7 0-8.6-6.5-12.4-14.8-7.3L2.9 21Z',
  'M22 .9V3C12 5.7 7.7 12 6.7 21.4 9 19 11.6 17.5 15 17.5 21.6 17.5 25 22.5 25 29.4 25 37 20.4 43 13.4 43 5.1 43 1 36 1 25.9 1 12.4 8 2.7 22 .9ZM6.6 24.5C6.4 34.7 8.8 40.4 13.6 40.4 17.5 40.4 19.5 36.6 19.5 30.1 19.5 19.9 12.1 17.5 6.6 24.5Z',
  'M1.1 2H25V5C18 17.7 14.6 28.7 13.5 42H7.1C9.3 29.6 14.7 18.2 20.8 7.1H7.2C4.3 7.1 3.7 8 2.8 13H1Z',
  'M8 21C3.9 18.6 1.9 15.3 1.9 10.9 1.9 5.2 6.7 1 13.4 1 20 1 24 5.2 24 10.6c0 4.4-3.1 7.8-6.9 9.5 5.4 3 8 6.6 8 11.6 0 6.2-5.2 11.3-12.6 11.3C5.4 43 .6 38.4.6 32.7.6 27.5 3 24 8 21ZM14.5 18.9C18 16.6 19.5 14.3 19.5 10.4 19.5 6.2 17 3.5 13 3.5 9 3.5 6.7 6.1 6.7 10 6.7 14 9.7 16.6 14.5 18.9ZM10.4 22.6C7 24.9 5.4 28.2 5.4 32.1 5.4 37.3 8.2 40.5 13 40.5 17 40.5 20 37.6 20 33.2 20 28.8 16.1 25.6 10.4 22.6Z',
  'M3.9 43v-2.2C14 38.1 18.3 31.8 19.3 22.5 17 25.1 14.4 26.5 11 26.5 4.4 26.5 1 21.5 1 14.6 1 7 5.6 1 12.6 1 20.9 1 25 8 25 18.1 25 31.6 18 41.4 3.9 43ZM19.4 19.5C19.6 9.3 17.2 3.6 12.4 3.6 8.5 3.6 6.5 7.4 6.5 13.9 6.5 24.1 13.9 26.5 19.4 19.5Z'
]

function WabiFigures({ value, print = false }: { value: string; print?: boolean }): JSX.Element {
  const figures = useRef<HTMLSpanElement>(null)
  const previous = useRef(value)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = value
    if (!print || !figures.current || before === value) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (media.matches) return
    const prints: Animation[] = []
    Array.from(figures.current.children).forEach((digit, index) => {
      if (before[index] !== value[index]) {
        prints.push(digit.animate([{ opacity: .52, transform: 'translateY(-1px)' },
          { opacity: 1, transform: 'none' }], { duration: 140, easing: 'ease-out' }))
      }
    })
    const cancel = (): void => prints.forEach(animation => animation.cancel())
    media.addEventListener('change', cancel, { once: true })
    return () => {
      media.removeEventListener('change', cancel)
      cancel()
    }
  }, [value, print])
  return (
    <span ref={figures} className="issue-clock-wabi-figures" aria-hidden="true">
      {Array.from(value, (character, index) => character === ':' ? (
        <svg key={'colon-' + index} className="issue-clock-wabi-colon" viewBox="0 0 12 44">
          <circle cx="6" cy="15" r="3.1" />
          <circle cx="6" cy="32" r="3.1" />
        </svg>
      ) : (
        <svg key={index + '-' + character} viewBox="0 0 26 44">
          <path fillRule="evenodd" d={WABI_DIGITS[Number(character)]} />
        </svg>
      ))}
    </span>
  )
}

const ECLIPSE_ARC = 'M8.1 34.8 A17.15 17.15 0 0 1 35.7 12.3'

function EclipseEmblem(): JSX.Element {
  const uid = `eclipse-${useId().replace(/[^\w-]/g, '')}`
  const ref = (name: string): string => `url(#${uid}-${name})`
  return (
    <svg className="issue-clock-eclipse" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${uid}-core`} cx="31%" cy="25%" r="82%">
          <stop offset="0" stopColor="var(--nocturne-moon-core-light)" />
          <stop offset=".58" stopColor="var(--nocturne-moon-core-mid)" />
          <stop offset="1" stopColor="var(--nocturne-moon-core-dark)" />
        </radialGradient>
        <linearGradient id={`${uid}-ring`} gradientUnits="userSpaceOnUse" x1="8.1" y1="34.8" x2="35.7" y2="12.3">
          <stop offset="0" stopColor="var(--nocturne-moon-ring-dim)" stopOpacity=".08" />
          <stop offset=".3" stopColor="var(--nocturne-moon-ring-dim)" stopOpacity=".18" />
          <stop offset=".62" stopColor="var(--nocturne-moon-ring-mid)" stopOpacity=".48" />
          <stop offset=".88" stopColor="var(--nocturne-moon-ring-bright)" stopOpacity=".9" />
          <stop offset="1" stopColor="var(--nocturne-moon-point-color)" />
        </linearGradient>
        <radialGradient id={`${uid}-corona`} gradientUnits="userSpaceOnUse" cx="35.7" cy="12.3" r="15">
          <stop offset="0" stopColor="var(--nocturne-moon-corona)" stopOpacity=".46" />
          <stop offset=".22" stopColor="var(--nocturne-moon-corona)" stopOpacity=".23" />
          <stop offset=".56" stopColor="var(--nocturne-moon-corona)" stopOpacity=".075" />
          <stop offset="1" stopColor="var(--nocturne-moon-corona)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-point`} gradientUnits="userSpaceOnUse" cx="35.7" cy="12.3" r="7">
          <stop offset="0" stopColor="var(--nocturne-moon-point-color)" stopOpacity=".78" />
          <stop offset=".16" stopColor="var(--nocturne-moon-point-color)" stopOpacity=".42" />
          <stop offset=".48" stopColor="var(--nocturne-moon-corona)" stopOpacity=".17" />
          <stop offset="1" stopColor="var(--nocturne-moon-corona)" stopOpacity="0" />
        </radialGradient>
        <filter id={`${uid}-soft-glow`} x="-70%" y="-70%" width="240%" height="240%">
          <feGaussianBlur stdDeviation="1.35" />
        </filter>
        <filter id={`${uid}-wide-glow`} x="-90%" y="-90%" width="280%" height="280%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>
      <circle cx="24" cy="24" r="20" fill={ref('corona')} filter={ref('wide-glow')} />
      <path d={ECLIPSE_ARC} fill="none" stroke={ref('ring')} strokeWidth="3.6" opacity=".52" filter={ref('wide-glow')} />
      <path d={ECLIPSE_ARC} fill="none" stroke={ref('ring')} strokeWidth="1.8" opacity=".72" filter={ref('soft-glow')} />
      <path d={ECLIPSE_ARC} fill="none" stroke={ref('ring')} strokeWidth=".82" />
      <circle cx="24" cy="24" r="15.55" fill={ref('core')} stroke="var(--nocturne-moon-core-rim)" strokeWidth=".5" />
      <circle cx="35.7" cy="12.3" r="7" fill={ref('point')} />
      <circle cx="35.7" cy="12.3" r="3.3" fill={ref('point')} filter={ref('soft-glow')} />
      <circle cx="35.7" cy="12.3" r="1.15" fill="var(--nocturne-moon-point-color)" />
    </svg>
  )
}

function LcdDigits({ value, size }: { value: string; size: 'main' | 'seconds' | 'task' }): JSX.Element {
  return (
    <span aria-hidden="true" className={`issue-clock-lcd issue-clock-lcd-${size}`}>
      {Array.from(value, (digit, index) => digit === ':' ? (
        <span key={index} className="issue-clock-lcd-colon" />
      ) : (
        <span key={index} className="issue-clock-lcd-digit">
          {LCD_SEGMENTS.map((segment) => (
            <span key={segment} className="issue-clock-lcd-segment" data-segment={segment}
              data-lit={LCD_DIGITS[digit].includes(segment) ? '' : undefined} />
          ))}
        </span>
      ))}
    </span>
  )
}

export function IssueClock({ active, compact, settings, y2k = false, pop = false, synthwave = false, nocturne = false, wabi = false }: {
  active: boolean
  compact: boolean
  settings: ReadingWidgetSettings['clock']
  y2k?: boolean
  pop?: boolean
  synthwave?: boolean
  nocturne?: boolean
  wabi?: boolean
}): JSX.Element {
  const [now, setNow] = useState(() => new Date())
  const showSeconds = !compact && settings.showSeconds
  useEffect(() => {
    if (!active) return
    const interval = showSeconds ? 1_000 : 60_000
    let timer: number | undefined
    const update = (): void => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const instant = new Date()
      setNow(instant)
      timer = window.setTimeout(update, interval - instant.getTime() % interval)
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [active, showSeconds])

  const hour = now.getHours()
  const twelveHour = settings.hourCycle === '12h'
  const parts = [twelveHour ? hour % 12 || 12 : hour, now.getMinutes()]
  const text = parts.map((value) => String(value).padStart(2, '0')).join(':')
  const period = twelveHour ? (hour < 12 ? 'AM' : 'PM') : ''
  if (compact) {
    const description = `${text} ${period}`.trim()
    if (wabi) {
      return (
        <time dateTime={now.toISOString()} title={description} className="issue-clock-wabi-capsule-time">
          <span className="sr-only">{description}</span>
          <WabiFigures value={text} />
          <WabiRubbing />
        </time>
      )
    }
    if (y2k) {
      return (
        <time dateTime={now.toISOString()} title={description} className="issue-clock-lcd-task-screen">
          <span className="sr-only">{description}</span>
          <LcdDigits value={text} size="task" />
        </time>
      )
    }
    return (
      <time dateTime={now.toISOString()} title={description}>
        {text}{period && <span className="sr-only"> {period}</span>}
      </time>
    )
  }

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const offset = -now.getTimezoneOffset()
  const minutes = Math.abs(offset % 60)
  const utc = `UTC${offset < 0 ? '−' : '+'}${Math.floor(Math.abs(offset) / 60)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
  const seconds = showSeconds ? String(now.getSeconds()).padStart(2, '0') : ''
  if (wabi) {
    const tail = seconds ? ':' + seconds : ''
    const visibleDescription = text + tail + (period ? ' ' + period : '')
    const description = settings.showZone ? visibleDescription + ' ' + zone + ' ' + utc : visibleDescription
    return (
      <div className="issue-clock issue-clock-wabi" role="group" aria-label="本地时钟">
        <span className="sr-only issue-clock-wabi-readout">{description}</span>
        <time dateTime={now.toISOString()} aria-hidden="true" className="issue-clock-time issue-clock-wabi-time">
          <WabiFigures value={text} print={active} />
          {(period || seconds) && (
            <span className="issue-clock-wabi-aux" aria-hidden="true">
              {period && <b>{period}</b>}
              {seconds && <span>{seconds}</span>}
            </span>
          )}
        </time>
        {settings.showZone && (
          <p className="issue-clock-zone issue-clock-wabi-zone" aria-hidden="true">
            <span>{zone.split(/(?<=[/_])/).map((part, index) => (
              <span key={index}>{index > 0 && <wbr />}{part}</span>
            ))}</span>
            <span>{utc}</span>
          </p>
        )}
        <span className="issue-clock-wabi-rubbing" aria-hidden="true">
          <WabiRubbing />
        </span>
      </div>
    )
  }
  if (nocturne) {
    const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(now)
    const tail = seconds ? `:${seconds}` : ''
    return (
      <div className="issue-clock issue-clock-nocturne" role="group" aria-label="本地时钟">
        <p className="issue-clock-weekday">{weekday}</p>
        <span className="sr-only">{`${text}${tail}${period ? ` ${period}` : ''}`}</span>
        <time dateTime={now.toISOString()} aria-hidden="true" className="issue-clock-time">
          {Array.from(text, (digit, index) => (
            <span key={`${index}-${digit}`} className="issue-clock-digit">{digit}</span>
          ))}
          {tail && <span className="issue-clock-seconds">{tail}</span>}
          {period && <span className="issue-clock-period" aria-hidden="true">{period}</span>}
        </time>
        {settings.showZone && (
          <p className="issue-clock-zone">
            <i className="issue-clock-zone-dot" aria-hidden="true" />
            <span className="issue-clock-zone-place" title={zone}>{zone}</span>
            <span className="issue-clock-zone-offset">{utc}</span>
          </p>
        )}
        <EclipseEmblem />
      </div>
    )
  }
  if (synthwave) {
    const readoutParts = [`${text}${seconds ? `:${seconds}` : ''}`, period, settings.showZone ? `${zone} ${utc}` : '']
    const readout = readoutParts.filter(Boolean).join(' ')
    return (
      <div className="issue-clock issue-clock-instrument" data-synthwave-clock="true" role="group" aria-label="本地时钟">
        <span className="sr-only">{readout}</span>
        <div className="issue-clock-face" aria-hidden="true">
          <time dateTime={now.toISOString()} aria-hidden="true" className="issue-clock-time">
            <span className="issue-clock-hours">{text}</span>
            {(period || seconds) && (
              <span className="issue-clock-side">
                {seconds && <span className="issue-clock-seconds">:{seconds}</span>}
                {seconds && period && ' '}
                {period && <span className="issue-clock-period">{period}</span>}
              </span>
            )}
          </time>
          {settings.showZone && <p className="issue-clock-zone">{zone} · {utc}</p>}
        </div>
      </div>
    )
  }

  if (y2k) {
    const description = `${text}${seconds ? `:${seconds}` : ''} ${period}`.trim()
    return (
      <div className="issue-clock issue-clock-instrument" role="group" aria-label="本地时钟">
        <div className="issue-clock-lcd-frame">
          <time dateTime={now.toISOString()} className="issue-clock-lcd-glass">
            <span className="sr-only">{description}</span>
            <LcdDigits value={text} size="main" />
            {(period || seconds) && (
              <span className="issue-clock-lcd-side" aria-hidden="true">
                {period && <span>{period}</span>}
                {seconds && <LcdDigits value={seconds} size="seconds" />}
              </span>
            )}
          </time>
        </div>
        {settings.showZone && (
          <p className="issue-clock-lcd-plaque"><span>{zone}</span>{' '}<span>{utc}</span></p>
        )}
      </div>
    )
  }

  return (
    // 波普艺术式展开态补一个可访问分组，让读屏能把「时分 + 秒 + 时制 + 时区」当成一块
    // 本地时钟读完（规格用户故事 27）。role/aria-label 只在 pop 时下发：千禧网页式分支
    // 自带上面的分组，纸感精读式与通用阅读保持原可访问树，收起态（compact 提前返回）
    // 也不受影响，避免与可见的时分重复朗读。
    <div className="issue-clock space-y-1" role={pop ? 'group' : undefined} aria-label={pop ? '本地时钟' : undefined}>
      <time dateTime={now.toISOString()} className="issue-clock-time flex items-baseline gap-2 text-xl font-medium tabular-nums">
        <span className="issue-clock-digits">
          {pop ? (
            // 波普艺术式：时分拆成三段（时 / 冒号 / 分），冒号单独成段，好让 pop 用两枚方形
            // 实块替换普通冒号字形（DESIGN.md「波普艺术式 · pop」的本地时钟一节）。
            // **只在 pop 下拆**：冒号段带 aria-hidden，若对全部风格生效，可访问文本会从
            // 「01:04」退化成「0104」（票 04 的 folio / 通用阅读快照即为此形态）。
            <span className="issue-clock-hours">
              <span className="issue-clock-hour-part">{String(parts[0]).padStart(2, '0')}</span>
              <span className="issue-clock-separator" aria-hidden="true">:</span>
              <span className="issue-clock-minute-part">{String(parts[1]).padStart(2, '0')}</span>
            </span>
          ) : (
            // 纸感精读式与通用阅读：单段渲染，保持拆段之前的可访问文本「01:04」。
            <span className="issue-clock-hours">{text}</span>
          )}
          {seconds && !pop && <span className="issue-clock-seconds">:{seconds}</span>}
        </span>
        {pop ? (
          // 波普艺术式：秒数与时制并到时分右侧的一列小印码——上排时制、下排秒数。
          // 此前秒数紧贴分钟、时制单独悬在右上，三个读数挤在同一行，主读数没有断点。
          // 与千禧网页式的 `.issue-clock-lcd-side` 同法：这一列是纯视觉排布（DOM 顺序 =
          // 视觉顺序 = 时制在上、秒数在下），故整列 aria-hidden，另用 sr-only 给出
          // 「:07 PM」这串朗读；否则读屏会按 DOM 读到「PM 07」这种倒序。
          // sr-only 里带真实冒号，可访问文本仍是拆段之前的「01 04 :05 PM」。
          (period || seconds) && (
            <>
              <span className="issue-clock-codes" aria-hidden="true">
                {period && <span className="issue-clock-codes-period">{period}</span>}
                {seconds && <span className="issue-clock-codes-seconds">{seconds}</span>}
              </span>
              <span className="sr-only">{`${seconds ? `:${seconds}` : ''}${period ? ` ${period}` : ''}`}</span>
            </>
          )
        ) : (
          period && <span className="issue-clock-period text-xs text-text-secondary">{period}</span>
        )}
      </time>
      {settings.showZone && <p className="issue-clock-zone text-xs text-text-secondary">{zone} · {utc}</p>}
    </div>
  )
}
