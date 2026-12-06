import {
  resolveDesiredAudioChannels,
  type AudioChannel,
  type CaptureMode
} from '@shared/domain'

const WORKLET_PROCESSOR_NAME = 'pcm16k-resampler'

const WORKLET_CODE = `
class Pcm16kResamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.targetRate = 16000
    this.chunkSamples = 1600 // 100ms @ 16kHz
    this.ratio = sampleRate / this.targetRate
    this.phase = 0
    this.outBuffer = new Int16Array(this.chunkSamples)
    this.outIndex = 0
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
        this.port.postMessage(copy.buffer, [copy.buffer])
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
  onPcm: (channel: AudioChannel, pcmBytes: Uint8Array) => void,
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

  workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (event.data && event.data.byteLength > 0) {
      onPcm(channel, new Uint8Array(event.data))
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
  private syncQueue: Promise<void> = Promise.resolve()

  sync(
    active: boolean,
    captureMode: CaptureMode,
    transcribeMyVoice: boolean,
    onPcm: (channel: AudioChannel, pcmBytes: Uint8Array) => void,
    micDeviceId = ''
  ): Promise<void> {
    const task = this.syncQueue.then(() =>
      this.applySync(active, captureMode, transcribeMyVoice, onPcm, micDeviceId)
    )
    this.syncQueue = task.catch(() => {})
    return task
  }

  private async applySync(
    active: boolean,
    captureMode: CaptureMode,
    transcribeMyVoice: boolean,
    onPcm: (channel: AudioChannel, pcmBytes: Uint8Array) => void,
    micDeviceId: string
  ): Promise<void> {
    if (!active) {
      this.stopAll()
      return
    }

    const desired = new Set(resolveDesiredAudioChannels(captureMode, transcribeMyVoice))
    const disableMicProcessing = captureMode === 'mic'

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
    }

    for (const [channel, pipeline] of Array.from(this.pipelines.entries())) {
      if (!desired.has(channel)) {
        this.pipelines.delete(channel)
        stopChannelPipeline(pipeline)
        if (channel === 'mic') {
          this.activeMicProcessingDisabled = null
        }
      }
    }

    for (const channel of desired) {
      if (!this.pipelines.has(channel)) {
        const pipeline = await startChannelPipeline(
          channel,
          onPcm,
          micDeviceId,
          channel === 'mic' ? disableMicProcessing : false
        )
        this.pipelines.set(channel, pipeline)
        if (channel === 'mic') {
          this.activeMicDeviceId = micDeviceId
          this.activeMicProcessingDisabled = disableMicProcessing
        }
      }
    }
  }

  stopAll(): void {
    for (const pipeline of this.pipelines.values()) {
      stopChannelPipeline(pipeline)
    }
    this.pipelines.clear()
    this.activeMicDeviceId = ''
    this.activeMicProcessingDisabled = null
  }
}

export const rendererAudioCapture = new RendererAudioCaptureController()

/**
 * Starts a standalone 16kHz / 16-bit / mono microphone PCM capture stream
 * (used by voiceprint enrollment and live similarity calibration in Settings).
 * Returns a cleanup callback that stops all tracks and closes the AudioContext.
 */
export async function startMicPcmCapture(
  onPcm: (pcmBytes: Uint8Array) => void,
  micDeviceId = ''
): Promise<() => void> {
  const pipeline = await startChannelPipeline(
    'mic',
    (_channel, pcmBytes) => onPcm(pcmBytes),
    micDeviceId,
    true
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
