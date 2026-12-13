import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { candidate, fingerprint } from './evidence.mjs'

const [revision, file, grep = '.*'] = process.argv.slice(2)
if (!revision || !file || file.startsWith('-') || process.argv.length > 5)
  throw new Error('Usage: npm run test:e2e:compare -- <revision> <spec> [grep]')
const sha = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`], { encoding: 'utf8' }).trim()
const scratch = resolve('.scratch')
mkdirSync(scratch, { recursive: true })
const report = mkdtempSync(join(scratch, 'compare-'))
const temp = mkdtempSync(join(report, 'source-'))
const archive = join(temp, 'source.tar')
const metadata = { baseline: sha, candidate: candidate(), file, grep, tests: fingerprint(resolve('tests/e2e')), runs: {} }
const save = () => writeFileSync(join(report, 'comparison.json'), JSON.stringify(metadata, null, 2))
console.log(report)

function run(label, cwd, entry, args, env) {
  const result = spawnSync(process.execPath, [resolve('node_modules', entry), ...args], {
    cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
  })
  writeFileSync(join(report, `${label}.log`), `${result.stdout ?? ''}\n${result.stderr ?? ''}`)
  metadata.runs[label] = result.status
  save()
  if (result.error) throw result.error
  if (result.status === null) throw new Error(`${label} interrupted`)
  return result.status
}

function measure(label, cwd) {
  const env = { ...process.env }
  delete env.OPIA_COMPARISON_ROOT
  if (run(`${label}-build`, cwd, 'electron-vite/bin/electron-vite.js', ['build'], env))
    throw new Error(`${label} build failed`)
  if (label === 'baseline') env.OPIA_COMPARISON_ROOT = cwd
  env.OPIA_PREVIEW_RECORD = join(report, `${label}-preview.json`)
  env.PLAYWRIGHT_JSON_OUTPUT_FILE = join(report, `${label}.json`)
  const status = run(label, cwd, '@playwright/test/cli.js', [
    'test', file, '--grep', grep, '--workers=1', '--retries=0', '--reporter=list,json',
    '--output', join(report, `${label}-results`)
  ], env)
  const data = JSON.parse(readFileSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE, 'utf8'))
  const results = new Map()
  function collect(suite) {
    for (const spec of suite.specs ?? []) {
      for (const item of spec.tests) {
        const result = item.results.at(-1)
        const startupFailure = result?.error?.message?.includes("getByRole('banner').getByTitle('设置')")
        results.set(spec.id, {
          title: spec.title,
          status: startupFailure || result?.status !== 'passed' && result?.status !== 'failed' ? 'inconclusive' : item.status,
          error: result?.error?.message?.slice(0, 600)
        })
      }
    }
    suite.suites?.forEach(collect)
  }
  data.suites.forEach(collect)
  if (data.errors.length || !results.size || (status && !data.stats.unexpected))
    throw new Error(`${label} incomplete, inspect ${label}.log`)
  return results
}

try {
  execFileSync('git', ['archive', '--format=tar', `--output=${archive}`, sha, '--',
    'src', 'resources', 'package.json', 'package-lock.json', 'electron.vite.config.ts',
    'tsconfig.json', 'postcss.config.js', 'tailwind.config.js'])
  execFileSync('tar', ['-xf', archive, '-C', temp])
  if (!readFileSync(join(temp, 'package-lock.json')).equals(readFileSync('package-lock.json')))
    throw new Error('Dependency lock differs. Compare with separately installed dependencies.')
  for (const path of ['tests/e2e', 'tests/fixtures/juya-content.html', 'playwright.config.ts', 'scripts/e2e-preview.mjs', 'scripts/evidence.mjs']) {
    if (existsSync(path)) cpSync(path, join(temp, path), { recursive: true })
  }
  assertSameTests()
  writeFileSync(join(temp, 'baseline.sha'), sha, { flag: 'wx' })
  const before = measure('baseline', temp)
  const after = measure('candidate', process.cwd())
  assertSameTests()
  metadata.results = [...new Set([...before.keys(), ...after.keys()])].map(id => {
    const base = before.get(id)?.status
    const current = after.get(id)?.status
    const outcome = {
      'expected/expected': 'pass', 'expected/unexpected': 'regression',
      'unexpected/expected': 'fixed', 'unexpected/unexpected': 'both-failed'
    }[`${base}/${current}`] ?? 'inconclusive'
    return { id, title: (before.get(id) ?? after.get(id)).title, base, current, outcome,
      baselineError: before.get(id)?.error, candidateError: after.get(id)?.error }
  })
  console.table(metadata.results.map(({ title, outcome }) => ({ title, outcome })))
  process.exitCode = metadata.results.some(row => row.outcome === 'inconclusive') ? 2 : metadata.runs.candidate
} catch (error) {
  metadata.error = error.message
  console.error(error.message)
  process.exitCode = 2
} finally {
  try {
    rmSync(temp, { recursive: true, maxRetries: 3 })
  } catch (error) {
    metadata.cleanupError = error.message
    process.exitCode = 2
  }
  save()
}

function assertSameTests() {
  for (const root of [temp, process.cwd()]) {
    if (metadata.tests !== fingerprint(join(root, 'tests/e2e'))) throw new Error('Tests changed during comparison')
  }
}
