import * as React from 'react'
import {
  Activity,
  Check,
  Download,
  FileAudio,
  FolderOpen,
  Loader2,
  Mic,
  Square,
  Trash2,
  Volume2
} from 'lucide-react'
import {
  DEFAULT_VOICEPRINT_THRESHOLD,
  MAX_VOICEPRINT_THRESHOLD,
  MIN_VOICEPRINT_THRESHOLD,
  VOICEPRINT_ENROLL_MAX_MS,
  VOICEPRINT_ENROLL_MIN_MS,
  VOICEPRINT_ENROLL_RECOMMENDED_MS,
  VOICEPRINT_MIN_SEGMENT_MS,
  VOICEPRINT_MODEL_FILE_NAME,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type SingleMicSpeakerMode,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary
} from '@shared/domain'
import { decodeAudioFileToPcm16k, startMicPcmCapture } from '@renderer/lib/audio-capture'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { cn } from '@renderer/lib/cn'

const CALIBRATION_WINDOW_BYTES = Math.floor(1600 * VOICEPRINT_PCM_BYTES_PER_MS)
const CALIBRATION_MIN_BYTES = Math.floor(VOICEPRINT_MIN_SEGMENT_MS * VOICEPRINT_PCM_BYTES_PER_MS)
const CALIBRATION_INTERVAL_MS = 500
const CALIBRATION_MAX_SAMPLES = 40
const CALIBRATION_MIN_RECOMMEND_SAMPLES = 2

const ENROLLMENT_PROMPT =
  '你好，我是一名软件工程师，平时负责核心系统的架构设计与性能优化，很高兴今天能参加这场技术面试，希望和大家深入交流项目实践。'

type CapturePhase = 'idle' | 'enrolling' | 'submitting' | 'calibrating'
type CalibrationSampleRole = 'observe' | 'me' | 'other'

interface CalibrationSampleStats {
  meScores: number[]
  otherScores: number[]
}

interface ScoreSummary {
  count: number
  min: number
  max: number
  avg: number
}

type ThresholdRecommendation =
  | { kind: 'insufficient' }
  | { kind: 'overlap'; meAvg: number; otherAvg: number }
  | { kind: 'ready'; threshold: number }

const EMPTY_CALIBRATION_SAMPLES: CalibrationSampleStats = {
  meScores: [],
  otherScores: []
}

const CALIBRATION_ROLE_OPTIONS: { value: CalibrationSampleRole; label: string }[] = [
  { value: 'observe', label: '仅观察' },
  { value: 'me', label: '记录「我」' },
  { value: 'other', label: '记录「面试官」' }
]

const SINGLE_MIC_SPEAKER_MODE_OPTIONS: Array<{
  value: SingleMicSpeakerMode
  label: string
  helper: string
}> = [
  {
    value: 'voiceprint_only',
    label: '仅声纹',
    helper: '仅使用本地声纹模型比对，无额外大模型调用，需先录入声纹模板'
  },
  {
    value: 'ai_only',
    label: '仅 AI',
    helper: '结合上下文语义由大模型异步判定说话人，无需录入声纹模板'
  },
  {
    value: 'voiceprint_first',
    label: '声纹优先，AI 兜底',
    helper: '优先使用本地声纹比对，短句或不确定片段交由 AI 补充判定'
  },
  {
    value: 'ai_first',
    label: 'AI 优先，声纹兜底',
    helper: '优先使用 AI 语义判定，大模型不可用时自动回退至本地声纹比对'
  }
]

function summarizeScores(scores: number[]): ScoreSummary | null {
  if (scores.length === 0) return null
  let min = scores[0]
  let max = scores[0]
  let sum = 0
  for (const score of scores) {
    if (score < min) min = score
    if (score > max) max = score
    sum += score
  }
  return {
    count: scores.length,
    min,
    max,
    avg: sum / scores.length
  }
}

