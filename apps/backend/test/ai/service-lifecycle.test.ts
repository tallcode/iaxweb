import type { TranscriptionContext } from '../../src/ai/asr-client.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AsrClient } from '../../src/ai/asr-client.js'
import { LlmParser } from '../../src/ai/llm-parser.js'
import { AudioQualityService } from '../../src/ai/quality/audio-quality.js'
import { AiService } from '../../src/ai/service.js'
import { loadAiConfig } from '../../src/config.js'
import { SignalingService } from '../../src/signaling/service.js'

const asrContext = { background: undefined, hotwords: {} }

test('AI stop does not close an injected repository owned by the server', () => {
  let closes = 0
  const repository = {
    find: () => undefined,
    insert() {},
    updateAutomaticCallsign: () => false,
    close() { closes++ },
  }
  const config = loadAiConfig({ AI_PERSISTENCE_ENABLED: 'true', AI_LLM_ENABLED: 'false' })
  const service = new AiService({ asrContext, config, nodeIds: [], repository })
  service.stop()
  service.stop()
  assert.equal(closes, 0)
  repository.close()
  assert.equal(closes, 1)
})

test('persistence must be provided explicitly instead of opening another database', () => {
  const config = loadAiConfig({ AI_PERSISTENCE_ENABLED: 'true', AI_LLM_ENABLED: 'false' })
  assert.throws(() => new AiService({ asrContext, config, nodeIds: [] }), /injected recognition repository/)
})

test('pausing cancels the active callsign result but preserves recent ASR text on resume', async (t) => {
  const contexts: Array<string | undefined> = []
  const onSpot = t.mock.fn()
  const config = loadAiConfig({ AI_COLD_MIN_SEGMENT_MS: '1', AI_HOT_MIN_SEGMENT_MS: '1' })
  const service = new AiService({ asrContext, config, nodeIds: ['1900'], onSpot })
  t.after(() => service.stop())
  t.mock.method(AsrClient.prototype, 'transcribe', async (_wav: Uint8Array, context: TranscriptionContext) => {
    contexts.push(context.previous)
    return '这里是 BG5ABC'
  })
  t.mock.method(AudioQualityService.prototype, 'check', async () => ({ status: 'passed', reason: null, metrics: null }))
  t.mock.method(SignalingService.prototype, 'decode', async () => [])
  t.mock.method(LlmParser.prototype, 'parse', async () => {
    if (contexts.length === 1)
      service.setEnabled('1900', false)
    return { callsign: 'BG5ABC', algorithm: 'stage1_text' as const }
  })

  const frame = new Uint8Array(170).fill(0x80, 10)
  frame.set([1, 1])
  async function transmit() {
    service.onEvent('1900', JSON.stringify({ type: 'start', timestamp: 0 }))
    service.pushFrame('1900', frame)
    service.onEvent('1900', JSON.stringify({ type: 'stop', duration_ms: 20 }))
    await setImmediate()
  }
  await transmit()
  assert.equal(onSpot.mock.callCount(), 0)
  service.setEnabled('1900', true)
  await transmit()
  assert.equal(onSpot.mock.callCount(), 1)
  assert.deepEqual(contexts, [undefined, '这里是 BG5ABC'])
})
