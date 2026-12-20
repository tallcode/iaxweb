import type { CaptchaVerifier } from '@iaxweb/captcha/server'
import type { SpotEvent } from '@iaxweb/contracts'
import type { FastifyInstance } from 'fastify'
import type { RawData, WebSocket } from 'ws'
import type { StatusSnapshot } from '../../src/allmon3/index.js'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import test from 'node:test'
import fastifyWebsocket from '@fastify/websocket'
import { AUDIO_PLAYBACK_DISABLED, AUDIO_STOP_PLAYBACK, computeWebSocketProof, WEBSOCKET_VERIFICATION_FAILED, webSocketChallengeSchema } from '@iaxweb/contracts'
import Fastify from 'fastify'
import { PublicStreams } from '../../src/gateway/public-streams.js'
import { registerWebSocketRoutes } from '../../src/http/websocket-routes.js'

async function connectForVerification(app: FastifyInstance, path: string) {
  let receiveChallenge: (frame: { data: RawData, isBinary: boolean }) => void = () => {}
  const firstMessage = new Promise<{ data: RawData, isBinary: boolean }>((resolve) => {
    receiveChallenge = resolve
  })
  const messages: unknown[] = []
  const socket = await app.injectWS(path, {}, {
    onInit: (client) => {
      client.once('message', (data, isBinary) => {
        receiveChallenge({ data, isBinary })
        client.on('message', (data, binary) => messages.push(binary ? data : JSON.parse(data.toString())))
      })
    },
  })
  const { data, isBinary } = await firstMessage
  assert.equal(isBinary, false)
  const { nonce } = webSocketChallengeSchema.parse(JSON.parse(data.toString()))
  return { messages, nonce, socket }
}

function verificationReply(nonce: string, ticket?: unknown): string {
  return JSON.stringify({ type: 'verify', proof: computeWebSocketProof(nonce), ticket })
}

async function verify({ nonce, socket }: { nonce: string, socket: WebSocket }, ticket?: unknown): Promise<unknown> {
  const firstMessage = once(socket, 'message')
  socket.send(verificationReply(nonce, ticket))
  const [data] = await firstMessage as [RawData, boolean]
  return JSON.parse(data.toString()) as unknown
}

test('Fastify WebSocket routes validate audio nodes and track clients', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)

  const listenerCounts: number[] = []
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1234']),
    hasAiListener: () => false,
    audioSources: new Map([['1234', {
      currentState: { listeners: 1, online: true, speaking: false, type: 'state' as const },
      setListenerCount: (count: number) => listenerCounts.push(count),
    }]]),
  })
  await app.register(registerWebSocketRoutes, {
    currentSnapshot: () => ({ 1234: { AUDIO: true, TYPE: 'HUB' } }),
    streams,
  })
  await app.ready()

  assert.deepEqual((await app.inject('/api/audio/captcha')).json(), { enabled: false })
  assert.equal((await app.inject({ method: 'POST', url: '/api/audio/authorize' })).statusCode, 404)
  const missing = await app.inject({
    headers: { connection: 'upgrade', upgrade: 'websocket' },
    url: '/audio/missing',
  })
  assert.equal(missing.statusCode, 404)

  const audio = await connectForVerification(app, '/audio/1234')
  assert.deepEqual(streams.listAudioClients(), [])
  assert.deepEqual(listenerCounts, [])
  assert.deepEqual(await verify(audio), { listeners: 1, online: true, speaking: false, type: 'state' })
  assert.equal(streams.listAudioClients()[0]?.valid, true)
  assert.deepEqual(listenerCounts, [1])
  audio.socket.terminate()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(listenerCounts, [1, 0])
  assert.deepEqual(streams.listAudioClients(), [])

  const status = await connectForVerification(app, '/status')
  assert.deepEqual(await verify(status), {
    type: 'snapshot',
    nodes: { 1234: { AUDIO: true, LISTENERS: 0, TYPE: 'HUB' } },
  })
  status.socket.terminate()
})

