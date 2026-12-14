const { app, BrowserWindow, dialog } = require('electron')
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')

const directory = process.env.OPIA_PROBE_DIR
const log = (...values) => appendFileSync(join(directory, 'main.log'), `${values.join(' ')}\n`)
for (const name of ['userData', 'sessionData', 'crashDumps']) {
  const target = join(directory, 'profile', name)
  app.setPath(name, target)
  if (app.getPath(name) !== target) throw new Error(`Failed to isolate ${name}`)
}
for (const method of ['show', 'showInactive', 'focus']) BrowserWindow.prototype[method] = () => {}
for (const method of ['log', 'warn', 'error']) console[method] = log
dialog.showErrorBox = (...values) => log('ERROR', ...values)
dialog.showMessageBox = async () => ({ response: 0 })
dialog.showMessageBoxSync = () => 0
process.on('uncaughtException', error => {
  log('ERROR', error.stack)
  app.exit(1)
})
app.on('will-quit', (_event, exitCode) => log('will-quit', exitCode))
app.on('before-quit', () => log('before-quit'))
app.on('browser-window-created', (_, window) => {
  const contents = window.webContents
  contents.on('render-process-gone', (_event, details) => log('render-process-gone', JSON.stringify(details)))
  contents.on('did-fail-load', (_event, code, description, url) => log('did-fail-load', code, description, url))
  contents.on('did-finish-load', () => log('did-finish-load', contents.getURL()))
  window.on('closed', () => log('window-closed'))
  window.setContentSize(1360, 900)
  window.webContents.setBackgroundThrottling(false)
  window.on('show', () => app.exit(1))
})
log('Starting candidate isolated main', process.versions.electron)
require(join(__dirname, '../../../out/main/index.js'))
