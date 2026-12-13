import { formatTimestampMs, SPEAKER_LABEL } from './domain'
import type { LabEvent, LabReport } from './replay-lab'

const WINDOW_BEFORE_MS = 3000
const WINDOW_AFTER_MS = 3000
const MAX_INLINE_TRACES = 60

function fmtTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  return `${formatTimestampMs(safe)}.${String(safe % 1000).padStart(3, '0')}`
}

export function formatPct(value?: number): string {
  return value == null ? 'N/A' : `${(value * 100).toFixed(1)}%`
}

export function formatHourlyCost(hourlyCostCny?: number): string {
  return hourlyCostCny == null ? 'N/A' : `¥${hourlyCostCny.toFixed(2)}/h`
}

function latency(values: number[]) {
  values.sort((a, b) => a - b)
  return {
    median: values[Math.floor(values.length / 2)],
    p95: values[Math.ceil(values.length * 0.95) - 1],
    max: values.at(-1)
  }
}

export function evaluateLatency(qa: LabEvent[]) {
  const wait = latency(qa.flatMap(e => e.waitMs ?? []))
  const first = latency(qa.flatMap(e => e.firstMs ?? []))
  const e2e = latency(qa.flatMap(e => e.waitMs != null && e.firstMs != null ? [e.waitMs + e.firstMs] : []))
  return {
    waitMs: wait.median, waitP95Ms: wait.p95, waitMaxMs: wait.max,
    firstMs: first.median, firstP95Ms: first.p95, firstMaxMs: first.max,
    e2eFirstMs: e2e.median, e2eFirstP95Ms: e2e.p95, e2eFirstMaxMs: e2e.max
  }
}

function fmtMs(value?: number): string {
  return value == null ? 'N/A' : `${Math.round(value)} ms`
}

