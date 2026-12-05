import type {
  AnswerMode,
  AnswerQualityTier,
  AppSettings,
  InterviewSession,
  QaRecord
} from '@shared/domain'
import type { LlmChatMessage } from './ports'

const MAX_HISTORY_TURNS = 6

export function maskApiKey(plainKey: string): string {
  const trimmed = plainKey.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 6) return '***'
  const prefix = trimmed.slice(0, 3)
  const suffix = trimmed.slice(-4)
  return `${prefix}***${suffix}`
}

export function splitTwoSectionAnswer(
  rawAnswer: string,
  answerMode: AnswerMode
): { briefAnswer: string; detailedAnswer: string } {
  const trimmed = rawAnswer.trim()
  if (answerMode === 'fast' || !trimmed) {
    return { briefAnswer: '', detailedAnswer: trimmed }
  }

  const briefMarker = /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?核心要点(?:\*\*)?\s*[:：]?\s*/
  const detailedMarker = /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?展开详述(?:\*\*)?\s*[:：]?\s*/

  const detailedMatch = detailedMarker.exec(trimmed)
  if (detailedMatch) {
    const beforeDetailed = trimmed.slice(0, detailedMatch.index).replace(briefMarker, '').trim()
    const afterDetailed = trimmed.slice(detailedMatch.index + detailedMatch[0].length).trim()
    return {
      briefAnswer: beforeDetailed,
      detailedAnswer: afterDetailed
    }
  }

  const briefMatch = briefMarker.exec(trimmed)
  if (briefMatch) {
    const afterBrief = trimmed.slice(briefMatch.index + briefMatch[0].length).trim()
    return { briefAnswer: afterBrief, detailedAnswer: '' }
  }

  return { briefAnswer: '', detailedAnswer: trimmed }
}

function buildJobContextBlock(session: InterviewSession): string {
  const lines = [
    session.company && `- 目标公司：${session.company}`,
    session.position && `- 目标职位：${session.position}`,
    session.techStack && `- 技术栈/编程语言：${session.techStack}`,
    session.jd && `- 职位描述（JD）：\n${session.jd}`
  ].filter(Boolean) as string[]

  if (lines.length === 0) return ''
  return `【当前面试岗位上下文】\n${lines.join('\n')}`
}

function buildFormatInstruction(settings: AppSettings): string {
  if (settings.answerMode === 'fast') {
    return [
      '【输出模式：极快极简】',
      '请以最短篇幅直接给出最核心结论与 2–3 个关键词/依据，不要分小节、不要寒暄铺垫、不要展开冗长背景，力求求职者一眼扫完即可脱口而出。'
    ].join('\n')
  }

  const customOverrideHint =
    settings.answerStyle === 'custom' && settings.customStylePrompt.trim()
      ? '（若下方自定义风格提示词另行约定了输出结构，则优先遵循自定义结构。）'
      : ''

  return [
    `【输出模式：标准（核心要点 + 展开详述）】${customOverrideHint}`,
    '请严格按以下两段 Markdown 结构输出：',
    '### 核心要点',
    '用 2–4 条简洁要点给出可以直接脱口而出的核心结论。',
    '### 展开详述',
    '围绕核心结论展开原理、细节、权衡或项目实践；涉及代码或对比时可使用代码块或表格。'
  ].join('\n')
}

function buildStyleInstruction(settings: AppSettings): string {
  if (settings.answerStyle === 'bullet') {
    return [
      '【回答风格：要点化】',
      '请采用提词卡式结构化分点表达：关键词加粗、分层短句、结论先行，减少冗长过渡词，方便求职者在面试时快速扫读并自行组织口语。'
    ].join('\n')
  }

  if (settings.answerStyle === 'custom') {
    const customPrompt = settings.customStylePrompt.trim()
    if (!customPrompt) return ''
    return `【回答风格：自定义】\n${customPrompt}`
  }

  return [
    '【回答风格：口语化】',
    '请以真人面试现场第一人称自然口语表达：句式简短自然、带适度口语过渡，去掉书面腔、总分总八股文感和“综上所述”等 AI 模板措辞，让求职者照着读也不会显得像背稿。'
  ].join('\n')
}

