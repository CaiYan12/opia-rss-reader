import { _electron } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { candidate, fingerprint } from './evidence.mjs'

const [theme = 'dark', mode = 'both'] = process.argv.slice(2)
assert.ok(['dark', 'light'].includes(theme) && ['both', 'clock', 'calendar'].includes(mode),
  'Usage: npm run probe:widgets -- [dark|light] [both|clock|calendar]')
const base = resolve('.scratch/widget-evidence')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, `${theme}-${mode}-`))
console.log(directory)
const output = name => join(directory, name)
const paths = ['userData', 'sessionData', 'crashDumps']
const profile = output('profile')
const report = {
  ...candidate(), theme, mode, started: new Date().toISOString(), platform: process.platform,
  node: process.version, command: process.argv.slice(1),
  builds: Object.fromEntries(['main', 'preload', 'renderer'].map(name => [name, fingerprint(resolve('out', name))])),
  fixture: fingerprint(resolve('tests/e2e/fixtures')),
  input: 'hidden Electron, Playwright mouse, paused CSS transition samples in ms',
  probe: createHash('sha256').update(readFileSync('scripts/widget-probe.mjs')).update(readFileSync('scripts/widget-boot.cjs')).digest('hex'),
  samples: [], errors: []
}
const save = () => writeFileSync(output('manifest.json'), JSON.stringify(report, null, 2))

function seed() {
  for (const name of paths) mkdirSync(join(profile, name), { recursive: true })
  const contentHtml = readFileSync('tests/e2e/fixtures/juya-content.synthetic.html', 'utf8')
  const sourceId = 'juya-daily'
  const articleCache = {}
  for (const day of [2, 4, 7, 9, 11, 14, 16, 18, 21, 23, 25, 28, 30]) {
    const date = `2026-08-${String(day).padStart(2, '0')}`
    const guid = `issue-${day}`
    articleCache[guid] = {
      guid, sourceId, title: `AI 早报 ${date}`, link: `https://daily.juya.uk/${date}/`, contentHtml,
      pubDate: `${date}T01:00:00Z`, cachedAt: `${date}T09:00:00Z`, summary: 'demo', coverUrl: null
    }
  }
  const settings = {
    themeMode: theme, startupOpen: 'lastSession', refreshIntervalMin: 0, historyRetentionDays: 365,
    issueWidgetExpanded: true, uiZoom: 1, juyaLightStyleId: 'nocturne', juyaDarkStyleId: 'nocturne',
    lightThemeId: 'windows-light', darkThemeId: 'windows-dark',
    readingWidgets: {
      enabled: true,
      clock: { enabled: mode !== 'calendar', hourCycle: '12h', showSeconds: true, showZone: true },
      calendar: { enabled: mode !== 'clock', weekStartsOn: 'sunday', initialMonth: 'issue' }
    }
  }
  writeFileSync(join(profile, 'userData/opia-data.json'), JSON.stringify({
    settings, articleCache, history: Object.fromEntries(Object.keys(articleCache).map(guid => [guid, { favorite: true }])),
    sources: [{ id: sourceId, name: '橘鸦', url: 'http://127.0.0.1:1/rss.xml', enabled: false, providerId: 'builtin-rss', isDefault: true }],
    session: { tabs: [{ kind: 'reader', guid: 'issue-9' }], activeTabIndex: 0 }
  }))
}

async function contactSheet(page, group) {
  const frames = report.samples.filter(sample => sample.group === group)
  const data = await page.evaluate(async images => {
    const canvas = document.createElement('canvas')
    canvas.width = 4 * 200
    canvas.height = Math.ceil(images.length / 4) * 350
    const context = canvas.getContext('2d')
    context.fillStyle = '#292932'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#fff'
    context.font = '13px sans-serif'
    for (const [index, frame] of images.entries()) {
      const image = new Image()
      image.src = `data:image/png;base64,${frame.png}`
      await image.decode()
      const scale = Math.min(192 / image.width, 318 / image.height)
      const left = (index % 4) * 200 + 4
      const top = Math.floor(index / 4) * 350
      context.fillText(frame.label, left, top + 17)
      context.drawImage(image, left, top + 24, image.width * scale, image.height * scale)
    }
    return canvas.toDataURL().split(',')[1]
  }, frames.map(frame => ({ label: frame.label, png: readFileSync(output(frame.file), 'base64') })))
  writeFileSync(output(`${group}.png`), Buffer.from(data, 'base64'))
}

