import { expect, test, type JSHandle, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { DEFAULT_SETTINGS, type Article, type ReadingWidgetSettings } from '../../src/shared/types'
import type { PlatformFont } from './platform-fonts'
import { juyaArticle } from './helpers'
import { activeTab, loadApp, openFirstArticle, openSettings } from './setup'

const evidencePath = (...parts: string[]): string =>
  resolve(process.env.OPIA_EDITORIAL_CHECKOUT_ROOT ?? process.cwd(), '.scratch/editorial/evidence', ...parts)

const widgetPanel = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden })

const capsuleButton = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('button', { name: '展开阅读小组件', includeHidden })

const foldButton = (reader: Locator, includeHidden = false): Locator =>
  reader.getByRole('button', { name: '收起阅读小组件', includeHidden })

const calendarGroup = (panel: Locator): Locator =>
  panel.getByRole('group', { name: /期号日历/ })

const readWeekdayBox = (calendar: Locator, label: string) =>
  calendar.evaluate((root, target) => {
    const weekdays = [...root.querySelectorAll<HTMLElement>('span')]
      .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
    if (new Set(weekdays.map((node) => (node.textContent ?? '').trim())).size !== 7) return null
    const match = weekdays.find((node) => (node.textContent ?? '').trim() === target)
    if (!match) return null
    const rect = match.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }, label)

const expectEditorialOpen = async (reader: Locator): Promise<void> => {
  await expect(widgetPanel(reader, true)).toBeVisible()
  await expect(foldButton(reader)).toBeVisible()
}

const expectEditorialClosed = async (reader: Locator): Promise<void> => {
  await expect(widgetPanel(reader, true)).toBeHidden()
  await expect(capsuleButton(reader)).toBeVisible()
}

const expectEditorialExpanded = async (reader: Locator, expanded: boolean): Promise<void> => {
  await expect(widgetPanel(reader, true)).toHaveAttribute('aria-hidden', String(!expanded))
}

const expectVisualsStable = async (target: Locator, wait = 100): Promise<void> => {
  const before = await target.screenshot()
  await target.evaluate((_node, ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), wait)
  const after = await target.screenshot()
  expect(after.equals(before), '静置期间视觉输出应保持一致').toBe(true)
}

type Raster = {
  width: number
  height: number
  channels: number
  pixels: Uint8Array
}

type RasterView = {
  raster: Raster
  clip: { x: number; y: number; width: number; height: number }
  scaleX: number
  scaleY: number
}

const decodePng = (buffer: Buffer): Raster => {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
  let offset = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat: Buffer[] = []
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const colorType = data[9]!
      channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0
      if (data[8] !== 8 || data[12] !== 0 || !channels) {
        throw new Error(`不支持的 PNG：depth=${data[8]} color=${colorType} interlace=${data[12]}`)
      }
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = new Uint8Array(width * height * channels)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x += 1) {
      const at = y * stride + x
      const a = x >= channels ? pixels[at - channels]! : 0
      const b = y > 0 ? pixels[at - stride]! : 0
      const c = x >= channels && y > 0 ? pixels[at - stride - channels]! : 0
      const value = line[x]!
      let decoded: number
      switch (filter) {
        case 0: decoded = value; break
        case 1: decoded = value + a; break
        case 2: decoded = value + b; break
        case 3: decoded = value + ((a + b) >> 1); break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          decoded = value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
          break
        }
        default:
          throw new Error(`未知 PNG filter ${filter}`)
      }
      pixels[at] = decoded & 0xff
    }
  }
  return { width, height, channels, pixels }
}

const captureCssBox = async (
  page: Page,
  box: { x: number; y: number; width: number; height: number }
): Promise<RasterView> => {
  const x = Math.floor(box.x)
  const y = Math.floor(box.y)
  const clip = {
    x,
    y,
    width: Math.max(1, Math.ceil(box.x + box.width) - x),
    height: Math.max(1, Math.ceil(box.y + box.height) - y)
  }
  const raster = decodePng(await page.screenshot({ clip }))
  return {
    raster,
    clip,
    scaleX: raster.width / clip.width,
    scaleY: raster.height / clip.height
  }
}

const pixelAt = (view: RasterView, cssX: number, cssY: number): [number, number, number] => {
  const x = Math.max(0, Math.min(view.raster.width - 1,
    Math.round((cssX - view.clip.x) * view.scaleX)))
  const y = Math.max(0, Math.min(view.raster.height - 1,
    Math.round((cssY - view.clip.y) * view.scaleY)))
  const offset = (y * view.raster.width + x) * view.raster.channels
  return [
    view.raster.pixels[offset] ?? 0,
    view.raster.pixels[offset + 1] ?? 0,
    view.raster.pixels[offset + 2] ?? 0
  ]
}

const cssBoundsToPixels = (
  view: RasterView,
  bounds: { x: number; y: number; width: number; height: number }
): { left: number; top: number; right: number; bottom: number } => {
  const left = Math.max(0, Math.floor((bounds.x - view.clip.x) * view.scaleX))
  const top = Math.max(0, Math.floor((bounds.y - view.clip.y) * view.scaleY))
  const right = Math.min(view.raster.width,
    Math.ceil((bounds.x + bounds.width - view.clip.x) * view.scaleX))
  const bottom = Math.min(view.raster.height,
    Math.ceil((bounds.y + bounds.height - view.clip.y) * view.scaleY))
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) }
}

const rasterMetrics = (
  left: RasterView,
  right: RasterView,
  bounds?: { x: number; y: number; width: number; height: number },
  threshold = 18
): { meanDelta: number; changedRatio: number; changedPixels: number; pixels: number } => {
  if (left.raster.width !== right.raster.width || left.raster.height !== right.raster.height) {
    throw new Error('截图尺寸不一致')
  }
  const area = bounds
    ? cssBoundsToPixels(left, bounds)
    : { left: 0, top: 0, right: left.raster.width, bottom: left.raster.height }
  let total = 0
  let changed = 0
  let count = 0
  for (let y = area.top; y < area.bottom; y += 1) {
    for (let x = area.left; x < area.right; x += 1) {
      const offset = (y * left.raster.width + x) * left.raster.channels
      const r = Math.abs(left.raster.pixels[offset]! - right.raster.pixels[offset]!)
      const g = Math.abs(left.raster.pixels[offset + 1]! - right.raster.pixels[offset + 1]!)
      const b = Math.abs(left.raster.pixels[offset + 2]! - right.raster.pixels[offset + 2]!)
      total += r + g + b
      if (Math.max(r, g, b) > threshold) changed += 1
      count += 1
    }
  }
  return {
    meanDelta: count ? total / (count * 3) : 0,
    changedRatio: count ? changed / count : 0,
    changedPixels: changed,
    pixels: count
  }
}

type PixelBounds = {
  count: number
  left: number
  top: number
  right: number
  bottom: number
  centerX: number
  centerY: number
}

const pixelBounds = (
  view: RasterView,
  predicate: (rgb: [number, number, number]) => boolean,
  bounds?: { x: number; y: number; width: number; height: number }
): PixelBounds => {
  const area = bounds
    ? cssBoundsToPixels(view, bounds)
    : { left: 0, top: 0, right: view.raster.width, bottom: view.raster.height }
  let count = 0
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let sumX = 0
  let sumY = 0
  for (let y = area.top; y < area.bottom; y += 1) {
    for (let x = area.left; x < area.right; x += 1) {
      const offset = (y * view.raster.width + x) * view.raster.channels
      const rgb: [number, number, number] = [
        view.raster.pixels[offset] ?? 0,
        view.raster.pixels[offset + 1] ?? 0,
        view.raster.pixels[offset + 2] ?? 0
      ]
      if (!predicate(rgb)) continue
      count += 1
      sumX += x
      sumY += y
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (!count) return { count: 0, left: 0, top: 0, right: 0, bottom: 0, centerX: 0, centerY: 0 }
  const toCssX = (value: number): number => view.clip.x + (value + 0.5) / view.scaleX
  const toCssY = (value: number): number => view.clip.y + (value + 0.5) / view.scaleY
  return {
    count,
    left: view.clip.x + minX / view.scaleX,
    top: view.clip.y + minY / view.scaleY,
    right: view.clip.x + (maxX + 1) / view.scaleX,
    bottom: view.clip.y + (maxY + 1) / view.scaleY,
    centerX: view.clip.x + (sumX / count + 0.5) / view.scaleX,
    centerY: view.clip.y + (sumY / count + 0.5) / view.scaleY
  }
}

const isRedAccent = (rgb: [number, number, number]): boolean =>
  rgb[0] > 40 && rgb[0] - Math.max(rgb[1], rgb[2]) > 12

const colorDistance = (left: [number, number, number], right: [number, number, number]): number =>
  Math.max(
    Math.abs(left[0] - right[0]),
    Math.abs(left[1] - right[1]),
    Math.abs(left[2] - right[2])
  )

const paintedColumnRuns = (
  view: RasterView,
  predicate: (rgb: [number, number, number]) => boolean,
  bounds: { x: number; y: number; width: number; height: number },
  mergeGap = 2
): Array<{ left: number; right: number }> => {
  const area = cssBoundsToPixels(view, bounds)
  const occupied: number[] = []
  for (let x = area.left; x < area.right; x += 1) {
    let painted = false
    for (let y = area.top; y < area.bottom; y += 1) {
      const offset = (y * view.raster.width + x) * view.raster.channels
      const rgb: [number, number, number] = [
        view.raster.pixels[offset] ?? 0,
        view.raster.pixels[offset + 1] ?? 0,
        view.raster.pixels[offset + 2] ?? 0
      ]
      if (predicate(rgb)) {
        painted = true
        break
      }
    }
    if (painted) occupied.push(x)
  }
  if (!occupied.length) return []
  const runs: Array<{ left: number; right: number }> = []
  let start = occupied[0]!
  let end = occupied[0]!
  for (const x of occupied.slice(1)) {
    if (x - end <= mergeGap) {
      end = x
    } else {
      runs.push({ left: start, right: end + 1 })
      start = x
      end = x
    }
  }
  runs.push({ left: start, right: end + 1 })
  return runs.map((run) => ({
    left: view.clip.x + run.left / view.scaleX,
    right: view.clip.x + run.right / view.scaleX
  }))
}

const redLineRows = (
  view: RasterView,
  capsuleBox: { x: number; y: number; width: number; height: number }
): Array<{ row: number; width: number; left: number; right: number }> => {
  const rows = new Map<number, { min: number; max: number }>()
  const bounds = {
    x: capsuleBox.x + 4,
    y: capsuleBox.y,
    width: Math.min(18, capsuleBox.width - 4),
    height: Math.min(8, capsuleBox.height)
  }
  const area = cssBoundsToPixels(view, bounds)
  for (let y = area.top; y < area.bottom; y += 1) {
    for (let x = area.left; x < area.right; x += 1) {
      const offset = (y * view.raster.width + x) * view.raster.channels
      const rgb: [number, number, number] = [
        view.raster.pixels[offset] ?? 0,
        view.raster.pixels[offset + 1] ?? 0,
        view.raster.pixels[offset + 2] ?? 0
      ]
      if (!isRedAccent(rgb)) continue
      const cssRow = Math.floor((view.clip.y + (y + 0.5) / view.scaleY) - capsuleBox.y)
      const current = rows.get(cssRow)
      if (current) {
        current.min = Math.min(current.min, x)
        current.max = Math.max(current.max, x)
      } else {
        rows.set(cssRow, { min: x, max: x })
      }
    }
  }
  return [...rows.entries()]
    .filter(([, span]) => (span.max - span.min + 1) / view.scaleX >= 1.5)
    .sort(([left], [right]) => left - right)
    .map(([row, span]) => ({
      row,
      left: view.clip.x + span.min / view.scaleX,
      right: view.clip.x + (span.max + 1) / view.scaleX,
      width: (span.max - span.min + 1) / view.scaleX
    }))
}

type CapsuleVisual = {
  box: { x: number; y: number; width: number; height: number }
  view: RasterView
  lineRows: Array<{ row: number; width: number; left: number; right: number }>
  corner: PixelBounds
}

const readCapsuleVisual = async (
  page: Page,
  capsule: Locator,
  theme: 'light' | 'dark'
): Promise<CapsuleVisual> => {
  const box = (await capsule.boundingBox())!
  const view = await captureCssBox(page, box)
  const card: [number, number, number] = theme === 'light' ? [255, 255, 255] : [28, 26, 23]
  return {
    box,
    view,
    lineRows: redLineRows(view, box),
    corner: pixelBounds(
      view,
      (rgb) => colorDistance(rgb, card) > 55,
      {
        x: box.x + Math.max(0, box.width - 9),
        y: box.y + Math.max(0, box.height - 9),
        width: Math.min(7, box.width),
        height: Math.min(7, box.height)
      }
    )
  }
}

const expectCalendarMarkVisual = (
  visual: CapsuleVisual,
  theme: 'light' | 'dark',
  placement: 'clock-and-calendar' | 'calendar-only'
): PixelBounds => {
  const card: [number, number, number] = theme === 'light' ? [255, 255, 255] : [28, 26, 23]
  const left = placement === 'clock-and-calendar'
    ? visual.box.x + visual.box.width * 0.65
    : visual.box.x + 5
  const mark = pixelBounds(visual.view, (rgb) =>
    !isRedAccent(rgb) && colorDistance(rgb, card) > 24, {
    x: left,
    y: visual.box.y + 4,
    width: Math.max(1, visual.box.x + visual.box.width - 8 - left),
    height: visual.box.height - 8
  })
  expect(mark.count, '日历图记应以当前墨色实绘可见').toBeGreaterThan(8)
  const centerX = mark.centerX + (mark.right - mark.left) / 15 * 0.5
  const centerY = mark.centerY + (mark.bottom - mark.top) / 15.5 * 3.25
  const centerCell = pixelBounds(visual.view, (rgb) =>
    !isRedAccent(rgb) && colorDistance(rgb, card) > 24, {
    x: centerX - 1.3,
    y: centerY - 1.3,
    width: 2.6,
    height: 2.6
  })
  expect(centerCell.count, '日历图记中心格应以实绘色块出现').toBeGreaterThan(0)
  expect(centerY).toBeGreaterThanOrEqual(visual.box.y + 5)
  expect(centerY).toBeLessThanOrEqual(visual.box.y + visual.box.height - 5)
  if (placement === 'calendar-only') {
    expect(centerX).toBeGreaterThan(visual.box.x + 7)
    expect(centerX).toBeLessThan(visual.box.x + visual.box.width - 7)
  } else {
    expect(centerX).toBeGreaterThan(visual.box.x + visual.box.width / 2)
  }
  for (const [dx, dy] of [
    [-2.67, -1.87], [0, -1.87], [2.67, -1.87],
    [-2.67, 0], [2.67, 0],
    [-2.67, 1.87], [0, 1.87], [2.67, 1.87]
  ] as const) {
    const cell = pixelBounds(visual.view, (rgb) =>
      !isRedAccent(rgb) && colorDistance(rgb, card) > 24, {
      x: centerX + dx - 1.1,
      y: centerY + dy - 1.05,
      width: 2.2,
      height: 2.1
    })
    expect(cell.count, `中心格周围 (${dx},${dy}) 的日历格应以当前墨色可见`).toBeGreaterThan(0)
  }
  return mark
}

type Box = { x: number; y: number; width: number; height: number }

type EditorialVisualGeometry = {
  panel: Box
  root: Box
  clock: Box | null
  calendar: Box | null
  time: Box | null
  day: Box | null
  capsule: Box | null
  fold: Box | null
}

const readEditorialVisualGeometry = (page: Page): Promise<EditorialVisualGeometry> =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const root = panel.parentElement!
    const clock = panel.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')
    const calendar = panel.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
    const time = panel.querySelector<HTMLElement>('time')
    const day = panel.querySelector<HTMLElement>('button[aria-pressed], [title$="无期号"]')
    const capsule = root.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
    const fold = root.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')
    const box = (node: Element | null) => {
      if (!node) return null
      const value = node.getBoundingClientRect()
      return { x: value.x, y: value.y, width: value.width, height: value.height }
    }
    return {
      panel: box(panel)!,
      root: box(root)!,
      clock: box(clock),
      calendar: box(calendar),
      time: box(time),
      day: box(day),
      capsule: box(capsule),
      fold: box(fold)
    }
  })

const waitForEditorialClipStable = async (
  page: Page,
  clip: { x: number; y: number; width: number; height: number }
): Promise<void> => {
  await expect.poll(async () => {
    const before = await captureCssBox(page, clip)
    await waitForAnimationFrames(page)
    const after = await captureCssBox(page, clip)
    return rasterMetrics(before, after, undefined, 0).changedPixels
  }, { timeout: 2_000, intervals: [16, 32, 50] }).toBe(0)
}

const isIntermediateVisual = (
  frame: RasterView,
  closed: RasterView,
  open: RasterView
): boolean => {
  const span = rasterMetrics(closed, open).meanDelta
  const floor = Math.max(0.35, span * 0.015)
  return rasterMetrics(frame, closed).meanDelta > floor &&
    rasterMetrics(frame, open).meanDelta > floor
}

const regionPixels = (
  view: RasterView,
  bounds: Box,
  predicate: (rgb: [number, number, number]) => boolean
): number => {
  const area = cssBoundsToPixels(view, bounds)
  let count = 0
  for (let y = area.top; y < area.bottom; y += 1) {
    for (let x = area.left; x < area.right; x += 1) {
      const offset = (y * view.raster.width + x) * view.raster.channels
      const rgb: [number, number, number] = [
        view.raster.pixels[offset] ?? 0,
        view.raster.pixels[offset + 1] ?? 0,
        view.raster.pixels[offset + 2] ?? 0
      ]
      if (predicate(rgb)) count += 1
    }
  }
  return count
}

const regionInkCount = (
  view: RasterView,
  bounds: Box,
  background: [number, number, number],
  threshold = 38
): number => regionPixels(view, bounds, (rgb) => colorDistance(rgb, background) > threshold)

const horizontalInkRuns = (
  view: RasterView,
  bounds: Box,
  predicate: (rgb: [number, number, number]) => boolean,
  mergeGap = 2
): Array<{ row: number; left: number; right: number; width: number }> => {
  const runs: Array<{ row: number; left: number; right: number; width: number }> = []
  for (let y = Math.floor(bounds.y); y < bounds.y + bounds.height; y += 1) {
    for (const run of paintedColumnRuns(view, predicate, {
      x: bounds.x,
      y: y + 0.25,
      width: bounds.width,
      height: 0.5
    }, mergeGap)) {
      runs.push({ row: y - bounds.y, left: run.left, right: run.right, width: run.right - run.left })
    }
  }
  return runs
}

const stubCalls = <T = unknown>(page: Page, kind: string): Promise<T[]> =>
  page.evaluate((callKind) =>
    ((window as unknown as { __stubCalls?: Array<[string, T]> }).__stubCalls ?? [])
      .filter(([entryKind]) => entryKind === callKind)
      .map(([, payload]) => payload), kind as string) as Promise<T[]>

const preferenceWrites = (page: Page, key: 'issueWidgetExpanded' | 'readingWidgets' = 'issueWidgetExpanded'): Promise<boolean[]> =>
  page.evaluate((targetKey) =>
    (window as unknown as { __stubCalls?: Array<[string, Record<string, unknown>]> }).__stubCalls
      ?.filter(([kind]) => kind === 'settingsSet')
      .map(([, patch]) => targetKey === 'issueWidgetExpanded'
        ? patch.issueWidgetExpanded
        : (patch.readingWidgets as { enabled?: unknown } | undefined)?.enabled)
      .filter((value): value is boolean => typeof value === 'boolean') ?? [], key as string)

const externalCalls = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (window as unknown as { __stubCalls?: Array<[string, unknown]> }).__stubCalls
      ?.filter(([kind]) => kind === 'openExternal')
      .map(([, url]) => String(url)) ?? [])

const clearStubCalls = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const calls = (window as unknown as { __stubCalls?: unknown[] }).__stubCalls
    if (calls) calls.length = 0
  })

const editorialMotionClip = async (page: Page, reader: Locator): Promise<{
  x: number; y: number; width: number; height: number
}> => {
  const root = await readEditorialRootBox(reader)
  const viewport = page.viewportSize()!
  const top = Math.max(0, Math.floor(root.y))
  return {
    x: Math.max(0, Math.floor(root.x + root.width - 224)),
    y: top,
    width: Math.min(224, viewport.width - Math.max(0, root.x + root.width - 224)),
    height: Math.min(640, viewport.height - top)
  }
}

const platformFontsForText = async (
  page: Page,
  scopeSelector: string,
  text: string
): Promise<PlatformFont[]> => {
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument', { depth: -1 })
    const { nodeIds } = await session.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: scopeSelector
    })
    for (const nodeId of nodeIds) {
      const { outerHTML } = await session.send('DOM.getOuterHTML', { nodeId })
      const rendered = outerHTML.replace(/<[^>]*>/g, '').trim()
      if (rendered !== text) continue
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId })
      return fonts.map((font: PlatformFont) => ({
        familyName: font.familyName,
        postScriptName: font.postScriptName,
        isCustomFont: font.isCustomFont,
        glyphCount: font.glyphCount
      }))
    }
    throw new Error(`No rendered text node found: ${text}`)
  } finally {
    await session.detach()
  }
}

// ResizeObserver 在布局之后派发；等两帧让宽窄判定提交后再做依赖 wide 的交互。
async function settleEditorialLayout(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

function editorialIssue(date: string): Article {
  return juyaArticle({
    guid: `https://daily.juya.uk/issues/${date}/`,
    title: date,
    link: `https://daily.juya.uk/issues/${date}/`,
    contentHtml: readFileSync('tests/e2e/fixtures/juya-content.synthetic.html', 'utf8'),
    pubDate: `${date}T01:00:00Z`,
    cachedAt: `${date}T09:00:00Z`,
    summary: `橘鸦AI早报 ${date}`,
    coverUrl: null
  })
}

const readClockRender = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const root = panel.parentElement!
    const clock = panel.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')!
    const calendar = panel.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
    const capsule = document.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
    const paper = panel.getBoundingClientRect()
    const frame = root.getBoundingClientRect()
    return {
      panelWidth: panel.offsetWidth,
      frameWidth: root.offsetWidth,
      paperLeft: paper.left,
      paperRight: paper.right,
      frameRight: frame.right,
      calendar: calendar !== null,
      capsuleFont: capsule ? getComputedStyle(capsule).fontFamily : null
    }
  })

const readEditorialLayout = (page: Page) =>
  page.evaluate(() => {
    const paper = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const clock = paper.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')
    const readout = clock?.querySelector<HTMLElement>('time')
    const calendar = paper.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
    const month = calendar?.querySelector<HTMLElement>('[aria-live="polite"]')
    const fold = paper.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')
    const weekdays = calendar
      ? [...calendar.querySelectorAll<HTMLElement>('span')]
        .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
      : []
    const days = calendar
      ? [...calendar.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')]
      : []
    const firstDay = days[0]
    const commonAncestor = (nodes: HTMLElement[]) => {
      if (!nodes.length) return null
      let candidate = nodes[0].parentElement
      while (candidate && !nodes.every((node) => candidate!.contains(node))) candidate = candidate.parentElement
      return candidate
    }
    const week = commonAncestor(weekdays)
    const grid = commonAncestor(days)
    const box = (node: HTMLElement | null | undefined) => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    const contentBody = [...paper.querySelectorAll<HTMLElement>('*')].find((candidate) =>
      ['auto', 'scroll'].includes(getComputedStyle(candidate).overflowY) &&
      ((clock !== null && candidate.contains(clock)) || (calendar !== null && candidate.contains(calendar)))
    )
    const content = contentBody
      ? (() => {
          const style = getComputedStyle(contentBody)
          return {
            width: contentBody.clientWidth -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight),
            gutter: contentBody.offsetWidth - contentBody.clientWidth
          }
        })()
      : null
    return {
      paper: box(paper), clock: box(clock), readout: box(readout), fold: box(fold),
      calendar: box(calendar), month: box(month), week: box(week), grid: box(grid), firstDay: box(firstDay),
      content,
      scrollHeight: paper.scrollHeight,
      clientHeight: paper.clientHeight,
      scrollWidth: paper.scrollWidth,
      clientWidth: paper.clientWidth
    }
  })

