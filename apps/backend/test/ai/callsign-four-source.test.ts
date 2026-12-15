import type { RadioSignal, SpeakerMatch } from '@iaxweb/contracts'
import type { CallsignExtraction } from '../../src/ai/callsign/callsign-extraction.js'
import type { Input } from '../../src/ai/callsign/callsign-policy.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { prepareCallsignExtraction, resolveCallsign } from '../../src/ai/callsign/callsign-extraction.js'
import { decide } from '../../src/ai/callsign/callsign-policy.js'

const schema = JSON.parse(readFileSync(new URL('../../../../examples/ai/schema.json', import.meta.url), 'utf8')) as Record<string, unknown>
const A = 'BG5GZX'
const B = 'BG5GZY'
const C = 'BG5GZW'
const words = 'Bravo Golf Five Golf Zulu X-ray'
const otherWords = 'Bravo Golf Five Golf Zulu Yankee'
const current = { id: 'current', text: `这里是 ${A}，${words}。` }
const history = [{ id: 'previous', text: `${words}，${otherWords}。` }]
const compact = (callsign = A, confidence: 'medium' | 'low' = 'medium'): CallsignExtraction['selfCallsigns'][number] => ({ identityEvidence: '这里是', quote: callsign, type: 'compact', callsign, confidence })
const spelled = (callsign = A, confidence: 'high' | 'medium' | 'low' = 'high', sourceId = 'previous'): CallsignExtraction['spelledCallsigns'][number] => ({ sourceId, quote: callsign === B ? otherWords : words, correctedSpelling: callsign === B ? otherWords : words, callsign, confidence })
const feature = (callsign = A, confidence: 'high' | 'medium' | 'low' = 'high'): Pick<SpeakerMatch, 'callsign' | 'confidence'> => ({ callsign, confidence })
const tail = (content = A, type: RadioSignal['type'] = 'BSS'): RadioSignal => ({ content, type })
function resolve(extraction: CallsignExtraction, matches: readonly Pick<SpeakerMatch, 'callsign' | 'confidence'>[] = [], signals: readonly RadioSignal[] = [], turn = current) {
  const prepared = prepareCallsignExtraction(extraction, turn, history, schema)
  assert.ok(prepared)
  return resolveCallsign(prepared, matches, signals)
}

test('a feature may correct a medium compact self and returns the reference callsign', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [] }
  const corrected = resolve(raw, [feature(B, 'medium')])
  assert.equal(corrected.callsign, B)
  assert.notEqual(corrected.callsign, A)
  assert.equal(corrected.algorithm, 'stage1_text')
  const result = resolve(raw, [feature(A, 'medium')])
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage1_text')
})

test('normalizes mixed digits and spaced letters in a compact self report', () => {
  for (const [quote, callsign] of [['BG两GJJ', 'BG2GJJ'], ['B G 五 G J J', 'BG5GJJ']] as const) {
    const raw = { selfCallsigns: [{ ...compact(callsign), quote }], spelledCallsigns: [] }
    const turn = { id: 'current', text: `这里是 ${quote}` }
    assert.equal(resolve(raw, [feature(callsign)], [], turn).callsign, callsign)
  }
})

test('a compact self must not be cut out of a longer alphanumeric string', () => {
  for (const [quote, source] of [
    ['BG5GZ', 'BG5GZX'],
    [A, `${A}Y`],
    [A, `x${A}`],
    [A, `${A}１`],
    [A, `Ｂ${A}`],
    ['GZX', A],
    ['5GZX', A],
  ] as const) {
    const raw = { selfCallsigns: [compact(quote)], spelledCallsigns: [spelled()] }
    const turn = { id: 'current', text: `这里是 ${source}。` }
    const result = resolve(raw, [feature()], [tail()], turn)
    assert.equal(result.decision.reason, 'invalid_self_not_missing', source)
    assert.equal(result.callsign, undefined, source)
  }
})

