import { useEffect, useState } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'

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

export function IssueClock({ active, compact, settings, y2k = false, pop = false, synthwave = false }: {
  active: boolean
  compact: boolean
  settings: ReadingWidgetSettings['clock']
  y2k?: boolean
  pop?: boolean
  synthwave?: boolean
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
