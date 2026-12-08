import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { AsrProviderType } from '@shared/domain'

export const BUNDLED_SECRET_PLACEHOLDER = '内置配置'

export interface BundledLlmConfig {
  baseUrl?: string
  model?: string
  apiKey?: string
}

export interface BundledTencentAsrConfig {
  appId?: string
  secretId?: string
  secretKey?: string
  engineModelType?: string
}

export interface BundledDashscopeAsrConfig {
  model?: string
  apiKey?: string
  vocabularyId?: string
}

export interface BundledAsrConfig {
  provider?: AsrProviderType
  tencent?: BundledTencentAsrConfig
  dashscope?: BundledDashscopeAsrConfig
  hotwords?: string[]
}

export interface BundledShareConfig {
  llm?: BundledLlmConfig
  asr?: BundledAsrConfig
}

const PAYLOAD_VERSION = 1
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_MASK = Buffer.from('interview-assist-share-v1-mask!!', 'utf8')

function maskKeyMaterial(raw: Buffer): Buffer {
  const out = Buffer.alloc(raw.length)
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw[i] ^ KEY_MASK[i % KEY_MASK.length]
  }
  return out
}

export function encodeBundledSharePayload(config: BundledShareConfig): string {
  const key = randomBytes(KEY_BYTES)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plain = Buffer.from(JSON.stringify(config), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  const tag = cipher.getAuthTag()
  const maskedKey = maskKeyMaterial(key)
  return Buffer.concat([Buffer.from([PAYLOAD_VERSION]), iv, tag, maskedKey, ciphertext]).toString(
    'base64'
  )
}

export function decodeBundledSharePayload(
  payload: string | null | undefined
): BundledShareConfig | undefined {
  if (!payload || !payload.trim()) return undefined
  try {
    const buf = Buffer.from(payload.trim(), 'base64')
    const headerLen = 1 + IV_BYTES + TAG_BYTES + KEY_BYTES
    if (buf.length <= headerLen || buf[0] !== PAYLOAD_VERSION) {
      return undefined
    }
    let offset = 1
    const iv = buf.subarray(offset, offset + IV_BYTES)
    offset += IV_BYTES
    const tag = buf.subarray(offset, offset + TAG_BYTES)
    offset += TAG_BYTES
    const maskedKey = buf.subarray(offset, offset + KEY_BYTES)
    offset += KEY_BYTES
    const ciphertext = buf.subarray(offset)

    const key = maskKeyMaterial(maskedKey)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    const parsed = JSON.parse(plain) as unknown
    if (!parsed || typeof parsed !== 'object') return undefined
    return parsed as BundledShareConfig
  } catch {
    return undefined
  }
}
