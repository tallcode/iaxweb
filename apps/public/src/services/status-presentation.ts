import type { PublicNodeStatus, PublicStatusSnapshot, TransmitSource } from '@iaxweb/contracts'
import { nodesInConfigOrder, normalizeRepeaterName } from '@iaxweb/contracts'

export type StatusConnectionState = 'connecting' | 'invalid-data' | 'ready' | 'reconnecting' | 'waiting-snapshot'
export type RepeaterState = 'online' | 'offline' | NonNullable<TransmitSource>

export const statusConnectionMessages: Record<StatusConnectionState, string> = {
  'connecting': '正在连接节点服务…',
  'waiting-snapshot': '正在等待节点数据…',
  'reconnecting': '节点连接中断，正在重连…',
  'invalid-data': '节点数据异常，请稍后刷新',
  'ready': '',
}

export const repeaterStateLabels: Record<RepeaterState, string> = {
  online: '在线',
  offline: '离线',
  local: '本地发射',
  remote: '远程发射',
  system: '系统发射',
}

export function repeaterState(node: PublicNodeStatus | undefined): RepeaterState {
  return node?.ONLINE === true ? node.TX_SOURCE ?? 'online' : 'offline'
}

function summaryDot(id: string, node: PublicNodeStatus) {
  const callsign = normalizeRepeaterName(node.NAME) || `节点 ${id}`
  const state = repeaterState(node)
  return { id, callsign, state, label: `${callsign} · ${repeaterStateLabels[state]}` }
}

export function repeaterSummaryGroups(snapshot: PublicStatusSnapshot) {
  const entries = nodesInConfigOrder(snapshot)
  const remaining = new Map(entries.filter(([, node]) => node.TYPE === 'REPEATER'))
  const groups = []
  // Static links keep dots in place across disconnects. A shared repeater
  // belongs to the first configured hub that links to it.
  for (const [hubId, hub] of entries) {
    if (hub.TYPE !== 'HUB')
      continue
    const dots = []
    for (const [id, node] of remaining) {
      if (hub.LINK?.includes(id) || node.LINK?.includes(hubId)) {
        dots.push(summaryDot(id, node))
        remaining.delete(id)
      }
    }
    if (dots.length)
      groups.push({ id: hubId, name: hub.NAME || `节点 ${hubId}`, dots })
  }
  if (remaining.size)
    groups.push({ id: 'unlinked', name: '其他中继', dots: Array.from(remaining, ([id, node]) => summaryDot(id, node)) })
  return groups
}
