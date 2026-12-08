import { createCipheriv, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(process.cwd())
const SECRETS_FILE = join(ROOT_DIR, 'share-secrets.local.json')
const EXAMPLE_FILE = join(ROOT_DIR, 'share-secrets.example.json')
const RELEASE_DIR = join(ROOT_DIR, 'release-share')

const PAYLOAD_VERSION = 1
const KEY_BYTES = 32
const IV_BYTES = 12
const KEY_MASK = Buffer.from('interview-assist-share-v1-mask!!', 'utf8')

function maskKeyMaterial(raw) {
  const out = Buffer.alloc(raw.length)
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw[i] ^ KEY_MASK[i % KEY_MASK.length]
  }
  return out
}

function encodeBundledSharePayload(config) {
  const key = randomBytes(KEY_BYTES)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plain = Buffer.from(JSON.stringify(config), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  const tag = cipher.getAuthTag()
  const maskedKey = maskKeyMaterial(key)
  return Buffer.concat([Buffer.from([PAYLOAD_VERSION]), iv, tag, maskedKey, ciphertext]).toString(
    'base64'
  )
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeShareConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('share-secrets.local.json 根节点必须是 JSON 对象')
  }

  const normalized = {}

  if (raw.llm && typeof raw.llm === 'object') {
    const llm = {
      ...(trimString(raw.llm.baseUrl) ? { baseUrl: trimString(raw.llm.baseUrl) } : {}),
      ...(trimString(raw.llm.model) ? { model: trimString(raw.llm.model) } : {}),
      ...(trimString(raw.llm.apiKey) ? { apiKey: trimString(raw.llm.apiKey) } : {})
    }
    if (Object.keys(llm).length > 0) {
      normalized.llm = llm
    }
  }

  if (raw.asr && typeof raw.asr === 'object') {
    const asr = {}
    if (raw.asr.provider === 'tencent' || raw.asr.provider === 'dashscope') {
      asr.provider = raw.asr.provider
    }
    if (raw.asr.tencent && typeof raw.asr.tencent === 'object') {
      const tencent = {
        ...(trimString(raw.asr.tencent.appId) ? { appId: trimString(raw.asr.tencent.appId) } : {}),
        ...(trimString(raw.asr.tencent.secretId)
          ? { secretId: trimString(raw.asr.tencent.secretId) }
          : {}),
        ...(trimString(raw.asr.tencent.secretKey)
          ? { secretKey: trimString(raw.asr.tencent.secretKey) }
          : {}),
        ...(trimString(raw.asr.tencent.engineModelType)
          ? { engineModelType: trimString(raw.asr.tencent.engineModelType) }
          : {})
      }
      if (Object.keys(tencent).length > 0) {
        asr.tencent = tencent
      }
    }
    if (raw.asr.dashscope && typeof raw.asr.dashscope === 'object') {
      const dashscope = {
        ...(trimString(raw.asr.dashscope.model)
          ? { model: trimString(raw.asr.dashscope.model) }
          : {}),
        ...(trimString(raw.asr.dashscope.apiKey)
          ? { apiKey: trimString(raw.asr.dashscope.apiKey) }
          : {}),
        ...(trimString(raw.asr.dashscope.vocabularyId)
          ? { vocabularyId: trimString(raw.asr.dashscope.vocabularyId) }
          : {})
      }
      if (Object.keys(dashscope).length > 0) {
        asr.dashscope = dashscope
      }
    }
    if (Array.isArray(raw.asr.hotwords)) {
      const hotwords = raw.asr.hotwords.map(trimString).filter(Boolean)
      if (hotwords.length > 0) {
        asr.hotwords = hotwords
      }
    }
    if (Object.keys(asr).length > 0) {
      normalized.asr = asr
    }
  }

  const hasAnySecret = Boolean(
    normalized.llm?.apiKey ||
      normalized.asr?.tencent?.secretKey ||
      normalized.asr?.dashscope?.apiKey
  )
  if (!hasAnySecret) {
    throw new Error(
      'share-secrets.local.json 中未填写任何有效密钥（至少需要填写 llm.apiKey、asr.tencent.secretKey 或 asr.dashscope.apiKey 之一）'
    )
  }

  return normalized
}

function runCommand(command, env = process.env) {
  const result = spawnSync(command, {
    cwd: ROOT_DIR,
    env,
    stdio: 'inherit',
    shell: true
  })
  if (result.status !== 0) {
    throw new Error(`命令执行失败（退出码 ${result.status ?? 'unknown'}）: ${command}`)
  }
}

function main() {
  if (!existsSync(SECRETS_FILE)) {
    console.error(`[package:share] 未找到配置文件: ${SECRETS_FILE}`)
    console.error(`[package:share] 请先复制模板文件 ${EXAMPLE_FILE} 为 share-secrets.local.json 并填入密钥。`)
    process.exit(1)
  }

  let parsed
  try {
    parsed = JSON.parse(readFileSync(SECRETS_FILE, 'utf8'))
  } catch (err) {
    console.error(
      `[package:share] 无法解析 share-secrets.local.json: ${err instanceof Error ? err.message : String(err)}`
    )
    process.exit(1)
  }

  const shareConfig = normalizeShareConfig(parsed)
  const payload = encodeBundledSharePayload(shareConfig)
  const pkg = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'))
  const version = typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.0.0'

  const summaryParts = []
  if (shareConfig.llm?.apiKey) summaryParts.push(`LLM(${shareConfig.llm.model || '默认模型'})`)
  if (shareConfig.asr?.dashscope?.apiKey) summaryParts.push('ASR(阿里云百炼)')
  if (shareConfig.asr?.tencent?.secretKey) summaryParts.push('ASR(腾讯云)')
  console.log(`[package:share] 已加载分享版内置配置: ${summaryParts.join(' + ')}`)

  const buildEnv = {
    ...process.env,
    INTERVIEW_ASSIST_SHARE_PAYLOAD: payload
  }

  console.log('[package:share] 1/3 类型检查与编译主/渲染进程...')
  runCommand('npm run typecheck', process.env)
  runCommand('npx electron-vite build', buildEnv)

  const unpackedDir = join(RELEASE_DIR, 'win-unpacked')
  if (existsSync(unpackedDir)) {
    rmSync(unpackedDir, { recursive: true, force: true })
  }

  console.log('[package:share] 2/3 使用 electron-builder 打包到 release-share/...')
  runCommand('npx electron-builder --win --dir --config.directories.output=release-share', process.env)

  const zipName = `Interview-Assistant-share-win-v${version}.zip`
  const zipPath = join(RELEASE_DIR, zipName)
  if (existsSync(zipPath)) {
    rmSync(zipPath, { force: true })
  }

  console.log(`[package:share] 3/3 压缩便携包到 ${zipPath}...`)
  const psScript = `Compress-Archive -Path '${unpackedDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
  const zipResult = spawnSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
    cwd: ROOT_DIR,
    stdio: 'inherit'
  })
  if (zipResult.status !== 0) {
    throw new Error(`压缩 zip 失败（退出码 ${zipResult.status ?? 'unknown'}）`)
  }

  console.log(`[package:share] 打包完成: ${zipPath}`)
}

try {
  main()
} catch (err) {
  console.error(`[package:share] 失败: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
