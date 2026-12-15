import type { AudioStateEvent } from '../gateway/nats-audio.js'
import type { SegmentRecognitionOptions } from './segment-recognition.js'
import type { ClosedSegment, DiscardReason } from './segmenter.js'
import { errorMessage, logTimestamp } from '../logging.js'
import { SerialQueue } from './queue.js'
import { SegmentRecognition } from './segment-recognition.js'
import { NodeSegmenter } from './segmenter.js'
import { TranscriptHistory } from './transcript-history.js'

const MAX_QUEUE_DEPTH = 10

interface NodeAiRuntime {
  recognitionAbort: AbortController | undefined
  queue: SerialQueue
  segmenter: NodeSegmenter
  transcripts: TranscriptHistory
}

export interface AiServiceOptions extends SegmentRecognitionOptions {
  getSourceRepeaterId?: (nodeId: string) => string | null
  nodeIds: string[]
}

// AI 值机员：按节点维护音频分段及串行识别队列。
export class AiService {
  private readonly recognition: SegmentRecognition
  private readonly nodes = new Map<string, NodeAiRuntime>()
  private stopped = false

  constructor(options: AiServiceOptions) {
    const { config, getSourceRepeaterId, nodeIds } = options
    this.recognition = new SegmentRecognition(options)
    for (const nodeId of nodeIds) {
      this.nodes.set(nodeId, {
        recognitionAbort: new AbortController(),
        queue: new SerialQueue(MAX_QUEUE_DEPTH, () => {
          console.warn(`${logTimestamp()} [${nodeId}]: AI 任务积压，丢弃最旧任务`)
        }),
        segmenter: new NodeSegmenter({
          activityWindowMs: config.activityWindowMs,
          coldMinMs: config.coldMinSegmentMs,
          hotMinMs: config.hotMinSegmentMs,
          maxMs: config.maxSegmentMs,
          getSourceRepeaterId: () => getSourceRepeaterId?.(nodeId) ?? null,
          onDiscard: (reason, durationMs) => this.logDiscard(nodeId, reason, durationMs),
          onSegment: segment => this.enqueue(nodeId, segment),
        }),
        transcripts: new TranscriptHistory(config.contextWindowMs),
      })
    }
    console.log(`${logTimestamp()} [AI]: 值机员已启用，节点: ${nodeIds.join(', ')}`)
  }

  setEnabled(nodeId: string, enabled: boolean): void {
    const runtime = this.nodes.get(nodeId)
    if (this.stopped || !runtime)
      return
    if (enabled) {
      runtime.recognitionAbort ??= new AbortController()
    }
    else if (runtime.recognitionAbort) {
      const { recognitionAbort } = runtime
      runtime.recognitionAbort = undefined
      runtime.queue.clear()
      runtime.segmenter.reset('reset')
      recognitionAbort.abort()
    }
  }

  pushFrame(nodeId: string, data: Uint8Array): void {
    const runtime = this.nodes.get(nodeId)
    if (this.stopped || !runtime?.recognitionAbort)
      return
    try {
      runtime.segmenter.pushFrame(data)
    }
    catch (error) {
      // Must never throw into the audio relay loop.
      console.warn(`${logTimestamp()} [${nodeId}]: AI 帧处理异常: ${errorMessage(error)}`)
    }
  }

  // Transmission boundaries arrive as `start`/`stop` events on the node's
  // events subject; iaxmon does not republish state events for speaking
  // changes (see iaxmon NATS.md).
  onEvent(nodeId: string, text: string): void {
    const runtime = this.nodes.get(nodeId)
    if (this.stopped || !runtime?.recognitionAbort)
      return

    let event: { duration_ms?: unknown, timestamp?: unknown, type?: unknown }
    try {
      event = JSON.parse(text)
    }
    catch {
      return
    }

    try {
      const timestamp = typeof event.timestamp === 'number' && Number.isInteger(event.timestamp)
        && event.timestamp >= 0 && event.timestamp <= 0xFFFF_FFFF
        ? event.timestamp
        : undefined
      if (event.type === 'start') {
        runtime.segmenter.start(timestamp)
      }
      else if (event.type === 'stop') {
        const durationMs = typeof event.duration_ms === 'number' && Number.isFinite(event.duration_ms)
          && event.duration_ms >= 0
          ? event.duration_ms
          : undefined
        runtime.segmenter.stop(durationMs, timestamp)
      }
    }
    catch (error) {
      console.warn(`${logTimestamp()} [${nodeId}]: AI 事件处理异常: ${errorMessage(error)}`)
    }
  }

  onState(nodeId: string, state: AudioStateEvent): void {
    const runtime = this.nodes.get(nodeId)
    if (this.stopped || !runtime?.recognitionAbort)
      return
    try {
      if (!state.online) {
        runtime.segmenter.reset()
        return
      }
      runtime.segmenter.setSpeaking(state.speaking)
    }
    catch (error) {
      console.warn(`${logTimestamp()} [${nodeId}]: AI 状态处理异常: ${errorMessage(error)}`)
    }
  }

  stop(): void {
    if (this.stopped)
      return
    this.stopped = true
    this.recognition.stop()
    for (const runtime of this.nodes.values())
      runtime.queue.clear()
  }

  private enqueue(nodeId: string, segment: ClosedSegment): void {
    const runtime = this.nodes.get(nodeId)
    const signal = runtime?.recognitionAbort?.signal
    if (this.stopped || !runtime || !signal)
      return
    runtime.queue.add(async () => {
      try {
        await this.recognition.process(nodeId, runtime.transcripts, segment, signal)
      }
      catch (error) {
        if (!this.stopped && !signal.aborted)
          console.warn(`${logTimestamp()} [${nodeId}]: 音频段处理失败: ${errorMessage(error)}`)
      }
    })
  }

  private logDiscard(nodeId: string, reason: DiscardReason, durationMs: number): void {
    const seconds = (durationMs / 1000).toFixed(1)
    if (reason === 'short') {
      console.log(`${logTimestamp()} [${nodeId}]: 丢弃段 ${seconds}s`)
    }
    else if (reason === 'offline') {
      console.log(`${logTimestamp()} [${nodeId}]: 节点离线，丢弃未完成段 ${seconds}s`)
    }
    else {
      console.log(`${logTimestamp()} [${nodeId}]: 音频流重置，丢弃未完成段 ${seconds}s`)
    }
  }
}
