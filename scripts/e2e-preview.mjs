import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { preview } from 'vite'
import { candidate, fingerprint } from './evidence.mjs'

export default async function startPreview() {
  const requested = process.env.PLAYWRIGHT_PORT
  if (requested !== undefined && (!/^[1-9]\d{0,4}$/.test(requested) || Number(requested) > 65535))
    throw new Error('PLAYWRIGHT_PORT must be an integer from 1 to 65535')

  const root = resolve(process.env.OPIA_COMPARISON_ROOT ?? '.')
  const outDir = join(root, 'out/renderer')
  const revision = process.env.OPIA_COMPARISON_ROOT
    ? { commit: readFileSync(join(root, 'baseline.sha'), 'utf8'), dirty: false }
    : candidate()
  const renderer = fingerprint(outDir)
  const server = await preview({
    root, configFile: false, build: { outDir },
    preview: { host: '127.0.0.1', port: Number(requested ?? 0), strictPort: true, open: false }
  })
  try {
    const port = server.httpServer.address().port
    const url = `http://127.0.0.1:${port}`
    const response = await fetch(url)
    if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(readFileSync(join(outDir, 'index.html'))))
      throw new Error(`Unexpected preview at ${url}`)
    process.env.PLAYWRIGHT_TEST_BASE_URL = url
    const metadata = JSON.stringify({ ...revision, url, renderer })
    console.log(`[preview] ${metadata}`)
    if (process.env.OPIA_PREVIEW_RECORD) writeFileSync(process.env.OPIA_PREVIEW_RECORD, metadata, { flag: 'wx' })
    return () => server.close()
  } catch (error) {
    await server.close()
    throw error
  }
}
