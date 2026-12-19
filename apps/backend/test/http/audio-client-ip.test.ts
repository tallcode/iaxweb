import type { IncomingMessage } from 'node:http'
import assert from 'node:assert/strict'
import test from 'node:test'
import { audioClientIp } from '../../src/http/audio-client-ip.js'

function request(remoteAddress: string, headers: Record<string, string>) {
  return { socket: { remoteAddress }, headers } as IncomingMessage
}

test('displays X-Real-IP, then the address appended by Nginx, then the socket IP', () => {
  const headers = { 'x-real-ip': '2001:db8::1', 'x-forwarded-for': '192.0.2.1, 203.0.113.2' }
  assert.equal(audioClientIp(request('172.18.0.1', headers)), '2001:db8::1')
  assert.equal(audioClientIp(request('::1', { ...headers, 'x-real-ip': 'invalid' })), '203.0.113.2')
  assert.equal(audioClientIp(request('::ffff:172.18.0.1', {})), '172.18.0.1')
})
