import type { CallsignExtraction } from '../../src/ai/callsign/callsign-extraction.js'
import type { LlmParserOptions } from '../../src/ai/llm-parser.js'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { LlmParser, validateAgainstSchema } from '../../src/ai/llm-parser.js'
import { loadAiConfig } from '../../src/config.js'

const dir = mkdtempSync(join(tmpdir(), 'iaxweb-extraction-'))
const promptFile = join(dir, 'prompt.txt')
const schemaFile = join(dir, 'schema.json')
const schema = JSON.parse(readFileSync(new URL('../../../../examples/ai/schema.json', import.meta.url), 'utf8'))
writeFileSync(promptFile, '只提取自报与完整拼读，输出JSON。')
writeFileSync(schemaFile, JSON.stringify(schema))
after(() => rmSync(dir, { recursive: true, force: true }))

const SPELLING = 'Bravo Delta Five X-ray X-ray X-ray'
const TEXT = `这里是 ${SPELLING}`
const extraction: CallsignExtraction = {
  selfCallsigns: [{ identityEvidence: '这里是', quote: SPELLING, type: 'spelling', callsign: 'BD5XXX', confidence: 'high' }],
  spelledCallsigns: [{ sourceId: 'current', quote: SPELLING, correctedSpelling: SPELLING, callsign: 'BD5XXX', confidence: 'high' }],
}
function completion(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
}
interface CapturedCall {
  url: string
  body: {
    messages: Array<{ role: string, content: string }>
    thinking?: { type: string }
    enable_thinking?: boolean
    thinking_budget?: number
  }
}
function makeParser(content: string | (() => Response), options: Partial<LlmParserOptions> = {}) {
  const calls: CapturedCall[] = []
  const parser = new LlmParser({
    apiKey: 'test-key',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    promptFile,
    schemaFile,
    retryDelaysMs: [],
    ...options,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return typeof content === 'string' ? completion(content) : content()
    },
  })
  return { parser, calls }
}
function compact(callsign: string): CallsignExtraction {
  return { selfCallsigns: [{ identityEvidence: '这里是', quote: callsign, type: 'compact', callsign, confidence: 'medium' }], spelledCallsigns: [] }
}
const high = { callsign: 'BG5BUT', confidence: 'high' } as const
const medium = { ...high, confidence: 'medium' } as const
const but = 'Bravo Golf Five Bravo Uniform Tango'
const pastBut = { sourceId: 'past', quote: but, correctedSpelling: but, callsign: 'BG5BUT', confidence: 'high' } as const

test('extracts two arrays and computes a text result in one model call', async () => {
  const { parser, calls } = makeParser(JSON.stringify(extraction))
  const result = await parser.parse(TEXT)
  assert.equal(result?.callsign, 'BD5XXX')
  assert.equal(result?.algorithm, 'stage1_text')
  assert.deepEqual(result?.extraction, extraction)
  assert.equal(calls.length, 1)
  const call = calls[0]!
  assert.deepEqual(JSON.parse(call.body.messages[1]!.content), { current: { id: 'current', text: TEXT }, history: [] })
  assert.equal(call.url, 'https://api.deepseek.com/chat/completions')
  assert.equal(call.body.messages[0]!.content.includes('matchedCallsign'), false)
  assert.deepEqual(call.body.thinking, { type: 'disabled' })
})

test('B, 布 and 补 trigger extraction without requiring pre-parsed spelling', async () => {
  for (const text of ['这里是 BG5BUT', '这里是 布拉沃高尔夫五', '这里是 补拉窝高尔夫五']) {
    const { parser, calls } = makeParser(JSON.stringify({ selfCallsigns: [], spelledCallsigns: [] }))
    assert.equal((await parser.parse(text))?.callsign, undefined)
    assert.equal(calls.length, 1)
  }
})

test('no current trigger skips all decisions even with historical spelling and high features', async () => {
  const { parser, calls } = makeParser(JSON.stringify(extraction))
  const parsed = await parser.parse('收到，您的信号很清楚。', [{ id: 'past', text: TEXT }])
  assert.deepEqual(parsed, {})
  assert.equal(parser.resolve(parsed!, [high]), undefined)
  assert.equal(calls.length, 0)
})