function buildQualityTierInstruction(qualityTier: AnswerQualityTier | undefined): string {
  if (!qualityTier || qualityTier === 'perfect') {
    return [
      '【真实感档位：完美】',
      '请给出完整、准确、逻辑严密的回答，清晰覆盖核心原理、关键细节与工程权衡。'
    ].join('\n')
  }

  if (qualityTier === 'flawed') {
    return [
      '【真实感档位：瑕疵】',
      '请保持真人现场应答的自然取舍：准确答出核心思路与主要结论，但主动略去次要边界条件、冷门参数和繁琐的细枝末节，不必强求面面俱到与完美闭环，可适度保留现场思考的自然留白感。'
    ].join('\n')
  }

  return [
    '【真实感档位：粗略】',
    '请模拟真人被突然追问时的粗略作答：只抓住大方向、核心直觉与最关键的 1–2 个点，大幅精简底层实现细节与延伸展开，篇幅克制、坦诚务实，避免堆砌教科书式细节。'
  ].join('\n')
}

export const SKIP_GATE_TOKEN = '[SKIP]'

function buildSkipGateInstruction(): string {
  return [
    '【单麦混音防误触门控】',
    `当前提问文本来自单麦混音转写，可能混入了求职者自己的回答、过渡语或寒暄。如果这段内容不是面试官提出的新问题或追问（例如只是求职者在继续阐述答案、重复确认或无意义寒暄），请严格只输出 ${SKIP_GATE_TOKEN}，不要附加任何解释或标点。若是面试官的新提问或追问，请正常按上述格式作答。`
  ].join('\n')
}

export function buildQaMessages(params: {
  session: InterviewSession
  recentQaRecords: QaRecord[]
  settings: AppSettings
  questionText: string
  imageDataUrl?: string
  resume?: { title: string; content: string } | null
  knowledgeBlocks?: string[]
  enableSkipGate?: boolean
  qualityTier?: AnswerQualityTier
}): LlmChatMessage[] {
  const {
    session,
    recentQaRecords,
    settings,
    questionText,
    imageDataUrl,
    resume,
    knowledgeBlocks = [],
    enableSkipGate = false,
    qualityTier
  } = params

  const resumeBlock =
    resume && resume.content.trim()
      ? `【求职者个人简历：${resume.title}】\n请结合以下个人经历自然作答，优先引用真实项目细节与量化成果：\n${resume.content.trim()}`
      : ''

  const knowledgeBlock =
    knowledgeBlocks.length > 0
      ? `【参考知识库片段】\n以下为与当前问题最相关的个人备考与项目笔记，请在回答时自然融合其中要点：\n\n${knowledgeBlocks.join('\n\n')}`
      : ''

  const systemParts = [
    '你正在协助求职者参加真实技术/业务面试。请始终以求职者本人的第一人称（「我」）自然口语直接作答，切勿自称 AI、切勿输出「好的，我来帮你回答」等元话语。',
    '提问可能来自语音转写或快速手打，请结合岗位上下文与专业技术术语，自动纠正其中的语音同音错别字并直接按正确意图作答，无需特意指出错别字。',
    buildJobContextBlock(session),
    resumeBlock,
    knowledgeBlock,
    buildFormatInstruction(settings),
    buildStyleInstruction(settings),
    buildQualityTierInstruction(qualityTier),
    enableSkipGate ? buildSkipGateInstruction() : ''
  ].filter(Boolean)

  const messages: LlmChatMessage[] = [{ role: 'system', content: systemParts.join('\n\n') }]

  const historySlice = recentQaRecords.slice(-MAX_HISTORY_TURNS)
  for (const record of historySlice) {
    messages.push({ role: 'user', content: record.questionText })
    messages.push({
      role: 'assistant',
      content: record.rawAnswer || record.detailedAnswer || record.briefAnswer
    })
  }

  const trimmedQuestion = questionText.trim()
  if (imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: trimmedQuestion },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    })
  } else {
    messages.push({ role: 'user', content: trimmedQuestion })
  }
  return messages
}
