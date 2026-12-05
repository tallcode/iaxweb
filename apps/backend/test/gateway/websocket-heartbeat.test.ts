import assert from 'node:assert/strict'
import test from 'node:test'
import { AUDIO_PLAYBACK_DISABLED, WEBSOCKET_VERIFICATION_FAILED } from '@iaxweb/contracts'
import { isExpectedWebSocketClose } from '../../src/gateway/websocket-heartbeat.js'

test('classifies normal and browser-aborted WebSocket closes as expected', () => {
  assert.equal(isExpectedWebSocketClose(1000), true)
  assert.equal(isExpectedWebSocketClose(1001), true)
  assert.equal(isExpectedWebSocketClose(1005), true)
  assert.equal(isExpectedWebSocketClose(1006), true)
  assert.equal(isExpectedWebSocketClose(1008), false)
  assert.equal(isExpectedWebSocketClose(1008, AUDIO_PLAYBACK_DISABLED), true)
  assert.equal(isExpectedWebSocketClose(1008, WEBSOCKET_VERIFICATION_FAILED), false)
  assert.equal(isExpectedWebSocketClose(1011), false)
})
