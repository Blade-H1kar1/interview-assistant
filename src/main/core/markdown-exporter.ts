import {
  formatTimestampMs,
  SPEAKER_LABEL,
  type InterviewSessionDetail,
  type QaRecord,
  type QaTriggerType
} from '@shared/domain'

const TRIGGER_LABEL: Record<QaTriggerType, string> = {
  manual: '手动快答',
  keyword: '触发词触发',
  silence: '停顿自动触发',
  screenshot: '截屏/贴图提问',
  text: '手动文字提问'
}

export function sanitizeMarkdownFileName(title: string, fallback = '面试复盘'): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  const base = cleaned || fallback
  return `${base.slice(0, 80)}.md`
}

function formatQaRecord(record: QaRecord): string[] {
  const lines: string[] = [`### 第 ${record.sequenceNo} 题：${record.questionText}`, '']

  const metaParts = [`触发方式：${TRIGGER_LABEL[record.triggerType]}`]
  if (record.sourceBadges.length > 0) {
    metaParts.push(`参考来源：${record.sourceBadges.join('、')}`)
  }
  if (record.imagePath) {
    metaParts.push('附带提问图片')
  }
  lines.push(`> ${metaParts.join(' ｜ ')}`, '')

  const brief = record.briefAnswer.trim()
  if (brief) {
    lines.push('#### 核心要点', '', brief, '')
  }

  const detailed = record.detailedAnswer.trim() || (!brief ? record.rawAnswer.trim() : '')
  if (detailed) {
    if (brief) {
      lines.push('#### 展开详述', '')
    }
    lines.push(detailed, '')
  }

  return lines
}

export function formatSessionMarkdown(
  detail: InterviewSessionDetail,
  options: { includeTranscripts: boolean }
): string {
  const { session, qaRecords, transcriptSegments } = detail
  const lines: string[] = [`# ${session.title}`, '', '## 岗位上下文与会话信息', '']

  if (session.company) lines.push(`- **目标公司**：${session.company}`)
  if (session.position) lines.push(`- **目标职位**：${session.position}`)
  if (session.techStack) lines.push(`- **技术栈/编程语言**：${session.techStack}`)
  lines.push(`- **采集模式**：${session.captureMode === 'dual' ? '双路模式' : '单麦模式'}`)
  lines.push(`- **创建时间**：${session.createdAt}`)
  lines.push(`- **更新时间**：${session.updatedAt}`)

  if (session.jd.trim()) {
    lines.push('', '### 职位描述（JD）', '', session.jd.trim())
  }

  lines.push('', `## 问答记录（共 ${qaRecords.length} 题）`, '')
  if (qaRecords.length === 0) {
    lines.push('本场面试会话暂无保存的问答记录。', '')
  } else {
    for (const record of qaRecords) {
      lines.push(...formatQaRecord(record))
    }
  }

  if (options.includeTranscripts) {
    lines.push(`## 完整转写片段时间轴（共 ${transcriptSegments.length} 条）`, '')
    if (transcriptSegments.length === 0) {
      lines.push('本场面试会话暂无保存的转写片段。', '')
    } else {
      for (const segment of transcriptSegments) {
        lines.push(
          `- [${formatTimestampMs(segment.startMs)}] **${SPEAKER_LABEL[segment.speaker]}**：${segment.text}`
        )
      }
      lines.push('')
    }
  }

  return `${lines.join('\n').trimEnd()}\n`
}
