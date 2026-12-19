import type { CaptchaVerifier } from '@iaxweb/captcha/server'
import type { FastifyInstance } from 'fastify'
import type { RawData, WebSocket } from 'ws'
import type { StatusSnapshot } from '../allmon3/index.js'
import type { PublicStreams } from '../gateway/public-streams.js'
import { randomBytes } from 'node:crypto'
import { computeWebSocketProof, WEBSOCKET_VERIFICATION_FAILED, webSocketVerifySchema } from '@iaxweb/contracts'
import { registerAudioAuthorization } from './audio-authorization.js'
import { audioClientIp } from './audio-client-ip.js'

interface AudioParams {
  nodeId: string
}

interface WebSocketRoutesOptions {
  captcha?: CaptchaVerifier
  currentSnapshot: () => StatusSnapshot | undefined
  streams: Pick<PublicStreams, 'hasAudio' | 'listenToAudio' | 'listenToStatus'>
}

export async function registerWebSocketRoutes(app: FastifyInstance, { currentSnapshot, streams, captcha }: WebSocketRoutesOptions): Promise<void> {
  const tickets = registerAudioAuthorization(app, captcha, nodeId => streams.hasAudio(nodeId))
  app.get<{ Params: AudioParams }>('/audio/:nodeId', {
    websocket: true,
    preValidation: async (request, reply) => {
      if (!streams.hasAudio(request.params.nodeId))
        return reply.code(404).send('Unknown audio node')
    },
  }, async (socket, request) => {
    const { nodeId } = request.params
    const verified = await verifySocket(socket)
    if (!verified || socket.readyState !== socket.OPEN)
      return
    const { ticket } = verified
    if (tickets && !tickets.claim(ticket, nodeId, socket)) {
      socket.close(1008, WEBSOCKET_VERIFICATION_FAILED)
      return
    }
    streams.listenToAudio(nodeId, socket, audioClientIp(request.raw), tickets && ticket ? () => tickets.revoke(ticket) : undefined)
  })

  app.get('/status', { websocket: true }, async (socket) => {
    if (await verifySocket(socket) && socket.readyState === socket.OPEN)
      streams.listenToStatus(socket, currentSnapshot())
  })
}

type Verification = ReturnType<typeof webSocketVerifySchema.parse>

function verifySocket(socket: WebSocket): Promise<Verification | undefined> {
  const nonce = randomBytes(16).toString('hex')
  const expectedProof = computeWebSocketProof(nonce)
  return new Promise((resolve) => {
    const timer = setTimeout(finish, 10_000, undefined, 'Verification timed out')
    timer.unref()

    function finish(verified?: Verification, closeReason?: string): void {
      clearTimeout(timer)
      socket.off('message', onVerify)
      socket.off('close', onClose)
      if (closeReason)
        socket.close(1008, closeReason)
      resolve(verified)
    }

    function onClose(): void {
      finish()
    }

    function onVerify(data: RawData, isBinary: boolean): void {
      const proof = isBinary ? undefined : parseVerification(data)
      if (proof?.proof === expectedProof)
        finish(proof)
      else
        finish(undefined, WEBSOCKET_VERIFICATION_FAILED)
    }

    socket.once('message', onVerify)
    socket.once('close', onClose)
    socket.send(JSON.stringify({ type: 'challenge', nonce }))
  })
}

function parseVerification(data: RawData): Verification | undefined {
  try {
    return webSocketVerifySchema.safeParse(JSON.parse(data.toString())).data
  }
  catch {
    return undefined
  }
}