test('protected HUBs count every connection but send audio only to the owner of a valid ticket', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)
  const state = { type: 'state', online: true, speaking: false } as const
  const counts: number[] = []
  const source = {
    currentState: state,
    setListenerCount(count: number) {
      counts.push(count)
    },
  }
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1900', '1800']),
    hasAiListener: () => false,
    audioSources: new Map([['1900', source], ['1800', { currentState: state, setListenerCount() {} }]]),
  })
  const captcha: CaptchaVerifier = {
    settings: { region: 'cn', prefix: 'example', sceneId: 'scene' },
    async verify(param) {
      if (param === 'valid')
        return { status: 'verified' }
      if (param === 'busy' || param === 'unavailable')
        return { status: param }
      return { status: 'rejected' }
    },
  }
  const audioCaptcha = { enabled: true, verifier: captcha }
  await app.register(registerWebSocketRoutes, {
    audioCaptcha,
    currentSnapshot: () => ({}),
    streams,
  })
  await app.ready()
  const settings = await app.inject('/api/audio/captcha')
  assert.equal(settings.headers['cache-control'], 'no-store')
  assert.deepEqual(settings.json(), { enabled: true, ...captcha.settings })
  const authorize = (captchaVerifyParam: string) => app.inject({
    method: 'POST',
    url: '/api/audio/authorize',
    payload: { nodeId: '1900', captchaVerifyParam },
  })
  assert.equal((await authorize('')).statusCode, 400)
  assert.equal((await authorize('invalid')).statusCode, 403)
  assert.equal((await authorize('busy')).statusCode, 429)
  assert.equal((await authorize('unavailable')).statusCode, 503)
  const { ticket } = (await authorize('valid')).json<{ ticket: string }>()
  assert.match(ticket, /^[\w-]{43}$/)
  async function connect(nodeId: string, key?: unknown) {
    const client = await connectForVerification(app, `/audio/${nodeId}`)
    assert.deepEqual(await verify(client, key), state)
    return client
  }
  const other = await connect('1800', ticket)
  const audio = await connect('1900', ticket)
  const invalid = []
  for (const key of [undefined, '', null, 42, 'short', 'x'.repeat(43), ticket])
    invalid.push(await connect('1900', key))
  const clients = streams.listAudioClients()
  assert.equal(clients.length, invalid.length + 2)
  assert.deepEqual(clients.filter(client => client.valid).map(client => client.nodeId), ['1900'])
  assert.equal(counts.at(-1), invalid.length + 1)

  const frame = Buffer.from([1, 2, 3])
  const speaking = { ...state, speaking: true }
  streams.publishAudio('1900', '{"type":"start"}', false)
  streams.publishAudio('1900', frame, true)
  streams.publishAudioState('1900', speaking, undefined)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(audio.messages, [state, { type: 'start' }, frame, speaking])
  for (const client of invalid)
    assert.deepEqual(client.messages, [state, { type: 'start' }, speaking])

  const selected = clients.find(client => client.nodeId === '1900' && !client.valid)!
  assert.equal(streams.disconnectAudioClient('1900', selected.id), true)
  assert.equal(counts.at(-1), invalid.length)
  assert.equal(streams.disconnectAudio('1900'), invalid.length)
  assert.equal(counts.at(-1), 0)
  await new Promise<void>(resolve => setImmediate(resolve))
  for (const client of [audio, ...invalid])
    assert.deepEqual(client.messages.at(-1), { type: AUDIO_STOP_PLAYBACK })
  assert.equal(other.socket.readyState, other.socket.OPEN)
  assert.equal(streams.disconnectAudio('1800'), 1)
  const revoked = await connect('1900', ticket)
  assert.equal(streams.listAudioClients()[0]?.valid, false)
  const status = await connectForVerification(app, '/status')
  assert.deepEqual(await verify(status), { type: 'snapshot', nodes: {} })
  const activeTicket = (await authorize('valid')).json<{ ticket: string }>().ticket
  const active = await connect('1900', activeTicket)
  audioCaptcha.enabled = false
  assert.deepEqual((await app.inject('/api/audio/captcha')).json(), { enabled: false })
  assert.equal((await authorize('unavailable')).statusCode, 204)
  const open = await connect('1800')
  streams.publishAudio('1900', frame, true)
  streams.publishAudio('1800', frame, true)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(active.messages, [state, frame])
  assert.deepEqual(open.messages, [state, frame])
  assert.deepEqual(revoked.messages, [state])

  const pending = await connectForVerification(app, '/audio/1900')
  const listeners = [active, open, revoked]
  const closed = [...listeners, pending].map(client => once(client.socket, 'close'))
  audioCaptcha.enabled = true
  streams.disconnectAllAudio()
  pending.socket.send(verificationReply(pending.nonce))
  for (const [code, reason] of await Promise.all(closed)) {
    assert.equal(code, 1008)
    assert.equal(reason.toString(), AUDIO_PLAYBACK_DISABLED)
  }
  for (const client of listeners)
    assert.deepEqual(client.messages.at(-1), { type: AUDIO_STOP_PLAYBACK })
  assert.deepEqual(streams.listAudioClients(), [])
  assert.equal(status.socket.readyState, status.socket.OPEN)
  assert.deepEqual((await app.inject('/api/audio/captcha')).json(), { enabled: true, ...captcha.settings })
  assert.equal((await authorize('invalid')).statusCode, 403)
  const stale = await connect('1900', activeTicket)
  assert.equal(streams.listAudioClients()[0]?.valid, false)
  stale.socket.terminate()
  status.socket.terminate()
})

