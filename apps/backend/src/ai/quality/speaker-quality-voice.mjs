import { quantile } from './speaker-quality-local.mjs'

const FRAME_SAMPLES = 320
const HOP_SAMPLES = 128
const HIGH_FLOOR_DB = -22
const MIN_FRAME_ENERGY_RATIO = 10 ** (-17 / 10)
const MIN_VOICING_CORRELATION = 0.65
const MIN_VOICED_FRACTION = 0.12
const SAMPLE_RATE = 8000
const EDGE_FRAME_SAMPLES = 256
const EDGE_GAP_FRAMES = 8
const EDGE_GUARD_SAMPLES = 512
// FFT bins for 156–1992 Hz and the lower part through 742 Hz.
const VOICE_FIRST_BIN = 20
const VOICE_LAST_BIN = 255
const LOWER_VOICE_LAST_BIN = 95
const NARROW_BAND_BINS = 13
const MIN_SPEECH_BAND_SHARE = 0.18
const MIN_LOWER_VOICE_SHARE = 0.035
const MAX_NARROW_BAND_SHARE = 0.82
const MIN_EDGE_ANCHORS = 12
const PEAK_BLOCK_SAMPLES = 64
const PEAK_SEARCH_BLOCKS = 16
const MAX_PEAK_BLOCKS = 10
const MIN_VALLEY_BLOCKS = 5
const PEAK_POWER_RISE = 10 ** (8 / 10)
const VALLEY_POWER_RATIO = 10 ** (-12 / 10)
// Butterworth band-pass for 150–2000 Hz at 8 kHz, expressed as second-order sections.
const SPEECH_BAND = [
  [0.1387240338066328, 0.2774480676132656, 0.1387240338066328, -0.03444206286129663, 0.37538506790113346],
  [1, 0, -1, -0.9410269140291272, 0.05897308597087282],
  [1, -2, 1, -1.882386474612556, 0.8962028123951455],
]

function filterSpeechBand(samples) {
  const filtered = Float64Array.from(samples)
  for (const [b0, b1, b2, a1, a2] of SPEECH_BAND) {
    let delay1 = 0
    let delay2 = 0
    for (let i = 0; i < filtered.length; i++) {
      const input = filtered[i]
      const output = b0 * input + delay1
      delay1 = b1 * input - a1 * output + delay2
      delay2 = b2 * input - a2 * output
      filtered[i] = output
    }
  }
  return filtered
}

function isVoiced(samples, start, mean, centered, energy) {
  const size = centered.length
  for (let i = 0; i < size; i++) {
    centered[i] = samples[start + i] - mean
    energy[i + 1] = energy[i] + centered[i] ** 2
  }
  // Lags 23–114 cover voice fundamentals from about 70 to 348 Hz.
  for (let lag = 23; lag <= 114; lag++) {
    const end = size - lag
    const norm = Math.sqrt(energy[end] * (energy[size] - energy[lag]))
    if (norm <= 0)
      continue
    let cross = 0
    for (let i = 0; i < end; i++) cross += centered[i] * centered[i + lag]
    if (cross >= MIN_VOICING_CORRELATION * norm)
      return true
  }
  return false
}