test('separators and surrounding Chinese text preserve standalone compact reports', () => {
  for (const [quote, source] of [
    [A, `这里是${A}收到`],
    [A, `这里是，${A}。`],
    [A, `这里是 ${A}`],
    [`，${A}，`, `这里是 CQ，${A}，B`],
    ['BＧ５ＧＺＸ', '这里是 BＧ５ＧＺＸ。'],
    ['GZX', '这里是 GZX，B。'],
  ] as const) {
    const callsign = quote === 'GZX' ? quote : A
    const raw = { selfCallsigns: [{ ...compact(callsign), quote }], spelledCallsigns: [spelled()] }
    assert.equal(resolve(raw, [], [], { id: 'current', text: source }).callsign, A, source)
  }
})

test('each occurrence must have a valid boundary before it can support a self-introduction', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [spelled()] }
  const turn = { id: 'current', text: `${A}，这里是 ${A}Y。` }
  assert.equal(resolve(raw, [], [], turn).callsign, undefined)

  const repeated = { id: 'current', text: `这里是 ${A}Y，重复 ${A}。` }
  const prepared = prepareCallsignExtraction(raw, repeated, history, schema)
  assert.ok(prepared)
  const start = repeated.text.lastIndexOf(A)
  assert.deepEqual(prepared.input.selves[0]?.spans, [{ sourceId: repeated.id, start, end: start + A.length }])
  assert.equal(resolveCallsign(prepared).callsign, A)
})

test('a truncated occurrence cannot suppress an independent spelled introduction', () => {
  const raw: CallsignExtraction = {
    selfCallsigns: [compact(), { identityEvidence: '这里是', quote: otherWords, type: 'spelling', callsign: B, confidence: 'high' }],
    spelledCallsigns: [spelled(B, 'high', 'current')],
  }
  const turn = { id: 'current', text: `这里是 ${A}。这里是 ${A}Y，${otherWords}。` }
  const result = resolve(raw, [], [], turn)
  assert.equal(result.decision.reason, 'unique_high_spelled_self')
  assert.equal(result.callsign, B)
})

test('a transposed suffix exceeds the one-edit limit for compact self correction', () => {
  const raw = { selfCallsigns: [compact('BG5FVT')], spelledCallsigns: [] }
  const turn = { id: 'current', text: '这里是 BG5FVT' }
  assert.equal(resolve(raw, [feature('BG5FTV')], [], turn).callsign, undefined)
  assert.equal(resolve(raw, [feature('BG5FBT')], [], turn).callsign, 'BG5FBT')
})

test('feature substitution for a truly missing self is stage 2', () => {
  const result = resolve({ selfCallsigns: [], spelledCallsigns: [] }, [feature()], [tail(`${A}-7/P`, 'APRS')])
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage2_feature')
})

test('a feature substitute requires an exact match with spelling or tail', () => {
  const raw = { selfCallsigns: [], spelledCallsigns: [spelled(B)] }
  assert.equal(resolve(raw, [feature()]).callsign, undefined)
  assert.equal(resolve({ ...raw, spelledCallsigns: [] }, [feature()], [tail(B)]).callsign, undefined)
  assert.equal(resolve(raw, [feature(B)]).callsign, B)
})

test('unique complete high-confidence spelled self is stage 1 without another source', () => {
  const result = resolve({ selfCallsigns: [{ identityEvidence: '这里是', quote: words, type: 'spelling', callsign: A, confidence: 'high' }], spelledCallsigns: [spelled(A, 'high', 'current')] })
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage1_text')
})

test('an invalid existing self must not become a missing-self feature fallback', () => {
  const result = resolve({ selfCallsigns: [compact('BG5FGBR')], spelledCallsigns: [] }, [feature()], [tail()], { id: 'current', text: '这里是 BG5FGBR。' })
  assert.equal(result.callsign, undefined)
  assert.equal(result.algorithm, undefined)
})

test('unsupported identity provenance cannot be replaced by a feature', () => {
  const result = resolve({ selfCallsigns: [compact()], spelledCallsigns: [] }, [feature()], [tail()], { id: 'current', text: `${A}，请你再说一遍。` })
  assert.equal(result.callsign, undefined)
})

