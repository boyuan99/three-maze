// The time of day in a state of the window. The page reads it through Date.now(), and its timers run by it, so that
// a session of 24 minutes can be played to it in a moment, with every alarm at its second, and a picture of a state
// is the same whenever it is taken: then time stands. It goes on by beats, of which a PC that is too busy to let the page
// run leaves some out: then it is slower, but nothing in it hangs on the load. performance.now() stays as it is: with it
// the page tells how long ago a person has pressed something.
interface Timer { due: number, run: () => void, handle?: ReturnType<typeof setTimeout> }

/** What waits less than this is no time of the day but a step of the page's own work: it goes on in real time, also while time stands, ms */
const SHORT = 200
const BEAT = 10

const begins = globalThis.setTimeout.bind(globalThis), ends = globalThis.clearTimeout.bind(globalThis)
const timers = new Map<number, Timer>()
let time = 0
let beats: ReturnType<typeof setInterval> | undefined
let lastId = 1e9 // those of the browser are far below
/** How many wait for it to go on */
let waiting = 0

const now = (): number => time

function fire(id: number): void {
  const timer = timers.get(id)
  timers.delete(id)
  timer?.run()
}
function setTimer(run: unknown, ms = 0, ...given: unknown[]): number {
  if (typeof run !== 'function') throw new TypeError('setTimeout takes a function')
  const id = ++lastId
  timers.set(id, { due: time + ms, run: () => run(...given), ...ms < SHORT && { handle: begins(fire, ms, id) } })
  return id
}
function clearTimer(id?: number): void {
  const timer = id === undefined ? undefined : timers.get(id)
  if (!timer) return ends(id)
  timers.delete(id!)
  ends(timer.handle)
}

export const clock = {
  now,
  /** From here on the page has this time, which stands at first */
  take(): void {
    Date.now = () => Math.floor(now()) // whole milliseconds, as the system gives them
    Object.assign(globalThis, { setTimeout: setTimer, clearTimeout: clearTimer })
  },
  /** Another time, at which nothing of what waited has happened */
  set(at: number): void { time = at },
  /** Somebody sets the clock of the PC: what waits goes on waiting for as long as before */
  change(to: number): void {
    for (const timer of timers.values()) timer.due += to - time
    time = to
  },
  /** Goes on to a time, and lets everything happen on the way that was to happen until then */
  advanceTo(at: number): void {
    for (;;) {
      let next: [number, Timer] | null = null
      for (const one of timers) if (one[1].due <= at && (!next || one[1].due < next[1].due)) next = one
      if (!next) break
      time = Math.max(time, next[1].due)
      ends(next[1].handle)
      fire(next[0])
    }
    time = Math.max(time, at)
  },
  /** Lets time go on by itself */
  go(): void { beats ??= setInterval(() => clock.advanceTo(time + BEAT), BEAT) },
  stand(): void {
    clearInterval(beats)
    beats = undefined
  },
  /** Lets it go on only for as long as something takes, such as to wait until so many ms have passed */
  async during<T>(work: () => T): Promise<Awaited<T>> {
    waiting++
    clock.go()
    try {
      return await work()
    } finally {
      if (!--waiting) clock.stand()
    }
  },
  pass: (ms: number) => new Promise<void>((resolve) => { timers.set(++lastId, { due: time + ms, run: resolve }) }),
}
