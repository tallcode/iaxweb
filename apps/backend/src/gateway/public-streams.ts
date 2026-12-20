import type { AdminAudioClient, AudioState, Notice, PublicNodeStatus, PublicStatusRuntimeSnapshot, SpotEvent, StatusStreamMessage } from '@iaxweb/contracts'
import type { WebSocket } from 'ws'
import type { StatusSnapshot } from '../allmon3/index.js'
import { randomUUID } from 'node:crypto'
import { AUDIO_PLAYBACK_DISABLED, AUDIO_STOP_PLAYBACK } from '@iaxweb/contracts'
import { publicStatusSnapshot } from '../allmon3/index.js'

interface AudioSource {
  readonly currentState: AudioState
  setListenerCount: (count: number) => void
}

interface AudioAccess {
  valid: boolean
  revoke: (() => void) | undefined
}

interface AudioClient extends AudioAccess {
  socket: WebSocket
  ip: string | null
  startedAt: number
}

const stopPlaybackMessage = JSON.stringify({ type: AUDIO_STOP_PLAYBACK })

function stopPlayback({ socket: client, revoke }: AudioClient): boolean {
  revoke?.()
  if (client.readyState !== client.OPEN)
    return false
  client.send(stopPlaybackMessage)
  // Older players also recognize this close frame as terminal for this session.
  client.close(1008, AUDIO_PLAYBACK_DISABLED)
  return true
}

interface PublicStreamsOptions {
  publicNodeIds: ReadonlySet<string>
  audioSources: ReadonlyMap<string, AudioSource>
  getNodeAudioFlags?: (nodeId: string) => { audioEnabled: boolean, aiEnabled: boolean } | undefined
  hasAiListener: (nodeId: string) => boolean
  recentSpots?: () => SpotEvent[]
  spotPublishingEnabled?: boolean
}

interface StatusFrames {
  metadata: string
  snapshot: string
  spotsEnabled: boolean
  state: string
}

export class PublicStreams {
  private readonly audioClients = new Map<string, Map<string, AudioClient>>()
  private readonly statusClients = new Map<WebSocket, StatusFrames | undefined>()
  private readonly audioListeners = new Map<string, number>()
  private noticeFrame: string | undefined

  constructor(private readonly options: PublicStreamsOptions) {}

  hasAudio(nodeId: string): boolean {
    return this.options.audioSources.has(nodeId)
  }

  listenToAudio(nodeId: string, client: WebSocket, ip: string | null, access: AudioAccess): void {
    const source = this.options.audioSources.get(nodeId)
    if (!source) {
      client.close(1008, AUDIO_PLAYBACK_DISABLED)
      return
    }

    let clients = this.audioClients.get(nodeId)
    if (!clients) {
      clients = new Map()
      this.audioClients.set(nodeId, clients)
    }
    const id = randomUUID()
    clients.set(id, { socket: client, ip, ...access, startedAt: performance.now() })
    this.refreshAudioListeners(nodeId, source)
    client.send(JSON.stringify(source.currentState))
    client.once('close', () => this.removeAudioClient(nodeId, id))
  }

  listAudioClients(): AdminAudioClient[] {
    const now = performance.now()
    const listeners: AdminAudioClient[] = []
    for (const [nodeId, clients] of this.audioClients) {
      for (const [id, { socket, ip, startedAt, valid }] of clients) {
        if (socket.readyState === socket.OPEN)
          listeners.push({ id, nodeId, ip, valid, durationMs: Math.floor(now - startedAt) })
      }
    }
    return listeners.sort((a, b) => b.durationMs - a.durationMs)
  }

  disconnectAudioClient(nodeId: string, id: string): boolean {
    const client = this.removeAudioClient(nodeId, id)
    return client ? stopPlayback(client) : false
  }

  private removeAudioClient(nodeId: string, id: string): AudioClient | undefined {
    const clients = this.audioClients.get(nodeId)
    const client = clients?.get(id)
    if (!clients || !client)
      return
    clients.delete(id)
    if (clients.size === 0)
      this.audioClients.delete(nodeId)
    const source = this.options.audioSources.get(nodeId)
    if (source)
      this.refreshAudioListeners(nodeId, source)
    return client
  }

  disconnectAllAudio(): void {
    for (const nodeId of this.audioClients.keys())
      this.disconnectAudio(nodeId)
  }

  disconnectAudio(nodeId: string): number {
    const clients = this.audioClients.get(nodeId)
    // Detach this group before closing so late close events cannot affect new listeners.
    this.audioClients.delete(nodeId)
    const source = this.options.audioSources.get(nodeId)
    if (!source)
      this.audioListeners.delete(nodeId)

    if (!clients)
      return 0
    if (source)
      this.refreshAudioListeners(nodeId, source)
    let disconnected = 0
    for (const client of clients.values()) {
      if (stopPlayback(client))
        disconnected++
    }
    return disconnected
  }

  refreshAudioListeners(nodeId: string, source: AudioSource): void {
    // The AI listener keeps the IAX call up even when no browser is playing.
    let count = this.options.hasAiListener(nodeId) ? 1 : 0
    const clients = this.audioClients.get(nodeId)
    if (clients) {
      for (const { socket: client } of clients.values()) {
        if (client.readyState === client.OPEN)
          count++
      }
    }
    source.setListenerCount(count)
  }

