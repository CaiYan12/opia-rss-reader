import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const loopback = /(?:https?:)?\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?=[:/?'"`]|$)/i

test('E2E preview URLs come from the baseURL fixture', () => {
  for (const file of readdirSync('tests/e2e', { recursive: true, encoding: 'utf8' })) {
    if (/\.[cm]?[jt]sx?$/.test(file))
      expect(readFileSync(join('tests/e2e', file), 'utf8'), file).not.toMatch(loopback)
  }
})

test.each(['http://localhost:4173', 'https://127.0.0.1:1234', '//[::1]/'])('reject %s', url => {
  expect(url).toMatch(loopback)
})