const readEditorialSeparatorRows = async (
  page: Page,
  panel: Locator
): Promise<Array<{ row: number; width: number }>> => {
  const layout = await readEditorialLayout(page)
  const paper = layout.paper!
  const clock = layout.clock
  const calendar = layout.calendar
  if (!clock && !calendar) return []
  const seam = clock && calendar
    ? { top: clock.bottom - 4, bottom: calendar.top + 1 }
    : clock
      ? { top: clock.bottom - 4, bottom: clock.bottom + 10 }
      : { top: calendar!.top - 10, bottom: calendar!.top + 2 }
  const view = await captureCssBox(page, { x: paper.left, y: paper.top, width: paper.width, height: paper.height })
  const background = pixelAt(view, paper.right - 12, paper.top + Math.min(paper.height - 12, 90))
  const bounds = {
    x: paper.left + 10,
    y: seam.top,
    width: paper.width - 24,
    height: Math.max(1, seam.bottom - seam.top)
  }
  return horizontalInkRuns(view, bounds, (rgb) => colorDistance(rgb, background) > 12, 2)
    .filter((run) => run.width >= 100)
    .map((run) => ({ row: bounds.y + run.row, width: run.width }))
}

test.describe('@editorial-t01 杂志编辑式时钟单开', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 时钟独立成版，稳定衬线读数与本地时间完整可读`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 800 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T07:34:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
            calendar: { ...widgets.calendar, enabled: false }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const readout = clock.getByRole('time')

      await expect(readout).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
      await expect(clock.getByText(/^Asia\/(Kolkata|Calcutta)$/)).toBeVisible()
      await expect(clock.getByText('UTC+5:30', { exact: true })).toBeVisible()
      await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)

      const expectedQuiet = themeMode === 'light' ? 'rgb(110, 106, 94)' : 'rgb(139, 133, 119)'
      await expect(clock.getByText('LOCAL TIME', { exact: true })).toHaveCSS('color', expectedQuiet)
      const label = clock.getByText('LOCAL TIME', { exact: true })
      const labelBox = (await label.boundingBox())!
      const starView = await captureCssBox(page, {
        x: labelBox.x,
        y: labelBox.y,
        width: 12,
        height: labelBox.height
      })
      const starPixels = pixelBounds(starView, isRedAccent)
      expect(starPixels.count, 'LOCAL TIME 前的星号应有实际朱红像素').toBeGreaterThan(3)
      expect(starPixels.right - starPixels.left).toBeGreaterThan(6)
      expect(starPixels.bottom - starPixels.top).toBeGreaterThan(6)
      const paper = (await panel.boundingBox())!
      const render = await readClockRender(page)
      expect(paper.x + paper.width).toBeCloseTo(render.frameRight, 0)

      const main = readout
      const seconds = clock.getByText(/^\d{2}$/)
      const period = clock.getByText(/^(AM|PM)$/)
      await expect(seconds).toHaveText('05')
      await expect(period).toHaveText('PM')
      const mainBox = (await main.boundingBox())!
      expect(mainBox.height).toBe(59)
      const periodBox = (await period.boundingBox())!
      const secondsBox = (await seconds.boundingBox())!
      expect(periodBox.y).toBeLessThan(secondsBox.y)
      expect(periodBox.height, 'AM/PM 应使用自然行高 12px').toBeCloseTo(12, 1)
      expect(secondsBox.height, '秒数应使用自然行高 19.5px').toBeCloseTo(19.5, 1)
      expect(secondsBox.y - (periodBox.y + periodBox.height), '辅助列上下两项间距为 4px').toBeCloseTo(4, 1)
      expect(periodBox.x).toBeGreaterThan(mainBox.x)

      const paperRgb: [number, number, number] = themeMode === 'light'
        ? [251, 249, 244]
        : [19, 18, 16]
      const codesLeft = Math.min(periodBox.x, secondsBox.x) - 3
      const numeralClip = {
        x: mainBox.x,
        y: mainBox.y,
        width: codesLeft - mainBox.x,
        height: mainBox.height
      }
      const numeralView = await captureCssBox(page, numeralClip)
      const ink = (rgb: [number, number, number]): boolean => colorDistance(rgb, paperRgb) > 45
      const numeralBounds = pixelBounds(numeralView, ink, numeralClip)
      expect(numeralBounds.count, '大号读数应有完整实绘墨迹').toBeGreaterThan(400)
      expect(numeralBounds.bottom - numeralBounds.top, '雕刻数字视觉高度应接近 47px 行').toBeGreaterThan(42)
      expect(numeralBounds.bottom - numeralBounds.top).toBeLessThanOrEqual(47)
      expect(numeralBounds.right - numeralBounds.left).toBeGreaterThan(95)
      expect(paintedColumnRuns(numeralView, ink, numeralClip, 1), '四个数字与冒号均应各自成组').toHaveLength(5)

      expect(render.calendar).toBe(false)
      expect(render.panelWidth).toBe(render.frameWidth)
      expect(render.panelWidth).toBeGreaterThan(208)
      expect(render.panelWidth).toBeLessThanOrEqual(224)
      expect(render.paperLeft).toBeGreaterThanOrEqual(render.paperRight - render.panelWidth - 0.01)
      expect(render.paperRight).toBeCloseTo(render.frameRight)

      const before = await main.boundingBox()
      const panelBefore = await panel.boundingBox()
      await page.clock.setSystemTime(new Date('2026-08-28T07:34:06Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 01:04:06 PM`)
      expect(await main.boundingBox()).toEqual(before)
      expect(await panel.boundingBox()).toEqual(panelBefore)

      await page.clock.setSystemTime(new Date('2026-08-28T18:29:58Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 11:59:58 PM`)
      expect(await readout.evaluate((node) => new Date(node.getAttribute('datetime')!).toLocaleDateString('sv-SE')),
        '午夜前应记录印度时区 2026-08-28').toBe('2026-08-28')
      const secondsBeforeMidnight = (await seconds.boundingBox())!
      const periodBeforeMidnight = (await period.boundingBox())!

      await page.clock.setSystemTime(new Date('2026-08-28T18:30:02Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 12:00:02 AM`)
      await expect(seconds).toHaveText('02')
      await expect(period).toHaveText('AM')
      expect(await readout.evaluate((node) => new Date(node.getAttribute('datetime')!).toLocaleDateString('sv-SE')),
        '午夜后应更新为印度时区 2026-08-29').toBe('2026-08-29')
      expect(await seconds.boundingBox()).toEqual(secondsBeforeMidnight)
      expect(await period.boundingBox()).toEqual(periodBeforeMidnight)
      expect(await main.boundingBox()).toEqual(before)
      expect(await panel.boundingBox()).toEqual(panelBefore)

      await page.clock.setSystemTime(new Date('2026-08-28T18:30:08Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.clock.setSystemTime(new Date('2026-08-28T18:31:08Z'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(readout).toMatchAriaSnapshot(`- time: 12:01:08 AM`)
      await expect(clock.getByText('08', { exact: true })).toHaveText('08')
      await expect(period).toHaveText('AM')
      expect(await main.boundingBox()).toEqual(before)
      expect((await panel.boundingBox())!.x).toBeCloseTo(panelBefore!.x)
    })
  }
})

test('@editorial-t01 二十四小时制、秒与时区关闭时无残留控件', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-08-28T23:48:15Z'))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h', showSeconds: false, showZone: false },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  const readout = clock.getByRole('time')
  await expect(readout).toMatchAriaSnapshot(`- time: 07:48`)
  const readoutBox = (await readout.boundingBox())!
  const readoutView = await captureCssBox(page, readoutBox)
  const ink = (rgb: [number, number, number]): boolean =>
    colorDistance(rgb, [251, 249, 244]) > 45
  const painted = pixelBounds(readoutView, ink, readoutBox)
  expect(painted.count).toBeGreaterThan(400)
  expect(paintedColumnRuns(readoutView, ink, readoutBox, 1)).toHaveLength(5)
  await expect(clock.getByText(/^(AM|PM|\d{2})$/)).toHaveCount(0)
  await expect(clock.getByText(/^UTC[+−-]/)).toBeHidden()
})

test.describe('@editorial-t01 长时区与上午读数', () => {
  test.use({ timezoneId: 'America/North_Dakota/New_Salem' })

  test('名称省略但完整 UTC 偏移保留，辅助信息关闭时纸面自然收拢', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T04:34:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const settings = {
      themeMode: 'light' as const,
      juyaLightStyleId: 'editorial' as const,
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h' as const, showSeconds: true, showZone: true },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
    await loadApp(page, 'default', { settings })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const clock = panel.getByRole('group', { name: '本地时钟' })
    const readout = clock.getByRole('time')
    const readerTab = page.getByRole('button', { name: '2026-08-28', exact: true })
    await expect(readout).toMatchAriaSnapshot(`- time: 11:34:05 PM`)
    const place = clock.getByText('America/North_Dakota/New_Salem', { exact: true })
    await expect(place).toHaveText('America/North_Dakota/New_Salem')
    const utc = clock.getByText('UTC−5', { exact: true })
    await expect(utc).toBeVisible()
    expect(await place.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)

    const withMeta = (await panel.boundingBox())!
    const withMetaHeight = withMeta.height
    const clockWithMeta = (await clock.boundingBox())!
    const readoutWithMeta = (await readout.boundingBox())!
    const placeBox = (await place.boundingBox())!
    const utcBox = (await utc.boundingBox())!
    expect(
      Math.abs((placeBox.y + placeBox.height / 2) - (utcBox.y + utcBox.height / 2)),
      '时区名称与 UTC 偏移应在同一行'
    ).toBeLessThanOrEqual(1)
    expect(placeBox.x, '时区名称应贴左对齐').toBeCloseTo(clockWithMeta.x, 0)
    expect(utcBox.x, 'UTC 偏移应位于名称右侧').toBeGreaterThanOrEqual(placeBox.x + placeBox.width - 0.5)
    expect(
      utcBox.x + utcBox.width,
      '完整 UTC 偏移应贴右对齐且不被裁切'
    ).toBeCloseTo(clockWithMeta.x + clockWithMeta.width, 0)
    expect(await utc.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(
      Math.min(placeBox.y, utcBox.y),
      '时区应独立成行并位于主读数下方'
    ).toBeGreaterThanOrEqual(readoutWithMeta.y + readoutWithMeta.height - 0.5)

    await openSettings(page)
    await page.getByRole('switch', { name: '显示地区与 UTC 偏移' }).uncheck()
    await readerTab.click()
    await expect(place).toBeHidden()
    await expect(utc).toBeHidden()
    expect((await panel.boundingBox())!.height).toBeLessThan(withMetaHeight)
    const clockWithoutMeta = (await clock.boundingBox())!
    const readoutWithoutMeta = (await readout.boundingBox())!
    expect(
      clockWithoutMeta.y + clockWithoutMeta.height - (readoutWithoutMeta.y + readoutWithoutMeta.height),
      '关闭时区后应连同行距一并移除'
    ).toBeLessThanOrEqual(
      clockWithMeta.y + clockWithMeta.height - (readoutWithMeta.y + readoutWithMeta.height) - 6
    )
    const withoutMeta = (await panel.boundingBox())!
    expect(withoutMeta.width).toBeLessThanOrEqual(withMeta.width)
  })
})

test('@editorial-t01 十个艺术数字都有完整字形，装饰不进朗读', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '12h', showSeconds: true, showZone: true },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const clock = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    .getByRole('group', { name: '本地时钟' })
  const readout = clock.getByRole('time')
  await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
  await expect(clock.getByText('LOCAL TIME', { exact: true }))
    .toMatchAriaSnapshot('- paragraph: LOCAL TIME')
  await expect(clock.getByRole('img')).toHaveCount(0)
  const allDigits = await renderEveryDigit(page)
  expect(allDigits).toHaveLength(10)
  expect(allDigits.map((digit) => digit.digit)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
  expect(new Set(allDigits.map((digit) => digit.signature)).size).toBe(10)
  expect(allDigits.every((digit) =>
    digit.ink > 30 && digit.height > 20 && digit.width > 5 && digit.clipped === false
  )).toBe(true)
  await page.clock.setSystemTime(new Date(2026, 7, 28, 13, 4, 5))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(clock.getByRole('time')).toMatchAriaSnapshot(`- time: 01:04:05 PM`)
  const capsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toHaveCount(0)
  await panelCollapse(page)
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveAccessibleDescription('01:04 PM')
})

test('@editorial-t01 时钟单开纸面只占内容宽度，键盘焦点落在右侧留白', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light', juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, hourCycle: '24h' },
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const clock = panel.getByRole('group', { name: '本地时钟' })
  await expectEditorialExpanded(reader, true)
  await expect(panel.getByRole('group', { name: /期号日历/ })).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '收起阅读小组件' })).toBeInViewport({ ratio: 1 })
  const { frame, paper, column, view, scrollbar } = await page.evaluate(() => {
    const paperNode = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const frame = paperNode.parentElement!.getBoundingClientRect()
    const paper = paperNode.getBoundingClientRect()
    const column = document.querySelector<HTMLElement>('.juya-issue')!.getBoundingClientRect()
    const viewport = document.querySelector<HTMLElement>('.view-scroll')!
    const view = viewport.getBoundingClientRect()
    return {
      frame: frame.toJSON(), paper: paper.toJSON(), column: column.toJSON(), view: view.toJSON(),
      scrollbar: viewport.offsetWidth - viewport.clientWidth
    }
  })
  expect(paper.x).toBeGreaterThan(column.right)
  expect(paper.right).toBeCloseTo(frame.right)
  expect(scrollbar, 'headless Chromium does not reserve the real Electron scrollbar width').toBeGreaterThanOrEqual(0)
  expect(await panel.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0)
  expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  expect((await clock.boundingBox())!.width).toBeLessThanOrEqual((await panel.boundingBox())!.width)
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
  await page.keyboard.press('Tab')
  for (let step = 0; step < 60; step += 1) {
    if (await collapse.evaluate((node) => node === document.activeElement)) break
    await page.keyboard.press('Tab')
  }
  await expect(collapse).toBeFocused()
  await expect(panel).toHaveCSS('outline-style', 'none')
  expect(await collapse.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect(collapse).toHaveCSS('outline-style', 'solid')
  await expect(collapse).toHaveCSS('outline-color', 'rgb(138, 47, 43)')
  expect(await collapse.evaluate((node) => {
    const sheet = node.parentElement!.getBoundingClientRect()
    const root = node.parentElement!.parentElement!.getBoundingClientRect()
    return { rightInset: root.right - sheet.right, width: sheet.width }
  })).toEqual({ rightInset: 2, width: 222 })
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  ))
  await page.screenshot({
    path: evidencePath('T01', 'focus-closeout', 'focus-headless-final.png')
  })
})

test('@editorial-t01 鼠标收起展开入口不出现键盘焦点框', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light', juyaLightStyleId: 'editorial',
      readingWidgets: {
        ...widgets,
        calendar: { ...widgets.calendar, enabled: false }
      }
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
  const collapseBox = (await collapse.boundingBox())!
  await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  await expect(capsule).toBeVisible()
  await expect(capsule).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')
  expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
})

