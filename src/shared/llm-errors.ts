export const VISION_UNSUPPORTED_PATTERNS = [
  /image_url/i,
  /multimodal/i,
  /vision/i,
  /does not support image/i,
  /not support(?:ed)?.*image/i,
  /image.*not support/i,
  /invalid.*content.*type/i,
  /unknown variant.*image/i,
  /untagged enum/i,
  /deserialize.*content/i,
  /content must be a string/i,
  /expected.*string.*content/i,
  /不支持图片/,
  /不支持多模态/,
  /不支持视觉/
]

export function isVisionUnsupportedMessage(message: string): boolean {
  return VISION_UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(message))
}

export function isVisionUnsupportedError(err: unknown): boolean {
  if (err instanceof Error) {
    return isVisionUnsupportedMessage(err.message)
  }
  if (typeof err === 'string') {
    return isVisionUnsupportedMessage(err)
  }
  return false
}
