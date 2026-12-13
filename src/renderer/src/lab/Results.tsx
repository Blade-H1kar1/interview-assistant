import { usageSummary } from '@shared/replay-lab-diagnosis'
import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { formatTimestampMs as time, SPEAKER_LABEL } from '@shared/domain'
import type { LabBridge, LabEvent, LabReport } from '@shared/replay-lab'
import { Button } from '@renderer/components/ui/button'
import { Slider } from '@renderer/components/ui/slider'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'
import { Metrics, settings, Status } from './History'

const kinds = { reference: '标准台词', transcript: '转写', qa: '答题', trace: '决策日志', notice: '提示' }
const traceStages: Record<string, string> = {
  echo: '回声',
  voiceprint: '声纹',
  phase: '阶段',
  trigger: '触发'
}
const statuses: Record<string, string> = {
  checking: '判断中', start: '回答中', done: '完成', skipped: '已跳过',
  aborted: '已打断', error: '失败'
}
const lanes = [
  { name: '面试官', color: 'bg-accent', match: (e: LabEvent) => e.kind === 'reference' && e.speaker === 'interviewer' },
  { name: '我', color: 'bg-status-active-text', match: (e: LabEvent) => e.kind === 'reference' && e.speaker === 'me' },
  { name: '转写', color: 'bg-text-secondary', match: (e: LabEvent) => e.kind === 'transcript' },
  { name: '答题', color: 'bg-accent', match: (e: LabEvent) => e.kind === 'qa' }
]

function stamp(ms: number) {
  return time(ms) + '.' + String(Math.floor(ms % 1000)).padStart(3, '0')
}

function abnormal(event: LabEvent) {
  return event.status === 'aborted' || event.status === 'error'
}

function label(event: LabEvent) {
  if (event.kind === 'trace') {
    const stage = event.stage ? (traceStages[event.stage] ?? event.stage) : '决策'
    return [kinds.trace, stage, event.action, event.reason].filter(Boolean).join(' · ')
  }
  const speaker = event.speaker ? SPEAKER_LABEL[event.speaker] : undefined
  const status = event.status && (statuses[event.status] || event.status)
  return [kinds[event.kind], speaker, status].filter(Boolean).join(' · ')
}

function audioPoint(event: LabEvent, report: LabReport) {
  if (event.kind !== 'qa') return event.start
  const question = report.events.find(e => e.kind === 'transcript' && e.text && event.text.includes(e.text))
  return question?.start ?? event.start
}

function Timeline({ report, selected, select, bridge }: {
  report: LabReport; selected?: LabEvent; select: (event: LabEvent) => void; bridge: LabBridge
}) {
  const { offset, duration, events } = report
  const end = offset + duration
  const width = Math.max(duration, ...events.map(e => e.end - offset), 1)
  const audio = useRef<HTMLAudioElement>(null)
  const [position, setPosition] = useState(offset)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')
  const [url, setUrl] = useState('')
  useEffect(() => {
    let disposed = false
    let src = ''
    bridge.audio().then(bytes => {
      if (disposed) return
      src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }))
      setUrl(src)
    }).catch(() => setError('音频加载失败，请检查百炼素材。'))
    return () => { disposed = true; URL.revokeObjectURL(src) }
  }, [bridge])

  function seek(ms: number) {
    const next = Math.min(end, Math.max(offset, ms))
    setPosition(next)
    if (audio.current) audio.current.currentTime = next / 1000
  }

  useEffect(() => {
    if (selected) seek(audioPoint(selected, report))
  }, [selected?.kind, selected?.start, selected?.text])

  function toggle() {
    const player = audio.current
    if (!player) return
    if (!player.paused) return player.pause()
    if (position >= end) seek(offset)
    void player.play().catch(() => setError('音频播放失败。'))
  }

  return <section aria-label="时间轴" className="border-b border-border-subtle px-5 py-3">
    <audio src={url || undefined} ref={audio} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onLoadedMetadata={() => seek(position)}
      onTimeUpdate={e => {
        const ms = e.currentTarget.currentTime * 1000
        if (ms >= end) e.currentTarget.pause()
        setPosition(Math.min(ms, end))
      }} />
    <div className="mb-2 flex items-center gap-3 text-xs text-text-secondary">
      <h2 className="shrink-0 font-semibold text-text-primary">时间轴</h2>
      <SimpleTooltip label={playing ? '暂停音频' : '播放音频'}>
        <Button variant="ghost" size="icon" aria-label={playing ? '暂停音频' : '播放音频'} onClick={toggle} disabled={!url}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </Button>
      </SimpleTooltip>
      <span className="shrink-0 tabular-nums">{time(position)} / {time(end)}</span>
      <Slider aria-label="定位音频" className="mx-1" value={[position]} min={offset} max={end}
        step={10} onValueChange={([value]) => seek(value)} />
      <span className="shrink-0 text-[11px]">{report.config.mode === 'ai' ? '首字竖线 · 红色为打断或失败' : '点击片段定位音频'}</span>
    </div>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="grid grid-cols-[52px_1fr] text-[11px] text-text-secondary">
      <div className="space-y-1">{lanes.map(lane => <div key={lane.name} className="h-5 leading-5">{lane.name}</div>)}</div>
      <div className="relative space-y-1">
        {lanes.map(lane => <div key={lane.name} className="relative h-5 overflow-hidden rounded bg-subtle">
          {events.filter(lane.match).map((event, i) => {
            const length = Math.max(1, event.end - event.start)
            const hint = `${stamp(event.start)} · ${label(event)} · ${event.text}`
            return <SimpleTooltip key={i} label={hint} side="top">
              <Button type="button" variant="ghost" aria-label={hint}
                className={cn('absolute inset-y-1 h-auto min-w-[3px] rounded-[2px] border-0 px-0 opacity-65 hover:bg-accent hover:opacity-100',
                  lane.color, event.status === 'skipped' && 'bg-text-muted', abnormal(event) && 'bg-danger',
                  event === selected && 'inset-y-0.5 z-10 opacity-100 ring-1 ring-text-primary')}
                style={{ left: `${100 * (event.start - offset) / width}%`, width: `${100 * length / width}%` }}
                onClick={() => select(event)}>
                {event.firstMs != null && <span className="absolute inset-y-0 w-px bg-canvas" style={{ left: `${100 * event.firstMs / length}%` }} />}
              </Button>
            </SimpleTooltip>
          })}
        </div>)}
        {report.status === 'running' && <div className="pointer-events-none absolute top-0 bottom-5 z-10 w-0.5 bg-accent"
          style={{ left: `${100 * report.position / width}%` }} />}
        <div className="pointer-events-none absolute top-0 bottom-5 z-10 w-px bg-text-primary" style={{ left: `${100 * (position - offset) / width}%` }} />
        <div className="flex justify-between tabular-nums">{[0, 1, 2, 3, 4].map(i =>
          <span key={i}>{time(offset + width * i / 4)}</span>)}</div>
      </div>
    </div>
  </section>
}

