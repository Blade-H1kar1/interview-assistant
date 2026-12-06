import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '@renderer/lib/cn'

interface MarkdownContentProps {
  content: string
  className?: string
  fontSize?: number
}

export function MarkdownContent({
  content,
  className,
  fontSize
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
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