test.describe('@editorial-t02 杂志编辑式期号日历单开', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 月份刊头、七列索引、日期状态与翻月换期`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        articles: [
          editorialIssue('2026-08-31'),
          editorialIssue('2026-08-28'),
          editorialIssue('2026-08-27'),
          editorialIssue('2026-08-26'),
          editorialIssue('2026-09-02')
        ],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: false },
            calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
      const scroller = reader.locator('.view-scroll')

      const legend = calendar.getByText('ISSUE INDEX', { exact: true })
      await expect(legend).toHaveCSS(
        'color', themeMode === 'dark' ? 'rgb(139, 133, 119)' : 'rgb(110, 106, 94)'
      )
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(0)
      const weekdays = calendar.locator('span').filter({ hasText: /^[一二三四五六日]$/ })
      await expect(weekdays).toHaveText(['一', '二', '三', '四', '五', '六', '日'])
      await expect(legend).toBeVisible()
      const legendStyle = await legend.evaluate((node) => {
        const style = getComputedStyle(node)
        return { borderBottomWidth: style.borderBottomWidth, textDecorationLine: style.textDecorationLine }
      })
      expect(legendStyle, 'A 的 ISSUE INDEX 本身没有下划线').toEqual({
        borderBottomWidth: '0px',
        textDecorationLine: 'none'
      })
      const legendBox = (await legend.boundingBox())!
      const legendMarkView = await captureCssBox(page, {
        x: legendBox.x,
        y: legendBox.y,
        width: Math.min(14, legendBox.width),
        height: legendBox.height
      })
      const legendMark = pixelBounds(legendMarkView, isRedAccent)
      expect(legendMark.count, 'ISSUE INDEX 左侧菱形应有朱红实绘像素').toBeGreaterThan(2)
      expect(legendMark.right - legendMark.left).toBeLessThanOrEqual(6)
      expect(legendMark.bottom - legendMark.top).toBeLessThanOrEqual(8)
      const weekdayStyle = await weekdays.first().evaluate((node) => {
        const style = getComputedStyle(node)
        return {
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight
        }
      })
      expect(weekdayStyle).toMatchObject({ fontSize: '9px', fontWeight: '600', lineHeight: '9px' })
      expect(weekdayStyle.fontFamily, '星期沿用 A 的字族而非通用标签字族').toContain('Helvetica Neue')
      expect(weekdayStyle.fontFamily).toContain('Arial')
      expect(weekdayStyle.fontFamily, '星期须显式命中 A 的 Windows 中文平台字族').toContain(
        'Microsoft YaHei'
      )
      expect(weekdayStyle.fontFamily).not.toContain('Noto Sans SC')
      const weekdayFonts = await platformFontsForText(
        page,
        '[role="group"][aria-label^="期号日历"] span',
        '一'
      )
      expect(weekdayFonts.reduce((count, font) => count + font.glyphCount, 0)).toBeGreaterThan(0)
      expect(weekdayFonts, '星期实际平台字形应与原型 A 一致').toContainEqual(
        expect.objectContaining({
          familyName: 'Microsoft YaHei',
          postScriptName: 'MicrosoftYaHei-Bold',
          isCustomFont: false
        })
      )
      const monthFonts = await platformFontsForText(
        page,
        '[role="group"][aria-label^="期号日历"] [aria-live="polite"] span',
        '08'
      )
      expect(monthFonts.reduce((count, font) => count + font.glyphCount, 0)).toBeGreaterThan(0)
      if (monthFonts.some((font) => font.familyName === 'Noto Serif SC')) {
        expect(monthFonts, '月份实际平台字形应与原型 A 一致').toContainEqual(
          expect.objectContaining({
            familyName: 'Noto Serif SC',
            postScriptName: 'Noto-Serif-SC',
            isCustomFont: false
          })
        )
      } else {
        // 原型 A 的平台首选是 Noto Serif SC；CI Windows 镜像未安装时按声明回退到 Georgia。
        expect(monthFonts, '缺少 Noto Serif SC 时应回退到声明的 Georgia').toContainEqual(
          expect.objectContaining({
            familyName: 'Georgia',
            postScriptName: 'Georgia-Italic',
            isCustomFont: false
          })
        )
      }
      const monthNumber = calendar.getByText('08', { exact: true })
      const monthName = calendar.getByText('AUGUST', { exact: true })
      const monthTypography = await monthNumber.evaluate((node) => {
        const numberStyle = getComputedStyle(node)
        const numberBox = node.getBoundingClientRect()
        return {
          fontStyle: numberStyle.fontStyle,
          fontSynthesis: numberStyle.fontSynthesis,
          fontSize: numberStyle.fontSize,
          lineHeight: numberStyle.lineHeight,
          letterSpacing: numberStyle.letterSpacing,
          numberWidth: numberBox.width,
          numberHeight: numberBox.height
        }
      })
      expect(monthTypography).toMatchObject({
        fontStyle: 'italic',
        fontSynthesis: 'none',
        fontSize: '38px',
        lineHeight: '34.2px'
      })
      expect(monthTypography.numberWidth).toBeCloseTo(37.06, 1)
      expect(monthTypography.numberHeight).toBeCloseTo(34.19, 1)
      expect(Number.parseFloat(monthTypography.letterSpacing)).toBeCloseTo(-2.66, 1)
      const numberBox = (await monthNumber.boundingBox())!
      const monthNameBox = (await monthName.boundingBox())!
      const slashClip = {
        x: numberBox.x + numberBox.width + 1,
        y: numberBox.y - 2,
        width: Math.max(1, monthNameBox.x - numberBox.x - numberBox.width - 2),
        height: numberBox.height + 4
      }
      const slashView = await captureCssBox(page, slashClip)
      const slashInk = pixelBounds(slashView, isRedAccent, slashClip)
      expect(slashInk.count, '月份后的斜杠应有实绘朱红像素').toBeGreaterThan(20)
      expect(slashInk.right - slashInk.left).toBeGreaterThan(6)
      expect(slashInk.right - slashInk.left).toBeLessThan(9)
      expect(slashInk.bottom - slashInk.top).toBeGreaterThan(21.5)
      expect(slashInk.bottom - slashInk.top).toBeLessThan(27.5)
      const slashTop = pixelBounds(slashView, isRedAccent, {
        x: slashClip.x,
        y: slashClip.y,
        width: slashClip.width,
        height: slashClip.height / 3
      })
      const slashBottom = pixelBounds(slashView, isRedAccent, {
        x: slashClip.x,
        y: slashClip.y + slashClip.height * 2 / 3,
        width: slashClip.width,
        height: slashClip.height / 3
      })
      expect(slashBottom.centerX, '斜杠应从右上落向左下').toBeLessThan(slashTop.centerX - 3)
      await expect(monthName).toBeVisible()
      await expect(calendar.getByText('2026', { exact: true })).toBeVisible()
      await expect(calendar.locator('[aria-live="polite"]').getByText('2026年8月', { exact: true })).toBeAttached()

      const previous = calendar.getByRole('button', { name: '上个月' })
      const next = calendar.getByRole('button', { name: '下个月' })
      await expect(previous).toBeDisabled()
      await expect(next).toBeEnabled()
      const current = calendar.getByRole('button', { name: '2026年8月31日', exact: true })
      const blank = calendar.getByTitle('2026年8月29日 · 无期号')
      await expect(blank).toHaveCount(1)
      await expect(blank).toHaveAccessibleName('2026年8月29日，无期号')
      await expect(current).toHaveAttribute('aria-pressed', 'true')
      const today = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      await expect(today).toHaveAttribute('aria-current', 'date')
      const todayBox = (await today.boundingBox())!
      const todayView = await captureCssBox(page, todayBox)
      const todayRule = pixelBounds(todayView, isRedAccent, {
        x: todayBox.x + 4,
        y: todayBox.y + todayBox.height - 5,
        width: todayBox.width - 8,
        height: 5
      })
      expect(todayRule.count, '今天应在日期格底部显示朱红短线').toBeGreaterThan(2)

      await today.evaluate((node) => (node as HTMLElement).focus())
      await expect(today).toBeFocused()
      await page.waitForTimeout(200)
      await expect(current).toHaveAttribute('aria-pressed', 'true')
      const focus = await today.evaluate((node) => {
        const style = getComputedStyle(node)
        const panel = node.closest<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
        const box = node.getBoundingClientRect()
        const view = panel.getBoundingClientRect()
        return {
          outline: style.outlineStyle,
          width: style.outlineWidth,
          gap: style.outlineOffset,
          visible: box.top >= view.top && box.bottom <= view.bottom
        }
      })
      expect(focus.outline).toBe('solid')
      expect(Number.parseFloat(focus.width)).toBeGreaterThanOrEqual(1)
      expect(Number.parseFloat(focus.gap)).toBeGreaterThan(0)
      expect(focus.visible).toBe(true)
      expect(await panel.evaluate((node) => node.scrollLeft)).toBe(0)
      await scroller.evaluate((element) => { element.scrollTop = 220 })
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      await page.mouse.move(10, 10)
      await page.waitForTimeout(100)
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      const collapseForPosition = reader.getByRole('button', { name: '收起阅读小组件' })
      await collapseForPosition.press('Enter')
      const capsuleForPosition = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsuleForPosition).toBeFocused()
      await capsuleForPosition.press('Enter')
      await expect(collapseForPosition).toBeFocused()
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(220)
      expect(await panel.evaluate((node) => node.scrollLeft)).toBe(0)

      await next.click()
      const september = panel.getByRole('group', { name: '期号日历 2026年9月' })
      const longMonth = september.getByText('SEPTEMBER', { exact: true })
      await expect(longMonth).toBeVisible()
      const septemberLayout = await readEditorialLayout(page)
      const longMonthRect = await longMonth.evaluate((node) => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right, width: rect.width }
      })
      const septemberPreviousRect = await september.getByRole('button', { name: '上个月' }).evaluate((node) => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right, width: rect.width }
      })
      expect(septemberLayout.content, '最长月份应在 198px 内宽内完整排布').toMatchObject({ width: 198 })
      expect(longMonthRect.width).toBeGreaterThan(0)
      expect(longMonthRect.right, 'SEPTEMBER 不应越过左侧翻月键').toBeLessThanOrEqual(septemberPreviousRect.left)

    })
  }

  test('设备月、周日起始与四至六周收边', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-09-02')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'sunday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
    const dayCells = calendar.locator('button[aria-pressed], [title$="无期号"]')
    const saturday = (await readWeekdayBox(calendar, '六'))!
    const augustFirst = (await calendar.getByTitle('2026年8月1日 · 无期号').boundingBox())!
    expect(Math.abs(augustFirst.x + augustFirst.width / 2 - (saturday.x + saturday.width / 2))).toBeLessThan(1)
    expect(augustFirst.y).toBeGreaterThan(saturday.y + 8)
    expect(await dayCells.evaluateAll((nodes) =>
      new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size
    )).toBe(6)
    const today = calendar.locator('[aria-current="date"]')
    await expect(today).toHaveCount(1)
    await expect(today.locator('[aria-hidden="true"]')).toHaveCount(1)

    await calendar.getByRole('button', { name: '下个月' }).click()
    await expect(panel.getByRole('group', { name: '期号日历 2026年9月' })).toBeVisible()
    const september = panel.getByRole('group', { name: '期号日历 2026年9月' })
    expect(await september.locator('button[aria-pressed], [title$="无期号"]').evaluateAll((nodes) =>
      new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size
    )).toBe(5)
    await expect(september.getByRole('button', { name: '2026年9月2日', exact: true })).toBeVisible()
    expect(await september.locator('[aria-current="date"]').count()).toBe(0)
    await september.getByRole('button', { name: '上个月' }).click()
    const august = panel.getByRole('group', { name: '期号日历 2026年8月' })
    await expect(august.getByText('本月无期号', { exact: true })).toHaveCount(0)
  })

  test('月份范围跨年、空月与双向翻月', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 0, 2, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'dark', {
      articles: [editorialIssue('2025-12-31')],
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'editorial',
        juyaDarkStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'sunday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    let calendar = panel.getByRole('group', { name: '期号日历 2025年12月' })
    await expect(calendar.getByText('DECEMBER', { exact: true })).toBeVisible()
    await expect(calendar.getByText('2025', { exact: true })).toBeVisible()
    await expect(calendar.getByText('本月无期号', { exact: true })).toHaveCount(0)
    await expect(calendar.getByRole('button', { name: '2025年12月31日', exact: true })).toBeVisible()
    await expect(calendar.getByRole('button', { name: '上个月' })).toBeDisabled()
    await expect(calendar.getByRole('button', { name: '下个月' })).toBeEnabled()
  })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 今天无期号、今天与当前重合时的状态叠加`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: false },
            calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
          }
        }
      })
      await openFirstArticle(page)
      const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
      const calendar = panel.getByRole('group', { name: '期号日历 2026年8月' })
      const today = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
      await expect(today).toHaveAttribute('aria-current', 'date')
      await expect(today).toHaveAttribute('aria-pressed', 'true')
      const accent: [number, number, number] = themeMode === 'light'
        ? [138, 47, 43]
        : [200, 107, 95]
      const onAccent: [number, number, number] = themeMode === 'light'
        ? [250, 246, 238]
        : [22, 19, 16]
      const paperRgb: [number, number, number] = themeMode === 'light'
        ? [251, 249, 244]
        : [19, 18, 16]
      const todayBox = (await today.boundingBox())!
      const combined = await captureCssBox(page, todayBox)
      expect(colorDistance(pixelAt(combined, todayBox.x + 5, todayBox.y + 5), accent))
        .toBeLessThan(18)
      const combinedMarker = pixelBounds(
        combined,
        (rgb) => colorDistance(rgb, onAccent) < 70,
        {
          x: todayBox.x + todayBox.width / 2 - 5,
          y: todayBox.y + todayBox.height - 5,
          width: 10,
          height: 4
        }
      )
      expect(combinedMarker.count, '当前期与今天重合时反白短线仍须可见').toBeGreaterThan(2)

      const blankToday = calendar.getByTitle('2026年8月29日 · 无期号')
      await expect(blankToday).not.toHaveAttribute('aria-current', 'date')

      await page.clock.setSystemTime(new Date(2026, 7, 29, 13, 4, 5))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(today).not.toHaveAttribute('aria-current', 'date')
      await expect(blankToday).toHaveAttribute('aria-current', 'date')
      const blankBox = (await blankToday.boundingBox())!
      const blankView = await captureCssBox(page, blankBox)
      expect(colorDistance(pixelAt(blankView, blankBox.x + 5, blankBox.y + 5), paperRgb))
        .toBeLessThan(15)
      const blankMarker = pixelBounds(blankView, isRedAccent, {
        x: blankBox.x + 4,
        y: blankBox.y + blankBox.height - 5,
        width: blankBox.width - 8,
        height: 5
      })
      expect(blankMarker.count, '无期号的今天仍显示朱红短线').toBeGreaterThan(2)
      const previousTodayView = await captureCssBox(page, todayBox)
      const previousTodayMark = pixelBounds(previousTodayView, (rgb) => colorDistance(rgb, onAccent) < 70, {
        x: todayBox.x + 4,
        y: todayBox.y + todayBox.height - 5,
        width: todayBox.width - 8,
        height: 5
      })
      expect(previousTodayMark.count, '今天移走后旧日期不再保留标记').toBe(0)
    })
  }

  test('今天无期号、当前期中位置与同月空月保留各自语义', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2027, 0, 2, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'dark', {
      articles: [editorialIssue('2026-12-31')],
      settings: {
        themeMode: 'dark',
        juyaLightStyleId: 'editorial',
        juyaDarkStyleId: 'editorial',
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: false },
          calendar: { ...widgets.calendar, initialMonth: 'issue', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    const panel = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    const calendar = panel.getByRole('group', { name: '期号日历 2026年12月' })
    const current = calendar.getByRole('button', { name: '2026年12月31日', exact: true })
    await expect(current).toHaveAttribute('aria-pressed', 'true')
    await expect(current).not.toHaveAttribute('aria-current', 'date')
    await calendar.getByRole('button', { name: '下个月' }).click()
    const september = panel.getByRole('group', { name: '期号日历 2027年1月' })
    const emptyNote = september.getByText('本月无期号', { exact: true })
    await expect(emptyNote).toBeVisible()
    const emptyBox = (await emptyNote.boundingBox())!
    const emptyView = await captureCssBox(page, emptyBox)
    const emptyStar = pixelBounds(emptyView, isRedAccent, {
      x: emptyBox.x,
      y: emptyBox.y,
      width: 12,
      height: emptyBox.height
    })
    expect(emptyStar.count, '空月旁注前应有朱红四角星').toBeGreaterThan(3)
    expect(emptyStar.right - emptyStar.left).toBeGreaterThan(7)
    expect(emptyStar.right - emptyStar.left).toBeLessThanOrEqual(9.5)
    expect(emptyStar.bottom - emptyStar.top).toBeGreaterThan(7)
    expect(emptyStar.bottom - emptyStar.top).toBeLessThanOrEqual(9.5)
    await expect(september.locator('[aria-current="date"]')).toHaveCount(1)
    const today = september.getByTitle('2027年1月2日 · 无期号')
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(september.getByRole('button', { name: '2027年1月2日', exact: true })).toHaveCount(0)
    await september.getByRole('button', { name: '上个月' }).click()
    await expect(calendar).toBeVisible()

    const currentBox = (await current.boundingBox())!
    expect(currentBox.width).toBeGreaterThan(20)
  })
})

test('@editorial-t03 三档胶囊按启用组合显示微型书眉与月历', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  const combinations = [
    { clock: true, calendar: true, width: 72 },
    { clock: true, calendar: false, width: 52 },
    { clock: false, calendar: true, width: 28 }
  ]

  for (const combination of combinations) {
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: {
          ...widgets,
          clock: { ...widgets.clock, enabled: combination.clock },
          calendar: { ...widgets.calendar, enabled: combination.calendar }
        }
      }
    })
    await openFirstArticle(page)
    await panelCollapse(page)
    const reader = activeTab(page)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    await expectVisualsStable(capsule)

    const paper = await capsule.evaluate((button) => {
      const box = button.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        width: box.width,
        height: box.height,
        ariaLabel: button.getAttribute('aria-label'),
        title: button.getAttribute('title'),
        focusOutline: style.outlineStyle,
        radius: style.borderTopLeftRadius,
        shadow: style.boxShadow,
        scrollbarOutline: getComputedStyle(button.closest('.reading-stage')!.querySelector('.view-scroll')!, '::-webkit-scrollbar').outlineStyle
      }
    })
    const visual = await readCapsuleVisual(page, capsule, 'light')
    expect(paper.width).toBe(combination.width)
    expect(paper.height).toBe(28)
    expect(paper.ariaLabel).toBe('展开阅读小组件')
    expect(paper.title).toBe(combination.clock && combination.calendar
      ? '展开本地时钟和期号日历'
      : combination.clock ? '展开本地时钟' : '展开期号日历')
    expect(paper.radius).toBe('1px')
    expect(paper.shadow).toMatch(/^rgb\([^)]*\) 2px 0px 0px 0px inset/)
    expect(paper.shadow).toContain('0px 2px 5px')
    expect(paper.scrollbarOutline).toBe('none')
    expect(visual.lineRows.length, '胶囊应实绘两条朱红细线').toBeGreaterThanOrEqual(2)
    expect(visual.lineRows[0]!.width).toBeCloseTo(5, 0)
    expect(visual.lineRows[1]!.width).toBeCloseTo(5, 0)
    expect(visual.lineRows[1]!.row - visual.lineRows[0]!.row).toBeLessThanOrEqual(2)
    expect(visual.corner.count, '右下角应有实绘折角').toBeGreaterThan(2)
    expect(visual.corner.right - visual.corner.left).toBeLessThanOrEqual(7)
    expect(visual.corner.bottom - visual.corner.top).toBeLessThanOrEqual(7)
    if (combination.clock) {
      await expect(capsule).toHaveAccessibleDescription('01:04 PM')
      const timeBox = (await capsule.getByRole('time').boundingBox())!
        const mini = pixelBounds(visual.view, (rgb) =>
          !isRedAccent(rgb) && colorDistance(rgb, [255, 255, 255]) > 24, {
        x: timeBox.x,
        y: timeBox.y,
        width: timeBox.width,
        height: timeBox.height
      })
      expect(mini.count, '微型时分应按当前墨色实绘').toBeGreaterThan(4)
      expect(mini.bottom - mini.top).toBeGreaterThan(5)
      expect(mini.bottom - mini.top).toBeLessThan(15)
      if (!combination.calendar) {
        const afterTime = pixelBounds(visual.view, (rgb) =>
          !isRedAccent(rgb) && colorDistance(rgb, [255, 255, 255]) > 24, {
          x: timeBox.x + timeBox.width + 3,
          y: visual.box.y + 6,
          width: Math.max(1, visual.box.x + visual.box.width - 8 - (timeBox.x + timeBox.width + 3)),
          height: visual.box.height - 12
        })
        expect(afterTime.count, '仅时钟胶囊右侧不得出现月历图记').toBe(0)
      }
    }
    if (combination.calendar) {
      const mark = expectCalendarMarkVisual(
        visual,
        'light',
        combination.clock ? 'clock-and-calendar' : 'calendar-only'
      )
      if (combination.clock) {
        const slash = pixelBounds(visual.view, isRedAccent, {
          x: visual.box.x + 18,
          y: visual.box.y + 5,
          width: Math.max(1, mark.left - visual.box.x - 20),
          height: visual.box.height - 10
        })
        expect(slash.count, '双开胶囊夹在时与月历记号之间的朱红斜杠应可见').toBeGreaterThan(2)
      }
    } else {
      const star = pixelBounds(visual.view, isRedAccent, {
        x: visual.box.x + 7,
        y: visual.box.y + 5,
        width: visual.box.width - 14,
        height: visual.box.height - 10
      })
      expect(star.count, '仅时钟胶囊应显示朱红星号').toBeGreaterThan(3)
    }
  }

  await loadApp(page, 'default', {
    settings: {
      themeMode: 'dark',
      juyaLightStyleId: 'editorial',
      juyaDarkStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: widgets
    }
  })
  await openFirstArticle(page)
  await panelCollapse(page)
  const darkCapsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(darkCapsule).toBeVisible()
  const darkVisual = await readCapsuleVisual(page, darkCapsule, 'dark')
  expectCalendarMarkVisual(darkVisual, 'dark', 'clock-and-calendar')
  await expect(darkCapsule).toHaveAccessibleDescription('01:04 PM')
})

test('@editorial-t03 鼠标移入回退、按压不移动、键盘与减少动态效果仍可开合', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'dark',
      juyaLightStyleId: 'editorial',
      juyaDarkStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: widgets
    }
  })
  await openFirstArticle(page)
  await expect(activeTab(page).getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  const collapse = activeTab(page).getByRole('button', { name: '收起阅读小组件' })
  await collapse.click()
  const reader = activeTab(page)
  const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true, includeHidden: true })
  await expect(capsule).toBeVisible()
  const secondLineWidth = async (): Promise<number> =>
    (await readCapsuleVisual(page, capsule, 'dark')).lineRows.at(-1)?.width ?? 0
  await expect.poll(secondLineWidth).toBeCloseTo(5, 0)
  const box = (await capsule.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(secondLineWidth).toBeLessThanOrEqual(4)
  await page.mouse.move(10, 400)
  await expect.poll(secondLineWidth).toBeCloseTo(5, 0)
  await expect(capsule).toHaveAttribute('title', '展开本地时钟和期号日历')

  const shadowClip = {
    x: box.x - 1,
    y: box.y - 1,
    width: box.width + 8,
    height: box.height + 9
  }
  const shadowBefore = await captureCssBox(page, shadowClip)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(150)
  expect(await secondLineWidth()).toBeLessThanOrEqual(4)
  expect(await capsule.boundingBox()).toEqual(box)
  const shadowPressed = await captureCssBox(page, shadowClip)
  expect(rasterMetrics(shadowBefore, shadowPressed, {
    x: box.x + 2,
    y: box.y + box.height,
    width: box.width - 4,
    height: 6
  }).changedPixels, '悬停和按压不得改变胶囊外侧阴影').toBe(0)
  await page.mouse.up()
  await expect(panel).toHaveCount(1)
  await expectEditorialOpen(reader)
  await waitForEditorialPanelOpen(page)
  const panelBox = (await panel.boundingBox())!
  // 纸面 opacity 到 1 时时钟（60ms 延迟）与日历（100ms 延迟）仍在淡入，基准图必须取在展开终态。
  await waitForEditorialClipStable(page, panelBox)
  const restGeometry = await readEditorialVisualGeometry(page)
  const panelBefore = await captureCssBox(page, panelBox)
  await page.mouse.move(panelBox.x + 8, panelBox.y + 100)
  await waitForEditorialClipStable(page, panelBox)
  const hoverGeometry = await readEditorialVisualGeometry(page)
  expect(hoverGeometry.panel, '悬停不得挪动纸面').toEqual(restGeometry.panel)
  expect(hoverGeometry.clock, '悬停不得挪动时钟').toEqual(restGeometry.clock)
  expect(hoverGeometry.calendar, '悬停不得挪动日历').toEqual(restGeometry.calendar)
  const panelAfter = await captureCssBox(page, panelBox)
  expect(rasterMetrics(panelBefore, panelAfter).changedPixels, '纸面悬停不得新增阴影或挪动内容').toBe(0)

  await collapse.press('Enter')
  await expect(capsule).toBeFocused()
  expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle))
    .toBe('solid')
  expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
    .toBe('rgb(208, 138, 125)')
  expect(await capsule.evaluate((node) => getComputedStyle(node).outlineWidth)).toBe('2px')
  const focusBefore = await captureCssBox(page, (await capsule.boundingBox())!)
  await waitForAnimationFrames(page)
  const focusAfter = await captureCssBox(page, focusBefore.clip)
  expect(rasterMetrics(focusBefore, focusAfter).changedPixels, '键盘焦点到位后不应残留开合动画').toBe(0)
  await capsule.press('Space')
  await expectEditorialOpen(reader)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reducedCollapse = activeTab(page).getByRole('button', { name: '收起阅读小组件' })
  await reducedCollapse.press('Enter')
  const reducedCapsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
  await expect(reducedCapsule).toBeFocused()
  const reducedBox = (await reducedCapsule.boundingBox())!
  const reducedBefore = await readCapsuleVisual(page, reducedCapsule, 'dark')
  await page.mouse.move(reducedBox.x + reducedBox.width / 2, reducedBox.y + reducedBox.height / 2)
  await page.mouse.down()
  const reducedPressed = await readCapsuleVisual(page, reducedCapsule, 'dark')
  await waitForAnimationFrames(page)
  expect(await reducedCapsule.boundingBox()).toEqual(reducedBox)
  expect({
    left: reducedPressed.corner.left,
    top: reducedPressed.corner.top,
    right: reducedPressed.corner.right,
    bottom: reducedPressed.corner.bottom
  }, '减少动效时悬停和按压不得让角标发生形变').toEqual({
    left: reducedBefore.corner.left,
    top: reducedBefore.corner.top,
    right: reducedBefore.corner.right,
    bottom: reducedBefore.corner.bottom
  })
  await page.mouse.up()
  await expectEditorialOpen(activeTab(page))
})

test('@editorial-t03 全关不出现胶囊，恢复后保留三种组合', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await loadApp(page, 'default', {
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: { ...widgets, enabled: true }
    }
  })
  await openFirstArticle(page)
  const settingsTab = page.getByRole('button', { name: '2026-08-28', exact: true })
  await openSettings(page)
  await page.getByRole('switch', { name: '启用阅读小组件' }).uncheck()
  await settingsTab.click()
  const reader = activeTab(page)
  await expect(widgetPanel(reader, true)).toHaveCount(0)
  await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toHaveCount(0)
  await openSettings(page)
  await page.getByRole('switch', { name: '启用阅读小组件' }).check()
  await settingsTab.click()
  await expectEditorialOpen(reader)
  expect(await preferenceWrites(page, 'readingWidgets')).toEqual([false, true])
})

