import type {
  AnswerMode,
  AppSettings,
  InterviewSession,
  QaRecord,
  Speaker,
  TranscriptSegment
} from '@shared/domain'
import type { LlmChatMessage } from './ports'

const MAX_HISTORY_TURNS = 6
const MAX_RECENT_TRANSCRIPT_CHARS = 2400

const SPEAKER_LABEL: Record<Speaker, string> = {
  interviewer: '面试官',
  me: '我',
  unknown: '未区分'
}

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

  // Zero-prefix-tax separator: first line(s) are core takeaway, separated by `---` from details
  const separatorMatch = /\n\s*---+\s*(?:\n|$)/.exec(trimmed)
  if (separatorMatch) {
    const beforeSep = trimmed.slice(0, separatorMatch.index).trim()
    const afterSep = trimmed.slice(separatorMatch.index + separatorMatch[0].length).trim()
    if (beforeSep) {
      return {
        briefAnswer: beforeSep,
        detailedAnswer: afterSep
      }
    }
  }

  // While streaming the opening core-takeaway line before `---` arrives, render it directly in briefAnswer
  if (!trimmed.includes('\n') && !/^\s*(?:1\.|[-*•]|#)/.test(trimmed)) {
    return { briefAnswer: trimmed, detailedAnswer: '' }
  }

  return { briefAnswer: '', detailedAnswer: trimmed }
}

function buildJobContextBlock(session: InterviewSession): string {
  const lines = [
    session.position && `- 目标职位：${session.position}`,
    session.jd && `- 职位描述（JD）：\n${session.jd}`
  ].filter(Boolean) as string[]

  if (lines.length === 0) return ''
  return `【当前面试岗位上下文】\n${lines.join('\n')}`
}

function buildFormatInstruction(settings: AppSettings): string {
  if (settings.answerMode === 'fast') {
    const lines = [
      '【输出模式：极快极简】',
      '首句直接给可脱口而出的核心结论，随后按 `1.`、`2.`、`3.` 分点输出 2–3 条高密度大白话（总字数严格控制在 60–100 字以内），每条一句话讲清因果，扫一眼就能直接开口。',
      '要求：不分小节、不寒暄铺垫、不用生硬书面术语、不举扩展例子、不补充题目未问的延伸知识点。'
    ]
    if (settings.answerStyle !== 'custom') {
      lines.push(
        '【输出示范（仅模仿排版、长度与大白话口吻，切勿照搬示例内容）】',
        '1. Hash 不能范围查询。',
        '2. 红黑树是二叉树，数据多层数就高，IO 次数一多就非常慢。',
        '3. B+ 树只存索引不存数据，数据多也就 3 到 4 层，IO 次数少；并且是双向链表，范围、排序查询非常快。'
      )
    }
    return lines.join('\n')
  }

  const customOverrideHint =
    settings.answerStyle === 'custom' && settings.customStylePrompt.trim()
      ? '（若下方自定义风格提示词另行约定了输出结构，则优先遵循自定义结构。）'
      : ''

  const lines = [
    `【输出模式：标准（核心要点 + 展开详述）】${customOverrideHint}`,
    '为保证首字零延迟，不要输出任何标题前缀，严格按以下两段结构直接输出：',
    '第一行直接给出一行核心要点逻辑链抓手：`要点A → 要点B → 要点C`，让求职者半秒抓住主干。',
    '第二行单独输出分隔符 `---`。',
    '分隔符下方直接展开详述：按 `1.`、`2.`、`3.` 编号分点用精炼大白话讲清原理、关键对比或工程实践（2–4 条，总字数约 150–220 字，绝不写成冗长百科全书）；涉及代码或对比时可按需使用代码块或表格。'
  ]
  if (settings.answerStyle !== 'custom') {
    lines.push(
      '【输出示范（仅模仿排版、长度与大白话口吻，切勿照搬示例内容）】',
      'Hash 不能范围查 → 红黑树太高磁盘 IO 多 → B+ 树矮胖 + 叶子链表扫范围快',
      '---',
      '1. Hash 虽然等值查很快，但不支持范围查询和排序。',
      '2. 红黑树是二叉树，千万级数据下树高有二十多层，查一次要几十次磁盘 IO，太慢了。',
      '3. B+ 树的非叶子节点只存索引不存数据，单个节点能存上千个指针，所以树特别“矮胖”，千万级数据也只要 3 到 4 层，最多三四次 IO 就能查到；而且所有数据都在叶子节点并连成双向链表，范围查询和排序直接顺着链表扫就行。'
    )
  }
  return lines.join('\n')
}

