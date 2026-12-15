import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AsrClient, AsrError } from '../../src/ai/asr-client.js'
import { LlmClient, LlmError } from '../../src/ai/llm-client.js'

function interruptedResponse(status = 200): Response {
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new TypeError('connection reset'))
    },
  }), { status })
}

function pendingResponse(signal: AbortSignal, onRead?: () => void): Response {
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      signal.addEventListener('abort', () => controller.error(new Error('stream closed')), { once: true })
      onRead?.()
    },
  }, { highWaterMark: 0 }))
}

for (const client of ['ASR', 'LLM'] as const) {
  function request(fetchImpl: typeof fetch, signal?: AbortSignal, timeoutMs = 1_000) {
    const options = { apiKey: 'test-key', baseUrl: 'https://model.example', fetchImpl, retryDelaysMs: [0], timeoutMs }
    return client === 'ASR'
      ? new AsrClient({ ...options, model: 'asr' }).transcribe(new Uint8Array(1), {}, signal)
      : new LlmClient(options).requestWithRetry({}, signal)
  }

  function success(): Response {
    return Response.json(client === 'ASR' ? { output: { text: 'ok' } } : { choices: [{ message: { content: 'ok' } }] })
  }

  test(`${client} retries transport failures before and after receiving headers`, async () => {
    for (const afterHeaders of [false, true]) {
      let attempts = 0
      const result = await request(async () => {
        if (++attempts > 1)
          return success()
        if (afterHeaders)
          return interruptedResponse()
        throw new TypeError('fetch failed')
      })
      assert.equal(result, 'ok')
      assert.equal(attempts, 2)
    }
  })

  test(`${client} retries a timed-out body with a new per-attempt signal`, async () => {
    const signals: AbortSignal[] = []
    const result = await request(async (_, init) => {
      const signal = init!.signal!
      signals.push(signal)
      return signals.length === 1 ? pendingResponse(signal) : success()
    }, undefined, 10)
    assert.equal(result, 'ok')
    assert.deepEqual(signals.map(signal => signal.aborted), [true, false])
  })

  test(`${client} propagates caller cancellation while reading the body without retrying`, async () => {
    const controller = new AbortController()
    const reason = new Error('recognition paused')
    let attempts = 0
    await assert.rejects(request(async (_, init) => {
      attempts++
      return pendingResponse(init!.signal!, () => controller.abort(reason))
    }, controller.signal), error => error === reason)
    assert.equal(attempts, 1)
  })

  test(`${client} preserves known client errors even when the error body is interrupted`, async () => {
    let attempts = 0
    const RequestError = client === 'ASR' ? AsrError : LlmError
    await assert.rejects(request(async () => {
      attempts++
      return interruptedResponse(401)
    }), error => error instanceof RequestError && error.status === 401)
    assert.equal(attempts, 1)
  })
}
