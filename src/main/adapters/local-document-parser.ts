import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { PDFParse } from 'pdf-parse'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { DocumentFileInspection } from '@shared/domain'
import type { DocumentParserPort, ParsedDocument, RenderedPdfPage } from '../core/ports'
import {
  extractDocumentLayoutText,
  normalizePdfText,
  type PdfTextItem
} from './pdf-layout-extractor'

function normalizeExtractedText(raw: string): string {
  return normalizePdfText(raw)
}

async function extractPdfTextWithLayout(buffer: Buffer): Promise<string> {
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    verbosity: pdfjs.VerbosityLevel.ERRORS
  })
  const doc = await loadingTask.promise
  try {
    const pages: PdfTextItem[][] = []
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber)
      try {
        const textContent = await page.getTextContent()
        const items: PdfTextItem[] = []
        for (const item of textContent.items) {
          if ('str' in item && typeof item.str === 'string') {
            items.push({
              str: item.str,
              transform: Array.isArray(item.transform) ? item.transform : [],
              width: typeof item.width === 'number' ? item.width : 0,
              height: typeof item.height === 'number' ? item.height : 0
            })
          }
        }
        pages.push(items)
      } finally {
        page.cleanup()
      }
    }
    return extractDocumentLayoutText(pages)
  } finally {
    await doc.destroy()
  }
}

export class LocalDocumentParser implements DocumentParserPort {
  async inspectFile(filePath: string): Promise<DocumentFileInspection> {
    const ext = extname(filePath).toLowerCase()
    const fileName = basename(filePath)

    if (ext === '.md') {
      return {
        filePath,
        fileName,
        sourceType: 'markdown'
      }
    }

    if (ext === '.pdf') {
      const buffer = await readFile(filePath)
      const parser = new PDFParse({ data: buffer })
      try {
        const info = await parser.getInfo()
        return {
          filePath,
          fileName,
          sourceType: 'pdf',
          pageCount: info.total
        }
      } finally {
        await parser.destroy()
      }
    }

    const displayExt = ext || '无扩展名'
    throw new Error(`仅支持导入 PDF（.pdf）与 Markdown（.md）文件，不支持当前文件格式（${displayExt}）`)
  }

  async renderPdfPages(filePath: string): Promise<RenderedPdfPage[]> {
    const ext = extname(filePath).toLowerCase()
    if (ext !== '.pdf') {
      throw new Error(`仅支持对 PDF 文件执行页面渲染（${basename(filePath)}）`)
    }
    const buffer = await readFile(filePath)
    const parser = new PDFParse({ data: buffer })
    try {
      const result = await parser.getScreenshot({
        scale: 1.5,
        imageDataUrl: true,
        imageBuffer: false
      })
      return result.pages
        .filter((page) => typeof page.dataUrl === 'string' && page.dataUrl.length > 0)
        .map((page) => ({
          pageNumber: page.pageNumber,
          dataUrl: page.dataUrl
        }))
    } finally {
      await parser.destroy()
    }
  }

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
      let content = ''
      try {
        content = await extractPdfTextWithLayout(buffer)
      } catch {
        // Fall through to PDFParse.getText() fallback below
      }

      if (!content) {
        const parser = new PDFParse({ data: buffer })
        try {
          const result = await parser.getText()
          content = normalizeExtractedText(result.text)
        } finally {
          await parser.destroy()
        }
      }

      if (!content) {
        throw new Error(`PDF 文件「${basename(filePath)}」未提取到可用文本（可能是纯扫描图片 PDF）`)
      }
      return {
        title,
        sourceType: 'pdf',
        content
      }
    }

    const displayExt = ext || '无扩展名'
    throw new Error(`仅支持导入 PDF（.pdf）与 Markdown（.md）文件，不支持当前文件格式（${displayExt}）`)
  }
}
