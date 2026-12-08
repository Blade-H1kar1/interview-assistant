export interface PdfTextItem {
  str: string
  transform: number[]
  width: number
  height: number
}

interface PositionedItem {
  text: string
  x: number
  y: number
  width: number
  height: number
  right: number
}

interface VisualLine {
  y: number
  height: number
  items: PositionedItem[]
}

const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3000-\u303F\uFF00-\uFFEF]/
const ASCII_WORD_RE = /[A-Za-z0-9_]/
const STRIP_CONTROL_RE = /[\u0000\u00AD]/g

export function normalizePdfText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(STRIP_CONTROL_RE, '')
    .replace(/([A-Za-z0-9])\uFFFD([A-Za-z0-9])/g, '$1-$2')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function toPositionedItems(rawItems: PdfTextItem[]): PositionedItem[] {
  const result: PositionedItem[] = []
  for (const item of rawItems) {
    if (typeof item.str !== 'string') continue
    const cleaned = item.str.replace(STRIP_CONTROL_RE, '')
    if (!cleaned.trim()) continue
    const tm = item.transform
    if (!Array.isArray(tm) || tm.length < 6) continue
    const x = Number.isFinite(tm[4]) ? tm[4] : 0
    const y = Number.isFinite(tm[5]) ? tm[5] : 0
    const derivedHeight = Math.abs(item.height || tm[3] || tm[0] || 10)
    const height = derivedHeight > 0 ? derivedHeight : 10
    const width = Number.isFinite(item.width) && item.width > 0 ? item.width : 0
    result.push({
      text: cleaned,
      x,
      y,
      width,
      height,
      right: x + width
    })
  }
  return result
}

function groupIntoVisualLines(items: PositionedItem[]): VisualLine[] {
  if (items.length === 0) return []
  const sorted = [...items].sort((a, b) => (b.y !== a.y ? b.y - a.y : a.x - b.x))
  const lines: VisualLine[] = []

  for (const item of sorted) {
    let matchedLine: VisualLine | null = null
    let bestDelta = Infinity
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const candidate = lines[i]
      const tolerance = Math.max(2, Math.min(candidate.height, item.height) * 0.55)
      const delta = Math.abs(item.y - candidate.y)
      if (delta <= tolerance && delta < bestDelta) {
        bestDelta = delta
        matchedLine = candidate
      }
      if (candidate.y - item.y > Math.max(candidate.height, item.height) * 2) {
        break
      }
    }

    if (matchedLine) {
      matchedLine.items.push(item)
      matchedLine.height = Math.max(matchedLine.height, item.height)
    } else {
      lines.push({
        y: item.y,
        height: item.height,
        items: [item]
      })
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x)
  }
  lines.sort((a, b) => b.y - a.y)
  return lines
}

function shouldInsertSpace(prev: PositionedItem, curr: PositionedItem): boolean {
  const gap = curr.x - prev.right
  if (gap <= 0) return false

  const refHeight = Math.max(prev.height, curr.height, 8)
  if (gap > refHeight * 1.2) return true

  const prevLast = prev.text[prev.text.length - 1] ?? ''
  const currFirst = curr.text[0] ?? ''
  if (prevLast === ' ' || currFirst === ' ') return false

  const prevIsCjk = CJK_CHAR_RE.test(prevLast)
  const currIsCjk = CJK_CHAR_RE.test(currFirst)

  if (prevIsCjk && currIsCjk) {
    return gap > refHeight * 0.8
  }

  const avgCharWidth =
    prev.text.length > 0 && prev.width > 0 ? prev.width / prev.text.length : refHeight * 0.55

  if (prevIsCjk || currIsCjk) {
    return gap > Math.max(avgCharWidth * 0.35, refHeight * 0.22)
  }

  if (ASCII_WORD_RE.test(prevLast) && ASCII_WORD_RE.test(currFirst)) {
    return gap > Math.max(avgCharWidth * 0.2, refHeight * 0.14)
  }

  return gap > Math.max(avgCharWidth * 0.28, refHeight * 0.18)
}

function renderLineText(items: PositionedItem[]): string {
  if (items.length === 0) return ''
  let text = items[0].text
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1]
    const curr = items[i]
    if (shouldInsertSpace(prev, curr)) {
      text += ' '
    }
    text += curr.text
  }
  return text.trim()
}

function computeMedianLineHeight(lines: VisualLine[]): number {
  if (lines.length === 0) return 12
  const heights = lines.map((l) => l.height).sort((a, b) => a - b)
  const mid = Math.floor(heights.length / 2)
  return heights.length % 2 === 1 ? heights[mid] : (heights[mid - 1] + heights[mid]) / 2
}

function renderLinesBlock(lines: VisualLine[], medianHeight: number): string {
  if (lines.length === 0) return ''
  const parts: string[] = []
  let prevY: number | null = null

  for (const line of lines) {
    const lineText = renderLineText(line.items)
    if (!lineText) continue
    if (prevY !== null) {
      const verticalGap = prevY - line.y
      parts.push(verticalGap > medianHeight * 1.6 ? '\n\n' : '\n')
    }
    parts.push(lineText)
    prevY = line.y
  }

  return parts.join('')
}

type LineSplitKind = 'both' | 'left' | 'right' | 'spanning'

