import type { PublicNodeStatus, PublicStatusSnapshot, TransmitSource } from '@iaxweb/contracts'
import { normalizeRepeaterName, REPEATER_CALLSIGNS } from '@iaxweb/contracts'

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

export function repeaterSummaryDots(snapshot: PublicStatusSnapshot) {
  const repeaters = Object.values(snapshot).filter(node => node.TYPE === 'REPEATER')
  return REPEATER_CALLSIGNS.flatMap((callsign) => {
    const repeater = repeaters.find(node => normalizeRepeaterName(node.NAME) === callsign)
    if (!repeater)
      return []
    const state = repeaterState(repeater)
    return [{ callsign, state, label: `${callsign} · ${repeaterStateLabels[state]}` }]
  })
}
