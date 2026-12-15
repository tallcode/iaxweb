import type { ModelClientOptions } from './model-request.js'
import { ModelRequest } from './model-request.js'

export type LlmClientOptions = ModelClientOptions

export class LlmClient {
  private readonly request: ModelRequest

  constructor(options: LlmClientOptions) {
    this.request = new ModelRequest(options, '/chat/completions', [1_000], LlmError)
  }

  async requestWithRetry(body: unknown, signal?: AbortSignal): Promise<string> {
    return this.request.withRetry(() => this.requestOnce(body, signal), signal)
  }

  async requestOnce(body: unknown, signal?: AbortSignal): Promise<string> {
    const { response, text } = await this.request.post(body, signal)
    if (!response.ok)
      throw new LlmError(`HTTP ${response.status}: ${text.slice(0, 200)}`, response.status)

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    }
    catch {
      throw new LlmError(`响应不是有效 JSON: ${text.slice(0, 200)}`)
    }

    const choices = (parsed as { choices?: Array<{ message?: { content?: unknown } }> }).choices
    const content = choices?.[0]?.message?.content
    if (typeof content !== 'string')
      throw new LlmError(`响应中没有文本: ${text.slice(0, 200)}`)
    return content
  }
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'LlmError'
  }
}
