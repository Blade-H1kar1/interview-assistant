import * as React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '@renderer/lib/cn'

const REMARK_PLUGINS = [remarkGfm]
const REHYPE_PLUGINS_FULL = [rehypeHighlight]
const REHYPE_PLUGINS_STREAMING: never[] = []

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
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