test('a later self-introduction cannot anchor a callee or a copied spelling', () => {
  const quote = 'Bravo Golf Five Alpha Tango Victor'
  const callsign = 'BG5ATV'
  const raw: CallsignExtraction = {
    selfCallsigns: [{ identityEvidence: '这里是', quote, type: 'spelling', callsign, confidence: 'high' }],
    spelledCallsigns: [{ sourceId: 'current', quote, correctedSpelling: quote, callsign, confidence: 'high' }],
  }
  for (const text of [`${quote}，这里是 BG5TOX`, `我抄收您的呼号是 ${quote}，是否正确？`]) {
    const result = resolve(raw, [feature(callsign)], [tail(callsign)], { id: 'current', text })
    assert.deepEqual(result.decision.selected.spelling, [callsign])
    assert.equal(result.decision.reason, 'invalid_self_not_missing')
    assert.equal(result.callsign, undefined)
  }
})

test('a reported spelling alone cannot identify the current speaker', () => {
  const raw = { selfCallsigns: [], spelledCallsigns: [spelled(A, 'high', 'current')] }
  const turn = { id: 'current', text: `我听到他说“这里是 ${words}”` }
  const result = resolve(raw, [], [], turn)
  assert.deepEqual(result.decision.selected.spelling, [A])
  assert.equal(result.callsign, undefined)
})

test('adjacent chunks cannot provide a verbatim quote missing from both source turns', () => {
  const previous = { id: 'previous', text: '这里是 Bravo Golf Five', transmissionId: 'tx', partIndex: 0 }
  const turn = { id: 'current', text: 'Golf Zulu X-ray，BG5GZX', transmissionId: 'tx', partIndex: 1 }
  for (const sourceId of [previous.id, turn.id]) {
    const raw = { selfCallsigns: [], spelledCallsigns: [spelled(A, 'high', sourceId)] }
    const prepared = prepareCallsignExtraction(raw, turn, [previous], schema)
    assert.ok(prepared)
    assert.deepEqual(prepared.input.spellings, [])
    assert.equal(resolveCallsign(prepared, [feature()]).callsign, undefined)
  }
})

test('a complete two-letter suffix survives a separate addressed callsign', () => {
  const quote = 'Bravo Golf Five Golf Whiskey'
  const callsign = 'BG5GW'
  const raw: CallsignExtraction = {
    selfCallsigns: [{ identityEvidence: '这里是', quote, type: 'spelling', callsign, confidence: 'high' }],
    spelledCallsigns: [{ sourceId: 'current', quote, correctedSpelling: quote, callsign, confidence: 'high' }],
  }
  const turn = { id: 'current', text: `这里是 ${quote}，我抄收您的呼号是 BG5GZW` }
  assert.equal(resolve(raw, [], [], turn).callsign, callsign)
})

test('a medium spelled self cannot corroborate itself using the same character span', () => {
  const result = resolve({ selfCallsigns: [{ identityEvidence: '这里是', quote: words, type: 'spelling', callsign: A, confidence: 'medium' }], spelledCallsigns: [spelled(A, 'medium', 'current')] })
  assert.equal(result.callsign, undefined)
})

test('an independent historical spelling can corroborate medium spelled self', () => {
  const result = resolve({ selfCallsigns: [{ identityEvidence: '这里是', quote: words, type: 'spelling', callsign: A, confidence: 'medium' }], spelledCallsigns: [spelled(A, 'medium', 'current'), spelled(A, 'medium')] })
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage1_text')
})

test('a medium spelled self requires exact spelling, feature or tail corroboration', () => {
  const raw: CallsignExtraction = {
    selfCallsigns: [{ identityEvidence: '这里是', quote: words, type: 'spelling', callsign: A, confidence: 'medium' }],
    spelledCallsigns: [spelled(A, 'medium', 'current')],
  }
  assert.equal(resolve({ ...raw, spelledCallsigns: [...raw.spelledCallsigns, spelled(B)] }).callsign, undefined)
  assert.equal(resolve(raw, [feature(B)]).callsign, undefined)
  assert.equal(resolve(raw, [feature()]).callsign, A)
  assert.equal(resolve(raw, [], [tail(B)]).callsign, undefined)
  assert.equal(resolve(raw, [], [tail()]).callsign, A)
})

