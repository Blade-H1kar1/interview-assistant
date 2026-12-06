export function formatSecretMask(mask: string): string {
  return mask.replace(/\*{2,}/g, '…')
}
