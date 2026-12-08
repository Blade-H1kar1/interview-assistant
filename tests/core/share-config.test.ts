import { describe, expect, it } from 'vitest'
import { isAsrConfigReady, isLlmConfigReady } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import {
  BUNDLED_SECRET_PLACEHOLDER,
  decodeBundledSharePayload,
  encodeBundledSharePayload,
  type BundledShareConfig
} from '../../src/main/core/share-config'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const SAMPLE_SHARE_CONFIG: BundledShareConfig = {
  llm: {
    baseUrl: 'https://llm.example.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-bundled-secret-999999'
  },
  asr: {
    provider: 'tencent',
    tencent: {
      appId: '1300123456',
      secretId: 'AKIDbundledSecretId123',
      secretKey: 'bundledTencentSecretKeyXYZ',
      engineModelType: '16k_zh_large'
    },
    dashscope: {
      model: 'qwen-audio-3.1-asr-flash-streaming',
      apiKey: 'sk-dashscope-bundled-888888',
      vocabularyId: 'vocab-share'
    },
    hotwords: ['Kubernetes', 'Redis']
  }
}

describe('share-config payload codec', () => {
  it('encodes without leaking plaintext secrets and decodes losslessly', () => {
    const encoded = encodeBundledSharePayload(SAMPLE_SHARE_CONFIG)
    expect(encoded).not.toContain('sk-bundled-secret-999999')
    expect(encoded).not.toContain('bundledTencentSecretKeyXYZ')
    expect(encoded).not.toContain('sk-dashscope-bundled-888888')
    expect(decodeBundledSharePayload(encoded)).toEqual(SAMPLE_SHARE_CONFIG)
  })

  it('returns undefined for empty or corrupted payloads', () => {
    expect(decodeBundledSharePayload('')).toBeUndefined()
    expect(decodeBundledSharePayload(undefined)).toBeUndefined()
    expect(decodeBundledSharePayload('not-valid-base64!!!')).toBeUndefined()
  })
})

