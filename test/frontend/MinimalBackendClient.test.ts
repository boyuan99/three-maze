// The renderer's WebSocket client (src/services/MinimalBackendClient.js): requests and their replies, and
// what becomes of a lost connection.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinimalBackendClient } from '../../src/services/MinimalBackendClient.js'
import { connectedClient, socketStandIn } from './fakeBackend.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MinimalBackendClient.request', () => {
  it('rejects with the error of an experiment_error reply', async () => {
    const { client, sent, reply } = connectedClient()
    const pending = client.request('experiment_register', { filename: 'x.py', config: {} }, 30000)
    reply('experiment_error', { error: 'Could not open port COM3' }, sent[0].requestId)
    await expect(pending).rejects.toHaveProperty('message', 'Could not open port COM3')
  })

  it('rejects with the message of an internal error reply (code and message, no error field)', async () => {
    const { client, sent, reply } = connectedClient()
    const pending = client.request('experiment_register', {}, 30000)
    reply('error', { code: 'INTERNAL_ERROR', message: 'boom' }, sent[0].requestId)
    await expect(pending).rejects.toHaveProperty('message', 'boom')
  })

  it('resolves with the data of experiment_registered and does not broadcast the reply as an event', async () => {
    const { client, sent, reply } = connectedClient()
    const listener = vi.fn()
    client.on('experiment_registered', listener)
    const pending = client.request('experiment_register', {}, 30000)
    reply('experiment_registered', { hardwareMode: 'standalone' }, sent[0].requestId)
    await expect(pending).resolves.toEqual({ hardwareMode: 'standalone' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('applies a per-request timeout instead of the 5 s default', async () => {
    vi.useFakeTimers()
    const { client } = connectedClient()
    expect(client.requestTimeout).toBe(5000)
    const onError = vi.fn()
    client.request('slow', {}, 60).catch(onError)
    await vi.advanceTimersByTimeAsync(59)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0][0]).toHaveProperty('message', 'Request timeout: slow')
  })

  it('marks a timed-out request with code TIMEOUT (the backend may still handle it later)', async () => {
    vi.useFakeTimers()
    const { client } = connectedClient()
    const failure = client.request('experiment_register', { filename: 'hallway02_experiment.py' }, 50)
      .then(() => null, (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(50)
    const error = await failure
    expect(error).toBeInstanceOf(Error)
    expect(error).toHaveProperty('code', 'TIMEOUT')
  })

  it('says which request a reply after the timeout answers', async () => {
    vi.useFakeTimers()
    const { client, sent, reply } = connectedClient()
    const late = vi.fn()
    client.on('slow_done', late)
    const failure = client.request('slow', {}, 50).then(() => null, (error: { requestId?: number }) => error.requestId)
    await vi.advanceTimersByTimeAsync(50)
    expect(await failure).toBe(sent[0].requestId)
    reply('slow_done', { ok: true }, sent[0].requestId)
    expect(late.mock.calls).toEqual([[{ ok: true }, sent[0].requestId]])
  })

  it('tells by its code a request that never left from one that the backend may have handled', async () => {
    const fake = connectedClient()
    const codeOf = (request: Promise<unknown>) => request.then(() => 'answered', (error: { code?: string }) => error.code)
    const refused = codeOf(fake.client.request('step'))
    fake.reply('step_error', { error: 'Not now' }, fake.sent[0].requestId)
    const failed = codeOf(fake.client.request('step'))
    fake.reply('error', { code: 'INTERNAL_ERROR', message: 'boom' }, fake.sent[1].requestId)
    expect([await refused, await failed]).toEqual([undefined, 'INTERNAL_ERROR'])

    Object.defineProperty(fake.client.ws, 'readyState', { value: 2 }) // the backend closes the socket
    expect(await codeOf(fake.client.request('step'))).toBe('NOT_SENT')
    expect(await codeOf(new MinimalBackendClient().request('step'))).toBe('NOT_SENT')
    expect(fake.sent).toHaveLength(2)
  })
})

describe('MinimalBackendClient while the backend closes the socket', () => {
  // `connected` stays true until onclose fires; until then the socket is CLOSING (readyState 2)
  function closingClient () {
    const fake = connectedClient()
    Object.defineProperty(fake.client.ws, 'readyState', { value: 2 })
    return fake
  }

  it('drops a fire-and-forget message instead of sending it on the closing socket', () => {
    const { client, sent } = closingClient()
    expect(() => client.send('position_update', { seq: 1 })).not.toThrow()
    expect(sent).toHaveLength(0)
  })

  it('rejects a request at once', async () => {
    const { client, sent } = closingClient()
    await expect(client.request('experiment_stop', {}, 30000)).rejects.toHaveProperty('message', 'Connection closed')
    expect(sent).toHaveLength(0)
  })
})

describe('MinimalBackendClient when the connection is lost', () => {
  /** A connected client with this option, and the sockets it has made */
  async function connect (options?: { keepAlive: boolean }) {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', { electron: { getWsPort: async () => 1 } })
    const sockets = socketStandIn()
    const client = new MinimalBackendClient(null, options)
    const lost = vi.fn()
    client.on('connection_lost', lost)
    const connecting = client.connect()
    await vi.advanceTimersByTimeAsync(0)
    sockets[0]!.onopen()
    await connecting
    return { client, sockets, lost }
  }

  it('stays without one: the backend has ended the experiment of this window', async () => {
    const { client, sockets, lost } = await connect()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sockets[0]!.sent.map(m => m.type)).toEqual(['connect'])  // and no pings
    sockets[0]!.onclose()
    await vi.advanceTimersByTimeAsync(60_000)
    expect([client.connected, sockets.length, lost.mock.calls.length]).toEqual([false, 1, 0])
  })

  it('with keepAlive connects again every second until the backend is back', async () => {
    const { client, sockets, lost } = await connect({ keepAlive: true })
    const pending = client.request('serial_init', {}).catch((error: Error & { code: string }) => [error.message, error.code])
    sockets[0]!.onclose()
    expect(await pending).toEqual(['Connection closed', 'CLOSED'])
    expect([client.connected, lost.mock.calls.length]).toEqual([false, 1])

    for (let attempt = 1; attempt <= 100; attempt++) {
      await vi.advanceTimersByTimeAsync(999)
      expect(sockets).toHaveLength(attempt)
      await vi.advanceTimersByTimeAsync(1)
      expect(sockets).toHaveLength(attempt + 1)
      sockets[attempt]!.onerror({})  // nobody listens
      sockets[attempt]!.onclose()
    }
    await vi.advanceTimersByTimeAsync(1000)
    sockets[101]!.onopen()
    await vi.advanceTimersByTimeAsync(60_000)
    expect([client.connected, sockets.length]).toEqual([true, 102])
  })

  it('asks for the port each time: a backend that was started again may have another', async () => {
    const { client, sockets } = await connect({ keepAlive: true })
    vi.stubGlobal('window', { electron: { getWsPort: async () => 2 } })
    sockets[0]!.onclose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets.map(socket => socket.url)).toEqual(['ws://localhost:1', 'ws://localhost:2'])

    // disconnect() while it asks: then nothing connects any more
    let answer = (_: number) => {}
    vi.stubGlobal('window', { electron: { getWsPort: () => new Promise((resolve) => { answer = resolve }) } })
    sockets[1]!.onclose()
    await vi.advanceTimersByTimeAsync(1000)
    await client.disconnect()
    answer(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sockets).toHaveLength(2)
    client.connect() // but it does when it is asked to again
    answer(4)
    await vi.advanceTimersByTimeAsync(0)
    expect(sockets.at(-1)!.url).toBe('ws://localhost:4')
  })

  it('stays with the address it was given, and with the default one outside Electron', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', {})
    const sockets = socketStandIn()
    for (const url of ['ws://localhost:9', null]) {
      const client = new MinimalBackendClient(url, { keepAlive: true })
      client.connect().catch(() => {})
      await vi.advanceTimersByTimeAsync(0)
      sockets.at(-1)!.onclose()
      await vi.advanceTimersByTimeAsync(1000)
      client.disconnect()
    }
    expect(sockets.map(socket => socket.url)).toEqual(['ws://localhost:9', 'ws://localhost:9', 'ws://localhost:8765', 'ws://localhost:8765'])
  })

  it('with keepAlive gives up a backend that leaves five pings unanswered', async () => {
    const { client, sockets } = await connect({ keepAlive: true })
    const [socket] = sockets as [typeof sockets[0]]
    for (let s = 0; s < 60; s++) {
      await vi.advanceTimersByTimeAsync(1000)
      client.handleMessage('{"type": "pong"}')
    }
    expect(socket.sent.filter(m => m.type === 'ping')).toHaveLength(60)
    await vi.advanceTimersByTimeAsync(5000)
    expect(socket.closed).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(socket.closed).toBe(true)
    socket.onclose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)

    sockets[1]!.onopen()  // the new connection has its own five
    await vi.advanceTimersByTimeAsync(5000)
    expect(sockets[1]!.sent.filter(m => m.type === 'ping')).toHaveLength(5)
    expect(sockets[1]!.closed).toBe(false)
  })

  it.each(['connected', 'connecting again', 'waiting'])('disconnect() ends it while %s', async (when) => {
    const { client, sockets, lost } = await connect({ keepAlive: true })
    if (when !== 'connected') sockets[0]!.onclose()
    if (when === 'connecting again') await vi.advanceTimersByTimeAsync(1000)
    const last = sockets.at(-1)!
    const done = client.disconnect()
    if (when !== 'waiting') {
      expect(last.closed).toBe(true)
      last.onclose()
    }
    await done
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sockets.at(-1)).toBe(last)
    expect(lost).toHaveBeenCalledTimes(when === 'connected' ? 0 : 1)
  })
})
