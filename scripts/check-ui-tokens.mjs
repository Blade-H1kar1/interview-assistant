import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const TARGETS = [
  path.join(ROOT, 'src', 'renderer', 'src', 'App.tsx'),
  path.join(ROOT, 'src', 'renderer', 'src', 'lab'),
  path.join(ROOT, 'src', 'renderer', 'src', 'components')
]
const IGNORED_DIRS = new Set([path.join(ROOT, 'src', 'renderer', 'src', 'components', 'ui')])

const RULES = [
  {
    name: 'arbitrary-hex-color',
    regex: /\b(?:bg|text|border|ring|fill|stroke|from|via|to)-\[#[0-9a-fA-F]{3,8}\]/g,
    hint: '请改用 DESIGN.md / globals.css 中定义的语义化 CSS Token'
  },
  {
    name: 'raw-css-color-fn',
    regex: /\b(?:rgba?|hsla?)\(\s*\d/g,
    hint: '禁止在业务组件中硬编码 rgb/rgba/hsl 颜色，请改用语义化 Token'
  },
  {
    name: 'raw-tailwind-palette',
    regex:
      /\b(?:bg|text|border|ring|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g,
    hint: '禁止直接使用 Tailwind 原始色板类，请改用语义化 Token（如 --accent / --status-active-text / --danger）'
  }
]

function collectFiles(entry) {
  if (!fs.existsSync(entry)) return []
  const stat = fs.statSync(entry)
  if (stat.isFile()) return entry.endsWith('.tsx') || entry.endsWith('.ts') ? [entry] : []
  if (IGNORED_DIRS.has(entry)) return []

  const results = []
  for (const name of fs.readdirSync(entry)) {
    results.push(...collectFiles(path.join(entry, name)))
  }
  return results
}

const files = TARGETS.flatMap(collectFiles)
const violations = []

for (const filePath of files) {
  const relPath = path.relative(ROOT, filePath).replaceAll('\\', '/')
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)

  lines.forEach((line, index) => {
    for (const rule of RULES) {
      rule.regex.lastIndex = 0
      const match = rule.regex.exec(line)
      if (match) {
        violations.push({
          file: relPath,
          line: index + 1,
          rule: rule.name,
          token: match[0],
          hint: rule.hint
        })
      }
    }
  })
}

if (violations.length > 0) {
  console.error(`\nUI Token 校验失败，发现 ${violations.length} 处硬编码颜色违例：\n`)
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  [${v.rule}] ${v.token}`)
    console.error(`    -> ${v.hint}`)
  }
  console.error('')
  process.exit(1)
}

console.log(`UI Token 校验通过（已扫描 ${files.length} 个渲染进程业务文件，零硬编码颜色违例）`)
