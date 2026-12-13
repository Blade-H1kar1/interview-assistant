import { useEffect, useState } from 'react'
import { ArrowLeft, AudioLines, Check, Copy, Download, FlaskConical, History as HistoryIcon, X } from 'lucide-react'
import type { LabBridge, LabConfig, LabReport, LabState } from '@shared/replay-lab'
import { formatAiDiagnosis } from '@shared/replay-lab-diagnosis'
import { Button } from '@renderer/components/ui/button'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { Setup } from './Setup'
import { History } from './History'
import { Results } from './Results'

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export default function Lab({ bridge, onClose }: { bridge: LabBridge; onClose: () => void }) {
  const [state, setState] = useState<LabState>()
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [selected, setSelected] = useState<LabReport>()
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const report = selected ?? state?.current

  useEffect(() => {
    let disposed = false
    let timer: number
    async function poll() {
      try {
        const next = await bridge.state()
        if (disposed) return
        setState(next)
        if (next.running) timer = window.setTimeout(poll, 500)
      } catch (err) {
        if (!disposed) setError(message(err))
      }
    }
    if (!busy) void poll()
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [bridge, busy])

  async function act(task: () => Promise<void>) {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await task()
      setState(await bridge.state())
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  function run(batch: LabConfig[]) {
    void act(async () => {
      await bridge.run(batch)
      setSelected(undefined)
      setHistory(false)
    })
  }

  function open(id: string) {
    void act(async () => {
      setSelected(await bridge.report(id))
      setHistory(false)
    })
  }

  return <div className="absolute inset-0 z-40 flex overflow-hidden bg-sidebar text-text-primary">
    {state && <Setup state={state} busy={busy} run={run} stop={() => void act(async () => {
      await bridge.stop()
      setSelected(undefined)
      setHistory(false)
    })} />}
    <main className="m-2 ml-0 flex min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-border-subtle bg-canvas [box-shadow:var(--shadow-inset)]">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2">
        <Button variant="ghost" size="sm" onClick={onClose}><ArrowLeft size={14} />返回</Button>
        <span className="h-4 w-px bg-border-strong" />
        <FlaskConical size={15} className="text-accent" />
        <h1 className="mr-auto text-sm font-semibold tracking-tight">测试工作台</h1>
        {(history || selected) && <Button variant="ghost" size="sm"
          onClick={() => { setHistory(false); setSelected(undefined); setSaved(false) }}>
          <AudioLines size={14} />{state?.running ? '运行中' : '本次测试'}
        </Button>}
        {!history && <Button variant="ghost" size="sm" onClick={() => setHistory(true)}>
          <HistoryIcon size={14} />历史报告
        </Button>}
        {!history && report && report.status !== 'running' && <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
            const scene = state?.scenes[report.config.scene] ?? `场景 ${report.config.scene}`
            void navigator.clipboard.writeText(formatAiDiagnosis(report, scene)).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 2000)
            }).catch(() => setError('复制诊断内容失败'))
          }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? '已复制诊断' : '复制 AI 诊断'}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void act(async () => setSaved(await bridge.save(report.id)))}>
            <Download size={14} />{saved ? '已导出' : '导出报告'}
          </Button>
        </>}
      </header>
      {error && <div role="alert" className="flex items-center justify-between gap-2 bg-danger-soft px-4 py-2 text-danger">
        <span className="break-all">{error}</span>
        <SimpleTooltip label="关闭提示">
          <Button size="icon" variant="ghost-danger" aria-label="关闭提示" onClick={() => setError('')}><X size={14} /></Button>
        </SimpleTooltip>
      </div>}
      {state && history && <History state={state} open={open} />}
      {state && !history && report && <Results key={report.id} report={report}
        scene={state.scenes[report.config.scene]} bridge={bridge} />}
      {state && !history && !report &&
        <div className="grid flex-1 place-content-center justify-items-center gap-3 px-6 text-center">
          <div className="mb-3 flex h-20 w-64 items-center justify-center gap-1.5" aria-hidden>
            {[8, 15, 28, 18, 35, 58, 40, 23, 11, 24, 37, 14, 8, 23, 53, 72, 46, 29, 55, 24, 18, 35, 27, 15, 8].map((height, i) =>
              <span key={i} className="w-1 rounded-full bg-accent" style={{ height, opacity: 0.22 + height / 100 }} />)}
          </div>
          <h2 className="text-lg font-semibold tracking-tight">回放一场 Java 面试</h2>
          <p className="max-w-sm leading-6 text-text-secondary">选择面试素材并运行测试，在时间轴上对照标准台词、转写片段与答题请求。</p>
          {!!state.history.length && <Button className="mt-2" onClick={() => setHistory(true)}>历史报告</Button>}
        </div>}
      {!state && <div className="m-auto">{error
        ? <Button onClick={() => void act(async () => {})}>重试</Button>
        : <p className="text-text-secondary">正在加载测试素材…</p>}</div>}
    </main>
  </div>
}
