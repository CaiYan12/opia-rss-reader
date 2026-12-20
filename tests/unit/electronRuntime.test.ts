import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectElectronRuntime } from '../../scripts/electron-runtime.mjs'

const temporaryRoots: string[] = []

function createElectronInstall({
  packageVersion = '43.4.1',
  installedVersion = packageVersion,
  executable = true,
  runtimePath = 'electron.exe'
}: {
  packageVersion?: string
  installedVersion?: string
  executable?: boolean
  runtimePath?: string
} = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'opia-electron-runtime-'))
  temporaryRoots.push(root)
  const electronDirectory = join(root, 'node_modules', 'electron')
  const distDirectory = join(electronDirectory, 'dist')
  mkdirSync(distDirectory, { recursive: true })
  writeFileSync(join(electronDirectory, 'package.json'), JSON.stringify({ version: packageVersion }))
  writeFileSync(join(distDirectory, 'version'), `v${installedVersion}`)
  writeFileSync(join(electronDirectory, 'path.txt'), runtimePath)
  if (executable) writeFileSync(join(distDirectory, 'electron.exe'), 'runtime')
  return root
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Electron runtime preflight', () => {
  it('accepts a present runtime matching the installed package', () => {
    const result = inspectElectronRuntime(createElectronInstall(), 'win32')

    expect(result.ok).toBe(true)
    expect(result.expectedVersion).toBe('43.4.1')
    expect(result.installedVersion).toBe('43.4.1')
    expect(result.errors).toEqual([])
  })

  it('reports a missing runtime executable', () => {
    const result = inspectElectronRuntime(createElectronInstall({ executable: false }), 'win32')

    expect(result.ok).toBe(false)
    expect(result.errors).toContain('Electron executable is missing: electron.exe')
  })

  it('reports a runtime version that does not match the package', () => {
    const result = inspectElectronRuntime(
      createElectronInstall({ packageVersion: '43.4.1', installedVersion: '42.0.0' }),
      'win32'
    )

    expect(result.ok).toBe(false)
    expect(result.errors).toContain('Electron runtime version 42.0.0 does not match package version 43.4.1')
  })

  it('reports an executable path configured for another platform', () => {
    const result = inspectElectronRuntime(
      createElectronInstall({ runtimePath: 'electron' }),
      'win32'
    )

    expect(result.ok).toBe(false)
    expect(result.errors).toContain('Electron path.txt points to "electron", expected "electron.exe"')
  })
})
