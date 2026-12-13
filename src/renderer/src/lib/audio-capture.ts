import { computePcm16RmsLevel } from '@shared/audio-level'
import {
  isPhoneMicDeviceId,
  resolveDesiredAudioChannels,
  type AudioChannel,
  type CaptureMode
} from '@shared/domain'

const LEVEL_EMIT_INTERVAL_MS = 100
const SELF_CHECK_DETECT_THRESHOLD = 0.05

export interface AudioLevels {
  system: number
  mic: number
}

export interface AudioSelfCheckChannelResult {
  status: 'detected' | 'silent' | 'error'
  peakLevel: number
  message: string
}

export interface AudioSelfCheckResult {
  system?: AudioSelfCheckChannelResult
  mic: AudioSelfCheckChannelResult
}

export interface RunAudioSelfCheckOptions {
  captureMode: CaptureMode
  micDeviceId?: string
  durationMs?: number
  signal?: AbortSignal
  onLevel?: (levels: AudioLevels) => void
}

const WORKLET_PROCESSOR_NAME = 'pcm16k-resampler'

const WORKLET_CODE = `
class Pcm16kResamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.targetRate = 16000
    this.chunkSamples = 640 // 40ms @ 16kHz for lower streaming latency
    this.ratio = sampleRate / this.targetRate
    this.phase = 0
    this.outBuffer = new Int16Array(this.chunkSamples)
    this.outIndex = 0
    this.totalSamples = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || !input[0] || input[0].length === 0) {
      return true
    }

    const mono = input[0]
    const len = mono.length

    while (this.phase < len) {
      const idx = Math.floor(this.phase)
      const frac = this.phase - idx
      const s0 = mono[idx]
      const s1 = idx + 1 < len ? mono[idx + 1] : s0
      const interpolated = s0 + (s1 - s0) * frac
      const clamped = Math.max(-1, Math.min(1, interpolated))
      this.outBuffer[this.outIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff

      if (this.outIndex >= this.chunkSamples) {
        const copy = new Int16Array(this.outBuffer)
        const sampleSeq = this.totalSamples
        this.totalSamples += this.chunkSamples
        this.port.postMessage({ pcm: copy.buffer, sampleSeq }, [copy.buffer])
        this.outIndex = 0
      }

      this.phase += this.ratio
    }

    this.phase -= len
    return true
  }
}
registerProcessor('${WORKLET_PROCESSOR_NAME}', Pcm16kResamplerProcessor)
`

export interface AudioInputDeviceOption {
  deviceId: string
  label: string
}

export async function listAudioInputDevices(
  requestPermissionIfNeeded = false
): Promise<AudioInputDeviceOption[]> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return []
  }

  let devices = await navigator.mediaDevices.enumerateDevices()
  let inputs = devices.filter((d) => d.kind === 'audioinput')

  const hasHiddenLabels = inputs.length > 0 && inputs.every((d) => !d.label)
  if (requestPermissionIfNeeded && hasHiddenLabels && navigator.mediaDevices.getUserMedia) {
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      for (const track of tempStream.getTracks()) {
        track.stop()
      }
      devices = await navigator.mediaDevices.enumerateDevices()
      inputs = devices.filter((d) => d.kind === 'audioinput')
    } catch {
      // User denied or no mic available; return whatever metadata we have
    }
  }

  const seen = new Set<string>()
  const options: AudioInputDeviceOption[] = []
  let unnamedIndex = 1

  for (const device of inputs) {
    if (!device.deviceId || device.deviceId === 'default' || device.deviceId === 'communications') {
      continue
    }
    if (seen.has(device.deviceId)) continue
    seen.add(device.deviceId)
    options.push({
      deviceId: device.deviceId,
      label: device.label.trim() || `麦克风设备 ${unnamedIndex++}`
    })
  }

  return options
}

interface ActiveChannelPipeline {
  stream: MediaStream
  context: AudioContext
  source: MediaStreamAudioSourceNode
  workletNode: AudioWorkletNode
  muteGain: GainNode
}