function computeThresholdRecommendation(
  meSummary: ScoreSummary | null,
  otherSummary: ScoreSummary | null
): ThresholdRecommendation {
  if (
    !meSummary ||
    !otherSummary ||
    meSummary.count < CALIBRATION_MIN_RECOMMEND_SAMPLES ||
    otherSummary.count < CALIBRATION_MIN_RECOMMEND_SAMPLES
  ) {
    return { kind: 'insufficient' }
  }
  if (meSummary.avg <= otherSummary.avg) {
    return { kind: 'overlap', meAvg: meSummary.avg, otherAvg: otherSummary.avg }
  }
  const midpoint = (meSummary.avg + otherSummary.avg) / 2
  const clamped = Math.max(
    MIN_VOICEPRINT_THRESHOLD,
    Math.min(MAX_VOICEPRINT_THRESHOLD, midpoint)
  )
  return {
    kind: 'ready',
    threshold: Number(clamped.toFixed(2))
  }
}

function formatScoreRange(summary: ScoreSummary | null): string {
  if (!summary) return '—'
  return `${summary.min.toFixed(2)} – ${summary.max.toFixed(2)} · 均值 ${summary.avg.toFixed(2)}`
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) {
    total += chunk.byteLength
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function formatBytesMb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function stripFileExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim()
}

function renderStatusBadge(profile: VoiceprintProfileSummary): React.JSX.Element {
  if (profile.modelStatus !== 'ready') {
    return (
      <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
        {profile.modelStatus === 'missing' ? '缺少模型' : '引擎不可用'}
      </Badge>
    )
  }
  if (profile.enrolled) {
    return (
      <Badge tone="active" className="shrink-0 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
        <span>已启用 · {profile.name}</span>
      </Badge>
    )
  }
  return (
    <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
      未录入
    </Badge>
  )
}

interface ModelSectionProps {
  profile: VoiceprintProfileSummary
  downloadProgress: VoiceprintDownloadProgress | null
  modelBusy: 'download' | 'import' | 'delete' | null
  disabled: boolean
  onDownload: () => void
  onImport: () => void
  onDelete: () => void
}