test('a tied spelled self cannot borrow the compact self distance allowance', () => {
  const result = decide({
    eligible: true,
    hadSelf: true,
    selves: [
      { callsign: A, confidence: 'medium', kind: 'compact', spans: [{ sourceId: 'current', start: 10, end: 16 }] },
      { callsign: A, confidence: 'medium', kind: 'spelling', spans: [{ sourceId: 'current', start: 30, end: 60 }] },
    ],
    // The independent self evidence is a spelling, since the compact span overlaps the reference.
    spellings: [{ callsign: B, confidence: 'high', kind: 'spelling', spans: [{ sourceId: 'current', start: 12, end: 24 }] }],
    features: [],
    signals: [],
  })
  assert.equal(result.callsign, null)
})

test('same introduction compact and spelling views do not count as two self reports', () => {
  const result = resolve({ selfCallsigns: [compact(), { identityEvidence: '这里是', quote: words, type: 'spelling', callsign: A, confidence: 'medium' }], spelledCallsigns: [spelled(A, 'medium', 'current')] })
  assert.equal(result.callsign, A)
})

test('the highest feature tier is selected before distance matching', () => {
  const result = resolve({ selfCallsigns: [compact()], spelledCallsigns: [] }, [feature('BD6KOD'), feature(A, 'medium')])
  assert.equal(result.callsign, undefined)
})

test('an exact spelling match wins over a near match from the same source', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [spelled(), spelled(B)] }
  assert.equal(resolve(raw, [feature(C)]).callsign, A)
  assert.equal(resolve(raw, [feature(B)]).callsign, A)
  assert.equal(resolve(raw, [feature(A)]).callsign, A)
  assert.equal(resolve(raw, [], [tail(B)]).callsign, A)
})

test('an ambiguous exact spelling set can only be narrowed within both candidate sets', () => {
  const raw = { selfCallsigns: [compact(), compact(B)], spelledCallsigns: [spelled(), spelled(B)] }
  const turn = { id: 'current', text: `这里是 ${A}，这里是 ${B}。` }
  assert.equal(resolve(raw, [feature(C)], [], turn).callsign, undefined)
  assert.equal(resolve(raw, [feature(B)], [], turn).callsign, B)
  assert.equal(resolve(raw, [feature(A)], [], turn).callsign, A)
})

test('an exact feature takes priority over near spelling corroboration', () => {
  const result = resolve({ selfCallsigns: [compact()], spelledCallsigns: [spelled(B)] }, [feature(A)], [tail(C)])
  assert.equal(result.callsign, A)
  assert.equal(result.decision.steps.at(-1)?.source, 'feature')
  assert.equal(result.decision.steps.every(step => step.maxDistance === 0), true)
})

test('an exact tail takes priority over near spelling and feature corroboration', () => {
  const result = resolve({ selfCallsigns: [compact()], spelledCallsigns: [spelled(B)] }, [feature(C)], [tail(A)])
  assert.equal(result.callsign, A)
  assert.equal(result.decision.steps.at(-1)?.source, 'tail')
  assert.equal(result.decision.steps.every(step => step.maxDistance === 0), true)
})

test('medium spelling still confirms an exact compact self before other sources', () => {
  const result = resolve({ selfCallsigns: [compact()], spelledCallsigns: [spelled(A, 'medium')] }, [feature(B)], [tail(C)])
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage1_text')
  assert.equal(result.decision.steps.at(-1)?.source, 'spelling')
  assert.equal(result.decision.steps.every(step => step.maxDistance === 0), true)
})

