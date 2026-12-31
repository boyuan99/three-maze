// A stand-in for the rig runtime of v1 as a monitor meets it (protocol/v1/SPEC.md, sections 5, 7, 12 and 13), in virtual time. A
// test lets a session do what it likes: enter a state, run a trial, raise an alarm, answer a command or not. It tells each monitor
// ten times a second how things stand, with the events that this one has not had yet, as threemaze/link/server.py does; and every
// message, its own and those that it gets, has to be valid by the schemas. So it cannot say what no runtime says.
import { expect, vi } from 'vitest'
import { linkErrors } from '../../../src/protocol/validate.js'
import type { EventData, OperatorAction, Position, SessionStateData, Telemetry, ToldEvent, ToldRequest } from '../../../src/protocol/linkTypes.ts'

export const START = new Date(2026, 11, 25, 9).getTime()
export const TOKEN = '5ec4e7000000000000000000ba5eba11'
/** What the clock of the runtime says at START: it has nothing to do with the time of the day */
const CLOCK_US = 7_000_000_000

export interface AskedCommand {
  client: string
  id: string
  action: OperatorAction
  trial?: number
  apply_seq?: number
  /** Done after a sample, with what else the answer to a reward has; the record has it, too */
  done(more?: object): void
  refuse(message: string): void
  /** The runtime gives up waiting for the stimulus. It may still answer: late() */
  noAnswer(): void
  late(outcome: 'done' | 'refused'): void
  /** It is done, or refused, but the answer does not reach this monitor */
  record(outcome: ToldRequest['outcome'], reason?: string): void
}
/** What became of each trial and its water; besides, all that an operator has caused, was asked for or went wrong */
const WHOLE: readonly string[] = ['trial_end', 'output', 'fall']
type State = NonNullable<SessionStateData['states']>[number]['state']
type Kind = EventData['kind']

