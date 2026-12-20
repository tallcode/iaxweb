import { AUDIO_PLAYBACK_DISABLED, computeWebSocketProof, WEBSOCKET_VERIFICATION_FAILED, webSocketChallengeSchema } from '@iaxweb/contracts'

export interface SocketLike extends EventTarget {
  binaryType?: BinaryType
  close: (code?: number, reason?: string) => void
  send: (data: string) => void
}

export interface InitialSocket {
  socket: WebSocket
  challenge?: MessageEvent<string>
}

export interface ReconnectingWebSocketOptions {
  ticket?: string | undefined
  binaryType?: BinaryType
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
  createSocket?: (url: string) => SocketLike
  delays?: number[]
  maxFailures?: number
  onDisconnect?: (failures: number) => void
  onExhausted?: () => void
  onMessage?: (event: MessageEvent<ArrayBuffer | string>) => void
  onOpen?: () => void
  setTimer?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  url?: () => string
}

export class ReconnectingWebSocket {
  private readonly ticket: string | undefined
  private readonly binaryType: BinaryType | undefined
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void
  private readonly createSocket: (url: string) => SocketLike
  private readonly delays: number[]
  private readonly maxFailures: number
  private readonly onDisconnect: (failures: number) => void
  private readonly onExhausted: () => void
  private readonly onMessage: (event: MessageEvent<ArrayBuffer | string>) => void
  private readonly onOpen: () => void
  private readonly path: string
  private readonly setTimer: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  private readonly url: () => string
  private active = false
  private failures = 0
  private socket: SocketLike | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(path: string, options: ReconnectingWebSocketOptions = {}) {
    this.path = path
    this.ticket = options.ticket
    this.binaryType = options.binaryType
    this.delays = options.delays ?? [1_000, 2_000, 8_000, 30_000]
    this.maxFailures = options.maxFailures ?? Number.POSITIVE_INFINITY
    this.onOpen = options.onOpen ?? (() => {})
    this.onMessage = options.onMessage ?? (() => {})
    this.onDisconnect = options.onDisconnect ?? (() => {})
    this.onExhausted = options.onExhausted ?? (() => {})
    this.createSocket = options.createSocket ?? (url => new WebSocket(url))
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay))
    this.clearTimer = options.clearTimer ?? (timer => clearTimeout(timer))
    this.url = options.url ?? (() => {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      return `${protocol}//${location.host}${this.path}`
    })
  }

  start(initial?: InitialSocket): void {
    if (this.active)
      return
    this.active = true
    this.connect(initial && initial.socket.readyState <= WebSocket.OPEN ? initial : undefined)
  }

  stop(code = 1000, reason = 'Client stopped'): void {
    this.active = false
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    const socket = this.socket
    this.socket = null
    socket?.close(code, reason)
  }

  markHealthy(): void {
    this.failures = 0
  }

  private connect(initial?: InitialSocket): void {
    if (!this.active)
      return

    const socket = initial?.socket ?? this.createSocket(this.url())
    if (this.binaryType)
      socket.binaryType = this.binaryType
    this.socket = socket

    let firstMessage = true
    socket.addEventListener('open', () => this.onOpen())
    const receive = (event: Event) => {
      if (this.socket !== socket)
        return

      const message = event as MessageEvent<ArrayBuffer | string>
      if (firstMessage) {
        firstMessage = false
        const challenge = typeof message.data === 'string' ? parseChallenge(message.data) : undefined
        if (challenge) {
          // A listener who started while verification was paused must restart
          // manually if it was restored before a reconnect.
          if (challenge.ticketRequired && !this.ticket) {
            this.stop()
            this.onExhausted()
            return
          }
          socket.send(JSON.stringify({ type: 'verify', proof: computeWebSocketProof(challenge.nonce), ticket: this.ticket }))
          return
        }
      }
      this.onMessage(message)
    }
    socket.addEventListener('message', receive)
    socket.addEventListener('error', () => socket.close())
    socket.addEventListener('close', (event) => {
      if (!this.active || this.socket !== socket)
        return
      this.socket = null

      const { code, reason } = event as CloseEvent
      if (code === 1008 && (reason === WEBSOCKET_VERIFICATION_FAILED || reason === AUDIO_PLAYBACK_DISABLED)) {
        this.active = false
        this.onExhausted()
        return
      }

      this.failures++
      this.onDisconnect(this.failures)
      if (this.failures > this.maxFailures) {
        this.active = false
        this.onExhausted()
        return
      }

      const delay = this.delays[Math.min(this.failures - 1, this.delays.length - 1)] ?? 0
      this.timer = this.setTimer(() => {
        this.timer = null
        this.connect()
      }, delay)
    })

    // The server waits for verification, so at most the challenge can arrive early.
    if (initial && initial.socket.readyState === WebSocket.OPEN) {
      this.onOpen()
      if (initial.challenge)
        receive(initial.challenge)
    }
  }
}

function parseChallenge(text: string) {
  try {
    return webSocketChallengeSchema.safeParse(JSON.parse(text)).data
  }
  catch {
    return undefined
  }
}
