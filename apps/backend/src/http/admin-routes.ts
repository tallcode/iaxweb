import type { AdminRole } from '@iaxweb/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AdminAuth } from '../admin/auth.js'
import type { LoginRateLimiter } from '../admin/login-rate-limiter.js'
import type { SpeakerReferenceService } from '../ai/speaker/speaker-references.js'
import type { NodeDefinitions } from '../allmon3/types.js'
import type { NoticeStore } from '../notices.js'
import type { CallsignQueries, RecordListRepository } from '../records/ports.js'
import type { SpotRelay } from '../spots/spot-relay.js'
import type { AdminAudioRuntime } from './admin-audio-routes.js'
import type { AudioCaptcha } from './audio-authorization.js'
import { adminCallsignSortSchema, adminNoticesPageSchema, loginSchema } from '@iaxweb/contracts'
import { registerAdminAudioRoutes } from './admin-audio-routes.js'
import { registerRecordRoutes } from './record-routes.js'
import { registerUserRoutes } from './user-routes.js'

const ADMIN_COOKIE = 'admin_token'

interface AdminRoutesOptions {
  adminAuth: AdminAuth | undefined
  audioCaptcha?: Pick<AudioCaptcha, 'enabled'>
  audioRuntime?: AdminAudioRuntime
  loginRateLimiter: LoginRateLimiter
  nodeDefinitions?: NodeDefinitions
  notices?: NoticeStore
  recordingsDirectory: string
  recordRepository: (RecordListRepository & CallsignQueries) | undefined
  speakerReferences?: Pick<SpeakerReferenceService, 'recognizeRecord'> | undefined
  sessionMaxAgeSeconds: number
  spotRelay?: Pick<SpotRelay, 'publishReview'>
}

interface LoginBody {
  password?: unknown
  username?: unknown
}

export async function registerAdminRoutes(app: FastifyInstance, options: AdminRoutesOptions): Promise<void> {
  const { adminAuth, recordRepository } = options

  if (!adminAuth || !recordRepository) {
    app.all('/*', async (_request, reply) => reply.code(503).send('Persistence is disabled'))
    return
  }

  app.post<{ Body: LoginBody }>('/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body)
    if (!parsed.success)
      return reply.code(400).send('Invalid login request')
    const { password, username } = parsed.data

    const rateLimitKeys = loginRateLimitKeys(username)
    const retryAfterMs = options.loginRateLimiter.consume(rateLimitKeys)
    if (retryAfterMs !== undefined) {
      return reply
        .header('retry-after', String(Math.ceil(retryAfterMs / 1_000)))
        .code(429)
        .send('Too many login attempts')
    }

    const token = await adminAuth.login(username, password)
    if (!token)
      return reply.code(401).send('Invalid username or password')

    options.loginRateLimiter.reset(rateLimitKeys)
    return reply
      .setCookie(ADMIN_COOKIE, token, cookieOptions(options.sessionMaxAgeSeconds, requestUsesHttps(request)))
      .code(204)
      .send()
  })

  app.post('/logout', async (request, reply) => {
    adminAuth.logout(request.cookies[ADMIN_COOKIE])
    return reply
      .clearCookie(ADMIN_COOKIE, cookieOptions(0, requestUsesHttps(request)))
      .code(204)
      .send()
  })

  const requireAuthentication = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!adminAuth.isAuthenticated(request.cookies[ADMIN_COOKIE]))
      return reply.code(401).send('Unauthorized')
  }

  const requireRoles = (...roles: AdminRole[]) => async (request: FastifyRequest, reply: FastifyReply) => {
    const user = adminAuth.getUser(request.cookies[ADMIN_COOKIE])
    if (!user)
      return reply.code(401).send('Unauthorized')
    if (!roles.includes(user.role))
      return reply.code(403).send('Forbidden')
  }
  const requireEditor = requireRoles('admin', 'editor')
  const requireAdministrator = requireRoles('admin')

  app.register(registerRecordRoutes, {
    adminAuth,
    recordRepository,
    ...(options.nodeDefinitions ? { nodeDefinitions: options.nodeDefinitions } : {}),
    ...(options.speakerReferences ? { speakerReferences: options.speakerReferences } : {}),
    recordingsDirectory: options.recordingsDirectory,
    ...(options.spotRelay ? { spotRelay: options.spotRelay } : {}),
    requireAuthentication,
    requireEditor,
    requireAdministrator,
  })

  registerUserRoutes(app, adminAuth, requireAdministrator)
  if (options.audioRuntime)
    registerAdminAudioRoutes(app, options.audioRuntime, requireAdministrator, options.audioCaptcha)

  const { notices } = options
  if (notices) {
    app.get('/notices', { preHandler: requireAdministrator }, async (_request, reply) =>
      reply.header('cache-control', 'no-store').send(notices.list()))

    app.put('/notices', { preHandler: requireAdministrator, bodyLimit: 1_048_576 }, async (request, reply) => {
      const parsed = adminNoticesPageSchema.safeParse(request.body)
      if (!parsed.success)
        return reply.code(400).send({ message: '请检查公告内容和起止时间' })
      const ids = parsed.data.items.flatMap(item => item.id ? [item.id] : [])
      if (new Set(ids).size !== ids.length)
        return reply.code(400).send({ message: '公告 ID 不能重复' })
      const updated = notices.save(parsed.data)
      if (!updated)
        return reply.code(409).send({ message: '公告列表已变更，请刷新后再编辑' })
      return reply.header('cache-control', 'no-store').send(updated)
    })
  }

  app.get<{ Querystring: { page?: string, sort?: string } }>('/callsigns', { preHandler: requireAuthentication }, async (request, reply) => {
    const { page: requestedPage = '1', sort: requestedSort = 'lastSeenAt' } = request.query
    const page = Number(requestedPage)
    if (typeof requestedPage !== 'string' || !Number.isSafeInteger(page) || page < 1)
      return reply.code(400).send('Invalid pagination')
    const sort = adminCallsignSortSchema.safeParse(requestedSort)
    if (!sort.success)
      return reply.code(400).send('Invalid callsign sort')
    const response = recordRepository.listRecentCallsigns(new Date().toISOString(), page, sort.data)
    return reply.header('cache-control', 'no-store').send(response)
  })

  app.get('/session', { preHandler: requireAuthentication }, async (request, reply) => {
    return reply.header('cache-control', 'no-store').send(adminAuth.getUser(request.cookies[ADMIN_COOKIE]))
  })
}

function cookieOptions(maxAge: number, secure: boolean): {
  httpOnly: true
  maxAge: number
  path: '/'
  sameSite: 'strict'
  secure: boolean
} {
  return { httpOnly: true, maxAge, path: '/', sameSite: 'strict', secure }
}

function loginRateLimitKeys(username: string): string[] {
  return [
    `username:${username.trim().toLowerCase()}`,
  ]
}

function requestUsesHttps(request: FastifyRequest): boolean {
  const forwardedProtocol = request.headers['x-forwarded-proto']
  const protocol = Array.isArray(forwardedProtocol) ? forwardedProtocol[0] : forwardedProtocol?.split(',')[0]
  return protocol?.trim().toLowerCase() === 'https'
    || (request.socket as { encrypted?: boolean }).encrypted === true
}