async function startChannelPipeline(
  channel: AudioChannel,
  onPcm: (channel: AudioChannel, pcmBytes: Uint8Array, sampleSeq?: number) => void,
  micDeviceId?: string,
  disableMicProcessing = false
): Promise<ActiveChannelPipeline> {
  const micConstraints: MediaTrackConstraints = {
    echoCancellation: !disableMicProcessing,
    noiseSuppression: !disableMicProcessing,
    autoGainControl: !disableMicProcessing,
    channelCount: 1,
    ...(micDeviceId ? { deviceId: { ideal: micDeviceId } } : {})
  }

  const stream =
    channel === 'system'
      ? await captureSystemLoopbackStream()
      : await navigator.mediaDevices.getUserMedia({
          audio: micConstraints,
          video: false
        })

  const context = new AudioContext()
  const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' })
  const moduleUrl = URL.createObjectURL(blob)
  try {
    await context.audioWorklet.addModule(moduleUrl)
  } finally {
    URL.revokeObjectURL(moduleUrl)
  }

  const source = context.createMediaStreamSource(stream)
  const workletNode = new AudioWorkletNode(context, WORKLET_PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1
  })
  const muteGain = context.createGain()
  muteGain.gain.value = 0

  workletNode.port.onmessage = (
    event: MessageEvent<ArrayBuffer | { pcm?: ArrayBuffer; sampleSeq?: number }>
  ) => {
    const data = event.data
    if (data instanceof ArrayBuffer) {
      if (data.byteLength > 0) onPcm(channel, new Uint8Array(data))
      return
    }
    if (data?.pcm && data.pcm.byteLength > 0) {
      onPcm(channel, new Uint8Array(data.pcm), data.sampleSeq)
    }
  }

  source.connect(workletNode)
  workletNode.connect(muteGain)
  muteGain.connect(context.destination)

  if (context.state === 'suspended') {
    await context.resume()
  }

  return { stream, context, source, workletNode, muteGain }
}

async function captureSystemLoopbackStream(): Promise<MediaStream> {
  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: true
  })

  // Discard video tracks immediately; we only need Windows system loopback audio
  for (const videoTrack of displayStream.getVideoTracks()) {
    videoTrack.stop()
    displayStream.removeTrack(videoTrack)
  }

  if (displayStream.getAudioTracks().length === 0) {
    throw new Error('未能捕获系统音频环回，请检查 Windows 音频输出设备')
  }

  return displayStream
}

function stopChannelPipeline(pipeline: ActiveChannelPipeline): void {
  pipeline.workletNode.port.onmessage = null
  try {
    pipeline.source.disconnect()
    pipeline.workletNode.disconnect()
    pipeline.muteGain.disconnect()
  } catch {
    // ignore disconnect errors
  }
  for (const track of pipeline.stream.getTracks()) {
    track.stop()
  }
  void pipeline.context.close().catch(() => {})
}

export class RendererAudioCaptureController {
  private readonly pipelines = new Map<AudioChannel, ActiveChannelPipeline>()
  private activeMicDeviceId = ''
  private activeMicProcessingDisabled: boolean | null = null
  private unsubscribePhoneMic: (() => void) | null = null
  private syncQueue: Promise<void> = Promise.resolve()
  private levels: AudioLevels = { system: 0, mic: 0 }
  private lastLevelEmitAt = 0
  private onLevelCallback: ((levels: AudioLevels) => void) | null = null

  private stopPhoneMicLevelSubscription(): void {
    if (!this.unsubscribePhoneMic) return
    this.unsubscribePhoneMic()
    this.unsubscribePhoneMic = null
  }

  private ensurePhoneMicLevelSubscription(): void {
    if (this.unsubscribePhoneMic || !window.interviewAssist?.onPhoneMicEvent) {
      return
    }
    this.unsubscribePhoneMic = window.interviewAssist.onPhoneMicEvent((event) => {
      if (event.type === 'level') {
        this.levels.mic = event.level
        this.emitLevels(false)
      } else if (event.type === 'status') {
        this.levels.mic =
          event.status.clientStreaming && !event.status.clientMuted ? event.status.level : 0
        this.emitLevels(true)
      }
    })
    void window.interviewAssist
      .getPhoneMicStatus()
      .then((status) => {
        if (!this.unsubscribePhoneMic) return
        this.levels.mic = status.clientStreaming && !status.clientMuted ? status.level : 0
        this.emitLevels(true)
      })
      .catch(() => {})
  }