function classifyLineAtGutter(
  line: VisualLine,
  gutterX: number,
  margin: number
): LineSplitKind {
  let hasLeft = false
  let hasRight = false
  for (const item of line.items) {
    const spansGutter = item.x < gutterX - margin && item.right > gutterX + margin
    if (spansGutter) return 'spanning'
    const center = item.x + item.width / 2
    if (center <= gutterX) {
      if (item.right > gutterX + margin) return 'spanning'
      hasLeft = true
    } else {
      if (item.x < gutterX - margin) return 'spanning'
      hasRight = true
    }
  }
  if (hasLeft && hasRight) return 'both'
  if (hasLeft) return 'left'
  if (hasRight) return 'right'
  return 'spanning'
}

function findBestGutter(lines: VisualLine[]): { gutterX: number; margin: number } | null {
  let minX = Infinity
  let maxX = -Infinity
  for (const line of lines) {
    for (const item of line.items) {
      if (item.x < minX) minX = item.x
      if (item.right > maxX) maxX = item.right
    }
  }
  const pageSpan = maxX - minX
  if (!Number.isFinite(pageSpan) || pageSpan < 150) return null

  const lowBound = minX + pageSpan * 0.25
  const highBound = minX + pageSpan * 0.75
  const minGap = Math.max(18, pageSpan * 0.04)
  const margin = Math.max(5, pageSpan * 0.012)

  const candidates = new Set<number>()
  for (const line of lines) {
    for (let i = 1; i < line.items.length; i += 1) {
      const prev = line.items[i - 1]
      const curr = line.items[i]
      const gap = curr.x - prev.right
      if (gap >= minGap) {
        const mid = Math.round((prev.right + curr.x) / 2)
        if (mid >= lowBound && mid <= highBound) {
          candidates.add(mid)
        }
      }
    }
  }

  if (candidates.size === 0) return null

  const pageMid = (minX + maxX) / 2
  let bestGutter: number | null = null
  let bestScore = -1
  let bestDistToCenter = Infinity

  for (const gutterX of candidates) {
    let bothCount = 0
    for (const line of lines) {
      if (classifyLineAtGutter(line, gutterX, margin) === 'both') {
        bothCount += 1
      }
    }
    const dist = Math.abs(gutterX - pageMid)
    if (bothCount > bestScore || (bothCount === bestScore && dist < bestDistToCenter)) {
      bestScore = bothCount
      bestDistToCenter = dist
      bestGutter = gutterX
    }
  }

  if (bestGutter === null || bestScore < 2) return null
  return { gutterX: bestGutter, margin }
}

function splitBandColumns(
  band: VisualLine[],
  gutterX: number
): { leftLines: VisualLine[]; rightLines: VisualLine[] } {
  const leftLines: VisualLine[] = []
  const rightLines: VisualLine[] = []
  for (const line of band) {
    const leftItems: PositionedItem[] = []
    const rightItems: PositionedItem[] = []
    for (const item of line.items) {
      if (item.x + item.width / 2 <= gutterX) {
        leftItems.push(item)
      } else {
        rightItems.push(item)
      }
    }
    if (leftItems.length > 0) {
      leftLines.push({ y: line.y, height: line.height, items: leftItems })
    }
    if (rightItems.length > 0) {
      rightLines.push({ y: line.y, height: line.height, items: rightItems })
    }
  }
  return { leftLines, rightLines }
}

export function extractPageLayoutText(rawItems: PdfTextItem[]): string {
  const positioned = toPositionedItems(rawItems)
  if (positioned.length === 0) return ''

  const lines = groupIntoVisualLines(positioned)
  const medianHeight = computeMedianLineHeight(lines)
  const gutter = findBestGutter(lines)

  if (!gutter) {
    return normalizePdfText(renderLinesBlock(lines, medianHeight))
  }

  const sections: string[] = []
  let idx = 0

  while (idx < lines.length) {
    const kind = classifyLineAtGutter(lines[idx], gutter.gutterX, gutter.margin)
    if (kind === 'spanning') {
      const spanningBlock: VisualLine[] = []
      while (
        idx < lines.length &&
        classifyLineAtGutter(lines[idx], gutter.gutterX, gutter.margin) === 'spanning'
      ) {
        spanningBlock.push(lines[idx])
        idx += 1
      }
      const rendered = renderLinesBlock(spanningBlock, medianHeight)
      if (rendered) sections.push(rendered)
      continue
    }

    const band: VisualLine[] = []
    let bothCount = 0
    let leftCount = 0
    let rightCount = 0
    while (idx < lines.length) {
      const k = classifyLineAtGutter(lines[idx], gutter.gutterX, gutter.margin)
      if (k === 'spanning') break
      band.push(lines[idx])
      if (k === 'both') {
        bothCount += 1
        leftCount += 1
        rightCount += 1
      } else if (k === 'left') {
        leftCount += 1
      } else if (k === 'right') {
        rightCount += 1
      }
      idx += 1
    }

    const isTwoColumnBand = bothCount >= 2 || (leftCount >= 2 && rightCount >= 2)
    if (isTwoColumnBand) {
      const { leftLines, rightLines } = splitBandColumns(band, gutter.gutterX)
      const leftText = renderLinesBlock(leftLines, medianHeight)
      const rightText = renderLinesBlock(rightLines, medianHeight)
      if (leftText) sections.push(leftText)
      if (rightText) sections.push(rightText)
    } else {
      const rendered = renderLinesBlock(band, medianHeight)
      if (rendered) sections.push(rendered)
    }
  }

  return normalizePdfText(sections.join('\n\n'))
}

export function extractDocumentLayoutText(pages: PdfTextItem[][]): string {
  const pageTexts = pages.map(extractPageLayoutText).filter(Boolean)
  return normalizePdfText(pageTexts.join('\n\n'))
}
