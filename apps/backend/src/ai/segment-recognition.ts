import type { RadioSignal, SpeakerMatch } from '@iaxweb/contracts'
import type { RecognitionRecord } from '../records/types.js'
import type { AsrContext } from './asr-context-files.js'
import type { ParsedTranscript } from './llm-parser.js'
import type { SegmentPersistenceOptions } from './segment-persistence.js'
import type { ClosedSegment } from './segmenter.js'
import type { SpeakerReferenceService } from './speaker/speaker-references.js'
import type { TranscriptHistory, TranscriptTurn } from './transcript-history.js'
import { randomUUID } from 'node:crypto'
import { AUDIO_QUALITY_GATE_VERSION } from '@iaxweb/contracts'
import { errorMessage, logTimestamp } from '../logging.js'
import { SignalingService } from '../signaling/service.js'
import { AsrClient } from './asr-client.js'
import { buildDisplayTranscript } from './callsign/corrected-transcript.js'
import { LlmParser } from './llm-parser.js'
import { decodeMuLaw } from './mulaw.js'
import { AudioQualityService } from './quality/audio-quality.js'
import { SegmentPersistence } from './segment-persistence.js'
import { encodeWav } from './wav.js'

const EVIDENCE_TIMEOUT_MS = 20_000

export interface SegmentRecognitionOptions extends SegmentPersistenceOptions {
  asrContext: AsrContext
  speakerReferences?: Pick<SpeakerReferenceService, 'startLiveRecognition' | 'cacheQueryVoiceprint'>
  audioQuality?: AudioQualityService
}

// The caller serializes work per node so that each request receives the
// transcript history accumulated by the previous segment.
export class SegmentRecognition {
  private readonly asrContext: AsrContext
  private readonly asr: AsrClient
  private readonly llm: LlmParser | undefined
  private readonly persistence: SegmentPersistence
  private readonly signaling: SignalingService | undefined
  private readonly speakerReferences: SegmentRecognitionOptions['speakerReferences']
  private readonly audioQuality: AudioQualityService
  private readonly ownsAudioQuality: boolean
  private readonly abort = new AbortController()

  constructor(options: SegmentRecognitionOptions) {
    const { config } = options
    this.asrContext = options.asrContext
    this.audioQuality = options.audioQuality ?? new AudioQualityService()
    this.ownsAudioQuality = !options.audioQuality
    this.signaling = options.repository?.updateSignaling || config.llm.enabled ? new SignalingService() : undefined
    this.speakerReferences = config.llm.stage2Enabled && config.llm.enabled && config.persistenceEnabled ? options.speakerReferences : undefined
    this.persistence = new SegmentPersistence(options, this.speakerReferences?.cacheQueryVoiceprint.bind(this.speakerReferences))
    this.asr = new AsrClient({
      apiKey: config.asr.apiKey ?? '',
      baseUrl: config.asr.baseUrl,
      model: config.asr.model,
    })
    this.llm = config.llm.enabled
      ? new LlmParser({
          apiKey: config.llm.apiKey ?? '',
          baseUrl: config.llm.baseUrl,
          ...(config.llm.enableThinking !== undefined ? { enableThinking: config.llm.enableThinking } : {}),
          model: config.llm.model,
          promptFile: config.llm.promptFile,
          schemaFile: config.llm.schemaFile,
          ...(config.llm.thinkingBudget !== undefined ? { thinkingBudget: config.llm.thinkingBudget } : {}),
          timeoutMs: config.llm.timeoutMs,
        })
      : undefined
  }

  stop(): void {
    this.abort.abort()
    this.signaling?.stop()
    if (this.ownsAudioQuality)
      this.audioQuality.stop()
  }