  listenToStatus(client: WebSocket, snapshot: StatusSnapshot | undefined): void {
    this.statusClients.set(client, undefined)
    client.once('close', () => this.statusClients.delete(client))
    // Start sending node state before the synchronous Spot history lookup.
    if (snapshot)
      this.sendStatusSnapshot(client, this.statusFrames(snapshot))
    if (this.noticeFrame)
      client.send(this.noticeFrame)
    this.sendSpotHistory(client, this.spotHistoryFrame())
  }

  publishAudio(nodeId: string, data: Uint8Array | string, binary: boolean): void {
    const clients = this.audioClients.get(nodeId)
    if (!clients)
      return
    for (const { socket: client, valid } of clients.values()) {
      // All connections share state and control events. Only valid listeners receive media.
      if (!valid && (binary || typeof data !== 'string'))
        continue
      if (client.readyState !== client.OPEN)
        continue

      // Real-time audio is more useful dropped than delivered late.
      if (binary && client.bufferedAmount > 4 * 1024)
        continue

      client.send(data, { binary })
    }
  }

  publishAudioState(nodeId: string, state: AudioState, snapshot: StatusSnapshot | undefined): void {
    this.publishAudio(nodeId, JSON.stringify(state), false)
    const listeners = state.listeners ?? 0
    if ((this.audioListeners.get(nodeId) ?? 0) === listeners)
      return
    this.audioListeners.set(nodeId, listeners)
    if (snapshot)
      this.publishSnapshot(snapshot)
  }

  publishSnapshot(snapshot: StatusSnapshot): void {
    if (this.statusClients.size === 0)
      return

    const frames = this.statusFrames(snapshot)
    // Share one history read per broadcast, including a failed read (null).
    let history: string | null | undefined
    for (const [client, previous] of this.statusClients) {
      if (!this.sendStatusSnapshot(client, frames, previous))
        continue
      if (this.options.getNodeAudioFlags && previous?.spotsEnabled === false && frames.spotsEnabled) {
        if (history === undefined)
          history = this.spotHistoryFrame()
        this.sendSpotHistory(client, history)
      }
    }
  }

  publishSpot(spot: SpotEvent): void {
    const visible = this.publicSpot(spot)
    if (visible)
      this.broadcastStatus(JSON.stringify({ type: 'spot', ...visible }))
  }

  publishNotices(notices: Notice[]): void {
    const message = JSON.stringify({ type: 'notices', notices } satisfies StatusStreamMessage)
    if (message === this.noticeFrame)
      return
    this.noticeFrame = message
    this.broadcastStatus(message)
  }

  private broadcastStatus(message: string): void {
    for (const client of this.statusClients.keys()) {
      if (client.readyState === client.OPEN)
        client.send(message)
    }
  }

  private statusFrames(snapshot: StatusSnapshot): StatusFrames {
    const nodes = publicStatusSnapshot(snapshot, this.options.publicNodeIds, this.audioListeners, this.options.spotPublishingEnabled)
    const metadata: Record<string, Omit<PublicNodeStatus, keyof PublicStatusRuntimeSnapshot[string]>> = {}
    const runtime: PublicStatusRuntimeSnapshot = {}
    for (const [nodeId, status] of Object.entries(nodes)) {
      const flags = this.options.getNodeAudioFlags?.(nodeId)
      if (status.AUDIO === true && flags?.audioEnabled === false) {
        status.AUDIO = false
        delete status.LISTENERS
      }
      if (status.AI === true && flags?.aiEnabled === false) {
        status.AI = false
        delete status.AI_SPOT
      }
      const { CONNS, LAST_TX_AT, LISTENERS, ONLINE, TX_SOURCE, ...properties } = status
      metadata[nodeId] = properties
      runtime[nodeId] = { CONNS, LAST_TX_AT, LISTENERS, ONLINE, TX_SOURCE }
    }

    return {
      metadata: JSON.stringify(metadata),
      snapshot: JSON.stringify({ type: 'snapshot', nodes } satisfies StatusStreamMessage),
      spotsEnabled: Object.values(nodes).some(node => (node.AI_SPOT ?? node.AI) === true),
      state: JSON.stringify({ type: 'state', nodes: runtime } satisfies StatusStreamMessage),
    }
  }

  private sendStatusSnapshot(client: WebSocket, frames: StatusFrames, previous?: StatusFrames): boolean {
    if (client.readyState !== client.OPEN)
      return false

    // A new connection can see a change before the scheduled broadcast delivers it.
    if (previous?.snapshot === frames.snapshot)
      return false

    client.send(previous?.metadata === frames.metadata ? frames.state : frames.snapshot)
    this.statusClients.set(client, frames)
    return true
  }

  private publicSpot(spot: SpotEvent): SpotEvent | undefined {
    const { publicNodeIds } = this.options
    if (!publicNodeIds.has(spot.node))
      return undefined
    return spot.source && !publicNodeIds.has(spot.source) ? { ...spot, source: null } : spot
  }

  private spotHistoryFrame(): string | null {
    if (!this.options.recentSpots)
      return null
    try {
      const spots = this.options.recentSpots().map(spot => this.publicSpot(spot)).filter(spot => spot !== undefined)
      return JSON.stringify({ type: 'history', spots } satisfies StatusStreamMessage)
    }
    catch (error) {
      console.warn('Unable to load Spot history:', error)
      return null
    }
  }

  private sendSpotHistory(client: WebSocket, frame: string | null): void {
    if (frame === null)
      return
    try {
      client.send(frame)
    }
    catch (error) {
      console.warn('Unable to send Spot history:', error)
    }
  }
}
