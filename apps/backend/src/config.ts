import type { CaptchaConfig } from '@iaxweb/captcha/server'
import { dirname, isAbsolute, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { SPEAKER_MODEL_NAME } from './ai/speaker/speaker-model.mjs'

export interface AppConfig {
  captcha?: CaptchaConfig
  allmon3: {
    baseUrl: string
    refreshIntervalMs: number
    requestTimeoutMs: number
  }
  host: string
  port: number
  publicCdnUrl?: string
  publicSiteUrl?: string
  nats: {
    servers: string[]
    subjectRoot: string
    username?: string
    password?: string
    token?: string
  }
}

const invalidSubjectToken = /[\s*>]/

// The DashScope synchronous ASR endpoint accepts at most 5 minutes of audio per
// request; keep segments safely below that ceiling.
const maxAllowedSegmentMs = 290_000

export interface AiApiConfig {
  apiKey?: string
  baseUrl: string
  model: string
}

export interface AiLlmConfig extends AiApiConfig {
  enableThinking?: boolean
  enabled: boolean
  promptFile: string
  publishSpot: boolean
  schemaFile: string
  stage2Enabled: boolean
  thinkingBudget?: number
  timeoutMs: number
}

export interface AiConfig {
  adminFile: string
  activityWindowMs: number
  asr: AiApiConfig
  backgroundFile: string
  speakerModelFile: string
  coldMinSegmentMs: number
  contextWindowMs: number
  databaseFile: string
  hotMinSegmentMs: number
  hotwordsFile: string
  llm: AiLlmConfig
  maxSegmentMs: number
  persistenceEnabled: boolean
  recordingsDirectory: string
  sessionsFile: string
}

function optional(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim()
  return value || undefined
}

function loadCaptcha(env: NodeJS.ProcessEnv): CaptchaConfig | undefined {
  const enabled = optional(env, 'ALIYUN_CAPTCHA_ENABLED') ?? 'false'
  if (enabled === 'false')
    return undefined
  if (enabled !== 'true')
    throw new Error('ALIYUN_CAPTCHA_ENABLED must be true or false')
  const region = optional(env, 'ALIYUN_CAPTCHA_REGION') ?? 'cn'
  if (region !== 'cn' && region !== 'sgp')
    throw new Error('ALIYUN_CAPTCHA_REGION must be cn or sgp')
  function required(name: string): string {
    const value = optional(env, name)
    if (!value)
      throw new Error(`${name} is required when CAPTCHA is enabled`)
    return value
  }
  return {
    region,
    prefix: required('ALIYUN_CAPTCHA_PREFIX'),
    sceneId: required('ALIYUN_CAPTCHA_SCENE_ID'),
    accessKeyId: required('ALIYUN_CAPTCHA_ACCESS_KEY_ID'),
    accessKeySecret: required('ALIYUN_CAPTCHA_ACCESS_KEY_SECRET'),
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const portText = optional(env, 'PORT') ?? '3000'
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error(`PORT must be an integer between 1 and 65535, got: ${portText}`)

  const servers = (optional(env, 'NATS_SERVERS') ?? 'nats://127.0.0.1:4222')
    .split(',')
    .map(server => server.trim())
    .filter(Boolean)
  if (servers.length === 0)
    throw new Error('NATS_SERVERS must contain at least one server URL')

  const legacySubjectPrefix = optional(env, 'NATS_SUBJECT_PREFIX')
  const configuredSubjectRoot = optional(env, 'NATS_SUBJECT_ROOT')
  if (legacySubjectPrefix)
    throw new Error('NATS_SUBJECT_PREFIX is no longer supported; set NATS_SUBJECT_ROOT and remove NATS_SUBJECT_PREFIX')

  const subjectRoot = configuredSubjectRoot ?? 'iaxmon.nodes'
  if (subjectRoot.startsWith('.') || subjectRoot.endsWith('.') || subjectRoot.includes('..') || invalidSubjectToken.test(subjectRoot))
    throw new Error('NATS_SUBJECT_ROOT is not a valid subject root')

  const username = optional(env, 'NATS_USERNAME')
  const password = optional(env, 'NATS_PASSWORD')
  const token = optional(env, 'NATS_TOKEN')

  if (Boolean(username) !== Boolean(password))
    throw new Error('NATS_USERNAME and NATS_PASSWORD must be set together')
  if (token && username)
    throw new Error('NATS_TOKEN cannot be combined with NATS_USERNAME/NATS_PASSWORD')

  const allmon3BaseUrl = optional(env, 'ALLMON3_BASE_URL') ?? 'http://172.16.211.199/allmon3/'
  const parsedAllmon3Url = new URL(allmon3BaseUrl)
  if (!['http:', 'https:'].includes(parsedAllmon3Url.protocol))
    throw new Error('ALLMON3_BASE_URL must use http or https')
  if (!parsedAllmon3Url.pathname.endsWith('/'))
    parsedAllmon3Url.pathname += '/'

  const refreshIntervalMs = parsePositiveInteger(
    optional(env, 'ALLMON3_REFRESH_INTERVAL_MS') ?? '30000',
    'ALLMON3_REFRESH_INTERVAL_MS',
  )
  const requestTimeoutMs = parsePositiveInteger(
    optional(env, 'ALLMON3_REQUEST_TIMEOUT_MS') ?? '10000',
    'ALLMON3_REQUEST_TIMEOUT_MS',
  )
  const publicCdnUrl = optional(env, 'PUBLIC_CDN_URL')
  const publicSiteUrl = optional(env, 'PUBLIC_SITE_URL')
  const captcha = loadCaptcha(env)

  return {
    ...(captcha ? { captcha } : {}),
    allmon3: {
      baseUrl: parsedAllmon3Url.toString(),
      refreshIntervalMs,
      requestTimeoutMs,
    },
    host: optional(env, 'HOST') ?? '0.0.0.0',
    port,
    ...(publicCdnUrl ? { publicCdnUrl: parseOrigin(publicCdnUrl, 'PUBLIC_CDN_URL') } : {}),
    ...(publicSiteUrl ? { publicSiteUrl: parseOrigin(publicSiteUrl, 'PUBLIC_SITE_URL') } : {}),
    nats: {
      servers,
      subjectRoot,
      ...(username && password ? { username, password } : {}),
      ...(token ? { token } : {}),
    },
  }
}

function parseOrigin(value: string, name: string): string {
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/'
    || url.search || url.hash || url.username || url.password) {
    throw new Error(`${name} must be an HTTP or HTTPS origin`)
  }
  return url.origin
}

function parsePositiveInteger(value: string, name: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1)
    throw new Error(`${name} must be a positive integer, got: ${value}`)
  return parsed
}