// Use only as corroborating evidence when the high-band screen already matched.
// Relative frame energy removes gain from the voicing test; low-level but
// periodic speech still counts toward coverage.
export function hasMaskedSpeech(samples, relativeHighFloorDb) {
  if (relativeHighFloorDb === null || relativeHighFloorDb <= HIGH_FLOOR_DB || samples.length < FRAME_SAMPLES)
    return false

  const filtered = filterSpeechBand(samples)
  const count = 1 + Math.floor((filtered.length - FRAME_SAMPLES) / HOP_SAMPLES)
  const means = new Float64Array(count)
  const powers = new Float64Array(count)
  for (let frame = 0; frame < count; frame++) {
    const start = frame * HOP_SAMPLES
    let sum = 0
    let squares = 0
    for (let i = start; i < start + FRAME_SAMPLES; i++) {
      sum += filtered[i]
      squares += filtered[i] ** 2
    }
    means[frame] = sum / FRAME_SAMPLES
    powers[frame] = squares / FRAME_SAMPLES - means[frame] ** 2
  }
  const energyFloor = quantile(powers, 0.90) * MIN_FRAME_ENERGY_RATIO
  const needed = Math.ceil(MIN_VOICED_FRACTION * count)
  const centered = new Float64Array(FRAME_SAMPLES)
  const energy = new Float64Array(FRAME_SAMPLES + 1)
  let support = 0
  for (let frame = 0; frame < count; frame++) {
    if (powers[frame] > energyFloor && isVoiced(filtered, frame * HOP_SAMPLES, means[frame], centered, energy)) {
      support++
      if (support >= needed)
        return false
    }
  }
  return true
}

function measureEdgeFrame(power) {
  let total = 0
  let voice = 0
  let lowerVoice = 0
  let narrow = 0
  let peak = 0
  for (let i = 0; i < power.length; i++) {
    total += power[i]
    if (i < VOICE_FIRST_BIN || i > VOICE_LAST_BIN)
      continue
    voice += power[i]
    if (i <= LOWER_VOICE_LAST_BIN)
      lowerVoice += power[i]
    narrow += power[i]
    if (i >= VOICE_FIRST_BIN + NARROW_BAND_BINS)
      narrow -= power[i - NARROW_BAND_BINS]
    peak = Math.max(peak, narrow)
  }
  return {
    voice,
    broad: voice > 0 && peak <= voice * MAX_NARROW_BAND_SHARE && lowerVoice >= voice * MIN_LOWER_VOICE_SHARE,
    voiceBandPresent: voice > total * MIN_SPEECH_BAND_SHARE,
  }
}

function isVoicedEdgeFrame(samples, start, centered, energy) {
  let sum = 0
  for (let i = 0; i < EDGE_FRAME_SAMPLES; i++) sum += samples[start + i]
  return isVoiced(samples, start, sum / EDGE_FRAME_SAMPLES, centered, energy)
}

function extendSpeechEdge(active, anchor, direction) {
  let edge = anchor
  let gap = 0
  let run = 0
  for (let i = anchor + direction; i >= 0 && i < active.length; i += direction) {
    if (active[i]) {
      gap = 0
      if (++run >= 3)
        edge = i
    }
    else {
      run = 0
      if (++gap >= EDGE_GAP_FRAMES)
        break
    }
  }
  return edge
}

// Locate supported speech peaks and nearby syllable energy. A click, line
// or signalling burst can be louder than speech, so energy alone cannot
// anchor either edge. The spectrum uses Hann256 at 8 kHz with a 1024-point FFT.
export function findSpeechRegion(samples, spectrum) {
  if (samples.length < SAMPLE_RATE)
    return null

  const count = 1 + Math.floor((samples.length - EDGE_FRAME_SAMPLES) / HOP_SAMPLES)
  const frames = Array.from({ length: count }, (_, i) => measureEdgeFrame(spectrum(samples, i * HOP_SAMPLES, true)))
  const levels = frames.map(frame => frame.voice)
  const reference = quantile(levels, 0.90)
  // Require a rise from the quieter frames, within 15–23 dB below the peaks.
  const floor = quantile(levels, 0.20) * 10 ** (8 / 10)
  const threshold = Math.max(reference * 10 ** (-23 / 10), Math.min(floor, reference * 10 ** (-15 / 10)))
  const active = frames.map(frame => frame.voice > threshold && frame.broad)
  const centered = new Float64Array(EDGE_FRAME_SAMPLES)
  const energy = new Float64Array(EDGE_FRAME_SAMPLES + 1)
  const voiced = frames.map((frame, i) => {
    if (!active[i] || !frame.voiceBandPresent)
      return false
    return isVoicedEdgeFrame(samples, i * HOP_SAMPLES, centered, energy)
  })
  const anchors = []
  // Demand neighboring voiced frames so an isolated periodic hit cannot set an edge.
  for (let i = 0; i < voiced.length; i++) {
    if (voiced[i] && voiced.slice(Math.max(0, i - 3), i + 4).filter(Boolean).length >= 3)
      anchors.push(i)
  }
  if (anchors.length < MIN_EDGE_ANCHORS || (anchors.at(-1) - anchors[0]) * HOP_SAMPLES < SAMPLE_RATE * 0.8)
    return null

  const start = Math.max(0, extendSpeechEdge(active, anchors[0], -1) * HOP_SAMPLES - EDGE_GUARD_SAMPLES)
  const end = Math.min(samples.length, extendSpeechEdge(active, anchors.at(-1), 1) * HOP_SAMPLES
    + EDGE_FRAME_SAMPLES + EDGE_GUARD_SAMPLES)
  return end - start >= SAMPLE_RATE ? { start, end } : null
}

