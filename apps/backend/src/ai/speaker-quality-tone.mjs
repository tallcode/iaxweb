import { quantile } from './speaker-quality-local.mjs'

const WINDOW_SAMPLES = 4096
const HOP_SAMPLES = 1024
const BINS_PER_HZ = 8192 / 8000
const MIN_POWER = 1e-30
const LEGACY_PROMINENCE_DB = 18
const LEGACY_SUPPORT = 0.25
const LEGACY_WINDOW_PROMINENCE_POWER = 10 ** (12 / 10)
const LEGACY_RELATIVE_POWER = 10 ** (-30 / 10)
const LEGACY_SEARCH_RADIUS_HZ = 12
const UPPER_FIRST_BIN = Math.ceil(3200 * BINS_PER_HZ)
const UPPER_LAST_BIN = Math.floor(3880 * BINS_PER_HZ)
const UPPER_WINDOW_PROMINENCE_POWER = 10
const UPPER_RELATIVE_POWER = 10 ** (-40 / 10)
const UPPER_AUDIBLE_POWER = 10 ** (-32 / 10)
const UPPER_SUPPORT = 0.5
const UPPER_REQUIRED_WINDOWS = 6
const PEAK_RADIUS = 2
const HALF_POWER_RADIUS = 5
const FLANK_NEAR = 18
const FLANK_FAR = 42

function sumPower(power, first, last) {
  let sum = 0
  for (let bin = first; bin <= last; bin++)
    sum += power[bin]
  return sum
}

function speechReference(samples, spectrum, windows) {
  const first = Math.ceil(300 * BINS_PER_HZ)
  const last = Math.ceil(2000 * BINS_PER_HZ) - 1
  const levels = Array.from({ length: windows }, (_, window) => {
    const power = spectrum(samples, window * HOP_SAMPLES, false)
    return sumPower(power, first, last)
  })
  return Math.max(quantile(levels, 0.75), MIN_POWER)
}

function isNarrowPeak(power, peak) {
  const height = power[peak]
  return height > power[peak - 1] && height >= power[peak + 1]
    && power[peak - HALF_POWER_RADIUS] <= height / 2 && power[peak + HALF_POWER_RADIUS] <= height / 2
}

function findLegacyPeak(power, frequencyHz, first, last, reference) {
  let peak = first
  for (let bin = first + 1; bin <= last; bin++) {
    if (power[bin] > power[peak])
      peak = bin
  }
  if (!isNarrowPeak(power, peak) || sumPower(power, peak - PEAK_RADIUS, peak + PEAK_RADIUS) < reference * LEGACY_RELATIVE_POWER)
    return -1

  const flanks = []
  for (let bin = Math.ceil((frequencyHz - 65) * BINS_PER_HZ); bin <= Math.floor((frequencyHz + 65) * BINS_PER_HZ); bin++) {
    if (Math.abs(bin / BINS_PER_HZ - frequencyHz) >= 24)
      flanks.push(power[bin])
  }
  const background = Math.max(quantile(flanks, 0.5), MIN_POWER)
  return power[peak] >= background * LEGACY_WINDOW_PROMINENCE_POWER ? peak : -1
}

function updateUpperSupport(power, reference, support, audible) {
  const relativeLimit = reference * UPPER_RELATIVE_POWER
  const audibleLimit = reference * UPPER_AUDIBLE_POWER
  const left = new Float64Array(FLANK_FAR - FLANK_NEAR + 1)
  const right = new Float64Array(left.length)
  for (let peak = UPPER_FIRST_BIN - PEAK_RADIUS; peak <= UPPER_LAST_BIN + PEAK_RADIUS; peak++) {
    if (!isNarrowPeak(power, peak))
      continue
    const height = power[peak]
    const line = sumPower(power, peak - PEAK_RADIUS, peak + PEAK_RADIUS)
    if (line < relativeLimit)
      continue

    for (let bin = Math.max(UPPER_FIRST_BIN, peak - PEAK_RADIUS); bin <= Math.min(UPPER_LAST_BIN, peak + PEAK_RADIUS); bin++) {
      let localPeak = true
      for (let offset = -PEAK_RADIUS; offset <= PEAK_RADIUS; offset++) {
        if (power[bin + offset] > height) {
          localPeak = false
          break
        }
      }
      if (!localPeak)
        continue
      for (let offset = FLANK_NEAR; offset <= FLANK_FAR; offset++) {
        left[offset - FLANK_NEAR] = power[bin - offset]
        right[offset - FLANK_NEAR] = power[bin + offset]
      }
      const middle = left.length >> 1
      const background = Math.max(left.sort()[middle], right.sort()[middle], MIN_POWER)
      if (height < background * UPPER_WINDOW_PROMINENCE_POWER)
        continue
      support[bin - UPPER_FIRST_BIN]++
      if (line >= audibleLimit)
        audible[bin - UPPER_FIRST_BIN]++
    }
  }
}

// A Welch peak can come from a transmission tail or drifting speech harmonics.
// Require a narrow line at a consistent frequency across multiple windows.
export function detectQualityTone(samples, oldTone, spectrum) {
  const windows = 1 + Math.floor((samples.length - WINDOW_SAMPLES) / HOP_SAMPLES)
  if (windows < 4)
    return false

  const legacyFrequency = oldTone?.prominenceDb > LEGACY_PROMINENCE_DB ? oldTone.frequencyHz : null
  const legacyRequired = Math.max(4, Math.ceil(windows * LEGACY_SUPPORT))
  const upperRequired = Math.max(UPPER_REQUIRED_WINDOWS, Math.ceil(windows * UPPER_SUPPORT))
  if (legacyFrequency === null && windows < upperRequired)
    return false

  const reference = speechReference(samples, spectrum, windows)
  const support = new Uint32Array(UPPER_LAST_BIN - UPPER_FIRST_BIN + 1)
  const audible = new Uint32Array(support.length)
  const legacyFirst = legacyFrequency === null ? 0 : Math.ceil((legacyFrequency - LEGACY_SEARCH_RADIUS_HZ) * BINS_PER_HZ)
  const legacyLast = legacyFrequency === null ? -1 : Math.floor((legacyFrequency + LEGACY_SEARCH_RADIUS_HZ) * BINS_PER_HZ)
  const legacySupport = new Uint32Array(legacyLast - legacyFirst + 1)
  for (let window = 0; window < windows; window++) {
    const power = spectrum(samples, window * HOP_SAMPLES, false)
    if (legacyFrequency !== null) {
      const peak = findLegacyPeak(power, legacyFrequency, legacyFirst, legacyLast, reference)
      if (peak >= 0) {
        for (let bin = Math.max(legacyFirst, peak - PEAK_RADIUS); bin <= Math.min(legacyLast, peak + PEAK_RADIUS); bin++) {
          if (++legacySupport[bin - legacyFirst] >= legacyRequired)
            return true
        }
      }
    }
    if (windows >= upperRequired)
      updateUpperSupport(power, reference, support, audible)
  }
  return support.some((count, index) => count >= upperRequired && audible[index] * 2 >= count)
}