function buildStyleInstruction(settings: AppSettings): string {
  if (settings.answerStyle === 'custom') {
    const customPrompt = settings.customStylePrompt.trim()
    if (!customPrompt) return ''
    return `【回答风格：自定义】\n${customPrompt}`
  }

  return [
    '【回答风格：口语要点】',
    '用真人面试现场会直接说出口的大白话表达（如“数据多层数就高，IO 次数一多就非常慢”），去掉“扇出大、树高偏大、综上所述”这类书面腔和 AI 模板词；同时每条编号直给硬核因果要点，兼顾口语自然度与扫读效率。'
  ].join('\n')
}

function buildPerTurnDirective(settings: AppSettings, hasHistory: boolean): string {
  if (!hasHistory) return ''
  const modeShort =
    settings.answerMode === 'fast'
      ? '极快极简（2–3 条大白话，60–100 字，不分小节）'
      : '标准（首行核心要点抓手 + --- + 展开详述，150–220 字）'
  return `【本轮格式】${modeShort}`
}

export const SKIP_GATE_TOKEN = '~'
export const LEGACY_SKIP_GATE_TOKEN = '[SKIP]'

export function buildSkipGateInstruction(): string {
  return [
    '【静默停顿门控】',
    `当前内容来自停顿自动触发，可能是寒暄、过渡语、设备确认或背景陈述，而非需要回答的面试题。如果这段内容不是面试官提出的新问题或追问，请严格只输出单个字符 ${SKIP_GATE_TOKEN}，不要附加任何解释或标点。若是面试官的新提问或追问，请直接按上述格式作答，不要输出任何标记前缀。`
  ].join('\n')
}

function buildHotwordsBlock(hotwords: string[]): string {
  const cleaned = hotwords.map((w) => w.trim()).filter(Boolean)
  if (cleaned.length === 0) return ''
  return [
    '【本场面试专业热词表】',
    '语音转写可能把以下技术名词、项目名或缩写识别成同音错别字，请优先对照本词表纠正并理解真实含义：',
    cleaned.join('、')
  ].join('\n')
}

function buildResumePracticeHint(): string {
  return [
    '【结合个人项目实践提示】',
    '当问题涉及求职者简历或常驻知识库文档中出现过的技术、组件或方案时，请先按正常节奏自然回答原理，再在末尾顺带补 1 条简短要点说明自己在对应项目里是怎么落地的；若问题与简历或项目无关，切勿强行硬套。'
  ].join('\n')
}

function buildRetrievedKnowledgeBlock(blocks: string[]): string {
  if (blocks.length === 0) return ''
  return `【本轮动态检索到的知识库片段】\n以下为针对当前问题临时检索出的补充参考片段，仅在相关时自然引用：\n\n${blocks.join('\n\n')}`
}

function buildRecentTranscriptBlock(segments: TranscriptSegment[]): string {
  const nonEmpty = segments.filter((seg) => seg.text.trim().length > 0)
  if (nonEmpty.length === 0) return ''

  const selected: string[] = []
  let usedChars = 0
  for (let i = nonEmpty.length - 1; i >= 0; i -= 1) {
    const seg = nonEmpty[i]
    const line = `${SPEAKER_LABEL[seg.speaker]}：${seg.text.trim()}`
    if (selected.length > 0 && usedChars + line.length + 1 > MAX_RECENT_TRANSCRIPT_CHARS) {
      break
    }
    selected.push(line)
    usedChars += line.length + 1
  }
  selected.reverse()

  return [
    '【近期实时对话记录（按时间顺序）】',
    '注意：如果「我」实际说出口的内容与前序 AI 建议回答存在差异，后续回答务必以「我」实际说过的内容为准，保持前后口径一致。',
    selected.join('\n')
  ].join('\n')
}

