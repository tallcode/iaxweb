import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadAsrContext, validateHotwords } from '../../src/ai/asr-context-files.js'

test('validates hotword entries', (t) => {
  t.mock.method(console, 'warn', () => {})
  assert.deepEqual(
    validateHotwords({ CQ: 5, 抄收: 4, 超热词: 50 }),
    { CQ: 5, 抄收: 4, 超热词: 50 },
  )
  assert.equal(validateHotwords({}), undefined)
  assert.equal(validateHotwords(['CQ']), undefined)
  assert.equal(validateHotwords({ CQ: 6 }), undefined)
  assert.equal(validateHotwords({ CQ: 0 }), undefined)
  assert.equal(validateHotwords({ CQ: 1.5 }), undefined)
  assert.equal(validateHotwords({ '': 5 }), undefined)
})

test('enforces hotword text length rules', (t) => {
  t.mock.method(console, 'warn', () => {})
  // Non-ASCII entries are limited to 15 characters.
  assert.equal(validateHotwords({ 词词词词词词词词词词词词词词词词: 4 }), undefined)
  assert.deepEqual(validateHotwords({ 词词词词词词词词词词词词词词词: 4 }), { 词词词词词词词词词词词词词词词: 4 })
  // ASCII entries are limited to 7 space-separated parts.
  assert.equal(validateHotwords({ 'a b c d e f g h': 4 }), undefined)
  assert.deepEqual(validateHotwords({ 'a b c d e f g': 4 }), { 'a b c d e f g': 4 })
})

test('caps the number of super hotwords', (t) => {
  t.mock.method(console, 'warn', () => {})
  const hotwords: Record<string, number> = {}
  for (let index = 0; index < 51; index++)
    hotwords[`W${index}`] = 50
  const validated = validateHotwords(hotwords)
  assert.ok(validated)
  assert.equal(Object.keys(validated).length, 50)
})

test('caps the total number of hotwords', (t) => {
  t.mock.method(console, 'warn', () => {})
  const hotwords: Record<string, number> = {}
  for (let index = 0; index < 2_001; index++)
    hotwords[`词${index}`] = 3
  const validated = validateHotwords(hotwords)
  assert.ok(validated)
  assert.equal(Object.keys(validated).length, 2_000)
})

test('retains the ASR context loaded at startup and tolerates missing or invalid files', (t) => {
  t.mock.method(console, 'warn', () => {})
  const dir = mkdtempSync(join(tmpdir(), 'iaxweb-ai-'))
  try {
    const hotwordsPath = join(dir, 'hotwords.json')
    const backgroundPath = join(dir, 'background.txt')
    const missing = loadAsrContext(hotwordsPath, backgroundPath)
    assert.deepEqual(missing, { background: undefined, hotwords: undefined })

    writeFileSync(hotwordsPath, JSON.stringify({ CQ: 5, 坏权重: 9 }))
    writeFileSync(backgroundPath, ' 背景文字\n')
    const loaded = loadAsrContext(hotwordsPath, backgroundPath)
    assert.deepEqual(loaded, { background: '背景文字', hotwords: { CQ: 5 } })
    assert.deepEqual(missing, { background: undefined, hotwords: undefined })

    writeFileSync(hotwordsPath, '{oops')
    writeFileSync(backgroundPath, '新背景')
    assert.deepEqual(loaded, { background: '背景文字', hotwords: { CQ: 5 } })
    assert.deepEqual(loadAsrContext(hotwordsPath, backgroundPath), { background: '新背景', hotwords: undefined })

    writeFileSync(backgroundPath, '')
    assert.equal(loadAsrContext(hotwordsPath, backgroundPath).background, undefined)
  }
  finally {
    rmSync(dir, { force: true, recursive: true })
  }
})

test('truncates background text at the context limit', (t) => {
  t.mock.method(console, 'warn', () => {})
  const dir = mkdtempSync(join(tmpdir(), 'iaxweb-ai-'))
  try {
    const backgroundPath = join(dir, 'background.txt')
    writeFileSync(backgroundPath, '字'.repeat(450))
    const { background } = loadAsrContext(join(dir, 'missing.json'), backgroundPath)
    assert.ok(background)
    assert.equal(background.length, 400)
  }
  finally {
    rmSync(dir, { force: true, recursive: true })
  }
})
