import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, Play, SlidersHorizontal, Square } from 'lucide-react'
import {
  DEFAULT_SILENCE_TIMEOUT_MS, DEFAULT_VOICEPRINT_THRESHOLD, MAX_SILENCE_TIMEOUT_MS,
  MIN_VOICEPRINT_THRESHOLD, MAX_VOICEPRINT_THRESHOLD
} from '@shared/domain'
import { labConfig, type LabConfig, type LabState } from '@shared/replay-lab'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'

export const modes = { offline: '离线回放', asr: '真实 ASR', ai: '真实 AI' }
export const captures = { dual: '双路模式', mic: '单麦模式' }
export const efforts = { none: '关闭', low: '低', high: '高' }
export const answers = { standard: '标准', fast: '极速' }
export const polish = { off: '关闭', standard: '标准', advanced: '高级' }

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5">
    <span className="text-xs text-text-secondary">{name}</span>{children}
  </label>
}

export function LabMenu({ name, value, items, change, disabled }: {
  name: string; value: number; items: string[]; change: (index: number) => void; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button type="button" size="sm" aria-label={name} disabled={disabled || !items.length}
        className="max-w-56 justify-between gap-2">
        <span className="truncate">{items[value] ?? '暂无选项'}</span><ChevronDown size={14} />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-60 p-1" aria-label={name}>
      {items.map((item, index) =>
        <Button key={index} type="button" size="sm" variant="ghost" aria-pressed={index === value}
          className="w-full justify-between aria-pressed:text-accent"
          onClick={() => { change(index); setOpen(false) }}>
          {item}{index === value && <Check size={14} />}
        </Button>)}
    </PopoverContent>
  </Popover>
}

function Choice<T extends string>({ name, value, choices, change }: {
  name: string; value: T; choices: Record<T, string>; change: (value: T) => void
}) {
  return <div className="space-y-1.5">
    <div className="text-xs text-text-secondary">{name}</div>
    <div role="group" aria-label={name} className="flex rounded-lg bg-subtle p-0.5">
      {(Object.keys(choices) as T[]).map(key =>
        <Button type="button" variant="ghost" size="sm" key={key} aria-pressed={key === value} onClick={() => change(key)}
          className="flex-1 px-1 aria-pressed:border-border-subtle aria-pressed:bg-surface aria-pressed:text-text-primary">
          {choices[key]}
        </Button>)}
    </div>
  </div>
}

function batchList(input: string) {
  return input.trim().split(/[,，、\s]+/).filter(Boolean)
}

function buildBatch(config: LabConfig, extra: string) {
  const thresholds = [...new Set([config.silence, ...batchList(extra).map(Number)])]
  const ai = config.mode === 'ai'
  const mic = config.capture === 'mic'
  const targets = ai ? [...new Set(batchList(config.model))] : ['']
  if (!targets.length) return { error: '请填写回答模型。' }
  if (targets.length * thresholds.length > 8) return { error: '每批最多运行 8 组，请减少阈值或模型。' }
  const batch = thresholds.flatMap(silence => targets.map(model => ({
    ...config, model, silence, budget: ai ? config.budget : 1,
    voiceprint: mic && config.voiceprint,
    speakerAI: ai && mic && config.speakerAI,
    polish: ai ? config.polish : 'off' as const
  })))
  if (batch.some(item => !labConfig.safeParse(item).success)) {
    return { error: '请检查模型名称、停顿阈值（0 至 1000 毫秒）及预算。' }
  }
  return { batch }
}

export function Setup({ state, busy, run, stop }: {
  state: LabState; busy: boolean; run: (batch: LabConfig[]) => void; stop: () => void
}) {
  const [config, setConfig] = useState<LabConfig>({
    scene: 0, mode: 'offline', capture: 'dual', silence: DEFAULT_SILENCE_TIMEOUT_MS,
    voiceprint: false, threshold: DEFAULT_VOICEPRINT_THRESHOLD, speakerAI: false, polish: 'off',
    model: state.model, effort: 'none', answer: 'standard', budget: 30000
  })
  const [extra, setExtra] = useState('')
  const [confirm, setConfirm] = useState(false)
  const patch = (changes: Partial<LabConfig>) => setConfig(prev => ({ ...prev, ...changes }))
  const ai = config.mode === 'ai'
  const paid = config.mode !== 'offline'
  const { batch, error } = buildBatch(config, extra)
  const missing = (ai && !state.hasAI) || (config.mode === 'asr' && !state.hasAsr)
  const blocked = !state.scenes.length ? '未找到百炼面试素材。'
    : missing ? '请先在本地配置百炼模型和 API Key。' : error
  const charge = ai
    ? '将发送转写和上下文。未返回用量时按输入和收到的输出估算，实际用量可能超出预算。'
    : '会向百炼发送音频并消耗语音识别额度，双路模式使用两路音频。'

  return <aside className="flex w-[254px] shrink-0 flex-col bg-sidebar">
    <div className="flex h-12 shrink-0 items-center gap-2 px-4 font-semibold">
      <SlidersHorizontal size={15} className="text-text-secondary" />测试配置
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
      <fieldset disabled={state.running || busy} className="grid min-w-0 gap-4 disabled:opacity-70">
        <div className="grid gap-1.5">
          <div className="text-xs text-text-secondary">Java 面试素材</div>
          <LabMenu name="Java 面试素材" value={config.scene} items={state.scenes} change={scene => patch({ scene })} />
        </div>
        <Choice name="采集模式" value={config.capture} choices={captures} change={capture => patch({ capture })} />
        <Choice name="测试方式" value={config.mode} choices={modes} change={mode => patch({ mode })} />
        <div className="space-y-3 border-t border-border-subtle pt-4">
          <div className="flex items-center justify-between">
            <label htmlFor="lab-silence">停顿阈值</label>
            <span className="flex items-center gap-1.5 text-xs text-text-secondary">
              <Input id="lab-silence" type="number" className="h-7 w-20 tabular-nums" min={0}
                max={MAX_SILENCE_TIMEOUT_MS} value={config.silence}
                onChange={e => patch({ silence: Number(e.target.value) })} />ms
            </span>
          </div>
          <Slider aria-label="停顿阈值" value={[config.silence]} max={MAX_SILENCE_TIMEOUT_MS}
            step={50} onValueChange={([silence]) => patch({ silence })} />
          <Field name="额外对比阈值（ms）">
            <Input className="tabular-nums" value={extra} placeholder="可选，如 200, 800" onChange={e => setExtra(e.target.value)} />
          </Field>
        </div>
        {config.capture === 'mic' && <>
          <label className="flex items-center justify-between">声纹识别
            <Switch checked={config.voiceprint} disabled={!state.hasVoiceprint}
              onCheckedChange={voiceprint => patch({ voiceprint })} />
          </label>
          {!state.hasVoiceprint && <p className="-mt-2 text-xs text-text-secondary">尚未安装声纹模型</p>}
          {config.voiceprint && <div className="space-y-3">
            <p className="flex justify-between text-xs text-text-secondary">声纹阈值 <span className="tabular-nums">{config.threshold.toFixed(2)}</span></p>
            <Slider aria-label="声纹阈值" min={MIN_VOICEPRINT_THRESHOLD} max={MAX_VOICEPRINT_THRESHOLD}
              value={[config.threshold]} step={0.01} onValueChange={([threshold]) => patch({ threshold })} />
          </div>}
          {ai && <label className="flex items-center justify-between">AI 说话人判断
            <Switch checked={config.speakerAI} onCheckedChange={speakerAI => patch({ speakerAI })} />
          </label>}
        </>}
        {ai && <>
          <Field name="模型">
            <Input aria-label="模型" aria-describedby="lab-model-hint" value={config.model} onChange={e => patch({ model: e.target.value })} />
          </Field>
          <p id="lab-model-hint" className="-mt-2 text-xs text-text-secondary">多个模型用逗号分隔</p>
          <Choice name="回答模式" value={config.answer} choices={answers} change={answer => patch({ answer })} />
          <Choice name="推理强度" value={config.effort} choices={efforts} change={effort => patch({ effort })} />
          <Choice name="转写精修" value={config.polish} choices={polish} change={value => patch({ polish: value })} />
          <Field name="整批预算（Token）">
            <Input className="tabular-nums" type="number" min={1} max={1000000} value={config.budget}
              onChange={e => patch({ budget: Number(e.target.value) })} />
          </Field>
        </>}
      </fieldset>
    </div>
    <div className="space-y-3 border-t border-border-subtle p-4">
      {state.running ? <>
        <p className="text-xs text-text-secondary">正在运行 · 另有 {state.pending} 组等待</p>
        <Button variant="ghost-danger" className="w-full border-danger/30" disabled={busy} onClick={stop}>
          <Square size={13} />停止并生成报告
        </Button>
      </> : <>
        <p className={blocked ? 'text-xs text-danger' : 'text-xs text-text-secondary'}>
          {blocked || (paid ? charge : '本地加速回放，不消耗 API 额度。')}
        </p>
        <Button variant="primary" className="w-full" disabled={!!blocked || busy}
          onClick={() => paid ? setConfirm(true) : batch && run(batch)}>
          <Play size={14} />运行测试{batch && batch.length > 1 && `（${batch.length} 组）`}
        </Button>
      </>}
    </div>
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent>
        <AlertDialogTitle>运行 {batch?.length} 组{modes[config.mode]}测试？</AlertDialogTitle>
        <AlertDialogDescription>
          {charge} {ai && `整批预算为 ${config.budget.toLocaleString()} Token。实际扣费以服务商为准。`}
        </AlertDialogDescription>
        <div className="mt-5 flex justify-end gap-2">
          <AlertDialogCancel asChild><Button>取消</Button></AlertDialogCancel>
          <AlertDialogAction asChild><Button variant="primary" onClick={() => batch && run(batch)}>确认运行</Button></AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </aside>
}
