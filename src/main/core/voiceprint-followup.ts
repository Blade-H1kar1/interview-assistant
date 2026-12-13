import { VOICEPRINT_PCM_BYTES_PER_MS } from '@shared/domain'
import type { AsrTranscriptCallbackEvent, AsrWordTiming, PipelineTraceEvent } from './ports'
import { hasQuestionFeature } from './trigger-engine'
import {
  VOICEPRINT_HIGH_CONFIDENCE_MIN_SPEECH_MS,
  VOICEPRINT_HIGH_ME_MARGIN,
  type VoiceprintScoreResult
} from './voiceprint-inference'

const MIN_GAP_MS = 120
const MIN_DROP = 0.25

export interface Followup {
  text: string
  startMs: number
  endMs: number
  speaker: 'unknown' | 'interviewer'
}

function isExplicitQuestion(text: string) {
  return /[?？]\s*$|(?:吗|呢|么)[。！!]?\s*$/u.test(text)
}

function isClearQuestion(text: string) {
  return isExplicitQuestion(text) || /怎么|如何|什么|为什么|能否|是否|能不能|会不会/u.test(text)
}

function locateFollowup(event: AsrTranscriptCallbackEvent) {
  const { words, text, startMs, endMs } = event
  if (!words?.length || endMs - startMs <= 3000) return
  const joined = words.map(w => w.text).join('')
  if (joined.replace(/\s/g, '') !== text.replace(/\s/g, '')) return
  if (words.some((w, i) => !(w.startMs >= (words[i - 1]?.endMs ?? startMs) &&
      w.endMs > w.startMs && w.endMs <= endMs))) return

  // Prefer a sentence boundary to a pause within a clause unless the pause
  // splits a declarative clause from a trailing followup question.
  let sentence = 0
  let pause = 0
  let cue = 0
  let fallback: ReturnType<typeof candidateAt> | undefined
  for (let i = 1; i < words.length; i++) {
    const previous = words[i - 1]
    if (/[。！？!?；;.]\s*$/u.test(previous.text)) {
      sentence = i
      pause = 0
      cue = 0
    } else if (words[i].startMs - previous.endMs >= MIN_GAP_MS) {
      pause = i
    }
    if (!cue && /^(?:那|你|您|请问|如果|怎么|为什么)/u.test(words[i].text.trim())) cue = i
    if (i !== words.length - 1 && !/[。！？!?；;.]/u.test(words[i].text)) continue
    const usePauseAfterSentence =
      sentence > 0 &&
      pause > sentence &&
      !hasQuestionFeature(words.slice(sentence, pause).map(w => w.text).join('')) &&
      isClearQuestion(words.slice(pause, i + 1).map(w => w.text).join('').trim())
    const first = usePauseAfterSentence ? pause : sentence || pause || cue
    if (!first) continue
    const candidate = candidateAt(words, first, i)
    if (/[？?]\s*$/u.test(candidate.prefix)) continue
    if ((sentence || usePauseAfterSentence) && isExplicitQuestion(candidate.text)) {
      return candidate
    }
    if (
      ((sentence || usePauseAfterSentence) && hasQuestionFeature(candidate.text)) ||
      isClearQuestion(candidate.text) ||
      (pause && /^(?:再|请|那|具体|能否)/u.test(candidate.text))
    ) {
      fallback = candidate
    }
  }
  return fallback
}

function candidateAt(words: AsrWordTiming[], first: number, last: number) {
  return {
    prefix: words.slice(0, first).map(w => w.text).join(''),
    text: words.slice(first, last + 1).map(w => w.text).join('').trim(),
    startMs: words[first].startMs,
    endMs: words[last].endMs
  }
}

export async function reviewFollowup(
  event: AsrTranscriptCallbackEvent,
  pcm: Buffer,
  score: (pcm: Buffer) => Promise<VoiceprintScoreResult>,
  trace?: (event: PipelineTraceEvent) => void
): Promise<Followup | undefined> {
  const candidate = locateFollowup(event)
  if (!candidate) return
  const { prefix, ...question } = candidate
  // The snapshot already includes this stream's ring-buffer offset and excludes keepalives.
  const start = (question.startMs - event.startMs) * VOICEPRINT_PCM_BYTES_PER_MS
  const end = (question.endMs - event.startMs) * VOICEPRINT_PCM_BYTES_PER_MS
  if (start <= 0 || end > pcm.length) return
  const [before, tail] = await Promise.all([score(pcm.subarray(0, start)), score(pcm.subarray(start, end))])
  if (before.decision !== 'me' || before.similarity === null || tail.threshold === null ||
      tail.similarity === null || before.threshold !== tail.threshold) return
  const drop = before.similarity - tail.similarity
  const confident = tail.decision === 'interviewer' && drop >= MIN_DROP
  const soft = tail.activeSpeechMs < VOICEPRINT_HIGH_CONFIDENCE_MIN_SPEECH_MS &&
    tail.similarity < tail.threshold + VOICEPRINT_HIGH_ME_MARGIN &&
    /(?:^|[，,。！!\s])(?:那|所以)?我们?/u.test(prefix) && !/(?:我想问|我确认|请问)/u.test(prefix) && isClearQuestion(question.text)
  trace?.({
    stage: 'voiceprint', action: 'review_tail', channel: 'mic', text: question.text,
    reason: confident ? 'interviewer' : soft ? 'soft_gate' : 'keep_me',
    detail: { before: before.similarity, tail: tail.similarity, activeSpeechMs: tail.activeSpeechMs, drop }
  })
  if (confident || soft) return { ...question, speaker: confident ? 'interviewer' : 'unknown' }
}
