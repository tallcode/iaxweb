import assert from 'node:assert/strict'
import test from 'node:test'

import { parseNodeDefinitions } from '../../src/allmon3/definitions.js'

test('parses the AI flag', () => {
  const definitions = parseNodeDefinitions({
    1900: { AI: true, AUDIO: true, NAME: '浙江HUB', TYPE: 'HUB' },
  })
  assert.equal(definitions['1900']?.AI, true)
})

test('allows AI false without audio', () => {
  const definitions = parseNodeDefinitions({
    1901: { AI: false, TYPE: 'REPEATER' },
  })
  assert.equal(definitions['1901']?.AI, false)
})

test('allows AI with public audio disabled or omitted', () => {
  const definitions = parseNodeDefinitions({
    1900: { AI: true, AUDIO: false, TYPE: 'HUB' },
    1901: { AI: true, TYPE: 'HUB' },
  })
  assert.deepEqual(definitions, {
    1900: { AI: true, AUDIO: false, TYPE: 'HUB' },
    1901: { AI: true, TYPE: 'HUB' },
  })
})

test('rejects a non-boolean AI flag', () => {
  assert.throws(
    () => parseNodeDefinitions({ 1900: { AI: 'yes', AUDIO: true, TYPE: 'HUB' } }),
    /invalid AI/,
  )
})