function peakEdgeCut(samples, levels, reference, spectrum, trailing) {
  const index = i => trailing ? levels.length - 1 - i : i
  const level = i => levels[index(i)]
  let peak = 0
  for (let i = 1; i < PEAK_SEARCH_BLOCKS; i++) {
    if (level(i) > level(peak))
      peak = i
  }
  if (level(peak) < reference * PEAK_POWER_RISE)
    return null

  const valley = reference * VALLEY_POWER_RATIO
  let first = peak
  let last = peak
  while (first > 0 && level(first - 1) > valley) first--
  while (last + 1 < levels.length && level(last + 1) > valley) last++
  if (last - first + 1 > MAX_PEAK_BLOCKS || last + MIN_VALLEY_BLOCKS >= levels.length)
    return null
  // The portion removed can contain only one event. The far side must
  // reach a sustained trough before there is any possibility of speech.
  for (let i = 0; i < first; i++) {
    if (level(i) > valley)
      return null
  }
  for (let i = last + 1; i <= last + MIN_VALLEY_BLOCKS; i++) {
    if (level(i) > valley)
      return null
  }
  const centered = new Float64Array(EDGE_FRAME_SAMPLES)
  const energy = new Float64Array(EDGE_FRAME_SAMPLES + 1)
  for (let i = 0; i <= last; i += 2) {
    const center = (index(i) + 0.5) * PEAK_BLOCK_SAMPLES
    const start = Math.max(0, Math.min(center - EDGE_FRAME_SAMPLES / 2, samples.length - EDGE_FRAME_SAMPLES))
    const frame = measureEdgeFrame(spectrum(samples, start, true))
    if (frame.broad && frame.voiceBandPresent && isVoicedEdgeFrame(samples, start, centered, energy))
      return null
  }
  return (index(last) + (trailing ? 0 : 1)) * PEAK_BLOCK_SAMPLES
}

// Screen the already-selected clip for one isolated impulse at each edge.
// Leave any sound with sustained energy or nearby voiced evidence in place.
export function trimIsolatedEdgePeaks(samples, spectrum) {
  if (samples.length < SAMPLE_RATE)
    return null

  const levels = Float64Array.from({ length: Math.ceil(samples.length / PEAK_BLOCK_SAMPLES) }, (_, i) => {
    const start = i * PEAK_BLOCK_SAMPLES
    const end = Math.min(samples.length, start + PEAK_BLOCK_SAMPLES)
    let power = 0
    for (let j = start; j < end; j++) power += samples[j] ** 2
    return power / (end - start)
  })
  const reference = quantile(levels, 0.90)
  if (reference <= 0)
    return null
  const start = peakEdgeCut(samples, levels, reference, spectrum, false) ?? 0
  const end = peakEdgeCut(samples, levels, reference, spectrum, true) ?? samples.length
  return end - start >= SAMPLE_RATE && (start > 0 || end < samples.length) ? { start, end } : null
}