test('high historical spelling supports the longer BG suffix after one omitted letter', () => {
  const turn = { id: 'current', text: 'CQ, CQ, CQ. This is BG5GWL, BG5GWL. We are local 555 with giving mark. Can you hear me? Over.' }
  const previous = { id: 'previous', text: 'CQ, CQ, CQ. This is BG5GWL, BG5GWL. Bravo Golf 5 Golf with Lima. Calling CQ, over.' }
  for (const confidence of ['medium', 'high'] as const) {
    const raw: CallsignExtraction = {
      selfCallsigns: [{ identityEvidence: 'This is', quote: 'BG5GWL', type: 'compact', callsign: 'BG5GWL', confidence: 'medium' }],
      spelledCallsigns: [{ sourceId: previous.id, quote: 'Bravo Golf 5 Golf with Lima', correctedSpelling: 'Bravo Golf Five Golf Lima', callsign: 'BG5GL', confidence }],
    }
    const prepared = prepareCallsignExtraction(raw, turn, [previous], schema)
    assert.ok(prepared)
    // The shorter spelling is valid evidence. Only high confidence permits
    // the distance-one pass, which keeps the longer BG suffix.
    assert.equal(prepared.input.spellings.length, 1)
    assert.equal(prepared.input.spellings[0]?.callsign, 'BG5GL')
    assert.equal(prepared.input.spellings[0]?.confidence, confidence)
    const result = resolveCallsign(prepared)
    assert.equal(result.callsign, confidence === 'high' ? 'BG5GWL' : undefined)
    assert.equal(result.algorithm, confidence === 'high' ? 'stage1_text' : undefined)
    const correction = result.decision.steps.find(step => step.source === 'spelling' && step.maxDistance === 1)
    assert.ok(correction)
    assert.equal(correction.comparisons[0]?.distance, 1)
    assert.deepEqual(correction.matched, confidence === 'high' ? ['BG5GL'] : [])
  }
})

test('one-letter length differences in high-confidence spelling keep the longer suffix for every prefix', () => {
  for (const prefix of ['BA', 'BB', 'BD', 'BE', 'BG', 'BH', 'BI', 'BY']) {
    const shorter = `${prefix}5GX`
    const longer = `${prefix}5GZX`
    for (const [self, reference] of [[shorter, longer], [longer, shorter]] as const) {
      const result = decide({
        eligible: true,
        hadSelf: true,
        selves: [{ callsign: self, confidence: 'medium', kind: 'compact', spans: [] }],
        spellings: [{ callsign: reference, confidence: 'high', kind: 'spelling', spans: [] }],
        features: [],
        signals: [],
      })
      assert.equal(result.callsign, longer, `${self} with ${reference}`)
      assert.deepEqual(result.steps.at(-1)?.matched, [reference])
      assert.equal(result.steps.at(-1)?.maxDistance, 1)
    }
  }
})

test('independent high-confidence spelling completes a compact self with one suffix letter', () => {
  const quote = 'Bravo Alpha Five Golf X-ray'
  const raw: CallsignExtraction = {
    selfCallsigns: [compact('BA5G')],
    spelledCallsigns: [{ sourceId: 'current', quote, correctedSpelling: quote, callsign: 'BA5GX', confidence: 'high' }],
  }
  const result = resolve(raw, [], [], { id: 'current', text: `这里是 BA5G，${quote}。` })
  assert.equal(result.callsign, 'BA5GX')
  assert.equal(result.algorithm, 'stage1_text')
  assert.equal(result.decision.steps.at(-1)?.maxDistance, 1)
  const cropped = resolve(raw, [], [], { id: 'current', text: `这里是 BA5GZXY，${quote}。` })
  assert.equal(cropped.callsign, undefined)
})

test('a one-letter suffix requires one independent high-confidence spelling within one edit', () => {
  const input = {
    eligible: true,
    hadSelf: true,
    selves: [{ callsign: 'BA5G', confidence: 'medium', kind: 'compact', spans: [{ sourceId: 'current', start: 4, end: 8 }] }],
    spellings: [{ callsign: 'BA5GX', confidence: 'high', kind: 'spelling', spans: [{ sourceId: 'previous', start: 0, end: 25 }] }],
    features: [],
    signals: [],
  } satisfies Input
  const reference = input.spellings[0]!
  assert.equal(decide({ ...input, spellings: [{ ...reference, confidence: 'medium' }] }).callsign, null)
  assert.equal(decide({ ...input, spellings: [{ ...reference, spans: input.selves[0]!.spans }] }).callsign, null)
  assert.equal(decide({ ...input, spellings: [{ ...reference, callsign: 'BA5GZX' }] }).callsign, null)
  assert.equal(decide({ ...input, spellings: [reference, { ...reference, callsign: 'BA5GY' }] }).callsign, null)
  assert.equal(decide({
    ...input,
    spellings: [],
    features: [{ callsign: reference.callsign, confidence: 'high', kind: 'feature', spans: [] }],
    signals: [tail(reference.callsign)],
  }).callsign, null)

  const result = decide({
    ...input,
    selves: [...input.selves, { callsign: 'BA5FX', confidence: 'medium', kind: 'compact', spans: [] }],
    features: [{ callsign: 'BA5FX', confidence: 'medium', kind: 'feature', spans: [] }],
  })
  assert.deepEqual(result.selected.self, ['BA5FX'])
  assert.equal(result.callsign, 'BA5FX')
})

