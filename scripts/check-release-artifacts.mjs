#!/usr/bin/env node
/**
 * 发行产物白名单校验：防止本地证据、测试资料或未声明文件再次进入 app.asar。
 *
 * 用法：node scripts/check-release-artifacts.mjs [app.asar 路径]
 * 默认检查 build/win-unpacked/resources/app.asar；npm run build 结束时会自动运行。
 * 退出码：0 = 通过，1 = 发现不允许的条目或缺少核心产物，2 = 用法/读取错误。
 */
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { listPackage } from '@electron/asar'

const args = process.argv.slice(2)
if (args.length > 1) {
  console.error('Usage: node scripts/check-release-artifacts.mjs [app.asar]')
  process.exit(2)
}

const asarPath = resolve(args[0] ?? 'build/win-unpacked/resources/app.asar')
if (!existsSync(asarPath) || !statSync(asarPath).isFile()) {
  console.error(`[release-check] app.asar not found: ${asarPath}`)
  process.exit(2)
}

let listed
try {
  listed = listPackage(asarPath)
} catch (error) {
  console.error(`[release-check] failed to read app.asar: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const normalize = (entry) => entry.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
const entries = [...new Set(listed.map(normalize).filter(Boolean))]

// 只允许 electron-builder 打包的运行时根目录；out 下只允许 electron-vite 的三个构建输出目录。
const allowedOut = ['out/main', 'out/preload', 'out/renderer']
const allowedRoots = ['node_modules', 'plugins', 'resources']
const isAllowed = (entry) =>
  entry === 'package.json' ||
  entry === 'out' ||
  allowedOut.some((prefix) => entry === prefix || entry.startsWith(`${prefix}/`)) ||
  allowedRoots.some((prefix) => entry === prefix || entry.startsWith(`${prefix}/`))

const outsideWhitelist = entries.filter((entry) => !isAllowed(entry))
const forbiddenEvidence = entries.filter((entry) =>
  /(?:^|\/)(?:opia-data[^/]*\.json|[^/]*\.log)$/i.test(entry)
)
const violations = [...new Set([...outsideWhitelist, ...forbiddenEvidence])].sort()
const required = ['package.json', 'out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']
const missing = required.filter((entry) => !entries.includes(entry))

const countByRoot = (root) => entries.filter((entry) => entry === root || entry.startsWith(`${root}/`)).length
console.log(`[release-check] ${asarPath}`)
console.log(
  `[release-check] entries=${entries.length} out=${countByRoot('out')} plugins=${countByRoot('plugins')} resources=${countByRoot('resources')} node_modules=${countByRoot('node_modules')}`
)

if (violations.length > 0 || missing.length > 0) {
  if (violations.length > 0) {
    console.error(`[release-check] FAIL: ${violations.length} disallowed app.asar entries`)
    for (const entry of violations.slice(0, 30)) console.error(`  - ${entry}`)
    if (violations.length > 30) console.error(`  ... and ${violations.length - 30} more`)
  }
  if (missing.length > 0) {
    console.error(`[release-check] FAIL: missing required app.asar entries: ${missing.join(', ')}`)
  }
  process.exit(1)
}

console.log('[release-check] OK: app.asar contains only allowed runtime output and production dependencies')
