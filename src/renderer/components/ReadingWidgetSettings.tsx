import { useId, type ReactNode } from 'react'
import type { ReadingWidgetSettings } from '../../shared/types'
import { useAppStore } from '../stores/useAppStore'

let widgetSettingsWrite = Promise.resolve()

function Toggle({ label, checked, onToggle, controls }: {
  label: string
  checked: boolean
  onToggle: () => void
  controls?: string
}): JSX.Element {
  return (
    <label className="flex min-h-8 cursor-pointer items-center justify-between gap-3 text-sm">
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-controls={controls}
        onChange={onToggle}
      />
    </label>
  )
}

function WidgetOptions({ label, enabled, change, children }: {
  label: string
  enabled: boolean
  change: () => void
  children: ReactNode
}): JSX.Element {
  const id = useId()
  return (
    <div className="rounded-card border border-border bg-surface px-3 py-2">
      <Toggle label={label} checked={enabled} onToggle={change} controls={id} />
      <Collapse id={id} open={enabled}>{children}</Collapse>
    </div>
  )
}

function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }): JSX.Element {
  return (
    <div id={id} className="reading-settings-collapse" data-open={open} inert={!open} aria-hidden={!open}>
      <div className="reading-settings-collapse-content">
        <div className="space-y-2 pt-2">{children}</div>
      </div>
    </div>
  )
}

function Choices<T extends string>({ label, value, options, change }: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  change: (value: T) => void
}): JSX.Element {
  const name = useId()
  return (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <legend className="mb-1 text-xs text-text-secondary">{label}</legend>
      {options.map(([option, text]) => (
        <label key={option} className="flex min-h-7 cursor-pointer items-center gap-1.5">
          <input type="radio" name={name} checked={value === option} onChange={() => change(option)} />
          {text}
        </label>
      ))}
    </fieldset>
  )
}

export function ReadingWidgetControls({ widgets }: { widgets: ReadingWidgetSettings }): JSX.Element {
  const group = useId()
  const { enabled, clock, calendar } = widgets
  const update = (change: (current: ReadingWidgetSettings) => Partial<ReadingWidgetSettings>): void => {
    // 后续开关从前一次已持久化的值计算，避免同组里的两个改动互相覆盖。
    widgetSettingsWrite = widgetSettingsWrite.then(async () => {
      const { settings, updateSettings } = useAppStore.getState()
      if (!settings) return
      const current = settings.readingWidgets
      await updateSettings({ readingWidgets: { ...current, ...change(current) } })
    }).catch((error: unknown) => {
      console.error('[settings] 保存阅读小组件设置失败', error)
    })
  }
  const updateClock = (change: (current: typeof clock) => Partial<typeof clock>): void =>
    update(({ clock }) => ({ clock: { ...clock, ...change(clock) } }))
  const updateCalendar = (change: (current: typeof calendar) => Partial<typeof calendar>): void =>
    update(({ calendar }) => ({ calendar: { ...calendar, ...change(calendar) } }))

  return (
    <>
      <Toggle label="启用阅读小组件" checked={enabled} onToggle={() => update(({ enabled }) => ({ enabled: !enabled }))} controls={group} />
      <Collapse id={group} open={enabled}>
        <WidgetOptions label="本地时钟" enabled={clock.enabled} change={() => updateClock(({ enabled }) => ({ enabled: !enabled }))}>
          <Choices label="小时制" value={clock.hourCycle}
            options={ [['12h', '12 小时制'], ['24h', '24 小时制']] }
            change={(hourCycle) => updateClock(() => ({ hourCycle }))} />
          <Toggle label="显示秒数" checked={clock.showSeconds}
            onToggle={() => updateClock(({ showSeconds }) => ({ showSeconds: !showSeconds }))} />
          <Toggle label="显示地区与 UTC 偏移" checked={clock.showZone}
            onToggle={() => updateClock(({ showZone }) => ({ showZone: !showZone }))} />
        </WidgetOptions>
        <WidgetOptions label="期号日历" enabled={calendar.enabled} change={() => updateCalendar(({ enabled }) => ({ enabled: !enabled }))}>
          <Choices label="每周起始日" value={calendar.weekStartsOn}
            options={ [['monday', '周一'], ['sunday', '周日']] }
            change={(weekStartsOn) => updateCalendar(() => ({ weekStartsOn }))} />
          <Choices label="初始月份" value={calendar.initialMonth}
            options={ [['device', '设备当前月'], ['issue', '当前期号所在月']] }
            change={(initialMonth) => updateCalendar(() => ({ initialMonth }))} />
        </WidgetOptions>
      </Collapse>
    </>
  )
}
