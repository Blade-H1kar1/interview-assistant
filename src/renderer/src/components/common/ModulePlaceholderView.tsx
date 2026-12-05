interface ModulePlaceholderViewProps {
  title: string
  subtitle: string
  description: string
}

export function ModulePlaceholderView({
  title,
  subtitle,
  description
}: ModulePlaceholderViewProps): React.JSX.Element {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-7 py-5">
        <h1 className="text-lg font-semibold text-[var(--text-primary)]">{title}</h1>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{subtitle}</p>
      </header>
      <main className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto mt-12 max-w-lg rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">模块就绪中</h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">{description}</p>
        </div>
      </main>
    </div>
  )
}