test('Flower correction opens only the gate and raw text is sent unchanged', async () => {
  const raw = 'Flower Golf Five Hotel Echo Zulu，这里 Flower Hotel Four Hotel Yankee X-ray，是否能够抄收？'
  const { parser, calls } = makeParser(JSON.stringify({ selfCallsigns: [], spelledCallsigns: [] }))
  await parser.parse(raw)
  const payload = JSON.parse(calls[0]!.body.messages[1]!.content)
  assert.equal(payload.current.text, raw)
  assert.equal(payload.corrected, undefined)
  assert.equal(payload.candidates, undefined)
  assert.equal(payload.featureMatches, undefined)
})

test('matches a three-character self suffix to independent historical spelling and excludes the current record', async () => {
  const current = '这里是 XXX，BG5EBE 收到吗？'
  const value = { ...compact('XXX'), spelledCallsigns: [{ ...extraction.spelledCallsigns[0]!, sourceId: 'past' }] }
  const { parser, calls } = makeParser(JSON.stringify(value))
  const history = [{ id: 'past', text: TEXT }, { id: 'current', text: current }]
  const metadata = { id: 'current', transmissionId: 'transmission', partIndex: 2 }
  const parsed = await parser.parse(current, history, metadata)
  assert.equal(parsed?.callsign, 'BD5XXX')
  assert.equal(parsed?.algorithm, 'stage1_text')
  assert.deepEqual(JSON.parse(calls[0]!.body.messages[1]!.content), { current: { ...metadata, text: current }, history: [history[0]] })
})

test('filters invalid spelling candidates without losing valid evidence', async () => {
  const value = { ...extraction, spelledCallsigns: [...extraction.spelledCallsigns, { ...extraction.spelledCallsigns[0]!, callsign: 'BG5FGBR' }, { ...extraction.spelledCallsigns[0]!, quote: '不存在的原文', callsign: 'BG5BUT' }] }
  const { parser } = makeParser(JSON.stringify(value))
  const parsed = await parser.parse(TEXT)
  assert.equal(parsed?.callsign, 'BD5XXX')
  assert.equal(parsed?.extraction?.spelledCallsigns.some(item => item.callsign === 'BG5FGBR'), false)
  assert.equal(parsed?.prepared?.input.spellings.some(item => item.callsign === 'BG5BUT'), false)
})

test('a permissive schema warns once and blank evidence cannot become a self report or enable feature substitution', async (context) => {
  const own = mkdtempSync(join(tmpdir(), 'iaxweb-llm-blank-'))
  context.after(() => rmSync(own, { recursive: true, force: true }))
  const custom = structuredClone(schema)
  delete custom.properties.selfCallsigns.items.properties.quote.minLength
  custom.properties.selfCallsigns.items.properties.identityEvidence.minLength = 0
  delete custom.properties.spelledCallsigns.items.properties.quote.minLength
  const path = join(own, 'schema.json')
  writeFileSync(path, JSON.stringify(custom))
  const warnings: string[] = []
  context.mock.method(console, 'warn', (message: string) => warnings.push(message))
  let reply = extraction
  const { parser } = makeParser(() => completion(JSON.stringify(reply)), { schemaFile: path })
  assert.match(warnings[0]!, /selfCallsigns\.quote.*selfCallsigns\.identityEvidence.*spelledCallsigns\.quote/)
  for (const blank of ['', ' ', '\t\u3000']) {
    for (const field of ['quote', 'identityEvidence'] as const) {
      reply = {
        selfCallsigns: [{ ...extraction.selfCallsigns[0]!, [field]: blank }],
        spelledCallsigns: [...extraction.spelledCallsigns, { ...extraction.spelledCallsigns[0]!, quote: blank, callsign: null, confidence: 'low' }],
      }
      const result = await parser.parse(TEXT)
      assert.equal(result?.callsign, undefined)
      assert.equal(result?.prepared?.hadSelf, true)
      assert.deepEqual(result?.extraction?.selfCallsigns, [])
      assert.deepEqual(result?.extraction?.spelledCallsigns, extraction.spelledCallsigns)
      assert.equal(parser.resolve(result!, [{ callsign: 'BD5XXX', confidence: 'high' }]), undefined)
    }
  }
  reply = extraction
  assert.equal((await parser.parse(TEXT))?.callsign, 'BD5XXX')
  assert.equal(warnings.length, 1)
})

