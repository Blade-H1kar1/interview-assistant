import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SherpaOnnxVoiceprintMatcher } from '../src/main/adapters/sherpa-voiceprint-matcher'
import { runBatchAblation, type AblationRunSpec } from '../src/main/lab/cli-ablation'
import { LabScenarioManifestSchema } from '../src/main/lab/fixtures'

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

async function main(): Promise<void> {
  const configPath = parseArg('--config')
  if (!configPath || !existsSync(configPath)) {
    throw new Error('请通过 --config <path.json> 指定批量消融配置文件')
  }
  const outputDir = parseArg('--out') ?? join('test-results', 'lab', 'ablation')
  const manifestPath = parseArg('--manifest')
  const voiceprintDir =
    parseArg('--voiceprint-dir') ??
    process.env.LAB_VOICEPRINT_DIR ??
    (process.env.APPDATA ? join(process.env.APPDATA, 'interview-assist', 'models', 'voiceprint') : '')

  const rawConfig = JSON.parse(readFileSync(configPath, 'utf8')) as {
    runs: AblationRunSpec[]
  }
  const manifest = manifestPath
    ? LabScenarioManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')))
    : undefined

  let apiKey = process.env.DASHSCOPE_API_KEY ?? ''
  if (!apiKey && existsSync('share-secrets.local.json')) {
    try {
      const secrets = JSON.parse(readFileSync('share-secrets.local.json', 'utf8'))
      apiKey = secrets?.llm?.apiKey ?? ''
    } catch {
      // ignore
    }
  }

  const matcher =
    voiceprintDir && existsSync(voiceprintDir)
      ? new SherpaOnnxVoiceprintMatcher({ modelsDir: voiceprintDir })
      : undefined

  try {
    const result = await runBatchAblation({
      runs: rawConfig.runs,
      manifest,
      outputDir,
      apiKey: apiKey || undefined,
      voiceprintMatcher: matcher
    })
    console.log(result.markdown)
  } finally {
    matcher?.close()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
