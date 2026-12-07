export function formatSecretMask(mask: string): string {
  return mask.replace(/\*{2,}/g, '…')
}

export type TimeGroupKey = 'today' | 'last7days' | 'earlier'

export const TIME_GROUP_LABELS: Record<TimeGroupKey, string> = {
  today: '今天',
  last7days: '近 7 天',
  earlier: '更早'
}

const TIME_GROUP_ORDER: readonly TimeGroupKey[] = ['today', 'last7days', 'earlier']
const DAY_MS = 24 * 60 * 60 * 1000

export function getTimeGroupKey(iso: string, now: Date = new Date()): TimeGroupKey {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'earlier'
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const timestamp = date.getTime()
  if (timestamp >= startOfToday) return 'today'
  if (timestamp >= startOfToday - 6 * DAY_MS) return 'last7days'
  return 'earlier'
}

export interface TimeGroupBucket<T> {
  key: TimeGroupKey
  label: string
  items: T[]
}

export function groupByTimeBucket<T>(
  items: readonly T[],
  getIso: (item: T) => string,
  now: Date = new Date()
): TimeGroupBucket<T>[] {
  const buckets: Record<TimeGroupKey, T[]> = {
    today: [],
    last7days: [],
    earlier: []
  }

  for (const item of items) {
    const key = getTimeGroupKey(getIso(item), now)
    buckets[key].push(item)
  }

  const result: TimeGroupBucket<T>[] = []
  for (const key of TIME_GROUP_ORDER) {
    if (buckets[key].length > 0) {
      result.push({
        key,
        label: TIME_GROUP_LABELS[key],
        items: buckets[key]
      })
    }
  }
  return result
}
