export const PHONE_MIC_FRAME_HEADER_BYTES = 12
export const PHONE_MIC_FRAME_MAGIC = [0x50, 0x43, 0x4d, 0x31] as const // 'PCM1'

const [MAGIC_0, MAGIC_1, MAGIC_2, MAGIC_3] = PHONE_MIC_FRAME_MAGIC
const UINT32_MODULO = 0x1_0000_0000

export interface DecodedPcmFrame {
  pcm: Uint8Array
  sampleSeq?: number
}

export function encodeSequencedPcmFrame(pcm: Uint8Array, sampleSeq: number): Uint8Array {
  const safeSeq = Number.isFinite(sampleSeq) && sampleSeq >= 0 ? Math.floor(sampleSeq) : 0
  const out = new Uint8Array(PHONE_MIC_FRAME_HEADER_BYTES + pcm.byteLength)
  out[0] = MAGIC_0
  out[1] = MAGIC_1
  out[2] = MAGIC_2
  out[3] = MAGIC_3
  const view = new DataView(out.buffer, out.byteOffset, PHONE_MIC_FRAME_HEADER_BYTES)
  view.setUint32(4, safeSeq >>> 0, true)
  view.setUint32(8, Math.floor(safeSeq / UINT32_MODULO) >>> 0, true)
  out.set(pcm, PHONE_MIC_FRAME_HEADER_BYTES)
  return out
}

export function decodeSequencedPcmFrame(frame: Uint8Array): DecodedPcmFrame {
  if (
    frame.byteLength >= PHONE_MIC_FRAME_HEADER_BYTES &&
    frame[0] === MAGIC_0 &&
    frame[1] === MAGIC_1 &&
    frame[2] === MAGIC_2 &&
    frame[3] === MAGIC_3 &&
    (frame.byteLength - PHONE_MIC_FRAME_HEADER_BYTES) % 2 === 0
  ) {
    const view = new DataView(frame.buffer, frame.byteOffset, PHONE_MIC_FRAME_HEADER_BYTES)
    const lo = view.getUint32(4, true)
    const hi = view.getUint32(8, true)
    return {
      pcm: frame.subarray(PHONE_MIC_FRAME_HEADER_BYTES),
      sampleSeq: hi * UINT32_MODULO + lo
    }
  }
  return { pcm: frame }
}
