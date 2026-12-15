import { parentPort } from 'node:worker_threads'
import { checkLegacySpeakerQuality, checkSpeakerQuality, checkSpeakerQualityV3 } from './speaker-quality.mjs'

const versionedChecks = { 2: checkSpeakerQuality, 3: checkSpeakerQualityV3 }

parentPort.on('message', ({ samples, gateVersion }) => {
  try {
    const check = gateVersion === undefined ? checkLegacySpeakerQuality : versionedChecks[gateVersion]
    const result = check(samples)
    parentPort.postMessage({
      status: result.accepted ? 'passed' : 'rejected',
      reason: result.accepted ? null : result.reason,
      metrics: result.metrics ?? null,
    })
  }
  catch {
    parentPort.postMessage({ status: 'unknown', reason: 'check_failed', metrics: null })
  }
})
