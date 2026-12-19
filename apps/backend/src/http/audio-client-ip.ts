import type { IncomingMessage } from 'node:http'
import { isIP, isIPv4 } from 'node:net'

function normalizeIp(value: string | undefined): string | null {
  if (!value || !isIP(value))
    return null
  const ipv4 = value.replace(/^::ffff:/i, '')
  return isIPv4(ipv4) ? ipv4 : value
}

// For display only. Nginx appends the peer address to X-Forwarded-For.
export function audioClientIp(request: IncomingMessage): string | null {
  const realIp = request.headers['x-real-ip']
  const forwarded = request.headers['x-forwarded-for']
  const lastHeader = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded
  return normalizeIp(typeof realIp === 'string' ? realIp.trim() : undefined)
    ?? normalizeIp(lastHeader?.split(',').at(-1)?.trim())
    ?? normalizeIp(request.socket?.remoteAddress)
}
