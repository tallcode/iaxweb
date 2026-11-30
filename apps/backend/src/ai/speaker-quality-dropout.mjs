import { quantile } from './speaker-quality-local.mjs'

const PACKET_SAMPLES = 160 // 20 ms at 8 kHz
const PHASE_TOLERANCE = 3
const MAX_PHASE_GAP_PACKETS = 6
const MIN_ZERO_SPANS = 4
const MIN_EPISODES = 2
const MAX_BOUT_PACKETS = 60
const CONTEXT_PACKETS = 15
const MAX_EPISODE_GAP = 5200 // 650 ms
const MIN_ZERO_FRACTION = 0.4
const QUIET_POWER_RATIO = 10 ** (-25 / 10)
const CONTEXT_POWER_RATIO = 10 ** (-12 / 10)

function findPacketPhase(samples, start, end) {
  const votes = new Uint32Array(PACKET_SAMPLES)
  let zeroStart = start
  let zeroSpans = 0
  for (let i = start; i < end; i++) {
    if (samples[i] === 0)
      continue
    const length = i - zeroStart
    const packets = Math.round(length / PACKET_SAMPLES)
    if (zeroStart > start && packets >= 1 && packets <= MAX_PHASE_GAP_PACKETS
      && Math.abs(length - packets * PACKET_SAMPLES) <= PHASE_TOLERANCE) {
      zeroSpans++
      for (let offset = -PHASE_TOLERANCE; offset <= PHASE_TOLERANCE; offset++) {
        const weight = PHASE_TOLERANCE + 1 - Math.abs(offset)
        votes[(zeroStart + offset + PACKET_SAMPLES) % PACKET_SAMPLES] += weight
        votes[(i + offset + PACKET_SAMPLES) % PACKET_SAMPLES] += weight
      }
    }
    zeroStart = i + 1
  }
  return zeroSpans >= MIN_ZERO_SPANS * MIN_EPISODES ? votes.indexOf(Math.max(...votes)) : null
}

function measurePackets(samples, start, end, phase) {
  const first = start + (PACKET_SAMPLES + phase - start % PACKET_SAMPLES) % PACKET_SAMPLES
  const packets = []
  for (let offset = first; offset + PACKET_SAMPLES <= end; offset += PACKET_SAMPLES) {
    let zeros = 0
    let power = 0
    for (let i = offset; i < offset + PACKET_SAMPLES; i++) {
      const sample = samples[i]
      if (sample === 0)
        zeros++
      power += sample * sample
    }
    packets.push({ offset, power: power / PACKET_SAMPLES, isZero: zeros >= PACKET_SAMPLES - PHASE_TOLERANCE })
  }
  return packets
}

function hasEnergy(packets, from, to, floor) {
  for (let i = Math.max(0, from); i < Math.min(to, packets.length); i++) {
    if (packets[i].power >= floor)
      return true
  }
  return false
}

function findQuietBouts(packets, reference) {
  const bouts = []
  const quietFloor = reference * QUIET_POWER_RATIO
  const contextFloor = reference * CONTEXT_POWER_RATIO
  let start = 0
  while (start < packets.length) {
    if (packets[start].power >= quietFloor) {
      start++
      continue
    }
    let end = start + 1
    while (end < packets.length && packets[end].power < quietFloor)
      end++

    if (end - start <= MAX_BOUT_PACKETS
      && hasEnergy(packets, start - CONTEXT_PACKETS, start, contextFloor)
      && hasEnergy(packets, end, end + CONTEXT_PACKETS, contextFloor)) {
      let zeros = 0
      let spans = 0
      let firstZero
      let lastZero
      for (let i = start; i < end; i++) {
        if (!packets[i].isZero)
          continue
        zeros++
        if (i === start || !packets[i - 1].isZero)
          spans++
        firstZero ??= packets[i].offset
        lastZero = packets[i].offset + PACKET_SAMPLES
      }
      if (spans >= MIN_ZERO_SPANS && zeros >= (end - start) * MIN_ZERO_FRACTION)
        bouts.push({ start: firstZero, end: lastZero, spans })
    }
    start = end
  }
  return bouts
}

// Diagnose recurring near-mute bouts bounded by active audio. The cadence
// and digital zeros establish an acoustic discontinuity in this PCM, but
// the decoded waveform does not identify the underlying transport event.
export function detectSpeechDropout(samples, speechRegion = null) {
  const start = speechRegion?.start ?? 0
  const end = speechRegion?.end ?? samples.length
  const phase = findPacketPhase(samples, start, end)
  if (phase === null)
    return null

  const packets = measurePackets(samples, start, end, phase)
  const reference = quantile(packets.map(packet => packet.power), 0.80)
  if (!(reference > 0))
    return null

  const episodes = []
  for (const bout of findQuietBouts(packets, reference)) {
    const last = episodes.at(-1)
    if (last && bout.start - last.end <= MAX_EPISODE_GAP) {
      last.end = bout.end
      last.spans += bout.spans
    }
    else {
      episodes.push(bout)
    }
  }
  if (episodes.length < MIN_EPISODES)
    return null
  const strongest = episodes.reduce((best, episode) => episode.spans > best.spans ? episode : best)
  return { start: strongest.start, end: strongest.end }
}
