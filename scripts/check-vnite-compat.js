'use strict'

const fs = require('fs')
const path = require('path')

function parseArgs(argv) {
  const out = {
    vniteDir: '',
    tag: 'unknown',
    prevTag: '',
    changedFilesPath: '',
    reportPath: ''
  }
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--vnite-dir') out.vniteDir = argv[++i] || ''
    else if (arg === '--tag') out.tag = argv[++i] || 'unknown'
    else if (arg === '--prev-tag') out.prevTag = argv[++i] || ''
    else if (arg === '--changed-files') out.changedFilesPath = argv[++i] || ''
    else if (arg === '--report') out.reportPath = argv[++i] || ''
  }
  return out
}

function readRel(root, relPath) {
  const full = path.join(root, relPath)
  if (!fs.existsSync(full)) return null
  return fs.readFileSync(full, 'utf8')
}

const CONTRACT_CHECKS = [
  {
    id: 'titlebar-anchor',
    title: '顶部工具栏挂载锚点 (Titlebar.tsx)',
    plugins: ['vnite-plugin-vn-roulette'],
    file: 'src/renderer/src/components/Titlebar.tsx',
    requiredTokens: ['data-titlebar', 'LibraryTitlebarContent']
  },
  {
    id: 'library-titlebar-slot',
    title: '库存页工具栏内容组件 (LibraryTitlebarContent.tsx)',
    plugins: ['vnite-plugin-vn-roulette'],
    file: 'src/renderer/src/components/LibraryTitlebarContent.tsx',
    requiredTokens: ['Button']
  },
  {
    id: 'plugin-config-dialog',
    title: '插件设置弹窗结构 (PluginConfigDialog.tsx)',
    plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'],
    file: 'src/renderer/src/pages/Plugin/PluginConfigDialog.tsx',
    requiredTokens: ['Dialog', 'Button']
  },
  {
    id: 'theme-css-vars',
    title: '主题 CSS 变量契约 (globals.css)',
    plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'],
    file: 'src/renderer/src/styles/globals.css',
    requiredTokens: [
      '--background',
      '--foreground',
      '--card',
      '--muted',
      '--muted-foreground',
      '--border',
      '--primary',
      '--primary-foreground',
      '--destructive'
    ]
  },
  {
    id: 'game-detail-route',
    title: '游戏详情页路由契约 (router.tsx)',
    plugins: ['vnite-plugin-vn-roulette'],
    file: 'src/renderer/src/app/router.tsx',
    requiredTokens: ['games', 'gameId']
  },
  {
    id: 'preload-ipc',
    title: '渲染进程 Preload IPC 暴露 (preload/index.ts)',
    plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'],
    file: 'src/preload/index.ts',
    requiredTokens: ['contextBridge', 'electron']
  },
  {
    id: 'plugin-api',
    title: '插件主进程 API 契约 (plugins/api)',
    plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'],
    file: 'src/main/plugins/api/types.ts',
    requiredTokens: ['PluginDB', 'GameDB', 'eventBus']
  }
]

const SENSITIVE_PATTERNS = [
  { pattern: /^src\/renderer\/src\/components\/Titlebar\.tsx$/, plugins: ['vnite-plugin-vn-roulette'] },
  { pattern: /^src\/renderer\/src\/components\/LibraryTitlebarContent\.tsx$/, plugins: ['vnite-plugin-vn-roulette'] },
  { pattern: /^src\/renderer\/src\/pages\/Plugin\/PluginConfigDialog\.tsx$/, plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'] },
  { pattern: /^src\/renderer\/src\/styles\/(globals|base)\.css$/, plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'] },
  { pattern: /^src\/renderer\/src\/app\/router\.tsx$/, plugins: ['vnite-plugin-vn-roulette'] },
  { pattern: /^src\/preload\//, plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'] },
  { pattern: /^src\/main\/plugins\//, plugins: ['vnite-plugin-vn-roulette', 'vnite-plugin-bangumi-sync', 'vnite-plugin-webdav-sync'] }
]

function main() {
  const args = parseArgs(process.argv)
  if (!args.vniteDir || !fs.existsSync(args.vniteDir)) {
    console.error('Missing or invalid --vnite-dir')
    process.exit(1)
  }

  const results = []
  let failCount = 0

  for (const check of CONTRACT_CHECKS) {
    const content = readRel(args.vniteDir, check.file)
    if (content === null) {
      failCount++
      results.push({
        ...check,
        ok: false,
        detail: `文件不存在：\`${check.file}\``
      })
      continue
    }
    const missing = check.requiredTokens.filter((t) => !content.includes(t))
    if (missing.length > 0) {
      failCount++
      results.push({
        ...check,
        ok: false,
        detail: `缺少关键标记：${missing.map((m) => `\`${m}\``).join(', ')}`
      })
    } else {
      results.push({
        ...check,
        ok: true,
        detail: '全部契约标记存在'
      })
    }
  }

  const sensitiveHits = []
  if (args.changedFilesPath && fs.existsSync(args.changedFilesPath)) {
    const changed = fs
      .readFileSync(args.changedFilesPath, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)

    for (const file of changed) {
      const matched = SENSITIVE_PATTERNS.find((rule) => rule.pattern.test(file))
      if (matched) {
        sensitiveHits.push({ file, plugins: matched.plugins })
      }
    }
  }

  const status = failCount > 0 ? 'fail' : sensitiveHits.length > 0 ? 'warn' : 'ok'
  const lines = []
  lines.push(`## Vnite ${args.tag} 插件样式与接口兼容性检查报告`)
  lines.push('')
  lines.push(`- **目标版本**：\`ximu3/vnite@${args.tag}\`${args.prevTag ? `（对比 \`${args.prevTag}\`）` : ''}`)
  lines.push(`- **检查结果**：${status === 'fail' ? '❌ 存在契约破坏，需要适配' : status === 'warn' ? '⚠️ 契约通过，但敏感样式/UI 文件有变更，建议实机目视复核' : '✅ 全部契约通过，无敏感文件变动'}`)
  lines.push('')
  lines.push('### 契约检查明细')
  lines.push('')
  lines.push('| 检查项 | 关联插件 | 状态 | 说明 |')
  lines.push('| --- | --- | --- | --- |')
  for (const r of results) {
    lines.push(`| ${r.title} | ${r.plugins.join(', ')} | ${r.ok ? '✅ 通过' : '❌ 失败'} | ${r.detail} |`)
  }

  if (sensitiveHits.length > 0) {
    lines.push('')
    lines.push('### 敏感文件变动预警（建议实机复核）')
    lines.push('')
    for (const hit of sensitiveHits) {
      lines.push(`- \`${hit.file}\` → 关联插件：${hit.plugins.join(', ')}`)
    }
  }

  const report = lines.join('\n') + '\n'
  if (args.reportPath) {
    fs.writeFileSync(args.reportPath, report, 'utf8')
  }

  console.log(report)
  console.log(`COMPAT_STATUS=${status}`)

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${status}\n`)
  }

  if (status === 'fail') {
    process.exit(2)
  }
}

main()