// AI settings are always parsed so invalid values fail fast even when no node
// enables AI; the API key requirement is enforced where node definitions are
// known (see application.ts).
export function loadAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  // ASR and LLM are configured independently so they can use different
  // providers. DASHSCOPE_* is only a backwards-compatible alias for ASR.
  const asrApiKey = optional(env, 'AI_ASR_API_KEY') ?? optional(env, 'DASHSCOPE_API_KEY')
  const asrBaseUrl = parseHttpBaseUrl(
    optional(env, 'AI_ASR_BASE_URL') ?? optional(env, 'DASHSCOPE_BASE_URL') ?? 'https://dashscope.aliyuncs.com',
    'AI_ASR_BASE_URL',
  )
  const asrModel = optional(env, 'AI_ASR_MODEL') ?? 'qwen-audio-3.1-asr-flash'

  const llmApiKey = optional(env, 'AI_LLM_API_KEY')
  const llmBaseUrl = parseHttpBaseUrl(
    optional(env, 'AI_LLM_BASE_URL') ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    'AI_LLM_BASE_URL',
  )
  const llmModel = optional(env, 'AI_LLM_MODEL') ?? 'qwen3.7-flash'

  const coldMinSegmentMs = parsePositiveInteger(
    optional(env, 'AI_COLD_MIN_SEGMENT_MS') ?? '5000',
    'AI_COLD_MIN_SEGMENT_MS',
  )
  const hotMinSegmentMs = parsePositiveInteger(
    optional(env, 'AI_HOT_MIN_SEGMENT_MS') ?? '2000',
    'AI_HOT_MIN_SEGMENT_MS',
  )
  const maxSegmentMs = parsePositiveInteger(
    optional(env, 'AI_MAX_SEGMENT_MS') ?? '120000',
    'AI_MAX_SEGMENT_MS',
  )
  if (maxSegmentMs <= Math.max(coldMinSegmentMs, hotMinSegmentMs))
    throw new Error('AI_MAX_SEGMENT_MS must be greater than the minimum segment lengths')
  if (maxSegmentMs > maxAllowedSegmentMs)
    throw new Error(`AI_MAX_SEGMENT_MS must not exceed ${maxAllowedSegmentMs} (DashScope 5 minute limit)`)

  const activityWindowMs = parsePositiveInteger(
    optional(env, 'AI_ACTIVITY_WINDOW_MS') ?? '30000',
    'AI_ACTIVITY_WINDOW_MS',
  )

  const contextWindowMs = parsePositiveInteger(
    optional(env, 'AI_CONTEXT_WINDOW_MS') ?? '300000',
    'AI_CONTEXT_WINDOW_MS',
  )

  const llmEnabledText = optional(env, 'AI_LLM_ENABLED') ?? 'true'
  if (llmEnabledText !== 'true' && llmEnabledText !== 'false')
    throw new Error('AI_LLM_ENABLED must be "true" or "false"')

  const llmStage2EnabledText = optional(env, 'AI_LLM_STAGE2_ENABLED') ?? 'false'
  if (llmStage2EnabledText !== 'true' && llmStage2EnabledText !== 'false')
    throw new Error('AI_LLM_STAGE2_ENABLED must be "true" or "false"')

  const llmPublishSpotText = optional(env, 'AI_LLM_PUBLISH_SPOT') ?? 'true'
  if (llmPublishSpotText !== 'true' && llmPublishSpotText !== 'false')
    throw new Error('AI_LLM_PUBLISH_SPOT must be "true" or "false"')

  const persistenceEnabledText = optional(env, 'AI_PERSISTENCE_ENABLED') ?? 'false'
  if (persistenceEnabledText !== 'true' && persistenceEnabledText !== 'false')
    throw new Error('AI_PERSISTENCE_ENABLED must be "true" or "false"')

  // Qwen models think by default, which regularly blows the non-streaming
  // timeout. Other providers may reject the Qwen-only enable_thinking field,
  // so only send it by default for Qwen models.
  const llmEnableThinkingText = optional(env, 'AI_LLM_ENABLE_THINKING')
  if (llmEnableThinkingText !== undefined && llmEnableThinkingText !== 'true' && llmEnableThinkingText !== 'false')
    throw new Error('AI_LLM_ENABLE_THINKING must be "true" or "false"')
  const llmEnableThinking = llmEnableThinkingText !== undefined
    ? llmEnableThinkingText === 'true'
    : (llmModel.startsWith('qwen') ? false : undefined)
  const llmThinkingBudgetText = optional(env, 'AI_LLM_THINKING_BUDGET')
  const llmThinkingBudget = llmThinkingBudgetText !== undefined
    ? parsePositiveInteger(llmThinkingBudgetText, 'AI_LLM_THINKING_BUDGET')
    : undefined
  const llmTimeoutMs = parsePositiveInteger(
    optional(env, 'AI_LLM_TIMEOUT_MS') ?? '30000',
    'AI_LLM_TIMEOUT_MS',
  )
  const databaseFile = resolveProjectPath(optional(env, 'AI_DATABASE_FILE') ?? 'data/ai.sqlite')
  const recordingsDirectory = resolveProjectPath(optional(env, 'AI_RECORDINGS_DIR') ?? `${dirname(databaseFile)}/rec`)

  return {
    adminFile: resolveProjectPath(optional(env, 'AI_ADMIN_FILE') ?? 'config/admin.json'),
    activityWindowMs,
    asr: {
      ...(asrApiKey ? { apiKey: asrApiKey } : {}),
      baseUrl: asrBaseUrl,
      model: asrModel,
    },
    backgroundFile: resolveProjectPath(optional(env, 'AI_BACKGROUND_FILE') ?? 'config/background.txt'),
    speakerModelFile: resolveProjectPath(optional(env, 'AI_SPEAKER_MODEL_FILE') ?? `config/models/${SPEAKER_MODEL_NAME}`),
    coldMinSegmentMs,
    contextWindowMs,
    databaseFile,
    hotMinSegmentMs,
    hotwordsFile: resolveProjectPath(optional(env, 'AI_HOTWORDS_FILE') ?? 'config/hotwords.json'),
    llm: {
      ...(llmApiKey ? { apiKey: llmApiKey } : {}),
      baseUrl: llmBaseUrl,
      ...(llmEnableThinking !== undefined ? { enableThinking: llmEnableThinking } : {}),
      enabled: llmEnabledText === 'true',
      model: llmModel,
      promptFile: resolveProjectPath(optional(env, 'AI_LLM_PROMPT_FILE') ?? 'config/prompt.txt'),
      publishSpot: llmPublishSpotText === 'true',
      schemaFile: resolveProjectPath(optional(env, 'AI_LLM_SCHEMA_FILE') ?? 'config/schema.json'),
      stage2Enabled: llmStage2EnabledText === 'true',
      ...(llmThinkingBudget !== undefined ? { thinkingBudget: llmThinkingBudget } : {}),
      timeoutMs: llmTimeoutMs,
    },
    maxSegmentMs,
    persistenceEnabled: persistenceEnabledText === 'true',
    recordingsDirectory,
    sessionsFile: resolveProjectPath(optional(env, 'AI_SESSIONS_FILE') ?? 'data/sessions.json'),
  }
}

function parseHttpBaseUrl(value: string, name: string): string {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error(`${name} must use http or https`)
  return url.toString().replace(/\/+$/, '')
}

function resolveProjectPath(value: string): string {
  if (isAbsolute(value))
    return value
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../..', value)
}
