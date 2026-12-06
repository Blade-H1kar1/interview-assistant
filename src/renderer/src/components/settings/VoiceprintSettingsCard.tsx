import * as React from 'react'
import {
  Activity,
  Download,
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
  VOICEPRINT_ENROLL_MIN_MS,
  VOICEPRINT_ENROLL_TARGET_MS,
  VOICEPRINT_MIN_SEGMENT_MS,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary
} from '@shared/domain'
import { startMicPcmCapture } from '@renderer/lib/audio-capture'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Slider } from '@renderer/components/ui/slider'
import { cn } from '@renderer/lib/cn'

const CALIBRATION_WINDOW_BYTES = Math.floor(1600 * VOICEPRINT_PCM_BYTES_PER_MS)
const CALIBRATION_MIN_BYTES = Math.floor(VOICEPRINT_MIN_SEGMENT_MS * VOICEPRINT_PCM_BYTES_PER_MS)
const CALIBRATION_INTERVAL_MS = 500

const ENROLLMENT_PROMPT =
  '你好，我是一名软件工程师，平时负责核心系统的架构设计与性能优化，很高兴今天能参加这场技术面试，希望和大家深入交流项目实践。'

type CapturePhase = 'idle' | 'enrolling' | 'submitting' | 'calibrating'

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
        <span>已录入</span>
      </Badge>
    )
  }
  return (
    <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
      未录入
    </Badge>
  )
}

interface EnrollmentActionsProps {
  phase: CapturePhase
  enrolled: boolean
  modelReady: boolean
  canFinishEarly: boolean
  onStart: () => void
  onFinish: () => void
  onCancel: () => void
  onDelete: () => void
}

