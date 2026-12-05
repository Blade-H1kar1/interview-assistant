import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { PDFParse } from 'pdf-parse'
import type { DocumentParserPort, ParsedDocument } from '../core/ports'

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export class LocalDocumentParser implements DocumentParserPort {
  async parseFile(filePath: string): Promise<ParsedDocument> {
    const ext = extname(filePath).toLowerCase()
    const title = basename(filePath, extname(filePath)).trim() || '未命名文档'

    if (ext === '.md') {
      const raw = await readFile(filePath, 'utf-8')
      const content = normalizeExtractedText(raw)
      if (!content) {
        throw new Error(`Markdown 文件「${basename(filePath)}」内容为空`)
      }
      return {
        title,
        sourceType: 'markdown',
        content
      }
    }

    if (ext === '.pdf') {
      const buffer = await readFile(filePath)
      const parser = new PDFParse({ data: buffer })
      try {
        const result = await parser.getText()
        const content = normalizeExtractedText(result.text)
        if (!content) {
          throw new Error(`PDF 文件「${basename(filePath)}」未提取到可用文本（可能是纯扫描图片 PDF）`)
        }
        return {
          title,
          sourceType: 'pdf',
          content
        }
      } finally {
        await parser.destroy()
      }
    }

    const displayExt = ext || '无扩展名'
    throw new Error(`仅支持导入 PDF（.pdf）与 Markdown（.md）文件，不支持当前文件格式（${displayExt}）`)
  }
}