test.describe('@editorial-t03 亮暗开合序列', () => {
  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 同一入口连续收起、反向、失焦与键盘打开`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: false,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      await expectEditorialClosed(reader)
      await capsule.click()
      await expectEditorialOpen(reader)
      await expect(capsule).toBeHidden()
      await collapse.press('Enter')
      await expectEditorialClosed(reader)
      await expect(capsule).toBeFocused()
      await capsule.press('Enter')
      await expectEditorialOpen(reader)
      await expect(collapse).toBeFocused()
      await collapse.press('Space')
      await expectEditorialClosed(reader)
      await expect(capsule).toBeFocused()
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.screenshot({
        path: evidencePath('T03', `e2e-sequence-${themeMode}.png`)
      })
    })
  }
})

test.describe('@editorial-t04 双开共享刊纸', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 时钟与索引共享左版心，单开切换无残留`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, themeMode === 'dark' ? 'dark' : 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      const readout = clock.getByRole('time')
      const weekStart = calendar.locator('span').filter({ hasText: /^一$/ })
      const geometry = () => readEditorialLayout(page)

      await expectEditorialOpen(reader)
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      const saturday = (await readWeekdayBox(calendar, '六'))!
      const both = await geometry()
      const bothSeparators = await readEditorialSeparatorRows(page, panel)
      expect(bothSeparators, JSON.stringify(both)).not.toEqual([])
      expect(new Set(bothSeparators.map((line) => line.row)).size, '双开只保留一条连续分隔线').toBeLessThanOrEqual(3)
      for (const line of bothSeparators) {
        expect(line.width).toBeGreaterThan(100)
        expect(line.row).toBeGreaterThanOrEqual(both.clock!.bottom - 4)
        expect(line.row).toBeLessThanOrEqual(both.calendar!.top + 1)
      }
      expect(both.calendar!.top).toBeGreaterThan(both.readout!.bottom)
      expect(both.calendar!.top).toBeCloseTo(both.clock!.bottom + 12, 0)
      expect(both.month!.left).toBeCloseTo(both.readout!.left, 5)
      expect(both.week!.left).toBeCloseTo(both.grid!.left, 0)
      expect(both.week!.right).toBeCloseTo(both.grid!.right, 0)
      expect(both.firstDay!.left).toBeGreaterThan(saturday.x)
      expect(both.firstDay!.right).toBeLessThanOrEqual(both.week!.right + 0.5)
      expect(both.scrollHeight).toBeLessThanOrEqual(both.clientHeight)
      expect(both.scrollWidth).toBeLessThanOrEqual(both.clientWidth)
      expect(both.calendar!.right).toBeLessThanOrEqual(both.paper!.right)
      expect(both.paper!.height).toBeLessThanOrEqual(720)
      expect(both.content, '198px 内宽与 3px 稳定滚动槽须同时成立').toMatchObject({
        width: 198,
        gutter: 3
      })
      await reader.screenshot({ path: evidencePath('T04', `e2e-both-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '期号日历', exact: true }).uncheck()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(calendar).toHaveCount(0)
      await expect(clock).toBeVisible()
      await expect(readout).toMatchAriaSnapshot('- time: 06:34:05 AM')
      const clockOnly = await geometry()
      expect(await readEditorialSeparatorRows(page, panel), '仅时钟时不得残留分隔线').toEqual([])
      expect(clockOnly.paper!.height).toBeLessThan(both.paper!.height)
      expect(clockOnly.content).toEqual(both.content)
      await reader.screenshot({ path: evidencePath('T04', `e2e-clock-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).uncheck()
      await page.getByRole('switch', { name: '期号日历', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      await expect(clock).toHaveCount(0)
      await expect(calendar).toBeVisible()
      await expect(weekStart).toHaveText('一')
      await expect(calendar.locator('button[aria-pressed], [title$="无期号"]')).toHaveCount(31)
      const calendarOnly = await geometry()
      expect(await readEditorialSeparatorRows(page, panel), '仅日历时不得残留分隔线').toEqual([])
      expect(calendarOnly.paper!.height).toBeLessThan(both.paper!.height)
      expect(calendarOnly.content).toEqual(both.content)
      await reader.screenshot({ path: evidencePath('T04', `e2e-calendar-${themeMode}.png`) })

      await openSettings(page)
      await page.getByRole('switch', { name: '本地时钟', exact: true }).check()
      await page.getByRole('button', { name: '2026-08-28', exact: true }).click()
      const bothAgain = await geometry()
      const separatorsAgain = await readEditorialSeparatorRows(page, panel)
      expect(separatorsAgain, JSON.stringify(bothAgain)).not.toEqual([])
      expect(new Set(separatorsAgain.map((line) => line.row)).size, '恢复双开后分隔线重现').toBeLessThanOrEqual(3)
      for (const line of separatorsAgain) {
        expect(line.width).toBeGreaterThan(100)
        expect(line.row).toBeGreaterThanOrEqual(bothAgain.clock!.bottom - 4)
        expect(line.row).toBeLessThanOrEqual(bothAgain.calendar!.top + 1)
      }
      expect(bothAgain.calendar!.top).toBeGreaterThan(bothAgain.readout!.bottom)
      expect(bothAgain.calendar!.top).toBeCloseTo(bothAgain.clock!.bottom + 12, 0)
      await expect(panel.getByRole('group', { name: '阅读小组件', exact: true })).toHaveCount(0)
      await expect(panel.getByRole('group', { name: '本地时钟' })).toHaveCount(1)
      await expect(calendar.getByTitle(/2026年8月31日/)).toBeVisible()
    })
  }
})

test.describe('@editorial-t05 刊纸开合', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('滚动口临时收窄继承通用判定，恢复宽窗后保持偏好与正文滚动位置', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = capsuleButton(reader)
    await expectEditorialClosed(reader)
    const expandedWrites = (): Promise<boolean[]> => preferenceWrites(page)
    await clearStubCalls(page)
    const stageWidth = await reader.evaluate((reader) => reader.querySelector<HTMLElement>('.reading-stage')!.getBoundingClientRect().width)
    await reader.evaluate((reader) => {
      const view = reader.querySelector<HTMLElement>('.view-scroll')!
      view.style.width = '0px'
      view.style.flex = 'none'
    })
    await page.waitForTimeout(30)
    await capsule.click()
    await expectEditorialOpen(reader)
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    await reader.evaluate((reader) => reader.querySelector<HTMLElement>('.view-scroll')!.style.setProperty('width', `${reader.querySelector<HTMLElement>('.reading-stage')!.getBoundingClientRect().width}px`))
    await page.waitForTimeout(30)
    await reader.evaluate((reader) => {
      const view = reader.querySelector<HTMLElement>('.view-scroll')!
      view.style.removeProperty('width')
      view.style.removeProperty('flex')
    })
    await page.waitForTimeout(30)
    await expectEditorialClosed(reader)
    expect(await expandedWrites(), '零宽临时展开与恢复不得改写宽窗偏好').toEqual([])
    await reader.evaluate((reader) => {
      reader.querySelector<HTMLElement>('.view-scroll')!.scrollTop = 220
    })
    await expect.poll(() => reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(220)
    await capsule.click()
    await expectEditorialOpen(reader)
    await page.waitForTimeout(240)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    expect(stageWidth).toBeGreaterThan(1000)
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expect.poll(() => reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(220)
    await expect.poll(expandedWrites).toEqual([true])
  })

  test('整纸随内容缩放，不把根容器当正文列', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    for (const uiZoom of [1, 1.2, 2] as const) {
      await loadApp(page, 'default', {
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          uiZoom,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const capsule = capsuleButton(reader)
      const measurement = () => panel.evaluate((panel) => {
        const root = panel.parentElement as HTMLElement
        const column = root.closest('.reading-stage')!.querySelector<HTMLElement>('.juya-issue')!
        const view = root.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
        const zoomLayer = column.closest<HTMLElement>('[style]')!
        return {
          zoom: zoomLayer.style.zoom || '1',
          rootWidth: root.offsetWidth,
          paperWidth: panel.offsetWidth,
          paperRight: panel.getBoundingClientRect().right,
          rootRight: root.getBoundingClientRect().right,
          columnRight: column.getBoundingClientRect().right,
          viewRight: view.getBoundingClientRect().right
        }
      })
      expect(Number((await measurement()).zoom)).toBe(uiZoom)
      const layout = await measurement()
      const expanded = await panel.isVisible()
      if (uiZoom === 1) expect(expanded, JSON.stringify(layout)).toBe(true)
      if (!expanded) {
        await expect(capsule).toBeVisible()
      } else {
        await expect(panel).toBeVisible()
        await expect.poll(async () => (await measurement()).rootWidth).toBeCloseTo(224, 0)
        expect(layout.paperRight - layout.rootRight, JSON.stringify(layout)).toBeCloseTo(0, 0)
        expect(layout.paperRight - layout.viewRight, JSON.stringify(layout)).toBeLessThanOrEqual(0)
        expect(layout.paperRight).toBeGreaterThan(layout.columnRight)
        await expect(panel.getByRole('group', { name: '期号日历 2026年8月' })).toBeVisible()
        expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      }
    }
  })

  test('指针展开与收起保留完整刊纸，首帧不显示键盘焦点', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const foldBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
    await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
    const capsuleBox = (await capsule.boundingBox())!
    const geometry = () => panel.evaluate((node) => {
      const root = node.parentElement!
      const box = node.getBoundingClientRect()
      return {
        rootWidth: root.getBoundingClientRect().width,
        paperWidth: box.width,
        focusVisible: document.activeElement?.matches(':focus-visible') ?? false
      }
    })
    await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
    await page.waitForTimeout(32)
    const firstFrame = await geometry()
    expect(firstFrame.focusVisible).toBe(false)
    expect(firstFrame.rootWidth).toBeCloseTo(224, 0)
    expect(firstFrame.paperWidth).toBeGreaterThan(100)
    await page.waitForTimeout(240)
    expect((await geometry()).paperWidth).toBeCloseTo(224, 0)
  })

  test('固定入口连续反向，最终服从最后一次输入', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const clip = await editorialMotionClip(page, reader)
    const openBaseline = await captureCssBox(page, clip)
    const foldBox = (await collapse.boundingBox())!
    await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
    await expectEditorialExpanded(reader, false)
    await waitForEditorialClipStable(page, clip)
    const closedBaseline = await captureCssBox(page, clip)
    const box = await capsule.boundingBox()
    if (!box) throw new Error('Missing capsule')
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(55)
    const beforeReverse = await captureCssBox(page, clip)
    expect(isIntermediateVisual(beforeReverse, closedBaseline, openBaseline)).toBe(true)
    await page.mouse.click(point.x, point.y)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeFocused()
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(collapse).toBeFocused()
    await waitForEditorialClipStable(page, clip)
    expect(await panel.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(224, 0)
    await expect(capsule).toBeHidden()
  })

  test('展开中途反向点击固定入口，纸面从当前画面接续收起', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 11, 19, 16, 30, 5))
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const motion = await createEditorialMotionSampler(reader)
    const capsuleBox = (await capsule.boundingBox())!
    const clickPoint = { x: capsuleBox.x + capsuleBox.width / 2, y: capsuleBox.y + capsuleBox.height / 2 }
    const clip = await editorialMotionClip(page, reader)
    await page.mouse.move(10, 500)
    const closedBaseline = await captureCssBox(page, clip)
    await page.mouse.click(clickPoint.x, clickPoint.y)
    await expectEditorialExpanded(reader, true)
    await waitForEditorialClipStable(page, clip)
    const openBaseline = await captureCssBox(page, clip)
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const foldBox = (await fold.boundingBox())!
    const foldPoint = { x: foldBox.x + foldBox.width / 2, y: foldBox.y + foldBox.height / 2 }
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await waitForEditorialClipStable(page, clip)

    // 反向必须从产品展开的半途接续：先在页面内按 rAF 等可见展开到半途（0.55–0.8）再点。
    // 反向过渡会按已完成进度缩短时长，一次截图往返就能跨过整段，故点击后把动画时钟停在
    // 反向的可见帧上取图，取完立即恢复；点击、过渡与终态仍是产品自己的时序。
    const timeline = await page.context().newCDPSession(page)
    await timeline.send('Animation.enable')
    await motion.evaluate((sampler) => sampler.start())
    let reverseFrame: RasterView | null = null
    try {
      // 取样期间把动画时钟放慢到 1/4，且必须在展开点击之前生效；0.5 倍时满载的 rAF
      // 仍可能一帧跨过 0.55–0.8 的可见半途。
      await timeline.send('Animation.setPlaybackRate', { playbackRate: SLOWED_MOTION_RATE / 2 })
      await page.mouse.click(clickPoint.x, clickPoint.y)
      await waitForEditorialProgress(motion, { expanded: 'true', minOpacity: 0.55, maxOpacity: 0.8 })
      await page.mouse.click(clickPoint.x, clickPoint.y)
      await waitForAnimationFrames(page)
      await timeline.send('Animation.setPlaybackRate', { playbackRate: 0 })
      reverseFrame = await captureCssBox(page, clip)
    } finally {
      await timeline.send('Animation.setPlaybackRate', { playbackRate: 1 })
      await timeline.detach()
    }
    const reverseSamples = (await motion.evaluate((sampler) => sampler.stop()))
      .filter((sample) => sample.expanded === 'false' && sample.panel.visibility === 'visible')
    await motion.dispose()

    await expectEditorialExpanded(reader, false)
    expect(reverseFrame && isIntermediateVisual(reverseFrame, closedBaseline, openBaseline),
      '反向点击后画面应从展开半途继续收拢').toBe(true)
    // 逐帧采样记录的是产品自己画出来的中间值：起点接续展开半途，之后单向收拢，四层都不缩放。
    expect(reverseSamples.length, '反向收起应采到可见过程').toBeGreaterThan(0)
    expect(reverseSamples[0]!.panel.opacity, '反向应从展开半途接续，而不是从终态重放').toBeGreaterThan(0.05)
    expect(reverseSamples[0]!.panel.opacity).toBeLessThan(0.98)
    for (const sample of reverseSamples) {
      expect(sample.panel.transform, '反向收起不得整体缩放纸面').toBe('none')
      expect(sample.panel.sx).toBeCloseTo(1, 2)
      expect(sample.panel.sy).toBeCloseTo(1, 2)
      expect(sample.clock, '反向收起时时钟几何丢失').not.toBeNull()
      expect(sample.clock!.sx).toBeCloseTo(1, 2)
      expect(sample.clock!.sy).toBeCloseTo(1, 2)
      expect(sample.day, '反向收起时日期格几何丢失').not.toBeNull()
      expect(sample.day!.sx).toBeCloseTo(1, 2)
      expect(sample.day!.sy).toBeCloseTo(1, 2)
    }
    for (let index = 1; index < reverseSamples.length; index += 1) {
      expect(reverseSamples[index]!.panel.opacity, '收拢不得回头，也不得跳到终态再回来')
        .toBeLessThanOrEqual(reverseSamples[index - 1]!.panel.opacity + 0.02)
      expect(reverseSamples[index]!.panel.clipLeft, '收拢不得回头，也不得跳到终态再回来')
        .toBeGreaterThanOrEqual(reverseSamples[index - 1]!.panel.clipLeft - 0.5)
    }
    await page.mouse.move(10, 500)
    await waitForEditorialClipStable(page, clip)
    const closedAgain = await captureCssBox(page, clip)
    expect(rasterMetrics(closedAgain, closedBaseline).meanDelta).toBeLessThan(0.15)
    await expect(capsule).toBeVisible()
    await expect(panel).toBeHidden()
    await expectVisualsStable(capsule, 200)
  })

  test('鼠标收起过程中刊纸保持当前布局，完成后再承接胶囊', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const openHeight = (await panel.boundingBox())!.height
    const collapseBox = (await reader.getByRole('button', { name: '收起阅读小组件' }).boundingBox())!
    await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
    await expectEditorialExpanded(reader, false)
    const closingHeight = (await panel.boundingBox())!.height
    expect(closingHeight, `${openHeight} -> ${closingHeight}`).toBeGreaterThan(100)
    await expect(panel).toBeHidden()
    await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()
  })

  test('收起后立即反向，纸面与胶囊从当前画面接续', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 11, 19, 16, 30, 5))
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const motion = await createEditorialMotionSampler(reader)
    const clip = await editorialMotionClip(page, reader)
    const openBaseline = await captureCssBox(page, clip)
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const foldPoint = await centerOf(fold)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await waitForEditorialClipStable(page, clip)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const capsuleBox = (await capsule.boundingBox())!
    await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
    await expectEditorialExpanded(reader, true)
    await waitForEditorialClipStable(page, clip)

    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(60)
    const closing = await motion.evaluate((sampler) => sampler.read())
    expect(closing.panel.visibility, '收起应处于半途画面').toBe('visible')
    expect(closing.panel.opacity).toBeGreaterThan(0.05)
    expect(closing.panel.opacity).toBeLessThan(0.995)
    expect(closing.panel.clipLeft).toBeGreaterThan(1)
    expect(closing.capsule.visibility, '反向前胶囊已可承接指针').toBe('visible')
    const box = (await capsule.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expectEditorialExpanded(reader, true)
    const afterReverse = await motion.evaluate((sampler) => sampler.read())
    await motion.dispose()
    expect(afterReverse.panel.visibility, '反向展开应从当前半途画面接续').toBe('visible')
    expect(afterReverse.panel.opacity).toBeGreaterThan(0.02)
    expect(afterReverse.panel.opacity).toBeLessThan(0.995)
    expect(afterReverse.panel.clipLeft).toBeGreaterThan(0)
    expect(afterReverse.panel.clipLeft).toBeLessThan(77)
    await waitForEditorialClipStable(page, clip)
    const reopened = await captureCssBox(page, clip)
    expect(rasterMetrics(reopened, openBaseline).meanDelta).toBeLessThan(0.15)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    await expect(capsule).toBeHidden()
  })

  test('胶囊移出后第二线从悬停值恢复', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: false,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const capsule = activeTab(page).getByRole('button', { name: '展开阅读小组件' })
    await expect(capsule).toBeVisible()
    const ruleWidth = async (): Promise<number> =>
      (await readCapsuleVisual(page, capsule, 'light')).lineRows.at(-1)?.width ?? 0
    await expect.poll(ruleWidth).toBeCloseTo(5, 0)
    const box = (await capsule.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect.poll(ruleWidth).toBeLessThanOrEqual(4)
    await page.mouse.move(10, 400)
    await expect.poll(ruleWidth, { timeout: 2_000 }).toBeCloseTo(5, 0)
  })

  for (const themeMode of ['light', 'dark'] as const) {
    test(`${themeMode} 鼠标收起中失焦后首次键盘进入胶囊显示焦点框，动画结束不滞留纸框`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      await waitForEditorialPanelOpen(page)
      const hitProbe = await installEditorialHitProbe(page, panel)
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      const collapseBox = (await collapse.boundingBox())!
      await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toBeVisible()
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
      await capsule.evaluate((node) => (node as HTMLButtonElement).blur())
      await focusCapsuleWithKeyboard(page, capsule)
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      const focusedVisual = await readCapsuleVisual(page, capsule, themeMode)
      expect(focusedVisual.lineRows.length, '键盘焦点进入胶囊后红线须立即完整实绘').toBeGreaterThanOrEqual(2)
      for (const line of focusedVisual.lineRows.slice(-2)) expect(line.width).toBeCloseTo(5, 0)
      const focusedBox = focusedVisual.box
      const focusedClip = {
        x: focusedBox.x - 5,
        y: focusedBox.y - 5,
        width: focusedBox.width + 10,
        height: focusedBox.height + 10
      }
      const focusedView = await captureCssBox(page, focusedClip)
      const focusRgb: [number, number, number] = themeMode === 'light' ? [138, 47, 43] : [208, 138, 125]
      expect(regionPixels(focusedView, focusedClip, (rgb) => colorDistance(rgb, focusRgb) < 65),
        '键盘焦点进入胶囊后须立即实绘完整焦点框').toBeGreaterThan(12)
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await readEditorialRootBox(reader)).height).toBeLessThan(40)
      await expect.poll(async () => (await capsule.boundingBox())?.height ?? 0).toBeLessThan(40)
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expectCollapsedEditorialHitProbe(page, hitProbe)
    })

    test(`${themeMode} 减少动态效果时鼠标收起后键盘进入立即显示焦点框`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      await waitForEditorialPanelOpen(page)
      const hitProbe = await installEditorialHitProbe(page, panel)
      const collapse = reader.getByRole('button', { name: '收起阅读小组件' })
      const collapseBox = (await collapse.boundingBox())!
      await page.mouse.click(collapseBox.x + collapseBox.width / 2, collapseBox.y + collapseBox.height / 2)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expect(capsule).toBeVisible()
      await expect(capsule).toBeFocused()
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(false)
      await expect(panel).toBeHidden()
      await expect.poll(async () => (await readEditorialRootBox(reader)).height).toBeLessThan(40)
      await expect.poll(async () => (await capsule.boundingBox())?.height ?? 0).toBeLessThan(40)
      await capsule.evaluate((node) => (node as HTMLButtonElement).blur())
      await focusCapsuleWithKeyboard(page, capsule)
      expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
      await expect.poll(() => capsule.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
      expect(await capsule.evaluate((node) => getComputedStyle(node).outlineColor))
        .toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      await expectCollapsedEditorialHitProbe(page, hitProbe)
    })

    test(`${themeMode} 鼠标收起连续收拢纸面，中途反向从当前画面接续`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.clock.setFixedTime(new Date(2026, 11, 19, 16, 30, 5))
      await loadApp(page, 'default', {
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      await waitForEditorialPanelOpen(page)
      const motion = await createEditorialMotionSampler(reader)
      const clip = await editorialMotionClip(page, reader)
      await page.mouse.move(10, 500)
      // 基准图必须取在展开终态：时钟 60ms 延迟、日历 100ms 延迟，opacity 到 1 时两层仍在淡入。
      await waitForEditorialClipStable(page, clip)
      const openSettled = await motion.evaluate((sampler) => sampler.read())
      expect(openSettled.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
      expect(openSettled.clock?.opacity).toBeCloseTo(1, 2)
      expect(openSettled.calendar?.opacity).toBeCloseTo(1, 2)
      const openBaseline = await captureCssBox(page, clip)
      const openGeometry = await readEditorialVisualGeometry(page)
      const fold = reader.getByRole('button', { name: '收起阅读小组件' })
      const foldBox = (await fold.boundingBox())!
      await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
      await expectEditorialExpanded(reader, false)
      await waitForEditorialClipStable(page, clip)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const capsuleBox = (await capsule.boundingBox())!
      const capsulePoint = { x: capsuleBox.x + capsuleBox.width / 2, y: capsuleBox.y + capsuleBox.height / 2 }
      await page.mouse.click(capsulePoint.x, capsulePoint.y)
      await expectEditorialExpanded(reader, true)
      await waitForEditorialClipStable(page, clip)

      await page.mouse.click(foldBox.x + foldBox.width / 2, foldBox.y + foldBox.height / 2)
      // 按可见进度取半途：满载时固定 60ms 可能已经收完，反向就不再从中间接续。
      // 在页面内按 rAF 等命中，命中后只做一次几何读取就点，避免往返把收拢跑完。
      const closing = await waitForEditorialProgress(motion, {
        expanded: 'false',
        maxOpacity: 0.97,
        minClipLeft: 12,
        maxClipLeft: 45
      })
      expect(closing.panel.visibility, '收起应处于半途画面').toBe('visible')
      expect(closing.panel.opacity).toBeGreaterThan(0.05)
      expect(closing.panel.opacity).toBeLessThan(0.995)
      expect(closing.panel.clipLeft).toBeGreaterThan(1)
      const midGeometry = await readEditorialVisualGeometry(page)
      expect(midGeometry.panel.width, '收起不得缩放整张纸面').toBeCloseTo(openGeometry.panel.width, 0)
      expect(midGeometry.panel.height, '收起不得缩放整张纸面').toBeCloseTo(openGeometry.panel.height, 0)
      expect(closing.panel.sx, '收起不得缩放整张纸面').toBeCloseTo(1, 2)
      expect(closing.panel.sy).toBeCloseTo(1, 2)
      expect(closing.clock?.sx, '读数文字不得缩放').toBeCloseTo(1, 2)
      expect(closing.clock?.sy).toBeCloseTo(1, 2)
      expect(closing.day?.sx).toBeCloseTo(1, 2)
      expect(closing.day?.sy).toBeCloseTo(1, 2)
      const reverseBox = midGeometry.capsule
      expect(reverseBox, '收起半途应有可点的胶囊').not.toBeNull()
      await page.mouse.click(reverseBox.x + reverseBox.width / 2, reverseBox.y + reverseBox.height / 2)
      const afterReverse = await motion.evaluate((sampler) => sampler.read())
      await expectEditorialExpanded(reader, true)
      expect(afterReverse.panel.visibility, '反向展开应从当前收拢画面接续向展开态').toBe('visible')
      expect(afterReverse.panel.opacity).toBeGreaterThan(0.02)
      expect(afterReverse.panel.opacity).toBeLessThan(0.995)
      expect(afterReverse.panel.clipLeft).toBeGreaterThan(0)
      expect(afterReverse.panel.clipLeft).toBeLessThan(77)
      await waitForEditorialClipStable(page, clip)
      // 对照前再确认纸面与两层内容都已到稳态，避免把半途淡出当成差异。
      const settled = await motion.evaluate((sampler) => sampler.read())
      await motion.dispose()
      expect(settled.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
      expect(settled.clock?.opacity).toBeCloseTo(1, 2)
      expect(settled.calendar?.opacity).toBeCloseTo(1, 2)
      await page.mouse.move(10, 500)
      expect(rasterMetrics(await captureCssBox(page, clip), openBaseline).meanDelta).toBeLessThan(0.25)
    })
  }
})