function Details({ event, report }: { event: LabEvent; report: LabReport }) {
  const point = audioPoint(event, report)
  const nearby = report.events.filter(e => e !== event && (e.kind === 'reference' || e.kind === 'transcript') &&
    point < e.end && point + Math.max(350, event.kind === 'qa' ? 0 : event.end - event.start) > e.start)
  return <article className="min-w-0 overflow-auto p-4 leading-relaxed [overflow-wrap:anywhere]">
    <p className="mb-2 text-xs text-text-secondary tabular-nums">{label(event)} · {stamp(event.start)} – {stamp(event.end)}</p>
    <h3 className="text-sm font-semibold">{event.text}</h3>
    <p className="my-2 text-xs text-text-secondary tabular-nums">{[
      event.trigger, event.similarity != null && `声纹相似度 ${event.similarity.toFixed(3)}`,
      event.waitMs != null && `定稿至请求（含停顿）${event.waitMs} ms`,
      event.firstMs != null && `首字 ${event.firstMs} ms`, event.tokens != null && `${event.tokens} Token`,
      event.stage && `阶段 ${traceStages[event.stage] ?? event.stage}`,
      event.reason && `原因 ${event.reason}`
    ].filter(Boolean).join(' · ')}</p>
    {event.detail && Object.keys(event.detail).length > 0 && <pre className="my-2 whitespace-pre-wrap break-all rounded-lg bg-subtle p-2.5 text-xs text-text-secondary">
      {JSON.stringify(event.detail, null, 2)}
    </pre>}
    {event.corrected && <p className="border-l-2 border-accent bg-subtle p-3">精修 · {event.corrected}</p>}
    {event.answer && <p className="mt-3 whitespace-pre-wrap border-l-2 border-accent bg-subtle p-3">{event.answer}</p>}
    {nearby.map((e, i) => <p key={i} className="mt-3 text-xs text-text-secondary">{label(e)} · {e.text}
      {e.corrected && <span className="mt-1 block text-text-primary">精修 · {e.corrected}</span>}
    </p>)}
    {event.prompt && <details className="mt-4">
      <summary className="cursor-pointer font-medium">{report.config.mode === 'ai' ? '实际提示词' : '模拟提示词'}</summary>
      <pre className="mt-2 whitespace-pre-wrap break-all rounded-lg bg-subtle p-3 text-xs">{event.prompt}</pre>
    </details>}
  </article>
}