test('repeated spelling quotes are redundant only when every introduction also has a compact report', async () => {
  const value = { ...extraction, selfCallsigns: [...compact('BD5XXX').selfCallsigns, ...extraction.selfCallsigns] }
  const { parser } = makeParser(JSON.stringify(value))
  const first = `这里是 BD5XXX，${SPELLING}。`
  const shared = await parser.parse(first + SPELLING)
  assert.deepEqual(shared?.extraction?.selfCallsigns, compact('BD5XXX').selfCallsigns)
  assert.equal(shared?.prepared?.input.spellings[0]?.spans.length, 2)
  const separate = await parser.parse(first + TEXT)
  assert.deepEqual(separate?.extraction?.selfCallsigns, value.selfCallsigns)
  assert.equal(separate?.prepared?.input.spellings[0]?.spans.length, 2)
})

test('rejects malformed model structure and extra conclusion fields', async () => {
  for (const content of [
    { selfCallsigns: null, spelledCallsigns: [] },
    { ...extraction, matchedCallsign: 'BG5BUT' },
    { ...extraction, selfCallsigns: [{ ...extraction.selfCallsigns[0], confidence: 'certain' }] },
    { selfCallsign: 'BG5BUT', spelledCallsigns: [] },
  ]) {
    const { parser, calls } = makeParser(JSON.stringify(content))
    const result = await parser.parse(TEXT)
    assert.deepEqual(result, {})
    assert.equal(parser.resolve(result!, [high]), undefined)
    assert.equal(calls.length, 1)
  }
})

test('an LLM self corroborated by features or a tail remains algorithm stage 1', async () => {
  const { parser, calls } = makeParser(JSON.stringify(compact('BG5BUD')))
  const parsed = await parser.parse('这里是 BG5BUD')
  assert.equal(parsed?.callsign, undefined)
  assert.deepEqual(parser.resolve(parsed!, [medium]), { callsign: 'BG5BUT', algorithm: 'stage1_text' })
  assert.deepEqual(parser.resolve(parsed!, [{ ...medium, callsign: 'BG5BUD' }]), { callsign: 'BG5BUD', algorithm: 'stage1_text' })
  assert.deepEqual(parser.resolve(parsed!, [], [{ type: 'BSS', content: 'BG5BUT/P' }]), { callsign: 'BG5BUT', algorithm: 'stage1_text' })
  assert.equal(calls.length, 1)
})

test('an incomplete self is downgraded and must match exactly when effective confidence is low', async () => {
  for (const [self, expected] of [['BUT', 'BG5BUT'], ['BUD', undefined], ['UT', undefined]]) {
    const { parser } = makeParser(JSON.stringify(compact(self!)))
    const parsed = await parser.parse(`这里是 ${self}，B`)
    assert.equal(parser.resolve(parsed!, [high])?.callsign, expected)
    assert.equal(parser.resolve(parsed!, [medium]), undefined)
  }
})

test('only genuinely missing self can use a downgraded feature substitute and becomes stage 2', async () => {
  const value: CallsignExtraction = { selfCallsigns: [], spelledCallsigns: [pastBut] }
  const { parser, calls } = makeParser(JSON.stringify(value))
  const parsed = await parser.parse('BG5EBE收到', [{ id: 'past', text: but }])
  assert.deepEqual(parser.resolve(parsed!, [high]), { callsign: 'BG5BUT', algorithm: 'stage2_feature' })
  assert.deepEqual(parser.resolve(parsed!, [medium]), { callsign: 'BG5BUT', algorithm: 'stage2_feature' })
  assert.equal(parser.resolve(parsed!, [{ ...high, confidence: 'low' }]), undefined)
  assert.equal(calls.length, 1)

  const invalid = makeParser(JSON.stringify({ ...value, selfCallsigns: [{ ...compact('BG5G1').selfCallsigns[0]! }] }))
  const invalidParsed = await invalid.parser.parse('这里是 BG5G1', [{ id: 'past', text: but }])
  assert.equal(invalid.parser.resolve(invalidParsed!, [high]), undefined)
})

test('highest feature tier is selected before exact and corrected matching', async () => {
  const { parser } = makeParser(JSON.stringify(compact('BG5BUT')))
  const parsed = await parser.parse('这里是 BG5BUT')
  const far = { callsign: 'BG5XYZ', confidence: 'high' } as const
  const close = { callsign: 'BG5BUV', confidence: 'high' } as const
  assert.equal(parser.resolve(parsed!, [far, medium]), undefined)
  assert.deepEqual(parser.resolve(parsed!, [close, high]), { callsign: 'BG5BUT', algorithm: 'stage1_text' })
  assert.deepEqual(parser.resolve(parsed!, [far, high, high]), { callsign: 'BG5BUT', algorithm: 'stage1_text' })
})

