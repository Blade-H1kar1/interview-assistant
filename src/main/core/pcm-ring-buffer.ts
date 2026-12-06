export interface PcmRingBufferOptions {
  sampleRate?: number
  bytesPerSample?: number
  maxDurationMs?: number
}

const DEFAULT_SAMPLE_RATE = 16_000
const DEFAULT_BYTES_PER_SAMPLE = 2
const DEFAULT_MAX_DURATION_MS = 30_000

/**
 * In-memory 16kHz / 16-bit / mono PCM ring buffer (default 30 seconds).
 * Raw audio stays strictly in memory and is never persisted to disk.
 */
export class PcmRingBuffer {
  private readonly sampleRate: number
  private readonly bytesPerSample: number
  private readonly bytesPerMs: number
  private readonly capacityBytes: number
  private readonly storage: Buffer
  private writeOffset = 0
  private totalWrittenBytes = 0

  constructor(options?: PcmRingBufferOptions) {
    this.sampleRate = options?.sampleRate ?? DEFAULT_SAMPLE_RATE
    this.bytesPerSample = options?.bytesPerSample ?? DEFAULT_BYTES_PER_SAMPLE
    const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS
    this.bytesPerMs = (this.sampleRate * this.bytesPerSample) / 1000
    this.capacityBytes = Math.floor(this.bytesPerMs * maxDurationMs)
    this.storage = Buffer.alloc(this.capacityBytes)
  }

  append(chunk: Buffer | Uint8Array): void {
    if (chunk.length === 0 || this.capacityBytes === 0) return

    const source = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)

    // If chunk alone exceeds capacity, write only the trailing capacityBytes
    // aligned so (writeOffset === totalWrittenBytes % capacityBytes) always holds.
    if (source.length >= this.capacityBytes) {
      const srcStart = source.length - this.capacityBytes
      const nextTotal = this.totalWrittenBytes + source.length
      const destStart = (nextTotal - this.capacityBytes) % this.capacityBytes
      const firstPart = this.capacityBytes - destStart
      source.copy(this.storage, destStart, srcStart, srcStart + firstPart)
      if (firstPart < this.capacityBytes) {
        source.copy(this.storage, 0, srcStart + firstPart, source.length)
      }
      this.totalWrittenBytes = nextTotal
      this.writeOffset = nextTotal % this.capacityBytes
      return
    }

    const firstPart = Math.min(source.length, this.capacityBytes - this.writeOffset)
    source.copy(this.storage, this.writeOffset, 0, firstPart)

    const remaining = source.length - firstPart
    if (remaining > 0) {
      source.copy(this.storage, 0, firstPart, source.length)
    }

    this.writeOffset = (this.writeOffset + source.length) % this.capacityBytes
    this.totalWrittenBytes += source.length
  }

  getTotalDurationMs(): number {
    return Math.floor(this.totalWrittenBytes / this.bytesPerMs)
  }

  getAvailableRangeMs(): { startMs: number; endMs: number } {
    const earliestByte = Math.max(0, this.totalWrittenBytes - this.capacityBytes)
    return {
      startMs: Math.ceil(earliestByte / this.bytesPerMs),
      endMs: Math.floor(this.totalWrittenBytes / this.bytesPerMs)
    }
  }

  sliceByMs(startMs: number, endMs: number): Buffer {
    if (endMs <= startMs || this.totalWrittenBytes === 0) {
      return Buffer.alloc(0)
    }

    const earliestByte = Math.max(0, this.totalWrittenBytes - this.capacityBytes)
    const rawStartByte = this.alignToSample(Math.max(0, Math.floor(startMs * this.bytesPerMs)))
    const rawEndByte = this.alignToSample(Math.max(0, Math.floor(endMs * this.bytesPerMs)))

    const clampedStart = Math.max(earliestByte, rawStartByte)
    const clampedEnd = Math.min(this.totalWrittenBytes, rawEndByte)
    if (clampedEnd <= clampedStart) {
      return Buffer.alloc(0)
    }

    const length = clampedEnd - clampedStart
    const output = Buffer.allocUnsafe(length)
    const startPos = clampedStart % this.capacityBytes
    const firstPart = Math.min(length, this.capacityBytes - startPos)

    this.storage.copy(output, 0, startPos, startPos + firstPart)
    if (firstPart < length) {
      this.storage.copy(output, firstPart, 0, length - firstPart)
    }

    return output
  }

  clear(): void {
    this.writeOffset = 0
    this.totalWrittenBytes = 0
  }

  private alignToSample(byteOffset: number): number {
    return byteOffset - (byteOffset % this.bytesPerSample)
  }
}
