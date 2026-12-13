import { useState } from 'react'
import { ChevronRight, CircleHelp, History as HistoryIcon } from 'lucide-react'
import type { LabReport, LabState } from '@shared/replay-lab'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { SimpleTooltip, Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { answers, captures, efforts, LabMenu, modes, polish } from './Setup'

type Summary = Omit<LabReport, 'events'>
const statuses = { done: '已完成', running: '运行中', error: '失败', stopped: '已停止' }

export function settings({ config: c }: Summary) {
  return [
    modes[c.mode], captures[c.capture], `${c.silence} ms`,
    c.voiceprint && `声纹 ${c.threshold}`,
    c.speakerAI && 'AI 说话人判断',
    c.mode === 'ai' && `${c.model} · ${answers[c.answer]} · 推理${efforts[c.effort]} · 精修${polish[c.polish]} · 预算 ${c.budget}`
  ].filter(Boolean).join(' · ')
}

export function Status({ status }: Pick<LabReport, 'status'>) {
  const tone = { done: 'neutral', running: 'active', stopped: 'ended', error: 'danger' } as const
  return <Badge tone={tone[status]}>{statuses[status]}</Badge>
}

const metrics = {
  accuracy: '转写准确率',
  speakerAccuracy: '说话人准确率',
  falseRate: '估算误触发率',
  missedRate: '估算漏触发率',
  waitMs: '触发延迟',
  firstMs: '首字延迟',
  tokens: 'Token'
}
type Metric = keyof typeof metrics
const metricTips: Record<Metric, string> = {
  accuracy: '基于字符编辑距离（1 - 编辑距离 / 标准台词长度）计算。仅在真实 ASR 或百炼转写缓存模式下计算，台词模拟模式显示“—”；开启精修时统计精修后文本。',
  speakerAccuracy: '按时间重叠最长的标准台词，比对每条转写片段的说话人归属（面试官 / 我）是否正确。',
  falseRate: '1 - 匹配轮次 / 已完成回答数。连续面试官台词合并为一轮（跳过结束语），已完成回答与标准轮次相似度 ≥ 0.65 算匹配；未匹配或同一轮重复回答均计入误触发。',
  missedRate: '1 - 匹配轮次 / 标准提问轮次数。统计没有被任何已完成回答（相似度 ≥ 0.65）覆盖到的面试官提问轮次占比；被中断或失败的回答不计为已覆盖。',
  waitMs: '从转写定稿到触发大模型请求的中位耗时（ms），包含停顿阈值等待时间。',
  firstMs: '真实 AI 模式下，从触发问答开始到收到大模型首字输出的中位耗时（ms）；下方端到端耗时为定稿至首字总耗时。',
  tokens: '显示本组已确认与估算用量之和。≈ 表示含估算，+ 表示旧报告中有未统计的请求。实际用量以服务商为准。'
}
const keys = Object.keys(metrics) as Metric[]

function MetricLabel({ name }: { name: Metric }) {
  return <span className="inline-flex items-center gap-1">
    <span>{metrics[name]}</span>
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={`${metrics[name]}说明`}
          className="inline-flex items-center text-text-muted hover:text-text-primary focus-visible:text-text-primary focus-visible:outline-none">
          <CircleHelp size={12} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 whitespace-normal text-left font-normal leading-relaxed">
        {metricTips[name]}
      </TooltipContent>
    </Tooltip>
  </span>
}

function percent(value?: number) {
  return value == null ? '—' : `${(100 * value).toFixed(1)}%`
}

function metric(row: Summary, name: Metric) {
  const value = row.metrics[name]
  if (value == null) return '—'
  if (name === 'firstMs' || name === 'waitMs') return `${Math.round(value).toLocaleString()} ms`
  if (name === 'tokens') {
    if (row.config.mode !== 'ai') return '—'
    if (row.metrics.estimatedTokens != null) return '≈ ' + (value + row.metrics.estimatedTokens).toLocaleString()
    return value.toLocaleString() + (row.metrics.unknownUsage ? '+' : '')
  }
  return percent(value)
}

export function Metrics({ report }: { report: LabReport }) {
  const qaCounts = report.metrics.qaCounts
  const qaSub = qaCounts
    ? [
        qaCounts.skipped ? `跳过 ${qaCounts.skipped}` : '',
        qaCounts.aborted ? `打断 ${qaCounts.aborted}` : '',
        qaCounts.error ? `失败 ${qaCounts.error}` : ''
      ].filter(Boolean).join(' · ')
    : ''
  return <div className="grid grid-cols-2 border-b border-border-subtle px-2 py-3 sm:grid-cols-4 lg:grid-cols-7">
    {keys.map(key => <div key={key} className="border-l border-border-subtle px-2 first:border-none lg:px-3">
      <div className="text-xs text-text-secondary"><MetricLabel name={key} /></div>
      <div className="mt-1 whitespace-nowrap text-base font-semibold tracking-tight tabular-nums lg:text-lg">
        {metric(report, key)}
      </div>
      {key === 'accuracy' && report.config.polish !== 'off' && report.metrics.rawAccuracy != null &&
        <p className="text-[11px] text-text-secondary tabular-nums">精修前 {percent(report.metrics.rawAccuracy)}</p>}
      {key === 'falseRate' && qaSub &&
        <p className="text-[11px] text-text-secondary tabular-nums">{qaSub}</p>}
      {key === 'firstMs' && report.metrics.e2eFirstMs != null &&
        <p className="text-[11px] text-text-secondary tabular-nums">端到端 {Math.round(report.metrics.e2eFirstMs).toLocaleString()} ms</p>}
    </div>)}
  </div>
}

export function History({ state, open }: { state: LabState; open: (id: string) => void }) {
  const [filter, setFilter] = useState(-1)
  const [key, setKey] = useState<Metric>('accuracy')
  const [checked, setChecked] = useState<string[]>([])
  const [compare, setCompare] = useState(false)
  const rows = state.history.filter(row =>
    compare ? checked.includes(row.id) : filter < 0 || row.config.scene === filter
  )
  const trend = rows.filter(r => r.status === 'done' && metric(r, key) !== '—').slice(0, 24).reverse()
  const max = Math.max(1, ...trend.map(r => r.metrics[key] ?? 0))
  if (!state.history.length) return <div className="grid h-full place-content-center justify-items-center gap-3 text-text-secondary">
    <HistoryIcon size={22} /><p>测试完成后，报告会自动保存在本机。</p>
  </div>
  return <div className="flex-1 overflow-auto">
    <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
      <h2 className="mr-auto font-semibold">历史趋势</h2>
      <LabMenu name="筛选素材" disabled={compare} value={filter + 1} items={['全部素材', ...state.scenes]}
        change={index => { setFilter(index - 1); setChecked([]) }} />
      <LabMenu name="趋势指标" value={keys.indexOf(key)} items={keys.map(k => metrics[k])}
        change={index => setKey(keys[index])} />
      <Button size="sm" disabled={!compare && checked.length < 2} onClick={() => setCompare(!compare)}>
        {compare ? '退出对比' : `对比 ${checked.length} 组`}
      </Button>
    </div>
    <div className="mx-5 my-4 flex h-24 items-end justify-center gap-1 border-b border-border-strong bg-subtle">
      {!trend.length && <span className="self-center text-xs text-text-secondary">暂无可比较的记录</span>}
      {trend.map(r => <SimpleTooltip key={r.id} side="top" label={`${new Date(r.date).toLocaleString()} · ${settings(r)} · ${metric(r, key)}`}>
        <Button variant="ghost" aria-label={`${r.date} · ${metric(r, key)}`} onClick={() => open(r.id)}
          className="h-full min-w-0 max-w-28 flex-1 flex-col justify-end gap-1 px-0 hover:bg-accent-soft">
          {trend.length <= 8 && <span className="text-[11px] tabular-nums">{metric(r, key)}</span>}
          <span className="w-2/3 max-w-12 rounded-t-sm bg-accent" style={{ height: Math.max(2, (r.metrics[key] ?? 0) / max * 68) }} />
        </Button>
      </SimpleTooltip>)}
    </div>
    <p className="px-5 pb-3 text-xs text-text-secondary">从左至右按时间排列，仅展示最近 24 组有效值。勾选两份以上报告可对比。</p>
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
        <thead className="border-y border-border-subtle bg-subtle text-text-secondary">
          <tr><th className="py-2 pl-5 text-left font-medium" colSpan={2}>素材与配置</th>
            {keys.map(k => <th className="px-2 font-medium" key={k}><MetricLabel name={k} /></th>)}<th /></tr>
        </thead>
        <tbody>{rows.map(r => <tr key={r.id} className="border-b border-border-subtle hover:bg-surface-hover">
          <td className="pl-5"><Input type="checkbox" aria-label={`对比 ${r.date}`} className="h-4 w-4 cursor-pointer px-0 accent-accent"
            checked={checked.includes(r.id)} disabled={compare}
            onChange={e => setChecked(e.target.checked ? [...checked, r.id] : checked.filter(id => id !== r.id))} /></td>
          <td className="py-3 pl-3 text-left">
            <Button variant="ghost" onClick={() => open(r.id)} className="block h-auto space-y-1 px-0 text-left text-xs hover:text-accent">
              <div className="flex items-center gap-2 font-medium">{state.scenes[r.config.scene]} <Status status={r.status} /></div>
              <p className="max-w-72 whitespace-normal break-words text-text-secondary">{settings(r)}</p>
              <p className="text-[11px] text-text-secondary">{new Date(r.date).toLocaleString()}</p>
            </Button>
          </td>
          {keys.map(k => <td className="px-2" key={k}>{metric(r, k)}</td>)}
          <td className="pr-2"><SimpleTooltip label="查看报告"><Button variant="ghost" size="icon" aria-label="查看报告" onClick={() => open(r.id)}><ChevronRight size={14} /></Button></SimpleTooltip></td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>
}
