import { useEffect, useState } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'

const DIGITS: Record<string, string> = {
  '0': 'M14 17C15 5 24 2 30 7C35 12 35 31 34 37C32 47 23 50 17 43C13 38 13 26 14 17ZM20 9C19 16 19 35 21 40C23 44 27 44 29 39C31 33 31 17 29 11C27 5 21 4 20 9Z',
  '1': 'M14 7L21 3H26V39C26 42 28 43 32 43V47H13V43C18 43 20 42 20 39V10L15 12Z',
  '2': 'M12 14C12 5 20 2 27 3C34 4 39 9 37 16C35 24 28 30 19 37H33C37 37 39 35 40 30H42L40 45H11V42C22 33 33 25 33 16C33 10 30 7 26 7C21 7 18 10 18 14Z',
  '3': 'M14 11C15 4 21 2 27 3C34 4 38 9 36 16C35 21 30 23 26 24C31 25 37 28 37 35C37 44 30 48 23 47C15 46 12 41 13 36C13 33 17 32 19 35C18 39 20 43 24 43C29 43 31 39 30 34C29 29 26 27 20 27V24C27 24 31 21 31 16C31 10 27 7 23 8C20 9 19 11 20 14Z',
  '4': 'M19 3H24V30H38V34H24V39C24 42 27 43 32 43V47H14V43C19 43 20 42 20 39V34H7V31L19 3ZM20 12L11 30H20Z',
  '5': 'M13 3H38L35 12H18L17 19C20 17 23 17 27 17C34 18 38 23 38 31C38 41 30 48 21 47C14 46 10 42 11 37C12 33 18 33 19 38C19 40 18 41 17 42C20 44 25 43 28 40C31 36 30 25 26 23C22 21 18 22 16 24Z',
  '6': 'M34 5C27 3 22 7 18 16C21 14 25 13 28 14C36 16 40 22 40 31C40 40 34 48 25 48C15 48 11 40 11 28C11 14 17 3 29 2ZM26 18C21 18 18 22 18 31C18 40 21 44 26 44C31 44 34 39 34 31C34 24 31 18 26 18Z',
  '7': 'M11 3H40V7C31 16 26 27 24 43C24 47 21 48 18 47C15 46 14 43 15 40C17 29 23 17 31 7H19C14 7 13 9 11 14Z',
  '8': 'M25 3C32 3 37 7 36 14C36 19 32 21 29 23C33 25 38 28 38 35C38 43 31 48 24 48C16 48 11 44 11 37C11 30 15 25 20 23C16 20 14 17 15 12C15 6 20 3 25 3ZM25 7C21 7 19 9 19 13C19 17 23 19 27 21C30 19 32 16 31 12C31 8 28 7 25 7ZM24 25C19 28 17 31 17 35C17 40 20 44 25 44C29 44 32 41 32 36C32 31 29 29 24 25Z',
  '9': 'M16 27C23 23 28 23 32 27C30 18 28 12 24 9C20 7 17 9 17 12C17 15 11 15 11 11C11 5 17 2 24 3C34 4 40 15 40 30C40 42 34 48 25 48C16 48 11 42 11 35C11 30 13 28 16 27ZM25 29C20 29 18 33 18 38C18 43 21 44 25 44C29 44 32 40 32 35C31 31 29 29 25 29Z'
}

function ClockGlyph({ value }: { value: string }) {
  if (!/^\d$/.test(value)) {
    return (
      <svg className="issue-clock-digital-colon" viewBox="0 0 12 48" aria-hidden="true" focusable="false">
        <path d="M3 14L8 19L3 24ZM3 31L8 36L3 41Z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path d={DIGITS[value]} />
    </svg>
  )
}

function Starburst() {
  return (
    <svg className="issue-clock-star" viewBox="-12 -12 24 24" aria-hidden="true" focusable="false">
      {[0, 45, 90, 135].map((angle) => (
        <path key={angle} transform={`rotate(${angle})`}
          d="M-1.1-11.5H1.1L.65-3 1.45 0 .65 3 1.1 11.5H-1.1L-.65 3-1.45 0-.65-3Z" />
      ))}
    </svg>
  )
}

function Slash() {
  return (
    <svg className="issue-widget-editorial-slash" viewBox="0 0 10 26" aria-hidden="true" focusable="false">
      <path d="M9 0h1L1 26H0Z" />
    </svg>
  )
}

export function EditorialClock({ active, settings, compact = false, showCapsuleSlash = false, showCapsuleStar = true }: {
  active: boolean
  settings: ReadingWidgetSettings['clock']
  compact?: boolean
  showCapsuleSlash?: boolean
  showCapsuleStar?: boolean
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!active) return
    const interval = settings.showSeconds ? 1_000 : 60_000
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
  }, [active, settings.showSeconds])

  const hour = now.getHours()
  const twelveHour = settings.hourCycle === '12h'
  const hours = String(twelveHour ? hour % 12 || 12 : hour).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  const seconds = String(now.getSeconds()).padStart(2, '0')
  const period = twelveHour ? (hour < 12 ? 'AM' : 'PM') : ''
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const offset = -now.getTimezoneOffset()
  const offsetMinutes = Math.abs(offset % 60)
  const utc = `UTC${offset < 0 ? '−' : '+'}${Math.floor(Math.abs(offset) / 60)}${offsetMinutes ? `:${String(offsetMinutes).padStart(2, '0')}` : ''}`

  if (compact) {
    return (
      <time className="issue-clock-editorial-compact-time" dateTime={now.toISOString()}>
        {showCapsuleStar && <Starburst />}
        <span className="sr-only">{`${hours}:${minutes}${period ? ` ${period}` : ''}`}</span>
        <span aria-hidden="true" className="issue-clock-editorial-compact-digits">
          <span>{hours.slice(0, -1)}</span><i /><span>{hours.slice(-1)}</span>
          <b />
          <span>{minutes.slice(0, -1)}</span><span>{minutes.slice(-1)}</span>
        </span>
        {showCapsuleSlash && <Slash />}
      </time>
    )
  }

  return (
    <div className="issue-clock issue-clock-editorial issue-widget-editorial-clock" role="group" aria-label="本地时钟">
      <div className="issue-clock-editorial-head">
        <p className="issue-clock-editorial-label"><Starburst />LOCAL TIME</p>
      </div>
      <div className="issue-clock-editorial-dial">
        <time className="issue-clock-editorial-time" dateTime={now.toISOString()}>
          <span className="sr-only">{`${hours}:${minutes}${settings.showSeconds ? `:${seconds}` : ''}${period ? ` ${period}` : ''}`}</span>
          <span aria-hidden="true" className="issue-clock-digits issue-clock-editorial-glyphs">
            {Array.from(`${hours}:${minutes}`, (glyph, index) => <ClockGlyph key={`${index}-${glyph}`} value={glyph} />)}
          </span>
        </time>
        {(settings.showSeconds || period) && (
          <span className="issue-clock-editorial-codes" aria-hidden="true">
            {period && <b>{period}</b>}
            {settings.showSeconds && <em>{seconds}</em>}
          </span>
        )}
      </div>
      {settings.showZone && (
        <p className="issue-clock-editorial-meta">
          <span>{zone}</span>
          <i aria-hidden="true" />
          <span>{utc}</span>
        </p>
      )}
    </div>
  )
}
