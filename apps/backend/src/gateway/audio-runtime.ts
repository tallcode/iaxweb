import type { AdminAudioNode, SpotEvent, UpdateAdminAudioInput } from '@iaxweb/contracts'
import type { AiService } from '../ai/service.js'
import type { NodeDefinitions, StatusSnapshot } from '../allmon3/index.js'
import type { AppConfig } from '../config.js'
import { NatsAudioService } from './nats-audio.js'
import { PublicStreams } from './public-streams.js'

type NodeAudioSettings = Omit<AdminAudioNode, 'connected'>

interface AudioRuntimeOptions {
  aiService: AiService | undefined
  config: AppConfig['nats']
  currentSnapshot: () => StatusSnapshot | undefined
  nodeDefinitions: NodeDefinitions
  recentSpots?: () => SpotEvent[]
  spotPublishingEnabled: boolean
}

export class AudioRuntime {
  readonly streams: PublicStreams
  private readonly nodes = new Map<string, NodeAudioSettings>()
  private readonly sources = new Map<string, NatsAudioService>()
  private readonly publicSources = new Map<string, NatsAudioService>()
  private readonly stopping = new Set<Promise<void>>()
  private started = false

  constructor(private readonly options: AudioRuntimeOptions) {
    for (const [id, definition] of Object.entries(options.nodeDefinitions)) {
      const audioConfigured = definition.AUDIO === true
      const aiConfigured = definition.AI === true
      this.nodes.set(id, {
        id,
        name: definition.NAME?.trim() || id,
        audioConfigured,
        aiConfigured,
        audioEnabled: audioConfigured,
        aiEnabled: aiConfigured,
      })
    }
    this.streams = new PublicStreams({
      publicNodeIds: new Set(this.nodes.keys()),
      audioSources: this.publicSources,
      getNodeAudioFlags: id => this.nodes.get(id),
      hasAiListener: id => this.nodes.get(id)?.aiEnabled === true,
      ...(options.recentSpots ? { recentSpots: options.recentSpots } : {}),
      spotPublishingEnabled: options.spotPublishingEnabled,
    })
  }

  get natsConnected(): boolean {
    return this.sources.size > 0 && [...this.sources.values()].every(source => source.natsConnected)
  }

  get spotsEnabled(): boolean {
    return this.options.spotPublishingEnabled && [...this.nodes.values()].some(node => node.aiEnabled)
  }

  list(): AdminAudioNode[] {
    return [...this.nodes.values()]
      .filter(node => this.options.nodeDefinitions[node.id]?.TYPE === 'HUB')
      .map(node => this.describe(node))
  }

  disconnectClients(nodeId: string): number | 'missing' {
    if (this.options.nodeDefinitions[nodeId]?.TYPE !== 'HUB')
      return 'missing'
    return this.streams.disconnectAudio(nodeId)
  }

  update(nodeId: string, patch: UpdateAdminAudioInput): AdminAudioNode | 'missing' | 'unconfigured' {
    const node = this.nodes.get(nodeId)
    if (!node || this.options.nodeDefinitions[nodeId]?.TYPE !== 'HUB')
      return 'missing'
    if ((patch.audioEnabled === true && !node.audioConfigured) || (patch.aiEnabled === true && !node.aiConfigured))
      return 'unconfigured'

    const audioEnabled = patch.audioEnabled ?? node.audioEnabled
    const aiEnabled = patch.aiEnabled ?? node.aiEnabled
    const aiChanged = aiEnabled !== node.aiEnabled
    if (audioEnabled === node.audioEnabled && !aiChanged)
      return this.describe(node)

    node.audioEnabled = audioEnabled
    node.aiEnabled = aiEnabled
    if (aiChanged)
      this.options.aiService?.setEnabled(nodeId, aiEnabled)
    if (this.started)
      this.reconcile(node)
    const currentState = this.sources.get(nodeId)?.currentState
    if (aiChanged && aiEnabled && currentState)
      this.options.aiService?.onState(nodeId, currentState)
    const snapshot = this.options.currentSnapshot()
    if (snapshot)
      this.streams.publishSnapshot(snapshot)
    return this.describe(node)
  }

  start(): void {
    this.started = true
    for (const node of this.nodes.values())
      this.reconcile(node)
  }

  async stop(): Promise<void> {
    this.started = false
    this.publicSources.clear()
    for (const [nodeId, source] of this.sources) {
      this.sources.delete(nodeId)
      this.stopSource(nodeId, source)
    }
    await Promise.all(this.stopping)
  }

  private describe(node: NodeAudioSettings): AdminAudioNode {
    return { ...node, connected: this.sources.get(node.id)?.natsConnected === true }
  }

  private reconcile(node: NodeAudioSettings): void {
    const { id, audioEnabled, aiEnabled } = node
    if (!audioEnabled && this.publicSources.delete(id))
      this.streams.disconnectAudio(id)

    const existingSource = this.sources.get(id)
    if (!audioEnabled && !aiEnabled) {
      if (existingSource) {
        this.sources.delete(id)
        this.stopSource(id, existingSource)
      }
      return
    }

    const source = existingSource ?? this.createSource(node)
    this.sources.set(id, source)
    if (audioEnabled)
      this.publicSources.set(id, source)
    this.streams.refreshAudioListeners(id, source)
    if (!existingSource)
      source.start()
  }

  private createSource(node: NodeAudioSettings): NatsAudioService {
    const { id } = node
    const { aiService, config, currentSnapshot } = this.options
    const source: NatsAudioService = new NatsAudioService({
      config,
      nodeId: id,
      onAudio: (data) => {
        if (this.sources.get(id) !== source)
          return
        if (node.audioEnabled)
          this.streams.publishAudio(id, data, true)
        if (node.aiEnabled)
          aiService?.pushFrame(id, data)
      },
      onEvent: (text) => {
        if (this.sources.get(id) !== source)
          return
        if (node.audioEnabled)
          this.streams.publishAudio(id, text, false)
        if (node.aiEnabled)
          aiService?.onEvent(id, text)
      },
      onState: (state) => {
        if (this.sources.get(id) !== source)
          return
        if (node.audioEnabled)
          this.streams.publishAudioState(id, state, currentSnapshot())
        if (node.aiEnabled)
          aiService?.onState(id, state)
      },
    })
    return source
  }

  private stopSource(nodeId: string, source: NatsAudioService): void {
    const stopping = source.stop().catch(error => console.warn(`Unable to stop audio for node ${nodeId}:`, error))
    this.stopping.add(stopping)
    void stopping.then(() => this.stopping.delete(stopping))
  }
}
