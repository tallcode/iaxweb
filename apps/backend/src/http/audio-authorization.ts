import type { CaptchaVerifier } from '@iaxweb/captcha/server'
import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { registerCaptchaSettingsRoute, verifyCaptcha } from './captcha.js'

export interface AudioCaptcha {
  enabled: boolean
  readonly verifier: CaptchaVerifier
}

const authorizeRequest = z.object({
  nodeId: z.string().min(1),
  captchaVerifyParam: z.string().min(1),
})

interface Ticket {
  nodeId: string
  // Active tickets have no deadline and cannot be claimed a second time.
  deadline?: NodeJS.Timeout
}

class AudioTickets {
  private readonly tickets = new Map<string, Ticket>()

  issue(nodeId: string): string {
    const key = randomBytes(32).toString('base64url')
    this.tickets.set(key, { nodeId, deadline: this.expireAfter(key, 30_000) })
    return key
  }

  claim(key: string | undefined, nodeId: string, socket: WebSocket): boolean {
    if (!key)
      return false
    const ticket = this.tickets.get(key)
    if (!ticket?.deadline || ticket.nodeId !== nodeId)
      return false
    clearTimeout(ticket.deadline)
    delete ticket.deadline
    socket.once('close', (code) => {
      if (!this.tickets.has(key))
        return
      if (code === 1006 || code === 1012 || code === 1013)
        ticket.deadline = this.expireAfter(key, 60_000)
      else
        this.revoke(key)
    })
    return true
  }

  revoke(key: string): void {
    clearTimeout(this.tickets.get(key)?.deadline)
    this.tickets.delete(key)
  }

  clear(): void {
    for (const key of this.tickets.keys())
      this.revoke(key)
  }

  private expireAfter(key: string, ms: number): NodeJS.Timeout {
    return setTimeout(() => this.revoke(key), ms).unref()
  }
}

export function registerAudioAuthorization(app: FastifyInstance, captcha: AudioCaptcha | undefined, hasAudio: (nodeId: string) => boolean) {
  registerCaptchaSettingsRoute(app, '/api/audio/captcha', () => captcha?.enabled ? captcha.verifier : undefined)
  if (!captcha)
    return undefined

  const tickets = new AudioTickets()
  app.addHook('onClose', async () => tickets.clear())

  app.post('/api/audio/authorize', { bodyLimit: 32_768 }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const input = authorizeRequest.safeParse(request.body)
    if (!input.success)
      return reply.code(400).send({ message: '无效的收听验证请求' })
    const { nodeId, captchaVerifyParam } = input.data
    if (!hasAudio(nodeId))
      return reply.code(404).send({ message: '节点未开放收听' })
    // The administrator may have paused verification while the popup was open.
    if (!captcha.enabled)
      return reply.code(204).send()
    if (!await verifyCaptcha(reply, captcha.verifier, captchaVerifyParam, '收听验证未通过'))
      return reply
    if (!hasAudio(nodeId))
      return reply.code(404).send({ message: '节点未开放收听' })
    if (!captcha.enabled)
      return reply.code(204).send()
    return { ticket: tickets.issue(nodeId) }
  })
  return tickets
}