test('disconnects the selected HUB audio clients once, retaining AI and allowing fresh connections', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)
  const counts: number[] = []
  const state = { type: 'state', online: true, speaking: false } as const
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1900', '1800']),
    hasAiListener: id => id === '1900',
    audioSources: new Map([
      ['1900', { currentState: state, setListenerCount: (count: number) => { counts.push(count) } }],
      ['1800', { currentState: state, setListenerCount() {} }],
    ]),
  })
  await app.register(registerWebSocketRoutes, { currentSnapshot: () => undefined, streams })
  await app.ready()
  const clients = await Promise.all(['1900', '1900', '1900', '1800'].map(id => connectForVerification(app, `/audio/${id}`)))
  for (const client of clients)
    await verify(client)
  const listeners = streams.listAudioClients()
  assert.equal(listeners.length, 4)
  assert.equal(new Set(listeners.map(client => client.id)).size, 4)
  const selected = listeners.find(client => client.nodeId === '1900')!
  assert.ok(selected.durationMs >= 0)
  const closed = clients.slice(0, 3).map(client => once(client.socket, 'close'))
  assert.equal(streams.disconnectAudioClient('1800', selected.id), false)
  assert.equal(streams.disconnectAudioClient('1900', selected.id), true)
  assert.equal(streams.listAudioClients().length, 3)
  assert.deepEqual(counts, [2, 3, 4, 3])
  assert.equal(streams.disconnectAudio('1900'), 2)
  assert.equal(streams.disconnectAudio('1900'), 0)
  for (const [code, reason] of await Promise.all(closed)) {
    assert.equal(code, 1008)
    assert.equal(reason.toString(), AUDIO_PLAYBACK_DISABLED)
  }
  assert.deepEqual(counts, [2, 3, 4, 3, 1])
  for (const client of clients.slice(0, 3))
    assert.deepEqual(client.messages, [state, { type: AUDIO_STOP_PLAYBACK }])
  const other = clients[3]!
  assert.equal(other.socket.readyState, other.socket.OPEN)
  assert.deepEqual(other.messages, [state])
  const next = await connectForVerification(app, '/audio/1900')
  assert.deepEqual(await verify(next), state)
  assert.equal(streams.disconnectAudioClient('1900', selected.id), false)
  assert.equal(streams.listAudioClients().length, 2)
  assert.equal(counts.at(-1), 2)
  next.socket.terminate()
  other.socket.terminate()
})