test.describe('@editorial-t06 窄窗、矮窗与阅读环境适配', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('宽窗偏好与窄窗临时展开不串写，正文缩放跨阈值即时恢复', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: widgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const expandedWrites = (): Promise<boolean[]> => preferenceWrites(page)
    const clearCalls = (): Promise<void> => clearStubCalls(page)

    // 宽窗按偏好常驻，正文列与滚动口之间留出净空，胶囊不参与可见布局。
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    const wide = await readEditorialEnvironment(reader)
    expect(wide.room).toBeGreaterThanOrEqual(264)
    expect(wide.panelWidth).toBe(224)
    expect(wide.panelRight).toBeLessThanOrEqual(wide.viewportWidth + 0.5)
    expect(wide.capsuleVisible).toBe(false)

    // 宽窗主动收起写偏好；切窄后仍尊重已收起的偏好，不自动展开。
    await clearCalls()
    await fold.press('Enter')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect.poll(expandedWrites).toEqual([false])
    await page.setViewportSize({ width: 1100, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    const narrow = await readEditorialEnvironment(reader)
    expect(narrow.room).toBeLessThan(264)
    expect(narrow.capsuleRight).toBeLessThanOrEqual(narrow.viewportWidth + 0.5)

    // 窄窗临时展开不写偏好，收起后回到宽窗仍保持原来的偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(fold).toBeFocused()
    const temporary = await readEditorialEnvironment(reader)
    expect(temporary.panelLeft).toBeLessThan(temporary.columnRight + 16)
    expect(temporary.panelOverflowX).toBeLessThanOrEqual(0)
    await fold.click()
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    expect(await expandedWrites()).toEqual([])
    await page.setViewportSize({ width: 1600, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()

    // 回到宽窗重新展开才写偏好；正文缩放到 200% 自动退为临时，不改偏好。
    await clearCalls()
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect.poll(expandedWrites).toEqual([true])
    await clearCalls()
    for (let step = 0; step < 20; step += 1) await page.getByTitle('放大').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('200%')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    const zoomed = await readEditorialEnvironment(reader)
    expect(zoomed.capsuleLeft).toBeGreaterThanOrEqual(-0.5)
    expect(zoomed.capsuleRight).toBeLessThanOrEqual(zoomed.viewportWidth + 0.5)
    expect(await expandedWrites(), '缩放触发的自动适配不得改写常驻偏好').toEqual([])

    // 复位到 100% 立即恢复原偏好；窄窗临时展开后放大回宽窗也恢复偏好。
    await page.getByTitle('重置为 100%').click()
    await expect(page.getByRole('group', { name: '内容缩放' })).toContainText('100%')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    expect(await expandedWrites()).toEqual([])
    await page.setViewportSize({ width: 1100, height: 900 })
    await expectEditorialExpanded(reader, false)
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1600, height: 900 })
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    expect(await expandedWrites()).toEqual([])
  })

  test('窄窗三种退出、当前期不重开与正文链接可操作', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 720 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: widgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const expandedWrites = (): Promise<boolean[]> => preferenceWrites(page)
    const openedExternally = (): Promise<string[]> => externalCalls(page)
    const clearCalls = (): Promise<void> => clearStubCalls(page)

    // 窄窗即使偏好展开也只显示胶囊；隐藏面板不可聚焦、不可点击、不进可访问树。
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(panel).toHaveAttribute('aria-hidden', 'true')
    expect(await panel.evaluate((node) => (node as HTMLElement).inert)).toBe(true)
    await expect(capsule).toBeVisible()
    await expect(capsule).toHaveAccessibleDescription('01:04 PM')
    const hiddenCanFocus = await panel.evaluate((node) => {
      const button = node.querySelector<HTMLButtonElement>('button')
      button?.focus()
      return Boolean(button && document.activeElement === button)
    })
    expect(hiddenCanFocus, '收起后的隐藏面板不能接收焦点').toBe(false)
    expect(await panel.getByRole('button', { name: '下个月' }).count(), '隐藏面板不应出现在可访问树').toBe(0)
    const baseline = await readEditorialEnvironment(reader)

    // 入口临时展开：焦点进入面板，收起键可操作，正文列不跳动。
    await capsule.press('Enter')
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('aria-hidden', 'false')
    expect(await panel.evaluate((node) => (node as HTMLElement).inert)).toBe(false)
    await expect(fold).toBeFocused()
    await expect(capsule).toBeHidden()
    const opened = await readEditorialEnvironment(reader)
    expect(opened.columnX).toBeCloseTo(baseline.columnX, 0)
    expect(opened.columnWidth).toBeCloseTo(baseline.columnWidth, 0)
    expect(opened.scrollTop).toBe(baseline.scrollTop)
    expect(opened.panelOverflowX).toBeLessThanOrEqual(0)

    // 退出一：Esc 收回并把焦点交回胶囊，不写偏好。
    await page.keyboard.press('Escape')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeFocused()
    expect(await expandedWrites()).toEqual([])

    // 退出二：点击外部正文链接收回，同时链接仍然可操作；正文位置不跳动。
    await capsule.press('Enter')
    await expect(panel).toBeVisible()
    const link = reader.locator('a[href="https://example.com/news/1"]').first()
    await expect(link).toBeVisible()
    const linkBox = (await link.boundingBox())!
    const beforeLink = await readEditorialEnvironment(reader)
    expect(linkBox.x, '测试链接应位于面板外侧的正文区').toBeLessThan(beforeLink.panelLeft)
    await clearCalls()
    await link.click()
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect.poll(openedExternally).toContain('https://example.com/news/1')
    expect(await expandedWrites()).toEqual([])
    const afterOutside = await readEditorialEnvironment(reader)
    expect(afterOutside.columnX).toBeCloseTo(baseline.columnX, 0)
    expect(afterOutside.scrollTop).toBe(baseline.scrollTop)

    // 当前期不重开：点当前期号保持展开，不切换文章。
    await capsule.press('Enter')
    await expect(panel).toBeVisible()
    const calendar = panel.getByRole('group', { name: /期号日历/ })
    const currentIssue = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await expect(currentIssue).toHaveAttribute('aria-pressed', 'true')
    await currentIssue.click()
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    await expect(page.getByRole('button', { name: '2026-08-28（当前标签）' })).toBeVisible()

    // 退出三：成功换期后收回，焦点回胶囊，且不改写宽窗偏好。
    await clearCalls()
    await calendar.getByRole('button', { name: '2026年8月27日', exact: true }).press('Enter')
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-08-27（当前标签）' })).toBeVisible()
    expect(await expandedWrites()).toEqual([])
  })

  test('极窄窗三档胶囊保持固定点击面积、完整时分与受限悬停红线', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 720 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const combinations = [
      { clock: true, calendar: true, width: 72 },
      { clock: true, calendar: false, width: 52 },
      { clock: false, calendar: true, width: 28 }
    ]

    for (const combination of combinations) {
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28')],
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: {
            ...widgets,
            clock: { ...widgets.clock, enabled: combination.clock, hourCycle: '12h', showSeconds: false, showZone: false },
            calendar: { ...widgets.calendar, enabled: combination.calendar }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      await expectEditorialExpanded(reader, false)
      await expect(capsule).toBeVisible()

      const geometry = await capsule.evaluate((button) => {
        const box = button.getBoundingClientRect()
        return {
          width: box.width,
          height: box.height,
          offsetWidth: button.offsetWidth,
          offsetHeight: button.offsetHeight,
          left: box.left,
          right: box.right,
          clientWidth: button.clientWidth,
          scrollWidth: button.scrollWidth,
          clientHeight: button.clientHeight,
          scrollHeight: button.scrollHeight
        }
      })
      const restVisual = await readCapsuleVisual(page, capsule, 'light')
      const shadowClip = {
        x: geometry.left - 1,
        y: restVisual.box.y - 1,
        width: geometry.width + 9,
        height: geometry.height + 10
      }
      const restShadow = await captureCssBox(page, shadowClip)
      expect(geometry.width).toBeCloseTo(combination.width, 0)
      expect(geometry.height).toBeCloseTo(28, 0)
      expect(geometry.offsetWidth, '点击面积不随极窄窗收缩').toBe(combination.width)
      expect(geometry.offsetHeight).toBe(28)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth)
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight)
      expect(restVisual.lineRows.length, '胶囊应实绘两条完整红线').toBeGreaterThanOrEqual(2)
      for (const line of restVisual.lineRows.slice(-2)) {
        expect(line.width).toBeCloseTo(5, 0)
        expect(line.left).toBeGreaterThan(restVisual.box.x + 4)
        expect(line.right).toBeLessThan(restVisual.box.x + restVisual.box.width - 4)
      }
      if (combination.calendar) {
        const mark = expectCalendarMarkVisual(
          restVisual,
          'light',
          combination.clock ? 'clock-and-calendar' : 'calendar-only'
        )
        expect(mark.left).toBeGreaterThan(restVisual.box.x + 3)
        expect(mark.right).toBeLessThan(restVisual.box.x + restVisual.box.width - 3)
      } else {
        const mini = pixelBounds(restVisual.view, (rgb) => colorDistance(rgb, [20, 18, 14]) < 75, {
          x: restVisual.box.x + 4,
          y: restVisual.box.y + 4,
          width: restVisual.box.width - 8,
          height: restVisual.box.height - 8
        })
        expect(mini.count, '可读时分应完整落在胶囊内且不被裁切').toBeGreaterThan(4)
        expect(mini.left).toBeGreaterThan(restVisual.box.x + 4)
        expect(mini.right).toBeLessThan(restVisual.box.x + restVisual.box.width - 4)
      }
      expect(restVisual.corner.count, '角标应完整落在胶囊内').toBeGreaterThan(2)
      expect(restVisual.corner.left).toBeGreaterThanOrEqual(restVisual.box.x + restVisual.box.width - 9)
      expect(restVisual.corner.bottom).toBeLessThanOrEqual(restVisual.box.y + restVisual.box.height - 1)
      expect(geometry.left).toBeGreaterThanOrEqual(-0.5)
      expect(geometry.right).toBeLessThanOrEqual(720.5)
      if (combination.clock) {
        await expect(capsule).toHaveAccessibleDescription('01:04 PM')
      }

      // A 的悬停第二线由 5px 缩至约 3.4px；按键面积与静置阴影不变。
      const box = (await capsule.boundingBox())!
      const secondLineWidth = async (): Promise<number> =>
        (await readCapsuleVisual(page, capsule, 'light')).lineRows.at(-1)?.width ?? 0
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await expect.poll(secondLineWidth).toBeGreaterThanOrEqual(2.5)
      expect(await secondLineWidth(), '悬停后第二线应明显缩短但仍在按键内').toBeLessThanOrEqual(4.5)
      const hoverVisual = await readCapsuleVisual(page, capsule, 'light')
      expect(hoverVisual.lineRows.at(-1)!.left).toBeGreaterThan(box.x + 4)
      expect(hoverVisual.lineRows.at(-1)!.right).toBeLessThan(box.x + box.width - 4)
      const hoverShadow = await captureCssBox(page, shadowClip)
      expect(rasterMetrics(restShadow, hoverShadow, {
        x: box.x + 2,
        y: box.y + box.height,
        width: box.width - 4,
        height: 7
      }).changedPixels, '悬停不得改变胶囊外侧阴影').toBe(0)
      await page.mouse.move(10, 400)
      await expect.poll(secondLineWidth).toBeCloseTo(5, 0)
    }
  })

  test('矮窗先压缩再内部滚动，滚动内容在固定书眉下遮住且末周焦点、翻月与收起可达', async ({ page }) => {
    const openAugust = async (height: number) => {
      await page.setViewportSize({ width: 1600, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
      const widgets = DEFAULT_SETTINGS.readingWidgets
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-31'), editorialIssue('2026-09-02')],
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: {
            ...widgets,
            calendar: { ...widgets.calendar, weekStartsOn: 'monday', initialMonth: 'issue' }
          }
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = widgetPanel(reader, true)
      const calendar = panel.getByRole('group', { name: /期号日历/ })
      await expectEditorialExpanded(reader, true)
      await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
      return { reader, panel, calendar }
    }

    // 高窗基线：六周月完整排布，记录纵向占幅与七列宽度。
    const tall = await openAugust(900)
    const tallVertical = await readEditorialVerticalFacts(tall.panel)
    const tallGrid = await readEditorialCalendarGrid(tall.calendar)
    expect(tallGrid.rows).toBe(6)
    expect(tallGrid.weekColumns).toBe(7)
    const baselineWidth = tallGrid.gridWidth

    // 520 高：先压缩纵向留白，六周完整落在面板内而不产生内部滚动。
    const medium = await openAugust(520)
    const mediumVertical = await readEditorialVerticalFacts(medium.panel)
    expect(mediumVertical.span, '矮窗应明显压缩纵向留白').toBeLessThanOrEqual(tallVertical.span - 25)
    expect(await readEditorialOverflowingScrollers(medium.panel), '520 高压缩后不应仍需滚动').toHaveLength(0)
    const mediumCover = await readEditorialScrollCover(medium.panel)
    expect(mediumCover.overflowing).toBe(false)
    expect(mediumCover.visible, '520 高无内部滚动时不启用滚动遮罩').toBe(false)
    const mediumGrid = await readEditorialCalendarGrid(medium.calendar)
    expect(mediumGrid.rows).toBe(6)
    expect(mediumGrid.gridWidth).toBeCloseTo(baselineWidth, 1)
    await expect(medium.panel.getByRole('button', { name: '2026年8月31日', exact: true })).toBeInViewport()

    // 480 高：压缩后仍放不下，进入内部纵向滚动；顶栏与收起键固定，七列宽度与高窗一致。
    const short = await openAugust(480)
    const overflowBefore = await readEditorialOverflowingScrollers(short.panel)
    expect(overflowBefore.length, '480 高应有可滚动的内容区').toBeGreaterThan(0)
    const topCover = await readEditorialScrollCover(short.panel)
    expect(topCover.overflowing).toBe(true)
    expect(topCover.scrollTop).toBe(0)
    expect(topCover.visible, '480 高初始顶部保持原型 A 完整书眉').toBe(false)
    const innerScrollbar = await short.panel.evaluate((panel) => {
      const node = [...panel.querySelectorAll<HTMLElement>('*')].find((candidate) => {
        const overflow = getComputedStyle(candidate).overflowY
        return ['auto', 'scroll'].includes(overflow) && candidate.scrollHeight > candidate.clientHeight + 0.5
      })!
      const style = getComputedStyle(node, '::-webkit-scrollbar')
      return {
        width: style.width,
        height: style.height,
        gutter: node.offsetWidth - node.clientWidth
      }
    })
    expect(innerScrollbar.width, '内层滚动槽应为细窄 3px，而非全局 8px').toBe('3px')
    expect(innerScrollbar.height).toBe('0px')
    expect(innerScrollbar.gutter, '细窄滚动槽不得挤占七列').toBeLessThanOrEqual(4)
    const shortGrid = await readEditorialCalendarGrid(short.calendar)
    expect(shortGrid.rows).toBe(6)
    expect(shortGrid.gridWidth, '出现滚动后七列宽度不得挤动').toBeCloseTo(baselineWidth, 1)
    const headerBefore = await readEditorialPinnedTop(short.panel)
    const lastKey = short.calendar.getByRole('button', { name: '2026年8月31日', exact: true })
    const collapse = short.panel.getByRole('button', { name: '收起阅读小组件' })

    // 真实键盘走到六周月末：焦点环整圈落在面板可视区内，顶栏与收起键不随滚动移走。
    await collapse.focus()
    for (let step = 0; step < 28; step += 1) {
      await page.keyboard.press('Tab')
      if (await lastKey.evaluate((node) => node === document.activeElement)) break
    }
    await expect(lastKey).toBeFocused()
    expect(await lastKey.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
    const ringFit = await readEditorialFocusRingFit(lastKey)
    expect(ringFit.inside).toEqual({ left: true, right: true, top: true, bottom: true })
    expect(ringFit.gapBottom).toBeGreaterThanOrEqual(0)
    await expect.poll(async () => (await readEditorialScrollCover(short.panel)).visible).toBe(true)
    const scrolledCover = await readEditorialScrollCover(short.panel)
    expect(scrolledCover.scrollTop).toBeGreaterThan(0)
    expect(scrolledCover.visible, '内部滚动后应在固定双线下遮住滚动内容').toBe(true)
    expect(scrolledCover.guard.position).toBe('sticky')
    expect(scrolledCover.guard.top, '粘性遮罩须贴齐滚动视口顶部，不能落在内边距内').toBeCloseTo(-scrolledCover.paddingTop, 1)
    expect(scrolledCover.guard.height).toBeGreaterThanOrEqual(scrolledCover.ruleBottomOffset - 0.5)
    expect(scrolledCover.guard.backgroundColor).toBe(scrolledCover.surfaceBackground)
    expect(scrolledCover.guard.zIndex).toBeGreaterThan(0)
    expect(scrolledCover.guard.zIndex).toBeLessThan(scrolledCover.ruleZIndex)
    expect(scrolledCover.guard.zIndex).toBeLessThan(scrolledCover.foldZIndex)
    expect(scrolledCover.guard.pointerEvents).toBe('none')
    const headerAfter = await readEditorialPinnedTop(short.panel)
    expect(headerAfter.headerTop).toBeCloseTo(headerBefore.headerTop, 1)
    expect(headerAfter.headerTop).toBeGreaterThanOrEqual(headerBefore.panelTop - 0.5)
    expect(headerAfter.foldTop).toBeCloseTo(headerBefore.foldTop, 1)
    expect(headerAfter.foldBottom).toBeLessThanOrEqual(headerAfter.panelBottom + 0.5)
    await expect(collapse).toBeInViewport({ ratio: 1 })

    const paperScroll = () => short.panel.evaluate((node) => node.scrollTop)
    const bodyScroll = () => readEditorialContentScroll(short.panel)
    await short.reader.locator('.view-scroll').evaluate((node) => { node.scrollTop = 180 })
    await expect.poll(() => short.reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(180)
    await expect.poll(bodyScroll).toBeGreaterThan(0)
    await collapse.press('Enter')
    const shortCapsule = short.reader.getByRole('button', { name: '展开阅读小组件' })
    await expect(shortCapsule).toBeVisible()
    await shortCapsule.press('Enter')
    await expect(short.panel.getByRole('button', { name: '收起阅读小组件' })).toBeFocused()
    await expect.poll(bodyScroll).toBe(0)
    expect(await paperScroll()).toBe(0)
    expect(await short.reader.locator('.view-scroll').evaluate((node) => node.scrollTop)).toBe(180)
    await expect.poll(async () => (await readEditorialScrollCover(short.panel)).visible).toBe(false)
    const reopenedCover = await readEditorialScrollCover(short.panel)
    expect(reopenedCover.scrollTop).toBe(0)
    expect(reopenedCover.visible, '收起再展开复位顶部后不保留滚动遮罩').toBe(false)
    const reopenedGrid = await readEditorialCalendarGrid(short.calendar)
    expect(reopenedGrid.rows).toBe(6)
    expect(reopenedGrid.gridWidth).toBeCloseTo(baselineWidth, 1)
    const headerReopened = await readEditorialPinnedTop(short.panel)
    expect(headerReopened.headerTop).toBeCloseTo(headerBefore.headerTop, 1)
    expect(headerReopened.foldTop).toBeCloseTo(headerBefore.foldTop, 1)

    // 翻月操作仍可到达：滚动回顶部点击下个月，五周月仍保持七列宽度不跳。
    const next = short.calendar.getByRole('button', { name: '下个月' })
    await next.scrollIntoViewIfNeeded()
    await expect(next).toBeInViewport({ ratio: 1 })
    await next.focus()
    const navFocus = await next.evaluate((node) => {
      const style = getComputedStyle(node)
      return {
        visible: node.matches(':focus-visible'),
        style: style.outlineStyle,
        color: style.outlineColor,
        width: style.outlineWidth
      }
    })
    expect(navFocus).toMatchObject({ visible: true, style: 'solid', width: '2px' })
    expect(navFocus.color).toBe('rgb(138, 47, 43)')
    await next.click()
    await expect(short.calendar).toHaveAccessibleName('期号日历 2026年9月')
    const septemberGrid = await readEditorialCalendarGrid(short.calendar)
    expect(septemberGrid.rows).toBe(5)
    expect(septemberGrid.gridWidth, '六周与五周切换时七列宽度不跳').toBeCloseTo(baselineWidth, 1)
    await expect(collapse).toBeInViewport({ ratio: 1 })
  })
})

test('@editorial-t07 书眉只用具名收起按钮承接整条点击热区，翻月焦点取局部强调色', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27'), editorialIssue('2026-09-02')],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: true,
      readingWidgets: DEFAULT_SETTINGS.readingWidgets
    }
  })
  await openFirstArticle(page)
  const reader = activeTab(page)
  const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
  const header = reader.getByRole('button', { name: '收起阅读小组件' })
  const box = (await header.boundingBox())!
  expect(box.width).toBe(27)
  expect(box.height).toBe(26)

  const nextMonth = reader.getByRole('button', { name: '下个月' })
  await header.focus()
  await page.keyboard.press('Tab')
  await expect(nextMonth).toBeFocused()
  expect(await nextMonth.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  await expect(nextMonth).toHaveCSS('outline-style', 'solid')
  await expect(nextMonth).toHaveCSS('outline-color', 'rgb(138, 47, 43)')
  await expect(nextMonth).toHaveCSS('outline-width', '2px')

  await page.mouse.click(box.x + 10, box.y + box.height / 2)
  await expectEditorialExpanded(reader, false)
  await expect(reader.getByRole('button', { name: '展开阅读小组件' })).toBeVisible()

  await page.setViewportSize({ width: 640, height: 900 })
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.view-scroll')!
    view.style.width = '0px'
    view.style.flex = 'none'
  })
  await page.waitForTimeout(30)
  expect(await reader.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
})

test.describe('@editorial-t07 收起判定继承通用测量', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('同一窗宽下与既有橘鸦风格共用常驻边界', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const expandedAt = async (style: 'editorial' | 'y2k', width: number): Promise<boolean> => {
      await page.setViewportSize({ width, height: 900 })
      await loadApp(page, 'default', {
        settings: {
          themeMode: 'light',
          juyaLightStyleId: style,
          issueWidgetExpanded: true,
          readingWidgets: widgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      await settleEditorialLayout(page)
      const panel = widgetPanel(reader, true)
      await expect(panel).toHaveCount(1)
      return (await panel.getAttribute('aria-hidden')) === 'false'
    }

    expect(await expandedAt('y2k', 1260), '既有风格 1260 落到收起侧').toBe(false)
    expect(await expandedAt('editorial', 1260), 'Editorial 在 1260 同样收起').toBe(false)
    expect(await expandedAt('y2k', 1280), '既有风格 1280 常驻展开').toBe(true)
    expect(await expandedAt('editorial', 1280), 'Editorial 在 1280 应与既有风格一并常驻展开').toBe(true)
  })

  test('正文缩放 120% 不重复乘阈值，保留 224 纸宽与宽窗判定', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T01:04:05Z'))
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        uiZoom: 1.2,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    await expectEditorialExpanded(reader, true)
    await expect(panel).toBeVisible()
    const room = await reader.evaluate((el) => {
      const widget = el.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const view = widget.closest('.reading-stage')!.querySelector<HTMLElement>('.view-scroll')!
      const column = view.querySelector<HTMLElement>('.juya-issue')!
      return view.getBoundingClientRect().right - column.getBoundingClientRect().right
    })
    expect(room).toBeGreaterThanOrEqual(264)
    expect(room).toBeLessThan(264 * 1.2)
    expect((await panel.boundingBox())!.width).toBeCloseTo(224, 0)
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  })

  test('变窄时按通用判定收起并把焦点交给胶囊', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await loadApp(page, 'default', {
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    await expect(panel).toBeVisible()
    await fold.focus()
    await expect(fold).toBeFocused()
    await page.setViewportSize({ width: 1100, height: 900 })
    await expectEditorialExpanded(reader, false)
    await expect(panel).toBeHidden()
    await expect(capsule).toBeVisible()
    await expect(capsule).toBeFocused()
  })
})

test.describe('@editorial-t07 时钟辅助列单项居中', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('仅 AM/PM 或仅秒数时与主读数垂直居中', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    const cases = [
      { name: '仅 AM/PM', hourCycle: '12h' as const, showSeconds: false, text: 'PM', absent: '05' },
      { name: '仅秒数', hourCycle: '24h' as const, showSeconds: true, text: '05', absent: 'PM' }
    ]

    for (const current of cases) {
      await loadApp(page, 'default', {
        settings: {
          themeMode: 'light',
          juyaLightStyleId: 'editorial',
          readingWidgets: {
            ...widgets,
            clock: {
              ...widgets.clock,
              hourCycle: current.hourCycle,
              showSeconds: current.showSeconds,
              showZone: false
            },
            calendar: { ...widgets.calendar, enabled: false }
          }
        }
      })
      await openFirstArticle(page)
      const panel = widgetPanel(activeTab(page), true)
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const readout = clock.getByRole('time')
      const item = clock.getByText(current.text, { exact: true })
      const other = clock.getByText(current.absent, { exact: true })
      await expect(item).toHaveCount(1)
      await expect(item).toHaveText(current.text)
      await expect(other).toHaveCount(0)

      const timeBox = (await readout.boundingBox())!
      const itemBox = (await item.boundingBox())!
      const timeCenter = timeBox.y + timeBox.height / 2
      const itemCenter = itemBox.y + itemBox.height / 2
      expect(
        Math.abs(itemCenter - timeCenter),
        `${current.name} 应与主读数垂直居中`
      ).toBeLessThanOrEqual(2)
      const numeralClip = {
        x: timeBox.x,
        y: timeBox.y,
        width: Math.max(1, itemBox.x - timeBox.x - 2),
        height: timeBox.height
      }
      const numeralView = await captureCssBox(page, numeralClip)
      const ink = (rgb: [number, number, number]): boolean =>
        colorDistance(rgb, [251, 249, 244]) > 45
      expect(paintedColumnRuns(numeralView, ink, numeralClip, 1).length,
        `${current.name} 左侧主读数应完整实绘且不压住辅助列`).toBeGreaterThanOrEqual(5)
      expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(timeBox.x + timeBox.width + 0.5)
    }
  })
})