export interface BuildQaMessagesParams {
  session: InterviewSession
  recentQaRecords: QaRecord[]
  settings: AppSettings
  questionText: string
  imageDataUrl?: string
  resume?: { title: string; content: string } | null
  hotwords?: string[]
  directKnowledgeBlocks?: string[]
  retrievedKnowledgeBlocks?: string[]
  recentTranscripts?: TranscriptSegment[]
  enableSkipGate?: boolean
  gatingInstruction?: string
  voiceprintHint?: string
}

export function buildQaMessages(params: BuildQaMessagesParams): LlmChatMessage[] {
  const {
    session,
    recentQaRecords,
    settings,
    questionText,
    imageDataUrl,
    resume,
    hotwords = [],
    directKnowledgeBlocks = [],
    retrievedKnowledgeBlocks = [],
    recentTranscripts = [],
    enableSkipGate = false,
    gatingInstruction,
    voiceprintHint
  } = params

  const hasResume = Boolean(resume && resume.content.trim())
  const resumeBlock =
    hasResume && resume
      ? `【求职者个人简历：${resume.title}】\n请结合以下个人经历自然作答，优先引用真实项目细节与量化成果：\n${resume.content.trim()}`
      : ''

  const directKnowledgeBlock =
    directKnowledgeBlocks.length > 0
      ? `【常驻知识库文档】\n以下为本场面试全量注入或置顶的核心项目与技术笔记，请在回答时优先参考并自然融合：\n\n${directKnowledgeBlocks.join('\n\n')}`
      : ''

  const systemParts = [
    '你正在协助求职者参加真实技术/业务面试。请始终以求职者本人的第一人称（「我」）自然口语直接作答，切勿自称 AI、切勿输出「好的，我来帮你回答」等元话语。',
    '提问可能来自语音转写或快速手打，请结合岗位上下文与专业技术术语，自动纠正其中的语音同音错别字并直接按正确意图作答，无需特意指出错别字。',
    buildFormatInstruction(settings),
    buildStyleInstruction(settings),
    buildHotwordsBlock(hotwords),
    buildJobContextBlock(session),
    resumeBlock,
    directKnowledgeBlock,
    hasResume || directKnowledgeBlocks.length > 0 ? buildResumePracticeHint() : ''
  ].filter(Boolean)

  const messages: LlmChatMessage[] = [{ role: 'system', content: systemParts.join('\n\n') }]

  const historySlice = recentQaRecords.slice(-MAX_HISTORY_TURNS)
  const fullHistoryStartIndex = Math.max(0, historySlice.length - 2)
  historySlice.forEach((record, index) => {
    messages.push({ role: 'user', content: record.questionText })
    const isRecentTurn = index >= fullHistoryStartIndex
    const assistantContent = isRecentTurn
      ? record.rawAnswer || record.detailedAnswer || record.briefAnswer
      : record.briefAnswer || record.detailedAnswer.slice(0, 180) || record.rawAnswer.slice(0, 180)
    messages.push({
      role: 'assistant',
      content: assistantContent
    })
  })

  const trimmedQuestion = questionText.trim()
  const resolvedGatingBlock = gatingInstruction?.trim()
    ? gatingInstruction.trim()
    : enableSkipGate
      ? buildSkipGateInstruction()
      : ''

  const ephemeralUserParts = [
    buildRetrievedKnowledgeBlock(retrievedKnowledgeBlocks),
    buildRecentTranscriptBlock(recentTranscripts),
    trimmedQuestion,
    buildPerTurnDirective(settings, historySlice.length > 0),
    resolvedGatingBlock,
    voiceprintHint?.trim() || ''
  ].filter(Boolean)

  const userTextWithContext = ephemeralUserParts.join('\n\n')
  if (imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userTextWithContext },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    })
  } else {
    messages.push({ role: 'user', content: userTextWithContext })
  }
  return messages
}
