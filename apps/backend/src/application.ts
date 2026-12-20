import type { RepeaterEvent, SpotEvent } from '@iaxweb/contracts'
import type { NodeDefinitions } from './allmon3/index.js'
import type { AiConfig, AppConfig } from './config.js'
import { resolve } from 'node:path'
import fastifyCompress from '@fastify/compress'
import fastifyCookie from '@fastify/cookie'
import fastifyWebsocket from '@fastify/websocket'
import { createCaptchaVerifier } from '@iaxweb/captcha/server'
import { connect } from '@nats-io/transport-node'
import Fastify from 'fastify'
import { AdminAuth } from './admin/auth.js'
import { LoginRateLimiter } from './admin/login-rate-limiter.js'
import { loadAsrContext } from './ai/asr-context-files.js'
import { AudioQualityService } from './ai/quality/audio-quality.js'
import { AiService } from './ai/service.js'
import { SpeakerReferenceService } from './ai/speaker/speaker-references.js'
import { Allmon3StatusService } from './allmon3/index.js'
import { AudioRuntime } from './gateway/audio-runtime.js'
import { createConnectionOptions } from './gateway/nats-audio.js'
import { startWebSocketHeartbeat } from './gateway/websocket-heartbeat.js'
import { registerAdminRoutes } from './http/admin-routes.js'
import { registerCoverageRoutes } from './http/coverage-routes.js'
import { registerNotFoundHandler } from './http/not-found.js'
import { registerPublicRoutes } from './http/public-routes.js'
import { registerStaticRoutes } from './http/static-routes.js'
import { registerWebSocketRoutes } from './http/websocket-routes.js'
import { NoticeStore } from './notices.js'
import { RecordRepository } from './records/record-repository.js'
import { RecordingStore } from './records/recording-store.js'
import { StatsCache } from './records/stats-cache.js'
import { loadRepeaterEvents } from './repeater-events.js'
import { SpotRelay } from './spots/spot-relay.js'

interface ApplicationOptions {
  config: AppConfig
  aiConfig: AiConfig
  nodeDefinitions: NodeDefinitions
  repositoryRoot: string
}

