import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function inspectElectronRuntime(root = process.cwd(), platform = process.platform) {
  const electronDirectory = join(root, 'node_modules', 'electron')
  const distDirectory = join(electronDirectory, 'dist')
  const executableName = platform === 'win32' ? 'electron.exe' : 'electron'
  const executablePath = join(distDirectory, executableName)
  const errors = []
  let expectedVersion = null
  let installedVersion = null

  try {
    expectedVersion = JSON.parse(readFileSync(join(electronDirectory, 'package.json'), 'utf8')).version
  } catch {
    errors.push('Electron package metadata is missing or unreadable')
  }

  try {
    installedVersion = readFileSync(join(distDirectory, 'version'), 'utf8').trim().replace(/^v/, '')
  } catch {
    errors.push('Electron runtime version file is missing or unreadable')
  }

  if (expectedVersion && installedVersion && expectedVersion !== installedVersion) {
    errors.push(`Electron runtime version ${installedVersion} does not match package version ${expectedVersion}`)
  }

  let configuredPath = ''
  try {
    configuredPath = readFileSync(join(electronDirectory, 'path.txt'), 'utf8').trim()
  } catch {
    errors.push('Electron path.txt is missing or unreadable')
  }

  if (configuredPath && configuredPath !== executableName) {
    errors.push(`Electron path.txt points to "${configuredPath}", expected "${executableName}"`)
  }

  if (!existsSync(executablePath)) {
    errors.push(`Electron executable is missing: ${executableName}`)
  }

  return {
    ok: errors.length === 0,
    expectedVersion,
    installedVersion,
    executablePath,
    errors
  }
}

function runCheck() {
  const result = inspectElectronRuntime()
  if (!result.ok) {
    console.error('Electron runtime check failed:')
    for (const error of result.errors) console.error(`- ${error}`)
    console.error(
      'Restore dependencies with npm ci, then run "node node_modules/electron/install.js" to download the Electron runtime.'
    )
    process.exitCode = 1
    return
  }

  console.log(`Electron runtime ready (${result.installedVersion}): ${result.executablePath}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCheck()
}
