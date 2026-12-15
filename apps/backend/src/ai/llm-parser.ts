import type { RadioSignal, SpeakerMatch } from '@iaxweb/contracts'
import type { CallsignExtraction, PreparedCallsignExtraction } from './callsign/callsign-extraction.js'
import type { LlmClientOptions } from './llm-client.js'
import type { LlmConfigFilePaths, LoadedLlmConfig } from './llm-config-files.js'
import type { TranscriptTurn } from './transcript-history.js'
import { hasCallsignTrigger, prepareCallsignExtraction, resolveCallsign } from './callsign/callsign-extraction.js'
import { LlmClient } from './llm-client.js'
import { loadLlmConfig } from './llm-config-files.js'

export { LlmError } from './llm-client.js'
export { validateAgainstSchema } from './schema-validator.js'

export interface ParsedTranscript {
  callsign?: string | undefined
  algorithm?: 'stage1_text' | 'stage2_feature'
  extraction?: CallsignExtraction
  prepared?: PreparedCallsignExtraction
}

export interface LlmParserOptions extends LlmClientOptions, LlmConfigFilePaths {
  model: string
  enableThinking?: boolean
  thinkingBudget?: number
}

// One model request extracts identity and spelling; all final matching is code.
// The raw ASR text is preserved. Phonetic correction only opens the entry gate.
export class LlmParser {
  private readonly client: LlmClient
  private readonly config: LoadedLlmConfig | undefined
  private readonly isDeepSeek: boolean

  constructor(private readonly options: LlmParserOptions) {
    this.client = new LlmClient(options)
    this.config = loadLlmConfig(options)
    this.isDeepSeek = /(?:^|\.)deepseek\.com$/i.test(new URL(options.baseUrl).hostname)
  }

  async parse(
    transcript: string,
    history?: string | readonly TranscriptTurn[],
    metadata: Omit<TranscriptTurn, 'text'> = { id: 'current' },
    signal?: AbortSignal,
  ): Promise<ParsedTranscript | undefined> {
    const config = this.config
    if (!config)
      return undefined
    if (!hasCallsignTrigger(transcript))
      return {}
    const turns = (typeof history === 'string' ? [{ id: 'history', text: history }] : history ?? [])
      .filter(turn => turn.id !== metadata.id)
    const body = {
      ...this.thinkingParams(),
      model: this.options.model,
      temperature: 0.1,
      max_tokens: 6500,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: config.systemPrompt },
        { role: 'user', content: JSON.stringify({ current: { ...metadata, text: transcript }, history: turns }) },
      ],
    }
    const raw = parseJsonObject(await this.client.requestWithRetry(body, signal))
    const prepared = raw && prepareCallsignExtraction(raw, { ...metadata, text: transcript }, turns, config.schema)
    if (!prepared || config.validate(prepared.extraction))
      return {}
    // A text correction must wait until feature and tail exact matches have
    // had their turn. Only exact text evidence and direct high spelled self
    // may finish before the supporting sources have settled.
    const { callsign, algorithm } = resolveCallsign(prepared, [], [], { allowCompactCorrection: false })
    return { extraction: prepared.extraction, prepared, ...(callsign && algorithm ? { callsign, algorithm } : {}) }
  }

  // Supporting sources are matched against the same validated extraction.
  // Algorithm identity follows the self-report source, not the supporting one.
  resolve(
    parsed: ParsedTranscript,
    matches: readonly Pick<SpeakerMatch, 'callsign' | 'confidence'>[] = [],
    signals: readonly RadioSignal[] = [],
  ): Pick<ParsedTranscript, 'callsign' | 'algorithm'> | undefined {
    if (!parsed.prepared)
      return undefined
    const { callsign, algorithm } = resolveCallsign(parsed.prepared, matches, signals)
    return callsign && algorithm ? { callsign, algorithm } : undefined
  }

  private thinkingParams(): Record<string, unknown> {
    const { enableThinking, thinkingBudget } = this.options
    if (this.isDeepSeek)
      return { thinking: { type: enableThinking ? 'enabled' : 'disabled' } }
    return {
      ...(enableThinking !== undefined ? { enable_thinking: enableThinking } : {}),
      ...(thinkingBudget !== undefined ? { thinking_budget: thinkingBudget } : {}),
    }
  }
}

function parseJsonObject(content: string): Record<string, unknown> | undefined {
  const trimmed = content.trim()
  if (!trimmed)
    return undefined
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const candidates = [unfenced]
  const start = unfenced.indexOf('{')
  const end = unfenced.lastIndexOf('}')
  if (start !== -1 && end > start)
    candidates.push(unfenced.slice(start, end + 1))
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate)
      if (typeof value === 'object' && value !== null && !Array.isArray(value))
        return value as Record<string, unknown>
    }
    catch {
      continue
    }
  }
  return undefined
}
