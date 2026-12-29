import {
  DEFAULT_FAST_ANSWER_CHARS,
  DEFAULT_STANDARD_ANSWER_CHARS,
  MAX_FAST_ANSWER_CHARS,
  MAX_STANDARD_ANSWER_CHARS,
  MIN_FAST_ANSWER_CHARS,
  MIN_STANDARD_ANSWER_CHARS,
  type AnswerMode,
  type AppSettings,
  type InterviewSession,
  type QaRecord,
  type Speaker,
  type TranscriptSegment
} from '@shared/domain'
import type { LlmChatMessage } from './ports'

export const MAX_HISTORY_TURNS = 24
const RECENT_FULL_HISTORY_TURNS = 4
const MAX_FULL_HISTORY_MESSAGE_CHARS = 1600
const MAX_RECENT_TRANSCRIPT_CHARS = 2400

const SPEAKER_LABEL: Record<Speaker, string> = {
  interviewer: '面试官',
  me: '我',
  unknown: '未区分'
}

interface AnswerModeSpec {
  readonly label: string
  readonly usesTwoSections: boolean
  readonly resolveTargetChars: (settings: AppSettings) => number
  readonly formatInstruction: (targetChars: number, hasMaterials: boolean) => readonly string[]
  readonly example: readonly string[]
  readonly perTurnDirective: (targetChars: number, hasMaterials: boolean) => string
}

function clampTargetChars(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.round(value)))
}

