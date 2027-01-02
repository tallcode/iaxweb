import type { JsonValue, NodeDefinition, NodeDefinitions, NodeStatus, NodeStatusFields, PublicConnectionStatus, PublicNodeStatus, PublicStatusSnapshot, StatusSnapshot } from './types.js'
import { isRecord } from '@iaxweb/contracts/node'

const volatileFields = new Set(['CTIME', 'RELOADTIME', 'SSK', 'SSU', 'UPTIME'])

export function buildSnapshot(
  expectedNodes: Set<string>,
  details: Map<string, NodeStatus>,
  overrides: Record<string, string>,
  definitions: NodeDefinitions = {},
): StatusSnapshot {
  const snapshot: StatusSnapshot = {}
  const nodes = [...expectedNodes].sort((left, right) => Number(left) - Number(right))
  for (const node of nodes) {
    const definition = definitions[node]
    // Only the local configuration controls these switches.
    const { AI: _ai, AUDIO: _audio, TEMPORARY: _temporary, ...detail } = details.get(node) ?? {}
    snapshot[node] = {
      ...defaultNodeStatus(node, definition),
      ...detail,
      ...definitionFields(definition),
      // Display order, coordinates and repeater modes come from the local configuration.
      CONFIG_ORDER: definition?.CONFIG_ORDER,
      LOCATION: definition?.LOCATION,
      MODE: definition?.TYPE === 'REPEATER' ? definition.MODE : undefined,
      ...(overrides[node] ? { DESC: overrides[node] } : {}),
    }
  }
  return snapshot
}

export function statusFingerprint(snapshot: StatusSnapshot): string {
  return JSON.stringify(normalizeForComparison(snapshot))
}

export function publicStatusSnapshot(
  snapshot: StatusSnapshot,
  publicNodeIds: ReadonlySet<string>,
  listeners: ReadonlyMap<string, number> = new Map(),
  spotPublishingEnabled?: boolean,
): PublicStatusSnapshot {
  // Keep the full snapshot and its links intact for AI source attribution.
  const nodes: PublicStatusSnapshot = {}
  const visibleIds = new Set([...publicNodeIds].filter((node) => {
    const status = snapshot[node]
    return !status?.TEMPORARY || status.ONLINE === true
  }))
  for (const node of visibleIds) {
    const status = snapshot[node]
    if (status)
      nodes[node] = publicNodeStatus(status, visibleIds, listeners.get(node), spotPublishingEnabled)
  }
  return nodes
}

function normalizeForComparison(value: unknown): JsonValue {
  if (Array.isArray(value))
    return value.map(normalizeForComparison)
  if (!isRecord(value))
    return value as JsonValue

  const normalized: Record<string, JsonValue> = {}
  for (const key of Object.keys(value).sort()) {
    const field = value[key]
    if (!volatileFields.has(key) && field !== undefined)
      normalized[key] = normalizeForComparison(field)
  }
  return normalized
}

function publicNodeStatus(status: NodeStatus, publicNodeIds: ReadonlySet<string>, listeners?: number, spotPublishingEnabled?: boolean): PublicNodeStatus {
  const publicStatus: PublicNodeStatus = {}
  if (typeof status.AI === 'boolean')
    publicStatus.AI = status.AI
  if (status.AI === true && spotPublishingEnabled !== undefined)
    publicStatus.AI_SPOT = spotPublishingEnabled
  if (status.AUDIO !== undefined)
    publicStatus.AUDIO = status.AUDIO
  if (status.CONFIG_ORDER !== undefined)
    publicStatus.CONFIG_ORDER = status.CONFIG_ORDER
  if (status.CONNS !== undefined)
    publicStatus.CONNS = publicConnections(status.CONNS, publicNodeIds)
  if (status.DESC !== undefined)
    publicStatus.DESC = status.DESC
  if (status.FREQ !== undefined)
    publicStatus.FREQ = status.FREQ
  if (status.GB !== undefined)
    publicStatus.GB = status.GB
  if (status.LAST_TX_AT !== undefined)
    publicStatus.LAST_TX_AT = status.LAST_TX_AT
  if (status.LINK !== undefined)
    publicStatus.LINK = status.LINK.filter(node => publicNodeIds.has(node))
  if (status.AUDIO === true)
    publicStatus.LISTENERS = listeners ?? 0
  if (status.LOCATION !== undefined)
    publicStatus.LOCATION = status.LOCATION
  if (status.TYPE === 'REPEATER' && status.MODE !== undefined)
    publicStatus.MODE = status.MODE
  if (status.NAME !== undefined)
    publicStatus.NAME = status.NAME
  if (status.ONLINE !== undefined)
    publicStatus.ONLINE = status.ONLINE
  if (status.TEMPORARY)
    publicStatus.TEMPORARY = true
  if (status.TX_SOURCE !== undefined)
    publicStatus.TX_SOURCE = status.TX_SOURCE
  if (status.TYPE !== undefined)
    publicStatus.TYPE = status.TYPE
  return publicStatus
}

function publicConnections(connections: NodeStatusFields['CONNS'], publicNodeIds: ReadonlySet<string>): Record<string, PublicConnectionStatus> {
  const peers = isRecord(connections) ? connections : {}
  return Object.fromEntries(Object.keys(peers).sort()
    .filter(node => publicNodeIds.has(node) && isRecord(peers[node]) && peers[node].CSTATE === 'ESTABLISHED')
    .map(node => [node, { CSTATE: 'ESTABLISHED' }]))
}

function defaultNodeStatus(node: string, definition?: NodeDefinition): NodeStatus {
  return {
    CONNKEYED: false,
    CONNKEYEDNODE: false,
    CONNS: {},
    DESC: '',
    ERROR: 'Waiting for Allmon3 status',
    LAST_TX_AT: null,
    ME: Number(node),
    ONLINE: false,
    RXKEYED: false,
    TXEKEYED: false,
    TXKEYED: false,
    TX_SOURCE: null,
    TYPE: definition?.TYPE ?? 'REPEATER',
    ...definitionFields(definition),
  }
}

function definitionFields(definition?: NodeDefinition): NodeStatus {
  return {
    ...(definition?.AI !== undefined ? { AI: definition.AI } : {}),
    ...(definition?.AUDIO !== undefined ? { AUDIO: definition.AUDIO } : {}),
    ...(definition?.TYPE === 'REPEATER' && definition.TEMPORARY ? { TEMPORARY: true } : {}),
    LINK: definition?.LINK ?? [],
    TYPE: definition?.TYPE ?? 'REPEATER',
    ...(definition?.FREQ ? { FREQ: definition.FREQ } : {}),
    ...(definition?.GB ? { GB: definition.GB } : {}),
    ...(definition?.NAME ? { NAME: definition.NAME } : {}),
  }
}