  async process(nodeId: string, transcripts: TranscriptHistory, segment: ClosedSegment, nodeSignal?: AbortSignal): Promise<void> {
    const signal = nodeSignal ? AbortSignal.any([this.abort.signal, nodeSignal]) : this.abort.signal
    if (signal.aborted)
      return
    const id = randomUUID()
    const shortId = id.slice(0, 8)
    const pcm = decodeMuLaw(concatenate(segment.payloads))
    const wav = encodeWav(pcm)
    const signaling = this.signaling?.decode(pcm)
    const signalingEvidence = this.llm && signaling
      ? optionalEvidence(signaling, null, AbortSignal.any([signal, AbortSignal.timeout(EVIDENCE_TIMEOUT_MS)]))
      : undefined
    let text: string
    try {
      text = (await this.asr.transcribe(wav, {
        ...this.asrContext,
        previous: transcripts.asrContext(),
      }, signal)).trim()
    }
    catch (error) {
      if (!signal.aborted)
        console.warn(`${logTimestamp()} [${nodeId}]: ASR 失败 ${shortId}: ${errorMessage(error)}`)
      return
    }
    if (signal.aborted || !text)
      return

    const corrected = buildDisplayTranscript(text).text
    const audioQuality = await this.audioQuality.check(Float32Array.from(pcm, sample => sample / 32768), signal, AUDIO_QUALITY_GATE_VERSION)
    if (signal.aborted)
      return
    const record: RecognitionRecord = {
      id,
      timestamp: segment.capturedAt,
      durationMs: segment.durationMs,
      voicedMs: segment.voicedMs,
      sourceRepeaterId: segment.sourceRepeaterId ?? null,
      recognition: text,
      corrected,
      audioQuality,
    }
    let live: ReturnType<SpeakerReferenceService['startLiveRecognition']> | undefined
    let featureMatches: Promise<SpeakerMatch[]> | undefined
    if (audioQuality.status === 'passed' && this.speakerReferences) {
      try {
        const liveSignal = AbortSignal.any([signal, AbortSignal.timeout(EVIDENCE_TIMEOUT_MS)])
        live = this.speakerReferences.startLiveRecognition(id, pcm, segment.voicedMs, liveSignal, true)
        featureMatches = optionalEvidence(live.matches, [], liveSignal)
      }
      catch (error) {
        console.warn(`${logTimestamp()} [${nodeId}]: 自动特征提取启动失败 ${shortId}: ${errorMessage(error)}`)
      }
    }

    // Keep the transcript even if a later quality gate or model produces no callsign.
    const turn = { id, text, transmissionId: segment.transmissionId, partIndex: segment.partIndex }
    const previousTurns = this.llm && audioQuality.status === 'passed' ? transcripts.llmTurns() : undefined
    transcripts.add(turn)
    const recordingSaved = this.persistence.saveRecording(nodeId, record, wav, { signal, signaling, voiceprint: live?.voiceprint })
    const result = previousTurns
      ? await this.recognizeCallsign(nodeId, turn, previousTurns, signal, featureMatches, signalingEvidence)
      : undefined
    if (signal.aborted)
      return

    const seconds = (record.durationMs / 1000).toFixed(1)
    const callsign = result?.callsign
    console.log(`${logTimestamp()} [${nodeId}]: ${shortId} ${seconds}s${callsign ? ` 呼号=${callsign}` : ''} | ${text}`)
    if (callsign)
      this.persistence.saveCallsignAndPublish(nodeId, { ...record, callsign, callsignAlgorithm: result.algorithm }, recordingSaved)
  }

  private async recognizeCallsign(
    nodeId: string,
    turn: TranscriptTurn,
    history: readonly TranscriptTurn[],
    signal: AbortSignal,
    featureMatches?: Promise<SpeakerMatch[]>,
    signaling?: Promise<readonly RadioSignal[] | null>,
  ): Promise<Pick<ParsedTranscript, 'callsign' | 'algorithm'> | undefined> {
    if (!this.llm)
      return
    const { text, ...metadata } = turn
    const shortId = turn.id.slice(0, 8)
    try {
      const parsed = await this.llm.parse(text, history, metadata, signal)
      if (signal.aborted)
        return
      if (!parsed) {
        console.warn(`${logTimestamp()} [${nodeId}]: LLM 未生效 ${shortId}：提示词或 schema 不可用`)
        return
      }
      if (parsed.callsign || !parsed.prepared)
        return parsed
      // Text corrections must wait for exact feature and signaling matches.
      const [matches, signals] = await Promise.all([featureMatches, signaling])
      if (!signal.aborted)
        return this.llm.resolve(parsed, matches ?? [], signals ?? [])
    }
    catch (error) {
      if (!signal.aborted)
        console.warn(`${logTimestamp()} [${nodeId}]: LLM 解析失败 ${shortId}: ${errorMessage(error)}`)
    }
  }
}

// Supporting evidence may fail independently. Consume rejection immediately,
// and keep the AI queue responsive when a decoder or extractor is cancelled.
function optionalEvidence<T>(pending: Promise<T>, fallback: T, signal: AbortSignal): Promise<T> {
  return new Promise((resolve) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      resolve(fallback)
    }
    const finish = (value: T) => {
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }
    if (signal.aborted)
      finish(fallback)
    else
      signal.addEventListener('abort', onAbort, { once: true })
    void pending.then(finish, () => finish(fallback))
  })
}

function concatenate(payloads: Uint8Array[]): Uint8Array {
  let total = 0
  for (const payload of payloads)
    total += payload.length
  const combined = new Uint8Array(total)
  let offset = 0
  for (const payload of payloads) {
    combined.set(payload, offset)
    offset += payload.length
  }
  return combined
}