  sync(
    active: boolean,
    captureMode: CaptureMode,
    transcribeMyVoice: boolean,
    onPcm: (channel: AudioChannel, pcmBytes: Uint8Array, sampleSeq?: number) => void,
    micDeviceId = '',
    onLevel?: (levels: AudioLevels) => void
  ): Promise<void> {
    this.onLevelCallback = onLevel ?? null
    const task = this.syncQueue.then(() =>
      this.applySync(active, captureMode, transcribeMyVoice, onPcm, micDeviceId)
    )
    this.syncQueue = task.catch(() => {})
    return task
  }

  private emitLevels(force = false): void {
    if (!this.onLevelCallback) return
    const now = performance.now()
    if (!force && now - this.lastLevelEmitAt < LEVEL_EMIT_INTERVAL_MS) {
      return
    }
    this.lastLevelEmitAt = now
    this.onLevelCallback({ ...this.levels })
  }

  private async applySync(
    active: boolean,
    captureMode: CaptureMode,
    transcribeMyVoice: boolean,
    onPcm: (channel: AudioChannel, pcmBytes: Uint8Array, sampleSeq?: number) => void,
    micDeviceId: string
  ): Promise<void> {
    if (!active) {
      this.stopAll()
      return
    }

    const requiredChannels = new Set(resolveDesiredAudioChannels(captureMode, transcribeMyVoice))
    // In dual mode, always monitor local mic PCM for millisecond Barge-in detection (no extra cloud ASR cost)
    const desired =
      captureMode === 'dual' ? new Set<AudioChannel>(['system', 'mic']) : requiredChannels
    const disableMicProcessing = false
    const usePhoneMic = desired.has('mic') && isPhoneMicDeviceId(micDeviceId)

    const handlePcm = (channel: AudioChannel, pcmBytes: Uint8Array, sampleSeq?: number): void => {
      this.levels[channel] = computePcm16RmsLevel(pcmBytes)
      this.emitLevels(false)
      onPcm(channel, pcmBytes, sampleSeq)
    }

    if (usePhoneMic) {
      if (this.pipelines.has('mic')) {
        const existingMic = this.pipelines.get('mic')!
        this.pipelines.delete('mic')
        stopChannelPipeline(existingMic)
        this.activeMicProcessingDisabled = null
        this.levels.mic = 0
        this.emitLevels(true)
      }
      this.activeMicDeviceId = micDeviceId
      this.ensurePhoneMicLevelSubscription()
    } else {
      this.stopPhoneMicLevelSubscription()
      // Restart mic pipeline if selected device or processing mode changed while capturing
      if (
        desired.has('mic') &&
        this.pipelines.has('mic') &&
        (this.activeMicDeviceId !== micDeviceId ||
          this.activeMicProcessingDisabled !== disableMicProcessing)
      ) {
        const existingMic = this.pipelines.get('mic')!
        this.pipelines.delete('mic')
        stopChannelPipeline(existingMic)
        this.activeMicProcessingDisabled = null
        this.levels.mic = 0
        this.emitLevels(true)
      }
    }

    for (const [channel, pipeline] of Array.from(this.pipelines.entries())) {
      if (!desired.has(channel)) {
        this.pipelines.delete(channel)
        stopChannelPipeline(pipeline)
        this.levels[channel] = 0
        if (channel === 'mic') {
          this.activeMicProcessingDisabled = null
        }
        this.emitLevels(true)
      }
    }

    for (const channel of desired) {
      if (channel === 'mic' && usePhoneMic) {
        continue
      }
      if (!this.pipelines.has(channel)) {
        try {
          const pipeline = await startChannelPipeline(
            channel,
            handlePcm,
            micDeviceId,
            channel === 'mic' ? disableMicProcessing : false
          )
          this.pipelines.set(channel, pipeline)
          if (channel === 'mic') {
            this.activeMicDeviceId = micDeviceId
            this.activeMicProcessingDisabled = disableMicProcessing
          }
        } catch (err) {
          if (requiredChannels.has(channel)) {
            throw err
          }
          // Best-effort local mic monitor for dual-mode Barge-in; do not fail system capture if mic is unavailable
        }
      }
    }
  }

