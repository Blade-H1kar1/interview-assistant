import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif'
}

const EXT_TO_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

export interface ParsedImageDataUrl {
  mimeType: string
  extension: string
  buffer: Buffer
}

export function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed)
  if (!match) {
    throw new Error('图片格式无效，仅支持 PNG、JPEG、WebP 或 GIF 图片')
  }
  const mimeType = match[1].toLowerCase()
  const extension = ALLOWED_IMAGE_MIME_TO_EXT[mimeType]
  if (!extension) {
    throw new Error(`不支持的图片格式：${mimeType}`)
  }
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
  if (buffer.length === 0) {
    throw new Error('图片内容为空')
  }
  return { mimeType, extension, buffer }
}

export function persistSessionImage(params: {
  attachmentsRootDir: string | null
  sessionId: string
  recordId: string
  dataUrl: string
}): string | null {
  if (!params.attachmentsRootDir) return null
  const parsed = parseImageDataUrl(params.dataUrl)
  const sessionDir = join(params.attachmentsRootDir, params.sessionId)
  mkdirSync(sessionDir, { recursive: true })
  const filePath = join(sessionDir, `${params.recordId}${parsed.extension}`)
  writeFileSync(filePath, parsed.buffer)
  return filePath
}

function resolveSafeAttachmentPath(attachmentsRootDir: string, targetPath: string): string | null {
  if (!targetPath.trim()) return null
  const resolvedRoot = resolve(attachmentsRootDir)
  const resolvedTarget = resolve(targetPath)
  const rel = relative(resolvedRoot, resolvedTarget)
  if (rel.startsWith('..') || rel === '' || rel.includes(':')) {
    return null
  }
  return resolvedTarget
}

export function readSessionImageDataUrl(
  attachmentsRootDir: string | null,
  imagePath: string
): string | null {
  if (!attachmentsRootDir) return null
  const safeTarget = resolveSafeAttachmentPath(attachmentsRootDir, imagePath)
  if (!safeTarget || !existsSync(safeTarget)) {
    return null
  }
  const ext = extname(safeTarget).toLowerCase()
  const mimeType = EXT_TO_IMAGE_MIME[ext] ?? 'image/png'
  const buffer = readFileSync(safeTarget)
  return `data:${mimeType};base64,${buffer.toString('base64')}`
}

export function deleteSessionImageFile(
  attachmentsRootDir: string | null,
  imagePath: string | null
): void {
  if (!attachmentsRootDir || !imagePath) return
  const safeTarget = resolveSafeAttachmentPath(attachmentsRootDir, imagePath)
  if (safeTarget) {
    rmSync(safeTarget, { force: true })
  }
}

export function cleanupSessionAttachments(params: {
  attachmentsRootDir: string | null
  sessionId: string
  imagePaths: string[]
}): void {
  if (!params.attachmentsRootDir) return
  for (const filePath of params.imagePaths) {
    const safeTarget = resolveSafeAttachmentPath(params.attachmentsRootDir, filePath)
    if (safeTarget) {
      rmSync(safeTarget, { force: true })
    }
  }
  const sessionDir = join(params.attachmentsRootDir, params.sessionId)
  rmSync(sessionDir, { recursive: true, force: true })
}
