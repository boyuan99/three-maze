// A stand-in for the backend as the pages meet it over its WebSocket (docs/operator-console.md): it lets a pretended session
// (session.ts) run and tells of it, takes the steps of the operator, and has the port of the serial monitor.
import type { RigChoice } from '../../../src/electron.d.ts'
import { clock } from './clock.ts'
import { createDevice } from './device.ts'
import type { Experiment } from './experiments.ts'
import { RIG } from './rig.ts'
import type { Look } from './rig.ts'
import { createSession } from './session.ts'
import type { Session, SessionOptions } from './session.ts'

/** How often it tells the positions, and how things are, ms */
const POSITIONS_MS = 100, STATUS_MS = 1000
/** How long it takes to close the valve, the port and the file, and how long a word of the keys holds */
const CLOSING_MS = 1300, DRIVES_MS = 500
const EVENTS_KEPT = 500
export const TOKEN = 'the token of the control window'

type Message = { type: string, data?: Record<string, any>, requestId?: number, timestamp?: number }

/** `rig`: what a look at the ports and the folder says; `experiments`: the files of experiments/; `onRuns`: a session has begun */
export function createBackend(rig: () => Look, experiments: () => readonly Experiment[], onRuns: () => void = () => {}) {
  let session: Session | null = null, askedAt = 0, events: object[] = [], isEnding = false, toldAt = -Infinity, wasState = '', letGo: ReturnType<typeof setTimeout> | undefined
  const sockets = new Set<Socket>(), backend = {
    isUp: true, port: 8765,
    /** Another program has the port of the serial monitor; its driver takes long to open it; and what is on it */
    isPortBusy: false,
    isPortLate: false,
    device: createDevice(),
    /** Makes another status of each, for what a page does with one that it does not expect */
    garble: null as ((status: object) => object) | null,
    get session() { return session },
    /** What a page has asked for, in order */
    asked: [] as Message[],
  }
  /** It hangs from this moment on */
  const isGone = () => !backend.isUp || (session !== null && Date.now() > askedAt + 1000 * session.faults.goneFrom)

  class Socket {
    static OPEN = 1
    readyState = 0
    isObserver = false
    /** The port of the serial monitor, which it has open */
    serial = ''
    onopen = (): void => {}
    onerror = (_: unknown): void => {}
    onmessage = (_: { data: string }): void => {}
    onclose = (): void => {}
    url: string
    constructor(url: string) {
      this.url = url
      setTimeout(() => {
        if (isGone()) {
          this.onerror(new Error('ERR_CONNECTION_REFUSED'))
          return this.end()
        }
        this.readyState = 1
        sockets.add(this)
        this.onopen()
      }, 1)
    }
    send(text: string): void {
      const message = JSON.parse(text) as Message
      setTimeout(() => { if (this.readyState === 1 && !isGone()) receive(this, message) }, 1)
    }
    close(): void { setTimeout(() => this.end(), 1) }
    end(): void {
      if (this.readyState === 3) return
      this.readyState = 3
      sockets.delete(this)
      this.onclose()
    }
    push(type: string, data: object, requestId?: number): void {
      if (this.readyState === 1) this.onmessage({ data: JSON.stringify({ type, data, requestId, timestamp: Date.now() }) })
    }
  }
  const tellAll = (type: string, data: object) => { for (const socket of sockets) if (socket.isObserver) socket.push(type, data) }
  function statusNow(): object | null {
    const status = session && { ...session.statusAt(Date.now()), ...isEnding && { steps: [] } }
    return status && backend.garble ? backend.garble(status) : status
  }

  /** Goes on to now, and tells what has happened */
  function tell(isUrgent = false): void {
    if (isGone()) return
    for (const socket of sockets) if (socket.serial) for (const batch of backend.device.read()) socket.push('serial_lines', batch)
    if (!session) return
    const now = Date.now(), { events: added, rows } = session.advanceTo(now)
    events = [...events, ...added].slice(-EVENTS_KEPT)
    for (const event of added) tellAll('session_event', event)
    if (rows.length) tellAll('session_positions', { rows })
    if (session.state === 'running' && wasState !== 'running') onRuns()
    if (!isUrgent && !added.length && session.state === wasState && now - toldAt < STATUS_MS) return
    ;[toldAt, wasState] = [now, session.state]
    tellAll('session_status', statusNow()!)
    // How far a start has got it tells every time
    if (session.state === 'starting') toldAt = -Infinity
  }
  function goOn(): void {
    setTimeout(goOn, POSITIONS_MS)
    tell()
  }

  function receive(socket: Socket, message: Message): void {
    const { type, data = {}, requestId } = message
    if (type !== 'ping') backend.asked.push(message)
    const answer = (kind: string, what: object = {}) => socket.push(kind, what, requestId)
    switch (type) {
      case 'connect': return answer('connected', { blank: false })
      case 'ping': return answer('pong')
      case 'observe':
        if (data.token !== TOKEN) return answer('observe_error', { error: 'The token is wrong' })
        socket.isObserver = true
        return answer('observing', { session: statusNow(), events })
      case 'operator': return step(data, answer, message.timestamp)
      case 'describe': return describe(data.filename, answer, data.rig)
      case 'drive':
        if (!session?.driver) return answer('drive_error', { error: 'Only a rehearsal can be steered' })
        session.drive('keys')
        Object.assign(session.held, { forward: data.forward ?? 0, turn: data.turn ?? 0 })
        clearTimeout(letGo)
        letGo = setTimeout(() => { if (session) Object.assign(session.held, { forward: 0, turn: 0 }) }, DRIVES_MS)
        return
      case 'walker':
        if (!session?.driver) return answer('walker_error', { error: 'Only a rehearsal has a walker' })
        session.drive(data.on ? 'walker' : 'keys')
        answer('walker_done', { on: data.on })
        return tell(true)
      case 'serial_init': {
        const { port } = data as { port: string }
        if (backend.isPortLate) return
        const words = rig().ports?.every(({ name }) => name !== port) ? `could not open port '${port}': FileNotFoundError(2, 'The system cannot find the file specified.', None, 2)`
          : backend.isPortBusy ? `could not open port '${port}': PermissionError(13, 'Access is denied.', None, 5)` : ''
        if (words) return answer('serial_error', { error: words })
        socket.serial = port
        backend.device.wake()
        return answer('serial_initialized', { port })
      }
      case 'serial_write':
        if (!socket.serial) return answer('serial_error', { error: 'No serial port is open' })
        backend.device.hear()
        return answer('serial_written')
      case 'serial_close':
        socket.serial = ''
        return answer('serial_closed')
    }
  }
  type Answers = (type: string, what: object) => void
  /** Without a file it says what holds for the rig alone */
  function describe(file: string | undefined, answer: Answers, chosen: RigChoice['constants'] = {}): void {
    const experiment = experiments().find(one => one.file === file), { ports, canWrite } = rig()
    if (session && ['starting', 'running'].includes(session.state)) return answer('describe_error', { error: 'A session is running, and that comes first' })
    if (file === undefined) return answer('description', { experiment: null, ports, warnings: [] })
    if (!experiment) return answer('describe_error', { error: `There is no file ${file} in the folder experiments` })
    const { maze, settings, actions, isSparse, mistake, told } = experiment, reward = settings.find(({ name }) => name === 'WATER_DURATION_MS')?.value ?? null
    if (mistake) return answer('describe_error', { error: mistake })
    // One that brings its own code does not ask for what is chosen
    const { PORT, DATA_DIR, DAQ_DEVICE, DAQ_CHANNEL } = isSparse ? {} : chosen, output = DAQ_DEVICE && `${DAQ_DEVICE}/${DAQ_CHANNEL}`, takesFiles = canWrite || (DATA_DIR !== undefined && DATA_DIR !== RIG.folder)
    answer('description', {
      experiment: file, maze, start: isSparse ? null : { x: 0, z: 0, heading: 0 }, settings, actions, port: PORT ?? RIG.port, ports, output: output ?? RIG.output, reward: { ms: reward, variable: isSparse === true },
      folder: { path: DATA_DIR ?? RIG.folder, isThere: takesFiles, canWrite: takesFiles, freeBytes: takesFiles ? 512e9 : null },
      canChoose: { ballPort: !isSparse, waterOutput: !isSparse, dataFolder: !isSparse },
      inFile: { ...PORT && PORT !== RIG.port && { ballPort: RIG.port }, ...output && output !== RIG.output && { waterOutput: RIG.output }, ...DATA_DIR && DATA_DIR !== RIG.folder && { dataFolder: RIG.folder } },
      rehearsal: isSparse ? { available: false, reason: `${file} cannot be rehearsed: it does not build on backend/src/hallway_base.py but brings its own code for the ball and the valve` } : { available: true },
      warnings: isSparse ? [`${file} was only read for this and not run. What its text does not say is missing here`] : [], ...told,
    })
  }
  function step({ action, ...args }: Record<string, any>, answer: Answers, sentAt = Date.now()): void {
    if (!session || session.state === 'ended' || session.state === 'failed') return answer('operator_error', { action, error: 'No session is running' })
    if (session.faults.silent.includes(action)) return
    if (isEnding) return answer('operator_error', { action, error: 'The session is ending' })
    const its = session, act = () => {
      tell()
      const { outcome, words, result } = its.step(action, args, sentAt)
      if (outcome !== 'done') return answer('operator_error', { action, error: words })
      tell(true)
      const done = () => answer('operator_done', { action, result })
      // That to water comes when the pulse has ended
      if (action === 'reward') setTimeout(done, (result as { ms: number }).ms)
      else done()
    }
    if (action !== 'endSession') return act()
    isEnding = true
    tell(true)
    setTimeout(() => {
      isEnding = false
      act()
    }, CLOSING_MS)
  }

  return Object.assign(backend, {
    Socket,
    /** A stimulus window has opened: its session begins, in the place of the last one */
    begin(options: SessionOptions): void {
      tell()
      // It takes no other one as long as it has one, and says so to the new window only
      if (session && ['starting', 'running'].includes(session.state)) return
      const { port } = options.rig ?? RIG, isTaken = !options.rehearsal && [...sockets].some(({ serial }) => serial === port)
      const error = `could not open port '${port}': PermissionError(13, 'Access is denied.', None, 5). A Serial Monitor window has this port open: close it there first`
      session = createSession(isTaken ? { ...options, faults: { fails: { after: 0.9, error } } } : options)
      askedAt = options.askedAt
      events = []
      isEnding = false
      toldAt = -Infinity
      wasState = ''
    },
    /** That window has closed */
    leave(): void {
      if (!session || session.state === 'ended' || session.state === 'failed') return
      tell()
      session.close()
      tell(true)
    },
    /** It has crashed, and is there again: nobody is connected, and it knows of no session */
    restart(): void {
      session = null
      events = []
      for (const socket of [...sockets]) socket.end()
    },
    /** Tells what has happened until now, at once */
    tell,
    /** Somebody pulls out the cable of the device */
    unplug(): void {
      for (const socket of sockets) {
        if (socket.serial) socket.push('serial_closed', { error: 'ClearCommError failed (PermissionError(13, \'The device does not recognize the command.\', None, 22))' })
        socket.serial = ''
      }
    },
    /** Plays the session to a time, as if every page had been open all along */
    playTo(at: number): void {
      const { moments } = session!, times = [...moments, ...Array.from({ length: Math.max(0, Math.floor((at - askedAt) / STATUS_MS)) }, (_, i) => askedAt + STATUS_MS * (i + 1)), at]
      for (const time of [...new Set(times)].filter(time => time <= at && time >= Date.now()).sort((a, b) => a - b)) {
        clock.advanceTo(time)
        tell(true)
      }
    },
    /** From here on it tells by itself */
    goOn,
  })
}
export type Backend = ReturnType<typeof createBackend>
