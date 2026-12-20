export interface ElectronRuntimeInspection {
  ok: boolean
  expectedVersion: string | null
  installedVersion: string | null
  executablePath: string
  errors: string[]
}

export function inspectElectronRuntime(
  root?: string,
  platform?: string
): ElectronRuntimeInspection