  stopAll(): void {
    this.stopPhoneMicLevelSubscription()
    for (const pipeline of this.pipelines.values()) {
      stopChannelPipeline(pipeline)
    }
    this.pipelines.clear()
    this.activeMicDeviceId = ''
    this.activeMicProcessingDisabled = null
    this.levels = { system: 0, mic: 0 }
    this.lastLevelEmitAt = 0
    this.emitLevels(true)
  }
}

export const rendererAudioCapture = new RendererAudioCaptureController()

/**
 * Runs a lightweight local-only audio self-check without connecting to cloud ASR.
 * Opens local system loopback (when `captureMode === 'dual'`) and microphone streams,
 * reports throttled real-time levels for `durationMs` (default 3000ms) or until aborted,
 * and cleanly closes all tracks and AudioContexts before returning per-channel status.
 */
export async function runAudioSelfCheck(
  options: RunAudioSelfCheckOptions
): Promise<AudioSelfCheckResult> {
  const durationMs = options.durationMs ?? 3000
  const channels: AudioChannel[] = options.captureMode === 'dual' ? ['system', 'mic'] : ['mic']
  const usePhoneMic = isPhoneMicDeviceId(options.micDeviceId)
  const pipelines: ActiveChannelPipeline[] = []
  const phoneMicState: { unsubscribe: (() => void) | null; active: boolean } = {
    unsubscribe: null,
    active: false
  }
  const levels: AudioLevels = { system: 0, mic: 0 }
  const peaks: Record<AudioChannel, number> = { system: 0, mic: 0 }
  const errors: Partial<Record<AudioChannel, string>> = {}
  let lastEmitAt = 0

  const emitLevels = (force = false): void => {
    if (!options.onLevel) return
    const now = performance.now()
    if (!force && now - lastEmitAt < LEVEL_EMIT_INTERVAL_MS) {
      return
    }
    lastEmitAt = now
    options.onLevel({ ...levels })
  }

  try {
    await Promise.all(
      channels.map(async (channel) => {
        if (channel === 'mic' && usePhoneMic) {
          try {
            const phoneStatus = await window.interviewAssist?.getPhoneMicStatus()
            if (!phoneStatus || !phoneStatus.clientConnected || !phoneStatus.clientStreaming) {
              errors.mic = '手机麦克风未连接或未开始收音，请先扫码并在手机端点击「开始收音」'
              return
            }
            if (options.signal?.aborted) {
              return
            }
            const initialLevel = phoneStatus.clientMuted ? 0 : phoneStatus.level
            levels.mic = initialLevel
            if (initialLevel > peaks.mic) {
              peaks.mic = initialLevel
            }
            emitLevels(true)
            if (window.interviewAssist?.onPhoneMicEvent) {
              phoneMicState.unsubscribe = window.interviewAssist.onPhoneMicEvent((event) => {
                if (event.type === 'level') {
                  levels.mic = event.level
                  if (event.level > peaks.mic) {
                    peaks.mic = event.level
                  }
                  emitLevels(false)
                } else if (event.type === 'status') {
                  const lv =
                    event.status.clientStreaming && !event.status.clientMuted
                      ? event.status.level
                      : 0
                  levels.mic = lv
                  if (lv > peaks.mic) {
                    peaks.mic = lv
                  }
                  emitLevels(false)
                }
              })
            }
            phoneMicState.active = true
          } catch (err) {
            errors.mic =
              err instanceof Error
                ? err.message
                : '手机麦克风未连接或未开始收音，请先扫码并在手机端点击「开始收音」'
          }
          return
        }

        try {
          const pipeline = await startChannelPipeline(
            channel,
            (ch, pcmBytes) => {
              const level = computePcm16RmsLevel(pcmBytes)
              levels[ch] = level
              if (level > peaks[ch]) {
                peaks[ch] = level
              }
              emitLevels(false)
            },
            options.micDeviceId,
            false
          )
          if (options.signal?.aborted) {
            stopChannelPipeline(pipeline)
            return
          }
          pipelines.push(pipeline)
        } catch (err) {
          errors[channel] =
            err instanceof Error ? err.message : channel === 'system' ? '无法捕获系统音频' : '无法打开麦克风'
        }
      })
    )

    if ((pipelines.length > 0 || phoneMicState.active) && !options.signal?.aborted) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          options.signal?.removeEventListener('abort', onAbort)
          resolve()
        }, durationMs)

        const onAbort = (): void => {
          window.clearTimeout(timer)
          resolve()
        }

        if (options.signal) {
          if (options.signal.aborted) {
            onAbort()
          } else {
            options.signal.addEventListener('abort', onAbort, { once: true })
          }
        }
      })
    }
  } finally {
    phoneMicState.unsubscribe?.()
    phoneMicState.unsubscribe = null
    for (const pipeline of pipelines) {
      stopChannelPipeline(pipeline)
    }
    levels.system = 0
    levels.mic = 0
    emitLevels(true)
  }

  const buildChannelResult = (channel: AudioChannel): AudioSelfCheckChannelResult => {
    const errorMessage = errors[channel]
    if (errorMessage) {
      return {
        status: 'error',
        peakLevel: 0,
        message: errorMessage
      }
    }
    const peak = peaks[channel]
    if (peak >= SELF_CHECK_DETECT_THRESHOLD) {
      return {
        status: 'detected',
        peakLevel: peak,
        message: '已检测到声音'
      }
    }
    return {
      status: 'silent',
      peakLevel: peak,
      message: '未检测到声音'
    }
  }

  return {
    ...(options.captureMode === 'dual' ? { system: buildChannelResult('system') } : {}),
    mic: buildChannelResult('mic')
  }
}