test.describe('@editorial-t07 矮窗刊纸避让缩放胶囊', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('双开刊纸底边随可用高度连续让开缩放胶囊且时钟仍完整可见', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date('2026-08-28T05:04:05Z'))

    for (const themeMode of ['light', 'dark'] as const) {
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-31')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const panel = reader.getByRole('group', { name: '阅读小组件', exact: true })
      const clock = panel.getByRole('group', { name: '本地时钟' })
      const zoom = page.getByRole('group', { name: '内容缩放' })

      for (const height of [480, 519, 520, 521, 550, 560, 561, 569, 600, 720]) {
        await page.setViewportSize({ width: 1600, height })
        await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height)
        await page.evaluate(() => new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        }))

        await expect(panel).toBeVisible()
        await expect(clock).toBeInViewport({ ratio: 1 })
        await expect(zoom).toBeVisible()
        const [panelBox, zoomBox] = await Promise.all([panel.boundingBox(), zoom.boundingBox()])
        expect(panelBox).not.toBeNull()
        expect(zoomBox).not.toBeNull()

        const gap = zoomBox!.y - (panelBox!.y + panelBox!.height)
        expect(
          gap,
          `${themeMode} ${height} 高刊纸底边应给缩放胶囊留出净空：panel=${JSON.stringify(panelBox)} zoom=${JSON.stringify(zoomBox)}`
        ).toBeGreaterThanOrEqual(8)
      }
    }
  })
})