test('a four-letter suffix never enters the length comparison in either role', () => {
  for (const [self, reference] of [['BA5GZX', 'BA5GZXY'], ['BA5GZXY', 'BA5GZX']] as const) {
    const result = decide({
      eligible: true,
      hadSelf: true,
      selves: [{ callsign: self, confidence: 'medium', kind: 'compact', spans: [] }],
      spellings: [{ callsign: reference, confidence: 'high', kind: 'spelling', spans: [] }],
      features: [],
      signals: [],
    })
    assert.equal(result.callsign, null)
  }
})

test('high spelling retains the reference for a same-length correction', () => {
  const result = decide({
    eligible: true,
    hadSelf: true,
    selves: [{ callsign: 'BA5GZX', confidence: 'medium', kind: 'compact', spans: [] }],
    spellings: [{ callsign: 'BA5GZY', confidence: 'high', kind: 'spelling', spans: [] }],
    features: [],
    signals: [],
  })
  assert.equal(result.callsign, 'BA5GZY')
  assert.equal(result.steps.at(-1)?.maxDistance, 1)
})

test('one-letter feature and tail corrections keep their reference regardless of suffix length', () => {
  const self = 'BA5GX'
  const reference = 'BA5GZX'
  const raw = { selfCallsigns: [compact(self)], spelledCallsigns: [] }
  const turn = { id: 'current', text: `这里是 ${self}。` }
  assert.equal(resolve(raw, [feature(reference)], [], turn).callsign, reference)
  assert.equal(resolve(raw, [], [tail(reference)], turn).callsign, reference)
})

test('two distinct near spellings remain ambiguous when both favor the same longer suffix', () => {
  const result = decide({
    eligible: true,
    hadSelf: true,
    selves: [{ callsign: A, confidence: 'medium', kind: 'compact', spans: [] }],
    spellings: ['BG5GX', 'BG5GZ'].map(callsign => ({ callsign, confidence: 'high', kind: 'spelling', spans: [] })),
    features: [],
    signals: [],
  })
  assert.equal(result.callsign, null)
  assert.equal(result.reason, 'unresolved_ambiguity')
  assert.deepEqual(result.steps.find(step => step.source === 'spelling' && step.maxDistance === 1)?.matched, ['BG5GX', 'BG5GZ'])
})

test('medium near spelling does not block one-character feature or tail correction', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [spelled(B, 'medium')] }
  for (const support of [
    { matches: [feature(C, 'medium')], signals: [], source: 'feature' },
    { matches: [], signals: [tail(C)], source: 'tail' },
  ] as const) {
    const result = resolve(raw, support.matches, support.signals)
    assert.equal(result.callsign, C)
    assert.equal(result.algorithm, 'stage1_text')
    assert.equal(result.decision.steps.at(-1)?.source, support.source)
    assert.equal(result.decision.steps.at(-1)?.maxDistance, 1)
    assert.deepEqual(result.decision.steps.find(step => step.source === 'spelling' && step.maxDistance === 1)?.matched, [])
  }
})

test('a missing self can still use a high feature with exact medium spelling in stage 2', () => {
  const raw = { selfCallsigns: [], spelledCallsigns: [spelled(A, 'medium')] }
  const turn = { id: 'current', text: `${A}，收到您的信号。` }
  const result = resolve(raw, [feature(A)], [], turn)
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage2_feature')
  assert.equal(result.decision.steps.at(-1)?.source, 'spelling')
  assert.equal(result.decision.steps.every(step => step.maxDistance === 0), true)
  assert.equal(resolve(raw, [feature(B)], [], turn).callsign, undefined)
})