describe('ApplicationCore — Bundled Share Config Fallback & Override', () => {
  it('provides out-of-the-box LLM and ASR bundled defaults without leaking secrets to summaries', async () => {
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const core = createApplicationCore({
      dbPath: ':memory:',
      bundledShareConfig: SAMPLE_SHARE_CONFIG,
      ports: { desktopHost: new FakeDesktopHost(), llmClient, asrProvider }
    })

    try {
      const llmSummary = core.getLlmConfig()
      expect(llmSummary).toEqual({
        baseUrl: 'https://llm.example.com/v1',
        model: 'gpt-4o-mini',
        hasApiKey: true,
        apiKeyMask: BUNDLED_SECRET_PLACEHOLDER,
        vision: {
          baseUrl: '',
          model: '',
          hasApiKey: false,
          apiKeyMask: ''
        },
        offline: {
          baseUrl: '',
          model: '',
          hasApiKey: false,
          apiKeyMask: ''
        },
        refine: {
          baseUrl: '',
          model: '',
          hasApiKey: false,
          apiKeyMask: ''
        }
      })
      expect(isLlmConfigReady(llmSummary)).toBe(true)

      const llmTest = await core.testLlmConnection()
      expect(llmTest.ok).toBe(true)
      expect(llmClient.testRequests[0]).toEqual({
        baseUrl: 'https://llm.example.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-bundled-secret-999999'
      })

      const asrSummary = core.getAsrConfig()
      expect(asrSummary).toEqual({
        provider: 'tencent',
        tencent: {
          appId: BUNDLED_SECRET_PLACEHOLDER,
          secretId: BUNDLED_SECRET_PLACEHOLDER,
          hasSecretKey: true,
          secretKeyMask: BUNDLED_SECRET_PLACEHOLDER,
          engineModelType: '16k_zh_large'
        },
        dashscope: {
          model: 'qwen-audio-3.1-asr-flash-streaming',
          hasApiKey: true,
          apiKeyMask: BUNDLED_SECRET_PLACEHOLDER,
          vocabularyId: 'vocab-share'
        },
        hotwords: ['Kubernetes', 'Redis']
      })
      expect(isAsrConfigReady(asrSummary)).toBe(true)

      await core.testAsrConnection({
        provider: 'tencent',
        tencent: {
          appId: BUNDLED_SECRET_PLACEHOLDER,
          secretId: BUNDLED_SECRET_PLACEHOLDER,
          engineModelType: '16k_zh_large'
        }
      })
      expect(asrProvider.testRequests[0]?.tencent).toEqual({
        appId: '1300123456',
        secretId: 'AKIDbundledSecretId123',
        secretKey: 'bundledTencentSecretKeyXYZ',
        engineModelType: '16k_zh_large'
      })

      await core.testAsrConnection({ provider: 'dashscope' })
      expect(asrProvider.testRequests[1]?.dashscope).toEqual({
        model: 'qwen-audio-3.1-asr-flash-streaming',
        apiKey: 'sk-dashscope-bundled-888888',
        vocabularyId: 'vocab-share'
      })
    } finally {
      core.close()
    }
  })

  it('allows friends to override bundled keys and preserves bundled Tencent credentials when saving non-secret ASR fields', async () => {
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const core = createApplicationCore({
      dbPath: ':memory:',
      bundledShareConfig: SAMPLE_SHARE_CONFIG,
      ports: { desktopHost: new FakeDesktopHost(), llmClient, asrProvider }
    })

    try {
      const overriddenLlm = core.updateLlmConfig({
        model: 'gpt-4.1',
        apiKey: 'sk-friend-own-key-123456'
      })
      expect(overriddenLlm.hasApiKey).toBe(true)
      expect(overriddenLlm.apiKeyMask).not.toBe(BUNDLED_SECRET_PLACEHOLDER)
      expect(overriddenLlm.model).toBe('gpt-4.1')

      await core.testLlmConnection()
      expect(llmClient.testRequests[0]?.apiKey).toBe('sk-friend-own-key-123456')

      // Clearing custom key falls back to bundled key
      const clearedLlm = core.updateLlmConfig({ apiKey: '' })
      expect(clearedLlm.hasApiKey).toBe(true)
      expect(clearedLlm.apiKeyMask).toBe(BUNDLED_SECRET_PLACEHOLDER)

      await core.testLlmConnection()
      expect(llmClient.testRequests[1]?.apiKey).toBe('sk-bundled-secret-999999')

      // Updating hotwords with placeholder Tencent fields keeps bundled credentials intact
      core.updateAsrConfig({
        provider: 'tencent',
        tencent: {
          appId: BUNDLED_SECRET_PLACEHOLDER,
          secretId: BUNDLED_SECRET_PLACEHOLDER
        },
        hotwords: ['PostgreSQL']
      })
      await core.testAsrConnection()
      expect(asrProvider.testRequests[0]?.tencent).toEqual({
        appId: '1300123456',
        secretId: 'AKIDbundledSecretId123',
        secretKey: 'bundledTencentSecretKeyXYZ',
        engineModelType: '16k_zh_large'
      })
      expect(asrProvider.testRequests[0]?.hotwords).toEqual(['PostgreSQL'])

      // Overriding with friend's own DashScope API key
      const updatedDashscope = core.updateAsrConfig({
        provider: 'dashscope',
        dashscope: {
          apiKey: 'sk-friend-dashscope-777777'
        }
      })
      expect(updatedDashscope.dashscope.apiKeyMask).not.toBe(BUNDLED_SECRET_PLACEHOLDER)
      await core.testAsrConnection()
      expect(asrProvider.testRequests[1]?.dashscope.apiKey).toBe('sk-friend-dashscope-777777')
    } finally {
      core.close()
    }
  })
})
