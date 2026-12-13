import type { LabDiagnosis, LabEvent, LabFalseAnswer, LabMissedTurn, LabQaCounts } from '@shared/replay-lab'
import { calculateNormalizedSimilarity, levenshteinDistance, normalizeEchoText } from '../core/echo-dedup'

interface ExpectedTurn {
  start: number
  end: number
  text: string
}

function expectedTurns(reference: LabEvent[]): ExpectedTurn[] {
  const turns: ExpectedTurn[] = []
  let continuing = false
  for (const row of reference) {
    if (row.speaker !== 'interviewer' || row.text.includes('今天就聊到这里')) {
      continuing = false
      continue
    }
    if (continuing) {
      const current = turns[turns.length - 1]
      current.text += row.text
      current.end = Math.max(current.end, row.end)
    } else {
      turns.push({ start: row.start, end: row.end, text: row.text })
    }
    continuing = true
  }
  return turns
}

function median(values: number[]): number | undefined {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

export function evaluate(events: LabEvent[], measured: boolean) {
  const reference = events.filter(e => e.kind === 'reference')
  const transcript = events.filter(e => e.kind === 'transcript').sort((a, b) => a.start - b.start)
  const qaEvents = events.filter(e => e.kind === 'qa')
  const answers = qaEvents.filter(e => e.status === 'done')
  const targets = expectedTurns(reference)
  const matched = new Set<number>()
  const bestPerTarget = targets.map(() => 0)
  const falseAnswers: LabFalseAnswer[] = []

  for (const qa of answers) {
    const scores = targets.map(turn => calculateNormalizedSimilarity(turn.text, qa.text))
    scores.forEach((score, idx) => {
      if (score > bestPerTarget[idx]) bestPerTarget[idx] = score
    })
    const best = scores.length ? Math.max(...scores) : 0
    const bestIndex = scores.length ? scores.indexOf(best) : -1
    if (best >= 0.65 && bestIndex >= 0) {
      if (matched.has(bestIndex)) {
        falseAnswers.push({
          start: qa.start,
          end: qa.end,
          text: qa.text,
          reason: 'duplicate',
          bestSimilarity: best,
          matchedTurnIndex: bestIndex
        })
      } else {
        matched.add(bestIndex)
      }
    } else {
      falseAnswers.push({
        start: qa.start,
        end: qa.end,
        text: qa.text,
        reason: 'unmatched',
        bestSimilarity: best
      })
    }
  }

  const missedTurns: LabMissedTurn[] = targets.flatMap((turn, index) =>
    matched.has(index)
      ? []
      : [{ index, start: turn.start, end: turn.end, text: turn.text, bestSimilarity: bestPerTarget[index] }]
  )

  const qaCounts: LabQaCounts = {
    done: qaEvents.filter(e => e.status === 'done').length,
    skipped: qaEvents.filter(e => e.status === 'skipped').length,
    aborted: qaEvents.filter(e => e.status === 'aborted').length,
    error: qaEvents.filter(e => e.status === 'error').length
  }

  const metrics = {
    waitMs: median(qaEvents.flatMap(e => e.waitMs ?? [])),
    firstMs: median(events.flatMap(e => e.firstMs ?? [])),
    e2eFirstMs: median(qaEvents.flatMap(e => (e.waitMs != null && e.firstMs != null ? [e.waitMs + e.firstMs] : []))),
    qaCounts,
    falseRate: answers.length ? 1 - matched.size / answers.length : undefined,
    missedRate: targets.length ? 1 - matched.size / targets.length : undefined
  }
  const expected = normalizeEchoText(reference.map(e => e.text).join(''))
  const actual = normalizeEchoText(transcript.map(e => e.text).join(''))
  const displayed = normalizeEchoText(transcript.map(e => e.corrected ?? e.text).join(''))
  const accuracy = (text: string) => measured && expected
    ? Math.max(0, 1 - levenshteinDistance(expected, text) / expected.length) : undefined
  const correct = transcript.filter(row => {
    const overlaps = reference.map(r => Math.min(row.end, r.end) - Math.max(row.start, r.start))
    const best = Math.max(...overlaps)
    return best > 0 && reference[overlaps.indexOf(best)].speaker === row.speaker
  })
  const diagnosis: LabDiagnosis = {
    expectedTurns: targets.length,
    matchedTurns: matched.size,
    missedTurns,
    falseAnswers
  }
  return {
    ...metrics,
    rawAccuracy: accuracy(actual),
    accuracy: accuracy(displayed),
    speakerAccuracy: transcript.length ? correct.length / transcript.length : undefined,
    diagnosis
  }
}