test('correction retains source priority after every exact source has failed', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [spelled(B)] }
  const result = resolve(raw, [feature(C)], [tail(C)])
  assert.equal(result.callsign, B)
  assert.deepEqual(result.decision.steps.slice(0, 3).map(step => [step.source, step.maxDistance]), [['spelling', 0], ['feature', 0], ['tail', 0]])
  assert.equal(result.decision.steps.at(-1)?.maxDistance, 1)
  assert.equal(resolve({ ...raw, spelledCallsigns: [] }, [feature(C)], [tail(B)]).callsign, C)
})

test('exact-only resolution leaves compact correction pending until other sources arrive', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [spelled(B)] }
  const prepared = prepareCallsignExtraction(raw, current, history, schema)
  assert.ok(prepared)
  const partial = resolveCallsign(prepared, [], [], { allowCompactCorrection: false })
  assert.equal(partial.callsign, undefined)
  assert.equal(partial.decision.steps.every(step => step.maxDistance === 0), true)
  assert.equal(resolveCallsign(prepared).callsign, B)
  assert.equal(resolveCallsign(prepared, [feature(A)]).callsign, A)
})

test('low compact self and a downgraded abbreviation never receive one-character correction', () => {
  const low = { selfCallsigns: [compact(A, 'low')], spelledCallsigns: [] }
  assert.equal(resolve(low, [feature(B)]).callsign, undefined)
  assert.equal(resolve(low, [feature(A)]).callsign, A)
  const short = { selfCallsigns: [compact('GZX')], spelledCallsigns: [] }
  const turn = { id: 'current', text: '这里是 GZX，B。' }
  assert.equal(resolve(short, [feature(B)], [], turn).callsign, undefined)
  assert.equal(resolve(short, [feature(A)], [], turn).callsign, A)
})

test('two-character compact errors remain unsupported', () => {
  const raw = { selfCallsigns: [compact('BG5SU')], spelledCallsigns: [] }
  const turn = { id: 'current', text: '这里是 BG5SU。' }
  assert.equal(resolve(raw, [feature('BG5HCU')], [tail('BG5HCU')], turn).callsign, undefined)
})

test('multiple self calls are downgraded only once and require exact high evidence', () => {
  const raw = { selfCallsigns: [compact(), compact(B)], spelledCallsigns: [spelled()] }
  const turn = { id: 'current', text: `这里是 ${A}，这里是 ${B}。` }
  assert.equal(resolve(raw, [], [], turn).callsign, A)
  assert.equal(resolve({ ...raw, spelledCallsigns: [spelled(A, 'medium')] }, [], [], turn).callsign, undefined)
})

test('tail candidates reject unknown protocols and malformed suffixes', () => {
  const raw = { selfCallsigns: [compact()], spelledCallsigns: [] }
  assert.equal(resolve(raw, [], [tail(A, 'DTMF')]).callsign, undefined)
  assert.equal(resolve(raw, [], [tail(`${A}-16`, 'APRS')]).callsign, undefined)
  assert.equal(resolve(raw, [], [tail(`${A}/P/P`)]).callsign, undefined)
  assert.equal(resolve(raw, [], [tail(`${A}/P-7`, 'APRS')]).callsign, A)
})

test('standard spelling character derivation never changes compact self letters or grades', () => {
  const raw: CallsignExtraction = { selfCallsigns: [compact(B)], spelledCallsigns: [{ ...spelled(), callsign: B }] }
  const before = structuredClone(raw)
  const prepared = prepareCallsignExtraction(raw, { id: 'current', text: `这里是 ${B}。` }, history, schema)
  assert.ok(prepared)
  assert.equal(prepared.extraction.selfCallsigns[0]?.callsign, B)
  assert.equal(prepared.extraction.selfCallsigns[0]?.confidence, 'medium')
  assert.equal(prepared.extraction.spelledCallsigns[0]?.callsign, A)
  assert.deepEqual(raw, before)
})

test('a malformed complete spelling is discarded individually without losing a valid current self', () => {
  const raw: CallsignExtraction = { selfCallsigns: [compact()], spelledCallsigns: [{ ...spelled(), callsign: 'BG5FGBR', correctedSpelling: '' }] }
  const result = resolve(raw, [feature()])
  assert.equal(result.callsign, A)
  assert.equal(result.algorithm, 'stage1_text')
})