const ANSWER_MODE_SPECS: Record<AnswerMode, AnswerModeSpec> = {
  fast: {
    label: '极速提词',
    usesTwoSections: false,
    resolveTargetChars: (settings) =>
      clampTargetChars(
        settings.fastAnswerMaxChars,
        MIN_FAST_ANSWER_CHARS,
        MAX_FAST_ANSWER_CHARS,
        DEFAULT_FAST_ANSWER_CHARS
      ),
    formatInstruction: (targetChars) => [
      `首句直接给出可脱口而出的核心结论，随后用 2–3 条超短要点（\`- \` 列表）讲清因果，并将每条的**核心关键词/术语加粗**（总字数目标约 ${targetChars} 字，允许 ±20 字），保证半秒扫完即可开口。`,
      '要求：不分小节、不输出 `---` 分隔符、不寒暄铺垫、不堆砌书面腔或题目未问的延伸知识点。'
    ],
    example: [
      'MySQL 选 B+ 树核心是**树矮 IO 少**，且叶子链表天然适合**范围查询**。',
      '- **Hash** 等值查询快，但不支持**范围查询**和排序。',
      '- **红黑树**是二叉树，数据多层数高，**磁盘 IO** 次数太多。',
      '- **B+ 树**非叶子节点只存索引不存数据，千万级数据仅 **3–4 层**，叶子用**双向链表**相连，扫范围极快。'
    ],
    perTurnDirective: (targetChars) =>
      `极速提词（首句结论 + 2–3 条加粗关键词短要点，目标约 ${targetChars} 字（允许 ±20 字），无 ---）`
  },
  standard: {
    label: '实战要点',
    usesTwoSections: true,
    resolveTargetChars: (settings) =>
      clampTargetChars(
        settings.standardAnswerMaxChars,
        MIN_STANDARD_ANSWER_CHARS,
        MAX_STANDARD_ANSWER_CHARS,
        DEFAULT_STANDARD_ANSWER_CHARS
      ),
    formatInstruction: (targetChars, hasMaterials) => [
      '为保证首字零延迟，不要输出任何标题前缀，严格按以下两段结构直接输出：',
      '第一行直接给出一行核心要点逻辑链抓手：`要点A → 要点B → 要点C`，让求职者半秒抓住整题主干。',
      '第二行单独输出分隔符 `---`。',
      `分隔符下方按 \`1.\`、\`2.\`、\`3.\` 编号输出 2–4 条高密度要点（总字数目标约 ${targetChars} 字，允许 ±30 字），用精炼大白话讲清原理、关键对比或工程实践，并将**核心关键词/技术术语加粗**方便半秒扫读；涉及代码或对比时可按需使用代码块或表格。`,
      ...(hasMaterials ? ['当问题与求职者简历或知识库中的真实项目强相关时，将真实项目实践单列为高光要点并以 `**【结合项目】**` 开头，直接带出资料中的真实做法与具体量化指标。'] : [])
    ],
    example: [
      'Hash 无范围查 → 红黑树太高磁盘 IO 多 → B+ 树矮胖 + 叶子链表扫范围快',
      '---',
      '1. **Hash 索引**等值查询很快，但不支持**范围查询**和**排序**，不适合通用业务。',
      '2. **红黑树**是二叉树，千万级数据下树高二十多层，查一次要几十次**磁盘 IO**，延迟扛不住。',
      '3. **B+ 树**非叶子节点只存索引不存数据，单页能存上千个指针，树特别“矮胖”，千万级数据只需 **3–4 层**（最多三四次 IO）；所有数据落在叶子节点并连成**双向链表**，范围查询和排序顺着链表扫就行。'
    ],
    perTurnDirective: (targetChars, hasMaterials) =>
      `实战要点（必须完整输出：首行核心要点逻辑链抓手 + 换行 --- + 2–4 条加粗关键词编号要点${hasMaterials ? ' + 强匹配项目用 **【结合项目】** 提炼' : ''}，目标约 ${targetChars} 字（允许 ±30 字），严禁只输出首行抓手）`
  }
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
  if (!ANSWER_MODE_SPECS[answerMode].usesTwoSections || !trimmed) {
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

function buildFormatInstruction(settings: AppSettings, hasMaterials: boolean): string {
  const spec = ANSWER_MODE_SPECS[settings.answerMode]
  const targetChars = spec.resolveTargetChars(settings)
  const customOverrideHint =
    settings.answerStyle === 'custom' && settings.customStylePrompt.trim()
      ? '（若下方自定义风格提示词另行约定了输出结构，则优先遵循自定义结构。）'
      : ''

  const lines = [
    `【输出模式：${spec.label}】${customOverrideHint}`,
    ...spec.formatInstruction(targetChars, hasMaterials)
  ]
  if (settings.answerStyle === 'default') {
    lines.push(
      '【输出示范（仅模仿排版、长度与口吻，切勿照搬示例内容）】',
      ...spec.example
    )
  } else if (settings.answerStyle === 'formal') {
    lines.push(
      '【输出示范（仅模仿排版与长度，语气严格遵循下方「严肃专业」风格，切勿照搬示例内容）】',
      ...spec.example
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

  if (settings.answerStyle === 'formal') {
    return [
      '【回答风格：严肃专业】',
      '以资深专家或架构师的严谨视角作答：使用准确规范的专业术语，表述克制稳重、结论先行，主动点明适用边界与方案权衡取舍。',
      '保持真人正式面谈可直接说出的凝练短句节奏；严禁使用“综上所述、总而言之、值得一提的是、从本质上讲、赋能闭环”等 AI 书面作文套话，严禁口语化调侃或轻浮网络词。'
    ].join('\n')
  }

  return [
    '【回答风格：口语实战】',
    '用真人面试现场会直接说出口的大白话表达（如“数据多层数就高，IO 次数一多就扛不住”），去掉“扇出大、树高偏大、综上所述、总而言之”这类书面腔和 AI 模板词；严禁使用轻浮油腻的网络热词或饭圈黑话（如“吹爆、yyds、绝绝子”等），保持沉稳可信的资深工程师口吻，逻辑紧凑、因果清晰，兼顾口语自然度与现场扫读效率。'
  ].join('\n')
}

function buildPerTurnDirective(settings: AppSettings, hasMaterials: boolean, shouldReinforce: boolean): string {
  if (!shouldReinforce) return ''
  const spec = ANSWER_MODE_SPECS[settings.answerMode]
  return `【本轮格式】${spec.perTurnDirective(spec.resolveTargetChars(settings), hasMaterials)}`
}

function buildScreenshotDirective(hasImage: boolean): string {
  if (!hasImage) return ''
  return [
    '【截屏/图片题专项指令】',
    '本轮包含屏幕截图（常见为算法编程题、SQL 题、代码排错或架构图），放开 150–220 字口语字数限制：首行仍先给一句话解题核心思路，随后输出 `---`，下方给出完整可运行代码（含关键边界处理与时间/空间复杂度）或清晰的分步分析。'
  ].join('\n')
}

export const SKIP_GATE_TOKEN = '~'
export const LEGACY_SKIP_GATE_TOKEN = '[SKIP]'

export function buildSkipGateInstruction(): string {
  return [
    '【静默停顿门控】',
    `当前内容来自停顿自动触发。请先判断其是否需要作答：`,
    `- 必须跳过（严格只输出单个字符 ${SKIP_GATE_TOKEN}，无任何解释或标点）：纯寒暄、设备/网络确认、无实质问题的过渡语，以及求职者（「我」）本人的陈述或自问自答。`,
    '同一段话中，寒暄前缀后有实质提问或开放式项目引导时必须作答，禁止输出跳过标记。例如“你好，先说说你最近负责的项目吧”。',
    `- 必须作答（直接按上述格式输出，不加任何标记前缀）：面试官提出的技术/业务提问、追问、开放式项目引导（如“聊聊你的第一个项目”）以及反问邀请（如“你对我们有什么想问的吗”）。`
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

const ANTI_HALLUCINATION_RED_LINE =
  '反编造与工程常识红线：严禁编造简历与知识库中未出现过的量化指标（如虚构 QPS、耗时降幅）、项目经历或线上故障（切勿凭空杜撰“之前我们项目里有个拼日志和 SQL 的地方”这类假故事）；严禁为了凑业务场景而编造违背工程常识、一追问就穿帮的反模式（例如在 MyBatis/PreparedStatement 场景下切勿胡说“用 StringBuilder 拼接 SQL”）。资料未记录具体数字或未提供项目背景时，用通用工程方法论或定性表述自然衔接。'

function buildResumePracticeHint(hasMaterials: boolean): string {
  if (!hasMaterials) {
    return ['【反编造与工程常识红线】', ANTI_HALLUCINATION_RED_LINE].join('\n')
  }

  return [
    '【双轨简历与项目融合规则】',
    '1. 强匹配项目高光提炼：当问题直接命中简历或知识库中的真实项目（如慢查询治理、第三方集成、复杂组件/宽表优化等）时，切勿只在末尾一句带过，应将其提炼为核心亮点（实战要点模式单列 `**【结合项目】**` 要点），直接引用资料中真实的具体做法与量化指标。',
    '2. 基础/八股原理题自然衔接：当问题偏纯原理/八股（如 `String` 不可变、锁机制、集合底层）而无直接对应专项故障时，可在讲清原理后，结合求职者的真实技术栈与日常业务开发场景合理点出工程价值，切勿强行硬套无关项目。',
    `3. ${ANTI_HALLUCINATION_RED_LINE}`
  ].join('\n')
}

function buildQuestionAdaptationRules(): string {
  return [
    '【题型结构自适应与元追问处理】',
    '- 连续追问沿用原题条件，以面试官最新修正为准。回顾前文时按轮次查找题设。历史助手回答只作参考，以实际对话为准。',
    '- 原理/八股题：按「因果原理 + 关键方案对比 + 实际工程衔接」展开。',
    '- 项目深挖/故障复盘题：按「业务痛点 → 根因定位/排查手段 → 具体落地动作 → 真实结果」展开，切勿生硬套用八股对比模板。',
    '- 系统设计/架构题：按「需求与边界 → 核心设计与数据流 → 兜底降级与权衡取舍」拆解。',
    '- 行为/协作沟通题：按「背景冲突 → 推进动作与对齐方式 → 最终结果与复盘」组织。',
    '- 求职者元追问/补充指令：若当前输入是求职者针对上一轮回答发出的元指令（如“针对上个问题，为什么没结合我的简历补充？”、“讲深一点”、“补一下项目细节”），切勿以面试官对话口吻尴尬道歉或客套解释，请直接输出缺失的具体补充内容，让求职者能立刻开口接上。'
  ].join('\n')
}

function buildRetrievedKnowledgeBlock(blocks: string[]): string {
  if (blocks.length === 0) return ''
  return [
    '【本轮动态检索到的知识库片段】',
    '以下为针对当前问题临时检索出的补充参考片段，仅在相关时自然引用：',
    '高置信原题保真规则：若片段带有 `【高置信原题命中` 标记，优先保留与当前题设一致的核心论点、真实指标和项目细节。若示例与面试官最新修正冲突，以面试官的条件为准。',
    '',
    blocks.join('\n\n')
  ].join('\n')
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

function resolveFullAssistantHistoryText(record: QaRecord, answerMode: AnswerMode): string | null {
  const raw = record.rawAnswer.trim()
  if (!ANSWER_MODE_SPECS[answerMode].usesTwoSections) {
    const fallback = raw || record.detailedAnswer.trim() || record.briefAnswer.trim()
    return fallback || null
  }
  if (raw) {
    const sections = splitTwoSectionAnswer(raw, answerMode)
    if (sections.briefAnswer.length > 0 && sections.detailedAnswer.length > 0) {
      return raw
    }
  }
  const brief = record.briefAnswer.trim()
  const detailed = record.detailedAnswer.trim()
  if (brief && detailed) {
    return `${brief}\n---\n${detailed}`
  }
  return null
}

function buildPriorQaSummaryBlock(records: QaRecord[]): string {
  if (records.length === 0) return ''
  const lines = records
    .map((record) => {
      const question = record.questionText.trim().replace(/\s+/g, ' ')
      const summary = (record.briefAnswer.trim() || record.detailedAnswer.trim() || record.rawAnswer.trim())
        .replace(/\s+/g, ' ')
        .slice(0, 120)
      if (!question && !summary) return ''
      // Keep both the setup and the final constraint of long spoken questions.
      const prompt = question.length <= 320 ? question : question.slice(0, 200) + '…' + question.slice(-120)
      return `- 第 ${record.sequenceNo} 轮｜问：${prompt || '（无题干）'}｜助手建议：${summary || '（无）'}`
    })
    .filter(Boolean)

  if (lines.length === 0) return ''
  return [
    '【前序已答问题摘要（按轮次回查题设，切勿模仿此简写格式）】',
    lines.join('\n')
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
  const hasMaterials = hasResume || session.mountedKbIds.length > 0 || directKnowledgeBlocks.length > 0 || retrievedKnowledgeBlocks.length > 0
  const resumeBlock =
    hasResume && resume
      ? `【求职者个人简历：${resume.title}】\n请结合以下个人经历自然作答，优先引用真实项目细节与量化成果：\n${resume.content.trim()}`
      : ''

  const directKnowledgeBlock =
    directKnowledgeBlocks.length > 0
      ? `【常驻知识库文档】\n以下为本场面试设为常驻的核心项目与技术笔记，请在回答时优先参考并自然融合：\n\n${directKnowledgeBlocks.join('\n\n')}`
      : ''

  const systemParts = [
    '你正在协助求职者参加真实技术/业务面试。请始终以求职者本人的第一人称（「我」）自然口语直接作答，切勿自称 AI、切勿输出「好的，我来帮你回答」等元话语。',
    '提问可能来自语音转写或快速手打，请结合岗位上下文与专业技术术语，自动纠正其中的语音同音错别字并直接按正确意图作答，无需特意指出错别字。',
    '事实防线：严禁编造求职者未提供过的项目经历、技术栈或量化指标；涉及未披露的具体业务数据时，改用通用工程实践自然说明。',
    buildHotwordsBlock(hotwords),
    buildJobContextBlock(session),
    resumeBlock,
    directKnowledgeBlock,
    buildResumePracticeHint(hasMaterials),
    buildQuestionAdaptationRules(),
    // Keep output format & oral style rules at the tail of system prompt so long docs never dilute them
    buildFormatInstruction(settings, hasMaterials),
    buildStyleInstruction(settings)
  ].filter(Boolean)

  const messages: LlmChatMessage[] = [{ role: 'system', content: systemParts.join('\n\n') }]

  const historySlice = recentQaRecords.slice(-MAX_HISTORY_TURNS)
  const fullHistoryStartIndex = Math.max(0, historySlice.length - RECENT_FULL_HISTORY_TURNS)
  const summaryRecords: QaRecord[] = []

  historySlice.forEach((record, index) => {
    const isRecentTurn = index >= fullHistoryStartIndex
    const fullAssistantText = isRecentTurn
      ? resolveFullAssistantHistoryText(record, settings.answerMode)
      : null
    if (
      fullAssistantText !== null &&
      fullAssistantText.length <= MAX_FULL_HISTORY_MESSAGE_CHARS &&
      record.questionText.length <= MAX_FULL_HISTORY_MESSAGE_CHARS
    ) {
      messages.push({ role: 'user', content: record.questionText })
      messages.push({ role: 'assistant', content: fullAssistantText })
    } else {
      summaryRecords.push(record)
    }
  })

  const trimmedQuestion = questionText.trim()
  const resolvedGatingBlock = gatingInstruction?.trim()
    ? gatingInstruction.trim()
    : enableSkipGate
      ? buildSkipGateInstruction()
      : ''

  const hasImage = Boolean(imageDataUrl)
  const questionBlock = trimmedQuestion
    ? `【当前核心提问（请结合上方近期对话中的前序铺垫作答，勿重复回答已答过的历史旧题）】\n${trimmedQuestion}`
    : ''

  const ephemeralUserParts = [
    buildPriorQaSummaryBlock(summaryRecords),
    buildRetrievedKnowledgeBlock(retrievedKnowledgeBlocks),
    buildRecentTranscriptBlock(recentTranscripts),
    questionBlock,
    hasImage
      ? buildScreenshotDirective(true)
      : buildPerTurnDirective(settings, hasMaterials, historySlice.length > 0 || directKnowledgeBlocks.length > 0),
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
