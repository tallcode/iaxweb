import assert from 'node:assert/strict'
import test from 'node:test'
import { TranscriptHistory } from '../../src/ai/transcript-history.js'

test('empty transcripts do not enter either context', () => {
  const transcripts = new TranscriptHistory(300_000)
  transcripts.add({ id: 'empty', text: '' })
  assert.equal(transcripts.asrContext(), undefined)
  assert.deepEqual(transcripts.llmTurns(), [])
})

test('history snapshots raw text and provenance without audio or later recognition results', () => {
  const transcripts = new TranscriptHistory(300_000)
  const input = {
    id: 'first',
    text: '第一条原始',
    transmissionId: 'tx',
    partIndex: 0,
    payloads: [new Uint8Array(1_000)],
    corrected: '第一条纠错',
    callsign: 'BG5XXX',
  }
  transcripts.add(input)
  input.text = '修改后的文本'
  const history = transcripts.llmTurns()
  transcripts.add({ id: 'second', text: '第二条原始', transmissionId: 'tx', partIndex: 1 })
  assert.deepEqual(history, [{ id: 'first', text: '第一条原始', transmissionId: 'tx', partIndex: 0 }])
  history[0]!.text = '修改后的历史'
  assert.equal(transcripts.asrContext(), '第一条原始\n第二条原始')
})

test('retains a paused node’s history only through the configured age limit', () => {
  let time = 1_000_000
  const transcripts = new TranscriptHistory(300_000, () => time)
  transcripts.add({ id: 'old', text: '旧的' })
  time += 300_000
  assert.equal(transcripts.asrContext(), '旧的')
  time++
  assert.deepEqual(transcripts.llmTurns(), [])
  assert.equal(transcripts.asrContext(), undefined)
})

test('caps retained transcripts even within a long context window', () => {
  const transcripts = new TranscriptHistory(300_000)
  for (let index = 0; index <= 500; index++)
    transcripts.add({ id: String(index), text: '甲' })
  const turns = transcripts.llmTurns()
  assert.equal(turns.length, 500)
  assert.equal(turns[0]?.id, '1')
  assert.equal(turns.at(-1)?.id, '500')
})

test('both contexts drop oldest turns first and count separators in the budget', () => {
  const transcripts = new TranscriptHistory(300_000)
  for (const word of ['甲', '乙', '丙'])
    transcripts.add({ id: word, text: word.repeat(120) })

  assert.equal(transcripts.asrContext(241), `${'乙'.repeat(120)}\n${'丙'.repeat(120)}`)
  assert.equal(transcripts.asrContext(240), '丙'.repeat(120))
  assert.deepEqual(transcripts.llmTurns(241).map(turn => turn.id), ['乙', '丙'])
  assert.deepEqual(transcripts.llmTurns(240).map(turn => turn.id), ['丙'])
})

test('only ASR may use a partial oversized transcript', () => {
  const transcripts = new TranscriptHistory(300_000)
  transcripts.add({ id: 'long', text: '头'.repeat(100) + '尾'.repeat(400) })
  assert.equal(transcripts.asrContext(380), '尾'.repeat(380))
  assert.equal(transcripts.asrContext(0), undefined)
  assert.deepEqual(transcripts.llmTurns(380), [])
})