test.describe('@editorial-t07 Editorial 动效与输入', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('鼠标双向翻月轻移淡入，星期与翻月键稳定，反向接续且键盘和减少动态即时', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 7, 29, 13, 4, 5))
    const widgets = DEFAULT_SETTINGS.readingWidgets
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-07-15'), editorialIssue('2026-08-28'), editorialIssue('2026-09-02')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: {
          ...widgets,
          calendar: { ...widgets.calendar, initialMonth: 'device', weekStartsOn: 'monday' }
        }
      }
    })
    await openFirstArticle(page)
    await waitForEditorialPanelOpen(page)
    const reader = activeTab(page)
    const calendar = calendarGroup(widgetPanel(reader))
    const month = calendar.locator('[aria-live="polite"]')
    const next = calendar.getByRole('button', { name: '下个月' })
    const prev = calendar.getByRole('button', { name: '上个月' })
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const stableBefore = await calendar.evaluate((root) => {
      const weekdays = [...root.querySelectorAll<HTMLElement>('span')]
        .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
      const rects = weekdays.map((node) => node.getBoundingClientRect())
      const nextBox = root.querySelector<HTMLElement>('[aria-label="下个月"]')!.getBoundingClientRect()
      return {
        weekX: Math.min(...rects.map((rect) => rect.left)),
        weekY: Math.min(...rects.map((rect) => rect.top)),
        weekWidth: Math.max(...rects.map((rect) => rect.right)) - Math.min(...rects.map((rect) => rect.left)),
        nextX: nextBox.x, nextY: nextBox.y, headerTop: nextBox.y
      }
    })

    const startSampler = () =>
      page.evaluateHandle(() => {
        const samples: Array<Record<string, number>> = []
        let stop = false
        const root = document.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')!
        const monthEl = root.querySelector<HTMLElement>('[aria-live="polite"]')!
        const gridEl = root.querySelector<HTMLElement>('button[aria-label$="日"]')!.parentElement!
        const weekEls = [...root.querySelectorAll<HTMLElement>('span')]
          .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
        const nextEl = root.querySelector<HTMLElement>('[aria-label="下个月"]')!
        const translateX = (node: HTMLElement): number => {
          const value = getComputedStyle(node).transform
          return value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41
        }
        const sample = (): void => {
          const weekRects = weekEls.map((node) => node.getBoundingClientRect())
          const weekBox = {
            x: Math.min(...weekRects.map((rect) => rect.left)),
            y: Math.min(...weekRects.map((rect) => rect.top)),
            width: Math.max(...weekRects.map((rect) => rect.right)) - Math.min(...weekRects.map((rect) => rect.left))
          }
          const nextBox = nextEl.getBoundingClientRect()
          samples.push({
            monthTx: translateX(monthEl),
            monthOpacity: Number.parseFloat(getComputedStyle(monthEl).opacity),
            gridTx: translateX(gridEl),
            gridOpacity: Number.parseFloat(getComputedStyle(gridEl).opacity),
            weekX: weekBox.x,
            weekY: weekBox.y,
            weekWidth: weekBox.width,
            nextX: nextBox.x,
            nextY: nextBox.y,
            headerTop: nextBox.y
          })
          if (!stop) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
        return { stop: () => {
          stop = true
          return samples
        } }
      })
    const monthMotion = (): Promise<{ tx: number; opacity: number }> =>
      month.evaluate((node) => {
        const value = getComputedStyle(node).transform
        return {
          tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
          opacity: Number.parseFloat(getComputedStyle(node).opacity)
        }
      })
    const calendarContent = calendar.locator('*:has(> button[aria-pressed], > [title$="无期号"])')
    const expectCalendarContentStable = (): Promise<void> =>
      Promise.all([
        expectVisualsStable(month, 120),
        expectVisualsStable(calendarContent, 120)
      ]).then(() => undefined)
    const expectStableChrome = (samples: Array<Record<string, number>>): void => {
      for (const sample of samples) {
        expect(sample.weekX!).toBeCloseTo(stableBefore.weekX, 1)
        expect(sample.weekY!).toBeCloseTo(stableBefore.weekY, 1)
        expect(sample.weekWidth!).toBeCloseTo(stableBefore.weekWidth, 1)
        expect(sample.nextX!).toBeCloseTo(stableBefore.nextX, 1)
        expect(sample.nextY!).toBeCloseTo(stableBefore.nextY, 1)
        expect(sample.headerTop!).toBeCloseTo(stableBefore.headerTop, 1)
      }
    }

    // 下一月：从右轻移约 4–6px，月份与日期网格同步淡入，星期、按钮与框顶稳定。
    const nextSampler = await startSampler()
    await waitForAnimationFrames(page)
    await next.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    await page.waitForTimeout(280)
    const nextSamples = await nextSampler.evaluate((sampler) => sampler.stop())
    await nextSampler.dispose()
    expect(
      nextSamples.some((sample) => sample.monthTx! >= 3.5 && sample.monthTx! <= 6.5 && sample.monthOpacity! < 0.9),
      JSON.stringify(nextSamples)
    ).toBe(true)
    expect(
      nextSamples.some((sample) => sample.gridTx! >= 3.5 && sample.gridTx! <= 6.5 && sample.gridOpacity! < 0.9),
      JSON.stringify(nextSamples)
    ).toBe(true)
    expectStableChrome(nextSamples)
    expect(nextSamples.at(-1)!.monthTx!).toBeCloseTo(0, 1)
    expect(nextSamples.at(-1)!.monthOpacity!).toBeCloseTo(1, 2)

    // 上一月：从左轻移约 4–6px。
    const prevSampler = await startSampler()
    await waitForAnimationFrames(page)
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await page.waitForTimeout(280)
    const prevSamples = await prevSampler.evaluate((sampler) => sampler.stop())
    await prevSampler.dispose()
    expect(
      prevSamples.some((sample) => sample.monthTx! <= -3.5 && sample.monthTx! >= -6.5 && sample.monthOpacity! < 0.9),
      JSON.stringify(prevSamples)
    ).toBe(true)
    expect(
      prevSamples.some((sample) => sample.gridTx! <= -3.5 && sample.gridTx! >= -6.5 && sample.gridOpacity! < 0.9),
      JSON.stringify(prevSamples)
    ).toBe(true)
    expectStableChrome(prevSamples)
    expect(prevSamples.at(-1)!.monthTx!).toBeCloseTo(0, 1)

    // 翻月中途反向：从当前画面接续，不跳到另一侧起点，最终状态服从最后一次输入。
    const prevBox = (await prev.boundingBox())!
    const prevPoint = { x: prevBox.x + prevBox.width / 2, y: prevBox.y + prevBox.height / 2 }
    await next.click()
    await page.waitForTimeout(35)
    const beforeReverse = await monthMotion()
    expect(beforeReverse.tx).toBeGreaterThan(0)
    await page.mouse.click(prevPoint.x, prevPoint.y)
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    const afterReverse = await monthMotion()
    expect(afterReverse.tx, '反向应读取当前位移接续，而不是跳到 -5px').toBeGreaterThan(-1)
    await page.waitForTimeout(260)
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    await expectVisualsStable(calendar, 120)

    // 键盘翻月即时完成，不产生位移或淡入动画。
    await next.focus()
    await page.keyboard.press('Enter')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年9月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    expect(await calendarContent.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity)
      }
    })).toEqual({ tx: 0, opacity: 1 })
    await expectCalendarContentStable()

    // 减少动态效果时鼠标翻月同样即时完成。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await prev.click()
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    expect(await monthMotion()).toEqual({ tx: 0, opacity: 1 })
    expect(await calendarContent.evaluate((node) => {
      const value = getComputedStyle(node).transform
      return {
        tx: value === 'none' ? 0 : new DOMMatrixReadOnly(value).m41,
        opacity: Number.parseFloat(getComputedStyle(node).opacity)
      }
    })).toEqual({ tx: 0, opacity: 1 })
    await expectCalendarContentStable()
  })

  test('鼠标换期约 150ms 淡出旧标记并同步出现新块与反白，今天与焦点独立，反向接续且键盘和减少动态即时', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      articles: [editorialIssue('2026-08-31'), editorialIssue('2026-08-28'), editorialIssue('2026-08-27')],
      expanded: true,
      calendar: { initialMonth: 'issue', weekStartsOn: 'monday' }
    })
    await waitForEditorialPanelOpen(page)
    const reader = activeTab(page)
    const calendar = calendarGroup(widgetPanel(reader))
    const cell = (date: string) => calendar.getByRole('button', { name: date, exact: true })
    const oldCurrent = cell('2026年8月31日')
    const newCurrent = cell('2026年8月27日')
    const today = cell('2026年8月28日')
    await expect(calendar).toHaveAccessibleName('期号日历 2026年8月')
    await expect(oldCurrent).toHaveAttribute('aria-pressed', 'true')
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()
    const targetPoint = await centerOf(newCurrent)
    await page.mouse.move(10, 500)
    await page.mouse.move(targetPoint.x, targetPoint.y)
    await expect.poll(() => newCurrent.evaluate((node) => getComputedStyle(node).backgroundColor))
      .toBe('rgb(244, 240, 230)')
    await page.mouse.move(10, 500)
    await expect.poll(() => newCurrent.evaluate((node) => getComputedStyle(node).backgroundColor))
      .toBe('rgba(0, 0, 0, 0)')
    const startSwitchSampler = (oldDate: string, newDate: string) =>
      page.evaluateHandle(({ oldDate, newDate }) => {
        const samples: Array<Record<string, unknown>> = []
        let stop = false
        const calendarEl = document.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')!
        const oldEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${oldDate}"]`)!
        const newEl = calendarEl.querySelector<HTMLElement>(`button[aria-label="${newDate}"]`)!
        const todayEl = calendarEl.querySelector<HTMLElement>('button[aria-label="2026年8月28日"]')!
        const sample = (): void => {
          const oldStyle = getComputedStyle(oldEl)
          const newStyle = getComputedStyle(newEl)
          const mark = todayEl.querySelector<HTMLElement>('[aria-hidden="true"]')
          const active = document.activeElement
          samples.push({
            at: performance.now(),
            oldBg: oldStyle.backgroundColor,
            oldColor: oldStyle.color,
            newBg: newStyle.backgroundColor,
            newColor: newStyle.color,
            todayMark: mark ? getComputedStyle(mark).visibility : null,
            todayCurrent: todayEl.getAttribute('aria-current'),
            activeLabel: active?.getAttribute('aria-label') ?? null,
            panelExpanded: document.querySelector('[role="group"][aria-label="阅读小组件"]')?.getAttribute('aria-hidden') === 'false'
          })
          if (!stop) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
        return {
          stop: () => {
            stop = true
            return samples
          },
          mark: () => performance.now()
        }
      }, { oldDate, newDate })
    const alphaOf = (color: string): number => {
      const match = /rgba?\(([^)]+)\)/.exec(color)
      if (!match) return 0
      const parts = match[1]!.split(/[,/\s]+/).filter(Boolean).map(Number)
      return parts.length >= 4 ? parts[3]! : 1
    }
    const styleOf = (locator: Locator): Promise<{ bg: string; color: string }> =>
      locator.evaluate((node) => {
        const style = getComputedStyle(node)
        return { bg: style.backgroundColor, color: style.color }
      })
    const expectSwitchSettled = (): Promise<void> => expectVisualsStable(calendar, 160)

    // 鼠标换期：旧红块淡出、新红块与反白数字同步出现，约 140–160ms；今天标记和面板状态独立保留。
    const switchSampler = await startSwitchSampler('2026年8月31日', '2026年8月27日')
    await waitForAnimationFrames(page)
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    await expect(oldCurrent).not.toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(260)
    const samples = await switchSampler.evaluate((sampler) => sampler.stop())
    await switchSampler.dispose()
    const firstChange = samples.findIndex((sample) =>
      alphaOf(String(sample.oldBg)) < 0.999
    )
    expect(firstChange, JSON.stringify(samples)).toBeGreaterThanOrEqual(0)
    const settled = samples.findIndex((sample, index) =>
      index >= firstChange && alphaOf(String(sample.oldBg)) <= 0.0005
    )
    expect(settled, JSON.stringify(samples)).toBeGreaterThan(firstChange)
    const duration = Number(samples[settled]!.at) - Number(samples[firstChange]!.at)
    expect(duration, `换期淡出实测 ${duration.toFixed(1)}ms`).toBeGreaterThanOrEqual(90)
    expect(duration, `换期淡出实测 ${duration.toFixed(1)}ms`).toBeLessThanOrEqual(230)
    expect(samples.some((sample) =>
      alphaOf(String(sample.oldBg)) > 0.05 && alphaOf(String(sample.oldBg)) < 0.95 &&
      alphaOf(String(sample.newBg)) > 0.05 && alphaOf(String(sample.newBg)) < 0.95 &&
      sample.newColor !== 'rgb(250, 246, 238)'
    ), '旧块与新块应在同一过渡中同步消长').toBe(true)
    for (const sample of samples) {
      expect(sample.todayMark).toBe('visible')
      expect(sample.todayCurrent).toBe('date')
      expect(sample.panelExpanded).toBe(true)
    }
    expect(samples.at(-1)!.activeLabel).toBe('2026年8月27日')
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    await expectEditorialExpanded(reader, true)
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()

    // 今天同时是旧当前期号时，换期只淡出红块，今天下划线不随之消失。
    const todayPoint = await centerOf(today)
    await page.mouse.click(todayPoint.x, todayPoint.y)
    await expect(today).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(240)
    const todaySampler = await startSwitchSampler('2026年8月28日', '2026年8月27日')
    await waitForAnimationFrames(page)
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today).not.toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(240)
    const todaySamples = await todaySampler.evaluate((sampler) => sampler.stop())
    await todaySampler.dispose()
    for (const sample of todaySamples) {
      expect(sample.todayMark, '今天下划线不得随旧当前块淡出').toBe('visible')
      expect(sample.todayCurrent).toBe('date')
    }
    expect(await styleOf(today)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expect(today.locator('[aria-hidden="true"]')).toBeVisible()

    // 换期中途反向：从当前色块进度接续，最终状态服从最后一次输入。
    const oldPoint = await centerOf(oldCurrent)
    const currentPoint = targetPoint
    const forwardSampler = await startSwitchSampler('2026年8月27日', '2026年8月31日')
    await waitForAnimationFrames(page)
    await page.mouse.click(oldPoint.x, oldPoint.y)
    await expect.poll(async () => alphaOf((await styleOf(oldCurrent)).bg), {
      intervals: [8, 8, 16, 24]
    }).toBeGreaterThan(0.05)
    const beforeReverse = await styleOf(oldCurrent)
    expect(alphaOf(beforeReverse.bg)).toBeLessThan(0.995)
    const reverseSampler = await startSwitchSampler('2026年8月31日', '2026年8月27日')
    await page.mouse.click(currentPoint.x, currentPoint.y)
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    const reverseMarker = await reverseSampler.evaluate((sampler) => sampler.mark())
    const afterReverseClick = await styleOf(oldCurrent)
    expect(alphaOf(afterReverseClick.bg)).toBeGreaterThan(0.02)
    expect(alphaOf(afterReverseClick.bg)).toBeLessThan(0.995)
    await page.waitForTimeout(240)
    const reverseSamples = await reverseSampler.evaluate((sampler) => sampler.stop())
    await reverseSampler.dispose()
    const forwardSamples = await forwardSampler.evaluate((sampler) => sampler.stop())
    await forwardSampler.dispose()
    expect(forwardSamples.some((sample) =>
      alphaOf(String(sample.newBg)) > 0.05 && alphaOf(String(sample.newBg)) < 0.95
    ), JSON.stringify(forwardSamples)).toBe(true)
    const afterReverse = reverseSamples.filter((sample) => Number(sample.at) >= reverseMarker)
    expect(afterReverse.length, JSON.stringify(reverseSamples)).toBeGreaterThan(0)
    expect(alphaOf(String(afterReverse[0]!.oldBg))).toBeLessThan(0.995)
    expect(afterReverse.some((sample) => {
      const value = alphaOf(String(sample.oldBg))
      return value > 0.02 && value < 0.995
    }), JSON.stringify(afterReverse)).toBe(true)
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    await expectSwitchSettled()

    // 键盘换期即时完成，不留下过渡中间值。
    await page.mouse.move(10, 500)
    await page.waitForTimeout(220)
    await oldCurrent.focus()
    await page.keyboard.press('Enter')
    await expect(oldCurrent).toHaveAttribute('aria-pressed', 'true')
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgb(138, 47, 43)', color: 'rgb(250, 246, 238)' })
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expectSwitchSettled()
    expect(await oldCurrent.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 减少动态效果时鼠标换期同样即时完成。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.mouse.click(targetPoint.x, targetPoint.y)
    await expect(newCurrent).toHaveAttribute('aria-pressed', 'true')
    expect(await styleOf(newCurrent)).toEqual({ bg: 'rgb(122, 40, 37)', color: 'rgb(250, 246, 238)' })
    expect(await styleOf(oldCurrent)).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 18, 14)' })
    await expectSwitchSettled()
  })

  test('鼠标展开分层：胶囊淡出、双线左伸、纸面向左下展开、时钟与日历依次显现，无文字缩放', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      clock: { enabled: true, hourCycle: '12h', showSeconds: true, showZone: true },
      calendar: { enabled: true, weekStartsOn: 'monday', initialMonth: 'issue' }
    })
    const reader = activeTab(page)
    const motion = await createEditorialMotionSampler(reader)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    await expectEditorialExpanded(reader, false)
    await expect(capsule).toBeVisible()
    const baseline = await readEditorialRootBox(reader)
    const capsulePoint = await centerOf(capsule)
    await page.mouse.move(capsulePoint.x, capsulePoint.y)
    await expect.poll(async () =>
      (await readCapsuleVisual(page, capsule, 'light')).lineRows.at(-1)?.width ?? 0
    ).toBeGreaterThanOrEqual(2.5)
    expect((await readCapsuleVisual(page, capsule, 'light')).lineRows.at(-1)!.width)
      .toBeLessThanOrEqual(4.5)
    // 开合按浏览器动画时钟推进：慢放只用于读真实中间帧，正常速度另测一次终态。
    const samples = await withSlowedMotionTimeline(page, async () => {
      await motion.evaluate((sampler) => sampler.start())
      await page.mouse.down()
      await page.mouse.up()
      await expectEditorialExpanded(reader, true)
      await page.waitForTimeout(380)
      return motion.evaluate((sampler) => sampler.stop())
    })
    const opening = samples.filter((sample) => sample.expanded === 'true')
    expectEditorialScaleLocked(opening, baseline, '展开')
    expect(opening.some((sample) => sample.panel.clipLeft > 5 && sample.panel.clipLeft < 95 &&
      sample.panel.clipBottom > 5 && sample.panel.clipBottom < 99), '纸面应从右上角向左下展开').toBe(true)
    expect(opening.some((sample) => sample.panel.opacity > 0.05 && sample.panel.opacity < 0.95)).toBe(true)
    expect(opening.some((sample) => sample.rules.sx > 0.13 && sample.rules.sx < 0.95),
      '双线应从缩短状态向左伸展').toBe(true)
    const finalRules = opening.at(-1)!.rules
    expect(finalRules.sx).toBeCloseTo(1, 2)
    expect(opening.every((sample) => Math.abs(sample.rules.right - finalRules.right) < 1),
      `双线伸展时右缘固定：${JSON.stringify(opening.map((sample) => sample.rules))}`).toBe(true)
    expect(opening.some((sample) => sample.rules.width > 0 && sample.rules.width < finalRules.width - 10)).toBe(true)
    expect(opening.some((sample) => sample.capsule.opacity > 0.05 && sample.capsule.opacity < 0.95),
      '微型读数应在开合初段淡出').toBe(true)
    const clockStart = opening.findIndex((sample) => (sample.clock?.opacity ?? 0) > 0.02)
    const calendarStart = opening.findIndex((sample) => (sample.calendar?.opacity ?? 0) > 0.02)
    expect(clockStart, JSON.stringify(opening)).toBeGreaterThanOrEqual(0)
    expect(calendarStart, JSON.stringify(opening)).toBeGreaterThan(clockStart)
    const settled = opening.at(-1)!
    expect(settled.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(settled.rules.sx).toBeCloseTo(1, 2)
    expect(settled.clock?.opacity).toBeCloseTo(1, 2)
    expect(settled.clock?.ty).toBeCloseTo(0, 1)
    expect(settled.calendar?.opacity).toBeCloseTo(1, 2)
    expect(settled.calendar?.ty).toBeCloseTo(0, 1)
    expect(settled.capsule.visibility).toBe('hidden')
    expect(settled.capsule.display).toBe('none')

    // 还原正常速度后复测：同一交互在真实速度下同样收拢到同一终态。
    const foldPoint = await centerOf(reader.getByRole('button', { name: '收起阅读小组件' }))
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(260)
    const reopenedPoint = await centerOf(capsule)
    await page.mouse.click(reopenedPoint.x, reopenedPoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(320)
    const atNormalSpeed = await motion.evaluate((sampler) => sampler.read())
    expectEditorialScaleLocked([atNormalSpeed], baseline, '展开')
    expect(atNormalSpeed.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(atNormalSpeed.rules.sx).toBeCloseTo(1, 2)
    expect(atNormalSpeed.clock?.opacity).toBeCloseTo(1, 2)
    expect(atNormalSpeed.calendar?.opacity).toBeCloseTo(1, 2)
    expect(atNormalSpeed.capsule.display).toBe('none')
    await expectVisualsStable(widgetPanel(reader, true), 100)
    await motion.dispose()
  })

  test('鼠标收起分层：文字先退、纸面向右上收拢、胶囊末段衔接，无文字缩放', async ({ page }) => {
    await loadEditorialMotionPage(page, {
      expanded: true,
      clock: { enabled: true, hourCycle: '12h', showSeconds: true, showZone: true },
      calendar: { enabled: true, weekStartsOn: 'monday', initialMonth: 'issue' }
    })
    await waitForEditorialPanelOpen(page)
    const reader = activeTab(page)
    const motion = await createEditorialMotionSampler(reader)
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const baseline = await readEditorialRootBox(reader)
    const foldPoint = await centerOf(fold)
    await page.mouse.move(foldPoint.x, foldPoint.y)
    await motion.evaluate((sampler) => sampler.start())
    await page.mouse.down()
    await page.mouse.up()
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(380)
    const samples = await motion.evaluate((sampler) => sampler.stop())
    const closing = samples.filter((sample) => sample.expanded === 'false')
    expectEditorialScaleLocked(closing, baseline, '收起')
    expect(closing.some((sample) => sample.panel.opacity > 0.05 && sample.panel.opacity < 0.95),
      '纸面应连续淡出').toBe(true)
    expect(closing.some((sample) => sample.panel.clipLeft > 5 && sample.panel.clipBottom > 5),
      '纸面应向右上角收拢').toBe(true)
    expect(closing.some((sample) => (sample.clock?.opacity ?? 1) < 0.05 &&
      (sample.calendar?.opacity ?? 1) < 0.05 && sample.panel.visibility === 'visible' &&
      sample.panel.opacity > 0.05), '时钟与日历应先于纸面退场').toBe(true)
    expect(closing[0]!.capsule.opacity, '胶囊不应在收起首帧抢出').toBeLessThan(0.5)
    expect(closing.some((sample) => sample.capsule.opacity > 0.05 && sample.capsule.opacity < 0.95),
      '胶囊应在收起末段淡入').toBe(true)
    await expect.poll(async () => (await readEditorialRootBox(reader)).height, { timeout: 2_000 })
      .toBeLessThan(40)
    const settled = await motion.evaluate((sampler) => sampler.read())
    await motion.dispose()
    expect(settled.panel.visibility).toBe('hidden')
    expect(settled.panel.opacity).toBeCloseTo(0, 2)
    expect(settled.panel.clipLeft).toBeGreaterThanOrEqual(70)
    expect(settled.panel.clipBottom).toBeGreaterThanOrEqual(90)
    expect(settled.capsule).toMatchObject({ visibility: 'visible', display: 'flex', pointerEvents: 'auto' })
    expect(settled.capsule.opacity).toBeCloseTo(1, 2)
    expect(settled.root.height).toBeLessThan(40)
    await expectVisualsStable(capsule, 100)
    await expect(capsule).toBeVisible()
  })

  test('开合中途反向从当前画面接续，不跳到首尾', async ({ page }) => {
    await loadEditorialMotionPage(page)
    const reader = activeTab(page)
    const motion = await createEditorialMotionSampler(reader)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })
    const capsulePoint = await centerOf(capsule)

    // 先正常展开测量收起键位置，再收回到起始态，避免动画中途读取运动中的几何。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(360)
    const foldPoint = await centerOf(fold)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(360)

    // 展开中途反向：纸面与层应从当前进度接续收拢，而不是从全开或全收重新开始。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(70)
    const midOpen = await motion.evaluate((sampler) => sampler.read())
    expect(midOpen.panel.opacity, JSON.stringify(midOpen)).toBeGreaterThan(0.05)
    expect(midOpen.panel.opacity, JSON.stringify(midOpen)).toBeLessThan(0.995)
    expect(midOpen.panel.clipLeft).toBeGreaterThan(2)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    const afterOpenReverse = await motion.evaluate((sampler) => sampler.read())
    expect(afterOpenReverse.panel.visibility).toBe('visible')
    expect(afterOpenReverse.panel.opacity).toBeGreaterThan(0)
    expect(afterOpenReverse.panel.opacity).toBeLessThanOrEqual(midOpen.panel.opacity + 0.1)
    expect(afterOpenReverse.panel.clipLeft).toBeGreaterThan(0.5)
    expect(afterOpenReverse.panel.clipLeft).toBeLessThan(70)
    expect(afterOpenReverse.panel.transform).toBe('none')
    expect(afterOpenReverse.clock!.sx).toBeCloseTo(1, 2)
    expect(afterOpenReverse.clock!.sy).toBeCloseTo(1, 2)
    await page.waitForTimeout(360)
    const closed = await motion.evaluate((sampler) => sampler.read())
    expect(closed.panel.visibility).toBe('hidden')
    expect(closed.capsule).toMatchObject({ visibility: 'visible', display: 'flex' })
    expect(closed.capsule.opacity).toBeCloseTo(1, 2)
    await expectVisualsStable(capsule, 100)

    // 收起中途反向：从当前收拢进度接续展开，而不是从全收重新开始。
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    await page.waitForTimeout(360)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    await page.waitForTimeout(60)
    const midClose = await motion.evaluate((sampler) => sampler.read())
    expect(midClose.panel.opacity, JSON.stringify(midClose)).toBeGreaterThan(0.05)
    expect(midClose.panel.opacity, JSON.stringify(midClose)).toBeLessThan(0.995)
    expect(midClose.panel.clipLeft).toBeGreaterThan(2)
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    const afterCloseReverse = await motion.evaluate((sampler) => sampler.read())
    expect(afterCloseReverse.panel.visibility).toBe('visible')
    expect(afterCloseReverse.panel.opacity).toBeGreaterThanOrEqual(midClose.panel.opacity - 0.1)
    expect(afterCloseReverse.panel.opacity).toBeLessThan(0.995)
    expect(afterCloseReverse.panel.clipLeft).toBeGreaterThan(0)
    expect(afterCloseReverse.panel.clipLeft).toBeLessThan(77)
    expect(afterCloseReverse.panel.transform).toBe('none')
    await page.waitForTimeout(360)
    const reopened = await motion.evaluate((sampler) => sampler.read())
    await motion.dispose()
    expect(reopened.panel).toMatchObject({ visibility: 'visible', opacity: 1, clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(reopened.capsule.visibility).toBe('hidden')
    expect(reopened.capsule.display).toBe('none')
    await expectVisualsStable(widgetPanel(reader), 100)
  })

  test('键盘开合即时且焦点唯一，减少动态效果取消位移、形变与分层延迟', async ({ page }) => {
    await loadEditorialMotionPage(page)
    const reader = activeTab(page)
    const motion = await createEditorialMotionSampler(reader)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const fold = reader.getByRole('button', { name: '收起阅读小组件' })

    // 键盘展开：立即到达终态，不产生中间帧；焦点落在收起键且可见。
    await capsule.focus()
    await focusCapsuleWithKeyboard(page, capsule)
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, true)
    const keyboardOpen = await motion.evaluate((sampler) => sampler.read())
    await waitForAnimationFrames(page)
    const keyboardOpenAfter = await motion.evaluate((sampler) => sampler.read())
    expect(keyboardOpenAfter.panel).toEqual(keyboardOpen.panel)
    expect(keyboardOpenAfter.clock).toEqual(keyboardOpen.clock)
    expect(keyboardOpenAfter.calendar).toEqual(keyboardOpen.calendar)
    expect(keyboardOpen.panel).toMatchObject({ visibility: 'visible', opacity: 1, transform: 'none', clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(keyboardOpen.clock?.opacity).toBeCloseTo(1, 2)
    expect(keyboardOpen.calendar?.opacity).toBeCloseTo(1, 2)
    expect(keyboardOpen.clock?.ty).toBeCloseTo(0, 1)
    expect(keyboardOpen.calendar?.ty).toBeCloseTo(0, 1)
    expect(keyboardOpen.capsule.display).toBe('none')
    expect(keyboardOpen.active).toMatchObject({ label: '收起阅读小组件', focusVisible: true })
    expect(await fold.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 键盘收起：立即到达终态，焦点回到胶囊且可见。
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, false)
    const keyboardClose = await motion.evaluate((sampler) => sampler.read())
    await waitForAnimationFrames(page)
    const keyboardCloseAfter = await motion.evaluate((sampler) => sampler.read())
    expect(keyboardCloseAfter.panel).toEqual(keyboardClose.panel)
    expect(keyboardCloseAfter.capsule).toEqual(keyboardClose.capsule)
    expect(keyboardClose.panel.visibility).toBe('hidden')
    expect(keyboardClose.panel.opacity).toBeCloseTo(0, 2)
    expect(keyboardClose.capsule).toMatchObject({ visibility: 'visible', display: 'flex', opacity: 1 })
    expect(keyboardClose.active).toMatchObject({ label: '展开阅读小组件', focusVisible: true })
    expect(await capsule.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

    // 减少动态效果：鼠标开合同样即时，保留静态颜色与焦点反馈，取消位移与分层延迟。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const capsulePoint = await centerOf(capsule)
    await page.mouse.click(capsulePoint.x, capsulePoint.y)
    await expectEditorialExpanded(reader, true)
    const reducedOpen = await motion.evaluate((sampler) => sampler.read())
    await waitForAnimationFrames(page)
    expect((await motion.evaluate((sampler) => sampler.read())).panel).toEqual(reducedOpen.panel)
    expect(reducedOpen.panel).toMatchObject({ visibility: 'visible', opacity: 1, transform: 'none', clipTop: 0, clipBottom: 0, clipLeft: 0 })
    expect(reducedOpen.clock?.opacity).toBeCloseTo(1, 2)
    expect(reducedOpen.calendar?.opacity).toBeCloseTo(1, 2)
    expect(reducedOpen.clock?.ty).toBe(0)
    expect(reducedOpen.calendar?.ty).toBe(0)
    expect(reducedOpen.rules.sx).toBeCloseTo(1, 2)
    expect(reducedOpen.capsule.display).toBe('none')
    const foldPoint = await centerOf(fold)
    await page.mouse.click(foldPoint.x, foldPoint.y)
    await expectEditorialExpanded(reader, false)
    const reducedClose = await motion.evaluate((sampler) => sampler.read())
    await waitForAnimationFrames(page)
    expect((await motion.evaluate((sampler) => sampler.read())).capsule).toEqual(reducedClose.capsule)
    expect(reducedClose.panel.visibility).toBe('hidden')
    expect(reducedClose.capsule).toMatchObject({ visibility: 'visible', display: 'flex', opacity: 1 })
    await motion.dispose()
  })

  test('单开时跳过缺席层：仅时钟或仅日历各自完成分层显现', async ({ page }) => {
    for (const mode of ['clock', 'calendar'] as const) {
      await loadEditorialMotionPage(page, {
        clock: { enabled: mode === 'clock' },
        calendar: { enabled: mode === 'calendar', weekStartsOn: 'monday', initialMonth: 'issue' }
      })
      const reader = activeTab(page)
      const motion = await createEditorialMotionSampler(reader)
      const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
      const capsulePoint = await centerOf(capsule)
      await motion.evaluate((sampler) => sampler.start())
      await page.mouse.click(capsulePoint.x, capsulePoint.y)
      await expectEditorialExpanded(reader, true)
      await page.waitForTimeout(380)
      const samples = (await motion.evaluate((sampler) => sampler.stop()))
        .filter((sample) => sample.expanded === 'true')
      await motion.dispose()
      const present = samples.filter((sample) => mode === 'clock' ? sample.clock : sample.calendar)
      expect(present.some((sample) => {
        const layer = mode === 'clock' ? sample.clock : sample.calendar
        return layer !== null && layer.opacity > 0.02 && layer.opacity < 0.98
      }), `${mode} 单开应显现当前层`).toBe(true)
      for (const sample of samples) {
        if (mode === 'clock') expect(sample.calendar).toBeNull()
        else expect(sample.clock).toBeNull()
        expect(sample.panel.transform).toBe('none')
        expect(sample.panel.sx).toBeCloseTo(1, 2)
      }
      const settled = samples.at(-1)!
      expect(settled.panel.opacity).toBeCloseTo(1, 2)
      expect(mode === 'clock' ? settled.clock?.opacity : settled.calendar?.opacity).toBeCloseTo(1, 2)
      await expectVisualsStable(widgetPanel(reader), 80)
      await reader.getByRole('button', { name: '收起阅读小组件' }).press('Enter')
      await expectEditorialExpanded(reader, false)
    }
  })

  test('@editorial-t07 书眉收起键键盘焦点环完整落在纸面内', async ({ page }) => {
    for (const themeMode of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
      await loadApp(page, 'default', {
        articles: [editorialIssue('2026-08-28')],
        settings: {
          themeMode,
          juyaLightStyleId: 'editorial',
          juyaDarkStyleId: 'editorial',
          issueWidgetExpanded: true,
          readingWidgets: DEFAULT_SETTINGS.readingWidgets
        }
      })
      await openFirstArticle(page)
      const reader = activeTab(page)
      const fold = reader.getByRole('button', { name: '收起阅读小组件' })
      await waitForEditorialPanelOpen(page)
      await page.keyboard.press('Shift')
      await fold.focus()
      await expect(fold).toBeFocused()
      expect(await fold.evaluate((node) => node.matches(':focus-visible'))).toBe(true)

      const ring = await fold.evaluate((node) => {
        const clip = node.closest<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
        const clipBox = clip.getBoundingClientRect()
        const box = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        const reach = (Number.parseFloat(style.outlineWidth) || 0) +
          (Number.parseFloat(style.outlineOffset) || 0)
        return {
          style: style.outlineStyle,
          color: style.outlineColor,
          inside: {
            left: box.left - reach >= clipBox.left - 0.5,
            right: box.right + reach <= clipBox.right + 0.5,
            top: box.top - reach >= clipBox.top - 0.5,
            bottom: box.bottom + reach <= clipBox.bottom + 0.5
          }
        }
      })
      expect(ring.style).toBe('solid')
      expect(ring.color).toBe(themeMode === 'light' ? 'rgb(138, 47, 43)' : 'rgb(208, 138, 125)')
      expect(ring.inside).toEqual({ left: true, right: true, top: true, bottom: true })
    }
  })

  test('@editorial-t07 展开动画中胶囊只保留原位反向指针，语义与焦点唯一', async ({ page }) => {
    await loadEditorialMotionPage(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = capsuleButton(reader)
    const capsuleBox = (await capsule.boundingBox())!
    const point = {
      x: capsuleBox.x + capsuleBox.width / 2,
      y: capsuleBox.y + capsuleBox.height / 2
    }

    await page.mouse.click(point.x, point.y)
    await page.waitForTimeout(50)

    const opening = await reader.evaluate(() => {
      const widgetPanel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const capsule = document.querySelector<HTMLButtonElement>('button[aria-label="展开阅读小组件"]')!
      const wrapper = capsule.parentElement!
      const panelStyle = getComputedStyle(widgetPanel)
      const clip = panelStyle.clipPath === 'none'
        ? [0, 0, 0, 0]
        : [...panelStyle.clipPath.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
      const focused = document.activeElement
      return {
        panelHidden: widgetPanel.getAttribute('aria-hidden'),
        panelInert: widgetPanel.inert,
        panelVisibility: panelStyle.visibility,
        panelPointerEvents: panelStyle.pointerEvents,
        panelOpacity: Number.parseFloat(panelStyle.opacity),
        clipBottom: clip[2] ?? 0,
        clipLeft: clip[3] ?? 0,
        wrapperAriaHidden: wrapper.getAttribute('aria-hidden'),
        wrapperInert: wrapper.inert,
        tabIndex: capsule.tabIndex,
        expanded: capsule.getAttribute('aria-expanded'),
        focused: focused === capsule || (focused instanceof Node && wrapper.contains(focused))
      }
    })

    expect(opening).toMatchObject({
      panelHidden: 'false',
      panelInert: false,
      panelVisibility: 'visible',
      panelPointerEvents: 'auto',
      wrapperAriaHidden: 'true',
      wrapperInert: false,
      tabIndex: -1,
      expanded: 'true',
      focused: false
    })
    expect(opening.panelOpacity).toBeGreaterThan(0.05)
    expect(opening.panelOpacity).toBeLessThan(0.995)
    expect(opening.clipBottom).toBeGreaterThan(0.5)
    expect(opening.clipLeft).toBeGreaterThan(0.5)
    expect(await capsuleButton(reader).count(), '面板可用时胶囊不得进入可访问树').toBe(0)
    expect(await foldButton(reader).count(), '面板可用时只保留一个开合入口').toBe(1)

    const panelTail = await reader.evaluate(() => {
      const widgetPanel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const last = [...widgetPanel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')]
        .filter((element) => {
          const style = getComputedStyle(element)
          return element.tabIndex >= 0 &&
            !element.hasAttribute('disabled') &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            element.getClientRects().length > 0 &&
            element.closest('[inert], [aria-hidden="true"]') === null
        })
        .at(-1)
      last?.focus()
      return {
        focused: document.activeElement === last,
        label: last?.getAttribute('aria-label') ?? last?.textContent?.trim().slice(0, 30) ?? null
      }
    })
    expect(panelTail).toMatchObject({ focused: true })
    expect(panelTail.label).toBeTruthy()

    await page.keyboard.press('Tab')
    const afterTab = await reader.evaluate(() => {
      const widgetPanel = document.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
      const capsule = document.querySelector<HTMLButtonElement>('button[aria-label="展开阅读小组件"]')!
      const active = document.activeElement
      return {
        capsuleFocused: active === capsule,
        insidePanel: active instanceof Node && widgetPanel.contains(active)
      }
    })
    expect(afterTab, 'Tab 必须跳过仍可原位反向的胶囊').toMatchObject({
      capsuleFocused: false,
      insidePanel: false
    })

    await page.mouse.click(point.x, point.y)
    await expectEditorialExpanded(reader, false)
    await expect(capsule).toBeVisible()
    await expect(capsule).toHaveAttribute('aria-expanded', 'false')
    expect(await capsule.evaluate((node) => (node as HTMLButtonElement).tabIndex)).toBe(0)
    expect(await foldButton(reader).count(), '面板收起后不再暴露收起入口').toBe(0)
  })

  test('@editorial-t07 窄窗外部点击与鼠标换期沿用指针收合并可反向，键盘和减少动态即时', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
    await loadApp(page, 'default', {
      articles: [editorialIssue('2026-08-28'), editorialIssue('2026-08-27'), editorialIssue('2026-08-26')],
      settings: {
        themeMode: 'light',
        juyaLightStyleId: 'editorial',
        issueWidgetExpanded: true,
        readingWidgets: DEFAULT_SETTINGS.readingWidgets
      }
    })
    await openFirstArticle(page)
    const reader = activeTab(page)
    const panel = widgetPanel(reader, true)
    const capsule = reader.getByRole('button', { name: '展开阅读小组件' })
    const calendar = calendarGroup(panel)
    await settleEditorialLayout(page)
    await expectEditorialExpanded(reader, false)
    const motion = await createEditorialMotionSampler(reader)
    const capsuleBox = (await capsule.boundingBox())!

    const paper = () => panel.evaluate((node) => {
      const style = getComputedStyle(node)
      const clip = style.clipPath === 'none'
        ? [0, 0, 0, 0]
        : [...style.clipPath.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
      return {
        visibility: style.visibility,
        opacity: Number.parseFloat(style.opacity),
        clipBottom: clip[2] ?? 0,
        clipLeft: clip[3] ?? 0
      }
    })
    const openTemporary = async (): Promise<void> => {
      const box = (await capsule.boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expectEditorialExpanded(reader, true)
    }
    await page.evaluate(() => {
      const probe = document.createElement('button')
      probe.id = 'editorial-outside-focus-probe'
      probe.type = 'button'
      probe.textContent = '外部焦点'
      probe.style.cssText = 'position:fixed;left:8px;top:420px;z-index:50'
      document.body.appendChild(probe)
    })
    const outside = page.locator('#editorial-outside-focus-probe')

    // 点外部：纸面保留 190ms 收起过程，外部目标保持焦点；中途点胶囊从当前画面反向。
    await openTemporary()
    await waitForEditorialPanelOpen(page)
    const outsideTimeline = await page.context().newCDPSession(page)
    await outsideTimeline.send('Animation.enable')
    await outsideTimeline.send('Animation.setPlaybackRate', { playbackRate: 0.25 })
    await motion.evaluate((sampler) => sampler.start())
    try {
    await outside.click()
    await expect(outside).toBeFocused()
    const closingOutside = (await waitForEditorialProgress(motion, {
      expanded: 'false', maxOpacity: 0.97, minClipLeft: 12, maxClipLeft: 45
    })).panel
    expect(closingOutside.visibility).toBe('visible')
    expect(closingOutside.opacity).toBeGreaterThan(0)
    expect(closingOutside.opacity).toBeLessThan(0.99)
    expect(closingOutside.clipBottom).toBeGreaterThan(0)
    expect(closingOutside.clipLeft).toBeGreaterThan(0)
    await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
    await expectEditorialExpanded(reader, true)
    // aria-hidden 一翻转 expect 就返回，此时 rAF 采样还停在收起帧上；先等在页面内追到展开侧的
    // 可见进度再停止，否则 stop 早于下一帧，取不到任何 expanded 帧。
    await waitForEditorialProgress(motion, {
      expanded: 'true', minOpacity: closingOutside.opacity, maxClipLeft: closingOutside.clipLeft
    })
    const reopeningOutside = (await motion.evaluate((sampler) => sampler.stop()))
      .filter((frame) => frame.expanded === 'true')
    expect(reopeningOutside.length, '反向展开应有连续采样').toBeGreaterThan(0)
    expect(reopeningOutside.at(-1)!.panel.visibility).toBe('visible')
    expect(reopeningOutside.some((frame) => frame.panel.opacity > closingOutside.opacity),
      '反向展开后透明度应回升').toBe(true)
    expect(reopeningOutside.some((frame) => frame.panel.clipBottom < closingOutside.clipBottom),
      '反向展开后下缘裁切应从收拢位回退').toBe(true)
    expect(reopeningOutside.some((frame) => frame.panel.clipLeft < closingOutside.clipLeft),
      '反向展开后裁切应从收拢位回退').toBe(true)
    await waitForEditorialPanelOpen(page)
    } finally {
      await outsideTimeline.send('Animation.setPlaybackRate', { playbackRate: 1 })
      await outsideTimeline.detach()
    }

    // 外部点击走完整个收起后也不把焦点抢回胶囊。
    await outside.click()
    await page.waitForTimeout(230)
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(outside).toBeFocused()

    // 鼠标成功换期：旧期号已切换，同时沿用指针收起与反向。
    await openTemporary()
    await waitForEditorialPanelOpen(page)
    const switchTimeline = await page.context().newCDPSession(page)
    await switchTimeline.send('Animation.enable')
    await switchTimeline.send('Animation.setPlaybackRate', { playbackRate: 0.25 })
    await motion.evaluate((sampler) => sampler.start())
    const nextIssue = calendar.getByRole('button', { name: '2026年8月27日', exact: true })
    try {
    await nextIssue.click()
    const closingSwitch = (await waitForEditorialProgress(motion, {
      expanded: 'false', maxOpacity: 0.97, minClipLeft: 12, maxClipLeft: 45
    })).panel
    expect(closingSwitch.visibility).toBe('visible')
    expect(closingSwitch.opacity).toBeGreaterThan(0)
    expect(closingSwitch.opacity).toBeLessThan(0.99)
    expect(closingSwitch.clipBottom).toBeGreaterThan(0)
    expect(closingSwitch.clipLeft).toBeGreaterThan(0)
    await page.mouse.click(capsuleBox.x + capsuleBox.width / 2, capsuleBox.y + capsuleBox.height / 2)
    await expectEditorialExpanded(reader, true)
    await waitForEditorialProgress(motion, {
      expanded: 'true', minOpacity: closingSwitch.opacity, maxClipLeft: closingSwitch.clipLeft
    })
    const reopeningSwitch = (await motion.evaluate((sampler) => sampler.stop()))
      .filter((frame) => frame.expanded === 'true')
    expect(reopeningSwitch.length, '反向展开应有连续采样').toBeGreaterThan(0)
    expect(reopeningSwitch.at(-1)!.panel.visibility).toBe('visible')
    expect(reopeningSwitch.some((frame) => frame.panel.opacity > closingSwitch.opacity),
      '反向展开后透明度应回升').toBe(true)
    expect(reopeningSwitch.some((frame) => frame.panel.clipBottom < closingSwitch.clipBottom),
      '反向展开后下缘裁切应从收拢位回退').toBe(true)
    expect(reopeningSwitch.some((frame) => frame.panel.clipLeft < closingSwitch.clipLeft),
      '反向展开后裁切应从收拢位回退').toBe(true)
    await waitForEditorialPanelOpen(page)
    } finally {
      await switchTimeline.send('Animation.setPlaybackRate', { playbackRate: 1 })
      await switchTimeline.detach()
    }
    await expect(calendar.getByRole('button', { name: '2026年8月27日', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')

    // 键盘换期即时收起并交回胶囊焦点。
    const keyboardIssue = calendar.getByRole('button', { name: '2026年8月28日', exact: true })
    await keyboardIssue.focus()
    await page.keyboard.press('Enter')
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(capsule).toBeFocused()
    await expect(page.getByRole('button', { name: '2026-08-28（当前标签）' })).toBeVisible()

    // 减少动态效果时，鼠标点外部同样即时收起。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openTemporary()
    await outside.click()
    await expectEditorialExpanded(reader, false)
    expect((await paper()).visibility).toBe('hidden')
    await expect(outside).toBeFocused()
    await motion.dispose()
  })
})

async function loadEditorialMotionPage(page: Page, options: {
  articles?: Article[]
  expanded?: boolean
  calendar?: Partial<ReadingWidgetSettings['calendar']>
  clock?: Partial<ReadingWidgetSettings['clock']>
} = {}): Promise<void> {
  const widgets = DEFAULT_SETTINGS.readingWidgets
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.setFixedTime(new Date(2026, 7, 28, 13, 4, 5))
  await loadApp(page, 'default', {
    articles: options.articles ?? [editorialIssue('2026-08-28')],
    settings: {
      themeMode: 'light',
      juyaLightStyleId: 'editorial',
      issueWidgetExpanded: options.expanded ?? false,
      readingWidgets: {
        ...widgets,
        clock: { ...widgets.clock, ...(options.clock ?? {}) },
        calendar: { ...widgets.calendar, ...(options.calendar ?? {}) }
      }
    }
  })
  await openFirstArticle(page)
}

async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

type EditorialHitProbe = {
  probe: Locator
  points: Array<{ x: number; y: number }>
  clickPoint: { x: number; y: number }
}

async function installEditorialHitProbe(page: Page, panel: Locator): Promise<EditorialHitProbe> {
  await expect(panel).toBeVisible()
  const panelBox = (await panel.boundingBox())!
  const probeBox = {
    x: panelBox.x + 6,
    y: panelBox.y + 6,
    width: panelBox.width - 12,
    height: panelBox.height - 12
  }
  const points = [
    { x: probeBox.x + 8, y: probeBox.y + 8 },
    { x: probeBox.x + probeBox.width / 2, y: probeBox.y + probeBox.height / 2 },
    { x: probeBox.x + probeBox.width - 8, y: probeBox.y + probeBox.height / 2 },
    { x: probeBox.x + probeBox.width / 2, y: probeBox.y + probeBox.height - 8 }
  ]
  await page.evaluate(({ x, y, width, height }) => {
    const probe = document.createElement('button')
    probe.type = 'button'
    probe.tabIndex = -1
    probe.textContent = '收起后正文点击探针'
    probe.setAttribute('aria-label', '收起后正文点击探针')
    probe.setAttribute('aria-pressed', 'false')
    Object.assign(probe.style, {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
      padding: '0',
      margin: '0',
      border: '0',
      zIndex: '29',
      boxSizing: 'border-box'
    })
    probe.addEventListener('click', () => probe.setAttribute('aria-pressed', 'true'))
    document.body.appendChild(probe)
  }, probeBox)
  const covered = await panel.evaluate((node, targets) => targets.map(({ x, y }) => {
    const hit = document.elementFromPoint(x, y)
    return Boolean(hit && node.contains(hit))
  }), points)
  expect(covered).toEqual(points.map(() => true))
  return {
    probe: page.getByRole('button', { name: '收起后正文点击探针', exact: true }),
    points,
    clickPoint: points[1]!
  }
}

async function expectCollapsedEditorialHitProbe(page: Page, hit: EditorialHitProbe): Promise<void> {
  const hits = await hit.probe.evaluate((node, targets) => targets.map(({ x, y }) => {
    const target = document.elementFromPoint(x, y)
    return Boolean(target && (target === node || node.contains(target)))
  }), hit.points)
  expect(hits, JSON.stringify(hit.points)).toEqual(hit.points.map(() => true))
  await expect(hit.probe).toHaveAttribute('aria-pressed', 'false')
  await page.mouse.click(hit.clickPoint.x, hit.clickPoint.y)
  await expect(hit.probe).toHaveAttribute('aria-pressed', 'true')
}

async function readEditorialRootBox(reader: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return widgetPanel(reader, true).evaluate((panel) => {
    const box = panel.parentElement!.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  })
}

async function readEditorialContentScroll(panel: Locator): Promise<number> {
  return panel.evaluate((root) => {
    const scroller = [...root.querySelectorAll<HTMLElement>('*')].find((node) => {
      const overflow = getComputedStyle(node).overflowY
      return ['auto', 'scroll'].includes(overflow) && node.scrollHeight > node.clientHeight + 0.5
    })
    return scroller?.scrollTop ?? 0
  })
}

async function waitForAnimationFrames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

function expectEditorialScaleLocked(
  samples: EditorialMotionFacts[],
  baseline: { x: number; y: number; width: number },
  action: string
): void {
  expect(samples.length, `缺少${action}可见过程`).toBeGreaterThan(0)
  for (const sample of samples) {
    expect(sample.panel.transform, `纸面${action}不得整体缩放`).toBe('none')
    expect(sample.panel.sx).toBeCloseTo(1, 2)
    expect(sample.panel.sy).toBeCloseTo(1, 2)
    expect(sample.clock, `${action}时时钟几何丢失`).not.toBeNull()
    expect(sample.clock!.sx, `${action}时时钟不得缩放`).toBeCloseTo(1, 2)
    expect(sample.clock!.sy, `${action}时时钟不得缩放`).toBeCloseTo(1, 2)
    expect(sample.calendar, `${action}时日历几何丢失`).not.toBeNull()
    expect(sample.calendar!.sx, `${action}时日历不得缩放`).toBeCloseTo(1, 2)
    expect(sample.calendar!.sy, `${action}时日历不得缩放`).toBeCloseTo(1, 2)
    expect(sample.day, `${action}时日期格几何丢失`).not.toBeNull()
    expect(sample.day!.sx, `${action}时日期格不得缩放`).toBeCloseTo(1, 2)
    expect(sample.day!.sy, `${action}时日期格不得缩放`).toBeCloseTo(1, 2)
    expect(sample.root.top).toBeCloseTo(baseline.y, 1)
    expect(sample.root.right).toBeCloseTo(baseline.x + baseline.width, 1)
  }
}

type EditorialMotionFacts = {
  expanded: string | null
  root: { top: number; right: number; height: number }
  panel: {
    visibility: string
    opacity: number
    transform: string
    sx: number
    sy: number
    clipTop: number
    clipBottom: number
    clipLeft: number
  }
  rules: { sx: number; right: number; width: number }
  clock: { opacity: number; ty: number; sx: number; sy: number } | null
  calendar: { opacity: number; ty: number; sx: number; sy: number } | null
  day: { sx: number; sy: number } | null
  capsule: { opacity: number; visibility: string; pointerEvents: string; display: string }
  active: { label: string | null; focusVisible: boolean } | null
}

type EditorialMotionSampler = {
  read: () => EditorialMotionFacts
  start: () => void
  stop: () => EditorialMotionFacts[]
}

const createEditorialMotionSampler = async (reader: Locator): Promise<JSHandle<EditorialMotionSampler>> =>
  await reader.evaluateHandle((tab) => {
    const clipValues = (value: string): number[] => value === 'none'
      ? [0, 0, 0, 0]
      : [...value.matchAll(/-?[\d.]+/g)].map((match) => Number(match[0]))
    const matrix = (node: HTMLElement | null) => {
      if (!node) return { sx: 1, sy: 1, tx: 0, ty: 0, transform: 'none' }
      const transform = getComputedStyle(node).transform
      if (!transform || transform === 'none') return { sx: 1, sy: 1, tx: 0, ty: 0, transform: 'none' }
      const parsed = new DOMMatrixReadOnly(transform)
      return {
        sx: Math.hypot(parsed.a, parsed.b),
        sy: Math.hypot(parsed.c, parsed.d),
        tx: parsed.m41,
        ty: parsed.m42,
        transform
      }
    }
    const read = (): EditorialMotionFacts => {
      const panel = tab.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')
      if (!panel) throw new Error('Missing editorial widget')
      const root = panel.parentElement!
      const rules = [...panel.querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
        .map((node) => ({ node, box: node.getBoundingClientRect() }))
        .filter(({ node, box }) => node.offsetWidth > 100 && box.height > 0 && box.height <= 10)
        .sort((left, right) => left.box.top - right.box.top)[0]?.node ?? null
      const clock = panel.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')
      const calendar = panel.querySelector<HTMLElement>('[role="group"][aria-label^="期号日历"]')
      const capsule = tab.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
      const capsuleWrap = capsule?.parentElement
      const day = panel.querySelector<HTMLElement>('button[aria-pressed], [title$="无期号"]')
      const rootBox = root.getBoundingClientRect()
      const panelStyle = getComputedStyle(panel)
      const clip = clipValues(panelStyle.clipPath)
      const panelMatrix = matrix(panel)
      const rulesMatrix = matrix(rules)
      const rulesBox = rules?.getBoundingClientRect()
      const clockMatrix = matrix(clock)
      const calendarMatrix = matrix(calendar)
      const dayMatrix = matrix(day)
      const capsuleStyle = capsule ? getComputedStyle(capsule) : null
      const wrapStyle = capsuleWrap ? getComputedStyle(capsuleWrap) : null
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      return {
        expanded: panel.getAttribute('aria-hidden') === 'false' ? 'true' : 'false',
        root: { top: rootBox.top, right: rootBox.right, height: rootBox.height },
        panel: {
          visibility: panelStyle.visibility,
          opacity: Number.parseFloat(panelStyle.opacity),
          transform: panelMatrix.transform,
          sx: panelMatrix.sx,
          sy: panelMatrix.sy,
          clipTop: clip[0] ?? 0,
          clipBottom: clip[2] ?? 0,
          clipLeft: clip[3] ?? 0
        },
        rules: {
          sx: rulesMatrix.sx,
          right: rulesBox?.right ?? 0,
          width: rulesBox?.width ?? 0
        },
        clock: clock ? {
          opacity: Number.parseFloat(getComputedStyle(clock).opacity),
          ty: clockMatrix.ty,
          sx: clockMatrix.sx,
          sy: clockMatrix.sy
        } : null,
        calendar: calendar ? {
          opacity: Number.parseFloat(getComputedStyle(calendar).opacity),
          ty: calendarMatrix.ty,
          sx: calendarMatrix.sx,
          sy: calendarMatrix.sy
        } : null,
        day: day ? { sx: dayMatrix.sx, sy: dayMatrix.sy } : null,
        capsule: {
          opacity: wrapStyle ? Number.parseFloat(wrapStyle.opacity) : 0,
          visibility: wrapStyle?.visibility ?? 'hidden',
          pointerEvents: wrapStyle?.pointerEvents ?? 'none',
          display: capsuleStyle?.display ?? 'none'
        },
        active: active ? {
          label: active.getAttribute('aria-label'),
          focusVisible: active.matches(':focus-visible')
        } : null
      }
    }
    const samples: EditorialMotionFacts[] = []
    let running = false
    const sample = (): void => {
      samples.push(read())
      if (running) requestAnimationFrame(sample)
    }
    return {
      read,
      start: () => {
        samples.length = 0
        running = true
        requestAnimationFrame(sample)
      },
      stop: () => {
        running = false
        return samples
      }
    }
  })

/**
 * 开合过渡按浏览器动画时钟推进：隐藏窗口或并发跑测试时，单帧可能整段跨过 60ms 的
 * 胶囊淡出，逐帧采样就漏掉中间值。这里只把文档时间线的播放速率调慢，让同一段过渡
 * 以更长的可感知时间展开——读到的是产品自己的插值结果，不枚举动画、也不绑定内部
 * 类名或动画名。无论正常返回还是断言失败都还原速率，避免慢放泄漏到后续用例。
 */
const SLOWED_MOTION_RATE = 0.5

async function withSlowedMotionTimeline<T>(page: Page, run: () => Promise<T>): Promise<T> {
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Animation.enable')
    await session.send('Animation.setPlaybackRate', { playbackRate: SLOWED_MOTION_RATE })
    return await run()
  } finally {
    await session.send('Animation.setPlaybackRate', { playbackRate: 1 })
    await session.detach()
  }
}

/**
 * 按可见进度等待，而不是按固定毫秒数赌一帧：判据在页面内按 rAF 求值，命中当帧即返回采样，
 * 全程只有一次页面往返。满载时一次往返就可能跨过整段过渡，页面内等待才不会错过半途。
 */
async function waitForEditorialProgress(
  motion: JSHandle<EditorialMotionSampler>,
  band: {
    expanded: 'true' | 'false'
    minOpacity?: number
    maxOpacity?: number
    minClipLeft?: number
    maxClipLeft?: number
  },
  timeout = 2_000
): Promise<EditorialMotionFacts> {
  return await motion.evaluate(async (sampler, options) => {
    const deadline = performance.now() + options.timeout
    while (performance.now() < deadline) {
      const facts = sampler.read()
      const { band: target } = options
      if (facts.expanded === target.expanded && facts.panel.visibility === 'visible' &&
        (target.minOpacity === undefined || facts.panel.opacity > target.minOpacity) &&
        (target.maxOpacity === undefined || facts.panel.opacity < target.maxOpacity) &&
        (target.minClipLeft === undefined || facts.panel.clipLeft > target.minClipLeft) &&
        (target.maxClipLeft === undefined || facts.panel.clipLeft < target.maxClipLeft)) return facts
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    throw new Error(`未在 ${options.timeout}ms 内看到预期进度：${JSON.stringify(sampler.read())}`)
  }, { band, timeout })
}

type EditorialEnvironment = {
  room: number
  panelWidth: number
  panelLeft: number
  panelRight: number
  panelOverflowX: number
  capsuleVisible: boolean
  capsuleLeft: number
  capsuleRight: number
  viewportWidth: number
  columnX: number
  columnWidth: number
  columnRight: number
  scrollTop: number
}

async function readEditorialEnvironment(reader: Locator): Promise<EditorialEnvironment> {
  return reader.evaluate((el) => {
    const panel = el.querySelector<HTMLElement>('[role="group"][aria-label="阅读小组件"]')!
    const root = panel.parentElement!
    const capsule = root.querySelector<HTMLElement>('button[aria-label="展开阅读小组件"]')
    const stage = root.closest<HTMLElement>('.reading-stage')!
    const column = stage.querySelector<HTMLElement>('.juya-issue')!
    const view = stage.querySelector<HTMLElement>('.view-scroll')!
    const viewBox = view.getBoundingClientRect()
    const columnBox = column.getBoundingClientRect()
    const panelBox = panel.getBoundingClientRect()
    const capsuleBox = capsule?.getBoundingClientRect() ?? null
    return {
      room: viewBox.right - columnBox.right,
      panelWidth: panel.offsetWidth,
      panelLeft: panelBox.left,
      panelRight: panelBox.right,
      panelOverflowX: panel.scrollWidth - panel.clientWidth,
      capsuleVisible: Boolean(capsuleBox && getComputedStyle(capsule!).display !== 'none'),
      capsuleLeft: capsuleBox?.left ?? 0,
      capsuleRight: capsuleBox?.right ?? 0,
      viewportWidth: window.innerWidth,
      columnX: columnBox.x,
      columnWidth: columnBox.width,
      columnRight: columnBox.right,
      scrollTop: view.scrollTop
    }
  })
}

async function readEditorialVerticalFacts(panel: Locator): Promise<{ span: number }> {
  return panel.evaluate((el) => {
    const clock = el.querySelector<HTMLElement>('[role="group"][aria-label="本地时钟"]')!
    const days = el.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')
    const last = days[days.length - 1]!
    const clockBox = clock.getBoundingClientRect()
    const lastBox = last.getBoundingClientRect()
    return { span: lastBox.bottom - clockBox.top }
  })
}

async function readEditorialOverflowingScrollers(panel: Locator): Promise<Array<{
  scrollHeight: number
  clientHeight: number
  gutter: number
  scrollTop: number
}>> {
  return panel.evaluate((el) => {
    const nodes = [el, ...el.querySelectorAll<HTMLElement>('*')]
    return nodes.flatMap((node) => {
      const style = getComputedStyle(node)
      if (!['auto', 'scroll'].includes(style.overflowY)) return []
      if (node.scrollHeight <= node.clientHeight + 0.5) return []
      const border = (Number.parseFloat(style.borderLeftWidth) || 0) +
        (Number.parseFloat(style.borderRightWidth) || 0)
      return [{
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        gutter: node.offsetWidth - node.clientWidth - border,
        scrollTop: node.scrollTop
      }]
    })
  })
}

async function readEditorialCalendarGrid(calendar: Locator): Promise<{
  rows: number
  weekColumns: number
  gridWidth: number
}> {
  return calendar.evaluate((el) => {
    const week = [...el.querySelectorAll<HTMLElement>('span')]
      .filter((node) => node.children.length === 0 && /^[一二三四五六日]$/.test((node.textContent ?? '').trim()))
    const days = [...el.querySelectorAll<HTMLElement>('button[aria-pressed], [title$="无期号"]')]
    const grid = (() => {
      if (!days.length) return null
      let candidate = days[0].parentElement
      while (candidate && !days.every((node) => candidate!.contains(node))) candidate = candidate.parentElement
      return candidate
    })()
    return {
      rows: new Set(days.map((day) => Math.round(day.getBoundingClientRect().top))).size,
      weekColumns: week.length,
      gridWidth: grid?.getBoundingClientRect().width ?? 0
    }
  })
}

async function readEditorialPinnedTop(panel: Locator): Promise<{
  panelTop: number
  panelBottom: number
  headerTop: number
  foldTop: number
  foldBottom: number
}> {
  return panel.evaluate((el) => {
    const fold = el.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')!
    const panelBox = el.getBoundingClientRect()
    const foldBox = fold.getBoundingClientRect()
    return {
      panelTop: panelBox.top,
      panelBottom: panelBox.bottom,
      headerTop: foldBox.top,
      foldTop: foldBox.top,
      foldBottom: foldBox.bottom
    }
  })
}

async function readEditorialScrollCover(panel: Locator): Promise<{
  overflowing: boolean
  scrollTop: number
  visible: boolean
  guard: {
    position: string
    top: number
    height: number
    backgroundColor: string
    zIndex: number
    pointerEvents: string
  }
  paddingTop: number
  ruleBottomOffset: number
  ruleZIndex: number
  foldZIndex: number
  surfaceBackground: string
}> {
  return panel.evaluate((el) => {
    const scroller = [...el.querySelectorAll<HTMLElement>('*')]
      .find((candidate) => ['auto', 'scroll'].includes(getComputedStyle(candidate).overflowY))!
    const guard = getComputedStyle(scroller, '::before')
    const rule = [...el.querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
      .find((candidate) => {
        const style = getComputedStyle(candidate)
        return Number.parseFloat(style.borderTopWidth) === 2 &&
          style.borderBottomStyle === 'solid' &&
          Number.parseFloat(style.borderBottomWidth) === 1
      })!
    const fold = el.querySelector<HTMLElement>('button[aria-label="收起阅读小组件"]')!
    const surface = scroller.parentElement!
    const scrollerBox = scroller.getBoundingClientRect()
    const ruleBox = rule.getBoundingClientRect()
    const content = guard.content
    return {
      overflowing: scroller.scrollHeight > scroller.clientHeight + 0.5,
      scrollTop: scroller.scrollTop,
      visible: content !== 'none' && content !== 'normal' &&
        guard.display !== 'none' && Number.parseFloat(guard.opacity) > 0,
      guard: {
        position: guard.position,
        top: Number.parseFloat(guard.top) || 0,
        height: Number.parseFloat(guard.height) || 0,
        backgroundColor: guard.backgroundColor,
        zIndex: Number.parseInt(guard.zIndex, 10) || 0,
        pointerEvents: guard.pointerEvents
      },
      paddingTop: Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0,
      ruleBottomOffset: ruleBox.bottom - scrollerBox.top,
      ruleZIndex: Number.parseInt(getComputedStyle(rule).zIndex, 10) || 0,
      foldZIndex: Number.parseInt(getComputedStyle(fold).zIndex, 10) || 0,
      surfaceBackground: getComputedStyle(surface).backgroundColor
    }
  })
}

async function readEditorialFocusRingFit(target: Locator): Promise<{
  inside: { left: boolean; right: boolean; top: boolean; bottom: boolean }
  gapBottom: number
}> {
  return target.evaluate((el) => {
    const panel = el.closest('[role="group"][aria-label="阅读小组件"]') as HTMLElement
    const panelBox = panel.getBoundingClientRect()
    const panelStyle = getComputedStyle(panel)
    const keyBox = el.getBoundingClientRect()
    const keyStyle = getComputedStyle(el)
    const ring = (Number.parseFloat(keyStyle.outlineWidth) || 0) +
      (Number.parseFloat(keyStyle.outlineOffset) || 0)
    const left = panelBox.left + (Number.parseFloat(panelStyle.borderLeftWidth) || 0)
    const right = panelBox.right - (Number.parseFloat(panelStyle.borderRightWidth) || 0)
    const top = panelBox.top + (Number.parseFloat(panelStyle.borderTopWidth) || 0)
    const bottom = panelBox.bottom - (Number.parseFloat(panelStyle.borderBottomWidth) || 0)
    return {
      inside: {
        left: keyBox.left - ring >= left,
        right: keyBox.right + ring <= right,
        top: keyBox.top - ring >= top,
        bottom: keyBox.bottom + ring <= bottom
      },
      gapBottom: bottom - (keyBox.bottom + ring)
    }
  })
}
async function panelCollapse(page: import('@playwright/test').Page): Promise<void> {
  await activeTab(page).getByRole('button', { name: '收起阅读小组件' }).press('Enter')
}

async function waitForEditorialPanelOpen(page: Page): Promise<void> {
  const panel = widgetPanel(activeTab(page))
  await expect.poll(
    () => panel.evaluate((node) => getComputedStyle(node).opacity),
    { timeout: 2_000 }
  ).toBe('1')
}

async function focusCapsuleWithKeyboard(page: Page, capsule: Locator): Promise<void> {
  for (const key of ['Shift+Tab', 'Tab']) {
    await page.keyboard.press(key)
    if (await capsule.evaluate((node) => node === document.activeElement)) return
  }
  throw new Error('Keyboard traversal did not reach the editorial capsule')
}

type RenderedDigit = {
  digit: string
  ink: number
  width: number
  height: number
  clipped: boolean
  signature: string
}

async function renderEveryDigit(page: Page): Promise<RenderedDigit[]> {
  const seen = new Map<string, RenderedDigit>()
  const clock = activeTab(page).getByRole('group', { name: '阅读小组件', exact: true })
    .getByRole('group', { name: '本地时钟' })
  const time = clock.getByRole('time')
  for (let digit = 0; digit < 10; digit += 1) {
    await page.clock.setSystemTime(new Date(2026, 7, 28, 13, digit, 5))
    const previous = await time.getAttribute('datetime')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => time.getAttribute('datetime')).not.toBe(previous)
    await expect(time).toMatchAriaSnapshot(`- time: 01:0${digit}:05 PM`)
    const timeBox = (await time.boundingBox())!
    const periodBox = (await clock.getByText('PM', { exact: true }).boundingBox())!
    const secondsBox = (await clock.getByText('05', { exact: true }).boundingBox())!
    const numeralsRight = Math.min(periodBox.x, secondsBox.x) - 4
    const slot = {
      x: numeralsRight - 34,
      y: timeBox.y,
      width: 34,
      height: timeBox.height
    }
    const view = await captureCssBox(page, slot)
    const ink = (rgb: [number, number, number]): boolean =>
      colorDistance(rgb, [251, 249, 244]) > 45
    const bounds = pixelBounds(view, ink, slot)
    const runs = paintedColumnRuns(view, ink, slot, 1)
    const clipped = bounds.left <= slot.x + 0.1 ||
      bounds.right >= slot.x + slot.width - 0.1 ||
      runs.length !== 1
    seen.set(String(digit), {
      digit: String(digit),
      ink: bounds.count,
      width: bounds.right - bounds.left,
      height: bounds.bottom - bounds.top,
      clipped,
      signature: Buffer.from(view.raster.pixels).toString('base64')
    })
  }
  return [...seen.values()].sort((a, b) => Number(a.digit) - Number(b.digit))
}
