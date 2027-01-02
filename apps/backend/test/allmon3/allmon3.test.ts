import type { NodeConfig, NodeDefinitions, NodeStatus, StatusSnapshot } from '../../src/allmon3/index.js'

import assert from 'node:assert/strict'
import test from 'node:test'
import { publicStatusSnapshotSchema } from '@iaxweb/contracts'
import { parseNodeDefinitionsConfig } from '@iaxweb/contracts/node'

import {
  buildSnapshot,
  mergeNodeConfigs,
  parseNodeDefinitions,
  publicStatusSnapshot,
  SnapshotNotifier,
  statusFingerprint,
  TransmissionTracker,
  transmitSource,
} from '../../src/allmon3/index.js'
import { findSourceRepeaterId } from '../../src/allmon3/source-repeater.js'

const definitions: NodeDefinitions = {
  1900: { AUDIO: true, LINK: ['1901'], TYPE: 'HUB' },
  1901: { FREQ: '145.400MHz/-0.6MHz/TSQ88.5Hz', GB: '156330106', MODE: ['FM', 'C4FM'], NAME: 'BR5AI', TYPE: 'REPEATER' },
}
const publicNodeIds = new Set(Object.keys(definitions))

test('attributes audio to the sole local transmitter reachable through established links', () => {
  const established = { CSTATE: 'ESTABLISHED' }
  const snapshot: StatusSnapshot = {
    1800: { CONNS: { 1802: established, 1900: established }, ONLINE: true, TYPE: 'HUB' },
    1801: { CONNS: { 1800: established }, ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1802: { CONNS: { 1800: established }, ONLINE: true, TX_SOURCE: 'remote', TYPE: 'REPEATER' },
    1900: {
      CONNS: { 1800: established, 1902: { CSTATE: 'CONNECTING' }, 1905: established },
      LINK: ['1902', '1903'],
      ONLINE: true,
      TYPE: 'HUB',
    },
    1902: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1903: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1904: { CONNS: { 1900: established }, ONLINE: false, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1905: { CONNS: { 1900: { CSTATE: 'CONNECTING' } }, ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
  }

  assert.equal(findSourceRepeaterId(snapshot, '1900'), '1801')
  assert.equal(findSourceRepeaterId(snapshot, '1801'), null)

  snapshot['1800']!.ONLINE = false
  assert.equal(findSourceRepeaterId(snapshot, '1900'), null)
})

test('leaves the source unknown when a connected node loses its status', () => {
  const established = { CSTATE: 'ESTABLISHED', MODE: 'Transceive' }
  const connections = { 1901: established, 1902: { CSTATE: 'CONNECTING', MODE: 'Connecting' }, 1999: established }
  const snapshot: StatusSnapshot = {
    1900: { CONNS: connections, ONLINE: true, TYPE: 'HUB' },
    1901: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1902: { ERROR: 'Allmon3 status WebSocket disconnected', ONLINE: false, TYPE: 'REPEATER' },
  }

  assert.equal(findSourceRepeaterId(snapshot, '1900'), '1901')

  connections['1902'] = established
  assert.equal(findSourceRepeaterId(snapshot, '1900'), null)

  snapshot['1902'] = { ONLINE: true, TX_SOURCE: 'remote', TYPE: 'REPEATER' }
  assert.equal(findSourceRepeaterId(snapshot, '1900'), '1901')
})

test('leaves the source unknown when reachable transmitters are ambiguous or idle', () => {
  const established = { CSTATE: 'ESTABLISHED' }
  const snapshot: StatusSnapshot = {
    1900: { CONNS: { 1901: established, 1902: established }, ONLINE: true, TYPE: 'HUB' },
    1901: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1902: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
  }

  assert.equal(findSourceRepeaterId(snapshot, '1900'), null)

  snapshot['1901']!.TX_SOURCE = 'system'
  snapshot['1902']!.TX_SOURCE = null
  assert.equal(findSourceRepeaterId(snapshot, '1900'), null)
})

test('follows monitor links in the direction audio can flow', () => {
  const monitor = { CSTATE: 'ESTABLISHED', MODE: 'Monitor' }
  const transceive = { CSTATE: 'ESTABLISHED', MODE: 'Transceive' }
  const unset = { CSTATE: 'ESTABLISHED', MODE: 'UNSET' }
  const snapshot: StatusSnapshot = {
    1900: { CONNS: { 1901: monitor, 1902: transceive, 1903: transceive }, ONLINE: true, TYPE: 'HUB' },
    1901: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1902: { CONNS: { 1900: monitor }, ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
    1903: { CONNS: { 1900: unset }, ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
  }

  assert.equal(findSourceRepeaterId(snapshot, '1900'), '1901')
})

test('builds defaults immediately when live details are missing', () => {
  const details = new Map<string, NodeStatus>([
    ['1900', { DESC: 'Hub', ME: 1900, MODE: ['FM'], ONLINE: true }],
  ])
  const snapshot = buildSnapshot(new Set(['1900', '1901']), details, {}, definitions)

  assert.equal(snapshot['1900']?.TYPE, 'HUB')
  assert.equal(snapshot['1900']?.AUDIO, true)
  assert.deepEqual(snapshot['1900']?.LINK, ['1901'])
  assert.equal(snapshot['1901']?.ONLINE, false)
  assert.equal(snapshot['1901']?.TXKEYED, false)
  assert.equal(snapshot['1901']?.FREQ, '145.400MHz/-0.6MHz/TSQ88.5Hz')
  assert.equal(snapshot['1901']?.GB, '156330106')
  assert.equal(snapshot['1901']?.NAME, 'BR5AI')
  const publicSnapshot = publicStatusSnapshotSchema.parse(publicStatusSnapshot(snapshot, publicNodeIds))
  assert.equal(publicSnapshot['1900']?.MODE, undefined)
  assert.deepEqual(publicSnapshot['1901']?.MODE, ['FM', 'C4FM'])
  assert.equal(publicSnapshot['1901']?.ONLINE, false)
})

test('hides unconfigured nodes and links while retaining the AI transmission source', () => {
  const established = { CSTATE: 'ESTABLISHED' }
  const snapshot: StatusSnapshot = {
    1900: { CONNS: { 1901: established, 1902: established }, LINK: ['1901', '1902'], ONLINE: true, TYPE: 'HUB' },
    1901: { ONLINE: true, TYPE: 'REPEATER' },
    1902: { ONLINE: true, TX_SOURCE: 'local', TYPE: 'REPEATER' },
  }

  assert.deepEqual(publicStatusSnapshot(snapshot, publicNodeIds), {
    1900: { CONNS: { 1901: established }, LINK: ['1901'], ONLINE: true, TYPE: 'HUB' },
    1901: { ONLINE: true, TYPE: 'REPEATER' },
  })
  assert.deepEqual(publicStatusSnapshot(snapshot, new Set()), {})
  assert.deepEqual(snapshot['1900']?.LINK, ['1901', '1902'])
  assert.equal(findSourceRepeaterId(snapshot, '1900'), '1902')
})

test('only shows temporary repeaters and their links while online', () => {
  const nodes = parseNodeDefinitions({
    1900: { LINK: ['1901', '1902', '1903', '1904'], TYPE: 'HUB' },
    1901: { TYPE: 'REPEATER' },
    1902: { TEMPORARY: true, TYPE: 'REPEATER' },
    1903: { TEMPORARY: false, TYPE: 'REPEATER' },
  })
  const ids = new Set(Object.keys(nodes))
  const expected = new Set([...ids, '1904'])
  const established = { CSTATE: 'ESTABLISHED' }
  const details = new Map<string, NodeStatus>([
    ['1900', { CONNS: { 1902: established, 1904: established }, ONLINE: true }],
    ['1901', { ONLINE: false, TEMPORARY: true }],
    ['1904', { ONLINE: true }],
  ])
  const visible = () => publicStatusSnapshotSchema.parse(publicStatusSnapshot(buildSnapshot(expected, details, {}, nodes), ids))
  const initial = visible()
  assert.deepEqual(Object.keys(initial), ['1900', '1901', '1903'])
  assert.deepEqual(initial['1900']?.LINK, ['1901', '1903'])
  assert.deepEqual(initial['1900']?.CONNS, {})

  details.set('1902', { ONLINE: true, TEMPORARY: false })
  const online = visible()
  assert.equal(online['1902']?.TEMPORARY, true)
  assert.deepEqual(online['1900']?.LINK, ['1901', '1902', '1903'])
  assert.deepEqual(online['1900']?.CONNS, { 1902: established })
  details.set('1902', { ONLINE: false })
  assert.deepEqual(visible(), initial)
})

test('builds a sorted snapshot and applies name overrides', () => {
  const details = new Map<string, NodeStatus>([
    ['1901', { DESC: 'Original', ME: 1901 }],
    ['1900', { DESC: 'Original', ME: 1900 }],
  ])
  const snapshot = buildSnapshot(
    new Set(['1901', '1900']),
    details,
    { 1900: '浙江省业余无线电协会链路HUB' },
    definitions,
  )

  assert.deepEqual(Object.keys(snapshot), ['1900', '1901'])
  assert.equal(snapshot['1900']?.DESC, '浙江省业余无线电协会链路HUB')
  assert.equal(snapshot['1901']?.DESC, 'Original')
})

test('preserves file order in public metadata even with integer keys and nested objects', () => {
  const nodes = parseNodeDefinitionsConfig(`{
    "1900": { "TYPE": "HUB", "NAME": "浙江{HUB}", "LINK": ["1600", "1901"] },
    "1901": { "TYPE": "REPEATER", "LOCATION": { "lat": 30, "lon": 120 } },
    "1600": { "TYPE": "HUB" }
  }`)
  const ids = new Set(Object.keys(nodes))
  const snapshot = buildSnapshot(ids, new Map(), {}, nodes)
  const visible = publicStatusSnapshotSchema.parse(publicStatusSnapshot(snapshot, ids))
  assert.deepEqual(['1900', '1901', '1600'].map(id => visible[id]?.CONFIG_ORDER), [0, 1, 2])
})

test('validates static node definitions', () => {
  assert.deepEqual(parseNodeDefinitions({
    1900: { AUDIO: true, LINK: ['1901'], TYPE: 'HUB' },
    1901: { GB: '156330106', NAME: 'BR5AI', TYPE: 'REPEATER' },
  }), {
    1900: { AUDIO: true, LINK: ['1901'], TYPE: 'HUB' },
    1901: { GB: '156330106', NAME: 'BR5AI', TYPE: 'REPEATER' },
  })
  assert.throws(() => parseNodeDefinitions({ 1900: { TYPE: 'UNKNOWN' } }), /TYPE HUB or REPEATER/)
  assert.throws(() => parseNodeDefinitions({ 1900: { NAME: 1900, TYPE: 'HUB' } }), /invalid NAME/)
  assert.throws(() => parseNodeDefinitions({ 1900: { GB: '330100', TYPE: 'HUB' } }), /invalid GB/)
  assert.throws(() => parseNodeDefinitions({ 1900: { AUDIO: 'yes', TYPE: 'HUB' } }), /invalid AUDIO/)
  assert.throws(() => parseNodeDefinitions({ 1901: { TEMPORARY: 'false', TYPE: 'REPEATER' } }), /invalid TEMPORARY/)
})

test('ignores continuously increasing timer fields when detecting changes', () => {
  const before = {
    1900: {
      CONNS: {
        1901: { CTIME: '01:00:00', PTT: '0', SSK: '10', SSU: '8' },
      },
      RELOADTIME: 100,
      UPTIME: 100,
    },
  }
  const after = {
    1900: {
      CONNS: {
        1901: { CTIME: '01:00:01', PTT: '0', SSK: '11', SSU: '9' },
      },
      RELOADTIME: 101,
      UPTIME: 101,
    },
  }
  assert.equal(statusFingerprint(before), statusFingerprint(after))
})

test('detects meaningful status changes', () => {
  const idle = { 1900: { RXKEYED: false, TXKEYED: false } }
  const transmitting = { 1900: { RXKEYED: true, TXKEYED: true } }
  assert.notEqual(statusFingerprint(idle), statusFingerprint(transmitting))
})

test('trims public status payloads without mutating full snapshots', () => {
  const snapshot: StatusSnapshot = {
    1900: {
      CONNKEYED: true,
      CONNS: {
        1901: { CSTATE: 'ESTABLISHED', CTIME: '00:01:00', IP: '127.0.0.1' },
        1902: { CSTATE: 'CONNECTING', IP: '127.0.0.2' },
      },
      DESC: '浙江 HUB',
      ERROR: null,
      GB: '156330106',
      LAST_TX_AT: null,
      LINK: ['1901'],
      ME: 1900,
      ONLINE: true,
      RXKEYED: true,
      TXKEYED: true,
      TX_SOURCE: 'local',
      TYPE: 'HUB',
      UPTIME: 123,
    },
  }

  const publicSnapshot = publicStatusSnapshot(snapshot, new Set(['1900', '1901', '1902']))

  assert.deepEqual(publicSnapshot, {
    1900: {
      CONNS: {
        1901: { CSTATE: 'ESTABLISHED' },
      },
      DESC: '浙江 HUB',
      GB: '156330106',
      LAST_TX_AT: null,
      LINK: ['1901'],
      ONLINE: true,
      TX_SOURCE: 'local',
      TYPE: 'HUB',
    },
  })
  assert.equal(snapshot['1900']?.UPTIME, 123)
  assert.equal(snapshot['1900']?.CONNS?.['1901']?.CTIME, '00:01:00')
})

test('includes the static AI flag in public snapshots', () => {
  const snapshot: StatusSnapshot = {
    1900: { AI: true, AUDIO: true, TYPE: 'HUB' },
    1901: { AI: false, TYPE: 'REPEATER' },
  }

  assert.deepEqual(publicStatusSnapshot(snapshot, publicNodeIds), {
    1900: { AI: true, AUDIO: true, LISTENERS: 0, TYPE: 'HUB' },
    1901: { AI: false, TYPE: 'REPEATER' },
  })
  assert.deepEqual(publicStatusSnapshot(snapshot, publicNodeIds, new Map(), false), {
    1900: { AI: true, AI_SPOT: false, AUDIO: true, LISTENERS: 0, TYPE: 'HUB' },
    1901: { AI: false, TYPE: 'REPEATER' },
  })
})

test('uses local AI and audio switches in the public snapshot', () => {
  const details = new Map<string, NodeStatus>([
    ['1900', { AI: false, AUDIO: true }],
    ['1901', { AI: false, AUDIO: true }],
    ['1902', { AI: true, AUDIO: true }],
  ])
  const snapshot = buildSnapshot(new Set(details.keys()), details, {}, {
    1900: { AI: true, AUDIO: false, TYPE: 'HUB' },
    1901: { AI: true, TYPE: 'HUB' },
  })
  assert.equal(snapshot['1902']?.AI, undefined)
  assert.equal(snapshot['1902']?.AUDIO, undefined)
  const publicSnapshot = publicStatusSnapshot(snapshot, publicNodeIds, new Map([
    ['1900', 1],
    ['1901', 1],
    ['1902', 1],
  ]))

  assert.deepEqual(Object.entries(publicSnapshot).map(([nodeId, { AI, AUDIO, LISTENERS }]) =>
    [nodeId, AI, AUDIO, LISTENERS]), [
    ['1900', true, false, undefined],
    ['1901', true, undefined, undefined],
  ])
})

test('adds listener counts to audio nodes in the public snapshot', () => {
  const snapshot: StatusSnapshot = {
    1800: { AUDIO: true, TYPE: 'HUB' },
    1900: { AUDIO: true, TYPE: 'HUB' },
    1901: { TYPE: 'REPEATER' },
  }

  assert.deepEqual(publicStatusSnapshot(snapshot, new Set(['1800', '1900', '1901']), new Map([['1800', 3]])), {
    1800: { AUDIO: true, LISTENERS: 3, TYPE: 'HUB' },
    1900: { AUDIO: true, LISTENERS: 0, TYPE: 'HUB' },
    1901: { TYPE: 'REPEATER' },
  })
})

test('distinguishes local, remote, system and idle transmission', () => {
  assert.equal(transmitSource({ RXKEYED: true, TXKEYED: true }), 'local')
  assert.equal(transmitSource({ CONNKEYED: true, RXKEYED: false, TXKEYED: true }), 'remote')
  assert.equal(transmitSource({ CONNKEYED: false, RXKEYED: false, TXKEYED: true }), 'system')
  assert.equal(transmitSource({ RXKEYED: false, TXKEYED: false }), null)
  assert.equal(transmitSource({ ERROR: 'offline', TXKEYED: true }), null)
})

test('records last transmit time only when transmission starts from idle', () => {
  const timestamps = ['2026-07-16T01:00:00.000Z', '2026-07-16T02:00:00.000Z']
  const tracker = new TransmissionTracker(() => timestamps.shift() ?? 'unexpected')
  const snapshot: StatusSnapshot = {
    1901: { CONNKEYED: false, ERROR: null, RXKEYED: true, TXKEYED: true, TYPE: 'REPEATER' },
  }
  const node = snapshot['1901']
  assert.ok(node)

  tracker.enrich(snapshot)
  assert.equal(node.LAST_TX_AT, '2026-07-16T01:00:00.000Z')

  node.RXKEYED = false
  node.CONNKEYED = true
  tracker.enrich(snapshot)
  assert.equal(node.LAST_TX_AT, '2026-07-16T01:00:00.000Z')

  node.TXKEYED = false
  tracker.enrich(snapshot)
  node.TXKEYED = true
  tracker.enrich(snapshot)
  assert.equal(node.LAST_TX_AT, '2026-07-16T02:00:00.000Z')
})

test('keeps previous node configs when one catalog request fails', () => {
  const previous = new Map<string, NodeConfig>([['1901', { statport: 16700 }]])
  const failed = new Error('temporary failure')
  const result = mergeNodeConfigs(
    ['1900', '1901', '1902'],
    [
      { status: 'fulfilled', value: { statport: 16699 } },
      { reason: failed, status: 'rejected' },
      { reason: failed, status: 'rejected' },
    ],
    previous,
  )

  assert.equal(result.configs.get('1900')?.statport, 16699)
  assert.equal(result.configs.get('1901')?.statport, 16700)
  assert.deepEqual(result.retained, ['1901'])
  assert.deepEqual(result.unavailable, ['1902'])
})

test('coalesces status notifications into the latest snapshot within 200ms', () => {
  const callbacks: Array<() => void> = []
  const delivered: StatusSnapshot[] = []
  const notifier = new SnapshotNotifier(
    snapshot => delivered.push(snapshot),
    200,
    {
      clear: () => {},
      set: (callback) => {
        callbacks.push(callback)
        return callbacks.length
      },
    },
  )
  const first: StatusSnapshot = { 1900: { ONLINE: false } }
  const second: StatusSnapshot = { 1900: { ONLINE: true } }
  const final: StatusSnapshot = { 1900: { ONLINE: true, TXKEYED: true } }

  notifier.schedule(first)
  notifier.schedule(second)
  notifier.schedule(final)

  assert.equal(callbacks.length, 1)
  assert.deepEqual(delivered, [])
  callbacks[0]?.()
  assert.deepEqual(delivered, [final])
})
