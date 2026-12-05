import { useEffect, useState } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'

export function IssueClock({ active, compact, settings }: {
  active: boolean
  compact: boolean
  settings: ReadingWidgetSettings['clock']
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
    return (
      <time dateTime={now.toISOString()} title={`${text} ${period}`.trim()}>
        {text}{period && <span className="sr-only"> {period}</span>}
      </time>
    )
  }

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const offset = -now.getTimezoneOffset()
  const minutes = Math.abs(offset % 60)
  const utc = `UTC${offset < 0 ? '−' : '+'}${Math.floor(Math.abs(offset) / 60)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
  return (
    <div className="issue-clock space-y-1">
      <time dateTime={now.toISOString()} className="issue-clock-time flex items-baseline gap-2 text-xl font-medium tabular-nums">
        <span className="issue-clock-digits">
          <span className="issue-clock-hours">{text}</span>
          {showSeconds && <span className="issue-clock-seconds">:{String(now.getSeconds()).padStart(2, '0')}</span>}
        </span>
        {period && <span className="issue-clock-period text-xs text-text-secondary">{period}</span>}
      </time>
      {settings.showZone && <p className="issue-clock-zone text-xs text-text-secondary">{zone} · {utc}</p>}
    </div>
  )
}
