// A WebSocket server for tests (RFC 6455, the part a test needs): text messages, ping, close with
// a code. It lets a test play the rig runtime for the motion worker's bundle, whose WebSocket is
// the realm's own (Node's in a worker thread). Loopback only, on a free port.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export interface WsConnection {
  /** Sends a text message (nothing after a close). */
  send(text: string): void
  /** Starts the closing handshake with a code and reason. */
  close(code: number, reason?: string): void
  /** Text messages from the client, with their receipt time (performance.now(), ms). */
  onmessage: ((text: string, at: number) => void) | null
  /** The connection closed: the close code the client sent, or 1006 without one. */
  onclose: ((code: number, reason: string) => void) | null
  readonly closed: boolean
}

export interface WsServer {
  url: string
  close(): Promise<void>
}

function frame(opcode: number, payload: Buffer): Buffer {
  const n = payload.length
  let header: Buffer
  if (n < 126) header = Buffer.from([0x80 | opcode, n])
  else if (n < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(n, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(n), 2)
  }
  return Buffer.concat([header, payload])
}

function connection(socket: Socket): WsConnection {
  let buffer = Buffer.alloc(0)
  let parts: Buffer[] = []
  let closeSent = false
  let closed = false
  const conn: WsConnection = {
    onmessage: null,
    onclose: null,
    get closed() { return closed },
    send(text) {
      if (!closeSent && !closed) socket.write(frame(0x1, Buffer.from(text, 'utf8')))
    },
    close(code, reason = '') {
      if (closeSent || closed) return
      closeSent = true
      const payload = Buffer.alloc(2 + Buffer.byteLength(reason))
      payload.writeUInt16BE(code, 0)
      payload.write(reason, 2)
      socket.write(frame(0x8, payload))
    },
  }
  const finish = (code: number, reason: string) => {
    if (closed) return
    closed = true
    conn.onclose?.(code, reason)
  }
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      if (buffer.length < 2) return
      const fin = (buffer[0] & 0x80) !== 0
      const opcode = buffer[0] & 0x0f
      const masked = (buffer[1] & 0x80) !== 0
      let length = buffer[1] & 0x7f
      let offset = 2
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (buffer.length < 10) return
        length = Number(buffer.readBigUInt64BE(2))
        offset = 10
      }
      const end = offset + (masked ? 4 : 0) + length
      if (buffer.length < end) return
      const payload = Buffer.from(buffer.subarray(end - length, end))
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4)
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      }
      buffer = buffer.subarray(end)
      if (opcode === 0x1 || opcode === 0x0) {
        parts.push(payload)
        if (fin) {
          const text = Buffer.concat(parts).toString('utf8')
          parts = []
          conn.onmessage?.(text, performance.now())
        }
      } else if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : ''
        if (!closeSent) {
          closeSent = true
          socket.write(frame(0x8, payload.subarray(0, Math.min(payload.length, 2))))
        }
        socket.end()
        finish(code, reason)
      } else if (opcode === 0x9) socket.write(frame(0xa, payload))
    }
  })
  socket.on('close', () => finish(1006, ''))
  socket.on('error', () => finish(1006, ''))
  return conn
}

/** Listens on 127.0.0.1 and a free port; onConnection gets every accepted WebSocket. */
export async function startWsServer(onConnection: (conn: WsConnection) => void): Promise<WsServer> {
  const sockets = new Set<Socket>()
  const server = createServer((_request, response) => {
    response.writeHead(426)
    response.end()
  })
  server.on('upgrade', (request, socket: Socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    const key = request.headers['sec-websocket-key']
    const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64')
    socket.setNoDelay(true)
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n'
      + `Connection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    onConnection(connection(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `ws://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(() => resolve())
    }),
  }
}
