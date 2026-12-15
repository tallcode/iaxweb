import assert from 'node:assert/strict'
import test from 'node:test'
import { SpeakerExtractor } from '../../src/ai/speaker/speaker-extractor.js'
import { createSpeakerMeasurements } from '../../src/ai/speaker/speaker-measurements.js'
import { SPEAKER_IDLE_TIMEOUT_MS } from '../../src/ai/speaker/speaker-resources.js'

test('insufficient voiced audio does not start a native worker', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    assert.equal((await extractor.extract(new Float32Array(8000), 999)).status, 'unavailable')
  }
  finally { extractor.stop() }
})

test('timeout rejects the bounded queue, and no process retries during backoff', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  const measurements = createSpeakerMeasurements()
  const queuedMeasurements = createSpeakerMeasurements()
  try {
    const first = assert.rejects(extractor.extract(new Float32Array(8000), 1000, undefined, measurements), /timed out/)
    const measuredQueued = assert.rejects(extractor.extract(new Float32Array(8000), 1000, undefined, queuedMeasurements), /timed out/)
    const queued = Array.from({ length: 3 }, () => assert.rejects(extractor.extract(new Float32Array(8000), 1000), /timed out/))
    await assert.rejects(extractor.extract(new Float32Array(8000), 1000), /queue full/)
    t.mock.timers.tick(60_000)
    await Promise.all([first, measuredQueued, ...queued])
    assert.equal(typeof measurements.processTotalMs, 'number')
    assert.equal(typeof measurements.processExitMs, 'number')
    assert.equal(typeof queuedMeasurements.queueWaitMs, 'number')
    assert.equal(queuedMeasurements.processTotalMs, null)
    await assert.rejects(extractor.extract(new Float32Array(8000), 1000), /timed out/)
  }
  finally { extractor.stop() }
})

test('oversized recordings are rejected before starting native inference', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    const result = await extractor.extract(new Float32Array(60 * 8000 + 1), 60_000)
    assert.equal(result.status, 'unavailable')
    assert.equal(result.reason, 'audio_too_long_60s')
    assert.equal(extractor.backingOff, false)
  }
  finally { extractor.stop() }
})

test('shutdown rejects in-flight work and prevents future extraction', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  const pending = assert.rejects(extractor.extract(new Float32Array(8000), 1000), /stopped/)
  const queued = assert.rejects(extractor.extract(new Float32Array(8000), 1000), /stopped/)
  extractor.stop()
  await Promise.all([pending, queued])
  await assert.rejects(extractor.extract(new Float32Array(8000), 1000), /stopped/)
})

test('queue waiting time is excluded from each extraction timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    // Silent audio is rejected by quality checking, without loading a model.
    const first = extractor.extract(new Float32Array(8000), 1000)
    const second = extractor.extract(new Float32Array(8000), 1000)
    t.mock.timers.tick(50_000)
    assert.equal((await first).status, 'unavailable')
    t.mock.timers.tick(20_000)
    assert.equal((await second).status, 'unavailable')
  }
  finally { extractor.stop() }
})

test('cancelling a queued request releases its slot without cancelling the running task', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  const controller = new AbortController()
  const measurements = createSpeakerMeasurements()
  try {
    const first = extractor.extract(new Float32Array(8000), 1000)
    const cancelled = assert.rejects(extractor.extract(new Float32Array(8000), 1000, controller.signal, measurements), /cancelled/)
    controller.abort()
    await cancelled
    assert.equal(typeof measurements.queueWaitMs, 'number')
    assert.equal(measurements.processTotalMs, null)
    assert.equal((await first).status, 'unavailable')
    assert.equal(extractor.backingOff, false)
  }
  finally { extractor.stop() }
})

test('quality rejection measures the worker but leaves inference stages unexecuted', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  const measurements = createSpeakerMeasurements()
  try {
    const result = await extractor.extract(new Float32Array(8000), 1000, undefined, measurements)
    assert.equal(result.status, 'unavailable')
    assert.equal(typeof measurements.processStartupMs, 'number')
    assert.equal(typeof measurements.qualityCheckMs, 'number')
    assert.equal(measurements.processExitMs, null)
    assert.equal(typeof measurements.processTotalMs, 'number')
    assert.equal(measurements.modelValidationMs, null)
    assert.equal(measurements.modelLoadMs, null)
    assert.equal(measurements.embeddingComputeMs, null)
  }
  finally { extractor.stop() }
})

test('idle resident workers are not busy and are reused without another startup', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    const first = createSpeakerMeasurements()
    await extractor.extract(new Float32Array(8000), 1000, undefined, first)
    assert.equal(typeof first.processStartupMs, 'number')
    assert.equal(extractor.busy, false)
    const second = createSpeakerMeasurements()
    await extractor.extract(new Float32Array(8000), 1000, undefined, second)
    assert.equal(second.processStartupMs, null)
    assert.equal(typeof second.qualityCheckMs, 'number')
    assert.equal(second.processExitMs, null)
  }
  finally { extractor.stop() }
})

test('a resident worker keeps serving past twenty jobs without a count-based recycle', async () => {
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    for (let index = 0; index < 25; index++) {
      const measurements = createSpeakerMeasurements()
      await extractor.extract(new Float32Array(8000), 1000, undefined, measurements)
      assert.equal(typeof measurements.qualityCheckMs, 'number')
      if (index > 0)
        assert.equal(measurements.processStartupMs, null)
      assert.equal(measurements.processExitMs, null)
    }
    const next = createSpeakerMeasurements()
    await extractor.extract(new Float32Array(8000), 1000, undefined, next)
    assert.equal(next.processStartupMs, null)
    assert.equal(extractor.backingOff, false)
  }
  finally { extractor.stop() }
})

test('idle recycling closes the old process before a new request starts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const extractor = new SpeakerExtractor('/missing/model.onnx')
  try {
    await extractor.extract(new Float32Array(8000), 1000)
    t.mock.timers.tick(120_000)
    const stillWarm = createSpeakerMeasurements()
    await extractor.extract(new Float32Array(8000), 1000, undefined, stillWarm)
    assert.equal(stillWarm.processStartupMs, null)
    t.mock.timers.tick(SPEAKER_IDLE_TIMEOUT_MS)
    const measurements = createSpeakerMeasurements()
    assert.equal((await extractor.extract(new Float32Array(8000), 1000, undefined, measurements)).status, 'unavailable')
    assert.equal(typeof measurements.processStartupMs, 'number')
  }
  finally { extractor.stop() }
})