export function runtimeStandIn({ url = 'ws://127.0.0.1:8765', token = TOKEN as string | null, latency = 0 } = {}) {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  const zero = performance.now()

  const sockets: Socket[] = []
  let connections = 0
  class Socket {
    readyState = 0
    client = ''
    isOperator = false
    told = 0
    /** When the last message arrives, and how many are still to */
    newest = 0
    underWay = 0
    onopen = () => {}
    onerror = (_: unknown) => {}
    onmessage = (_: { data: string }) => {}
    onclose = () => {}
    url: string
    constructor(asked: string) {
      this.url = asked
      sockets.push(this)
      setTimeout(() => {
        if (this.readyState || !runtime.isUp || asked !== url) return this.end()
        this.readyState = 1
        this.onopen()
      })
    }
    send(text: string): void {
      const message = JSON.parse(text)
      expect(linkErrors(message)).toEqual([])
      runtime.received.push(message)
      const sentAt = performance.now()
      if (runtime.isHung) runtime.waiting.push(() => take(this, message, performance.now() - sentAt))
      else take(this, message, 0)
    }
    close(): void {
      this.readyState = 2
      setTimeout(() => this.end())
    }
    end(): void {
      if (this.readyState === 3) return
      this.readyState = 3
      this.onclose()
    }
    push(type: string, data: object, re?: string): void {
      const message = { type, t: runtime.us(), ...(re !== undefined && { re }), data }
      expect(linkErrors(message)).toEqual([])
      const text = JSON.stringify(message), now = performance.now(), arrives = () => { if (this.readyState === 1) this.onmessage({ data: text }) }
      // None overtakes another
      this.newest = Math.max(this.newest, now + (typeof runtime.latency === 'function' ? runtime.latency() : runtime.latency))
      if (this.underWay || this.newest > now) {
        this.underWay++
        setTimeout(() => {
          this.underWay--
          arrives()
        }, this.newest - now)
      } else arrives()
    }
    state(positions: Position[] = []): void {
      const { state, session, experiment, reason, numbers, states, events, scene, port, simulated, endedBy, device, rehearsal, driver } = runtime
      if (state === 'idle') return this.push('session.state', { state })
      const news = events.slice(this.told ? events.findIndex(({ n }) => n > this.told) >>> 0 : 0)
      this.told = events.at(-1)?.n ?? 0
      this.push('session.state', {
        state, session, experiment, ...(reason && ['stopping', 'aborted'].includes(state) && { reason }), telemetry: state === 'configured' ? {} : { ...numbers },
        ...(rehearsal && { rehearsal: true, ...(driver && { driver }) }), states, scene, ...(port && { port }), ...(simulated && { simulated }), ...(device && state !== 'configured' && { device }), ...(endedBy && { ended_by: endedBy }), ...(positions.length && { positions }), ...(news.length && { events: news })
      })
    }
  }

  function take(socket: Socket, { type, id, data }: { type: string, id: string, data: Record<string, any> }, waited: number): void {
    if (type === 'hello') {
      socket.isOperator = token !== null && data.operator_token === token
      const client = `monitor-${++connections}`
      socket.push('welcome', {
        protocol: 'three-maze/link', version: '1.0', role: 'monitor', client_id: client, runtime: { impl: 'threemaze', version: '0.3.0' }, heartbeat_ms: 20,
        watchdog_ms: 100, epoch: 0, session: runtime.session, operator: socket.isOperator
      }, id)
      socket.client = client
      socket.state()
    } else if (type === 'command') command(socket, id, data as { action: OperatorAction, trial?: number }, waited)
  }

  function command(socket: Socket, id: string, data: { action: OperatorAction, trial?: number, apply_seq?: number }, waited: number): void {
    const { client } = socket
    const record = (outcome: ToldRequest['outcome'], reason?: string, isLate = false) => {
      const { trial, ...asked } = data
      runtime.tell({ request: {
        client, id, ...asked, ...(trial !== undefined && { for_trial: trial }), ...(waited > 100 && { waited_us: Math.round(1000 * waited) }),
        outcome, ...(reason && { reason }), ...(isLate && { late: true as const })
      } })
    }
    const refuse = (message: string) => {
      record('refused', message)
      socket.push('error', { code: 'refused', message }, id)
    }
    if (!socket.isOperator) return refuse('This monitor may only look on: its hello did not bring the operator\'s token.')
    if (runtime.state !== 'running') return refuse(runtime.state === 'stopping' ? 'The session is ending.' : 'The session has ended.')
    if (waited > 3000 && !['note', 'mark', 'endSession'].some(action => action in data.action))
      return refuse(`This was sent ${(waited / 1000).toFixed(1)} s ago. After 3 s a step is not done any more.`)
    if ('drive' in data.action || 'walker' in data.action) {
      const { drive, walker } = data.action
      if (!runtime.rehearsal) return refuse('No rehearsal is running, and in a session only the animal rolls the ball.')
      if (drive) runtime.drives.push(drive)
      runtime.driver = walker ? walker.on ? 'walker' : undefined : 'keys'
      if (walker) record('done') // how the ball rolls is in no record
      return socket.push('ack', {}, id)
    }
    const asked: AskedCommand = {
      client, id, ...data, refuse, record,
      done(more = {}) {
        record('done')
        socket.push('ack', { applied_seq: runtime.seq, ...more }, id)
      },
      noAnswer() {
        const message = 'The motion worker has not answered within 1 s: nobody knows whether this was done.'
        record('no_answer', message)
        socket.push('error', { code: 'no_answer', message }, id)
      },
      late(outcome) { record(outcome, outcome === 'refused' ? 'The world "a" has no spawn "roof".' : undefined, true) }
    }
    runtime.commands.push(asked)
    runtime.onCommand(asked)
  }

  let positions: Position[] = []
  function tick(): void {
    if (runtime.isHung || !runtime.isUp) return
    const now = positions
    positions = []
    for (const socket of sockets) if (socket.client && socket.readyState === 1) socket.state(now)
  }
  setInterval(tick, 100)

  const runtime = {
    url,
    token: TOKEN,
    isUp: true,
    isHung: false,
    /** ms, or what says how many, from the runtime to the page */
    latency: latency as number | (() => number),
    session: 'ses-20261225T090000_rig-sim',
    experiment: 'context-a-b-a',
    state: 'idle' as SessionStateData['state'],
    reason: '',
    endedBy: undefined as SessionStateData['ended_by'],
    scene: 'absent' as SessionStateData['scene'],
    port: '' as string,
    /** The roles of the rig whose device is not a real one */
    simulated: undefined as SessionStateData['simulated'],
    device: undefined as SessionStateData['device'],
    /** It is a rehearsal, and who rolls the ball; what a person has wanted of it */
    rehearsal: false,
    driver: undefined as SessionStateData['driver'],
    drives: [] as Array<NonNullable<OperatorAction['drive']>>,
    states: [] as NonNullable<SessionStateData['states']>,
    numbers: {} as Telemetry,
    events: [] as ToldEvent[],
    /** How many of the events it still has, besides those that it keeps for the whole session (threemaze/link/feed.py) */
    keeps: 4000,
    seq: 0,
    sockets,
    received: [] as Array<{ type: string, t: number, id: string, data: Record<string, any> }>,
    commands: [] as AskedCommand[],
    /** What came while it hung */
    waiting: [] as Array<() => void>,
    /** What becomes of a command: it is done, unless a test wants it otherwise */
    onCommand: ({ done }: AskedCommand): void => done(),

    us: () => CLOCK_US + Math.round(1000 * (performance.now() - zero)),
    /** Something has happened; `at`: so many ms ago */
    tell(what: Omit<ToldEvent, 'n' | 't_us'>, at = 0): void {
      const trial = runtime.numbers.task?.trial
      runtime.events.push({ n: (runtime.events.at(-1)?.n ?? 0) + 1, t_us: runtime.us() - 1000 * at, ...(trial !== undefined && { trial }), ...what })
      const goes = runtime.events.slice(0, -runtime.keeps).findIndex(({ event }) => event && !WHOLE.includes(event.kind) && (event as { source?: string }).source !== 'operator')
      if (goes >= 0) runtime.events.splice(goes, 1)
    },
    happens(kind: Kind, more: object = {}, told: object = {}): void {
      const { epoch = 0 } = more as { epoch?: number }
      const event = { kind, seq: runtime.seq, epoch, t_dev_us: 4000 * runtime.seq, world: runtime.numbers.task?.world ?? 'contextA', ...more } as EventData
      runtime.tell({ event, ...told })
    },
    enter(state: State, reason = '', endedBy?: SessionStateData['ended_by']): void {
      Object.assign(runtime, { state, reason, ...(endedBy && { endedBy }) })
      runtime.states = [...runtime.states, { state, t_us: runtime.us(), ...(reason && { reason }) }]
      if (runtime.isHung) return
      for (const socket of sockets) if (socket.client && socket.readyState === 1) socket.state()
    },
    /** Another session, up to its first sample. The task is in its first state, and no trial has begun */
    begin(change: Partial<{ session: string, experiment: string, port: string, isRunning: boolean, numbers: Telemetry }> = {}): void {
      const { isRunning = true, numbers = {}, ...more } = change
      Object.assign(runtime, { events: [], states: [], numbers: {}, scene: 'absent', endedBy: undefined, reason: '', ...more })
      runtime.enter('configured')
      Object.assign(runtime.numbers, {
        samples: 0, sample_rate_hz: 0, seq_gaps: 0, samples_lost: 0, crc_errors: 0, parse_errors: 0, device_state: 'idle', trials: 0, falls: 0, distance_cm: 0,
        rewards_commanded: 0, rewards_acknowledged: 0, frames: 0, clock_check: 'pending', bytes_on_disk: 0
      } satisfies Telemetry)
      runtime.enter('armed')
      if (!isRunning) return
      runtime.scene = 'ready'
      Object.assign(runtime.numbers, {
        samples: 1, sample_rate_hz: 250, sample_age_us: 2000, pose_age_us: 9000, device_state: 'streaming', clock_check: 'pass', frame_rate_hz: 60, late_frames: 0,
        pose: { seq: 0, world: 'contextA', x: 0, feet_y: 0, z: 84, yaw: 0 }, task: { world: 'contextA', state: 'run' },
        valve: { available: true, open: false }, water: { open_us: 0, rewards: 0, manual: 0 }, ...numbers
      } satisfies Telemetry)
      runtime.enter('running')
    },
    trialStart(trial: number, { block = null as string | null, variables = { laps: 0, rewardMs: 70 } as Record<string, number | string | boolean>, ...more } = {}): void {
      const task = { ...runtime.numbers.task!, trial, trial_since_us: runtime.us(), variables, ...(block !== null && { block }) }
      runtime.numbers.task = task
      runtime.happens('trial_start', { trial, block, params: {}, factors: {}, variables, ...more })
    },
    trialEnd(outcome: string | null, lasted_us = 1_250_000, more: object = {}): void {
      const { trial_since_us: _, ...task } = runtime.numbers.task!, trial = task.trial!
      runtime.happens('trial_end', { trial, block: task.block ?? null, outcome, values: { laps: 1 }, ...more }, { lasted_us })
      runtime.numbers = { ...runtime.numbers, task, trials: (runtime.numbers.trials ?? 0) + 1 }
    },
    /** Who holds the agent, or keeps the stimulus black */
    keep(what: 'held_by' | 'black_by', by: 'operator' | 'task', on: boolean): void {
      const { [what]: before = [], ...task } = runtime.numbers.task!, now = [...before.filter(one => one !== by), ...(on ? [by] : [])]
      runtime.numbers.task = { ...task, ...(now.length && { [what]: now }) }
    },
    /** The valve has closed */
    pulse(ms: number | null, more: object = {}): void {
      const { water, task } = runtime.numbers, manual = (more as { source?: string }).source === 'operator'
      runtime.numbers.water = { open_us: water!.open_us + 1000 * (ms ?? 70), rewards: water!.rewards + (manual ? 0 : 1), manual: water!.manual + (manual ? 1 : 0) }
      if (!manual) runtime.numbers.task = { ...task!, reward: { duration_ms: 70 } }
      runtime.happens('output', {
        cmd_id: runtime.events.length + 1, action: 'reward', outcome: 'done', width_us: ms === null ? null : Math.round(1000 * ms), commanded_us: 70_000, source: 'task',
        ...(!manual && { trial: task!.trial }), ...more
      })
    },
    /** Where the agent has been, 50 ms apart up to now: x and z of each */
    goes(...places: Array<[x: number, z: number]>): void {
      const { world, trial, trial_since_us } = runtime.numbers.task!, now = runtime.us()
      positions.push(...places.map(([x, z], i): Position =>
        ({ t_us: now - 50_000 * (places.length - 1 - i), world, ...(trial_since_us !== undefined && { trial }), x, feet_y: 0, z, yaw: 0 })))
      const [x, z] = places.at(-1)!
      runtime.numbers.pose = { seq: runtime.seq, world, x, feet_y: 0, z, yaw: 0 }
    },
    /** The connections break; with `stop` because the runtime is gone */
    breakOff({ stop = false } = {}): void {
      if (stop) runtime.isUp = false
      for (const socket of sockets) socket.end()
    },
    /** It stands still, and does all that came meanwhile when it goes on */
    hang(): void { runtime.isHung = true },
    goOn(): void {
      runtime.isHung = false
      for (const go of runtime.waiting.splice(0)) go()
      tick()
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  return runtime
}
export type RuntimeStandIn = ReturnType<typeof runtimeStandIn>
