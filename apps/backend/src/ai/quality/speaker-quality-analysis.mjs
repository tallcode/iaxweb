import { findDtmfRanges } from '../../signaling/decoder.mjs'
import { findSpeechRegion, trimIsolatedEdgePeaks } from './speaker-quality-voice.mjs'

const SPLICE_FADE_SAMPLES = 32

function omitSignaling(samples, start, end, ranges) {
  const kept = []
  let cursor = start
  for (const range of ranges) {
    const from = Math.max(start, range.start)
    const to = Math.min(end, range.end)
    if (from >= to || to <= cursor)
      continue
    if (from > cursor)
      kept.push(samples.subarray(cursor, from))
    cursor = to
  }
  if (cursor === start)
    return samples.subarray(start, end)
  if (cursor < end)
    kept.push(samples.subarray(cursor, end))
  if (kept.length === 1)
    return kept[0]

  const length = kept.reduce((sum, span) => sum + span.length, 0)
  const output = new Float64Array(length)
  let offset = 0
  for (const [index, span] of kept.entries()) {
    output.set(span, offset)
    // Soften the internal joins so an excision does not create a new click.
    const fade = Math.min(SPLICE_FADE_SAMPLES, Math.floor(span.length / 2))
    for (let i = 0; i < fade; i++) {
      const gain = (i + 1) / (fade + 1)
      if (index > 0)
        output[offset + i] *= gain
      if (index < kept.length - 1)
        output[offset + span.length - 1 - i] *= gain
    }
    offset += span.length
  }
  return output
}

export function prepareQualityAnalysis(original, spectrum) {
  const speechRegion = findSpeechRegion(original, spectrum)
  const signaling = findDtmfRanges(original)
  const start = speechRegion?.start ?? 0
  const end = speechRegion?.end ?? original.length
  const body = omitSignaling(original, start, end, signaling)
  const peaks = trimIsolatedEdgePeaks(body, spectrum)
  const samples = peaks ? body.subarray(peaks.start, peaks.end) : body
  const wholeRecording = start === 0 && end === original.length && !peaks
  return {
    samples,
    speechRegion,
    reference: () => wholeRecording ? samples : omitSignaling(original, 0, original.length, signaling),
  }
}
