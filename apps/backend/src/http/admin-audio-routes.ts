import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AudioRuntime } from '../gateway/audio-runtime.js'
import type { AudioCaptcha } from './audio-authorization.js'
import { updateAdminAudioCaptchaSchema, updateAdminAudioSchema } from '@iaxweb/contracts'

type RequireAdministrator = (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined>
export type AdminAudioRuntime = Pick<AudioRuntime, 'list' | 'update' | 'disconnectClients'> & {
  streams: Pick<AudioRuntime['streams'], 'listAudioClients' | 'disconnectAudioClient' | 'disconnectAllAudio'>
}

export function registerAdminAudioRoutes(app: FastifyInstance, audio: AdminAudioRuntime, requireAdministrator: RequireAdministrator, captcha?: Pick<AudioCaptcha, 'enabled'>): void {
  const audioPage = () => ({
    captcha: { configured: Boolean(captcha), enabled: captcha?.enabled ?? false },
    items: audio.list(),
    clients: audio.streams.listAudioClients(),
  })

  app.get('/audio', { preHandler: requireAdministrator }, async (_request, reply) =>
    reply.header('cache-control', 'no-store').send(audioPage()))

  app.patch('/audio/captcha', { preHandler: requireAdministrator }, async (request, reply) => {
    const patch = updateAdminAudioCaptchaSchema.safeParse(request.body)
    if (!patch.success)
      return reply.code(400).send({ message: '请选择有效的人机验证状态' })
    if (!captcha)
      return reply.code(409).send({ message: '人机验证未配置启用' })
    const wasEnabled = captcha.enabled
    captcha.enabled = patch.data.enabled
    if (!wasEnabled && captcha.enabled)
      audio.streams.disconnectAllAudio()
    return reply.header('cache-control', 'no-store').send(audioPage())
  })

  app.post<{ Params: { nodeId: string, clientId: string } }>('/audio/:nodeId/clients/:clientId/disconnect', { preHandler: requireAdministrator }, async (request, reply) => {
    const { nodeId, clientId } = request.params
    const disconnected = audio.streams.disconnectAudioClient(nodeId, clientId)
    return reply.header('cache-control', 'no-store').send({ disconnected: disconnected ? 1 : 0 })
  })

  app.post<{ Params: { nodeId: string } }>('/audio/:nodeId/disconnect', { preHandler: requireAdministrator }, async (request, reply) => {
    const disconnected = audio.disconnectClients(request.params.nodeId)
    if (disconnected === 'missing')
      return reply.code(404).send({ message: 'HUB 节点不存在' })
    return reply.header('cache-control', 'no-store').send({ disconnected })
  })

  app.patch<{ Params: { nodeId: string } }>('/audio/:nodeId', { preHandler: requireAdministrator }, async (request, reply) => {
    const patch = updateAdminAudioSchema.safeParse(request.body)
    if (!patch.success)
      return reply.code(400).send({ message: '请选择有效的音频开关' })
    const updated = audio.update(request.params.nodeId, patch.data)
    if (updated === 'missing')
      return reply.code(404).send({ message: 'HUB 节点不存在' })
    if (updated === 'unconfigured')
      return reply.code(409).send({ message: '只能恢复配置中已启用的功能' })
    return reply.header('cache-control', 'no-store').send(updated)
  })
}
