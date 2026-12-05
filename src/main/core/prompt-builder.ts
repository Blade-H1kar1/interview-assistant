import type {
  AnswerMode,
  AnswerStyle,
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

const ANSWER_STYLE_LABEL: Record<AnswerStyle, string> = {
  default: '口语要点',
  custom: '自定义'
}

function buildFormatInstruction(settings: AppSettings): string {
  if (settings.answerMode === 'fast') {
    const lines = [
      '【输出模式：极快极简】',
      '直接按 `1.`、`2.`、`3.` 编号分点输出 2–3 条高密度大白话（总字数严格控制在 60–100 字以内），每条一句话讲清因果，扫一眼就能直接开口。',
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
    '请严格按以下两段 Markdown 结构输出：',
    '### 核心要点',
    '给出一行逻辑链抓手：`要点A → 要点B → 要点C`，让求职者半秒抓住主干。',
    '### 展开详述',
    '按 `1.`、`2.`、`3.` 编号分点用精炼大白话展开原理、关键对比或工程实践（2–4 条，总字数约 150–220 字，绝不写成冗长百科全书）；涉及代码或对比时可按需使用代码块或表格。'
  ]
  if (settings.answerStyle !== 'custom') {
    lines.push(
      '【输出示范（仅模仿排版、长度与大白话口吻，切勿照搬示例内容）】',
      '### 核心要点',
      'Hash 不能范围查 → 红黑树太高磁盘 IO 多 → B+ 树矮胖 + 叶子链表扫范围快',
      '### 展开详述',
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

function buildPerTurnDirective(settings: AppSettings): string {
  const modeLabel =
    settings.answerMode === 'fast'
      ? '极快极简（按 1. 2. 3. 输出 2–3 条大白话，总字数 60–100 字，不写关键词标题、不分小节、不举例不延伸）'
      : '标准（### 核心要点 放「要点A → 要点B → 要点C」 + ### 展开详述 按 1. 2. 3. 精炼口语要点展开，约 150–220 字）'

  const styleLine =
    settings.answerStyle === 'custom'
      ? `- 回答风格：${ANSWER_STYLE_LABEL.custom}（严格遵循 system 中的自定义风格提示词）`
      : `- 回答风格：${ANSWER_STYLE_LABEL.default}（大白话 + 硬核因果，去书面腔）`

  return [
    '【本轮作答要求（若与前序历史回答的风格或篇幅不同，务必以本轮为准，禁止沿用历史排版）】',
    `- 输出模式：${modeLabel}`,
    styleLine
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
}): LlmChatMessage[] {
  const {
    session,
    recentQaRecords,
    settings,
    questionText,
    imageDataUrl,
    resume,
    knowledgeBlocks = [],
    enableSkipGate = false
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
  const perTurnDirective = buildPerTurnDirective(settings)
  const userTextWithDirective = `${trimmedQuestion}\n\n${perTurnDirective}`
  if (imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userTextWithDirective },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    })
  } else {
    messages.push({ role: 'user', content: userTextWithDirective })
  }
  return messages
}
