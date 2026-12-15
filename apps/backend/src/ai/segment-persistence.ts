import type { RadioSignal, SpotEvent } from '@iaxweb/contracts'
import type { AiConfig } from '../config.js'
import type { RecognitionRepository } from '../records/ports.js'
import type { ReadyVoiceprint, RecognitionRecord } from '../records/types.js'
import { errorMessage, logTimestamp } from '../logging.js'
import { saveRecognizedRecording } from '../records/recognition-persistence.js'
import { RecordingStore } from '../records/recording-store.js'

export interface SegmentPersistenceOptions {
  config: AiConfig
  repository?: RecognitionRepository
  onSpot?: (spot: SpotEvent) => void
}

interface PendingEvidence {
  signal: AbortSignal
  signaling: Promise<readonly RadioSignal[] | null> | undefined
  voiceprint: Promise<ReadyVoiceprint | undefined> | undefined
}

export class SegmentPersistence {
  private readonly repository: RecognitionRepository | undefined
  private readonly recordings: RecordingStore | undefined
  private readonly onSpot: SegmentPersistenceOptions['onSpot']

  constructor(
    { config, repository, onSpot }: SegmentPersistenceOptions,
    private readonly cacheVoiceprint?: (id: string, voiceprint: ReadyVoiceprint) => void,
  ) {
    this.onSpot = config.llm.publishSpot ? onSpot : undefined
    if (config.persistenceEnabled) {
      if (!repository)
        throw new Error('AI persistence requires an injected recognition repository')
      this.repository = repository
      this.recordings = new RecordingStore(config.recordingsDirectory)
    }
  }

  saveRecording(nodeId: string, record: RecognitionRecord, wav: Uint8Array, evidence: PendingEvidence): boolean {
    const { repository, recordings } = this
    if (!repository || !recordings)
      return false
    const { id } = record
    const shortId = id.slice(0, 8)
    try {
      saveRecognizedRecording(repository, recordings, nodeId, record, wav)
    }
    catch (error) {
      console.warn(`${logTimestamp()} [${nodeId}]: 录音记录保存失败 ${shortId}: ${errorMessage(error)}`)
      return false
    }

    // Supporting evidence can finish independently of the LLM, but must never
    // write after the node was paused or the shared repository was closed.
    const { signal, signaling, voiceprint } = evidence
    void signaling?.then((signals) => {
      if (signals !== null && !signal.aborted)
        repository.updateSignaling?.(id, signals)
    }).catch((error) => {
      console.warn(`${logTimestamp()} [${nodeId}]: 信令保存失败 ${shortId}: ${errorMessage(error)}`)
    })
    void voiceprint?.then((result) => {
      if (result && !signal.aborted)
        this.cacheVoiceprint?.(id, result)
    }).catch((error) => {
      console.warn(`${logTimestamp()} [${nodeId}]: 特征缓存失败 ${shortId}: ${errorMessage(error)}`)
    })
    return true
  }

  saveCallsignAndPublish(nodeId: string, record: RecognitionRecord, recordingSaved: boolean): void {
    const { callsign } = record
    if (!callsign || (this.repository && !recordingSaved))
      return
    const shortId = record.id.slice(0, 8)
    if (this.repository) {
      try {
        const automaticCallsignSaved = this.repository.updateAutomaticCallsign(record)
        if (!automaticCallsignSaved) {
          console.warn(`${logTimestamp()} [${nodeId}]: 呼号保存失败 ${shortId}: 记录不存在`)
          return
        }
      }
      catch (error) {
        console.warn(`${logTimestamp()} [${nodeId}]: 呼号保存失败 ${shortId}: ${errorMessage(error)}`)
        return
      }
    }

    if (!this.onSpot)
      return
    try {
      if (this.repository) {
        const current = this.repository.find(record.id)
        if (!current || current.manualCallsign !== null || current.effectiveCallsign !== callsign)
          return
      }
      this.onSpot({
        at: record.timestamp,
        callsign,
        id: record.id,
        node: nodeId,
        source: record.sourceRepeaterId ?? null,
      })
    }
    catch (error) {
      console.warn(`${logTimestamp()} [${nodeId}]: Spot 发布失败 ${shortId}: ${errorMessage(error)}`)
    }
  }
}
