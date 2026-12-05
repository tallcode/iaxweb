import type { WebSocket, WebSocketServer } from 'ws'
import { AUDIO_PLAYBACK_DISABLED } from '@iaxweb/contracts'

// Browsers commonly produce 1005/1006 when a tab reloads/closes or the
// network disappears before a proper close handshake completes (1005 = a
// close frame arrived with no status code, 1006 = no close frame at all).
// Reconnect logic lives on the client, so this is expected transport churn
// rather than a server error.
const expectedCloseCodes = new Set([1000, 1001, 1005, 1006])

export function isExpectedWebSocketClose(code: number, reason?: string): boolean {
  return expectedCloseCodes.has(code) || (code === 1008 && reason === AUDIO_PLAYBACK_DISABLED)
}

export function startWebSocketHeartbeat(
  server: WebSocketServer,
  intervalMs = 25_000,
): () => void {
  const responsiveClients = new WeakSet<WebSocket>()

  server.on('connection', (client, request) => {
    responsiveClients.add(client)
    client.on('pong', () => responsiveClients.add(client))
    client.on('close', (code, reason) => {
      const closeReason = reason.toString()
      if (!isExpectedWebSocketClose(code, closeReason)) {
        const address = request.socket.remoteAddress ?? 'unknown'
        const detail = closeReason ? `: ${closeReason}` : ''
        console.warn(`${webSocketName(request.url)} WebSocket closed unexpectedly (${address}, code ${code}${detail})`)
      }
    })
  })

  const timer = setInterval(() => {
    for (const client of server.clients) {
      if (client.readyState !== client.OPEN)
        continue

      if (!responsiveClients.has(client)) {
        client.terminate()
        continue
      }

      responsiveClients.delete(client)
      client.ping()
    }
  }, intervalMs)
  timer.unref()

  return () => clearInterval(timer)
}

function webSocketName(url: string | undefined): string {
  return url?.startsWith('/audio/') ? 'Audio' : 'Status'
}