/**
 * Starts a standalone 16kHz / 16-bit / mono microphone PCM capture stream
 * (used by voiceprint enrollment and live similarity calibration in Settings).
 * Returns a cleanup callback that stops all tracks and closes the AudioContext.
 */
export async function startMicPcmCapture(
  onPcm: (pcmBytes: Uint8Array) => void,
  micDeviceId = ''
): Promise<() => void> {
  if (isPhoneMicDeviceId(micDeviceId)) {
    const status = await window.interviewAssist?.getPhoneMicStatus()
    if (!status || !status.clientConnected || !status.clientStreaming) {
      throw new Error('手机麦克风未连接或未开始收音，请先在手机端点击「开始收音」')
    }
    window.interviewAssist.setPhoneMicPcmMirror(true)
    const unsubscribe = window.interviewAssist.onPhoneMicPcm(onPcm)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      unsubscribe()
      window.interviewAssist?.setPhoneMicPcmMirror(false)
    }
  }

  const pipeline = await startChannelPipeline(
    'mic',
    (_channel, pcmBytes) => onPcm(pcmBytes),
    micDeviceId,
    false
  )
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    stopChannelPipeline(pipeline)
  }
}

/**
 * Decodes a user-selected audio file (WAV, MP3, M4A, OGG, FLAC, WebM, etc.)
 * into 16kHz / 16-bit signed LE / mono PCM bytes using Chromium's Web Audio decoder.
 */
export async function decodeAudioFileToPcm16k(
  file: File
): Promise<{ pcm: Uint8Array; durationMs: number }> {
  const arrayBuffer = await file.arrayBuffer()
  const decodeCtx = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0))
  } catch {
    throw new Error('无法解码该音频文件，请改用 WAV、MP3、M4A、OGG 或 FLAC 格式')
  } finally {
    void decodeCtx.close().catch(() => {})
  }

  const targetRate = 16000
  const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate))
  const offline = new OfflineAudioContext(1, targetLength, targetRate)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start(0)

  const rendered = await offline.startRendering()
  const mono = rendered.getChannelData(0)
  const int16 = new Int16Array(mono.length)
  for (let i = 0; i < mono.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, mono[i]))
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
  }

  return {
    pcm: new Uint8Array(int16.buffer),
    durationMs: Math.round(decoded.duration * 1000)
  }
}
