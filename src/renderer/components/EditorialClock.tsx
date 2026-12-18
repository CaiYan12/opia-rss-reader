import { useEffect, useState } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'
import { EditorialNumerals, EditorialSlash, EditorialStarburst } from './EditorialEngraving'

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
        {showCapsuleStar && <EditorialStarburst />}
        <span className="sr-only">{`${hours}:${minutes}${period ? ` ${period}` : ''}`}</span>
        <EditorialNumerals compact value={`${hours}:${minutes}`} />
        {showCapsuleSlash && <EditorialSlash className="issue-widget-editorial-slash" />}
      </time>
    )
  }

  return (
    <div className="issue-clock issue-clock-editorial issue-widget-editorial-clock" role="group" aria-label="本地时钟">
      <div className="issue-clock-editorial-head">
        <p className="issue-clock-editorial-label"><EditorialStarburst />LOCAL TIME</p>
      </div>
      <div className="issue-clock-editorial-dial">
        <time className="issue-clock-editorial-time" dateTime={now.toISOString()}>
          <span className="sr-only">{`${hours}:${minutes}${settings.showSeconds ? `:${seconds}` : ''}${period ? ` ${period}` : ''}`}</span>
          <EditorialNumerals value={`${hours}:${minutes}`} />
          {(settings.showSeconds || period) && (
            <span className="issue-clock-editorial-codes" aria-hidden="true">
              {period && <b>{period}</b>}
              {settings.showSeconds && <em>{seconds}</em>}
            </span>
          )}
        </time>
      </div>
      {settings.showZone && (
        <p className="issue-clock-editorial-meta">
          <span title={zone}>{zone}</span>
          <i aria-hidden="true" />
          <span>{utc}</span>
        </p>
      )}
    </div>
  )
}