function EnrollmentActions({
  phase,
  enrolled,
  modelReady,
  canFinishEarly,
  onStart,
  onFinish,
  onCancel,
  onDelete
}: EnrollmentActionsProps): React.JSX.Element {
  if (phase === 'enrolling') {
    return (
      <>
        <Button type="button" variant="primary" size="sm" disabled={!canFinishEarly} onClick={onFinish}>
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
  const startLabel = isSubmitting ? '提取中…' : enrolled ? '重新录入' : '开始录入'

  return (
    <>
      <Button
        type="button"
        variant={enrolled ? 'ghost' : 'primary'}
        size="sm"
        disabled={!modelReady || phase !== 'idle'}
        onClick={onStart}
      >
        {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
        <span>{startLabel}</span>
      </Button>

      {enrolled && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isSubmitting}
          onClick={onDelete}
          className="text-[var(--danger)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>删除模板</span>
        </Button>
      )}
    </>
  )
}

interface VoiceprintSettingsCardProps {
  profile: VoiceprintProfileSummary
  micDeviceId: string
  onEnroll: (pcmData: Uint8Array) => Promise<VoiceprintProfileSummary>
  onDelete: () => Promise<VoiceprintProfileSummary>
  onUpdateThreshold: (threshold: number) => Promise<VoiceprintProfileSummary>
  onVerify: (pcmData: Uint8Array) => Promise<VoiceprintMatchResult>
  onImportModel: () => Promise<VoiceprintProfileSummary | null>
  onDownloadModel: () => Promise<VoiceprintProfileSummary>
}

export function VoiceprintSettingsCard({
  profile,
  micDeviceId,
  onEnroll,
  onDelete,
  onUpdateThreshold,
  onVerify,
  onImportModel,
  onDownloadModel
}: VoiceprintSettingsCardProps): React.JSX.Element {
  const [phase, setPhase] = React.useState<CapturePhase>('idle')
  const [enrollElapsedMs, setEnrollElapsedMs] = React.useState(0)
  const [liveMatch, setLiveMatch] = React.useState<VoiceprintMatchResult | null>(null)
  const [modelBusy, setModelBusy] = React.useState<'download' | 'import' | null>(null)
  const [localError, setLocalError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)

  const phaseRef = React.useRef<CapturePhase>('idle')
  const stopMicRef = React.useRef<(() => void) | null>(null)
  const enrollChunksRef = React.useRef<Uint8Array[]>([])
  const enrollBytesRef = React.useRef(0)

  const calibChunksRef = React.useRef<Uint8Array[]>([])
  const calibBytesRef = React.useRef(0)
  const calibTimerRef = React.useRef<number | null>(null)
  const calibInFlightRef = React.useRef(false)

  const setCapturePhase = React.useCallback((next: CapturePhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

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
      await onEnroll(merged)
      setNotice('个人声纹模板已录入并保存')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '声纹录入失败，请重试')
    } finally {
      setCapturePhase('idle')
      setEnrollElapsedMs(0)
    }
  }, [onEnroll, setCapturePhase])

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
        if (ms >= VOICEPRINT_ENROLL_TARGET_MS) {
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
            setLiveMatch(result)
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

  async function handleDeleteProfile(): Promise<void> {
    stopActiveCapture()
    setLocalError(null)
    setNotice(null)
    setLiveMatch(null)
    try {
      await onDelete()
      setNotice('已清除个人声纹模板')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '删除声纹模板失败')
    }
  }

  async function handleDownloadModel(): Promise<void> {
    setModelBusy('download')
    setLocalError(null)
    setNotice(null)
    try {
      await onDownloadModel()
      setNotice('声纹模型下载完成，可开始录入')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '模型下载失败')
    } finally {
      setModelBusy(null)
    }
  }

  async function handleImportModel(): Promise<void> {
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

  const modelReady = profile.modelStatus === 'ready'
  const enrollProgressPct = Math.min(100, Math.round((enrollElapsedMs / VOICEPRINT_ENROLL_TARGET_MS) * 100))
  const canFinishEarly = enrollElapsedMs >= VOICEPRINT_ENROLL_MIN_MS
  const similarityPct = liveMatch ? Math.max(0, Math.min(100, Math.round(liveMatch.similarity * 100))) : 0
  const thresholdPct = Math.round(profile.threshold * 100)
  const liveMatched = liveMatch !== null && liveMatch.similarity >= profile.threshold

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

      {/* Model Readiness Strip */}
      {!modelReady && (
        <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {profile.modelStatus === 'missing'
              ? '需先准备本地声纹模型（3D-Speaker CAM++，约 28 MB）'
              : '本地声纹推理引擎不可用'}
          </div>
          {profile.modelError && (
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{profile.modelError}</p>
          )}
          {profile.modelStatus === 'missing' && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={modelBusy !== null}
                onClick={() => void handleDownloadModel()}
              >
                {modelBusy === 'download' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>{modelBusy === 'download' ? '下载中…' : '下载模型'}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={modelBusy !== null}
                onClick={() => void handleImportModel()}
              >
                {modelBusy === 'import' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" />
                )}
                <span>导入模型</span>
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Enrollment Block */}
      <div className="mt-5 space-y-4">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">
              朗读提示语（8–10 秒）
            </span>
            {phase === 'enrolling' && (
              <span className="font-mono text-xs font-medium tabular-nums text-[var(--accent)]">
                {(enrollElapsedMs / 1000).toFixed(1)}s / {(VOICEPRINT_ENROLL_TARGET_MS / 1000).toFixed(0)}s
              </span>
            )}
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-primary)]">
            {ENROLLMENT_PROMPT}
          </p>

          {phase === 'enrolling' && (
            <div className="mt-3">
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-[120ms]"
                  style={{ width: `${enrollProgressPct}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-[var(--text-muted)]">
                <span>{canFinishEarly ? '已满 8 秒，可提前完成或等待自动结束' : '请保持自然音量持续朗读…'}</span>
                <span className="tabular-nums">{enrollProgressPct}%</span>
              </div>
            </div>
          )}

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <EnrollmentActions
              phase={phase}
              enrolled={profile.enrolled}
              modelReady={modelReady}
              canFinishEarly={canFinishEarly}
              onStart={() => void handleStartEnrollment()}
              onFinish={() => void finishEnrollment()}
              onCancel={handleCancelEnrollment}
              onDelete={() => void handleDeleteProfile()}
            />
          </div>
        </div>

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
