import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, DEFAULT_LLM_CONFIG } from '@shared/domain'
import { AnswerPreferencesDialog } from './AnswerPreferencesDialog'

// Render the preferences without mounting the portal into a browser document.
vi.mock('@renderer/components/ui/dialog', () => ({
  Dialog: 'div', DialogContent: 'section', DialogTitle: 'h2', DialogDescription: 'p'
}))

function preferences(baseUrl: string, hasApiKey = true) {
  return renderToStaticMarkup(createElement(AnswerPreferencesDialog, {
    open: true,
    onOpenChange: vi.fn(),
    onUpdateSettings: vi.fn(),
    llmConfig: { ...DEFAULT_LLM_CONFIG, baseUrl, model: 'test', hasApiKey },
    settings: { ...DEFAULT_APP_SETTINGS, openAiFastMode: true }
  }))
}

it('仅在已配置的 OpenAI 官方主接口显示 Fast 开关和费用提示', () => {
  const official = preferences('https://api.openai.com/v1/')
  expect(official).toContain('aria-label="OpenAI Fast Mode"')
  expect(official).toContain('可能增加 API 费用')
  expect(preferences('https://api.openai.com/v1', false)).not.toContain('OpenAI Fast Mode')
  for (const url of [
    'https://api.openai.com.example.org/v1', 'https://api.openai.com@proxy.example.org/v1',
    'https://proxy.example.org/v1', 'http://localhost:11434/v1', 'http://api.openai.com/v1',
    'https://api.openai.com:8443/v1', 'https://api.openai.com/v1/other', 'invalid'
  ]) {
    const markup = preferences(url)
    expect(markup).not.toContain('OpenAI Fast Mode')
    expect(markup).not.toContain('可能增加 API 费用')
    expect(markup).toContain('极速提词')
  }
})
