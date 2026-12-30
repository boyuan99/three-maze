// A MinimalBackendClient connected to a fake socket: it records what the client sends and lets a
// test deliver backend messages as if they had arrived over the WebSocket. Also a stand-in for the
// WebSocket itself, for tests of the connection.
import { vi } from 'vitest'
import { MinimalBackendClient } from '../../src/services/MinimalBackendClient.js'

export interface SentMessage {
  type: string
  data: Record<string, unknown>
  requestId?: number
}

export function connectedClient() {
  const client = new MinimalBackendClient()  // never connects: no URL needed
  const sent: SentMessage[] = []
  client.connected = true
  client.ws = {
    readyState: 1, // OPEN; a test sets 2 (CLOSING) to model the backend closing the socket
    send: (message: string) => { sent.push(JSON.parse(message)) }
  } as unknown as WebSocket
  const reply = (type: string, data: Record<string, unknown>, requestId?: number) =>
    client.handleMessage(JSON.stringify({ type, data, requestId }))
  return { client, sent, reply }
}

export interface FakeSocket {
  url: string
  sent: SentMessage[]
  closed: boolean
  // The client's handlers: a test calls them as the browser would
  onopen(): void
  onerror(error: unknown): void
  onmessage(event: { data: string }): void
  onclose(): void
}

/** Replaces the global WebSocket; returns the sockets that are made from now on */
export function socketStandIn(): FakeSocket[] {
  const sockets: FakeSocket[] = []
  vi.stubGlobal('WebSocket', class {
    readyState = 1
    sent: SentMessage[] = []
    closed = false
    url: string
    constructor(url: string) {
      this.url = url
      sockets.push(this as unknown as FakeSocket)
    }
    send(message: string) { this.sent.push(JSON.parse(message)) }
    close() { this.closed = true }
  })
  return sockets
}
