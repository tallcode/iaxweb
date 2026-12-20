import { createCaptcha } from '@iaxweb/captcha/browser'

const captcha = createCaptcha('/api/audio/captcha')

export function warmupAudioAuthorization(): void {
  captcha.warmup()
}

export async function authorizeAudio(nodeId: string, signal: AbortSignal, onRequired: () => void): Promise<string | undefined> {
  const captchaVerifyParam = await captcha.challenge(signal, onRequired)
  if (captchaVerifyParam === undefined)
    return undefined
  const response = await fetch('/api/audio/authorize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodeId, captchaVerifyParam }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  })
  if (!response.ok)
    throw new Error('Audio authorization rejected')
  if (response.status === 204)
    return undefined
  const result = await response.json() as { ticket?: string }
  if (!result.ticket)
    throw new Error('Missing audio ticket')
  return result.ticket
}
