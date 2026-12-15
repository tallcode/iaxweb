import type { SpotEvent } from '@iaxweb/contracts'
import type { TestContext } from 'node:test'
import type { RecognitionRepository } from '../../src/records/ports.js'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AsrClient } from '../../src/ai/asr-client.js'
import { LlmParser } from '../../src/ai/llm-parser.js'
import { AudioQualityService } from '../../src/ai/quality/audio-quality.js'
import { SegmentRecognition } from '../../src/ai/segment-recognition.js'
import { TranscriptHistory } from '../../src/ai/transcript-history.js'
import { loadAiConfig } from '../../src/config.js'
import { RecordRepository } from '../../src/records/record-repository.js'
import { SignalingService } from '../../src/signaling/service.js'

const callsign = 'BG5ABC'

async function recognize(t: TestContext, repository?: RecognitionRepository) {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-service-spots-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  t.mock.method(AsrClient.prototype, 'transcribe', async () => `这里是 ${callsign}`)
  t.mock.method(AudioQualityService.prototype, 'check', async () => ({ status: 'passed', reason: null, metrics: null }))
  t.mock.method(SignalingService.prototype, 'decode', async () => [])
  t.mock.method(LlmParser.prototype, 'parse', async () => ({ callsign, algorithm: 'stage1_text' as const }))
  const config = loadAiConfig({ AI_PERSISTENCE_ENABLED: repository ? 'true' : 'false', AI_RECORDINGS_DIR: directory })
  const spots: SpotEvent[] = []
  const recognition = new SegmentRecognition({
    asrContext: { background: undefined, hotwords: {} },
    config,
    ...(repository ? { repository } : {}),
    onSpot: spot => spots.push(spot),
  })
  t.after(() => recognition.stop())
  await recognition.process('1900', new TranscriptHistory(config.contextWindowMs), {
    capturedAt: '2026-12-15T00:00:00.000Z',
    durationMs: 2000,
    voicedMs: 1500,
    payloads: [new Uint8Array(16_000).fill(255)],
  })
  return spots
}

for (const failure of ['throw', 'return false'] as const) {
  test(`a failed automatic callsign update (${failure}) suppresses the spot even if a matching row is readable`, async (t) => {
    const repository = new RecordRepository(':memory:')
    t.after(() => repository.close())
    const update = t.mock.fn(() => {
      if (failure === 'throw')
        throw new Error('write failed')
      return false
    })
    const spots = await recognize(t, {
      insert(nodeId, record) {
        repository.insert(nodeId, record)
        repository.updateAutomaticCallsign({ ...record, callsign })
      },
      updateAutomaticCallsign: update,
      find: id => repository.find(id),
    })
    assert.equal(update.mock.callCount(), 1)
    assert.equal(repository.list(1, 1).items[0]?.effectiveCallsign, callsign)
    assert.deepEqual(spots, [])
  })
}

for (const change of ['different effective callsign', 'manual confirmation'] as const) {
  test(`an automatic spot respects a concurrent ${change}`, async (t) => {
    const repository = new RecordRepository(':memory:')
    t.after(() => repository.close())
    const spots = await recognize(t, {
      insert: (nodeId, record) => repository.insert(nodeId, record),
      updateAutomaticCallsign(record) {
        const saved = repository.updateAutomaticCallsign(record)
        if (change === 'manual confirmation')
          repository.updateManualReview(record.id, { callsign })
        else
          repository.updateAutomaticCallsign({ ...record, callsign: 'BG5XYZ' })
        return saved
      },
      find: id => repository.find(id),
    })
    const current = repository.list(1, 1).items[0]!
    assert.equal(current.effectiveCallsign, change === 'manual confirmation' ? callsign : 'BG5XYZ')
    assert.equal(current.manualCallsign, change === 'manual confirmation' ? callsign : null)
    assert.deepEqual(spots, [])
  })
}

test('automatic spots still publish without persistence', async (t) => {
  const spots = await recognize(t)
  assert.deepEqual(spots.map(spot => spot.callsign), [callsign])
})

test('a failed transcript insert stops callsign writes and is not reported as a model error', async (t) => {
  const warnings: string[] = []
  t.mock.method(console, 'warn', (message: string) => warnings.push(message))
  const updateAutomaticCallsign = t.mock.fn(() => true)
  const spots = await recognize(t, {
    insert() {
      throw new Error('insert failed')
    },
    updateAutomaticCallsign,
    find: () => undefined,
  })
  assert.equal(updateAutomaticCallsign.mock.callCount(), 0)
  assert.deepEqual(spots, [])
  assert.ok(warnings.some(message => /录音记录保存失败.*insert failed/.test(message)))
  assert.ok(!warnings.some(message => /ASR 失败|LLM 解析失败/.test(message)))
})

test('automatic spots require a readable matching row when persistence is enabled', async (t) => {
  const repository = new RecordRepository(':memory:')
  t.after(() => repository.close())
  const spots = await recognize(t, repository)
  assert.equal(spots.length, 1)
  assert.equal(repository.find(spots[0]!.id)?.effectiveCallsign, spots[0]!.callsign)
})

test('a failed check of the effective callsign prevents publication and is logged separately', async (t) => {
  const warnings: string[] = []
  t.mock.method(console, 'warn', (message: string) => warnings.push(message))
  const spots = await recognize(t, {
    insert() {},
    updateAutomaticCallsign: () => true,
    find() {
      throw new Error('read failed')
    },
  })
  assert.deepEqual(spots, [])
  assert.ok(warnings.some(message => /Spot 发布失败.*read failed/.test(message)))
})