test('status connections receive nodes before fresh spot history and subsequent live updates', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)
  const firstSpot = { at: '2026-11-23T00:00:00.000Z', callsign: 'BG5AAA', id: 'spot-1', node: '1234' }
  const nextSpot = { at: '2026-11-23T00:01:00.000Z', callsign: 'BG5BBB', id: 'spot-2', node: '1234' }
  let recentSpots = [firstSpot]
  let historyReads = 0
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1234', '1235', 'alpha', 'bravo']),
    hasAiListener: () => false,
    audioSources: new Map(),
    recentSpots: () => {
      historyReads++
      return recentSpots
    },
  })
  const initial: StatusSnapshot = {
    1234: {
      AUDIO: true,
      CONNS: { bravo: { CSTATE: 'ESTABLISHED', PTT: '0' }, alpha: { CSTATE: 'ESTABLISHED' } },
      NAME: 'Hub',
      ONLINE: true,
    },
  }
  const connections = { alpha: { CSTATE: 'ESTABLISHED' }, bravo: { CSTATE: 'ESTABLISHED' } }
  const full = { type: 'snapshot', nodes: { 1234: { AUDIO: true, CONNS: connections, LISTENERS: 0, NAME: 'Hub', ONLINE: true } } }
  let current = initial
  await app.register(registerWebSocketRoutes, { currentSnapshot: () => current, streams })
  await app.ready()

  const oldClient = await connectForVerification(app, '/status')
  assert.equal(historyReads, 0)
  streams.publishSpot(firstSpot)
  await verify(oldClient)

  const newClient = await connectForVerification(app, '/status')
  assert.notEqual(oldClient.nonce, newClient.nonce)
  assert.equal(historyReads, 1)
  recentSpots = [nextSpot, firstSpot]
  current = { 1234: { ...initial[1234], NAME: 'Pending name' } }
  await verify(newClient)

  current = { 1234: { ...initial[1234], CONNS: { ...connections, bravo: { ...connections.bravo, PTT: '1' } } } }
  streams.publishSnapshot(current)
  streams.publishAudioState('1234', { type: 'state', listeners: 1, online: true, speaking: false }, current)
  streams.publishSnapshot({})
  const spot = { ...nextSpot, callsign: 'BG5ABC', source: '1235' }
  streams.publishSpot(spot)
  await new Promise<void>(resolve => setImmediate(resolve))
  oldClient.socket.terminate()
  newClient.socket.terminate()

  const state = { type: 'state', nodes: { 1234: { CONNS: connections, LISTENERS: 1, ONLINE: true } } }
  const remaining = [state, { type: 'snapshot', nodes: {} }, { type: 'spot', ...spot }]
  assert.equal(historyReads, 2)
  assert.deepEqual(oldClient.messages, [full, { type: 'history', spots: [firstSpot] }, ...remaining])
  assert.deepEqual(newClient.messages, [
    { type: 'snapshot', nodes: { 1234: { ...full.nodes[1234], NAME: 'Pending name' } } },
    { type: 'history', spots: [nextSpot, firstSpot] },
    full,
    ...remaining,
  ])
})

test('applies the node allowlist to initial and live status and Spots', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)
  const snapshot: StatusSnapshot = {
    1234: { CONNS: { 5678: { CSTATE: 'ESTABLISHED' } }, ONLINE: true },
    5678: { ONLINE: true },
  }
  const spot = { at: '2026-11-23T00:00:00.000Z', callsign: 'BG5AAA', id: 'spot-1', node: '1234', source: '5678' }
  const hiddenSpot = { ...spot, id: 'spot-2', node: '5678' }
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1234']),
    audioSources: new Map(),
    hasAiListener: () => false,
    recentSpots: () => [hiddenSpot, spot],
  })
  await app.register(registerWebSocketRoutes, { currentSnapshot: () => snapshot, streams })
  await app.ready()
  const client = await connectForVerification(app, '/status')
  await verify(client)
  streams.publishSnapshot({ ...snapshot, 5678: { ONLINE: false } })
  streams.publishSnapshot({ ...snapshot, 1234: { ...snapshot[1234], ONLINE: false } })
  streams.publishSpot(hiddenSpot)
  streams.publishSpot(spot)
  await new Promise<void>(resolve => setImmediate(resolve))
  client.socket.terminate()

  assert.deepEqual(client.messages, [
    { type: 'snapshot', nodes: { 1234: { CONNS: {}, ONLINE: true } } },
    { type: 'history', spots: [{ ...spot, source: null }] },
    { type: 'state', nodes: { 1234: { CONNS: {}, ONLINE: false } } },
    { type: 'spot', ...spot, source: null },
  ])
  assert.equal(spot.source, '5678')
})