async function probe(instance) {
  const page = await instance.firstWindow({ timeout: 15000 })
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => report.errors.push(error.message))
  report.runtime = await instance.evaluate(({ app, BrowserWindow }, names) => ({
    visible: BrowserWindow.getAllWindows().some(window => window.isVisible()),
    paths: names.map(name => app.getPath(name)), electron: process.versions.electron
  }), paths)
  save()
  assert.equal(report.runtime.visible, false)
  assert.deepEqual(report.runtime.paths, paths.map(name => join(profile, name)))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const widget = page.locator(`[data-issue-widget-variant="nocturne-${theme}"]`)
  const panel = widget.locator('.issue-widget-panel')
  await panel.waitFor({ state: 'visible', timeout: 15000 })
  assert.equal(await page.evaluate(async () => (await window.opia.settingsGet()).themeMode), theme)
  await page.evaluate(() => document.fonts.ready)
  await delay(500)
  const box = await panel.boundingBox()
  report.viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }))
  const crop = { x: Math.floor(box.x - 8), y: Math.floor(box.y - 6), width: Math.ceil(box.width + 14), height: Math.ceil(box.height + 18) }
  mkdirSync(output('frames'))

  async function sample(group, label) {
    const facts = await widget.evaluate(root => {
      const panel = root.querySelector('.issue-widget-panel')
      const parallax = root.querySelector('.issue-widget-parallax')
      const capsule = root.querySelector('.issue-widget-capsule-wrap')
      return {
        expanded: root.dataset.expanded, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        rect: panel.getBoundingClientRect().toJSON(), layout: [panel.offsetWidth, panel.offsetHeight],
        overflow: [panel.scrollWidth - panel.clientWidth, panel.scrollHeight - panel.clientHeight],
        gutter: [panel.offsetWidth - panel.clientWidth, panel.offsetHeight - panel.clientHeight],
        translate: parallax ? getComputedStyle(parallax).translate : null,
        clip: getComputedStyle(panel).clipPath, capsuleOpacity: getComputedStyle(capsule).opacity,
        clock: !!panel.querySelector('.issue-clock-nocturne'), calendar: !!panel.querySelector('.issue-calendar-nocturne')
      }
    })
    const file = `frames/${group}-${label}.png`
    await instance.evaluate(async ({ BrowserWindow }, { crop, path }) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (window.isVisible()) throw new Error('Expected hidden window')
      const contents = window.webContents
      contents.invalidate()
      const options = { stayHidden: true, stayAwake: true }
      await contents.capturePage(crop, options)
      await new Promise(resolve => setTimeout(resolve, 45))
      const image = await contents.capturePage(crop, options)
      if (image.isEmpty()) throw new Error('Empty frame')
      process.getBuiltinModule('fs').writeFileSync(path, image.toPNG())
    }, { crop, path: output(file) })
    const frame = { group, label, file, ...facts }
    report.samples.push(frame)
    save()
    return frame
  }

  await page.mouse.move(10, 10)
  const initial = await sample('pointer', 'outside')
  assert.equal(initial.clock, mode !== 'calendar')
  assert.equal(initial.calendar, mode !== 'clock')
  const move = (horizontal, vertical) => page.mouse.move(box.x + box.width * horizontal, box.y + box.height * vertical)
  for (const [label, horizontal, vertical] of [
    ['enter', 0.5, 0.08], ['top-left', 0.09, 0.1], ['top-right', 0.91, 0.1],
    ['center', 0.5, 0.5], ['bottom-right', 0.91, 0.9], ['bottom-left', 0.09, 0.9], ['leave', -0.1, 0.5]
  ]) {
    await move(horizontal, vertical)
    const motion = []
    const start = performance.now()
    do {
      await instance.evaluate(async ({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents
        contents.invalidate()
        await contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true, stayAwake: true })
      })
      const translate = await widget.evaluate(root => getComputedStyle(root.querySelector('.issue-widget-parallax')).translate)
      motion.push({ elapsed: Math.round(performance.now() - start), translate })
      await delay(24)
    } while (performance.now() - start < 550)
    const state = await sample('pointer', label)
    state.motion = motion
    save()
    const [left, top = 0] = state.translate.split(' ').map(parseFloat)
    if (label.includes('-')) {
      assert.ok(left * (horizontal - 0.5) > 0 && top * (vertical - 0.5) > 0, `${label} ${state.translate}`)
    }
    if (label === 'leave') assert.ok(Math.hypot(left, top) < 1, `Residual movement: ${state.translate}`)
    for (const key of ['layout', 'overflow', 'gutter']) assert.deepEqual(state[key], initial[key], `${label} ${key}`)
    for (const key of ['x', 'y']) assert.ok(Math.abs(state.rect[key] - initial.rect[key]) < 1, `${label} ${key}`)
  }
  await contactSheet(page, 'pointer')
  assert.ok(new Set(report.samples.map(frame => frame.translate)).size >= 4, 'No parallax movement')

  async function toggle(open, reduced = false) {
    const button = widget.locator(open ? '.issue-widget-capsule' : '.issue-widget-collapse-nocturne')
    const bounds = await button.boundingBox()
    if (!reduced) await widget.evaluate(root => {
      window.probeTransitions = null
      const observer = new MutationObserver(() => {
        observer.disconnect()
        window.probeTransitions = root.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSTransition)
        for (const animation of window.probeTransitions) {
          animation.pause()
          animation.currentTime = 0
        }
      })
      observer.observe(root, { attributes: true, attributeFilter: ['data-expanded'] })
    })
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.waitForFunction(({ open, reduced }) =>
      document.querySelector('.issue-widget-nocturne').dataset.expanded === String(open) &&
      (reduced || window.probeTransitions?.some(animation => animation.transitionProperty === 'clip-path')),
    { open, reduced }, { polling: 30 })
  }
  async function seek(stamp) {
    await page.evaluate(time => {
      for (const animation of window.probeTransitions) animation.currentTime = time
    }, stamp)
  }
  for (const open of [false, true]) {
    await toggle(open)
    for (const stamp of [0, 40, 80, 120, 160, 200, 220, 240, 280]) {
      await seek(stamp)
      await sample('fold', `${open ? 'open' : 'close'}-${stamp}`)
    }
    await page.evaluate(() => window.probeTransitions.forEach(animation => animation.finish()))
    await delay(300)
    const end = await sample('fold', open ? 'opened' : 'closed')
    assert.equal(end.capsuleOpacity, open ? '0' : '1')
  }
  await contactSheet(page, 'fold')
  for (const direction of ['open', 'close']) {
    const clips = report.samples.filter(frame => frame.label.startsWith(`${direction}-`)).map(frame => frame.clip)
    assert.ok(new Set(clips).size > 2, `Missing intermediate frames: ${direction}`)
  }
  await toggle(false)
  await seek(205)
  await sample('reverse', 'closing-205')
  await toggle(true)
  for (const stamp of [0, 80, 240]) {
    await seek(stamp)
    await sample('reverse', `reopen-${stamp}`)
  }
  await page.evaluate(() => window.probeTransitions.forEach(animation => animation.finish()))
  await delay(300)
  const restored = await sample('reverse', 'restored')
  assert.equal(restored.clip, initial.clip)
  assert.equal(restored.capsuleOpacity, '0')
  await contactSheet(page, 'reverse')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await delay(400)
  await move(0.2, 0.2)
  const start = await sample('reduced', 'left')
  await move(0.8, 0.8)
  await delay(400)
  const end = await sample('reduced', 'right')
  assert.ok(start.reduced && end.reduced)
  assert.equal(start.translate, end.translate)
  for (const open of [false, true]) {
    await toggle(open, true)
    const state = await sample('reduced', open ? 'open' : 'closed')
    assert.equal(state.capsuleOpacity, open ? '0' : '1')
  }
  await contactSheet(page, 'reduced')
}

let instance
try {
  save()
  seed()
  const env = { ...process.env, OPIA_PROBE_DIR: directory }
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'NODE_OPTIONS', 'ELECTRON_CLI_ARGS']) delete env[name]
  instance = await _electron.launch({ args: [resolve('scripts/widget-boot.cjs')], env, timeout: 25000 })
  await probe(instance)
} catch (error) {
  report.errors.push(error.stack)
} finally {
  try {
    await instance?.close()
    rmSync(profile, { recursive: true, maxRetries: 4 })
    if (readFileSync(output('main.log'), 'utf8').includes('ERROR')) report.errors.push('See main.log')
  } catch (error) {
    report.cleanupError = error.message
  }
  report.finished = new Date().toISOString()
  process.exitCode = report.errors.length || report.cleanupError ? 1 : 0
  report.exitCode = process.exitCode
  save()
  console.log(report.samples.length, 'samples', report.errors, report.cleanupError ?? '')
}
