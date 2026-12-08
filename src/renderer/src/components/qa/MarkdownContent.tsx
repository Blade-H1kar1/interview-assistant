import * as React from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '@renderer/lib/cn'

const REMARK_PLUGINS = [remarkGfm]
const REHYPE_PLUGINS_FULL = [rehypeHighlight]
const REHYPE_PLUGINS_STREAMING: never[] = []

const PROJECT_TAG_TEXT = '【结合项目】'

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('')
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children)
  }
  return ''
}

const MARKDOWN_COMPONENTS: Components = {
  strong({ children, className }) {
    if (extractPlainText(children).trim() === PROJECT_TAG_TEXT) {
      return <strong className={cn('qa-project-tag', className)}>{children}</strong>
    }
    return <strong className={className}>{children}</strong>
  }
}

interface MarkdownContentProps {
  content: string
  className?: string
  fontSize?: number
  isStreaming?: boolean
}

export const MarkdownContent = React.memo(function MarkdownContent({
  content,
  className,
  fontSize,
  isStreaming = false
}: MarkdownContentProps): React.JSX.Element {
  return (
    <div
      className={cn('qa-markdown text-[var(--text-primary)]', className)}
      style={
        fontSize
          ? { fontSize: `calc(${fontSize}px / var(--ui-font-scale, 1))` }
          : undefined
      }
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={isStreaming ? REHYPE_PLUGINS_STREAMING : REHYPE_PLUGINS_FULL}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
