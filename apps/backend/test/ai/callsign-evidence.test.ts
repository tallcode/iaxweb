import assert from 'node:assert/strict'
import test from 'node:test'
import { extractCallsignEvidence } from '../../src/ai/callsign/callsign-evidence.js'
import { buildDisplayTranscript } from '../../src/ai/callsign/corrected-transcript.js'

function evidenceFor(text: string) {
  return extractCallsignEvidence({ id: 'current', text })
}

test('compact callsigns and directly spoken letters do not create spelling evidence', () => {
  for (const text of ['这里是 BG5ATV', '这里是 B G 五 A T V', '这里是 BD1ESL'])
    assert.deepEqual(evidenceFor(text), [])
})

test('keeps full explanation words and original offsets, including X Ray', () => {
  const text = '这里是 Bravo Golf Five Golf X Ray Delta'
  const evidence = evidenceFor(text)
  assert.deepEqual(evidence.map(item => item.callsign), ['BG5GXD'])
  assert.equal(text.slice(evidence[0]!.start, evidence[0]!.end), evidence[0]?.quote)
})

test('matches contiguous Chinese explanation words using the existing vocabulary', () => {
  assert.deepEqual(evidenceFor('这里是补拉窝高尔夫五阿尔法探戈维克托').map(item => item.callsign), ['BG5ATV'])
})

test('display corrections preserve the original evidence and character offsets', () => {
  for (const source of ['flower', '布拉沃', '补拉窝']) {
    const spelling = `Bravo Golf Five Foxtrot ${source} Tango`
    const text = `这里是 ${spelling}。`
    const evidence = evidenceFor(text)
    assert.deepEqual(evidence.map(item => item.callsign), ['BG5FBT'])
    assert.equal(evidence[0]?.quote, spelling)
    const display = buildDisplayTranscript(text)
    assert.equal(display.text, '这里是 Bravo Golf Five Foxtrot Bravo Tango。')
    assert.deepEqual(display.corrections.map(item => text.slice(item.start, item.end)), [source])
  }
})

test('ordinary words and isolated number homophones do not create spelling evidence', () => {
  for (const text of ['please bring the flowers over here', 'thank you for your help', 'please turn to four', '收到，谢谢，再见'])
    assert.deepEqual(evidenceFor(text), [])
})

test('accepts a complete suffix next to its prefix without borrowing a third-party suffix', () => {
  assert.deepEqual(evidenceFor('这里是 BG5TOX，尾号 Tango Oscar X Ray').map(item => item.callsign), ['BG5TOX'])
  assert.deepEqual(evidenceFor('这里是 BG5ABC。我抄到对方尾号 Delta Echo Foxtrot'), [])
})

test('does not truncate complete three-letter suffixes or collapse repeated suffix letters', () => {
  assert.deepEqual(evidenceFor('Bravo Golf Five Alpha Bravo Charlie').map(item => item.callsign), ['BG5ABC'])
  assert.deepEqual(evidenceFor('Bravo Golf Five Golf Golf Golf').map(item => item.callsign), ['BG5GGG'])
})