test('a near text result waits for feature and tail exact matches without another model call', async () => {
  const value: CallsignExtraction = { ...compact('BG5BUD'), spelledCallsigns: [pastBut] }
  const { parser, calls } = makeParser(JSON.stringify(value))
  const parsed = await parser.parse('这里是 BG5BUD', [{ id: 'past', text: but }])
  assert.equal(parsed?.callsign, undefined)
  assert.ok(parsed?.prepared)
  assert.deepEqual(parser.resolve(parsed!, [{ ...high, callsign: 'BG5BUD' }]), { callsign: 'BG5BUD', algorithm: 'stage1_text' })
  assert.deepEqual(parser.resolve(parsed!, [], [{ type: 'BSS', content: 'BG5BUD' }]), { callsign: 'BG5BUD', algorithm: 'stage1_text' })
  assert.deepEqual(parser.resolve(parsed!), { callsign: 'BG5BUT', algorithm: 'stage1_text' })
  assert.equal(calls.length, 1)
})

test('exact text matching remains a fast path even when another spelling differs by one character', async () => {
  const bud = 'Bravo Golf Five Bravo Uniform Delta'
  const value: CallsignExtraction = {
    ...compact('BG5BUD'),
    spelledCallsigns: [pastBut, { sourceId: 'past', quote: bud, correctedSpelling: bud, callsign: 'BG5BUD', confidence: 'high' }],
  }
  const { parser, calls } = makeParser(JSON.stringify(value))
  const parsed = await parser.parse('这里是 BG5BUD', [{ id: 'past', text: `${but}。${bud}` }])
  assert.equal(parsed?.callsign, 'BG5BUD')
  assert.equal(parsed?.algorithm, 'stage1_text')
  assert.equal(calls.length, 1)
})

test('a medium spelled self never uses one-character correction from any source', async () => {
  const value: CallsignExtraction = {
    selfCallsigns: [{ identityEvidence: '这里是', quote: but, type: 'spelling', callsign: 'BG5BUT', confidence: 'medium' }],
    spelledCallsigns: [{ ...pastBut, sourceId: 'current', confidence: 'medium' }],
  }
  const { parser } = makeParser(JSON.stringify(value))
  const parsed = await parser.parse(`这里是 ${but}`)
  assert.equal(parsed?.callsign, undefined)
  assert.equal(parser.resolve(parsed!, [{ callsign: 'BG5BUD', confidence: 'high' }], [{ type: 'BSS', content: 'BG5BUD' }]), undefined)
})

test('resolve preserves a direct spelled self and makes no further model requests', async () => {
  const { parser, calls } = makeParser(JSON.stringify(extraction))
  const parsed = await parser.parse(TEXT)
  assert.deepEqual(parser.resolve(parsed!, [high]), { callsign: 'BD5XXX', algorithm: 'stage1_text' })
  assert.equal(calls.length, 1)
})

test.todo('known deferred counterexample: no-self intersection can accept an explicit repetition of the other station (TODO.md)')

test('keeps the prompt and schema loaded at construction until a new parser is created', async (context) => {
  const own = mkdtempSync(join(tmpdir(), 'iaxweb-llm-snapshot-'))
  context.after(() => rmSync(own, { recursive: true, force: true }))
  const prompt = join(own, 'prompt.txt')
  const modelSchema = join(own, 'schema.json')
  const paths = { promptFile: prompt, schemaFile: modelSchema }
  writeFileSync(prompt, '第一版JSON')
  writeFileSync(modelSchema, JSON.stringify(schema))
  const initial = makeParser(JSON.stringify(extraction), paths)

  writeFileSync(prompt, '第二版JSON')
  writeFileSync(modelSchema, '{')
  assert.equal((await initial.parser.parse(TEXT))?.callsign, 'BD5XXX')
  assert.ok(initial.calls[0]!.body.messages[0]!.content.startsWith('第一版JSON'))

  const unavailable = makeParser(JSON.stringify(extraction), paths)
  writeFileSync(modelSchema, JSON.stringify(schema))
  assert.equal(await unavailable.parser.parse(TEXT), undefined)
  assert.equal(unavailable.calls.length, 0)

  const updated = makeParser(JSON.stringify(extraction), paths)
  assert.equal((await updated.parser.parse(TEXT))?.callsign, 'BD5XXX')
  assert.ok(updated.calls[0]!.body.messages[0]!.content.startsWith('第二版JSON'))
})