function VoiceprintModelSection({
  profile,
  downloadProgress,
  modelBusy,
  disabled,
  onDownload,
  onImport,
  onDelete
}: ModelSectionProps): React.JSX.Element {
  const isDownloading =
    modelBusy === 'download' ||
    downloadProgress?.status === 'downloading' ||
    downloadProgress?.status === 'validating'
  const progressPct = downloadProgress?.percent ?? 0
  const isReady = profile.modelStatus === 'ready'
  const isUnavailable = profile.modelStatus === 'unavailable'

  return (
    <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
            <span>本地声纹模型（3D-Speaker CAM++）</span>
            {isReady && profile.modelSizeBytes && (
              <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--text-muted)]">
                {formatBytesMb(profile.modelSizeBytes)}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
            {isReady
              ? VOICEPRINT_MODEL_FILE_NAME
              : profile.modelError || '尚未准备模型文件（约 28 MB）'}
          </p>
        </div>

        {!isUnavailable && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {!isReady ? (
              <>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={disabled || isDownloading || modelBusy !== null}
                  onClick={onDownload}
                >
                  {isDownloading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>{isDownloading ? '下载中…' : '下载模型'}</span>
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled || isDownloading || modelBusy !== null}
                  onClick={onImport}
                >
                  {modelBusy === 'import' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="h-3.5 w-3.5" />
                  )}
                  <span>导入模型</span>
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || modelBusy !== null}
                onClick={onDelete}
                className="text-[var(--danger)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>删除模型</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {isDownloading && !isReady && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>
              {downloadProgress?.status === 'validating' ? '正在校验模型…' : '正在下载模型…'}
            </span>
            <span className="font-mono tabular-nums text-[var(--text-primary)]">
              {downloadProgress?.totalBytes
                ? `${progressPct}% · ${formatBytesMb(downloadProgress.receivedBytes)} / ${formatBytesMb(downloadProgress.totalBytes)}`
                : downloadProgress?.receivedBytes
                  ? formatBytesMb(downloadProgress.receivedBytes)
                  : '连接中…'}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-all duration-[120ms]"
              style={{ width: `${Math.max(4, progressPct)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  )
}

interface EnrollmentActionsProps {
  phase: CapturePhase
  modelReady: boolean
  canFinish: boolean
  onStart: () => void
  onFinish: () => void
  onCancel: () => void
  onPickAudio: () => void
}

function EnrollmentActions({
  phase,
  modelReady,
  canFinish,
  onStart,
  onFinish,
  onCancel,
  onPickAudio
}: EnrollmentActionsProps): React.JSX.Element {
  if (phase === 'enrolling') {
    return (
      <>
        <Button type="button" variant="primary" size="sm" disabled={!canFinish} onClick={onFinish}>
          <Square className="h-3 w-3" />
          <span>完成录入</span>
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          取消
        </Button>
      </>
    )
  }

  const isSubmitting = phase === 'submitting'

  return (
    <>
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={!modelReady || phase !== 'idle'}
        onClick={onStart}
      >
        {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
        <span>{isSubmitting ? '提取中…' : '开始录入'}</span>
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={!modelReady || phase !== 'idle'}
        onClick={onPickAudio}
      >
        <FileAudio className="h-3.5 w-3.5" />
        <span>导入音频</span>
      </Button>
    </>
  )
}

interface CalibrationSamplingPanelProps {
  role: CalibrationSampleRole
  samples: CalibrationSampleStats
  onRoleChange: (role: CalibrationSampleRole) => void
  onClearSamples: () => void
  onApplyThreshold: (threshold: number) => void
}

function getCalibrationRoleActiveClass(role: CalibrationSampleRole): string {
  if (role === 'me') {
    return 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
  }
  if (role === 'other') {
    return 'bg-[var(--accent-soft)] text-[var(--accent)]'
  }
  return 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
}

function CalibrationSamplingPanel({
  role,
  samples,
  onRoleChange,
  onClearSamples,
  onApplyThreshold
}: CalibrationSamplingPanelProps): React.JSX.Element {
  const meSummary = summarizeScores(samples.meScores)
  const otherSummary = summarizeScores(samples.otherScores)
  const hasSamples = samples.meScores.length > 0 || samples.otherScores.length > 0
  const recommendation = computeThresholdRecommendation(meSummary, otherSummary)

  return (
    <div className="mt-3 space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="校准采样模式"
          className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
        >
          {CALIBRATION_ROLE_OPTIONS.map((option) => {
            const active = role === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onRoleChange(option.value)}
                className={cn(
                  'rounded px-2 py-1 text-[11px] font-medium transition-colors duration-[120ms] cursor-pointer',
                  active
                    ? getCalibrationRoleActiveClass(option.value)
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {option.label}
              </button>
            )
          })}
        </div>

        {hasSamples && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClearSamples}
            className="h-6 px-2 text-[11px] text-[var(--text-muted)]"
          >
            清空采样
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
              <span>我</span>
            </span>
            <span className="tabular-nums text-[var(--text-muted)]">
              {meSummary ? `${meSummary.count} 次` : '未采样'}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
            {formatScoreRange(meSummary)}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
              <span>面试官</span>
            </span>
            <span className="tabular-nums text-[var(--text-muted)]">
              {otherSummary ? `${otherSummary.count} 次` : '未采样'}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
            {formatScoreRange(otherSummary)}
          </div>
        </div>
      </div>

      {recommendation.kind === 'overlap' && (
        <div className="rounded-md bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
          「我」与「面试官」样本均值重叠（{recommendation.meAvg.toFixed(2)} /{' '}
          {recommendation.otherAvg.toFixed(2)}），建议在更安静的环境中重新录入声纹模板
        </div>
      )}

      {recommendation.kind === 'ready' && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] text-[var(--text-secondary)]">
            已采集双方样本，推荐取均值中点作为判定阈值
          </span>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => onApplyThreshold(recommendation.threshold)}
          >
            应用推荐阈值（{recommendation.threshold.toFixed(2)}）
          </Button>
        </div>
      )}
    </div>
  )
}

interface VoiceprintSettingsCardProps {
  profile: VoiceprintProfileSummary
  downloadProgress: VoiceprintDownloadProgress | null
  micDeviceId: string
  singleMicSpeakerMode: SingleMicSpeakerMode
  onUpdateSingleMicSpeakerMode: (mode: SingleMicSpeakerMode) => Promise<void>
  onEnroll: (
    pcmData: Uint8Array,
    options?: VoiceprintEnrollOptions
  ) => Promise<VoiceprintProfileSummary>
  onSelect: (profileId: string) => Promise<VoiceprintProfileSummary>
  onDelete: (profileId?: string) => Promise<VoiceprintProfileSummary>
  onUpdateThreshold: (threshold: number, profileId?: string) => Promise<VoiceprintProfileSummary>
  onVerify: (pcmData: Uint8Array) => Promise<VoiceprintMatchResult>
  onImportModel: () => Promise<VoiceprintProfileSummary | null>
  onDownloadModel: () => Promise<VoiceprintProfileSummary>
  onDeleteModel: () => Promise<VoiceprintProfileSummary>
}

export function VoiceprintSettingsCard({
  profile,
  downloadProgress,
  micDeviceId,
  singleMicSpeakerMode,
  onUpdateSingleMicSpeakerMode,
  onEnroll,
  onSelect,
  onDelete,
  onUpdateThreshold,
  onVerify,
  onImportModel,
  onDownloadModel,
  onDeleteModel
}: VoiceprintSettingsCardProps): React.JSX.Element {
  const [phase, setPhase] = React.useState<CapturePhase>('idle')
  const [templateName, setTemplateName] = React.useState('')
  const [enrollElapsedMs, setEnrollElapsedMs] = React.useState(0)
  const [liveMatch, setLiveMatch] = React.useState<VoiceprintMatchResult | null>(null)
  const [calibrationRole, setCalibrationRole] = React.useState<CalibrationSampleRole>('observe')
  const [calibrationSamples, setCalibrationSamples] = React.useState<CalibrationSampleStats>(
    EMPTY_CALIBRATION_SAMPLES
  )
  const [modelBusy, setModelBusy] = React.useState<'download' | 'import' | 'delete' | null>(null)
  const [localError, setLocalError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)

  const phaseRef = React.useRef<CapturePhase>('idle')
  const calibrationRoleRef = React.useRef<CalibrationSampleRole>('observe')
  const stopMicRef = React.useRef<(() => void) | null>(null)
  const enrollChunksRef = React.useRef<Uint8Array[]>([])
  const enrollBytesRef = React.useRef(0)
  const audioInputRef = React.useRef<HTMLInputElement | null>(null)

  const calibChunksRef = React.useRef<Uint8Array[]>([])
  const calibBytesRef = React.useRef(0)
  const calibTimerRef = React.useRef<number | null>(null)
  const calibInFlightRef = React.useRef(false)

  const setCapturePhase = React.useCallback((next: CapturePhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const handleCalibrationRoleChange = React.useCallback((nextRole: CalibrationSampleRole) => {
    calibrationRoleRef.current = nextRole
    setCalibrationRole(nextRole)
  }, [])

  const resetCalibrationSamples = React.useCallback(() => {
    setCalibrationSamples(EMPTY_CALIBRATION_SAMPLES)
    handleCalibrationRoleChange('observe')
  }, [handleCalibrationRoleChange])

  const stopActiveCapture = React.useCallback(() => {
    if (calibTimerRef.current !== null) {
      window.clearInterval(calibTimerRef.current)
      calibTimerRef.current = null
    }
    if (stopMicRef.current) {
      stopMicRef.current()
      stopMicRef.current = null
    }
    setCapturePhase('idle')
  }, [setCapturePhase])

  React.useEffect(() => {
    return () => {
      stopActiveCapture()
    }
  }, [stopActiveCapture])

  const finishEnrollment = React.useCallback(async () => {
    if (phaseRef.current !== 'enrolling') return
    if (stopMicRef.current) {
      stopMicRef.current()
      stopMicRef.current = null
    }
    setCapturePhase('submitting')

    const merged = concatUint8Arrays(enrollChunksRef.current)
    enrollChunksRef.current = []
    enrollBytesRef.current = 0

    setLocalError(null)
    setNotice(null)
    try {
      const saved = await onEnroll(merged, templateName.trim() ? { name: templateName.trim() } : undefined)
      setTemplateName('')
      resetCalibrationSamples()
      setNotice(`声纹模板「${saved.name}」已保存并设为当前启用`)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '声纹录入失败，请重试')
    } finally {
      setCapturePhase('idle')
      setEnrollElapsedMs(0)
    }
  }, [onEnroll, resetCalibrationSamples, setCapturePhase, templateName])

  async function handleStartEnrollment(): Promise<void> {
    stopActiveCapture()
    setLocalError(null)
    setNotice(null)
    setLiveMatch(null)
    enrollChunksRef.current = []
    enrollBytesRef.current = 0
    setEnrollElapsedMs(0)

    try {
      setCapturePhase('enrolling')
      const stop = await startMicPcmCapture((chunk) => {
        if (phaseRef.current !== 'enrolling') return
        enrollChunksRef.current.push(new Uint8Array(chunk))
        enrollBytesRef.current += chunk.byteLength
        const ms = Math.floor(enrollBytesRef.current / VOICEPRINT_PCM_BYTES_PER_MS)
        setEnrollElapsedMs(ms)
        if (ms >= VOICEPRINT_ENROLL_MAX_MS) {
          void finishEnrollment()
        }
      }, micDeviceId)
      if (phaseRef.current !== 'enrolling') {
        stop()
        return
      }
      stopMicRef.current = stop
    } catch (err) {
      setCapturePhase('idle')
      setLocalError(err instanceof Error ? err.message : '无法打开麦克风，请检查系统权限')
    }
  }

  function handleCancelEnrollment(): void {
    stopActiveCapture()
    enrollChunksRef.current = []
    enrollBytesRef.current = 0
    setEnrollElapsedMs(0)
  }

  async function handleAudioFileChange(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    stopActiveCapture()
    setLocalError(null)
    setNotice(null)
    setLiveMatch(null)
    setCapturePhase('submitting')

    try {
      const { pcm } = await decodeAudioFileToPcm16k(file)
      const resolvedName = templateName.trim() || stripFileExtension(file.name)
      const saved = await onEnroll(pcm, resolvedName ? { name: resolvedName } : undefined)
      setTemplateName('')
      resetCalibrationSamples()
      setNotice(`已从音频导入声纹模板「${saved.name}」并设为当前启用`)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '导入录音文件失败')
    } finally {
      setCapturePhase('idle')
    }
  }

  async function handleToggleCalibration(): Promise<void> {
    if (phase === 'calibrating') {
      stopActiveCapture()
      return
    }

    stopActiveCapture()
    setLocalError(null)
    setNotice(null)
    calibChunksRef.current = []
    calibBytesRef.current = 0
    calibInFlightRef.current = false

    try {
      setCapturePhase('calibrating')
      const stop = await startMicPcmCapture((chunk) => {
        const copy = new Uint8Array(chunk)
        calibChunksRef.current.push(copy)
        calibBytesRef.current += copy.byteLength
        while (calibBytesRef.current > CALIBRATION_WINDOW_BYTES * 2 && calibChunksRef.current.length > 1) {
          const dropped = calibChunksRef.current.shift()
          if (dropped) {
            calibBytesRef.current -= dropped.byteLength
          }
        }
      }, micDeviceId)
      stopMicRef.current = stop

      calibTimerRef.current = window.setInterval(() => {
        if (calibInFlightRef.current || calibBytesRef.current < CALIBRATION_MIN_BYTES) {
          return
        }
        const merged = concatUint8Arrays(calibChunksRef.current)
        const slice =
          merged.byteLength > CALIBRATION_WINDOW_BYTES
            ? merged.subarray(merged.byteLength - CALIBRATION_WINDOW_BYTES)
            : merged

        calibInFlightRef.current = true
        void onVerify(slice)
          .then((result) => {
            if (phaseRef.current !== 'calibrating') return
            setLiveMatch(result)
            const activeRole = calibrationRoleRef.current
            if (activeRole === 'me') {
              setCalibrationSamples((prev) => ({
                ...prev,
                meScores: [...prev.meScores, result.similarity].slice(-CALIBRATION_MAX_SAMPLES)
              }))
            } else if (activeRole === 'other') {
              setCalibrationSamples((prev) => ({
                ...prev,
                otherScores: [...prev.otherScores, result.similarity].slice(
                  -CALIBRATION_MAX_SAMPLES
                )
              }))
            }
          })
          .catch((err) => {
            setLocalError(err instanceof Error ? err.message : '相似度测试失败')
            stopActiveCapture()
          })
          .finally(() => {
            calibInFlightRef.current = false
          })
      }, CALIBRATION_INTERVAL_MS)
    } catch (err) {
      setCapturePhase('idle')
      setLocalError(err instanceof Error ? err.message : '无法打开麦克风进行校准')
    }
  }

  async function handleSelectProfile(profileId: string): Promise<void> {
    if (profileId === profile.activeProfileId) return
    setLocalError(null)
    setNotice(null)
    setLiveMatch(null)
    resetCalibrationSamples()
    try {
      const updated = await onSelect(profileId)
      setNotice(`已切换至声纹模板「${updated.name}」`)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '切换声纹模板失败')
    }
  }

  async function handleDeleteProfile(profileId: string): Promise<void> {
    if (profileId === profile.activeProfileId) {
      stopActiveCapture()
      setLiveMatch(null)
      resetCalibrationSamples()
    }
    setLocalError(null)
    setNotice(null)
    try {
      await onDelete(profileId)
      setNotice('已删除声纹模板')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '删除声纹模板失败')
    }
  }

  async function handleApplyRecommendedThreshold(threshold: number): Promise<void> {
    setLocalError(null)
    setNotice(null)
    try {
      await onUpdateThreshold(threshold)
      setNotice(`已应用推荐判定阈值 ${threshold.toFixed(2)}`)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '更新判定阈值失败')
    }
  }

  async function handleDownloadModel(): Promise<void> {
    stopActiveCapture()
    setModelBusy('download')
    setLocalError(null)
    setNotice(null)
    try {
      await onDownloadModel()
      setNotice('声纹模型下载完成，可开始录入或导入音频')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '模型下载失败')
    } finally {
      setModelBusy(null)
    }
  }

  async function handleImportModel(): Promise<void> {
    stopActiveCapture()
    setModelBusy('import')
    setLocalError(null)
    setNotice(null)
    try {
      const updated = await onImportModel()
      if (updated) {
        setNotice('本地声纹模型已导入并校验通过')
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '模型导入失败')
    } finally {
      setModelBusy(null)
    }
  }

  async function handleDeleteModel(): Promise<void> {
    stopActiveCapture()
    setModelBusy('delete')
    setLocalError(null)
    setNotice(null)
    setLiveMatch(null)
    resetCalibrationSamples()
    try {
      await onDeleteModel()
      setNotice('已删除本地声纹模型，可随时重新下载或导入')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '删除模型失败')
    } finally {
      setModelBusy(null)
    }
  }

  const modelReady = profile.modelStatus === 'ready'
  const enrollProgressPct = Math.min(
    100,
    Math.round((enrollElapsedMs / VOICEPRINT_ENROLL_RECOMMENDED_MS) * 100)
  )
  const canFinish = enrollElapsedMs >= VOICEPRINT_ENROLL_MIN_MS
  const similarityPct = liveMatch ? Math.max(0, Math.min(100, Math.round(liveMatch.similarity * 100))) : 0
  const thresholdPct = Math.round(profile.threshold * 100)
  const liveMatched = liveMatch !== null && liveMatch.similarity >= profile.threshold
  const hasCalibrationSamples =
    calibrationSamples.meScores.length > 0 || calibrationSamples.otherScores.length > 0

  return (
    <section>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">声纹模板</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            单麦模式下基于本机声纹比对区分「我」与「面试官」，特征数据仅保存在本机
          </p>
        </div>
        {renderStatusBadge(profile)}
      </div>

      {/* Single-Mic Speaker Strategy Selector */}
      <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
        <div className="text-xs font-medium text-[var(--text-primary)]">单麦说话人识别策略</div>
        <div
          role="radiogroup"
          aria-label="单麦说话人识别策略"
          className="mt-2.5 grid grid-cols-2 gap-1.5"
        >
          {SINGLE_MIC_SPEAKER_MODE_OPTIONS.map((option) => {
            const active = singleMicSpeakerMode === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => void onUpdateSingleMicSpeakerMode(option.value)}
                className={cn(
                  'rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                )}
              >
                {option.label}
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          {SINGLE_MIC_SPEAKER_MODE_OPTIONS.find((item) => item.value === singleMicSpeakerMode)
            ?.helper ?? ''}
        </p>
      </div>

      {/* Always-visible Model Management Strip */}
      <VoiceprintModelSection
        profile={profile}
        downloadProgress={downloadProgress}
        modelBusy={modelBusy}
        disabled={phase !== 'idle'}
        onDownload={() => void handleDownloadModel()}
        onImport={() => void handleImportModel()}
        onDelete={() => void handleDeleteModel()}
      />

      {/* Hidden Audio File Input */}
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm"
        onChange={(e) => void handleAudioFileChange(e)}
        className="hidden"
      />

      {/* Enrollment & Audio Import Block */}
      <div className="mt-5 space-y-4">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">
              新增声纹模板（自由控制时长，建议 8–10 秒）
            </span>
            {phase === 'enrolling' && (
              <span className="font-mono text-xs font-medium tabular-nums text-[var(--accent)]">
                {(enrollElapsedMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>

          <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-primary)]">
            {ENROLLMENT_PROMPT}
          </p>

          <div className="mt-3 max-w-xs">
            <Input
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              disabled={phase !== 'idle'}
              placeholder="模板名称（可选，如：耳机麦 / 录音导入）"
            />
          </div>

          {phase === 'enrolling' && (
            <div className="mt-3">
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-[120ms]"
                  style={{ width: `${enrollProgressPct}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  {canFinish
                    ? '可随时点击「完成录入」结束（最长支持 60 秒）'
                    : '至少朗读 3 秒即可手动完成录入…'}
                </span>
                <span className="tabular-nums">{(enrollElapsedMs / 1000).toFixed(1)}s</span>
              </div>
            </div>
          )}

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <EnrollmentActions
              phase={phase}
              modelReady={modelReady}
              canFinish={canFinish}
              onStart={() => void handleStartEnrollment()}
              onFinish={() => void finishEnrollment()}
              onCancel={handleCancelEnrollment}
              onPickAudio={() => audioInputRef.current?.click()}
            />
          </div>
        </div>

        {/* Saved Profiles List & Active Selection */}
        {profile.profiles.length > 0 && (
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                已保存声纹模板（{profile.profiles.length}）
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">点击切换当前启用的声纹模板</span>
            </div>

            <div className="mt-2.5 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
              {profile.profiles.map((item) => {
                const isActive = item.id === profile.activeProfileId
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex h-10 items-center justify-between gap-2 px-3 transition-colors duration-[120ms]',
                      isActive ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-surface-hover)]'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectProfile(item.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                    >
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          isActive
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]'
                            : 'border-[var(--border-strong)]'
                        )}
                      >
                        {isActive && <Check className="h-2.5 w-2.5" />}
                      </span>
                      <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {item.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        阈值 {item.threshold.toFixed(2)}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-label={`删除声纹模板 ${item.name}`}
                      onClick={() => void handleDeleteProfile(item.id)}
                      className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Threshold Slider & Live Calibration */}
        {profile.enrolled && (
          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] pt-1">
            <div className="py-3.5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">判定阈值</div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    相似度高于阈值标为「我」，低于阈值标为「面试官」；短于 1.2 秒降级为「未区分」
                  </div>
                </div>
                <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-[var(--text-primary)]">
                  {profile.threshold.toFixed(2)}
                </span>
              </div>
              <div className="mt-3 max-w-sm">
                <Slider
                  aria-label="声纹判定阈值"
                  min={Math.round(MIN_VOICEPRINT_THRESHOLD * 100)}
                  max={Math.round(MAX_VOICEPRINT_THRESHOLD * 100)}
                  step={1}
                  value={[thresholdPct]}
                  onValueChange={([value]) => {
                    if (typeof value === 'number') {
                      void onUpdateThreshold(Number((value / 100).toFixed(2)))
                    }
                  }}
                />
                <div className="mt-1.5 flex justify-between text-[10px] tabular-nums text-[var(--text-muted)]">
                  <span>宽松 {MIN_VOICEPRINT_THRESHOLD.toFixed(2)}</span>
                  <span>默认 {DEFAULT_VOICEPRINT_THRESHOLD.toFixed(2)}</span>
                  <span>严格 {MAX_VOICEPRINT_THRESHOLD.toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="pt-3.5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    实时相似度校准
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    对着麦克风说话或外放他人声音，观察相似度并微调上方阈值
                  </div>
                </div>
                <Button
                  type="button"
                  variant={phase === 'calibrating' ? 'danger' : 'ghost'}
                  size="sm"
                  disabled={!modelReady || phase === 'enrolling' || phase === 'submitting'}
                  onClick={() => void handleToggleCalibration()}
                >
                  {phase === 'calibrating' ? (
                    <Square className="h-3 w-3" />
                  ) : (
                    <Activity className="h-3.5 w-3.5" />
                  )}
                  <span>{phase === 'calibrating' ? '停止校准' : '开始校准'}</span>
                </Button>
              </div>

              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <Volume2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>当前余弦相似度</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                      {liveMatch ? liveMatch.similarity.toFixed(2) : '—'}
                    </span>
                    {liveMatch && (
                      <Badge tone={liveMatched ? 'active' : 'accent'}>
                        {liveMatched ? '我' : '面试官'}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="relative mt-2.5 h-2 w-full rounded-full bg-[var(--bg-surface-hover)]">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-[120ms]',
                      liveMatched ? 'bg-[var(--status-active-text)]' : 'bg-[var(--accent)]'
                    )}
                    style={{ width: `${similarityPct}%` }}
                  />
                  <div
                    title={`判定阈值 ${profile.threshold.toFixed(2)}`}
                    className="absolute -top-0.5 h-3 w-0.5 rounded-full bg-[var(--text-primary)]"
                    style={{ left: `${thresholdPct}%` }}
                  />
                </div>

                {(phase === 'calibrating' || hasCalibrationSamples) && (
                  <CalibrationSamplingPanel
                    role={calibrationRole}
                    samples={calibrationSamples}
                    onRoleChange={handleCalibrationRoleChange}
                    onClearSamples={() => setCalibrationSamples(EMPTY_CALIBRATION_SAMPLES)}
                    onApplyThreshold={(threshold) =>
                      void handleApplyRecommendedThreshold(threshold)
                    }
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {localError && (
          <div className="rounded-md bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
            {localError}
          </div>
        )}

        {notice && (
          <div className="rounded-md bg-[var(--status-active-bg)] px-3 py-2 text-xs text-[var(--status-active-text)]">
            {notice}
          </div>
        )}
      </div>
    </section>
  )
}
