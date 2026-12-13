import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function fingerprint(directory) {
  const hash = createHash('sha256')
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(directory.length + 1).replaceAll('\\', '/'))
    .sort()
  for (const file of files) {
    const digest = createHash('sha256').update(readFileSync(join(directory, file))).digest('hex')
    hash.update(`${file}\0${digest}\n`)
  }
  return hash.digest('hex')
}

export function candidate() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  return { commit: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')) }
}