test('unavailable prompt or unsupported schema skips extraction', async (context) => {
  const own = mkdtempSync(join(tmpdir(), 'iaxweb-llm-unavailable-'))
  context.after(() => rmSync(own, { recursive: true, force: true }))
  const prompt = join(own, 'prompt.txt')
  const modelSchema = join(own, 'schema.json')
  async function assertUnavailable() {
    const { parser, calls } = makeParser(JSON.stringify(extraction), { promptFile: prompt, schemaFile: modelSchema })
    assert.equal(await parser.parse(TEXT), undefined)
    assert.equal(calls.length, 0)
  }

  writeFileSync(prompt, '提取呼号')
  await assertUnavailable()
  const legacy = { type: 'object', properties: { selfCallsign: { type: 'string' } } }
  const incompatible = structuredClone(schema)
  incompatible.properties.selfCallsigns.items.properties.quote = { type: 'number' }
  const invalidKeyword = { ...schema, unknownKeyword: true }
  for (const invalid of ['', '{', '[]', JSON.stringify(legacy), JSON.stringify(incompatible), JSON.stringify(invalidKeyword)]) {
    writeFileSync(modelSchema, invalid)
    await assertUnavailable()
  }
  writeFileSync(modelSchema, JSON.stringify(schema))
  writeFileSync(prompt, ' ')
  await assertUnavailable()
  rmSync(prompt)
  await assertUnavailable()
})

test('handles fences, malformed replies and transport retries without semantic rechecks', async () => {
  const { parser } = makeParser(`\`\`\`json\n${JSON.stringify(extraction)}\n\`\`\``)
  assert.equal((await parser.parse(TEXT))?.callsign, 'BD5XXX')
  for (const content of ['', '不是JSON', '{}']) {
    const invalid = makeParser(content)
    assert.deepEqual(await invalid.parser.parse(TEXT), {})
    assert.equal(invalid.calls.length, 1)
  }
  let attempts = 0
  const retried = makeParser(() => ++attempts === 1 ? new Response('busy', { status: 503 }) : completion(JSON.stringify(extraction)), { retryDelaysMs: [0] })
  assert.equal((await retried.parser.parse(TEXT))?.callsign, 'BD5XXX')
  assert.equal(retried.calls.length, 2)
})

test('preserves provider defaults and distinguishes omitted thinking settings from explicit false', async () => {
  async function request(env: NodeJS.ProcessEnv) {
    const { llm } = loadAiConfig(env)
    const { parser, calls } = makeParser(JSON.stringify(extraction), { ...llm, promptFile, schemaFile })
    await parser.parse(TEXT)
    return calls[0]!.body
  }

  for (const enabled of [undefined, false, true]) {
    const settings = enabled === undefined ? {} : { AI_LLM_ENABLE_THINKING: String(enabled) }
    const compatible = await request({ ...settings, AI_LLM_BASE_URL: 'https://llm.example/v1', AI_LLM_MODEL: 'other-model' })
    assert.equal(Object.hasOwn(compatible, 'enable_thinking'), enabled !== undefined)
    assert.equal(compatible.enable_thinking, enabled)
    assert.equal(compatible.thinking, undefined)
    assert.equal(compatible.thinking_budget, undefined)

    const qwen = await request({ ...settings, AI_LLM_THINKING_BUDGET: '1024' })
    assert.equal(qwen.enable_thinking, enabled ?? false)
    assert.equal(qwen.thinking_budget, 1024)

    const deepseek = await request({ ...settings, AI_LLM_BASE_URL: 'https://api.deepseek.com', AI_LLM_MODEL: 'deepseek-flash', AI_LLM_THINKING_BUDGET: '1024' })
    assert.deepEqual(deepseek.thinking, { type: enabled ? 'enabled' : 'disabled' })
    assert.equal(deepseek.enable_thinking, undefined)
    assert.equal(deepseek.thinking_budget, undefined)
  }
})

test('schema contains only the two evidence arrays and no model-provided conclusion', () => {
  assert.deepEqual(schema.required, ['selfCallsigns', 'spelledCallsigns'])
  assert.equal(schema.properties.matchedCallsign, undefined)
  assert.equal(validateAgainstSchema(extraction, schema), undefined)
  assert.ok(validateAgainstSchema({ ...extraction, matchedCallsign: 'BD5XXX' }, schema))
})
