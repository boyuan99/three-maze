// A stand-in for the backend as the control window's link meets it (docs/operator-console.md has the
// messages): it answers `observe` and the steps and sends what a test lets a session do, in virtual time.
// Stopped and started again it has another port and another token, as electron/main.js gives them.
import { vi } from 'vitest'
import type { PositionRow, SessionEvent, SessionStatus } from '../../../src/console/sessionLink.js'

export interface Message { type: string, data: Record<string, any>, requestId?: number, timestamp?: number }
/** A step that arrived, and when it was sent: the test answers it when it likes, or never */
export interface AskedStep { data: Record<string, any>, sentAt: number, answer(type: string, data: object): void }

export const START = new Date(2026, 11, 25, 9).getTime()
const ALL_STEPS = ['reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession']

export function sessionBackend() {
  vi.useFakeTimers()
  vi.setSystemTime(START)

  const sockets: Socket[] = []
  class Socket {
    url: string
    readyState = 0
    isObserver = false
    onopen = () => {}
    onerror = (_: unknown) => {}
    onmessage = (_: { data: string }) => {}
    onclose = () => {}
    constructor(url: string) {
      this.url = url
      sockets.push(this)
      setTimeout(() => {
        if (!backend.isUp || !url.endsWith(`:${backend.port}`)) {
          this.onerror(new Error('ERR_CONNECTION_REFUSED'))
          this.end()
          return
        }
        this.readyState = 1
        this.onopen()
      })
    }
    send(text: string) { receive(this, JSON.parse(text)) }
    close() {
      this.readyState = 2
      setTimeout(() => this.end())
    }
    end() {
      if (this.readyState === 3) return
      this.readyState = 3
      this.isObserver = false
      this.onclose()
    }
    push(type: string, data: object, requestId?: number) {
      if (this.readyState === 1) this.onmessage({ data: JSON.stringify({ type, data, requestId, timestamp: Date.now() }) })
    }
  }

  function receive(socket: Socket, { type, data, requestId, timestamp }: Message) {
    const answer = (type: string, data: object) => socket.push(type, data, requestId)
    if (type === 'ping') return answer('pong', {})
    backend.received.push({ type, data })
    if (type === 'connect') answer('connected', {})
    if (type === 'observe') backend.observe(() => {
      if (data.token !== backend.token) return answer('observe_error', { error: 'The token is wrong' })
      socket.isObserver = true
      answer('observing', { session: backend.status, events: backend.events.slice(-500) })
    })
    if (type === 'operator') backend.onStep({ data, sentAt: timestamp!, answer })
    if (type === 'describe' || type === 'walker') backend.onAsk({ data, sentAt: timestamp!, answer })
  }

  const backend = {
    isUp: true,
    port: 8765,
    token: 'token 1',
    status: null as SessionStatus | null,
    events: [] as SessionEvent[],
    /** All that arrived, but the pings */
    received: [] as Message[],
    sockets,
    /** When it answers `observe`; at once unless a test wants it otherwise */
    observe: (answer: () => void) => answer(),
    onStep: ({ data, answer }: AskedStep) => answer('operator_done', { action: data.action, result: {} }),
    /** `describe` and `walker`: nothing unless a test answers them */
    onAsk: (_: AskedStep) => {},

    /** The steps that arrived */
    steps: () => backend.received.filter(({ type }) => type === 'operator').map(({ data }) => data),
    send(type: string, data: object) {
      for (const socket of sockets) if (socket.isObserver) socket.push(type, data)
    },
    /** A status with these changes. In goOn() one comes every second, as from the backend */
    say(change: Partial<SessionStatus> = {}) {
      backend.status = { ...backend.status!, ...change }
      backend.send('session_status', backend.status)
    },
    happens(kind: string, trial: number, more: object = {}) {
      const event = { t: Date.now(), kind, trial, ...more }
      backend.events.push(event)
      backend.send('session_event', event)
    },
    positions(...rows: PositionRow[]) { backend.send('session_positions', { rows }) },

    /** A session starts and runs; 9:00:00 is the start of the first one */
    begin(change: Partial<SessionStatus> = {}) {
      backend.events = []
      backend.status = {
        state: 'starting', sessionId: `session ${Date.now()}`, experiment: 'hallway04_experiment.py', maze: 'Hallway04',
        start: { x: 0, z: 0, heading: 0 }, startedAt: Date.now(), trials: 0, rewards: 0, manualRewards: 0, waterMs: 0,
        samples: { count: 0, perSecond: 0, ageMs: null }, port: 'COM3', valve: { available: true },
        window: { connected: true, ageMs: null, picture: 'shown', warnings: [], lateFrames: 0 },
        position: { x: 0, z: 0, y: 0.5, heading: 0, speed: 0 }, frozen: false, blank: false,
        steps: ['display', 'note', 'mark', 'endSession'], settings: [], actions: [], ...change
      }
      backend.say()
      backend.say({ state: 'running', steps: ALL_STEPS, ...change })
      backend.happens('start', 1)
    },
    /** Goes on for so many seconds, with a status in each */
    async goOn(seconds: number) {
      for (let s = 0; s < seconds; s++) {
        await vi.advanceTimersByTimeAsync(1000)
        if (backend.isUp && backend.status) backend.say()
      }
    },
    /** The connections break; with `stop` because the backend is gone */
    breakOff({ stop = false } = {}) {
      if (stop) backend.isUp = false
      for (const socket of sockets) socket.end()
    },
    /** Another process in its place: it knows nothing of a session */
    startAgain() {
      Object.assign(backend, { isUp: true, port: backend.port + 1, token: `token ${backend.port}`, status: null, events: [] })
    }
  }

  const asked = { closeStimulusWindow: vi.fn(async (_: string) => true), showSessionFile: vi.fn(async (_: string) => true) }
  vi.stubGlobal('window', {
    electron: { getWsPort: async () => backend.port, getOperatorToken: async () => backend.token, ...asked }
  })
  vi.stubGlobal('WebSocket', Socket)
  return { ...asked, backend }
}
