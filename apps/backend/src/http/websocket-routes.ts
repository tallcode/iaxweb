import type { FastifyInstance } from 'fastify'
import type { RawData, WebSocket } from 'ws'
import type { StatusSnapshot } from '../allmon3/index.js'
import type { PublicStreams } from '../gateway/public-streams.js'
import type { AudioCaptcha } from './audio-authorization.js'
import { randomBytes } from 'node:crypto'
import { AUDIO_PLAYBACK_DISABLED, computeWebSocketProof, WEBSOCKET_VERIFICATION_FAILED, webSocketVerifySchema } from '@iaxweb/contracts'
import { registerAudioAuthorization } from './audio-authorization.js'
import { audioClientIp } from './audio-client-ip.js'

// A malformed ticket denies audio without invalidating the challenge reply itself.
const protectedAudioVerifySchema = webSocketVerifySchema.extend({
  ticket: webSocketVerifySchema.shape.ticket.catch(undefined),
})
type VerifySchema = typeof webSocketVerifySchema | typeof protectedAudioVerifySchema

interface AudioParams {
  nodeId: string
}

interface WebSocketRoutesOptions {
  audioCaptcha?: AudioCaptcha
  currentSnapshot: () => StatusSnapshot | undefined
  streams: Pick<PublicStreams, 'hasAudio' | 'listenToAudio' | 'listenToStatus'>
}

export async function registerWebSocketRoutes(app: FastifyInstance, { currentSnapshot, streams, audioCaptcha }: WebSocketRoutesOptions): Promise<void> {
  const tickets = registerAudioAuthorization(app, audioCaptcha, nodeId => streams.hasAudio(nodeId))
  app.get<{ Params: AudioParams }>('/audio/:nodeId', {
    websocket: true,
    preValidation: async (request, reply) => {
      if (!streams.hasAudio(request.params.nodeId))
        return reply.code(404).send('Unknown audio node')
    },
  }, async (socket, request) => {
    const { nodeId } = request.params
    const ticketRequired = audioCaptcha?.enabled
    const verified = await verifySocket(socket, ticketRequired)
    if (!verified || socket.readyState !== socket.OPEN)
      return
    // A handshake started during the pause wasn't in the listener list at disconnect.
    if (!ticketRequired && audioCaptcha?.enabled) {
      socket.close(1008, AUDIO_PLAYBACK_DISABLED)
      return
    }
    const { ticket } = verified
    const claimed = tickets?.claim(ticket, nodeId, socket)
    const valid = !audioCaptcha?.enabled || claimed === true
    // A duplicate connection must never revoke the original listener's ticket.
    const revoke = claimed && tickets && ticket ? () => tickets.revoke(ticket) : undefined
    streams.listenToAudio(nodeId, socket, audioClientIp(request.raw), { valid, revoke })
  })

  app.get('/status', { websocket: true }, async (socket) => {
    if (await verifySocket(socket) && socket.readyState === socket.OPEN)
      streams.listenToStatus(socket, currentSnapshot())
  })
}

type Verification = ReturnType<typeof webSocketVerifySchema.parse>

function verifySocket(socket: WebSocket, ticketRequired = false): Promise<Verification | undefined> {
  const schema = ticketRequired ? protectedAudioVerifySchema : webSocketVerifySchema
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
      const proof = isBinary ? undefined : parseVerification(data, schema)
      if (proof?.proof === expectedProof)
        finish(proof)
      else
        finish(undefined, WEBSOCKET_VERIFICATION_FAILED)
    }

    socket.once('message', onVerify)
    socket.once('close', onClose)
    socket.send(JSON.stringify({ type: 'challenge', nonce, ticketRequired: ticketRequired || undefined }))
  })
}

function parseVerification(data: RawData, schema: VerifySchema): Verification | undefined {
  try {
    return schema.safeParse(JSON.parse(data.toString())).data
  }
  catch {
    return undefined
  }
}