test('resuming AI reads and serializes Spot history once per broadcast, while new connections read fresh history', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)
  const snapshot: StatusSnapshot = { 1234: { AI: true, ONLINE: true } }
  const flags = { aiEnabled: false, audioEnabled: false }
  const spot = { at: '2026-11-23T00:00:00.000Z', callsign: 'BG5AAA', id: 'spot-1', node: '1234' }
  let historyReads = 0
  let serializations = 0
  let failRead = false
  let spots: SpotEvent[] = []
  const streams = new PublicStreams({
    publicNodeIds: new Set(['1234']),
    audioSources: new Map(),
    getNodeAudioFlags: () => flags,
    hasAiListener: () => flags.aiEnabled,
    spotPublishingEnabled: true,
    recentSpots: () => {
      historyReads++
      if (failRead)
        throw new Error('History unavailable')
      return spots.map(item => ({
        ...item,
        toJSON() {
          serializations++
          return item
        },
      }))
    },
  })
  await app.register(registerWebSocketRoutes, { currentSnapshot: () => snapshot, streams })
  await app.ready()
  const first = await connectForVerification(app, '/status')
  const second = await connectForVerification(app, '/status')
  await verify(first)
  await verify(second)
  assert.equal(historyReads, 2)

  spots = [spot]
  flags.aiEnabled = true
  streams.publishSnapshot(snapshot)
  streams.publishSnapshot(snapshot)
  streams.publishSnapshot({ 1234: { AI: true, ONLINE: false } })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(historyReads, 3)
  assert.equal(serializations, 1)
  for (const client of [first, second]) {
    assert.deepEqual(client.messages.slice(2), [
      { type: 'snapshot', nodes: { 1234: { AI: true, AI_SPOT: true, ONLINE: true } } },
      { type: 'history', spots: [spot] },
      { type: 'state', nodes: { 1234: { ONLINE: false } } },
    ])
  }

  spots = []
  const third = await connectForVerification(app, '/status')
  assert.deepEqual(await verify(third), { type: 'snapshot', nodes: { 1234: { AI: true, AI_SPOT: true, ONLINE: true } } })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(third.messages[1], { type: 'history', spots: [] })
  assert.equal(historyReads, 4)
  flags.aiEnabled = false
  streams.publishSnapshot(snapshot)
  assert.equal(historyReads, 4)
  const warnings = context.mock.method(console, 'warn', () => {})
  failRead = true
  flags.aiEnabled = true
  streams.publishSnapshot(snapshot)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(historyReads, 5)
  assert.equal(warnings.mock.callCount(), 1)
  for (const client of [first, second, third])
    assert.deepEqual(client.messages.at(-1), { type: 'snapshot', nodes: { 1234: { AI: true, AI_SPOT: true, ONLINE: true } } })

  failRead = false
  flags.aiEnabled = false
  streams.publishSnapshot(snapshot)
  flags.aiEnabled = true
  streams.publishSnapshot(snapshot)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(historyReads, 6)
  for (const client of [first, second, third]) {
    assert.deepEqual(client.messages.at(-1), { type: 'history', spots: [] })
    client.socket.terminate()
  }
})

test('unverified WebSockets close without subscribing after an invalid reply or timeout', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyWebsocket)

  let subscriptions = 0
  await app.register(registerWebSocketRoutes, {
    currentSnapshot: () => undefined,
    streams: {
      hasAudio: () => true,
      listenToAudio: () => subscriptions++,
      listenToStatus: () => subscriptions++,
    },
  })
  await app.ready()

  const malformed = await connectForVerification(app, '/status')
  const wrongProof = await connectForVerification(app, '/status')
  const nonceEcho = await connectForVerification(app, '/status')
  const binary = await connectForVerification(app, '/audio/1234')
  const invalidProof = computeWebSocketProof(wrongProof.nonce) === '00000000' ? '11111111' : '00000000'
  const invalidReplies = [
    { client: malformed, reply: '{' },
    { client: wrongProof, reply: JSON.stringify({ type: 'verify', proof: invalidProof }) },
    { client: nonceEcho, reply: JSON.stringify({ type: 'verify', nonce: nonceEcho.nonce }) },
    { client: binary, reply: Buffer.from(verificationReply(binary.nonce)) },
  ]
  for (const { client, reply } of invalidReplies) {
    const closed = once(client.socket, 'close')
    client.socket.send(reply)
    const [code, reason] = await closed as [number, Buffer]
    assert.equal(code, 1008)
    assert.equal(reason.toString(), WEBSOCKET_VERIFICATION_FAILED)
    assert.deepEqual(client.messages, [])
  }

  context.mock.timers.enable({ apis: ['setTimeout'] })
  const idle = await connectForVerification(app, '/status')
  const closed = once(idle.socket, 'close')
  context.mock.timers.tick(10_000)
  const [code, reason] = await closed as [number, Buffer]
  assert.equal(code, 1008)
  assert.equal(reason.toString(), 'Verification timed out')
  assert.deepEqual(idle.messages, [])
  assert.equal(subscriptions, 0)
})