function fmtDetail(detail?: LabEvent['detail']): string {
  if (!detail) return ''
  const pairs = Object.entries(detail)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(3) : String(value)}`)
  return pairs.length ? ` (${pairs.join(', ')})` : ''
}

function fmtEventLine(event: LabEvent): string {
  const range = `${fmtTime(event.start)}-${fmtTime(event.end)}`
  if (event.kind === 'trace') {
    const head = `[${range}] TRACE ${event.stage ?? 'unknown'}.${event.action ?? 'event'} reason=${event.reason ?? '-'}`
    const text = event.text ? ` "${event.text}"` : ''
    return `- ${head}${fmtDetail(event.detail)}${text}`
  }
  if (event.kind === 'transcript') {
    const spk = event.speaker ? SPEAKER_LABEL[event.speaker] : '未知'
    const sim = event.similarity != null ? ` sim=${event.similarity.toFixed(3)}` : ''
    const corr = event.corrected && event.corrected !== event.text ? ` -> 精修:"${event.corrected}"` : ''
    return `- [${range}] TRANSCRIPT [${spk}]${sim} "${event.text}"${corr}`
  }
  if (event.kind === 'reference') {
    const spk = event.speaker ? SPEAKER_LABEL[event.speaker] : '未知'
    return `- [${range}] REF [${spk}] "${event.text}"`
  }
  if (event.kind === 'qa') {
    const meta = [
      event.status ? `status=${event.status}` : '',
      event.waitMs != null ? `wait=${event.waitMs}ms` : '',
      event.firstMs != null ? `first=${event.firstMs}ms` : ''
    ].filter(Boolean).join(' ')
    return `- [${range}] QA ${meta} "${event.text}"`
  }
  return `- [${range}] NOTICE ${event.status ?? ''} "${event.text}"`
}

function nearbyEvents(events: LabEvent[], start: number, end: number, kinds: LabEvent['kind'][]): LabEvent[] {
  const from = start - WINDOW_BEFORE_MS
  const to = end + WINDOW_AFTER_MS
  return events
    .filter((event) => kinds.includes(event.kind) && event.end >= from && event.start <= to)
    .sort((a, b) => a.start - b.start)
}

export function usageSummary(m: LabReport['metrics']): string {
  const parts = [`已确认 ${m.tokens.toLocaleString()} Token`]
  if (m.cacheHitRate != null) {
    parts.push(`前缀缓存命中 ${formatPct(m.cacheHitRate)}`)
  }
  if (m.estimatedHourlyCostCny != null) {
    parts.push(`估算 ${formatHourlyCost(m.estimatedHourlyCostCny)}`)
  }
  if (m.unknownUsage) {
    const estimate = m.estimatedTokens == null ? '用量未知' : `估算 ${m.estimatedTokens.toLocaleString()} Token`
    parts.push(`另有 ${m.unknownUsage} 次请求${estimate}`)
  }
  if (m.batchRemaining != null) parts.push(`整批剩余约 ${m.batchRemaining.toLocaleString()} Token`)
  return parts.join(' · ')
}

export function formatAiDiagnosis(report: LabReport, sceneName: string): string {
  const { config: c, metrics: m, diagnosis } = report
  const tail = evaluateLatency(report.events.filter(e => e.kind === 'qa'))
  const lines: string[] = [
    `# Replay Lab AI 诊断报告`,
    ``,
    `## 1. 运行配置`,
    `- 报告 ID: \`${report.id}\``,
    `- 场景: ${sceneName} (scene=${c.scene}, source=${report.source}, status=${report.status})`,
    `- 回放进度 ${fmtTime(report.position)} / ${fmtTime(report.duration)}`,
    ...(report.status === 'stopped' || report.status === 'error'
      ? ['- 本次为部分报告，仅统计停止前的完整台词和已收到的事件。'] : []),
    `- 采集与模式: capture=${c.capture}, mode=${c.mode}, silence=${c.silence}ms`,
    `- 声纹与说话人: voiceprint=${c.voiceprint}, threshold=${c.threshold}, speakerAI=${c.speakerAI}`,
    `- 模型与精修: model=${c.model || 'offline'}, answer=${c.answer}, effort=${c.effort}, polish=${c.polish}`,
    ...(report.error ? [`- 运行错误: ${report.error}`] : []),
    ``,
    `## 2. 核心指标`,
    `| 指标 | 数值 |`,
    `| --- | --- |`,
    `| 转写准确率 | ${formatPct(m.accuracy)}${m.rawAccuracy != null && c.polish !== 'off' ? ` (精修前 ${formatPct(m.rawAccuracy)})` : ''} |`,
    `| 说话人准确率 | ${formatPct(m.speakerAccuracy)} |`,
    `| 估算误触发率 | ${formatPct(m.falseRate)} |`,
    `| 估算漏触发率 | ${formatPct(m.missedRate)} |`,
    `| 问答终态分布 | ${m.qaCounts ? `done=${m.qaCounts.done}, skipped=${m.qaCounts.skipped}, aborted=${m.qaCounts.aborted}, error=${m.qaCounts.error}` : 'N/A'} |`,
    `| Token 用量 | ${c.mode === 'ai' ? usageSummary(m) : 'N/A'} |`,
    `| 前缀缓存命中率 | ${c.mode === 'ai' ? formatPct(m.cacheHitRate) : 'N/A'} |`,
    `| 估算小时成本 | ${c.mode === 'ai' ? formatHourlyCost(m.estimatedHourlyCostCny) : 'N/A'} |`,
    ``,
    `| 延迟 | 中位数 | P95 | 最大值 |`,
    `| --- | --- | --- | --- |`,
    `| 触发等待延迟 | ${fmtMs(m.waitMs)} | ${fmtMs(tail.waitP95Ms)} | ${fmtMs(tail.waitMaxMs)} |`,
    `| 模型首字延迟 | ${fmtMs(m.firstMs)} | ${fmtMs(tail.firstP95Ms)} | ${fmtMs(tail.firstMaxMs)} |`,
    `| 端到端首字延迟 | ${fmtMs(m.e2eFirstMs)} | ${fmtMs(tail.e2eFirstP95Ms)} | ${fmtMs(tail.e2eFirstMaxMs)} |`
  ]

  if (diagnosis) {
    lines.push(
      ``,
      `## 3. 异常诊断 (匹配 ${diagnosis.matchedTurns}/${diagnosis.expectedTurns} 轮)`
    )

    if (diagnosis.missedTurns.length === 0) {
      lines.push(``, `### 漏触发轮次 (0)`, `无漏触发轮次。`)
    } else {
      lines.push(``, `### 漏触发轮次 (${diagnosis.missedTurns.length})`)
      for (const turn of diagnosis.missedTurns) {
        lines.push(
          ``,
          `#### 漏答 #${turn.index + 1} [${fmtTime(turn.start)}-${fmtTime(turn.end)}] (最高相似度 ${turn.bestSimilarity.toFixed(2)})`,
          `标准台词: ${turn.text}`,
          `前后 3s 相关事件:`
        )
        const near = nearbyEvents(report.events, turn.start, turn.end, ['transcript', 'trace', 'qa', 'notice'])
        if (!near.length) lines.push(`- (窗口内无转写或决策日志)`)
        else lines.push(...near.map(fmtEventLine))
      }
    }

    if (diagnosis.falseAnswers.length === 0) {
      lines.push(``, `### 误触发回答 (0)`, `无误触发回答。`)
    } else {
      lines.push(``, `### 误触发回答 (${diagnosis.falseAnswers.length})`)
      for (const item of diagnosis.falseAnswers) {
        const tag = item.reason === 'duplicate'
          ? `重复触发轮次 #${(item.matchedTurnIndex ?? 0) + 1}`
          : `未匹配标准轮次 (最高相似度 ${item.bestSimilarity.toFixed(2)})`
        lines.push(
          ``,
          `#### 误触发 [${fmtTime(item.start)}-${fmtTime(item.end)}] ${tag}`,
          `触发问题: ${item.text}`,
          `前后 3s 相关事件:`
        )
        const near = nearbyEvents(report.events, item.start, item.end, ['reference', 'transcript', 'trace'])
        if (!near.length) lines.push(`- (窗口内无台词或决策日志)`)
        else lines.push(...near.map(fmtEventLine))
      }
    }
  }

  const abnormalQa = report.events
    .filter((event) => event.kind === 'qa' && event.status && event.status !== 'done')
    .sort((a, b) => a.start - b.start)
  if (abnormalQa.length > 0) {
    lines.push(``, `## 4. 非完成态问答 (${abnormalQa.length})`)
    for (const qa of abnormalQa) {
      lines.push(fmtEventLine(qa))
      const near = nearbyEvents(report.events, qa.start, qa.end, ['trace', 'notice'])
      for (const trace of near.slice(0, 6)) {
        lines.push(`  ${fmtEventLine(trace)}`)
      }
    }
  }

  const traces = report.events
    .filter((event) => event.kind === 'trace')
    .sort((a, b) => a.start - b.start)
  if (traces.length > 0) {
    const counts = new Map<string, number>()
    for (const trace of traces) {
      const key = `${trace.stage ?? 'unknown'}.${trace.action ?? 'event'}:${trace.reason ?? '-'}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    lines.push(
      ``,
      `## 5. 决策轨迹统计 (共 ${traces.length} 条)`,
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => `- \`${key}\`: ${count}`)
    )
    if (traces.length <= MAX_INLINE_TRACES) {
      lines.push(``, `### 完整决策时间线`, ...traces.map(fmtEventLine))
    } else {
      lines.push(
        ``,
        `### 决策时间线 (共 ${traces.length} 条，已截断前 ${MAX_INLINE_TRACES} 条，异常窗口日志已在第 3 节完整展开)`,
        ...traces.slice(0, MAX_INLINE_TRACES).map(fmtEventLine)
      )
    }
  }

  return lines.join('\n')
}