export function createApplication({ config, aiConfig, nodeDefinitions, repositoryRoot }: ApplicationOptions) {
  const aiNodeIds = Object.entries(nodeDefinitions)
    .filter(([, definition]) => definition.AI === true)
    .map(([nodeId]) => nodeId)

  if (aiNodeIds.length > 0 && !aiConfig.asr.apiKey)
    throw new Error(`AI_ASR_API_KEY is required to enable AI for nodes: ${aiNodeIds.join(', ')}`)
  if (aiNodeIds.length > 0 && aiConfig.llm.enabled && !aiConfig.llm.apiKey)
    throw new Error(`AI_LLM_API_KEY is required when AI_LLM_ENABLED=true for nodes: ${aiNodeIds.join(', ')}`)

  const asrContext = aiNodeIds.length > 0 ? loadAsrContext(aiConfig.hotwordsFile, aiConfig.backgroundFile) : undefined
  const recordRepository = aiConfig.persistenceEnabled
    ? new RecordRepository(aiConfig.databaseFile, new RecordingStore(aiConfig.recordingsDirectory))
    : undefined
  const audioQuality = new AudioQualityService()
  const speakerReferences = recordRepository
    ? new SpeakerReferenceService({ repository: recordRepository, recordingsDirectory: aiConfig.recordingsDirectory, modelFile: aiConfig.speakerModelFile, audioQuality })
    : undefined
  const adminAuth = recordRepository ? new AdminAuth(aiConfig.adminFile, aiConfig.sessionsFile) : undefined

  const spotPublishingEnabled = aiConfig.llm.publishSpot
  const spotRelay = spotPublishingEnabled
    ? new SpotRelay({
        createConnection: () => connect({
          ...createConnectionOptions(config.nats),
          name: 'iaxweb-spots',
          maxReconnectAttempts: -1,
        }),
        subjectPrefix: config.nats.subjectRoot,
      })
    : undefined
  let audioRuntime: AudioRuntime
  const allmon3 = new Allmon3StatusService({
    ...config.allmon3,
    nodes: nodeDefinitions,
    onChange: snapshot => audioRuntime.streams.publishSnapshot(snapshot),
  })

  const aiService = asrContext
    ? new AiService({
        asrContext,
        config: aiConfig,
        audioQuality,
        getSourceRepeaterId: nodeId => allmon3.sourceRepeaterId(nodeId),
        nodeIds: aiNodeIds,
        ...(spotRelay ? { onSpot: (spot: SpotEvent) => spotRelay.publish(spot) } : {}),
        ...(recordRepository ? { repository: recordRepository } : {}),
        ...(speakerReferences ? { speakerReferences } : {}),
      })
    : undefined

  audioRuntime = new AudioRuntime({
    aiService,
    config: config.nats,
    currentSnapshot: () => allmon3.currentSnapshot,
    nodeDefinitions,
    ...(spotPublishingEnabled ? { recentSpots: () => recordRepository?.recentSpots() ?? [] } : {}),
    spotPublishingEnabled,
  })
  const { streams } = audioRuntime
  const audioCaptcha = config.captcha && { enabled: true, verifier: createCaptchaVerifier(config.captcha) }

  const app = Fastify({ bodyLimit: 16_384, logger: true })
  const notices = new NoticeStore(repositoryRoot, items => streams.publishNotices(items))
  app.addHook('onReady', async () => notices.start(message => app.log.warn(message)))
  app.addHook('onClose', async () => notices.stop())
  registerNotFoundHandler(app)
  const stats = recordRepository && new StatsCache(
    resolve(repositoryRoot, 'data/stats/speech-activity.json'),
    recordRepository,
    error => app.log.error({ err: error }, 'Unable to refresh statistics'),
  )

  app.register(fastifyCookie)
  app.register(fastifyCompress)
  app.register(fastifyWebsocket, {
    errorHandler(error, socket, request) {
      request.log.error(error, 'WebSocket handler failed')
      socket.terminate()
    },
    options: { maxPayload: 16_384 },
  })

  app.register(registerPublicRoutes, {
    getHealth: () => ({
      allmon3: Boolean(allmon3.currentSnapshot),
      nats: audioRuntime.natsConnected,
    }),
    ...(stats ? { stats } : {}),
  })
  app.register(registerCoverageRoutes, { directory: resolve(repositoryRoot, 'data/coverage') })
  app.register(registerAdminRoutes, {
    adminAuth,
    ...(audioCaptcha ? { audioCaptcha } : {}),
    audioRuntime,
    loginRateLimiter: new LoginRateLimiter(),
    nodeDefinitions,
    notices,
    prefix: '/api/admin',
    recordingsDirectory: aiConfig.recordingsDirectory,
    recordRepository,
    speakerReferences,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
    ...(spotRelay ? { spotRelay } : {}),
  })
  app.register(registerWebSocketRoutes, {
    currentSnapshot: () => allmon3.currentSnapshot,
    streams,
    ...(audioCaptcha ? { audioCaptcha } : {}),
  })

  let repeaterEvents: RepeaterEvent[] = []
  try {
    repeaterEvents = loadRepeaterEvents(repositoryRoot)
  }
  catch (error) {
    app.log.warn({ err: error }, 'Unable to load repeater events')
  }
  app.register(registerStaticRoutes, {
    adminRoot: resolve(repositoryRoot, 'apps/admin/dist'),
    isSpotPanelEnabled: () => audioRuntime.spotsEnabled,
    nodeDefinitions,
    publicRoot: resolve(repositoryRoot, 'apps/public/dist'),
    repeaterEvents,
    ...(config.publicCdnUrl ? { publicCdnUrl: config.publicCdnUrl } : {}),
    ...(config.publicSiteUrl ? { publicSiteUrl: config.publicSiteUrl } : {}),
  })

  let shuttingDown = false
  let stopWebSocketHeartbeat: (() => void) | undefined

  async function start(): Promise<void> {
    await app.ready()
    speakerReferences?.start()
    stopWebSocketHeartbeat = startWebSocketHeartbeat(app.websocketServer)

    void spotRelay?.start(spot => streams.publishSpot(spot))
    allmon3.start()
    audioRuntime.start()

    await app.listen({ host: config.host, port: config.port })
  }

  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown)
      return
    shuttingDown = true
    app.log.info({ signal }, 'Shutting down')

    try {
      allmon3.stop()
      aiService?.stop()
      speakerReferences?.stop()
      audioQuality.stop()
      stopWebSocketHeartbeat?.()
      for (const client of app.websocketServer.clients)
        client.close(1001, 'Server shutting down')
      await app.close()
      await audioRuntime.stop()
      await spotRelay?.close()
    }
    finally {
      recordRepository?.close()
    }
  }

  return { app, start, shutdown }
}
