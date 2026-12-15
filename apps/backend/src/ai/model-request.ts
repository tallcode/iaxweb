import { setTimeout as sleep } from 'node:timers/promises'
import { errorMessage } from '../logging.js'

export interface ModelClientOptions {
  apiKey: string
  baseUrl: string
  fetchImpl?: typeof fetch
  retryDelaysMs?: number[]
  timeoutMs?: number
}

type ModelError = new (message: string, status?: number) => Error & { readonly status?: number | undefined }

export class ModelRequest {
  private readonly apiKey: string
  private readonly url: string
  private readonly fetchImpl: typeof fetch
  private readonly retryDelaysMs: readonly number[]
  private readonly timeoutMs: number

  constructor(options: ModelClientOptions, path: string, defaultDelays: readonly number[], private readonly RequestError: ModelError) {
    this.apiKey = options.apiKey
    this.url = `${options.baseUrl}${path}`
    this.fetchImpl = options.fetchImpl ?? fetch
    this.retryDelaysMs = options.retryDelaysMs ?? defaultDelays
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  async withRetry(request: () => Promise<string>, signal?: AbortSignal): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      try {
        return await request()
      }
      catch (error) {
        signal?.throwIfAborted()
        const delay = this.retryDelaysMs[attempt]
        if (delay === undefined || !(error instanceof this.RequestError))
          throw error
        if (error.status !== undefined && error.status !== 429 && error.status < 500)
          throw error
        await sleep(delay, undefined, { signal })
      }
    }
  }

  async post(body: unknown, signal?: AbortSignal): Promise<{ response: Response, text: string }> {
    signal?.throwIfAborted()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
    let response: Response | undefined
    try {
      response = await this.fetchImpl(this.url, {
        body: JSON.stringify(body),
        headers: {
          'authorization': `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: requestSignal,
      })
      const text = await response.text()
      requestSignal.throwIfAborted()
      return { response, text }
    }
    catch (error) {
      signal?.throwIfAborted()
      // Preserve known HTTP failures such as a 401 even if the body was cut short.
      const status = response?.ok ? undefined : response?.status
      const detail = errorMessage(error)
      throw new this.RequestError(`网络错误: ${detail}`, status)
    }
    finally {
      clearTimeout(timer)
    }
  }
}