export function Results({ report, scene, bridge }: { report: LabReport; scene: string; bridge: LabBridge }) {
  const [filter, setFilter] = useState('all')
  const [selection, setSelection] = useState<number>()
  const list = useRef<HTMLDivElement>(null)
  const shown = report.events.filter(e => filter === 'all' || filter === e.kind)
    .sort((a, b) => a.start - b.start)
  const active = report.status === 'running'
    ? [...shown].reverse().find(e => e.kind !== 'reference' || e.start <= report.offset + report.position)
    : shown[0]
  const selected = selection == null ? active : report.events[selection]
  function select(event: LabEvent) {
    if (filter !== 'all' && filter !== event.kind) setFilter('all')
    setSelection(report.events.indexOf(event))
  }
  useEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }, [selection, selected?.start, shown.length, filter])

  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <div className="shrink-0">
      <div className="space-y-1.5 border-b border-border-subtle px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">{scene}</h2><Status status={report.status} />
          <span className="text-xs text-text-secondary">{report.source}</span>
          <span className="ml-auto text-xs text-text-secondary tabular-nums">{new Date(report.date).toLocaleString()}</span>
        </div>
        <p className="break-words text-xs text-text-secondary">{settings(report)}</p>
        {report.status === 'running' && <div className="flex items-center gap-3 text-xs text-accent tabular-nums">
          <progress className="h-1.5 flex-1 accent-accent" value={report.position} max={report.duration || 1} />
          {time(report.position)} / {time(report.duration)}
        </div>}
        {(report.status === 'stopped' || report.status === 'error') && (
          <p className="text-xs text-text-secondary tabular-nums">
            部分报告 · 已回放 {stamp(report.position)} / {stamp(report.duration)}，只统计已播完的台词和收到的事件。
          </p>
        )}
        {report.config.mode === 'ai' && <p className="text-xs text-text-secondary tabular-nums">
          {usageSummary(report.metrics)}
        </p>}
        {report.error && <p role="alert" className="break-all text-danger">{report.error}</p>}
      </div>
      <Metrics report={report} />
      {report.diagnosis && (report.diagnosis.missedTurns.length > 0 || report.diagnosis.falseAnswers.length > 0) &&
        <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle bg-subtle px-5 py-2 text-xs text-text-secondary">
          <span className="font-medium text-text-primary">
            异常定位（匹配 {report.diagnosis.matchedTurns}/{report.diagnosis.expectedTurns} 轮）
          </span>
          {report.diagnosis.missedTurns.length > 0 &&
            <span className="text-danger">漏触发 {report.diagnosis.missedTurns.length} 轮</span>}
          {report.diagnosis.falseAnswers.length > 0 &&
            <span className="text-danger">误触发 {report.diagnosis.falseAnswers.length} 条</span>}
          <span className="ml-auto text-[11px]">点击右上角「复制 AI 诊断」可一键导出完整异常上下文</span>
        </div>}
      {report.duration > 0 && <Timeline report={report} bridge={bridge} selected={selection == null ? undefined : selected} select={select} />}
    </div>
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
      <h2 className="mr-auto font-semibold">事件明细 <span className="ml-1 text-xs font-normal text-text-secondary tabular-nums">{shown.length}</span></h2>
      {Object.entries({ all: '全部', ...kinds }).map(([key, text]) =>
        <Button variant="ghost" key={key} size="sm" aria-pressed={filter === key}
          className="aria-pressed:bg-accent-soft aria-pressed:text-accent"
          onClick={() => { setFilter(key); setSelection(undefined) }}>{text}</Button>)}
    </div>
    <div className="grid min-h-40 flex-1 grid-cols-[minmax(240px,42%)_1fr]">
      <div className="overflow-auto border-r border-border-subtle p-2" ref={list}>
        {!shown.length && <p className="m-4 text-xs text-text-secondary">暂无事件</p>}
        {shown.map((e, i) => <Button type="button" variant="ghost" key={i} aria-pressed={selected === e}
          className="grid h-auto w-full grid-cols-[42px_1fr] items-start gap-2 p-2 text-left font-normal text-text-primary aria-pressed:bg-accent-soft"
          onClick={() => select(e)}>
          <span className="text-xs text-text-secondary tabular-nums">{time(e.start)}</span>
          <span className="min-w-0">
            <span className={cn('block text-xs text-text-secondary', abnormal(e) && 'text-danger')}>{label(e)}</span>
            <span className="mt-1 block truncate">{e.text}</span>
          </span>
        </Button>)}
      </div>
      {selected && <Details key={`${selected.kind}-${selected.start}`} event={selected} report={report} />}
    </div>
    <div className="shrink-0 border-t border-border-subtle px-5 py-2 text-[11px] text-text-secondary">
      连续面试官台词合为一轮。相似度 ≥ 0.65 算匹配，未匹配或重复的已完成回答算误触发，未匹配的提问轮次算漏触发。
    </div>
  </div>
}
