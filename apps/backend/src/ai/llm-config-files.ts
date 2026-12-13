import { readFileSync } from 'node:fs'
import { logTimestamp } from './asr-context-files.js'
import { compileCallsignExtractionShape, isCallsignExtractionSchema } from './callsign-extraction.js'
import { compileSchema } from './schema-validator.js'

export interface LoadedLlmConfig {
  schema: Record<string, unknown>
  systemPrompt: string
  validate: (value: unknown) => string | undefined
}

export interface LlmConfigFilePaths {
  promptFile: string
  schemaFile: string
}

export function loadLlmConfig({ promptFile, schemaFile }: LlmConfigFilePaths): LoadedLlmConfig | undefined {
  const prompt = readLlmFile(promptFile, '提示词')?.trim()
  const raw = readLlmFile(schemaFile, 'schema')
  if (!prompt || raw === undefined)
    return undefined

  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      console.warn(`${logTimestamp()} [AI]: schema 文件必须是 JSON 对象，跳过识别`)
      return undefined
    }

    const schema = value as Record<string, unknown>
    if (!isCallsignExtractionSchema(schema)) {
      console.warn(`${logTimestamp()} [AI]: schema 文件与呼号识别格式不兼容，跳过识别`)
      return undefined
    }

    const validate = compileSchema(schema)
    if (!compileCallsignExtractionShape(schema)) {
      console.warn(`${logTimestamp()} [AI]: schema 无法用于校验呼号候选，跳过识别`)
      return undefined
    }
    return {
      schema,
      systemPrompt: `${prompt}\n\n只输出符合以下schema的JSON：\n${JSON.stringify(schema)}`,
      validate,
    }
  }
  catch (error) {
    console.warn(`${logTimestamp()} [AI]: schema 文件解析失败，跳过识别: ${errorMessage(error)}`)
    return undefined
  }
}

function readLlmFile(path: string, label: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  }
  catch (error) {
    if (!isMissingFile(error))
      console.warn(`${logTimestamp()} [AI]: ${label} 文件读取失败 ${path}: ${errorMessage(error)}`)
    return undefined
  }
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
