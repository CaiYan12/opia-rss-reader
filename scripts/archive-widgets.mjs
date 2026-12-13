import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const [category, run, ...frames] = process.argv.slice(2)
assert.ok(['final', 'design', 'regression'].includes(category) && /^[a-z]+-[a-z]+-[\w-]+$/.test(run ?? ''),
  'Usage: npm run archive:widgets -- <final|design|regression> <run-name> [frame names]')
const root = realpathSync('.scratch/widget-evidence')
const source = realpathSync(join(root, run))
assert.equal(dirname(source), root)
const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'))
assert.ok(manifest.finished && (category === 'regression' || manifest.exitCode === 0), 'Incomplete or failed run')
const files = new Set(['manifest.json'])
for (const group of ['pointer', 'fold', 'reverse', 'reduced']) {
  const sheet = `${group}.png`
  if (manifest.exitCode === 0 || existsSync(join(source, sheet))) files.add(sheet)
}
for (const name of frames) {
  assert.match(name, /^[a-z0-9-]+\.png$/)
  assert.ok(manifest.samples.some(sample => sample.file === `frames/${name}`), `Unknown frame: ${name}`)
  files.add(`frames/${name}`)
}
const destination = resolve('out/widget-archive', category)
mkdirSync(destination, { recursive: true })
const archive = mkdtempSync(join(destination, `${run}-`))
const hashes = {}
for (const file of files) {
  const original = join(source, file)
  assert.equal(realpathSync(original), original)
  const selected = join(archive, file)
  mkdirSync(dirname(selected), { recursive: true })
  copyFileSync(original, selected)
  const bytes = readFileSync(selected)
  assert.ok(bytes.equals(readFileSync(original)))
  hashes[file] = createHash('sha256').update(bytes).digest('hex')
}
writeFileSync(join(archive, 'index.json'), JSON.stringify({ category, run, hashes }, null, 2))
console.log(archive)
